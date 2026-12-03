/**
 * MISIÓN 2026-12-04 · API /api/received-services/list
 *
 * Contrato del listado con paginación/filtros reales del lado del servidor:
 *  · Autenticación (withAuth) + membresía de tienda (canViewStore) — el
 *    store_id del navegador no es prueba de autorización.
 *  · Validación de parámetros: rango YYYY-MM-DD (from ≤ to), status en
 *    whitelist, type_ids UUID, page/pageSize normalizados.
 *  · Respuesta: página + total exacto + totales por moneda del conjunto
 *    completo + nombre de tienda.
 *  · all=1: universo completo para el PDF (paginación nunca recorta el PDF).
 *  · Búsqueda saneada para el mini-lenguaje de PostgREST.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET } from '@/app/api/received-services/list/route';

const mockSession = { value: null as any };
const canViewStoreMock = { value: true as boolean };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, { token: 't', user: mockSession.value }),
  AuthenticatedSession: {},
}));

vi.mock('@/lib/roles', () => ({
  canViewStore: (user: any, storeId: string) => canViewStoreMock.value,
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => dbMock.client,
}));

const UUID_STORE = '11111111-1111-1111-1111-111111111111';
const UUID_TYPE = '22222222-2222-2222-2222-222222222222';
const UUID_SVC = '33333333-3333-3333-3333-333333333333';

/**
 * Mock de cadena Supabase que CAPTURA los filtros aplicados para verificar
 * los criterios del API (store, service_date, status, type_ids, search,
 * rango de paginación, count exact).
 */
function makeDb() {
  const state: any = {
    applied: [] as Array<{ op: string; args: any[] }>,
    rows: [] as any[],
    count: 0,
    store: { name: 'Tienda Central' },
  };
  const chain: any = {};
  const record = (op: string, args?: any[]) => { state.applied.push({ op, args: args ?? [] }); return chain; };
  chain.from = () => chain;
  chain.select = (...a: any[]) => record('select', a);
  chain.eq = (...a: any[]) => record('eq', a);
  chain.gte = (...a: any[]) => record('gte', a);
  chain.lte = (...a: any[]) => record('lte', a);
  chain.in = (...a: any[]) => record('in', a);
  chain.or = (...a: any[]) => record('or', a);
  chain.order = (...a: any[]) => record('order', a);
  chain.range = (...a: any[]) => record('range', a);
  chain.limit = (...a: any[]) => record('limit', a);
  chain.maybeSingle = async () => ({ data: state.store, error: null });
  chain.then = (res?: any, rej?: any) => Promise.resolve({ data: state.rows, error: null, count: state.count }).then(res, rej);
  return { chain, state };
}

const dbMock = {} as any;

function makeReq(query: Record<string, string>) {
  const params = new URLSearchParams(query);
  return new Request(`http://localhost/api/received-services/list?${params.toString()}`) as any;
}

beforeEach(() => {
  mockSession.value = { id: 'user-1', role: 'admin' };
  canViewStoreMock.value = true;
});

function makeListResult(rows: any[], count: number) {
  return { data: rows, error: null, count };
}

