import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
import { uuidLoose } from '@/validation/api-schemas';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import { materialRequestsCtx, confirmMaterialRequest } from '@/server/solicitudes-materiales/service';
import { confirmMaterialRequestSchema } from '@/server/solicitudes-materiales/contracts';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * POST /api/material-requests/[requestId]/confirm
 * Body: { storeId }
 *
 * En Revisión → Confirmada (datos 7 y 8 del SC-2-07: funcionario que autoriza
 * y empleado del almacén que recibe, misma transacción). La puerta exige el
 * ROL documentado del dato 7 (admin/manager/encargado de la tienda — el mismo
 * gate que la UI; cierra la brecha del llamada-directa-RPC con membresía
 * básica) y la RPC confirm_material_request revalida estado in_review con
 * lock FOR UPDATE, acceso e items ≥ 1. SIN efectos sobre inventario
 * (documento logístico — semántica actual preservada). Confirmación
 * duplicada → ERR_NOT_IN_REVIEW fail-closed.
 */
async function postHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  requestId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(requestId);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: 'requestId inválido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const clientId = session.user.id;
    const { allowed } = await rateLimit(`material-requests-confirm:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = confirmMaterialRequestSchema.safeParse(body);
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

    const result = await confirmMaterialRequest(materialRequestsCtx(session), requestId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ requestId: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { requestId } = await ctx.params;
  return withTracing(
    withStoreAccess(withSecurity((r: NextRequest, s: AuthenticatedSession) => postHandler(r, s, requestId) as any) as any),
    'POST /api/material-requests/[requestId]/confirm',
  )(req);
}
