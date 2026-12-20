/**
 * GET /api/cash-report/details
 *
 * Devuelve los documentos individuales que componen un grupo del reporte de caja.
 * Query: type=sale|payment, method=cash|transfer|zelle, currency=CUP|USD|MLC,
 *        start_date, end_date, ref_type? (para payments)
 *
 * FIX-C1+FIX-METHOD (2026-07-14): el frontend enviaba "efectivo" en vez de "cash".
 * Ahora acepta ambos (traduce español→inglés).
 *
 * F7 (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001): ADAPTADOR HTTP DELGADO — las
 * tres ramas (venta / comisión / pagos) viven en la puerta de dominio Finanzas
 * (src/server/finanzas). F7 añade la verificación UNIFORME de membresía
 * (canManageStore) que ya exigía la ruta principal del reporte.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import {
  finanzasCtx,
  getPaymentDetails,
  parsePaymentDetailsQuery,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getPaymentDetails(finanzasCtx(session), parsePaymentDetailsQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
