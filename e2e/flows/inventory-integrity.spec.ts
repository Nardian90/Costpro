/**
 * E2E P0 — INVENTARIO: AJUSTES + INTEGRIDAD DE STOCK
 * ============================================================================
 * Escenarios (ver e2e/SCENARIO-INVENTORY.md):
 *   E2E-INV-001 (P0) ajuste entrada (+5) → stock sube + movimiento 'adjustment'
 *   E2E-INV-002 (P0) ajuste salida (−3) → stock baja + movimiento negativo
 *   E2E-INV-003 (P0) invariante: stock final = inicial + Σ movimientos
 *                     + consistencia inventory.quantity ≡ products.stock_current
 *   E2E-INV-004 (P1) reducción mayor que el stock → comportamiento documentado
 *                     (floor a 0 en perform_inventory_adjustment) sin inconsistencia
 *   E2E-INV-005 (P1) kardex: GET /api/inventory/{id}/history lista los movimientos
 *   E2E-INV-006 (P1) conflicto de versión (optimistic lock) → 409
 *   E2E-INV-007 (P0) usuario sin membership (clerk) → 403 en ajuste de tienda ajena
 *   E2E-INV-008 (P1) UI: vista inventario muestra producto/stock; modal de ajuste
 *                     aplica +N y actualiza el stock visible + DB
 *
 * Nota de arquitectura: la UI moderna ajusta vía RPC perform_inventory_adjustment
 * (browser → Supabase). Los tests invocan el MISMO RPC con el JWT del usuario,
 * replicando exactamente la llamada del cliente. La ruta legacy
 * /api/inventory/adjust se prueba para su superficie documentada (409/403).
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS, signIn, apiHeaders, sb, rpcAsUser, createTestStore, deleteTestStore,
  seedProduct, getInventory, getStockMovements, cleanupProducts, num,
  restoreActiveStore,
  injectSession, dismissCookieConsent, rpcAsService,
} from '../fixtures/session.fixture';
import { makeAdjustPayload, makeValeIdempotencyKey } from '../fixtures/inventory.fixture';

let adminToken: string;
let adminId: string;
let clerkToken: string;
let store: { id: string; name: string; slug: string };
let product: { id: string; name: string; price: number; cost: number; initialStock: number };
/** PILOT-003: piloto A de la corrida, capturado por el describe 1 — el bloque
 * de ajustes lo REUTILIZA para NO consumir un slot de la alternancia
 * reuse A/B de createTestStore (desplazaría la paridad de los specs
 * posteriores, p. ej. POS: ver createTestStore «reuseAlternate++ % 2»). */
let pilotStoreA: { id: string; name: string; slug: string } | null = null;

const INITIAL_STOCK = 50;

async function adjust(delta: number, reason = 'E2E adjustment') {
  return rpcAsUser('perform_inventory_adjustment', adminToken, {
    p_store_id: store.id,
    p_product_id: product.id,
    p_user_id: adminId,
    p_quantity_delta: delta,
    p_reason: reason,
  });
}

async function getProductStock(): Promise<number> {
  const rows = await sb.select('products', `id=eq.${product.id}&select=stock_current`);
  return num(rows[0]?.stock_current);
}

async function assertStockConsistency(label: string) {
  const inv = await getInventory(store.id, product.id);
  const prodStock = await getProductStock();
  expect(num(inv?.quantity), `${label}: inventory.quantity debe reflejar el stock real`).toBe(prodStock);
}

test.beforeAll(async () => {
  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
});

test.afterAll(async ({ request }: { request: APIRequestContext }) => {
  if (store?.id) {
    await cleanupProducts(store.id, product ? [product.id] : []).catch(() => {});
    await restoreActiveStore(adminId);
  await deleteTestStore(request, adminToken, store.id);
  }
});

