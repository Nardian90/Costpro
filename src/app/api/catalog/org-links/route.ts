import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getOrgCatalogLinks } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/org-links?tenantId= — enlaces de TODA la organización. */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const tenantId = request.nextUrl.searchParams.get('tenantId') || '';
    if (!tenantId) {
      return NextResponse.json({ error: 'tenantId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const links = await getOrgCatalogLinks(maestroCtx(session), tenantId);
    return NextResponse.json({ links });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/org-links',
);

export const dynamic = 'force-dynamic';
