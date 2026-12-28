/**
 * f8-comisiones-pagos-parity.test.ts — PARIDAD FIN-014 (BYTE A BYTE)
 * (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002, lote 2)
 * ============================================================================
 * Demuestra que la puerta `src/server/comisiones` (pagos) reproduce EXACTAMENTE
 * las respuestas HTTP de la implementación anterior de
 *   GET/POST   /api/commissions/payments
 *   GET/PATCH  /api/commissions/payments/[id]
 * incluida la invocación del RPC `pay_commission` (mismos argumentos, mismo
 * cliente de sesión, mismo mapeo de errores y el fallback histórico).
 *
 * Método (mismo que F7):
 *  1. CAPTURA: con F8_CAPTURE=1 F8_TARGET=old se ejecutan las rutas ORIGINALES
 *     (extraídas del commit de fusión a46bbad5c a src/__f8_old__/) contra un
 *     harness determinista (BD en memoria con visibilidad tipo RLS, reloj fijo,
 *     motor de comisión y calendario de negocio fijos) y se escribe el fixture
 *     dorado `fixtures/f8-comisiones-pagos-golden.json`.
 *  2. VERIFICACIÓN: por defecto se ejecutan las rutas NUEVAS con el MISMO
 *     harness y cada respuesta debe serializarse idéntica (status + cuerpo +
 *     argumentos del RPC) a la capturada.
 * Los escenarios cuyo comportamiento cambia A PROPÓSITO (membresía explícita
 * en servidor → 403 donde antes respondía RLS) NO están en el fixture dorado:
 * los cubre f8-comisiones-pagos-security.test.ts.
 */
// La implementación (antigua y nueva) calcula el fin de periodo exclusivo con
// Date local (new Date(y, m, d) → ISO): depende de la zona horaria del proceso.
// El fixture dorado se captura y verifica SIEMPRE en UTC (zona del servidor de
// producción) para que la paridad sea reproducible en cualquier runner.
// (P2 Codex #1918) El cambio de zona horaria es SOLO para este fixture: se
// restaura el valor original al terminar para que no se filtre a otros
// archivos que corran después en el mismo worker de Vitest.
const PREV_TZ = process.env.TZ;
process.env.TZ = 'UTC';
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const NOW = '2026-12-28T15:30:00.000Z';
const TARGET = process.env.F8_TARGET === 'old' ? 'old' : 'new';
const CAPTURE = process.env.F8_CAPTURE === '1';
const GOLDEN = path.join(process.cwd(), 'src', '__tests__', 'server', 'fixtures', 'f8-comisiones-pagos-golden.json');

// ── Identidades ──────────────────────────────────────────────────────────────
const A = '11111111-1111-4111-8111-000000000001';
const B = '22222222-2222-4222-8222-000000000002';
const U = {
  admin: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
  manager: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002',
  encargado: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
  clerk: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004',
  noStore: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005',
};
const sess = (id: string, role: string, memberships: any[], active_store_id: string | null = A) => ({ user: { id, role, memberships } });
const SESSIONS: Record<string, any> = {
  admin: sess(U.admin, 'admin', []),
  manager: sess(U.manager, 'manager', [{ store_id: A, role: 'manager', status: 'active' }]),
  encargado: sess(U.encargado, 'encargado', [{ store_id: A, role: 'encargado', status: 'active' }]),
  clerk: sess(U.clerk, 'clerk', [{ store_id: A, role: 'clerk', status: 'active' }]),
  noStore: sess(U.noStore, 'manager', [{ store_id: A, role: 'manager', status: 'active' }], null),
};

