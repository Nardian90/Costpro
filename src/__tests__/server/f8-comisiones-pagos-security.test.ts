/**
 * f8-comisiones-pagos-security.test.ts — AUTORIZACIÓN Y AISLAMIENTO
 * (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002, lote 2)
 * ============================================================================
 * Pruebas adversariales de la puerta de pagos (`src/server/comisiones`) a través
 * de los adaptadores HTTP REALES. Cubre los casos que el fixture dorado de
 * paridad NO incluye porque su respuesta cambia A PROPÓSITO con la
 * verificación explícita de membresía en servidor (antes: RLS respondía con una
 * lista vacía o un 404/500 crudo):
 *  - usuario sin membresía de la tienda objetivo → 403, sin ejecutar consultas;
 *  - rol insuficiente (clerk no crea/aprueba/paga; encargado no aprueba);
 *  - tienda A → pago de tienda B → 404 (no revela existencia);
 *  - store_id / id manipulados e inexistentes → 400 / 403 / 404;
 *  - payloads inválidos → 400;
 *  - errores de Supabase/RPC → 422 / 409 / 500 fail-closed;
 *  - reintentos y duplicación: replay idempotente del RPC y 23505 → 409;
 *  - cliente admin AUSENTE: la puerta jamás lo invoca (sesión + RLS).
 * La ausencia de sesión (401) la aporta withAuth y la verifica la spec E2E
 * `auth.spec.ts`; aquí se comprueba el invariante estático de los adaptadores.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

const A = '11111111-1111-4111-8111-000000000001';
const B = '22222222-2222-4222-8222-000000000002';
const U = {
  manager: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002',
  encargado: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
  clerk: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004',
  outsider: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000006',
  admin: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000007',
};
const sess = (id: string, role: string, memberships: any[], active_store_id: string | null = A) => ({ user: { id, role, memberships, active_store_id } });
const S = {
  manager: sess(U.manager, 'manager', [{ store_id: A, role: 'manager', status: 'active' }]),
  encargado: sess(U.encargado, 'encargado', [{ store_id: A, role: 'encargado', status: 'active' }]),
  clerk: sess(U.clerk, 'clerk', [{ store_id: A, role: 'clerk', status: 'active' }]),
  /** Manager global con tienda activa A pero SIN membresía en A (membresía solo en B). */
  outsider: sess(U.outsider, 'manager', [{ store_id: B, role: 'manager', status: 'active' }]),
  admin: sess(U.admin, 'admin', []),
};

let activeSession: any = S.manager;
vi.mock('@/lib/auth-middleware', () => ({ withAuth: (fn: any) => (req: any) => fn(req, activeSession) }));
vi.mock('@/lib/with-security', () => ({ withSecurity: (fn: any) => fn }));
const adminSpy = vi.fn(() => null);
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminSafe: () => adminSpy(), getSupabaseAdminClient: () => adminSpy() }));
vi.mock('@/lib/commission-engine', () => ({
  selectApplicableRule: (rules: any[]) => rules?.[0] ?? null,
  calculateCommission: (_w: string, sales: any, rule: any) => ({ commission_suggested: Math.round(sales.total * 0.05 * 100) / 100, rule_applied_id: rule?.id ?? null, calculation_explanation: 'motor' }),
}));
vi.mock('@/lib/cash-report/period-attribution', () => ({
  todayBusinessDay: () => '2026-12-28',
  businessDayOf: (iso: string) => iso.slice(0, 10),
  instantForBusinessDay: (day: string) => `${day}T15:00:00.000Z`,
}));

type Row = Record<string, any>;
let DB: Record<string, Row[]>;
let RPC: { data?: any; error?: any } | null;
let queries: string[];
let rpcCalls: any[];
let FORCE_DUP = false;

function reset() {
  queries = []; rpcCalls = []; RPC = null; FORCE_DUP = false;
  DB = {
    profiles: [{ id: U.manager, active_store_id: A }, { id: U.encargado, active_store_id: A }, { id: U.clerk, active_store_id: A }, { id: U.outsider, active_store_id: A }, { id: U.admin, active_store_id: A }],
    workers: [{ id: 'w1', store_id: A }, { id: 'w2', store_id: B }],
    commission_rules: [{ id: 'r1', store_id: A }],
    sales_transactions: [{ id: 's1', store_id: A, worker_id: 'w1', sale_date: '2026-12-15', payment_cash: 1000, payment_transfer: 0, amount_total: 1000 }],
    commission_payments: [
      { id: 'p1', store_id: A, worker_id: 'w1', status: 'approved', final_amount: 50, calculated_amount: 50 },
      { id: 'p2', store_id: A, worker_id: 'w1', status: 'draft', final_amount: 10, calculated_amount: 10 },
      { id: 'pB', store_id: B, worker_id: 'w2', status: 'approved', final_amount: 9, calculated_amount: 9 },
    ],
  };
}
const canSee = (s: any, storeId: string) => s.user.role === 'admin' || s.user.role === 'superadmin' || (s.user.memberships || []).some((m: any) => m.store_id === storeId && m.status === 'active');

