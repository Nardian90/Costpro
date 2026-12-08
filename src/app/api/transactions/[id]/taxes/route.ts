/**
 * PATCH /api/transactions/[id]/taxes — corrección tributaria auditada de una
 * venta (PILOT-009 · Línea C — POS post-venta residual).
 *
 * Antes: TransactionDetailsModal llamaba la RPC update_transaction_taxes
 * directamente desde el navegador. Ahora:
 *  · Actor SIEMPRE de la sesión: la RPC (H0-R §9.4) resuelve v_actor :=
 *    auth.uid() SIN fallback service_role → la puerta ejecuta con el JWT de
 *    la SESIÓN (patrón PILOT-008 roles; RLS activa como segunda barrera).
 *  · Contrato .strict() mínimo y exacto: appliedTaxIds (solo ids — el
 *    servidor recalcula nombres/valores/impuestos/total desde
 *    tax_configurations, catálogo visible de la tienda) + reason (1..500).
 *    Cualquier identidad/tienda/importe del body → 400.
 *  · Autorización espejo de la RPC: is_admin() O has_store_role_as(actor,
 *    tienda_de_la_transacción, [admin,manager,encargado]) — la tienda se lee
 *    DE LA FILA (nunca del cliente); canManageStore es el espejo exacto.
 *    La RPC re-valida bajo FOR UPDATE (carreras incluidas).
 *  · Semántica contable INTACTA: la puerta no toca la aritmética canónica
 *    (base, reconstrucción desde catálogo, invariante PT002, NO-OP auditado,
 *    auditoría UPDATE_TRANSACTION_TAXES con old/new) — todo vive en la RPC.
 *  · B-8 INTOCABLE: esta ruta no toca void_transaction/reverse/undo.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canManageStore } from '@/lib/roles';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

const updateTaxesSchema = z.object({
  /** IDs de configuraciones de impuesto a aplicar (la RPC valida catálogo,
   *  visibilidad por tienda, duplicados y reconstruye el cálculo). */
  appliedTaxIds: z.array(z.string().regex(uuidRegex, 'id de impuesto inválido')).max(20),
  /** Motivo de la corrección tributaria (auditoría obligatoria). */
  reason: z.string().trim().min(1, 'El motivo del ajuste es obligatorio').max(500, 'El motivo no puede exceder 500 caracteres'),
}).strict();

interface TxRow {
  store_id: string | null;
  status: string | null;
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { allowed } = await rateLimit(`tx-taxes:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const url = new URL(req.url);
  const pathParts = url.pathname.split('/').filter(Boolean);
  // /api/transactions/[id]/taxes → id en la posición 2
  const txId = pathParts[2];
  if (!txId || !uuidRegex.test(txId)) {
    return NextResponse.json({ error: 'INVALID_DATA', message: 'ID de transacción inválido' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_DATA' }, { status: 400 });
  }
  const parsed = updateTaxesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_DATA', message: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }

  // JWT de la sesión: la RPC exige auth.uid() ≠ NULL (sin fallback
  // service_role) y RLS queda activa como segunda barrera.
  const db = getSupabaseForSession(session);

  // Lectura del registro para errores precisos (tienda/estado de la FILA).
  const { data: tx, error: txErr } = await db
    .from('transactions')
    .select('store_id, status')
    .eq('id', txId)
    .single();
  if (txErr || !tx) {
    return NextResponse.json({ error: 'ERR_TRANSACTION_NOT_FOUND', message: 'Venta no encontrada' }, { status: 404 });
  }
  const txRow = tx as TxRow;

  // Espejo de la autorización de la RPC (WHO): admin global O rol de gestión
  // EN LA TIENDA de la transacción. La RPC re-valida bajo FOR UPDATE.
  if (txRow.store_id && !canManageStore(session.user, txRow.store_id)) {
    return NextResponse.json({ error: 'ERR_UNAUTHORIZED', message: 'No tienes permiso para ajustar impuestos de esta venta' }, { status: 403 });
  }
  if (txRow.status && !['pending', 'completed'].includes(txRow.status)) {
    return NextResponse.json(
      { error: 'ERR_TRANSACTION_STATE', message: `La venta (${txRow.status}) no admite corrección tributaria` },
      { status: 422 },
    );
  }

  // Ejecución: firma endurecida /3 — solo ids + motivo. El servidor valida
  // contra tax_configurations, recalcula tax_amount/total_amount, impone la
  // invariante de pagos (PT002) y escribe la auditoría completa.
  const { data, error } = await db.rpc('update_transaction_taxes', {
    p_transaction_id: txId,
    p_applied_taxes: parsed.data.appliedTaxIds.map((id) => ({ id })),
    p_reason: parsed.data.reason,
  });

  if (error) {
    const msg = error.message || '';
    logger.warn('DATABASE', 'UPDATE_TX_TAXES_FAILED', { txId, userId: session.user.id, error: msg });
    if (msg.includes('ERR_TRANSACTION_NOT_FOUND')) {
      return NextResponse.json({ error: 'ERR_TRANSACTION_NOT_FOUND', message: 'Venta no encontrada' }, { status: 404 });
    }
    if (msg.includes('ERR_UNAUTHORIZED')) {
      return NextResponse.json({ error: 'ERR_UNAUTHORIZED', message: 'No tienes permiso para ajustar impuestos de esta venta' }, { status: 403 });
    }
    if (msg.includes('ERR_TRANSACTION_STATE')) {
      return NextResponse.json({ error: 'ERR_TRANSACTION_STATE', message: 'La venta no admite corrección tributaria en su estado actual' }, { status: 422 });
    }
    if (msg.includes('ERR_REASON_REQUIRED') || msg.includes('ERR_REASON_INVALID')) {
      return NextResponse.json({ error: msg.includes('ERR_REASON_INVALID') ? 'ERR_REASON_INVALID' : 'ERR_REASON_REQUIRED', message: 'Motivo inválido (1 a 500 caracteres)' }, { status: 400 });
    }
    if (msg.includes('ERR_APPLIED_TAX_INVALID')) {
      return NextResponse.json({ error: 'ERR_APPLIED_TAX_INVALID', message: 'Impuesto inválido, inactivo o no visible para la tienda de la venta' }, { status: 400 });
    }
    if (msg.includes('ERR_TOTAL_BELOW_PAYMENTS')) {
      return NextResponse.json({ error: 'ERR_TOTAL_BELOW_PAYMENTS', message: 'El nuevo total quedaría por debajo de los pagos registrados' }, { status: 422 });
    }
    return NextResponse.json({ error: msg || 'INTERNAL_ERROR' }, { status: 400 });
  }

  logger.info('DATABASE', 'TX_TAXES_UPDATED', { txId, userId: session.user.id });

  return NextResponse.json({ success: true, result: data ?? true });
}

export const PATCH = withTracing(
  withAuth(patchHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'PATCH /api/transactions/[id]/taxes',
);