test.describe('Inventario — ajustes e integridad de stock', () => {
  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    store = await createTestStore(request, adminToken, 'INV');
    pilotStoreA = store;
    product = await seedProduct(store, {
      name: 'Producto E2E Inventario',
      price: 100,
      cost: 60,
      quantity: INITIAL_STOCK,
    });
  });

  test('E2E-INV-001 (P0) ajuste de entrada +5 incrementa stock y registra movimiento', async () => {
    const res = await adjust(5, 'Entrada E2E');
    expect(res.ok, `rpc error: ${res.error}`).toBe(true);
    expect(res.data?.success).toBe(true);
    expect(num(res.data?.new_stock)).toBe(INITIAL_STOCK + 5);

    // Estado persistido
    const inv = await getInventory(store.id, product.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK + 5);

    const movements = await getStockMovements(store.id, product.id);
    const entry = movements.find((m) => m.movement_type === 'adjustment' && num(m.quantity_change) === 5);
    expect(entry, 'debe existir movement adjustment +5').toBeTruthy();
    expect(entry!.store_id).toBe(store.id);
    expect(entry!.product_id).toBe(product.id);

    await assertStockConsistency('INV-001');
  });

  test('E2E-INV-002 (P0) ajuste de salida −3 reduce stock y registra movimiento negativo', async () => {
    const res = await adjust(-3, 'Salida E2E');
    expect(res.ok, `rpc error: ${res.error}`).toBe(true);

    const inv = await getInventory(store.id, product.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK + 5 - 3);

    const movements = await getStockMovements(store.id, product.id);
    const exit = movements.find((m) => m.movement_type === 'adjustment' && num(m.quantity_change) === -3);
    expect(exit, 'debe existir movement adjustment −3').toBeTruthy();

    await assertStockConsistency('INV-002');
  });

  test('E2E-INV-003 (P0) invariante: stock final = inicial + Σ movimientos', async () => {
    // Añadimos más operaciones para reforzar el invariante
    await adjust(10, 'Serie 1');
    await adjust(-4, 'Serie 2');

    const movements = await getStockMovements(store.id, product.id);
    const sumOfChanges = movements.reduce((acc, m) => acc + num(m.quantity_change), 0);

    const inv = await getInventory(store.id, product.id);
    expect(
      num(inv?.quantity),
      `stock actual (${inv?.quantity}) debe ser inicial (${INITIAL_STOCK}) + Σ movimientos (${sumOfChanges})`,
    ).toBe(INITIAL_STOCK + sumOfChanges);

    // El último balance_after registrado debe coincidir con el stock actual
    const lastMovement = movements[movements.length - 1];
    expect(num(lastMovement.balance_after)).toBe(num(inv?.quantity));

    await assertStockConsistency('INV-003');
  });

  test('E2E-INV-004 (P1) reducción mayor que el stock documenta comportamiento sin inconsistencia', async () => {
    // La RPC perform_inventory_adjustment aplica floor(0) en products y el
    // movimiento se registra; verificamos que NUNCA quede estado inconsistente.
    const res = await adjust(-9999, 'Reducción excesiva E2E');
    // La llamada puede aceptarse (floor) o rechazarse — ambas son válidas SI
    // el estado queda consistente. Documentamos el resultado real:
    const inv = await getInventory(store.id, product.id);
    const prodStock = await getProductStock();
    console.log(`INV-004: rpc ok=${res.ok} err=${res.error} → inventory=${inv?.quantity} products=${prodStock}`);

    expect(num(inv?.quantity), 'inventory nunca debe quedar inconsistente con products').toBe(prodStock);
    expect(num(inv?.quantity), 'stock nunca debe ser negativo').toBeGreaterThanOrEqual(0);
  });

  test('E2E-INV-005 (P1) kardex: el historial del producto lista los movimientos', async ({ request }) => {
    const res = await request.get(`/api/inventory/${product.id}/history?storeId=${store.id}`, {
      headers: apiHeaders(adminToken),
    });
    expect(res.status()).toBe(200);
    const json = await res.json();
    const items = Array.isArray(json) ? json : (json.data ?? json.movements ?? []);
    expect(items.length, 'el kardex debe contener los movimientos del spec').toBeGreaterThanOrEqual(4);
  });

  test('E2E-INV-006 (P1) [DEFECT-001 REPARADO] ruta /api/inventory/adjust aplica el ajuste vía service-role', async ({ request }) => {
    // DEFECT-001 (documentado en docs/e2e/E2E-COVERAGE-REPORT.md) + ACL REM-INV-6:
    // la ruta estaba rota por (a) llamada con el client del usuario a una RPC
    // service_role-only (42501 permission denied → 500) y (b) movementType
    // 'add'|'subtract'|'set' sin mapear al enum movement_type. Reparada en
    // E2E-PRODUCT-FIX-ROUND1 (admin client + mapeo 'adjustment' con delta,
    // p_user_id siempre del JWT). Regresión del contrato reparado: el ajuste
    // aplica, deja exactamente un movimiento y mantiene la consistencia.
    const before = await getInventory(store.id, product.id);
    const movementsBefore = (await getStockMovements(store.id, product.id)).length;

    const res = await request.post('/api/inventory/adjust', {
      headers: apiHeaders(adminToken),
      data: {
        productId: product.id,
        storeId: store.id,
        quantity: 4,
        movementType: 'add',
        version: 1,
        reason: 'E2E INV-006 reparada',
      },
    });
    expect(res.status(), 'la ruta reparada debe responder 200').toBe(200);
    const json = await res.json();
    expect(num(json.newQuantity), 'la respuesta debe reflejar el nuevo stock').toBe(num(before?.quantity) + 4);
    expect(json.newVersion, 'la respuesta debe incluir la nueva versión').toBeTruthy();

    // Estado persistido: stock incrementado
    const after = await getInventory(store.id, product.id);
    expect(num(after?.quantity), 'el stock debe reflejar +4 tras el ajuste vía API').toBe(num(before?.quantity) + 4);

    // Exactamente un movimiento nuevo (+4, tipo adjustment)
    const movements = await getStockMovements(store.id, product.id);
    expect(movements.length, 'debe registrarse exactamente un movimiento nuevo').toBe(movementsBefore + 1);
    const added = movements[movements.length - 1];
    expect(num(added.quantity_change), 'el movimiento debe ser +4').toBe(4);
    expect(added.movement_type, 'el tipo debe ser adjustment').toBe('adjustment');

    await assertStockConsistency('INV-006');
  });

  test('E2E-INV-007 (P0) clerk sin membership no puede ajustar en tienda ajena → 403', async ({ request }) => {
    // CICLO 2 (corrida 39781104338): en run AISLADO el cajero ES miembro del
    // piloto A (provisión §5 de run-env.ts — réplica del demo compartido),
    // por lo que la 'tienda ajena' del cajero es el PILOTO B. En modo legacy
    // la tienda ajena es el propio piloto A (el cajero demo no tiene
    // membership en los pilotos persistentes).
    const tiendaAjena = process.env.E2E_ISOLATION === '1' && process.env.E2E_PILOT_STORE_B
      ? process.env.E2E_PILOT_STORE_B
      : store.id;
    const res = await request.post('/api/inventory/adjust', {
      headers: apiHeaders(clerkToken),
      data: {
        productId: product.id,
        storeId: tiendaAjena,
        quantity: 1,
        movementType: 'add',
        version: 1,
        reason: 'Intento cruzado E2E',
      },
    });
    expect(res.status()).toBe(403);
  });
});

