/**
 * E2E P0 — TRANSFERENCIAS ENTRE TIENDAS
 * ============================================================================
 * Escenarios (ver e2e/SCENARIO-INVENTORY.md):
 *   E2E-TRA-001 (P0) crear transferencia → PENDIENTE + reserva (stock sin cambio)
 *   E2E-TRA-002 (P0) confirmar → origen −N, producto destino +N, CONFIRMADA
 *   E2E-TRA-003 (P0) conservación: stock total (origen+destino) invariante
 *   E2E-TRA-004 (P0) stock insuficiente al confirmar → error, sin cambios
 *   E2E-TRA-005 (P0) confirmar sin acceso al destino (clerk) → 403
 *   E2E-TRA-006 (P1) doble confirmación → rechazada
 *
 * Semántica real (verificada empíricamente): create_transfer crea
 * transfer_items con destination_product_id AUTO-CREADO en la tienda destino;
 * el stock sale del origen SOLO al confirmar (reserva previa).
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS, signIn, apiHeaders, sb, createTestStore, deleteTestStore, seedProduct,
  getInventory, getStockMovements, cleanupProducts, num,
} from '../fixtures/session.fixture';

let adminToken: string;
let adminId: string;
let clerkToken: string;
let clerkId: string;
let storeA: { id: string; name: string; slug: string };
let storeB: { id: string; name: string; slug: string };
let product: { id: string; name: string; price: number; cost: number; initialStock: number };

const QTY = 5;
const INITIAL_STOCK = 50;

function headers(token: string) { return apiHeaders(token); }

async function destProductStock(): Promise<number> {
  const rows = await sb.select(
    'transfer_items',
    `transfer_id=in.(select id from transfers where origin_store_id=eq.${storeA.id})&select=destination_product_id`,
  );
  const destId = rows[rows.length - 1]?.destination_product_id as string;
  if (!destId) return -1;
  const prod = await sb.select('products', `id=eq.${destId}&select=stock_current`);
  return num(prod[0]?.stock_current, -1);
}

test.beforeAll(async () => {
  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  adminId = admin.userId;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
  clerkId = clerk.userId;
});

test.afterAll(async ({ request }: { request: APIRequestContext }) => {
  if (storeA?.id) {
    await cleanupProducts(storeA.id, product ? [product.id] : []).catch(() => {});
    await deleteTestStore(request, adminToken, storeA.id);
  }
  if (storeB?.id) await deleteTestStore(request, adminToken, storeB.id);
});

test.describe('Transferencias — flujo completo e integridad', () => {
  let transferId: string;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    storeA = await createTestStore(request, adminToken, 'TRA');
    storeB = await createTestStore(request, adminToken, 'TRB');
    product = await seedProduct(storeA, {
      name: 'Producto E2E Transfer',
      price: 100, cost: 60, quantity: INITIAL_STOCK,
    });
  });

  test('E2E-TRA-001 (P0) crear transferencia → PENDIENTE con stock de origen reservado', async ({ request }) => {
    const res = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: QTY, unit_cost: 60 }],
        notes: 'Transferencia E2E',
      },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    transferId = json.transfer_id ?? json.id;
    expect(transferId).toBeTruthy();

    // Estado PENDIENTE
    const rows = await sb.select('transfers', `id=eq.${transferId}&select=status,origin_store_id,destination_store_id`);
    expect(rows[0].status).toBe('PENDIENTE');
    expect(rows[0].origin_store_id).toBe(storeA.id);
    expect(rows[0].destination_store_id).toBe(storeB.id);

    // El stock del origen NO cambia al crear (reserva)
    const inv = await getInventory(storeA.id, product.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK);

    // Items con mapeo a producto destino
    const items = await sb.select('transfer_items', `transfer_id=eq.${transferId}&select=product_id,destination_product_id,quantity,unit_cost,total`);
    expect(items.length).toBe(1);
    expect(items[0].product_id).toBe(product.id);
    expect(items[0].destination_product_id).toBeTruthy();
    expect(num(items[0].quantity)).toBe(QTY);
    expect(num(items[0].total)).toBe(QTY * 60);
  });

  test('E2E-TRA-002 (P0) confirmar transferencia mueve el stock origen→destino', async ({ request }) => {
    const destProductId = (await sb.select('transfer_items', `transfer_id=eq.${transferId}&select=destination_product_id`))[0].destination_product_id as string;
    const destBefore = await sb.select('products', `id=eq.${destProductId}&select=stock_current`);

    const res = await request.post(`/api/transfers/${transferId}/confirm`, {
      headers: headers(adminToken),
      data: {},
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);

    // Origen: −5
    const invA = await getInventory(storeA.id, product.id);
    expect(num(invA?.quantity)).toBe(INITIAL_STOCK - QTY);

    // Destino: producto mapeado +5
    const destAfter = await sb.select('products', `id=eq.${destProductId}&select=stock_current`);
    expect(num(destAfter[0].stock_current)).toBe(num(destBefore[0].stock_current, 0) + QTY);

    // Estado CONFIRMADA + audit fields
    const tx = await sb.select('transfers', `id=eq.${transferId}&select=status,confirmed_at,confirmed_by`);
    expect(tx[0].status).toBe('CONFIRMADA');
    expect(tx[0].confirmed_by).toBe(adminId);

    // Movimientos registrados en ambos extremos
    const outMovements = await getStockMovements(storeA.id, product.id);
    expect(outMovements.some((m) => num(m.quantity_change) === -QTY), 'debe existir movimiento −5 en origen').toBe(true);
    const inMovements = await getStockMovements(storeB.id, destProductId);
    expect(inMovements.some((m) => num(m.quantity_change) === QTY), 'debe existir movimiento +5 en destino').toBe(true);
  });

  test('E2E-TRA-003 (P0) conservación: el stock total se mantiene invariante', async () => {
    const originStock = num((await getInventory(storeA.id, product.id))?.quantity);
    const destProductId = (await sb.select('transfer_items', `transfer_id=eq.${transferId}&select=destination_product_id`))[0].destination_product_id as string;
    const destStock = num((await sb.select('products', `id=eq.${destProductId}&select=stock_current`))[0].stock_current);

    // 50 iniciales en origen + 0 del producto destino auto-creado → total constante
    expect(originStock + destStock).toBe(INITIAL_STOCK);
  });

  test('E2E-TRA-004 (P0) stock insuficiente al confirmar → error sin cambios', async ({ request }) => {
    // Transferencia por cantidad mayor al stock disponible
    const res = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 99999, unit_cost: 60 }],
        notes: 'Transferencia excesiva E2E',
      },
    });
    // La creación puede rechazarla ya (validación) o fallar al confirmar
    if (res.status() === 200) {
      const json = await res.json();
      const tid = json.transfer_id ?? json.id;
      const confirmRes = await request.post(`/api/transfers/${tid}/confirm`, {
        headers: headers(adminToken), data: {},
      });
      expect(confirmRes.status()).toBeGreaterThanOrEqual(400);
      const tx = await sb.select('transfers', `id=eq.${tid}&select=status`);
      expect(tx[0].status).not.toBe('CONFIRMADA');
    } else {
      expect(res.status()).toBeGreaterThanOrEqual(400);
    }

    // Sin cambios en el stock del origen
    const inv = await getInventory(storeA.id, product.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK - QTY);
  });

  test('E2E-TRA-005 (P0) clerk sin acceso al destino no puede confirmar → 403', async ({ request }) => {
    // Transferencia pequeña válida
    const create = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 1, unit_cost: 60 }],
        notes: 'Transfer permiso E2E',
      },
    });
    expect(create.status()).toBe(200);
    const json = await create.json();
    const tid = json.transfer_id ?? json.id;

    const confirmRes = await request.post(`/api/transfers/${tid}/confirm`, {
      headers: headers(clerkToken),
      data: {},
    });
    expect(confirmRes.status(), 'clerk sin membership en destino debe recibir 403').toBe(403);

    // La transferencia NO quedó confirmada
    const tx = await sb.select('transfers', `id=eq.${tid}&select=status`);
    expect(tx[0].status).toBe('PENDIENTE');
  });

  test('E2E-TRA-006 (P1) doble confirmación → rechazada', async ({ request }) => {
    const res = await request.post(`/api/transfers/${transferId}/confirm`, {
      headers: headers(adminToken),
      data: {},
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);

    // El stock no se movió dos veces
    const inv = await getInventory(storeA.id, product.id);
    expect(num(inv?.quantity)).toBe(INITIAL_STOCK - QTY);
  });

  // ── PILOT-009 (Línea A): puerta única server-side — cancelación, fecha
  //    operativa y contratos .strict(). El navegador ya NO llama RPC directo.
  // ─────────────────────────────────────────────────────────────────────────

  test('E2E-TRA-007 (P0) cancelar vía POST /api/transfers/[id]/cancel → CANCELADA + reservas liberadas + stock intacto', async ({ request }) => {
    // Crear una transferencia pendiente
    const create = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 2, unit_cost: 60 }],
        notes: 'Transfer cancelable E2E PILOT-009',
      },
    });
    expect(create.status(), `body: ${await create.text()}`).toBe(200);
    const tid = (await create.json()).transfer_id;

    const stockAntes = num((await getInventory(storeA.id, product.id))?.quantity);

    const cancel = await request.post(`/api/transfers/${tid}/cancel`, {
      headers: headers(adminToken),
      data: { reason: 'Cancelada por E2E PILOT-009' },
    });
    expect(cancel.status(), `body: ${await cancel.text()}`).toBe(200);

    // Estado CANCELADA y auditoría con actor real
    const t = await sb.select('transfers', `id=eq.${tid}&select=status,notes`);
    expect(t[0].status).toBe('CANCELADA');
    expect(String(t[0].notes)).toContain('Cancelada por E2E PILOT-009');
    const audit = await sb.select(
      'audit_logs',
      `action=eq.transfer_cancelled&record_id=eq.${tid}&select=user_id,action,metadata`,
    );
    expect(audit.length, 'la RPC audita transfer_cancelled con el actor de la sesión').toBeGreaterThan(0);
    expect(audit[0].user_id).toBe(adminId);

    // Reservas liberadas y stock del origen INTACTO (la cancelación no mueve stock)
    const reservas = await sb.select(
      'inventory_reservations',
      `reference_id=eq.${tid}&select=status`,
    );
    for (const r of reservas) expect(r.status).toBe('RELEASED');
    const stockDespues = num((await getInventory(storeA.id, product.id))?.quantity);
    expect(stockDespues).toBe(stockAntes);
  });

  test('E2E-TRA-008 (P0) cancelar sin membresía ACTIVA del ORIGEN → 403 y sigue PENDIENTE', async ({ request }) => {
    const create = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 1, unit_cost: 60 }],
        notes: 'Transfer permiso cancel E2E',
      },
    });
    expect(create.status()).toBe(200);
    const tid = (await create.json()).transfer_id;

    // Desactivar la membresía del clerk en el ORIGEN (el espejo canViewStore
    // ≡ has_store_access_as exige membresía ACTIVA — igual que la RPC).
    await sb.update(
      'user_store_memberships',
      `user_id=eq.${clerkId}&store_id=eq.${storeA.id}`,
      { status: 'revoked' },
    );
    try {
      const cancel = await request.post(`/api/transfers/${tid}/cancel`, {
        headers: headers(clerkToken),
        data: {},
      });
      expect(cancel.status(), 'membresía inactiva en el origen → 403').toBe(403);

      const t = await sb.select('transfers', `id=eq.${tid}&select=status`);
      expect(t[0].status).toBe('PENDIENTE');
    } finally {
      // Restaurar la membresía y limpiar la transferencia pendiente.
      await sb.update(
        'user_store_memberships',
        `user_id=eq.${clerkId}&store_id=eq.${storeA.id}`,
        { status: 'active' },
      );
      await request.post(`/api/transfers/${tid}/cancel`, { headers: headers(adminToken), data: {} });
    }
  });

  test('E2E-TRA-009 (P0) operation_date futura en crear → 422 ERR_FUTURE_OPERATION_DATE (tope HOY estricto)', async ({ request }) => {
    const manana = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const res = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 1, unit_cost: 60 }],
        operation_date: manana,
      },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(422);
    const json = await res.json();
    expect(json.code).toBe('ERR_FUTURE_OPERATION_DATE');
  });

  test('E2E-TRA-010 (P0) operation_date retroactiva > 6 meses → 422 del gate BD (ERR_BACKDATED_DOCUMENT)', async ({ request }) => {
    const hace7m = new Date(Date.now() - 7 * 30 * 24 * 60 * 60 * 1000).toISOString();
    const res = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 1, unit_cost: 60 }],
        operation_date: hace7m,
      },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(422);
    const json = await res.json();
    expect(String(json.error)).toContain('ERR_BACKDATED_DOCUMENT');
  });

  test('E2E-TRA-011 (P1) identidad forjada en el body → 400 (contrato .strict())', async ({ request }) => {
    const res = await request.post('/api/transfers', {
      headers: headers(adminToken),
      data: {
        origin_store_id: storeA.id,
        destination_store_id: storeB.id,
        items: [{ product_id: product.id, quantity: 1, unit_cost: 60 }],
        user_id: '99999999-9999-4999-8999-999999999999',
        p_user_id: '99999999-9999-4999-8999-999999999999',
      },
    });
    expect(res.status(), 'los campos de identidad ajenos al contrato → 400').toBe(400);
  });
});
