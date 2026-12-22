/**
 * f7-finanzas-security.test.ts — PRUEBAS DE SEGURIDAD DE LA PUERTA FINANZAS
 * (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001)
 * ============================================================================
 * Blindaje de las garantías de seguridad que F7 consolida en la familia
 * /api/cash-report/*:
 *
 *  1. AUTORIZACIÓN UNIFORME: TODAS las operaciones de la familia verifican
 *     la membresía de gestión del actor (canManageStore) en la puerta
 *     (resolveStoreContext). ANTES de F7 solo 2 de 6 rutas lo hacían
 *     (la principal desde H-7 y el POST de ajustes); details/items-summary/
 *     payment-totals/commissions-summary/adjustments-GET confiaban solo en
 *     RLS — hoy la puerta lo exige explícitamente (403 uniforme).
 *  2. SCOPING por tienda activa: sin tienda activa → 400 (contrato histórico).
 *  3. FIN del service_role artesanal en payment-totals: la operación usa el
 *     CLIENTE DE SESIÓN (RLS barrera final); el cliente admin NO se invoca.
 *  4. CONTINUIDAD F10: el POST de ajustes mantiene withSecurity (CSRF +
 *     rate limit por usuario session.user.id) — un origen ajeno es rechazado
 *     con 403 ANTES de ejecutar la puerta (y sin consumir cuota).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FEATURE_FLAGS } from '@/lib/feature-flags';

// ── Sesiones de prueba ───────────────────────────────────────────────────────
const managerSession = {
  value: {
    user: {
      id: 'user-1',
      role: 'manager',
      memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }],
    },
  } as any,
};

/** Mismo rol global, pero SIN membership de gestión en store-1 (solo en store-9). */
const outsiderSession = {
  value: {
    user: {
      id: 'user-2',
      role: 'manager',
      memberships: [{ store_id: 'store-9', role: 'manager', status: 'active' }],
    },
  } as any,
};

let activeSession = managerSession;
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, activeSession.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({
  withTracing: (fn: any) => fn,
}));

// ── Harness mínimo (patrón D4) ───────────────────────────────────────────────
const DB: Record<string, any[]> = {
  profiles: [
    { id: 'user-1', active_store_id: 'store-1' },
    { id: 'user-2', active_store_id: 'store-1' }, // tienda activa sí, membresía NO
    { id: 'user-3', active_store_id: null },      // sin tienda activa
  ],
  transactions: [
    { id: 'tx-1', store_id: 'store-1', status: 'completed', created_at: '2026-10-24T10:00:00Z', payment_method: 'cash', sale_currency: 'CUP', cash_amount: 1000, transfer_amount: 0, zelle_amount: 0, total_amount: 1000 },
  ],
  transaction_items: [],
  payment_transactions: [],
  commission_payments: [],
};

let noStoreUser: string | null = null; // 'user-3' simula perfil sin tienda

function applyFilters(rows: any[], filters: Array<[string, string, unknown]>): any[] {
  let out = rows;
  for (const [col, op, val] of filters) {
    if (op === 'eq') out = out.filter((r) => r[col] === val);
    else if (op === 'in') out = out.filter((r) => (val as unknown[]).includes(r[col]));
    else if (op === 'gte') out = out.filter((r) => String(r[col]) >= String(val));
    else if (op === 'lte') out = out.filter((r) => String(r[col]) <= String(val));
    else if (op === 'lt') out = out.filter((r) => String(r[col]) < String(val));
    else if (op === 'neq') out = out.filter((r) => r[col] !== val);
    else if (op === 'or') { /* ignorado */ }
  }
  return out;
}

function makeChain(table: string) {
  const filters: Array<[string, string, unknown]> = [];
  let isSingle = false;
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
    order() { return chain; },
    limit() { return chain; },
    single() { isSingle = true; return chain; },
    maybeSingle() { isSingle = true; return chain; },
    then(resolve: (v: any) => void) {
      if (table === 'profiles') {
        const id = filters.find(([c, o, v]) => c === 'id' && o === 'eq')?.[2] as string;
        const row = DB.profiles.find((r) => r.id === id) ?? null;
        const profile = row
          ? (noStoreUser === id ? { ...row, active_store_id: null } : row)
          : null;
        resolve({ data: profile, error: null });
        return;
      }
      const rows = applyFilters(DB[table] || [], filters);
      if (isSingle) { resolve({ data: rows[0] ?? null, error: null }); return; }
      resolve({ data: rows.length ? rows : null, error: null });
    },
  };
  return chain;
}

const adminRpcSpy = vi.fn(async () => ({ data: { net: {} }, error: null }));
const adminClient = { from: (t: string) => makeChain(t), rpc: adminRpcSpy };

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({ from: (t: string) => makeChain(t), rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => adminClient,
}));

function makeReq(url: string, method = 'GET', body?: unknown, headers?: Record<string, string>): any {
  const h = new Map(Object.entries(headers ?? {}));
  return { method, headers: h, url, json: async () => body };
}

