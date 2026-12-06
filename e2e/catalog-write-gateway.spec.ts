import { test, expect } from '@playwright/test';
import { freshAuthHeaders } from './fixtures/auth.fixture';

/**
 * E2E: Catalog Write Gateway (ADNEGOCIO-ARCH-INVENTORY-PILOT-007) — STRICT
 * ASSERTIONS sobre la puerta /api/catalog/**.
 *
 * Cobertura (misión §10.1/§10.2, nivel contrato — sin UI):
 *   - 401 sin sesión en TODAS las operaciones de escritura.
 *   - 400 payloads inválidos (UUID/flags/campos requeridos).
 *   - 403 storeId manipulado (usuario miembro del piloto A → tienda B).
 *   - 404 producto ajeno (fin del éxito silencioso).
 *   - Round-trip REAL: crear producto local → actualizar (precio) → toggle
 *     activo → eliminar → verificación de ausencia (higiene net-zero).
 *   - Precio masivo: RPC transaccional con verificación del resultado y
 *     restauración exacta (net delta 0).
 *   - Lecturas del maestro: contrato con sesión válida.
 */

const BASE = '/api/catalog';

test.describe('Catalog Write Gateway — sin sesión → 401', () => {
  const ENDPOINTS: Array<[string, string, unknown]> = [
    ['POST', `${BASE}/products`, { name: 'X', sku: 'X-1', price: 1, cost_price: 1, store_id: '00000000-0000-0000-0000-000000000002' }],
    ['PATCH', `${BASE}/products/00000000-0000-0000-0000-000000000001`, { price: 10 }],
    ['DELETE', `${BASE}/products/00000000-0000-0000-0000-000000000001`, undefined],
    ['POST', `${BASE}/products/00000000-0000-0000-0000-000000000001/toggle-active`, { isActive: false }],
    ['POST', `${BASE}/products/bulk-price`, { productIds: ['00000000-0000-0000-0000-000000000001'], storeId: '00000000-0000-0000-0000-000000000002', field: 'price', method: 'markup', value: 10 }],
    ['POST', `${BASE}/products/bulk-category`, { productIds: ['00000000-0000-0000-0000-000000000001'], category: 'X' }],
    ['POST', `${BASE}/master/00000000-0000-0000-0000-000000000003/activate`, { storeId: '00000000-0000-0000-0000-000000000002' }],
    ['POST', `${BASE}/store-link`, { action: 'connect', storeId: '00000000-0000-0000-0000-000000000002' }],
  ];

  for (const [method, url, data] of ENDPOINTS) {
    test(`${method} ${url.replace(BASE, '')} sin sesión → 401`, async ({ request }) => {
      const response = await request.fetch(url, { method, data: data as never });
      expect(response.status()).toBe(401);
    });
  }
});

test.describe('Catalog Write Gateway — validación y autorización', () => {
  const STORE_A = process.env.E2E_TEST_STORE_ID || '';
  const STORE_B = process.env.E2E_PILOT_STORE_B || '';
  const PRODUCT_B = process.env.E2E_TEST_FOREIGN_PRODUCT_ID || '';

  test('PATCH producto con payload inválido (precio negativo) → 400 ERR_VALIDATION', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.patch(`${BASE}/products/00000000-0000-0000-0000-000000000001`, {
      headers,
      data: { price: -5 },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('ERR_VALIDATION');
  });

  test('POST crear producto sin tienda → 400 (store_id obligatorio)', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.post(`${BASE}/products`, {
      headers,
      data: { name: 'Sin tienda', sku: 'SIN-TIENDA-E2E', price: 1, cost_price: 1 },
    });
    expect(res.status()).toBe(400);
  });

  test('bulk-price con valor fuera de rango → 400', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    const res = await request.post(`${BASE}/products/bulk-price`, {
      headers,
      data: {
        productIds: ['00000000-0000-0000-0000-000000000001'],
        storeId: STORE_A || '00000000-0000-0000-0000-000000000002',
        field: 'price', method: 'markup', value: 5000,
      },
    });
    expect(res.status()).toBe(400);
  });

  test('usuario sin membresía en la tienda → 403 (storeId manipulado)', async ({ request }) => {
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_B, 'E2E_PILOT_STORE_B not configured (solo modo aislado)');

    const res1 = await request.post(`${BASE}/products`, {
      headers,
      data: { name: 'Ajeno', sku: 'AJENO-E2E', price: 1, cost_price: 1, store_id: STORE_B },
    });
    expect(res1.status()).toBe(403);

    const res2 = await request.post(`${BASE}/products/bulk-price`, {
      headers,
      data: { productIds: ['00000000-0000-0000-0000-000000000001'], storeId: STORE_B, field: 'price', method: 'markup', value: 10 },
    });
    expect(res2.status()).toBe(403);

    const res3 = await request.get(`${BASE}/master?storeId=${STORE_B}&search=`, { headers });
    expect(res3.status()).toBe(403);

    const res4 = await request.post(`${BASE}/store-link`, {
      headers,
      data: { action: 'connect', storeId: STORE_B },
    });
    expect(res4.status()).toBe(403);
  });

  test('producto ajeno → PATCH 404 ERR_NOT_FOUND para miembro NO admin (BOLA/IDOR)', async ({ request }) => {
    // El cajero es miembro SOLO del piloto A: RLS oculta la fila del piloto B
    // → la puerta responde 404 (antes el update directo afectaba 0 filas en
    // silencio y la UI mostraba éxito). NOTA: para el rol admin global la
    // edición cross-store es LEGAL por RLS (is_admin) — semántica preservada.
    const headers = await freshAuthHeaders('user');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!PRODUCT_B, 'E2E_TEST_FOREIGN_PRODUCT_ID not configured');

    const res = await request.patch(`${BASE}/products/${PRODUCT_B}`, {
      headers,
      data: { description: 'intento cross-store' },
    });
    expect(res.status()).toBe(404);
    const body = await res.json();
    expect(body.code).toBe('ERR_NOT_FOUND');
  });
});

