/**
 * API CP-FIN — Asientos generados por un documento operativo
 * (CP-FIN-SUBMAYOR-001, FASE 5: acción «Ver contabilización» desde las
 * vistas operativas — recepciones, servicios recibidos, ventas, ...).
 * GET /api/fin/statements/entries-by-document
 *   ?store_id=...&document_type=RECEPCION&document_id=...
 *
 * Devuelve los asientos de la generación activa originados por ese
 * documento (reconocimiento, pagos, anulaciones) con sus totales Debe/Haber.
 * [] cuando el documento no generó contabilización (sin regla activa, sin
 * efectos o error reprocesable en fin_posting_errors). La selección del
 * asiento completo se hace con /entry-detail.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOCTYPE_RE = /^[A-Z0-9_]+$/;

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const { searchParams } = new URL(req.url);
  const storeId = searchParams.get('store_id') ?? '';
  const documentType = searchParams.get('document_type') ?? '';
  const documentId = searchParams.get('document_id') ?? '';

  if (!UUID_RE.test(storeId) || !UUID_RE.test(documentId)) {
    return NextResponse.json(
      { error: 'store_id y document_id (uuid) son requeridos' },
      { status: 400 },
    );
  }
  if (!DOCTYPE_RE.test(documentType)) {
    return NextResponse.json({ error: 'document_type es requerido' }, { status: 400 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) {
    return NextResponse.json({ error: 'Servicio no disponible' }, { status: 503 });
  }

  const { data, error } = await admin.rpc('fin_get_entries_for_document', {
    p_store_id: storeId,
    p_document_type: documentType,
    p_document_id: documentId,
    p_user_id: session.user.id,
  });

  if (error) {
    const msg = error.message || '';
    return NextResponse.json(
      { error: msg },
      { status: msg.includes('ERR_UNAUTHORIZED') ? 403 : 500 },
    );
  }
  return NextResponse.json(data);
}

export const GET = withAuth(getHandler);
