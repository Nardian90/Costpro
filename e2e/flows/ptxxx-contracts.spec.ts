/**
 * E2E — PTXXX-001: CONTRATOS HTTP POSTGREST TRAS EL SANEAMIENTO PTxxx
 * ============================================================================
 * Demuestra que las 5 funciones saneadas (26 cláusulas ERRCODE PTxxx
 * retiradas por 20261209010000/010100/010200) responden ahora con el
 * contrato estable {code: "P0001", message: "ERR_…"} — y NUNCA el colapso
 * 502 «upstream connect error … protocol error» reproducido en el
 * diagnóstico (expediente ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION §1).
 *
 *   E2E-PTX-001 (P0) RPC adjust_total_amount con clerk autenticado
 *                  (PT015 ERR_UNAUTHORIZED) → 400, no 502
 *   E2E-PTX-002 (P0) RPC adjust_total_amount con admin y motivo vacío
 *                  (PT013 ERR_REASON_REQUIRED) → 400, no 502
 *   E2E-PTX-003 (P0) PATCH transactions.total_amount directo (trigger PT008
 *                  ERR_TOTAL_AMOUNT_IMMUTABLE) → 400, no 502
 *   E2E-PTX-004 (P0) DELETE payment_transactions directo (trigger PT007
 *                  ERR_PAYMENT_DELETE_FORBIDDEN) → 400, fila intacta
 *   E2E-PTX-005 (P0) INSERT de pago CUP con tasa ≠ 1 (trigger PT003) → 400
 *                  ERR_PAYMENT_CUP_RATE_MUST_BE_1, rollback (cero fila)
 *   E2E-PTX-006 (P0) /api/pos/checkout venta CUP con componente zelle USD
 *                  (PT009 de create_sale_v2) → 400 con el código de negocio,
 *                  no 502 — recorrido completo ruta→RPC→PostgREST→consumidor
 *
 * net-zero: tienda efímera + producto + venta del run se limpian en
 * afterAll (deleteTestStore hard-delete en cascada). Los INSERT/DELETE
 * negativos son rechazados por los triggers (rollback) — cero residuo.
 * ============================================================================
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
  signIn, apiHeaders, sb, createTestStore, deleteTestStore,
  seedProduct, cleanupProducts, SUPABASE_REST_URL, SUPABASE_ANON,
} from '../fixtures/session.fixture';

let adminToken: string;
let adminId: string;
let clerkToken: string;
let clerkId: string;
let membershipCreadaPorSpec = false;
let store: { id: string; name: string; slug: string };
let product: { id: string; name: string };
let txId = '';
let paymentId = '';

const PRICE = 100;
const INITIAL_STOCK = 50;
const TOTAL = 2 * PRICE;

/** Llamada REST directa a PostgREST como usuario autenticado (como el browser). */
async function restAsUser(method: string, path: string, token: string, body?: unknown) {
  const res = await fetch(`${SUPABASE_REST_URL}/rest/v1${path}`, {
    method,
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json, text };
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
  if (membershipCreadaPorSpec && clerkId && store?.id) {
    await sb.delete('user_store_memberships', `user_id=eq.${clerkId}&store_id=eq.${store.id}`).catch(() => {});
    membershipCreadaPorSpec = false;
  }
  if (store?.id) {
    await cleanupProducts(store.id, product ? [product.id] : []).catch(() => {});
    await deleteTestStore(request, adminToken, store.id);
  }
});

