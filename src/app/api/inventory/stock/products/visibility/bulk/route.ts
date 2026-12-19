import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — puerta de datos del dominio Inventario
import { inventarioCtx, setProductsVisibilityBulk } from '@/server/inventario/service';
import { setProductsVisibilityBulkSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/products/visibility/bulk
 * Body: { storeId, productIds: string[], flags: { ... } }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — toggle masivo de visibilidad (migra
 * handleBulkVisibility / handleBulkField de InventoryView). La ruta valida el
 * cuerpo con el contrato Zod del dominio (fail-fast 400 con detalles, tope de
 * 500 ids); la puerta revalida membresía, aplica un único update con filtro de
 * tienda en el origen y audita server-side por producto cuando cambia
 * visible_en_tienda.
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    // Rate limit de escritura (mismo patrón que la puerta Recepciones).
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-visibility-bulk:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = setProductsVisibilityBulkSchema.safeParse(body);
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

    const result = await setProductsVisibilityBulk(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/products/visibility/bulk',
);
