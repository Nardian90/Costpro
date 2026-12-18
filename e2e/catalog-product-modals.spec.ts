import { test, expect } from '@playwright/test';
import { freshAuthHeaders } from './fixtures/auth.fixture';
import { sb, signInViaUI } from './fixtures/session.fixture';

/**
 * CATALOG-MODALS-PILOT-001 (2026-12-18) — E2E focalizada de CreateProductModal
 * y EditProductModal: flujo REAL por UI (formulario → API → BD aislada del run),
 * con verificación de persistencia de precio + moneda y limpieza net-zero.
 *
 * Verifica:
 *   - Crear producto por UI en 320×640 (contexto móvil de proyecto) y 1280×800:
 *     nombre, SKU, costo, precio y moneda llegan al payload correcto y se
 *     persisten (products.price, products.price_currency).
 *   - Editar por UI con los valores iniciales conservados: cambiar precio y
 *     moneda persiste exacto (sin conversión automática — HARDENING-MULTICURRENCY).
 *   - Estructura responsive: el diálogo no desborda horizontalmente (scrollWidth
 *     == clientWidth del contenido) en ambos anchos.
 *   - Higiene net-zero: los productos creados por ESTE spec se eliminan (API
 *     real) y se verifica la ausencia.
 */

const STORE_A = process.env.E2E_TEST_STORE_ID || '';

async function openCatalogAndCreate(page: import('@playwright/test').Page, mobile: boolean) {
  await page.goto('/?view=catalog');
  await page.locator('button', { hasText: mobile ? /^Crear producto$/ : /^Crear$/ }).first().click();
  const dlg = page.locator('[data-slot="dialog-content"]').last();
  await dlg.waitFor({ state: 'visible', timeout: 15_000 });
  // Estructura responsive del contenido: sin desborde horizontal interno
  const overflow = await dlg.evaluate((el) => {
    const content = el.querySelector(':scope > div.flex-1');
    return content ? { scrollW: content.scrollWidth, clientW: content.clientWidth } : null;
  });
  expect(overflow).toBeTruthy();
  expect(overflow!.scrollW - overflow!.clientW).toBeLessThanOrEqual(8); // tolerancia del badge flotante de variantes
  return dlg;
}

async function createProductViaUi(
  page: import('@playwright/test').Page,
  mobile: boolean,
  sku: string,
  price: string,
  currency: string,
) {
  const dlg = await openCatalogAndCreate(page, mobile);
  const productName = `Producto E2E CMOD ${mobile ? '320' : '1280'}`;
  await dlg.locator('#product-name').fill(productName);
  await dlg.locator('#product-sku').fill(sku);
  await dlg.locator('#product-cost').fill('10');
  await dlg.locator('#product-price').fill(price);
  await dlg.locator('select[aria-label="Moneda del precio de venta"]').selectOption(currency);
  await dlg.getByRole('button', { name: 'Crear Producto' }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 45_000 });
  // El catálogo muestra el producto creado (búsqueda por SKU; la tarjeta móvil
  // muestra el nombre, la tabla desktop muestra el SKU — se espera el nombre)
  await page
    .locator('input[aria-label="Buscar productos del catálogo por nombre o código SKU"]')
    .fill(sku);
  await page.getByText(productName).first().waitFor({ state: 'visible', timeout: 45_000 });
  // Persistencia real: fila products con price y price_currency exactos
  const rows = await sb.select<{ id: string; price: number; price_currency: string }>(
    'products',
    `select=id,price,price_currency&store_id=eq.${STORE_A}&sku=eq.${sku}`,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].price).toBe(parseFloat(price));
  expect(rows[0].price_currency).toBe(currency);
  return rows[0].id;
}

async function editProductViaUi(
  page: import('@playwright/test').Page,
  mobile: boolean,
  initialPrice: string,
  initialCurrency: string,
  newPrice: string,
  newCurrency: string,
) {
  // La búsqueda activa deja solo la tarjeta del producto de prueba
  const trigger = mobile
    ? page.locator('button', { hasText: 'Info / Editar' }).first()
    : page.locator('[aria-label="Editar producto"]').first();
  await trigger.first().click();
  const dlg = page.locator('[data-slot="dialog-content"]').last();
  await dlg.waitFor({ state: 'visible', timeout: 15_000 });
  // Valores iniciales conservados (apertura con datos existentes)
  await expect(dlg.locator('#edit-product-price')).toHaveValue(initialPrice);
  await expect(dlg.locator('select[aria-label="Moneda del precio minorista"]')).toHaveValue(initialCurrency);
  // Editar precio y moneda
  await dlg.locator('#edit-product-price').fill(newPrice);
  await dlg.locator('select[aria-label="Moneda del precio minorista"]').selectOption(newCurrency);
  await dlg.getByRole('button', { name: 'Guardar Cambios' }).click();
  await dlg.waitFor({ state: 'hidden', timeout: 45_000 });
}

test.describe('CATALOG-MODALS-PILOT-001 — modales de producto (UI real, BD aislada)', () => {

  test('320×640: crear con precio+moneda, persistencia exacta, editar precio/moneda, net-zero', async ({ page, request }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    const sku = `E2E-CMOD-320-${Date.now().toString(36).toUpperCase()}`;
    let productId = '';

    await page.setViewportSize({ width: 320, height: 640 });
    try {
      await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
      const banner = page.locator('[aria-label="Consentimiento de cookies"]');
      if (await banner.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await page.locator('[aria-label="Rechazar cookies opcionales"]').click().catch(() => {});
      }
      // CREAR: 25.5 USD
      productId = await createProductViaUi(page, true, sku, '25.5', 'USD');

      // EDITAR: → 30 CUP
      await editProductViaUi(page, true, '25.5', 'USD', '30', 'CUP');
      const rows = await sb.select<{ price: number; price_currency: string }>(
        'products',
        `select=price,price_currency&id=eq.${productId}`,
      );
      expect(rows[0].price).toBe(30);
      expect(rows[0].price_currency).toBe('CUP');
    } finally {
      // Higiene net-zero: solo el producto de ESTE spec.
      if (productId) {
        const del = await request.delete(`/api/catalog/products/${productId}`, { headers: admin });
        expect(del.status()).toBe(200);
        const after = await sb.select('products', `select=id&id=eq.${productId}`);
        expect(after).toHaveLength(0);
      }
    }
  });

  test('1280×800: mismo flujo sin regresión en escritorio', async ({ page, request }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    const sku = `E2E-CMOD-1280-${Date.now().toString(36).toUpperCase()}`;
    let productId = '';

    await page.setViewportSize({ width: 1280, height: 800 });
    try {
      await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
      const banner = page.locator('[aria-label="Consentimiento de cookies"]');
      if (await banner.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await page.locator('[aria-label="Rechazar cookies opcionales"]').click().catch(() => {});
      }
      // CREAR: 40 EUR
      productId = await createProductViaUi(page, false, sku, '40', 'EUR');

      // EDITAR: → 50 CUP
      await editProductViaUi(page, false, '40', 'EUR', '50', 'CUP');
      const rows = await sb.select<{ price: number; price_currency: string }>(
        'products',
        `select=price,price_currency&id=eq.${productId}`,
      );
      expect(rows[0].price).toBe(50);
      expect(rows[0].price_currency).toBe('CUP');
    } finally {
      if (productId) {
        const del = await request.delete(`/api/catalog/products/${productId}`, { headers: admin });
        expect(del.status()).toBe(200);
        const after = await sb.select('products', `select=id&id=eq.${productId}`);
        expect(after).toHaveLength(0);
      }
    }
  });
});
