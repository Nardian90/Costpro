/**
 * ADNEGOCIO-GW-F6D-001 — Caja · tests de integración de la puerta del dominio
 * tras la consolidación F6d:
 *
 *   - POST /api/cash-closures/declare — declaración de fondos sobre turno
 *     PENDIENTE (el camino del cajero/clerk que antes era un UPDATE directo
 *     UI→tabla `cash_closures`, H-05): valida autorización (membresía activa
 *     con rol de caja admin/manager/encargado/clerk — espejo del RPC
 *     open_cash_shift), scoping de recurso (la closure pertenece a una tienda
 *     del actor → 404 ERR_NOT_FOUND si ajena/inexistente), estado (solo
 *     turnos pendientes → 409), cálculo server-side del arqueo con la MISMA
 *     fórmula que usaba el cliente (computeArqueo sobre
 *     get_cash_shift_expected) y el update exacto (id + store_id +
 *     status='pendiente', solo columnas declaradas/derivadas — jamás
 *     opening_balance*, status, user_id ni closed_at).
 *   - Auditoría server-side con actor de sesión (cash_declaration_updated).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks (patrón F6c) ────────────────────────────────────────────────────

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (handler: any) => handler,
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({
  withTracing: (handler: any) => handler,
}));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// ── Test data ─────────────────────────────────────────────────────────────

const STORE_A = 'a1111111-1111-4111-8111-111111111111';
const STORE_B = 'b2222222-2222-4222-9222-222222222222';
const CLOSURE_A = 'c3333333-3333-4333-8333-333333333333';

// Desglose del turno (get_cash_shift_expected) — determinista para el arqueo:
//   expected_cash  = 5000 (fondo+entradas−salidas)
//   expected_vouch = 1200 (transfer+zelle−refunds)
//   expected_total = 6200
const SHIFT_EXPECTED = {
  window_start: '2026-12-19T12:00:00Z',
  has_pending_shift: true,
  opening_balance: 4000,
  total_sales: 3200,
  cash_sales: 1000,
  cash_outflows: 0,
  cash_production: 0,
  cash_commissions: 0,
  cash_flow_in: 0,
  cash_flow_out: 0,
  cash_refunds: 0,
  voucher_refunds: 200,
  transfer_sales: 1000,
  zelle_sales: 400,
  expected_cash: 5000,
  expected_vouchers: 1200,
  expected_total: 6200,
};

/** Closure sembrada (lectura de scoping de la puerta). */
let seededClosure: Record<string, unknown> | null = null;

/** Resultado del update del service-role (fila actualizada). */
let updateRow: Record<string, unknown> | null = { id: CLOSURE_A, status: 'pendiente' };

/** Cadena capturada del update: { payload, filters }. */
let updateCapture: { payload: Record<string, unknown>; filters: Array<{ column: string; value: unknown }> } | null = null;
/** Lectura de scoping capturada (from('cash_closures') de select). */
let selectFilters: Array<{ column: string; value: unknown }> = [];
/** Auditoría insertada. */
let auditInserts: Array<Record<string, unknown>> = [];

/**
 * Builder fluido del cliente admin. Cada from() crea una cadena NUEVA con
 * sus propios filtros: from('cash_closures').select().eq().maybeSingle()
 * (scoping) y from('cash_closures').update().eq()…select().single()
 * (update). El modo se fija al llamar update(); maybeSingle/single resuelven
 * según el modo.
 */
function makeClosureChain() {
  const filters: Array<{ column: string; value: unknown }> = [];
  let mode: 'select' | 'update' = 'select';
  const self: any = {
    select: vi.fn(() => {
      if (mode === 'update') return self;
      selectFilters = filters;
      return self;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      filters.push({ column, value });
      return self;
    }),
    update: vi.fn((p: Record<string, unknown>) => {
      mode = 'update';
      updateCapture = { payload: p, filters };
      return self;
    }),
    maybeSingle: vi.fn(async () => ({ data: seededClosure, error: null })),
    single: vi.fn(async () => ({ data: updateRow, error: null })),
  };
  return self;
}

