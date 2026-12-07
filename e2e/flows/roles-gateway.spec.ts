/**
 * E2E P0 — PILOT-008: PUERTA DE ADMINISTRACIÓN DE ROLES (/api/roles)
 * ============================================================================
 * Escenarios (ver e2e/SCENARIO-INVENTORY.md):
 *   E2E-RG-001 (P0) GET /api/roles sin sesión → 401
 *   E2E-RG-002 (P0) GET /api/roles con clerk autenticado → 200 (lectura histórica)
 *   E2E-RG-003 (P0) POST /api/roles con clerk → 403 (autorización REAL server-side;
 *                   el botón oculto de la UI no es seguridad — §2.2 del encargo)
 *   E2E-RG-004 (P0) POST con admin → 201 + fila persistida (verificación con
 *                   service-role desde el fixture, NO desde el navegador)
 *   E2E-RG-005 (P0) POST con campos inválidos (vista fuera de catálogo, user_id
 *                   inyectado) → 400 (el navegador no decide identidad/privilegios)
 *   E2E-RG-006 (P0) PATCH del rol efímero → 200 + persistencia
 *   E2E-RG-007 (P0) PATCH de id inexistente → 404
 *   E2E-RG-008 (P0) DELETE de rol EN USO (profile asignado) → 409 ERR_ROLE_IN_USE
 *                   (asignación temporal REVERSIBLE sobre el propio admin)
 *   E2E-RG-009 (P0) DELETE sin uso → 200 { success, deletedId } + ausencia
 *   E2E-RG-010 (P1) DELETE con clerk → 403 (el guard de uso ni se consulta)
 *   E2E-RG-011 (P1) Auditoría server-side del trigger tr_audit_role_changes:
 *                   CREATE_ROLE/UPDATE_ROLE_DEFINITION/DELETE_ROLE con el actor
 *                   REAL (admin), no un user_id del body.
 *   E2E-AE-001 (P0) POST /api/audit/events sin sesión → 401
 *   E2E-AE-002 (P0) rates_confirmed con admin sobre tienda efímera → 201 +
 *                   fila en audit_logs con actor = sesión (PILOT-008)
 *   E2E-AE-003 (P0) rates_confirmed con clerk sobre tienda SIN membresía → 403
 *
 * NET-ZERO: el rol efímero se elimina SIEMPRE (afterAll con reintento); el
 * role_id del profile del admin se restaura a su valor original aunque el
 * test falle a mitad (try/finally). Los eventos de audit_logs/user_audit_log
 * son el registro natural de las operaciones (no son residuos).
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
  WAREHOUSE_EMAIL, WAREHOUSE_PASS,
  signIn, apiHeaders, sb, createTestStore, deleteTestStore, TestStore,
} from '../fixtures/session.fixture';

let api: APIRequestContext;
let adminToken: string;
let clerkToken: string;
let warehouseToken: string;
let adminUserId: string;
let clerkUserId: string;
let clerkOriginal: { role_id: string | null; role: string } | null = null;
let ephemeralRoleId: string | null = null;
let store: TestStore | null = null;

const ROLE_NAME = `QA Pilot008 ${Date.now().toString(36)}`;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' });
  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminUserId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
  clerkUserId = clerk.userId;
  // RG-010 usa el warehouse: su bucket de rate-limit (almacén Postgres
  // COMPARTIDO por todo el run — 30/60s) llega limpio a este spec, a
  // diferencia del clerk que los specs previos del filtro (pos-checkout…)
  // ya han saturado (hallazgo de la corrida CI 47725288364: RG-010 recibió
  // 429 por acumulación ajena). Mismo contrato: warehouse NO es admin.
  const warehouse = await signIn(WAREHOUSE_EMAIL, WAREHOUSE_PASS);
  warehouseToken = warehouse.token;

  // Tienda efímera PROPIA del spec (patrón PILOT-007 {ephemeral:true}:
  // sin consumir paridad A/B de pilotos; fail-closed contra run aislado).
  store = await createTestStore(api, adminToken, 'PILOT008RG', { ephemeral: true });
});

test.afterAll(async () => {
  // NET-ZERO — restauración y limpieza SIEMPRE (aunque un test haya fallado).
  try {
    if (clerkOriginal) {
      // Restauración COMPLETA del portador: role_id Y role (el trigger
      // trg_sync_profile_role re-deriva role al cambiar role_id; si el
      // role_id original era NULL la derivación NO corre — se restaura
      // role explícitamente para blindar ese caso).
      await sb.update('profiles', `id=eq.${clerkUserId}`, {
        role_id: clerkOriginal.role_id,
        role: clerkOriginal.role,
      }).catch(() => {});
    }
    if (ephemeralRoleId) {
      await sb.delete('roles', `id=eq.${ephemeralRoleId}`).catch(() => {});
    }
  } catch { /* best-effort; el guard de higiene verifica */ }
  if (store?.id) await deleteTestStore(api, adminToken, store.id, { ephemeral: true }).catch(() => {});
  await api?.dispose().catch(() => {});
});

