import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, findMasterBySku } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * GET /api/catalog/master/by-sku?storeId=&sku= — verificación anti-duplicado
 * del alta (fail-open silencioso como findMasterBySku: tienda no conectada
 * → null y el flujo manual continúa; la unicidad real la garantiza la BD).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || '';
    const sku = sp.get('sku') || '';
    if (!storeId || !sku) {
      return NextResponse.json({ error: 'storeId y sku son requeridos', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const master = await findMasterBySku(maestroCtx(session), storeId, sku);
    return NextResponse.json({ master });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/master/by-sku',
);

export const dynamic = 'force-dynamic';
