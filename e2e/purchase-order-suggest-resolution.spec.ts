import { test, expect } from '@playwright/test';
import { sb, signInViaUI } from './fixtures/session.fixture';

/**
 * PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001 (2026-12-20) — E2E real del
 * defecto P2 de PR #1889 (revisión de Codex: «Load beyond the first catalog
 * page for suggestions»), sobre la BD aislada del run (CostproE2E).
 *
 * PRUEBA DECISIVA de la misión: una sugerencia con `product_id` VÁLIDO cuyo
 * producto pertenece al catálogo de la tienda activa pero está DESPUÉS de
 * los primeros 500 registros (POS_PAGE_MAX=500, ORDER BY name) conserva su
 * vínculo — resuelto por la PUERTA REAL de productos (GET /api/pos/products
 * → RPC get_products_for_pos, JWT del usuario, filtro de tienda +
 * has_store_access) mediante el RESOLUTOR REAL de la app
 * (src/lib/purchase-orders/suggested-product-resolution.ts).
 *
 * Estrategia real probada en dos variantes:
 *  · Búsqueda dirigida por SKU (searchTerm) verificando la identidad por
 *    product_id EXACTO en los resultados.
 *  · Paginación real (limit=500, offset=500) para la sugerencia sin
 *    descriptivos fiables.
 *
 * Además se prueba en vivo:
 *  · El defecto original: la primera página de 500 NO contiene al producto
 *    (premisa del P2, verificada contra la puerta REAL).
 *  · Aislamiento: un producto de OTRA tienda jamás se resuelve (la puerta
 *    solo devuelve la tienda activa; no se inventa ningún id).
 *  · Producto inexistente: no se inventa ni conserva id.
 *  · Flujo REAL de la UI: el botón «Sugerir» del modal Nueva OC conserva el
 *    vínculo del producto fuera de página (única pieza controlada: el dato
 *    de ENTRADA de la analítica, interceptado porque el run no siembra
 *    ventas reales; catálogo, resolutor, puerta, POST y persistencia son
 *    100 % reales) y la OC persiste el product_id EXACTO por línea.
 *
 * Net-zero: los 501 productos sembrados y la OC creada se eliminan por ids
 * EXACTOS en finally; el global-teardown oficial ejecuta la teardown del run
 * y el guard de higiene demuestra net delta = 0.
 *
 * PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001 (2026-12-21) añade el
 * tercer test: producto REAL de la tienda activa con SKU de 133 caracteres
 * (> POS_SEARCH_MAX=100, admitido por el esquema de producto) situado fuera
 * de la primera página — el flujo REAL del botón «Sugerir» conserva el
 * vínculo exacto y la OC creada por UI persiste el product_id correcto con
 * cero recepción e impacto de inventario.
 */

const STORE_A = process.env.E2E_TEST_STORE_ID || '';
const TENANT_ID = process.env.E2E_RUN_TENANT_ID || null;

/** Fila mínima de catálogo devuelta por la puerta (resolutor real). */
interface CatalogRow {
  id: string;
  name: string;
  sku: string | null;
  unit_of_measure?: string | null;
  source?: string | null;
}

// El RESOLUTOR REAL de la aplicación (módulo puro, sin dependencias): la
// estrategia probada es exactamente la que ejecuta el modal en producción.
import { resolveSuggestedProducts } from '../src/lib/purchase-orders/suggested-product-resolution';

/** ÚNICA pieza sembrada por el spec: 500 rellenos + el producto objetivo
 *  (posición > 500 en ORDER BY name). Todo por service-role (patrón oficial
 *  de los specs de creación), con tenant del run, borrado por id exacto.
 *  EDGE-HARDENING-001: `targetSku` permite sembrar un SKU > 100 caracteres
 *  (el esquema de producto lo admite: min(1) sin tope). */
const FILLERS = 500;
const TAG = 'SUGCOV';

