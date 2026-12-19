import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
import { uuidLoose } from '@/validation/api-schemas';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import { materialRequestsCtx, updateMaterialRequest } from '@/server/solicitudes-materiales/service';
import { updateMaterialRequestSchema } from '@/server/solicitudes-materiales/contracts';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * PUT /api/material-requests/[requestId]
 * Body: { storeId, fechaEmision, warehouseId?, …, items[] }
 *
 * Edición de una solicitud en BORRADOR — la RPC update_material_request
 * exige estado draft con lock FOR UPDATE y reemplaza cabecera+líneas en una
 * transacción (valida TODO antes de mutar; snapshots servidor). La puerta
 * pre-verifica membresía, coherencia tienda↔documento y estado para entregar
 * errores limpios (404/403/409); la RPC revalida TODO post-lock.
 */
async function putHandler(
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
    const { allowed } = await rateLimit(`material-requests-update:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = updateMaterialRequestSchema.safeParse(body);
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

    const result = await updateMaterialRequest(
      materialRequestsCtx(session),
      requestId,
      parsed.data,
    );
    return NextResponse.json(result);
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ requestId: string }> };

export async function PUT(req: NextRequest, ctx: RouteContext) {
  const { requestId } = await ctx.params;
  return withTracing(
    withStoreAccess(withSecurity((r: NextRequest, s: AuthenticatedSession) => putHandler(r, s, requestId) as any) as any),
    'PUT /api/material-requests/[requestId]',
  )(req);
}