function makeClient(session: any) {
  return {
    from(table: string) {
      const f: Array<[string, string, any]> = [];
      let pending: { op: 'insert' | 'update'; vals: any } | null = null;
      let last: any = null; let lastErr: any = null; let done = false;
      const rows = () => DB[table].filter((r) => (r.store_id == null || canSee(session, r.store_id)) && f.every(([c, o, v]) => (o === 'eq' ? r[c] === v : o === 'neq' ? r[c] !== v : o === 'gte' ? String(r[c]) >= String(v) : o === 'lt' ? String(r[c]) < String(v) : o === 'lte' ? String(r[c]) <= String(v) : o === 'or' ? true : true)));
      const run = () => {
        if (done || !pending) return; done = true;
        if (pending.op === 'insert') { const row = { id: `gen-${Date.now()}`, ...pending.vals }; DB[table].push(row); last = [row]; if (FORCE_DUP) { lastErr = { code: '23505', message: 'duplicate key' }; DB[table].pop(); } }
        else last = rows().map((r) => ({ ...r, ...pending!.vals }));
      };
      const res = () => { if (pending) run(); return lastErr ? { data: null, error: lastErr } : { data: last ?? rows(), error: null }; };
      queries.push(`from:${table}`);
      const c: any = {
        select: () => c, insert: (v: any) => { pending = { op: 'insert', vals: v }; return c; }, update: (v: any) => { pending = { op: 'update', vals: v }; return c; },
        eq: (k: string, v: any) => { f.push([k, 'eq', v]); return c; }, neq: (k: string, v: any) => { f.push([k, 'neq', v]); return c; },
        gte: (k: string, v: any) => { f.push([k, 'gte', v]); return c; }, lt: (k: string, v: any) => { f.push([k, 'lt', v]); return c; }, lte: (k: string, v: any) => { f.push([k, 'lte', v]); return c; },
        or: () => c, order: () => c, limit: () => c,
        single: () => { const r = res(); const first = Array.isArray(r.data) ? r.data[0] : r.data; return Promise.resolve(r.error || !first ? { data: null, error: r.error ?? { message: 'no rows' } } : { data: first, error: null }); },
        then: (ok: any, ko: any) => Promise.resolve(res()).then(ok, ko),
      };
      return c;
    },
    rpc(name: string, args: any) { rpcCalls.push({ name, args }); return Promise.resolve(RPC?.error ? { data: null, error: RPC.error } : { data: RPC?.data ?? null, error: null }); },
  };
}
vi.mock('@/lib/supabase-session', () => ({ getSupabaseForSession: (s: any) => makeClient(s) }));

