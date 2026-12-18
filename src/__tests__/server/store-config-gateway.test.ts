/**
 * ADNEGOCIO-GW-F6A-001 — Tests de la puerta de datos Store Config.
 * ============================================================================
 * Unit tests de la puerta del dominio Configuración (F6a — apertura de OLA 3):
 *  - Contratos Zod (validación de entrada por operación).
 *  - Suscripción: política SEC-005 replicada server-side (solo admin cambia
 *    plan), enum vivo plan_t, conteo de membresías por status='active'.
 *  - Claves IA: scoping de propiedad (id ajeno → 404), listado SIN material
 *    de clave, alta vía RPC canónico con bloqueo de ACL certificada (503
 *    ERR_SAVE_UNAVAILABLE), auditoría de cada operación.
 *  - Impuestos: política RLS espejada (canManageStore), filtro id+tienda en
 *    el origen (id ajeno → 404), auditoría con store_id.
 *  - http.ts: traducción de StoreConfigError/ZodError a respuestas ERR_*.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks hoisted ───────────────────────────────────────────────────────────
const h = vi.hoisted(() => ({
  fromMock: vi.fn(),
  rpcMock: vi.fn(),
  adminFromMock: vi.fn(),
  session: null as unknown as {
    user: {
      id: string;
      role: string;
      memberships?: Array<{ store_id: string; role: string; status: string }>;
    };
    token: string;
  },
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({ from: h.fromMock, rpc: h.rpcMock }),
}));

// Auditoría con cliente admin (patrón PILOT-002) — mock aparte para verificar
// las filas de auditoría sin tocar la BD.
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({ from: h.adminFromMock }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  storeConfigCtx,
  getSubscriptionPlan,
  changeOwnPlan,
  listAiKeys,
  createAiKey,
  updateAiKey,
  deleteAiKey,
  listTaxConfigurations,
  toggleTaxConfiguration,
} from '@/server/store-config/service';
import {
  StoreConfigError,
  changeOwnPlanSchema,
  createAiKeySchema,
  updateAiKeySchema,
  toggleTaxConfigurationSchema,
} from '@/server/store-config/contracts';
import { storeConfigErrorResponse } from '@/server/store-config/http';
import type { AuthenticatedSession } from '@/lib/auth-middleware';

// ── Fixtures ────────────────────────────────────────────────────────────────
const USER_ID = '22222222-2222-2222-2222-222222222222';
const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const STORE_B = '99999999-9999-9999-9999-999999999999'; // tienda ajena
const KEY_ID = 'aaaaaaaa-1111-2222-3333-444444444444';
const TAX_ID = 'bbbbbbbb-1111-2222-3333-444444444444';

function makeSession(role: string, memberships?: Array<{ store_id: string; role: string; status: string }>): AuthenticatedSession {
  return {
    user: { id: USER_ID, role: role as never, memberships: (memberships ?? []) as never },
    token: 'test-token',
  } as unknown as AuthenticatedSession;
}

type Call = { method: string; args: unknown[] };
type Final = { data?: unknown; error?: unknown; count?: number | null };

/** Query builder mock THENABLE en cada paso (como supabase-js). */
function makeChain(final: Final | ((calls: Call[]) => Final)) {
  const calls: Call[] = [];
  const resolveFinal = (): Final => (typeof final === 'function' ? final(calls) : final);
  const builder: any = new Proxy({} as any, {
    get(_t, method: string) {
      if (method === 'then') {
        return (onFulfilled: any, onRejected: any) =>
          Promise.resolve(resolveFinal()).then(onFulfilled, onRejected);
      }
      if (method === 'catch') {
        return (onRejected: any) => Promise.resolve(resolveFinal()).catch(onRejected);
      }
      return (...args: unknown[]) => {
        calls.push({ method, args });
        if (method === 'maybeSingle' || method === 'single') {
          return Promise.resolve(resolveFinal());
        }
        return builder;
      };
    },
  });
  return { builder, calls };
}

