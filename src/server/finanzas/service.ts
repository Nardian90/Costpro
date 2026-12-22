/**
 * PUERTA DE DATOS POR DOMINIO — Finanzas · service.ts
 * (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001)
 * ============================================================================
 * Operaciones de la puerta del dominio Finanzas (familia /api/cash-report/*).
 * Todo el acceso a datos de la familia vive AQUÍ; las rutas son adaptadores
 * delgados (patrón Store Config / Inventario / Recepciones).
 *
 * F7 — consolidación SIN cambios financieros:
 *  - El motor contable sigue siendo PostgreSQL (RPC get_cash_report,
 *    get_cash_currency_summary, register_cash_adjustment) — NUNCA se
 *    recalcula en el cliente ni se sustituye por TS.
 *  - Las reglas financieras PURAS siguen en src/lib/cash-report/* (fórmula
 *    única de summary.ts consumida por ruta, pantalla, PDF, Excel y Word).
 *  - Este servicio NO altera NINGÚN cálculo: traslada a la puerta la lógica
 *    de acceso y orquestación que las rutas tenían embebida. La paridad
 *    antes/después está blindada por fixtures dorados
 *    (src/__tests__/fixtures/f7-finanzas-baseline/ + pruebas de paridad).
 *
 * Garantías por operación:
 *  - Cliente de SESIÓN (RLS como barrera final) para TODAS las lecturas y
 *    la escritura de ajustes.
 *  - Cliente admin SOLO para la apertura del libro (RPC agregado
 *    get_cash_currency_summary tras canManageStore) — patrón del libro de
 *    caja (/api/cash-flow/ledger), lectura agregada sin exposición de filas.
 *  - canManageStore verificado UNA sola vez por operación en
 *    resolveStoreContext — FIN de la deriva histórica en la que 4 sub-rutas
 *    de la familia no verificaban membresía explícitamente (solo RLS).
 *  - Degradación limpia EXACTAMENTE igual a la histórica (fallo de un
 *    enriquecimiento ⇒ warn + reporte sin ese campo, NUNCA 500 del reporte).
 */
import type { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { canManageStore } from '@/lib/roles';
import { isAdminLevel } from '@/lib/roles';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { computeDailySummary, type SalesSplit } from '@/lib/cash-report/summary';
import { saleIsSettled } from '@/lib/cash-report/report-selection';
import { reconstructTxCollections, accumulateSalesSplit, buildSalesGroups, normCur, buildItemsSummary, type CollectionItem, type CollectionTx, type SalesSplitAccum } from '@/lib/cash-report/collection-currency';
import { fetchSalePaymentsByTx } from '@/lib/cash-report/fetch-sale-payments';
import { filterEligiblePaymentDetailRows } from '@/lib/cash-report/payments-selection';
import { fetchServiceConceptBreakdown } from '@/lib/cash-report/service-concept-breakdown';
import { commissionPaidAtFilter } from '@/lib/cash-report/period-attribution';
import {
  FinanzasError,
  cashAdjustmentSchema,
  type AdjustmentListQuery,
  type CashAdjustmentInput,
  type CashReportQuery,
  type PaymentDetailsQuery,
  type PeriodQuery,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto (determinado por el servidor)
// ─────────────────────────────────────────────────────────────────────────────

export interface FinanzasCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa — barrera final). */
  db: SupabaseClient;
}

export function finanzasCtx(session: AuthenticatedSession): FinanzasCtx {
  return { session, db: getSupabaseForSession(session) };
}

export interface StoreScope {
  storeId: string;
}

/**
 * Resolución ÚNICA del contexto de tienda de la familia /api/cash-report/*:
 * perfil del actor → active_store_id → (opcional) canManageStore.
 *
 *  - Sin tienda activa  → 400 'Tienda no configurada' (contrato histórico).
 *  - Sin membresía de gestión → 403 'No tienes acceso a esta tienda'
 *    (idéntico al contrato que la ruta principal ya exigía desde H-7;
 *    F7 lo hace UNIFORME en toda la familia — antes 4 sub-rutas confiaban
 *    solo en RLS).
 */