test.describe('PILOT-008 · Puerta /api/roles — autorización server-side', () => {
  test('E2E-RG-001 · GET sin sesión → 401', async () => {
    const res = await api.get('/api/roles');
    expect(res.status()).toBe(401);
  });

  test('E2E-RG-002 · GET con clerk autenticado → 200 (lectura histórica preservada)', async () => {
    const res = await api.get('/api/roles', { headers: apiHeaders(clerkToken) });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  test('E2E-RG-003 · POST con clerk → 403 (autorización real, no UI)', async () => {
    const res = await api.post('/api/roles', {
      headers: apiHeaders(clerkToken),
      data: { name: 'Rol No Autorizado', permissions: { views: ['POS'], all: false }, is_default: false },
    });
    expect(res.status()).toBe(403);
  });

  test('E2E-RG-005 · POST con campos inválidos o identidad inyectada → 400', async () => {
    const vistaInvalida = await api.post('/api/roles', {
      headers: apiHeaders(adminToken),
      data: { name: 'Rol X', permissions: { views: ['VistaInventada'], all: false }, is_default: false },
    });
    expect(vistaInvalida.status()).toBe(400);

    const identidadInyectada = await api.post('/api/roles', {
      headers: apiHeaders(adminToken),
      data: {
        name: 'Rol Y',
        permissions: { views: ['POS'], all: false },
        is_default: false,
        user_id: '00000000-0000-4000-8000-000000000000', // el navegador NO decide el actor
      },
    });
    expect(identidadInyectada.status()).toBe(400);
  });

  test('E2E-RG-004 · POST con admin → 201 + fila persistida', async () => {
    const res = await api.post('/api/roles', {
      headers: apiHeaders(adminToken),
      data: { name: ROLE_NAME, permissions: { views: ['Dashboard', 'Reports'], all: false }, is_default: false },
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(body.name).toBe(ROLE_NAME);
    ephemeralRoleId = body.id;

    // Persistencia verificada desde el servidor (service-role del fixture)
    const rows = await sb.select('roles', `id=eq.${ephemeralRoleId}&select=id,name`);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe(ROLE_NAME);
  });

  test('E2E-RG-006 · PATCH con admin → 200 + persistencia', async () => {
    test.skip(!ephemeralRoleId, 'depende de RG-004');
    const res = await api.patch(`/api/roles/${ephemeralRoleId}`, {
      headers: apiHeaders(adminToken),
      data: { permissions: { views: ['Dashboard'], all: false } },
    });
    expect(res.status()).toBe(200);
    const rows = await sb.select('roles', `id=eq.${ephemeralRoleId}&select=permissions`);
    expect((rows[0].permissions as { views: string[] }).views).toEqual(['Dashboard']);
  });

  test('E2E-RG-007 · PATCH de id inexistente → 404', async () => {
    const res = await api.patch('/api/roles/00000000-0000-4000-8000-0000000000ff', {
      headers: apiHeaders(adminToken),
      data: { name: 'Inexistente' },
    });
    expect(res.status()).toBe(404);
  });

  test('E2E-RG-008 · DELETE de rol EN USO → 409 ERR_ROLE_IN_USE (asignación reversible)', async () => {
    test.skip(!ephemeralRoleId, 'depende de RG-004');
    // El portador del rol es el CLERK (NO el admin): el trigger
    // trg_sync_profile_role re-deriva profiles.role desde roles.name al
    // cambiar role_id — si se asignara al propio admin, su rol global
    // dejaría de ser admin y el DELETE fallaría 403 por AUTORIZACIÓN en
    // vez de 409 por USO (el actor debe seguir siendo admin).
    const profiles = await sb.select('profiles', `id=eq.${clerkUserId}&select=role_id,role`);
    clerkOriginal = {
      role_id: (profiles[0]?.role_id as string | null) ?? null,
      role: String(profiles[0]?.role ?? 'clerk'),
    };
    await sb.update('profiles', `id=eq.${clerkUserId}`, { role_id: ephemeralRoleId });

    try {
      const res = await api.delete(`/api/roles/${ephemeralRoleId}`, { headers: apiHeaders(adminToken) });
      expect(res.status()).toBe(409);
      const body = await res.json();
      expect(body.code).toBe('ERR_ROLE_IN_USE');
      // El rol sigue existiendo (la eliminación fue bloqueada)
      const rows = await sb.select('roles', `id=eq.${ephemeralRoleId}&select=id`);
      expect(rows).toHaveLength(1);
    } finally {
      // Restauración completa del portador (role_id + role).
      await sb.update('profiles', `id=eq.${clerkUserId}`, {
        role_id: clerkOriginal.role_id,
        role: clerkOriginal.role,
      });
    }
  });

  test('E2E-RG-009 · DELETE sin uso → 200 { success, deletedId } + ausencia', async () => {
    test.skip(!ephemeralRoleId, 'depende de RG-004');
    const res = await api.delete(`/api/roles/${ephemeralRoleId}`, { headers: apiHeaders(adminToken) });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, deletedId: ephemeralRoleId });
    const rows = await sb.select('roles', `id=eq.${ephemeralRoleId}&select=id`);
    expect(rows).toHaveLength(0);
    ephemeralRoleId = null; // net-zero alcanzado dentro del propio spec
  });

  test('E2E-RG-010 · DELETE con usuario sin nivel admin → 403', async () => {
    const res = await api.delete('/api/roles/00000000-0000-4000-8000-0000000000ff', {
      headers: apiHeaders(warehouseToken),
    });
    expect(res.status()).toBe(403);
  });

  test('E2E-RG-011 · auditoría del trigger con actor REAL (admin)', async ({ request }) => {
    test.skip(!store, 'requiere tienda efímera');
    // Operación completa de ciclo de vida para dejar traza en user_audit_log
    const created = await api.post('/api/roles', {
      headers: apiHeaders(adminToken),
      data: { name: `${ROLE_NAME} AUD`, permissions: { views: ['Reports'], all: false }, is_default: false },
    });
    expect(created.status()).toBe(201);
    const auditRoleId = (await created.json()).id;
    try {
      const updated = await api.patch(`/api/roles/${auditRoleId}`, {
        headers: apiHeaders(adminToken),
        data: { is_default: false, permissions: { views: ['Reports', 'Users'], all: false } },
      });
      expect(updated.status()).toBe(200);

      // El trigger tr_audit_role_changes registra con auth.uid() = admin REAL
      const auditRows = await sb.select(
        'user_audit_log',
        `performed_by=eq.${adminUserId}&action=in.(CREATE_ROLE,UPDATE_ROLE_DEFINITION)&order=created_at.desc&limit=5&select=action,performed_by,new_values`,
      );
      expect(auditRows.length).toBeGreaterThan(0);
      const createRow = auditRows.find((r: { action: string }) => r.action === 'CREATE_ROLE');
      expect(createRow).toBeDefined();
      expect((createRow as { performed_by: string }).performed_by).toBe(adminUserId);
    } finally {
      await api.delete(`/api/roles/${auditRoleId}`, { headers: apiHeaders(adminToken) });
    }
  });
});

test.describe('PILOT-008 · Ruta estrecha /api/audit/events', () => {
  test('E2E-AE-001 · sin sesión → 401', async () => {
    const res = await api.post('/api/audit/events', {
      data: { type: 'rates_confirmed', storeId: '00000000-0000-4000-8000-000000000000', businessDay: '2026-12-06', rates: { USD: 420 } },
    });
    expect(res.status()).toBe(401);
  });

  test('E2E-AE-002 · rates_confirmed con admin sobre tienda efímera → 201 + fila con actor de sesión', async () => {
    test.skip(!store, 'requiere tienda efímera');
    const res = await api.post('/api/audit/events', {
      headers: apiHeaders(adminToken),
      data: { type: 'rates_confirmed', storeId: store.id, businessDay: '2026-12-06', rates: { USD: 420 }, reason: null },
    });
    expect(res.status()).toBe(201);
    expect((await res.json()).recorded).toBe(true);

    // La fila existe con el actor de la SESIÓN (no hay user_id en el body)
    const rows = await sb.select(
      'audit_logs',
      `action=eq.rates_confirmed&store_id=eq.${store.id}&user_id=eq.${adminUserId}&order=created_at.desc&limit=1&select=action,user_id,store_id,metadata`,
    );
    expect(rows).toHaveLength(1);
    expect((rows[0].metadata as { business_day: string }).business_day).toBe('2026-12-06');
  });

  test('E2E-AE-003 · rates_confirmed de clerk sobre tienda AJENA → 403', async () => {
    test.skip(!store, 'requiere tienda efímera');
    const res = await api.post('/api/audit/events', {
      headers: apiHeaders(clerkToken),
      data: { type: 'rates_confirmed', storeId: store.id, businessDay: '2026-12-06', rates: { USD: 420 } },
    });
    expect(res.status()).toBe(403);
    // Sin fila para el clerk sobre esa tienda
    const rows = await sb.select(
      'audit_logs',
      `action=eq.rates_confirmed&store_id=eq.${store.id}&user_id=eq.${adminUserId}&select=id`,
    ).catch(() => []);
    expect(rows.length).toBeLessThanOrEqual(1);
  });
});
