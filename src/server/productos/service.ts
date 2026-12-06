/**
 * PUERTA DE DATOS POR DOMINIO — Productos (POS) · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-005 · Parte B — POS Products Read Gateway)
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para las LECTURAS del catálogo
 * de productos utilizadas por POS (Vender, Cajero Express, Vales de Salida,
 * dashboard, comparador, informes).
 *
 * Reglas innegociables preservadas (misión §9):
 *  · `get_products_for_pos` sigue siendo la FUENTE CANÓNICA DE DATOS — la
 *    puerta la invoca con el JWT del usuario (RLS y su guard
 *    `has_store_access` intactos). Nada se reimplementa en TypeScript.
 *  · Catálogo Maestro: la imagen/identidad master-first la resuelve la RPC
 *    (migración 20261101130000) — la puerta no toca maestros.
 *  · Precios, costos, existencias y visibilidad: propios de cada tienda
 *    (columnas de la fila LOCAL que la RPC ya devuelve).
 *  · Sin clientes privilegiados como atajo: NO se usa service_role aquí.
 *  · Sin consultas globales accidentales: storeId obligatorio y autorizado.
 *
 * QUÉ NO ES
 *  - No conoce HTTP (las rutas son adaptadores delgados).
 *  - No crea productos locales ni duplicados, no convierte maestros en
 *    locales, no cambia comportamiento de inactivos ni de cobro.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { getProductsForPosResponseSchema } from '@/validation/schemas';
import {
  ProductosError,
  listPosProductsSchema,
  type ListPosProductsInput,
  type PosProductRow,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto de ejecución
// ─────────────────────────────────────────────────────────────────────────────

export interface ProductosCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function productosCtx(session: AuthenticatedSession): ProductosCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (el storeId del navegador NUNCA es prueba de autorización)
// ─────────────────────────────────────────────────────────────────────────────

function assertStoreAccess(ctx: ProductosCtx, storeId: string): void {
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new ProductosError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda');
}

function queryError(error: { message?: string } | null | undefined, fallback: string): ProductosError {
  const msg = error?.message || '';
  return new ProductosError(500, 'ERR_QUERY', msg || fallback);
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Catálogo POS (misma RPC canónica, misma semántica)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Catálogo POS de la tienda — EXACTAMENTE la RPC `get_products_for_pos`
 * (búsqueda nombre/SKU/código de barras/maestro, filtro categoría, imagen
 * master-first, stock por tienda, variantes embebidas, precios/monedas de la
 * tienda, visibilidad POS, servicio/empresa). Parámetros y respuesta intactos.
 */
