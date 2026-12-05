/**
 * PUERTA DE DATOS POR DOMINIO — Solicitudes de Materiales · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-006)
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para el dominio Solicitudes de
 * Materiales (Modelo SC-2-07, Res. 11/2007 MFP).
 *
 * Reglas innegociables (misión §4/§6/§11):
 *  · Las 6 RPC SECURITY DEFINER existentes SON la barrera transaccional: la
 *    puerta las invoca con el JWT del usuario (actor `auth.uid()`,
 *    `p_user_id: null` — idéntico a la UI histórica y a la doctrina vales).
 *    NADA se reimplementa en TypeScript: estados, locks FOR UPDATE, snapshots
 *    servidor, numeración SM, idempotencia y auditoría viven en la RPC.
 *  · Sin clientes privilegiados como atajo: NO se usa service_role aquí.
 *  · Sin consultas globales accidentales: storeId obligatorio y autorizado
 *    (canViewStore) + coherencia tienda↔documento (loadRequestState) + RLS.
 *  · Sin RPC arbitrarias desde el cliente: mapa explícito de operaciones.
 *  · Confirmar NO toca inventario (documento logístico; semántica preservada).
 *  · Confirm refuerza SERVER-SIDE el rol documentado del dato 7
 *    (admin/manager/encargado de la tienda — canConfirmMaterialRequestInStore):
 *    la UI ya lo exigía; la puerta cierra la brecha del que llamaba la RPC
 *    directamente con cualquier membresía. La RPC SQL queda INTACTA.
 *
 * QUÉ NO ES
 *  - No conoce HTTP (las rutas son adaptadores delgados).
 *  - No crea/edita productos ni maestros, no mueve stock, no toca precios.
 *  - No debilita el gate temporal: fecha_emision viaja tal cual y la RPC la
 *    valida (CURRENT_DATE ± 6 meses) exactamente como hoy.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore, canConfirmMaterialRequestInStore } from '@/lib/roles';
import {
  MaterialRequestsError,
  listMaterialRequestsSchema,
  getFormDataSchema,
  searchFormProductsSchema,
  createMaterialRequestSchema,
  updateMaterialRequestSchema,
  submitMaterialRequestSchema,
  confirmMaterialRequestSchema,
  reopenMaterialRequestSchema,
  voidMaterialRequestSchema,
  MATERIAL_REQUESTS_PAGE_SIZE,
  FORM_PRODUCT_SEARCH_LIMIT,
  FORM_PRODUCTION_ORDERS_LIMIT,
  type MaterialRequestRow,
  type MaterialRequestRpcResult,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto de ejecución
// ─────────────────────────────────────────────────────────────────────────────

export interface MaterialRequestsCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function materialRequestsCtx(session: AuthenticatedSession): MaterialRequestsCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (el storeId del navegador NUNCA es prueba de autorización)
// ─────────────────────────────────────────────────────────────────────────────

function assertStoreAccess(ctx: MaterialRequestsCtx, storeId: string): void {
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new MaterialRequestsError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda');
}

function queryError(error: { message?: string } | null | undefined, fallback: string): MaterialRequestsError {
  const msg = error?.message || '';
  return new MaterialRequestsError(500, 'ERR_QUERY', msg || fallback);
}

/**
 * Estado mínimo de una solicitud para pre-verificaciones fail-closed de la
 * puerta. La SELECT corre con RLS: un documento ajeno (otra tienda) NO revela
 * su existencia (404); un storeId del navegador que apunte a otra tienda del
 * usuario produce 403 (el documento manda).
 */
const REQUEST_STATE_SELECT = 'id, store_id, status';

async function loadRequestState(
  ctx: MaterialRequestsCtx,
  requestId: string,
  storeId: string,
): Promise<{ id: string; store_id: string; status: string }> {
  const { data, error } = await ctx.db
    .from('material_requests')
    .select(REQUEST_STATE_SELECT)
    .eq('id', requestId)
    .maybeSingle();

  if (error) throw queryError(error, 'No se pudo consultar la solicitud');
  if (!data) {
    throw new MaterialRequestsError(
      404,
      'ERR_REQUEST_NOT_FOUND',
      'La solicitud no existe (o pertenece a otra tienda)',
    );
  }
  const row = data as { id: string; store_id: string; status: string };
  if (row.store_id !== storeId) {
    throw new MaterialRequestsError(
      403,
      'ERR_UNAUTHORIZED',
      'La solicitud no pertenece a la tienda indicada',
    );
  }
  return row;
}

