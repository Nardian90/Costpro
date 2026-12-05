import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — puerta de datos de Solicitudes de Materiales
import { materialRequestsCtx, searchFormProducts } from '@/server/solicitudes-materiales/service';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

/**
 * GET /api/material-requests/products/search?storeId=&term=
 *
 * Búsqueda de productos para el dato 5 del formulario SC-2-07 (migra la
 * SELECT directa del modal: productos ACTIVOS de la tienda por nombre/SKU,
 * columnas id/name/sku/unit_of_measure/stock_current, límite 6 histórico).
 * El término se sanea en el servicio antes de construir el filtro or().
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';
    const term = sp.get('term') || sp.get('searchTerm') || sp.get('search_term') || '';

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    if (!term.trim()) {
      return NextResponse.json(
        { error: 'term es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await searchFormProducts(materialRequestsCtx(session), { storeId, term });
    return NextResponse.json(result);
  } catch (e) {
    return materialRequestsErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/material-requests/products/search',
);

export const dynamic = 'force-dynamic';
