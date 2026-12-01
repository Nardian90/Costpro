/**
 * MEJORA 4.2 (ADN-OPS-SALES-IMPROVEMENTS-001) — Imágenes del Listado de Precios.
 *
 * Resuelve la fotografía REAL de cada producto seleccionado:
 *   · Fuente: products.image_url (bucket `product-images`, mismo mecanismo del
 *     catálogo — getSupabaseUrl('product-images', filename)).
 *   · Rasteriza a dataURL (JPEG, ~256px de lado mayor) con sus dimensiones
 *     naturales — el PDF dibuja contain-fit (proporciones conservadas, caja
 *     uniforme, sin deformaciones).
 *   · Productos SIN fotografía no generan imagen artificial (null).
 *   · Caché por URL (memoria del módulo): re-generar el listado con la misma
 *     selección no vuelve a descargar.
 *
 * Solo lectura: no modifica productos, inventarios ni precios.
 */

import { supabase } from '@/lib/supabaseClient';
import { getSupabaseUrl } from '@/lib/utils';
import { logger } from '@/lib/logger';

export interface ProductImageData {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
}

/** Caché por URL pública (evita re-descargar en re-generaciones). */
const cache = new Map<string, ProductImageData>();

const MAX_SIDE_PX = 256;
const CONCURRENCY = 8;

function rasterize(img: HTMLImageElement): ProductImageData {
  const w = img.naturalWidth || MAX_SIDE_PX;
  const h = img.naturalHeight || MAX_SIDE_PX;
  const scale = Math.min(1, MAX_SIDE_PX / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
  }
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { dataUrl, widthPx: w, heightPx: h };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`IMG_LOAD_FAILED: ${url}`));
    img.src = url;
  });
}

async function resolveOne(url: string): Promise<ProductImageData | null> {
  const cached = cache.get(url);
  if (cached) return cached;
  try {
    const img = await loadImage(url);
    const data = rasterize(img);
    cache.set(url, data);
    return data;
  } catch (e) {
    logger.warn('UI', 'PRICE_LIST_IMAGE_LOAD_FAILED', { error: e });
    return null; // sin fotografía válida → sin imagen (nunca artificial)
  }
}

/**
 * Imágenes de los productos indicados, por id. La consulta de image_url usa
 * el cliente RLS del usuario (misma fuente del catálogo).
 */
export async function fetchProductImageData(
  productIds: string[],
): Promise<Map<string, ProductImageData>> {
  const out = new Map<string, ProductImageData>();
  if (productIds.length === 0) return out;
  const { data, error } = await supabase
    .from('products')
    .select('id, image_url')
    .in('id', productIds);
  if (error || !data) {
    logger.warn('DATABASE', 'PRICE_LIST_IMAGES_READ_FAILED', { error: error?.message });
    return out;
  }
  const withImage = (data as Array<{ id: string; image_url: string | null }>).filter(
    (p) => !!p.image_url,
  );
  // Descarga con concurrencia limitada.
  for (let i = 0; i < withImage.length; i += CONCURRENCY) {
    const batch = withImage.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (p) => {
        // getSupabaseUrl devuelve string | null (path ya filtrado, pero el
        // contrato de la función lo admite) → sin URL no hay imagen.
        const url = getSupabaseUrl('product-images', p.image_url);
        return { id: p.id, data: url ? await resolveOne(url) : null };
      }),
    );
    for (const r of results) {
      if (r.data) out.set(r.id, r.data);
    }
  }
  return out;
}
