/**
 * E2E: Store Config Write Gateway (ADNEGOCIO-GW-F6A-001 — F6a, apertura de
 * OLA 3) — STRICT ASSERTIONS sobre la puerta /api/store-config/**.
 *
 * Cobertura (nivel contrato, sin UI):
 *   - 401 sin sesión en TODAS las operaciones (lectura y escritura).
 *   - 400 payloads inválidos (plan del histórico divergente 'basico',
 *     proveedor no admitido, clave corta, tax sin campos).
 *   - Suscripción: GET contrato completo (plan del enum vivo, conteo por
 *     status='active', límite del perfil); PUT no-admin → 403
 *     ERR_PLAN_ADMIN_ONLY (política SEC-005 espejada); PUT admin idempotente
 *     (mismo plan → updated:false, cero escrituras); PUT admin round-trip
 *     REAL enterprise→pro→enterprise (restauración exacta).
 *   - Claves IA: GET metadatos SIN material de clave; POST bloqueado por la
 *     ACL certificada vigente (503 ERR_SAVE_UNAVAILABLE — contrato estable);
 *     PATCH/DELETE con id ajeno → 404 (fin del éxito silencioso).
 *   - Impuestos: GET solo con membresía; PATCH requiere rol de gestión
 *     (clerk → 403); round-trip REAL con siembra determinista del run y
 *     restauración exacta (net delta 0); id de tienda ajena → 404/403.
 *
 * Entorno: BD aislada CostproE2E (guard fail-closed) + tiendas piloto del run.
 */
import { test, expect } from '@playwright/test';
import {
  signIn, sb, BASE_URL,
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
} from './fixtures/session.fixture';
import { readRunContext } from './fixtures/run-env';

const BASE = '/api/store-config';

let adminToken = '';
let clerkToken = '';
let storeA = '';
let storeB = '';

