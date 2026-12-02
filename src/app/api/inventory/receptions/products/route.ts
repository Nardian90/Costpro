import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, searchReceptionProducts } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';

/**
 * GET /api/inventory/receptions/products?storeId=...&search=...&page=1&pageSize=8
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — búsqueda de productos disponibles
 * para agregar a una recepción (searchReceptionProducts → RPC
 * get_products_for_reception). Contrato del dominio Catálogo/Inventario
 * consumido por la puerta de Recepciones, sin absorberlo.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const storeId = request.nextUrl.searchParams.get('storeId')
      || request.nextUrl.searchParams.get('store_id')
      || '';
    const search = request.nextUrl.searchParams.get('search') || '';
    const page = request.nextUrl.searchParams.get('page') || '1';
    const pageSize = request.nextUrl.searchParams.get('pageSize') || '8';

    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }

    const products = await searchReceptionProducts(recepcionesCtx(session), {
      storeId,
      searchTerm: search,
      page: Number(page),
      pageSize: Number(pageSize),
    });
    return NextResponse.json({ products });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/receptions/products',
);
