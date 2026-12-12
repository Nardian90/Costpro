import { test, expect } from '@playwright/test';
import { signIn, apiHeaders, sb } from './fixtures/session.fixture';

/**
 * E2E: ARCH-E2E-F4 — Fidelidad de autorización de NÓMINAS (H-04, P1).
 * =====================================================================
 * Contrato de las funciones de payroll contra la BD AISLADA CostproE2E,
 * a través de las rutas REALES de la aplicación (nivel contrato, sin UI):
 *
 *   · create_payroll    → POST /api/payrolls
 *   · confirm_payroll   → POST /api/payrolls/[id]/confirm
 *   · account_payroll   → POST /api/payrolls/[id]/account
 *   · mark_payroll_paid → POST /api/payrolls/[id]/pay
 *   · void_payroll      → POST /api/payrolls/[id]/void
 *   · set_worker_salary_rate → POST /api/workers/[id]/salary-rate
 *   · RLS de lectura    → GET /api/payrolls (cliente de sesión)
 *
 * CONTEXTO H-04: la BD aislada evaluó el guard laxo has_store_access_as
 * (cualquier miembro de tienda) mientras producción exigía
 * can_manage_payroll_as (nivel administrativo) — y la suite NO lo detectaba
 * porque ningún spec de nómina corría en CI. Este spec ES el detector:
 * con el guard laxo, P4/P5/P7/P8/P9 devolverían 200/201 (FALSO VERDE);
 * con el guard estricto, 403 ERR_UNAUTHORIZED.
 *
 * Identidades del run aislado (run-env): admin (rol admin, tienda A) y
 * cajero (clerk, MIEMBRO de la tienda A — el caso H-04: mismo tienda,
 * rol no administrativo).
 *
 * Net-zero: afterAll borra nóminas → items/concepts (cascade), idempotencia,
 * auditoría, tarifa y trabajador del fixture (patrón nominas-worker-selector).
 */

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || process.env.ADMIN_EMAIL || 'admin@costpro.com';
const ADMIN_PASS = process.env.E2E_ADMIN_PASS || process.env.ADMIN_PASS || 'costpro123';
const USER_EMAIL = process.env.E2E_USER_EMAIL || 'cajero@demo.com';
const USER_PASS = process.env.E2E_USER_PASS || 'demo123';

const SUPA_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.E2E_SUPABASE_SERVICE_ROLE_KEY || '';

const WORKER_FIRST = 'E2e Fid';
const WORKER_LAST = `Nom ${Date.now().toString(36).slice(-5)}`;
const WORKER_CI = `99${String(new Date().getMonth() + 1).padStart(2, '0')}${String(new Date().getDate()).padStart(2, '0')}${String(Math.floor(10000 + Math.random() * 89999))}`;

let adminToken = '';
let userToken = '';
let storeA = '';
let storeB = '';
let workerId = '';
let payrollId = '';
// Admin de TIENDA sintético (solo tienda A): el admin del run es admin de
// PLATAFORMA y puede operar legítimamente ambas tiendas del tenant — para el
// caso cross-store real se provisiona un admin cuyo alcance es UNA tienda.
let storeAdmin = { id: '', email: '', password: '', token: '' };
const IDEMP = `e2e-f4-payroll-${Date.now().toString(36)}`;

