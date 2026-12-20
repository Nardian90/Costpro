/**
 * f7-finanzas-parity.test.ts — PRUEBAS DE PARIDAD FINANCIERA ANTES/DESPUÉS
 * (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001)
 * ============================================================================
 * El refactor F7 extrajo TODO el acceso a datos de la familia /api/cash-report/*
 * a la puerta de dominio src/server/finanzas (patrón contracts/http/service).
 * Este test DEMUESTRA que los resultados financieros permanecen IDÉNTICOS para
 * las mismas entradas y datos: las 12 respuestas de referencia capturadas con
 * el código PRE-refactor (fixtures dorados en
 * src/__tests__/fixtures/f7-finanzas-baseline/) deben reproducirse BYTE A BYTE
 * (status + cuerpo JSON exacto) por las rutas POST-refactor.
 *
 * Harness: patrón probado del test D4 (chain capturador que APLICA filtros
 * sobre DB en memoria), ampliado con order/limit/maybeSingle/insert/rpc
 * dispatch y filtros FK embebidos (transactions.*). NO mockea '@/lib/roles' —
 * usa el módulo REAL con una sesión manager con membership activa.
 *
 * Cobertura del fixture (mismo que la captura):
 *  · Ventas CUP (ledger dual USD+CUP), MIXED con liquidación explícita,
 *    USD por transferencia, sin ítems (pool) y REVERTIDA (excluida).
 *  · Saldo inicial del libro (RPC admin) + degradación limpia.
 *  · Ajustes in/out, ingresos/egresos de caja (CUP y USD), reembolso cash.
 *  · Comisión pagada (override FIX-RE-1510 v2 sobre totals).
 *  · Obligaciones pendientes (servicio + recibo parciales).
 *  · POST de ajustes: flag OFF (503), RPC ok (201), saldo insuficiente (422),
 *    fallback legado por PGRST202 (201 vía INSERT).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FEATURE_FLAGS } from '@/lib/feature-flags';

// ── Sesión realista (manager con membership activa) ──────────────────────────
const sessionState = {
  value: {
    user: {
      id: 'user-1',
      role: 'manager',
      memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }],
    },
  } as any,
};
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({
  withTracing: (fn: any) => fn,
}));

// ── Fixture (IDÉNTICO al de la captura pre-refactor) ─────────────────────────
const TX_CUP = '11111111-1111-4111-8111-111111111111';
const TX_MIXED = '44444444-4444-8444-8444-444444444444';
const TX_USD = '33333333-3333-4333-8333-333333333333';
const TX_NOITEMS = '55555555-5555-4555-8555-555555555555';
const TX_REV = '22222222-2222-4222-8222-222222222222';
const W1 = '99999999-9999-4999-8999-999999999991';
const SELLER = '88888888-8884-4888-8888-888888888888';

let rpcMode: 'ok' | 'insufficient' | 'missing' = 'ok';
let insertCount = 0;

const DB: Record<string, any[]> = {
  profiles: [
    { id: 'user-1', active_store_id: 'store-1' },
    { id: SELLER, full_name: 'Vendedor Uno', email: 'seller1@costpro.dev' },
  ],
  transactions: [
    { id: TX_CUP, store_id: 'store-1', status: 'completed', created_at: '2026-10-24T10:00:00Z', payment_method: 'cash', sale_currency: 'CUP', sale_exchange_rate: null, cash_amount: 20000, transfer_amount: 0, zelle_amount: 0, total_amount: 20000, customer_name: 'Ana Pérez', notes: 'ref-CUP', seller_id: SELLER },
    { id: TX_MIXED, store_id: 'store-1', status: 'completed', created_at: '2026-10-24T11:00:00Z', payment_method: 'mixed', sale_currency: 'MIXED', sale_exchange_rate: 1000, cash_amount: 1000, transfer_amount: 500, zelle_amount: 0, total_amount: 1500, customer_name: 'Beto Ruiz', notes: 'ref-MIX', seller_id: SELLER, cash_received_cup: 1000, change_given_cup: 0, cash_received_usd: 10, change_given_usd: 2 },
    { id: TX_USD, store_id: 'store-1', status: 'completed', created_at: '2026-10-24T12:00:00Z', payment_method: 'transfer', sale_currency: 'USD', sale_exchange_rate: 1000, cash_amount: 0, transfer_amount: 40000, zelle_amount: 0, total_amount: 40000, customer_name: 'Carla Diaz', notes: 'ref-USD', seller_id: SELLER },
    { id: TX_NOITEMS, store_id: 'store-1', status: 'completed', created_at: '2026-10-24T13:00:00Z', payment_method: 'cash', sale_currency: 'CUP', sale_exchange_rate: null, cash_amount: 500, transfer_amount: 0, zelle_amount: 0, total_amount: 500, customer_name: 'Dana Evo', notes: 'ref-NOITEMS', seller_id: SELLER },
    { id: TX_REV, store_id: 'store-1', status: 'reverted', created_at: '2026-10-24T14:00:00Z', payment_method: 'cash', sale_currency: 'CUP', cash_amount: 99999, transfer_amount: 0, zelle_amount: 0, total_amount: 99999, customer_name: 'Rev', notes: 'ref-REV', seller_id: SELLER },
  ],
  transaction_items: [
    { transaction_id: TX_CUP, quantity: 2, price_at_sale: 20, price_at_sale_cup: 20000, currency: 'CUP', exchange_rate: null, cash_paid: 20000, cash_currency: 'CUP', transfer_paid: 0, transfer_currency: null, zelle_paid: 0, zelle_currency: null, product_id: 'p-1', products: { name: 'Producto Uno', sku: 'SKU-1' } },
    { transaction_id: TX_MIXED, quantity: 1, price_at_sale: 1.5, price_at_sale_cup: 1500, currency: 'CUP', exchange_rate: null, cash_paid: 1000, cash_currency: 'CUP', transfer_paid: 500, transfer_currency: 'CUP', zelle_paid: 0, zelle_currency: null, product_id: 'p-2', products: { name: 'Producto Dos', sku: 'SKU-2' } },
    { transaction_id: TX_USD, quantity: 1, price_at_sale: 40, price_at_sale_cup: 40000, currency: 'USD', exchange_rate: 1000, cash_paid: 0, cash_currency: null, transfer_paid: 40000, transfer_currency: 'CUP', zelle_paid: 0, zelle_currency: null, product_id: 'p-3', products: { name: 'Producto Tres', sku: 'SKU-3' } },
  ],
  payment_transactions: [
    // ledger de ventas (ref_type='sale')
    { transaction_id: TX_CUP, ref_type: 'sale', payment_method: 'cash', currency: 'USD', amount: 5, exchange_rate: 1000 },
    { transaction_id: TX_CUP, ref_type: 'sale', payment_method: 'cash', currency: 'CUP', amount: 15000, exchange_rate: 1 },
    { transaction_id: TX_MIXED, ref_type: 'sale', payment_method: 'cash', currency: 'CUP', amount: 1000, exchange_rate: 1 },
    { transaction_id: TX_MIXED, ref_type: 'sale', payment_method: 'transfer', currency: 'CUP', amount: 500, exchange_rate: 1 },
    { transaction_id: TX_USD, ref_type: 'sale', payment_method: 'transfer', currency: 'USD', amount: 40, exchange_rate: 1000 },
    // ajustes extraordinarios
    { id: 'adj-in-1', store_id: 'store-1', ref_type: 'adjustment', direction: 'in', amount: 200, payment_method: 'cash', currency: 'CUP', payment_date: '2026-10-24T15:00:00Z', notes: 'Sobre de cambio', paid_by: 'user-1', created_at: '2026-10-24T15:00:00Z' },
    { id: 'adj-out-1', store_id: 'store-1', ref_type: 'adjustment', direction: 'out', amount: 100, payment_method: 'cash', currency: 'CUP', payment_date: '2026-10-24T16:00:00Z', notes: 'Faltante documentado', paid_by: 'user-1', created_at: '2026-10-24T16:00:00Z' },
    // ingresos/egresos de caja
    { id: 'cf-in-1', store_id: 'store-1', ref_type: 'cash_flow', direction: 'in', amount: 300, currency: 'CUP', amount_cup: 300, payment_method: 'cash', payment_date: '2026-10-24T09:00:00Z', notes: 'DOC-CF-001 · fondo', paid_by: 'user-1', created_at: '2026-10-24T09:00:00Z' },
    { id: 'cf-out-1', store_id: 'store-1', ref_type: 'cash_flow', direction: 'out', amount: 50, currency: 'CUP', amount_cup: 50, payment_method: 'cash', payment_date: '2026-10-24T09:30:00Z', notes: 'DOC-CF-002 · gasto', paid_by: 'user-1', created_at: '2026-10-24T09:30:00Z' },
    { id: 'cf-out-2', store_id: 'store-1', ref_type: 'cash_flow', direction: 'out', amount: 10, currency: 'USD', amount_cup: 1000, payment_method: 'cash', payment_date: '2026-10-24T09:45:00Z', notes: 'DOC-CF-003 · gasto USD', paid_by: 'user-1', created_at: '2026-10-24T09:45:00Z' },
    // reembolsos de devoluciones
    { id: 'rf-1', store_id: 'store-1', ref_type: 'devolution', direction: 'refund', payment_method: 'cash', currency: 'CUP', amount: 120, amount_cup: 120, ref_id: 'dev-1', transaction_id: TX_CUP, payment_date: '2026-10-24T17:00:00Z', notes: 'Devolución DEV-1' },
  ],
  commission_payments: [
    { id: 'cp-1', store_id: 'store-1', payment_method: 'cash', currency: 'CUP', final_amount: 500, amount_cup: 500, exchange_rate: 1, paid_at: '2026-10-24T18:00:00Z', period_start: '2026-10-18T00:00:00Z', period_end: '2026-10-24T00:00:00Z', status: 'paid', worker: { id: W1, first_name: 'Luisa', last_name: 'Gomez', ci: '91091208771' } },
  ],
  received_services: [
    { id: 'svc-1', store_id: 'store-1', service_number: 'SR-0001', reference_doc: 'REF-SR-1', supplier: 'Proveedor A', total_amount: 400, paid_amount: 100, currency: 'CUP', payment_status: 'partial', status: 'active', created_at: '2026-10-24T08:00:00Z' },
  ],
  receipts: [
    { id: 'rcp-1', store_id: 'store-1', document_number: 'RCP-0001', reference_doc: 'REF-RCP-1', supplier: 'Proveedor B', total_cost: 600, paid_amount: 200, payment_status: 'partial', status: 'active', created_at: '2026-10-24T08:30:00Z' },
  ],
};

const RPC_REPORT = {
  totals: { commissions_total_cup: 0, balance_cup: 0 },
  sales: [{ payment_method: 'cash', currency: 'CUP', transaction_count: 2, total: 15500, total_cup: 15500 }],
  payments: [
    { payment_method: 'cash', currency: 'CUP', ref_type: 'service', total: 300 },
    { payment_method: 'cash', currency: 'CUP', ref_type: 'receipt', total: 200 },
    { payment_method: 'cash', currency: 'USD', ref_type: 'service', total: 10 },
  ],
  commissions: [],
  adjustments: [],
};

// ── Harness (patrón D4 ampliado — mismo que la captura) ──────────────────────
function applyFilters(table: string, rows: any[], filters: Array<[string, string, unknown]>): any[] {
  let out = rows;
  for (const [col, op, val] of filters) {
    if (col.startsWith('transactions.')) {
      // FK embebido (p. ej. transactions.store_id sobre transaction_items):
      // resolver vía la tabla padre por transaction_id.
      const sub = col.slice('transactions.'.length);
      const txById = new Map(DB.transactions.map((t) => [t.id, t]));
      out = out.filter((r) => {
        const tx = txById.get(r.transaction_id);
        if (!tx) return false;
        if (op === 'eq') return tx[sub] === val;
        if (op === 'gte') return String(tx[sub]) >= String(val);
        if (op === 'lte') return String(tx[sub]) <= String(val);
        if (op === 'neq') return tx[sub] !== val;
        return false;
      });
      continue;
    }
    if (op === 'eq') out = out.filter((r) => r[col] === val);
    else if (op === 'in') out = out.filter((r) => (val as unknown[]).includes(r[col]));
    else if (op === 'gte') out = out.filter((r) => String(r[col]) >= String(val));
    else if (op === 'lte') out = out.filter((r) => String(r[col]) <= String(val));
    else if (op === 'lt') out = out.filter((r) => String(r[col]) < String(val));
    else if (op === 'neq') out = out.filter((r) => r[col] !== val);
    else if (op === 'not') out = out.filter((r) => r[col] != null);
    else if (op === 'or') { /* atribución de comisiones — determinista en ambos lados */ }
  }
  void table;
  return out;
}

