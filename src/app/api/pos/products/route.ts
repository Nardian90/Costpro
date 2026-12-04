import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-005 · Parte B — POS Products Read Gateway
import { productosCtx, listPosProducts } from '@/server/productos/service';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * GET /api/pos/products?storeId=&searchTerm=&category=&limit=&offset=
 *
 * PUERTA DE DATOS DEL DOMINIO PRODUCTOS (POS) — migra la llamada directa del
 * navegador a la RPC `get_products_for_pos` (useProducts / useSuspenseProducts /
 * prefetchProducts / búsqueda server-side de Cajero Express). La RPC canónica
 * NO se reimplementa: la puerta la invoca con el JWT del usuario (RLS y su
 * guard `has_store_access` intactos). VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';

    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await listPosProducts(productosCtx(session), {
      storeId,
      searchTerm: sp.get('searchTerm') ?? sp.get('search_term') ?? undefined,
      category: sp.get('category') ?? undefined,
      ...(sp.get('limit') ? { limit: sp.get('limit') as string } : {}),
      ...(sp.get('offset') ? { offset: sp.get('offset') as string } : {}),
    });
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/pos/products',
);