async function seedCatalog(
  targetSku: string = `${TAG}-T-500`,
): Promise<{ fillerIds: string[]; target: { id: string; name: string; sku: string; unit_of_measure: string } }> {
  const fillerRows = Array.from({ length: FILLERS }, (_, i) => ({
    store_id: STORE_A,
    tenant_id: TENANT_ID,
    name: `AA ${TAG} Relleno ${String(i).padStart(4, '0')}`,
    description: 'Relleno E2E SUGGEST-CATALOG-COVERAGE-001 (posición < 500)',
    sku: `${TAG}-F-${String(i).padStart(4, '0')}`,
    price: 1,
    cost_price: 0.5,
    category: 'E2E',
    unit_of_measure: 'unidad',
    supplier: 'E2E Run Supplier',
    is_active: true,
    status: 'ACTIVE',
    price_currency: 'CUP',
    stock_current: 0,
    cost_average: 0.5,
    min_stock: 1, // check constraint products_min_stock_check exige > 0
  }));
  const insertedFillers = await sb.insert<{ id: string }>('products', fillerRows);
  expect(insertedFillers).toHaveLength(FILLERS);

  const targetRows = await sb.insert<{ id: string }>('products', [{
    store_id: STORE_A,
    tenant_id: TENANT_ID,
    name: `Z9 ${TAG} Producto Objetivo Lejano`,
    description: 'Producto objetivo E2E SUGGEST-CATALOG-COVERAGE-001 (posición > 500)',
    sku: targetSku,
    price: 25,
    cost_price: 7,
    category: 'E2E',
    unit_of_measure: 'caja',
    supplier: 'E2E Run Supplier',
    is_active: true,
    status: 'ACTIVE',
    price_currency: 'CUP',
    stock_current: 0,
    cost_average: 7,
    min_stock: 1,
  }]);
  expect(targetRows).toHaveLength(1);
  return {
    fillerIds: insertedFillers.map((r) => r.id),
    target: {
      id: targetRows[0].id,
      name: `Z9 ${TAG} Producto Objetivo Lejano`,
      sku: targetSku,
      unit_of_measure: 'caja',
    },
  };
}

/** Limpieza por ids EXACTOS (en trozos para no saturar la URL), patrón de la
 *  fixture: inventory / product_cost_sheets / products por id exacto. */
async function removeProductsByIds(ids: string[]) {
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const list = chunk.join(',');
    await sb.delete('inventory', `product_id=in.(${list})`).catch(() => {});
    await sb.delete('product_cost_sheets', `product_id=in.(${list})`).catch(() => {});
    await sb.delete('products', `id=in.(${list})`);
  }
}

/** JWT de la sesión REAL del navegador (la app guarda la sesión Supabase en
 *  localStorage, no en cookies: page.request necesita el Bearer explícito).
 *  Respaldo: el token del admin del run provisionado por el global-setup. */
async function browserSessionToken(page: import('@playwright/test').Page): Promise<string> {
  const token = await page.evaluate(() => {
    for (const k of Object.keys(window.localStorage)) {
      if (k.endsWith('auth-token')) {
        try {
          const v = JSON.parse(window.localStorage.getItem(k) || '{}');
          if (v && typeof v.access_token === 'string') return v.access_token;
        } catch { /* siguiente clave */ }
      }
    }
    return '';
  });
  if (token) return token;
  const fallback = process.env.E2E_TEST_ADMIN_TOKEN || '';
  if (!fallback) throw new Error('sin token de sesión para la puerta');
  return fallback;
}