async function resolveStoreContext(
  ctx: FinanzasCtx,
  opts: { requireManage?: boolean } = {},
): Promise<StoreScope> {
  const { data: userData, error: userError } = await ctx.db
    .from('profiles')
    .select('active_store_id')
    .eq('id', ctx.session.user.id)
    .single();

  if (userError || !userData?.active_store_id) {
    throw new FinanzasError(400, undefined, 'Tienda no configurada');
  }
  const storeId = userData.active_store_id as string;

  if (opts.requireManage !== false && !canManageStore(ctx.session.user, storeId)) {
    throw new FinanzasError(403, undefined, 'No tienes acceso a esta tienda');
  }
  return { storeId };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cash-report — Reporte Entrega
// ─────────────────────────────────────────────────────────────────────────────

/**
 * MISIÓN CORRECTIVA 2026-10-25: neto de BILLETES de una venta con liquidación
 * explícita (vuelto persistido), por moneda — MISMA regla que el libro
 * autoritativo get_cash_currency_summary §1: (cash_received_cur −
 * change_given_cur). Devuelve null si la venta es legada (sin liquidación):
 * en ese caso los buckets/pools de cobro actúan como vista de billetes.
 */
function saleBillsOfTx(tx: Record<string, unknown>): { CUP: number; USD: number } | null {
  const s = {
    cash_received_cup: tx.cash_received_cup as number | null | undefined,
    change_given_cup: tx.change_given_cup as number | null | undefined,
    cash_received_usd: tx.cash_received_usd as number | null | undefined,
    change_given_usd: tx.change_given_usd as number | null | undefined,
  };
  if (!saleIsSettled(s)) return null;
  const num = (v: unknown): number => Number(v ?? 0) || 0;
  return {
    CUP: num(s.cash_received_cup) - num(s.change_given_cup),
    USD: num(s.cash_received_usd) - num(s.change_given_usd),
  };
}

/** Parseo de la query del Reporte Entrega (mismos defaults históricos). */
export function parseCashReportQuery(req: NextRequest): CashReportQuery {
  const { searchParams } = new URL(req.url);
  return {
    startDate: searchParams.get('start_date') || new Date(Date.now() - 86400000).toISOString(),
    endDate: searchParams.get('end_date') || new Date().toISOString(),
    includeAllDates: searchParams.get('include_all_dates') === 'true',
  };
}

export async function getCashReport(ctx: FinanzasCtx, query: CashReportQuery): Promise<Record<string, unknown>> {
  const { startDate, endDate, includeAllDates } = query;
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (contrato H-7 histórico)

  // ── MISIÓN CORRECTIVA 2026-10-25: SALDO INICIAL del período ──
  // Neto ACUMULADO del libro autoritativo (get_cash_currency_summary) con
  // ventana [origen, inicio del período). Es el ÚNICO cálculo del saldo
  // inicial de todo el módulo — pantalla, PDF y Excel lo CONSUMEN de aquí
  // (`opening_balance`), jamás lo recalculan. Patrón del libro de Caja
  // (/api/cash-flow/ledger): RPC service_role tras validar canManageStore
  // (lectura agregada, sin exposición de filas). Límite µs-exacto: el período
  // filtra payment_date/created_at >= startDate, así que el saldo inicial
  // cubre hasta startDate − 1µs — sin solapamiento ni hueco con el período.
  // include_all_dates ⇒ el período ES toda la historia ⇒ apertura 0.
  const openingBalance: Record<string, number> = { CUP: 0, USD: 0 };
  if (!includeAllDates) {
    try {
      const admin = getSupabaseAdminSafe();
      if (!admin) throw new Error('SUPABASE_SERVICE_ROLE_KEY no configurado');
      // startDate − 1ms con precisión de microsegundos (PG timestamptz):
      // '...T03:59:59.999999Z' cubre TODO lo estrictamente anterior a startDate.
      const openTo = new Date(Date.parse(startDate) - 1).toISOString().replace('Z', '999Z');
      const { data: openingData, error: openingErr } = await admin.rpc('get_cash_currency_summary', {
        p_store_id: storeId,
        p_from: null,
        p_to: openTo,
      });
      if (openingErr) throw openingErr;
      const net = (openingData as { net?: Record<string, number> } | null)?.net;
      if (net) {
        for (const cur of Object.keys(net)) openingBalance[cur] = Number(net[cur]) || 0;
      }
    } catch (openErr: unknown) {
      // Degradación limpia (entornos sin la función): el reporte sigue
      // generándose; el saldo inicial queda 0 y se reporta la causa.
      console.warn('[cash-report] saldo inicial no disponible:', (openErr as { message?: string })?.message);
    }
  }

  // Llamar al RPC get_cash_report
  const { data: reportData, error: reportError } = await supabase.rpc('get_cash_report', {
    p_store_id: storeId,
    p_start_date: startDate,
    p_end_date: endDate,
    p_include_all_dates: includeAllDates,
  });

  if (reportError) {
    console.error('[cash-report] Error RPC:', reportError);
    throw new FinanzasError(500, undefined, reportError.message);
  }

  // ── INCIDENTE 2026-10-16: split REAL de ventas por MONEDA DE COBRO ──
  // Los pools de transactions están en CUP canónico (usePOSCheckout L129-182):
  // clasificar por sale_currency escondía los cobros en USD (40 USD × tasa →
  // 31 600 "CUP") y excluía sale_currency='MIXED'. La reconstrucción única
  // vive en collection-currency.ts (filas de pago por ítem + legado exacto).
  const dateFilter = includeAllDates ? {} : { gte: startDate, lte: endDate };
  let salesSplit: SalesSplit = {};
  let salesGroups: Array<{ payment_method: string; currency: string; transaction_count: number; total: number; total_cup: number }> = [];
  // MISIÓN PERSONALIZACIÓN REPORTE ENTREGA (2026-10-25): filas de venta
  // INDIVIDUALES con su composición real de pagos (buckets por método ×
  // moneda) — misma reconstrucción que sales_split. Soporta la selección de
  // ventas en pantalla/PDF/Excel SIN migraciones (capa de presentación).
  let salesRows: Array<Record<string, unknown>> = [];
  let salesRowsTruncated = false;
  const SALES_ROWS_CAP = 1000;
  // MISIÓN FILTRO MULTIUSUARIO: tarjetas por usuario creador (scope externo:
  // se rellenan dentro del try de la reconstrucción y viajan en la respuesta
  // aunque la reconstrucción falle — degradación limpia sin tarjetas).
  let salesByUser: Array<{ seller_id: string | null; seller_name: string | null; transaction_count: number; total_cup: number; native: Array<{ currency: string; total: number }> }> = [];
  let salesByUserTotalCup = 0;
  // MISIÓN CORRECTIVA 2026-10-25: cobros en BILLETES por moneda (vista
  // física del ledger — liquidación explícita cuando existe, buckets si
  // no). Misma regla que get_cash_currency_summary §1/§2: el neto de
  // billetes de una venta liquidada es (recibido − vuelto) por moneda.
  let salesBillsSplit: Record<string, number> = {};
  // MISIÓN DEFINITIVA (2026-10-24): equivalencias canónicas de la MISMA
  // reconstrucción (se rellenan junto a salesGroups; 0 si la reconstrucción falla).
  let equivFields: { sales_equiv_cash_other_cup: number; sales_equiv_voucher_other_cup: number } = { sales_equiv_cash_other_cup: 0, sales_equiv_voucher_other_cup: 0 };
  try {
    // 1) Transacciones del periodo (nivel cabecera — cubre ventas sin ítems).
    //    PERSONALIZACIÓN: created_at/customer_name/notes/sale_exchange_rate
    //    alimentan las filas individuales (solo lectura, sin migraciones).
    // MISIÓN FILTRO MULTIUSUARIO (2026-11-08): seller_id es el usuario que
    // CREÓ la venta (create_sale_v2 persiste p_seller_id = actor del checkout
    // POS). NO es paid_by (quien cobró/registró el pago) ni el último
    // modificador (updated_by no existe en la tabla): el filtro del reporte
    // es exclusivamente por el CREADOR.
    let txQuery = supabase
      .from('transactions')
      .select('id, created_at, customer_name, notes, seller_id, sale_currency, sale_exchange_rate, cash_amount, transfer_amount, zelle_amount, cash_received_cup, change_given_cup, cash_received_usd, change_given_usd')
      .eq('store_id', storeId)
      .eq('status', 'completed');
    if (!includeAllDates) {
      txQuery = txQuery.gte('created_at', startDate).lte('created_at', endDate);
    }
    const { data: txRows, error: txErr } = await txQuery;
    if (txErr) throw txErr;

    // 2) Ítems de esas transacciones (mismo contrato que items-summary).
    const txIds = (txRows || []).map((t: { id: string }) => t.id);
    const itemsByTx = new Map<string, Array<Record<string, unknown>>>();
    const CHUNK = 150;
    for (let i = 0; i < txIds.length; i += CHUNK) {
      const chunk = txIds.slice(i, i + CHUNK);
      const { data: itemRows, error: itemErr } = await supabase
        .from('transaction_items')
        .select('transaction_id, quantity, price_at_sale, price_at_sale_cup, currency, exchange_rate, cash_paid, cash_currency, transfer_paid, transfer_currency, zelle_paid, zelle_currency, product_id, products (name, sku)')
        .in('transaction_id', chunk);
      if (itemErr) throw itemErr;
      for (const it of itemRows || []) {
        const k = (it as { transaction_id: string }).transaction_id;
        if (!itemsByTx.has(k)) itemsByTx.set(k, []);
        itemsByTx.get(k)!.push(it as Record<string, unknown>);
      }
    }

    // 2b) MISIÓN PAGOS MIXTOS (2026-10-24): filas de payment_transactions
    // (ref_type='sale') de esas ventas — moneda REAL por componente y tasa
    // de la operación persistida. Cuando son autoritativas (flujo con
    // componentes, v2.25.0) la reconstrucción las usa DIRECTO.
    const paymentsByTx = await fetchSalePaymentsByTx(
      ids => supabase
        .from('payment_transactions')
        .select('transaction_id, payment_method, currency, amount, exchange_rate')
        .eq('ref_type', 'sale')
        .in('transaction_id', ids),
      txIds,
    );

    // PERSONALIZACIÓN: fila de venta individual (misma reconstrucción que el
    // split). items/tx/payments son el input EXACTO de buildItemsSummary para
    // que el cliente recalibre la tabla por producto con la MISMA función.
    // MISIÓN CORRECTIVA: `settlement` viaja con la fila (liquidación explícita)
    // para que la selección recompute los cobros en billetes del conjunto.
    const toSaleRow = (tx: Record<string, unknown>, result: { buckets: Array<{ method: string; currency: string; amount: number; amountCup: number }>; source: string }, items: Array<Record<string, unknown>>, payments: Array<Record<string, unknown>> | undefined): Record<string, unknown> => {
      const settlement = saleIsSettled({
        cash_received_cup: tx.cash_received_cup as number | null | undefined,
        change_given_cup: tx.change_given_cup as number | null | undefined,
        cash_received_usd: tx.cash_received_usd as number | null | undefined,
        change_given_usd: tx.change_given_usd as number | null | undefined,
      }) ? {
        cash_received_cup: tx.cash_received_cup ?? null,
        change_given_cup: tx.change_given_cup ?? null,
        cash_received_usd: tx.cash_received_usd ?? null,
        change_given_usd: tx.change_given_usd ?? null,
      } : null;
      return {
        id: String(tx.id ?? ''),
        created_at: String(tx.created_at ?? ''),
        customer_name: (tx.customer_name as string | null) ?? null,
        reference: (tx.notes as string | null) ?? null,
        status: 'completed',
        // Creador de la venta (transactions.seller_id) — filtro multiusuario.
        seller_id: (tx.seller_id as string | null) ?? null,
        source: result.source === 'ledger' ? 'ledger' : 'reconstruction',
        settlement,
        buckets: (result.buckets || []).map(b => ({ method: b.method, currency: normCur(b.currency), amount: Number(b.amount) || 0, amount_cup: Number(b.amountCup) || 0 })),
        tx: {
          id: tx.id ?? undefined,
          cash_amount: tx.cash_amount ?? 0,
          transfer_amount: tx.transfer_amount ?? 0,
          zelle_amount: tx.zelle_amount ?? 0,
          sale_currency: tx.sale_currency ?? null,
          sale_exchange_rate: tx.sale_exchange_rate ?? null,
        },
        items: items.map(it => ({
          transaction_id: it.transaction_id,
          product_id: String(it.product_id ?? ''),
          product_name: ((it.products as Record<string, unknown> | null)?.name as string) || 'Producto',
          sku: ((it.products as Record<string, unknown> | null)?.sku as string) || '—',
          quantity: it.quantity ?? 0,
          price_at_sale: it.price_at_sale ?? 0,
          price_at_sale_cup: it.price_at_sale_cup ?? 0,
          currency: it.currency ?? null,
          exchange_rate: it.exchange_rate ?? null,
          cash_paid: it.cash_paid ?? null,
          cash_currency: it.cash_currency ?? null,
          transfer_paid: it.transfer_paid ?? null,
          transfer_currency: it.transfer_currency ?? null,
          zelle_paid: it.zelle_paid ?? null,
          zelle_currency: it.zelle_currency ?? null,
        })),
        payments: (payments || []).map(p => ({ payment_method: p.payment_method, currency: p.currency, amount: p.amount, exchange_rate: p.exchange_rate })),
      };
    };

    const results: Array<{ tx: Parameters<typeof reconstructTxCollections>[0]; result: ReturnType<typeof reconstructTxCollections> }> = [];
    const txWithoutItems: Array<Record<string, unknown>> = [];
    for (const tx of txRows || []) {
      const items = itemsByTx.get(tx.id) || [];
      const payments = paymentsByTx.get(tx.id);
      // Ventas CON ítems: reconstrucción con ledger si está disponible
      // (ventas con componentes) o heurística previa (históricas).
      if (items.length === 0) {
        // Sin ítems solo el ledger puede hablar: si la venta tiene filas de
        // pago autoritativas se reconstruye igual (buckets a nivel venta).
        if (payments && payments.length > 0) {
          results.push({
            tx: tx as unknown as Parameters<typeof reconstructTxCollections>[0],
            result: reconstructTxCollections(
              tx as unknown as Parameters<typeof reconstructTxCollections>[0],
              [],
              payments as Parameters<typeof reconstructTxCollections>[2],
            ),
          });
        } else {
          txWithoutItems.push(tx as Record<string, unknown>);
        }
        continue;
      }
      results.push({
        tx: tx as unknown as Parameters<typeof reconstructTxCollections>[0],
        result: reconstructTxCollections(
          tx as unknown as Parameters<typeof reconstructTxCollections>[0],
          items as unknown as Parameters<typeof reconstructTxCollections>[1],
          payments as Parameters<typeof reconstructTxCollections>[2] | undefined,
        ),
      });
    }
    for (const { result } of results) accumulateSalesSplit(salesSplit as Record<string, { cash: number; transfer: number; zelle: number; mixedUnsplit: number; total: number }>, result);

    // MISIÓN CORRECTIVA: cobros en BILLETES por moneda sobre el universo
    // completo (la selección los recompute luego desde las filas). Venta
    // liquidada ⇒ neto (recibido − vuelto) por moneda; venta legada ⇒ su
    // bucket cash por moneda. Misma regla del libro §1/§2 — sin la fórmula
    // paralela de valor que rompía la conciliación física.
    for (const { tx, result } of results) {
      const txRec = tx as Record<string, unknown>;
      const bills = saleBillsOfTx(txRec);
      if (bills) {
        for (const [cur, net] of Object.entries(bills)) {
          salesBillsSplit[cur] = (salesBillsSplit[cur] || 0) + net;
        }
      } else {
        for (const b of (result as { buckets?: Array<{ method: string; currency: string; amount: number }> }).buckets || []) {
          if (b.method !== 'cash') continue;
          if (!(Math.abs(Number(b.amount) || 0) > 0.005)) continue;
          const cur = normCur(b.currency);
          salesBillsSplit[cur] = (salesBillsSplit[cur] || 0) + (Number(b.amount) || 0);
        }
      }
    }

    // PERSONALIZACIÓN: filas individuales de las ventas reconstruidas (con
    // ítems o con ledger). El split/los grupos se calculan SIEMPRE sobre el
    // universo completo; sales_rows solo acota el payload de selección.
    for (const { tx, result } of results) {
      const txRec = tx as Record<string, unknown>;
      salesRows.push(toSaleRow(
        txRec,
        result as unknown as { buckets: Array<{ method: string; currency: string; amount: number; amountCup: number }>; source: string },
        (itemsByTx.get(String(txRec.id)) || []).map(x => x as Record<string, unknown>),
        (paymentsByTx.get(String(txRec.id)) || []).map(x => x as unknown as Record<string, unknown>),
      ));
    }

    // 3) Transacciones SIN ítems (defensiva): comportamiento previo (pool →
    //    sale_currency), sin romper días históricos sin ítems. También se
    //    exponen como filas (buckets sintéticos del pool) para que la
    //    selección cubra TODO el universo del split.
    for (const tx of txWithoutItems) {
      const cur = normCur((tx.sale_currency as string) || 'CUP');
      if (cur === 'MIXED') continue; // indistinguible sin ítems (raro) — como antes
      if (!salesSplit[cur]) salesSplit[cur] = { cash: 0, transfer: 0, zelle: 0, mixedUnsplit: 0, total: 0 };
      const cash = Number(tx.cash_amount || 0), tr = Number(tx.transfer_amount || 0), ze = Number(tx.zelle_amount || 0);
      salesSplit[cur].cash += cash;
      salesSplit[cur].transfer += tr;
      salesSplit[cur].zelle += ze;
      salesSplit[cur].total += cash + tr + ze;
      // MISIÓN CORRECTIVA: sin ítems la vista de billetes es el pool cash
      // (coincide con la canónica del libro §2 para las legadas); si la
      // venta trae liquidación explícita, manda el neto (recibido − vuelto).
      const billsNoItems = saleBillsOfTx(tx);
      if (billsNoItems) {
        for (const [bcur, net] of Object.entries(billsNoItems)) {
          salesBillsSplit[bcur] = (salesBillsSplit[bcur] || 0) + net;
        }
      } else {
        salesBillsSplit[cur] = (salesBillsSplit[cur] || 0) + cash;
      }
      const synthBuckets: Array<{ method: string; currency: string; amount: number; amountCup: number }> = [];
      for (const [m, amt] of [['cash', cash], ['transfer', tr], ['zelle', ze]] as const) {
        if (amt > 0.01) {
          salesGroups.push({ payment_method: m, currency: cur, transaction_count: 1, total: amt, total_cup: amt });
          synthBuckets.push({ method: m, currency: cur, amount: amt, amountCup: amt });
        }
      }
      if (synthBuckets.length > 0) {
        salesRows.push({
          id: String(tx.id ?? ''),
          created_at: String(tx.created_at ?? ''),
          customer_name: (tx.customer_name as string | null) ?? null,
          reference: (tx.notes as string | null) ?? null,
          status: 'completed',
          source: 'no-items',
          seller_id: (tx.seller_id as string | null) ?? null,
          settlement: saleBillsOfTx(tx) ? {
            cash_received_cup: tx.cash_received_cup ?? null,
            change_given_cup: tx.change_given_cup ?? null,
            cash_received_usd: tx.cash_received_usd ?? null,
            change_given_usd: tx.change_given_usd ?? null,
          } : null,
          buckets: synthBuckets.map(b => ({ method: b.method, currency: b.currency, amount: b.amount, amount_cup: b.amountCup })),
          tx: {
            id: tx.id ?? undefined,
            cash_amount: tx.cash_amount ?? 0,
            transfer_amount: tx.transfer_amount ?? 0,
            zelle_amount: tx.zelle_amount ?? 0,
            sale_currency: tx.sale_currency ?? null,
            sale_exchange_rate: tx.sale_exchange_rate ?? null,
          },
          items: [],
          payments: [],
        });
      }
    }
    // 4) Grupos `sales` por (método, moneda de COBRO) — coherentes con el split
    //    (pantalla, acordeón y plantilla Estándar heredan la clasificación real).
    const reconGroups = buildSalesGroups(results);
    const merged = new Map<string, { payment_method: string; currency: string; transaction_count: number; total: number; total_cup: number }>();
    for (const g of [...reconGroups, ...salesGroups]) {
      const k = `${g.payment_method}|${g.currency}`;
      const prev = merged.get(k);
      if (prev) { prev.transaction_count += g.transaction_count; prev.total += g.total; prev.total_cup += g.total_cup; }
      else merged.set(k, { ...g });
    }
    salesGroups = [...merged.values()];

    // 5) MISIÓN DEFINITIVA (2026-10-24): equivalencia canónica CUP de los
    //    cobros de OTRA moneda — de la MISMA reconstrucción que produjo
    //    sales_split/grupos (buckets amountCup + grupos de ventas sin ítems).
    //    Efectivo a la consolidación del esperado (hoja CUP); vouchers solo
    //    informativos. JAMÁS vuelven a presentarse como una segunda venta.
    let equivCashOtherCup = 0;
    let equivVoucherOtherCup = 0;
    for (const g of salesGroups) {
      if (g.currency === 'CUP') continue;
      if (g.payment_method === 'cash') equivCashOtherCup += g.total_cup;
      else equivVoucherOtherCup += g.total_cup;
    }
    equivFields = { sales_equiv_cash_other_cup: equivCashOtherCup, sales_equiv_voucher_other_cup: equivVoucherOtherCup };

    // ══ MISIÓN FILTRO MULTIUSUARIO (2026-11-08) · TARJETAS POR USUARIO ══
    // Agregación EN SERVIDOR sobre el UNIVERSO COMPLETO (antes del tope de
    // filas — el navegador nunca carga todas las ventas para las tarjetas).
    // Importe = Σ amount_cup de los buckets de la MISMA reconstrucción que
    // produce sales_split/groups (criterio idéntico al reporte: equivalente
    // CUP canónico, tasa persistida de la operación). Las monedas NATIVAS se
    // informan por separado (sin mezclar). Σ total_cup de todos los grupos
    // (incl. el de seller_id NULL = «Usuario no identificado») reconciilia
    // 1:1 con el total del universo de ventas consideradas.
    try {
      const agg = new Map<string | null, { seller_id: string | null; transaction_count: number; total_cup: number; native: Map<string, number> }>();
      for (const row of salesRows) {
        const key = (row.seller_id as string | null) || null;
        let g = agg.get(key);
        if (!g) { g = { seller_id: key, transaction_count: 0, total_cup: 0, native: new Map() }; agg.set(key, g); }
        g.transaction_count += 1;
        for (const b of (row.buckets as Array<{ currency: string; amount: number; amount_cup: number }>) || []) {
          g.total_cup += Number(b.amount_cup) || 0;
          const cur = String(b.currency || 'CUP');
          g.native.set(cur, (g.native.get(cur) || 0) + (Number(b.amount) || 0));
        }
      }
      // Resolución de nombres (UNA consulta, sin N+1; sesión autenticada —
      // RLS vigente). MISIÓN REE-2026-11-09: el perfil vive en profiles
      // (full_name; email como alternativa legible) — NO tiene columnas
      // first_name/last_name (esas pertenecen a `workers`): la consulta
      // anterior pedía columnas inexistentes, PostgREST respondía 400 y el
      // error silenciado dejaba seller_name null ⇒ la vista mostraba el
      // identificador técnico «usuario84ef82…». Ahora se piden las columnas
      // reales, se PROPAGA el error (warn) y se degrada a null solo si el
      // perfil no aporta ni nombre ni correo.
      const sellerIds = [...agg.keys()].filter((k): k is string => !!k);
      const names = new Map<string, string>();
      if (sellerIds.length > 0) {
        const { data: profRows, error: profErr } = await supabase
          .from('profiles')
          .select('id, full_name, email')
          .in('id', sellerIds);
        if (profErr) {
          console.warn('[cash-report] perfiles de vendedores no disponibles:', profErr.message);
        }
        for (const pr of profRows || []) {
          const nm = String(pr.full_name || '').trim();
          const mail = String(pr.email || '').trim();
          if (nm) names.set(String(pr.id), nm);
          else if (mail) names.set(String(pr.id), mail); // alternativo legible autorizado
        }
      }
      salesByUser = [...agg.values()]
        .map(g => ({
          seller_id: g.seller_id,
          seller_name: g.seller_id ? (names.get(g.seller_id) || null) : null,
          transaction_count: g.transaction_count,
          total_cup: Math.round(g.total_cup * 100) / 100,
          native: [...g.native.entries()]
            .map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }))
            .sort((a, b) => a.currency.localeCompare(b.currency)),
        }))
        .sort((a, b) => b.total_cup - a.total_cup || b.transaction_count - a.transaction_count);
      salesByUserTotalCup = Math.round(salesByUser.reduce((sum, g) => sum + g.total_cup, 0) * 100) / 100;
    } catch (byUserErr: unknown) {
      // Degradación limpia: sin tarjetas el reporte sigue completo (fallback
      // del cliente: agrega sobre las filas cargadas).
      console.warn('[cash-report] sales_by_user no disponible:', (byUserErr as { message?: string })?.message);
    }

    // PERSONALIZACIÓN: tope defensivo del payload de filas (el split y los
    // grupos ya se calcularon sobre el universo COMPLETO — el reporte no
    // cambia; solo la selección quedaría limitada, y se señala explícitamente).
    if (salesRows.length > SALES_ROWS_CAP) {
      salesRows = salesRows.slice(0, SALES_ROWS_CAP);
      salesRowsTruncated = true;
    }
  } catch (splitErr: unknown) {
    // Sin split el módulo centralizado cae al fallback de grupos del RPC.
    console.warn('[cash-report] sales_split no disponible:', (splitErr as { message?: string })?.message);
  }

  return assembleCashReport(ctx, {
    supabase,
    storeId,
    includeAllDates,
    dateFilter,
    reportData,
    startDate,
    endDate,
    salesSplit,
    salesGroups,
    salesRows,
    salesRowsTruncated,
    salesBillsSplit,
    equivFields,
    salesByUser,
    salesByUserTotalCup,
    openingBalance,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Ensamblado del Reporte Entrega (parte 2 — enriquecimientos post-RPC)
// ─────────────────────────────────────────────────────────────────────────────

interface AssembleInput {
  supabase: SupabaseClient;
  storeId: string;
  includeAllDates: boolean;
  dateFilter: { gte?: string; lte?: string };
  reportData: Record<string, unknown> | null;
  startDate: string;
  endDate: string;
  salesSplit: SalesSplit;
  salesGroups: Array<{ payment_method: string; currency: string; transaction_count: number; total: number; total_cup: number }>;
  salesRows: Array<Record<string, unknown>>;
  salesRowsTruncated: boolean;
  salesBillsSplit: Record<string, number>;
  equivFields: { sales_equiv_cash_other_cup: number; sales_equiv_voucher_other_cup: number };
  salesByUser: Array<{ seller_id: string | null; seller_name: string | null; transaction_count: number; total_cup: number; native: Array<{ currency: string; total: number }> }>;
  salesByUserTotalCup: number;
  openingBalance: Record<string, number>;
}

async function assembleCashReport(
  _ctx: FinanzasCtx,
  input: AssembleInput,
): Promise<Record<string, unknown>> {
  const { supabase, storeId, includeAllDates, dateFilter, reportData, startDate, endDate } = input;

  // ── Ajustes extraordinarios del periodo (ref_type='adjustment') ──
  let adjustments: Array<{ id: string; direction: 'in' | 'out'; amount: number; note: string; created_by: string | null; created_at: string }> = [];
  try {
    let adjQuery = supabase
      .from('payment_transactions')
      .select('id, direction, amount, notes, paid_by, created_at')
      .eq('store_id', storeId)
      .eq('ref_type', 'adjustment')
      .eq('payment_method', 'cash')
      .eq('currency', 'CUP');
    if (!includeAllDates) {
      adjQuery = adjQuery.gte('payment_date', dateFilter.gte as string).lte('payment_date', dateFilter.lte as string);
    }
    const { data: adjRows, error: adjErr } = await adjQuery;
    if (adjErr) throw adjErr;
    adjustments = (adjRows || []).map((r: { id: string; direction: string | null; amount: number; notes: string | null; paid_by: string | null; created_at: string }) => ({
      id: r.id,
      direction: r.direction === 'in' ? 'in' : 'out',
      amount: Number(r.amount || 0),
      note: r.notes || '',
      created_by: r.paid_by,
      created_at: r.created_at,
    }));
  } catch (adjErr: unknown) {
    // ref_type='adjustment' requiere migración 20261012000001; si el entorno
    // aún no la tiene, la consulta falla y seguimos sin ajustes (degradación
    // limpia, sin romper el reporte).
    console.warn('[cash-report] ajustes no disponibles:', (adjErr as { message?: string })?.message);
  }

  // ── Ingresos/Egresos de caja documentados (ref_type='cash_flow' — MISIÓN
  //    2026-10-20). Filas del LEDGER por payment_date (fondo de cambio y
  //    otros; un anulado aporta original + contra). Mismo patrón de
  //    post-procesamiento que adjustments (degradación limpia si la
  //    migración 20261021000001 aún no se aplicó al entorno).
  let cashFlows: Array<{ id: string; direction: 'in' | 'out'; amount: number; currency: string; amount_cup: number; note: string; document_number: string | null; created_by: string | null; created_at: string }> = [];
  try {
    let cfQuery = supabase
      .from('payment_transactions')
      .select('id, direction, amount, currency, amount_cup, notes, paid_by, created_at, payment_date')
      .eq('store_id', storeId)
      .eq('ref_type', 'cash_flow')
      .eq('payment_method', 'cash');
    if (!includeAllDates) {
      cfQuery = cfQuery.gte('payment_date', dateFilter.gte as string).lte('payment_date', dateFilter.lte as string);
    }
    const { data: cfRows, error: cfErr } = await cfQuery;
    if (cfErr) throw cfErr;
    cashFlows = (cfRows || []).map((r: { id: string; direction: string | null; amount: number | string | null; currency: string | null; amount_cup: number | string | null; notes: string | null; paid_by: string | null; created_at: string; payment_date?: string }) => ({
      id: r.id,
      direction: r.direction === 'in' ? 'in' : 'out',
      amount: Number(r.amount || 0),
      currency: r.currency || 'CUP',
      amount_cup: Number(r.amount_cup || 0),
      note: r.notes || '',
      document_number: (r.notes || '').split(' · ')[0] || null,
      created_by: r.paid_by,
      created_at: r.created_at,
    }));
  } catch (cfErr: unknown) {
    // ref_type='cash_flow' requiere migración 20261021000001; sin ella el
    // reporte sigue cuadrando sin estos movimientos.
    console.warn('[cash-report] ingresos/egresos de caja no disponibles:', (cfErr as { message?: string })?.message);
  }

  // ── Reembolsos de devoluciones comerciales (ref_type='devolution',
  //    direction='refund' — MISIÓN DE SEGUIMIENTO 2026-10-21, regla P1).
  //    TODOS los métodos (el desglose del reporte muestra por dónde salió
  //    el dinero); la fórmula del efectivo solo descuenta el tramo CASH
  //    (summary.ts). Ventana por payment_date. Degradación limpia: sin
  //    migración 20261021120000 el RPC aún no expone `refunds`, pero estas
  //    filas del ledger existen desde DF-03 y enriquecen el detalle.
  let refunds: Array<{ id: string; payment_method: string; currency: string; amount: number; amount_cup: number; devolution_id: string | null; transaction_id: string | null; note: string; payment_date: string }> = [];
  try {
    let rfQuery = supabase
      .from('payment_transactions')
      .select('id, payment_method, currency, amount, amount_cup, ref_id, transaction_id, notes, payment_date')
      .eq('store_id', storeId)
      .eq('ref_type', 'devolution')
      .eq('direction', 'refund');
    if (!includeAllDates) {
      rfQuery = rfQuery.gte('payment_date', dateFilter.gte as string).lte('payment_date', dateFilter.lte as string);
    }
    const { data: rfRows, error: rfErr } = await rfQuery;
    if (rfErr) throw rfErr;
    refunds = (rfRows || []).map((r: { id: string; payment_method: string; currency: string | null; amount: number | string | null; amount_cup: number | string | null; ref_id: string | null; transaction_id: string | null; notes: string | null; payment_date: string }) => ({
      id: r.id,
      payment_method: r.payment_method || 'cash',
      currency: r.currency || 'CUP',
      amount: Number(r.amount || 0),
      amount_cup: Number(r.amount_cup || 0),
      devolution_id: r.ref_id,
      transaction_id: r.transaction_id,
      note: r.notes || '',
      payment_date: r.payment_date,
    }));
  } catch (rfErr: unknown) {
    // direction='refund' existe desde DF-03; si el entorno es anterior,
    // el reporte sigue cuadrando sin reembolsos (degradación limpia).
    console.warn('[cash-report] reembolsos de devoluciones no disponibles:', (rfErr as { message?: string })?.message);
  }

  // ── MISIÓN DESGLOSE SERVICIOS (2026-11-11) · Servicios Recibidos en
  //    efectivo por CONCEPTO (presentación del PDF Reporte Entrega) ──
  //    EXACTAMENTE los mismos criterios que el grupo `payments` del RPC
  //    get_cash_report (tienda + ref_type='service' + ventana payment_date)
  //    más el filtro cash/moneda de computeDailySummary — conciliación 1:1
  //    con serviciosRecibidosCash POR CONSTRUCCIÓN (§7 del brief: jamás una
  //    consulta paralela). Degradación limpia: fallo → null + warn, el
  //    reporte continúa sin desglose (una respuesta sin el campo NO es un
  //    error del reporte). Los importes son informativos: NUNCA mutan el
  //    cálculo ni los registros (solo lectura).
  let serviciosPorConcepto: import('@/lib/cash-report/service-concept-breakdown').ServicesConceptBreakdown | null = null;
  try {
    serviciosPorConcepto = await fetchServiceConceptBreakdown(
      supabase as unknown as import('@/lib/cash-report/service-concept-breakdown').SupabaseLikeClient,
      {
        storeId,
        includeAllDates,
        ...(includeAllDates ? {} : { dateFrom: dateFilter.gte as string, dateTo: dateFilter.lte as string }),
      },
    );
    // Defensa de conciliación (§6): Σ conceptos CUP debe coincidir con el
    // grupo global (cash+CUP+service) del RPC. Por construcción coincide;
    // si un día divergiera, se registra la causa SIN alterar el reporte.
    if (serviciosPorConcepto) {
      const rpcGlobal = ((reportData?.payments as Array<{ payment_method?: string | null; currency?: string | null; ref_type?: string | null; total?: number | string | null }>) || [])
        .filter((p) => p.payment_method === 'cash' && p.currency === 'CUP' && p.ref_type === 'service')
        .reduce((s, p) => s + Number(p.total || 0), 0);
      const sumConceptos = (serviciosPorConcepto.CUP || []).reduce((s, t) => s + t.total, 0);
      if (Math.abs(sumConceptos - rpcGlobal) > 0.01) {
        console.warn(`[cash-report] desglose de servicios NO concilia: conceptos=${sumConceptos} vs grupo RPC=${rpcGlobal}`);
      }
    }
  } catch (svcConceptErr: unknown) {
    console.warn('[cash-report] desglose de servicios por concepto no disponible:', (svcConceptErr as { message?: string })?.message);
  }

  // ── FIX-RE-1510 v2 (ADENDA del negocio 2026-10-16): criterio canónico = FECHA DEL PAGO ──
  // El negocio define: el reporte SIEMPRE atribuye cada comisión al día de negocio en que
  // se CONFIRMÓ el pago (paid_at) — «aunque la comisión corresponda al 15/10, si no se
  // pagó ese día sino el 16, es correcto que se refleje en el reporte del 16». El periodo
  // de ventas es metadata informativa del detalle, nunca criterio de atribución.
  // La incidencia original era del DATO (pago 7374dfad… ejecutado realmente el 15/10
  // 17:00 Habana pero registrado el 16/10 por no existir selector de fecha — corregido
  // por orden del negocio + date picker nuevo en la confirmación de pagos).
  // Este override garantiza además ventana de negocio determinista (Habana) frente a la
  // ventana cruda del RPC. Mismo patrón de post-procesamiento que sales_split/adjustments (D4).
  // (Se consulta aquí y se aplica sobre enrichedReport justo tras declararlo.)
  let commissionsByPeriod: Array<{ payment_method: string; currency: string; commission_count: number; total: number; total_cup: number }> | null = null;
  try {
    const { data: cRows, error: cErr } = await supabase
      .from('commission_payments')
      .select('payment_method, currency, final_amount, amount_cup')
      .eq('store_id', storeId)
      .eq('status', 'paid')
      .not('payment_method', 'is', null)
      .or(commissionPaidAtFilter(startDate, endDate));
    if (cErr) throw cErr;
    const groups = new Map<string, { payment_method: string; currency: string; commission_count: number; total: number; total_cup: number }>();
    for (const r of cRows || []) {
      const k = `${r.payment_method}|${r.currency}`;
      const g = groups.get(k) ?? { payment_method: r.payment_method, currency: r.currency, commission_count: 0, total: 0, total_cup: 0 };
      g.commission_count += 1;
      g.total += Number(r.final_amount || 0);
      g.total_cup += Number(r.amount_cup || 0);
      groups.set(k, g);
    }
    commissionsByPeriod = [...groups.values()];
  } catch (commErr: unknown) {
    console.warn('[cash-report] atribución de comisiones por fecha de pago no disponible:', (commErr as { message?: string })?.message);
  }

  // AUDITORÍA 2026-10 (D4): balance recalculado con la fórmula centralizada.
  // El valor antiguo ((cashCupSales?.total || 0) + prod − pagos − comisiones)
  // EXCLUIA el tramo efectivo de ventas mixed (p. ej. EnerVida 02/10: 2.600
  // en vez de 12.600). La fórmula única vive en src/lib/cash-report/summary.ts
  // y la consumen idénticamente vista, previsualización y PDF.
  // CP-OPS-ENERVIDA §2.1: obligaciones PENDIENTES del período (A servicios ·
  // B recepciones) — separadas de los pagos ejecutados (C). Solo lectura;
  // degradación limpia si la consulta falla (nunca rompe el reporte).
  let pendingObligations: { services: unknown[]; receipts: unknown[] } = { services: [], receipts: [] };
  try {
    let svcQ = supabase
      .from('received_services')
      .select('id, service_number, reference_doc, supplier, total_amount, paid_amount, currency, payment_status')
      .eq('store_id', storeId)
      .eq('status', 'active')
      .in('payment_status', ['unpaid', 'partial'])
      .order('created_at', { ascending: false })
      .limit(50);
    if (!includeAllDates) {
      svcQ = svcQ.gte('created_at', startDate).lte('created_at', endDate);
    }
    const { data: pendingSvc, error: pendingSvcErr } = await svcQ;
    if (pendingSvcErr) throw pendingSvcErr;
    pendingObligations.services = (pendingSvc || []).map((r: Record<string, unknown>) => ({
      id: r.id, service_number: r.service_number, reference_doc: (r.reference_doc as string | null) ?? null,
      supplier: r.supplier, total_amount: Number(r.total_amount || 0), paid_amount: Number(r.paid_amount || 0),
      balance: Number(r.total_amount || 0) - Number(r.paid_amount || 0),
      currency: r.currency ?? 'CUP', payment_status: r.payment_status,
    }));

    let recQ = supabase
      .from('receipts')
      .select('id, document_number, reference_doc, supplier, total_cost, paid_amount, payment_status')
      .eq('store_id', storeId)
      .eq('status', 'active')
      .in('payment_status', ['unpaid', 'partial'])
      .order('created_at', { ascending: false })
      .limit(50);
    if (!includeAllDates) {
      recQ = recQ.gte('created_at', startDate).lte('created_at', endDate);
    }
    const { data: pendingRec, error: pendingRecErr } = await recQ;
    if (pendingRecErr) throw pendingRecErr;
    pendingObligations.receipts = (pendingRec || []).map((r: Record<string, unknown>) => ({
      id: r.id, document_number: (r.document_number as string | null) ?? null, reference_doc: (r.reference_doc as string | null) ?? null,
      supplier: r.supplier, total_cost: Number(r.total_cost || 0), paid_amount: Number(r.paid_amount || 0),
      balance: Number(r.total_cost || 0) - Number(r.paid_amount || 0), payment_status: r.payment_status,
    }));
  } catch (obligErr: unknown) {
    console.warn('[cash-report] obligaciones pendientes no disponibles:', (obligErr as { message?: string })?.message);
  }

  const enrichedReport: Record<string, unknown> = { ...reportData, sales_split: input.salesSplit, adjustments, cash_flows: cashFlows, refund_rows: refunds, sales_rows: input.salesRows, sales_rows_truncated: input.salesRowsTruncated, ...input.equivFields, opening_balance: input.openingBalance, sales_bills_split: input.salesBillsSplit, pending_obligations: pendingObligations, ...(serviciosPorConcepto ? { servicios_recibidos_por_concepto: serviciosPorConcepto } : {}) };
  // INCIDENTE 2026-10-16: grupos `sales` por MONEDA DE COBRO (antes por
  // sale_currency — los cobros USD aparecían como CUP). La vista (acordeón),
  // el fallback de computeDailySummary y la plantilla Estándar heredan la
  // clasificación real coherente con sales_split.
  if (input.salesGroups.length > 0) {
    enrichedReport.sales = input.salesGroups;
  }
  // FIX-RE-1510 v2: override del grupo `commissions` (y totales dependientes) ANTES de
  // computeDailySummary — pantalla, desglose y PDF heredan el criterio por FECHA DE PAGO.
  if (commissionsByPeriod) {
    const oldCommissionsCup = Number((reportData as { totals?: { commissions_total_cup?: number } } | null)?.totals?.commissions_total_cup || 0);
    const newCommissionsCup = commissionsByPeriod.reduce((s, g) => s + g.total_cup, 0);
    enrichedReport.commissions = commissionsByPeriod;
    const rpcTotals = (reportData as { totals?: Record<string, unknown> } | null)?.totals;
    if (rpcTotals) {
      enrichedReport.totals = {
        ...rpcTotals,
        commissions_total_cup: newCommissionsCup,
        ...(typeof rpcTotals.balance_cup === 'number'
          ? { balance_cup: Number(rpcTotals.balance_cup) + (oldCommissionsCup - newCommissionsCup) }
          : {}),
      };
    }
  }
  const cupSummary = computeDailySummary(enrichedReport as never, 'CUP');
  const cashBalanceCup = cupSummary.efectivoEsperado;

  // Desglose óptimo (greedy) del balance de efectivo CUP
  const denominations = [1000, 500, 200, 100, 50, 20, 10, 5, 1];
  let remaining = Math.max(0, cashBalanceCup);
  const breakdown = denominations.map(denom => {
    const count = Math.floor(remaining / denom);
    remaining -= count * denom;
    return { denom, count, total: count * denom };
  }).filter(b => b.count > 0);

  return {
    ...enrichedReport,
    cash_breakdown: breakdown,
    cash_balance_cup: cashBalanceCup,
    // MISIÓN FILTRO MULTIUSUARIO: tarjetas por usuario creador (universo
    // completo, agregado en servidor; null = Usuario no identificado).
    sales_by_user: input.salesByUser,
    sales_by_user_total_cup: input.salesByUserTotalCup,
    period: { start: startDate, end: endDate },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET+POST /api/cash-report/adjustments — Ajustes extraordinarios
// ─────────────────────────────────────────────────────────────────────────────

function isoRange(startDate: string, endDate: string) {
  const s = new Date(startDate + 'T00:00:00').toISOString();
  const e = new Date(endDate + 'T23:59:59.999').toISOString();
  return { s, e };
}

export function parseAdjustmentListQuery(req: NextRequest): AdjustmentListQuery {
  const { searchParams } = new URL(req.url);
  return {
    startDate: searchParams.get('start_date'),
    endDate: searchParams.get('end_date'),
  };
}

/** GET /api/cash-report/adjustments — ajustes históricos (auditable, GET no se
 *  bloquea por el flag central; MISIÓN 2026-10-23 §8). F7: la membresía de
 *  gestión del actor ahora se verifica explícitamente (antes solo RLS). */
export async function listAdjustments(ctx: FinanzasCtx, query: AdjustmentListQuery): Promise<Record<string, unknown>> {
  const { startDate, endDate } = query;
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (uniformidad F7)

  let queryBuilder = supabase
    .from('payment_transactions')
    .select('id, direction, amount, notes, paid_by, created_at, payment_date, idempotency_key')
    .eq('store_id', storeId)
    .eq('ref_type', 'adjustment')
    .order('payment_date', { ascending: true });

  if (startDate && endDate) {
    const { s, e } = isoRange(startDate, endDate);
    queryBuilder = queryBuilder.gte('payment_date', s).lte('payment_date', e);
  }

  const { data, error } = await queryBuilder;
  if (error) {
    // Entorno sin migración aplicada: degradación limpia (lista vacía).
    if (/ref_type|violates/.test(error.message)) {
      return { adjustments: [], count: 0, migration_pending: true };
    }
    throw new FinanzasError(500, undefined, error.message);
  }

  return { adjustments: data || [], count: data?.length || 0 };
}

export function parseAdjustmentInput(body: unknown): CashAdjustmentInput {
  const parsed = cashAdjustmentSchema.safeParse(body);
  if (!parsed.success) {
    // Contrato histórico: 400 { error: 'Cuerpo inválido', details: [...] }
    // — se re-lanza como ZodError para que el adaptador HTTP lo mapee igual.
    throw parsed.error;
  }
  return parsed.data;
}

/**
 * Disponibilidad del ajuste extraordinario (§8) — ÚNICA construcción del
 * 503 FEATURE_DISABLED del dominio Finanzas. Dos consumidores, una sola
 * política (la evaluación del flag vive en feature-flags.ts):
 *   · registerAdjustment → garantía server-side de la puerta (orden 1):
 *     la desactivación aplica a TODOS los roles, manipular el frontend no
 *     sirve. NO eliminar (la ruta no la sustituye).
 *   · El adaptador HTTP (route) → sonda temprana ANTES de req.json(), para
 *     que un JSON vacío o malformado con la función desactivada reciba el
 *     MISMO 503 del contrato histórico §8 y no un 500 de parseo (hallazgo
 *     P2 de Codex en PR #1897, route.ts:71).
 */
export async function assertCashReportExtraordinaryAdjustmentEnabled(): Promise<void> {
  const { CASH_ADJUSTMENT_DISABLED_MSG, isCashReportExtraordinaryAdjustmentEnabled } = await import('@/lib/feature-flags');
  if (!isCashReportExtraordinaryAdjustmentEnabled()) {
    throw new FinanzasError(503, 'FEATURE_DISABLED', CASH_ADJUSTMENT_DISABLED_MSG, {
      error: CASH_ADJUSTMENT_DISABLED_MSG,
      code: 'FEATURE_DISABLED',
      feature: 'cash_report_extraordinary_adjustment',
    });
  }
}

/** POST /api/cash-report/adjustments — registro de ajuste extraordinario.
 *  ORDEN DE CONTROLES (histórico, MISIÓN 2026-10-23 §8 — NO alterar):
 *   1. Flag central (desactivación temporal) → 503 FEATURE_DISABLED — el
 *      control corre ANTES de roles/tienda/idempotencia: manipular el
 *      frontend no sirve porque el control vive aquí (503 para TODOS los roles).
 *   2. Zod (barrera de formato) → 400 { error, details }.
 *   3. Rol admin/manager/encargado → 403.
 *   4. Tienda activa → 400 / membresía (canManageStore) → 403.
 *   5. RPC register_cash_adjustment (advisory por tienda + validación de
 *      saldo físico CUP para 'out' + idempotencia, ATÓMICOS en PostgreSQL);
 *      fallback INSERT legado SOLO si el entorno aún no tiene el RPC. */
export async function registerAdjustment(ctx: FinanzasCtx, body: unknown): Promise<Record<string, unknown>> {
  // ── 1. Control central ANTES de cualquier lógica (garantía server-side
  //       de la puerta — se mantiene aunque la ruta sondee antes: defensa
  //       en profundidad, una sola fuente de verdad del 503). ──
  await assertCashReportExtraordinaryAdjustmentEnabled();

  // ── 2. Zod (la traducción del error vive en el adaptador HTTP). ──
  const { amount, direction, note, payment_date, idempotency_key } = parseAdjustmentInput(body);

  // ── 3. Rol (los checks de arriba son UX; la validación DEFINITIVA vive en
  //       PostgreSQL — el RPC valida rol y saldo físico). ──
  if (!isAdminLevel(ctx.session.user.role) && ctx.session.user.role !== 'manager' && ctx.session.user.role !== 'encargado') {
    throw new FinanzasError(403, undefined, 'Forbidden — requiere rol admin, manager o encargado');
  }

  // ── 4. Tienda + membresía. ──
  const { storeId } = await resolveStoreContext(ctx); // requireManage (contrato histórico del POST)

  // ── 5. RPC con fallback legado (INSERT directo) si el entorno no tiene
  //       la migración 20261026000000 — comportamiento histórico conservado. ──
  const supabase = ctx.db;
  const key = idempotency_key || crypto.randomUUID();
  const { data: rpcData, error: rpcError } = await supabase.rpc('register_cash_adjustment', {
    p_store_id: storeId,
    p_direction: direction,
    p_amount: amount,
    p_note: note,
    p_payment_date: `${payment_date}T12:00:00+00:00`,
    p_idempotency_key: key,
    p_user_id: ctx.session.user.id || null,
  });

  if (rpcError) {
    const msg = String(rpcError.message || '');
    if (msg.includes('ERR_INSUFFICIENT_CURRENCY')) {
      throw new FinanzasError(422, 'ERR_INSUFFICIENT_CURRENCY', `Saldo físico insuficiente en caja: ${msg}`);
    }
    if (msg.includes('ERR_FORBIDDEN_ROLE') || msg.includes('ERR_UNAUTHORIZED')) {
      throw new FinanzasError(403, undefined, 'Forbidden — requiere rol admin, manager o encargado');
    }
    if (msg.includes('ERR_PAYMENT_DATE') || msg.includes('ERR_BACKDATED_DOCUMENT')) {
      throw new FinanzasError(400, undefined, `Fecha inválida: ${msg}`);
    }
    // Entorno sin el RPC (migración 20261026000000 pendiente): fallback al
    // INSERT directo previo para no interrumpir la operación registrada.
    if (msg.includes('does not exist') || msg.includes('PGRST202')) {
      const { data: existing } = await supabase
        .from('payment_transactions')
        .select('id, direction, amount, notes, payment_date')
        .eq('store_id', storeId)
        .eq('ref_type', 'adjustment')
        .eq('idempotency_key', key)
        .maybeSingle();
      if (existing) {
        return { adjustment: existing, idempotent_replay: true };
      }
      const { data, error } = await supabase
        .from('payment_transactions')
        .insert({
          store_id: storeId,
          ref_type: 'adjustment',
          ref_id: null,
          transaction_id: null,
          direction,
          amount,
          payment_method: 'cash',
          currency: 'CUP',
          exchange_rate: 1,
          payment_date: `${payment_date}T12:00:00+00:00`,
          notes: note,
          paid_by: ctx.session.user.id || null,
          idempotency_key: key,
        })
        .select('id, direction, amount, notes, payment_date, paid_by, created_at')
        .single();
      if (error) {
        if (error.code === '23514') {
          throw new FinanzasError(409, undefined, 'El entorno no soporta ajustes todavía (migración 20261012000001 pendiente). Coordinar con el mantenedor.');
        }
        if (error.code === '23505') {
          throw new FinanzasError(409, undefined, 'El ajuste ya fue registrado (idempotencia).');
        }
        console.error('[cash-report/adjustments] POST error:', error);
        throw new FinanzasError(500, undefined, error.message);
      }
      return { adjustment: data };
    }
    console.error('[cash-report/adjustments] RPC error:', rpcError);
    throw new FinanzasError(500, undefined, rpcError.message);
  }

  if ((rpcData as { idempotent_replay?: boolean } | null)?.idempotent_replay) {
    return { adjustment: (rpcData as { adjustment: unknown }).adjustment, idempotent_replay: true };
  }
  return { adjustment: (rpcData as { adjustment: unknown } | null)?.adjustment };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cash-report/details — detalle por grupo del reporte
// ─────────────────────────────────────────────────────────────────────────────

const METHOD_MAP: Record<string, string> = {
  'efectivo': 'cash', 'cash': 'cash',
  'transferencia': 'transfer', 'transfer': 'transfer',
  'zelle': 'zelle',
};

export function parsePaymentDetailsQuery(req: NextRequest): PaymentDetailsQuery {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') || 'sale';
  const rawMethod = (searchParams.get('method') || 'cash').toLowerCase();
  return {
    type,
    method: METHOD_MAP[rawMethod] || rawMethod,
    currency: searchParams.get('currency') || 'CUP',
    refType: searchParams.get('ref_type'),
    startDate: searchParams.get('start_date') || new Date(Date.now() - 86400000).toISOString(),
    endDate: searchParams.get('end_date') || new Date().toISOString(),
  };
}

/** GET /api/cash-report/details — documentos individuales de un grupo.
 *  Tres ramas históricas (venta / comisión / pagos) con la MISMA lógica;
 *  F7 añade la verificación uniforme de membresía (canManageStore). */
export async function getPaymentDetails(ctx: FinanzasCtx, q: PaymentDetailsQuery): Promise<unknown> {
  const { type, method, currency, refType, startDate, endDate } = q;
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (uniformidad F7)

  if (type === 'sale') {
    // INCIDENTE 2026-10-16: la pertenencia al grupo (método, moneda) se
    // decide por la MONEDA REAL DE COBRO (reconstrucción única en
    // collection-currency.ts), no por sale_currency — que clasificaba los
    // cobros USD como CUP. Se devuelve `total` = importe del cobro en ESA
    // moneda (el acordeón lo muestra como Monto).
    const { data, error } = await supabase
      .from('transactions')
      .select('id, created_at, total_amount, payment_method, sale_currency, customer_name, status, cash_amount, transfer_amount, zelle_amount, notes')
      .eq('store_id', storeId)
      .eq('payment_method', method)
      .neq('status', 'voided')
      .gte('created_at', startDate)
      .lte('created_at', endDate)
      .order('created_at', { ascending: false })
      .limit(300);

    if (error) throw new FinanzasError(500, undefined, error.message);

    const wantedCur = normCur(currency);
    const ids = (data || []).map((t: { id: string }) => t.id);
    const itemsByTx = new Map<string, Array<Record<string, unknown>>>();
    const CHUNK = 150;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const { data: itemRows, error: itemErr } = await supabase
        .from('transaction_items')
        .select('transaction_id, quantity, price_at_sale, price_at_sale_cup, currency, exchange_rate, cash_paid, cash_currency, transfer_paid, transfer_currency, zelle_paid, zelle_currency')
        .in('transaction_id', chunk);
      if (itemErr) throw new FinanzasError(500, undefined, itemErr.message);
      for (const it of itemRows || []) {
        const k = (it as { transaction_id: string }).transaction_id;
        if (!itemsByTx.has(k)) itemsByTx.set(k, []);
        itemsByTx.get(k)!.push(it as Record<string, unknown>);
      }
    }

    const rows: Array<Record<string, unknown>> = [];
    for (const tx of (data || []) as Array<Record<string, unknown>>) {
      const items = itemsByTx.get(tx.id as string) || [];
      const result = reconstructTxCollections(tx as never, items as never);
      const bucket = result.buckets.find(b => b.method === method && b.currency === wantedCur);
      if (!bucket) continue;
      rows.push({
        ...tx,
        // Monto del cobro en la moneda del grupo (40 USD, 12 000 CUP…).
        total: bucket.amount,
      });
      if (rows.length >= 100) break;
    }
    return rows;
  } else if (refType === 'commission') {
    // FIX (2026-07-20): bug "column commission_payments.paid_ataspayment_date does not exist"
    // PostgREST usa sintaxis `column:alias` (sin espacios) para renombrar columnas.
    // El SQL `paid_at as payment_date` se concatenaba sin espacio → falla.
    // Solución: NO usar alias en select, mapear manualmente después.
    // FIX-RE-1510 v2 (2026-10-16, adenda del negocio): atribución por FECHA DEL PAGO
    // confirmado (paid_at) en ventana de negocio determinista (Habana) — criterio
    // canónico: «el reporte siempre muestra la fecha en que se confirmó el pago». El
    // periodo (period_start/period_end) queda como metadata informativa del renglón.
    const { data, error } = await supabase
      .from('commission_payments')
      .select(`
        id, paid_at, final_amount, amount_cup,
        payment_method, currency, status,
        worker:workers (first_name, last_name, ci ),
        period_start, period_end
      `)
      .eq('store_id', storeId)
      .eq('payment_method', method)
      .eq('currency', currency)
      .eq('status', 'paid')
      .or(commissionPaidAtFilter(startDate, endDate))
      .order('paid_at', { ascending: false })
      .limit(100);

    if (error) throw new FinanzasError(500, undefined, error.message);
    // Aplanar para que coincida con el formato que espera el frontend
    const flattened = (data || []).map((c: Record<string, unknown>) => {
      const worker = c.worker as { first_name?: string; last_name?: string; ci?: string } | null;
      return {
        id: c.id,
        payment_date: c.paid_at,
        amount: c.final_amount,
        amount_cup: c.amount_cup,
        payment_method: c.payment_method,
        currency: c.currency,
        reference: `Periodo ${(c.period_start as string)?.slice(0, 10)} → ${(c.period_end as string)?.slice(0, 10)}`,
        notes: worker ? `${worker.first_name} ${worker.last_name} (CI: ${worker.ci})` : '',
        ref_type: 'commission',
        customer_name: worker ? `${worker.first_name} ${worker.last_name}` : '',
      };
    });
    return flattened;
  } else {
    let query = supabase
      .from('payment_transactions')
      .select('id, payment_date, amount, amount_cup, payment_method, currency, reference, notes, ref_type, ref_id, direction')
      .eq('store_id', storeId)
      .eq('payment_method', method)
      .eq('currency', currency)
      .gte('payment_date', startDate)
      .lte('payment_date', endDate)
      .order('payment_date', { ascending: false })
      .limit(100);

    if (refType) query = query.eq('ref_type', refType);

    const { data, error } = await query;
    if (error) throw new FinanzasError(500, undefined, error.message);

    // MISIÓN SRV-PAYMENT-DATE-AND-DELIVERY-REPORT-FILTERS-001 (FASE 2):
    // el detalle del acordeón debe ser EXACTAMENTE el universo que suma el
    // grupo `payments` del RPC get_cash_report (migración 20261124120200):
    // solo filas direction='in' de documentos VÁLIDOS. Antes el detalle podía
    // listar reversiones/pagos de documentos anulados que el grupo NO suma —
    // una divergencia pantalla↔grupo que además rompería el DELTA de la
    // selección de pagos (restar filas que el grupo nunca incluyó).
    // La elegibilidad vive en el módulo puro (testeado): filterEligiblePaymentDetailRows.
    const rows = (data || []) as Array<Record<string, unknown>>;
    const svcIds = rows.filter(r => r.ref_type === 'service').map(r => String(r.ref_id));
    const rcptIds = rows.filter(r => r.ref_type === 'receipt').map(r => String(r.ref_id));
    const serviceStatusById = new Map<string, string>();
    const receiptStatusById = new Map<string, string>();
    if (svcIds.length > 0) {
      const { data: svcRows } = await supabase
        .from('received_services')
        .select('id, status')
        .in('id', svcIds);
      for (const s of (svcRows || []) as Array<{ id: string; status: string }>) serviceStatusById.set(s.id, s.status);
    }
    if (rcptIds.length > 0) {
      const { data: rcptRows } = await supabase
        .from('receipts')
        .select('id, status')
        .in('id', rcptIds);
      for (const r of (rcptRows || []) as Array<{ id: string; status: string }>) receiptStatusById.set(r.id, r.status);
    }
    return filterEligiblePaymentDetailRows(rows, { serviceStatusById, receiptStatusById });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cash-report/items-summary — consolidado por producto
// ─────────────────────────────────────────────────────────────────────────────

export function parsePeriodQuery(req: NextRequest): PeriodQuery {
  const { searchParams } = new URL(req.url);
  return {
    startDate: searchParams.get('start_date') || new Date(Date.now() - 86400000).toISOString(),
    endDate: searchParams.get('end_date') || new Date().toISOString(),
  };
}

/** GET /api/cash-report/items-summary — UNA fila por producto con los COBROS
 *  en su moneda real (fuente única: collection-currency.ts). F7: verificación
 *  uniforme de membresía. */
export async function getItemsSummary(ctx: FinanzasCtx, q: PeriodQuery): Promise<Record<string, unknown>> {
  const { startDate, endDate } = q;
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (uniformidad F7)

  // Ítems ⨝ transacción (para excluir voided, filtrar tienda/fechas y leer el
  // split real del cobro) ⨝ producto (nombre y sku).
  const { data, error } = await supabase
    .from('transaction_items')
    .select(`
      id,
      quantity,
      price_at_sale,
      cost_at_sale,
      price_at_sale_cup,
      cash_paid,
      transfer_paid,
      zelle_paid,
      currency,
      cash_currency,
      transfer_currency,
      zelle_currency,
      price_currency,
      exchange_rate,
      transaction_id,
      product_id,
      products!inner ( id, name, sku ),
      transactions!inner ( id, store_id, status, created_at, payment_method, sale_currency, sale_exchange_rate, cash_amount, transfer_amount, zelle_amount )
    `)
    .eq('transactions.store_id', storeId)
    .neq('transactions.status', 'voided')
    .gte('transactions.created_at', startDate)
    .lte('transactions.created_at', endDate);

  if (error) {
    console.error('[cash-report/items-summary] Error:', error);
    throw new FinanzasError(500, undefined, error.message);
  }

  // MISIÓN PAGOS MIXTOS (2026-10-24): filas de payment_transactions
  // (ref_type='sale') por venta — moneda REAL de cada componente y tasa de
  // la operación persistida. Ventas con componentes (v2.25.0) se clasifican
  // por LEDGER directo; históricas conservan la heurística.
  const txIdsAll = [...new Set((data || []).map((row: Record<string, unknown>) => String(row.transaction_id || '')))].filter(Boolean);
  let paymentsByTx = new Map<string, Parameters<typeof buildItemsSummary>[0][number]['payments']>();
  try {
    paymentsByTx = await fetchSalePaymentsByTx(
      ids => supabase
        .from('payment_transactions')
        .select('transaction_id, payment_method, currency, amount, exchange_rate')
        .eq('ref_type', 'sale')
        .in('transaction_id', ids),
      txIdsAll,
    );
  } catch (payErr: unknown) {
    console.warn('[cash-report/items-summary] ledger de pagos no disponible:', (payErr as { message?: string })?.message);
  }

  const rows = (data || []).map((row: Record<string, unknown>) => {
    const p = row.products as Record<string, unknown> | null;
    const t = row.transactions as Record<string, unknown> | null;
    const item: CollectionItem = {
      id: String(row.id || ''),
      transaction_id: String(row.transaction_id || t?.id || ''),
      product_id: String(row.product_id || ''),
      product_name: (p?.name as string) || 'Producto',
      sku: (p?.sku as string) || '—',
      quantity: row.quantity as number,
      price_at_sale: row.price_at_sale as number,
      price_at_sale_cup: row.price_at_sale_cup as number,
      // Moneda ORIGINAL de la línea; fallback legado: price_currency → sale_currency.
      currency: (row.currency as string) || (row.price_currency as string) || (t?.sale_currency as string) || 'CUP',
      exchange_rate: row.exchange_rate as number,
      cash_paid: row.cash_paid as number,
      cash_currency: row.cash_currency as string,
      transfer_paid: row.transfer_paid as number,
      transfer_currency: row.transfer_currency as string,
      zelle_paid: row.zelle_paid as number,
      zelle_currency: row.zelle_currency as string,
    };
    const tx: CollectionTx = {
      id: String(t?.id || row.transaction_id || ''),
      cash_amount: t?.cash_amount as number,
      transfer_amount: t?.transfer_amount as number,
      zelle_amount: t?.zelle_amount as number,
      sale_currency: t?.sale_currency as string,
      sale_exchange_rate: t?.sale_exchange_rate as number,
    };
    return { item, tx, txId: String(t?.id || row.transaction_id || ''), payments: paymentsByTx.get(String(t?.id || row.transaction_id || '')) };
  });

  const { items, totals, sales_classification } = buildItemsSummary(rows);

  // unit_price legacy = promedio ponderado CUP de la línea (se mantiene).
  const result = items.map(p => ({
    ...p,
    unit_price: p.total_quantity > 0 ? p.total_cup / p.total_quantity : 0,
    // Compatibilidad con consumidores existentes: columnas CUP del reporte.
    currency: 'CUP',
    cash_paid: p.cash_cup,
    transfer_paid: p.transfer_cup,
    zelle_paid: p.zelle_cup,
  }));

  return {
    items: result,
    // Totales legacy (CUP) + totales por moneda de cobro + cantidades por moneda.
    total_cup: totals.total_cup,
    total_cash: totals.cash_cup,
    total_transfer: totals.transfer_cup,
    total_zelle: totals.zelle_cup,
    total_quantity: totals.total_quantity,
    total_qty_cup: totals.qty_cup,
    total_qty_usd: totals.qty_usd,
    cash_cup: totals.cash_cup,
    transfer_cup: totals.transfer_cup,
    zelle_cup: totals.zelle_cup,
    cash_usd: totals.cash_usd,
    transfer_usd: totals.transfer_usd,
    zelle_usd: totals.zelle_usd,
    usd_total: totals.usd_total,
    // MISIÓN PAGOS MIXTOS (2026-10-24): clasificación por moneda
    // predominante de cada venta (componentes, tasa persistida, empates).
    sales_classification: sales_classification,
    count: result.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cash-report/payment-totals — totales por moneda REAL de cobro
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/cash-report/payment-totals — reconstrucción desde
 *  transaction_items + transactions (fuente única: collection-currency.ts).
 *
 *  HALLAZGO F7 (endurecimiento de seguridad dentro de la familia): esta ruta
 *  usaba el cliente ADMIN (service_role) para TODAS sus lecturas — un resto
 *  artesanal sin RLS («consistent with other cash-report endpoints», que era
 *  FALSO: las demás usan cliente de sesión). La puerta la ejecuta con el
 *  CLIENTE DE SESIÓN (RLS como barrera final) manteniendo el scoping por
 *  tienda activa: MISMA respuesta para un usuario legítimo (la ruta principal
 *  ya leía estas mismas tablas con cliente de sesión) y NUEVA barrera RLS
 *  contra cualquier desvío de scoping futuro. */
export async function getPaymentTotals(ctx: FinanzasCtx, q: PeriodQuery): Promise<Record<string, unknown>> {
  const { startDate, endDate } = q;
  // Cliente de SESIÓN (RLS activa — barrera final). F7 retira el uso
  // artesanal de service_role de esta ruta (mismo scoping, misma respuesta).
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (uniformidad F7)

  // Query transactions for the period (ventana original: fin EXCLUSIVO — se conserva)
  const { data, error } = await supabase
    .from('transactions')
    .select('id, sale_currency, cash_amount, transfer_amount, zelle_amount, total_amount')
    .eq('store_id', storeId)
    .eq('status', 'completed')
    .gte('created_at', startDate)
    .lt('created_at', endDate);

  if (error) {
    console.error('[payment-totals] Error:', error);
    throw new FinanzasError(500, undefined, error.message);
  }

  const txIds = (data || []).map((t: { id: string }) => t.id);
  const itemsByTx = new Map<string, Array<Record<string, unknown>>>();
  const CHUNK = 150;
  for (let i = 0; i < txIds.length; i += CHUNK) {
    const chunk = txIds.slice(i, i + CHUNK);
    const { data: itemRows, error: itemErr } = await supabase
      .from('transaction_items')
      .select('transaction_id, quantity, price_at_sale, price_at_sale_cup, currency, exchange_rate, cash_paid, cash_currency, transfer_paid, transfer_currency, zelle_paid, zelle_currency')
      .in('transaction_id', chunk);
    if (itemErr) {
      console.error('[payment-totals] items error:', itemErr);
      break; // degradación limpia: cae al pool por sale_currency
    }
    for (const it of itemRows || []) {
      const k = (it as { transaction_id: string }).transaction_id;
      if (!itemsByTx.has(k)) itemsByTx.set(k, []);
      itemsByTx.get(k)!.push(it as Record<string, unknown>);
    }
  }

  // MISIÓN PAGOS MIXTOS (2026-10-24): filas de payment_transactions
  // (ref_type='sale') por venta — moneda REAL por componente con la tasa de
  // la operación persistida. Ventas con componentes (v2.25.0) se clasifican
  // por LEDGER directo; históricas conservan la heurística.
  const paymentsByTx = await fetchSalePaymentsByTx(
    ids => supabase
      .from('payment_transactions')
      .select('transaction_id, payment_method, currency, amount, exchange_rate')
      .eq('ref_type', 'sale')
      .in('transaction_id', ids),
    txIds,
  );

  const acc: SalesSplitAccum = {};
  // MISIÓN DEFINITIVA (2026-10-24): equivalencia canónica CUP de los cobros
  // de OTRA moneda — de la MISMA reconstrucción (buckets amountCup). El
  // consumidor (computeDailySummary) la usa para la consolidación de la hoja
  // canónica CUP — nunca como segunda venta.
  let equivCashOtherCup = 0;
  let equivVoucherOtherCup = 0;
  const txWithoutItems: Array<Record<string, unknown>> = [];
  for (const tx of (data || []) as Array<Record<string, unknown>>) {
    const items = itemsByTx.get(tx.id as string) || [];
    const payments = paymentsByTx.get(tx.id as string);
    if (items.length === 0) {
      if (payments && payments.length > 0) {
        const r = reconstructTxCollections(tx as unknown as CollectionTx, [], payments);
        accumulateSalesSplit(acc, r);
        for (const b of r.buckets) {
          if (b.currency === 'CUP') continue;
          if (b.method === 'cash') equivCashOtherCup += b.amountCup;
          else equivVoucherOtherCup += b.amountCup;
        }
      } else {
        txWithoutItems.push(tx);
      }
      continue;
    }
    const result = reconstructTxCollections(tx as unknown as CollectionTx, items as unknown as CollectionItem[], payments);
    accumulateSalesSplit(acc, result);
    for (const b of result.buckets) {
      if (b.currency === 'CUP') continue;
      if (b.method === 'cash') equivCashOtherCup += b.amountCup;
      else equivVoucherOtherCup += b.amountCup;
    }
  }
  // Transacciones sin ítems: comportamiento previo (pool → sale_currency).
  // Los pools están en CUP canónico: un grupo no-CUP aquí aporta su pool a
  // la equivalencia (mismo canónico que reporta el fallback de grupos).
  for (const tx of txWithoutItems) {
    const cur = normCur(tx.sale_currency as string);
    if (cur === 'MIXED') continue;
    if (cur !== 'CUP') {
      const cash = Number(tx.cash_amount || 0), tr = Number(tx.transfer_amount || 0), ze = Number(tx.zelle_amount || 0);
      equivCashOtherCup += cash;
      equivVoucherOtherCup += tr + ze;
    }
    if (!acc[cur]) acc[cur] = { cash: 0, transfer: 0, zelle: 0, mixedUnsplit: 0, total: 0 };
    const cash = Number(tx.cash_amount || 0), tr = Number(tx.transfer_amount || 0), ze = Number(tx.zelle_amount || 0);
    acc[cur].cash += cash;
    acc[cur].transfer += tr;
    acc[cur].zelle += ze;
    acc[cur].total += cash + tr + ze;
  }

  return { totals: acc, equiv_cash_other_cup: equivCashOtherCup, equiv_voucher_other_cup: equivVoucherOtherCup };
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/cash-report/commissions-summary — comisiones por trabajador
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/cash-report/commissions-summary — comisiones pagadas agrupadas por
 *  trabajador (PDF Reporte de Caja). F7: verificación uniforme de membresía. */
export async function getCommissionsSummary(ctx: FinanzasCtx, q: PeriodQuery): Promise<Record<string, unknown>> {
  const { startDate, endDate } = q;
  const supabase = ctx.db;
  const { storeId } = await resolveStoreContext(ctx); // requireManage (uniformidad F7)

  // FIX-RE-1510 v2 (2026-10-16, adenda del negocio): atribución por FECHA DEL PAGO
  // confirmado (paid_at) en ventana de negocio determinista — mismo criterio que el
  // grupo `commissions` del reporte y el detalle por acordeón (criterio único).
  const { data, error } = await supabase
    .from('commission_payments')
    .select(`
      id,
      final_amount,
      amount_cup,
      payment_method,
      currency,
      exchange_rate,
      paid_at,
      period_start,
      period_end,
      status,
      manual_adjustment_reason,
      calculated_breakdown,
      worker:workers ( id, first_name, last_name, ci )
    `)
    .eq('store_id', storeId)
    .eq('status', 'paid')
    .or(commissionPaidAtFilter(startDate, endDate))
    .order('paid_at', { ascending: false });

  if (error) {
    console.error('[cash-report/commissions-summary] Error:', error);
    throw new FinanzasError(500, undefined, error.message);
  }

  // Agrupar por trabajador
  const byWorker: Record<string, {
    worker_id: string;
    worker_name: string;
    ci: string;
    count: number;
    total_amount_cup: number;
    cash_paid: number;
    transfer_paid: number;
    zelle_paid: number;
    periods: string[];
    last_payment_date: string | null;
  }> = {};

  for (const pay of (data || []) as Array<Record<string, unknown>>) {
    const w = pay.worker as { id?: string; first_name?: string; last_name?: string; ci?: string } | null | undefined;
    const wid = w?.id || 'unknown';
    if (!byWorker[wid]) {
      byWorker[wid] = {
        worker_id: wid,
        worker_name: w ? `${w.first_name} ${w.last_name}`.trim() : '—',
        ci: w?.ci || '—',
        count: 0,
        total_amount_cup: 0,
        cash_paid: 0,
        transfer_paid: 0,
        zelle_paid: 0,
        periods: [],
        last_payment_date: null,
      };
    }
    byWorker[wid].count += 1;
    const amtCup = Number(pay.amount_cup) || Number(pay.final_amount) * Number(pay.exchange_rate || 1);
    byWorker[wid].total_amount_cup += amtCup;
    if (pay.payment_method === 'cash') byWorker[wid].cash_paid += amtCup;
    else if (pay.payment_method === 'transfer') byWorker[wid].transfer_paid += amtCup;
    else if (pay.payment_method === 'zelle') byWorker[wid].zelle_paid += amtCup;
    byWorker[wid].periods.push(`${(pay.period_start as string)?.slice(0, 10)} → ${(pay.period_end as string)?.slice(0, 10)}`);
    if (!byWorker[wid].last_payment_date || (pay.paid_at as string) > byWorker[wid].last_payment_date!) {
      byWorker[wid].last_payment_date = pay.paid_at as string;
    }
  }

  const result = Object.values(byWorker).sort((a, b) => b.total_amount_cup - a.total_amount_cup);

  return {
    workers: result,
    total_cup: result.reduce((s, w) => s + w.total_amount_cup, 0),
    total_cash: result.reduce((s, w) => s + w.cash_paid, 0),
    total_transfer: result.reduce((s, w) => s + w.transfer_paid, 0),
    total_zelle: result.reduce((s, w) => s + w.zelle_paid, 0),
    count: result.length,
  };
}


