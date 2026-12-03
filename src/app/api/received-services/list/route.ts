import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { uuidRegex } from '@/validation/schemas';
import {
  isDateOnly,
  normalizePage,
  normalizePageSize,
  pageBounds,
  totalsByCurrency,
} from '@/lib/received-services/report-model';

/**
 * GET /api/received-services/list — listado del dominio Servicios Recibidos
 * con filtrado y paginación REALES del lado del servidor (misión 2026-12-04
 * §1.1–§1.3) + totales sobre el CONJUNTO COMPLETO filtrado (no solo la página).
 *
 * Criterios (fuente de verdad documentada en lib/received-services/report-model.ts):
 *  · Período sobre service_date (FECHA DE NEGOCIO del servicio, DATE) —
 *    nunca sobre created_at.
 *  · Tipos por service_type_id ∈ service_types (catálogo oficial global).
 *  · Status: all | draft | active | cancelled | voided (whitelist, default all).
 *  · Búsqueda por número/tipo/proveedor/referencia (ILIKE server-side).
 *  · with_links=1 → resuelve los documentos vinculados de las filas devueltas:
 *    service_reception_links → receipts (ENT-…) y
 *    service_production_order_links → production_orders (OP-…).
 *  · all=1 → TODAS las filas filtradas hasta el cap duro (5000) con vínculos,
 *    para el reporte PDF (la paginación NUNCA altera el contenido del PDF).
 *
 * Autorización: withAuth + membresía activa en la tienda solicitada
 * (canViewStore) — el store_id del navegador no es prueba de autorización.
 */

/** Cap duro del modo all=1 (PDF): garantiza respuesta acotada y predecible. */
const ALL_ROWS_CAP = 5000;

const VALID_STATUSES = ['all', 'draft', 'active', 'cancelled', 'voided'] as const;

