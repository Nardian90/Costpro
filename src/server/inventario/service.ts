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
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
// PILOT-008: auditoría server-side canónica (actor = sesión) para el ajuste rápido.
import { logStockAdjustment } from '@/server/audit/service';
import {
  InventarioError,
  listPaginatedProductsSchema,
  listStockMovementsSchema,
  getProductKardexSchema,
  getProductKardexLedgerSchema,
  countMovementsByTypeSchema,
  searchProductsSchema,
  exportCostDataSchema,
  setProductVisibilitySchema,
  setProductsVisibilityBulkSchema,
  getProductsFCDataSchema,
  listAdjustmentsSchema,
  createAdjustmentDraftSchema,
  confirmAdjustmentSchema,
  voidAdjustmentSchema,
  quickAdjustStockSchema,
  searchAdjustmentProductsSchema,
  listValeSalidasSchema,
  confirmValeSalidaSchema,
  voidValeSalidaSchema,
  listValeMovementsSchema,
  listValeProductionOrdersSchema,
  listValeProductionOrderItemsSchema,
  getValeStockSchema,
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

// ─────────────────────────────────────────────────────────────────────────────
// ESCRITURA — Visibilidad de productos (ADNEGOCIO-ARCH-INVENTORY-PILOT-002)
// ============================================================================
// Migra los 6 updates directos de InventoryView (toggles single ×4 + bulk ×2)
// y la inserción de auditoría con cliente admin desde el navegador.
//
// Semántica preservada (ver DIAGNOSTICO PILOT-002 §4):
//  - Los flags son operativos de la fila LOCAL por tienda (el catálogo
//    maestro no se toca; no se crean productos locales).
//  - Población autorizada = RLS products_tenant_update (tenant + is_admin O
//    membresía activa de la tienda del producto) — la puerta replica esa
//    población con canViewStore y NO la estrecha (canManageStore cambiaría
//    reglas de negocio). RLS queda como barrera final con el JWT del usuario.
//  - Mejora fail-closed: filtro doble id+store_id en el origen y conteo de
//    filas afectadas — un id ajeno/inexistente hoy era un «éxito» silencioso
//    (0 filas); la puerta lo reporta como 404 ERR_NOT_FOUND.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Auditoría de visibilidad — best-effort con registro estructurado (patrón
 * `auditSafe` de la puerta Recepciones): si la escritura de auditoría falla,
 * la operación de negocio NO se revierte, pero el fallo queda registrado con
 * nivel AUDIT/error — nunca un console.warn silencioso.
 *
 * Corrige el defecto histórico del flujo del navegador: el insert se hacía
 * con `getSupabaseAdminSafe()` desde un componente cliente, donde la service
 * role key NUNCA está disponible (variable de entorno de solo servidor) → el
 * cliente era siempre null y la auditoría se saltaba en silencio con un warn.
 * Aquí el insert corre en el servidor con el actor de la sesión.
 *
 * Paridad de acciones: mismos action/table_name/record_id/store_id/metadata
 * que el flujo histórico ('product_visibility_on'/'product_visibility_off',
 * metadata {product_name, visible}). El toggle masivo de visible_en_tienda
 * pasa a auditar por producto (mejora de trazabilidad documentada en el
 * diagnóstico §4.5); price_visible/stock_visible/on_promotion siguen sin
 * auditar — paridad estricta con el comportamiento histórico.
 */