export async function listPosProducts(
  ctx: ProductosCtx,
  input: ListPosProductsInput,
): Promise<{ products: PosProductRow[] }> {
  const p = listPosProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('get_products_for_pos', {
    p_store_id: p.storeId,
    p_search_term: p.searchTerm || null,
    p_category: p.category || null,
    ...(p.limit !== undefined ? { p_limit: p.limit } : {}),
    ...(p.offset !== undefined ? { p_offset: p.offset } : {}),
  });

  if (error) throw queryError(error, 'No se pudo cargar el catálogo de la tienda');

  // Validación con el MISMO contrato que usaba el cliente (schema de fila;
  // el array lo envuelve la puerta, igual que hace validateRPCArrayResponse).
  const rowsSchema = z.array(getProductsForPosResponseSchema);
  const validated = rowsSchema.safeParse(data ?? []);
  if (!validated.success) {
    throw new ProductosError(
      500,
      'ERR_CONTRACT',
      'La respuesta del catálogo no cumple el contrato esperado',
      { issues: validated.error.issues.slice(0, 3).map((i) => i.message) },
    );
  }
  return { products: validated.data as PosProductRow[] };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — ESCRITURA · PRODUCTO LOCAL
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para las mutaciones del
 * catálogo LOCAL (fila products de UNA tienda). La puerta:
 *  · reutiliza los schemas Zod del cliente (validación doble idéntica),
 *  · resuelve tenant_id DEL SERVIDOR (stores, con RLS — reemplaza el
 *    resolveStoreTenantId del navegador),
 *  · invoca las MISMAS RPC certificadas (managed_*) con el JWT del usuario,
 *  · ejecuta los writes con el JWT del usuario — RLS como barrera final,
 *  · registra la auditoría de cambios de precio con valores reales
 *    ANTES/DESPUÉS (antes: el cliente leía DESPUÉS del update y logueaba
 *    old==new; además el log podía fallar en silencio),
 *  · NO usa service_role; NO toca master_products (dominio maestro: maestro.ts).
 * ═══════════════════════════════════════════════════════════════════════════ */

import {
  createProductGatewaySchema,
  updateProductGatewaySchema,
  toggleProductActiveSchema,
  bulkUpsertProductsGatewaySchema,
  bulkPriceUpdateGatewaySchema,
  createVariantGatewaySchema,
  updateVariantGatewaySchema,
  type CreateProductGatewayInput,
  type UpdateProductGatewayInput,
  type BulkUpsertProductsInput,
  type BulkPriceUpdateInput,
  type CreateVariantGatewayInput,
  type UpdateVariantGatewayInput,
  CATALOG_IMAGE_MAX_BYTES,
} from './contracts';

interface PgError {
  message?: string;
  code?: string;
}

/** Traduce errores PostgREST/RPC a errores estables del dominio (compartido con maestro.ts). */
export function pgError(e: PgError | null | undefined, fallback: string): ProductosError {
  const msg = e?.message || '';
  switch (e?.code) {
    case '42501':
      return new ProductosError(403, 'ERR_UNAUTHORIZED', msg || 'No autorizado para esta operación');
    case 'P0002':
      return new ProductosError(404, 'ERR_NOT_FOUND', msg || 'No encontrado');
    case '23505':
      return new ProductosError(409, 'ERR_DUPLICATE', msg || 'Ya existe un registro con esos datos únicos');
    case '23503':
      return new ProductosError(409, 'ERR_DEPENDENCY', msg || 'Operación bloqueada por referencias existentes');
    default:
      // Errores de negocio de las RPC viajan con prefijo ERR_ en el mensaje.
      if (/^ERR_[A-Z_]+/.test(msg)) {
        return new ProductosError(409, msg.split(':')[0], msg);
      }
      return new ProductosError(500, 'ERR_QUERY', msg || fallback);
  }
}

/** Fila mínima de products para autorizar writes por id. */
interface ProductOwnerRow {
  store_id: string | null;
  master_product_id: string | null;
  image_url: string | null;
  price: number | null;
  cost_price: number | null;
  precio_empresa: number | null;
  fc_auto_enabled: boolean | null;
}

async function loadProductRow(
  ctx: ProductosCtx,
  productId: string,
): Promise<ProductOwnerRow> {
  const { data, error } = await ctx.db
    .from('products')
    .select('store_id, master_product_id, image_url, price, cost_price, precio_empresa, fc_auto_enabled')
    .eq('id', productId)
    .maybeSingle();
  if (error) throw pgError(error, 'No se pudo leer el producto');
  if (!data) {
    throw new ProductosError(404, 'ERR_NOT_FOUND', 'Producto no encontrado en esta tienda');
  }
  return data as ProductOwnerRow;
}

/** Resuelve tenant_id de la tienda DESDE EL SERVIDOR (RLS filtra tiendas ajenas). */
async function resolveTenantId(ctx: ProductosCtx, storeId: string): Promise<string> {
  const { data, error } = await ctx.db
    .from('stores')
    .select('tenant_id')
    .eq('id', storeId)
    .maybeSingle();
  if (error) throw pgError(error, 'No se pudo verificar la tienda');
  if (!data?.tenant_id) {
    throw new ProductosError(404, 'ERR_NOT_FOUND', 'Tienda no encontrada o sin tenant');
  }
  return data.tenant_id;
}

// ── L1 · Crear producto local ────────────────────────────────────────────────

export interface CreateProductResult {
  product: { id: string };
}

export async function createProduct(
  ctx: ProductosCtx,
  input: CreateProductGatewayInput,
): Promise<CreateProductResult> {
  const p = createProductGatewaySchema.parse(input);
  const storeId = p.store_id as string;
  assertStoreAccess(ctx, storeId);
  const tenantId = await resolveTenantId(ctx, storeId);

  const { store_id: _sid, ...rest } = p as Record<string, unknown> & { store_id?: string };
  const { data, error } = await ctx.db
    .from('products')
    .insert([{ ...rest, store_id: storeId, tenant_id: tenantId }])
    .select('id')
    .single();
  if (error) throw pgError(error, 'No se pudo crear el producto');
  if (!data?.id) throw new ProductosError(500, 'ERR_QUERY', 'La creación no devolvió el id del producto');
  return { product: { id: data.id as string } };
}

// ── L2 · Actualizar producto local ───────────────────────────────────────────

export interface UpdateProductResult {
  product: {
    id: string;
    store_id: string | null;
    /** Valores ANTERIOURES reales (para FC recalc y trazabilidad). */
    previous: { price: number | null; cost_price: number | null };
    fc_auto_enabled: boolean | null;
  };
}

export async function updateProduct(
  ctx: ProductosCtx,
  productId: string,
  input: UpdateProductGatewayInput,
): Promise<UpdateProductResult> {
  const updates = updateProductGatewaySchema.parse(input);
  // Autorización: leer la fila (RLS oculta tiendas ajenas) + membresía explícita.
  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);

  const { data, error } = await ctx.db
    .from('products')
    .update(updates as Record<string, unknown>)
    .eq('id', productId)
    .select('id, store_id')
    .single();
  if (error) throw pgError(error, 'No se pudo actualizar el producto');
  if (!data) throw new ProductosError(404, 'ERR_NOT_FOUND', 'Producto no encontrado tras la actualización');

  // Auditoría de precio (mejora PILOT-007): valores ANTES reales vs NUEVOS.
  // El flujo anterior leía DESPUÉS del update y registraba old==new, y un
  // fallo del log era silencioso. Aquí: old real, fallo logueado (no bloquea).
  if (
    updates.price !== undefined ||
    updates.cost_price !== undefined ||
    updates.precio_empresa !== undefined
  ) {
    try {
      const { error: auditErr } = await ctx.db.from('audit_logs').insert({
        action: 'price_change',
        table_name: 'products',
        record_id: productId,
        store_id: row.store_id,
        user_id: ctx.session.user.id,
        metadata: {
          old_price: row.price ?? 0,
          new_price: updates.price ?? row.price ?? 0,
          old_cost: row.cost_price ?? 0,
          new_cost: updates.cost_price ?? row.cost_price ?? 0,
          old_precio_empresa: row.precio_empresa ?? null,
          new_precio_empresa: updates.precio_empresa ?? row.precio_empresa ?? null,
          price_diff: (updates.price ?? row.price ?? 0) - (row.price ?? 0),
          timestamp: new Date().toISOString(),
        },
      });
      if (auditErr) {
        console.warn(
          JSON.stringify({ event: 'CATALOG_PRICE_AUDIT_FAILED', productId, error: auditErr.message }),
        );
      }
    } catch (e) {
      console.warn(JSON.stringify({ event: 'CATALOG_PRICE_AUDIT_FAILED', productId, error: String((e as Error).message) }));
    }
  }

  return {
    product: {
      id: productId,
      store_id: row.store_id,
      previous: { price: row.price, cost_price: row.cost_price },
      fc_auto_enabled: row.fc_auto_enabled,
    },
  };
}

