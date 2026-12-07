/**
 * PUERTA DE DATOS POR OPERACIÓN — POS Undo de venta · service.ts
 * (ADNEGOCIO-SEC-B8-VOID-POLICY-C, B-8 MODELO C Nivel 1)
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para deshacer la venta que
 * el actor acaba de realizar en el POS.
 *
 * AUTORIDAD ÚNICA DE LA DECISIÓN:
 *   public.can_pos_undo_transaction(tx_id, actor) — la MISMA función
 *   normativa que evalúa el cuerpo de void_transaction (última barrera).
 *   La puerta la consulta ANTES de ejecutar para responder 403/409/422
 *   con un MENSAJE PRECISO (venta ajena / ventana expirada / rol), pero
 *   NO duplica la regla: si la puerta y la RPC divergieran algún día, la
 *   RPC manda (fail-closed).
 *
 * REGLAS INNEGOCIABLES (misión ADNEGOCIO-SEC-B8-VOID-POLICY-C §3/§4):
 *  · Actor SIEMPRE de la sesión (session.user.id). Ningún user_id,
 *    seller_id, store_id, rol o fecha del body es autoridad — el contrato
 *    Zod .strict() ni siquiera los admite.
 *  · Propiedad, tienda, estado y edad de la venta se leen del registro en
 *    la DB (nunca del cliente).
 *  · Ventana del cajero: 300 s con reloj de servidor (now() dentro de
 *    can_pos_undo_transaction). El botón/toast del POS es orientativo.
 *  · Ejecución con service_role + p_user_id = session.user.id (la RPC
 *    re-valida identidad → tienda → estado → política Nivel 1 y audita
 *    VOID_SALE/POS_UNDO con el actor real). service_role NO sustituye a
 *    la autorización: la decisión ya se tomó contra la política normativa
 *    y la RPC la re-evalúa.
 *  · Sin confirmaciones falsas: un error de ejecución se devuelve como
 *    tal; el éxito exige el resultado explícito de la RPC.
 *
 * QUÉ NO ES
 *  - NO es la reversión administrativa (Nivel 2): esa vive en
 *    /api/reverse → can_admin_reverse_transaction → reverse_transaction_v2,
 *    con su propia política (admin/manager/encargado, venta ajena OK, sin
 *    ventana). Esta puerta NO toca esa semántica.
 *  - NO altera la semántica contable/documental/inventario de
 *    void_transaction (stock con conversion_factor, exclusión de
 *    servicios, estados, idempotencia ERR_ALREADY_VOIDED).
 */
import { NextResponse } from 'next/server';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import type { PosUndoSaleInput } from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Guard server-only (runtime): este módulo jamás debe ejecutarse en
// navegador. (En Vitest/jsdom `window` existe — entorno de test eximido.)
// ─────────────────────────────────────────────────────────────────────────────
if (typeof window !== 'undefined' && process.env.VITEST !== 'true') {
  throw new Error(
    '[server/pos-undo] Este servicio es exclusivamente server-side. ' +
    'Importarlo desde código de navegador está prohibido (B-8 §4).',
  );
}

/** Contexto de ejecución: la sesión autenticada es la ÚNICA fuente del actor. */
export type PosUndoCtx = { session: AuthenticatedSession };

/**
 * Errores de la puerta con código estable + HTTP. El POS los traduce a
 * mensajes claros (usePOSCheckout); nunca se exponen detalles técnicos.
 */
export class PosUndoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PosUndoError';
  }
}

interface TxRow {
  store_id: string | null;
  status: string | null;
  seller_id: string | null;
  created_at: string | null;
}

/**
 * POST /api/pos/undo — deshacer la propia venta dentro de la ventana.
 * Devuelve el resultado de la RPC ({status:'success', transaction_id}).
 */