function makeChain(table: string) {
  const filters: Array<[string, string, unknown]> = [];
  let isSingle = false;
  let isMaybe = false;
  let orderApplied = false;
  let limitVal: number | null = null;
  const chain: any = {
    select() { return chain; },
    eq(col: string, val: unknown) { filters.push([col, 'eq', val]); return chain; },
    gte(col: string, val: unknown) { filters.push([col, 'gte', val]); return chain; },
    lte(col: string, val: unknown) { filters.push([col, 'lte', val]); return chain; },
    lt(col: string, val: unknown) { filters.push([col, 'lt', val]); return chain; },
    in(col: string, val: unknown) { filters.push([col, 'in', val]); return chain; },
    neq(col: string, val: unknown) { filters.push([col, 'neq', val]); return chain; },
    not(col: string, _op: string, val: unknown) { filters.push([col, 'not', val]); return chain; },
    or(_exp: string) { filters.push(['__or', 'or', 'ignored']); return chain; },
    order() { orderApplied = true; return chain; },
    limit(n: number) { limitVal = n; return chain; },
    single() { isSingle = true; return chain; },
    maybeSingle() { isMaybe = true; return chain; },
    insert(payload: any) {
      insertCount += 1;
      const row = Array.isArray(payload) ? payload[0] : payload;
      (chain as any).__insertedRow = { ...row, id: `gen-${insertCount}` };
      return chain;
    },
    then(resolve: (v: any) => void) {
      if ((chain as any).__insertedRow) {
        resolve({ data: (chain as any).__insertedRow, error: null });
        return;
      }
      let rows = applyFilters(table, DB[table] || [], filters);
      if (limitVal !== null) rows = rows.slice(0, limitVal);
      if (isSingle) { resolve({ data: rows[0] ?? null, error: null }); return; }
      if (isMaybe) { resolve({ data: rows[0] ?? null, error: null }); return; }
      resolve({ data: rows.length ? rows : null, error: null });
      void orderApplied;
    },
  };
  return chain;
}

