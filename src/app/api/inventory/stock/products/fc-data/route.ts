import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — puerta de datos del dominio Inventario
import { inventarioCtx, getProductsCostSheets } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/products/fc-data?storeId=&productIds=a,b,c
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — fichas de costo activas del lote de
 * productos indicado (migra la Query 1 de useProductFCStatus: mismas columnas,
 * mismos filtros store+deleted_at). La resolución pura de estados FC
 * (resolveProductFC) permanece en la UI. Tope 200 ids por llamada; la UI
 * trocea en lotes de 50 para mantener URLs seguras.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';
    const productIdsRaw = sp.get('productIds') || sp.get('product_ids') || '';
    const productIds = productIdsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    if (productIds.length === 0) {
      return NextResponse.json(
        { error: 'productIds es requerido (lista separada por comas)', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await getProductsCostSheets(inventarioCtx(session), {
      storeId,
      productIds,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/products/fc-data',
);
