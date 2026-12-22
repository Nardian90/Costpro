/**
 * @file GET /api/cash-report/payment-totals
 * @description Devuelve los totales de cobros por MONEDA REAL DE COBRO,
 * reconstruyendo desde transaction_items + transactions (fuente única:
 * src/lib/cash-report/collection-currency.ts).
 *
 * Esto es necesario porque:
 *   - /api/cash-report agrupa por payment_method y no desglosa 'mixed'
 *   - /api/cash-report/items-summary tiene cash_paid=0 cuando el RPC create_sale
 *     no propaga los montos a transaction_items
 *
 * INCIDENTE 2026-10-16 (ENERVIDA): los pools de transactions están en CUP
 * canónico; clasificar por sale_currency escondía los cobros en USD. La
 * reconstrucción identifica la moneda real de cada cobro (filas de pago por
 * ítem V2 + regla legado de conversión exacta) y separa CUP/USD.
 *
 * Respuesta:
 *   {
 *     "totals": {
 *       "CUP": { "cash": 153350, "transfer": 2400, "zelle": 0, "total": 155750 },
 *       "USD": { "cash": 40,     "transfer": 0,    "zelle": 0, "total": 40 }
 *     },
 *     "equiv_cash_other_cup": 31600,   — MISIÓN DEFINITIVA 2026-10-24: canónico
 *        CUP de los cobros EN EFECTIVO de otra moneda (Σ amountCup buckets no-CUP;
 *        consolidación de la hoja canónica CUP — NO es una segunda venta)
 *     "equiv_voucher_other_cup": 0      — ídem vouchers (informativo)
 *   }
 *
 * F7 (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001): ADAPTADOR HTTP DELGADO — la
 * lógica vive en la puerta de dominio Finanzas. HALLAZGO F7 corregido aquí:
 * la ruta usaba cliente ADMIN (service_role) para sus lecturas (resto
 * artesanal sin RLS, comentario «consistent with other cash-report endpoints»
 * era FALSO) — ahora usa CLIENTE DE SESIÓN (RLS barrera final, misma
 * respuesta para usuarios legítimos; ver getPaymentTotals en la puerta).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import {
  finanzasCtx,
  getPaymentTotals,
  parsePeriodQuery,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getPaymentTotals(finanzasCtx(session), parsePeriodQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error?.message || 'Internal error' }, { status: 500 });
  }
}

export const GET = withTracing(
  withAuth(getHandler) as Parameters<typeof withTracing>[0],
  'GET /api/cash-report/payment-totals',
);
