import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — puerta de datos del dominio Inventario
import { inventarioCtx, searchAdjustmentProducts } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/adjustments/products/search?storeId=&searchTerm=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — búsqueda de productos para el modal de
 * creación de ajustes (migra la SELECT directa del modal: mismas columnas
 * id/name/sku/stock_current/cost_average, mismo límite 5). El término viaja
 * como parámetro — el servidor lo sanea antes de construir el filtro or(),
 * nunca se interpola crudo desde el navegador.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';
    const searchTerm = sp.get('searchTerm') || sp.get('search_term') || '';
    const limitRaw = sp.get('limit') || '';

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    if (!searchTerm.trim()) {
      return NextResponse.json(
        { error: 'searchTerm es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await searchAdjustmentProducts(inventarioCtx(session), {
      storeId,
      searchTerm,
      ...(limitRaw ? { limit: Number(limitRaw) } : {}),
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/adjustments/products/search',
);