test.describe('Inventario — flujo UI', () => {
  test('E2E-INV-008 (P1) vista inventario muestra stock y el modal de ajuste lo actualiza', async ({ page, request }) => {
    test.setTimeout(120_000);

    // Recrear datos propios (el describe anterior ya limpió el suyo)
    const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
    adminToken = admin.token;
    adminId = admin.userId;
    store = await createTestStore(request, admin.token, 'INV-UI');
    product = await seedProduct(store, { name: 'Producto E2E InvUI', price: 100, cost: 60, quantity: 30 });

    await sb.update('profiles', `id=eq.${adminId}`, { active_store_id: store.id });
    // PILOT-005 (2026-12-05) — AUTORIDAD TEMPORAL CANÓNICA: sustituye el fix
    // PILOT-004 (reloj −65 min). Causa raíz demostrada (expediente PILOT-005
    // §2-3): Chromium 159 lleva tzdata CORRECTA (IANA 2026f — Cuba sin
    // retroceso 2026-11-01) mientras Node/Bun/PostgreSQL llevan tzdata
    // ATRASADA (aplican el retroceso anulado) → días distintos en la ventana
    // diaria 04:00–05:00 UTC hasta 2027-11-07. La autoridad única (tabla de
    // reglas versionada 2026f en BD `app_time.havana_transitions` + módulo TS
    // `havana-rules.ts`, paridad probada) alinea navegador/endpoint/BD en
    // TODA franja horaria: el reloj compensatorio −65 min ya NO es necesario.
    // Prueba DIRECTA y fiel (sancionada por la política de pruebas para fechas
    // de prueba): el reloj del navegador se clava en 04:30Z DEL DÍA DE NEGOCIO
    // canónico — dentro de la antigua ventana de divergencia, la firma exacta
    // del fallo CI de PILOT-004. Si la autoridad se rompe (default del
    // navegador ≠ día de la BD), este test vuelve a fallar igual que antes.
    // El día canónico D se obtiene del CONTRATO (`/api/business-date`, fuente
    // = RPC de la BD sobre la tabla de reglas): la prueba también certifica
    // la coherencia pantalla ↔ contrato ↔ BD.
    // El contrato exige sesión activa (withAuth) — el test ya firmó sesión.
    const bdRes = await request.get('/api/business-date', { headers: apiHeaders(adminToken) });
    expect(bdRes.status(), 'el contrato del día de negocio debe responder 200').toBe(200);
    const bdInfo = (await bdRes.json()) as {
      businessDate: string;
      timezone: string;
      rulesVersion: string;
      nextTransitionUtc: string | null;
      source: 'db' | 'server-rules';
    };
    expect(bdInfo.businessDate, 'businessDate ISO YYYY-MM-DD').toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(bdInfo.timezone).toBe('America/Havana');
    // La fuente preferente es la RPC de la BD (misma autoridad que el gate);
    // 'server-rules' es compatibilidad transicional con la MISMA data versionada.
    expect(['db', 'server-rules']).toContain(bdInfo.source);
    const D = bdInfo.businessDate;
    await page.clock.install({ time: new Date(`${D}T04:30:00Z`) }); // 00:30 Habana del día D — antigua ventana de divergencia
    // FIX-E2E-INV008-FLAKE (2026-12-02): inyección de sesión por el helper
    // canónico SEC-TS-10 (injectSession) en lugar del bloque addInitScript
    // heredado. El helper pre-siembra `costpro_cookie_consent` para que el
    // banner GDPR NUNCA renderice: sin la siembra, el banner monta de forma
    // asíncrona durante la hidratación y, al ser fixed z-50 igual que el
    // modal, puede quedar POR ENCIMA del footer del modal justo en el
    // instante del click → el click real cae en la tarjeta del banner y el
    // handler Confirmar nunca corre (modal abierto, sin RPC, sin toast —
    // firma exacta de los runs CI 512/513/516). El bloque manual además
    // usaba refresh_token 'mock-refresh' (no auto-sanable). El helper usa el
    // refresh_token REAL de signIn. La intención del test no cambia: son
    // pasos de ARRANQUE (sesión + entorno), no la lógica bajo prueba.
    await injectSession(page, admin);

    // 1. Abrir vista inventario
    await page.goto('/?view=inventory');
    await expect(page.locator('[aria-label="Cerrar sesión"]').first()).toBeVisible({ timeout: 45_000 });

    // 2. El producto sembrado aparece con su stock
    const productRow = page.locator('tr', { hasText: product.name }).first();
    await expect(productRow, 'el producto debe aparecer en la tabla de inventario').toBeVisible({ timeout: 45_000 });

    // 3. Abrir el modal de ajuste del producto
    // 5da9228a2 (fix(ui): stabilize inventory row actions): las acciones de
    // fila se consolidaron en un menú desplegable — botón "Opciones de
    // [producto]" (⋮) → ítem "Ajustar stock" (mismos handlers/modal que el
    // botón directo anterior). El spec se actualiza al contrato de UI vigente.
    await productRow.getByRole('button', { name: /^Opciones de / }).first().click();
    await page.getByRole('menuitem', { name: /Ajustar stock/ }).first().click();
    const unitsInput = page.locator('#ajusteUnidades');
    await expect(unitsInput).toBeVisible({ timeout: 15_000 });

    // Coherencia pantalla ↔ contrato: el default del modal ES el día canónico D
    // (autoridad versionada 2026f, idéntica en navegador y BD).
    const dateInput = page.locator('#operation-date-input');
    await expect(dateInput).toHaveValue(D, { timeout: 10_000 });

    // 4. Ajustar +7 unidades, motivo obligatorio y confirmar
    await unitsInput.fill('7');
    await page.locator('#reason').fill('Ajuste E2E automatizado');
    // FIX-E2E-INV008-FLAKE: descarte canónico del banner de cookies (el
    // helper espera `hidden` en vez del check único isVisible+300ms, cuya
    // ventana dejaba montar el banner entre el check y el click — raíz del
    // flake; ver comentario de injectSession arriba). Con el consentimiento
    // pre-sembrado es un no-op, se conserva como defensa en profundidad.
    await dismissCookieConsent(page);
    // La validación forward-only de la fecha es asíncrona → esperar a que el
    // botón Confirmar quede habilitado
    const confirmBtn = page.locator('[aria-label="Confirmar ajuste de inventario"]');
    await expect(confirmBtn).toBeEnabled({ timeout: 15_000 });
    await confirmBtn.click({ force: true });

    // Diagnóstico permanente: si el modal no cierra, registrar los toasts
    // visibles (el mensaje del gateway/UI explica el rechazo en el log del CI).
    await page.waitForTimeout(2500);
    const toastTexts = await page.locator('[data-sonner-toast]').allTextContents();
    if (toastTexts.length > 0) {
      console.log('[E2E-INV-008] toasts visibles tras confirmar:', JSON.stringify(toastTexts));
    }

    // 5. Resultado observable: toast de éxito y modal cerrado
    await expect(page.locator('[aria-label="Confirmar ajuste de inventario"]')).toHaveCount(0, { timeout: 30_000 });

    // 6. Verificación de estado persistido: stock 30 + 7 = 37
    await page.waitForTimeout(1500); // margen para propagación
    const inv = await getInventory(store.id, product.id);
    expect(num(inv?.quantity), 'el stock en DB debe reflejar +7 tras el ajuste UI').toBe(37);

    const movements = await getStockMovements(store.id, product.id);
    const uiMovement = movements.find((m) => num(m.quantity_change) === 7);
    expect(uiMovement, 'debe existir movement +7 generado desde la UI').toBeTruthy();

    // Cleanup del describe UI
    await cleanupProducts(store.id, [product.id]);
    await deleteTestStore(request, adminToken, store.id);
  });
});

/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — Gateway de ajustes de inventario.
 * ============================================================================
 * Evidencia E2E sobre la infraestructura aislada (CostproE2E). Cobertura:
 *
 *   - 401 sin sesión en las 5 rutas nuevas de la puerta (fail-closed).
 *   - 400 contratos Zod (reason inventado, cantidad fraccionaria, items
 *     vacíos, uuid malformado) — nada se escribe.
 *   - 403 manipulación de storeId (clerk sin membresía) en las 4 escrituras
 *     y el listado — un storeId del navegador NUNCA es prueba.
 *   - CREACIÓN ATÓMICA (garantías 1-3/6): un borrador de 2 líneas se crea
 *     completo (1 cabecera + 2 items, stock INTACTO); un borrador con una
 *     línea inválida NO deja cabecera huérfana (0 escrituras parciales).
 *   - CONFIRMACIÓN IDEMPOTENTE (garantías 4/7/8): doble confirmación → la
 *     2ª recibe 409 ERR_NOT_PENDING; el stock se aplica UNA sola vez, un
 *     único movimiento y una única fila de auditoría ADJUSTMENT_CONFIRMED
 *     (reintento tras respuesta perdida no duplica efectos).
 *   - ANULACIÓN (transición pending → voided) sin efecto en stock.
 *   - Aislamiento multi-tienda: manipular el storeId del body jamás altera
 *     el documento de la otra tienda.
 *
 * La limpieza es EXPLÍCITA por artefacto creado (documentos de ajuste por id
 * + cleanupProducts de los productos sembrados) — net-zero DENTRO del piloto
 * A compartido, sin consumir slots de la alternancia reuse A/B.
 * ============================================================================
 */
