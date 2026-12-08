/**
 * E2E — PILOT-009 LÍNEA C: PUERTA DE CORRECCIÓN TRIBUTARIA (POS post-venta)
 * ============================================================================
 * PATCH /api/transactions/[id]/taxes — la única escritura POS post-venta
 * residual, retirada del navegador (TransactionDetailsModal). Requiere run
 * AISLADO (E2E_ISOLATION=1 con run-env provisionado).
 *
 *   E2E-TAX-001 (P0) ajuste autorizado → impuesto recalculado server-side +
 *                  total canónico + auditoría UPDATE_TRANSACTION_TAXES con actor
 *   E2E-TAX-002 (P0) clerk (sin rol de gestión en la tienda) → 403
 *   E2E-TAX-003 (P0) impuesto de OTRA tienda (catálogo invisible) → 400
 *   E2E-TAX-004 (P0) invariante PT002: total < pagos registrados → 422
 *   E2E-TAX-005 (P0) venta anulada (voided) → 422 ERR_TRANSACTION_STATE
 *   E2E-TAX-006 (P1) motivo vacío → 400 · identidad/importes forjados → 400
 *   E2E-TAX-007 (P1) id de impuesto no-UUID → 400
 *
 * net-zero: tienda efímera + producto + impuesto + ventas del run se limpian
 * en afterAll (deleteTestStore hace hard-delete en cascada).
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
  signIn, apiHeaders, sb, createTestStore, deleteTestStore,
  seedProduct, cleanupProducts, num,
} from '../fixtures/session.fixture';

let adminToken: string;
let adminId: string;
let clerkToken: string;
let clerkId: string;
let membershipCreadaPorSpec = false;
let store: { id: string; name: string; slug: string };
let storeB: { id: string; name: string; slug: string };
let product: { id: string; name: string };
let taxId = '';
let foreignTaxId = '';

const PRICE = 100;
const INITIAL_STOCK = 50;

function headers(token: string) { return apiHeaders(token); }

async function crearVenta(request: APIRequestContext, overrides: Record<string, unknown> = {}): Promise<string> {
  const payload = {
    store_id: store.id,
    seller_id: adminId,
    payment_method: 'cash',
    total_amount: 2 * PRICE,
    subtotal: 2 * PRICE,
    cash_amount: 2 * PRICE,
    transfer_amount: 0,
    zelle_amount: 0,
    tax_amount: 0,
    applied_taxes: [],
    sale_currency: 'CUP',
    idempotency_key: `e2e-p009-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    items: [{ product_id: product.id, quantity: 2, price: PRICE, cost: 60 }],
    ...overrides,
  };
  const res = await request.post('/api/pos/checkout', { headers: headers(adminToken), data: payload });
  expect(res.status(), `checkout body: ${await res.text()}`).toBe(200);
  const json = await res.json();
  return json.transaction_id as string;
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
  // Limpieza de la membresía clerk SOLO si este spec la creó (net-zero y sin
  // tocar la membresía del piloto A que provisiona el run-env).
  if (membershipCreadaPorSpec && clerkId && store?.id) {
    await sb.delete('user_store_memberships', `user_id=eq.${clerkId}&store_id=eq.${store.id}`).catch(() => {});
    membershipCreadaPorSpec = false;
  }
  if (store?.id) {
    await cleanupProducts(store.id, product ? [product.id] : []).catch(() => {});
    if (taxId) await sb.delete('tax_configurations', `id=eq.${taxId}`).catch(() => {});
    if (foreignTaxId) await sb.delete('tax_configurations', `id=eq.${foreignTaxId}`).catch(() => {});
    await deleteTestStore(request, adminToken, store.id);
  }
  if (storeB?.id) await deleteTestStore(request, adminToken, storeB.id);
});

test.describe('PILOT-009 — Corrección tributaria por la puerta server-side', () => {
  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    store = await createTestStore(request, adminToken, 'TX9');
    storeB = await createTestStore(request, adminToken, 'TX9B');
    product = await seedProduct(store, {
      name: 'Producto E2E TAX PILOT-009',
      price: PRICE, cost: 60, quantity: INITIAL_STOCK,
    });
    // Impuesto por-tienda activo (visible SOLO para la tienda del run).
    const [tax] = (await sb.insert('tax_configurations', [{
      name: 'IT E2E 10%', type: 'percentage', value: 10, min_exempt: 0,
      is_active: true, store_id: store.id,
    }])) as any[];
    taxId = String(tax.id);

    // FIX CI (hallazgo sesión 2): el run-env provisiona la membresía clerk
    // SOLO en el piloto A (run-env.ts paso 5), pero el alternador A/B de
    // createTestStore es POR WORKER — con varios workers (CI) TX9 puede caer
    // en el piloto B, donde el clerk NO es miembro: RLS oculta la venta y
    // TAX-002 recibe 404 ERR_TRANSACTION_NOT_FOUND en lugar del 403 POR ROL
    // que el test debe demostrar. Se GARANTIZA la membresía clerk (rol NO de
    // gestión) en la tienda del run, SOLO si falta (si TX9 cayó en el piloto
    // A la membresía ya existe y no se toca). La limpieza en afterAll solo
    // ocurre si este spec la insertó.
    const existing = (await sb.select(
      'user_store_memberships',
      `user_id=eq.${clerkId}&store_id=eq.${store.id}&select=id`,
    )) as any[];
    if (!existing.length) {
      await sb.insert('user_store_memberships', [{
        user_id: clerkId, store_id: store.id, role: 'clerk', status: 'active',
      }]);
      membershipCreadaPorSpec = true;
    }
  });

  test('E2E-TAX-001 (P0) ajuste autorizado → recálculo server-side + auditoría con actor real', async ({ request }: { request: APIRequestContext }) => {
    const txId = await crearVenta(request);

    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: [taxId], reason: 'Corrección tributaria E2E PILOT-009' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);

    // Recálculo canónico: base = 200 − 0; impuesto 10% = 20; total = 220.
    const tx = await sb.select('transactions', `id=eq.${txId}&select=tax_amount,total_amount,applied_taxes`);
    expect(num(tx[0].tax_amount)).toBe(20);
    expect(num(tx[0].total_amount)).toBe(220);
    const applied = tx[0].applied_taxes as any[];
    expect(applied.length).toBe(1);
    expect(applied[0].id).toBe(taxId);
    expect(applied[0].name).toBe('IT E2E 10%'); // reconstruido desde el catálogo

    // Auditoría completa con actor real y motivo.
    const audit = await sb.select(
      'audit_logs',
      `action=eq.UPDATE_TRANSACTION_TAXES&record_id=eq.${txId}&select=user_id,metadata`,
    );
    expect(audit.length, 'la RPC audita el ajuste con actor real').toBeGreaterThan(0);
    expect(audit[0].user_id).toBe(adminId);
    const meta = audit[0].metadata as any;
    expect(meta.reason).toBe('Corrección tributaria E2E PILOT-009');
  });

  test('E2E-TAX-002 (P0) clerk sin rol de gestión en la tienda → 403', async ({ request }: { request: APIRequestContext }) => {
    const txId = await crearVenta(request);
    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(clerkToken),
      data: { appliedTaxIds: [taxId], reason: 'Intento de clerk' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('ERR_UNAUTHORIZED');
    // La venta no cambió.
    const tx = await sb.select('transactions', `id=eq.${txId}&select=tax_amount`);
    expect(num(tx[0].tax_amount)).toBe(0);
  });

  test('E2E-TAX-003 (P0) impuesto de OTRA tienda (catálogo invisible) → 400 ERR_APPLIED_TAX_INVALID', async ({ request }: { request: APIRequestContext }) => {
    // Impuesto ligado a la tienda B del run (REAL, satisface el FK) — invisible
    // para una venta de la tienda A.
    const [ftax] = (await sb.insert('tax_configurations', [{
      name: 'Impuesto Tienda B E2E', type: 'percentage', value: 50, min_exempt: 0,
      is_active: true, store_id: storeB.id,
    }])) as any[];
    foreignTaxId = String(ftax.id);

    const txId = await crearVenta(request);
    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: [foreignTaxId], reason: 'Impuesto ajeno' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('ERR_APPLIED_TAX_INVALID');
  });

  test('E2E-TAX-004 (P0) invariante PT002: quitar impuestos dejaría total < pagos → 422', async ({ request }: { request: APIRequestContext }) => {
    // Venta CON impuesto incluido (applied_taxes proposal que la RPC valida y
    // reconstruye canónicamente) y pagada en efectivo por el total.
    const txId = await crearVenta(request, {
      tax_amount: 20,
      total_amount: 2 * PRICE + 20,
      cash_amount: 2 * PRICE + 20,
      applied_taxes: [{ id: taxId }],
    });

    // Quitar todos los impuestos → nuevo total 200 < pagado 220 → PT002.
    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: [], reason: 'Quitar impuestos pagados' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(422);
    const json = await res.json();
    expect(json.error).toBe('ERR_TOTAL_BELOW_PAYMENTS');
    // El total no cambió.
    const tx = await sb.select('transactions', `id=eq.${txId}&select=total_amount`);
    expect(num(tx[0].total_amount)).toBe(2 * PRICE + 20);
  });

  test('E2E-TAX-005 (P0) venta anulada → 422 ERR_TRANSACTION_STATE', async ({ request }: { request: APIRequestContext }) => {
    const txId = await crearVenta(request);
    await sb.update('transactions', `id=eq.${txId}`, { status: 'voided' });

    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: [taxId], reason: 'Sobre venta anulada' },
    });
    expect(res.status(), `body: ${await res.text()}`).toBe(422);
    const json = await res.json();
    expect(json.error).toBe('ERR_TRANSACTION_STATE');
  });

  test('E2E-TAX-006 (P1) motivo vacío → 400; identidad/importes forjados → 400', async ({ request }: { request: APIRequestContext }) => {
    const txId = await crearVenta(request);

    const sinMotivo = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: [taxId], reason: '   ' },
    });
    expect(sinMotivo.status()).toBe(400);

    const forjado = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: {
        appliedTaxIds: [taxId],
        reason: 'x',
        user_id: '99999999-9999-4999-8999-999999999999',
        store_id: 'otra-tienda',
        total_amount: 1,
        tax_amount: 0,
      },
    });
    expect(forjado.status(), 'el contrato .strict() rechaza identidad/importes del body').toBe(400);
  });

  test('E2E-TAX-007 (P1) id de impuesto no-UUID → 400', async ({ request }: { request: APIRequestContext }) => {
    const txId = await crearVenta(request);
    const res = await request.patch(`/api/transactions/${txId}/taxes`, {
      headers: headers(adminToken),
      data: { appliedTaxIds: ['no-es-un-uuid'], reason: 'x' },
    });
    expect(res.status()).toBe(400);
  });
});
