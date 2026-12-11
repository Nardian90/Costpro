import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ARCH-SEC-F1 (H-01) — Cierre BOLA cross-store en 2 rutas API.
 *
 * Regla verificada (matriz del encargo §4.4): el store_id del cliente NO es
 * autorización. Ambas rutas exigen store_id con formato UUID válido (400 si
 * falta o es inválido), membresía ACTIVA del usuario en la tienda (403 si no;
 * canViewStore permite CONSULTAR a cualquier rol activo, incluidos los de solo
 * lectura) y — en analysis — que el producto pertenezca a la tienda autorizada
 * (respuesta idéntica para producto inexistente o ajeno: sin oracle).
 * La lógica real de roles.ts NO se mockea a propósito: las aserciones
 * comprueban la semántica completa del modelo de autorización.
 */

const mockSession = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => {
    if (!mockSession.value) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    }
    return fn(req, { token: 't', user: mockSession.value });
  },
  AuthenticatedSession: {},
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET as GETEstructura } from '@/app/api/inventory/estructura-costo/route';
import { GET as GETAnalysis } from '@/app/api/received-services/analysis/route';

const probes = { touchedTables: [] as string[], rpcCalls: [] as any[] };

function chainable(finalValue: any, maybeSingleResult?: { data: any; error: any }) {
  const obj: any = {};
  for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit']) {
    obj[m] = () => obj;
  }
  obj.maybeSingle = async () => maybeSingleResult ?? { data: null, error: null };
  obj.then = (res?: any, rej?: any) => Promise.resolve(finalValue).then(res, rej);
  return obj;
}

/** Mock del cliente administrativo (factory getSupabaseAdminSafe). */
function makeAdminMock(opts: {
  productsRows?: any[];
  productLookup?: { data: any; error: any };
  rpcResult?: { data: any; error: any };
  productsError?: any;
}) {
  return {
    from: (table: string) => {
      if (!probes.touchedTables.includes(table)) probes.touchedTables.push(table);
      if (table === 'products') {
        // La primera consulta de estructura-costo es un listado thenable; la de
        // analysis es un lookup .maybeSingle(). Distinguir por encadenado:
        const list = chainable(
          opts.productsError
            ? { data: null, error: opts.productsError }
            : { data: opts.productsRows ?? [], error: null },
        );
        list.maybeSingle = async () => opts.productLookup ?? { data: null, error: null };
        return list;
      }
      if (table === 'exchange_rates') {
        return chainable({ data: [{ rate: 420, currency: 'USD' }], error: null });
      }
      return chainable({ data: [], error: null });
    },
    rpc: (fn: string, args: any) => {
      probes.rpcCalls.push({ fn, args });
      return Promise.resolve(opts.rpcResult ?? { data: [], error: null });
    },
  };
}

let adminMock: any;

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => adminMock,
  getSupabaseAdmin: () => adminMock,
}));

function makeRequest(url: string): any {
  return { method: 'GET', headers: new Map(), url } as any;
}

const STORE_A = 'a1111111-1111-4111-8111-111111111111';
const STORE_B = 'b2222222-2222-4222-8222-222222222222';
const PRODUCT_A = 'c3333333-3333-4333-8333-333333333333';

function sessionWith(role: string, memberships: Array<{ store_id: string; role: string; status: string }>) {
  return { id: 'actor-1', role, memberships } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSession.value = sessionWith('clerk', []);
  probes.touchedTables = [];
  probes.rpcCalls = [];
  adminMock = makeAdminMock({});
});

