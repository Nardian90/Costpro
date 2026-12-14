/**
 * PUERTA DE DATOS POR DOMINIO — Recepciones · service.ts
 * (ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001)
 * ============================================================================
 * «Una sola puerta de datos por dominio» — primer dominio piloto.
 *
 * QUÉ ES ESTE ARCHIVO
 *  La única implementación de las operaciones del dominio Recepciones.
 *  Encadena por operación: VALIDAR (zod) → AUTORIZAR (roles.ts /
 *  reception-authorization / membresías de la sesión) → EJECUTAR (cliente
 *  Supabase DEL USUARIO → RLS aplica) → AUDITAR (auditService server-side)
 *  → DEVOLVER TIPOS DEL DOMINIO.
 *
 * QUÉ NO ES
 *  - No define política nueva: reutiliza la existente (objetivo 3).
 *  - No puentea RLS: TODAS las operaciones corren con el JWT del usuario
 *    (`getSupabaseForSession`). El cliente privilegiado NO se usa aquí
 *    (objetivo 7) — las RPC SECURITY DEFINER resuelven internamente lo que
 *    necesitan, con sus propios gates en la BD.
 *  - No conoce HTTP: las rutas API son adaptadores delgados que traducen
 *    RecepcionesError → respuestas con códigos estables.
 *
 * BARRERAS (defense in depth, de fuera hacia dentro):
 *  1. Ruta API (withAuth / withStoreAccess / withSecurity).
 *  2. Esta puerta (membresía + política de dominio por operación).
 *  3. RLS en PostgreSQL (fila a fila).
 *  4. RPC SECURITY DEFINER con gates propios (can_create_reception,
 *     can_manage_reception, guards de estado).
 *  5. Trigger de inmutabilidad (20261114160000): las líneas de una
 *     recepción confirmada/anulada/revertida son inmutables en la BD —
 *     la tasa de cambio histórica NO puede alterarse por esta ni por
 *     ninguna vía silenciosa (misión FASE 7).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
// EXCEPCIÓN PRIVILEGIADA JUSTIFICADA (objetivo 7): las RPC update_receipt_item_tasa
// está REVOKEada de `authenticated` y concedida SOLO a service_role (hardening
// 20260902000002 — el navegador jamás puede ejecutarla). La puerta la invoca
// desde el servidor con el actor de la sesión (p_user_id); la RPC revalida
// el gate CP-BRA-R06 con ese actor (creador/superadmin) por dentro.
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { canViewStore } from '@/lib/roles';
import {
  sessionCanCreateReception,
  sessionCanManageReception,
} from '@/lib/reception-authorization';
import { validateReceiptItemsTasa, validateReceiptItemTasa } from '@/lib/receipt-items-validation';
import { isAdminLevel } from '@/lib/roles';
// PILOT-008: la auditoría server-side vive en el servicio canónico exclusivamente
// server-side src/server/audit/service.ts (actor = sesión; sin inserts desde navegador).
import { logReceptionCreated, logReceptionUpdated } from '@/server/audit/service';
import { logger } from '@/lib/logger';
import type { ReceptionProductLine } from '@/lib/receptions/product-lines';
import type {
  Sc204SourceData,
  Sc204SourceItem,
} from '@/lib/legal/sc204';
import {
  fetchMovimientosPorProducto,
  calcularSaldoPosterior,
  movimientosDeRecepcion,
  type SaldoPosteriorMovement,
  type SaldoPosteriorResultado,
} from '@/lib/inventory/saldo-posterior';
import {
  RecepcionesError,
  listReceiptsSchema,
  getReceiptSchema,
  listReceiptProductLinesSchema,
  searchReceptionProductsSchema,
  getReceiptDocumentDataSchema,
  createReceiptDraftSchema,
  confirmReceiptSchema,
  voidReceiptSchema,
  deleteReceiptDraftSchema,
  updateReceiptDraftSchema,
  updateReceiptItemTasaSchema,
  backfillTasasSchema,
  resolveImportRowsSchema,
  type CreateReceiptDraftInput,
  type UpdateReceiptDraftInput,
  type UpdateReceiptItemTasaInput,
  type BackfillTasasInput,
  type ResolveImportRowsInput,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto de ejecución
// ─────────────────────────────────────────────────────────────────────────────

export interface RecepcionesCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function recepcionesCtx(session: AuthenticatedSession): RecepcionesCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización de tienda (contexto determinado por el SERVIDOR)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Un `storeId` enviado por el navegador NUNCA es prueba de autorización
 * (misión §3.4). Esta función verifica el acceso de LECTURA contra la
 * sesión enriquecida por withAuth: rol administrativo de plataforma o
 * membresía ACTIVA en la tienda (misma semántica que canViewStore /
 * withStoreAccess, sin duplicar la política — roles.ts es la fuente).
 */
function assertStoreAccess(ctx: RecepcionesCtx, storeId: string): void {
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new RecepcionesError(
    403,
    'ERR_UNAUTHORIZED',
    'No tienes acceso a esta tienda',
  );
}

/** UUID de sesión válido o null (huecos de identidad no llegan a la BD). */
function sessionUserId(session: AuthenticatedSession): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    session.user.id || '',
  )
    ? session.user.id
    : null;
}

/**
 * Auditoría best-effort con registro estructurado: si la escritura de
 * auditoría falla, la operación de negocio NO se revierte (la trazabilidad
 * primaria de las transiciones vive en los RPC/trigger de la BD), pero el
 * fallo queda registrado con nivel SECURITY para observabilidad — nunca un
 * console.warn silencioso (misión FASE 5).
 */
async function auditSafe(
  evento: string,
  op: () => Promise<void>,
  meta: Record<string, unknown>,
): Promise<void> {
  try {
    await op();
  } catch (e) {
    logger.error('AUDIT', 'RECEPTION_AUDIT_WRITE_FAILED', { evento, ...meta, error: e });
  }
}

/** Traduce un error PostgREST a RecepcionesError con código estable. */
function rpcError(error: { message?: string } | null | undefined, fallback: string): RecepcionesError {
  const msg = error?.message || '';
  return new RecepcionesError(500, 'ERR_RPC', msg || fallback);
}

// ─────────────────────────────────────────────────────────────────────────────
// CONSULTAS (solo lectura — mismas columnas y orden que el flujo histórico)
// ─────────────────────────────────────────────────────────────────────────────

/** Columnas del listado histórico (CP-DOC-SC-DATA-MAPPING-006). */
const RECEIPT_LIST_COLUMNS =
  'id, created_at, total_cost, status, reference_doc, supplier, document_number, supplier_code, supplier_tax_id, reception_date, store_id, user_id, payment_status, paid_amount, due_date, payment_method, paid_at';

const RECEIPTS_LIST_LIMIT = 200;
const RECEPTION_PRODUCT_LINES_LIMIT = 1000;

/**
 * Listado de recepciones de la tienda activa (tope histórico de 200, orden
 * por created_at desc). El aislamiento es doble: filtro explícito por tienda
 * + RLS con el JWT del usuario.
 */
export async function listReceipts(
  ctx: RecepcionesCtx,
  input: { storeId: string },
): Promise<Record<string, unknown>[]> {
  const p = listReceiptsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db
    .from('receipts')
    .select(RECEIPT_LIST_COLUMNS)
    .eq('store_id', p.storeId)
    .order('created_at', { ascending: false })
    .limit(RECEIPTS_LIST_LIMIT);

  if (error) throw rpcError(error, 'No se pudo consultar el listado de recepciones');
  return (data as Record<string, unknown>[]) || [];
}

