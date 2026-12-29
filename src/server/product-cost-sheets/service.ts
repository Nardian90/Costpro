/**
 * Puerta de dominio — Fichas de costo de producto (ADNEGOCIO-ARCH-GW-F8, lote 3)
 * ============================================================================
 * Operaciones de la familia `/api/product-cost-sheets` sobre
 * `product_cost_sheets`, con cliente de SESIÓN + RLS y autorización explícita
 * ANTES de cualquier acceso a datos. Ver `contracts.ts` para el modelo de
 * autorización (espejo de RLS), las divergencias documentadas y la única
 * excepción privilegiada (enlace FK en `products.cost_sheet_id`).
 *
 * Invariantes de la puerta:
 *  1. Ninguna operación toca la BD antes de verificar la membresía/rol global.
 *  2. Ningún `store_id` del cliente se usa sin validar contra la sesión.
 *  3. El producto debe pertenecer a la tienda declarada (cierre de brecha F8).
 *  4. El cliente admin se obtiene SOLO para (a) el enlace FK en
 *     `products.cost_sheet_id` y (b) retirar una FC huérfana de otra tienda que
 *     impida guardar la FC del producto en su tienda real; en ambos casos SOLO
 *     después de que las filas implicadas fueron acreditadas por la sesión.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';
import { createApiError } from '@/lib/api-errors';
import { logger } from '@/lib/logger';
import { mapProductCostSheetToContract, getProductFCStatus } from '@/contracts/product-cost-sheet';
import {
  ProductCostSheetsError,
  canReadStore,
  canWriteStore,
  type SaveSheetInput,
  type SavedSheet,
  type InvalidateResult,
} from './contracts';

export interface ProductCostSheetsCtx {
  session: AuthenticatedSession;
  /** Cliente de SESIÓN (RLS activa). */
  db: SupabaseClient;
}

export function productCostSheetsCtx(session: AuthenticatedSession): ProductCostSheetsCtx {
  return { session, db: getSupabaseForSession(session) };
}

const err = (status: number, body: Record<string, unknown>) => new ProductCostSheetsError(status, body);
const userOf = (ctx: ProductCostSheetsCtx) => ctx.session.user;

/**
 * Cliente admin para la excepción FK. Se resuelve ANTES de escribir la FC
 * (orden histórico: la ruta creaba el cliente antes de cualquier escritura y
 * respondía 500 CONFIG_ERROR si faltaba configuración).
 */