const adminClient = {
  rpc: vi.fn(async (fn: string) => {
    if (fn === 'get_cash_shift_expected') {
      return { data: SHIFT_EXPECTED, error: null };
    }
    return { data: null, error: { message: `unexpected rpc ${fn}` } };
  }),
  from: vi.fn((table: string) => {
    if (table === 'cash_closures') return makeClosureChain();
    if (table === 'audit_logs') {
      return {
        insert: vi.fn(async (payload: Record<string, unknown>) => {
          auditInserts.push(payload);
          return { error: null };
        }),
      } as any;
    }
    return {} as any;
  }),
};

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: vi.fn(() => adminClient),
}));

import { POST as declarePOST } from '@/app/api/cash-closures/declare/route';

function makeSession(role: string = 'admin', memberships: Array<Record<string, string>> = []) {
  return {
    user: { id: 'user-f6d-001', email: 'f6d@costpro.test', role, memberships },
    token: 'fake-jwt',
  } as any;
}

function makeRequest(body?: Record<string, unknown>) {
  const req = {
    method: 'POST',
    url: 'http://localhost:3000/api/cash-closures/declare',
    headers: new Map([
      ['content-type', 'application/json'],
      ['origin', 'http://localhost:3000'],
    ]),
    json: async () => body ?? {},
    text: async () => JSON.stringify(body ?? {}),
    formData: async () => new FormData(),
  };
  return req as any;
}

beforeEach(() => {
  seededClosure = { id: CLOSURE_A, store_id: STORE_A, status: 'pendiente', user_id: 'user-owner' };
  updateRow = { id: CLOSURE_A, status: 'pendiente' };
  updateCapture = null;
  selectFilters = [];
  auditInserts = [];
  adminClient.rpc.mockClear();
  adminClient.from.mockClear();
});

// ── 400 validación de entrada ──────────────────────────────────────────────

describe('F6d · POST /api/cash-closures/declare — validación fail-fast', () => {
  it('sin closure_id / uuid inválido / importe negativo / 3 decimales → 400', async () => {
    const session = makeSession('admin');
    for (const bad of [
      { declared_cash: 100 },
      { closure_id: 'no-uuid', declared_cash: 100 },
      { closure_id: CLOSURE_A, declared_cash: -1 },
      { closure_id: CLOSURE_A, declared_cash: 10.005 },
      { closure_id: CLOSURE_A, declared_cash: 100, declared_cash_usd: -5 },
      { closure_id: CLOSURE_A, declared_cash: 100, notes: 'x'.repeat(1001) },
    ]) {
      const res = await declarePOST(makeRequest(bad), session);
      expect(res.status).toBe(400);
    }
    // Nada se consultó ni se actualizó.
    expect(updateCapture).toBeNull();
  });
});

// ── 404 scoping de recurso ─────────────────────────────────────────────────

describe('F6d · POST /api/cash-closures/declare — scoping de recurso → 404', () => {
  it('closure inexistente → 404 ERR_NOT_FOUND', async () => {
    seededClosure = null;
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000 }),
      makeSession('admin'),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('ERR_NOT_FOUND');
    expect(updateCapture).toBeNull();
  });

  it('closure de OTRA tienda y actor sin acceso allí → 404 (no se filtra su existencia)', async () => {
    seededClosure = { id: CLOSURE_A, store_id: STORE_B, status: 'pendiente', user_id: 'user-b' };
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000 }),
      makeSession('manager', [{ store_id: STORE_A, role: 'manager', status: 'active' }]),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('ERR_NOT_FOUND');
    expect(updateCapture).toBeNull();
  });

  it('membership INACTIVA de la tienda de la closure → 404', async () => {
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000 }),
      makeSession('manager', [{ store_id: STORE_A, role: 'manager', status: 'revoked' }]),
    );
    expect(res.status).toBe(404);
    expect(updateCapture).toBeNull();
  });
});

