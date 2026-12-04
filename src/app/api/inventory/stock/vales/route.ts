import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, listValeSalidas } from '@/server/inventario/service';
import { listValeSalidasSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/vales?storeId=&status=&from=&to=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — listado documental de Vales de Salida
 * (migra el queryFn directo de ValesSalidaView: mismos embeds
 * items/products/creator/voider/confirmer/production_orders, mismo orden
 * cronológico descendente y paginación real por rango «Cargar más»).
 * Filtro opcional de estado resuelto EN LA FUENTE.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const raw = {
      storeId: sp.get('storeId') || sp.get('store_id') || '',
      status: sp.get('status') || undefined,
      from: sp.get('from') || undefined,
      to: sp.get('to') || undefined,
    };
    const parsed = listValeSalidasSchema.safeParse({
      ...raw,
      // 'all' o vacío = sin filtro de estado (comportamiento histórico).
      status: raw.status && raw.status !== 'all' ? raw.status : null,
    });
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

    const result = await listValeSalidas(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/vales',
);