let activeSession: any = SESSIONS.manager;
vi.mock('@/lib/auth-middleware', () => ({ withAuth: (fn: any) => (req: any) => fn(req, activeSession) }));
vi.mock('@/lib/with-security', () => ({ withSecurity: (fn: any) => fn }));
vi.mock('@/lib/supabase-session', () => ({ getSupabaseForSession: () => makeClient(activeSession) }));
vi.mock('@/lib/commission-engine', () => ({
  selectApplicableRule: (rules: any[]) => rules?.[0] ?? null,
  calculateCommission: (_w: string, sales: any, rule: any) => ({
    commission_suggested: Math.round(sales.total * 0.05 * 100) / 100,
    rule_applied_id: rule?.id ?? null,
    calculation_explanation: 'motor-5%',
  }),
}));
vi.mock('@/lib/cash-report/period-attribution', () => ({
  todayBusinessDay: () => '2026-12-28',
  businessDayOf: (iso: string) => iso.slice(0, 10),
  instantForBusinessDay: (day: string) => `${day}T15:00:00.000Z`,
}));

// ── Harness: BD en memoria con visibilidad tipo RLS ──────────────────────────
type Row = Record<string, any>;
let DB: Record<string, Row[]>;
let RPC: { data?: any; error?: any } | null;
let FAIL: { table: string; op: string; code: string; message: string } | null;
let rpcCalls: any[];
let seq = 0;

function baseDB(): Record<string, Row[]> {
  return {
    profiles: [
      { id: U.admin, active_store_id: A },
      { id: U.manager, active_store_id: A },
      { id: U.encargado, active_store_id: A },
      { id: U.clerk, active_store_id: A },
      { id: U.noStore, active_store_id: null },
    ],
    workers: [
      { id: 'w1', store_id: A, first_name: 'Ana', last_name: 'Pérez', ci: '001' },
      { id: 'w2', store_id: B, first_name: 'Bo', last_name: 'López', ci: '002' },
    ],
    commission_rules: [{ id: 'r1', store_id: A, worker_id: null, type: 'percentage_sales', value_percent: 5, priority: 1, valid_from: '2026-01-01', valid_to: null }],
    sales_transactions: [
      { id: 's1', store_id: A, worker_id: 'w1', sale_date: '2026-12-15', payment_cash: 1000, payment_transfer: 500, amount_total: 1500 },
      { id: 's2', store_id: A, worker_id: 'w1', sale_date: '2026-12-20', payment_cash: 200, payment_transfer: 0, amount_total: 200 },
    ],
    commission_payments: [
      { id: 'p1', store_id: A, worker_id: 'w1', period_start: '2026-12-01', period_end: '2026-12-15', calculated_amount: 50, final_amount: 50, status: 'approved', currency: 'CUP', exchange_rate: 1, created_at: '2026-12-15T10:00:00.000Z', updated_at: '2026-12-15T10:00:00.000Z' },
      { id: 'p2', store_id: A, worker_id: 'w1', period_start: '2026-12-16', period_end: '2026-12-20', calculated_amount: 10, final_amount: 10, status: 'draft', currency: 'CUP', exchange_rate: 1, created_at: '2026-12-20T10:00:00.000Z', updated_at: '2026-12-20T10:00:00.000Z' },
      { id: 'p3', store_id: A, worker_id: 'w1', period_start: '2026-11-01', period_end: '2026-11-15', calculated_amount: 80, final_amount: 80, status: 'paid', paid_at: '2026-12-20T14:00:00.000Z', currency: 'CUP', exchange_rate: 1, created_at: '2026-11-15T10:00:00.000Z', updated_at: '2026-12-20T14:00:00.000Z' },
      { id: 'p4', store_id: A, worker_id: 'w1', period_start: '2026-10-01', period_end: '2026-10-15', calculated_amount: 30, final_amount: 30, status: 'cancelled', currency: 'CUP', exchange_rate: 1, created_at: '2026-10-15T10:00:00.000Z', updated_at: '2026-10-16T10:00:00.000Z' },
      { id: 'pB', store_id: B, worker_id: 'w2', period_start: '2026-12-01', period_end: '2026-12-15', calculated_amount: 99, final_amount: 99, status: 'approved', currency: 'CUP', exchange_rate: 1, created_at: '2026-12-15T10:00:00.000Z', updated_at: '2026-12-15T10:00:00.000Z' },
    ],
  };
}