/** fetchPage REAL por la puerta oficial con la sesión del navegador. */
function makeRealDoorFetch(page: import('@playwright/test').Page, token: string) {
  return async (opts: { searchTerm?: string; limit?: number; offset?: number }) => {
    const params = new URLSearchParams({
      storeId: STORE_A,
      ...(opts.searchTerm ? { searchTerm: opts.searchTerm } : {}),
      ...(opts.limit !== undefined ? { limit: String(opts.limit) } : {}),
      ...(opts.offset !== undefined ? { offset: String(opts.offset) } : {}),
    });
    const resp = await page.request.get(`/api/pos/products?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok()) {
      throw new Error(`puerta /api/pos/products → HTTP ${resp.status()}`);
    }
    const body = await resp.json();
    return (body.products ?? []) as CatalogRow[];
  };
}

async function dismissCookies(page: import('@playwright/test').Page) {
  const banner = page.locator('[aria-label="Consentimiento de cookies"]');
  if (await banner.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await page.locator('[aria-label="Rechazar cookies opcionales"]').click().catch(() => {});
  }
}

test.describe('PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001 — resolución real fuera de la primera página (BD aislada)', () => {
  test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');

  test('puerta real + resolutor real: producto válido después de los primeros 500 conserva el vínculo', async ({ page }) => {
    test.setTimeout(300_000);
    const seeded = await seedCatalog();
    try {
      await test.step('sesión real por UI', async () => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
        await dismissCookies(page);
      });

      // ── Premisa del defecto P2, verificada contra la puerta REAL ──
      const door = makeRealDoorFetch(page, await browserSessionToken(page));
      const page1 = await test.step('primera página real de 500', () => door({ limit: 500, offset: 0 }));
      expect(page1.length).toBe(500); // primera página completa
      // El producto objetivo NO está en la primera página: con el código
      // anterior (catalogById de solo esa página) la sugerencia PERDÍA el
      // vínculo. Ese es exactamente el defecto de PR #1889.
      expect(page1.some((r) => r.id === seeded.target.id)).toBe(false);
      // …y SÍ pertenece al catálogo de la tienda (posición 501+):
      expect((await door({ limit: 500, offset: 500 })).some((r) => r.id === seeded.target.id)).toBe(true);

      // ── Resolutor REAL (el código de producción) sobre la puerta REAL ──
      // Variante 1: sugerencia con SKU vigente → búsqueda dirigida por SKU.
      const r1 = await resolveSuggestedProducts(
        [{ product_id: seeded.target.id, sku: seeded.target.sku, name: seeded.target.name }],
        page1,
        { fetchPage: door },
      );
      expect(r1.resolved.get(seeded.target.id)).toBeTruthy();
      expect(r1.resolved.get(seeded.target.id)).toMatchObject({
        id: seeded.target.id,
        name: seeded.target.name,
        sku: seeded.target.sku,
        unit_of_measure: 'caja',
      });
      expect(r1.unresolvedRefs).toHaveLength(0);
      expect(r1.incomplete).toBe(false);

      // Variante 2: sugerencia SIN descriptivos fiables → paginación real.
      const r2 = await resolveSuggestedProducts(
        [{ product_id: seeded.target.id, sku: null, name: 'Dato antiguo sin valor de búsqueda' }],
        page1,
        { fetchPage: door },
      );
      expect(r2.resolved.get(seeded.target.id)?.id).toBe(seeded.target.id);
      expect(r2.unresolvedRefs).toHaveLength(0);

      // ── Aislamiento real: producto de OTRA tienda (piloto B del run) ──
      const foreignId = process.env.E2E_TEST_FOREIGN_PRODUCT_ID!;
      const foreignData = (await sb.select<{ sku: string; name: string }>(
        'products', `select=sku,name&id=eq.${foreignId}`,
      ))[0];
      const r3 = await resolveSuggestedProducts(
        [{ product_id: foreignId, sku: foreignData?.sku ?? null, name: foreignData?.name ?? null }],
        page1,
        { fetchPage: door },
      );
      expect(r3.resolved.has(foreignId)).toBe(false); // jamás devuelto por la puerta de la tienda activa
      expect(r3.unresolvedRefs.map((u) => u.product_id)).toEqual([foreignId]);
      expect(r3.incomplete).toBe(false);

      // ── Producto inexistente: no se inventa ni conserva id ──
      const ghostId = '00000000-0000-0000-0000-000000000000';
      const r4 = await resolveSuggestedProducts(
        [{ product_id: ghostId, sku: 'NO-EXISTE-E2E', name: 'Fantasma E2E' }],
        page1,
        { fetchPage: door },
      );
      expect(r4.resolved.has(ghostId)).toBe(false);
      expect(r4.unresolvedRefs.map((u) => u.product_id)).toEqual([ghostId]);
      expect(r4.incomplete).toBe(false);

      // Evidencia durable (se extrae a audit-evidence/…/e2e/).
      test.info().attach('evidencia-resolucion-fuera-de-pagina.json', {
        contentType: 'application/json',
        body: JSON.stringify({
          run: process.env.E2E_RUN_ID,
          mision: 'PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001',
          store_id: STORE_A,
          premisa_defecto_p2: {
            primera_pagina_filas: page1.length,
            objetivo_en_primera_pagina: false,
            objetivo_en_offset_500: true,
          },
          producto_objetivo: seeded.target,
          resolucion_por_sku: {
            verificado: r1.resolved.has(seeded.target.id),
            descriptivos: r1.resolved.get(seeded.target.id),
          },
          resolucion_por_paginacion: { verificado: r2.resolved.has(seeded.target.id) },
          aislamiento_otra_tienda: {
            producto: foreignId,
            verificado: r3.resolved.has(foreignId),
            rechazado: !r3.resolved.has(foreignId),
          },
          producto_inexistente: { id: ghostId, verificado: false, incompleto: false },
        }, null, 2),
      });
    } finally {
      await removeProductsByIds([...seeded.fillerIds, seeded.target.id]);
      const after = await sb.select('products', `select=id&id=in.(${[...seeded.fillerIds, seeded.target.id].slice(0, 100).join(',')})`);
      expect(after).toHaveLength(0);
    }
  });

  test('UI real: el botón «Sugerir» conserva el vínculo del producto fuera de la primera página y la OC persiste el product_id exacto', async ({ page }) => {
    test.setTimeout(420_000);
    const seeded = await seedCatalog();
    let orderId = '';
    try {
      // ÚNICA pieza controlada del flujo: el DATO DE ENTRADA de la analítica
      // (el run aislado no siembra ventas reales). Se intercepta la RPC de
      // analítica ANTES de iniciar sesión — el dashboard del shell autenticado
      // también la consulta al entrar y React Query la cachea 60 s (staleTime):
      // la interceptación debe cubrir esa PRIMERA consulta para que el botón
      // «Sugerir» vea la sugerencia del producto objetivo. El resto — catálogo,
      // resolutor, puerta, POST y persistencia — es 100 % real, sin mocks.
      await page.route('**/rest/v1/rpc/get_store_analytics_advanced', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            period_days: 30,
            kpis: {},
            sales_series: [],
            top_products_revenue: [
              {
                product_id: seeded.target.id,
                name: seeded.target.name,
                sku: seeded.target.sku,
                category: 'E2E',
                revenue: 3000,
                quantity: 30,
                cost: 300,
                margin_pct: 10,
              },
            ],
            top_products_quantity: [],
            payment_distribution: [],
            weekday_distribution: [],
            hour_distribution: [],
            low_stock: [],
            slow_movers: [],
            overstock: [],
            category_margins: [],
            product_velocity: [],
          }),
        });
      });

      await test.step('sesión real por UI', async () => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
        await dismissCookies(page);
      });

      // Abrir el modal real y pulsar «Sugerir» (flujo real del usuario).
      await page.goto('/?view=purchase-orders');
      await page.getByRole('button', { name: 'Nueva OC', exact: true }).click();
      const dlg = page.locator('[data-slot="dialog-content"]').last();
      await dlg.waitFor({ state: 'visible', timeout: 20_000 });
      // aria-label real del botón: «Generar sugerencia inteligente de OC».
      await dlg.getByRole('button', { name: 'Generar sugerencia inteligente de OC' }).click();

      // La sugerencia CONSERVA el vínculo con los descriptivos vigentes del
      // catálogo (producto fuera de la primera página — defecto P2 corregido).
      const input = dlg.locator('input[aria-label="Producto del item 1"]');
      await expect(input).toHaveValue(seeded.target.name, { timeout: 60_000 });
      await expect(dlg.locator('input[aria-label="SKU del item 1"]')).toHaveValue(seeded.target.sku);
      await expect(dlg.locator('select[aria-label="Unidad de medida del item 1"]')).toHaveValue('caja');
      // Cantidad/coste recomendados de la sugerencia (30 días de reposición).
      await expect(dlg.locator('input[aria-label="Cantidad del item 1"]')).toHaveValue('30');
      await expect(dlg.locator('input[aria-label="Costo unitario del item 1"]')).toHaveValue('10');

      // Envío REAL del formulario → POST /api/purchase-orders con el id exacto.
      await dlg.locator('#po-supplier').fill('Proveedor E2E SUGCOV');
      await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
      await dlg.waitFor({ state: 'hidden', timeout: 30_000 });

      // Persistencia exacta en la BD aislada: la línea de la OC lleva el
      // product_id EXACTO del producto fuera de la primera página.
      const rows = await sb.select<{ id: string; status: string; total_amount: number; store_id: string }>(
        'purchase_orders',
        `select=id,status,total_amount,store_id&supplier_name=eq.Proveedor%20E2E%20SUGCOV&store_id=eq.${STORE_A}`,
      );
      expect(rows).toHaveLength(1);
      orderId = rows[0].id;
      expect(rows[0].status).toBe('draft');
      expect(rows[0].store_id).toBe(STORE_A);
      expect(Number(rows[0].total_amount)).toBe(300); // 30 × 10

      const items = await sb.select<{
        product_id: string; quantity_ordered: number; unit_cost: number;
        unit_of_measure: string; quantity_received: number;
      }>(
        'purchase_order_items',
        `select=product_id,quantity_ordered,unit_cost,unit_of_measure,quantity_received&po_id=eq.${orderId}`,
      );
      expect(items).toHaveLength(1);
      expect(items[0].product_id).toBe(seeded.target.id); // VÍNCULO EXACTO conservado
      expect(items[0].quantity_ordered).toBe(30);
      expect(items[0].unit_cost).toBe(10);
      expect(items[0].unit_of_measure).toBe('caja');
      expect(Number(items[0].quantity_received)).toBe(0); // sin recepción

      // Evidencia durable (se extrae a audit-evidence/…/e2e/).
      test.info().attach('evidencia-vinculo-sugerencia-fuera-de-pagina.json', {
        contentType: 'application/json',
        body: JSON.stringify({
          run: process.env.E2E_RUN_ID,
          mision: 'PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001',
          flujo: 'UI real: botón Sugerir → resolutor → puerta → POST → persistencia',
          store_id: STORE_A,
          producto_objetivo: { ... seeded.target, posicion: '> 500 (fuera de la primera página)' },
          purchase_order: { id: orderId, status: rows[0].status, total_amount: rows[0].total_amount },
          items_persistidos: items,
          nota_entrada: 'La RPC de analítica se interceptó como DATO DE ENTRADA (el run no siembra ventas); catálogo/puerta/resolutor/POST/persistencia 100% reales.',
        }, null, 2),
      });
    } finally {
      if (orderId) {
        await sb.delete('purchase_order_items', `po_id=eq.${orderId}`);
        await sb.delete('purchase_orders', `id=eq.${orderId}`);
        const after = await sb.select('purchase_orders', `select=id&id=eq.${orderId}`);
        expect(after).toHaveLength(0);
      }
      await removeProductsByIds([...seeded.fillerIds, seeded.target.id]);
    }
  });

  test('EDGE-HARDENING: SKU de 133 caracteres fuera de la primera página — el flujo real de UI conserva el vínculo y la OC persiste el product_id exacto (cero recepción e impacto de inventario)', async ({ page }) => {
    test.setTimeout(420_000);
    // SKU > POS_SEARCH_MAX (100): 13 + 120 = 133 caracteres — el esquema de
    // producto lo admite (sku: z.string().min(1)); la puerta rechazaría un
    // término de búsqueda con la longitud COMPLETA (POS_SEARCH_MAX=100).
    const longSku = `SUGEDGE-LONG-${'K'.repeat(120)}`;
    expect(longSku.length).toBeGreaterThan(100);
    const seeded = await seedCatalog(longSku);
    let orderId = '';
    try {
      // ÚNICA pieza controlada (DATO DE ENTRADA de la analítica, patrón de
      // #1892): la sugerencia trae el SKU COMPLETO de 133 caracteres.
      // Catálogo, resolutor, puerta, POST y persistencia son 100 % reales.
      await page.route('**/rest/v1/rpc/get_store_analytics_advanced', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            period_days: 30,
            kpis: {},
            sales_series: [],
            top_products_revenue: [
              {
                product_id: seeded.target.id,
                name: seeded.target.name,
                sku: longSku,
                category: 'E2E',
                revenue: 3000,
                quantity: 30,
                cost: 300,
                margin_pct: 10,
              },
            ],
            top_products_quantity: [],
            payment_distribution: [],
            weekday_distribution: [],
            hour_distribution: [],
            low_stock: [],
            slow_movers: [],
            overstock: [],
            category_margins: [],
            product_velocity: [],
          }),
        });
      });

      await test.step('sesión real por UI', async () => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
        await dismissCookies(page);
      });

      // Premisa del defecto verificada contra la PUERTA REAL: el producto con
      // SKU largo NO está en la primera página de 500, pero SÍ en el catálogo
      // de la tienda activa (offset 500).
      const door = makeRealDoorFetch(page, await browserSessionToken(page));
      const page1 = await test.step('primera página real de 500', () => door({ limit: 500, offset: 0 }));
      expect(page1.length).toBe(500);
      expect(page1.some((r) => r.id === seeded.target.id)).toBe(false);
      expect((await door({ limit: 500, offset: 500 })).some((r) => r.id === seeded.target.id)).toBe(true);

      // Resolutor REAL sobre la puerta REAL con el SKU de 133 caracteres:
      // la búsqueda por el PREFIJO (≤ 100) es compatible con la puerta y la
      // identidad exacta por product_id se verifica (cero términos rechazados).
      const rLong = await resolveSuggestedProducts(
        [{ product_id: seeded.target.id, sku: longSku, name: seeded.target.name }],
        page1,
        { fetchPage: door },
      );
      expect(rLong.resolved.get(seeded.target.id)).toMatchObject({
        id: seeded.target.id,
        sku: longSku,
        unit_of_measure: 'caja',
      });
      expect(rLong.unresolvedRefs).toHaveLength(0);
      expect(rLong.incomplete).toBe(false);

      // Estado de inventario ANTES de la OC (para demostrar cero impacto).
      const invBefore = await sb.select<{ id: string }>(
        'inventory', `select=id&product_id=eq.${seeded.target.id}`,
      );

      // Flujo REAL de la UI: botón «Sugerir» con la sugerencia de SKU largo.
      await page.goto('/?view=purchase-orders');
      await page.getByRole('button', { name: 'Nueva OC', exact: true }).click();
      const dlg = page.locator('[data-slot="dialog-content"]').last();
      await dlg.waitFor({ state: 'visible', timeout: 20_000 });
      await dlg.getByRole('button', { name: 'Generar sugerencia inteligente de OC' }).click();

      // El vínculo EXACTO se conserva con los descriptivos vigentes del
      // catálogo y el SKU COMPLETO (133 chars) — el defecto P2 lo perdía.
      const input = dlg.locator('input[aria-label="Producto del item 1"]');
      await expect(input).toHaveValue(seeded.target.name, { timeout: 60_000 });
      await expect(dlg.locator('input[aria-label="SKU del item 1"]')).toHaveValue(longSku);
      await expect(dlg.locator('select[aria-label="Unidad de medida del item 1"]')).toHaveValue('caja');
      await expect(dlg.locator('input[aria-label="Cantidad del item 1"]')).toHaveValue('30');
      await expect(dlg.locator('input[aria-label="Costo unitario del item 1"]')).toHaveValue('10');

      // Envío REAL del formulario → POST /api/purchase-orders.
      await dlg.locator('#po-supplier').fill('Proveedor E2E SUGEDGE');
      await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
      await dlg.waitFor({ state: 'hidden', timeout: 30_000 });

      // Persistencia exacta en la BD aislada: borrador con el product_id
      // EXACTO del producto con SKU largo fuera de la primera página.
      const rows = await sb.select<{ id: string; status: string; total_amount: number; store_id: string }>(
        'purchase_orders',
        `select=id,status,total_amount,store_id&supplier_name=eq.Proveedor%20E2E%20SUGEDGE&store_id=eq.${STORE_A}`,
      );
      expect(rows).toHaveLength(1);
      orderId = rows[0].id;
      expect(rows[0].status).toBe('draft');
      expect(rows[0].store_id).toBe(STORE_A);
      expect(Number(rows[0].total_amount)).toBe(300); // 30 × 10

      const items = await sb.select<{
        product_id: string; quantity_ordered: number; unit_cost: number;
        unit_of_measure: string; quantity_received: number;
      }>(
        'purchase_order_items',
        `select=product_id,quantity_ordered,unit_cost,unit_of_measure,quantity_received&po_id=eq.${orderId}`,
      );
      expect(items).toHaveLength(1);
      expect(items[0].product_id).toBe(seeded.target.id); // VÍNCULO EXACTO
      expect(items[0].quantity_ordered).toBe(30);
      expect(items[0].unit_cost).toBe(10);
      expect(items[0].unit_of_measure).toBe('caja');
      expect(Number(items[0].quantity_received)).toBe(0); // cero recepción

      // Cero impacto de inventario: sin filas nuevas y stock intacto.
      const invAfter = await sb.select<{ id: string }>(
        'inventory', `select=id&product_id=eq.${seeded.target.id}`,
      );
      expect(invAfter.length).toBe(invBefore.length);
      const productAfter = await sb.select<{ stock_current: number }>(
        'products', `select=stock_current&id=eq.${seeded.target.id}`,
      );
      expect(Number(productAfter[0]?.stock_current ?? 0)).toBe(0);

      // Evidencia durable (se extrae a audit-evidence/…/e2e/).
      test.info().attach('evidencia-sku-largo-fuera-de-pagina.json', {
        contentType: 'application/json',
        body: JSON.stringify({
          run: process.env.E2E_RUN_ID,
          mision: 'PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001',
          store_id: STORE_A,
          sku_objetivo: { valor: longSku, longitud: longSku.length, pos_search_max: 100 },
          producto_objetivo: { ...seeded.target, posicion: '> 500 (fuera de la primera página)' },
          premisa: {
            primera_pagina_filas: page1.length,
            objetivo_en_primera_pagina: false,
            objetivo_en_offset_500: true,
          },
          resolucion_resolutor_real: {
            verificado: rLong.resolved.has(seeded.target.id),
            descriptivos: rLong.resolved.get(seeded.target.id),
            incompleto: rLong.incomplete,
          },
          purchase_order: { id: orderId, status: rows[0].status, total_amount: rows[0].total_amount },
          items_persistidos: items,
          impacto_inventario: { inventory_antes: invBefore.length, inventory_despues: invAfter.length, stock_current: productAfter[0]?.stock_current ?? 0 },
          nota_entrada: 'La RPC de analítica se interceptó como DATO DE ENTRADA (el run no siembra ventas); catálogo/puerta/resolutor/POST/persistencia 100% reales.',
        }, null, 2),
      });
    } finally {
      if (orderId) {
        await sb.delete('purchase_order_items', `po_id=eq.${orderId}`);
        await sb.delete('purchase_orders', `id=eq.${orderId}`);
        const after = await sb.select('purchase_orders', `select=id&id=eq.${orderId}`);
        expect(after).toHaveLength(0);
      }
      await removeProductsByIds([...seeded.fillerIds, seeded.target.id]);
    }
  });
});