type Handler = (req: NextRequest) => Promise<Response>;
const req = (method: string, url: string, body?: unknown) => new NextRequest(`http://x${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const json = async (res: Response) => ({ status: res.status, body: await res.json() });
async function routes() {
  const list = await import('@/app/api/commissions/payments/route');
  const one = await import('@/app/api/commissions/payments/[id]/route');
  return { GET: list.GET as Handler, POST: list.POST as Handler, GET_ONE: one.GET as Handler, PATCH: one.PATCH as Handler };
}
const createBody = (over: Record<string, unknown> = {}) => ({ store_id: A, worker_id: 'w1', period_start: '2026-12-01', period_end: '2026-12-31', calculated_amount: 50, final_amount: 50, ...over });

beforeEach(() => { reset(); adminSpy.mockClear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('F8 lote 2 — listado de pagos', () => {
  it('usuario SIN membresía de la tienda → 403 sin ejecutar ninguna consulta (antes: 200 con lista vacía por RLS)', async () => {
    activeSession = S.outsider;
    const r = await json(await (await routes()).GET(req('GET', `/api/commissions/payments?store_id=${A}`)));
    expect(r).toEqual({ status: 403, body: { error: 'No tienes acceso a esta tienda' } });
    expect(queries).toEqual([]);
  });
  it('clerk miembro SÍ puede listar los pagos de su tienda (lectura por membresía)', async () => {
    activeSession = S.clerk;
    const r = await json(await (await routes()).GET(req('GET', `/api/commissions/payments?store_id=${A}`)));
    expect(r.status).toBe(200);
    expect(r.body.payments.map((p: any) => p.id).sort()).toEqual(['p1', 'p2']);
  });
  it('store_id manipulado: ausente o no-UUID → 400; UUID de tienda ajena → 403', async () => {
    activeSession = S.manager;
    const R = await routes();
    expect((await json(await R.GET(req('GET', '/api/commissions/payments')))).body).toEqual({ error: 'store_id es requerido' });
    expect((await json(await R.GET(req('GET', '/api/commissions/payments?store_id=me')))).body).toEqual({ error: 'store_id inválido' });
    expect((await json(await R.GET(req('GET', `/api/commissions/payments?store_id=${B}`)))).status).toBe(403);
  });
});

describe('F8 lote 2 — alta de pago', () => {
  it('clerk miembro → 403 (no crea); manager sin membresía en la tienda → 403 (no crea)', async () => {
    const R = await routes();
    activeSession = S.clerk;
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', createBody())))).body).toEqual({ error: 'Forbidden — requiere rol admin o manager' });
    activeSession = S.outsider;
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', createBody())))).body).toEqual({ error: 'No tienes acceso a esta tienda' });
    expect(DB.commission_payments).toHaveLength(3);
  });
  it('payload inválido o incompleto → 400; trabajador de otra tienda → 400', async () => {
    activeSession = S.manager;
    const R = await routes();
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', { store_id: 1 })))).body.error).toBe('Cuerpo de solicitud inválido');
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', { store_id: A })))).body.error).toBe('Campos requeridos: store_id, worker_id, period_start, period_end');
    // Con RLS un manager de A no ve el trabajador de B (404); un admin global sí lo ve → 400.
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', createBody({ worker_id: 'w2' }))))).status).toBe(404);
    activeSession = S.admin;
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', createBody({ worker_id: 'w2' }))))).body.error).toBe('El trabajador no pertenece a esta tienda');
    activeSession = S.manager;
    expect((await json(await R.POST(req('POST', '/api/commissions/payments', createBody({ worker_id: 'w404' }))))).status).toBe(404);
  });
  it('duplicado de periodo (23505) → 409 sin crear segundo pago (reintento no duplica)', async () => {
    activeSession = S.manager;
    FORCE_DUP = true;
    const r = await json(await (await routes()).POST(req('POST', '/api/commissions/payments', createBody())));
    expect(r).toEqual({ status: 409, body: { error: 'Ya existe un pago para este worker en este periodo (no cancelled)' } });
    expect(DB.commission_payments).toHaveLength(3);
  });
});

describe('F8 lote 2 — lectura y acciones sobre un pago', () => {
  it('pago de tienda B desde la sesión de tienda A → 404 sin revelar datos', async () => {
    activeSession = S.manager;
    const R = await routes();
    expect(await json(await R.GET_ONE(req('GET', '/api/commissions/payments/pB')))).toEqual({ status: 404, body: { error: 'Comisión no encontrada' } });
    expect(await json(await R.PATCH(req('PATCH', '/api/commissions/payments/pB', { action: 'approve' })))).toEqual({ status: 404, body: { error: 'Comisión no encontrada' } });
    expect(rpcCalls).toEqual([]);
  });
  it('id inexistente o manipulado → 404; id ausente → 400', async () => {
    activeSession = S.manager;
    const R = await routes();
    expect((await json(await R.GET_ONE(req('GET', '/api/commissions/payments/00000000-0000-4000-8000-000000000000')))).status).toBe(404);
    expect((await json(await R.GET_ONE(req('GET', '/api/commissions/payments/')))).status).toBe(400);
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/%20;drop', { action: 'cancel' })))).status).toBe(404);
  });
  it('tienda activa sin membresía (perfil desactualizado) → 403 fail-closed en lectura y acciones', async () => {
    activeSession = S.outsider;
    const R = await routes();
    expect((await json(await R.GET_ONE(req('GET', '/api/commissions/payments/p1')))).status).toBe(403);
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'approve' })))).status).toBe(403);
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'pay', payment_method: 'cash' })))).status).toBe(403);
    expect(rpcCalls).toEqual([]);
  });
  it('approve/cancel: clerk → 403; encargado → 403 (política vigente: rol global admin/manager)', async () => {
    const R = await routes();
    activeSession = S.clerk;
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p2', { action: 'approve' })))).body).toEqual({ error: 'Forbidden — requiere rol admin o manager' });
    activeSession = S.encargado;
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p2', { action: 'cancel' })))).body).toEqual({ error: 'Forbidden — requiere rol admin o manager' });
    expect(DB.commission_payments.find((p) => p.id === 'p2')?.status).toBe('draft');
  });
  it('pay: clerk → 403 sin invocar el RPC; encargado → invoca pay_commission con el usuario de la sesión', async () => {
    const R = await routes();
    activeSession = S.clerk;
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'pay', payment_method: 'cash' })))).body.error).toContain('pagar comisiones requiere rol de gestión');
    expect(rpcCalls).toEqual([]);
    activeSession = S.encargado;
    RPC = { data: { id: 'p1', status: 'paid' } };
    const ok = await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'pay', payment_method: 'cash', payment_reference: 'R-9' })));
    expect(ok.status).toBe(200);
    expect(rpcCalls).toEqual([{ name: 'pay_commission', args: { p_payment_id: 'p1', p_payment_method: 'cash', p_reference: 'R-9', p_currency: 'CUP', p_exchange_rate: 1, p_paid_at: expect.any(String), p_user_id: U.encargado } }]);
  });
  it('pay: errores del RPC se traducen fail-closed (422 saldo, 409 concurrente, 500 genérico) y el replay idempotente responde 200', async () => {
    activeSession = S.manager;
    const R = await routes();
    const body = { action: 'pay', payment_method: 'cash' };
    RPC = { error: { message: 'ERR_INSUFFICIENT_CURRENCY: CUP' } };
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', body)))).status).toBe(422);
    RPC = { error: { message: 'ERR_COMMISSION_STATE_CHANGED' } };
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', body)))).status).toBe(409);
    RPC = { error: { message: 'ERROR: x' } };
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', body)))).status).toBe(500);
    RPC = { data: { idempotent_replay: true, message: 'Ya estaba pagada', payment: { id: 'p1', status: 'paid' } } };
    expect(await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', body)))).toEqual({ status: 200, body: { id: 'p1', status: 'paid', message: 'Ya estaba pagada' } });
    expect(DB.commission_payments.find((p) => p.id === 'p1')?.status).toBe('approved'); // la puerta nunca escribe el pago por su cuenta
  });
  it('payload inválido → 400 (acción desconocida, fecha mal formada, JSON malformado)', async () => {
    activeSession = S.manager;
    const R = await routes();
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'delete' })))).body.error).toBe('Datos inválidos');
    expect((await json(await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'pay', payment_method: 'cash', payment_date: 'mañana' })))).body.error).toBe('Datos inválidos');
    const bad = await R.PATCH(new NextRequest('http://x/api/commissions/payments/p1', { method: 'PATCH', body: '{', headers: { 'content-type': 'application/json' } }));
    expect(bad.status).toBe(400);
  });
  it('la puerta jamás invoca el cliente admin (ningún service_role en pagos)', async () => {
    activeSession = S.manager;
    const R = await routes();
    await R.GET(req('GET', `/api/commissions/payments?store_id=${A}`));
    await R.GET_ONE(req('GET', '/api/commissions/payments/p1'));
    await R.PATCH(req('PATCH', '/api/commissions/payments/p2', { action: 'approve' }));
    RPC = { data: { id: 'p1', status: 'paid' } };
    await R.PATCH(req('PATCH', '/api/commissions/payments/p1', { action: 'pay', payment_method: 'cash' }));
    expect(adminSpy).not.toHaveBeenCalled();
  });
});

describe('F8 lote 2 — invariante estático de los adaptadores', () => {
  it('withAuth + withSecurity con las claves históricas; sin acceso Supabase directo en las rutas', () => {
    const root = path.join(process.cwd(), 'src/app/api/commissions/payments');
    const list = fs.readFileSync(path.join(root, 'route.ts'), 'utf8');
    const one = fs.readFileSync(path.join(root, '[id]/route.ts'), 'utf8');
    expect(list).toMatch(/export const GET = withAuth\(getHandler\)/);
    expect(list).toMatch(/rateLimitKey: 'commissions-payments:post',\s*maxRequests: 10,/);
    expect(one).toMatch(/export const GET = withAuth\(getHandler\)/);
    expect(one).toMatch(/rateLimitKey: 'commissions-payments:patch',\s*maxRequests: 20,/);
    for (const src of [list, one]) {
      expect(src).not.toMatch(/\.from\(|\.rpc\(|getSupabaseAdmin|SUPABASE_SERVICE_ROLE_KEY|createClient\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
      expect(src).toMatch(/@\/server\/comisiones\/(contracts|http|service)/);
    }
    // FIN-014: el RPC canónico sigue siendo el único canal de pago en la puerta.
    const svc = fs.readFileSync(path.join(process.cwd(), 'src/server/comisiones/service.ts'), 'utf8');
    expect(svc).toMatch(/db\.rpc\('pay_commission'/);
    expect(svc).not.toMatch(/getSupabaseAdmin|SUPABASE_SERVICE_ROLE_KEY|createClient\(/);
  });
});
