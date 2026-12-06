import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, isCatalogGovernor } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/is-governor?tenantId= — capacidad de gobierno (fail-closed). */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const tenantId = request.nextUrl.searchParams.get('tenantId') || '';
    if (!tenantId) {
      return NextResponse.json({ error: 'tenantId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const governor = await isCatalogGovernor(maestroCtx(session), tenantId);
    return NextResponse.json({ governor });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/is-governor',
);

export const dynamic = 'force-dynamic';
