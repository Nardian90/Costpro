/**
 * @file GET+POST /api/commissions/payments — PAGOS DE COMISIÓN (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/comisiones`
 * (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002, lote 2). La lógica de
 * acceso a datos que vivía en este handler (lectura de commission_payments,
 * recálculo server-side del importe e INSERT del borrador — H-06) se ejecuta
 * ahora en la puerta, con cliente de SESIÓN + RLS y autorización explícita.
 *
 *   GET  /api/commissions/payments?store_id=...&worker_id=...&status=...&limit=...
 *   POST /api/commissions/payments
 *     Body: { store_id, worker_id, period_start, period_end, calculated_amount,
 *             final_amount, rule_applied_id?, calculated_breakdown?,
 *             manual_adjustment_reason?, status? }
 *
 * Validaciones (sin cambios): no solapamiento de periodos por worker (índice
 * UNIQUE parcial) y manual_adjustment_reason obligatorio si final ≠ calculado.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import {
  ComisionesError,
  createPaymentBodySchema,
  parseListPaymentsQuery,
  type CreatePaymentBody,
} from '@/server/comisiones/contracts';
import { comisionesErrorResponse } from '@/server/comisiones/http';
import { comisionesCtx, createPayment, listPayments } from '@/server/comisiones/service';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const { searchParams } = new URL(req.url);
    const query = Object.fromEntries(searchParams.entries());
    const payload = await listPayments(comisionesCtx(session), parseListPaymentsQuery(query));
    return NextResponse.json(payload);
  } catch (error) {
    return comisionesErrorResponse(error);
  }
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo de solicitud inválido', details: [] }, { status: 400 });
  }
  // Patrón F6a: el adaptador valida con el contrato de la puerta (Zod) y
  // pasa parsed.data al servicio. Cuerpo de error 400 histórico (paridad).
  const parsedBody = createPaymentBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return comisionesErrorResponse(new ComisionesError(400, {
      error: 'Cuerpo de solicitud inválido',
      details: parsedBody.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    }));
  }
  try {
    const payload = await createPayment(comisionesCtx(session), parsedBody.data as CreatePaymentBody);
    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    if (error instanceof ComisionesError) return comisionesErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: (error as any)?.message || 'Internal error' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
export const POST = withAuth(withSecurity(postHandler, {
  rateLimitKey: 'commissions-payments:post',
  maxRequests: 10,
}));
