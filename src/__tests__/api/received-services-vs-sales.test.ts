/**
 * MISIÓN 2026-12-04 · API /api/received-services/vs-sales
 *
 * Contrato del análisis diario Servicios vs. Ventas:
 *  · Servicios: status='active' + rango por service_date (fecha de negocio)
 *    + filtro opcional de tipos.
 *  · Ventas: status='completed' dentro de la ventana ISO de días de negocio
 *    (America/Havana vía businessDayWindow) — cada venta cuenta UNA vez.
 *  · Equivalente CUP: Σ payment_transactions.amount_cup; fallback legacy.
 *  · Respuesta: días agregados + totales del período + % global + warnings.
 *  · Autorización: withAuth + canViewStore (RLS de lectura agregada).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET } from '@/app/api/received-services/vs-sales/route';

const mockSession = { value: null as any };
const canViewStoreMock = { value: true as boolean };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, { token: 't', user: mockSession.value }),
  AuthenticatedSession: {},
}));

vi.mock('@/lib/roles', () => ({
  canViewStore: () => canViewStoreMock.value,
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => dbMock.client,
}));

const UUID_STORE = '11111111-1111-1111-1111-111111111111';
const UUID_TYPE_COMISION = '22222222-2222-2222-2222-222222222222';

/**
 * Mock CONSCIENTE DE TABLA: received_services → services; transactions →
 * ventas (con payment_transactions embebidos); stores → nombre.
 */
function makeTableDb(tables: Record<string, { rows?: any[]; count?: number; single?: any }>) {
  const state: any = { appliedByTable: {} as Record<string, Array<{ op: string; args: any[] }>> };
  const makeChain = (table: string): any => {
    const chain: any = {};
    const record = (op: string, args?: any[]) => {
      state.appliedByTable[table] = state.appliedByTable[table] || [];
      state.appliedByTable[table].push({ op, args: args ?? [] });
      return chain;
    };
    chain.from = (t: string) => makeChain(t);
    chain.select = (...a: any[]) => record('select', a);
    chain.eq = (...a: any[]) => record('eq', a);
    chain.gte = (...a: any[]) => record('gte', a);
    chain.lte = (...a: any[]) => record('lte', a);
    chain.in = (...a: any[]) => record('in', a);
    chain.order = (...a: any[]) => record('order', a);
    chain.limit = (...a: any[]) => record('limit', a);
    chain.maybeSingle = async () => ({ data: tables[table]?.single ?? null, error: null });
    chain.then = (res?: any, rej?: any) =>
      Promise.resolve({ data: tables[table]?.rows ?? [], error: null, count: tables[table]?.count ?? 0 }).then(res, rej);
    return chain;
  };
  return { client: makeChain('received_services'), state };
}

const dbMock = {} as any;

function makeReq(query: Record<string, string>) {
  const params = new URLSearchParams(query);
  return new Request(`http://localhost/api/received-services/vs-sales?${params.toString()}`) as any;
}

beforeEach(() => {
  mockSession.value = { id: 'user-1', role: 'admin' };
  canViewStoreMock.value = true;
});

