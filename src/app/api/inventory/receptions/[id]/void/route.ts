import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, voidReceipt } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: validación de borde con el
// contrato zod ÚNICO de la puerta (el servicio re-valida — defensa en
// profundidad).
import { voidReceiptSchema } from '@/server/recepciones/contracts';

/**
 * POST /api/inventory/receptions/[id]/void
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — anula una recepción por la puerta
 * del dominio (voidReceipt): 'pending' → void_pending_reception (conserva
 * líneas, resetea pagos); 'active' → reverse_receipt_v2 (revierte stock +
 * WAC + kardex + movimientos). Ambos RPC auditan en su propia transacción.
 *
 * El mensaje completo de los guards de negocio (pagos vivos, política
 * forward-only) viaja intacto para que la UI lo presente/parsee.
 *
 * Body: { storeId, reason?, operationDate? }
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/inventory\/receptions\/([^/]+)\/void/);
  return match?.[1] || null;
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // body opcional
  }

  // Validación de borde con el contrato de la puerta (400 ERR_VALIDATION;
  // el servicio re-valida internamente). reason/operationDate son opcionales.
  const parsed = voidReceiptSchema.safeParse({
    receiptId: id,
    storeId: typeof body.storeId === 'string' ? body.storeId : '',
    reason: typeof body.reason === 'string' ? body.reason : undefined,
    operationDate: typeof body.operationDate === 'string' ? body.operationDate : undefined,
  });
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    await voidReceipt(recepcionesCtx(session), parsed.data);
    return NextResponse.json({ success: true });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'receptions:void',
    maxRequests: 20,
  })) as any,
  'POST /api/inventory/receptions/[id]/void',
);