function makeHarnessClient() {
  return {
    from: (table: string) => makeChain(table),
    rpc: async (fn: string, args: any) => {
      if (fn === 'get_cash_report') return { data: RPC_REPORT, error: null };
      if (fn === 'get_cash_currency_summary') return { data: { net: { CUP: 1000, USD: 20 } }, error: null };
      if (fn === 'register_cash_adjustment') {
        if (rpcMode === 'insufficient') return { data: null, error: { message: 'ERR_INSUFFICIENT_CURRENCY: saldo CUP insuficiente' } };
        if (rpcMode === 'missing') return { data: null, error: { message: 'function register_cash_adjustment does not exist (PGRST202)' } };
        return { data: { idempotent_replay: false, adjustment: { id: 'adj-rpc-1', direction: args.p_direction, amount: args.p_amount, payment_date: args.p_payment_date, note: args.p_note } }, error: null };
      }
      return { data: null, error: { message: `rpc ${fn} no simulado` } };
    },
  };
}

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => makeHarnessClient(),
}));
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => makeHarnessClient(),
}));

// ── Drive de las rutas post-refactor ─────────────────────────────────────────
function makeReq(url: string, method = 'GET', body?: unknown, headers?: Record<string, string>): any {
  return { method, headers: new Map(), url, json: async () => body };
}

