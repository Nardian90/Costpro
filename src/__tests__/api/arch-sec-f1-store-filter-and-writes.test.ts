import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ARCH-SEC-F1 (continuación) — Contrato de aislamiento multitenant del dominio
 * Servicios Recibidos y rutas de costeo: PARTE 2.
 *
 * Dos familias de regresión exigidas por el encargo SEC-F1+F2-001:
 *
 *  A) FILTRO EXPLÍCITO `received_services.store_id` (encargo §2.3): las tres
 *     rutas de costeo que consultan service_cost_distributions con join a
 *     received_services mediante el cliente ADMINISTRATIVO (sin RLS) deben
 *     acotar el join con `.eq('received_services.store_id', storeId)`. El
 *     alcance por product_id NO acota el lado del servicio: el aislamiento no
 *     puede depender de la consistencia de los datos de distribución.
 *
 *  B) ESCRITURA CROSS-STORE (encargo §2, pruebas obligatorias): un usuario de
 *     la tienda A no puede MODIFICAR ni ELIMINAR recursos de la tienda B por
 *     ninguna vía del dominio (PATCH/DELETE raíz, distribute, links), y el
 *     rechazo NO produce ninguna mutación de datos (no basta el 403 — se
 *     comprueban cero updates/inserts/deletes/RPCs). Cambiar los
 *     identificadores de la petición (service_id ajeno con store_id propio)
 *     no evade la autorización: la tienda REAL del servicio se resuelve en
 *     servidor.
 *
 * La lógica de roles.ts NO se mockea (semántica completa). Los mocks solo
 * instrumentan clientes Supabase (grabación de consultas y mutaciones).
 */

const mockSession = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  // withAuth: envuelve con la sesión mockeada (mismo patrón del test F1 parte 1).
  withAuth: (fn: any) => async (req: any) => {
    if (!mockSession.value) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    }
    return fn(req, { token: 't', user: mockSession.value });
  },
  // withStoreAccess: réplica fiel del contrato real (presencia de storeId +
  // canViewStore) usando la lógica REAL de roles.ts, importada en runtime.
  withStoreAccess: (fn: any) => async (req: any) => {
    if (!mockSession.value) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    }
    const { canViewStore } = await import('@/lib/roles');
    const url = new URL(req.url);
    let storeId = url.searchParams.get('storeId') || url.searchParams.get('store_id');
    if (!storeId && req.method !== 'GET') {
      try {
        const body = await req.clone().json();
        storeId = body?.store_id || body?.storeId;
      } catch {
        // body no JSON
      }
    }
    if (!storeId) {
      return new Response(JSON.stringify({ error: 'Se requiere storeId' }), { status: 400 });
    }
    if (!canViewStore(mockSession.value, storeId)) {
      return new Response(JSON.stringify({ error: 'No tienes acceso a esta tienda' }), { status: 403 });
    }
    return fn(req, { token: 't', user: mockSession.value });
  },
  AuthenticatedSession: {},
}));

vi.mock('@/lib/with-security', () => ({
  withSecurity: (fn: any) => fn,
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// ── Instrumentación de clientes Supabase ──────────────────────────────────
// Registro de TODA consulta (.from) con sus filtros eq, y de TODA mutación
// (update/delete/insert) y RPC. Las aserciones cross-store exigen CERO
// mutaciones y CERO consultas tras el rechazo.
const queryLog: Array<{
  table: string;
  eqCalls: Array<[string, any]>;
}> = [];
const mutationLog: Array<{ op: string; table: string; detail?: any }> = [];
const rpcLog: Array<{ fn: string; args: any }> = [];

let tableBehavior: Record<string, { list?: any; single?: any; maybeSingle?: any }> = {};
let rpcResults: Record<string, { data: any; error: any }> = {};

function instrumentedClient() {
  return {
    from(table: string) {
      const record = { table, eqCalls: [] as Array<[string, any]> };
      queryLog.push(record);
      const beh = tableBehavior[table] || {};
      const obj: any = {};
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit', 'not', 'or']) {
        obj[m] = (...args: any[]) => {
          if (m === 'eq') record.eqCalls.push([args[0], args[1]]);
          return obj;
        };
      }
      obj.maybeSingle = async () => beh.maybeSingle ?? { data: null, error: null };
      obj.single = async () => beh.single ?? { data: null, error: null };
      obj.then = (res?: any, rej?: any) =>
        Promise.resolve(beh.list ?? { data: [], error: null }).then(res, rej);
      obj.update = (patch: any) => {
        mutationLog.push({ op: 'update', table, detail: patch });
        return obj;
      };
      obj.delete = () => {
        mutationLog.push({ op: 'delete', table });
        return obj;
      };
      obj.insert = (rows: any) => {
        mutationLog.push({ op: 'insert', table, detail: rows });
        return Promise.resolve({ error: null }) as any;
      };
      return obj;
    },
    rpc(fn: string, args: any) {
      rpcLog.push({ fn, args });
      return Promise.resolve(rpcResults[fn] ?? { data: [], error: null });
    },
  };
}

let clientMock: any;

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => clientMock,
  getSupabaseAdmin: () => clientMock,
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => clientMock,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => clientMock,
}));

