import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
import { uuidLoose } from '@/validation/api-schemas';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import { materialRequestsCtx, submitMaterialRequest } from '@/server/solicitudes-materiales/service';
import { submitMaterialRequestSchema } from '@/server/solicitudes-materiales/contracts';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * POST /api/material-requests/[requestId]/submit
 * Body: { storeId }
 *
 * Borrador → En Revisión (emisión formal; dato 6: submitted_at). La RPC
 * submit_material_request valida estado draft con lock FOR UPDATE, acceso a
 * la tienda del documento y items ≥ 1, y escribe auditoría — todo en una
 * transacción. Repetir la operación tras éxito → ERR_NOT_DRAFT (fail-closed,
 * sin doble efecto): la máquina de estados ES la idempotencia de la transición.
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
    const { allowed } = await rateLimit(`material-requests-submit:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = submitMaterialRequestSchema.safeParse(body);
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

    const result = await submitMaterialRequest(materialRequestsCtx(session), requestId, parsed.data);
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
    'POST /api/material-requests/[requestId]/submit',
  )(req);
}
