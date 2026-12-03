import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, getExportCostData } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/export?storeId=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — datos de costo para la exportación
 * COMPLETA del stock (regla IPV): hojas de costo de la tienda + plantilla
 * activa. Las páginas de productos las sirve /api/inventory/stock/products
 * (misma fuente canónica); el ciclo completo con su tope de seguridad
 * fail-closed permanece en el cliente (probado por unit tests).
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
    const result = await getExportCostData(inventarioCtx(session), { storeId });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/export',
);