import { GET as GETEstructura } from '@/app/api/inventory/estructura-costo/route';
import { GET as GETCosteo } from '@/app/api/inventory/costeo-dinamico/route';
import { POST as POSTSimulate } from '@/app/api/inventory/costeo-dinamico/simulate/route';
import { PATCH as PATCHReceivedServices } from '@/app/api/received-services/route';
import { DELETE as DELETEReceivedServices } from '@/app/api/received-services/route';
import { POST as POSTDistribute } from '@/app/api/received-services/distribute/route';
import { POST as POSTLinks } from '@/app/api/received-services/links/route';

// ── Fixtures ───────────────────────────────────────────────────────────────
const STORE_A = 'a1111111-1111-4111-8111-111111111111';
const STORE_B = 'b2222222-2222-4222-8222-222222222222';
// Stores distintos por test para evitar el caché en memoria de costeo-dinamico.
const STORE_C1 = 'c1c1c1c1-1111-4111-8111-111111111111';
const STORE_C2 = 'c2c2c2c2-2222-4222-8222-222222222222';
const STORE_C3 = 'c3c3c3c3-3333-4333-8333-333333333333';
const STORE_C4 = 'c4c4c4c4-4444-4444-8444-444444444444';
const PRODUCT_A = 'd3333333-3333-4333-8333-333333333333';
const SERVICE_A = 'e4444444-4444-4444-8444-444444444444';
const SERVICE_B = 'f5555555-5555-4555-8555-555555555555';
const RECEIPT_A = 'a6666666-6666-4666-8666-666666666666';
const RECEIPT_B = 'b7777777-7777-4777-8777-777777777777';
const USER_ID = '1aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const PRODUCT_ROW = {
  id: PRODUCT_A, name: 'Producto A', stock_current: 5, cost_average: 10, price: 25, is_active: true,
};