/**
 * Cabecera + líneas de una recepción. Sirve al detalle del modal y a la
 * apertura desde la pestaña Productos (la cabecera puede estar fuera del
 * tope de 200 del listado). Verifica el acceso a la tienda DEL DOCUMENTO —
 * un id de otra tienda jamás se sirve aunque RLS lo permitiera.
 */
export async function getReceipt(
  ctx: RecepcionesCtx,
  input: { receiptId: string },
): Promise<{ receipt: Record<string, unknown>; items: Record<string, unknown>[] }> {
  const p = getReceiptSchema.parse(input);

  const { data: receipt, error: receiptError } = await ctx.db
    .from('receipts')
    .select('*')
    .eq('id', p.receiptId)
    .maybeSingle();

  if (receiptError) throw rpcError(receiptError, 'No se pudo consultar la recepción');
  if (!receipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  assertStoreAccess(ctx, String((receipt as Record<string, unknown>).store_id || ''));

  const { data: items, error: itemsError } = await ctx.db
    .from('receipt_items')
    .select(
      'id, receipt_id, product_id, quantity, unit_cost, moneda_recepcion, tasa_cambio_recepcion, created_at, products(name, sku, image_url, public_image_url)',
    )
    .eq('receipt_id', p.receiptId);

  if (itemsError) throw rpcError(itemsError, 'No se pudieron consultar las líneas de la recepción');

  return { receipt: receipt as Record<string, unknown>, items: (items as Record<string, unknown>[]) || [] };
}

/**
 * Vista por productos: cada fila es una línea de producto con su documento
 * de origen (receipt_items ⟶ receipts ⟶ products). Mismo contrato que la
 * misión 2026-10-28: join embebido, orden server-side, tope 1000 y
 * reordenamiento estable client-side (lo replica la UI como hoy).
 */
export async function listReceiptProductLines(
  ctx: RecepcionesCtx,
  input: { storeId: string },
): Promise<ReceptionProductLine[]> {
  const p = listReceiptProductLinesSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const columns = [
    'id',
    'receipt_id',
    'product_id',
    'quantity',
    'unit_cost',
    'moneda_recepcion',
    'tasa_cambio_recepcion',
    'created_at',
    'products(name, sku)',
    'receipts!inner(id, reference_doc, supplier, reception_date, status, store_id, created_at)',
  ].join(', ');

  const { data, error } = await ctx.db
    .from('receipt_items')
    .select(columns)
    .eq('receipts.store_id', p.storeId)
    .order('created_at', { referencedTable: 'receipts', ascending: false })
    .order('created_at', { ascending: true })
    .limit(RECEPTION_PRODUCT_LINES_LIMIT);

  if (error) throw rpcError(error, 'No se pudo consultar la vista por productos');
  return (data as unknown as ReceptionProductLine[]) || [];
}

/**
 * Búsqueda de productos disponibles para agregar a una recepción (delega en
 * la RPC get_products_for_reception — contrato de Catálogo/Inventario
 * consumido por este dominio, sin absorberlo).
 */
export async function searchReceptionProducts(
  ctx: RecepcionesCtx,
  input: { storeId: string; searchTerm: string; page?: number; pageSize?: number },
): Promise<Record<string, unknown>[]> {
  const p = searchReceptionProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data, error } = await ctx.db.rpc('get_products_for_reception', {
    p_store_id: p.storeId,
    p_search_term: p.searchTerm,
    p_page: p.page,
    p_page_size: p.pageSize,
  });

  if (error) throw rpcError(error, 'No se pudo buscar productos para la recepción');
  return (Array.isArray(data) ? (data as Record<string, unknown>[]) : []);
}

/**
 * Datos fuente del documento SC-2-04 «Informe de Recepción» (previsualización
 * y PDF). Mismo contenido que la versión histórica de sc204.ts, ahora
 * leído en servidor bajo el JWT del usuario: líneas con producto, entidad
 * receptora (nombre/código/logo), NIT/CI del proveedor y saldo posterior
 * histórico por producto derivado del ledger stock_movements.
 *
 * SOLO LECTURA: no muta la recepción, su tasa, el inventario ni el kardex —
 * previsualizar/exportar una recepción confirmada jamás altera su historia
 * (misión FASE 6/7).
 */
export async function getReceiptDocumentData(
  ctx: RecepcionesCtx,
  input: { receiptId: string; storeId?: string | null },
): Promise<
  Pick<
    Sc204SourceData,
    'entidadNombre' | 'entidadCodigo' | 'logoUrl' | 'items' | 'saldosPorProducto' | 'proveedorTaxId'
  >