// ── L3 · Eliminar producto (RPC certificada, mis guards y auditoría) ─────────

export async function deleteProduct(ctx: ProductosCtx, productId: string): Promise<{ ok: true }> {
  // Pre-verificación de membresía para errores limpios (la RPC revalida).
  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);

  const { error } = await ctx.db.rpc('managed_delete_product', { p_product_id: productId });
  if (error) throw pgError(error as PgError, 'No se pudo eliminar el producto');
  return { ok: true };
}

// ── L4 · Activar/desactivar (RPC certificada) ────────────────────────────────

export async function toggleProductActive(
  ctx: ProductosCtx,
  productId: string,
  input: { isActive: boolean },
): Promise<{ ok: true }> {
  const p = toggleProductActiveSchema.parse(input);
  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);

  const { error } = await ctx.db.rpc('managed_toggle_product_active', {
    p_product_id: productId,
    p_is_active: p.isActive,
  });
  if (error) throw pgError(error as PgError, 'No se pudo cambiar el estado del producto');
  return { ok: true };
}

// ── L5 · Upsert masivo (importación) ─────────────────────────────────────────

export async function bulkUpsertProducts(
  ctx: ProductosCtx,
  input: BulkUpsertProductsInput,
): Promise<{ updated_count: number; inserted_count: number }> {
  const parsed = bulkUpsertProductsGatewaySchema.parse(input);
  // Autorización por tienda: TODAS las tiendas del lote deben ser accesibles.
  const stores = [...new Set(parsed.products.map((p) => p.store_id))];
  for (const storeId of stores) assertStoreAccess(ctx, storeId);
  // tenant por tienda — resuelto del SERVIDOR (antes: resolveStoreTenantId cliente).
  const tenantByStore = new Map<string, string>();
  for (const storeId of stores) tenantByStore.set(storeId, await resolveTenantId(ctx, storeId));

  const rows = parsed.products.map((p) => ({
    store_id: p.store_id,
    tenant_id: tenantByStore.get(p.store_id),
    sku: p.sku,
    name: p.name,
    cost_price: p.cost_price,
    price: p.price,
    image_url: p.image_url ?? null,
    category: p.category ?? null,
    unit_of_measure: p.unit_of_measure ?? null,
    barcode: p.barcode ?? null,
    barcode_type: p.barcode_type ?? null,
    min_stock: p.min_stock ?? null,
    is_active: true,
  }));
  const { error } = await ctx.db.from('products').upsert(rows, { onConflict: 'sku,store_id' });
  if (error) throw pgError(error, 'No se pudo actualizar el catálogo');
  return { updated_count: rows.length, inserted_count: 0 };
}

