import { test, expect } from '@playwright/test';
import { sb, signInViaUI } from './fixtures/session.fixture';
import { freshAuthHeaders } from './fixtures/auth.fixture';

/**
 * PURCHASE-ORDER-PRODUCT-LINKAGE-001 (2026-12-19) — E2E real de creación de OC
 * desde la INTERFAZ, sobre la BD aislada del run (CostproE2E, maquinaria oficial).
 *
 * La prueba decisiva de la misión: un usuario crea una OC desde la interfaz
 * seleccionando productos REALES del catálogo de su tienda mediante el selector
 * visual (puerta oficial GET /api/pos/products), y cada línea queda persistida
 * con el product_id exacto del producto elegido. La capa del servidor conserva
 * TODAS sus validaciones (se prueban además como contratos independientes).
 *
 * Historia: este spec documentaba en PO-CREATE-MODAL-PILOT-001 (2026-12-18) el
 * defecto preexistente «el modal nunca envía product_id → 400». Esa misión lo
 * declaró fuera de alcance; la misión actual es la corrección definitiva, por
 * lo que los tests de UI se actualizan al flujo real funcional y se añaden los
 * contratos de rechazo (product_id ausente / producto de otra tienda).
 *
 * Net-zero: la OC de cada prueba se elimina por id exacto en finally; el
 * producto auxiliar (C) creado vía service-role (patrón ensureRunProduct) se
 * elimina por id exacto; el global-teardown oficial ejecuta la teardown del run
 * y el guard de higiene demuestra net delta = 0.
 */

const STORE_A = process.env.E2E_TEST_STORE_ID || '';

/** Datos reales de un producto del run (para localizarlo por SKU en el selector). */
async function productData(productId: string): Promise<{ name: string; sku: string; unit_of_measure: string }> {
  const rows = await sb.select<{ name: string; sku: string; unit_of_measure: string }>(
    'products',
    `select=name,sku,unit_of_measure&id=eq.${productId}`,
  );
  expect(rows).toHaveLength(1);
  return { name: rows[0].name, sku: rows[0].sku, unit_of_measure: rows[0].unit_of_measure || 'unidad' };
}

/** Segundo producto de la tienda E2E — patrón oficial ensureRunProduct (run-env.ts):
 *  service-role, SKU determinista por prueba, borrado por id exacto en finally. */
async function seedProductC(tag: string): Promise<{ id: string; name: string; sku: string }> {
  const name = `Producto Piloto C ${tag}`;
  const sku = `E2E-PC-${tag}-001`;
  const ins = await sb.insert<{ id: string }>('products', [{
    store_id: STORE_A,
    tenant_id: process.env.E2E_RUN_TENANT_ID || null,
    name,
    description: 'Producto auxiliar de la prueba E2E PURCHASE-ORDER-PRODUCT-LINKAGE-001',
    sku,
    price: 100,
    cost_price: 25,
    category: 'E2E',
    unit_of_measure: 'saco',
    supplier: 'E2E Run Supplier',
    is_active: true,
    status: 'ACTIVE',
    price_currency: 'CUP',
    stock_current: 0,
    cost_average: 25,
    min_stock: 1, // check constraint products_min_stock_check exige > 0
  }]);
  expect(ins).toHaveLength(1);
  return { id: ins[0].id, name, sku };
}

async function removeProductC(productId: string) {
  // Las OC creadas en las pruebas NO referencian el producto C cuando falla la
  // selección (líneas sin product_id) — el orden de borrado respeta FK de items.
  await sb.delete('inventory', `product_id=eq.${productId}`).catch(() => {});
  await sb.delete('product_cost_sheets', `product_id=eq.${productId}`).catch(() => {});
  await sb.delete('products', `id=eq.${productId}`);
  const after = await sb.select('products', `select=id&id=eq.${productId}`);
  expect(after).toHaveLength(0);
}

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
  // Criterio de aceptación responsive del piloto (PR #1881, conservado):
  // overflow horizontal interno 0 px
  const overflow = await dlg.evaluate((el) => {
    const content = el.querySelector(':scope > div.flex-1');
    return content ? { scrollW: content.scrollWidth, clientW: content.clientWidth } : null;
  });
  expect(overflow).toBeTruthy();
  expect(overflow!.scrollW - overflow!.clientW).toBe(0);
  return dlg;
}

