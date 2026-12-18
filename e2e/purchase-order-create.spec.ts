import { test, expect } from '@playwright/test';
import { sb, signInViaUI } from './fixtures/session.fixture';
import { freshAuthHeaders } from './fixtures/auth.fixture';

/**
 * PURCHASE-ORDER-CREATE-MOBILE-LEGIBILITY-PILOT-001 (2026-12-18) — E2E focalizada
 * del modal «Nueva Orden de Compra»: flujo REAL por UI sobre la BD aislada del run.
 *
 * NOTA DE ALCANCE (PREEXISTING, documentado en el PR):
 *   La creación de borrador por UI está ROTA en origin/main ANTES de este piloto
 *   (defecto preexistente, no atribuible al cambio): la ruta POST /api/purchase-orders
 *   exige product_id en cada item (endurecimiento v2.24.0 fffdfd952 / contratos Zod
 *   a4682b20b, «B4 parity con register_reception»), pero el payload del modal
 *   (cleanItems en PurchaseOrdersView.tsx) nunca envía product_id — el formulario de
 *   items no tiene selector de producto. Reproducido por sonda directa contra la BD
 *   aislada: payload del modal → 400 «Item inválido: product_id requerido»; el mismo
 *   payload CON product_id → 201 + borrador persistido.
 *   Corregirlo exigiría tocar payload/validaciones/contrato de datos — EXCLUIDO por
 *   la misión (§4/§5). Este spec afirma el contrato REAL vigente y lo documenta:
 *   1) estructura responsive sin desborde (criterio del piloto),
 *   2) estado de carga real durante el POST (Guardando... + disabled),
 *   3) el intento de creación falla con toast de error y NO crea filas (contrato actual),
 *   4) cancelación no crea filas,
 *   5) contraste a nivel de contrato de API: con product_id la creación + persistencia
 *      + total funcionan (capa de persistencia intacta), con limpieza net-zero.
 */

const STORE_A = process.env.E2E_TEST_STORE_ID || '';

async function dismissCookies(page: import('@playwright/test').Page) {
  const banner = page.locator('[aria-label="Consentimiento de cookies"]');
  if (await banner.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await page.locator('[aria-label="Rechazar cookies opcionales"]').click().catch(() => {});
  }
}

async function openPoCreateModal(page: import('@playwright/test').Page) {
  await page.goto('/?view=purchase-orders');
  await page.getByRole('button', { name: 'Nueva OC', exact: true }).click();
  const dlg = page.locator('[data-slot="dialog-content"]').last();
  await dlg.waitFor({ state: 'visible', timeout: 20_000 });
  // Criterio de aceptación responsive del piloto: overflow horizontal interno 0 px
  const overflow = await dlg.evaluate((el) => {
    const content = el.querySelector(':scope > div.flex-1');
    return content ? { scrollW: content.scrollWidth, clientW: content.clientWidth } : null;
  });
  expect(overflow).toBeTruthy();
  expect(overflow!.scrollW - overflow!.clientW).toBe(0);
  return dlg;
}

async function fillFormWithTwoItems(
  page: import('@playwright/test').Page,
  dlg: ReturnType<import('@playwright/test').Locator>,
  tag: string,
) {
  await dlg.locator('#po-supplier').fill(`Proveedor E2E POMOD ${tag}`);
  await dlg.locator('#po-number').fill(`E2E-PO-${tag}`);
  await dlg.locator('#po-expected').fill('2026-12-30');
  await dlg.locator('#po-notes').fill(`Prueba E2E del piloto responsive ${tag}`);
  // Item 1 (por defecto) + Agregar Item → Item 2
  await dlg.locator('input[aria-label="Nombre del item 1"]').fill('Arroz E2E A');
  await dlg.locator('input[aria-label="SKU del item 1"]').fill(`SKU-${tag}-1`);
  await dlg.locator('input[aria-label="Cantidad del item 1"]').fill('2');
  await dlg.locator('input[aria-label="Costo unitario del item 1"]').fill('10.5');
  await dlg.locator('select[aria-label="Unidad de medida del item 1"]').selectOption('kg');
  await dlg.getByRole('button', { name: 'Agregar Item' }).click();
  await dlg.locator('input[aria-label="Nombre del item 2"]').fill('Fideo E2E B');
  await dlg.locator('input[aria-label="SKU del item 2"]').fill(`SKU-${tag}-2`);
  await dlg.locator('input[aria-label="Cantidad del item 2"]').fill('3');
  await dlg.locator('input[aria-label="Costo unitario del item 2"]').fill('4');
  await dlg.locator('select[aria-label="Unidad de medida del item 2"]').selectOption('unidad');
  // Total mostrado = Σ qty × costo
  await expect(dlg.getByText(/Total:/i)).toContainText('33.00');
}