test.beforeAll(async ({ request }) => {
  test.skip(!process.env.E2E_ISOLATION, 'solo modo aislado (BD CostproE2E)');
  storeA = process.env.E2E_TEST_STORE_ID || '';
  storeB = process.env.E2E_PILOT_STORE_B || '';
  if (!storeA) throw new Error('[payroll-fidelity] E2E_TEST_STORE_ID no configurado (global-setup aislado)');

  const adm = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = adm.token;
  const usr = await signIn(USER_EMAIL, USER_PASS);
  userToken = usr.token;

  // Fixture: trabajador + tarifa con los SERVICIOS REALES (como admin).
  const wres = await request.post('/api/workers', {
    headers: apiHeaders(adminToken),
    data: { store_id: storeA, first_name: WORKER_FIRST, last_name: WORKER_LAST, ci: WORKER_CI, gender: 'M' },
  });
  expect(wres.status(), `crear trabajador: ${await wres.text()}`).toBe(201);
  workerId = (await wres.json()).worker.id;

  const monthStart = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`;
  const rres = await request.post(`/api/workers/${workerId}/salary-rate`, {
    headers: apiHeaders(adminToken),
    data: { rate_type: 'hourly', rate_amount: 250, currency: 'CUP', valid_from: monthStart },
  });
  expect([200, 201], `fijar tarifa: ${await rres.text()}`).toContain(rres.status());

  // Admin de TIENDA sintético (mismo patrón del run-env: auth admin API +
  // membership vía service-role). Role de perfil 'usuario' (NO admin de
  // plataforma) + membership 'admin' SOLO en la tienda A.
  storeAdmin.email = `e2e-f4-adm-${Date.now().toString(36)}@costpro.test`;
  storeAdmin.password = 'FidAdmin99!';
  const ures = await fetch(`${SUPA_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: storeAdmin.email, password: storeAdmin.password, email_confirm: true,
      user_metadata: { role: 'usuario', full_name: 'E2E F4 Store Admin' },
    }),
  });
  const utxt = await ures.text();
  expect(ures.ok, `crear auth user sintético: ${utxt}`).toBeTruthy();
  storeAdmin.id = (JSON.parse(utxt) as { id?: string }).id || '';
  expect(storeAdmin.id, 'auth user sintético sin id').toBeTruthy();
  await sb.insert('user_store_memberships', {
    user_id: storeAdmin.id, store_id: storeA, role: 'admin', status: 'active',
  });
  // Sign-in con reintentos (propagación del usuario — patrón run-env).
  for (let i = 1; i <= 4 && !storeAdmin.token; i++) {
    const sres = await fetch(`${SUPA_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: storeAdmin.email, password: storeAdmin.password }),
    });
    if (sres.ok) storeAdmin.token = (await sres.json()).access_token;
    else await new Promise((r) => setTimeout(r, 750 * i));
  }
  expect(storeAdmin.token, 'sign-in del admin de tienda sintético').toBeTruthy();
});

test.afterAll(async () => {
  // Net-zero por id (patrón nominas-worker-selector): nóminas → cascade,
  // idempotencia, auditoría, tarifa, trabajador; secuencia NOM solo si la
  // tienda queda sin nóminas.
  if (!storeA) return;
  for (const pid of [payrollId].filter(Boolean)) {
    await sb.delete('payrolls', `id=eq.${pid}`).catch(() => {});
    await sb.delete('idempotency_registry', `record_id=eq.${pid}`).catch(() => {});
    await sb.delete('audit_logs', `record_id=eq.${pid}`).catch(() => {});
  }
  if (workerId) {
    await sb.delete('worker_salary_rates', `worker_id=eq.${workerId}`).catch(() => {});
    await sb.delete('workers', `id=eq.${workerId}`).catch(() => {});
    await sb.delete('audit_logs', `record_id=eq.${workerId}`).catch(() => {});
  }
  if (storeAdmin.email) {
    // Limpieza defensiva: si el beforeAll falló a mitad, el id puede faltar —
    // se resuelve por email (patrón exclusivo del spec) antes de borrar.
    if (!storeAdmin.id) {
      const lres = await fetch(
        `${SUPA_URL}/auth/v1/admin/users?page=1&per_page=200`,
        { headers: { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}` } },
      ).catch(() => null);
      if (lres && lres.ok) {
        const users = (await lres.json()) as Array<{ id: string; email: string }>;
        storeAdmin.id = users.find((u) => u.email === storeAdmin.email)?.id || '';
      }
    }
    if (storeAdmin.id) {
      await sb.delete('user_store_memberships', `user_id=eq.${storeAdmin.id}`).catch(() => {});
      await sb.delete('profiles', `id=eq.${storeAdmin.id}`).catch(() => {});
      await fetch(`${SUPA_URL}/auth/v1/admin/users/${storeAdmin.id}`, {
        method: 'DELETE',
        headers: { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}` },
      }).catch(() => {});
    }
  }
  const remaining = await sb.select('payrolls', `select=id&store_id=eq.${storeA}`).catch(() => []);
  if ((remaining ?? []).length === 0) {
    await sb.delete('document_sequences', `store_id=eq.${storeA}&document_type=eq.payroll`).catch(() => {});
  }
});

const hoy = () => new Date().toISOString().slice(0, 10);
const hace2 = () => new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
const hace3 = () => new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);

function payrollBody(storeId: string, key: string) {
  return {
    store_id: storeId,
    tipo_nomina: 'sueldos',
    period_start: hace3(),
    period_end: hace2(),
    payment_method: 'efectivo',
    items: [{ worker_id: workerId, regular_hours: 8, concepts: [] }],
    idempotency_key: key,
  };
}

test.describe('ARCH-E2E-F4 · nóminas — sesión y autorización (H-04)', () => {
  test('sin sesión → 401', async ({ request }) => {
    const res = await request.post('/api/payrolls', { data: payrollBody(storeA, `${IDEMP}-a`) });
    expect(res.status()).toBe(401);
  });

  test('P1 · clerk (miembro no admin de SU tienda) NO confecciona nómina → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    const res = await request.post('/api/payrolls', {
      headers: apiHeaders(userToken),
      data: payrollBody(storeA, `${IDEMP}-p1`),
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P2 · admin confecciona nómina de SU tienda → 201 (operación legítima intacta)', async ({ request }) => {
    const res = await request.post('/api/payrolls', {
      headers: apiHeaders(adminToken),
      data: payrollBody(storeA, `${IDEMP}-p2`),
    });
    expect(res.status(), `crear nómina: ${await res.text()}`).toBe(201);
    const body = await res.json();
    payrollId = body.payroll?.id || body.payroll_id || body.id;
    expect(payrollId).toBeTruthy();
  });

  test('P3 · admin de SOLO la tienda A NO confecciona en la tienda B (cross-store) → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    test.skip(!storeB || !storeAdmin.token, 'piloto B o admin de tienda sintético no disponibles');
    const res = await request.post('/api/payrolls', {
      headers: apiHeaders(storeAdmin.token),
      data: payrollBody(storeB, `${IDEMP}-p3`),
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P3b · el admin de SOLO la tienda A SÍ confecciona en SU tienda (legítimo) → 201', async ({ request }) => {
    test.skip(!storeAdmin.token, 'admin de tienda sintético no disponible');
    const res = await request.post('/api/payrolls', {
      headers: apiHeaders(storeAdmin.token),
      data: payrollBody(storeA, `${IDEMP}-p3b`),
    });
    expect(res.status(), `confección legítima: ${await res.text()}`).toBe(201);
    const body = await res.json();
    const pid = body.payroll?.id || body.payroll_id || body.id;
    if (pid) {
      await sb.delete('payrolls', `id=eq.${pid}`).catch(() => {});
      await sb.delete('idempotency_registry', `record_id=eq.${pid}`).catch(() => {});
      await sb.delete('audit_logs', `record_id=eq.${pid}`).catch(() => {});
    }
  });

  test('P4 · clerk NO confirma nómina → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.post(`/api/payrolls/${payrollId}/confirm`, {
      headers: apiHeaders(userToken), data: {},
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P4b · admin confirma la nómina (legítimo; deja el estado que exigen P5/P6)', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.post(`/api/payrolls/${payrollId}/confirm`, {
      headers: apiHeaders(adminToken), data: {},
    });
    // La transición legítima draft→confirmed debe conservarse intacta.
    expect([200, 201], `confirmar: ${await res.text()}`).toContain(res.status());
  });

  test('P5 · clerk NO contabiliza nómina confirmada → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.post(`/api/payrolls/${payrollId}/account`, {
      headers: apiHeaders(userToken), data: {},
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P6 · clerk NO marca pagada (confirmada) → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.post(`/api/payrolls/${payrollId}/pay`, {
      headers: apiHeaders(userToken), data: {},
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P7 · clerk NO anula nómina → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.post(`/api/payrolls/${payrollId}/void`, {
      headers: apiHeaders(userToken), data: { reason: 'e2e-f4-prueba' },
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P8 · clerk NO fija tarifa salarial → 403 ERR_UNAUTHORIZED', async ({ request }) => {
    const res = await request.post(`/api/workers/${workerId}/salary-rate`, {
      headers: apiHeaders(userToken),
      data: { rate_type: 'hourly', rate_amount: 999, currency: 'CUP', valid_from: hoy() },
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).rpc_error).toContain('ERR_UNAUTHORIZED');
  });

  test('P9 · admin SÍ fija tarifa salarial (operación legítima intacta)', async ({ request }) => {
    const res = await request.post(`/api/workers/${workerId}/salary-rate`, {
      headers: apiHeaders(adminToken),
      data: { rate_type: 'hourly', rate_amount: 260, currency: 'CUP', valid_from: hoy() },
    });
    expect([200, 201]).toContain(res.status());
  });
});

test.describe('ARCH-E2E-F4 · nóminas — privacidad de lectura (RLS)', () => {
  test('R1 · clerk (miembro de la tienda) NO ve nóminas por RLS → 0 filas', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.get(`/api/payrolls?store_id=${storeA}`, {
      headers: apiHeaders(userToken),
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    // H-04: con las políticas laxas *_store_isolation coexistiendo, el clerk
    // VERÍA las nóminas (OR permissive). Con admin_privacy exclusiva: 0.
    expect(body.payrolls ?? []).toHaveLength(0);
  });

  test('R2 · admin SÍ ve la nómina de su tienda (≥1)', async ({ request }) => {
    test.skip(!payrollId, 'P2 no produjo nómina');
    const res = await request.get(`/api/payrolls?store_id=${storeA}`, {
      headers: apiHeaders(adminToken),
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect((body.payrolls ?? []).length).toBeGreaterThanOrEqual(1);
  });
});
