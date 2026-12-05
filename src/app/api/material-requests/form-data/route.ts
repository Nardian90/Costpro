import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import { materialRequestsCtx, getFormData } from '@/server/solicitudes-materiales/service';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * GET /api/material-requests/form-data?storeId=
 *
 * Catálogos del formulario SC-2-07 (migra el Promise.all histórico del modal:
 * almacenes activos de la tienda + OTs activas approved|in_progress|paused,
 * mismas columnas/orden/límites) en UNA respuesta { warehouses, productionOrders }.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await getFormData(materialRequestsCtx(session), { storeId });
    return NextResponse.json(result);
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/material-requests/form-data',
);

export const dynamic = 'force-dynamic';
