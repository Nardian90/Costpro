/**
 * GET /api/cash-report/commissions-summary
 *
 * Devuelve las comisiones pagadas en el periodo, agrupadas por trabajador:
 *   - worker_id, worker_name, ci
 *   - count (cuántos pagos)
 *   - amount_cup (total en CUP)
 *   - cash_paid, transfer_paid, zelle_paid
 *   - period_start, period_end (rango cubierto)
 *
 * Útil para el PDF de Reporte de Caja — detalle de comisiones a trabajadores.
 *
 * Query: start_date, end_date (ISO)
 *
 * F7 (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001): ADAPTADOR HTTP DELGADO — la
 * lógica vive en la puerta de dominio Finanzas (src/server/finanzas). F7 añade
 * la verificación UNIFORME de membresía (canManageStore).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import {
  finanzasCtx,
  getCommissionsSummary,
  parsePeriodQuery,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getCommissionsSummary(finanzasCtx(session), parsePeriodQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