const BASE = 'http://localhost:3000';
const RANGE = 'start_date=2026-10-24T00:00:00Z&end_date=2026-10-24T23:59:59Z';
const POST_BODY = { amount: 100, direction: 'in', note: 'prueba seguridad', payment_date: '2026-10-24', idempotency_key: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };

async function loadRoutes() {
  return {
    main: (await import('@/app/api/cash-report/route')).GET,
    details: (await import('@/app/api/cash-report/details/route')).GET,
    items: (await import('@/app/api/cash-report/items-summary/route')).GET,
    totals: (await import('@/app/api/cash-report/payment-totals/route')).GET,
    comm: (await import('@/app/api/cash-report/commissions-summary/route')).GET,
    adjGet: (await import('@/app/api/cash-report/adjustments/route')).GET,
    adjPost: (await import('@/app/api/cash-report/adjustments/route')).POST,
  };
}

describe('F7 · Seguridad de la puerta Finanzas', () => {
  beforeEach(() => {
    activeSession = managerSession;
    noStoreUser = null;
    adminRpcSpy.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.NEXTAUTH_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
  });

  it('sin tienda activa → 400 «Tienda no configurada» en TODAS las operaciones', async () => {
    const r = await loadRoutes();
    noStoreUser = 'user-1';
    const cases: Array<[string, Response]> = [
      ['main', await r.main(makeReq(`${BASE}/api/cash-report?${RANGE}`))],
      ['details', await r.details(makeReq(`${BASE}/api/cash-report/details?type=sale&method=cash&currency=CUP&${RANGE}`))],
      ['items', await r.items(makeReq(`${BASE}/api/cash-report/items-summary?${RANGE}`))],
      ['totals', await r.totals(makeReq(`${BASE}/api/cash-report/payment-totals?${RANGE}`))],
      ['comm', await r.comm(makeReq(`${BASE}/api/cash-report/commissions-summary?${RANGE}`))],
      ['adjGet', await r.adjGet(makeReq(`${BASE}/api/cash-report/adjustments?start_date=2026-10-24&end_date=2026-10-24`))],
    ];
    for (const [name, res] of cases) {
      expect(res.status, name).toBe(400);
      const body = await res.json();
      expect(body.error, name).toBe('Tienda no configurada');
    }
  });

  it('membresía de gestión AUSENTE (tienda activa sí, membership NO) → 403 UNIFORME en toda la familia', async () => {
    const r = await loadRoutes();
    activeSession = outsiderSession;
    // El POST verifica el flag ANTES que roles/tienda (orden histórico §8);
    // se activa para ejercitar los checks de autorización de la puerta.
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = true;
    const cases: Array<[string, Response]> = [
      ['main', await r.main(makeReq(`${BASE}/api/cash-report?${RANGE}`))],
      ['details', await r.details(makeReq(`${BASE}/api/cash-report/details?type=sale&method=cash&currency=CUP&${RANGE}`))],
      ['items', await r.items(makeReq(`${BASE}/api/cash-report/items-summary?${RANGE}`))],
      ['totals', await r.totals(makeReq(`${BASE}/api/cash-report/payment-totals?${RANGE}`))],
      ['comm', await r.comm(makeReq(`${BASE}/api/cash-report/commissions-summary?${RANGE}`))],
      ['adjGet', await r.adjGet(makeReq(`${BASE}/api/cash-report/adjustments?start_date=2026-10-24&end_date=2026-10-24`))],
      ['adjPost', await r.adjPost(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY))],
    ];
    for (const [name, res] of cases) {
      expect(res.status, name).toBe(403);
      const body = await res.json();
      // Contrato histórico del 403 de la familia (sin código nuevo en el body).
      expect(body.error, name).toBe('No tienes acceso a esta tienda');
    }
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = false;
  });

  it('payment-totals ya NO usa el cliente admin (service_role): RLS de sesión como barrera final', async () => {
    const r = await loadRoutes();
    const res = await r.totals(makeReq(`${BASE}/api/cash-report/payment-totals?${RANGE}`));
    expect(res.status).toBe(200);
    expect(adminRpcSpy).not.toHaveBeenCalled(); // la operación NO tocó service_role
    const body = await res.json();
    expect(body.totals).toBeDefined();
    expect(body.totals.CUP).toMatchObject({ cash: 1000, total: 1000 });
  });

  it('continuidad F10: POST adjustments con origen AJENO → 403 INVALID_ORIGIN antes de la puerta', async () => {
    process.env.NEXTAUTH_URL = 'http://localhost:3000';
    const r = await loadRoutes();
    const res = await r.adjPost(makeReq(`${BASE}/api/cash-report/adjustments`, 'POST', POST_BODY, { origin: 'https://evil.example.com' }));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.key).toBe('apiErrors.invalidOrigin');
    // El rechazo CSRF ocurre ANTES de tocar la puerta: cero llamadas admin.
    expect(adminRpcSpy).not.toHaveBeenCalled();
  });
});
