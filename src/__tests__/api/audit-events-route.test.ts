/**
 * PILOT-008 — Ruta /api/audit/events: contratos estrechos, actor de sesión y
 * validación de tienda/recurso.
 * ============================================================================
 * withAuth real (patrón users-reset-password-authz): se mockean solo las
 * fronteras externas (getServerSession, admin client, cliente de sesión).
 * Cubre:
 *  - 401 sin sesión.
 *  - Union discriminada: type fuera del catálogo → 400.
 *  - Inyección de user_id/action/table_name desde el body → 400 (.strict).
 *  - rates_confirmed con tienda SIN membresía → 403 (storeId no es autoridad).
 *  - rates_confirmed válido → insert con action correcta, actor = sesión y
 *    metadata del contrato histórico.
 *  - sale_below_cost con producto ajeno/inexistente → 404.
 *  - sale_below_cost válido → insert con source 'client'.
 *  - Fallo del insert → 500 ERR_AUDIT_WRITE_FAILED (sin confirmación falsa).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from '@/app/api/audit/events/route';

const USER_ID = '8f1d2a34-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STORE = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const PRODUCT = 'aaaa1111-0000-4000-8000-000000000001';

// ─── Frontera 1: sesión ──────────────────────────────────────────────────────
const sessionValue = { value: null as any };
vi.mock('@/lib/auth', () => ({
  getServerSession: async () => sessionValue.value,
}));
vi.mock('@/lib/rls-middleware', () => ({
  activateTenantRLS: vi.fn(async () => {}),
}));

// ─── Frontera 2: admin client (enrichment + insert de auditoría) ────────────
const profileRole = { value: null as string | null };
const auditInserts: any[] = [];
const auditInsertResult = { error: null as any };
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({
    from: (table: string) => {
      if (table === 'audit_logs') {
        return {
          insert: (row: any) => {
            auditInserts.push(row);
            return auditInsertResult;
          },
        };
      }
      if (table === 'profiles') {
        const afterEq: any = {};
        const singleImpl = async () =>
          profileRole.value
            ? { data: { role: profileRole.value, roles: [profileRole.value] }, error: null }
            : { data: null, error: { message: 'no rows' } };
        afterEq.is = () => ({ single: singleImpl });
        afterEq.single = singleImpl;
        return { select: () => ({ eq: () => afterEq }) };
      }
      if (table === 'user_store_memberships') {
        const chain: any = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.then = (res?: any, rej?: any) =>
          Promise.resolve({
            data: sessionValue.value?.user?.memberships ?? [],
            error: null,
          }).then(res, rej);
        return chain;
      }
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

// ─── Frontera 3: cliente de sesión (verificación de producto) ───────────────
const productState = { data: null as any, error: null as any };
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: (table: string) => {
      if (table === 'products') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: async () => productState }),
            }),
          }),
        };
      }
      throw new Error(`tabla inesperada en sesión mock: ${table}`);
    },
  }),
}));

function mkSession(role = 'clerk', memberships: any[] = [{ store_id: STORE, role: 'clerk', status: 'active' }]) {
  return {
    user: { id: USER_ID, email: 't@t.com', role, memberships },
    token: 'test-token',
  };
}

function mkRequest(body?: unknown): Request {
  return new Request('http://localhost/api/audit/events', {
    method: 'POST',
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  }) as unknown as Request;
}

beforeEach(() => {
  vi.clearAllMocks();
  auditInserts.length = 0;
  auditInsertResult.error = null;
  sessionValue.value = null;
  profileRole.value = null;
  productState.data = null;
  productState.error = null;
});

describe('POST /api/audit/events — seguridad de la ruta estrecha', () => {
  it('sin sesión → 401', async () => {
    sessionValue.value = null;
    const res = await POST(mkRequest({ type: 'rates_confirmed', storeId: STORE, businessDay: '2026-12-06', rates: { USD: 420 } }) as any);
    expect(res.status).toBe(401);
    expect(auditInserts).toHaveLength(0);
  });

  it('type fuera del catálogo → 400 (no es un endpoint genérico)', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'evento_inventado', storeId: STORE }) as any);
    expect(res.status).toBe(400);
    expect(auditInserts).toHaveLength(0);
  });

  it('acción arbitraria inyectada → 400 (schema .strict: action no admitido)', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({
      type: 'rates_confirmed', storeId: STORE, businessDay: '2026-12-06',
      rates: { USD: 420 }, action: 'CREATE_SALE', table_name: 'transactions', user_id: 'otro-user',
    }) as any);
    expect(res.status).toBe(400);
    expect(auditInserts).toHaveLength(0);
  });

  it('rates_confirmed con tienda SIN membresía → 403 (storeId del navegador no es autoridad)', async () => {
    sessionValue.value = mkSession('clerk', []); // sin membresías
    profileRole.value = 'clerk';
    const res = await POST(mkRequest({ type: 'rates_confirmed', storeId: STORE, businessDay: '2026-12-06', rates: { USD: 420 } }) as any);
    expect(res.status).toBe(403);
    expect(auditInserts).toHaveLength(0);
  });

  it('rates_confirmed válido → insert con actor de la SESIÓN (no del body) y metadata histórica', async () => {
    sessionValue.value = mkSession();
    profileRole.value = 'clerk';
    const res = await POST(mkRequest({
      type: 'rates_confirmed', storeId: STORE, businessDay: '2026-12-06',
      rates: { USD: 420, MLC: 220 }, reason: null,
    }) as any);
    expect(res.status).toBe(201);
    expect(auditInserts).toHaveLength(1);
    const row = auditInserts[0];
    expect(row.action).toBe('rates_confirmed');
    expect(row.user_id).toBe(USER_ID); // actor = sesión
    expect(row.store_id).toBe(STORE);
    expect(row.table_name).toBe('store_exchange_rates');
    expect(row.metadata.business_day).toBe('2026-12-06');
    expect(row.metadata.rates).toEqual({ USD: 420, MLC: 220 });
  });

  it('rates_confirmed con businessDay inválido → 400', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'rates_confirmed', storeId: STORE, businessDay: '06/12/2026', rates: { USD: 420 } }) as any);
    expect(res.status).toBe(400);
  });

  it('rates_confirmed con tasa ≤ 0 → 400', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'rates_confirmed', storeId: STORE, businessDay: '2026-12-06', rates: { USD: -5 } }) as any);
    expect(res.status).toBe(400);
  });

  it('sale_below_cost con producto INEXISTENTE en la tienda → 404 sin insert', async () => {
    sessionValue.value = mkSession();
    productState.data = null;
    productState.error = null;
    const res = await POST(mkRequest({ type: 'sale_below_cost', productId: PRODUCT, storeId: STORE, price: 50, cost: 80 }) as any);
    expect(res.status).toBe(404);
    expect(auditInserts).toHaveLength(0);
  });

  it('sale_below_cost válido → insert con source client y margin correcto', async () => {
    sessionValue.value = mkSession();
    productState.data = { id: PRODUCT, store_id: STORE };
    const res = await POST(mkRequest({ type: 'sale_below_cost', productId: PRODUCT, storeId: STORE, price: 50, cost: 80 }) as any);
    expect(res.status).toBe(201);
    expect(auditInserts).toHaveLength(1);
    const row = auditInserts[0];
    expect(row.action).toBe('sale_below_cost');
    expect(row.user_id).toBe(USER_ID);
    expect(row.record_id).toBe(PRODUCT);
    expect(row.metadata.source).toBe('client');
    expect(row.metadata.margin).toBe(-30);
  });

  it('sale_below_cost con price >= cost → 400 (el evento exige la condición)', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'sale_below_cost', productId: PRODUCT, storeId: STORE, price: 90, cost: 80 }) as any);
    expect(res.status).toBe(400);
    expect(auditInserts).toHaveLength(0);
  });

  it('sale_negative_rejected válido → insert con source client y sin record_id', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'sale_negative_rejected', storeId: STORE, total: -1500, itemCount: 3 }) as any);
    expect(res.status).toBe(201);
    const row = auditInserts[0];
    expect(row.action).toBe('sale_negative_rejected');
    expect(row.record_id).toBeNull();
    expect(row.metadata.total).toBe(-1500);
    expect(row.metadata.source).toBe('client');
  });

  it('sale_negative_rejected con total positivo → 400', async () => {
    sessionValue.value = mkSession();
    const res = await POST(mkRequest({ type: 'sale_negative_rejected', storeId: STORE, total: 100, itemCount: 3 }) as any);
    expect(res.status).toBe(400);
  });

  it('fallo del insert de auditoría → 500 ERR_AUDIT_WRITE_FAILED (sin confirmación falsa)', async () => {
    sessionValue.value = mkSession();
    auditInsertResult.error = { message: 'audit table down', code: 'XX000' };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(mkRequest({ type: 'sale_negative_rejected', storeId: STORE, total: -1500, itemCount: 3 }) as any);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_AUDIT_WRITE_FAILED');
    errSpy.mockRestore();
  });
});
