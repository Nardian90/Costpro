import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import {
  materialRequestsCtx,
  listMaterialRequests,
  createMaterialRequest,
} from '@/server/solicitudes-materiales/service';
import {
  createMaterialRequestSchema,
} from '@/server/solicitudes-materiales/contracts';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * GET /api/material-requests?storeId=&from=&to=
 *
 * Listado documental de la tienda (misma consulta histórica de
 * MaterialRequestsView: embeds items + 4 perfiles + OT + almacén, orden
 * created_at DESC, paginación real «Cargar más» con hasMore = página llena).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';
    const fromRaw = sp.get('from');
    const toRaw = sp.get('to');

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await listMaterialRequests(materialRequestsCtx(session), {
      storeId,
      ...(fromRaw !== null ? { from: Number(fromRaw) } : {}),
      ...(toRaw !== null ? { to: Number(toRaw) } : {}),
    });
    return NextResponse.json(result);
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

/**
 * POST /api/material-requests
 * Body: { storeId, fechaEmision, warehouseId?, almacenNombre?, …, items[], idempotencyKey? }
 *
 * Creación en BORRADOR — la RPC create_material_request (SECURITY DEFINER)
 * ejecuta numeración SM, snapshots servidor, validaciones de datos 1–5,
 * idempotencia por clave y auditoría en UNA transacción. La puerta la invoca
 * con el JWT del usuario (actor auth.uid()).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`material-requests:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createMaterialRequestSchema.safeParse(body);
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

    const result = await createMaterialRequest(materialRequestsCtx(session), parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/material-requests',
);

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/material-requests',
);

export const dynamic = 'force-dynamic';