/** Sesión con memberships activas. role de membership: encargado = gestión. */
function sessionWith(
  role: string,
  memberships: Array<{ store_id: string; role: string; status: string }>,
) {
  return { id: USER_ID, role, memberships } as any;
}
const MANAGER_A = sessionWith('encargado', [{ store_id: STORE_A, role: 'encargado', status: 'active' }]);
const CLERK_A = sessionWith('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]);

function makeGet(url: string): any {
  const req = new Request(url);
  (req as any).nextUrl = new URL(url);
  return req as any;
}

function makePost(url: string, body: unknown): any {
  const req = new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  (req as any).nextUrl = new URL(url);
  return req as any;
}

function makePatch(url: string, body: unknown): any {
  const req = new Request(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  (req as any).nextUrl = new URL(url);
  return req as any;
}

function makeDelete(url: string): any {
  const req = new Request(url, { method: 'DELETE' });
  (req as any).nextUrl = new URL(url);
  return req as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSession.value = null;
  // Las rutas del dominio construyen el cliente administrativo inline con
  // estas variables (createClient dinámico) — en test no hay .env real.
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://test-ref.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
  queryLog.length = 0;
  mutationLog.length = 0;
  rpcLog.length = 0;
  tableBehavior = {
    products: { list: { data: [PRODUCT_ROW], error: null }, maybeSingle: { data: PRODUCT_ROW, error: null } },
    exchange_rates: { list: { data: [{ rate: 420, rate_date: '2026-12-01', currency: 'USD' }], error: null } },
  };
  rpcResults = {
    set_received_service_status: { data: { ok: true }, error: null },
    delete_received_service_draft: { data: { ok: true }, error: null },
    calculate_service_distribution: { data: [], error: null },
    distribute_service_cost_v2: { data: { distributed_rows: 0 }, error: null },
  };
  clientMock = instrumentedClient();
});

/** ¿Algún .from() de la ejecución aplicó eq(column, value)? */
function sawEq(column: string, value: any): boolean {
  return queryLog.some(q => q.table === 'service_cost_distributions'
    && q.eqCalls.some(([c, v]) => c === column && v === value));
}

// ═══════════════════════════════════════════════════════════════════════════
// A) CONTRATO DE FILTRO EXPLÍCITO received_services.store_id (encargo §2.3)
// ═══════════════════════════════════════════════════════════════════════════

describe('filtro explícito received_services.store_id · estructura-costo', () => {
  it('consulta autorizada → el join a received_services queda acotado por store_id', async () => {
    mockSession.value = CLERK_A;
    const res = await GETEstructura(
      makeGet(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_A}`),
    );
    expect(res.status).toBe(200);
    // El filtro explícito del encargo §2.3:
    expect(sawEq('received_services.store_id', STORE_A)).toBe(true);
    // Y el acotado de recepciones de la sesión anterior sigue presente:
    expect(
      queryLog.some(q => q.table === 'receipt_items'
        && q.eqCalls.some(([c, v]) => c === 'receipts.store_id' && v === STORE_A)),
    ).toBe(true);
  });

  it('usuario de tienda A consulta tienda B → 403 y CERO consultas', async () => {
    mockSession.value = CLERK_A;
    const res = await GETEstructura(
      makeGet(`http://localhost:3000/api/inventory/estructura-costo?store_id=${STORE_B}`),
    );
    expect(res.status).toBe(403);
    expect(queryLog.length).toBe(0);
    expect(mutationLog.length).toBe(0);
  });
});

describe('filtro explícito received_services.store_id · costeo-dinamico (GET)', () => {
  it('consulta autorizada → join acotado por received_services.store_id', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_C1, role: 'clerk', status: 'active' }]);
    const res = await GETCosteo(
      makeGet(`http://localhost:3000/api/inventory/costeo-dinamico?store_id=${STORE_C1}`),
    );
    expect(res.status).toBe(200);
    expect(sawEq('received_services.store_id', STORE_C1)).toBe(true);
  });

  it('usuario sin membresía → 403 (withStoreAccess) y CERO consultas al dominio', async () => {
    mockSession.value = CLERK_A; // solo tienda A
    const res = await GETCosteo(
      makeGet(`http://localhost:3000/api/inventory/costeo-dinamico?store_id=${STORE_C2}`),
    );
    expect(res.status).toBe(403);
    expect(queryLog.length).toBe(0);
    expect(mutationLog.length).toBe(0);
  });
});

