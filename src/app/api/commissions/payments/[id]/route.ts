/**
 * @file GET+PATCH /api/commissions/payments/[id] — PAGO DE COMISIÓN (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/comisiones`
 * (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002, lote 2). La tienda se
 * deriva del perfil activo de la sesión (nunca del cliente); un pago de otra
 * tienda es inexistente (404). El pago delega en el RPC `pay_commission`
 * (FIN-014) exactamente como lo hacía la ruta.
 *
 *   PATCH /api/commissions/payments/[id]  { action: 'approve' | 'pay' | 'cancel', ... }
 *
 * FIX-AUD4-1: withAuth no pasa el context object con params, por eso el id se
 * extrae de la URL (extractPaymentIdFromPath).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import {
  ComisionesError,
  extractPaymentIdFromPath,
  updatePaymentBodySchema,
} from '@/server/comisiones/contracts';
import { comisionesErrorResponse } from '@/server/comisiones/http';
import { comisionesCtx, getPayment, updatePayment } from '@/server/comisiones/service';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const payload = await getPayment(comisionesCtx(session), extractPaymentIdFromPath(req.nextUrl?.pathname ?? ''));
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof ComisionesError) return comisionesErrorResponse(error);
    console.error('[commissions/get] Error:', error);
    return comisionesErrorResponse(error);
  }
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractPaymentIdFromPath(req.nextUrl?.pathname ?? '');
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Datos inválidos', details: { formErrors: ['JSON inválido'], fieldErrors: {} } }, { status: 400 });
  }
  // Patrón F6a: validación con el contrato de la puerta; cuerpo 400 histórico.
  const parsed = updatePaymentBodySchema.safeParse(body);
  if (!parsed.success) {
    return comisionesErrorResponse(new ComisionesError(400, { error: 'Datos inválidos', details: parsed.error.flatten() }));
  }
  try {
    const payload = await updatePayment(comisionesCtx(session), id, parsed.data);
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof ComisionesError) return comisionesErrorResponse(error);
    console.error('[commissions/patch] Error:', error);
    return comisionesErrorResponse(error);
  }
}

export const GET = withAuth(getHandler);
export const PATCH = withAuth(withSecurity(patchHandler, {
  rateLimitKey: 'commissions-payments:patch',
  maxRequests: 20,
}));
