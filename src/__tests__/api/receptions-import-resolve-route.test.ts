/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea A: contrato funcional de la
 * puerta server-side de resolución del importador de recepciones.
 *
 * Drive del REAL handler (mismo patrón que transfers-gateway-routes.test.ts
 * de PILOT-009):
 *   POST /api/inventory/receptions/import-resolve
 *
 * Invariantes:
 *  · La operación corre con el JWT de la sesión (la RPC re-valida
 *    has_store_access_as y las autorizaciones de maestro internamente).
 *  · Membresía activa en la tienda (espejo canViewStore ≡ has_store_access_as)
 *    ANTES de tocar la RPC; admin global pasa.
 *  · Contrato Zod .strict(): campos ajenos (p. ej. identidad forjada) → 400.
 *  · Respuesta EXACTA de la RPC (results/summary/catalog_connected) — la UI
 *    mapea índices/estados sin cambios.
 *  · Erroles ERR_* de la RPC viajan intactos (misma presentación histórica).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const POST_RESOLVE = (await import('@/app/api/inventory/receptions/import-resolve/route')).POST;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const STORE = '33333333-3333-4333-8333-333333333333';
const OTHER_STORE = '44444444-4444-4444-8444-444444444444';

const sessionState = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: async () => ({ allowed: true, remaining: 30, resetAt: new Date() }),
}));

const rpcCalls: Array<{ name: string; args: any }> = [];
const rpcResult = { value: { data: null as any, error: null as any } };

// La puerta ejecuta con el cliente DEL USUARIO (getSupabaseForSession) —
// mockeado a nivel de módulo del servicio (recepcionesCtx).
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    rpc: (name: string, args: any) => {
      rpcCalls.push({ name, args });
      return Promise.resolve(rpcResult.value);
    },
  }),
}));

function memberOf(storeIds: string[], role = 'encargado'): any {
  return {
    user: {
      id: ACTOR,
      role: 'user',
      memberships: storeIds.map((store_id) => ({ store_id, role, status: 'active' })),
    },
  };
}

function makeReq(body: any): Request {
  return {
    method: 'POST',
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => body,
    url: 'http://localhost:3000/api/inventory/receptions/import-resolve',
  } as any;
}

const OK_ROWS = [
  { sku: 'P1', name: 'Producto Uno', quantity: 2, unit_cost: 10, unit_of_measure: 'unidad', sale_price: 25 },
  { sku: 'P2', name: 'Producto Dos', quantity: 1, unit_cost: 5, unit_of_measure: 'unidad' },
];

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  rpcResult.value = {
    data: {
      status: 'success',
      catalog_connected: true,
      results: [
        { index: 1, sku: 'P1', action: 'identified', product_id: '55555555-5555-4555-8555-555555555555', reasons: [] },
        { index: 2, sku: 'P2', action: 'create_master', product_id: '66666666-6666-4666-8666-666666666666', reasons: [] },
      ],
      summary: { total: 2, identified: 1, new_master: 1 },
    },
    error: null,
  };
  sessionState.value = memberOf([STORE]);
});

