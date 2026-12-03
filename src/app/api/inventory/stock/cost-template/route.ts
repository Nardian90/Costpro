import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — puerta de datos del dominio Inventario
import { inventarioCtx, getStoreCostTemplate } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/cost-template?storeId=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — plantilla de costo activa de la tienda
 * (migra la Query 2 de useProductFCStatus: mismas columnas, mismo maybeSingle;
 * null cuando la tienda no tiene plantilla configurada).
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
    const result = await getStoreCostTemplate(inventarioCtx(session), { storeId });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/cost-template',
);