describe('filtro explícito received_services.store_id · costeo-dinamico/simulate (POST)', () => {
  it('simulación autorizada → join acotado por received_services.store_id', async () => {
    mockSession.value = sessionWith('clerk', [{ store_id: STORE_C3, role: 'clerk', status: 'active' }]);
    const res = await POSTSimulate(
      makePost('http://localhost:3000/api/inventory/costeo-dinamico/simulate', {
        store_id: STORE_C3,
        currency: 'USD',
        simulated_rate: 420,
      }),
    );
    expect(res.status).toBe(200);
    expect(sawEq('received_services.store_id', STORE_C3)).toBe(true);
  });

  it('simulación sobre tienda ajena → 403 y CERO consultas', async () => {
    mockSession.value = CLERK_A;
    const res = await POSTSimulate(
      makePost('http://localhost:3000/api/inventory/costeo-dinamico/simulate', {
        store_id: STORE_C4,
        currency: 'USD',
        simulated_rate: 420,
      }),
    );
    expect(res.status).toBe(403);
    expect(queryLog.length).toBe(0);
    expect(mutationLog.length).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// B) ESCRITURA CROSS-STORE — rechazada y SIN mutación de datos
// ═══════════════════════════════════════════════════════════════════════════

describe('PATCH /api/received-services · modificación cross-store', () => {
  it('gestor de A modifica servicio de A (cambio de estado) → RPC invocado (operativa legítima)', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_A, store_id: STORE_A }, error: null } };
    const res = await PATCHReceivedServices(
      makePatch('http://localhost:3000/api/received-services', {
        service_id: SERVICE_A,
        status: 'cancelled',
        reason: 'prueba',
      }),
    );
    expect(res.status).toBe(200);
    expect(rpcLog.some(r => r.fn === 'set_received_service_status')).toBe(true);
  });

  it('gestor de A intenta MODIFICAR servicio de B → 403 y CERO mutaciones/RPC', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_B, store_id: STORE_B }, error: null } };
    const res = await PATCHReceivedServices(
      makePatch('http://localhost:3000/api/received-services', {
        service_id: SERVICE_B,
        status: 'cancelled',
        reason: 'intento cross-store',
      }),
    );
    expect(res.status).toBe(403);
    expect(mutationLog.length).toBe(0);
    expect(rpcLog.length).toBe(0);
  });

  it('cambiar identificadores (action=void legacy sobre servicio de B) → 403 antes de cualquier UPDATE/DELETE', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_B, store_id: STORE_B }, error: null } };
    const res = await PATCHReceivedServices(
      makePatch('http://localhost:3000/api/received-services', {
        service_id: SERVICE_B,
        action: 'void',
        reason: 'intento anulación cross-store',
      }),
    );
    expect(res.status).toBe(403);
    // El 403 NO es suficiente: cero updates/deletes/inserts en TODA la tabla.
    expect(mutationLog.filter(m => m.table === 'received_services')).toHaveLength(0);
    expect(mutationLog.filter(m => m.table === 'service_cost_distributions')).toHaveLength(0);
    expect(mutationLog.filter(m => m.table === 'service_production_order_links')).toHaveLength(0);
  });

  it('clerk (solo lectura) no puede modificar ni de SU tienda (canManageStore)', async () => {
    mockSession.value = CLERK_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_A, store_id: STORE_A }, error: null } };
    const res = await PATCHReceivedServices(
      makePatch('http://localhost:3000/api/received-services', {
        service_id: SERVICE_A,
        status: 'cancelled',
      }),
    );
    expect(res.status).toBe(403);
    expect(mutationLog.length).toBe(0);
    expect(rpcLog.length).toBe(0);
  });
});

describe('DELETE /api/received-services · eliminación cross-store', () => {
  it('gestor de A elimina borrador de A → RPC invocado (operativa legítima)', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = {
      single: { data: { id: SERVICE_A, store_id: STORE_A, status: 'draft' }, error: null },
    };
    const res = await DELETEReceivedServices(
      makeDelete(`http://localhost:3000/api/received-services?service_id=${SERVICE_A}`),
    );
    expect(res.status).toBe(200);
    expect(rpcLog.some(r => r.fn === 'delete_received_service_draft')).toBe(true);
  });

  it('gestor de A intenta ELIMINAR borrador de B → 403 y CERO RPC/mutaciones', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = {
      single: { data: { id: SERVICE_B, store_id: STORE_B, status: 'draft' }, error: null },
    };
    const res = await DELETEReceivedServices(
      makeDelete(`http://localhost:3000/api/received-services?service_id=${SERVICE_B}`),
    );
    expect(res.status).toBe(403);
    expect(rpcLog.length).toBe(0);
    expect(mutationLog.length).toBe(0);
  });
});