/** Instala un mock por tabla; registra las llamadas para inspección. */
const installed: Record<string, { builder: any; calls: Call[] }> = {};
function installFrom(table: string, final: Final | ((calls: Call[]) => Final)) {
  const c = makeChain(final);
  installed[table] = c;
  return c.builder;
}

function installAdminInsert(final?: Record<string, Final>) {
  h.adminFromMock.mockImplementation((table: string) => {
    if (final && table in final) return installFrom(table, final[table]);
    if (table === 'audit_logs') return installFrom('audit_logs', { data: null, error: null });
    return installFrom(table, { data: null, error: null });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.fromMock.mockReset();
  h.rpcMock.mockReset();
  h.adminFromMock.mockReset();
  Object.keys(installed).forEach((k) => delete installed[k]);
  installAdminInsert();
});

// ── Contratos ───────────────────────────────────────────────────────────────

describe('ADNEGOCIO-GW-F6A-001 · contratos Zod', () => {
  it('changeOwnPlanSchema acepta el enum vivo plan_t y rechaza el histórico divergente', () => {
    expect(changeOwnPlanSchema.parse({ plan: 'free' })).toEqual({ plan: 'free' });
    expect(changeOwnPlanSchema.parse({ plan: 'enterprise' })).toEqual({ plan: 'enterprise' });
    expect(() => changeOwnPlanSchema.parse({ plan: 'basico' })).toThrow();
    expect(() => changeOwnPlanSchema.parse({ plan: 'pro', user_id: USER_ID })).toThrow();
  });

  it('createAiKeySchema valida proveedor, etiqueta y material de la clave', () => {
    expect(createAiKeySchema.parse({ provider: 'glm', api_key: 'sk-test-123456' })).toEqual({
      provider: 'glm',
      api_key: 'sk-test-123456',
    });
    expect(() => createAiKeySchema.parse({ provider: 'openai', api_key: 'sk-test' })).toThrow();
    expect(() => createAiKeySchema.parse({ provider: 'glm', api_key: 'short' })).toThrow();
    expect(() => createAiKeySchema.parse({ provider: 'glm', api_key: 'k'.repeat(501) })).toThrow();
  });

  it('updateAiKeySchema exige id y al menos un campo', () => {
    expect(updateAiKeySchema.parse({ id: KEY_ID, is_active: false })).toEqual({ id: KEY_ID, is_active: false });
    expect(() => updateAiKeySchema.parse({ id: KEY_ID })).toThrow();
    expect(() => updateAiKeySchema.parse({ id: 'no-uuid', is_active: true })).toThrow();
  });

  it('toggleTaxConfigurationSchema exige uuid de impuesto, tienda y booleano', () => {
    expect(toggleTaxConfigurationSchema.parse({ id: TAX_ID, storeId: STORE_A, is_active: true })).toBeTruthy();
    expect(() => toggleTaxConfigurationSchema.parse({ id: TAX_ID, storeId: STORE_A, is_active: 'yes' })).toThrow();
    expect(() => toggleTaxConfigurationSchema.parse({ id: TAX_ID, storeId: 'x', is_active: true })).toThrow();
  });
});

// ── Suscripción ──────────────────────────────────────────────────────────────

describe('ADNEGOCIO-GW-F6A-001 · suscripción (profiles.plan)', () => {
  it('getSubscriptionPlan devuelve plan, conteo por status=active y límite del perfil', async () => {
    h.fromMock.mockImplementation((table: string) => {
      if (table === 'profiles')
        return installFrom('profiles', { data: { plan: 'pro', max_stores_limit: 3 }, error: null });
      if (table === 'user_store_memberships')
        return installFrom('user_store_memberships', { count: 2, error: null });
      return installFrom(table, { data: null, error: null });
    });

    const info = await getSubscriptionPlan(storeConfigCtx(makeSession('clerk')));
    expect(info).toEqual({ plan: 'pro', store_count: 2, max_stores_limit: 3 });

    // El conteo usa la columna viva (status), no is_active (inexistente).
    const mCalls = installed['user_store_memberships'].calls;
    expect(mCalls.some((c) => c.method === 'eq' && c.args[0] === 'status' && c.args[1] === 'active')).toBe(true);
  });

  it('changeOwnPlan rechaza a un no-admin con 403 ERR_PLAN_ADMIN_ONLY (política SEC-005 espejada)', async () => {
    h.fromMock.mockImplementation(() =>
      installFrom('profiles', { data: { plan: 'free', role: 'clerk' }, error: null }),
    );

    await expect(
      changeOwnPlan(storeConfigCtx(makeSession('clerk')), { plan: 'pro' }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_PLAN_ADMIN_ONLY' });

    // Sin escritura: ninguna llamada update sobre profiles.
    expect(installed['profiles'].calls.some((c) => c.method === 'update')).toBe(false);
  });

  it('changeOwnPlan es idempotente: mismo plan → updated:false sin escribir', async () => {
    h.fromMock.mockImplementation(() =>
      installFrom('profiles', { data: { plan: 'pro', role: 'admin' }, error: null }),
    );

    const result = await changeOwnPlan(storeConfigCtx(makeSession('admin')), { plan: 'pro' });
    expect(result).toEqual({ plan: 'pro', updated: false });
    expect(installed['profiles'].calls.some((c) => c.method === 'update')).toBe(false);
  });

  it('changeOwnPlan admin → actualiza su propio perfil y audita el cambio', async () => {
    h.fromMock.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return installFrom('profiles', (calls) => {
          if (calls.some((c) => c.method === 'update')) {
            return { data: { plan: 'enterprise' }, error: null };
          }
          return { data: { plan: 'free', role: 'admin' }, error: null };
        });
      }
      return installFrom(table, { data: null, error: null });
    });

    const result = await changeOwnPlan(storeConfigCtx(makeSession('admin')), { plan: 'enterprise' });
    expect(result).toEqual({ plan: 'enterprise', updated: true });

    const upd = installed['profiles'].calls.find((c) => c.method === 'update');
    expect(upd?.args[0]).toEqual({ plan: 'enterprise' });

    const auditCalls = installed['audit_logs'].calls;
    const insert = auditCalls.find((c) => c.method === 'insert');
    const row = insert?.args[0] as any;
    expect(row.action).toBe('store_config_plan_changed');
    expect(row.table_name).toBe('profiles');
    expect(row.record_id).toBe(USER_ID);
    expect(row.metadata).toEqual({ from: 'free', to: 'enterprise' });
  });

  it('changeOwnPlan traduce el 42501 del trigger SEC-005 (carrera de rol) a 403', async () => {
    h.fromMock.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return installFrom('profiles', (calls) => {
          if (calls.some((c) => c.method === 'update')) {
            return { data: null, error: { code: '42501', message: 'COSTPRO_GUARD: plan' } };
          }
          return { data: { plan: 'free', role: 'admin' }, error: null };
        });
      }
      return installFrom(table, { data: null, error: null });
    });

    await expect(
      changeOwnPlan(storeConfigCtx(makeSession('admin')), { plan: 'pro' }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

// ── Claves IA ────────────────────────────────────────────────────────────────

describe('ADNEGOCIO-GW-F6A-001 · claves IA (ai_api_keys)', () => {
  it('listAiKeys filtra por user_id de la sesión y NUNCA selecciona material de clave', async () => {
    h.fromMock.mockImplementation(() =>
      installFrom('ai_api_keys', { data: [{ id: KEY_ID, provider: 'glm', label: 'x', is_active: true }], error: null }),
    );

    const { keys } = await listAiKeys(storeConfigCtx(makeSession('clerk')));
    expect(keys).toHaveLength(1);

    const sel = installed['ai_api_keys'].calls.find((c) => c.method === 'select');
    expect(String(sel?.args[0])).not.toContain('api_key_encrypted');
    expect(installed['ai_api_keys'].calls.some((c) => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === USER_ID)).toBe(true);
  });

  it('createAiKey traduce el bloqueo de la ACL certificada a 503 ERR_SAVE_UNAVAILABLE', async () => {
    h.rpcMock.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Searched for the function public.save_ai_api_key' } });

    await expect(
      createAiKey(storeConfigCtx(makeSession('clerk')), { provider: 'glm', api_key: 'sk-test-123456' }),
    ).rejects.toMatchObject({ status: 503, code: 'ERR_SAVE_UNAVAILABLE' });
  });

  it('createAiKey exitoso llama al RPC canónico y devuelve metadatos (sin clave)', async () => {
    h.rpcMock.mockResolvedValue({ data: KEY_ID, error: null });
    h.fromMock.mockImplementation(() =>
      installFrom('ai_api_keys', {
        data: { id: KEY_ID, provider: 'glm', label: 'Mi key', is_active: true, created_at: '2026-12-18', updated_at: '2026-12-18' },
        error: null,
      }),
    );

    const { key } = await createAiKey(storeConfigCtx(makeSession('clerk')), {
      provider: 'glm',
      label: 'Mi key',
      api_key: 'sk-test-123456',
    });
    expect(key.id).toBe(KEY_ID);
    expect(key).not.toHaveProperty('api_key');
    expect(key).not.toHaveProperty('api_key_encrypted');

    expect(h.rpcMock).toHaveBeenCalledWith('save_ai_api_key', {
      p_provider: 'glm',
      p_api_key: 'sk-test-123456',
      p_label: 'Mi key',
    });

    const insert = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    expect((insert?.args[0] as any).action).toBe('ai_key_created');
  });

  it('createAiKey con label ausente pasa p_label=null (default del contrato)', async () => {
    h.rpcMock.mockResolvedValue({ data: KEY_ID, error: null });
    h.fromMock.mockImplementation(() => installFrom('ai_api_keys', { data: { id: KEY_ID, provider: 'glm', label: null, is_active: true }, error: null }));

    await createAiKey(storeConfigCtx(makeSession('clerk')), { provider: 'glm', api_key: 'sk-test-123456' });
    expect(h.rpcMock).toHaveBeenCalledWith('save_ai_api_key', {
      p_provider: 'glm',
      p_api_key: 'sk-test-123456',
      p_label: null,
    });
  });

  it('updateAiKey con id ajeno (0 filas) → 404 ERR_NOT_FOUND, sin éxito silencioso', async () => {
    h.fromMock.mockImplementation(() => installFrom('ai_api_keys', { data: null, error: null }));

    await expect(
      updateAiKey(storeConfigCtx(makeSession('clerk')), { id: KEY_ID, is_active: false }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });

  it('updateAiKey exitoso filtra por id+user_id, toca updated_at y audita', async () => {
    h.fromMock.mockImplementation(() =>
      installFrom('ai_api_keys', {
        data: { id: KEY_ID, provider: 'glm', label: 'renamed', is_active: false },
        error: null,
      }),
    );

    const { key } = await updateAiKey(storeConfigCtx(makeSession('clerk')), { id: KEY_ID, label: 'renamed', is_active: false });
    expect(key.label).toBe('renamed');

    const calls = installed['ai_api_keys'].calls;
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === USER_ID)).toBe(true);
    const upd = calls.find((c) => c.method === 'update');
    expect((upd?.args[0] as any).updated_at).toBeTruthy();
    expect((upd?.args[0] as any).label).toBe('renamed');

    const insert = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    expect((insert?.args[0] as any).action).toBe('ai_key_updated');
  });

  it('deleteAiKey con id ajeno → 404; exitoso audita el borrado', async () => {
    h.fromMock.mockImplementation(() => installFrom('ai_api_keys', { data: [], error: null }));
    await expect(
      deleteAiKey(storeConfigCtx(makeSession('clerk')), { id: KEY_ID }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });

    h.fromMock.mockImplementation(() => installFrom('ai_api_keys', { data: [{ id: KEY_ID }], error: null }));
    const result = await deleteAiKey(storeConfigCtx(makeSession('clerk')), { id: KEY_ID });
    expect(result).toEqual({ deleted: true });

    const insert = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    expect((insert?.args[0] as any).action).toBe('ai_key_deleted');
  });
});

// ── Impuestos ────────────────────────────────────────────────────────────────

describe('ADNEGOCIO-GW-F6A-001 · impuestos (tax_configurations)', () => {
  it('listTaxConfigurations sin acceso a la tienda → 403', async () => {
    await expect(
      listTaxConfigurations(storeConfigCtx(makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }])), STORE_B),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });

  it('listTaxConfigurations con membresía devuelve los impuestos de la tienda', async () => {
    h.fromMock.mockImplementation(() =>
      installFrom('tax_configurations', {
        data: [{ id: TAX_ID, name: 'IVA 10%', type: 'percentage', value: 10, min_exempt: 0, is_active: true }],
        error: null,
      }),
    );

    const { taxes } = await listTaxConfigurations(
      storeConfigCtx(makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }])),
      STORE_A,
    );
    expect(taxes[0].name).toBe('IVA 10%');
    expect(installed['tax_configurations'].calls.some((c) => c.method === 'eq' && c.args[0] === 'store_id' && c.args[1] === STORE_A)).toBe(true);
  });

  it('toggleTaxConfiguration exige rol de gestión en la tienda (espejo de la política RLS)', async () => {
    // clerk NO puede gestionar (RLS: admin/manager/encargado).
    await expect(
      toggleTaxConfiguration(
        storeConfigCtx(makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }])),
        { id: TAX_ID, storeId: STORE_A, is_active: false },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });

    // Miembro ajeno a la tienda tampoco.
    await expect(
      toggleTaxConfiguration(
        storeConfigCtx(makeSession('encargado', [{ store_id: STORE_B, role: 'encargado', status: 'active' }])),
        { id: TAX_ID, storeId: STORE_A, is_active: false },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });

  it('toggleTaxConfiguration exitoso filtra por id+tienda (cliente admin documentado) y audita con store_id', async () => {
    installAdminInsert({
      tax_configurations: {
        data: { id: TAX_ID, name: 'IVA 10%', type: 'percentage', value: 10, min_exempt: 0, is_active: false },
        error: null,
      },
    });

    const { tax } = await toggleTaxConfiguration(
      storeConfigCtx(makeSession('encargado', [{ store_id: STORE_A, role: 'encargado', status: 'active' }])),
      { id: TAX_ID, storeId: STORE_A, is_active: false },
    );
    expect(tax.is_active).toBe(false);

    const calls = installed['tax_configurations'].calls;
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'id' && c.args[1] === TAX_ID)).toBe(true);
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'store_id' && c.args[1] === STORE_A)).toBe(true);

    const insert = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    const auditRow = insert?.args[0] as any;
    expect(auditRow.action).toBe('tax_configuration_toggled');
    expect(auditRow.store_id).toBe(STORE_A);
  });

  it('toggleTaxConfiguration con id ajeno a la tienda (0 filas) → 404', async () => {
    installAdminInsert({ tax_configurations: { data: null, error: null } });

    await expect(
      toggleTaxConfiguration(
        storeConfigCtx(makeSession('encargado', [{ store_id: STORE_A, role: 'encargado', status: 'active' }])),
        { id: TAX_ID, storeId: STORE_A, is_active: true },
      ),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });
});

// ── http.ts ──────────────────────────────────────────────────────────────────

describe('ADNEGOCIO-GW-F6A-001 · http.ts — códigos estables', () => {
  it('StoreConfigError → estado + code + detail', async () => {
    const res = storeConfigErrorResponse(new StoreConfigError(503, 'ERR_SAVE_UNAVAILABLE', 'msg', { a: 1 }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({ error: 'msg', code: 'ERR_SAVE_UNAVAILABLE', a: 1 });
  });

  it('ZodError → 400 ERR_VALIDATION con detalles', async () => {
    try {
      changeOwnPlanSchema.parse({ plan: 'basico' });
      expect.unreachable();
    } catch (e) {
      const res = storeConfigErrorResponse(e);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('ERR_VALIDATION');
      expect(Array.isArray(body.details)).toBe(true);
    }
  });

  it('error desconocido → 500 ERR_INTERNAL', async () => {
    const res = storeConfigErrorResponse(new Error('boom'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_INTERNAL');
  });
});