/**
 * Traduce el error de una RPC del dominio a MaterialRequestsError con código
 * estable — el MENSAJE original se preserva íntegro porque la UI lo muestra
 * (contiene los marcadores ERR_* que la vista mapea, p. ej.
 * ERR_NOT_DRAFT/ERR_NOT_IN_REVIEW/ERR_NOT_VOIDABLE).
 */
function rpcMaterialRequestError(error: { message?: string } | null | undefined, fallback: string): MaterialRequestsError {
  const msg = error?.message || fallback;
  const table: Array<[string, number, string]> = [
    ['ERR_NOT_DRAFT', 409, 'ERR_NOT_DRAFT'],
    ['ERR_NOT_IN_REVIEW', 409, 'ERR_NOT_IN_REVIEW'],
    ['ERR_NOT_VOIDABLE', 409, 'ERR_NOT_VOIDABLE'],
    ['ERR_REQUEST_NOT_FOUND', 404, 'ERR_REQUEST_NOT_FOUND'],
    ['ERR_UNAUTHORIZED', 403, 'ERR_UNAUTHORIZED'],
    ['ERR_UNAUTHENTICATED', 401, 'ERR_UNAUTHENTICATED'],
    ['ERR_REASON_REQUIRED', 400, 'ERR_REASON_REQUIRED'],
    ['ERR_EMPTY_ITEMS', 400, 'ERR_EMPTY_ITEMS'],
    ['ERR_AREA_REQUIRED', 400, 'ERR_AREA_REQUIRED'],
    ['ERR_WAREHOUSE_NAME_REQUIRED', 400, 'ERR_WAREHOUSE_NAME_REQUIRED'],
    ['ERR_WAREHOUSE_NOT_FOUND', 404, 'ERR_WAREHOUSE_NOT_FOUND'],
    ['ERR_ORDER_NOT_FOUND', 404, 'ERR_ORDER_NOT_FOUND'],
    ['ERR_PRODUCT_NOT_FOUND', 404, 'ERR_PRODUCT_NOT_FOUND'],
    ['ERR_DUPLICATE_PRODUCT', 409, 'ERR_DUPLICATE_PRODUCT'],
    ['ERR_INVALID_QUANTITY', 400, 'ERR_INVALID_QUANTITY'],
    ['ERR_FUTURE_DATED_DOCUMENT', 422, 'ERR_FUTURE_DATED_DOCUMENT'],
    ['ERR_BACKDATED_DOCUMENT', 422, 'ERR_BACKDATED_DOCUMENT'],
  ];
  for (const [marker, status, code] of table) {
    if (msg.includes(marker)) {
      return new MaterialRequestsError(status, code, msg);
    }
  }
  return queryError(error, fallback);
}

/** Valida la respuesta jsonb de una RPC del dominio (contrato estable). */
function parseRpcResult(data: unknown, fallbackMsg: string): MaterialRequestRpcResult {
  const r = data as MaterialRequestRpcResult | null;
  if (!r || typeof r.request_id !== 'string' || typeof r.request_number !== 'string') {
    throw new MaterialRequestsError(500, 'ERR_CONTRACT', fallbackMsg);
  }
  return r;
}

// ─────────────────────────────────────────────────────────────────────────────
// LECTURAS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Embeds EXACTOS de la consulta histórica de MaterialRequestsView (FK hints
 * por constraint — 4 FKs hacia profiles exigen desambiguación). Literal de
 * string (no join) para que los tipos de supabase-js lo resuelvan como la
 * consulta embebida que es.
 */
