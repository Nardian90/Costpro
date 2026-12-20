/**
 * GET /api/cash-report/items-summary
 *
 * Devuelve los items vendidos en el periodo, consolidados por producto
 * (UNA fila por producto) con los COBROS en su moneda real:
 *   - total_quantity (física) y qty_cup/qty_usd (CP-FIX 2026-11-20 §2.5)
 *   - unit_price (promedio CUP), total_cup (total histórico CUP)
 *   - cash_cup / transfer_cup / zelle_cup  → cobros en CUP por método
 *   - cash_usd / transfer_usd / zelle_usd / usd_total → cobros en USD (original)
 *   - has_payment_incident → incidencia REAL de cobro (regla §2.4 CP-FIX)
 * Compatibilidad: cash_paid/transfer_paid/zelle_paid siguen expuestos con los
 * importes CUP (columnas CUP del reporte).
 *
 * INCIDENTE 2026-10-16 (ENERVIDA): la clasificación por `sale_currency`
 * escondía los cobros en USD (los pools están en CUP canónico) y el reparto
 * proporcional ponía en cero las líneas con precio histórico 0 y cobro real
 * (SKU 108: 12 000 CUP). La reconstrucción vive en
 * src/lib/cash-report/collection-currency.ts (fuente única).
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
  getItemsSummary,
  parsePeriodQuery,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getItemsSummary(finanzasCtx(session), parsePeriodQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
