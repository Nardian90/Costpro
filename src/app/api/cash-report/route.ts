/**
 * GET /api/cash-report?start_date=ISO&end_date=ISO
 *
 * Reporte de caja para entrega de dinero.
 * Devuelve: ventas por método+moneda, pagos por método+moneda, balance,
 * desglose de billetes sugerido y (AUDITORÍA 2026-10):
 *   - sales_split: split REAL de ventas por moneda desde transactions
 *     (cash_amount/transfer_amount/zelle_amount) — corrige D4: cash_balance_cup
 *     ahora incluye el tramo efectivo de ventas mixed.
 *   - adjustments: ajustes extraordinarios del periodo (ref_type='adjustment',
 *     dirección in/out con importe y nota — ver /api/cash-report/adjustments).
 *   - cash_balance_cup: recalculado con la MISMA fórmula centralizada que
 *     pantalla y PDF (src/lib/cash-report/summary.ts).
 *
 * FIX (2026-07-14): reescrito con withAuth + getSupabaseForSession.
 * Antes usaba supabase.auth.getUser() sin sesión SSR → 401 siempre.
 *
 * F7 (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001): esta ruta es un ADAPTADOR
 * HTTP DELGADO — todo el acceso a datos y la orquestación viven en la puerta
 * de dominio Finanzas (src/server/finanzas, patrón contracts/http/service).
 * Contrato de respuesta IDÉNTICO al histórico (paridad blindada por fixtures
 * dorados + pruebas F7 antes/después).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import {
  finanzasCtx,
  getCashReport,
  parseCashReportQuery,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getCashReport(finanzasCtx(session), parseCashReportQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
