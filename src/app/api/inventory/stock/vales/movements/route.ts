import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, listValeMovements } from '@/server/inventario/service';
import { listValeMovementsSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/vales/movements?slipId=&storeId=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — movimientos de inventario del vale
 * (migra useMovimientosVale de ValeSalidaDetalleModal: mismo filtro
 * reference_id = slipId y mismo orden cronológico ascendente). Coherencia
 * fail-closed: el vale debe existir y pertenecer a la tienda indicada.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const raw = {
      slipId: sp.get('slipId') || sp.get('slip_id') || '',
      storeId: sp.get('storeId') || sp.get('store_id') || '',
    };
    const parsed = listValeMovementsSchema.safeParse(raw);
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

    const result = await listValeMovements(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/vales/movements',
);
