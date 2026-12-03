import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, listPaginatedProducts } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/products?storeId=&searchTerm=&category=&limit=&offset=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — productos paginados con existencias
 * (misma RPC canónica `get_paginated_products` que pintaba la UI). withStoreAccess
 * fija el contexto de tienda autorizado; la puerta revalida y RLS aplica encima.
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
    const result = await listPaginatedProducts(inventarioCtx(session), {
      storeId,
      searchTerm: sp.get('searchTerm') ?? undefined,
      category: sp.get('category') ?? undefined,
      limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
      offset: sp.get('offset') ? Number(sp.get('offset')) : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/products',
);