test.describe('PTXXX-001 — Contratos HTTP tras saneamiento (cero 502, código ERR_* preservado)', () => {
  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    store = await createTestStore(request, adminToken, 'PX9');
    product = await seedProduct(store, {
      name: 'Producto E2E PTXXX-001',
      price: PRICE, cost: 60, quantity: INITIAL_STOCK,
    });
    // Membresía clerk en la tienda del run (rol NO admin) — igual patrón
    // que transaction-taxes.spec.ts (alternador A/B de workers).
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
    // Tasa USD de la tienda (para que el bloque de componentes de
    // create_sale_v2 resuelva v_usd_rate y alcance la rama PT009 en PTX-006).
    await sb.insert('store_exchange_rates', [{
      store_id: store.id, currency: 'USD', rate: 400, updated_by: adminId,
    }]).catch(() => {});
  });

  test('E2E-PTX-001 (P0) RPC adjust_total_amount con clerk (PT015) → 400 ERR_UNAUTHORIZED, no 502', async () => {
    const res = await restAsUser('POST', '/rpc/adjust_total_amount', clerkToken, {
      p_transaction_id: '00000000-0000-0000-0000-000000000001', // inexistente: la autorización dispara ANTES
      p_new_total: 5,
      p_reason: 'sonda-e2e-ptxxx',
    });
    expect(res.status, `body: ${res.text}`).toBe(400);
    expect(res.json.code).toBe('P0001');
    expect(res.json.message).toContain('ERR_UNAUTHORIZED');
    // Contrato ANTES del saneamiento: 502 upstream connect error (expediente §1, sonda P1).
  });

  test('E2E-PTX-002 (P0) RPC adjust_total_amount con admin y motivo vacío (PT013) → 400 ERR_REASON_REQUIRED', async () => {
    const res = await restAsUser('POST', '/rpc/adjust_total_amount', adminToken, {
      p_transaction_id: '00000000-0000-0000-0000-000000000002',
      p_new_total: 5,
      p_reason: '   ',
    });
    expect(res.status, `body: ${res.text}`).toBe(400);
    expect(res.json.code).toBe('P0001');
    expect(res.json.message).toContain('ERR_REASON_REQUIRED');
  });

  test('E2E-PTX-003 (P0) PATCH directo de transactions.total_amount (trigger PT008) → 400 ERR_TOTAL_AMOUNT_IMMUTABLE', async ({ request }: { request: APIRequestContext }) => {
    // Venta real en la tienda efímera del run.
    const payload = {
      store_id: store.id,
      seller_id: adminId,
      payment_method: 'cash',
      total_amount: TOTAL,
      subtotal: TOTAL,
      cash_amount: TOTAL,
      transfer_amount: 0,
      zelle_amount: 0,
      tax_amount: 0,
      applied_taxes: [],
      sale_currency: 'CUP',
      idempotency_key: `e2e-ptx003-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      items: [{ product_id: product.id, quantity: 2, price: PRICE, cost: 60 }],
    };
    const sale = await request.post('/api/pos/checkout', { headers: apiHeaders(adminToken), data: payload });
    expect(sale.status(), `checkout body: ${await sale.text()}`).toBe(200);
    txId = ((await sale.json()) as any).transaction_id as string;

    // Intento de mutar total_amount directamente (prohibido — trigger PT008).
    const res = await restAsUser('PATCH', `/transactions?id=eq.${txId}&select=id`, adminToken, {
      total_amount: TOTAL - 50,
    });
    expect(res.status, `body: ${res.text}`).toBe(400);
    expect(res.json.message).toContain('ERR_TOTAL_AMOUNT_IMMUTABLE');
    // La fila permanece intacta.
    const [tx] = (await sb.select('transactions', `id=eq.${txId}&select=total_amount`)) as any[];
    expect(Number(tx.total_amount)).toBe(TOTAL);
  });

  test('E2E-PTX-004 (P0) DELETE directo de payment_transactions (trigger PT007) → 400 ERR_PAYMENT_DELETE_FORBIDDEN, fila intacta', async () => {
    const [pay] = (await sb.select(
      'payment_transactions',
      `transaction_id=eq.${txId}&select=id,amount&order=id&limit=1`,
    )) as any[];
    expect(pay).toBeTruthy();
    paymentId = String(pay.id);

    const res = await restAsUser('DELETE', `/payment_transactions?id=eq.${paymentId}&select=id`, adminToken);
    expect(res.status, `body: ${res.text}`).toBe(400);
    expect(res.json.message).toContain('ERR_PAYMENT_DELETE_FORBIDDEN');
    // La fila sigue presente (borrado físico prohibido por diseño).
    const [still] = (await sb.select('payment_transactions', `id=eq.${paymentId}&select=id`)) as any[];
    expect(still).toBeTruthy();
  });

  test('E2E-PTX-005 (P0) INSERT de pago CUP con tasa ≠ 1 (trigger PT003) → 400 ERR_PAYMENT_CUP_RATE_MUST_BE_1, rollback total', async () => {
    // NOTA FORENSE (hallazgo D1 del expediente): la rama PT001
    // (ERR_PAYMENT_EXCEEDS_TOTAL) del trigger es código muerto en INSERT:
    // NEW.amount_cup es una columna GENERADA y lee NULL dentro de triggers
    // BEFORE (comportamiento documentado de PostgreSQL, verificado con
    // experimento controlado en la BD aislada). Ese defecto latente es
    // PREEXISTENTE (anterior a esta misión) y queda documentado como riesgo
    // residual — NO se corrige aquí (cambiaría reglas de negocio fuera de
    // alcance). Este test usa la rama PT003 (columnas regulares — opera
    // realmente) para probar el contrato HTTP del trigger saneado.
    const rows = (await sb.select('payment_transactions', `transaction_id=eq.${txId}&select=id`)) as any[];
    const antes = rows.length;

    const res = await restAsUser('POST', '/payment_transactions?select=id', adminToken, {
      store_id: store.id,
      ref_type: 'sale',
      ref_id: txId,
      transaction_id: txId,
      amount: 10,
      // amount_cup es columna GENERADA (amount × tasa): se omite — insertarla
      // directamente es un error 42601 independiente del trigger.
      payment_method: 'cash',
      currency: 'CUP',
      exchange_rate: 2, // CUP exige tasa 1 → PT003
      payment_date: new Date().toISOString(),
      paid_by: adminId,
      idempotency_key: `e2e-ptx005-${Date.now()}`,
    });
    expect(res.status, `body: ${res.text}`).toBe(400);
    expect(res.json.message).toContain('ERR_PAYMENT_CUP_RATE_MUST_BE_1');
    // Cero fila nueva (rollback del INSERT rechazado).
    const despues = (await sb.select('payment_transactions', `transaction_id=eq.${txId}&select=id`)) as any[];
    expect(despues.length).toBe(antes);
  });

  test('E2E-PTX-006 (P0) /api/pos/checkout venta CUP con componente zelle USD (PT009) → 400 con ERR_ZELLE_REQUIRES_RATE, no 502', async ({ request }: { request: APIRequestContext }) => {
    // Recorrido COMPLETO: cliente → ruta servidora → RPC → PostgREST → HTTP.
    const payload = {
      store_id: store.id,
      seller_id: adminId,
      // Identidad del pagador (revalidación server-side FASE 2: toda venta con
      // canal transferencia exige nombre + CI + teléfono ANTES del RPC — sin
      // estos campos la ruta responde 422 sin llegar a la rama saneada).
      customer_name: 'Pagador E2E PTXXX',
      customer_ci: '98765432109',
      customer_phone: '+5350000001',
      payment_method: 'zelle',
      total_amount: PRICE,
      subtotal: PRICE,
      cash_amount: 0,
      transfer_amount: 0,
      // 0.25 USD × tasa 400 = 100 CUP = total → el chequeo de sobrepago
      // (ERR_OVERPAYMENT_UNREGISTERED_CHANGE, línea previa del RPC) PASA y el
      // flujo alcanza la rama PT009 del bloque zelle/moneda.
      zelle_amount: 0.25,
      tax_amount: 0,
      applied_taxes: [],
      // Venta en CUP + componente zelle USD → rama PT009 saneada del bloque
      // zelle/moneda de create_sale_v2 (p_sale_currency = 'CUP' → rechazo).
      // (El vector PT004 — moneda no CUP inválida — corta antes con
      // ERR_EXCHANGE_RATE_UNAVAILABLE P0001: la resolución de tasa de la
      // venta busca la moneda de venta y una moneda desconocida no existe en
      // ninguna fuente.)
      sale_currency: 'CUP',
      payment_components: [{ method: 'zelle', currency: 'USD', amount: 0.25, reference: 'E2E-PTX-006' }],
      idempotency_key: `e2e-ptx006-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      items: [{ product_id: product.id, quantity: 1, price: PRICE, cost: 60 }],
    };
    const res = await request.post('/api/pos/checkout', { headers: apiHeaders(adminToken), data: payload });
    const body = await res.text();
    // ANTES: 502 colapsado (sin código de negocio). DESPUÉS: 400 con el código.
    expect(res.status(), `body: ${body}`).toBe(400);
    expect(body).toContain('ERR_ZELLE_REQUIRES_RATE');
    // La venta NO se persistió (rollback transaccional completo).
    const ventas = (await sb.select(
      'transactions',
      `idempotency_key=like.e2e-ptx006-*&select=id`,
    )) as any[];
    expect(ventas.length).toBe(0);
  });
});
