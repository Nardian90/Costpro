/**
 * PUERTA DE DATOS POR DOMINIO — Inventario · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-001)
 * ============================================================================
 * «Una sola puerta de datos por dominio» — segundo dominio piloto
 * (incremento 1: consultas y lectura de existencias).
 *
 * QUÉ ES ESTE ARCHIVO
 *  La única implementación de las operaciones de LECTURA del dominio
 *  Inventario. Encadena por operación: VALIDAR (zod) → AUTORIZAR (roles.ts /
 *  membresías de la sesión) → EJECUTAR (cliente Supabase DEL USUARIO → RLS
 *  aplica) → DEVOLVER TIPOS DEL DOMINIO. Las consultas replican EXACTAMENTE
 *  columnas, filtros, órdenes y topes de los flujos históricos de la UI.
 *
 * QUÉ NO ES
 *  - No define política nueva: reutiliza la existente (canViewStore).
 *  - No puentea RLS: TODAS las operaciones corren con el JWT del usuario
 *    (getSupabaseForSession). El cliente privilegiado NO se usa aquí.
 *  - No conoce HTTP: las rutas API son adaptadores delgados que traducen
 *    InventarioError → respuestas con códigos estables.
 *  - No altera la doctrina de saldos históricos (saldo-posterior /
 *    kardexPeriod): esas funciones puras permanecen compartidas; esta puerta
 *    solo centraliza el ACCESO A DATOS.
 *
 * BARRERAS (defense in depth, de fuera hacia dentro):
 *  1. Ruta API (withAuth / withStoreAccess / withTracing).
 *  2. Esta puerta (membresía de tienda por operación — un storeId del
 *     navegador NUNCA es prueba de autorización).
 *  3. RLS en PostgreSQL (fila a fila).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import {
  InventarioError,
  listPaginatedProductsSchema,
  listStockMovementsSchema,
  getProductKardexSchema,
  getProductKardexLedgerSchema,
  countMovementsByTypeSchema,
  searchProductsSchema,
  exportCostDataSchema,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto de ejecución
// ─────────────────────────────────────────────────────────────────────────────

export interface InventarioCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function inventarioCtx(session: AuthenticatedSession): InventarioCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (contexto determinado por el SERVIDOR)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Un `storeId` enviado por el navegador NUNCA es prueba de autorización.
 * Verifica acceso de LECTURA contra la sesión enriquecida por withAuth
 * (misma semántica que canViewStore / withStoreAccess, sin duplicar la
 * política — roles.ts es la fuente).
 */
function assertStoreAccess(ctx: InventarioCtx, storeId: string): void {
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new InventarioError(
    403,
    'ERR_UNAUTHORIZED',
    'No tienes acceso a esta tienda',
  );
}

