import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, listStockMovements } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/movements?storeId=&dateFrom=&dateTo=&types=&productId=&from=&to=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — movimientos de existencias (trazabilidad
 * global §6/§8/§16): mismos filtros aplicados EN LA FUENTE que la vista
 * histórica. La paginación es por rango [from, to] con total exacto.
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
    // types=a,b,c — lista de movement_type internos reales.
    const typesParam = sp.get('types') || sp.get('movementTypes') || '';
    const movementTypes = typesParam
      ? typesParam.split(',').map((t) => t.trim()).filter(Boolean)
      : undefined;

    const result = await listStockMovements(inventarioCtx(session), {
      storeId,
      dateFrom: sp.get('dateFrom') ?? undefined,
      dateTo: sp.get('dateTo') ?? undefined,
      movementTypes,
      productId: sp.get('productId'),
      from: sp.get('from') ? Number(sp.get('from')) : undefined,
      to: sp.get('to') ? Number(sp.get('to')) : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/movements',
);