// ── L6 · Precio masivo (RPC transaccional PILOT-007) ─────────────────────────

export interface BulkPriceResult {
  updatedCount: number;
  updated_products: number;
  updated_variants: number;
}

export async function bulkUpdatePrices(
  ctx: ProductosCtx,
  input: BulkPriceUpdateInput,
): Promise<BulkPriceResult> {
  const p = bulkPriceUpdateGatewaySchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('bulk_update_product_prices', {
    p_store_id: p.storeId,
    p_product_ids: p.productIds,
    p_variant_ids: p.variantIds ?? [],
    p_field: p.field,
    p_method: p.method,
    p_value: p.value,
    ...(p.logParams ? { p_change_params: p.logParams } : {}),
  });
  if (error) throw pgError(error as PgError, 'No se pudieron actualizar los precios');
  const r = (data ?? {}) as { updated_products?: number; updated_variants?: number };
  return {
    updatedCount: (r.updated_products ?? 0) + (r.updated_variants ?? 0),
    updated_products: r.updated_products ?? 0,
    updated_variants: r.updated_variants ?? 0,
  };
}

// ── L7/L8/L9 · Variantes ─────────────────────────────────────────────────────

export async function addVariant(
  ctx: ProductosCtx,
  productId: string,
  input: CreateVariantGatewayInput,
): Promise<{ ok: true }> {
  const variant = createVariantGatewaySchema.parse(input);
  // Autorización: la variante hereda el producto padre (RLS member-access).
  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);

  const { error } = await ctx.db.from('product_variants').insert([{ product_id: productId, ...variant }]);
  if (error) throw pgError(error, 'No se pudo crear la variante');
  return { ok: true };
}

