import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
import { productosCtx, listStoreCategories } from '@/server/productos/service';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/products/categories?storeId= — categorías únicas de la tienda. */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const storeId = request.nextUrl.searchParams.get('storeId') || '';
    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const result = await listStoreCategories(productosCtx(session), storeId);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/products/categories',
);

export const dynamic = 'force-dynamic';