const BASE = 'http://localhost:3000';
const RANGE = 'start_date=2026-10-24T00:00:00Z&end_date=2026-10-24T23:59:59Z';
const FIXTURES = resolve(__dirname, '..', 'fixtures', 'f7-finanzas-baseline');

const captured: Array<{ name: string; res: Response }> = [];

async function collect(name: string, res: Response) {
  captured.push({ name, res });
}

async function driveAll() {
  // 1) Reporte principal
  const { GET: MAIN_GET } = await import('@/app/api/cash-report/route');
  await collect('main-report', await MAIN_GET(makeReq(`${BASE}/api/cash-report?${RANGE}`)));

  // 2-4) details (3 ramas)
  const { GET: DETAILS_GET } = await import('@/app/api/cash-report/details/route');
  await collect('details-sale-cash-cup', await DETAILS_GET(makeReq(`${BASE}/api/cash-report/details?type=sale&method=cash&currency=CUP&${RANGE}`)));
  await collect('details-payments-cash-cup', await DETAILS_GET(makeReq(`${BASE}/api/cash-report/details?type=payment&method=cash&currency=CUP&${RANGE}`)));
  await collect('details-commission-cash-cup', await DETAILS_GET(makeReq(`${BASE}/api/cash-report/details?type=payment&method=cash&currency=CUP&ref_type=commission&${RANGE}`)));

  // 5) items-summary
  const { GET: ITEMS_GET } = await import('@/app/api/cash-report/items-summary/route');
  await collect('items-summary', await ITEMS_GET(makeReq(`${BASE}/api/cash-report/items-summary?${RANGE}`)));

  // 6) payment-totals
  const { GET: TOTALS_GET } = await import('@/app/api/cash-report/payment-totals/route');
  await collect('payment-totals', await TOTALS_GET(makeReq(`${BASE}/api/cash-report/payment-totals?${RANGE}`)));

  // 7) commissions-summary
  const { GET: COMM_GET } = await import('@/app/api/cash-report/commissions-summary/route');
  await collect('commissions-summary', await COMM_GET(makeReq(`${BASE}/api/cash-report/commissions-summary?${RANGE}`)));

  // 8-12) adjustments (GET + 4 POST)
  const { GET: ADJ_GET, POST: ADJ_POST } = await import('@/app/api/cash-report/adjustments/route');
  await collect('adjustments-list', await ADJ_GET(makeReq(`${BASE}/api/cash-report/adjustments?start_date=2026-10-24&end_date=2026-10-24`)));

  const POST_BODY = { amount: 200, direction: 'in', note: 'ajuste captura', payment_date: '2026-10-24', idempotency_key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
  await collect('adjustments-post-disabled', await ADJ_POST(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY)));

  FEATURE_FLAGS.cashReportExtraordinaryAdjustment = true;
  await collect('adjustments-post-ok', await ADJ_POST(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY)));
  rpcMode = 'insufficient';
  await collect('adjustments-post-insufficient', await ADJ_POST(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY)));
  rpcMode = 'missing';
  await collect('adjustments-post-legacy-fallback', await ADJ_POST(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY)));
}

