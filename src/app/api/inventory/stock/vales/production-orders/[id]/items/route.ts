import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, listValeProductionOrderItems } from '@/server/inventario/service';
import { listValeProductionOrderItemsSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/vales/production-orders/[id]/items?storeId=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — items (líneas) de una OT activa para
 * la asociación producto ↔ línea de OT. Migra la consulta directa de
 * ValeSalidaCreateModal Y la de pos/ValeSalidaPanel. Fail-closed: la OT debe
 * pertenecer a la tienda indicada (404/403 si es ajena o inexistente).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    // withStoreAccess invoca el handler con (req, session): el segmento dinámico
    // se extrae de la URL real (mismo patrón de las rutas [id] de la casa).
    const id = request.nextUrl.pathname.split('/').filter(Boolean).at(-2) ?? '';
    const sp = request.nextUrl.searchParams;
    const raw = {
      orderId: id || '',
      storeId: sp.get('storeId') || sp.get('store_id') || '',
    };
    const parsed = listValeProductionOrderItemsSchema.safeParse(raw);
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

    const result = await listValeProductionOrderItems(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/vales/production-orders/[id]/items',
);
