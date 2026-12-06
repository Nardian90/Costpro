import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getMasterLinkedImages } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * GET /api/catalog/master/[m[masterId]/linked-images — imágenes locales ya
 * asociadas a este maestro (promoción de imagen compartida, gobernanza).
 */
async function getHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  masterId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(masterId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'masterId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const linked = await getMasterLinkedImages(maestroCtx(session), masterId);
    return NextResponse.json({ linked });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ masterId: string }> };

export async function GET(req: NextRequest, ctx: RouteContext) {
  const { masterId } = await ctx.params;
  return withTracing(
    withStoreAccess((r: NextRequest, s: AuthenticatedSession) => getHandler(r, s, masterId) as any) as any,
    'GET /api/catalog/master/[m[masterId]/linked-images',
  )(req);
}

export const dynamic = 'force-dynamic';