test.beforeAll(async () => {
  const ctx = readRunContext();
  test.skip(!ctx, 'Requiere modo aislado (E2E_ISOLATION=1 con run provisionado)');
  if (!ctx) return;
  storeA = ctx.pilotStoreA.id;
  storeB = ctx.pilotStoreB.id;

  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

// ── 401 sin sesión ──────────────────────────────────────────────────────────

test.describe('Store Config Gateway — sin sesión → 401', () => {
  const ENDPOINTS: Array<[string, string, unknown]> = [
    ['GET', `${BASE}/subscription-plan`, undefined],
    ['PUT', `${BASE}/subscription-plan`, { plan: 'pro' }],
    ['GET', `${BASE}/ai-keys`, undefined],
    ['POST', `${BASE}/ai-keys`, { provider: 'glm', api_key: 'sk-test-123456' }],
    ['PATCH', `${BASE}/ai-keys`, { id: '00000000-0000-0000-0000-000000000001', is_active: false }],
    ['DELETE', `${BASE}/ai-keys`, { id: '00000000-0000-0000-0000-000000000001' }],
    ['GET', `${BASE}/tax-configurations?store_id=00000000-0000-0000-0000-000000000002`, undefined],
    ['PATCH', `${BASE}/tax-configurations`, { id: '00000000-0000-0000-0000-000000000003', storeId: '00000000-0000-0000-0000-000000000002', is_active: false }],
  ];

  for (const [method, url, data] of ENDPOINTS) {
    test(`${method} ${url.replace(BASE, '')} sin sesión → 401`, async ({ request }) => {
      const response = await request.fetch(url, { method, data: data as never });
      expect(response.status()).toBe(401);
    });
  }
});

// ── Validación y autorización ────────────────────────────────────────────────

test.describe('Store Config Gateway — validación y autorización', () => {
  test('PUT plan con valor histórico divergente (basico) → 400 ERR_VALIDATION', async ({ request }) => {
    const res = await request.put(`${BASE}/subscription-plan`, {
      headers: auth(adminToken),
      data: { plan: 'basico' },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('ERR_VALIDATION');
  });

  test('GET suscripción (cajero) → contrato completo del enum vivo', async ({ request }) => {
    const res = await request.get(`${BASE}/subscription-plan`, { headers: auth(clerkToken) });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(['free', 'pro', 'enterprise']).toContain(body.plan);
    expect(typeof body.store_count).toBe('number');
    expect(body.store_count).toBeGreaterThanOrEqual(1); // clerk tiene membresía activa en el piloto A
    expect(body.max_stores_limit === null || typeof body.max_stores_limit === 'number').toBe(true);
  });

  test('PUT plan siendo no-admin → 403 ERR_PLAN_ADMIN_ONLY (política SEC-005 espejada)', async ({ request }) => {
    const res = await request.put(`${BASE}/subscription-plan`, {
      headers: auth(clerkToken),
      data: { plan: 'pro' },
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_PLAN_ADMIN_ONLY');
  });

  test('PUT plan admin idempotente (mismo plan) → 200 updated:false SIN escritura', async ({ request }) => {
    const current = await request.get(`${BASE}/subscription-plan`, { headers: auth(adminToken) });
    const { plan } = await current.json();

    const res = await request.put(`${BASE}/subscription-plan`, {
      headers: auth(adminToken),
      data: { plan },
    });
    expect(res.status()).toBe(200);
    expect((await res.json()).updated).toBe(false);
  });

  test('PUT plan admin round-trip REAL enterprise→pro→enterprise (restauración exacta)', async ({ request }) => {
    const before = await (await request.get(`${BASE}/subscription-plan`, { headers: auth(adminToken) })).json();
    expect(['free', 'pro', 'enterprise']).toContain(before.plan);

    // Transición 1: → pro
    const t1 = await request.put(`${BASE}/subscription-plan`, {
      headers: auth(adminToken),
      data: { plan: 'pro' },
    });
    expect(t1.status()).toBe(200);
    expect(await t1.json()).toEqual({ plan: 'pro', updated: true });

    // Transición 2: → restaurar el valor original
    const t2 = await request.put(`${BASE}/subscription-plan`, {
      headers: auth(adminToken),
      data: { plan: before.plan },
    });
    expect(t2.status()).toBe(200);
    expect((await t2.json()).updated).toBe(before.plan === 'pro' ? false : true);

    // Estado final == estado inicial (net delta 0 sobre profiles.plan)
    const after = await (await request.get(`${BASE}/subscription-plan`, { headers: auth(adminToken) })).json();
    expect(after.plan).toBe(before.plan);
  });

  test('POST ai-key con proveedor no admitido → 400', async ({ request }) => {
    const res = await request.post(`${BASE}/ai-keys`, {
      headers: auth(adminToken),
      data: { provider: 'openai', api_key: 'sk-test-123456' },
    });
    expect(res.status()).toBe(400);
  });

  test('POST ai-key con clave corta → 400', async ({ request }) => {
    const res = await request.post(`${BASE}/ai-keys`, {
      headers: auth(adminToken),
      data: { provider: 'glm', api_key: 'short' },
    });
    expect(res.status()).toBe(400);
  });

  test('GET ai-keys devuelve metadatos SIN material de clave', async ({ request }) => {
    const res = await request.get(`${BASE}/ai-keys`, { headers: auth(adminToken) });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.keys)).toBe(true);
    for (const k of body.keys) {
      expect(k).not.toHaveProperty('api_key');
      expect(k).not.toHaveProperty('api_key_encrypted');
    }
  });

  test('POST ai-key → 503 ERR_SAVE_UNAVAILABLE (ACL certificada vigente: bloqueo estable y documentado)', async ({ request }) => {
    const res = await request.post(`${BASE}/ai-keys`, {
      headers: auth(adminToken),
      data: { provider: 'glm', label: 'E2E GW-F6A', api_key: 'sk-e2e-gw-f6a-123456' },
    });
    expect(res.status()).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('ERR_SAVE_UNAVAILABLE');
    // Net-zero: la clave NO quedó guardada (el canal está bloqueado).
    const keys = await (await request.get(`${BASE}/ai-keys`, { headers: auth(adminToken) })).json();
    expect(keys.keys.some((k: { label: string | null }) => k.label === 'E2E GW-F6A')).toBe(false);
  });

  test('PATCH ai-key con id ajeno/inexistente → 404 ERR_NOT_FOUND (sin éxito silencioso)', async ({ request }) => {
    const res = await request.patch(`${BASE}/ai-keys`, {
      headers: auth(adminToken),
      data: { id: '00000000-0000-0000-0000-000000000001', is_active: false },
    });
    expect(res.status()).toBe(404);
    expect((await res.json()).code).toBe('ERR_NOT_FOUND');
  });

  test('DELETE ai-key con id ajeno/inexistente → 404 ERR_NOT_FOUND', async ({ request }) => {
    const res = await request.fetch(`${BASE}/ai-keys`, {
      method: 'DELETE',
      headers: { ...auth(adminToken), 'Content-Type': 'application/json' },
      data: { id: '00000000-0000-0000-0000-000000000001' },
    });
    expect(res.status()).toBe(404);
  });

  test('GET tax-configurations de tienda sin membresía → 403', async ({ request }) => {
    // El cajero solo tiene membresía en el piloto A.
    const res = await request.get(`${BASE}/tax-configurations?store_id=${storeB}`, { headers: auth(clerkToken) });
    expect(res.status()).toBe(403);
  });

  test('PATCH tax siendo clerk (sin rol de gestión) → 403 (espejo de la política RLS)', async ({ request }) => {
    // Siembra determinista con service-role (solo setup del test).
    const [seed] = await sb.insert('tax_configurations', [{
      name: 'E2E GW-F6A impuesto',
      type: 'percentage',
      value: 5,
      store_id: storeA,
      is_active: true,
    }]);

    try {
      const res = await request.patch(`${BASE}/tax-configurations`, {
        headers: auth(clerkToken),
        data: { id: seed.id, storeId: storeA, is_active: false },
      });
      expect(res.status()).toBe(403);
      expect((await res.json()).code).toBe('ERR_UNAUTHORIZED');
    } finally {
      await sb.delete('tax_configurations', `id=eq.${seed.id}`);
    }
  });

  test('PATCH tax id de la tienda + storeId ajeno → 404/403, nunca cross-store', async ({ request }) => {
    const [seedB] = await sb.insert('tax_configurations', [{
      name: 'E2E GW-F6A impuesto B',
      type: 'percentage',
      value: 7,
      store_id: storeB,
      is_active: true,
    }]);

    try {
      // Admin con storeId=A pero id del impuesto de B → 404 (filtro id+tienda).
      const res = await request.patch(`${BASE}/tax-configurations`, {
        headers: auth(adminToken),
        data: { id: seedB.id, storeId: storeA, is_active: false },
      });
      expect([403, 404]).toContain(res.status());
      if (res.status() === 404) {
        expect((await res.json()).code).toBe('ERR_NOT_FOUND');
      }
      // El impuesto de B queda intacto.
      const [row] = await sb.select('tax_configurations', `id=eq.${seedB.id}&select=is_active`);
      expect(row.is_active).toBe(true);
    } finally {
      await sb.delete('tax_configurations', `id=eq.${seedB.id}`);
    }
  });

  test('PATCH tax round-trip REAL (admin) → toggle ambos sentidos + restauración exacta', async ({ request }) => {
    const [seed] = await sb.insert('tax_configurations', [{
      name: 'E2E GW-F6A impuesto toggle',
      type: 'percentage',
      value: 10,
      store_id: storeA,
      is_active: true,
    }]);

    try {
      // Toggle → false
      const off = await request.patch(`${BASE}/tax-configurations`, {
        headers: auth(adminToken),
        data: { id: seed.id, storeId: storeA, is_active: false },
      });
      expect(off.status()).toBe(200);
      expect((await off.json()).tax.is_active).toBe(false);

      // Toggle → true (restauración)
      const on = await request.patch(`${BASE}/tax-configurations`, {
        headers: auth(adminToken),
        data: { id: seed.id, storeId: storeA, is_active: true },
      });
      expect(on.status()).toBe(200);
      expect((await on.json()).tax.is_active).toBe(true);

      // Verificación de estado persistido (service-role).
      const [row] = await sb.select('tax_configurations', `id=eq.${seed.id}&select=is_active`);
      expect(row.is_active).toBe(true);
    } finally {
      await sb.delete('tax_configurations', `id=eq.${seed.id}`);
    }
  });

  test('GET tax-configurations con membresía → 200 y solo impuestos de la tienda', async ({ request }) => {
    const [seed] = await sb.insert('tax_configurations', [{
      name: 'E2E GW-F6A impuesto listado',
      type: 'fixed',
      value: 25,
      store_id: storeA,
      is_active: true,
    }]);
    const [foreign] = await sb.insert('tax_configurations', [{
      name: 'E2E GW-F6A impuesto ajeno',
      type: 'percentage',
      value: 3,
      store_id: storeB,
      is_active: true,
    }]);

    try {
      const res = await request.get(`${BASE}/tax-configurations?store_id=${storeA}`, { headers: auth(clerkToken) });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.taxes.some((t: { id: string }) => t.id === seed.id)).toBe(true);
      expect(body.taxes.some((t: { id: string }) => t.id === foreign.id)).toBe(false);
    } finally {
      await sb.delete('tax_configurations', `id=eq.${seed.id}`);
      await sb.delete('tax_configurations', `id=eq.${foreign.id}`);
    }
  });
});