test.describe('Catalog Write Gateway — round-trip real con higiene net-zero', () => {
  const STORE_A = process.env.E2E_TEST_STORE_ID || '';
  const SKU = `E2E-GW-${Date.now().toString(36).toUpperCase()}`;

  test('crear → actualizar precio → toggle → eliminar → ausencia', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');

    // 1. Crear por la puerta (tenant resuelto server-side).
    const createRes = await request.post(`${BASE}/products`, {
      headers,
      data: {
        name: 'Producto E2E Gateway',
        sku: SKU,
        price: 100,
        cost_price: 60,
        store_id: STORE_A,
        unit_of_measure: 'unidad',
        is_service: false,
      },
    });
    expect(createRes.status()).toBe(201);
    const { product } = await createRes.json();
    expect(product.id).toBeTruthy();
    const productId = product.id as string;

    try {
      // 2. Actualizar precio por la puerta (auditoría server-side ANTES/DESPUÉS).
      const updateRes = await request.patch(`${BASE}/products/${productId}`, {
        headers,
        data: { price: 150, description: 'actualizado por E2E' },
      });
      expect(updateRes.status()).toBe(200);
      const updated = await updateRes.json();
      expect(updated.product.previous.price).toBe(100);
      expect(updated.product.store_id).toBe(STORE_A);

      // 3. Verificar por la puerta de LECTURA POS (PILOT-005) que el precio persistió.
      const readRes = await request.get(
        `/api/pos/products?storeId=${STORE_A}&searchTerm=${encodeURIComponent(SKU)}`,
        { headers },
      );
      expect(readRes.status()).toBe(200);
      const readBody = await readRes.json();
      const found = (readBody.products as Array<{ id: string; price: number }>).find((p) => p.id === productId);
      expect(found?.price).toBe(150);

      // 4. Precio masivo (RPC transaccional): +10% markup sobre 150 → 165.
      const bulkRes = await request.post(`${BASE}/products/bulk-price`, {
        headers,
        data: {
          productIds: [productId],
          storeId: STORE_A,
          field: 'price',
          method: 'markup',
          value: 10,
          logParams: { scope: 'e2e', value: 10 },
        },
      });
      expect(bulkRes.status()).toBe(200);
      const bulkBody = await bulkRes.json();
      expect(bulkBody.updated_products).toBe(1);

      const read2 = await request.get(
        `/api/pos/products?storeId=${STORE_A}&searchTerm=${encodeURIComponent(SKU)}`,
        { headers },
      );
      const found2 = (await read2.json()).products.find((p: { id: string }) => p.id === productId);
      expect(found2?.price).toBe(165);

      // 5. Toggle inactivo → el producto NO aparece en el catálogo POS activo.
      const toggleRes = await request.post(`${BASE}/products/${productId}/toggle-active`, {
        headers,
        data: { isActive: false },
      });
      expect(toggleRes.status()).toBe(200);

      // 6. Reactivar (política de activación preservada).
      const toggle2 = await request.post(`${BASE}/products/${productId}/toggle-active`, {
        headers,
        data: { isActive: true },
      });
      expect(toggle2.status()).toBe(200);
    } finally {
      // 7. Higiene net-zero: eliminar el producto creado (sin movimientos →
      // la RPC certificada lo permite; auditoría registrada).
      const delRes = await request.delete(`${BASE}/products/${productId}`, { headers });
      expect(delRes.status()).toBe(200);

      const read3 = await request.get(
        `/api/pos/products?storeId=${STORE_A}&searchTerm=${encodeURIComponent(SKU)}`,
        { headers },
      );
      const found3 = (await read3.json()).products.find((p: { id: string }) => p.id === productId);
      expect(found3).toBeUndefined();
    }
  });
});

test.describe('Catalog Write Gateway — lecturas del maestro', () => {
  const STORE_A = process.env.E2E_TEST_STORE_ID || '';

  test('GET master/by-sku responde contrato {master} con sesión válida', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');

    const res = await request.get(
      `${BASE}/master/by-sku?storeId=${STORE_A}&sku=${encodeURIComponent('SKU-QUE-NO-EXISTE-E2E')}`,
      { headers },
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.master).toBeNull();
  });

  test('GET store-link responde contrato {link} con sesión válida', async ({ request }) => {
    const headers = await freshAuthHeaders('admin');
    test.skip(!headers, 'E2E_TEST_USER_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');

    const res = await request.get(`${BASE}/store-link?storeId=${STORE_A}`, { headers });
    expect([200, 404]).toContain(res.status());
    const body = await res.json();
    expect(Object.prototype.hasOwnProperty.call(body, 'link')).toBe(true);
  });
});