function canSee(session: any, storeId: string) {
  const u = session.user;
  if (u.role === 'admin' || u.role === 'superadmin') return true;
  return (u.memberships || []).some((m: any) => m.store_id === storeId && m.status === 'active');
}

function makeClient(session: any) {
  return {
    from(table: string) {
      const filters: Array<[string, string, any]> = [];
      let pending: { op: 'insert' | 'update'; vals: any } | null = null;
      let lastWritten: any = null;
      let lastError: any = null;
      let executed = false;
      const fail = (op: string) => {
        if (FAIL && FAIL.table === table && FAIL.op === op) { lastError = { code: FAIL.code, message: FAIL.message }; return true; }
        return false;
      };
      const visible = (r: Row) => {
        const sid = r.store_id ?? (table === 'profiles' ? null : null);
        if (sid == null) return true;
        return canSee(session, sid);
      };
      const matches = (r: Row) => {
        for (const [col, o, val] of filters) {
          if (o === 'eq' && r[col] !== val) return false;
          if (o === 'neq' && r[col] === val) return false;
          if (o === 'gte' && !(String(r[col]) >= String(val))) return false;
          if (o === 'lte' && !(String(r[col]) <= String(val))) return false;
          if (o === 'lt' && !(String(r[col]) < String(val))) return false;
          if (o === 'in' && !(val as any[]).includes(r[col])) return false;
          if (o === 'or') {
            const ok = (val as string).split(',').some((clause: string) => {
              const m = /^(\w+)\.(eq|is|gte|lte)\.?(.*)$/.exec(clause.trim());
              if (!m) return false;
              const [, c, cop, cv] = m;
              if (cop === 'is') return cv === 'null' ? r[c] == null : r[c] != null;
              if (cop === 'eq') return r[c] === cv;
              if (cop === 'gte') return String(r[c]) >= cv;
              return String(r[c]) <= cv;
            });
            if (!ok) return false;
          }
        }
        return true;
      };
      const rows = () => DB[table].filter((r) => visible(r) && matches(r));
      const run = () => {
        if (executed || !pending) return;
        executed = true;
        if (fail('write')) return;
        if (pending.op === 'insert') {
          const row = { id: `gen-${++seq}`, ...pending.vals };
          DB[table].push(row);
          lastWritten = [row];
        } else {
          lastWritten = rows().map((r) => { Object.assign(r, pending!.vals); return { ...r }; });
        }
      };
      const result = () => {
        if (pending) run();
        else fail('read');
        return lastError ? { data: null, error: lastError } : { data: lastWritten ?? rows(), error: null };
      };
      const chain: any = {
        select() { return chain; },
        insert(vals: any) { pending = { op: 'insert', vals }; return chain; },
        update(vals: any) { pending = { op: 'update', vals }; return chain; },
        eq(c: string, v: any) { filters.push([c, 'eq', v]); return chain; },
        neq(c: string, v: any) { filters.push([c, 'neq', v]); return chain; },
        gte(c: string, v: any) { filters.push([c, 'gte', v]); return chain; },
        lte(c: string, v: any) { filters.push([c, 'lte', v]); return chain; },
        lt(c: string, v: any) { filters.push([c, 'lt', v]); return chain; },
        or(expr: string) { filters.push(['_', 'or', expr]); return chain; },
        order() { return chain; },
        limit() { return chain; },
        single() {
          const r = result();
          if (r.error) return Promise.resolve({ data: null, error: r.error });
          const first = Array.isArray(r.data) ? r.data[0] : r.data;
          return Promise.resolve(first ? { data: first, error: null } : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } });
        },
        then(res: any, rej: any) { return Promise.resolve(result()).then(res, rej); },
      };
      return chain;
    },
    rpc(name: string, args: any) {
      rpcCalls.push({ name, args });
      if (RPC?.error) return Promise.resolve({ data: null, error: RPC.error });
      return Promise.resolve({ data: RPC?.data ?? null, error: null });
    },
  };
}

