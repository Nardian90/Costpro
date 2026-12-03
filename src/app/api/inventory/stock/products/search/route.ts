import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, searchProducts } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/products/search?searchTerm=&storeId=&limit=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — búsqueda de productos para la
 * trazabilidad (fuente única `products`, mismo predicado ilike histórico).
 * El storeId es opcional (modo global): cuando llega, la puerta verifica el
 * acceso con la sesión; sin tienda, RLS limita las filas del usuario.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const searchTerm = sp.get('searchTerm') || '';
    if (!searchTerm.trim()) {
      return NextResponse.json(
        { error: 'searchTerm es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    const result = await searchProducts(inventarioCtx(session), {
      searchTerm,
      storeId: sp.get('storeId') || sp.get('store_id'),
      limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withAuth(getHandler) as any,
  'GET /api/inventory/stock/products/search',
);
