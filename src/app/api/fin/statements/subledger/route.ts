/**
 * API CP-FIN — Submayor Contable por Movimientos (CP-FIN-SUBMAYOR-001).
 * GET /api/fin/statements/subledger
 *   ?store_id=...&from=YYYY-MM-DD&to=YYYY-MM-DD
 *   &types=VENTA,RECEPCION (opcional, lista por coma)
 *   &event=...&status=posted|reversed (opcional)
 *   &category=...&currency=CUP|USD|EUR|MLC (opcional)
 *   &doc_ref=...&search=... (opcional)
 *   &limit=&offset= (paginación del lado del servidor)
 *
 * Submayor por movimientos del motor de partida doble (solo lectura,
 * generación activa): líneas de asiento con contrapartidas, Debe/Haber
 * separados (CUP contable), saldo acumulado por cuenta naturaleza-aware,
 * indicadores y desgloses por tipo/moneda. El gate de gestión (F2) vive en
 * el RPC: admin/superadmin o admin/manager/encargado de la tienda.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EVENT_RE = /^(reconocimiento|pago|anulacion|apertura|ajuste_manual)$/;
const STATUS_RE = /^(posted|reversed)$/;
const CURRENCY_RE = /^(CUP|USD|EUR|MLC)$/;
// Lista de tipos documentales: códigos del catálogo (VENTA, RECEPCION, ...)
const TYPES_RE = /^[A-Z0-9_]+(,[A-Z0-9_]+)*$/;

function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const { searchParams } = new URL(req.url);
  const storeId = searchParams.get('store_id');
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  if (!storeId) {
    return NextResponse.json({ error: 'store_id es requerido' }, { status: 400 });
  }
  if (!from || !to || !DATE_RE.test(from) || !DATE_RE.test(to)) {
    return NextResponse.json({ error: 'from y to (YYYY-MM-DD) son requeridos' }, { status: 400 });
  }
  if (from > to) {
    return NextResponse.json({ error: 'Período inválido: from > to' }, { status: 400 });
  }

  // Filtros opcionales — validados aquí para que el RPC reciba un contrato
  // limpio (el RPC re-valida por defensa en profundidad).
  const types = (searchParams.get('types') ?? '').trim();
  const event = (searchParams.get('event') ?? '').trim();
  const status = (searchParams.get('status') ?? '').trim();
  const currency = (searchParams.get('currency') ?? '').trim();
  const category = (searchParams.get('category') ?? '').trim();
  const docRef = (searchParams.get('doc_ref') ?? '').trim();
  const search = (searchParams.get('search') ?? '').trim();
  const limit = Math.min(Number(searchParams.get('limit') ?? 50) || 50, 200);
  const offset = Math.max(Number(searchParams.get('offset') ?? 0) || 0, 0);

  if (types && !TYPES_RE.test(types)) {
    return NextResponse.json({ error: 'types inválido: lista de códigos separados por coma' }, { status: 400 });
  }
  if (event && !EVENT_RE.test(event)) {
    return NextResponse.json({ error: 'event inválido' }, { status: 400 });
  }
  if (status && !STATUS_RE.test(status)) {
    return NextResponse.json({ error: 'status inválido (posted|reversed)' }, { status: 400 });
  }
  if (currency && !CURRENCY_RE.test(currency)) {
    return NextResponse.json({ error: 'currency inválida (CUP|USD|EUR|MLC)' }, { status: 400 });
  }

  return (async () => {
    const admin = getSupabaseAdminSafe();
    if (!admin) {
      return NextResponse.json({ error: 'Servicio no disponible' }, { status: 503 });
    }

    const { data, error } = await admin.rpc('fin_get_subledger', {
      p_store_id: storeId,
      p_from: from,
      p_to: to,
      p_document_types: types || null,
      p_event: event || null,
      p_status: status || null,
      p_category: category || null,
      p_currency: currency || null,
      p_document_ref: docRef || null,
      p_search: search || null,
      p_limit: limit,
      p_offset: offset,
      p_user_id: session.user.id,
    });

    if (error) {
      const msg = error.message || '';
      return NextResponse.json(
        { error: msg },
        { status: msg.includes('ERR_UNAUTHORIZED') ? 403 : msg.includes('ERR_PARAM') ? 400 : 500 },
      );
    }
    return NextResponse.json(data);
  })();
}

export const GET = withAuth(getHandler);