async function auditVisibilitySafe(
  userId: string | null,
  storeId: string,
  products: Array<{ id: string; name: string | null }>,
  visible: boolean,
): Promise<void> {
  try {
    const admin = getSupabaseAdminSafe();
    if (!admin) {
      logger.error('AUDIT', 'INVENTORY_VISIBILITY_AUDIT_SKIPPED', {
        storeId,
        productos: products.length,
        visible,
        reason: 'SUPABASE_SERVICE_ROLE_KEY no configurada en el servidor',
      });
      return;
    }
    const rows = products.map((p) => ({
      user_id: userId,
      store_id: storeId,
      action: visible ? 'product_visibility_on' : 'product_visibility_off',
      table_name: 'products',
      record_id: p.id,
      metadata: { product_name: p.name, visible },
    }));
    const { error } = await admin.from('audit_logs').insert(rows);
    if (error) throw error;
  } catch (e) {
    logger.error('AUDIT', 'INVENTORY_VISIBILITY_AUDIT_WRITE_FAILED', {
      storeId,
      productos: products.length,
      visible,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** Filas afectadas por un update de visibilidad (columnas para auditoría). */
const VISIBILITY_UPDATE_SELECT = 'id, name';

/**
 * Toggle de visibilidad de UN producto de la tienda indicada — espejo del
 * contrato histórico de InventoryView (un flag por interacción). El update
 * filtra por id Y tienda en el origen y devuelve el conteo exacto de filas
 * afectadas (0 → 404 ERR_NOT_FOUND: id inexistente o ajeno a la tienda).
 */
export async function setProductVisibility(
  ctx: InventarioCtx,
  input: {
    productId: string;
    storeId: string;
    flags: {
      visible_en_tienda?: boolean;
      price_visible?: boolean;
      stock_visible?: boolean;
      on_promotion?: boolean;
    };
  },
): Promise<{ updatedCount: number }> {
  const p = setProductVisibilitySchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('products')
    .update(p.flags)
    .eq('id', p.productId)
    .eq('store_id', p.storeId)
    .select(VISIBILITY_UPDATE_SELECT);

  if (error) throw queryError(error, 'No se pudo actualizar la visibilidad del producto');
  const rows = (data as Array<{ id: string; name: string | null }>) || [];
  if (rows.length === 0) {
    throw new InventarioError(
      404,
      'ERR_NOT_FOUND',
      'El producto no existe en la tienda indicada (o no tienes permiso para modificarlo)',
    );
  }

  if (p.flags.visible_en_tienda !== undefined) {
    await auditVisibilitySafe(
      ctx.session.user?.id ?? null,
      p.storeId,
      rows,
      p.flags.visible_en_tienda,
    );
  }

  return { updatedCount: rows.length };
}

/**
 * Toggle masivo de visibilidad — espejo de handleBulkVisibility /
 * handleBulkField de InventoryView. Un único update con filtro de tienda en
 * el origen; devuelve el conteo exacto de filas afectadas (los ids ajenos a
 * la tienda simplemente no cambian — mismo comportamiento silencioso por id
 * que el flujo histórico, pero ahora medible en `updatedCount`).
 */
export async function setProductsVisibilityBulk(
  ctx: InventarioCtx,
  input: {
    storeId: string;
    productIds: string[];
    flags: {
      visible_en_tienda?: boolean;
      price_visible?: boolean;
      stock_visible?: boolean;
      on_promotion?: boolean;
    };
  },
): Promise<{ updatedCount: number }> {
  const p = setProductsVisibilityBulkSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Deduplicar preservando el orden (el multiconjunto del contrato ya validó
  // topes; un id repetido no debe duplicar filas de auditoría).
  const uniqueIds = [...new Set(p.productIds)];

  const { data, error } = await ctx.db
    .from('products')
    .update(p.flags)
    .eq('store_id', p.storeId)
    .in('id', uniqueIds)
    .select(VISIBILITY_UPDATE_SELECT);

  if (error) throw queryError(error, 'No se pudo actualizar la visibilidad de los productos');
  const rows = (data as Array<{ id: string; name: string | null }>) || [];

  if (p.flags.visible_en_tienda !== undefined && rows.length > 0) {
    await auditVisibilitySafe(
      ctx.session.user?.id ?? null,
      p.storeId,
      rows,
      p.flags.visible_en_tienda,
    );
  }

  return { updatedCount: rows.length };
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURA — Datos FC por lote de productos + plantilla de la tienda
// (ADNEGOCIO-ARCH-INVENTORY-PILOT-002 · migra las 2 queries de useProductFCStatus)
// ─────────────────────────────────────────────────────────────────────────────

/** Columnas de las hojas de costo — idénticas a la Query 1 de useProductFCStatus. */
const FC_COST_SHEETS_COLUMNS =
  'id, product_id, store_id, template_id, modalidad, calculated_data, cost_price, cost_price_updated_at, sync_status, created_at, updated_at, deleted_at';

/** Columnas de la plantilla — idénticas a la Query 2 de useProductFCStatus. */
const FC_TEMPLATE_COLUMNS = 'store_id, template_id, template_data, modalidad, pdf_format, is_active';

/**
 * Hojas de costo activas de los productos indicados (misma selección, mismos
 * filtros store+deleted_at que la Query 1 del hook). El motor puro de
 * resolución de estados (resolveProductFC) permanece en la UI.
 */
export async function getProductsCostSheets(
  ctx: InventarioCtx,
  input: { storeId: string; productIds: string[] },
): Promise<{ costSheets: Record<string, unknown>[] }> {
  const p = getProductsFCDataSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('product_cost_sheets')
    .select(FC_COST_SHEETS_COLUMNS)
    .eq('store_id', p.storeId)
    .in('product_id', p.productIds)
    .is('deleted_at', null);

  if (error) throw queryError(error, 'No se pudieron consultar las fichas de costo');
  return { costSheets: (data as Record<string, unknown>[]) || [] };
}

/**
 * Plantilla de costo activa de la tienda (misma selección y maybeSingle que
 * la Query 2 de useProductFCStatus; null cuando la tienda no tiene plantilla).
 */
export async function getStoreCostTemplate(
  ctx: InventarioCtx,
  input: { storeId: string },
): Promise<{ costTemplate: Record<string, unknown> | null }> {
  const p = exportCostDataSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('store_cost_templates')
    .select(FC_TEMPLATE_COLUMNS)
    .eq('store_id', p.storeId)
    .maybeSingle();

  if (error) throw queryError(error, 'No se pudo consultar la plantilla de costo');
  return { costTemplate: (data as Record<string, unknown> | null) ?? null };
}

// ─────────────────────────────────────────────────────────────────────────────
// INCREMENTO 3 (ADNEGOCIO-ARCH-INVENTORY-PILOT-003) — ajustes de inventario.
// Migra las escrituras del flujo de ajustes al servidor:
//  - W1 crear borrador: era 2 INSERT independientes del navegador (cabecera +
//    líneas SIN transacción). Aquí: UNA SOLA unidad transaccional vía la RPC
//    create_inventory_adjustment_draft (migración 20261204150000, SECURITY
//    INVOKER — cabecera y líneas en una transacción; si una línea falla, NADA
//    se crea). RLS de ambas tablas aplica con el JWT del usuario; sin cliente
//    privilegiado. Evidencia E2E: el insert anidado PostgREST NO es viable en
//    este esquema (CI 47203315558) — el plan B del diagnóstico es la RPC.
//  - W2/W5 confirmar, W3 anular, W4 ajuste rápido: las RPC existentes
//    (confirm_inventory_adjustment / void_inventory_adjustment /
//    perform_inventory_adjustment) ya son transacciones reales de la base de
//    datos (FOR UPDATE + estados fail-closed + auditoría transaccional). La
//    puerta las invoca con el JWT del usuario y NO las reimplementa: la
//    barrera final sigue siendo la misma que hoy.
//  - L1 listado y L2 búsqueda: mismas columnas/filtros/órdenes que la vista.
//
// Semántica preservada (ver DIAGNOSTICO PILOT-003 §3-§5):
//  - El actor real lo fija el SERVIDOR (auth.uid() dentro de las RPC /
//    created_by = sesión). El p_user_id del navegador ya no viaja (para la
//    RPC de ajuste rápido, la firma exige p_user_id y lo toma de la sesión —
//    para callers authenticated la RPC siempre usa auth.uid(), v2_12_9).
//  - Autorización: assertStoreAccess (membresía activa) como pre-verificación
//    + los guards internos de las RPC (has_store_role_as / has_store_access_as)
//    como barrera final, acotados a la tienda DEL DOCUMENTO.
//  - Transiciones de estado: trigger V2.11 + checks de las RPC intactos
//    (pending → confirmed|voided|reversed; nada se ejecuta fuera de estado).
// ─────────────────────────────────────────────────────────────────────────────

/** Selección EXACTA del listado histórico de InventoryAdjustmentsView. */
const ADJUSTMENTS_LIST_SELECT =
  '*, items:inventory_adjustment_items(*, products(name, sku)), creator:profiles!fk_created_by(full_name), source_physical_inventory:physical_inventories(pi_number, cutoff_date, blind_mode)';

/**
 * Listado de ajustes documentales (100 recientes por defecto) — misma
 * selección, mismo orden y mismo filtro de tienda que el queryFn histórico.
 */
export async function listAdjustments(
  ctx: InventarioCtx,
  input: { storeId: string; limit?: number },
): Promise<{ adjustments: Record<string, unknown>[] }> {
  const p = listAdjustmentsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('inventory_adjustments')
    .select(ADJUSTMENTS_LIST_SELECT)
    .eq('store_id', p.storeId)
    .order('created_at', { ascending: false })
    .limit(p.limit);

  if (error) throw queryError(error, 'No se pudieron consultar los ajustes');
  return { adjustments: (data as Record<string, unknown>[]) || [] };
}

/** Columnas de la búsqueda de productos del modal de ajuste. */
const ADJUSTMENT_SEARCH_COLUMNS = 'id, name, sku, stock_current, cost_average';

/**
 * Búsqueda de productos (nombre/SKU) para el modal de creación de ajustes.
 * El término del navegador NUNCA se interpola crudo en el filtro `or()`:
 * se le retiran los caracteres que PostgREST interpreta (`,`, `(`, `)`, `%`)
 * — paridad con los términos normales y fail-closed ante filtros manipulados.
 */
export async function searchAdjustmentProducts(
  ctx: InventarioCtx,
  input: { storeId: string; searchTerm: string; limit?: number },
): Promise<{ products: Record<string, unknown>[] }> {
  const p = searchAdjustmentProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const sanitized = p.searchTerm.replace(/[,()%]/g, ' ').trim();
  if (!sanitized) {
    return { products: [] };
  }

  const { data, error } = await ctx.db
    .from('products')
    .select(ADJUSTMENT_SEARCH_COLUMNS)
    .eq('store_id', p.storeId)
    .or(`name.ilike.%${sanitized}%,sku.ilike.%${sanitized}%`)
    .limit(p.limit);

  if (error) throw queryError(error, 'No se pudo buscar productos');
  return { products: (data as Record<string, unknown>[]) || [] };
}

/**
 * Estado mínimo que la puerta necesita de un ajuste antes de una operación
 * de estado (fail-closed con errores limpios; la SELECT está acotada por RLS
  * a las tiendas del usuario — un documento ajeno NO revela su existencia).
 */
const ADJUSTMENT_STATE_SELECT = 'id, store_id, status';

/**
 * Carga el estado de un ajuste con RLS y verifica coherencia con el storeId
 * declarado: 404 si no es visible (inexistente o de otra tienda), 403 si el
 * storeId del navegador apunta a otra tienda con acceso del usuario (el
 * documento manda — un storeId del navegador nunca redefine la autorización).
 */
async function loadAdjustmentState(
  ctx: InventarioCtx,
  adjustmentId: string,
  storeId: string,
): Promise<{ id: string; store_id: string; status: string }> {
  const { data, error } = await ctx.db
    .from('inventory_adjustments')
    .select(ADJUSTMENT_STATE_SELECT)
    .eq('id', adjustmentId)
    .maybeSingle();

  if (error) throw queryError(error, 'No se pudo consultar el ajuste');
  if (!data) {
    throw new InventarioError(
      404,
      'ERR_NOT_FOUND',
      'El ajuste no existe (o pertenece a otra tienda)',
    );
  }
  const row = data as { id: string; store_id: string; status: string };
  if (row.store_id !== storeId) {
    throw new InventarioError(
      403,
      'ERR_UNAUTHORIZED',
      'El ajuste no pertenece a la tienda indicada',
    );
  }
  return row;
}

/**
 * Traduce el error de una RPC de ajustes a InventarioError con código
 * estable — el MENSAJE original se preserva íntegro porque la UI mapea
 * marcadores conocidos (ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED,
 * ERR_NOT_PENDING, ERR_BACKDATED_DOCUMENT) a textos comprensibles.
 */
function rpcAdjustmentError(error: { message?: string } | null | undefined, fallback: string): InventarioError {
  const msg = error?.message || fallback;
  if (msg.includes('ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED')) {
    return new InventarioError(403, 'ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED', msg);
  }
  if (msg.includes('ERR_NOT_PENDING')) {
    return new InventarioError(409, 'ERR_NOT_PENDING', msg);
  }
  if (msg.includes('ERR_UNAUTHENTICATED')) {
    return new InventarioError(401, 'ERR_UNAUTHENTICATED', msg);
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return new InventarioError(403, 'ERR_UNAUTHORIZED', msg);
  }
  if (msg.includes('ERR_ADJUSTMENT_NOT_FOUND')) {
    return new InventarioError(404, 'ERR_ADJUSTMENT_NOT_FOUND', msg);
  }
  if (msg.includes('ERR_PRODUCT_NOT_FOUND_IN_STORE') || msg.includes('ERR_INSUFFICIENT_STOCK')) {
    return new InventarioError(400, 'ERR_VALIDATION', msg);
  }
  if (msg.includes('ERR_BACKDATED_DOCUMENT') || msg.includes('validate_operation_date')) {
    return new InventarioError(400, 'ERR_BACKDATED_DOCUMENT', msg);
  }
  return queryError(error, fallback);
}

/**
 * Crea el borrador de ajuste como UNA SOLA unidad transaccional vía la RPC
 * `create_inventory_adjustment_draft` (migración 20261204150000, SECURITY
 * INVOKER): cabecera + líneas dentro de UNA transacción de PostgreSQL — un
 * fallo en cualquier punto revierte TODO; jamás cabeceras huérfanas
 * (garantías 1-3 y 6 de la misión). El actor real es auth.uid() dentro de la
 * RPC; las políticas RLS de ambas tablas aplican con el JWT del usuario.
 *
 * Verificaciones previas en la puerta (fail-closed con errores limpios, la
 * única mutación sigue siendo la RPC): membresía de la tienda
 * (assertStoreAccess) y pertenencia de productos a la tienda.
 *
 * VENTANA DE DESPLIEGUE (degradación documentada, patrón Recepciones):
 * mientras la migración 20261204150000 no esté aplicada en PRODUCCIÓN
 * (pendiente de autorización explícita del propietario — misión §7), la RPC
 * no existe allí (PostgREST PGRST202) y la puerta degrada a la secuencia con
 * limpieza compensatoria (cabecera → líneas; si las líneas fallan, la
 * cabecera se elimina). El mismo flujo en el proyecto E2E aislado y en
 * cualquier entorno con la migración aplicada corre SIEMPRE la unidad
 * transaccional. El fallback queda registrado con logger.error para su
 * seguimiento; NO es una simulación de atomicidad aceptada como solución,
 * sino la degradación transitoria hasta la aplicación del SQL por el
 * propietario.
 */
export async function createAdjustmentDraft(
  ctx: InventarioCtx,
  input: {
    storeId: string;
    reason: 'STOCKTAKE_SHRINKAGE' | 'STOCKTAKE_SURPLUS' | 'DAMAGED_GOODS' | 'OTHER';
    notes: string;
    items: Array<{ product_id: string; expected_quantity: number; counted_quantity: number }>;
  },
): Promise<{ id: string; status: string; itemsCount: number; atomic: boolean }> {
  const p = createAdjustmentDraftSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Verificación de pertenencia de productos (SELECT acotada por RLS; una
  // lista incompleta ⇒ producto ajeno o inexistente).
  const productIds = p.items.map((i) => i.product_id);
  const { data: owned, error: ownedErr } = await ctx.db
    .from('products')
    .select('id')
    .eq('store_id', p.storeId)
    .in('id', productIds);
  if (ownedErr) throw queryError(ownedErr, 'No se pudieron validar los productos del ajuste');
  const ownedIds = new Set(((owned as Array<{ id: string }>) || []).map((r) => r.id));
  const missing = productIds.filter((id) => !ownedIds.has(id));
  if (missing.length > 0) {
    throw new InventarioError(
      404,
      'ERR_NOT_FOUND',
      'Hay productos que no existen en la tienda indicada (o no tienes acceso a ellos)',
    );
  }

  // Unidad transaccional (PILOT-003): la RPC crea cabecera + líneas en una
  // transacción con el actor de la sesión.
  const { data, error } = await ctx.db.rpc('create_inventory_adjustment_draft', {
    p_store_id: p.storeId,
    p_reason: p.reason,
    p_notes: p.notes,
    p_items: p.items,
  });

  if (!error && data) {
    const row = data as { id: string; status: string; items_count: number };
    return { id: row.id, status: row.status, itemsCount: Number(row.items_count ?? p.items.length), atomic: true };
  }

  // Ventana de despliegue: la RPC aún no existe en este entorno (PGRST202) →
  // degradación documentada al patrón Recepciones (secuencia con limpieza
  // compensatoria). El fallo de las líneas elimina la cabecera (sin huérfanos
  // persistentes) y el error se propaga.
  const code = (error as { code?: string } | null)?.code ?? '';
  if (code === 'PGRST202' || (error?.message || '').includes('Could not find the function')) {
    logger.error('INVENTORY', 'ADJUSTMENT_DRAFT_RPC_MISSING_FALLBACK', {
      storeId: p.storeId,
      items: p.items.length,
      motivo: 'create_inventory_adjustment_draft no existe en este entorno (migración 20261204150000 pendiente de aplicación)',
    });
    return createAdjustmentDraftFallback(ctx, p);
  }

  throw rpcAdjustmentError(error, 'No se pudo crear el borrador del ajuste');
}

/**
 * Degradación transitoria (patrón Recepciones, misma secuencia que la puerta
 * de borradores de recepciones): cabecera → líneas; si las líneas fallan, la
 * cabecera se elimina (limpieza compensatoria) y el error se propaga. Solo se
 * alcanza mientras la RPC transaccional no esté aplicada en el entorno.
 */
async function createAdjustmentDraftFallback(
  ctx: InventarioCtx,
  p: { storeId: string; reason: string; notes: string; items: Array<{ product_id: string; expected_quantity: number; counted_quantity: number }> },
): Promise<{ id: string; status: string; itemsCount: number; atomic: boolean }> {
  const { data: adj, error: headerErr } = await ctx.db
    .from('inventory_adjustments')
    .insert({
      store_id: p.storeId,
      created_by: ctx.session.user.id,
      status: 'pending',
      reason: p.reason,
      notes: p.notes,
    })
    .select('id, status')
    .single();
  if (headerErr || !adj) throw queryError(headerErr, 'No se pudo crear el borrador del ajuste');

  const { error: itemsErr } = await ctx.db.from('inventory_adjustment_items').insert(
    p.items.map((i) => ({
      adjustment_id: (adj as { id: string }).id,
      product_id: i.product_id,
      expected_quantity: i.expected_quantity,
      counted_quantity: i.counted_quantity,
    })),
  );
  if (itemsErr) {
    // Limpieza compensatoria: la unidad funcional no queda a medias.
    await ctx.db.from('inventory_adjustments').delete().eq('id', (adj as { id: string }).id);
    throw queryError(itemsErr, 'No se pudo crear el borrador del ajuste');
  }
  return {
    id: (adj as { id: string }).id,
    status: (adj as { status: string }).status,
    itemsCount: p.items.length,
    atomic: false,
  };
}

/** Respuesta de la RPC confirm_inventory_adjustment (jsonb). */
interface ConfirmAdjustmentResult {
  status: string;
  id: string;
  items_applied: number;
}

/**
 * Confirma un ajuste pendiente — la RPC `confirm_inventory_adjustment`
 * (migración 20261126170000, INV-005) ejecuta DENTRO de su propia
 * transacción: lock FOR UPDATE, guard de rol de gestión en la tienda del
 * documento, aplicación de stock + kardex por línea, cambio de estado y
 * auditoría `ADJUSTMENT_CONFIRMED` (un fallo de auditoría revierte todo).
 * La puerta verifica membresía y estado ANTES (errores limpios) y reenvía la
 * decisión a la RPC con el JWT del usuario (que re-verifica todo post-lock).
 * El actor registrado es `auth.uid()` — no se reenvía p_user_id del navegador.
 */
export async function confirmAdjustment(
  ctx: InventarioCtx,
  input: { adjustmentId: string; storeId: string },
): Promise<{ status: string; id: string; itemsApplied: number }> {
  const p = confirmAdjustmentSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const adj = await loadAdjustmentState(ctx, p.adjustmentId, p.storeId);
  if (adj.status !== 'pending') {
    throw new InventarioError(
      409,
      'ERR_NOT_PENDING',
      `El ajuste ya no está pendiente (estado actual: ${adj.status}) — refresca la lista`,
    );
  }

  const { data, error } = await ctx.db.rpc('confirm_inventory_adjustment', {
    p_adjustment_id: p.adjustmentId,
  });
  if (error) throw rpcAdjustmentError(error, 'No se pudo confirmar el ajuste');

  const result = (data as ConfirmAdjustmentResult) || { status: 'success', id: p.adjustmentId, items_applied: 0 };
  return {
    status: result.status,
    id: result.id ?? p.adjustmentId,
    itemsApplied: Number(result.items_applied ?? 0),
  };
}

/**
 * Anula un ajuste pendiente (sin efecto en stock) — la RPC
 * `void_inventory_adjustment` mantiene su transacción, lock y guard de
 * acceso por tienda del documento. Paridad estricta: sin auditoría nueva
 * (la RPC vigente no audita la anulación).
 */
export async function voidAdjustment(
  ctx: InventarioCtx,
  input: { adjustmentId: string; storeId: string },
): Promise<{ status: string; id: string; newStatus: string }> {
  const p = voidAdjustmentSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  await loadAdjustmentState(ctx, p.adjustmentId, p.storeId);

  const { data, error } = await ctx.db.rpc('void_inventory_adjustment', {
    p_adjustment_id: p.adjustmentId,
  });
  if (error) throw rpcAdjustmentError(error, 'No se pudo anular el ajuste');

  const result = (data as { status?: string; id?: string; new_status?: string }) || {};
  return {
    status: result.status ?? 'success',
    id: result.id ?? p.adjustmentId,
    newStatus: result.new_status ?? 'voided',
  };
}

/** Respuesta de la RPC perform_inventory_adjustment (contrato vigente v2.5.5). */
interface PerformAdjustmentResult {
  success: boolean;
  new_stock: number;
  new_cost_average: number;
}

/**
 * Ajuste rápido de un producto — MISMA RPC canónica que el flujo online
 * histórico y que la cola offline (/api/sync/batch case `adjustment`), con
 * los MISMOS parámetros p_* (el contrato quickAdjustStockSchema espeja
 * performInventoryAdjustmentParamsSchema). p_user_id viaja desde la SESIÓN
 * del servidor (la firma de la RPC lo exige para la resolución de overloads;
 * para callers authenticated la RPC siempre usa auth.uid() desde v2_12_9 —
 * el valor no altera el actor efectivo). La fecha de operación viaja íntegra
 * para el forward-only locking.
 *
 * PILOT-008: el evento de auditoría `stock_adjustment` se registra AQUÍ
 * (server-side, actor = sesión) con los valores REALES de la RPC. Antes lo
 * insertaba el hook useInventory desde el navegador con placeholders
 * oldStock=0/newStock=0 — el visor de Auditoría mostraba «De 0 a 0 unidades».
 * Política de fallo: no bloqueante (el ajuste ya está confirmado), con
 * observabilidad server-side del error de auditoría.
 */
export async function quickAdjustStock(
  ctx: InventarioCtx,
  input: {
    storeId: string;
    productId: string;
    quantityDelta: number;
    unitCostAdjustment?: number | null;
    reason: string;
    operationDate?: string;
  },
): Promise<{ success: boolean; new_stock: number; new_cost_average: number }> {
  const p = quickAdjustStockSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('perform_inventory_adjustment', {
    p_product_id: p.productId,
    p_store_id: p.storeId,
    p_user_id: ctx.session.user.id,
    p_quantity_delta: p.quantityDelta,
    p_unit_cost_adjustment: p.unitCostAdjustment ?? null,
    p_reason: p.reason,
    p_operation_date: p.operationDate ?? null,
  });
  if (error) throw rpcAdjustmentError(error, 'No se pudo aplicar el ajuste de inventario');

  const result = (data as PerformAdjustmentResult) || null;
  if (!result) {
    throw new InventarioError(500, 'ERR_QUERY', 'La RPC de ajuste no devolvió resultado');
  }

  // PILOT-008: auditoría server-side del ajuste con los valores reales
  // (old = new − Δ). No bloqueante — el ajuste ya está confirmado.
  try {
    await logStockAdjustment(ctx.session.user.id, {
      productId: p.productId,
      storeId: p.storeId,
      oldStock: Number(result.new_stock) - p.quantityDelta,
      newStock: Number(result.new_stock),
      reason: p.reason,
    });
  } catch (auditErr) {
    console.error('[inventario-gateway] stock_adjustment audit failed (no bloqueante):', auditErr);
  }

  return {
    success: Boolean(result.success),
    new_stock: Number(result.new_stock),
    new_cost_average: Number(result.new_cost_average),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// INCREMENTO 4 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004) — Vales de Salida.
// Migra el subdominio Vales de Salida a esta puerta:
//  - L1 listado documental (issue_slips con embeds exactos de la vista).
//  - E2 confirmación de vale «En Revisión»: la RPC confirm_vale_salida
//    (20261031120100 §3) ES la unidad transaccional — lock FOR UPDATE del
//    slip (confirmar/anular concurrentes → exactamente uno gana; la segunda
//    confirmación ve estado avanzado → ERR_NOT_PENDING, jamás doble
//    descuento), guard has_store_access_as sobre la tienda DEL documento,
//    validate_operation_date forward-only, costo re-leído con FOR UPDATE,
//    descuento de OT vía withdraw_production_item_v3 (exactamente una vez —
//    dentro de la misma transacción), movimientos issue_slip_out, transición
//    pending→completed y auditoría CONFIRM_VALE_SALIDA. La puerta la invoca
//    con el JWT del usuario y NO la reimplementa.
//  - E3 anulación de vale «En Revisión»: la RPC void_vale_salida (§4) —
//    jamás toca stock (un vale pending nunca movió), defense-in-depth contra
//    movimientos ligados, transición pending→voided con motivo y auditoría.
//  - L4 movimientos del vale (detalle), L5/L6 OTs activas y sus items
//    (modal de creación + panel de Vender), L7 stock vigente por lote
//    (hidratación de líneas en modo edición).
// El p_user_id de las RPC solo es relevante para service_role: con el JWT del
// usuario el actor SIEMPRE es auth.uid() (paridad con la UI histórica).
// ─────────────────────────────────────────────────────────────────────────────

/** Selección EXACTA del listado histórico de ValesSalidaView (FK hints por
 *  constraint — 3 FKs hacia profiles desambiguadas; PGRST201 intacto). */
const VALES_LIST_SELECT =
  '*, items:issue_slip_items(*, products(name, sku, unit_of_measure)), creator:profiles!issue_slips_created_by_fkey(full_name), voider:profiles!issue_slips_voided_by_fkey(full_name), confirmer:profiles!issue_slips_confirmed_by_fkey(full_name), production_orders(order_number, order_type)';

/**
 * Página de vales de la tienda — misma selección, mismo orden cronológico
 * descendente y misma paginación por rango que el queryFn de la vista. El
 * filtro opcional de estado se resuelve EN LA FUENTE (server-side); sin él,
 * todos los estados (comportamiento histórico «all»).
 */
export async function listValeSalidas(
  ctx: InventarioCtx,
  input: { storeId: string; status?: 'pending' | 'completed' | 'voided' | 'reversed' | null; from?: number; to?: number },
): Promise<{ vales: Record<string, unknown>[]; hasMore: boolean }> {
  const p = listValeSalidasSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  let query = ctx.db
    .from('issue_slips')
    .select(VALES_LIST_SELECT)
    .eq('store_id', p.storeId)
    .order('created_at', { ascending: false })
    .range(p.from, p.to);
  if (p.status) query = query.eq('status', p.status);

  const { data, error } = await query;
  if (error) throw queryError(error, 'No se pudieron consultar los vales de salida');
  const vales = (data as Record<string, unknown>[]) || [];
  // Contrato de la vista: hasMore = la página llegó llena (paginación «Cargar
  // más» idéntica a la del queryFn histórico).
  const pageSize = p.to - p.from + 1;
  return { vales, hasMore: vales.length === pageSize };
}

/** Estado mínimo del vale para pre-verificaciones fail-closed de la puerta. */
const VALE_STATE_SELECT = 'id, store_id, status';

/**
 * Carga el estado de un vale con RLS y verifica coherencia con el storeId
 * declarado: 404 si no es visible (inexistente o ajeno — RLS no revela su
 * existencia), 403 si el storeId del navegador apunta a otra tienda del
 * usuario (el documento manda).
 */
async function loadValeState(
  ctx: InventarioCtx,
  slipId: string,
  storeId: string,
): Promise<{ id: string; store_id: string; status: string }> {
  const { data, error } = await ctx.db
    .from('issue_slips')
    .select(VALE_STATE_SELECT)
    .eq('id', slipId)
    .maybeSingle();

  if (error) throw queryError(error, 'No se pudo consultar el vale');
  if (!data) {
    throw new InventarioError(
      404,
      'ERR_NOT_FOUND',
      'El vale no existe (o pertenece a otra tienda)',
    );
  }
  const row = data as { id: string; store_id: string; status: string };
  if (row.store_id !== storeId) {
    throw new InventarioError(
      403,
      'ERR_UNAUTHORIZED',
      'El vale no pertenece a la tienda indicada',
    );
  }
  return row;
}

/**
 * Traduce el error de una RPC de vales a InventarioError con código estable —
 * el MENSAJE original se preserva íntegro porque la UI mapea marcadores
 * conocidos (ERR_NOT_PENDING, ERR_SLIP_NOT_FOUND, ERR_REASON_REQUIRED…).
 */
function rpcValeError(error: { message?: string } | null | undefined, fallback: string): InventarioError {
  const msg = error?.message || fallback;
  if (msg.includes('ERR_NOT_PENDING')) {
    return new InventarioError(409, 'ERR_NOT_PENDING', msg);
  }
  if (msg.includes('ERR_SLIP_NOT_FOUND')) {
    return new InventarioError(404, 'ERR_SLIP_NOT_FOUND', msg);
  }
  if (msg.includes('ERR_REASON_REQUIRED')) {
    return new InventarioError(400, 'ERR_REASON_REQUIRED', msg);
  }
  if (msg.includes('ERR_UNAUTHENTICATED')) {
    return new InventarioError(401, 'ERR_UNAUTHENTICATED', msg);
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return new InventarioError(403, 'ERR_UNAUTHORIZED', msg);
  }
  if (msg.includes('ERR_SLIP_HAS_MOVEMENTS')) {
    return new InventarioError(409, 'ERR_SLIP_HAS_MOVEMENTS', msg);
  }
  return queryError(error, fallback);
}

/** Respuesta de la RPC confirm_vale_salida (jsonb). */
interface ConfirmValeSalidaResult {
  status: string;
  slip_id: string;
  slip_number: string;
  total_cost: number;
  items_count: number;
}

/**
 * Confirma un vale «En Revisión» — la RPC confirm_vale_salida ejecuta
 * DENTRO de su propia transacción: lock FOR UPDATE del slip, guard de acceso
 * de la tienda del documento, descuento de stock/kardex por línea (costo
 * re-leído con lock), consumo de OT exactamente una vez (líneas con
 * production_order_item_id → withdraw_production_item_v3), transición
 * pending→completed y auditoría CONFIRM_VALE_SALIDA (un fallo revierte
 * TODO). La puerta verifica membresía, coherencia tienda y estado ANTES
 * (errores limpios) y reenvía la decisión a la RPC con el JWT del usuario
 * (que re-verifica todo post-lock). Actor: auth.uid() — p_user_id null,
 * como la UI histórica.
 */
export async function confirmValeSalida(
  ctx: InventarioCtx,
  input: { slipId: string; storeId: string },
): Promise<{ status: string; id: string; slipNumber: string; totalCost: number; itemsCount: number }> {
  const p = confirmValeSalidaSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const vale = await loadValeState(ctx, p.slipId, p.storeId);
  if (vale.status !== 'pending') {
    throw new InventarioError(
      409,
      'ERR_NOT_PENDING',
      `El vale ya no está en revisión (estado actual: ${vale.status}) — refresca la lista`,
    );
  }

  const { data, error } = await ctx.db.rpc('confirm_vale_salida', {
    p_slip_id: p.slipId,
    p_user_id: null,
  });
  if (error) throw rpcValeError(error, 'No se pudo confirmar el vale');

  const result = (data as ConfirmValeSalidaResult) || null;
  if (!result) {
    throw new InventarioError(500, 'ERR_QUERY', 'La RPC de confirmación no devolvió resultado');
  }
  return {
    status: result.status ?? 'success',
    id: result.slip_id ?? p.slipId,
    slipNumber: result.slip_number ?? '',
    totalCost: Number(result.total_cost ?? 0),
    itemsCount: Number(result.items_count ?? 0),
  };
}

/**
 * Anula un vale «En Revisión» — la RPC void_vale_salida mantiene su
 * transacción y lock. Un vale pending NUNCA movió stock: la anulación no
 * toca inventario (defense-in-depth: si existieran movimientos ligados, la
 * RPC rechaza con ERR_SLIP_HAS_MOVEMENTS). Motivo obligatorio.
 */
export async function voidValeSalida(
  ctx: InventarioCtx,
  input: { slipId: string; storeId: string; reason: string },
): Promise<{ status: string; id: string; slipNumber: string; newStatus: string }> {
  const p = voidValeSalidaSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const vale = await loadValeState(ctx, p.slipId, p.storeId);
  if (vale.status !== 'pending') {
    throw new InventarioError(
      409,
      'ERR_NOT_PENDING',
      `Solo se pueden anular vales en revisión (estado actual: ${vale.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('void_vale_salida', {
    p_slip_id: p.slipId,
    p_reason: p.reason,
    p_user_id: null,
  });
  if (error) throw rpcValeError(error, 'No se pudo anular el vale');

  const result = (data as { status?: string; slip_id?: string; slip_number?: string }) || {};
  return {
    status: result.status ?? 'success',
    id: result.slip_id ?? p.slipId,
    slipNumber: result.slip_number ?? '',
    newStatus: 'voided',
  };
}

/** Movimientos de inventario ligados al vale (trazabilidad del detalle). */
const VALE_MOVEMENTS_SELECT =
  'id, created_at, movement_type, quantity_change, reference_doc, product:products(name, sku, unit_of_measure)';

/**
 * Movimientos del vale — espejo EXACTO de useMovimientosVale del detalle
 * (mismo filtro reference_id = slipId, mismo orden ascendente cronológico).
 */
export async function listValeMovements(
  ctx: InventarioCtx,
  input: { slipId: string; storeId: string },
): Promise<{ movements: Record<string, unknown>[] }> {
  const p = listValeMovementsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Coherencia fail-closed: el vale debe existir y pertenecer a la tienda.
  await loadValeState(ctx, p.slipId, p.storeId);

  const { data, error } = await ctx.db
    .from('stock_movements')
    .select(VALE_MOVEMENTS_SELECT)
    .eq('reference_id', p.slipId)
    .order('created_at', { ascending: true });

  if (error) throw queryError(error, 'No se pudieron consultar los movimientos del vale');
  return { movements: (data as Record<string, unknown>[]) || [] };
}

/** Columnas de las OTs — idénticas a la consulta histórica del modal/panel. */
const VALE_PRODUCTION_ORDERS_COLUMNS = 'id, order_number, order_type, status, customer_name';

/**
 * OTs activas de la tienda (approved/in_progress/paused, 50 recientes) —
 * misma selección, filtro y orden que fetchProductionOrders del modal de
 * creación y del panel de Vender (ambos consumidores usan esta operación).
 */
export async function listValeProductionOrders(
  ctx: InventarioCtx,
  input: { storeId: string; limit?: number },
): Promise<{ orders: Record<string, unknown>[] }> {
  const p = listValeProductionOrdersSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('production_orders')
    .select(VALE_PRODUCTION_ORDERS_COLUMNS)
    .eq('store_id', p.storeId)
    .in('status', ['approved', 'in_progress', 'paused'])
    .order('created_at', { ascending: false })
    .limit(p.limit);

  if (error) throw queryError(error, 'No se pudieron consultar las órdenes de producción');
  return { orders: (data as Record<string, unknown>[]) || [] };
}

/** Columnas de los items de OT — idénticas a la consulta histórica. */
const VALE_PRODUCTION_ORDER_ITEMS_COLUMNS = 'id, order_id, product_id, variant_id, budgeted_qty, actual_qty';

/**
 * Items de una OT — espejo de la consulta del modal/panel (mismo filtro por
 * order_id). La OT debe pertenecer a la tienda indicada (fail-closed).
 */
export async function listValeProductionOrderItems(
  ctx: InventarioCtx,
  input: { orderId: string; storeId: string },
): Promise<{ items: Record<string, unknown>[] }> {
  const p = listValeProductionOrderItemsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data: order, error: orderErr } = await ctx.db
    .from('production_orders')
    .select('id, store_id')
    .eq('id', p.orderId)
    .maybeSingle();
  if (orderErr) throw queryError(orderErr, 'No se pudo consultar la orden de producción');
  if (!order) {
    throw new InventarioError(
      404,
      'ERR_NOT_FOUND',
      'La orden de producción no existe (o no tienes acceso a ella)',
    );
  }
  if ((order as { store_id: string }).store_id !== p.storeId) {
    throw new InventarioError(
      403,
      'ERR_UNAUTHORIZED',
      'La orden de producción no pertenece a la tienda indicada',
    );
  }

  const { data, error } = await ctx.db
    .from('production_order_items')
    .select(VALE_PRODUCTION_ORDER_ITEMS_COLUMNS)
    .eq('order_id', p.orderId);

  if (error) throw queryError(error, 'No se pudieron consultar los items de la orden');
  return { items: (data as Record<string, unknown>[]) || [] };
}

/**
 * Stock vigente por lote de productos (hidratación de líneas en modo
 * edición) — espejo de la consulta de inventory del modal: mismas columnas
 * (product_id, quantity) y misma agregación por producto (SUM por tienda,
 * que la vista acumulaba en un Map).
 */
export async function getValeStock(
  ctx: InventarioCtx,
  input: { storeId: string; productIds: string[] },
): Promise<{ stock: Array<{ product_id: string; quantity: number }> }> {
  const p = getValeStockSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('inventory')
    .select('product_id, quantity')
    .eq('store_id', p.storeId)
    .in('product_id', p.productIds);

  if (error) throw queryError(error, 'No se pudo consultar el stock de los productos');
  const rows = (data as Array<{ product_id: string; quantity: number | string }>) || [];
  const stockMap = new Map<string, number>();
  for (const row of rows) {
    stockMap.set(row.product_id, (stockMap.get(row.product_id) ?? 0) + Number(row.quantity ?? 0));
  }
  return { stock: Array.from(stockMap, ([product_id, quantity]) => ({ product_id, quantity })) };
}
