import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getOrgMasterProducts } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/master-products-org?tenantId=&search= — inventario de identidad compartida. */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const tenantId = sp.get('tenantId') || '';
    if (!tenantId) {
      return NextResponse.json({ error: 'tenantId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const rows = await getOrgMasterProducts(maestroCtx(session), tenantId, sp.get('search') || '');
    return NextResponse.json({ products: rows });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/master-products-org',
);

export const dynamic = 'force-dynamic';