async function loadVariantProductStore(ctx: ProductosCtx, variantId: string): Promise<string | null> {
  const { data, error } = await ctx.db
    .from('product_variants')
    .select('products!inner(store_id)')
    .eq('id', variantId)
    .maybeSingle();
  if (error) throw pgError(error, 'No se pudo leer la variante');
  if (!data) throw new ProductosError(404, 'ERR_NOT_FOUND', 'Variante no encontrada');
  const storeId = (data as { products?: { store_id?: string | null } }).products?.store_id ?? null;
  if (storeId) assertStoreAccess(ctx, storeId);
  return storeId;
}

export async function updateVariant(
  ctx: ProductosCtx,
  variantId: string,
  input: UpdateVariantGatewayInput,
): Promise<{ ok: true }> {
  const updates = updateVariantGatewaySchema.parse(input);
  await loadVariantProductStore(ctx, variantId);
  const { error } = await ctx.db.from('product_variants').update(updates as Record<string, unknown>).eq('id', variantId);
  if (error) throw pgError(error, 'No se pudo actualizar la variante');
  return { ok: true };
}

export async function deleteVariant(ctx: ProductosCtx, variantId: string): Promise<{ ok: true }> {
  await loadVariantProductStore(ctx, variantId);
  const { error } = await ctx.db.from('product_variants').delete().eq('id', variantId);
  if (error) throw pgError(error, 'No se pudo eliminar la variante');
  return { ok: true };
}

// ── L10/L11 · Imagen del producto local ──────────────────────────────────────

const IMAGE_CTYPES = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif']);

function buildImageName(productId: string, fileName: string): string {
  const fileExt = (fileName.split('.').pop() || 'webp').toLowerCase();
  return `${productId}-${crypto.randomUUID()}.${fileExt}`;
}

/**
 * Subir imagen del producto local — MISMO flujo compensado que
 * catalogService.uploadProductImage (navegador), ahora server-side:
 *   1. upload storage (nombre inmutable por UUID — cache 1 año),
 *   2. si la fila está vinculada a un maestro → RPC update_master_product
 *      (imagen compartida; solo gobernador — sin permiso: se descarta el
 *      archivo y se informa, igual que antes),
 *   3. UPDATE products.image_url,
 *   4. GC del archivo anterior SOLO si ninguna fila viva lo referencia
 *      (products.image_url o master_products.image_path).
 */