const MR_LIST_SELECT = '*, items:material_request_items(*), creator:profiles!fk_mr_created_by(full_name), authorizer:profiles!fk_mr_authorized_by(full_name), receiver:profiles!fk_mr_received_by(full_name), voider:profiles!fk_mr_voided_by(full_name), production_orders(order_number, order_type), warehouses(name, code)';

/** Listado documental paginado — espejo EXACTO de la consulta de la vista. */
export async function listMaterialRequests(
  ctx: MaterialRequestsCtx,
  input: { storeId: string; from?: number; to?: number },
): Promise<{ requests: MaterialRequestRow[]; hasMore: boolean }> {
  const p = listMaterialRequestsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('material_requests')
    .select(MR_LIST_SELECT)
    .eq('store_id', p.storeId)
    .order('created_at', { ascending: false })
    .range(p.from, p.to);

  if (error) throw queryError(error, 'No se pudieron consultar las solicitudes');
  const requests = (data as MaterialRequestRow[]) || [];
  // Contrato de la vista: hasMore = la página llegó llena (paginación
  // «Cargar más» idéntica al queryFn histórico).
  const pageSize = p.to - p.from + 1;
  return { requests, hasMore: requests.length === pageSize };
}

/** Columnas de los catálogos del formulario — idénticas a las SELECT históricas. */
const WAREHOUSES_COLUMNS = 'id, name, code';
const PRODUCTION_ORDERS_COLUMNS = 'id, order_number, order_type, status';
const FORM_PRODUCT_COLUMNS = 'id, name, sku, unit_of_measure, stock_current';

/**
 * Catálogos del formulario (las 2 cargas del Promise.all histórico en UNA
 * operación): almacenes activos de la tienda (is_default primero) + OTs
 * activas (approved|in_progress|paused, 50 más recientes).
 */
