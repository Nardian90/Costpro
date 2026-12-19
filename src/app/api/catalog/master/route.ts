import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, searchMasterProducts, createMasterProduct } from '@/server/productos/maestro';
import { createMasterProductGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * GET /api/catalog/master?storeId=&search=&onlyAvailable=
 * Búsqueda de maestros para una tienda (misma RPC search_master_products).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || '';
    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const rows = await searchMasterProducts(maestroCtx(session), {
      storeId,
      search: sp.get('search') || '',
      onlyAvailable: sp.get('onlyAvailable') === 'true',
    });
    return NextResponse.json({ products: rows });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/**
 * POST /api/catalog/master — crear maestro + fila local de ESTA tienda.
 * Misma RPC transaccional create_master_product (carrera SKU →
 * ERR_MASTER_SKU_EXISTS con el id del ganador; sin maestros duplicados).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-master-list:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createMasterProductGatewaySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 },
      );
    }
    const result = await createMasterProduct(maestroCtx(session), parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/catalog/master',
);

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/catalog/master',
);

export const dynamic = 'force-dynamic';