export async function uploadProductImage(
  ctx: ProductosCtx,
  productId: string,
  file: File,
): Promise<{ image_url: string }> {
  if (file.size > CATALOG_IMAGE_MAX_BYTES) {
    throw new ProductosError(
      400,
      'ERR_VALIDATION',
      `La imagen comprimida sigue siendo mayor a ${CATALOG_IMAGE_MAX_BYTES / (1024 * 1024)} MB. Intenta con una imagen más pequeña o con menos resolución.`,
    );
  }
  if (file.type && !IMAGE_CTYPES.has(file.type)) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'Tipo de imagen no soportado');
  }

  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);
  const previousFileName = row.image_url || null;
  const masterId = row.master_product_id || null;

  const fileName = buildImageName(productId, file.name || 'imagen');
  const { error: uploadError } = await ctx.db.storage
    .from('product-images')
    .upload(fileName, file, { cacheControl: 'public, max-age=31536000, immutable' });
  if (uploadError) throw pgError(uploadError as PgError, 'No se pudo subir la imagen');

  // Producto vinculado: la imagen es atributo GLOBAL del maestro (gobernador).
  if (masterId) {
    const { error: masterErr } = await ctx.db.rpc('update_master_product', {
      p_master_id: masterId,
      p_changes: { image_path: fileName },
      p_origin_store_id: row.store_id ?? null,
    });
    if (masterErr) {
      try {
        await ctx.db.storage.from('product-images').remove([fileName]);
      } catch { /* best-effort: no dejar huérfanos */ }
      throw new ProductosError(
        403,
        'ERR_MASTER_IMAGE_GOVERNOR',
        'Este producto pertenece al catálogo maestro: solo el gobernador del catálogo puede cambiar su imagen. ' +
          `Detalle: ${(masterErr as PgError).message ?? ''}`.trim(),
      );
    }
  }

  const { error: updateError } = await ctx.db
    .from('products')
    .update({ image_url: fileName })
    .eq('id', productId);
  if (updateError) {
    try {
      await ctx.db.storage.from('product-images').remove([fileName]);
    } catch (cleanupErr) {
      console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_ORPHAN_CLEANUP_FAILED', fileName, error: String((cleanupErr as Error).message) }));
    }
    throw pgError(updateError, 'No se pudo actualizar la imagen del producto');
  }

  // GC del archivo anterior — SOLO si nadie más lo referencia (fail-safe).
  if (previousFileName && previousFileName !== fileName) {
    try {
      const [prodRef, masterRef] = await Promise.all([
        ctx.db.from('products').select('id', { count: 'exact', head: true }).eq('image_url', previousFileName),
        ctx.db.from('master_products').select('id', { count: 'exact', head: true }).eq('image_path', previousFileName),
      ]);
      const sharedCount = (prodRef.count ?? 0) + (masterRef.count ?? 0);
      if (prodRef.error || masterRef.error || sharedCount === -1) {
        console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_GC_VERIFY_FAILED', fileName: previousFileName, kept: true }));
      } else if (sharedCount === 0) {
        const { error: removeErr } = await ctx.db.storage.from('product-images').remove([previousFileName]);
        if (removeErr) {
          console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_GC_FAILED', fileName: previousFileName, error: removeErr.message }));
        }
      }
    } catch (cleanupErr) {
      console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_GC_THREW', error: String((cleanupErr as Error).message) }));
    }
  }

  return { image_url: fileName };
}

