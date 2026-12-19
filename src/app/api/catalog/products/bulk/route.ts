import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
import { productosCtx, bulkUpsertProducts } from '@/server/productos/service';
import { bulkUpsertProductsGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * POST /api/catalog/products/bulk — upsert de importación.
 * Misma semántica que useBulkUpdateProducts (onConflict sku,store_id),
 * con tenant_id resuelto DEL SERVIDOR por tienda.
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-products-bulk:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = bulkUpsertProductsGatewaySchema.safeParse(body);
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
    const result = await bulkUpsertProducts(productosCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/catalog/products/bulk',
);

export const dynamic = 'force-dynamic';
