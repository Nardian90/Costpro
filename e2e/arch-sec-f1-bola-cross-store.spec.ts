import { test, expect } from '@playwright/test';
import { freshAuthHeaders } from './fixtures/auth.fixture';

/**
 * E2E: ARCH-SEC-F1 — Cierre BOLA cross-store (H-01, ADNEGOCIO-ARCH-GLOBAL-001).
 * =====================================================================
 * Contrato de autorización de las 2 rutas remediadas:
 *
 *   GET /api/inventory/estructura-costo?store_id=…
 *   GET /api/received-services/analysis?product_id=…&store_id=…
 *
 * Criterio principal del encargo: una sesión autenticada perteneciente a la
 * tienda A NUNCA puede obtener información de la tienda B modificando el
 * parámetro store_id.
 *
 * Cobertura (nivel contrato — sin UI):
 *   - 401 sin sesión en ambas rutas.
 *   - 400 sin store_id / store_id inválido (no UUID) / product_id inválido.
 *   - 403 usuario miembro SOLO del piloto A consultando el piloto B — sin
 *     importar que el store_id sea un UUID real y existente (BOLA).
 *   - 200 usuario miembro del piloto A consultando su propia tienda (el
 *     acceso legítimo de CONSULTA se conserva para roles de solo lectura).
 *   - 200 admin global consultando el piloto B (bypass autorizado).
 *   - analysis: producto del piloto B solicitado usando la tienda A → data
 *     vacía idéntica a "sin análisis" (sin oracle de existencia, sin datos
 *     de B, la RPC ni siquiera se invoca).
 *
 * Entorno: pilot env provisionado por global-setup en modo aislado
 * (E2E_TEST_STORE_ID, E2E_PILOT_STORE_B, E2E_TEST_PRODUCT_ID,
 * E2E_TEST_FOREIGN_PRODUCT_ID); fuera de él los tests se saltan con la
 * misma convención que catalog-write-gateway.spec.ts.
 */

const STORE_A = process.env.E2E_TEST_STORE_ID || '';
const STORE_B = process.env.E2E_PILOT_STORE_B || '';
const PRODUCT_A = process.env.E2E_TEST_PRODUCT_ID || '';
const PRODUCT_B = process.env.E2E_TEST_FOREIGN_PRODUCT_ID || '';

const ESTRUCTURA = '/api/inventory/estructura-costo';
const ANALYSIS = '/api/received-services/analysis';

// ─────────────────────────────────────────────────────────────────────
// /api/inventory/estructura-costo
// ─────────────────────────────────────────────────────────────────────
test.describe('ARCH-SEC-F1 · estructura-costo — sesión y validación', () => {
  test('sin sesión → 401', async ({ request }) => {
    const res = await request.get(`${ESTRUCTURA}?store_id=${STORE_A}`);
    expect(res.status()).toBe(401);
  });

  test('sin store_id → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(ESTRUCTURA, { headers });
    expect(res.status()).toBe(400);
  });

  test('store_id inválido (no UUID) → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(`${ESTRUCTURA}?store_id=tienda-ajena-texto`, { headers });
    expect(res.status()).toBe(400);
  });
});

test.describe('ARCH-SEC-F1 · estructura-costo — aislamiento cross-store (BOLA)', () => {
  test('miembro del piloto A consulta su tienda → 200', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured (solo modo aislado)');
    const res = await request.get(`${ESTRUCTURA}?store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.store_id).toBe(STORE_A);
  });

  test('miembro del piloto A consulta el piloto B → 403 (BOLA cerrado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');
    const res = await request.get(`${ESTRUCTURA}?store_id=${STORE_B}`, { headers });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.data).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(STORE_B);
  });

  test('admin global consulta el piloto B → 200 (bypass autorizado)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_ADMIN_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');
    const res = await request.get(`${ESTRUCTURA}?store_id=${STORE_B}`, { headers });
    expect(res.status()).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────
// /api/received-services/analysis
// ─────────────────────────────────────────────────────────────────────
test.describe('ARCH-SEC-F1 · analysis — sesión y validación', () => {
  test('sin sesión → 401', async ({ request }) => {
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_A}&store_id=${STORE_A}`);
    expect(res.status()).toBe(401);
  });

  test('sin store_id → 400 (el fallback session.user.id fue eliminado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_A}`, { headers });
    expect(res.status()).toBe(400);
  });

  test('sin product_id → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(`${ANALYSIS}?store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(400);
  });

  test('store_id inválido → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_A}&store_id=otra-tienda`, { headers });
    expect(res.status()).toBe(400);
  });

  test('product_id inválido → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.get(`${ANALYSIS}?product_id=no-un-uuid&store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(400);
  });
});

test.describe('ARCH-SEC-F1 · analysis — aislamiento cross-store (BOLA)', () => {
  test('miembro del piloto A consulta análisis de producto de A → 200', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A || !PRODUCT_A, 'pilot env not configured (solo modo aislado)');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_A}&store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  test('miembro del piloto A consulta el piloto B → 403 (BOLA cerrado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_B || !PRODUCT_B, 'pilot env not configured (solo modo aislado)');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_B}&store_id=${STORE_B}`, { headers });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.data).toBeUndefined();
  });

  test('producto del piloto B solicitado usando la tienda A → data vacía, SIN exposición de B', async ({ request }) => {
    // El producto pertenece a B; el solicitante solo es miembro de A. La
    // respuesta debe ser idéntica a "producto sin análisis" (200, data [])
    // — sin revelar la existencia del producto ajeno ni sus costos.
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A || !PRODUCT_B, 'pilot env not configured (solo modo aislado)');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_B}&store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([]);
  });

  test('admin global consulta el piloto B → 200 (bypass autorizado)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_ADMIN_TOKEN not configured');
    test.skip(!STORE_B || !PRODUCT_B, 'pilot env not configured (solo modo aislado)');
    const res = await request.get(`${ANALYSIS}?product_id=${PRODUCT_B}&store_id=${STORE_B}`, { headers });
    expect(res.status()).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Continuación SEC-F1+F2-001 (§2.3 + §2 pruebas obligatorias):