// ── 409 estado ─────────────────────────────────────────────────────────────

describe('F6d · POST /api/cash-closures/declare — estado del turno → 409', () => {
  it('turno CERRADO → 409 ERR_CASH_CLOSURE_LOCKED (inmutabilidad)', async () => {
    seededClosure = { id: CLOSURE_A, store_id: STORE_A, status: 'cerrado', user_id: 'user-owner' };
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000 }),
      makeSession('admin'),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('ERR_CASH_CLOSURE_LOCKED');
    expect(updateCapture).toBeNull();
  });
});

// ── 200 camino feliz ───────────────────────────────────────────────────────

describe('F6d · POST /api/cash-closures/declare — declaración con arqueo server-side', () => {
  it('clerk con membresía activa → 200: update SOLO de columnas declaradas + arqueo', async () => {
    const res = await declarePOST(
      makeRequest({
        closure_id: CLOSURE_A,
        declared_cash: 4950,
        declared_cash_usd: 30,
        declared_vouchers: 1100,
        notes: 'Conteo de la tarde',
      }),
      makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({ id: CLOSURE_A, status: 'pendiente' });

    // Update exacto: SOLO columnas declaradas + derivadas del arqueo.
    expect(updateCapture).not.toBeNull();
    expect(updateCapture!.payload).toEqual({
      declared_cash: 4950,
      declared_cash_usd: 30,
      declared_vouchers: 1100,
      declared_total: 6050, // 4950 + 1100
      system_expected_total: 6200, // computeArqueo sobre SHIFT_EXPECTED
      difference: -150, // (4950−5000) + (1100−1200)
      notes: 'Conteo de la tarde',
    });
    // NUNCA se escriben opening_balance*, status, user_id, store_id, closed_at.
    for (const forbidden of ['opening_balance', 'opening_balance_cup', 'opening_balance_usd', 'status', 'user_id', 'store_id', 'closed_at']) {
      expect(updateCapture!.payload).not.toHaveProperty(forbidden);
    }
    // Scope de recurso en el origen: id + store_id + status pendiente.
    const filterCols = updateCapture!.filters.map((f) => f.column);
    expect(filterCols).toEqual(expect.arrayContaining(['id', 'store_id', 'status']));
    const statusFilter = updateCapture!.filters.find((f) => f.column === 'status');
    expect(statusFilter!.value).toBe('pendiente');

    // Auditoría server-side con actor de sesión.
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0]).toMatchObject({
      user_id: 'user-f6d-001',
      store_id: STORE_A,
      action: 'cash_declaration_updated',
      table_name: 'cash_closures',
      record_id: CLOSURE_A,
    });
    expect(auditInserts[0].metadata).toMatchObject({
      declared_cash: 4950,
      declared_cash_usd: 30,
      declared_vouchers: 1100,
      declared_total: 6050,
      system_expected_total: 6200,
      difference: -150,
    });
  });

  it('sin declared_cash_usd ni vouchers → defaults 0 (declaración solo CUP)', async () => {
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000, notes: null }),
      makeSession('admin'),
    );
    expect(res.status).toBe(200);
    expect(updateCapture!.payload).toMatchObject({
      declared_cash: 5000,
      declared_cash_usd: 0,
      declared_vouchers: 0,
      declared_total: 5000,
      difference: -1200, // vouchers contados 0 − esperados 1200
      notes: null,
    });
  });

  it('la carrera con un cierre (update sin fila) → 409, no éxito silencioso', async () => {
    updateRow = null;
    const res = await declarePOST(
      makeRequest({ closure_id: CLOSURE_A, declared_cash: 5000 }),
      makeSession('admin'),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('ERR_CASH_CLOSURE_LOCKED');
  });
});