// ── Escenarios ───────────────────────────────────────────────────────────────
type Scenario = {
  name: string; who: string; method: 'GET' | 'POST' | 'PATCH'; url: string; body?: unknown;
  db?: (db: Record<string, Row[]>) => void; rpc?: { data?: any; error?: any }; fail?: typeof FAIL;
};
const PAY = { p_payment_id: 'p1', p_payment_method: 'cash', p_reference: null, p_currency: 'CUP', p_exchange_rate: 1, p_paid_at: NOW, p_user_id: U.manager };
const create = (over: Record<string, unknown> = {}) => ({
  store_id: A, worker_id: 'w1', period_start: '2026-12-21', period_end: '2026-12-27',
  calculated_amount: 1, final_amount: 1, ...over,
});
const paid = (over: Record<string, unknown> = {}) => ({ id: 'p1', status: 'paid', ...over });

const SCENARIOS: Scenario[] = [
  // ── GET listado ──
  { name: 'list.ok', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}` },
  { name: 'list.filtros', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}&worker_id=w1&status=paid&limit=1` },
  { name: 'list.limit-tope', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}&limit=999` },
  { name: 'list.limit-invalido', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}&limit=abc` },
  { name: 'list.sin-store_id', who: 'manager', method: 'GET', url: '/api/commissions/payments' },
  { name: 'list.store_id-no-uuid', who: 'manager', method: 'GET', url: '/api/commissions/payments?store_id=me' },
  { name: 'list.otra-tienda-admin', who: 'admin', method: 'GET', url: `/api/commissions/payments?store_id=${B}` },
  { name: 'list.error-bd', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}`, fail: { table: 'commission_payments', op: 'read', code: 'XX000', message: 'boom' } as any },
  { name: 'list.sin-filas', who: 'manager', method: 'GET', url: `/api/commissions/payments?store_id=${A}&status=approved&worker_id=w2` },

  // ── POST alta de pago ──
  { name: 'create.ok-recalculo-servidor', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ period_start: '2026-12-15', period_end: '2026-12-20', calculated_amount: 1, final_amount: 85 }) },
  { name: 'create.cliente-miente-importe', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ period_start: '2026-12-15', period_end: '2026-12-20', calculated_amount: 999, final_amount: 999 }) },
  { name: 'create.final-distinto-sin-reason', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ final_amount: 5 }) },
  { name: 'create.final-distinto-con-reason', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ final_amount: 5, manual_adjustment_reason: 'Ajuste autorizado' }) },
  { name: 'create.modo-manual-respeta-cliente', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ calculated_amount: 777, final_amount: 777, calculated_breakdown: { calculation_mode: 'manual', calculation_explanation: 'manual', product_breakdown: [{ rule_type: 'manual' }] } }) },
  { name: 'create.reglas-avanzadas-respeta-cliente', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ calculated_amount: 1900, final_amount: 1900, calculated_breakdown: { calculation_explanation: 'avanzado', product_breakdown: [{ rule_type: 'percentage_sales' }], excluded_sales_total: 3 } }) },
  { name: 'create.sin-reglas', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create(), db: (d) => { d.commission_rules = []; } },
  { name: 'create.campos-requeridos', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: { store_id: A } },
  { name: 'create.rol-clerk', who: 'clerk', method: 'POST', url: '/api/commissions/payments', body: create() },
  { name: 'create.trabajador-inexistente', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ worker_id: 'w404' }) },
  { name: 'create.trabajador-otra-tienda', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ worker_id: 'w2' }) },
  { name: 'create.periodo-invertido', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ period_start: '2026-12-27', period_end: '2026-12-21' }) },
  { name: 'create.error-ventas', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create(), fail: { table: 'sales_transactions', op: 'write', code: 'XX000', message: 'ventas caídas' } as any },
  { name: 'create.duplicado-23505', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create(), fail: { table: 'commission_payments', op: 'write', code: '23505', message: 'duplicate key' } as any },
  { name: 'create.error-insert', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create(), fail: { table: 'commission_payments', op: 'write', code: 'XX001', message: 'insert fail' } as any },
  { name: 'create.status-custom', who: 'manager', method: 'POST', url: '/api/commissions/payments', body: create({ status: 'approved' }) },

  // ── GET por id ──
  { name: 'get.ok', who: 'manager', method: 'GET', url: '/api/commissions/payments/p1' },
  { name: 'get.pago-otra-tienda', who: 'manager', method: 'GET', url: '/api/commissions/payments/pB' },
  { name: 'get.inexistente', who: 'manager', method: 'GET', url: '/api/commissions/payments/nope' },
  { name: 'get.sin-tienda-activa', who: 'noStore', method: 'GET', url: '/api/commissions/payments/p1' },
  { name: 'get.admin-otra-tienda', who: 'admin', method: 'GET', url: '/api/commissions/payments/pB' },

  // ── PATCH pay (RPC pay_commission — FIN-014) ──
  { name: 'pay.ok-aprobado', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { data: paid({ payment_method: 'cash', paid_by: U.manager }) } },
  { name: 'pay.ok-con-fecha-y-referencia', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'transfer', payment_reference: 'TR-1', payment_date: '2026-12-21', currency: 'USD', exchange_rate: 24.5 }, rpc: { data: paid() } },
  { name: 'pay.desde-draft', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'pay', payment_method: 'cash' }, rpc: { data: paid() } },
  { name: 'pay.encargado', who: 'encargado', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { data: paid() } },
  { name: 'pay.ya-pagado', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p3', body: { action: 'pay', payment_method: 'cash' } },
  { name: 'pay.estado-cancelado', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p4', body: { action: 'pay', payment_method: 'cash' } },
  { name: 'pay.sin-method', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay' } },
  { name: 'pay.fecha-futura', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', payment_date: '2026-12-29' } },
  { name: 'pay.fecha-anterior-ultimo-pago', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', payment_date: '2026-12-19' } },
  { name: 'pay.fecha-igual-ultimo-pago', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', payment_date: '2026-12-20' }, rpc: { data: paid() } },
  { name: 'pay.error-consulta-ultimo-pago', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, fail: { table: 'commission_payments', op: 'read', code: 'XX004', message: 'lastPaid fail' } as any },
  { name: 'pay.422-saldo-insuficiente', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'ERR_INSUFFICIENT_CURRENCY: caja CUP', code: 'P0001' } } },
  { name: 'pay.409-estado-concurrente', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'ERR_COMMISSION_STATE_CHANGED', code: 'P0001' } } },
  { name: 'pay.400-estado-invalido-rpc', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'ERR_INVALID_COMMISSION_STATUS', code: 'P0001' } } },
  { name: 'pay.403-rol-rpc', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'ERR_FORBIDDEN_ROLE', code: 'P0001' } } },
  { name: 'pay.fallback-rpc-ausente', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', payment_date: '2026-12-21' }, rpc: { error: { message: 'function public.pay_commission does not exist', code: 'PGRST202' } } },
  { name: 'pay.rpc-ausente-mensaje-real', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'Could not find the function public.pay_commission(p_payment_id, ...) in the schema cache', code: 'PGRST202' } } },
  { name: 'pay.fallback-error-update', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'PGRST202', code: 'PGRST202' } }, fail: { table: 'commission_payments', op: 'write', code: 'XX002', message: 'upd fail' } as any },
  { name: 'pay.rpc-error-generico', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { error: { message: 'ERROR: algo', code: 'XX001' } } },
  { name: 'pay.idempotente-replay', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { data: { idempotent_replay: true, message: 'Ya estaba pagada', payment: paid() } } },
  { name: 'pay.rpc-sin-payment', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' }, rpc: { data: { ok: true } } },
  { name: 'pay.rol-clerk', who: 'clerk', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash' } },

  // ── PATCH approve / cancel ──
  { name: 'approve.ok', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'approve' } },
  { name: 'approve.no-draft', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'approve' } },
  { name: 'approve.encargado', who: 'encargado', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'approve' } },
  { name: 'approve.inexistente', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/nope', body: { action: 'approve' } },
  { name: 'approve.otra-tienda', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/pB', body: { action: 'approve' } },
  { name: 'approve.error-update', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'approve' }, fail: { table: 'commission_payments', op: 'write', code: 'XX003', message: 'upd fail' } as any },
  { name: 'cancel.ok', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'cancel' } },
  { name: 'cancel.ya-pagado', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p3', body: { action: 'cancel' } },
  { name: 'cancel.sin-tienda-activa', who: 'noStore', method: 'PATCH', url: '/api/commissions/payments/p2', body: { action: 'cancel' } },

  // ── PATCH validación ──
  { name: 'patch.body-invalido', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'delete' } },
  { name: 'patch.payment_date-invalido', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', payment_date: '21/12/2026' } },
  { name: 'patch.exchange_rate-negativo', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'cash', exchange_rate: -1 } },
  { name: 'patch.defaults-currency-rate', who: 'manager', method: 'PATCH', url: '/api/commissions/payments/p1', body: { action: 'pay', payment_method: 'zelle' }, rpc: { data: paid() } },
];

async function runScenario(s: Scenario) {
  DB = baseDB();
  if (s.db) s.db(DB);
  RPC = s.rpc ?? null;
  FAIL = s.fail ?? null;
  rpcCalls = [];
  seq = 0;
  activeSession = SESSIONS[s.who];
  const { NextRequest } = await import('next/server');
  const req = new NextRequest(`http://x${s.url}`, {
    method: s.method,
    body: s.body === undefined ? undefined : JSON.stringify(s.body),
    headers: { 'content-type': 'application/json' },
  });
  const listMod = await import(TARGET === 'old' ? '@/__f8_old__/payments/route' : '@/app/api/commissions/payments/route');
  const oneMod = await import(TARGET === 'old' ? '@/__f8_old__/payments/[id]/route' : '@/app/api/commissions/payments/[id]/route');
  const mod = /\/payments\/[^/]+$/.test(s.url) ? oneMod : listMod;
  const handler = (mod as any)[s.method];
  const res: Response = await handler(req);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), rpc: rpcCalls };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  vi.useRealTimers();
  if (PREV_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = PREV_TZ;
});

