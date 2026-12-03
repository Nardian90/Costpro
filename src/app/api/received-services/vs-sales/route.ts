import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { uuidRegex } from '@/validation/schemas';
import {
  analyzeDaily,
  businessDayOfSafe,
  isDateOnly,
  legacySaleCupEquivalent,
} from '@/lib/received-services/report-model';
import { businessDayWindow } from '@/lib/cash-report/period-attribution';

/**
 * GET /api/received-services/vs-sales — Análisis de Servicios vs. Ventas
 * (misión 2026-12-04, Parte 2). Serie diaria de la proporción que representan
 * los servicios recibidos respecto a las ventas del mismo día.
 *
 * FUENTE DE VERDAD (misión §3.1 — sin segunda fuente ni reconstrucciones paralelas):
 *  · SERVICIOS: received_services con status='active' (borradores no
 *    contabilizan; voided/cancelled es nulidad compuesta), período por
 *    service_date (fecha de negocio), tipos por service_type_id.
 *    Equivalente CUP con la fórmula canónica del motor de pagos
 *    (CUP → amount; otra moneda → amount × exchange_rate).
 *  · VENTAS: transactions status='completed' (reversed/voided/failed/cancelled
 *    quedan fuera con el mismo criterio de /api/sales/summary PR-4.4I y la
 *    reversión V2.2 pasa el status a 'reversed').
 *    Atribución temporal: día de NEGOCIO de completed_at en America/Havana
 *    (businessDayOf/businessDayWindow — criterio canónico de period-attribution.ts).
 *    Importe CUP por venta: Σ payment_transactions.amount_cup (conversión
 *    histórica autoritativa); fallback legacy sin payment_transactions:
 *    legacySaleCupEquivalent (cash+transfer CUP / USD × sale_exchange_rate).
 *    CADA venta cuenta UNA vez (la venta es la unidad, los pagos no suman ventas).
 *  · VENTAS SIN CONVERSIÓN VÁLIDA (legacy USD sin tasa): NO se inventa tasa —
 *    se excluyen del importe CUP y se devuelven en warnings para que el
 *    reporte nunca presente porcentajes engañosos (misión §3.2).
 *
 * El porcentaje GLOBAL se calcula sobre los totales del período
 * (Σ servicios / Σ ventas), NUNCA como promedio de porcentajes diarios.
 */

function parseTypeIds(raw: string | null): string[] | null {
  if (!raw) return null;
  const ids = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (ids.length === 0) return null;
  if (ids.length > 50) return null;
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
    // Cap duro de seguridad: la tabla diaria es legible hasta ~1 año por día.
    const daySpan = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (daySpan > 400) {
      return NextResponse.json({ error: 'El período no puede superar 400 días' }, { status: 400 });
    }

    const typeIds = parseTypeIds(searchParams.get('type_ids'));
    if (searchParams.get('type_ids') && typeIds === null) {
      return NextResponse.json({ error: 'type_ids inválido' }, { status: 400 });
    }

    const db = getSupabaseForSession(session);

    // ── 1) SERVICIOS del período (status active — validez financiera) ──
    let svcQuery = db
      .from('received_services')
      .select('id, service_date, service_type_id, service_type_name, total_amount, currency, exchange_rate')
      .eq('store_id', storeId)
      .eq('status', 'active')
      .gte('service_date', from)
      .lte('service_date', to);
    if (typeIds && typeIds.length > 0) svcQuery = svcQuery.in('service_type_id', typeIds);
    const { data: serviceRows, error: svcErr } = await svcQuery.order('service_date', { ascending: true });
    if (svcErr) return NextResponse.json({ error: svcErr.message }, { status: 500 });

    // ── 2) VENTAS del período en ventana ISO de días de negocio ──
    // La ventana cubre desde el INICIO del primer día hasta el FIN del último
    // día en la zona horaria de negocio (evita fugas de ventas nocturnas que
    // pertenecen al día anterior/siguiente en Habana).
    const winStart = businessDayWindow(from).startIso;
    const winEnd = businessDayWindow(to).endIso;
    const { data: txRows, error: txErr } = await db
      .from('transactions')
      .select(`
        id,
        completed_at,
        sale_currency,
        sale_exchange_rate,
        cash_amount,
        transfer_amount,
        zelle_amount,
        total_amount,
        payment_transactions(amount, currency, exchange_rate, amount_cup, payment_method)
      `)
      .eq('store_id', storeId)
      .eq('status', 'completed')
      .gte('completed_at', winStart)
      .lte('completed_at', winEnd);
    if (txErr) return NextResponse.json({ error: txErr.message }, { status: 500 });

    // 3) Una venta → una atribución (día de negocio + equivalente CUP).
    //    Los pagos son la conversión autoritativa; la venta NO se duplica.
    const sales = ((txRows || []) as any[]).map((tx) => {
      const day = tx.completed_at ? businessDayOfSafe(tx.completed_at) : null;
      if (!day) return null;
      const payments = (tx.payment_transactions || []) as any[];
      if (payments.length > 0) {
        const total = payments.reduce((acc, p) => acc + (Number(p.amount_cup) || 0), 0);
        return { day, amountCup: Math.round(total * 100) / 100 };
      }
      // Venta legacy sin payment_transactions (patrón /api/sales/summary).
      return {
        day,
        amountCup: legacySaleCupEquivalent({
          saleCurrency: tx.sale_currency,
          saleExchangeRate: tx.sale_exchange_rate,
          cashAmount: tx.cash_amount,
          transferAmount: tx.transfer_amount,
          zelleAmount: tx.zelle_amount,
          totalAmount: tx.total_amount,
        }),
      };
    }).filter(Boolean) as Array<{ day: string; amountCup: number | null }>;

    // ── 4) Agregación diaria pura (misma función que consume el PDF) ──
    const result = analyzeDaily(
      from,
      to,
      (serviceRows || []) as any[],
      sales,
    );

    // Nombre de la tienda (encabezado de la vista y del PDF).
    const { data: storeRow } = await db.from('stores').select('name').eq('id', storeId).maybeSingle();

    return NextResponse.json({
      from,
      to,
      businessTimezone: 'America/Havana',
      days: result.days,
      totals: result.totals,
      warnings: {
        salesWithoutRateCount: result.salesWithoutRateCount,
        message: result.salesWithoutRateCount > 0
          ? `${result.salesWithoutRateCount} venta(s) legacy sin tasa de cambio válida fueron excluidas del total CUP (no se presenta un porcentaje engañoso).`
          : null,
      },
      serviceCount: (serviceRows || []).length,
      saleCount: sales.length,
      store: { name: (storeRow as { name?: string | null } | null)?.name || 'Tienda' },
      filters: { typeIds: typeIds || [] },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Error interno' }, { status: 500 });
  }
}

export const GET = withAuth(getHandler);