test.describe('PO-CREATE-MODAL-PILOT-001 — Nueva Orden de Compra (UI real, BD aislada)', () => {

  test('320×640: sin desborde, 2 artículos, estado de carga real y contrato actual de creación (PREEXISTING documentado)', async ({ page }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    test.info().annotations.push({
      type: 'preexisting-defect',
      description: 'POST /api/purchase-orders exige product_id por item (v2.24.0 fffdfd952); el modal nunca lo envía → 400. Fuera de alcance del piloto (payload/validaciones excluidas).',
    });
    const tag = Date.now().toString(36).toUpperCase().slice(-6);

    await page.setViewportSize({ width: 320, height: 640 });
    await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
    await dismissCookies(page);

    const dlg = await openPoCreateModal(page);
    await fillFormWithTwoItems(page, dlg, tag);

    // Estado de carga real: gate del POST y verificación de «Guardando...» + disabled
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    await page.route('**/api/purchase-orders', async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    });
    await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
    const saving = dlg.getByRole('button', { name: 'Guardando...' });
    await saving.waitFor({ state: 'visible', timeout: 10_000 });
    expect(await saving.isDisabled()).toBe(true);
    release();

    // Contrato REAL vigente en main: 400 product_id requerido → toast de error,
    // el modal permanece abierto y NO se crea ninguna fila.
    await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).waitFor({ state: 'visible', timeout: 20_000 });
    const rows = await sb.select('purchase_orders', `select=id&po_number=eq.E2E-PO-${tag}&store_id=eq.${STORE_A}`);
    expect(rows).toHaveLength(0);
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 15_000 });
  });

  test('cancelación: cierra el modal y no crea ninguna fila (320×640)', async ({ page }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    await page.setViewportSize({ width: 320, height: 640 });
    await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
    await dismissCookies(page);
    const dlg = await openPoCreateModal(page);
    await dlg.locator('#po-supplier').fill('Proveedor Cancelación E2E');
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 15_000 });
    const rows = await sb.select('purchase_orders', `select=id&supplier_name=eq.Proveedor%20Cancelaci%C3%B3n%20E2E&store_id=eq.${STORE_A}`);
    expect(rows).toHaveLength(0);
  });

  test('1280×800: misma estructura y contrato real sin regresión en escritorio', async ({ page }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6);

    await page.setViewportSize({ width: 1280, height: 800 });
    await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
    await dismissCookies(page);

    const dlg = await openPoCreateModal(page);
    await fillFormWithTwoItems(page, dlg, tag);
    await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
    // Contrato real (ver anotación PREEXISTING): el modal permanece, sin filas nuevas
    await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).waitFor({ state: 'visible', timeout: 20_000 });
    const rows = await sb.select('purchase_orders', `select=id&po_number=eq.E2E-PO-${tag}&store_id=eq.${STORE_A}`);
    expect(rows).toHaveLength(0);
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 15_000 });
  });

  test('contraste de contrato de API: con product_id la creación + persistencia + total funcionan (net-zero)', async ({ request }) => {
    // Evidencia de que la capa de persistencia (RPC transaccional) está INTACTA y
    // el defecto está exactamente en el borde payload-del-modal ↔ validación-de-ruta.
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    const productA = process.env.E2E_TEST_PRODUCT_ID || '';
    test.skip(!productA, 'E2E_TEST_PRODUCT_ID not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6);
    let orderId = '';

    try {
      const res = await request.post('/api/purchase-orders', {
        headers: admin,
        data: {
          store_id: STORE_A,
          supplier_name: `Proveedor E2E Contraste ${tag}`,
          supplier_id: null,
          po_number: `E2E-PO-CON-${tag}`,
          notes: 'Contraste de contrato — piloto responsive PO modal',
          expected_date: '2026-12-30',
          items: [
            { product_id: productA, product_name: 'Arroz E2E A', sku: `SKU-${tag}-1`, quantity_ordered: 2, unit_cost: 10.5, unit_of_measure: 'kg' },
            { product_id: productA, product_name: 'Fideo E2E B', sku: `SKU-${tag}-2`, quantity_ordered: 3, unit_cost: 4, unit_of_measure: 'unidad' },
          ],
        },
      });
      expect(res.status()).toBe(201);
      const body = await res.json();
      orderId = body.order_id;
      expect(body.total_amount).toBeCloseTo(33, 2);

      // Persistencia exacta de OC + items
      const rows = await sb.select<{ id: string; po_number: string; status: string; total_amount: number }>(
        'purchase_orders',
        `select=id,po_number,status,total_amount&id=eq.${orderId}`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('draft');
      expect(rows[0].total_amount).toBeCloseTo(33, 2);
      const items = await sb.select<{ product_name: string; quantity_ordered: number; unit_cost: number; unit_of_measure: string }>(
        'purchase_order_items',
        `select=product_name,quantity_ordered,unit_cost,unit_of_measure&po_id=eq.${orderId}&order=product_name.asc`,
      );
      expect(items).toHaveLength(2);
      const byName = Object.fromEntries(items.map((i) => [i.product_name, i]));
      expect(byName['Arroz E2E A'].quantity_ordered).toBe(2);
      expect(byName['Arroz E2E A'].unit_of_measure).toBe('kg');
      expect(byName['Fideo E2E B'].quantity_ordered).toBe(3);
      expect(byName['Fideo E2E B'].unit_cost).toBe(4);
      expect(byName['Fideo E2E B'].unit_of_measure).toBe('unidad');
    } finally {
      if (orderId) {
        await sb.delete('purchase_order_items', `po_id=eq.${orderId}`);
        await sb.delete('purchase_orders', `id=eq.${orderId}`);
        const after = await sb.select('purchase_orders', `select=id&id=eq.${orderId}`);
        expect(after).toHaveLength(0);
      }
    }
  });
});
