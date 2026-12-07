/**
 * E2E P0 — ADNEGOCIO-SEC-B8-VOID-POLICY-C · B-8 MODELO C
 * ============================================================================
 * Política diferenciada de anulación (POS Undo) y reversión (admin) de
 * ventas, probada contra la base aislada con las migraciones de la misión
 * aplicadas (20261207120000 ventana 300 s + 20261207120100 ACL).
 *
 * NIVEL 1 — POST /api/pos/undo (venta propia + 300 s + rol POS):
 *   B8-VOID-001  cajero deshace su venta → 200 + stock exacto + auditoría
 *   B8-VOID-002  cajero venta ajena (misma tienda) → 403 sin efectos
 *   B8-VOID-003  cajero venta propia 290 s → 200 (dentro de 5 min)
 *   B8-VOID-004  cajero venta propia 320 s → 403 ERR_UNDO_WINDOW_EXPIRED
 *   B8-VOID-005  encargado deshace venta propia → 200 + doble ejecución 409
 *   B8-VOID-006  encargado venta propia 320 s → 403 (ventana = todos N1)
 *   B8-VOID-007  límite exacto por helper DB: 299 s → true · 301 s → false
 *                · fecha futura → false (reloj de PostgreSQL, sin reloj app)
 *   B8-VOID-008  admin global (sin membership) venta propia → 200
 *   B8-VOID-009  admin venta propia con fecha futura → 403
 *   B8-VOID-010  warehouse venta propia → 403 ERR_POS_ROLE_REQUIRED
 *   B8-VOID-011  membership costo → 403
 *   B8-VOID-012  membership usuario → 403
 *   B8-VOID-013  membership revocada (venta hecha antes) → 403
 *   B8-VOID-014  RPC directa void_transaction como cajero → ACL deniega
 *   B8-VOID-015  RPC directa como admin → ACL deniega (vía legítima = ruta)
 *
 * NIVEL 2 — /api/reverse (reversión administrativa):
 *   B8-REV-001   cajero → 403 (boundary can_admin_reverse)
 *   B8-REV-002   warehouse → 403
 *   B8-REV-003   encargado revierte venta ajena en su tienda → 200
 *   B8-REV-004   encargado con rol manager en otra tienda revierte allí → 200
 *                (rol por MEMBERSHIP de la tienda de la venta, no global)
 *   B8-REV-005   cajero cross-store (tienda sin membership) → 403
 *
 * UI:
 *   B8-UI-001    POS: toast «Deshacer» con ventana de 5 minutos → clic →
 *                venta deshecha + stock restaurado (flujo real por la ruta)
 *
 * Presupuestos de rate-limit (5/min por usuario en /api/pos/undo y
 * /api/reverse; los specs se mantienen ≤4 por bucket):
 *   cajero: 4 undo · encargado: 3 undo + 2 reverse · admin: 2 undo + 1 UI
 *   · almacen: 4 undo + 1 reverse.
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
  WAREHOUSE_EMAIL, WAREHOUSE_PASS, ENCARGADO_EMAIL, ENCARGADO_PASS,
  signIn, apiHeaders, sb, createTestStore, deleteTestStore, seedProduct,
  getInventory, getStockMovements, num, rpcAsUser, rpcAsService,
  injectSession, dismissCookieConsent, restoreActiveStore, type TestStore,
} from '../fixtures/session.fixture';

let api: APIRequestContext;
let adminToken: string;
let adminId: string;
let clerkToken: string;
let clerkId: string;
let warehouseToken: string;
let warehouseId: string;
let encargadoToken: string;
let encargadoId: string;

let storeA: TestStore; // memberships: cajero=clerk, encargado=encargado, almacen=<mutable>
let storeB: TestStore; // membership: encargado=manager (¡roles distintos por tienda!)
let productA: { id: string; name: string; price: number; cost: number };
let productB: { id: string; name: string; price: number; cost: number };

const PRICE = 100;
const COST = 60;
const INITIAL_STOCK = 100;

// ── Helpers ────────────────────────────────────────────────────────────────

async function createSaleAs(
  token: string,
  storeId: string,
  qty = 1,
  keyPrefix = 'b8',
): Promise<string> {
  const res = await api.post('/api/pos/checkout', {
    headers: apiHeaders(token),
    data: {
      store_id: storeId,
      seller_id: '00000000-0000-4000-8000-000000000000', // ignorado: el vendedor es la SESIÓN
      payment_method: 'cash',
      total_amount: qty * PRICE,
      subtotal: qty * PRICE,
      cash_amount: qty * PRICE,
      sale_currency: 'CUP',
      idempotency_key: `${keyPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      items: [{ product_id: storeId === storeA.id ? productA.id : productB.id, quantity: qty, price: PRICE, cost: COST }],
    },
  });
  const json = await res.json();
  expect(res.status(), `venta setup: ${JSON.stringify(json).slice(0, 200)}`).toBe(200);
  return json.transaction_id;
}

function undoSale(token: string, transactionId: string, reason = 'Deshacer venta de prueba B-8') {
  return api.post('/api/pos/undo', {
    headers: apiHeaders(token),
    data: { transactionId, reason },
  });
}

function ageTransaction(txId: string, seconds: number) {
  // Envejece (o adelanta, si seconds<0) created_at con el reloj del que
  // escribe (service-role PATCH sobre el registro de prueba).
  return sb.update('transactions', `id=eq.${txId}`, {
    created_at: new Date(Date.now() - seconds * 1000).toISOString(),
  });
}

async function txStatus(txId: string): Promise<string> {
  const rows = await sb.select<{ status: string }>('transactions', `id=eq.${txId}&select=status`);
  return rows[0]?.status ?? 'MISSING';
}

async function setMembership(userId: string, storeId: string, role: string | null, status = 'active') {
  await sb.delete('user_store_memberships', `user_id=eq.${userId}&store_id=eq.${storeId}`).catch(() => {});
  if (role) {
    await sb.insert('user_store_memberships', [{ user_id: userId, store_id: storeId, role, status }]);
  }
}

// ── Setup / teardown ───────────────────────────────────────────────────────

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000' });

  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
  const warehouse = await signIn(WAREHOUSE_EMAIL, WAREHOUSE_PASS);
  warehouseToken = warehouse.token;
  const encargado = await signIn(ENCARGADO_EMAIL, ENCARGADO_PASS);
  encargadoToken = encargado.token;

  const ids = await Promise.all(
    [CLERK_EMAIL, WAREHOUSE_EMAIL, ENCARGADO_EMAIL].map((email) =>
      sb.select<{ id: string }>('profiles', `email=eq.${encodeURIComponent(email)}&select=id&limit=1`),
    ),
  );
  clerkId = ids[0][0]?.id ?? '';
  warehouseId = ids[1][0]?.id ?? '';
  encargadoId = ids[2][0]?.id ?? '';
  expect(clerkId && warehouseId && encargadoId, 'perfiles demo resueltos').toBeTruthy();

  // Setup de datos A NIVEL DE ARCHIVO (no por-describe): todos los describes
  // (Nivel 1, Nivel 2 y UI) dependen de estas tiendas/productos/memberships,
  // y un reinicio de worker (p. ej. crash del navegador del test UI) re-ejecuta
  // los hooks del archivo para los tests restantes sin perder estado.
  storeA = await createTestStore(api, adminToken, 'B8VA', { ephemeral: true });
  storeB = await createTestStore(api, adminToken, 'B8VB', { ephemeral: true });
  productA = await seedProduct(storeA, { name: 'Producto E2E B8 A', price: PRICE, cost: COST, quantity: INITIAL_STOCK });
  productB = await seedProduct(storeB, { name: 'Producto E2E B8 B', price: PRICE, cost: COST, quantity: INITIAL_STOCK });

  // Matriz de memberships: distintos roles en distintas tiendas.
  await setMembership(clerkId, storeA.id, 'clerk');
  await setMembership(encargadoId, storeA.id, 'encargado');
  await setMembership(encargadoId, storeB.id, 'manager');
  await setMembership(warehouseId, storeA.id, 'warehouse');
}, 300_000);

test.afterAll(async () => {
  // Memberships insertadas (antes de borrar tiendas: FKs explícitas).
  for (const uid of [clerkId, warehouseId, encargadoId]) {
    for (const s of [storeA, storeB]) {
      if (uid && s?.id) {
        await sb.delete('user_store_memberships', `user_id=eq.${uid}&store_id=eq.${s.id}`).catch(() => {});
      }
    }
  }
  if (adminId) await restoreActiveStore(adminId).catch(() => {});
  if (storeA?.id) {
    await deleteTestStore(api, adminToken, storeA.id, { ephemeral: true }).catch(() => {});
  }
  if (storeB?.id) {
    await deleteTestStore(api, adminToken, storeB.id, { ephemeral: true }).catch(() => {});
  }
  await api?.dispose().catch(() => {});
});

test.describe('B-8 MODELO C — Nivel 1: POS Undo por /api/pos/undo', () => {
  test('B8-VOID-001 (P0) cajero deshace su venta → 200, stock exacto y auditoría con actor real', async () => {
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);
    const txId = await createSaleAs(clerkToken, storeA.id, 3); // −3
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore - 3);

    const res = await undoSale(clerkToken, txId);
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');
    expect(json.transaction_id).toBe(txId);

    // Estado + stock restaurado EXACTO
    expect(await txStatus(txId)).toBe('voided');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore);

    // Movimiento de restauración único y tipado sale_void
    const movements = await getStockMovements(storeA.id, productA.id);
    const restore = movements.filter((m) => m.movement_type === 'sale_void');
    expect(restore.length).toBeGreaterThanOrEqual(1);

    // Auditoría: VOID_SALE con actor = cajero (sesión) y operación POS_UNDO
    const logs = await sb.select<{ action: string; user_id: string; metadata: any }>(
      'audit_logs', `record_id=eq.${txId}&select=action,user_id,metadata&order=created_at.desc&limit=3`,
    );
    const entry = logs.find((l) => l.action === 'VOID_SALE');
    expect(entry, 'debe existir audit VOID_SALE').toBeTruthy();
    expect(entry!.user_id).toBe(clerkId);
    expect(entry!.metadata?.operation).toBe('POS_UNDO');
  });

  test('B8-VOID-002 (P0) cajero NO deshace venta ajena (misma tienda) → 403 sin efectos', async () => {
    const txId = await createSaleAs(adminToken, storeA.id, 2); // vendedor: admin
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);

    const res = await undoSale(clerkToken, txId);
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toBe('ERR_NOT_SELLER');

    expect(await txStatus(txId)).toBe('completed');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore);
  });

  test('B8-VOID-003 (P0) cajero venta propia con 290 s → 200 (dentro de los 5 minutos)', async () => {
    const txId = await createSaleAs(clerkToken, storeA.id, 1);
    await ageTransaction(txId, 290);

    const res = await undoSale(clerkToken, txId);
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    expect(await txStatus(txId)).toBe('voided');
  });

  test('B8-VOID-004 (P0) cajero venta propia con 320 s → 403 ventana expirada, sin efectos', async () => {
    const txId = await createSaleAs(clerkToken, storeA.id, 1);
    await ageTransaction(txId, 320);
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);

    const res = await undoSale(clerkToken, txId);
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toBe('ERR_UNDO_WINDOW_EXPIRED');

    expect(await txStatus(txId)).toBe('completed');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore);
  });

  test('B8-VOID-005 (P0) encargado deshace su venta → 200; doble ejecución → 409 sin doble stock', async () => {
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);
    const txId = await createSaleAs(encargadoToken, storeA.id, 2);

    const first = await undoSale(encargadoToken, txId);
    expect(first.status(), `body: ${await first.text()}`).toBe(200);
    const stockAfterFirst = num((await getInventory(storeA.id, productA.id))?.quantity);
    expect(stockAfterFirst).toBe(stockBefore);

    // Doble ejecución: idempotencia ERR_ALREADY_VOIDED del RPC (sin éxito falso)
    const second = await undoSale(encargadoToken, txId);
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toBe('ERR_ALREADY_VOIDED');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockAfterFirst);

    // Un solo movimiento sale_void para esta venta (sin duplicar)
    const movements = await getStockMovements(storeA.id, productA.id);
    const voidMoves = movements.filter((m) => m.movement_type === 'sale_void' && m.notes === txId);
    expect(voidMoves.length).toBe(1);
  });

  test('B8-VOID-006 (P1) encargado venta propia con 320 s → 403 (la ventana aplica a TODO Nivel 1)', async () => {
    const txId = await createSaleAs(encargadoToken, storeA.id, 1);
    await ageTransaction(txId, 320);

    const res = await undoSale(encargadoToken, txId);
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-007 (P0) límite exacto evaluado por el helper DB (reloj de PostgreSQL): 299 s ✓ · 301 s ✗ · futuro ✗', async () => {
    const txId = await createSaleAs(clerkToken, storeA.id, 1);

    // 299 s → true (límite inclusivo: edad ≤ 300 s)
    await ageTransaction(txId, 299);
    const at299 = await rpcAsService('can_pos_undo_transaction', {
      p_transaction_id: txId, p_actor: clerkId,
    });
    expect(at299.ok, `299 s debe permitir: ${at299.error}`).toBe(true);
    expect(at299.data).toBe(true);

    // 301 s → false
    await ageTransaction(txId, 301);
    const at301 = await rpcAsService('can_pos_undo_transaction', {
      p_transaction_id: txId, p_actor: clerkId,
    });
    expect(at301.ok).toBe(true);
    expect(at301.data).toBe(false);

    // Fecha futura → false (dato inconsistente; la hora del navegador jamás
    // participa: created_at solo lo escribe el servidor)
    await ageTransaction(txId, -60);
    const future = await rpcAsService('can_pos_undo_transaction', {
      p_transaction_id: txId, p_actor: clerkId,
    });
    expect(future.ok).toBe(true);
    expect(future.data).toBe(false);

    // La venta permanece completed (el helper no muta)
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-008 (P0) admin global (sin membership en la tienda) deshace su venta → 200', async () => {
    const txId = await createSaleAs(adminToken, storeA.id, 1);
    const res = await undoSale(adminToken, txId);
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    expect(await txStatus(txId)).toBe('voided');
  });

  test('B8-VOID-009 (P0) venta con created_at futuro → 403 (dato inconsistente)', async () => {
    const txId = await createSaleAs(adminToken, storeA.id, 1);
    await ageTransaction(txId, -60);

    const res = await undoSale(adminToken, txId);
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-010 (P0) warehouse con venta propia → 403 ERR_POS_ROLE_REQUIRED', async () => {
    const txId = await createSaleAs(warehouseToken, storeA.id, 1);
    const res = await undoSale(warehouseToken, txId);
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toBe('ERR_POS_ROLE_REQUIRED');
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-011 (P1) membership costo → 403', async () => {
    await setMembership(warehouseId, storeA.id, 'costo');
    const txId = await createSaleAs(warehouseToken, storeA.id, 1);
    const res = await undoSale(warehouseToken, txId);
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-012 (P1) membership usuario → 403', async () => {
    await setMembership(warehouseId, storeA.id, 'usuario');
    const txId = await createSaleAs(warehouseToken, storeA.id, 1);
    const res = await undoSale(warehouseToken, txId);
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-013 (P0) membership REVOCADA tras la venta → 403', async () => {
    // Venta hecha con membership activa; la membresía se revoca después.
    await setMembership(warehouseId, storeA.id, 'clerk');
    const txId = await createSaleAs(warehouseToken, storeA.id, 1);
    await setMembership(warehouseId, storeA.id, 'clerk', 'revoked');

    const res = await undoSale(warehouseToken, txId);
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });

  test('B8-VOID-014 (P0) RPC directa void_transaction como cajero → DENEGADA por ACL (vía cerrada)', async () => {
    const txId = await createSaleAs(clerkToken, storeA.id, 1);
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);

    const probe = await rpcAsUser('void_transaction', clerkToken, {
      p_transaction_id: txId,
      p_reason: 'Intento directo de prueba B-8',
    });
    // Tras 20261207120100: authenticated ya NO tiene EXECUTE. PostgREST
    // responde 403/404/42501 según el punto de corte — lo innegociable es
    // que la llamada NO se ejecuta.
    expect(probe.ok, `RPC directa debe fallar: ${JSON.stringify(probe).slice(0, 200)}`).toBe(false);
    expect([403, 404, 42501]).toContain(probe.status);

    expect(await txStatus(txId)).toBe('completed');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore);
  });

  test('B8-VOID-015 (P0) RPC directa como admin → también denegada (la vía legítima es la ruta)', async () => {
    const txId = await createSaleAs(adminToken, storeA.id, 1);
    const probe = await rpcAsUser('void_transaction', adminToken, {
      p_transaction_id: txId,
      p_reason: 'Intento directo de prueba B-8',
    });
    expect(probe.ok, `RPC directa debe fallar: ${JSON.stringify(probe).slice(0, 200)}`).toBe(false);
    expect([403, 404, 42501]).toContain(probe.status);
    expect(await txStatus(txId)).toBe('completed');
  });
});

test.describe('B-8 MODELO C — Nivel 2: reversión administrativa (/api/reverse)', () => {
  test('B8-REV-001 (P0) cajero NO puede revertir administrativamente → 403', async () => {
    // Venta propia del cajero completada (sobrevive de VOID-004)
    const rows = await sb.select<{ id: string }>(
      'transactions',
      `store_id=eq.${storeA.id}&seller_id=eq.${clerkId}&status=eq.completed&select=id&order=created_at.desc&limit=1`,
    );
    expect(rows[0], 'venta completada del cajero disponible').toBeTruthy();

    const res = await api.post('/api/reverse', {
      headers: apiHeaders(clerkToken),
      data: { type: 'transaction', id: rows[0].id, reason: 'Reversión intentada por cajero B-8' },
    });
    expect(res.status()).toBe(403);
    expect(await txStatus(rows[0].id)).toBe('completed');
  });

  test('B8-REV-002 (P0) warehouse NO puede revertir administrativamente → 403', async () => {
    const rows = await sb.select<{ id: string }>(
      'transactions',
      `store_id=eq.${storeA.id}&seller_id=eq.${adminId}&status=eq.completed&select=id&order=created_at.desc&limit=1`,
    );
    expect(rows[0], 'venta completada disponible').toBeTruthy();

    const res = await api.post('/api/reverse', {
      headers: apiHeaders(warehouseToken),
      data: { type: 'transaction', id: rows[0].id, reason: 'Reversión intentada por warehouse B-8' },
    });
    expect(res.status()).toBe(403);
    expect(await txStatus(rows[0].id)).toBe('completed');
  });

  test('B8-REV-003 (P0) encargado revierte venta AJENA de su tienda → 200 + stock + auditoría', async () => {
    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);
    const txId = await createSaleAs(clerkToken, storeA.id, 4); // vendedora: cajera

    const res = await api.post('/api/reverse', {
      headers: apiHeaders(encargadoToken),
      data: { type: 'transaction', id: txId, reason: 'Reversión administrativa B-8 (encargado)' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');
    expect(num(json.units_restored)).toBe(4);

    expect(await txStatus(txId)).toBe('voided');
    expect(num((await getInventory(storeA.id, productA.id))?.quantity)).toBe(stockBefore);

    const logs = await sb.select<{ action: string; user_id: string; metadata: any }>(
      'audit_logs', `record_id=eq.${txId}&select=action,user_id,metadata&order=created_at.desc&limit=3`,
    );
    const entry = logs.find((l) => l.action === 'REVERSE_TRANSACTION_V2');
    expect(entry, 'audit REVERSE_TRANSACTION_V2').toBeTruthy();
    expect(entry!.user_id).toBe(encargadoId);
    expect(entry!.metadata?.operation).toBe('ADMIN_REVERSE');
  });

  test('B8-REV-004 (P0) roles distintos por tienda: encargado es manager en B y revierte allí → 200', async () => {
    // La decisión usa el rol de MEMBERSHIP de la TIENDA DE LA VENTA (B:
    // manager), no un rol global inferido del navegador.
    const stockBefore = num((await getInventory(storeB.id, productB.id))?.quantity);
    const txId = await createSaleAs(adminToken, storeB.id, 2); // vendedor: admin

    const res = await api.post('/api/reverse', {
      headers: apiHeaders(encargadoToken),
      data: { type: 'transaction', id: txId, reason: 'Reversión administrativa B-8 (manager en tienda B)' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    expect(await txStatus(txId)).toBe('voided');
    // La reversión restaura el stock al valor PRE-VENTA
    expect(num((await getInventory(storeB.id, productB.id))?.quantity)).toBe(stockBefore);
  });

  test('B8-REV-005 (P0) cajero cross-store: venta de tienda donde NO es miembro → 403', async () => {
    // Venta en B por el encargado (miembro manager); el cajero NO tiene
    // membership en B. Manipular store_id/seller_id en el body no existe en
    // el contrato — el actor es la sesión y la tienda sale del registro.
    const txId = await createSaleAs(encargadoToken, storeB.id, 1);

    const res = await api.post('/api/reverse', {
      headers: apiHeaders(clerkToken),
      data: { type: 'transaction', id: txId, reason: 'Intento cross-store B-8' },
    });
    expect(res.status()).toBe(403);
    expect(await txStatus(txId)).toBe('completed');
  });
});

test.describe('B-8 MODELO C — UI del POS (ventana de 5 minutos)', () => {
  test('B8-UI-001 (P0) toast «Deshacer» con 5 minutos → clic → venta deshecha por la vía server-side', async ({ page }) => {
    test.setTimeout(120_000);

    await sb.update('profiles', `id=eq.${adminId}`, { active_store_id: storeA.id });
    const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
    await injectSession(page, admin);

    const stockBefore = num((await getInventory(storeA.id, productA.id))?.quantity);

    await page.goto('/?view=pos');
    await expect(page.locator('[aria-label="Cerrar sesión"]').first()).toBeVisible({ timeout: 45_000 });
    await dismissCookieConsent(page);

    const productCard = page.locator(`[aria-label^="Agregar ${productA.name} al carrito"]`).first();
    await expect(productCard, 'el producto sembrado debe verse en el POS').toBeVisible({ timeout: 45_000 });
    await productCard.click();

    const tasas = page.getByRole('dialog', { name: '¿Confirma que las tasas de cambio siguen vigentes?' });
    try {
      await tasas.waitFor({ state: 'visible', timeout: 15_000 });
      await page.getByRole('button', { name: 'Continuar sin confirmar' }).click();
      await expect(tasas).toBeHidden({ timeout: 5_000 });
    } catch {
      // sin modal de tasas — continuar
    }

    const openCart = page.locator('[aria-label^="Abrir carrito"]').first();
    if (await openCart.isVisible().catch(() => false)) {
      await openCart.click();
    }

    const cobrar = page.locator('[aria-label^="Cobrar "][aria-label*="productos"]').first();
    await expect(cobrar).toBeVisible({ timeout: 20_000 });
    if (await tasas.isVisible().catch(() => false)) {
      await page.getByRole('button', { name: 'Continuar sin confirmar' }).click().catch(() => {});
      await page.waitForTimeout(300);
    }
    await cobrar.click({ force: true });
    try {
      await expect(page.locator('#pos-cart-checkout-zone')).toBeVisible({ timeout: 5_000 });
    } catch {
      if (await tasas.isVisible().catch(() => false)) {
        await page.getByRole('button', { name: 'Continuar sin confirmar' }).click().catch(() => {});
        await page.waitForTimeout(300);
      }
      await cobrar.click({ force: true });
      await expect(page.locator('#pos-cart-checkout-zone')).toBeVisible({ timeout: 10_000 });
    }
    const confirm = page.getByRole('button', { name: /^confirmar$/i }).first();
    if (!(await confirm.isVisible().catch(() => false))) {
      await cobrar.click({ force: true });
      await expect(confirm).toBeVisible({ timeout: 15_000 });
    }

    // Capturar la respuesta del checkout para identificar la venta EXACTA
    // del flujo UI (order=created_at.desc no sirve: la venta futura +60 s del
    // test B8-VOID-009 siempre ordena como «más reciente» en runs rápidos).
    const checkoutRespPromise = page.waitForResponse(
      (r) => r.url().includes('/api/pos/checkout') && r.request().method() === 'POST',
      { timeout: 60_000 },
    );
    await confirm.click();
    const checkoutResp = await checkoutRespPromise;
    expect(checkoutResp.status(), `checkout UI: ${await checkoutResp.text()}`).toBe(200);
    const uiSaleId: string = (await checkoutResp.json()).transaction_id;
    expect(uiSaleId, 'la venta del flujo UI debe tener id').toBeTruthy();

    await expect(page.locator('#sale-success-content')).toBeVisible({ timeout: 60_000 });

    // El toast del POS Undo presenta la ventana aprobada de 5 minutos
    const undoToast = page.getByText('Tienes 5 minutos para deshacerla');
    await expect(undoToast).toBeVisible({ timeout: 10_000 });

    const stockAfterSale = num((await getInventory(storeA.id, productA.id))?.quantity);
    expect(stockAfterSale).toBe(stockBefore - 1);

    // Clic en «Deshacer» → ruta /api/pos/undo → venta voided + stock.
    // Se captura la respuesta de la ruta para diagnóstico preciso (si el
    // clic no dispara la llamada, waitForResponse lo delata de inmediato).
    const undoRespPromise = page
      .waitForResponse(
        (r) => r.url().includes('/api/pos/undo') && r.request().method() === 'POST',
        { timeout: 30_000 },
      )
      .catch(() => null);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    const undoResp = await undoRespPromise;
    expect(undoResp, 'el clic en Deshacer debe despachar /api/pos/undo').not.toBeNull();
    expect(undoResp!.status(), `undo UI: ${await undoResp!.text()}`).toBe(200);

    await expect
      .poll(async () => txStatus(uiSaleId), { timeout: 30_000 })
      .toBe('voided');
    await expect
      .poll(async () => num((await getInventory(storeA.id, productA.id))?.quantity), { timeout: 30_000 })
      .toBe(stockBefore);

    await restoreActiveStore(adminId).catch(() => {});
  });
});