// ═══════════════════════════════════════════════════════════════════════
// /api/inventory/estructura-costo
// ═══════════════════════════════════════════════════════════════════════
describe('GET /api/inventory/estructura-costo · ARCH-SEC-F1', () => {
  it('miembro activo de tienda A consulta A → 200 (caso 1)', async () => {
    adminMock = makeAdminMock({
      productsRows: [{ id: PRODUCT_A, name: 'Prod', stock_current: 3, cost_average: 10, price: 20, is_active: true }],
    });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.length).toBe(1);
    expect(body.store_id).toBe(STORE_A);
  });

  it('usuario de tienda A consulta tienda B → 403 y SIN consultar datos (caso 2)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_B}`));
    expect(res.status).toBe(403);
    expect(probes.touchedTables).toEqual([]);
  });

  it('sin sesión → 401 (caso 3)', async () => {
    mockSession.value = null;
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`));
    expect(res.status).toBe(401);
  });

  it('sin store_id → 400 (caso 4)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest('http://localhost:3000/api/inventory/estructura-costo'));
    expect(res.status).toBe(400);
    expect(probes.touchedTables).toEqual([]);
  });

  it('store_id inválido (no UUID) → 400 (caso 5)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest('http://localhost:3000/api/inventory/estructura-costo?store_id=no-es-un-uuid'));
    expect(res.status).toBe(400);
    expect(probes.touchedTables).toEqual([]);
  });

  it('membership revocada → 403 (la pertenencia debe estar ACTIVA)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'revoked' }]);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`));
    expect(res.status).toBe(403);
  });

  it('admin global consulta cualquier tienda → permitido (caso 7)', async () => {
    adminMock = makeAdminMock({ productsRows: [] });
    mockSession.value = sessionWith('admin', []);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_B}`));
    expect(res.status).toBe(200);
  });

  it('superadmin consulta cualquier tienda → permitido (caso 7)', async () => {
    adminMock = makeAdminMock({ productsRows: [] });
    mockSession.value = sessionWith('superadmin', []);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_B}`));
    expect(res.status).toBe(200);
  });

  it('rol de solo lectura (clerk) conserva el acceso legítimo de consulta (caso 8)', async () => {
    adminMock = makeAdminMock({ productsRows: [] });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`));
    expect(res.status).toBe(200);
  });

  it('error interno del cliente administrativo → 500 SIN filtrar el mensaje sensible (caso 9)', async () => {
    adminMock = makeAdminMock({
      productsError: { code: '42501', message: 'SECRETO-INTERNO: schema internals user=postgres password_hint' },
    });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETEstructura(makeRequest(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('SECRETO-INTERNO');
    expect(JSON.stringify(body)).not.toContain('password_hint');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// /api/received-services/analysis
// ═══════════════════════════════════════════════════════════════════════
describe('GET /api/received-services/analysis · ARCH-SEC-F1', () => {
  it('miembro activo de tienda A consulta análisis de producto de A → 200 (caso 1)', async () => {
    adminMock = makeAdminMock({
      productLookup: { data: { id: PRODUCT_A }, error: null },
      rpcResult: {
        data: [{
          receipt_id: 'r1', receipt_date: '2026-12-01', quantity: 2, unit_cost: 10,
          service_type: 'Transporte', service_amount: 5, total_cost: 25, unit_cost_final: 12.5,
          receipt_item_id: 'ri1',
        }],
        error: null,
      },
    });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.length).toBe(1);
    expect(probes.rpcCalls[0]?.args.p_store_id).toBe(STORE_A);
  });

  it('usuario de tienda A consulta tienda B → 403 y SIN consultar (caso 2)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_B}`),
    );
    expect(res.status).toBe(403);
    expect(probes.touchedTables).toEqual([]);
    expect(probes.rpcCalls).toEqual([]);
  });

  it('sin sesión → 401 (caso 3)', async () => {
    mockSession.value = null;
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(401);
  });

  it('sin store_id → 400 (el fallback session.user.id fue ELIMINADO) (caso 4)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}`),
    );
    expect(res.status).toBe(400);
    expect(probes.touchedTables).toEqual([]);
  });

  it('store_id inválido → 400 (caso 5)', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=store-de-otro`),
    );
    expect(res.status).toBe(400);
  });

  it('product_id inválido → 400', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=xyz&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(400);
  });

  it('producto de tienda B solicitado usando tienda A → data vacía, SIN exposición de B y SIN llamar a la RPC (caso 6)', async () => {
    // El lookup products(id=PRODUCT_A, store_id=STORE_A) no encuentra la fila
    // (el producto pertenece a B): la respuesta es idéntica a "sin análisis".
    adminMock = makeAdminMock({ productLookup: { data: null, error: null } });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([]);
    // La RPC (canal service_role) NO se invoca para productos ajenos.
    expect(probes.rpcCalls).toEqual([]);
  });

  it('admin global consulta cualquier tienda → permitido (caso 7)', async () => {
    adminMock = makeAdminMock({
      productLookup: { data: { id: PRODUCT_A }, error: null },
      rpcResult: { data: [], error: null },
    });
    mockSession.value = sessionWith('admin', []);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_B}`),
    );
    expect(res.status).toBe(200);
  });

  it('rol de solo lectura (clerk) conserva el acceso legítimo (caso 8)', async () => {
    adminMock = makeAdminMock({
      productLookup: { data: { id: PRODUCT_A }, error: null },
      rpcResult: { data: [], error: null },
    });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(200);
  });

  it('error interno de la RPC → 500 SIN filtrar el mensaje del cliente administrativo (caso 9)', async () => {
    adminMock = makeAdminMock({
      productLookup: { data: { id: PRODUCT_A }, error: null },
      rpcResult: { data: null, error: { code: 'XX000', message: 'SECRETO-RPC: internal plan dump' } },
    });
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('SECRETO-RPC');
  });

  it('membership revocada → 403', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'revoked' }]);
    const res = await GETAnalysis(
      makeRequest(`http://localhost:3000/api/received-services/analysis?product_id=${PRODUCT_A}&store_id=${STORE_A}`),
    );
    expect(res.status).toBe(403);
  });
});