//   1. Filtro explícito received_services.store_id en las rutas de costeo
//      restantes (costeo-dinamico GET/simulate) — aislamiento cross-store.
//   2. ESCRITURA cross-store: usuario del piloto A intenta MODIFICAR y
//      ELIMINAR un servicio del piloto B → rechazado Y SIN mutación de
//      datos (se verifica tras el 403 que el documento sigue intacto —
//      el rechazo HTTP no es prueba suficiente por sí solo).
// ─────────────────────────────────────────────────────────────────────

test.describe.serial('ARCH-SEC-F1 · costeo-dinamico — aislamiento cross-store', () => {
  test('miembro del piloto A consulta su tienda → 200 (operativa legítima)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured (solo modo aislado)');
    const res = await request.get(`/api/inventory/costeo-dinamico?store_id=${STORE_A}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  test('miembro del piloto A consulta el piloto B → 403 (BOLA cerrado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');
    const res = await request.get(`/api/inventory/costeo-dinamico?store_id=${STORE_B}`, { headers });
    expect(res.status()).toBe(403);
  });

  test('miembro del piloto A simula costeo del piloto B → 403 (BOLA cerrado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');
    const res = await request.post('/api/inventory/costeo-dinamico/simulate', {
      headers,
      data: { store_id: STORE_B, currency: 'USD', simulated_rate: 420 },
    });
    expect(res.status()).toBe(403);
  });
});

test.describe.serial('ARCH-SEC-F1 · escritura cross-store — rechazada y SIN mutación', () => {
  // Borrador del piloto B creado por admin (sin efectos financieros: los
  // borradores no contabilizan). Se usa como objetivo de los intentos del
  // usuario del piloto A, y se verifica AL FINAL que sigue intacto.
  let foreignDraftId = '';
  const CREATION_KEY = `e2e-archsec-f1-xstore-${Date.now()}`;

  test('setup: admin crea borrador en el piloto B (objetivo del ataque)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_ADMIN_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');
    const r = await request.post('/api/received-services', {
      headers,
      data: {
        store_id: STORE_B,
        supplier: 'Proveedor E2E F1',
        total_amount: 100,
        save_as_draft: true,
        creation_key: CREATION_KEY,
      },
    });
    expect(r.status()).toBe(201);
    const b = await r.json();
    foreignDraftId = b.data?.id ?? '';
    expect(foreignDraftId).toBeTruthy();
    expect(b.data?.status).toBe('draft');
  });

  test('usuario del piloto A intenta MODIFICAR (cambio de estado) el servicio del piloto B → 403', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.patch('/api/received-services', {
      headers,
      data: { service_id: foreignDraftId, status: 'cancelled', reason: 'intento cross-store E2E' },
    });
    expect(r.status()).toBe(403);
  });

  test('usuario del piloto A intenta ANULAR (action=void) el servicio del piloto B → 403', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.patch('/api/received-services', {
      headers,
      data: { service_id: foreignDraftId, action: 'void', reason: 'intento cross-store E2E' },
    });
    expect(r.status()).toBe(403);
  });

  test('usuario del piloto A intenta EDITAR BORRADOR (update-draft) del piloto B → 403', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.patch('/api/received-services', {
      headers,
      data: { service_id: foreignDraftId, action: 'update-draft', total_amount: 9999 },
    });
    expect(r.status()).toBe(403);
  });

  test('usuario del piloto A intenta DISTRIBUIR el servicio del piloto B → 403', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.post('/api/received-services/distribute', {
      headers,
      data: { service_id: foreignDraftId },
    });
    expect(r.status()).toBe(403);
  });

  test('usuario del piloto A intenta ELIMINAR el servicio del piloto B → 403', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.delete(`/api/received-services?service_id=${foreignDraftId}`, { headers });
    expect(r.status()).toBe(403);
  });

  test('INTEGRIDAD: el servicio del piloto B sigue intacto (403 ≠ prueba: cero mutaciones)', async ({ request }) => {
    // El encargo exige comprobar que el rechazo NO produjo modificación de
    // datos: el borrador debe seguir existiendo, en estado draft, con su
    // importe original y sin cambio de fecha.
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_ADMIN_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.get(`/api/received-services?store_id=${STORE_B}&status=draft`, { headers });
    expect(r.status()).toBe(200);
    const services = (await r.json()).data as Array<{ id: string; status: string; total_amount: number }>;
    const target = services.find(s => s.id === foreignDraftId);
    expect(target).toBeTruthy();
    expect(target?.status).toBe('draft');
    expect(Number(target?.total_amount)).toBe(100);
  });

  test('limpieza: admin elimina el borrador del piloto B (net-zero)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_ADMIN_TOKEN not configured');
    test.skip(!foreignDraftId, 'setup falló — sin borrador objetivo');
    const r = await request.delete(`/api/received-services?service_id=${foreignDraftId}`, { headers });
    expect(r.status()).toBe(200);
    // Verificación de la eliminación (sin residuo del run).
    const list = await request.get(`/api/received-services?store_id=${STORE_B}&status=draft`, { headers });
    const services = (await list.json()).data as Array<{ id: string }>;
    expect(services.find(s => s.id === foreignDraftId)).toBeUndefined();
  });
});
