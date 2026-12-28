/**
 * @file GET+POST /api/commissions/rules — REGLAS DE COMISIÓN (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/comisiones`
 * (ADNEGOCIO-ARCH-GW-F8, lote 1). La lógica de acceso a datos que vivía en
 * este handler (escrituras directas en commission_rules / commission_rule_products
 * — H-06) se ejecuta ahora en la puerta, con cliente de SESIÓN + RLS y
 * verificación explícita de membresía de tienda en servidor.
 *
 *   GET  /api/commissions/rules?store_id=...&worker_id=...&history=true
 *   POST /api/commissions/rules
 *     Body: { store_id, worker_id?, type, value_percent?, fixed_value?, salary_amount?,
 *             base_calculation, priority, valid_from, valid_to? }
 *
 * Las reglas son versionadas automáticamente por trigger SQL (sin cambios).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { ComisionesError, createRuleBodySchema, type CreateRuleBody } from '@/server/comisiones/contracts';
import { comisionesErrorResponse } from '@/server/comisiones/http';
import { comisionesCtx, createRule, listRules } from '@/server/comisiones/service';

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const { searchParams } = new URL(req.url);
    const query = Object.fromEntries(searchParams.entries());
    const payload = await listRules(comisionesCtx(session), query);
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
  const parsedBody = createRuleBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return comisionesErrorResponse(new ComisionesError(400, {
      error: 'Cuerpo de solicitud inválido',
      details: parsedBody.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    }));
  }
  try {
    const payload = await createRule(comisionesCtx(session), parsedBody.data as CreateRuleBody);
    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    if (error instanceof ComisionesError) return comisionesErrorResponse(error);
    // Fallback histórico EXACTO de esta ruta.
    return NextResponse.json({ error: (error as any)?.message || 'Internal error' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
export const POST = withAuth(withSecurity(postHandler, {
  rateLimitKey: 'commissions-rules:post',
  maxRequests: 10,
}));
