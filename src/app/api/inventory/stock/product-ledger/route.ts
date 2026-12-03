import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, getProductKardexLedger } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/product-ledger?productId=&storeId=&dateFrom=&dateTo=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — submayor de un producto con saldos
 * históricos: saldo inicial (Σ pre-período §10), movimientos del período en
 * orden canónico por lotes (§31) y Σ total de conciliación. La doctrina pura
 * (saldos corridos derivados, resumen) la aplica la UI con kardexPeriod.ts.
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
    const result = await getProductKardexLedger(inventarioCtx(session), {
      productId,
      storeId: sp.get('storeId') || sp.get('store_id'),
      dateFrom: sp.get('dateFrom') ?? undefined,
      dateTo: sp.get('dateTo') ?? undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withAuth(getHandler) as any,
  'GET /api/inventory/stock/product-ledger',
);
