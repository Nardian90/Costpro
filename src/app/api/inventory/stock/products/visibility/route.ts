import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — puerta de datos del dominio Inventario
import { inventarioCtx, setProductVisibility } from '@/server/inventario/service';
import { setProductVisibilitySchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * PATCH /api/inventory/stock/products/visibility
 * Body: { productId, storeId, flags: { visible_en_tienda?, price_visible?, stock_visible?, on_promotion? } }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — toggle de visibilidad de UN producto
 * (migra el update directo de InventoryView). withStoreAccess fija el contexto
 * de tienda autorizado desde el body; la ruta valida el cuerpo con el contrato
 * Zod del dominio (fail-fast 400 con detalles), la puerta revalida membresía,
 * filtra por id+tienda en el origen y audita server-side cuando cambia
 * visible_en_tienda.
 */
async function patchHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    // Rate limit de escritura (mismo patrón que la puerta Recepciones).
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-visibility:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = setProductVisibilitySchema.safeParse(body);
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

    const result = await setProductVisibility(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const PATCH = withTracing(
  withStoreAccess(withSecurity(patchHandler)) as any,
  'PATCH /api/inventory/stock/products/visibility',
);
