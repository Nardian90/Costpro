import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
import { productosCtx, bulkUpdatePrices } from '@/server/productos/service';
import { bulkPriceUpdateGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * POST /api/catalog/products/bulk-price
 * Body: { productIds, variantIds?, storeId, field, method, value, logParams? }
 *
 * RPC TRANSACCIONAL `bulk_update_product_prices` (PILOT-007): cálculo del
 * precio en el SERVIDOR (misma fórmula y redondeo), products + variantes +
 * price_change_history en UNA transacción. Antes: 4 pasos desde el
 * navegador, no atómicos, con el historial perdiéndose por RLS (sin tenant).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-products-bulk-price:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = bulkPriceUpdateGatewaySchema.safeParse(body);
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
    const result = await bulkUpdatePrices(productosCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/catalog/products/bulk-price',
);

export const dynamic = 'force-dynamic';