/** Borrar imagen local — MISMA semántica compensada (null primero, storage después). */
export async function deleteProductImage(ctx: ProductosCtx, productId: string): Promise<{ ok: true }> {
  const row = await loadProductRow(ctx, productId);
  if (row.store_id) assertStoreAccess(ctx, row.store_id);
  const fileName = row.image_url || null;
  if (!fileName) return { ok: true }; // idempotente

  const { error: updateError } = await ctx.db
    .from('products')
    .update({ image_url: null })
    .eq('id', productId);
  if (updateError) throw pgError(updateError, 'No se pudo quitar la imagen del producto');

  try {
    // Verificación de referencias compartidas ANTES de borrar (fail-safe).
    const [prodRef, masterRef] = await Promise.all([
      ctx.db.from('products').select('id', { count: 'exact', head: true }).eq('image_url', fileName),
      ctx.db.from('master_products').select('id', { count: 'exact', head: true }).eq('image_path', fileName),
    ]);
    const sharedCount = (prodRef.count ?? 0) + (masterRef.count ?? 0);
    if (!prodRef.error && !masterRef.error && sharedCount === 0) {
      const { error: removeErr } = await ctx.db.storage.from('product-images').remove([fileName]);
      if (removeErr) console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_GC_FAILED', fileName, error: removeErr.message }));
    }
  } catch (cleanupErr) {
    console.warn(JSON.stringify({ event: 'CATALOG_IMAGE_GC_THREW', error: String((cleanupErr as Error).message) }));
  }
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * PILOT-007 — Operaciones de soporte del catálogo (halladas en la Fase E)
 * ============================================================================
 * Escrituras masivas menores de CatalogView que llegaban directas (categoría)
 * + lecturas de soporte de los formularios (categorías, contador SKU,
 * variantes por lote). Misma semántica, JWT del usuario, RLS intacta.
 * ═══════════════════════════════════════════════════════════════════════════ */

/** CM-4.6: asignar categoría a un lote (antes: UPDATE directo .in(id, ids)). */
export async function bulkAssignCategory(
  ctx: ProductosCtx,
  input: { storeId: string; productIds: string[]; category: string },
): Promise<{ updated_count: number }> {
  // storeId accesible (entry gate del wrapper) — la autorización REAL la da
  // la lectura de las filas (RLS) + assertStoreAccess de cada tienda hallada.
  assertStoreAccess(ctx, input.storeId);
  const ids = (input.productIds || []).filter((id) => typeof id === 'string' && id.length > 0);
  if (ids.length === 0) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'Se requiere al menos un producto');
  }
  if (ids.length > 500) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'Máximo 500 productos por lote');
  }
  const category = (input.category || '').trim();
  if (!category) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'La categoría es obligatoria');
  }
  // Autorización explícita: TODAS las filas deben ser visibles (RLS) y sus
  // tiendas accesibles para la sesión.
  const { data: rows, error: readErr } = await ctx.db
    .from('products')
    .select('id, store_id')
    .in('id', ids);
  if (readErr) throw pgError(readErr, 'No se pudo leer el lote de productos');
  if (!rows || rows.length === 0) {
    throw new ProductosError(404, 'ERR_NOT_FOUND', 'No se encontraron productos del lote');
  }
  for (const row of rows as Array<{ store_id: string | null }>) {
    if (row.store_id) assertStoreAccess(ctx, row.store_id);
  }
  const { error } = await ctx.db
    .from('products')
    .update({ category })
    .in('id', ids);
  if (error) throw pgError(error, 'No se pudo asignar la categoría');
  return { updated_count: ids.length };
}

/** Categorías existentes de la tienda (datalist de CreateProductModal + CM-3.3). */
export async function listStoreCategories(
  ctx: ProductosCtx,
  storeId: string,
): Promise<{ categories: string[] }> {
  assertStoreAccess(ctx, storeId);
  const { data, error } = await ctx.db
    .from('products')
    .select('category')
    .eq('store_id', storeId)
    .not('category', 'is', null)
    .neq('category', '');
  if (error) throw pgError(error, 'No se pudieron leer las categorías');
  const unique = Array.from(new Set((data ?? []).map((d: { category: string | null }) => d.category).filter(Boolean))) as string[];
  return { categories: unique.sort() };
}

/** Contador de productos de la tienda (generador secuencial de SKU PROD-NNNN). */
export async function countStoreProducts(
  ctx: ProductosCtx,
  storeId: string,
): Promise<{ count: number }> {
  assertStoreAccess(ctx, storeId);
  const { count, error } = await ctx.db
    .from('products')
    .select('*', { count: 'exact', head: true })
    .eq('store_id', storeId);
  if (error) throw pgError(error, 'No se pudo contar el catálogo');
  return { count: count ?? 0 };
}

/** Variantes activas de un lote de productos (queryKey product-variants-batch). */
export async function listVariantsBatch(
  ctx: ProductosCtx,
  productIds: string[],
): Promise<{ variants: Record<string, unknown>[] }> {
  const ids = (productIds || []).filter((id) => typeof id === 'string' && id.length > 0).slice(0, 500);
  if (ids.length === 0) return { variants: [] };
  const { data, error } = await ctx.db
    .from('product_variants')
    .select('*')
    .in('product_id', ids)
    .eq('is_active', true);
  if (error) {
    // FIX-BUG preservado: tabla no existe o RLS bloquea → vacío sin romper.
    console.warn(JSON.stringify({ event: 'CATALOG_VARIANTS_BATCH_EMPTY', error: error.message }));
    return { variants: [] };
  }
  return { variants: (data ?? []) as Record<string, unknown>[] };
}
