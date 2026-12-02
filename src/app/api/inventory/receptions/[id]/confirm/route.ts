import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, confirmReceipt } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';

/**
 * POST /api/inventory/receptions/[id]/confirm
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — confirma una recepción pendiente
 * por la puerta del dominio (confirmReceipt → RPC transaccional
 * confirm_pending_reception: FOR UPDATE, PMP atómico, stock_movement,
 * status 'active', auditoría interna en BD).
 *
 * Idempotencia (misión FASE 5): reintentar una confirmación ya aplicada se
 * rechaza con 409 ERR_ALREADY_CONFIRMED — nunca duplica efectos.
 * La tasa aplicada es la almacenada en cada línea: la confirmación NO
 * recalcula valores históricos (misión FASE 7).
 *
 * Body: { storeId }
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/inventory\/receptions\/([^/]+)\/confirm/);
  return match?.[1] || null;
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });

  let storeId = '';
  try {
    const body = await req.json();
    storeId = String((body as Record<string, unknown>)?.storeId || '');
  } catch {
    // body opcional: sin storeId la puerta rechaza por validación
  }

  try {
    const result = await confirmReceipt(recepcionesCtx(session), { receiptId: id, storeId });
    return NextResponse.json({ success: true, receiptId: result.receiptId });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'receptions:confirm',
    maxRequests: 20,
  })) as any,
  'POST /api/inventory/receptions/[id]/confirm',
);
