import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
import { productosCtx, listVariantsBatch } from '@/server/productos/service';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/variants?productIds=a,b,c — variantes activas del lote. */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const raw = request.nextUrl.searchParams.get('productIds') || '';
    const productIds = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const result = await listVariantsBatch(productosCtx(session), productIds);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/variants',
);

export const dynamic = 'force-dynamic';