/** Traduce un error PostgREST a InventarioError con código estable. */
function queryError(error: { message?: string } | null | undefined, fallback: string): InventarioError {
  const msg = error?.message || '';
  return new InventarioError(500, 'ERR_QUERY', msg || fallback);
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Productos paginados con existencias (useInventory / exportación)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Página de productos con existencias — MISMA RPC canónica que pintaba la UI
 * (`get_paginated_products`), mismos parámetros y misma respuesta (la primera
 * fila arrastra `total`/`total_count`). El orden/estructura de la respuesta
 * no cambia: la UI solo cambia de tubería, no de contrato.
 */
export async function listPaginatedProducts(
  ctx: InventarioCtx,
  input: {
    storeId: string;
    searchTerm?: string | null;
    category?: string | null;
    limit?: number;
    offset?: number;
  },
): Promise<{ products: Record<string, unknown>[]; total: number }> {
  const p = listPaginatedProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('get_paginated_products', {
    p_limit: p.limit,
    p_offset: p.offset,
    p_store_id: p.storeId,
    p_search_term: p.searchTerm ?? null,
    p_category: p.category ?? null,
  });
  if (error) throw queryError(error, 'No se pudo consultar el inventario paginado');

  const rows = (data as Record<string, unknown>[]) || [];
  // Compatibilidad histórica: el RPC devuelve `total` (producción) o
  // `total_count` (versiones anteriores) en la primera fila.
  const total = rows.length > 0
    ? Number((rows[0] as Record<string, unknown>).total_count ?? (rows[0] as Record<string, unknown>).total ?? 0)
    : 0;
  return { products: rows, total };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Movimientos de existencias (trazabilidad global)
// ─────────────────────────────────────────────────────────────────────────────

/** Columnas del listado histórico de useStockMovements (unidad del producto incluida). */
const STOCK_MOVEMENTS_COLUMNS =
  'id, created_at, movement_type, quantity_change, balance_after, unit_cost, unit_price, reference_doc, created_by, product:products(name, sku, unit_of_measure)';

/**
 * Página de movimientos con los mismos filtros EN LA FUENTE que la vista de
 * Trazabilidad (tienda, rango de fechas completo del día final, tipos de
 * movimiento y modo híbrido por producto). Devuelve items + total exacto.
 */
export async function listStockMovements(
  ctx: InventarioCtx,
  input: {
    storeId?: string | null;
    dateFrom?: string;
    dateTo?: string;
    movementTypes?: string[];
    productId?: string | null;
    from?: number;
    to?: number;
  },
): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const p = listStockMovementsSchema.parse(input);
  if (p.storeId) assertStoreAccess(ctx, p.storeId);

  let query = ctx.db
    .from('stock_movements')
    .select(STOCK_MOVEMENTS_COLUMNS, { count: 'exact' });

  if (p.storeId) query = query.eq('store_id', p.storeId);
  if (p.dateFrom) query = query.gte('created_at', p.dateFrom);
  if (p.dateTo) {
    // Incluir el día final completo (mismo borde que la vista histórica).
    query = query.lte('created_at', p.dateTo + 'T23:59:59.999');
  }
  if (p.movementTypes && p.movementTypes.length > 0) {
    query = query.in('movement_type', p.movementTypes);
  }
  if (p.productId) query = query.eq('product_id', p.productId);

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range(p.from, p.to);

  if (error) throw queryError(error, 'No se pudieron consultar los movimientos');
  return { items: (data as Record<string, unknown>[]) || [], total: count ?? 0 };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Kardex paginado (modal de producto)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Página del kardex de un producto — MISMA RPC canónica
 * (`get_product_stock_ledger_paginated`) con los mismos parámetros. El
 * `balance_after` lo calcula el servidor de la BD; la UI no recalcula saldos.
 */
export async function getProductKardex(
  ctx: InventarioCtx,
  input: { productId: string; storeId?: string | null; limit?: number; offset?: number },
): Promise<{ entries: Record<string, unknown>[]; total: number }> {
  const p = getProductKardexSchema.parse(input);
  if (p.storeId) assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('get_product_stock_ledger_paginated', {
    p_product_id: p.productId,
    p_store_id: p.storeId ?? null,
    p_limit: p.limit,
    p_offset: p.offset,
  });
  if (error) throw queryError(error, 'No se pudo consultar el kardex del producto');

  const rows = (data as Record<string, unknown>[]) || [];
  const total = rows.length > 0 ? Number((rows[0] as Record<string, unknown>).total_count ?? 0) : 0;
  return { entries: rows, total };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Submayor por producto con saldos históricos (useProductKardex)
// ─────────────────────────────────────────────────────────────────────────────

/** Topes de seguridad del flujo histórico (§31): lote 1000, techo 10000. */
const KARDEX_LEDGER_BATCH = 1000;
const KARDEX_LEDGER_MAX = 10000;

/**
 * Σ quantity_change por lotes con techo de seguridad. Devuelve null si el
 * techo se alcanza (suma no exacta — la UI no debe fingirla; mismo contrato
 * que sumarCantidadCambios del hook histórico).
 */
async function sumQuantityChanges(
  ctx: InventarioCtx,
  productId: string,
  storeId: string | null,
  dateLt?: string,
): Promise<number | null> {
  let sum = 0;
  let total = 0;
  for (let offset = 0; offset < KARDEX_LEDGER_MAX; offset += KARDEX_LEDGER_BATCH) {
    let q = ctx.db
      .from('stock_movements')
      .select('quantity_change')
      .eq('product_id', productId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + KARDEX_LEDGER_BATCH - 1);
    if (storeId) q = q.eq('store_id', storeId);
    if (dateLt) q = q.lt('created_at', dateLt);

    const { data, error } = await q;
    if (error) throw queryError(error, 'No se pudo consultar el submayor del producto');
    const rows = (data || []) as Record<string, unknown>[];
    for (const r of rows) sum += Number(r.quantity_change) || 0;
    total += rows.length;

    if (rows.length < KARDEX_LEDGER_BATCH) return sum;
    if (total >= KARDEX_LEDGER_MAX) return null;
  }
  return null;
}

/**
 * Submayor de un producto con la MISMA estructura del flujo histórico de
 * useProductKardex: saldo inicial (Σ pre-período, §10), movimientos del
 * período en orden canónico (created_at ASC, id ASC) por lotes con techo
 * (§31) y Σ total de conciliación. La doctrina pura (saldos corridos
 * derivados, resumen) la aplica la UI con kardexPeriod.ts.
 */
export async function getProductKardexLedger(
  ctx: InventarioCtx,
  input: {
    productId: string;
    storeId?: string | null;
    dateFrom?: string;
    dateTo?: string;
  },
): Promise<{
  saldoInicial: number;
  movimientos: Record<string, unknown>[];
  isTruncated: boolean;
  sumaTotal: number | null;
}> {
  const p = getProductKardexLedgerSchema.parse(input);
  if (p.storeId) assertStoreAccess(ctx, p.storeId);

  // Consulta 1: saldo inicial (§10) — Σ de movimientos ANTES del período.
  let saldoInicial = 0;
  if (p.dateFrom) {
    const preSum = await sumQuantityChanges(ctx, p.productId, p.storeId ?? null, p.dateFrom);
    saldoInicial = preSum ?? 0;
  }

  // Consulta 2: movimientos del período, por lotes (§31).
  const movimientos: Record<string, unknown>[] = [];
  let isTruncated = false;
  for (let offset = 0; offset < KARDEX_LEDGER_MAX; offset += KARDEX_LEDGER_BATCH) {
    // Espejo del FIX 42703: la tabla no tiene `reference_type`; se normaliza
    // a null para mantener el tipo del contrato del hook.
    let q = ctx.db
      .from('stock_movements')
      .select('id, created_at, movement_type, quantity_change, balance_after, reference_doc, created_by')
      .eq('product_id', p.productId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + KARDEX_LEDGER_BATCH - 1);
    if (p.storeId) q = q.eq('store_id', p.storeId);
    if (p.dateFrom) q = q.gte('created_at', p.dateFrom);
    if (p.dateTo) q = q.lte('created_at', p.dateTo + 'T23:59:59.999');

    const { data, error } = await q;
    if (error) throw queryError(error, 'No se pudo consultar el submayor del producto');

    const rows = ((data || []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      created_at: String(row.created_at),
      movement_type: String(row.movement_type || ''),
      quantity_change: Number(row.quantity_change) || 0,
      balance_after: row.balance_after === null || row.balance_after === undefined
        ? null
        : Number(row.balance_after),
      reference_doc: (row.reference_doc as string | null) ?? null,
      reference_type: null,
      created_by: (row.created_by as string | null) ?? null,
    }));
    movimientos.push(...rows);
    if (rows.length < KARDEX_LEDGER_BATCH) break;
    if (movimientos.length >= KARDEX_LEDGER_MAX) {
      isTruncated = true;
      break;
    }
  }

  // Consulta 3: Σ total del ledger (conciliación con la existencia autoritativa).
  const sumaTotal = await sumQuantityChanges(ctx, p.productId, p.storeId ?? null);

  return { saldoInicial, movimientos, isTruncated, sumaTotal };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Contadores por grupo de tipo de movimiento (trazabilidad §13/§24)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Contadores EXACTOS por grupo de tipos, con los mismos filtros fuente de la
 * vista (tienda + período + producto). Los grupos los declara la UI (son su
 * diccionario de presentación — GRUPOS_FILTRO_MOVIMIENTO): la puerta ejecuta
 * una consulta head/count EXACTA por grupo en paralelo, igual que el hook
 * histórico, pero con el JWT del usuario desde el servidor (§24: los
 * contadores NUNCA ignoran los filtros activos).
 */
export async function countMovementsByGroup(
  ctx: InventarioCtx,
  input: {
    storeId?: string | null;
    dateFrom?: string;
    dateTo?: string;
    productId?: string | null;
    groups: Array<{ id: string; types: string[] }>;
  },
): Promise<{ porGrupo: Record<string, number>; hasError: boolean }> {
  const p = countMovementsByTypeSchema.parse({
    storeId: input.storeId,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    productId: input.productId,
  });
  if (!Array.isArray(input.groups)) {
    throw new InventarioError(400, 'ERR_VALIDATION', 'groups debe ser una lista de { id, types }');
  }
  if (input.groups.length > 30) {
    throw new InventarioError(400, 'ERR_VALIDATION', 'Demasiados grupos (tope 30)');
  }
  if (p.storeId) assertStoreAccess(ctx, p.storeId);

  const porGrupo: Record<string, number> = {};
  let hasError = false;

  await Promise.all(
    input.groups
      .filter((g) => Array.isArray(g.types) && g.types.length > 0)
      .map(async (group) => {
        let q = ctx.db
          .from('stock_movements')
          .select('id', { count: 'exact', head: true })
          .in('movement_type', group.types);
        if (p.storeId) q = q.eq('store_id', p.storeId);
        if (p.dateFrom) q = q.gte('created_at', p.dateFrom);
        if (p.dateTo) q = q.lte('created_at', p.dateTo + 'T23:59:59.999');
        if (p.productId) q = q.eq('product_id', p.productId);

        try {
          const res = await q;
          if (res.error) throw res.error;
          porGrupo[group.id] = res.count ?? 0;
        } catch {
          // Fallo individual: el grupo queda en 0 y se marca el error global
          // — la UI informa; nunca se oculta el problema (mismo contrato).
          hasError = true;
          porGrupo[group.id] = 0;
        }
      }),
  );

  porGrupo['todos'] = Object.entries(porGrupo)
    .filter(([id]) => id !== 'todos')
    .reduce((sum, [, n]) => sum + n, 0);

  return { porGrupo, hasError };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Búsqueda de productos (trazabilidad, fuente única products)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Búsqueda por código/nombre/descripción con el mismo predicado ilike de la
 * vista (límite histórico 15). El ranking inteligente
 * (rankearCoincidencias) es presentación pura y permanece en la UI.
 */
export async function searchProducts(
  ctx: InventarioCtx,
  input: { storeId?: string | null; searchTerm: string; limit?: number },
): Promise<{ matches: Record<string, unknown>[] }> {
  const p = searchProductsSchema.parse(input);
  if (p.storeId) assertStoreAccess(ctx, p.storeId);

  const term = p.searchTerm.trim();
  let query = ctx.db
    .from('products')
    .select('id, name, sku, unit_of_measure, stock_current, description')
    .limit(p.limit);
  if (p.storeId) query = query.eq('store_id', p.storeId);
  query = query.or(`sku.ilike.%${term}%,name.ilike.%${term}%,description.ilike.%${term}%`);

  const { data, error } = await query;
  if (error) throw queryError(error, 'No se pudo buscar productos');
  return { matches: (data as Record<string, unknown>[]) || [] };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Datos de costo para la exportación (regla IPV)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hojas de costo de la tienda + plantilla activa para que la UI resuelva
 * los estados FC de TODOS los productos exportados (incluidos los no
 * cargados en pantalla) con el mismo motor puro de siempre
 * (resolveProductFC). Las páginas de productos las sirve
 * listPaginatedProducts — el ciclo completo y su tope de seguridad
 * (fail-closed) permanecen en el cliente, ya probados por unit tests.
 */
export async function getExportCostData(
  ctx: InventarioCtx,
  input: { storeId: string },
): Promise<{
  costSheets: Record<string, unknown>[];
  costTemplate: Record<string, unknown> | null;
}> {
  const p = exportCostDataSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Mismas columnas que resolveExportFCStatuses (hojas activas de la tienda
  // + plantilla activa, mismo predicado deleted_at IS NULL).
  const [sheetsRes, tplRes] = await Promise.all([
    ctx.db
      .from('product_cost_sheets')
      .select('id, product_id, store_id, template_id, modalidad, calculated_data, cost_price, cost_price_updated_at, sync_status, created_at, updated_at, deleted_at')
      .eq('store_id', p.storeId)
      .is('deleted_at', null),
    ctx.db
      .from('store_cost_templates')
      .select('store_id, template_id, template_data, modalidad, pdf_format, is_active')
      .eq('store_id', p.storeId)
      .maybeSingle(),
  ]);
  if (sheetsRes.error) throw queryError(sheetsRes.error, 'No se pudieron consultar las hojas de costo');

  return {
    costSheets: (sheetsRes.data as Record<string, unknown>[]) || [],
    costTemplate: (tplRes.data as Record<string, unknown> | null) ?? null,
  };
}