describe('POST /api/received-services/distribute · distribución cross-store', () => {
  it('gestor de A distribuye servicio de A → operativa legítima (flujo legacy sin datos)', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_A, store_id: STORE_A }, error: null } };
    const res = await POSTDistribute(
      makePost('http://localhost:3000/api/received-services/distribute', { service_id: SERVICE_A }),
    );
    expect(res.status).toBe(200);
    expect(rpcLog.some(r => r.fn === 'calculate_service_distribution')).toBe(true);
  });

  it('gestor de A intenta distribuir servicio de B → 403 y CERO deletes/RPC/inserts', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.received_services = { single: { data: { id: SERVICE_B, store_id: STORE_B }, error: null } };
    const res = await POSTDistribute(
      makePost('http://localhost:3000/api/received-services/distribute', { service_id: SERVICE_B }),
    );
    expect(res.status).toBe(403);
    // Sin distribución: nada se borra ni recalcula de la tienda B.
    expect(mutationLog.filter(m => m.table === 'service_cost_distributions')).toHaveLength(0);
    expect(rpcLog.length).toBe(0);
    expect(mutationLog.filter(m => m.table === 'service_audit_log')).toHaveLength(0);
  });
});

describe('POST /api/received-services/links · vínculos cross-store', () => {
  it('miembro de A vincula servicio de A con recepción de A → insert (operativa legítima)', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.receipts = { maybeSingle: { data: { id: RECEIPT_A, store_id: STORE_A }, error: null } };
    tableBehavior.received_services = {
      maybeSingle: {
        data: { id: SERVICE_A, store_id: STORE_A, total_amount: 100, status: 'active', service_number: 'SRV-1' },
        error: null,
      },
    };
    const res = await POSTLinks(
      makePost('http://localhost:3000/api/received-services/links', {
        service_id: SERVICE_A,
        receipt_id: RECEIPT_A,
      }),
    );
    expect(res.status).toBe(201);
    expect(mutationLog.filter(m => m.op === 'insert' && m.table === 'service_reception_links')).toHaveLength(1);
  });

  it('miembro de A + recepción de B → recepción INVISIBLE bajo RLS de sesión → 404 y CERO inserts', async () => {
    mockSession.value = MANAGER_A;
    // Cliente de sesión: la recepción de B no se devuelve (RLS).
    tableBehavior.receipts = { maybeSingle: { data: null, error: null } };
    const res = await POSTLinks(
      makePost('http://localhost:3000/api/received-services/links', {
        service_id: SERVICE_A,
        receipt_id: RECEIPT_B,
      }),
    );
    expect(res.status).toBe(404);
    expect(mutationLog.filter(m => m.op === 'insert')).toHaveLength(0);
  });

  it('vínculo cruzado servicio B + recepción A (si la fila fuera visible) → 403 explícito y CERO inserts', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.receipts = { maybeSingle: { data: { id: RECEIPT_A, store_id: STORE_A }, error: null } };
    // Escenario de defensa en profundidad: RLS devuelve la fila del servicio
    // de B (p. ej. política permisiva) — el guard explícito de la ruta debe
    // prohibir el vínculo cruzado.
    tableBehavior.received_services = {
      maybeSingle: {
        data: { id: SERVICE_B, store_id: STORE_B, total_amount: 100, status: 'active', service_number: 'SRV-B' },
        error: null,
      },
    };
    const res = await POSTLinks(
      makePost('http://localhost:3000/api/received-services/links', {
        service_id: SERVICE_B,
        receipt_id: RECEIPT_A,
      }),
    );
    expect(res.status).toBe(403);
    expect(mutationLog.filter(m => m.op === 'insert')).toHaveLength(0);
  });

  it('servicio inactivo no se vincula → 409 y CERO inserts', async () => {
    mockSession.value = MANAGER_A;
    tableBehavior.receipts = { maybeSingle: { data: { id: RECEIPT_A, store_id: STORE_A }, error: null } };
    tableBehavior.received_services = {
      maybeSingle: {
        data: { id: SERVICE_A, store_id: STORE_A, total_amount: 100, status: 'draft', service_number: 'SRV-1' },
        error: null,
      },
    };
    const res = await POSTLinks(
      makePost('http://localhost:3000/api/received-services/links', {
        service_id: SERVICE_A,
        receipt_id: RECEIPT_A,
      }),
    );
    expect(res.status).toBe(409);
    expect(mutationLog.filter(m => m.op === 'insert')).toHaveLength(0);
  });
});