describe('F7 · PARIDAD FINANCIERA antes/después del refactor a la puerta Finanzas', () => {
  beforeEach(() => {
    rpcMode = 'ok';
    insertCount = 0;
  });

  afterEach(() => {
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = false;
    rpcMode = 'ok';
  });

  it('las 12 respuestas reproducen BYTE A BYTE las capturadas con el código pre-refactor', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    captured.length = 0;
    await driveAll();

    expect(captured).toHaveLength(12);
    for (const { name, res } of captured) {
      const expected = JSON.parse(readFileSync(resolve(FIXTURES, `${name}.json`), 'utf-8'));
      const actual = { status: res.status, body: await res.clone().json() };
      // Paridad EXACTA: mismo status y mismo cuerpo (semántica JSON).
      expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
      void name;
    }
  });

  it('saneo del fixture dorado: cifras contables clave presentes (red de seguridad de la paridad)', async () => {
    const main = JSON.parse(readFileSync(resolve(FIXTURES, 'main-report.json'), 'utf-8'));
    const b = main.body;
    // cash_balance_cup = apertura 1000 + billetes CUP 16500 + adj in 200 + caja in 300
    //                    − comisión 500 − servicio 300 − recibo 200 − adj out 100
    //                    − caja out 50 − reembolso 120 = 16 730 (identidad verificada)
    expect(b.cash_balance_cup).toBe(16730);
    expect(b.sales_split.CUP).toEqual({ cash: 16500, transfer: 500, zelle: 0, mixedUnsplit: 0, total: 17000 });
    expect(b.sales_split.USD).toEqual({ cash: 5, transfer: 40, zelle: 0, mixedUnsplit: 0, total: 45 });
    expect(b.sales_bills_split).toEqual({ CUP: 16500, USD: 13 });
    expect(b.opening_balance).toEqual({ CUP: 1000, USD: 20 });
    expect(b.totals.commissions_total_cup).toBe(500);
    expect(b.sales_by_user[0].total_cup).toBe(62000);
    expect(b.sales_rows).toHaveLength(4);
    // La venta REVERTIDA nunca entra en el universo del split.
    expect(JSON.stringify(b.sales_rows)).not.toContain('99999');
  });
});