describe('GET /api/received-services/vs-sales — autorización y validación', () => {
  it('sin acceso a la tienda → 403', async () => {
    canViewStoreMock.value = false;
    const db = makeTableDb({});
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31' }));
    expect(res.status).toBe(403);
  });

  it('rango inválido → 400; período > 400 días → 400', async () => {
    const db = makeTableDb({});
    dbMock.client = db.client;
    const r1 = await GET(makeReq({ store_id: UUID_STORE, from: '2026-13-01', to: '2026-12-31' }));
    expect(r1.status).toBe(400);
    const r2 = await GET(makeReq({ store_id: UUID_STORE, from: '2024-01-01', to: '2026-12-31' }));
    expect(r2.status).toBe(400);
  });

  it('type_ids inválido → 400', async () => {
    const db = makeTableDb({});
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31', type_ids: 'zzz' }));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/received-services/vs-sales — criterios y cálculo', () => {
  const services = [
    // 01/12: 12.500 CUP (Comisión)
    { id: 's1', service_date: '2026-12-01', service_type_id: UUID_TYPE_COMISION, service_type_name: 'Comisión', total_amount: 12500, currency: 'CUP', exchange_rate: null },
    // 02/12: 8.000 CUP (Aduana)
    { id: 's2', service_date: '2026-12-02', service_type_id: 't2', service_type_name: 'Aduana', total_amount: 8000, currency: 'CUP', exchange_rate: null },
    // 03/12: 100 USD × 680 + 200 CUP
    { id: 's3', service_date: '2026-12-03', service_type_id: 't3', service_type_name: 'Transporte', total_amount: 100, currency: 'USD', exchange_rate: 680 },
    { id: 's4', service_date: '2026-12-03', service_type_id: 't3', service_type_name: 'Transporte', total_amount: 200, currency: 'CUP', exchange_rate: null },
  ];
  const transactions = [
    // 01/12: dos ventas (10.000 + 140.000) — cada venta cuenta UNA vez
    { id: 'tx1', completed_at: '2026-12-01T18:00:00Z', sale_currency: 'CUP', cash_amount: 10000, transfer_amount: 0, zelle_amount: 0, total_amount: 10000, payment_transactions: [{ amount_cup: 10000, currency: 'CUP' }] },
    { id: 'tx2', completed_at: '2026-12-01T23:00:00Z', sale_currency: 'CUP', cash_amount: 140000, transfer_amount: 0, zelle_amount: 0, total_amount: 140000, payment_transactions: [{ amount_cup: 140000, currency: 'CUP' }] },
    // 02/12: una venta 100.000
    { id: 'tx3', completed_at: '2026-12-02T16:00:00Z', sale_currency: 'CUP', cash_amount: 100000, transfer_amount: 0, zelle_amount: 0, total_amount: 100000, payment_transactions: [{ amount_cup: 100000, currency: 'CUP' }] },
    // 03/12: venta 120.000
    { id: 'tx4', completed_at: '2026-12-03T20:00:00Z', sale_currency: 'CUP', cash_amount: 120000, transfer_amount: 0, zelle_amount: 0, total_amount: 120000, payment_transactions: [{ amount_cup: 120000, currency: 'CUP' }] },
  ];

  it('aplica status=active en servicios y status=completed en ventas con ventana de negocio', async () => {
    const db = makeTableDb({
      received_services: { rows: services },
      transactions: { rows: transactions },
      stores: { single: { name: 'Tienda Central' } },
    });
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-03' }));
    expect(res.status).toBe(200);
    const svcOps = db.state.appliedByTable['received_services'];
    expect(svcOps.some((a: any) => a.op === 'eq' && a.args[0] === 'status' && a.args[1] === 'active')).toBe(true);
    const gte = svcOps.find((a: any) => a.op === 'gte');
    expect(gte.args[0]).toBe('service_date');
    const txOps = db.state.appliedByTable['transactions'];
    expect(txOps.some((a: any) => a.op === 'eq' && a.args[0] === 'status' && a.args[1] === 'completed')).toBe(true);
    // Ventana ISO de negocio: PILOT-005 (regla oficial IANA 2026f — Cuba sin
    // retroceso 2026-11-01, UTC−4 continuo hasta 2027-11-07): el inicio del
    // 01/12 es 2026-12-01T04:00:00Z y el FIN del 03/12 es 2026-12-04T03:59:59.999Z
    // (la ventana cubre el día completo de negocio, no el día UTC). La
    // expectativa anterior (UTC−5 → 05:00Z) codificaba el tzdata atrasado del
    // runtime — corregida por la autoridad temporal versionada.
    const txGte = txOps.find((a: any) => a.op === 'gte');
    expect(txGte.args[1]).toBe('2026-12-01T04:00:00.000Z');
    const txLte = txOps.find((a: any) => a.op === 'lte');
    expect(txLte.args[1]).toBe('2026-12-04T03:59:59.999Z');
  });

  it('ejemplo de la misión: % diario y global correctos (12.500/150.000 = 8.33%)', async () => {
    const db = makeTableDb({
      received_services: { rows: services },
      transactions: { rows: transactions },
      stores: { single: { name: 'Tienda Central' } },
    });
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-03' }));
    const json = await res.json();
    const d1 = json.days.find((x: any) => x.date === '2026-12-01');
    expect(d1.servicesCup).toBe(12500);
    expect(d1.salesCup).toBe(150000); // 10.000 + 140.000 — la venta NO se duplica por pagos
    // % diario del día 1
    expect(d1.servicesCup / d1.salesCup * 100).toBeCloseTo(8.333, 2);
    // Día 3: servicios 100×680 + 200 = 68.200; ventas 120.000
    const d3 = json.days.find((x: any) => x.date === '2026-12-03');
    expect(d3.servicesCup).toBe(68200);
    expect(d3.salesCup).toBe(120000);
    // Globales del período: Σ servicios / Σ ventas (no promedio diario)
    expect(json.totals.servicesCup).toBe(88700);
    expect(json.totals.salesCup).toBe(370000);
    expect(json.totals.percent).toBeCloseTo(23.97, 2);
    expect(json.store.name).toBe('Tienda Central');
    expect(json.warnings.salesWithoutRateCount).toBe(0);
  });

  it('filtro por tipo de servicio: scopa los servicios, las ventas quedan completas', async () => {
    const db = makeTableDb({
      received_services: { rows: [services[0]] }, // solo Comisión
      transactions: { rows: transactions },
      stores: { single: { name: 'Tienda Central' } },
    });
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-03', type_ids: UUID_TYPE_COMISION }));
    const json = await res.json();
    const inOp = db.state.appliedByTable['received_services'].find((a: any) => a.op === 'in');
    expect(inOp.args).toEqual(['service_type_id', [UUID_TYPE_COMISION]]);
    // Solo la Comisión (12.500) entra en «Total de servicios»; las VENTAS no cambian
    expect(json.totals.servicesCup).toBe(12500);
    expect(json.totals.salesCup).toBe(370000);
  });

  it('venta legacy USD sin tasa → excluida del CUP y avisada (sin % engañoso)', async () => {
    const db = makeTableDb({
      received_services: { rows: [services[1]] }, // 8.000 CUP el 02/12
      transactions: {
        rows: [
          { id: 'txL1', completed_at: '2026-12-02T16:00:00Z', sale_currency: 'USD', sale_exchange_rate: null, cash_amount: 100, transfer_amount: 0, zelle_amount: 0, total_amount: 100, payment_transactions: [] },
          { id: 'txL2', completed_at: '2026-12-02T17:00:00Z', sale_currency: 'CUP', cash_amount: 5000, transfer_amount: 0, zelle_amount: 0, total_amount: 5000, payment_transactions: [] },
        ],
      },
      stores: { single: { name: 'Tienda Central' } },
    });
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-31' }));
    const json = await res.json();
    expect(json.warnings.salesWithoutRateCount).toBe(1);
    expect(json.warnings.message).toContain('sin tasa de cambio válida');
    // Solo la venta legacy CUP (5.000) entra al total; la USD sin tasa NO
    expect(json.totals.salesCup).toBe(5000);
  });

  it('atribución por día de NEGOCIO: venta 00:30 UTC en diciembre pertenece al día anterior (Habana UTC−5)', async () => {
    const db = makeTableDb({
      received_services: { rows: [{ id: 's', service_date: '2026-12-02', total_amount: 1, currency: 'CUP', exchange_rate: null }] },
      transactions: { rows: [
        // 02/12 00:30 UTC = 01/12 19:30 Habana → venta del 01/12
        { id: 'tx', completed_at: '2026-12-02T00:30:00Z', sale_currency: 'CUP', cash_amount: 999, transfer_amount: 0, zelle_amount: 0, total_amount: 999, payment_transactions: [{ amount_cup: 999, currency: 'CUP' }] },
      ] },
      stores: { single: { name: 'T' } },
    });
    dbMock.client = db.client;
    const res = await GET(makeReq({ store_id: UUID_STORE, from: '2026-12-01', to: '2026-12-03' }));
    const json = await res.json();
    const d1 = json.days.find((x: any) => x.date === '2026-12-01');
    expect(d1.salesCup).toBe(999);
    const d2 = json.days.find((x: any) => x.date === '2026-12-02');
    expect(d2.salesCup).toBe(0); // el día 02 no recibe la venta nocturna
  });
});
