/**
 * POST /api/transfers/[transferId]/cancel — Cancelar transferencia
 * (PILOT-009 · Línea A — puerta única de cancelación, 2026-12-08)
 *
 * Antes: el navegador llamaba la RPC cancel_transfer directamente
 * (transfer-service) y le pasaba p_user_id explícito (identidad del
 * navegador). Ahora:
 *  · Actor SIEMPRE de la sesión (withAuth → session.user.id → p_user_id).
 *    Ninguna identidad del body es aceptada (contrato .strict()).
 *  · Autorización espejo de la RPC: cancel_transfer exige
 *    has_store_access_as(actor, ORIGEN) — canViewStore es su espejo exacto
 *    (admin global O cualquier membresía activa, clerk/warehouse incluidos).
 *    La RPC re-valida en servidor (última barrera).
 *  · Estado PENDIENTE pre-verificado para responder 409 preciso; la RPC
 *    re-valida con FOR UPDATE (carreras incluidas).
 *  · Motivo opcional (≤ 500 chars) — la RPC lo registra en notas y en la
 *    auditoría transfer_cancelled (actor real, reservas liberadas).
 *  · Sin cambio semántico: solo se retira la escritura directa del navegador.
 */

import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { canViewStore } from '@/lib/roles';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

const cancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
}).strict();

async function postHandler(
  req: NextRequest,
  session: AuthenticatedSession
) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { allowed } = await rateLimit(`transfer-cancel:${session.user.id}`, {
    windowMs: 60_000,
    maxRequests: 10,
  });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  // Extraer transferId de la URL (patrón /api/transfers/[transferId]/cancel)
  const url = new URL(req.url);
  const pathParts = url.pathname.split('/');
  const transferId = pathParts[pathParts.length - 2];
  if (!transferId || !uuidRegex.test(transferId)) {
    return NextResponse.json({ error: 'Invalid transfer_id' }, { status: 400 });
  }

  // Body opcional (reason) — contrato estricto sin identidad/tienda del cliente.
  let reason: string | undefined;
  try {
    const body = await req.json();
    const parsed = cancelSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: 'Cuerpo de solicitud inválido' }, { status: 400 });
    }
    reason = parsed.data.reason;
  } catch {
    // body opcional — sin motivo, la RPC aplica su default ('Cancelada')
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

  // Leer el registro (tienda de origen + estado) — NUNCA del cliente.
  const { data: transfer, error: transferError } = await admin
    .from('transfers')
    .select('id, origin_store_id, status')
    .eq('id', transferId)
    .single();

  if (transferError || !transfer) {
    return NextResponse.json({ error: 'Transfer not found' }, { status: 404 });
  }

  // Espejo de la RPC: acceso al ORIGEN (quien envía puede cancelar).
  if (!canViewStore(session.user, transfer.origin_store_id)) {
    return NextResponse.json({ error: 'Forbidden — no access to origin store' }, { status: 403 });
  }

  if (transfer.status !== 'PENDIENTE') {
    return NextResponse.json(
      { error: `ERR_TRANSFER_NOT_PENDING: la transferencia está ${transfer.status}` },
      { status: 409 }
    );
  }

  // Ejecución: actor de la sesión exclusivamente (p_user_id). La RPC
  // re-valida identidad + acceso al origen + estado con FOR UPDATE y audita
  // transfer_cancelled con el actor real.
  const { data, error } = await admin.rpc('cancel_transfer', {
    p_transfer_id: transferId,
    p_reason: reason ?? 'Cancelada',
    p_user_id: session.user.id,
  });

  if (error) {
    const msg = error.message || '';
    logger.warn('DATABASE', 'CANCEL_TRANSFER_FAILED', { transferId, userId: session.user.id, error: msg });
    if (msg.includes('ERR_UNAUTHORIZED')) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    }
    if (msg.includes('ERR_TRANSFER_NOT_PENDING') || msg.includes('NOT_PENDING')) {
      return NextResponse.json({ error: 'Transfer no está pendiente' }, { status: 409 });
    }
    if (msg.includes('not found') || msg.includes('NOT_FOUND')) {
      return NextResponse.json({ error: 'Transfer no encontrada' }, { status: 404 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  logger.info('DATABASE', 'TRANSFER_CANCELLED', { transferId, userId: session.user.id });

  return NextResponse.json({ success: true, ...(data as object || {}) });
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/transfers/[id]/cancel'
);