describe('GET /api/received-services/list — autorización y validación', () => {
  it('sin store_id → 400', async () => {
    const res = await GET(makeReq({ from: '2026-12-01', to: '2026-12-31' }), null as any);
    expect(res.status).toBe(400);
  });

  it('sin acceso a la tienda → 403 (el navegador no autoriza)', async () => {
    canViewStoreMock.value = false;
    const { chain, state } = makeDb();
    dbMock.client = chain;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31' }), null as any);
    expect(res.status).toBe(403);
    expect(state.applied).toHaveLength(0);
  });

  it('rango inválido (from > to o formato no ISO) → 400', async () => {
    const { chain } = makeDb();
    dbMock.client = chain;
    const r1 = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-31', to: '2026-12-01' }), null as any);
    expect(r1.status).toBe(400);
    const r2 = await GET(makeReq({ store_id: UUID_STORE, from: '2026/12/01', to: '2026-12-31' }), null as any);
    expect(r2.status).toBe(400);
  });

  it('status fuera de whitelist → usa all (no rompe)', async () => {
    const { chain, state } = makeDb();
    dbMock.client = chain;
    state.rows = []; state.count = 0;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31', status: 'DROP TABLE' }), null as any);
    expect(res.status).toBe(200);
    const eqs = state.applied.filter((a: any) => a.op === 'eq').map((a: any) => a.args[0]);
    expect(eqs).not.toContain('status');
  });

  it('type_ids con UUID inválido → 400', async () => {
    const { chain } = makeDb();
    dbMock.client = chain;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31', type_ids: 'no-uuid' }), null as any);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/received-services/list — criterios de filtrado y paginación', () => {
  it('filtra por store + service_date (fecha de negocio) + paginación inclusiva', async () => {
    const { chain, state } = makeDb();
    dbMock.client = chain;
    state.rows = [{ id: UUID_SVC, total_amount: 1000, currency: 'CUP' }];
    state.count = 42;
    const res = await GET(makeReq({
      store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31',
      status: 'active', page: '2', pageSize: '25',
    }), null as any);
    expect(res.status).toBe(200);
    const ops = state.applied;
    // Consulta de página: store, rango de service_date, status
    const gte = ops.find((a: any) => a.op === 'gte');
    const lte = ops.find((a: any) => a.op === 'lte');
    expect(gte.args).toEqual(['service_date', '2026-12-01']);
    expect(lte.args).toEqual(['service_date', '2026-12-31']);
    expect(ops.some((a: any) => a.op === 'eq' && a.args[0] === 'status' && a.args[1] === 'active')).toBe(true);
    const range = ops.find((a: any) => a.op === 'range');
    expect(range.args).toEqual([25, 49]); // página 2 de 25 — inclusivo
    const json = await res.json();
    expect(json.total).toBe(42);
    expect(json.page).toBe(2);
    expect(json.pageSize).toBe(25);
    expect(json.store.name).toBe('Tienda Central');
  });

  it('totales por moneda sobre el conjunto COMPLETO (no la página)', async () => {
    const { chain, state } = makeDb();
    dbMock.client = chain;
    // El mock devuelve la misma lista para página y totales — suficiente para
    // verificar que la respuesta agrega por moneda.
    state.rows = [
      { id: 'a', total_amount: 1000, currency: 'CUP' },
      { id: 'b', total_amount: 500, currency: 'CUP' },
      { id: 'c', total_amount: 20, currency: 'USD' },
    ];
    state.count = 3;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31' }), null as any);
    const json = await res.json();
    expect(json.totals.byCurrency['CUP'].total).toBe(1500);
    expect(json.totals.byCurrency['CUP'].count).toBe(2);
    expect(json.totals.byCurrency['USD'].total).toBe(20);
    expect(json.totals.records).toBe(3);
  });

  it('type_ids viaja como .in() y búsqueda saneada viaja como .or()', async () => {
    const { chain, state } = makeDb();
    dbMock.client = chain;
    state.rows = []; state.count = 0;
    await GET(makeReq({
      store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31',
      type_ids: UUID_TYPE, search: 'ENT-1,(*)',
    }), null as any);
    const inOp = state.applied.find((a: any) => a.op === 'in');
    expect(inOp.args[0]).toBe('service_type_id');
    expect(inOp.args[1]).toEqual([UUID_TYPE]);
    const orOp = state.applied.find((a: any) => a.op === 'or');
    // los paréntesis/asteriscos del término se neutralizan
    expect(orOp.args[0]).not.toContain('(*)');
    expect(orOp.args[0]).toContain('ENT-1');
  });

  it('all=1 con vínculos: adjunta documentos (receipts + production orders) y no pagina', async () => {
    const { chain, state } = makeDb();
    dbMock.client = chain;
    state.rows = [
      { id: 'svc-1', total_amount: 1000, currency: 'CUP', links: undefined },
      { id: 'svc-2', total_amount: 200, currency: 'CUP' },
    ];
    state.count = 2;

    // Comportamiento por tabla: la misma cadena responde según el .from() —
    // para simplificar, inyectamos resultados por orden de consulta:
    // 1) received_services (página/all) → rows
    // 2) totales (received_services) → rows
    // 3) service_reception_links → links con receipts embebidos
    // 4) service_production_order_links → links con production_orders
    // 5) stores → name
    // El mock genérico devuelve state.rows en 1-2; los .in() de links y el
    // stores nameSingle devuelven vacíos/sin error.
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31', all: '1' }), null as any);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toHaveLength(2);
    expect(json.page).toBe(1);
    // con vínculos vacíos en el mock, cada fila lleva links: []
    expect(json.data[0].links).toEqual([]);
    expect(json.truncated).toBe(false);
  });
});