export async function getFormData(
  ctx: MaterialRequestsCtx,
  input: { storeId: string },
): Promise<{ warehouses: MaterialRequestRow[]; productionOrders: MaterialRequestRow[] }> {
  const p = getFormDataSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Dos consultas acotadas por RLS (mismas columnas/orden/límites que el
  // Promise.all histórico del modal) — el cliente sigue haciendo UNA sola
  // llamada a la puerta.
  const whRes = await ctx.db
    .from('warehouses')
    .select(WAREHOUSES_COLUMNS)
    .eq('store_id', p.storeId)
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .order('name', { ascending: true });
  if (whRes.error) throw queryError(whRes.error, 'No se pudieron consultar los almacenes');

  const poRes = await ctx.db
    .from('production_orders')
    .select(PRODUCTION_ORDERS_COLUMNS)
    .eq('store_id', p.storeId)
    .in('status', ['approved', 'in_progress', 'paused'])
    .order('created_at', { ascending: false })
    .limit(FORM_PRODUCTION_ORDERS_LIMIT);
  if (poRes.error) throw queryError(poRes.error, 'No se pudieron consultar las órdenes de producción');

  return {
    warehouses: (whRes.data as MaterialRequestRow[]) || [],
    productionOrders: (poRes.data as MaterialRequestRow[]) || [],
  };
}

/**
 * Búsqueda de productos del formulario (dato 5) — espejo de la consulta
 * histórica: productos ACTIVOS de la tienda por nombre/SKU, límite 6. El
 * término se sanea (patrón ajustes PILOT-003) antes de construir el filtro
 * or(): nunca se interpola crudo desde el navegador.
 */
export async function searchFormProducts(
  ctx: MaterialRequestsCtx,
  input: { storeId: string; term: string },
): Promise<{ products: MaterialRequestRow[] }> {
  const p = searchFormProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const sanitized = p.term.replace(/[,()%]/g, ' ').trim();
  if (!sanitized) return { products: [] };

  const { data, error } = await ctx.db
    .from('products')
    .select(FORM_PRODUCT_COLUMNS)
    .eq('store_id', p.storeId)
    .eq('is_active', true)
    .or(`name.ilike.%${sanitized}%,sku.ilike.%${sanitized}%`)
    .limit(FORM_PRODUCT_SEARCH_LIMIT);

  if (error) throw queryError(error, 'No se pudo buscar productos');
  return { products: (data as MaterialRequestRow[]) || [] };
}

// ─────────────────────────────────────────────────────────────────────────────
// ESCRITURAS (RPC existentes con JWT del usuario — p_user_id null: auth.uid())
// ─────────────────────────────────────────────────────────────────────────────

/** Payload común create/update → argumentos de las RPC (snake_case). */
function toRpcFormArgs(v: {
  fechaEmision: string;
  warehouseId: string | null;
  almacenNombre: string | null;
  almacenCodigo: string | null;
  entidadCodigo: string | null;
  areaNombre: string;
  areaCodigo: string | null;
  centroCosto: string | null;
  productionOrderId: string | null;
  notes: string;
  items: Array<{ productId: string; quantity: number }>;
}) {
  return {
    p_fecha_emision: v.fechaEmision,
    p_warehouse_id: v.warehouseId,
    p_almacen_nombre: v.warehouseId ? null : v.almacenNombre,
    p_almacen_codigo: v.warehouseId ? null : (v.almacenCodigo || null),
    p_entidad_codigo: v.entidadCodigo || null,
    p_area_nombre: v.areaNombre,
    p_area_codigo: v.areaCodigo || null,
    p_centro_costo: v.centroCosto || null,
    p_production_order_id: v.productionOrderId,
    p_notes: v.notes,
    p_items: v.items.map(it => ({ product_id: it.productId, quantity: it.quantity })),
    p_user_id: null,
  };
}

/** Crea la solicitud en BORRADOR — la RPC ejecuta numeración, snapshots, validaciones e idempotencia en UNA transacción. */
export async function createMaterialRequest(
  ctx: MaterialRequestsCtx,
  input: {
    storeId: string;
    fechaEmision: string;
    warehouseId?: string | null;
    almacenNombre?: string | null;
    almacenCodigo?: string | null;
    entidadCodigo?: string | null;
    areaNombre: string;
    areaCodigo?: string | null;
    centroCosto?: string | null;
    productionOrderId?: string | null;
    notes?: string;
    items: Array<{ productId: string; quantity: number }>;
    idempotencyKey?: string | null;
  },
): Promise<MaterialRequestRpcResult> {
  const p = createMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('create_material_request', {
    p_store_id: p.storeId,
    ...toRpcFormArgs(p),
    p_idempotency_key: p.idempotencyKey || null,
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo guardar la solicitud');
  return parseRpcResult(data, 'Respuesta inesperada de create_material_request');
}

/** Edita una solicitud en BORRADOR — la RPC exige draft con FOR UPDATE y reemplaza líneas transaccionalmente. */
export async function updateMaterialRequest(
  ctx: MaterialRequestsCtx,
  requestId: string,
  input: {
    storeId: string;
    fechaEmision: string;
    warehouseId?: string | null;
    almacenNombre?: string | null;
    almacenCodigo?: string | null;
    entidadCodigo?: string | null;
    areaNombre: string;
    areaCodigo?: string | null;
    centroCosto?: string | null;
    productionOrderId?: string | null;
    notes?: string;
    items: Array<{ productId: string; quantity: number }>;
  },
): Promise<MaterialRequestRpcResult> {
  const p = updateMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Pre-verificación de estado (errores limpios 404/403/409); la RPC revalida
  // TODO post-lock (la fuente de verdad es el estado en la transacción).
  const req = await loadRequestState(ctx, requestId, p.storeId);
  if (req.status !== 'draft') {
    throw new MaterialRequestsError(
      409,
      'ERR_NOT_DRAFT',
      `ERR_NOT_DRAFT: solo se pueden editar solicitudes en borrador (estado actual: ${req.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('update_material_request', {
    p_request_id: requestId,
    ...toRpcFormArgs(p),
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo actualizar la solicitud');
  return parseRpcResult(data, 'Respuesta inesperada de update_material_request');
}

/** Borrador → En Revisión (dato 6: submitted_at). RPC con lock FOR UPDATE. */
export async function submitMaterialRequest(
  ctx: MaterialRequestsCtx,
  requestId: string,
  input: { storeId: string },
): Promise<MaterialRequestRpcResult> {
  const p = submitMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const req = await loadRequestState(ctx, requestId, p.storeId);
  if (req.status !== 'draft') {
    throw new MaterialRequestsError(
      409,
      'ERR_NOT_DRAFT',
      `ERR_NOT_DRAFT: solo se pueden enviar a revisión solicitudes en borrador (estado actual: ${req.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('submit_material_request', {
    p_request_id: requestId,
    p_user_id: null,
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo enviar la solicitud a revisión');
  return parseRpcResult(data, 'Respuesta inesperada de submit_material_request');
}

/**
 * En Revisión → Confirmada (datos 7 y 8: funcionario que autoriza y empleado
 * que recibe). Además de la membresía, la puerta exige el ROL documentado del
 * dato 7 (admin/manager/encargado de la tienda — admin/superadmin global):
 * la UI ya lo restringía así; esto cierra la brecha del llamada-directa-RPC.
 * La RPC revalida acceso post-lock. SIN efectos de stock (semántica actual).
 */
export async function confirmMaterialRequest(
  ctx: MaterialRequestsCtx,
  requestId: string,
  input: { storeId: string },
): Promise<MaterialRequestRpcResult> {
  const p = confirmMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);
  if (!canConfirmMaterialRequestInStore(ctx.session.user, p.storeId)) {
    throw new MaterialRequestsError(
      403,
      'ERR_CONFIRM_ROLE_REQUIRED',
      'La confirmación requiere nivel admin, manager o encargado de la tienda (dato 7 del SC-2-07)',
    );
  }

  const req = await loadRequestState(ctx, requestId, p.storeId);
  if (req.status !== 'in_review') {
    throw new MaterialRequestsError(
      409,
      'ERR_NOT_IN_REVIEW',
      `ERR_NOT_IN_REVIEW: solo se pueden confirmar solicitudes en revisión (estado actual: ${req.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('confirm_material_request', {
    p_request_id: requestId,
    p_user_id: null,
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo confirmar la solicitud');
  return parseRpcResult(data, 'Respuesta inesperada de confirm_material_request');
}

/** En Revisión → Borrador (devolución para corrección; motivo + contador). */
export async function reopenMaterialRequest(
  ctx: MaterialRequestsCtx,
  requestId: string,
  input: { storeId: string; reason: string },
): Promise<MaterialRequestRpcResult> {
  const p = reopenMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const req = await loadRequestState(ctx, requestId, p.storeId);
  if (req.status !== 'in_review') {
    throw new MaterialRequestsError(
      409,
      'ERR_NOT_IN_REVIEW',
      `ERR_NOT_IN_REVIEW: solo se pueden devolver a borrador las solicitudes en revisión (estado actual: ${req.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('reopen_material_request', {
    p_request_id: requestId,
    p_reason: p.reason,
    p_user_id: null,
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo devolver la solicitud a borrador');
  return parseRpcResult(data, 'Respuesta inesperada de reopen_material_request');
}

/** Borrador|En Revisión → Anulada (motivo obligatorio; jamás se borra). */
export async function voidMaterialRequest(
  ctx: MaterialRequestsCtx,
  requestId: string,
  input: { storeId: string; reason: string },
): Promise<MaterialRequestRpcResult> {
  const p = voidMaterialRequestSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const req = await loadRequestState(ctx, requestId, p.storeId);
  if (req.status !== 'draft' && req.status !== 'in_review') {
    throw new MaterialRequestsError(
      409,
      'ERR_NOT_VOIDABLE',
      `ERR_NOT_VOIDABLE: solo se pueden anular solicitudes en borrador o en revisión (estado actual: ${req.status})`,
    );
  }

  const { data, error } = await ctx.db.rpc('void_material_request', {
    p_request_id: requestId,
    p_reason: p.reason,
    p_user_id: null,
  });
  if (error) throw rpcMaterialRequestError(error, 'No se pudo anular la solicitud');
  return parseRpcResult(data, 'Respuesta inesperada de void_material_request');
}

// Re-export para las rutas (parámetros de página del listado).
export { MATERIAL_REQUESTS_PAGE_SIZE };
