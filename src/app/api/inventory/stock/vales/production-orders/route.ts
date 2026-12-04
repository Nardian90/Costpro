import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, listValeProductionOrders } from '@/server/inventario/service';
import { listValeProductionOrdersSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/vales/production-orders?storeId=&limit=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — OTs activas de la tienda (approved /
 * in_progress / paused, 50 recientes) para la asociación de vales con órdenes
 * de producción. Migra la consulta directa de ValeSalidaCreateModal Y la de
 * pos/ValeSalidaPanel (misma selección, filtro y orden — una sola fuente).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const raw = {
      storeId: sp.get('storeId') || sp.get('store_id') || '',
      limit: sp.get('limit') || undefined,
    };
    const parsed = listValeProductionOrdersSchema.safeParse(raw);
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

    const result = await listValeProductionOrders(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/vales/production-orders',
);