describe(`F8 lote 2 — paridad FIN-014 de pagos (target=${TARGET})`, () => {
  it(`reproduce ${SCENARIOS.length} escenarios de la implementación histórica`, async () => {
    const captured: Record<string, unknown> = {};
    for (const s of SCENARIOS) captured[s.name] = await runScenario(s);
    if (CAPTURE) {
      fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
      fs.writeFileSync(GOLDEN, JSON.stringify({ capturedFrom: 'a46bbad5c (rutas originales pre-F8 lote 2)', fixedNow: NOW, scenarios: captured }, null, 2) + '\n');
      return;
    }
    expect(fs.existsSync(GOLDEN)).toBe(true);
    const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf-8')) as { scenarios: Record<string, unknown> };
    expect(Object.keys(golden.scenarios).sort()).toEqual(SCENARIOS.map((s) => s.name).sort());
    const mismatches = SCENARIOS.map((s) => s.name).filter((n) => JSON.stringify(golden.scenarios[n]) !== JSON.stringify(captured[n]));
    expect(mismatches, `escenarios divergentes: ${mismatches.join(', ')}`).toEqual([]);
    // Evidencia directa de FIN-014: el RPC se invoca con los mismos argumentos.
    const pay = golden.scenarios['pay.ok-aprobado'] as any;
    expect(pay.rpc).toEqual([{ name: 'pay_commission', args: PAY }]);
    expect(pay.status).toBe(200);
  });
});
