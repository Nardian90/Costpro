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
