import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, listReceiptProductLines } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';

/**
 * GET /api/inventory/receptions/product-lines?storeId=...
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — vista por productos del dominio
 * (listReceiptProductLines): cada fila es una línea de producto con su
 * documento de origen (tope histórico 1000, mismo contrato de la misión
 * 2026-10-28). withStoreAccess fija el contexto de tienda autorizado; la
 * puerta filtra por tienda y RLS aplica encima.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const storeId = request.nextUrl.searchParams.get('storeId')
      || request.nextUrl.searchParams.get('store_id')
      || '';
    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const lines = await listReceiptProductLines(recepcionesCtx(session), { storeId });
    return NextResponse.json({ lines });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/receptions/product-lines',
);
