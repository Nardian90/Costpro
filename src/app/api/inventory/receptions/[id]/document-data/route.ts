import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, getReceiptDocumentData } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';

/**
 * GET /api/inventory/receptions/[id]/document-data?storeId=...
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — datos fuente del documento SC-2-04
 * «Informe de Recepción» por la puerta del dominio (getReceiptDocumentData):
 * líneas con producto, entidad receptora, NIT/CI del proveedor y saldo
 * posterior histórico del ledger. Alimenta la MISMA previsualización y el
 * MISMO PDF (un solo motor documental — misión FASE 6.2).
 *
 * SOLO LECTURA: consultar o exportar una recepción confirmada jamás modifica
 * sus valores ni su tasa histórica (misión FASE 7).
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/inventory\/receptions\/([^/]+)\/document-data/);
  return match?.[1] || null;
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });

  const storeId = req.nextUrl.searchParams.get('storeId')
    || req.nextUrl.searchParams.get('store_id')
    || null;

  try {
    const data = await getReceiptDocumentData(recepcionesCtx(session), {
      receiptId: id,
      storeId,
    });
    return NextResponse.json({ data });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/inventory/receptions/[id]/document-data');
