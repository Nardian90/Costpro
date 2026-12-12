import { test, expect } from '@playwright/test';
import { freshAuthHeaders } from './fixtures/auth.fixture';

/**
 * E2E: R-19 (CAT-005) — el rol clerk NO puede modificar precios.
 * Batería de rol por la vía API REAL (puerta /api/catalog/** contra la BD
 * aislada del run; el guard vive en la BD — trigger sobre products y
 * product_variants — de modo que la vía API es la primera línea probada):
 *
 *   Negativas (clerk):
 *     - PATCH price / precio_empresa / cost_price → 403 ERR_CLERK_PRICE_CHANGE_FORBIDDEN.
 *     - POST bulk-price (RPC transaccional) → 403.
 *     - PATCH precio de variante → 403.
 *   Positivas (permisos actuales conservados):
 *     - Clerk PATCH descripción/categoría → 200 (y precio idéntico → 200).
 *     - Admin PATCH price → 200 + persistencia verificada.
 *     - Admin bulk-price → 200.
 *     - Admin PATCH precio de variante → 200.
 *   Higiene net-zero: el producto de prueba (y su variante) se eliminan al
 *   final y se verifica la ausencia.
 */

const BASE = '/api/catalog';

test.describe('R-19 — clerk no puede modificar precios (API real, BD aislada)', () => {
  const STORE_A = process.env.E2E_TEST_STORE_ID || '';
  const SKU = `E2E-R19-${Date.now().toString(36).toUpperCase()}`;

  test('clerk bloqueado en precios; ediciones no-precio y admin intactas (round-trip net-zero)', async ({ request }) => {
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const clerk = await freshAuthHeaders('user');
    test.skip(!clerk, 'E2E_TEST_USER_TOKEN not configured');

    // ── 1. Admin crea el producto de prueba (price 100, cost 60). ──
    const createRes = await request.post(`${BASE}/products`, {
      headers: admin,
      data: { name: 'Producto E2E R19', sku: SKU, price: 100, cost_price: 60, store_id: STORE_A, unit_of_measure: 'unidad', is_service: false },
    });
    expect(createRes.status()).toBe(201);
    const productId = ((await createRes.json()).product as { id: string }).id;

    // ── 2. Admin crea una variante (price 100) y se localiza por el catálogo POS. ──
    const varRes = await request.post(`${BASE}/products/${productId}/variants`, {
      headers: admin,
      data: { name: 'Variante E2E R19', price: 100 },
    });
    expect(varRes.status()).toBe(201);

    const readPos = async () => {
      const res = await request.get(
        `/api/pos/products?storeId=${STORE_A}&searchTerm=${encodeURIComponent(SKU)}`,
        { headers: admin },
      );
      expect(res.status()).toBe(200);
      return (await res.json()).products as Array<{ id: string; price: number; product_variants?: Array<{ id: string; price: number }> }>;
    };

    let products = await readPos();
    const created = products.find((p) => p.id === productId);
    expect(created?.price).toBe(100);
    const variantId = created?.product_variants?.[0]?.id ?? '';
    expect(variantId).toBeTruthy();

    try {
      // ── 3. Negativas clerk — producto. ──
      const rejects: Array<[string, Record<string, unknown>]> = [
        ['price', { price: 999 }],
        ['precio_empresa', { precio_empresa: 250 }],
        ['cost_price', { cost_price: 111 }],
      ];
      for (const [label, data] of rejects) {
        const res = await request.patch(`${BASE}/products/${productId}`, { headers: clerk, data });
        expect(res.status(), `clerk cambia ${label} → 403`).toBe(403);
        const body = await res.json();
        expect(String(body.error || '')).toContain('ERR_CLERK_PRICE_CHANGE_FORBIDDEN');
      }

      // ── 4. Negativa clerk — precio masivo (RPC transaccional). ──
      const bulkRes = await request.post(`${BASE}/products/bulk-price`, {
        headers: clerk,
        data: { productIds: [productId], storeId: STORE_A, field: 'price', method: 'markup', value: 10 },
      });
      expect(bulkRes.status()).toBe(403);
      expect(String((await bulkRes.json()).error || '')).toContain('ERR_CLERK_PRICE_CHANGE_FORBIDDEN');

      // ── 5. Negativa clerk — precio de variante. ──
      const varPatch = await request.patch(`${BASE}/variants/${variantId}`, { headers: clerk, data: { price: 555 } });
      expect(varPatch.status()).toBe(403);
      expect(String((await varPatch.json()).error || '')).toContain('ERR_CLERK_PRICE_CHANGE_FORBIDDEN');

      // ── 6. Sin escrituras parciales: el precio persiste intacto tras los rechazos. ──
      products = await readPos();
      const afterRejects = products.find((p) => p.id === productId);
      expect(afterRejects?.price).toBe(100);
      expect(afterRejects?.product_variants?.[0]?.price).toBe(100);

      // ── 7. Positiva clerk — edición NO-precio conservada (descripción/categoría). ──
      const descRes = await request.patch(`${BASE}/products/${productId}`, {
        headers: clerk,
        data: { description: 'desc editada por clerk', category: 'cat-r19' },
      });
      expect(descRes.status()).toBe(200);

      // 7b. Clerk envía el MISMO precio + edición de nombre → permitido (solo cambios reales se bloquean).
      const samePriceRes = await request.patch(`${BASE}/products/${productId}`, {
        headers: clerk,
        data: { price: 100, name: 'Producto E2E R19 (renombrado clerk)' },
      });
      expect(samePriceRes.status()).toBe(200);

      // ── 8. Positiva admin — precios modificables (permisos actuales intactos). ──
      const adminPatch = await request.patch(`${BASE}/products/${productId}`, { headers: admin, data: { price: 150 } });
      expect(adminPatch.status()).toBe(200);
      expect(((await adminPatch.json()).product as { previous: { price: number } }).previous.price).toBe(100);

      const adminBulk = await request.post(`${BASE}/products/bulk-price`, {
        headers: admin,
        data: { productIds: [productId], storeId: STORE_A, field: 'price', method: 'markup', value: 10 },
      });
      expect(adminBulk.status()).toBe(200);
      expect((await adminBulk.json()).updated_products).toBe(1);

      const adminVarPatch = await request.patch(`${BASE}/variants/${variantId}`, { headers: admin, data: { price: 165 } });
      expect(adminVarPatch.status()).toBe(200);

      // Persistencia final: 150 * 1.10 = 165 (producto) y variante 165.
      products = await readPos();
      const final = products.find((p) => p.id === productId);
      expect(final?.price).toBe(165);
      expect(final?.product_variants?.[0]?.price).toBe(165);
    } finally {
      // ── 9. Higiene net-zero: variante y producto de prueba fuera. ──
      const delVar = await request.delete(`${BASE}/variants/${variantId}`, { headers: admin });
      expect(delVar.status()).toBe(200);
      const delProd = await request.delete(`${BASE}/products/${productId}`, { headers: admin });
      expect(delProd.status()).toBe(200);

      products = await readPos();
      expect(products.find((p) => p.id === productId)).toBeUndefined();
    }
  });
});