> {
  const p = getReceiptDocumentDataSchema.parse(input);

  const { data: receipt, error: receiptError } = await ctx.db
    .from('receipts')
    .select('id, store_id, status, supplier, supplier_tax_id, reference_doc, document_number')
    .eq('id', p.receiptId)
    .maybeSingle();

  if (receiptError) throw rpcError(receiptError, 'No se pudo consultar la recepción');
  if (!receipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  const receiptRow = receipt as Record<string, unknown>;
  const storeId = (receiptRow.store_id as string) || p.storeId || null;
  if (receiptRow.store_id) assertStoreAccess(ctx, String(receiptRow.store_id));

  // Líneas de la recepción (con código, descripción y unidad de medida)
  const { data: items, error: itemsError } = await ctx.db
    .from('receipt_items')
    .select(
      'id, receipt_id, product_id, quantity, unit_cost, moneda_recepcion, tasa_cambio_recepcion, products(name, sku, unit_of_measure)',
    )
    .eq('receipt_id', p.receiptId)
    .order('created_at', { ascending: true });
  if (itemsError) throw rpcError(itemsError, 'No se pudieron consultar las líneas del documento');
  const sourceItems = (items as unknown as Sc204SourceItem[]) || [];

  // Entidad receptora (nombre/código documental/logo) — no bloquea el informe
  let entidadNombre = '';
  let entidadCodigo = '';
  let logoUrl: string | null = null;
  if (storeId) {
    const { data: storeRow, error: storeError } = await ctx.db
      .from('stores')
      .select('name, logo_url, store_code')
      .eq('id', storeId)
      .maybeSingle();
    if (storeError) {
      logger.warn('DATABASE', 'SC204_STORE_NAME_READ_FAILED', { data: storeError });
    } else {
      const row = storeRow as
        | { name?: string | null; logo_url?: string | null; store_code?: number | string | null }
        | null;
      entidadNombre = row?.name || '';
      entidadCodigo =
        row?.store_code === null || row?.store_code === undefined ? '' : String(row.store_code);
      logoUrl = row?.logo_url || null;
    }
  }

  // Código del proveedor (NIT/CI): 1º snapshot congelado; 2º ficha suppliers
  // de la tienda si el match por nombre es inequívoco (misma regla que sc204).
  let proveedorTaxId = String(receiptRow.supplier_tax_id || '').trim();
  if (!proveedorTaxId && storeId && String(receiptRow.supplier || '').trim()) {
    try {
      const escaped = String(receiptRow.supplier).trim().replace(/([%_\\])/g, '\\$1');
      const { data: supplierRows, error: supplierError } = await ctx.db
        .from('suppliers')
        .select('tax_id')
        .eq('store_id', storeId)
        .ilike('name', escaped)
        .limit(2);
      if (!supplierError && supplierRows && supplierRows.length === 1) {
        proveedorTaxId = (supplierRows[0] as { tax_id?: string | null }).tax_id || '';
      }
    } catch (e) {
      logger.warn('DATABASE', 'SC204_SUPPLIER_TAX_ID_READ_FAILED', { error: e });
    }
  }

  // Saldo posterior histórico por producto (Σ líneas del mismo SKU)
  const saldosPorProducto: Record<string, SaldoPosteriorResultado> = {};
  const productIds = Array.from(
    new Set(sourceItems.map((i) => i.product_id).filter((id): id is string => !!id)),
  );
  if (storeId && productIds.length > 0) {
    try {
      const ledger = await fetchMovimientosPorProducto(ctx.db, productIds, storeId);
      const deltaPorProducto: Record<string, number> = {};
      for (const it of sourceItems) {
        if (!it.product_id) continue;
        deltaPorProducto[it.product_id] = (deltaPorProducto[it.product_id] || 0) + (it.quantity || 0);
      }
      const pendiente = receiptRow.status === 'pending';
      for (const pid of productIds) {
        const movs: SaldoPosteriorMovement[] = ledger[pid] || [];
        saldosPorProducto[pid] = calcularSaldoPosterior({
          movimientos: movs,
          movimientosPropios: movimientosDeRecepcion(movs, p.receiptId),
          deltaDocumento: deltaPorProducto[pid] || 0,
          pendienteContabilizar: pendiente,
        });
      }
    } catch (e) {
      // El saldo no bloquea el informe: las líneas quedan «s/d» (misma
      // tolerancia que la versión histórica).
      logger.warn('DATABASE', 'SC204_SALDO_POSTERIOR_READ_FAILED', { error: e });
    }
  }

  return {
    entidadNombre,
    entidadCodigo,
    logoUrl,
    proveedorTaxId,
    items: sourceItems,
    saldosPorProducto,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// COMANDOS — borradores
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Guarda una recepción como PENDIENTE (borrador). Puerto EXACTO del flujo
 * histórico de `useSavePendingReception`, ahora transaccional en servidor:
 *
 *  1. Gate de creación CP-BRA-R06 (encargado con membresía activa o
 *     superadmin) — la BD re-verifica el mismo gate en los INSERT.
 *  2. Productos nuevos vía el escritor canónico resolve_reception_import_rows
 *     (códigos oficiales del Catálogo Maestro); fallback local SOLO para
 *     tiendas no conectadas (assign_next_catalog_sku + INSERT de fila local).
 *  3. Validación F-21 de tasas + cálculo del total CUP.
 *  4. INSERT de cabecera (status='pending', el trigger receipts_pin_creator
 *     fija el creador a la identidad autenticada) + líneas.
 *  5. Rollback de productos creados si cualquier paso posterior falla.
 *  6. Auditoría server-side de la creación (auditService.logReceptionCreated).
 *
 * El inventario NO se afecta: confirmar es otra operación (confirmReceipt).
 */
export async function createReceiptDraft(
  ctx: RecepcionesCtx,
  input: CreateReceiptDraftInput,
): Promise<{ id: string; autoCreatedSkus: string[] }> {
  const p = createReceiptDraftSchema.parse(input);

  // Gate de dominio (CP-BRA-R06 §0.1): la creación exige encargado con
  // membresía activa o superadmin. La BD aplica el mismo gate (20261128120000).
  if (!sessionCanCreateReception(ctx.session, p.storeId)) {
    throw new RecepcionesError(
      403,
      'ERR_FORBIDDEN_ROLE',
      'La creación de recepciones requiere rol encargado con membresía activa en la tienda (o superadministrador de plataforma)',
    );
  }

  const db = ctx.db;
  const newItems = p.items.filter((i) => i.is_new && !i.product_id);

  let createdProductIdList: string[] = [];
  const autoCreatedSkus: string[] = [];
  const resolvedByPos = new Map<number, { product_id: string; sku: string }>();

  if (newItems.length > 0) {
    // FIX CP-CAT-004: resolver tenant_id de la tienda con el JWT del usuario
    // (fail-closed: sin tienda legible o tenant NULL no se crea nada).
    const { data: tenantStore, error: tenantError } = await db
      .from('stores')
      .select('tenant_id')
      .eq('id', p.storeId)
      .maybeSingle();
    if (tenantError || !tenantStore?.tenant_id) {
      logger.error('DATABASE', 'RECEPTION_TENANT_RESOLVE_FAILED', {
        storeId: p.storeId,
        hasError: !!tenantError,
        hasRow: !!tenantStore,
      });
      throw new RecepcionesError(
        403,
        'ERR_STORE_NOT_VERIFIABLE',
        'No se pudo verificar la tienda activa para crear productos nuevos. Comprueba tu sesión y los permisos sobre la tienda, e inténtalo de nuevo.',
      );
    }
    const verifiedTenantId: string = tenantStore.tenant_id;

    // Escritor canónico (CP-RECEPCIONES-PDF-STOCK-MASTER-SKU-001 §3)
    const resolvePayload = newItems.map((i) => ({
      sku: i.sku || null,
      name: i.name,
      quantity: i.quantity,
      unit_cost: i.unit_cost,
      unit_of_measure: i.unit_of_measure || 'unidad',
      sale_price: i.sale_price,
      price_currency: i.price_currency || 'CUP',
    }));
    const { data: resolveRes, error: resolveErr } = await db.rpc(
      'resolve_reception_import_rows',
      { p_store_id: p.storeId, p_rows: resolvePayload, p_confirm_reactivation: [] },
    );
    if (resolveErr || !resolveRes) {
      logger.error('DATABASE', 'RECEPTION_RESOLVE_ROWS_FAILED', { error: resolveErr });
      throw new RecepcionesError(
        422,
        'ERR_RESOLVE_ROWS',
        `No se pudo preparar la recepción pendiente: ${resolveErr?.message ?? 'error del servidor'}. No se creó ni activó nada.`,
      );
    }

    const resolveResults =
      ((resolveRes as { results?: Record<string, unknown>[] }).results ?? []) as Record<
        string,
        unknown
      >[];
    const unresolvedLocals: Array<{ pos: number; item: (typeof newItems)[number] }> = [];
    const blockedList: string[] = [];
    resolveResults.forEach((res, i) => {
      const pos = Number(res.index ?? i + 1) - 1;
      const src = newItems[pos];
      const action = String(res.action ?? '');
      const displayCode = String(res.sku ?? '') || src?.sku || src?.name || '(sin código)';
      if (action === 'blocked') {
        const reasons = Array.isArray(res.reasons) ? (res.reasons as string[]).map(String) : [];
        blockedList.push(`${displayCode}: ${reasons[0] ?? 'requiere revisión'}`);
      } else if (res.product_id && src) {
        resolvedByPos.set(pos, { product_id: String(res.product_id), sku: String(res.sku ?? '') });
      } else if (src) {
        unresolvedLocals.push({ pos, item: src });
      }
    });

    if (blockedList.length > 0) {
      throw new RecepcionesError(
        422,
        'ERR_ROWS_BLOCKED',
        `No se guardó la recepción pendiente. ${blockedList.length} producto(s) requieren revisión (no se creó ni activó nada):\n` +
          blockedList.slice(0, 6).map((s) => `· ${s}`).join('\n') +
          (blockedList.length > 6 ? `\n… y ${blockedList.length - 6} más` : ''),
      );
    }

    // Fallback LOCAL (solo tienda NO conectada): alta local con el código
    // canónico del servidor (assign_next_catalog_sku).
    for (const { pos, item } of unresolvedLocals) {
      let sku = (item.sku || '').trim();
      if (!sku) {
        const { data: nextSku, error: skuErr } = await db.rpc('assign_next_catalog_sku', {
          p_store_id: p.storeId,
        });
        if (skuErr || !nextSku) {
          throw new RecepcionesError(
            422,
            'ERR_SKU_ASSIGNMENT',
            `No se pudo asignar el código oficial para "${item.name || 'producto nuevo'}": ${skuErr?.message ?? 'error del servidor'}`,
          );
        }
        sku = String(nextSku);
      }
      const localName = (item.name || '').trim() || sku;
      const { data: created, error: createErr } = await db
        .from('products')
        .insert({
          store_id: p.storeId,
          tenant_id: verifiedTenantId,
          sku,
          name: localName,
          cost_price: item.unit_cost,
          price: item.sale_price || 0,
          unit_of_measure: item.unit_of_measure || 'unidad',
          is_active: true,
          is_complete: false,
          stock_current: 0,
        })
        .select('id, sku')
        .single();
      if (createErr || !created) {
        if (
          createErr &&
          (createErr.code === '23505' ||
            /products_sku_store_unique|duplicate key/i.test(createErr.message))
        ) {
          throw new RecepcionesError(
            409,
            'ERR_SKU_EXISTS',
            `El SKU "${sku}" ya existe en el catálogo de esta tienda. Elimina el item de la recepción y selecciona el producto existente desde el buscador.`,
          );
        }
        throw new RecepcionesError(
          422,
          'ERR_PRODUCT_CREATE',
          `Error al crear el producto nuevo "${localName}": ${createErr?.message ?? 'sin fila devuelta'}`,
        );
      }
      resolvedByPos.set(pos, { product_id: created.id, sku: created.sku || sku });
      createdProductIdList.push(created.id);
      autoCreatedSkus.push(created.sku || sku);
    }
  }

  // Emparejamiento por POSICIÓN (orden de newItems ⇔ results.index)
  let newPosCursor = 0;
  const allItems = p.items
    .map((item) => {
      if (item.is_new && !item.product_id) {
        const r = resolvedByPos.get(newPosCursor++);
        return r ? { ...item, product_id: r.product_id, sku: r.sku || item.sku } : item;
      }
      return item;
    })
    .filter((i) => i.product_id);
  if (allItems.length === 0) {
    throw new RecepcionesError(422, 'ERR_NO_VALID_ITEMS', 'No hay items válidos para guardar');
  }

  // F-21: tasa de cambio coherente antes de tocar la BD
  const tasaValidation = validateReceiptItemsTasa(allItems);
  if (!tasaValidation.valid) {
    throw new RecepcionesError(400, 'ERR_F21_TASA_INVALIDA', `F-21: ${tasaValidation.error} — ${tasaValidation.details}`);
  }

  // Total CUP con la tasa real de cada línea (sin fallback silencioso)
  let totalCost = 0;
  for (const i of allItems) {
    if ((i.moneda_recepcion || 'CUP') === 'CUP') {
      totalCost += i.quantity * i.unit_cost;
    } else {
      if (!i.tasa_cambio_recepcion || i.tasa_cambio_recepcion <= 1.5) {
        throw new RecepcionesError(
          400,
          'ERR_F21_TASA_INVALIDA',
          `Tasa inválida para moneda ${i.moneda_recepcion} en item ${i.sku || '(sin sku)'}: se requiere tasa > 1.5, recibido ${i.tasa_cambio_recepcion ?? 'null'}`,
        );
      }
      totalCost += i.quantity * i.unit_cost * i.tasa_cambio_recepcion;
    }
  }

  // Cabecera (status='pending'; el trigger fija el creador a auth.uid())
  const { data: receipt, error: receiptErr } = await db
    .from('receipts')
    .insert({
      store_id: p.storeId,
      supplier: p.supplier || null,
      reference_doc: p.invoiceNumber || null,
      reception_date: p.receptionDate,
      total_cost: totalCost,
      status: 'pending',
      notes: p.notes || null,
    })
    .select('id')
    .single();

  if (receiptErr || !receipt) {
    if (createdProductIdList.length > 0) await rollbackCreatedProducts(db, createdProductIdList);
    if (
      receiptErr &&
      (receiptErr.code === '23505' ||
        /idx_receipts_store_reference_doc|idx_receipts_store_supplier_invoice_normalized|duplicate key|unique constraint/i.test(receiptErr.message))
    ) {
      throw new RecepcionesError(
        409,
        'ERR_INVOICE_DUPLICATE',
        `El número de factura "${p.invoiceNumber}" ya existe en esta tienda. Cada recepción necesita un número de factura distinta.`,
      );
    }
    throw new RecepcionesError(500, 'ERR_DRAFT_CREATE', `Error al guardar recepción pendiente: ${receiptErr?.message ?? 'sin fila devuelta'}`);
  }

  // Líneas del borrador
  const itemsToInsert = allItems.map((item) => ({
    receipt_id: receipt.id,
    product_id: item.product_id,
    variant_id: item.variant_id || null,
    quantity: item.quantity,
    unit_cost: item.unit_cost,
    moneda_recepcion: item.moneda_recepcion || 'CUP',
    tasa_cambio_recepcion: item.tasa_cambio_recepcion || 1.0,
  }));

  const { error: itemsErr } = await db.from('receipt_items').insert(itemsToInsert);
  if (itemsErr) {
    await db.from('receipts').delete().eq('id', receipt.id);
    if (createdProductIdList.length > 0) await rollbackCreatedProducts(db, createdProductIdList);
    throw new RecepcionesError(500, 'ERR_DRAFT_ITEMS', `Error al guardar items: ${itemsErr.message}`);
  }

  // Auditoría server-side de la creación (antes este flujo no dejaba rastro)
  const userId = sessionUserId(ctx.session);
  if (userId) {
    await auditSafe(
      'reception_created',
      () =>
        logReceptionCreated(userId, {
          receiptId: receipt.id,
          storeId: p.storeId,
          supplier: p.supplier || '(sin proveedor)',
          invoiceNumber: p.invoiceNumber || '(sin factura)',
          itemCount: allItems.length,
          totalCost,
          autoCreatedSkus,
          priceUpdatedSkus: [],
        }),
      { receiptId: receipt.id, storeId: p.storeId, userId },
    );
  }

  return { id: receipt.id, autoCreatedSkus };
}

/** Rollback best-effort de productos creados para un borrador fallido. */
async function rollbackCreatedProducts(db: SupabaseClient, ids: string[]): Promise<void> {
  try {
    const { error } = await db.from('products').delete().in('id', ids);
    if (error) logger.error('DATABASE', 'RECEPTION_ROLLBACK_PRODUCTS_FAILED', { error: error.message });
  } catch (e) {
    logger.error('DATABASE', 'RECEPTION_ROLLBACK_PRODUCTS_EXCEPTION', { error: e });
  }
}

/**
 * Actualiza cabecera + líneas de un BORRADOR (puerto del PATCH histórico de
 * /api/inventory/receptions/[id]). Guard de estado: los campos económicos
 * solo son editables en 'pending' (CP-RECEIPT-INTEGRITY-001). Con newItems
 * delega en save_pending_reception_changes (transacción única con el escritor
 * canónico); sin newItems conserva el flujo header + update_reception_items.
 * Auditoría de cabecera server-side (CP-SEC-004).
 */
export async function updateReceiptDraft(
  ctx: RecepcionesCtx,
  receiptId: string,
  body: UpdateReceiptDraftInput,
): Promise<Record<string, unknown>> {
  const parsed = updateReceiptDraftSchema.safeParse(body);
  if (!parsed.success) {
    throw new RecepcionesError(400, 'ERR_VALIDATION', 'Cuerpo de solicitud inválido', {
      details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  }
  const { supplier, referenceDoc, notes, itemUpdates, newItems } = body as {
    supplier?: string | null;
    referenceDoc?: string | null;
    notes?: string | null;
    itemUpdates?: unknown;
    newItems?: unknown[];
  };
  const db = ctx.db;
  const userId = sessionUserId(ctx.session);

  // Cargar la cabecera ANTES de mutar: política de dominio + guard de estado
  const { data: authReceipt, error: authReceiptErr } = await db
    .from('receipts')
    .select('id, store_id, user_id, status')
    .eq('id', receiptId)
    .single();
  if (authReceiptErr && String(authReceiptErr.code || '') !== 'PGRST116') {
    throw rpcError(authReceiptErr, 'Error consultando recepción');
  }
  if (!authReceipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  if (
    !sessionCanManageReception(ctx.session, {
      user_id: authReceipt.user_id,
      store_id: authReceipt.store_id,
    })
  ) {
    throw new RecepcionesError(
      403,
      'ERR_UNAUTHORIZED',
      'Solo el creador original de la recepción (con membresía activa) o el superadministrador puede editarla',
    );
  }

  const hasNewItems = Array.isArray(newItems) && newItems.length > 0;
  if (hasNewItems) {
    const status = authReceipt.status;
    if (status !== 'pending') {
      throw new RecepcionesError(
        409,
        'ERR_NOT_EDITABLE',
        `La recepción está '${status}': sus datos económicos/documentales son inmutables (solo 'notes' es editable)`,
        { campos_bloqueados: 'newItems', remedio: 'Use reversión/anulación controlada + recepción correctiva.' },
      );
    }
    const { data: saveRes, error: saveErr } = await db.rpc('save_pending_reception_changes', {
      p_receipt_id: receiptId,
      p_header: { supplier: supplier ?? null, reference_doc: referenceDoc ?? null, notes: notes ?? null },
      p_item_updates: Array.isArray(itemUpdates) ? itemUpdates : [],
      p_new_items: newItems,
      p_user_id: userId,
    });
    if (saveErr) {
      throw mapUpdateRpcError(saveErr);
    }
    await auditHeaderUpdate(ctx, receiptId, String(authReceipt.store_id), { supplier, referenceDoc, notes });
    return (saveRes as Record<string, unknown>) ?? {};
  }

  // Flujo histórico (sin líneas nuevas)
  const economicFields: string[] = [];
  if (supplier !== undefined) economicFields.push('supplier');
  if (referenceDoc !== undefined) economicFields.push('referenceDoc');
  if (Array.isArray(itemUpdates) && itemUpdates.length > 0) economicFields.push('itemUpdates');

  if (economicFields.length > 0 && authReceipt.status !== 'pending') {
    throw new RecepcionesError(
      409,
      'ERR_NOT_EDITABLE',
      `La recepción está '${authReceipt.status}': sus datos económicos/documentales son inmutables (solo 'notes' es editable)`,
      {
        campos_bloqueados: economicFields,
        remedio: 'Use reversión/anulación controlada + recepción correctiva, o la corrección gobernada documentada.',
      },
    );
  }

  const headerUpdate: Record<string, unknown> = {};
  if (supplier !== undefined) headerUpdate.supplier = supplier;
  if (referenceDoc !== undefined) headerUpdate.reference_doc = referenceDoc;
  if (notes !== undefined) headerUpdate.notes = notes;

  if (Object.keys(headerUpdate).length > 0) {
    const { error: headerErr } = await db
      .from('receipts')
      .update({ ...headerUpdate, updated_at: new Date().toISOString() })
      .eq('id', receiptId);
    if (headerErr) {
      throw new RecepcionesError(500, 'ERR_HEADER_UPDATE', `Error actualizando header: ${headerErr.message}`);
    }
    await auditHeaderUpdate(ctx, receiptId, String(authReceipt.store_id), { supplier, referenceDoc, notes });
  }

  if (itemUpdates && Array.isArray(itemUpdates) && itemUpdates.length > 0) {
    const { data: rpcResult, error: rpcErr } = await db.rpc('update_reception_items', {
      p_receipt_id: receiptId,
      p_item_updates: itemUpdates,
      p_user_id: userId,
    });
    if (rpcErr) {
      throw mapUpdateRpcError(rpcErr);
    }
    const result = (rpcResult ?? {}) as { failed_count?: number; updated_count?: number; new_total?: number };
    return {
      updated_count: result.updated_count,
      failed_count: result.failed_count ?? 0,
      new_total: result.new_total,
    };
  }

  return {};
}

function mapUpdateRpcError(error: { message?: string }): RecepcionesError {
  const msg = error.message || '';
  if (msg.includes('ERR_NOT_EDITABLE')) {
    return new RecepcionesError(409, 'ERR_NOT_EDITABLE', 'Solo se pueden editar recepciones pendientes');
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return new RecepcionesError(403, 'ERR_UNAUTHORIZED', 'Forbidden');
  }
  if (msg.includes('ERR_ROWS_BLOCKED')) {
    return new RecepcionesError(422, 'ERR_ROWS_BLOCKED', msg);
  }
  if (msg.includes('ERR_PRODUCT_ALREADY_IN_RECEIPT') || msg.includes('ERR_DUPLICATE_IN_BATCH')) {
    return new RecepcionesError(409, 'ERR_DUPLICATE', msg);
  }
  return new RecepcionesError(422, 'ERR_UPDATE', msg);
}

/** Auditoría de edición de cabecera (CP-SEC-004) — solo campos presentes. */
async function auditHeaderUpdate(
  ctx: RecepcionesCtx,
  receiptId: string,
  storeId: string,
  fields: { supplier?: string | null; referenceDoc?: string | null; notes?: string | null },
): Promise<void> {
  const userId = sessionUserId(ctx.session);
  if (!userId) return;
  const updated: string[] = [];
  const changes: Record<string, unknown> = {};
  if (fields.supplier !== undefined) {
    updated.push('supplier');
    changes.supplier = fields.supplier;
  }
  if (fields.referenceDoc !== undefined) {
    updated.push('reference_doc');
    changes.reference_doc = fields.referenceDoc;
  }
  if (fields.notes !== undefined) {
    updated.push('notes');
    changes.notes = fields.notes;
  }
  if (updated.length === 0) return;
  await auditSafe(
    'reception_updated',
    () =>
      logReceptionUpdated(userId, { receiptId, storeId, fields: updated, changes }),
    { receiptId, storeId, userId, fields: updated },
  );
}

/**
 * Actualiza moneda/tasa de una LÍNEA delegando en la RPC canónica
 * update_receipt_item_tasa (CP-RECEIPT-INTEGRITY-001): guard de estado
 * autoritativo (solo 'pending' editable), validación F-21, auditoría dual
 * (receipt_tasa_audit + audit_logs) y recálculo atómico del total de
 * cabecera. La tasa de una recepción confirmada queda bloqueada TAMBIÉN
 * aquí (misión FASE 7: la restricción no depende de la interfaz).
 */
export async function updateReceiptItemTasa(
  ctx: RecepcionesCtx,
  receiptId: string,
  itemId: string,
  body: UpdateReceiptItemTasaInput,
): Promise<Record<string, unknown>> {
  const parsed = updateReceiptItemTasaSchema.safeParse(body);
  if (!parsed.success) {
    throw new RecepcionesError(400, 'ERR_VALIDATION', 'Cuerpo de solicitud inválido', {
      details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  }
  const { moneda_recepcion, tasa_cambio_recepcion, motivo } = parsed.data;
  if (tasa_cambio_recepcion === undefined && moneda_recepcion === undefined) {
    throw new RecepcionesError(400, 'ERR_VALIDATION', 'Debe proporcionar moneda_recepcion o tasa_cambio_recepcion');
  }

  const db = ctx.db;

  // Política de dominio (CP-BRA-R06 §0.2): creador original o superadmin
  const { data: authReceipt, error: authReceiptErr } = await db
    .from('receipts')
    .select('user_id, store_id, status')
    .eq('id', receiptId)
    .single();
  if (authReceiptErr && String(authReceiptErr.code || '') !== 'PGRST116') {
    throw rpcError(authReceiptErr, 'Error consultando recepción');
  }
  if (!authReceipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  if (
    !sessionCanManageReception(ctx.session, {
      user_id: authReceipt.user_id,
      store_id: authReceipt.store_id,
    })
  ) {
    throw new RecepcionesError(
      403,
      'ERR_UNAUTHORIZED',
      'Solo el creador original de la recepción (con membresía activa) o el superadministrador puede corregir el borrador',
    );
  }

  // Valor actual (auditoría de respuesta) + guard de estado UX-temprano;
  // la RPC revalida todo en el servidor (defensa en profundidad).
  const { data: currentItem, error: fetchError } = await db
    .from('receipt_items')
    .select('moneda_recepcion, tasa_cambio_recepcion, receipts(status, store_id)')
    .eq('id', itemId)
    .single();
  if (fetchError || !currentItem) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_ITEM_NOT_FOUND', 'Item no encontrado');
  }

  const oldMoneda = currentItem.moneda_recepcion;
  const oldTasa = currentItem.tasa_cambio_recepcion;
  const receiptRow = Array.isArray((currentItem as Record<string, unknown>).receipts)
    ? ((currentItem as Record<string, unknown>).receipts as Record<string, unknown>[])[0]
    : ((currentItem as Record<string, unknown>).receipts as Record<string, unknown> | null);
  const receiptStatus = receiptRow?.status as string | undefined;

  if (receiptStatus && receiptStatus !== 'pending') {
    throw new RecepcionesError(
      409,
      'ERR_NOT_EDITABLE',
      `La recepción está '${receiptStatus}': sus datos económicos son inmutables`,
      { remedio: 'Use reversión/anulación controlada + recepción correctiva, o la corrección gobernada documentada (app.allow_receipt_item_edit).' },
    );
  }

  const newMoneda = moneda_recepcion || oldMoneda;
  const newTasa = tasa_cambio_recepcion !== undefined ? tasa_cambio_recepcion : oldTasa;

  const tasaValidation = validateReceiptItemTasa(newMoneda, newTasa);
  if (!tasaValidation.valid) {
    throw new RecepcionesError(400, 'ERR_F21_TASA_INVALIDA', `${tasaValidation.error} — ${tasaValidation.details}`);
  }

  // RPC service-role-only (REVOKE de authenticated, hardening 20260902000002):
  // invocación privilegiada EN SERVIDOR con el actor real de la sesión — la
  // RPC revalida el gate CP-BRA-R06 (creador/superadmin) con ese actor.
  const adminDb = getSupabaseAdminSafe();
  if (!adminDb) {
    throw new RecepcionesError(500, 'ERR_CONFIG', 'Server misconfigured');
  }
  const { data: rpcResult, error: rpcErrorObj } = await adminDb.rpc('update_receipt_item_tasa', {
    p_receipt_item_id: itemId,
    p_new_tasa_cambio_recepcion: newTasa,
    p_new_moneda_recepcion: moneda_recepcion || null,
    p_motivo: motivo || 'Actualización desde detalle de recepción',
    p_user_id: sessionUserId(ctx.session),
  });
  if (rpcErrorObj) {
    logger.error('DATABASE', 'UPDATE_RECEIPT_ITEM_TASA_FAILED', { itemId, error: rpcErrorObj.message });
    throw mapItemTasaRpcError(rpcErrorObj);
  }

  const result = (rpcResult ?? {}) as Record<string, unknown>;
  logger.info('DATABASE', 'RECEIPT_ITEM_TASA_UPDATED', {
    itemId,
    oldTasa,
    newTasa,
    status: result.status,
    newTotalCost: result.new_total_cost,
  });

  return {
    status: result.status ?? 'success',
    itemId,
    receipt_id: result.receipt_id ?? receiptId,
    store_id: authReceipt.store_id,
    previous: { moneda: oldMoneda, tasa: oldTasa },
    current: { moneda: newMoneda, tasa: newTasa },
    receipt_total_cost_cup: result.new_total_cost,
  };
}

function mapItemTasaRpcError(error: { message?: string }): RecepcionesError {
  const msg = error.message || '';
  if (msg.includes('ERR_RECEIPT_ITEM_NOT_FOUND')) {
    return new RecepcionesError(404, 'ERR_RECEIPT_ITEM_NOT_FOUND', 'Item no encontrado');
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return new RecepcionesError(403, 'ERR_UNAUTHORIZED', 'Forbidden — sin acceso a la tienda de la recepción');
  }
  if (msg.includes('ERR_ALREADY_VOIDED')) {
    return new RecepcionesError(409, 'ERR_ALREADY_VOIDED', 'La recepción está anulada: sus líneas son inmutables', {
      remedio: 'Registre una recepción correctiva nueva y deje la anulación trazada.',
    });
  }
  if (msg.includes('ERR_NOT_EDITABLE')) {
    return new RecepcionesError(409, 'ERR_NOT_EDITABLE', 'La recepción ya no está pendiente: sus datos económicos son inmutables', {
      remedio: 'Use reversión/anulación controlada + recepción correctiva, o la corrección gobernada documentada (app.allow_receipt_item_edit).',
    });
  }
  if (
    msg.includes('ERR_CUP_RATE_MUST_BE_1') ||
    msg.includes('ERR_INVALID_EXCHANGE_RATE') ||
    msg.includes('ERR_UNSUPPORTED_CURRENCY')
  ) {
    return new RecepcionesError(400, 'ERR_F21_TASA_INVALIDA', msg);
  }
  if (msg.includes('ERR_INVALID_RECEIPT_DATA')) {
    return new RecepcionesError(400, 'ERR_INVALID_RECEIPT_DATA', msg);
  }
  return new RecepcionesError(500, 'ERR_RPC', msg);
}

// ─────────────────────────────────────────────────────────────────────────────
// COMANDOS — transiciones de estado
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Confirma una recepción pendiente (RPC transaccional confirm_pending_reception:
 * FOR UPDATE de cabecera y productos, PMP atómico, stock_movement
 * 'reception_confirm', status 'active', auditoría interna). La tasa
 * aplicada es la almacenada en cada línea — la confirmación NO recalcula
 * valores históricos (misión FASE 7).
 */
export async function confirmReceipt(
  ctx: RecepcionesCtx,
  input: { receiptId: string; storeId: string },
): Promise<{ receiptId: string }> {
  const p = confirmReceiptSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  // Política de dominio: creador original con membresía activa o superadmin
  const { data: receipt, error: receiptErr } = await ctx.db
    .from('receipts')
    .select('user_id, store_id, status')
    .eq('id', p.receiptId)
    .single();
  if (receiptErr && String(receiptErr.code || '') !== 'PGRST116') {
    throw rpcError(receiptErr, 'Error consultando recepción');
  }
  if (!receipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  if (
    !sessionCanManageReception(ctx.session, {
      user_id: receipt.user_id,
      store_id: receipt.store_id,
    })
  ) {
    throw new RecepcionesError(
      403,
      'ERR_UNAUTHORIZED',
      'Solo el creador original de la recepción (con membresía activa) o el superadministrador puede confirmarla',
    );
  }

  const { error } = await ctx.db.rpc('confirm_pending_reception', {
    p_receipt_id: p.receiptId,
    p_user_id: sessionUserId(ctx.session),
  });
  if (error) {
    const msg = error.message || '';
    // Idempotencia (misión FASE 5): reintentar una confirmación ya aplicada
    // NUNCA duplica efectos — el guard de estado del RPC lo rechaza.
    if (msg.includes('ERR_RECEIPT_ALREADY_CONFIRMED')) {
      throw new RecepcionesError(409, 'ERR_ALREADY_CONFIRMED', msg);
    }
    throw new RecepcionesError(500, 'ERR_CONFIRM', `Error al confirmar recepción: ${msg}`);
  }
  return { receiptId: p.receiptId };
}

/**
 * Mapeo de errores de los RPC de anulación/reversión. El mensaje completo
 * viaja intacto: la UI lo parsea (parseUnresolvedPaymentsError para el guard
 * de pagos vivos, ERR_BACKDATED_DOCUMENT para la política temporal).
 */
function mapVoidRpcError(error: { message?: string }): RecepcionesError {
  const msg = error.message || '';
  if (msg.includes('ERR_BACKDATED_DOCUMENT')) {
    return new RecepcionesError(422, 'ERR_BACKDATED_DOCUMENT', msg);
  }
  if (msg.includes('ERR_RECEIPT_HAS_UNRESOLVED_PAYMENTS')) {
    return new RecepcionesError(422, 'ERR_RECEIPT_HAS_UNRESOLVED_PAYMENTS', msg);
  }
  if (msg.includes('ERR_RECEIPT_NOT_ACTIVE') || msg.includes('ERR_INVALID_STATUS')) {
    return new RecepcionesError(409, 'ERR_INVALID_STATUS', msg);
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return new RecepcionesError(403, 'ERR_UNAUTHORIZED', msg);
  }
  if (msg.includes('ERR_RECEIPT_NOT_FOUND')) {
    return new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', msg);
  }
  return new RecepcionesError(500, 'ERR_VOID', msg);
}

/**
 * Anula una recepción (RPC según estado): 'pending' → void_pending_reception
 * (conserva líneas, resetea pagos); 'active' → reverse_receipt_v2 (revierte
 * stock + WAC + kardex + movimientos). Ambos auditan en la propia
 * transacción de BD — sin auditoría duplicada en la puerta.
 */
export async function voidReceipt(
  ctx: RecepcionesCtx,
  input: { receiptId: string; storeId: string; reason?: string; operationDate?: string },
): Promise<void> {
  const p = voidReceiptSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const { data: receipt, error: receiptErr } = await ctx.db
    .from('receipts')
    .select('status, store_id, user_id')
    .eq('id', p.receiptId)
    .maybeSingle();
  if (receiptErr) {
    throw new RecepcionesError(500, 'ERR_RPC', `Error al obtener recepción: ${receiptErr.message}`);
  }
  if (!receipt) {
    // RLS oculta la fila de otra tienda: para el usuario no existe (sin
    // filtrar información de su existencia).
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'Recepción no encontrada');
  }
  if (
    !sessionCanManageReception(ctx.session, {
      user_id: receipt.user_id,
      store_id: receipt.store_id,
    })
  ) {
    throw new RecepcionesError(
      403,
      'ERR_UNAUTHORIZED',
      'Solo el creador original de la recepción (con membresía activa) o el superadministrador puede anularla',
    );
  }

  if (receipt.status === 'pending') {
    const { error } = await ctx.db.rpc('void_pending_reception', {
      p_receipt_id: p.receiptId,
      p_user_id: sessionUserId(ctx.session),
      p_reason: p.reason || 'Anulada por su creador',
      p_operation_date: p.operationDate || null,
    });
    if (error) throw mapVoidRpcError(error);
    return;
  }

  if (receipt.status === 'active') {
    const { error } = await ctx.db.rpc('reverse_receipt_v2', {
      p_receipt_id: p.receiptId,
      p_reason: p.reason || 'Anulada por su creador',
      p_user_id: sessionUserId(ctx.session),
    });
    if (error) throw mapVoidRpcError(error);
    return;
  }

  throw new RecepcionesError(
    409,
    'ERR_INVALID_STATUS',
    `No se puede anular una recepción con status '${receipt.status}'`,
  );
}

/**
 * Elimina DEFINITIVAMENTE un borrador (solo 'pending', sin efectos de
 * inventario) vía RPC delete_pending_reception: guard de estado + autorización
 * multitienda + limpieza atómica + evento de auditoría en BD.
 */
export async function deleteReceiptDraft(
  ctx: RecepcionesCtx,
  input: { receiptId: string },
): Promise<void> {
  const p = deleteReceiptDraftSchema.parse(input);

  const { data: receipt, error: receiptErr } = await ctx.db
    .from('receipts')
    .select('status, store_id, user_id')
    .eq('id', p.receiptId)
    .single();
  if (receiptErr && String(receiptErr.code || '') !== 'PGRST116') {
    throw rpcError(receiptErr, 'Error consultando recepción');
  }
  if (!receipt) {
    throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'La recepción no existe (¿ya fue eliminada?). Actualiza la lista.');
  }
  if (
    !sessionCanManageReception(ctx.session, {
      user_id: receipt.user_id,
      store_id: receipt.store_id,
    })
  ) {
    throw new RecepcionesError(403, 'ERR_UNAUTHORIZED', 'No tienes permisos para eliminar recepciones de esta tienda.');
  }

  const { error } = await ctx.db.rpc('delete_pending_reception', {
    p_receipt_id: p.receiptId,
  });
  if (error) {
    const msg = error.message || '';
    if (msg.includes('ERR_INVALID_STATUS')) {
      throw new RecepcionesError(
        409,
        'ERR_INVALID_STATUS',
        'Solo se pueden eliminar recepciones en estado Pendiente (borrador). Las confirmadas se revierten y las anuladas se conservan para auditoría.',
      );
    }
    if (msg.includes('ERR_UNAUTHORIZED')) {
      throw new RecepcionesError(403, 'ERR_UNAUTHORIZED', 'No tienes permisos para eliminar recepciones de esta tienda.');
    }
    if (msg.includes('ERR_RECEIPT_NOT_FOUND')) {
      throw new RecepcionesError(404, 'ERR_RECEIPT_NOT_FOUND', 'La recepción no existe (¿ya fue eliminada?). Actualiza la lista.');
    }
    if (msg.includes('ERR_RECEIPT_HAS_MOVEMENTS') || msg.includes('ERR_RECEIPT_HAS_PAYMENTS')) {
      throw new RecepcionesError(409, 'ERR_RECEIPT_HAS_EFFECTS', 'La recepción tiene efectos asociados; usa Revertir o Anular según corresponda.');
    }
    throw new RecepcionesError(500, 'ERR_DELETE', `Error al eliminar el borrador: ${msg}`);
  }
}

/**
 * Backfill masivo de moneda+tasa sobre líneas de recepciones PENDIENTES con
 * tasa default (puerto del POST histórico backfill-tasas). Requiere rol
 * admin/manager; delega cada mutación en la RPC canónica (guard de estado +
 * auditoría dual + recálculo de cabecera).
 */
export async function backfillTasas(
  ctx: RecepcionesCtx,
  input: BackfillTasasInput,
): Promise<Record<string, unknown>> {
  const parsed = backfillTasasSchema.safeParse(input);
  if (!parsed.success) {
    throw new RecepcionesError(400, 'ERR_VALIDATION', 'Datos inválidos', {
      details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  }
  const { store_id, date_from, date_to, moneda, tasa, motivo } = parsed.data;
  const db = ctx.db;
  const userId = sessionUserId(ctx.session);

  // Autorización histórica del endpoint: admin/manager de plataforma +
  // acceso a la tienda (has_store_access_as ⇄ assertStoreAccess).
  if (!isAdminLevel(ctx.session.user.role) && ctx.session.user.role !== 'manager') {
    throw new RecepcionesError(403, 'ERR_FORBIDDEN_ROLE', 'Forbidden — requiere rol admin o manager');
  }
  assertStoreAccess(ctx, store_id);
  let query = db
    .from('receipt_items')
    .select(`id, product_id, receipts!inner(id, status, store_id, reception_date)`)
    .eq('receipts.store_id', store_id)
    .eq('receipts.status', 'pending')
    .eq('tasa_cambio_recepcion', 1.0)
    .eq('moneda_recepcion', 'CUP');
  if (date_from) query = query.gte('receipts.reception_date', `${date_from}T00:00:00`);
  if (date_to) query = query.lte('receipts.reception_date', `${date_to}T23:59:59`);

  const { data: itemsToUpdate, error: fetchError } = await query;
  if (fetchError) {
    throw new RecepcionesError(500, 'ERR_RPC', fetchError.message);
  }
  if (!itemsToUpdate || itemsToUpdate.length === 0) {
    return {
      updated: 0,
      recalculated_receipts: 0,
      message: 'No se encontraron items con tasa default (1.0 CUP) en recepciones PENDIENTES del rango especificado.',
    };
  }

  let updated = 0;
  let failed = 0;
  const failedItems: Array<{ itemId: string; error: string }> = [];
  const totalsByReceipt = new Map<string, number>();

  // RPC service-role-only (ver nota en updateReceiptItemTasa): privilegiada
  // en servidor con el actor de la sesión; gate revalidado dentro de la RPC.
  const adminDb = getSupabaseAdminSafe();
  if (!adminDb) {
    throw new RecepcionesError(500, 'ERR_CONFIG', 'Server misconfigured');
  }
  for (const item of itemsToUpdate) {
    const { data: rpcResult, error: rpcErrorObj } = await adminDb.rpc('update_receipt_item_tasa', {
      p_receipt_item_id: item.id,
      p_new_tasa_cambio_recepcion: tasa,
      p_new_moneda_recepcion: moneda,
      p_motivo: motivo || `Backfill masivo: tasa ${tasa} ${moneda}/CUP`,
      p_user_id: userId,
    });
    if (rpcErrorObj) {
      failed++;
      failedItems.push({ itemId: item.id, error: rpcErrorObj.message });
      logger.warn('DATABASE', 'BACKFILL_ITEM_UPDATE_FAILED', { itemId: item.id, error: rpcErrorObj.message });
      continue;
    }
    updated++;
    const receiptRef = Array.isArray(item.receipts) ? item.receipts[0] : item.receipts;
    const receiptId = receiptRef?.id;
    const result = (rpcResult ?? {}) as { new_total_cost?: number };
    if (receiptId && typeof result.new_total_cost === 'number') {
      totalsByReceipt.set(receiptId, result.new_total_cost);
    } else if (receiptId) {
      totalsByReceipt.set(receiptId, Number(result.new_total_cost ?? 0));
    }
  }

  logger.info('DATABASE', 'BACKFILL_TASAS_COMPLETED', {
    store_id,
    updated,
    failed,
    moneda,
    tasa,
  });

  // Paridad de respuesta con la ruta histórica: totales frescos por
  // recepción recalculada (último valor conocido por cabecera).
  const totals_por_recepcion: Record<string, number> = {};
  for (const [rid, total] of totalsByReceipt.entries()) {
    totals_por_recepcion[rid] = total;
  }

  return {
    updated,
    failed,
    failed_items: failedItems.slice(0, 20),
    recalculated_receipts: totalsByReceipt.size,
    totals_por_recepcion,
  };
}

/**
 * PILOT-010 — Resolución de filas del importador de recepciones por la
 * puerta del dominio (antes: `resolve_reception_import_rows` llamada
 * DIRECTA desde el navegador en useReceptionState ×3 y
 * ReceptionExpressMode ×1).
 *
 * Qué hace: delega en el ESCRITOR CANÓNICO server-side
 * (`resolve_reception_import_rows`, VOLATILE SECURITY DEFINER) con el JWT de
 * la sesión — la RPC re-valida internamente has_store_access_as(actor),
 * autorización de creación de maestros (is_admin_check /
 * has_store_role_as) y confirmaciones de reactivación global, y audita con
 * el actor real. Esta puerta añade: contrato Zod `.strict()` (campos
 * ajenos → 400), membresía activa en la tienda (espejo canViewStore ≡
 * has_store_access_as) y rate limit en la ruta.
 *
 * Sin política nueva: el escritor canónico queda byte a byte intacto.
 */
export async function resolveImportRows(
  ctx: RecepcionesCtx,
  input: ResolveImportRowsInput,
): Promise<Record<string, unknown>> {
  const p = resolveImportRowsSchema.parse(input);

  // Membresía activa en la tienda (espejo de has_store_access_as que la RPC
  // re-valida con auth.uid()). Admin global pasa siempre (canViewStore).
  assertStoreAccess(ctx, p.storeId);

  // Payload EXACTO del escritor canónico (paridad con las llamadas
  // históricas del navegador y con createReceiptDraft):
  const resolvePayload = p.rows.map((r) => ({
    sku: r.sku ?? '',
    name: r.name,
    ...(r.barcode ? { barcode: r.barcode } : {}),
    quantity: r.quantity,
    ...(r.unit_cost !== undefined ? { unit_cost: r.unit_cost } : {}),
    unit_of_measure: r.unit_of_measure ?? 'unidad',
    ...(r.sale_price !== undefined && r.sale_price !== null
      ? { sale_price: r.sale_price }
      : {}),
    ...(r.price_currency ? { price_currency: r.price_currency } : {}),
  }));

  const { data, error } = await ctx.db.rpc('resolve_reception_import_rows', {
    p_store_id: p.storeId,
    p_rows: resolvePayload,
    p_confirm_reactivation: p.confirmReactivation,
  });
  if (error || !data) {
    const msg = (error as { message?: string } | null)?.message ?? 'error del servidor';
    logger.error('DATABASE', 'RECEPTION_IMPORT_RESOLVE_FAILED', {
      storeId: p.storeId,
      rows: resolvePayload.length,
      error: msg,
    });
    // La RPC usa códigos ERR_* accionables — viajan intactos al cliente
    // (misma presentación que la llamada directa histórica).
    if (msg.includes('ERR_UNAUTHENTICATED') || msg.includes('ERR_UNAUTHORIZED')) {
      throw new RecepcionesError(403, 'ERR_UNAUTHORIZED', msg);
    }
    throw new RecepcionesError(422, 'ERR_RESOLVE_ROWS', msg);
  }

  return data as Record<string, unknown>;
}
