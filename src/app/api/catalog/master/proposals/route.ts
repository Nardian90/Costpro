import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getMasterProposals } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * GET /api/catalog/master/proposals?tenantId= — cola de propuestas de la
 * organización (RLS: miembros del tenant).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const tenantId = request.nextUrl.searchParams.get('tenantId') || '';
    if (!tenantId) {
      return NextResponse.json({ error: 'tenantId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const proposals = await getMasterProposals(maestroCtx(session), tenantId);
    return NextResponse.json({ proposals });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/master/proposals',
);

export const dynamic = 'force-dynamic';