describe('POST /api/inventory/receptions/import-resolve — puerta PILOT-010 Línea A', () => {
  it('1. miembro activo de la tienda → 200 con la respuesta EXACTA de la RPC (results/summary/catalog_connected)', async () => {
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.catalog_connected).toBe(true);
    expect(body.results).toHaveLength(2);
    expect(body.results[0]).toMatchObject({ sku: 'P1', action: 'identified' });
    expect(body.summary).toMatchObject({ total: 2, new_master: 1 });
  });

  it('2. la RPC se ejecuta con el payload canónico: p_store_id, p_rows (mismas filas) y confirmaciones', async () => {
    await POST_RESOLVE(
      makeReq({ storeId: STORE, rows: OK_ROWS, confirmReactivation: ['P2'] }) as any,
      sessionState.value,
    );
    expect(rpcCalls).toHaveLength(1);
    const call = rpcCalls[0];
    expect(call.name).toBe('resolve_reception_import_rows');
    expect(call.args.p_store_id).toBe(STORE);
    expect(call.args.p_confirm_reactivation).toEqual(['P2']);
    expect(call.args.p_rows).toHaveLength(2);
    expect(call.args.p_rows[0]).toMatchObject({ sku: 'P1', name: 'Producto Uno', quantity: 2 });
  });

  it('3. sin membresía en la tienda (ni admin) → 403 ANTES de ejecutar la RPC', async () => {
    sessionState.value = memberOf([OTHER_STORE]);
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_UNAUTHORIZED');
    // Fail-closed: la puerta no ejecutó el escritor canónico.
    expect(rpcCalls).toHaveLength(0);
  });

  it('4. admin global sin membresía de la tienda → 200 (canViewStore ≡ has_store_access_as)', async () => {
    sessionState.value = { user: { id: ACTOR, role: 'admin', memberships: [] } };
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);
  });

  it('5. contrato .strict(): campo ajeno (p_user_id forjado / identidad del body) → 400 sin tocar la RPC', async () => {
    const res = await POST_RESOLVE(
      makeReq({ storeId: STORE, rows: OK_ROWS, p_user_id: '99999999-9999-4999-8999-999999999999' }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('ERR_VALIDATION');
    expect(rpcCalls).toHaveLength(0);
  });

  it('6. filas vacías → 400 ERR_VALIDATION (el importador exige ≥ 1 fila)', async () => {
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: [] }) as any, sessionState.value);
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it('7. fila con name vacío o cantidad inválida → 400 (contrato de fila)', async () => {
    const bad = [
      { storeId: STORE, rows: [{ ...OK_ROWS[0], name: '   ' }] },
      { storeId: STORE, rows: [{ ...OK_ROWS[0], quantity: 0 }] },
      { storeId: STORE, rows: [{ ...OK_ROWS[0], sale_price: -5 }] },
    ];
    for (const body of bad) {
      const res = await POST_RESOLVE(makeReq(body) as any, sessionState.value);
      expect(res.status).toBe(400);
    }
    expect(rpcCalls).toHaveLength(0);
  });

  it('8. storeId inválido (no UUID) → 400', async () => {
    const res = await POST_RESOLVE(makeReq({ storeId: 'no-uuid', rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it('9. error ERR_UNAUTHORIZED de la RPC → 403 con el mensaje intacto', async () => {
    rpcResult.value = {
      data: null,
      error: { message: 'ERR_UNAUTHORIZED: no tienes acceso a esta tienda' },
    };
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_UNAUTHORIZED');
    expect(body.error).toContain('ERR_UNAUTHORIZED');
  });

  it('10. error de negocio de la RPC (p. ej. ERR_INVALID_QUANTITY) → 422 ERR_RESOLVE_ROWS con el mensaje original', async () => {
    rpcResult.value = {
      data: null,
      error: { message: 'ERR_INVALID_QUANTITY: la cantidad debe ser >= 1 (fila 3)' },
    };
    const res = await POST_RESOLVE(makeReq({ storeId: STORE, rows: OK_ROWS }) as any, sessionState.value);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe('ERR_RESOLVE_ROWS');
    expect(body.error).toContain('ERR_INVALID_QUANTITY');
  });

  it('11. body ausente / JSON inválido → 400 sin tocar la RPC', async () => {
    const req = {
      method: 'POST',
      headers: new Map(),
      url: 'http://localhost:3000/api/inventory/receptions/import-resolve',
      json: async () => {
        throw new Error('invalid json');
      },
    } as any;
    const res = await POST_RESOLVE(req, sessionState.value);
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it('12. confirmReactivation omitido → default [] (mismo contrato que la llamada histórica)', async () => {
    const { confirmReactivation: _omit, ...body } = { storeId: STORE, rows: OK_ROWS, confirmReactivation: [] };
    const res = await POST_RESOLVE(makeReq(body) as any, sessionState.value);
    expect(res.status).toBe(200);
    expect(rpcCalls[0].args.p_confirm_reactivation).toEqual([]);
  });
});
