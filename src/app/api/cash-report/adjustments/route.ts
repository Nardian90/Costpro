/**
 * GET /api/cash-report/adjustments?start_date=ISO&end_date=ISO
 * POST /api/cash-report/adjustments
 *
 * Ajustes extraordinarios del Reporte de Entrega (§7 del brief — auditoría
 * 2026-10). Vía EXCEPCIONAL y controlada; no compensa errores de fórmulas.
 *
 * ⚠️ MISIÓN 2026-10-23 (§8) — DESACTIVACIÓN TEMPORAL:
 * POST rechaza TODA solicitud (503) mientras el flag central esté apagado
 * (src/lib/feature-flags.ts): ni admin, ni manager, ni encargado pueden
 * registrar ajustes extraordinarios; manipular el frontend no sirve porque
 * el control vive en la PUERTA. El GET se conserva para que los ajustes
 * HISTÓRICOS sigan visibles y auditables (no se borra ni altera ningún registro).
 *
 * POST body:
 *   {
 *     amount: number > 0            — importe (el signo lo da direction)
 *     direction: 'in' | 'out'       — in = suma al efectivo esperado; out = resta
 *     note: string (1..500)         — justificación OBLIGATORIA
 *     payment_date: 'YYYY-MM-DD'    — día del reporte al que pertenece
 *     idempotency_key?: string      — anti doble envío (uuid)
 *   }
 *
 * Persistencia: RPC register_cash_adjustment (migración 20261026000000 —
 * Fase A de la misión integral): advisory lock por tienda + validación de
 * saldo físico CUP para direction='out' + idempotencia, ATÓMICOS en el
 * servidor. Fila idéntica a la histórica (payment_transactions,
 * ref_type='adjustment', CUP, exchange_rate=1). El RPC get_cash_report NO los
 * incluye (filtra ref_type IN ('receipt','service')): el ajuste se integra
 * SOLO en el resumen del reporte vía /api/cash-report (campo `adjustments`).
 *
 * Restricciones de seguridad (cuando la función esté reactivada):
 *   - Rol admin/manager/encargado (el reporte lo usan esos roles).
 *   - Membresía de tienda del caller (canManageStore).
 *   - amount estrictamente > 0; dirección explícita; nota obligatoria.
 *   - Idempotencia: clave única por usuario+periodo+importe+dirección.
 *
 * F7 (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001): ADAPTADOR HTTP DELGADO — la
 * lógica (flag → rol → tienda → RPC/fallback) vive en la puerta de dominio
 * Finanzas (src/server/finanzas) con el MISMO orden de controles histórico.
 * Controles F10 intactos: withSecurity (CSRF + rate limit por usuario).
 */
import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import {
  finanzasCtx,
  listAdjustments,
  parseAdjustmentListQuery,
  registerAdjustment,
} from '@/server/finanzas/service';
import { FinanzasError } from '@/server/finanzas/contracts';
import { finanzasErrorResponse } from '@/server/finanzas/http';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await listAdjustments(finanzasCtx(session), parseAdjustmentListQuery(req));
    return NextResponse.json(payload);
  } catch (error: any) {
    if (error instanceof FinanzasError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error?.message || 'Error interno' }, { status: 500 });
  }
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    // El CUERPO crudo viaja a la puerta: el flag central corre ANTES de la
    // validación Zod (orden histórico §8 — 503 incluso con cuerpo inválido).
    const body = await req.json();
    const payload = await registerAdjustment(finanzasCtx(session), body);
    const isReplay = (payload as { idempotent_replay?: boolean }).idempotent_replay === true;
    return NextResponse.json(payload, { status: isReplay ? 200 : 201 });
  } catch (error: any) {
    if (error instanceof FinanzasError || error instanceof ZodError) return finanzasErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: error?.message || 'Error interno' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
export const POST = withAuth(withSecurity(postHandler, {
  rateLimitKey: 'cash-report-adjustments:post',
  maxRequests: 10,
}));