async function adminForLink(): Promise<SupabaseClient> {
  try {
    return await getSupabaseAdminClient();
  } catch {
    throw err(500, createApiError('CONFIG_ERROR'));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET — listado por tienda
// ─────────────────────────────────────────────────────────────────────────────

/** GET ?store_id=… (sin product_id): FCs activas de la tienda, por updated_at desc. */
export async function listByStore(ctx: ProductCostSheetsCtx, storeId: string): Promise<{ data: unknown[] }> {
  if (!canReadStore(userOf(ctx), storeId)) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  const { data: sheets, error } = await ctx.db
    .from('product_cost_sheets')
    .select('*')
    .eq('store_id', storeId)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false });

  if (error) {
    console.error('[product-cost-sheets] List-by-store error:', error.message);
    throw err(500, createApiError('PRODUCT_COST_SHEET_SAVE_FAILED'));
  }
  return { data: (sheets || []).map((s) => mapProductCostSheetToContract(s as never)) };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET — resolución de la FC de un producto
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolveSheetQuery {
  product_id: string;
  store_id?: string;
}

/**
 * GET ?product_id=…[&store_id=…]: FC vigente del producto, o la plantilla de
 * la tienda que el cliente debe aplicar (needs_template / needs_calculation).
 *
 * El producto se lee con el cliente de sesión: uno de otra tienda (o
 * inexistente) responde 404 PRODUCT_NOT_FOUND (antes 403 tras leerlo con
 * service_role — divergencia documentada: se filtra información).
 */
export async function resolveProductSheet(ctx: ProductCostSheetsCtx, query: ResolveSheetQuery): Promise<{ data: Record<string, unknown> }> {
  const { data: product, error: productError } = await ctx.db
    .from('products')
    .select('id, name, cost_sheet_id, fc_auto_enabled, store_id, cost_price, price')
    .eq('id', query.product_id)
    .single();

  if (productError || !product) throw err(404, createApiError('PRODUCT_NOT_FOUND'));

  // Resolve store_id: explicit parameter > product's store_id (histórico)
  const resolvedStoreId = query.store_id || product.store_id;
  if (!resolvedStoreId) throw err(400, createApiError('INVALID_DATA', 'Producto sin tienda asignada'));

  if (!canReadStore(userOf(ctx), resolvedStoreId)) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  // If product has a cost_sheet_id, fetch it (histórico: si no se obtiene, se sigue)
  if (product.cost_sheet_id) {
    const { data: csData, error: csError } = await ctx.db
      .from('product_cost_sheets')
      .select('*')
      .eq('id', product.cost_sheet_id)
      .is('deleted_at', null)
      .single();

    if (!csError && csData) {
      const contract = mapProductCostSheetToContract(csData as never);
      const fcStatus = getProductFCStatus(product.cost_sheet_id, contract.cost_price, contract.sync_status);
      return { data: { ...contract, fc_status: fcStatus } };
    }
  }

  // No FC yet — resolve template from store (histórico)
  const { data: templateData, error: templateError } = await ctx.db
    .from('store_cost_templates')
    .select('*')
    .eq('store_id', resolvedStoreId)
    .eq('is_active', true)
    .maybeSingle();

  if (templateError) throw err(500, createApiError('STORE_COST_TEMPLATE_FETCH_FAILED', templateError.message));

  if (!templateData) {
    return {
      data: {
        product_id: query.product_id,
        store_id: resolvedStoreId,
        fc_status: 'sin_fc',
        needs_template: true,
        message: 'Esta tienda no tiene plantilla de FC asignada. Configure una plantilla predeterminada primero.',
      },
    };
  }

  return {
    data: {
      product_id: query.product_id,
      store_id: resolvedStoreId,
      template_id: templateData.template_id,
      template_data: templateData.template_data,
      modalidad: templateData.modalidad,
      pdf_format: templateData.pdf_format,
      fc_status: 'pendiente',
      needs_calculation: true,
      product_info: { name: product.name, cost_price: product.cost_price, price: product.price },
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// POST — guardar FC calculada
// ─────────────────────────────────────────────────────────────────────────────

const SHEET_SELECT = 'id, product_id, cost_price, cost_price_updated_at, sync_status';

/**
 * POST: guarda la FC calculada (insert o update según exista una FC activa
 * del producto) y enlaza el producto.
 *
 * FIX-FC-PERSIST-V3 se conserva: consultas directas con patrón
 * comprobar-then-insert/update (el índice único es parcial). La diferencia es
 * que el cliente es el de SESIÓN (RLS) y no service_role.
 */
export async function saveSheet(ctx: ProductCostSheetsCtx, input: SaveSheetInput): Promise<{ data: SavedSheet }> {
  // 1. Autorización explícita (histórica) sobre la tienda declarada.
  if (!canWriteStore(userOf(ctx), input.store_id)) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  // 2. NUEVO (F8): el producto debe existir, ser visible para la sesión (RLS)
  //    y pertenecer a la tienda declarada. Cierra el enlace cross-tienda.
  const { data: product, error: productError } = await ctx.db
    .from('products')
    .select('id, store_id')
    .eq('id', input.product_id)
    .maybeSingle();
  if (productError || !product || product.store_id !== input.store_id) {
    throw err(404, createApiError('PRODUCT_NOT_FOUND'));
  }

  // 3. Cliente admin para el enlace FK (antes de escribir: orden histórico).
  const admin = await adminForLink();

  // 4. FC activa existente del producto (histórico: error de lectura → insert).
  const { data: existingCS, error: existingErr } = await ctx.db
    .from('product_cost_sheets')
    .select('id')
    .eq('product_id', input.product_id)
    .is('deleted_at', null)
    .maybeSingle();

  // 4b. Reparación de datos huérfanos (hallazgo Codex #1919, P2): el POST antiguo
  //     podía registrar la FC de un producto de la tienda A bajo la tienda B. Esa
  //     fila queda OCULTA por RLS para la sesión de A y el insert chocaría con el
  //     índice único parcial (product_id WHERE deleted_at IS NULL) → 500 y el
  //     producto dejaría de ser editable. Si existe una FC activa del producto que
  //     la sesión no ve, pertenece a otra tienda: se retira lógicamente (solo
  //     deleted_at; es un dato inconsistente del bug ya cerrado) antes de crear
  //     la FC en la tienda real del producto. El llamador ya acreditó rol de
  //     escritura en esa tienda y que el producto pertenece a ella.
  //     Solo si la consulta de sesión terminó SIN error (hallazgo Codex #1919):
  //     un fallo transitorio de lectura no debe interpretarse como «FC oculta».
  if (!existingCS && !existingErr) {
    const { data: hidden } = await admin
      .from('product_cost_sheets')
      .select('id, store_id')
      .eq('product_id', input.product_id)
      .is('deleted_at', null)
      .maybeSingle();
    // Doble comprobación: únicamente se retira si pertenece a OTRA tienda.
    if (hidden && hidden.store_id !== input.store_id) {
      await admin
        .from('product_cost_sheets')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', hidden.id);
    }
  }

  const fields = {
    template_id: input.template_id,
    modalidad: input.modalidad,
    calculated_data: input.calculated_data,
    cost_price: input.cost_price,
  };
  const synced = { ...fields, sync_status: 'synced' };

  let csData: SavedSheet;
  if (existingCS) {
    const { data, error: updateErr } = await ctx.db
      .from('product_cost_sheets')
      .update(synced)
      .eq('id', existingCS.id)
      .select(SHEET_SELECT)
      .single();
    if (updateErr) throw err(500, createApiError('PRODUCT_COST_SHEET_SAVE_FAILED', updateErr.message));
    csData = data as unknown as SavedSheet;
  } else {
    const { data, error: insertErr } = await ctx.db
      .from('product_cost_sheets')
      .insert({ product_id: input.product_id, store_id: input.store_id, ...synced })
      .select(SHEET_SELECT)
      .single();
    if (insertErr) throw err(500, createApiError('PRODUCT_COST_SHEET_SAVE_FAILED', insertErr.message));
    csData = data as unknown as SavedSheet;
  }

  // 5. Enlace FK — EXCEPCIÓN PRIVILEGIADA JUSTIFICADA (ver contracts.ts):
  //    solo la columna cost_sheet_id, de un producto y una FC ya acreditados
  //    por sesión. Errores ignorados (comportamiento histórico).
  await admin.from('products').update({ cost_sheet_id: csData.id }).eq('id', input.product_id);

  return { data: csData };
}

// ─────────────────────────────────────────────────────────────────────────────
// PATCH — borrado lógico (desconexión)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PATCH { cost_sheet_id }: marca deleted_at y limpia la referencia en los
 * productos (excepción FK). FC-USR-TEMPLATE: autorización por tienda de la FC.
 */
export async function softDeleteSheet(
  ctx: ProductCostSheetsCtx,
  costSheetId: string,
): Promise<{ data: { soft_deleted: true; cost_sheet_id: string } }> {
  // La FC se resuelve con el cliente de sesión (RLS): de otra tienda → 404.
  const { data: targetSheet, error: fetchError } = await ctx.db
    .from('product_cost_sheets')
    .select('id, store_id, deleted_at')
    .eq('id', costSheetId)
    .maybeSingle();

  if (fetchError || !targetSheet) throw err(404, createApiError('PRODUCT_NOT_FOUND'));
  if (!canWriteStore(userOf(ctx), targetSheet.store_id)) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  // Idempotente: ya estaba desconectada (histórico)
  if (targetSheet.deleted_at) return { data: { soft_deleted: true, cost_sheet_id: costSheetId } };

  // Borrado lógico con cliente de sesión: la política UPDATE de RLS admite
  // exactamente los mismos roles que la comprobación explícita anterior.
  const admin = await adminForLink();
  // `.select('id')` permite comprobar que RLS aplicó realmente la escritura
  // (hallazgo Codex #1919): 0 filas sin error = la sesión ya no puede escribir
  // la FC (p. ej. membresía revocada entre la lectura y este UPDATE). En ese
  // caso se falla de forma cerrada SIN desenlazar productos con el cliente admin.
  const { data: updated, error: updateError } = await ctx.db
    .from('product_cost_sheets')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', costSheetId)
    .select('id');

  if (updateError) {
    console.error('[product-cost-sheets] Soft-delete error:', updateError.message);
    throw err(500, createApiError('PRODUCT_COST_SHEET_SAVE_FAILED'));
  }
  if (!updated || updated.length === 0) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  // Limpia la referencia en los productos (excepción FK; errores ignorados).
  await admin.from('products').update({ cost_sheet_id: null }).eq('cost_sheet_id', costSheetId);

  return { data: { soft_deleted: true, cost_sheet_id: costSheetId } };
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /invalidate — invalidar las FC de una tienda
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Marca `sync_status = 'pending'` en las FC activas de la tienda que no estén
 * ya pendientes. F3-T05: antes usaba service role porque el hook lo llamaba
 * desde un contexto sin rol; el endpoint valida el rol explícitamente y la
 * política UPDATE de RLS admite exactamente esos roles → cliente de sesión.
 */
export async function invalidateStore(ctx: ProductCostSheetsCtx, storeId: string): Promise<InvalidateResult> {
  if (!canWriteStore(userOf(ctx), storeId)) throw err(403, createApiError('STORE_ACCESS_DENIED'));

  const { data, error } = await ctx.db
    .from('product_cost_sheets')
    .update({ sync_status: 'pending', updated_at: new Date().toISOString() })
    .eq('store_id', storeId)
    .is('deleted_at', null)
    .neq('sync_status', 'pending')
    .select('id');

  if (error) {
    logger.error('FC', 'FC_INVALIDATE_ENDPOINT_FAILED', { storeId, error: error.message });
    throw err(500, createApiError('FC_INVALIDATE_FAILED', error.message));
  }

  const affected = data?.length ?? 0;
  logger.info('FC', 'FC_INVALIDATE_ENDPOINT_SUCCESS', { storeId, affected, invalidatedBy: userOf(ctx).id });
  return { success: true, affected, storeId };
}
