import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, getProductKardex } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/kardex?productId=&storeId=&limit=&offset=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — kardex paginado de un producto (misma
 * RPC canónica `get_product_stock_ledger_paginated`; el `balance_after` lo
 * calcula la BD — la UI no recalcula saldos paginados).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const productId = sp.get('productId') || sp.get('product_id') || '';
    if (!productId) {
      return NextResponse.json(
        { error: 'productId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    const result = await getProductKardex(inventarioCtx(session), {
      productId,
      storeId: sp.get('storeId') || sp.get('store_id'),
      limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
      offset: sp.get('offset') ? Number(sp.get('offset')) : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withAuth(getHandler) as any,
  'GET /api/inventory/stock/kardex',
);