test.describe('Inventario — Gateway de ajustes (PILOT-003)', () => {
  let gwStore: { id: string; name: string; slug: string };
  let gwProduct: { id: string; name: string; price: number; cost: number; initialStock: number };
  let gwProduct2: { id: string; name: string; price: number; cost: number; initialStock: number };
  /** Documentos de ajuste creados por este bloque — se eliminan en afterAll
   * (items + cabecera) para dejar el piloto A sin residuos propios. */
  const createdAdjustmentIds: string[] = [];

  async function headerCount(): Promise<number> {
    const rows = await sb.select('inventory_adjustments', `store_id=eq.${gwStore.id}&select=id`);
    return rows.length;
  }

  async function itemsOf(adjustmentId: string) {
    // inventory_adjustment_items no tiene created_at (tabla: id, adjustment_id,
    // product_id, expected/counted, difference GENERATED) — orden por id.
    return sb.select('inventory_adjustment_items', `adjustment_id=eq.${adjustmentId}&select=*&order=id.asc`);
  }

  async function confirmedAudits(adjustmentId: string) {
    return sb.select('audit_logs', `table_name=eq.inventory_adjustments&record_id=eq.${adjustmentId}&action=eq.ADJUSTMENT_CONFIRMED&select=*`);
  }

  test.beforeAll(async () => {
    const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
    adminToken = admin.token;
    adminId = admin.userId;
    const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
    clerkToken = clerk.token;
    // PILOTO A de la corrida — SIN createTestStore: consumir un slot de la
    // alternancia reuse A/B desplaza la paridad de los specs posteriores (POS
    // operaría en el piloto B y su producto «extranjero» dejaría de serlo —
    // firma observada en las corridas 47209814830/47215346112). Resolución
    // robusta entre workers: primero la captura del describe 1 (workers=1) y
    // fallback a E2E_PILOT_STORE_A del run-env (viaja a TODOS los workers).
    const envA = process.env.E2E_PILOT_STORE_A;
    if (!pilotStoreA && !envA) throw new Error('[PILOT-003] el piloto A de la corrida no fue capturado (describe 1 ni env)');
    gwStore = pilotStoreA ?? (envA ? { id: envA, name: '', slug: '' } : null);
    gwProduct = await seedProduct(gwStore, {
      name: 'Producto E2E Gateway Ajustes',
      price: 100,
      cost: 60,
      quantity: INITIAL_STOCK,
    });
    gwProduct2 = await seedProduct(gwStore, {
      name: 'Producto E2E Gateway Ajustes B',
      price: 50,
      cost: 30,
      quantity: 20,
    });
  });

  test.afterAll(async () => {
    // Net-zero dentro del piloto compartido: MIS residuos, nada más.
    if (createdAdjustmentIds.length > 0) {
      const list = createdAdjustmentIds.map((id) => `"${id}"`).join(',');
      await sb.delete('inventory_adjustment_items', `adjustment_id=in.(${list})`).catch(() => {});
      await sb.delete('inventory_adjustments', `id=in.(${list})`).catch(() => {});
    }
    const myProducts = [gwProduct?.id, gwProduct2?.id].filter(Boolean) as string[];
    if (gwStore?.id && myProducts.length > 0) {
      await cleanupProducts(gwStore.id, myProducts).catch(() => {});
    }
    if (adminId) await restoreActiveStore(adminId).catch(() => {});
  });

  test('401 sin sesión en las 5 rutas de la puerta de ajustes', async ({ request }) => {
    const base = '/api/inventory/stock/adjustments';
    const dummy = '00000000-0000-0000-0000-000000000001';
    expect((await request.get(`${base}?storeId=${dummy}`)).status()).toBe(401);
    expect((await request.post(base, { data: { storeId: dummy, reason: 'OTHER', notes: 'x', items: [] } })).status()).toBe(401);
    expect((await request.post(`${base}/confirm`, { data: { adjustmentId: dummy, storeId: dummy } })).status()).toBe(401);
    expect((await request.post(`${base}/void`, { data: { adjustmentId: dummy, storeId: dummy } })).status()).toBe(401);
    expect((await request.post(`${base}/quick`, { data: { storeId: dummy, productId: dummy, quantityDelta: 1, reason: 'x' } })).status()).toBe(401);
  });

  test('400 contratos: reason inventado, cantidad fraccionaria, items vacíos, uuid malformado', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const url = '/api/inventory/stock/adjustments';
    const before = await headerCount();

    const r1 = await request.post(url, {
      headers, data: { storeId: gwStore.id, reason: 'MOTIVO_INVENTADO', notes: 'x', items: [{ product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 }] },
    });
    expect(r1.status()).toBe(400);

    const r2 = await request.post(url, {
      headers, data: { storeId: gwStore.id, reason: 'OTHER', notes: 'x', items: [{ product_id: gwProduct.id, expected_quantity: 2.5, counted_quantity: 3 }] },
    });
    expect(r2.status()).toBe(400);

    const r3 = await request.post(url, {
      headers, data: { storeId: gwStore.id, reason: 'OTHER', notes: 'x', items: [] },
    });
    expect(r3.status()).toBe(400);

    const r4 = await request.post(url, {
      headers, data: { storeId: 'no-uuid', reason: 'OTHER', notes: 'x', items: [{ product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 }] },
    });
    expect(r4.status()).toBe(400);

    // Nada se escribió (fail-closed de los contratos).
    expect(await headerCount()).toBe(before);
  });

  test('403 clerk manipulando storeId hacia la tienda ajena (piloto B en aislado, como E2E-INV-007)', async ({ request }) => {
    // CICLO 2 (ver E2E-INV-007): en run AISLADO el cajero ES miembro del
    // piloto A (provisión §5 de run-env.ts) — la tienda AJENA del clerk es el
    // PILOTO B. En modo legacy la tienda ajena es el propio piloto A.
    const tiendaAjena = process.env.E2E_ISOLATION === '1' && process.env.E2E_PILOT_STORE_B
      ? process.env.E2E_PILOT_STORE_B
      : gwStore.id;
    const clerkHeaders = apiHeaders(clerkToken);
    const base = '/api/inventory/stock/adjustments';
    const dummy = '00000000-0000-0000-0000-000000000001';

    expect((await request.get(`${base}?storeId=${tiendaAjena}`, { headers: clerkHeaders })).status()).toBe(403);
    expect((await request.post(base, {
      headers: clerkHeaders,
      data: { storeId: tiendaAjena, reason: 'OTHER', notes: 'x', items: [{ product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 }] },
    })).status()).toBe(403);
    expect((await request.post(`${base}/confirm`, { headers: clerkHeaders, data: { adjustmentId: dummy, storeId: tiendaAjena } })).status()).toBe(403);
    expect((await request.post(`${base}/void`, { headers: clerkHeaders, data: { adjustmentId: dummy, storeId: tiendaAjena } })).status()).toBe(403);
    expect((await request.post(`${base}/quick`, {
      headers: clerkHeaders, data: { storeId: tiendaAjena, productId: gwProduct.id, quantityDelta: 5, reason: 'x' },
    })).status()).toBe(403);

    // El stock del producto está intacto (ninguna escritura pasó).
    const inv = await getInventory(gwStore.id, gwProduct.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK);
  });

  test('creación atómica: borrador de 2 líneas (2 productos) se crea completo y el stock no se mueve', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const before = await headerCount();

    const res = await request.post('/api/inventory/stock/adjustments', {
      headers,
      data: {
        storeId: gwStore.id,
        reason: 'STOCKTAKE_SHRINKAGE',
        notes: 'PILOT-003 — borrador atómico (2 líneas)',
        items: [
          { product_id: gwProduct.id, expected_quantity: INITIAL_STOCK, counted_quantity: INITIAL_STOCK - 2 },
          { product_id: gwProduct2.id, expected_quantity: 20, counted_quantity: 22 },
        ],
      },
    });
    if (res.status() !== 201) {
      // Diagnóstico permanente: el cuerpo incluye el código ERR_* estable.
      console.log('[PILOT-003-E2E] create no-201:', res.status(), await res.text());
    }
    expect(res.status()).toBe(201);
    const body = await res.json();
    createdAdjustmentIds.push(body.id);
    expect(body.status).toBe('pending');
    expect(body.itemsCount).toBe(2);

    // Cabecera y AMBAS líneas existen (la unidad funcional completa).
    const rows = await sb.select('inventory_adjustments', `store_id=eq.${gwStore.id}&select=*`);
    const created = rows.find((r: { id: string }) => r.id === body.id);
    expect(created, 'la cabecera debe existir en DB').toBeTruthy();
    expect(created!.status).toBe('pending');
    const items = await itemsOf(body.id);
    expect(items).toHaveLength(2);
    expect(items.map((i: { product_id: string }) => i.product_id).sort()).toEqual([gwProduct.id, gwProduct2.id].sort());

    // Garantía: el borrador NO mueve stock.
    const inv1 = await getInventory(gwStore.id, gwProduct.id);
    const inv2 = await getInventory(gwStore.id, gwProduct2.id);
    expect(num(inv1?.quantity)).toBe(INITIAL_STOCK);
    expect(num(inv2?.quantity)).toBe(20);
    expect(await headerCount()).toBe(before + 1);
  });

  test('producto inexistente en una línea → 404 y CERO cabeceras (sin escrituras parciales)', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const before = await headerCount();
    const ghost = 'eeeeeeee-0000-0000-0000-00000000000e';

    const res = await request.post('/api/inventory/stock/adjustments', {
      headers,
      data: {
        storeId: gwStore.id,
        reason: 'OTHER',
        notes: 'PILOT-003 — línea fantasma',
        items: [
          { product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 },
          { product_id: ghost, expected_quantity: 1, counted_quantity: 1 },
        ],
      },
    });
    expect(res.status()).toBe(404);
    const body = await res.json();
    expect(body.code).toBe('ERR_NOT_FOUND');

    // La unidad funcional completa se rechazó: ni cabecera ni items.
    expect(await headerCount()).toBe(before);
  });

  test('conflicto de duplicados en el contrato → 400 sin escrituras', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const before = await headerCount();
    const res = await request.post('/api/inventory/stock/adjustments', {
      headers,
      data: {
        storeId: gwStore.id,
        reason: 'OTHER',
        notes: 'PILOT-003 — duplicado',
        items: [
          { product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 },
          { product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 2 },
        ],
      },
    });
    expect(res.status()).toBe(400);
    expect(await headerCount()).toBe(before);
  });

  test('confirmación idempotente: 200 una vez, 409 el reintento, efectos aplicados UNA vez', async ({ request }) => {
    test.setTimeout(120_000);
    const headers = apiHeaders(adminToken);
    const base = '/api/inventory/stock/adjustments';

    // 1) Borrador que sube +2 al confirmar (counted = expected + 2).
    const createRes = await request.post(base, {
      headers,
      data: {
        storeId: gwStore.id,
        reason: 'STOCKTAKE_SURPLUS',
        notes: 'PILOT-003 — confirmación idempotente',
        items: [{ product_id: gwProduct.id, expected_quantity: INITIAL_STOCK, counted_quantity: INITIAL_STOCK + 2 }],
      },
    });
    expect(createRes.status()).toBe(201);
    const draft = await createRes.json();
    createdAdjustmentIds.push(draft.id);

    // 2) Confirmación #1 → 200 + itemsApplied 1.
    const c1 = await request.post(`${base}/confirm`, {
      headers, data: { adjustmentId: draft.id, storeId: gwStore.id },
    });
    expect(c1.status()).toBe(200);
    const c1Body = await c1.json();
    expect(c1Body.itemsApplied).toBe(1);

    // 3) Efectos EXACTOS: stock +2, UN movimiento, UNA auditoría.
    const inv = await getInventory(gwStore.id, gwProduct.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK + 2);
    const movements = await getStockMovements(gwStore.id, gwProduct.id);
    const adjMovements = movements.filter((m: { movement_type: string }) => m.movement_type === 'adjustment');
    expect(adjMovements.filter((m: { quantity_change: unknown }) => num(m.quantity_change) === 2)).toHaveLength(1);
    const audits = await confirmedAudits(draft.id);
    expect(audits, 'auditoría ADJUSTMENT_CONFIRMED transaccional').toHaveLength(1);

    // 4) Confirmación #2 (doble clic / reintento tras respuesta perdida) →
    //    409 ERR_NOT_PENDING y los efectos NO se duplican.
    const c2 = await request.post(`${base}/confirm`, {
      headers, data: { adjustmentId: draft.id, storeId: gwStore.id },
    });
    expect(c2.status()).toBe(409);
    const c2Body = await c2.json();
    expect(c2Body.code).toBe('ERR_NOT_PENDING');

    const inv2 = await getInventory(gwStore.id, gwProduct.id);
    expect(num(inv2?.quantity)).toBe(INITIAL_STOCK + 2);
    const movements2 = await getStockMovements(gwStore.id, gwProduct.id);
    expect(movements2.filter((m: { movement_type: string }) => m.movement_type === 'adjustment' && num(m.quantity_change) === 2)).toHaveLength(1);
    const audits2 = await confirmedAudits(draft.id);
    expect(audits2).toHaveLength(1);

    // 5) Estado persistido del documento: confirmed (transición DOC-005).
    const docRows = await sb.select('inventory_adjustments', `id=eq.${draft.id}&select=status`);
    expect(docRows[0]?.status).toBe('confirmed');
  });

  test('anulación: pending → voided sin efecto en stock (round-trip con hard cleanup)', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const base = '/api/inventory/stock/adjustments';

    const createRes = await request.post(base, {
      headers,
      data: {
        storeId: gwStore.id,
        reason: 'DAMAGED_GOODS',
        notes: 'PILOT-003 — anulación',
        items: [{ product_id: gwProduct.id, expected_quantity: INITIAL_STOCK + 2, counted_quantity: INITIAL_STOCK + 5 }],
      },
    });
    expect(createRes.status()).toBe(201);
    const draft = await createRes.json();
    createdAdjustmentIds.push(draft.id);

    const v1 = await request.post(`${base}/void`, {
      headers, data: { adjustmentId: draft.id, storeId: gwStore.id },
    });
    expect(v1.status()).toBe(200);
    const v1Body = await v1.json();
    expect(v1Body.newStatus).toBe('voided');

    // Reintento → 409 (ya no está pendiente).
    const v2 = await request.post(`${base}/void`, {
      headers, data: { adjustmentId: draft.id, storeId: gwStore.id },
    });
    expect(v2.status()).toBe(409);

    // El stock NUNCA se movió (los voided no aplican nada).
    const inv = await getInventory(gwStore.id, gwProduct.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK + 2);

    const docRows = await sb.select('inventory_adjustments', `id=eq.${draft.id}&select=status`);
    expect(docRows[0]?.status).toBe('voided');

    // Cleanup del documento anulado (net-zero del run: la tienda se borra en
    // afterAll vía e2e_hard_delete_store — aquí se verifica el estado antes).
  });

  test('listado por la puerta refleja los documentos de la tienda con sus items', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const res = await request.get(`/api/inventory/stock/adjustments?storeId=${gwStore.id}`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.adjustments)).toBe(true);
    expect(body.adjustments.length).toBeGreaterThanOrEqual(2);
    const statuses = body.adjustments.map((a: { status: string }) => a.status);
    expect(statuses).toContain('confirmed');
    expect(statuses).toContain('voided');
    const withItems = body.adjustments.find((a: { items?: unknown[] }) => Array.isArray(a.items));
    expect(withItems, 'los embeds de items llegan por la puerta').toBeTruthy();
  });

  test('aislamiento multi-tienda: el storeId del body jamás mueve datos de otra tienda', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    // Tienda arbitraria distinta de gwStore (determinista en ambos modos:
    // el admin global pasa assertStoreAccess — canViewStore incluye
    // admin/superadmin — pero el pre-check de pertenencia de productos
    // rechaza con 404: ninguno de los productos vive en esa tienda).
    const otherStore = '00000000-0000-0000-0000-0000000000ab';
    const res = await request.post('/api/inventory/stock/adjustments', {
      headers,
      data: {
        storeId: otherStore,
        reason: 'OTHER',
        notes: 'PILOT-003 — cross-store',
        items: [{ product_id: gwProduct.id, expected_quantity: 1, counted_quantity: 1 }],
      },
    });
    expect([403, 404]).toContain(res.status());
    const body = await res.json().catch(() => ({}));
    if (res.status() === 404) expect(body.code).toBe('ERR_NOT_FOUND');

    // El producto NO cambió de tienda ni recibió ajuste.
    const prod = await sb.select('products', `id=eq.${gwProduct.id}&select=store_id,stock_current`);
    expect(prod[0]?.store_id).toBe(gwStore.id);
    const inv = await getInventory(gwStore.id, gwProduct.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK + 2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PILOT-004 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004) — Gateway de Vales de Salida.
// Migración server-side del subdominio: listado, confirmación y anulación de
// vales «En Revisión» + lecturas (movimientos, OTs, stock por lote).
// Patrón del bloque PILOT-003: piloto A REUTILIZADO (0 slots de createTestStore
// — no desplazar la paridad reuse A/B de los specs posteriores).
// ═══════════════════════════════════════════════════════════════════════════
test.describe('Inventario — Gateway de Vales de Salida (PILOT-004)', () => {
  /** Vales pendientes creados por este bloque — se limpian en afterAll. */
  const createdSlipIds: string[] = [];

  /** Siembra un vale «En Revisión» (pending) vía la RPC oficial con
   *  service_role — MISMO canal que POST /api/vale-salida/pending (la UI
   *  histórica de creación ya es server-side y NO se duplica aquí). */
  async function seedPendingVale(items: Array<{ product_id: string; variant_id: string | null; quantity: number; production_order_item_id: string | null }>) {
    const res = await rpcAsService('create_vale_salida_pending', {
      p_store_id: vStore!.id,
      p_items: items,
      p_production_order_id: null,
      p_notes: 'PILOT-004 — vale E2E en revisión',
      p_idempotency_key: makeValeIdempotencyKey(),
      p_user_id: adminId,
      p_operation_date: null,
    });
    if (!res.ok || !res.data) throw new Error(`seedPendingVale falló: ${res.error}`);
    const data = res.data as { slip_id?: string; slip_number?: string };
    createdSlipIds.push(String(data.slip_id));
    return data;
  }

  async function slipStatus(slipId: string) {
    const rows = await sb.select('issue_slips', `id=eq.${slipId}&select=status`);
    return rows[0]?.status;
  }

  async function slipCount(): Promise<number> {
    const rows = await sb.select('issue_slips', `store_id=eq.${vStore!.id}&select=id`);
    return rows.length;
  }

  async function valeMovements(slipId: string) {
    return sb.select('stock_movements', `reference_id=eq.${slipId}&select=*&movement_type=eq.issue_slip_out`);
  }

  /** Piloto A compartido con el describe PILOT-003 (variables propias del
   *  describe: los tests corren en workers independientes y NO comparten el
   *  scope de otro describe — cada beforeAll resuelve su referencia). */
  let vStore: { id: string; name: string; slug: string } | null = null;
  let vProduct: { id: string; name: string; price: number; cost: number; initialStock: number } | null = null;
  let vProduct2: { id: string; name: string; price: number; cost: number; initialStock: number } | null = null;

  test.beforeAll(async () => {
    // El piloto A del RUN: variable de entorno del run-env (viaja a TODOS los
    // workers) con fallback a la captura del describe 1 (workers=1 en CI).
    const envA = process.env.E2E_PILOT_STORE_A;
    if (!pilotStoreA && !envA) throw new Error('[PILOT-004] el piloto A de la corrida no fue capturado (describe 1 ni env)');
    vStore = pilotStoreA ?? (envA ? { id: envA, name: '', slug: '' } : null);
    // Producto propio del bloque (los productos del PILOT-003 viven en el
    // scope de SU describe; este bloque siembra los suyos — el afterAll del
    // PILOT-003 limpia los suyos, este limpia los de aquí).
    vProduct = await seedProduct(vStore, {
      name: 'Producto E2E Gateway Vales',
      price: 100, cost: 60, quantity: 25,
    });
    vProduct2 = await seedProduct(vStore, {
      name: 'Producto E2E Gateway Vales B',
      price: 50, cost: 30, quantity: 15,
    });
  });

  test.afterAll(async () => {
    // Net-zero del bloque: los vales pendientes NO confirmados se anulan vía
    // la puerta (canal oficial) y los items/cabecera se eliminan por id; los
    // productos sembrados los limpia el bloque PILOT-003.
    for (const slipId of createdSlipIds) {
      const status = await slipStatus(slipId).catch(() => null);
      if (status === 'pending') {
        await rpcAsService('void_vale_salida', {
          p_slip_id: slipId,
          p_reason: 'PILOT-004 cleanup E2E',
          p_user_id: adminId,
        }).catch(() => {});
      }
      await sb.delete('issue_slip_items', `slip_id=eq.${slipId}`).catch(() => {});
      await sb.delete('issue_slips', `id=eq.${slipId}`).catch(() => {});
    }
    const myProducts = [vProduct?.id, vProduct2?.id].filter(Boolean) as string[];
    if (vStore?.id && myProducts.length > 0) {
      await cleanupProducts(vStore.id, myProducts).catch(() => {});
    }
    await restoreActiveStore(adminId).catch(() => {});
  });

  test('401 sin sesión en las 7 rutas de la puerta de vales', async ({ request }) => {
    const base = '/api/inventory/stock/vales';
    const dummy = '00000000-0000-0000-0000-000000000001';
    expect((await request.get(`${base}?storeId=${dummy}`)).status()).toBe(401);
    expect((await request.post(`${base}/confirm`, { data: { slipId: dummy, storeId: dummy } })).status()).toBe(401);
    expect((await request.post(`${base}/void`, { data: { slipId: dummy, storeId: dummy, reason: 'x' } })).status()).toBe(401);
    expect((await request.get(`${base}/movements?slipId=${dummy}&storeId=${dummy}`)).status()).toBe(401);
    expect((await request.get(`${base}/production-orders?storeId=${dummy}`)).status()).toBe(401);
    expect((await request.get(`${base}/production-orders/${dummy}/items?storeId=${dummy}`)).status()).toBe(401);
    expect((await request.post(`${base}/stock`, { data: { storeId: dummy, productIds: [dummy] } })).status()).toBe(401);
  });

  test('400 contratos: slipId no-uuid, motivo vacío, lote vacío, status inventado', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const base = '/api/inventory/stock/vales';

    const r1 = await request.post(`${base}/confirm`, {
      headers, data: { slipId: 'not-a-uuid', storeId: vStore!.id },
    });
    expect(r1.status()).toBe(400);

    const r2 = await request.post(`${base}/void`, {
      headers, data: { slipId: '00000000-0000-0000-0000-00000000000c', storeId: vStore!.id, reason: '   ' },
    });
    expect(r2.status()).toBe(400);

    const r3 = await request.post(`${base}/stock`, {
      headers, data: { storeId: vStore!.id, productIds: [] },
    });
    expect(r3.status()).toBe(400);

    const r4 = await request.get(`${base}?storeId=${vStore!.id}&status=ghost`, { headers });
    expect(r4.status()).toBe(400);
  });

  test('403 clerk manipulando storeId hacia la tienda del vale (aislamiento)', async ({ request }) => {
    // CICLO 2 (ver E2E-INV-007/PILOT-003): en run AISLADO el cajero ES
    // miembro del piloto A (provisión §5 de run-env.ts) — por eso el caso de
    // aislamiento del clerk usa el PILOTO B como tienda ajena, NO el piloto A.
    // En modo legacy la tienda ajena es el propio piloto A.
    const tiendaAjena = process.env.E2E_ISOLATION === '1' && process.env.E2E_PILOT_STORE_B
      ? process.env.E2E_PILOT_STORE_B
      : vStore!.id;
    const headers = apiHeaders(clerkToken);
    const vale = await seedPendingVale([
      { product_id: vProduct!.id, variant_id: null, quantity: 2, production_order_item_id: null },
    ]);

    // El clerk sin membresía en la tienda declarada: la puerta rechaza 403
    // ANTES de tocar el documento (storeId del navegador ≠ autorización).
    const r = await request.post('/api/inventory/stock/vales/confirm', {
      headers, data: { slipId: vale.slip_id, storeId: tiendaAjena },
    });
    expect(r.status()).toBe(403);
    // El 403 de withStoreAccess (barrera 1 del repo) no lleva campo code:
    // se verifica el mensaje canónico «No tienes acceso a esta tienda».
    const body = await r.json();
    expect(String(body.message || body.error)).toContain('No tienes acceso');

    // El vale permanece pending y sin movimientos (cero escrituras).
    expect(await slipStatus(String(vale.slip_id))).toBe('pending');
    expect(await valeMovements(String(vale.slip_id))).toHaveLength(0);
  });

  test('confirmación correcta: 200 una vez, stock descontado, movimiento exacto, doc completed', async ({ request }) => {
    test.setTimeout(120_000);
    const headers = apiHeaders(adminToken);
    const qty = 3;
    const before = await getInventory(vStore!.id, vProduct!.id);
    const beforeQty = num(before?.quantity);

    const vale = await seedPendingVale([
      { product_id: vProduct!.id, variant_id: null, quantity: qty, production_order_item_id: null },
    ]);

    const r1 = await request.post('/api/inventory/stock/vales/confirm', {
      headers, data: { slipId: vale.slip_id, storeId: vStore!.id },
    });
    expect(r1.status()).toBe(200);
    const body = await r1.json();
    expect(body.status).toBe('success');
    expect(body.itemsCount).toBe(1);

    // Efectos EXACTOS: stock −3, UN movimiento issue_slip_out, doc completed.
    const after = await getInventory(vStore!.id, vProduct!.id);
    expect(num(after?.quantity)).toBe(beforeQty - qty);
    const movs = await valeMovements(String(vale.slip_id));
    expect(movs).toHaveLength(1);
    expect(num(movs[0]?.quantity_change)).toBe(-qty);
    expect(await slipStatus(String(vale.slip_id))).toBe('completed');
  });

  test('confirmación duplicada: 409 ERR_NOT_PENDING y NINGÚN efecto duplicado', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const vale = await seedPendingVale([
      { product_id: vProduct2!.id, variant_id: null, quantity: 1, production_order_item_id: null },
    ]);
    const before = await getInventory(vStore!.id, vProduct2!.id);
    const beforeQty = num(before?.quantity);

    // Confirmación #1 → 200.
    const c1 = await request.post('/api/inventory/stock/vales/confirm', {
      headers, data: { slipId: vale.slip_id, storeId: vStore!.id },
    });
    expect(c1.status()).toBe(200);

    // Confirmación #2 (doble clic / reintento) → 409 con código estable.
    const c2 = await request.post('/api/inventory/stock/vales/confirm', {
      headers, data: { slipId: vale.slip_id, storeId: vStore!.id },
    });
    expect(c2.status()).toBe(409);
    const c2Body = await c2.json();
    expect(c2Body.code).toBe('ERR_NOT_PENDING');

    // Los efectos NO se duplican: stock, movimientos y auditoría UNA vez.
    const after = await getInventory(vStore!.id, vProduct2!.id);
    expect(num(after?.quantity)).toBe(beforeQty - 1);
    expect(await valeMovements(String(vale.slip_id))).toHaveLength(1);
    const audits = await sb.select('audit_logs', `table_name=eq.issue_slips&record_id=eq.${vale.slip_id}&action=eq.CONFIRM_VALE_SALIDA&select=*`);
    expect(audits).toHaveLength(1);
  });

  test('anulación de vale En Revisión: sin movimientos y SIN efecto en existencias', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    const before = await getInventory(vStore!.id, vProduct!.id);
    const beforeQty = num(before?.quantity);

    const vale = await seedPendingVale([
      { product_id: vProduct!.id, variant_id: null, quantity: 5, production_order_item_id: null },
    ]);

    const v1 = await request.post('/api/inventory/stock/vales/void', {
      headers, data: { slipId: vale.slip_id, storeId: vStore!.id, reason: 'PILOT-004 — anulación E2E' },
    });
    expect(v1.status()).toBe(200);
    const v1Body = await v1.json();
    expect(v1Body.newStatus).toBe('voided');

    // Un vale pending JAMÁS movió stock: cero movimientos de salida y la
    // existencia quedó intacta.
    expect(await valeMovements(String(vale.slip_id))).toHaveLength(0);
    const after = await getInventory(vStore!.id, vProduct!.id);
    expect(num(after?.quantity)).toBe(beforeQty);
    expect(await slipStatus(String(vale.slip_id))).toBe('voided');
    // Auditoría de la anulación registrada (VOID_VALE_SALIDA).
    const audits = await sb.select('audit_logs', `table_name=eq.issue_slips&record_id=eq.${vale.slip_id}&action=eq.VOID_VALE_SALIDA&select=*`);
    expect(audits).toHaveLength(1);

    // Reintento de anulación → 409 (ya no pending).
    const v2 = await request.post('/api/inventory/stock/vales/void', {
      headers, data: { slipId: vale.slip_id, storeId: vStore!.id, reason: 'reintento' },
    });
    expect(v2.status()).toBe(409);
  });

  test('listado por la puerta: paginación real, filtro de estado y embeds documentales', async ({ request }) => {
    const headers = apiHeaders(adminToken);

    // Sembrar 2 vales pending para el filtro.
    await seedPendingVale([{ product_id: vProduct!.id, variant_id: null, quantity: 1, production_order_item_id: null }]);
    await seedPendingVale([{ product_id: vProduct2!.id, variant_id: null, quantity: 1, production_order_item_id: null }]);
    const total = await slipCount();

    // Página 1 (rango 0..4) — orden cronológico descendente.
    const r1 = await request.get(`/api/inventory/stock/vales?storeId=${vStore!.id}&from=0&to=4`, { headers });
    expect(r1.status()).toBe(200);
    const b1 = await r1.json();
    expect(Array.isArray(b1.vales)).toBe(true);
    expect(b1.vales.length).toBeLessThanOrEqual(5);
    expect(typeof b1.hasMore).toBe('boolean');
    // Los embeds documentales llegan íntegros por la puerta.
    const withItems = b1.vales.find((v: { items?: unknown[] }) => Array.isArray(v.items));
    expect(withItems, 'embeds de items presentes').toBeTruthy();
    expect(b1.vales[0]).toHaveProperty('slip_number');
    expect(b1.vales[0]).toHaveProperty('production_orders');

    // Filtro server-side por estado pending.
    const r2 = await request.get(`/api/inventory/stock/vales?storeId=${vStore!.id}&status=pending`, { headers });
    expect(r2.status()).toBe(200);
    const b2 = await r2.json();
    expect(b2.vales.length).toBeGreaterThanOrEqual(2);
    expect(b2.vales.every((v: { status: string }) => v.status === 'pending')).toBe(true);
    void total;
  });

  test('movimientos del vale por la puerta: trazabilidad exacta del documento confirmado', async ({ request }) => {
    const headers = apiHeaders(adminToken);
    // Buscar un vale completed del bloque (el de la confirmación correcta).
    const res = await request.get(`/api/inventory/stock/vales?storeId=${vStore!.id}&status=completed&from=0&to=9`, { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    const completed = body.vales.find((v: { items?: Array<{ product_id?: string }> }) =>
      (v.items ?? []).some((i) => i.product_id === vProduct!.id));
    expect(completed, 'hay un vale completado del bloque').toBeTruthy();

    const movs = await request.get(
      `/api/inventory/stock/vales/movements?slipId=${completed.id}&storeId=${vStore!.id}`,
      { headers },
    );
    expect(movs.status()).toBe(200);
    const movsBody = await movs.json();
    expect(Array.isArray(movsBody.movements)).toBe(true);
    expect(movsBody.movements.length).toBeGreaterThanOrEqual(1);
    const mov = movsBody.movements[0];
    expect(mov.movement_type).toBe('issue_slip_out');
    expect(mov.product).toHaveProperty('name');

    // Vale inexistente → 404 ERR_NOT_FOUND (RLS no revela existencia).
    const ghost = 'eeeeeeee-0000-0000-0000-00000000000e';
    const r404 = await request.get(`/api/inventory/stock/vales/movements?slipId=${ghost}&storeId=${vStore!.id}`, { headers });
    expect(r404.status()).toBe(404);
    const b404 = await r404.json();
    expect(b404.code).toBe('ERR_NOT_FOUND');
  });

  test('OTs activas y stock por lote: lecturas espejo sin acceso directo', async ({ request }) => {
    const headers = apiHeaders(adminToken);

    const ordersRes = await request.get(`/api/inventory/stock/vales/production-orders?storeId=${vStore!.id}`, { headers });
    expect(ordersRes.status()).toBe(200);
    const ordersBody = await ordersRes.json();
    expect(Array.isArray(ordersBody.orders)).toBe(true);
    // Los E2E no siembran OTs: la lista puede estar vacía, pero el contrato
    // es estable (columnas exactas cuando hay filas).
    if (ordersBody.orders.length > 0) {
      expect(ordersBody.orders[0]).toHaveProperty('order_number');
      expect(ordersBody.orders[0]).toHaveProperty('status');
    }

    const stockRes = await request.post('/api/inventory/stock/vales/stock', {
      headers, data: { storeId: vStore!.id, productIds: [vProduct!.id, vProduct2!.id] },
    });
    expect(stockRes.status()).toBe(200);
    const stockBody = await stockRes.json();
    expect(Array.isArray(stockBody.stock)).toBe(true);
    const prod1 = stockBody.stock.find((s: { product_id: string }) => s.product_id === vProduct!.id);
    const inv = await getInventory(vStore!.id, vProduct!.id);
    expect(prod1, 'stock del producto sembrado presente').toBeTruthy();
    expect(num(prod1?.quantity)).toBe(num(inv?.quantity));

    // OT fantasma → 404 (fail-closed).
    const ghostOrder = 'eeeeeeee-0000-0000-0000-00000000000f';
    const items404 = await request.get(
      `/api/inventory/stock/vales/production-orders/${ghostOrder}/items?storeId=${vStore!.id}`,
      { headers },
    );
    expect(items404.status()).toBe(404);
  });

  test('aislamiento multi-tienda: el storeId del body jamás confirma el vale de otra tienda', async ({ request }) => {
    test.skip(!vStore, 'worker sin piloto A: depende del beforeAll del archivo (workers=1 en CI)');
    const headers = apiHeaders(adminToken);
    const vale = await seedPendingVale([
      { product_id: vProduct!.id, variant_id: null, quantity: 2, production_order_item_id: null },
    ]);
    // Tienda arbitraria distinta: el admin global pasa assertStoreAccess, pero
    // el vale NO pertenece a esa tienda → 403 (el documento manda).
    const otherStore = '00000000-0000-0000-0000-0000000000ab';
    const r = await request.post('/api/inventory/stock/vales/confirm', {
      headers, data: { slipId: vale.slip_id, storeId: otherStore },
    });
    expect(r.status()).toBe(403);

    // El vale sigue pending y sin movimientos (cero efectos).
    expect(await slipStatus(String(vale.slip_id))).toBe('pending');
    expect(await valeMovements(String(vale.slip_id))).toHaveLength(0);
  });
});