/** Escapa un término de búsqueda para el filtro .or() de PostgREST (ILIKE). */
function escapePostgrestIlike(raw: string): string {
  return raw
    .trim()
    .replace(/[(),*\\]/g, ' ') // separadores/operadores del mini-lenguaje PostgREST
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

function parseTypeIds(raw: string | null): string[] | null {
  if (!raw) return null;
  const ids = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (ids.length === 0) return null;
  if (ids.length > 50) return null; // el catálogo global nunca excede esto con uso real
  if (!ids.every(id => uuidRegex.test(id))) return null;
  return ids;
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const { searchParams } = new URL(req.url);
    const storeId = searchParams.get('store_id');
    if (!storeId || !uuidRegex.test(storeId)) {
      return NextResponse.json({ error: 'store_id es requerido' }, { status: 400 });
    }
    if (!canViewStore(session.user, storeId)) {
      return NextResponse.json({ error: 'No tienes acceso a esta tienda' }, { status: 403 });
    }

    const from = searchParams.get('from');
    const to = searchParams.get('to');
    if (!isDateOnly(from) || !isDateOnly(to) || from > to) {
      return NextResponse.json({ error: 'Rango de fechas inválido (se espera YYYY-MM-DD y from ≤ to)' }, { status: 400 });
    }

    const status = VALID_STATUSES.includes((searchParams.get('status') || 'all') as any)
      ? (searchParams.get('status') || 'all')
      : 'all';
    const typeIds = parseTypeIds(searchParams.get('type_ids'));
    if (searchParams.get('type_ids') && typeIds === null) {
      return NextResponse.json({ error: 'type_ids inválido' }, { status: 400 });
    }
    const searchRaw = escapePostgrestIlike(searchParams.get('search') || '');

    const wantAll = searchParams.get('all') === '1';
    const withLinks = wantAll || searchParams.get('with_links') === '1';

    const page = normalizePage(searchParams.get('page'));
    const pageSize = normalizePageSize(searchParams.get('pageSize'));
    const db = getSupabaseForSession(session);

    // ── Consulta principal: mismo conjunto de filtros para página, total y totales ──
    const applyFilters = (q: any) => {
      let query = q.eq('store_id', storeId).gte('service_date', from).lte('service_date', to);
      if (status !== 'all') query = query.eq('status', status);
      if (typeIds && typeIds.length > 0) query = query.in('service_type_id', typeIds);
      if (searchRaw) {
        const like = `*${searchRaw}*`;
        query = query.or(`service_number.ilike.${like},service_type_name.ilike.${like},supplier.ilike.${like},reference_doc.ilike.${like}`);
      }
      return query;
    };

    // 1) Página o universo completo (modo PDF)
    let rows: Array<Record<string, any>> = [];
    let total = 0;
    let truncated = false;
    if (wantAll) {
      const { data, error, count } = await applyFilters(
        db.from('received_services').select('*', { count: 'exact' }),
      )
        .order('service_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(ALL_ROWS_CAP);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      rows = data || [];
      total = count || rows.length;
      truncated = (count || 0) > ALL_ROWS_CAP;
    } else {
      const { from: rangeFrom, to: rangeTo } = pageBounds(page, pageSize);
      const { data, error, count } = await applyFilters(
        db.from('received_services').select('*', { count: 'exact' }),
      )
        .order('service_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(rangeFrom, rangeTo);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      rows = data || [];
      total = count || 0;
    }

    // 2) Totales sobre el CONJUNTO COMPLETO filtrado (sin paginar): importes
    //    por moneda + nº de registros. Nunca mezcla monedas.
    let totalsByCurrencyResult: Record<string, { total: number; count: number }> = {};
    {
      const tq = applyFilters(db.from('received_services').select('total_amount, currency'));
      const { data: totalRows, error: totalErr } = await tq.limit(ALL_ROWS_CAP);
      if (totalErr) return NextResponse.json({ error: totalErr.message }, { status: 500 });
      totalsByCurrencyResult = totalsByCurrency(
        (totalRows || []).map((r: any) => ({ amount: Number(r.total_amount) || 0, currency: r.currency })),
      );
    }

    // 3) Vínculos a documentos de las filas devueltas (para la columna
    //    «Documentos» de la tabla y para agrupar el PDF por documento).
    if (withLinks && rows.length > 0) {
      const ids = rows.map((r: any) => r.id);
      const { data: receiptLinks, error: rlErr } = await db
        .from('service_reception_links')
        .select('service_id, receipt_id, allocated_amount, receipts(document_number, reference_doc)')
        .in('service_id', ids);
      if (rlErr) return NextResponse.json({ error: rlErr.message }, { status: 500 });
      const { data: poLinks, error: plErr } = await db
        .from('service_production_order_links')
        .select('service_id, production_order_id, production_orders(order_number)')
        .in('service_id', ids);
      if (plErr) return NextResponse.json({ error: plErr.message }, { status: 500 });

      const byService = new Map<string, Array<{ kind: 'receipt' | 'production_order'; documentId: string; documentNumber: string | null; referenceDoc: string | null; allocatedAmount: number }>>();
      for (const l of (receiptLinks || []) as any[]) {
        const arr = byService.get(l.service_id) || [];
        arr.push({
          kind: 'receipt',
          documentId: l.receipt_id,
          documentNumber: l.receipts?.document_number ?? null,
          referenceDoc: l.receipts?.reference_doc ?? null,
          allocatedAmount: Number(l.allocated_amount) || 0,
        });
        byService.set(l.service_id, arr);
      }
      for (const l of (poLinks || []) as any[]) {
        const arr = byService.get(l.service_id) || [];
        arr.push({
          kind: 'production_order',
          documentId: l.production_order_id,
          documentNumber: l.production_orders?.order_number ?? null,
          referenceDoc: null,
          allocatedAmount: 0, // el vínculo a OP no reparte importe (distribución es por recepciones)
        });
        byService.set(l.service_id, arr);
      }
      rows = rows.map((r: any) => ({ ...r, links: byService.get(r.id) || [] }));
    }

    // 4) Nombre de la tienda (encabezado de la vista y del PDF).
    const { data: storeRow } = await db.from('stores').select('name').eq('id', storeId).maybeSingle();

    return NextResponse.json({
      data: rows,
      page: wantAll ? 1 : page,
      pageSize: wantAll ? rows.length : pageSize,
      total,
      totals: {
        byCurrency: totalsByCurrencyResult,
        records: total,
      },
      truncated,
      store: { name: (storeRow as { name?: string | null } | null)?.name || 'Tienda' },
      filters: { from, to, status, typeIds: typeIds || [], search: searchRaw },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Error interno' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
