/**
 * API Store Config — Suscripción (plan propio).
 * (ADNEGOCIO-GW-F6A-001 — F6a, apertura de OLA 3)
 *
 * GET  /api/store-config/subscription-plan
 *      Estado de suscripción de la sesión: { plan, store_count, max_stores_limit }.
 *      Corrige la lectura histórica rota de la UI (membresías por status='active',
 *      la columna is_active no existe; planes del enum vivo plan_t).
 *
 * PUT  /api/store-config/subscription-plan   Body: { plan: 'free'|'pro'|'enterprise' }
 *      Cambio del plan PROPIO. La puerta replica server-side la política del
 *      trigger SEC-005 (solo administradores) y el trigger permanece como
 *      barrera final. Migración del write directo de SettingsView:586.
 */

import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { storeConfigCtx, getSubscriptionPlan, changeOwnPlan } from '@/server/store-config/service';
import { changeOwnPlanSchema } from '@/server/store-config/contracts';
import { storeConfigErrorResponse } from '@/server/store-config/http';

async function getHandler(_req: NextRequest, session: AuthenticatedSession) {
  try {
    const info = await getSubscriptionPlan(storeConfigCtx(session));
    return NextResponse.json(info);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

async function putHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = changeOwnPlanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Parámetros inválidos',
          code: 'ERR_VALIDATION',
          details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        { status: 400 },
      );
    }
    const result = await changeOwnPlan(storeConfigCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return storeConfigErrorResponse(e);
  }
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/store-config/subscription-plan');
export const PUT = withTracing(
  withAuth(
    withSecurity(putHandler, {
      rateLimitKey: 'store-config:subscription-plan:put',
      maxRequests: 10,
    }),
  ) as any,
  'PUT /api/store-config/subscription-plan',
);
