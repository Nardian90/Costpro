import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, getValeStock } from '@/server/inventario/service';
import { getValeStockSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/vales/stock
 * Body: { storeId, productIds[] }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — stock vigente por lote de productos
 * (migra la consulta directa a `inventory` del modo edición de
 * ValeSalidaCreateModal: hidrata el stock de las líneas del vale que se
 * continúa editando; la validación client-side sigue siendo consultativa —
 * la barrera final es el servidor). POST porque el lote de ids viaja en el
 * cuerpo (URLs seguras, tope 500).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = getValeStockSchema.safeParse(body);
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

    const result = await getValeStock(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler, { rateLimitKey: 'vales-stock', maxRequests: 30 })) as any,
  'POST /api/inventory/stock/vales/stock',
);
