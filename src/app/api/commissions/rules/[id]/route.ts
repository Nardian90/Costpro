/**
 * @file PATCH+DELETE /api/commissions/rules/[id] — REGLA DE COMISIÓN (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/comisiones`
 * (ADNEGOCIO-ARCH-GW-F8, lote 1). La regla se resuelve por id con el cliente
 * de SESIÓN (RLS): una regla de otra tienda es inexistente (404).
 *
 *   PATCH /api/commissions/rules/[id]  — actualización parcial; para
 *        type='product_specific', product_ids[] reemplaza la lista completa.
 *   DELETE /api/commissions/rules/[id]  — cascade elimina commission_rule_products.
 *
 * v2 (2026-07-15) — audit doc C1. NOTA: withAuth no pasa el context object con
 * params, por eso el id se extrae de la URL (extractRuleIdFromPath).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { ComisionesError, extractRuleIdFromPath, updateRuleBodySchema, type UpdateRuleBody } from '@/server/comisiones/contracts';
import { comisionesErrorResponse } from '@/server/comisiones/http';
import { comisionesCtx, deleteRule, updateRule } from '@/server/comisiones/service';

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractRuleIdFromPath(req.nextUrl?.pathname ?? '');
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo de solicitud inválido', details: [] }, { status: 400 });
  }
  // Patrón F6a: validación con el contrato de la puerta; cuerpo 400 histórico.
  const parsedBody = updateRuleBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return comisionesErrorResponse(new ComisionesError(400, {
      error: 'Cuerpo de solicitud inválido',
      details: parsedBody.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    }));
  }
  try {
    const payload = await updateRule(comisionesCtx(session), id, parsedBody.data as UpdateRuleBody);
    return NextResponse.json(payload);
  } catch (error) {
    return comisionesErrorResponse(error);
  }
}

async function deleteHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractRuleIdFromPath(req.nextUrl?.pathname ?? '');
  try {
    const payload = await deleteRule(comisionesCtx(session), id);
    return NextResponse.json(payload);
  } catch (error) {
    return comisionesErrorResponse(error);
  }
}

export const PATCH = withAuth(withSecurity(patchHandler, {
  rateLimitKey: 'commissions-rules:patch',
  maxRequests: 20,
}));
export const DELETE = withAuth(withSecurity(deleteHandler, {
  rateLimitKey: 'commissions-rules:delete',
  maxRequests: 10,
}));