export async function posUndoSale(ctx: PosUndoCtx, input: PosUndoSaleInput): Promise<unknown> {
  const actorId = ctx.session.user.id;
  const supabase = getSupabaseAdminSafe();
  if (!supabase) {
    throw new PosUndoError(500, 'CONFIG_ERROR', 'Configuración del servidor incompleta');
  }

  // ── 1) El registro se lee de la DB: tienda, estado, propietario y edad
  //       NUNCA llegan del cliente. 404 si la venta no existe (sin filtrar
  //       por tienda: la no-existencia no filtra información cruzada).
  const { data: tx, error: txErr } = await supabase
    .from('transactions')
    .select('store_id, status, seller_id, created_at')
    .eq('id', input.transactionId)
    .single();

  if (txErr || !tx) {
    throw new PosUndoError(404, 'ERR_TX_NOT_FOUND', 'Venta no encontrada');
  }

  // ── 2) AUTORIDAD ÚNICA: la decisión la toma la política normativa DB
  //       (can_pos_undo_transaction) con el actor de la sesión.
  const { data: canUndo, error: authzErr } = await supabase.rpc('can_pos_undo_transaction', {
    p_transaction_id: input.transactionId,
    p_actor: actorId,
  });

  if (authzErr) {
    logger.error('DATABASE', 'POS_UNDO_AUTHZ_CHECK_FAILED', {
      transactionId: input.transactionId, userId: actorId, error: authzErr.message,
    });
    throw new PosUndoError(500, 'INTERNAL_ERROR', 'No se pudo verificar la autorización');
  }

  if (canUndo !== true) {
    // Mensaje PRECISO derivado del registro (solo para explicar el 403 —
    // la decisión ya la tomó la política, esto no es una segunda regla).
    const txRow = tx as TxRow;
    if (txRow.status === 'voided') {
      throw new PosUndoError(409, 'ERR_ALREADY_VOIDED', 'Esta venta ya fue anulada');
    }
    if (txRow.status !== 'completed') {
      throw new PosUndoError(422, 'ERR_INVALID_TRANSITION', 'Solo una venta completada puede deshacerse');
    }
    if (txRow.seller_id !== actorId) {
      throw new PosUndoError(403, 'ERR_NOT_SELLER', 'Solo puedes deshacer tus propias ventas');
    }
    const ageSeconds =
      txRow.created_at ? Math.floor((Date.now() - new Date(txRow.created_at).getTime()) / 1000) : null;
    if (ageSeconds === null || ageSeconds < 0) {
      throw new PosUndoError(403, 'ERR_UNDO_WINDOW_INVALID', 'Fecha de la venta inconsistente');
    }
    if (ageSeconds > 300) {
      throw new PosUndoError(403, 'ERR_UNDO_WINDOW_EXPIRED', 'La ventana de 5 minutos para deshacer la venta ya expiró');
    }
    throw new PosUndoError(403, 'ERR_POS_ROLE_REQUIRED', 'Se requiere rol de operador POS en la tienda de la venta');
  }

  // ── 3) EJECUCIÓN con service_role + actor de la sesión. La RPC es la
  //       última barrera: re-valida identidad, tienda, estado y política
  //       Nivel 1 (carrera entre el check y la ejecución incluida) y
  //       audita VOID_SALE con metadata.operation = 'POS_UNDO'.
  const { data: rpcResult, error: rpcError } = await supabase.rpc('void_transaction', {
    p_transaction_id: input.transactionId,
    p_reason: input.reason,
    p_user_id: actorId,
  });

  if (rpcError) {
    const msg = rpcError.message || '';
    logger.warn('DATABASE', 'POS_UNDO_FAILED', {
      transactionId: input.transactionId, userId: actorId, error: msg,
    });
    if (msg.includes('ERR_TX_NOT_FOUND')) throw new PosUndoError(404, 'ERR_TX_NOT_FOUND', 'Venta no encontrada');
    if (msg.includes('ERR_ALREADY_VOIDED')) throw new PosUndoError(409, 'ERR_ALREADY_VOIDED', 'Esta venta ya fue anulada');
    if (msg.includes('ERR_INVALID_TRANSITION')) throw new PosUndoError(422, 'ERR_INVALID_TRANSITION', 'La venta ya no está en un estado deshacible');
    if (msg.includes('ERR_UNAUTHORIZED')) throw new PosUndoError(403, 'ERR_UNAUTHORIZED', 'No autorizado para deshacer esta venta');
    throw new PosUndoError(500, 'INTERNAL_ERROR', 'No se pudo deshacer la venta');
  }

  logger.info('DATABASE', 'POS_SALE_UNDONE', {
    transactionId: input.transactionId, userId: actorId,
  });

  return rpcResult;
}

/** Traducción HTTP de los errores de la puerta (ruta delgada). */
export function posUndoErrorResponse(e: unknown): NextResponse {
  if (e instanceof PosUndoError) {
    return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
  }
  logger.error('AUDIT', 'POS_UNDO_UNEXPECTED_ERROR', { error: e instanceof Error ? e.message : String(e) });
  return NextResponse.json({ error: 'INTERNAL_ERROR', message: 'Error inesperado' }, { status: 500 });
}
