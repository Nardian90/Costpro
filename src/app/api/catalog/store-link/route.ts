import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getStoreLink, storeLinkAction } from '@/server/productos/maestro';
import { storeLinkActionSchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

/** GET /api/catalog/store-link?storeId= — estado del enlace tienda↔catálogo. */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const storeId = request.nextUrl.searchParams.get('storeId') || '';
    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const link = await getStoreLink(maestroCtx(session), storeId);
    return NextResponse.json({ link });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/**
 * POST /api/catalog/store-link — Body: { action: 'connect'|'disconnect', storeId, reason? }
 * Mismas RPC certificadas (gobernador; desconectar NO borra productos).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-store-link:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = storeLinkActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 },
      );
    }
    const result = await storeLinkAction(maestroCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/store-link',
);

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/catalog/store-link',
);

export const dynamic = 'force-dynamic';