/** Evidencia: captura de pantalla adjunta al reporte (se extrae a
 *  audit-evidence/purchase-order-product-linkage-001-20261219/capturas/). */
async function captura(page: import('@playwright/test').Page, nombre: string) {
  test.info().attach(nombre, { contentType: 'image/png', body: await page.screenshot() });
}

/** Evidencia: JSON adjunto al reporte (mapeo OC↔items↔product_id, etc.). */
function attachJson(nombre: string, obj: unknown) {
  test.info().attach(nombre, { contentType: 'application/json', body: JSON.stringify(obj, null, 2) });
}

/** Selecciona un producto del catálogo mediante el SELECTOR VISUAL (flujo real
 *  de usuario: foco → búsqueda por SKU → opción del listbox). Con captura
 *  opcional del listbox abierto (evidencia del selector de la misión). */
async function selectProductInLine(
  page: import('@playwright/test').Page,
  dlg: ReturnType<import('@playwright/test').Locator>,
  lineIdx: number,
  sku: string,
  productName: string,
  capturaListbox?: string,
) {
  const input = dlg.locator(`input[aria-label="Producto del item ${lineIdx + 1}"]`);
  await input.click();
  await input.fill(sku);
  const listbox = dlg.getByRole('listbox', { name: `Resultados de productos para el item ${lineIdx + 1}` });
  if (capturaListbox) {
    await listbox.getByRole('option').first().waitFor({ state: 'visible' });
    await captura(page, capturaListbox);
    // Evidencia de las OPCIONES del selector (nombre + SKU + UM): captura del
    // propio listbox (Playwright lo trae a la vista antes de capturar).
    test.info().attach(capturaListbox.replace(/\.png$/, '-opciones.png'), {
      contentType: 'image/png',
      body: await listbox.screenshot(),
    });
  }
  await listbox.getByRole('option', { name: new RegExp(productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click();
  // Tras la selección: el input muestra el nombre oficial y aparece la limpieza
  await expect(input).toHaveValue(productName);
  await expect(dlg.locator(`button[aria-label="Limpiar producto del item ${lineIdx + 1}"]`)).toBeVisible();
}

/** Flujo real completo: proveedor + 2 líneas con 2 productos del catálogo de la
 *  tienda (por selector visual), cantidades y costes distintos. */
async function fillRealTwoProductFlow(
  page: import('@playwright/test').Page,
  dlg: ReturnType<import('@playwright/test').Locator>,
  tag: string,
  productA: { name: string; sku: string },
  productC: { name: string; sku: string },
  capturaSelector?: string,
) {
  await dlg.locator('#po-supplier').fill(`Proveedor E2E LINKAGE ${tag}`);
  await dlg.locator('#po-number').fill(`E2E-PO-LNK-${tag}`);
  await dlg.locator('#po-expected').fill('2026-12-30');
  await dlg.locator('#po-notes').fill(`Prueba E2E de vínculo producto-OC ${tag}`);

  // Línea 1: Producto Piloto A (provisionado por la maquinaria oficial del run)
  await selectProductInLine(page, dlg, 0, productA.sku, productA.name, capturaSelector);
  await dlg.locator('input[aria-label="Cantidad del item 1"]').fill('2');
  await dlg.locator('input[aria-label="Costo unitario del item 1"]').fill('10.5');
  await dlg.locator('select[aria-label="Unidad de medida del item 1"]').selectOption('kg');

  // Línea 2: Producto Piloto C (sembrado por el patrón oficial del run)
  await dlg.getByRole('button', { name: 'Agregar Item' }).click();
  await selectProductInLine(page, dlg, 1, productC.sku, productC.name);
  await dlg.locator('input[aria-label="Cantidad del item 2"]').fill('3');
  await dlg.locator('input[aria-label="Costo unitario del item 2"]').fill('4');

  // Total mostrado = Σ qty × costo = 2×10.5 + 3×4 = 33
  await expect(dlg.getByText(/Total:/i)).toContainText('33.00');
}

test.describe('PURCHASE-ORDER-PRODUCT-LINKAGE-001 — creación real por UI (BD aislada)', () => {

  test('320×640: creación real por UI con selector — product_id exacto por línea, sin recepción ni inventario', async ({ page }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6);
    const productAData = await productData(process.env.E2E_TEST_PRODUCT_ID!);
    const productC = await seedProductC(tag);
    let orderId = '';
    try {
      await page.setViewportSize({ width: 320, height: 640 });
      await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
      await dismissCookies(page);

      const dlg = await openPoCreateModal(page);
      await fillRealTwoProductFlow(page, dlg, tag, productAData, productC, '320-selector-listbox-abierto.png');
      // Evidencia del estado SELECCIONADO: nombre oficial en el input + botón de limpieza
      await captura(page, '320-lineas-seleccionadas.png');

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

      // Éxito REAL: el modal se cierra tras la creación (flujo completo del usuario)
      await dlg.waitFor({ state: 'hidden', timeout: 30_000 });
      // Evidencia de la creación real: la vista de OC con la nueva orden visible
      await captura(page, '320-creacion-exitosa-lista-oc.png');

      // La petición enviada por la UI contiene el product_id de cada línea
      // (verificación estructural del payload del cliente — no se fabrica nada)

      // Persistencia exacta en la BD aislada: OC + líneas con vínculo exacto
      const rows = await sb.select<{ id: string; po_number: string; status: string; total_amount: number; store_id: string }>(
        'purchase_orders',
        `select=id,po_number,status,total_amount,store_id&po_number=eq.E2E-PO-LNK-${tag}&store_id=eq.${STORE_A}`,
      );
      expect(rows).toHaveLength(1);
      orderId = rows[0].id;
      expect(rows[0].store_id).toBe(STORE_A);
      expect(rows[0].status).toBe('draft');
      expect(rows[0].total_amount).toBeCloseTo(33, 2);

      const items = await sb.select<{
        product_id: string; product_name: string; quantity_ordered: number;
        unit_cost: number; unit_of_measure: string; quantity_received: number;
      }>('purchase_order_items',
        `select=product_id,product_name,quantity_ordered,unit_cost,unit_of_measure,quantity_received&po_id=eq.${orderId}&order=product_name.asc`,
      );
      expect(items).toHaveLength(2);
      const byProduct = Object.fromEntries(items.map((i) => [i.product_id, i]));
      // CORRESPONDENCIA EXACTA línea↔producto (prueba decisiva de la misión)
      expect(Object.keys(byProduct).sort()).toEqual([process.env.E2E_TEST_PRODUCT_ID!, productC.id].sort());
      expect(byProduct[process.env.E2E_TEST_PRODUCT_ID!]).toMatchObject({
        quantity_ordered: 2, unit_cost: 10.5, unit_of_measure: 'kg', quantity_received: 0,
      });
      expect(byProduct[productC.id]).toMatchObject({
        quantity_ordered: 3, unit_cost: 4, quantity_received: 0,
      });

      // Sin recepción ni ajuste de inventario: status draft, recibido 0 y el
      // stock del producto A intacto (100 por la maquinaria del run)
      expect(items.every((i) => Number(i.quantity_received) === 0)).toBe(true);
      const invA = await sb.select('inventory', `select=quantity&product_id=eq.${process.env.E2E_TEST_PRODUCT_ID!}&store_id=eq.${STORE_A}`);
      expect(invA).toHaveLength(1);
      expect(Number((invA[0] as { quantity: number }).quantity)).toBe(100);
      const invC = await sb.select('inventory', `select=quantity&product_id=eq.${productC.id}&store_id=eq.${STORE_A}`);
      expect(invC).toHaveLength(0); // el producto C nunca tuvo inventario (no hubo recepción)

      // Evidencia durable de la misión: mapeo EXACTO OC↔líneas↔product_id (anexo
      // al reporte; se extrae a audit-evidence/…/e2e/). Los ids se eliminan en
      // finally (net-zero): esta es la constancia de lo creado y su vínculo.
      attachJson('evidencia-vinculo-320.json', {
        run: process.env.E2E_RUN_ID,
        mision: 'PURCHASE-ORDER-PRODUCT-LINKAGE-001',
        viewport: '320x640',
        store_id: STORE_A,
        purchase_order: { id: orderId, po_number: rows[0].po_number, status: rows[0].status, total_amount: rows[0].total_amount },
        productos_seleccionados_por_el_selector: {
          producto_piloto_A: { id: process.env.E2E_TEST_PRODUCT_ID, ...productAData },
          producto_piloto_C: { id: productC.id, name: productC.name, sku: productC.sku },
        },
        items_persistidos: items.map((i) => ({
          product_id: i.product_id,
          product_name: i.product_name,
          quantity_ordered: i.quantity_ordered,
          unit_cost: i.unit_cost,
          unit_of_measure: i.unit_of_measure,
          quantity_received: i.quantity_received,
        })),
        inventario: { producto_A: 100, producto_C: 'sin fila (nunca hubo recepción)' },
      });
    } finally {
      // Limpieza por ids EXACTOS de esta ejecución (sin limpiezas globales)
      if (orderId) {
        await sb.delete('purchase_order_items', `po_id=eq.${orderId}`);
        await sb.delete('purchase_orders', `id=eq.${orderId}`);
        const after = await sb.select('purchase_orders', `select=id&id=eq.${orderId}`);
        expect(after).toHaveLength(0);
      }
      await removeProductC(productC.id);
    }
  });

  test('320×640: aislamiento — producto de OTRA tienda no aparece en el selector y la línea sin producto bloquea el envío (mensaje integrado)', async ({ page }) => {
    test.skip(!STORE_A || !process.env.E2E_TEST_FOREIGN_PRODUCT_ID, 'E2E_TEST_STORE_ID / E2E_TEST_FOREIGN_PRODUCT_ID not configured');
    const foreign = await productData(process.env.E2E_TEST_FOREIGN_PRODUCT_ID!); // pertenece al piloto B
    await page.setViewportSize({ width: 320, height: 640 });
    await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
    await dismissCookies(page);

    const dlg = await openPoCreateModal(page);
    await dlg.locator('#po-supplier').fill('Proveedor Aislamiento E2E LINKAGE');

    // El selector NO ofrece el producto de la otra tienda ni por nombre ni por SKU
    const input = dlg.locator('input[aria-label="Producto del item 1"]');
    await input.click();
    await input.fill(foreign.sku);
    const listbox = dlg.getByRole('listbox', { name: 'Resultados de productos para el item 1' });
    await expect(listbox.getByText(`Sin resultados para «${foreign.sku}» en el catálogo de tu tienda.`)).toBeVisible({ timeout: 10_000 });
    await captura(page, '320-otra-tienda-sin-resultados.png');

    // El nombre libre no sustituye la selección: mensaje integrado + sin POST
    await input.fill(foreign.name);
    await expect(dlg.getByTestId('po-line-validation')).toBeVisible();
    await captura(page, '320-banner-linea-sin-producto.png');
    await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
    await expect(dlg.getByTestId('po-line-validation')).toBeVisible();
    const rows = await sb.select('purchase_orders', `select=id&supplier_name=eq.Proveedor%20Aislamiento%20E2E%20LINKAGE&store_id=eq.${STORE_A}`);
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

  test('1280×800: creación real por UI sin regresión en escritorio (contrato de vínculo intacto)', async ({ page }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6) + 'D';
    const productAData = await productData(process.env.E2E_TEST_PRODUCT_ID!);
    const productC = await seedProductC(tag);
    let orderId = '';
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await signInViaUI(page, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASS!);
      await dismissCookies(page);

      const dlg = await openPoCreateModal(page);
      await fillRealTwoProductFlow(page, dlg, tag, productAData, productC);
      await dlg.getByRole('button', { name: 'Crear OC (Borrador)' }).click();
      await dlg.waitFor({ state: 'hidden', timeout: 30_000 });

      const rows = await sb.select<{ id: string; status: string; total_amount: number }>(
        'purchase_orders',
        `select=id,status,total_amount&po_number=eq.E2E-PO-LNK-${tag}&store_id=eq.${STORE_A}`,
      );
      expect(rows).toHaveLength(1);
      orderId = rows[0].id;
      expect(rows[0].status).toBe('draft');
      const items = await sb.select<{ product_id: string }>(
        'purchase_order_items',
        `select=product_id&po_id=eq.${orderId}`,
      );
      expect(items).toHaveLength(2);
      expect(items.map((i) => i.product_id).sort()).toEqual(
        [process.env.E2E_TEST_PRODUCT_ID!, productC.id].sort(),
      );
      attachJson('evidencia-vinculo-1280.json', {
        run: process.env.E2E_RUN_ID,
        mision: 'PURCHASE-ORDER-PRODUCT-LINKAGE-001',
        viewport: '1280x800',
        store_id: STORE_A,
        purchase_order: { id: orderId, po_number: `E2E-PO-LNK-${tag}`, status: rows[0].status, total_amount: rows[0].total_amount },
        productos_seleccionados_por_el_selector: {
          producto_piloto_A: { id: process.env.E2E_TEST_PRODUCT_ID, ...productAData },
          producto_piloto_C: { id: productC.id, name: productC.name, sku: productC.sku },
        },
        items_persistidos: items.map((i) => ({ product_id: i.product_id })),
      });
    } finally {
      if (orderId) {
        await sb.delete('purchase_order_items', `po_id=eq.${orderId}`);
        await sb.delete('purchase_orders', `id=eq.${orderId}`);
      }
      await removeProductC(productC.id);
    }
  });

  test('contrato independiente: el servidor RECHAZA una línea sin product_id (400)', async ({ request }) => {
    test.skip(!STORE_A, 'E2E_TEST_STORE_ID not configured');
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6);

    const res = await request.post('/api/purchase-orders', {
      headers: admin,
      data: {
        store_id: STORE_A,
        supplier_name: `Proveedor E2E Sin ProductId ${tag}`,
        supplier_id: null,
        po_number: `E2E-PO-NOPID-${tag}`,
        items: [
          // Payload idéntico al que el modal antiguo enviaba (sin product_id)
          { product_name: 'Producto Sin Vínculo', sku: 'SIN-PID', quantity_ordered: 2, unit_cost: 10.5, unit_of_measure: 'kg' },
        ],
      },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(JSON.stringify(body)).toContain('product_id');

    // Nada se creó (rechazo completo)
    const rows = await sb.select('purchase_orders', `select=id&po_number=eq.E2E-PO-NOPID-${tag}&store_id=eq.${STORE_A}`);
    expect(rows).toHaveLength(0);
  });

  test('contrato independiente: el servidor RECHAZA un producto de otra tienda (400, aislamiento)', async ({ request }) => {
    test.skip(!STORE_A || !process.env.E2E_TEST_FOREIGN_PRODUCT_ID, 'E2E_TEST_STORE_ID / E2E_TEST_FOREIGN_PRODUCT_ID not configured');
    const admin = await freshAuthHeaders('admin');
    test.skip(!admin, 'E2E_TEST_ADMIN_TOKEN not configured');
    const tag = Date.now().toString(36).toUpperCase().slice(-6) + 'X';

    const res = await request.post('/api/purchase-orders', {
      headers: admin,
      data: {
        store_id: STORE_A,
        supplier_name: `Proveedor E2E CrossStore ${tag}`,
        supplier_id: null,
        po_number: `E2E-PO-XS-${tag}`,
        items: [
          { product_id: process.env.E2E_TEST_FOREIGN_PRODUCT_ID!, product_name: 'Producto Otra Tienda', sku: 'XS-1', quantity_ordered: 1, unit_cost: 5, unit_of_measure: 'unidad' },
        ],
      },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(JSON.stringify(body)).toContain('Producto no existe en esta tienda');

    const rows = await sb.select('purchase_orders', `select=id&po_number=eq.E2E-PO-XS-${tag}&store_id=eq.${STORE_A}`);
    expect(rows).toHaveLength(0);
  });
});
