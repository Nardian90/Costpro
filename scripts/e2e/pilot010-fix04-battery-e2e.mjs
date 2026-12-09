#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Batería E2E de CERTIFICACIÓN
 * FUNCIONAL de la Línea A: FIX-04 transaccional en register_reception,
 * contra la BD E2E aislada (CostproE2E) con la app corriendo APUNTANDO a
 * esa BD (verificar .env → lguovmvrozxgssupkwpf).
 * ============================================================================
 * Matriz obligatoria del encargo:
 *  · A1 Operación exitosa: recepción con update_price=true → recepción +
 *    precios JUNTOS, auditoría por producto + metadata price_updated_products,
 *    actor = sesión autenticada (vía puerta online /api/inventory/receptions).
 *  · A2 update_price=false/ausente → precios intactos, recepción normal.
 *  · A3 Atomicidad/rollback: fallo DESPUÉS de procesar la actualización de
 *    precios (item posterior inválido) → CERO efectos parciales (recepción,
 *    precios, auditorías, movimientos, kardex, WAC) — estado == baseline.
 *  · A4 Aislamiento multitienda: product_id ajeno, tienda ajena, usuario sin
 *    membresía; guard de tienda del UPDATE de precios.
 *  · A5 Integridad: productos nuevos + existentes en la misma recepción,
 *    recorrido offline (/api/sync/batch) con el flag update_price, contratos
 *    ERR_* preservados y classify_reception_import_rows sigue siendo solo
 *    lectura.
 *
 * Uso (con el servidor corriendo contra la BD aislada):
 *   node scripts/e2e/pilot010-fix04-battery-e2e.mjs
 * Evidencia: scripts/e2e/pilot010-fix04-battery-evidence.json
 * Limpieza: net-zero — TODO lo sembrado se elimina.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { join } from 'node:path';
const { assertIsolatedDb } = await import(join(import.meta.dirname, '..', '..', 'e2e', 'fixtures', 'assert-isolated-db.cjs'));

// ─── Entorno y guard de aislamiento ─────────────────────────────────────────
const ROOT = process.cwd();
const envText = readFileSync(`${ROOT}/.env`, 'utf8');
const env = Object.fromEntries(
  envText.split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }),
);
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const DB_URL = env.E2E_SUPABASE_DB_URL;
const BASE = 'http://localhost:3000';
if (!SUPA || !SVC || !ANON || !DB_URL) {
  console.error('FATAL: faltan credenciales del entorno'); process.exit(1);
}
await assertIsolatedDb({ env });
if (!SUPA.includes('lguovmvrozxgssupkwpf')) {
  console.error('FATAL: el .env NO apunta a la BD aislada — abortando (guard de aislamiento).');
  process.exit(2);
}

const RUNID = Date.now().toString(36).toUpperCase();
const H_SVC = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };
const evidence = { runid: RUNID, startedAt: new Date().toISOString(), steps: [], cleanup: [] };
let failures = 0;
const log = (s, ok, extra) => {
  evidence.steps.push({ s, ok, ...extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${s}${extra ? ' ' + JSON.stringify(extra) : ''}`);
  if (!ok) failures++;
};

const restOne = async (method, path, body, prefer) => {
  const headers = { ...H_SVC };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${SUPA}/rest/v1${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let d = null; try { d = JSON.parse(t); } catch {}
  return { status: r.status, ok: r.ok, data: d };
};

/** Llamada a la API del app con el JWT de un usuario. */
async function api(jwt, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let d = null; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d };
}

async function login(email, password) {
  const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json();
  return d?.access_token ?? null;
}

// Conexión SQL por el POOLER (patrón canónico del repo) + centinela.
const DB_PASS = decodeURIComponent(DB_URL.match(/:\/\/[^:]+:([^@]+)@/)[1]);
const POOLER = {
  host: 'aws-0-us-east-1.pooler.supabase.com',
  port: 6543,
  database: 'postgres',
  user: 'postgres.lguovmvrozxgssupkwpf',
  password: DB_PASS,
  ssl: { rejectUnauthorized: false },
};
{
  const r = await fetch(`${SUPA}/rest/v1/rpc/e2e_is_isolated_db`, {
    method: 'POST', headers: H_SVC, body: '{}',
  });
  if ((await r.text()).trim() !== 'true') {
    console.error('FATAL: centinela de BD aislada != true — abortando.'); process.exit(3);
  }
}
const sql = new Client(POOLER);
const q = async (text, params) => (await sql.query(text, params)).rows;
const num = (v) => (v == null ? null : Number(v));

// Fecha operativa válida (ayer Habana — política temporal: sin futuro).
const TODAY = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);

// ═══ Batería ═══
async function main() {
  await sql.connect();
  const S = {}; // ids sembrados

  try {
    // ═══ 0. Siembra: 3 usuarios, 2 tiendas, 4 productos ═══
    const mkUser = async (tag) => {
      const email = `p10-fix04-${tag}-${RUNID.toLowerCase()}@costpro.test`;
      const pass = `P10Fix04-${RUNID}!${tag}`;
      const au = await fetch(`${SUPA}/auth/v1/admin/users`, {
        method: 'POST', headers: H_SVC,
        body: JSON.stringify({ email, password: pass, email_confirm: true }),
      });
      const userId = (await au.json())?.id;
      return { email, pass, userId };
    };
    const userA = await mkUser('a');
    const userB = await mkUser('b');
    const userC = await mkUser('c');
    const userD = await mkUser('d'); // clerk de A: miembro con rol SIN permiso de creación
    log('siembra · usuarios A (encargado A), B (encargado B), C (sin membresía), D (clerk A)',
      !!userA.userId && !!userB.userId && !!userC.userId && !!userD.userId);

    const mkStore = async (tag) => {
      const r = await restOne('POST', '/stores?select=id,name', {
        name: `E2E P10 FIX04 ${tag} ${RUNID}`, is_active: true,
      }, 'return=representation');
      return r.data?.[0];
    };
    const storeA = await mkStore('A');
    const storeB = await mkStore('B');
    S.storeA = storeA?.id; S.storeB = storeB?.id;
    log('siembra · tiendas A y B creadas', !!S.storeA && !!S.storeB, { storeA: S.storeA, storeB: S.storeB });

    // TENANT dedicado del run (patrón oficial provisionRunEnv paso 3: el
    // trigger on_auth_user_created está roto por tenants_owner_id_fkey — el
    // tenant se crea EXPLÍCITAMENTE cuando el profile ya existe).
    const tenantIns = await restOne('POST', '/tenants?select=id', [{
      name: `E2E P10 TENANT ${RUNID}`, owner_id: userA.userId, plan: 'enterprise',
      subscription_status: 'trial',
      trial_ends_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      is_active: true,
    }], 'return=representation');
    S.tenantId = tenantIns.data?.[0]?.id;
    log('siembra · tenant dedicado del run', !!S.tenantId, { tenant: S.tenantId });
    // Las tiendas del run se adscriben al tenant (new_product/classify lo
    // requieren: ERR_STORE_NOT_FOUND sin él).
    await restOne('PATCH', `/stores?id=eq.${S.storeA}`, { tenant_id: S.tenantId });
    await restOne('PATCH', `/stores?id=eq.${S.storeB}`, { tenant_id: S.tenantId });

    // Membresías: A→encargado(A), B→encargado(B), D→clerk(A); C sin membresía.
    for (const [u, st, role] of [
      [userA, S.storeA, 'encargado'],
      [userB, S.storeB, 'encargado'],
      [userD, S.storeA, 'clerk'],
    ]) {
      await restOne('POST', '/user_store_memberships?select=id', {
        user_id: u.userId, store_id: st, role, status: 'active',
      }, 'return=representation');
    }
    await restOne('PATCH', `/profiles?id=eq.${userA.userId}`, {
      role: 'encargado', is_active: true, full_name: `E2E P10 A ${RUNID}`, active_store_id: S.storeA, tenant_id: S.tenantId,
    });
    await restOne('PATCH', `/profiles?id=eq.${userB.userId}`, {
      role: 'encargado', is_active: true, full_name: `E2E P10 B ${RUNID}`, active_store_id: S.storeB, tenant_id: S.tenantId,
    });
    await restOne('PATCH', `/profiles?id=eq.${userC.userId}`, {
      role: 'usuario', is_active: true, full_name: `E2E P10 C ${RUNID}`,
    });
    await restOne('PATCH', `/profiles?id=eq.${userD.userId}`, {
      role: 'clerk', is_active: true, full_name: `E2E P10 D ${RUNID}`, active_store_id: S.storeA, tenant_id: S.tenantId,
    });
    log('siembra · membresías, perfiles y tenant listos', true);

    const mkProduct = async (st, tag, price) => {
      const r = await restOne('POST', '/products?select=id,sku,price', {
        name: `Producto P10 ${tag} ${RUNID}`, sku: `E2E-P10-${tag}-${RUNID}`,
        store_id: st, tenant_id: S.tenantId, unit_of_measure: 'unidad', is_active: true, status: 'ACTIVE',
        stock_current: 0, price, cost_price: 10, price_currency: 'CUP',
        has_movements: false, is_complete: true,
      }, 'return=representation');
      return r.data?.[0];
    };
    const prodA1 = await mkProduct(S.storeA, 'A1', 100); // FIX-04 objetivo
    const prodA2 = await mkProduct(S.storeA, 'A2', 200); // sin update_price
    const prodA3 = await mkProduct(S.storeA, 'A3', 50);  // offline
    const prodB1 = await mkProduct(S.storeB, 'B1', 100); // ajena
    S.prodA1 = prodA1?.id; S.prodA2 = prodA2?.id; S.prodA3 = prodA3?.id; S.prodB1 = prodB1?.id;
    S.skuA1 = prodA1?.sku; S.skuA2 = prodA2?.sku; S.skuA3 = prodA3?.sku; S.skuB1 = prodB1?.sku;
    log('siembra · productos A1(100) A2(200) A3(50) en A y B1(100) en B',
      !!S.prodA1 && !!S.prodA2 && !!S.prodA3 && !!S.prodB1);

    const jwtA = await login(userA.email, userA.pass);
    const jwtB = await login(userB.email, userB.pass);
    const jwtC = await login(userC.email, userC.pass);
    const jwtD = await login(userD.email, userD.pass);
    log('login · JWT de A, B, C y D', !!jwtA && !!jwtB && !!jwtC && !!jwtD);

    const doorItem = (productId, qty, cost, extra = {}) => ({
      product_id: productId,
      quantity: qty,
      unit_cost: cost,
      moneda_recepcion: 'CUP',
      tasa_cambio_recepcion: 1,
      ...extra,
    });
    const door = (jwt, storeId, supplier, invoice, items) =>
      api(jwt, 'POST', '/api/inventory/receptions', {
        // store_id raíz: exigido por withStoreAccess (mismo convenio que el
        // hook migrado y el SyncEngine — la ruta lo strippa vía Zod no-strict).
        store_id: storeId,
        p_store_id: storeId,
        p_supplier: supplier,
        p_reception_date: `${TODAY}T10:00:00.000Z`,
        p_invoice_number: invoice,
        p_items: items,
      });

    // ═══ A1 — Operación exitosa (vía puerta online) ═══
    const a1 = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A1-${RUNID}`, [
      doorItem(S.prodA1, 5, 20, { sale_price: 150, update_price: true }),
      doorItem(S.prodA2, 3, 10, { sale_price: 999, update_price: false }),
    ]);
    S.receiptA1 = a1.data?.id;
    log('A1.1 · puerta online 201 con {id}', a1.status === 201 && !!S.receiptA1,
      { status: a1.status, id: S.receiptA1 });

    const a1Receipt = await q(
      `SELECT status, total_cost, user_id, supplier FROM receipts WHERE id = $1`, [S.receiptA1]);
    log('A1.2 · recepción registrada (active, total 130, actor = sesión A)',
      a1Receipt.length === 1 && a1Receipt[0].status === 'active'
        && Math.abs(num(a1Receipt[0].total_cost) - 130) < 0.01
        && a1Receipt[0].user_id === userA.userId,
      { fila: a1Receipt[0] });

    const a1Items = await q(
      `SELECT count(*)::int AS n FROM receipt_items WHERE receipt_id = $1`, [S.receiptA1]);
    log('A1.3 · 2 líneas de recepción', a1Items[0].n === 2, { lineas: a1Items[0].n });

    const a1Prices = await q(
      `SELECT id, price, stock_current FROM products WHERE id IN ($1,$2)`, [S.prodA1, S.prodA2]);
    const pA1 = a1Prices.find((r) => r.id === S.prodA1);
    const pA2 = a1Prices.find((r) => r.id === S.prodA2);
    log('A1.4 · precio A1 actualizado 100→150 y A2 INTACTO 200 (flag false)',
      num(pA1.price) === 150 && num(pA2.price) === 200,
      { precioA1: num(pA1.price), precioA2: num(pA2.price) });

    log('A1.5 · inventario aplicado (A1=5, A2=3)',
      num(pA1.stock_current) === 5 && num(pA2.stock_current) === 3,
      { stockA1: num(pA1.stock_current), stockA2: num(pA2.stock_current) });

    const a1Audit = await q(
      `SELECT user_id, metadata FROM audit_logs
        WHERE action = 'RECEPTION_FIX04_PRICE_UPDATED' AND record_id = $1 AND store_id = $2`,
      [S.prodA1, S.storeA]);
    const a1AuditOk = a1Audit.length === 1
      && a1Audit[0].user_id === userA.userId
      && num(a1Audit[0].metadata?.old_price) === 100
      && num(a1Audit[0].metadata?.new_price) === 150
      && a1Audit[0].metadata?.receipt_id === S.receiptA1;
    log('A1.6 · auditoría individual RECEPTION_FIX04_PRICE_UPDATED (1 fila, old/new, receipt_id, actor=A)',
      a1AuditOk, { filas: a1Audit.length, meta: a1Audit[0]?.metadata });

    const a1Reg = await q(
      `SELECT user_id, metadata FROM audit_logs
        WHERE action = 'REGISTER_RECEPTION' AND record_id = $1`, [S.receiptA1]);
    const metaPU = a1Reg[0]?.metadata?.price_updated_products;
    const metaUpdates = a1Reg[0]?.metadata?.price_updates;
    log('A1.7 · metadata REGISTER_RECEPTION: price_updated_products=[skuA1] + price_updates (1)',
      a1Reg.length === 1 && Array.isArray(metaPU) && metaPU.length === 1 && metaPU[0] === S.skuA1
        && Array.isArray(metaUpdates) && metaUpdates.length === 1
        && metaUpdates[0]?.sku === S.skuA1 && num(metaUpdates[0]?.old_price) === 100,
      { price_updated_products: metaPU, price_updates: metaUpdates });

    log('A1.8 · actor de REGISTER_RECEPTION = sesión A', a1Reg[0]?.user_id === userA.userId);

    // ═══ A2 — update_price=false / ausente ═══
    const a2 = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A2-${RUNID}`, [
      doorItem(S.prodA2, 2, 10, { sale_price: 777, update_price: false }),
    ]);
    const a2b = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A2B-${RUNID}`, [
      doorItem(S.prodA1, 1, 20, { sale_price: 888 }), // sin update_price (compatibilidad)
    ]);
    const a2Prices = await q(
      `SELECT id, price FROM products WHERE id IN ($1,$2)`, [S.prodA1, S.prodA2]);
    const a2pA1 = a2Prices.find((r) => r.id === S.prodA1);
    const a2pA2 = a2Prices.find((r) => r.id === S.prodA2);
    log('A2.1 · dos recepciones con flag false/ausente registradas (201)',
      a2.status === 201 && a2b.status === 201, { a2: a2.status, a2b: a2b.status });
    log('A2.2 · precios INTACTOS (A1=150, A2=200) — sale_price ignorado sin flag',
      num(a2pA1.price) === 150 && num(a2pA2.price) === 200,
      { precioA1: num(a2pA1.price), precioA2: num(a2pA2.price) });

    // ═══ A3 — Atomicidad y rollback ═══
    const baseline = await q(`
      SELECT
        (SELECT count(*) FROM receipts WHERE store_id = $1)::int AS receipts,
        (SELECT count(*) FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE store_id = $1))::int AS items,
        (SELECT count(*) FROM audit_logs WHERE store_id = $1)::int AS audits,
        (SELECT count(*) FROM stock_movements WHERE store_id = $1)::int AS movements,
        (SELECT count(*) FROM kardex_entries WHERE store_id = $1)::int AS kardex,
        (SELECT count(*) FROM wac_change_log WHERE store_id = $1)::int AS wac,
        (SELECT price FROM products WHERE id = $2)::numeric AS price_a1,
        (SELECT stock_current FROM products WHERE id = $2)::numeric AS stock_a1`,
      [S.storeA, S.prodA1]);

    // Fallo controlado DESPUÉS de que el item 1 (con update_price) ya se
    // procesó: item 2 referencia un producto de OTRA tienda →
    // ERR_PRODUCT_NOT_IN_STORE dispara el rollback de TODA la transacción.
    const a3 = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A3-${RUNID}`, [
      doorItem(S.prodA1, 1, 20, { sale_price: 777.77, update_price: true }),
      doorItem(S.prodB1, 1, 10),
    ]);
    log('A3.1 · recepción con item inválido tras el update de precio → rechazada (500 ERR_PRODUCT_NOT_IN_STORE)',
      a3.status === 500 && String(a3.data?.message ?? '').includes('ERR_PRODUCT_NOT_IN_STORE'),
      { status: a3.status, msg: String(a3.data?.message ?? '').slice(0, 90) });

    const after = await q(`
      SELECT
        (SELECT count(*) FROM receipts WHERE store_id = $1)::int AS receipts,
        (SELECT count(*) FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE store_id = $1))::int AS items,
        (SELECT count(*) FROM audit_logs WHERE store_id = $1)::int AS audits,
        (SELECT count(*) FROM stock_movements WHERE store_id = $1)::int AS movements,
        (SELECT count(*) FROM kardex_entries WHERE store_id = $1)::int AS kardex,
        (SELECT count(*) FROM wac_change_log WHERE store_id = $1)::int AS wac,
        (SELECT price FROM products WHERE id = $2)::numeric AS price_a1,
        (SELECT stock_current FROM products WHERE id = $2)::numeric AS stock_a1`,
      [S.storeA, S.prodA1]);

    const b = baseline[0]; const a = after[0];
    log('A3.2 · CERO recepción parcial (mismo #receipts)', b.receipts === a.receipts,
      { antes: b.receipts, despues: a.receipts });
    log('A3.3 · CERO líneas parciales (mismo #receipt_items)', b.items === a.items,
      { antes: b.items, despues: a.items });
    log('A3.4 · precio A1 SIN actualización parcial (150, no 777.77)',
      num(b.price_a1) === 150 && num(a.price_a1) === 150, { antes: num(b.price_a1), despues: num(a.price_a1) });
    log('A3.5 · inventario SIN movimiento parcial (stock A1 idéntico)',
      num(b.stock_a1) === num(a.stock_a1), { antes: num(b.stock_a1), despues: num(a.stock_a1) });
    log('A3.6 · CERO auditorías parciales (mismo #audit_logs del store)',
      b.audits === a.audits, { antes: b.audits, despues: a.audits });
    log('A3.7 · CERO movimientos/kardex/WAC parciales',
      b.movements === a.movements && b.kardex === a.kardex && b.wac === a.wac,
      { mvts: [b.movements, a.movements], kardex: [b.kardex, a.kardex], wac: [b.wac, a.wac] });

    // ═══ A4 — Aislamiento multitienda ═══
    // 4.1: producto ajeno (de B) en recepción de A → ERR_PRODUCT_NOT_IN_STORE
    const a4cross = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A4C-${RUNID}`, [
      doorItem(S.prodB1, 1, 10),
    ]);
    log('A4.1 · product_id de tienda ajena → ERR_PRODUCT_NOT_IN_STORE (500)',
      a4cross.status === 500 && String(a4cross.data?.message ?? '').includes('ERR_PRODUCT_NOT_IN_STORE'),
      { status: a4cross.status });

    // 4.2: intento de actualizar precio de producto ajeno vía update_price
    const a4sneaky = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A4S-${RUNID}`, [
      doorItem(S.prodB1, 1, 10, { sale_price: 555, update_price: true }),
    ]);
    const b1After = await q(`SELECT price, stock_current FROM products WHERE id = $1`, [S.prodB1]);
    log('A4.2 · update_price sobre producto ajeno → rechazado y precio B1 INTACTO (100)',
      a4sneaky.status === 500 && num(b1After[0].price) === 100 && num(b1After[0].stock_current) === 0,
      { status: a4sneaky.status, precioB1: num(b1After[0].price) });

    // 4.3: encargado de B intenta crear recepción en la tienda A → 403
    //    (withStoreAccess: no es miembro de A — capa más externa)
    const a4storeB = await door(jwtB, S.storeA, 'Proveedor FIX04', `FAC-P10-A4B-${RUNID}`, [
      doorItem(S.prodA1, 1, 10),
    ]);
    log('A4.3 · encargado de B NO crea recepciones en A (403 de withStoreAccess)',
      a4storeB.status === 403, { status: a4storeB.status, code: a4storeB.data?.code });

    // 4.3b: clerk de A (miembro activo, rol SIN permiso de creación) →
    //    pasa withStoreAccess pero el gate CP-BRA-R06 de la ruta lo rechaza
    //    con ERR_FORBIDDEN_ROLE (espejo del gate BD de la RPC).
    const a4clerk = await door(jwtD, S.storeA, 'Proveedor FIX04', `FAC-P10-A4D-${RUNID}`, [
      doorItem(S.prodA1, 1, 10),
    ]);
    log('A4.3b · clerk de A (miembro, rol sin permiso) → 403 ERR_FORBIDDEN_ROLE del gate de creación',
      a4clerk.status === 403 && a4clerk.data?.code === 'ERR_FORBIDDEN_ROLE',
      { status: a4clerk.status, code: a4clerk.data?.code });

    // 4.4: usuario sin membresía → 403
    const a4noMember = await door(jwtC, S.storeA, 'Proveedor FIX04', `FAC-P10-A4N-${RUNID}`, [
      doorItem(S.prodA1, 1, 10),
    ]);
    log('A4.4 · usuario SIN membresía rechazado (403)', a4noMember.status === 403,
      { status: a4noMember.status, code: a4noMember.data?.code });

    // 4.5: control positivo — B actualiza el precio de SU producto en SU tienda
    const a4pos = await door(jwtB, S.storeB, 'Proveedor FIX04', `FAC-P10-A4P-${RUNID}`, [
      doorItem(S.prodB1, 2, 10, { sale_price: 180, update_price: true }),
    ]);
    const b1Final = await q(`SELECT price, stock_current FROM products WHERE id = $1`, [S.prodB1]);
    log('A4.5 · control positivo: B actualiza SU producto en SU tienda (100→180, stock 2)',
      a4pos.status === 201 && num(b1Final[0].price) === 180 && num(b1Final[0].stock_current) === 2,
      { status: a4pos.status, precioB1: num(b1Final[0].price) });

    // ═══ A5 — Integridad de la operación ═══
    // 5.1: nueva + existente en la MISMA recepción (alta transaccional + FIX-04)
    S.newSku = `E2E-P10-NEW-${RUNID}`;
    const a5 = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A5-${RUNID}`, [
      {
        product_id: null,
        new_product: { sku: S.newSku, name: `Producto Nuevo P10 ${RUNID}`, cost_price: 5, price: 25, unit_of_measure: 'unidad' },
        quantity: 4, unit_cost: 5, moneda_recepcion: 'CUP', tasa_cambio_recepcion: 1,
      },
      doorItem(S.prodA2, 2, 11, { sale_price: 210, update_price: true }),
    ]);
    S.receiptA5 = a5.data?.id;
    const a5New = await q(`SELECT id, price, stock_current FROM products WHERE store_id = $1 AND sku = $2`, [S.storeA, S.newSku]);
    S.prodNew = a5New[0]?.id;
    const a5P2 = await q(`SELECT price, stock_current FROM products WHERE id = $1`, [S.prodA2]);
    const a5Lines = await q(`SELECT count(*)::int AS n FROM receipt_items WHERE receipt_id = $1`, [S.receiptA5]);
    log('A5.1 · recepción mixta (nuevo + existente) 201 con 2 líneas',
      a5.status === 201 && a5Lines[0].n === 2, { status: a5.status, lineas: a5Lines[0].n });
    log('A5.2 · producto nuevo creado con su precio (25) y stock 4',
      a5New.length === 1 && num(a5New[0].price) === 25 && num(a5New[0].stock_current) === 4,
      { precio: num(a5New[0]?.price), stock: num(a5New[0]?.stock_current) });
    log('A5.3 · existente actualizado en la misma transacción (A2: 200→210, stock 3+2+2=7)',
      num(a5P2[0].price) === 210 && num(a5P2[0].stock_current) === 7,
      { precio: num(a5P2[0].price), stock: num(a5P2[0].stock_current) });

    // 5.4: recorrido OFFLINE — /api/sync/batch con flag update_price verbatim
    const offlineKey = randomUUID();
    const syncBody = {
      clientInfo: { userId: userA.userId, deviceId: `p10-${RUNID}` },
      operations: [{
        idempotencyKey: offlineKey,
        operationType: 'CREATE',
        entity: 'reception',
        createdAt: new Date().toISOString(),
        clientClock: Date.now(),
        status: 'pending',
        payload: {
          p_store_id: S.storeA,
          p_supplier: 'Proveedor FIX04 Offline',
          p_reception_date: `${TODAY}T11:00:00.000Z`,
          p_invoice_number: `FAC-P10-A5OFF-${RUNID}`,
          p_items: [doorItem(S.prodA3, 7, 5, { sale_price: 60, update_price: true })],
        },
      }],
    };
    const a5off = await api(jwtA, 'POST', '/api/sync/batch', syncBody);
    const a5offRes = a5off.data?.results?.[0];
    const a3Prod = await q(`SELECT price, stock_current FROM products WHERE id = $1`, [S.prodA3]);
    const offAudit = await q(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'RECEPTION_FIX04_PRICE_UPDATED' AND record_id = $1`,
      [S.prodA3]);
    log('A5.4 · cola offline /api/sync/batch → ok con serverId (flag fluye verbatim)',
      a5off.status === 200 && a5offRes?.status === 'ok' && !!a5offRes?.serverId,
      { status: a5off.status, op: a5offRes?.status, serverId: a5offRes?.serverId });
    log('A5.5 · offline aplicó precio A3 50→60 y stock 7, con auditoría FIX-04',
      num(a3Prod[0].price) === 60 && num(a3Prod[0].stock_current) === 7 && offAudit[0].n === 1,
      { precio: num(a3Prod[0].price), stock: num(a3Prod[0].stock_current), auditorias: offAudit[0].n });

    // 5.6: contrato ERR_* — factura duplicada (dedup)
    const a5dup = await door(jwtA, S.storeA, 'Proveedor FIX04', `FAC-P10-A1-${RUNID}`, [
      doorItem(S.prodA1, 1, 20),
    ]);
    log('A5.6 · ERR_INVOICE_DUPLICATE preservado (500 + código en mensaje)',
      a5dup.status === 500 && String(a5dup.data?.message ?? '').includes('ERR_INVOICE_DUPLICATE'),
      { status: a5dup.status, msg: String(a5dup.data?.message ?? '').slice(0, 70) });

    // 5.7: classify_reception_import_rows sigue siendo SOLO LECTURA
    const prodsBefore = await q(`SELECT count(*)::int AS n FROM products WHERE store_id = $1`, [S.storeA]);
    const classify = await fetch(`${SUPA}/rest/v1/rpc/classify_reception_import_rows`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${jwtA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_store_id: S.storeA,
        p_rows: [{ sku: `E2E-P10-CLASIFY-${RUNID}`, name: 'Clasificar P10', quantity: 1, unit_cost: 1, unit_of_measure: 'unidad' }],
        p_user_id: userA.userId,
      }),
    });
    const classifyBody = await classify.json().catch(() => null);
    const prodsAfter = await q(`SELECT count(*)::int AS n FROM products WHERE store_id = $1`, [S.storeA]);
    log('A5.7 · classify_reception_import_rows responde y NO escribe (STABLE, solo lectura)',
      classify.status === 200 && classifyBody != null && prodsAfter[0].n === prodsBefore[0].n,
      { status: classify.status, tipo: Array.isArray(classifyBody) ? 'array' : typeof classifyBody,
        productos: [prodsBefore[0].n, prodsAfter[0].n] });

    // 5.8: idempotencia del replay offline (misma llave → ok idempotente, sin duplicar)
    const replay = await api(jwtA, 'POST', '/api/sync/batch', syncBody);
    const replayRes = replay.data?.results?.[0];
    const a3Prod2 = await q(`SELECT price, stock_current FROM products WHERE id = $1`, [S.prodA3]);
    log('A5.8 · replay offline con misma idempotencyKey NO duplica efectos (stock sigue 7)',
      replay.status === 200 && replayRes?.status === 'ok' && num(a3Prod2[0].stock_current) === 7,
      { op: replayRes?.status, idempotent: replayRes?.idempotentOutcome ?? null, stock: num(a3Prod2[0].stock_current) });

    log('LÍNEA A — síntesis: recepción+precios atómicos, rollback limpio, aislamiento y offline verificados', failures === 0);
  } finally {
    // ═══ Limpieza net-zero (patrón probado recepciones-gateway-isolation) ═══
    const uuidOk = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
    const stores = [S.storeA, S.storeB].filter(uuidOk);
    try {
      for (const st of stores) {
        await fetch(`${SUPA}/rest/v1/audit_logs?store_id=eq.${st}`, { method: 'DELETE', headers: H_SVC });
      }
      const receipts = (await q(`SELECT id FROM receipts WHERE store_id = ANY($1::uuid[])`, [stores])).map((r) => r.id);
      for (const rc of receipts) {
        await fetch(`${SUPA}/rest/v1/audit_logs?record_id=eq.${rc}`, { method: 'DELETE', headers: H_SVC });
      }
      // sync_log del run
      if (stores.length) {
        const list = stores.join("','");
        await sql.query(
          `DELETE FROM sync_log WHERE store_id IN ('${list}');` +
          `ALTER TABLE public.fin_movements DISABLE TRIGGER fin_trg_movements_immutable;` +
          `ALTER TABLE public.fin_entries DISABLE TRIGGER fin_trg_entries_immutable;` +
          `DELETE FROM fin_movements WHERE entry_id IN (SELECT id FROM fin_entries WHERE store_id IN ('${list}'));` +
          `DELETE FROM fin_entries WHERE store_id IN ('${list}');` +
          `ALTER TABLE public.fin_movements ENABLE ALWAYS TRIGGER fin_trg_movements_immutable;` +
          `ALTER TABLE public.fin_entries ENABLE ALWAYS TRIGGER fin_trg_entries_immutable;` +
          `SELECT set_config('app.restore_mode', 'true', false);` +
          `DELETE FROM receipt_tasa_audit WHERE receipt_item_id IN (SELECT ri.id FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id WHERE r.store_id IN ('${list}'));` +
          `DELETE FROM fin_posting_errors WHERE store_id IN ('${list}');` +
          `DELETE FROM stock_movements WHERE store_id IN ('${list}');` +
          `DELETE FROM kardex_entries WHERE store_id IN ('${list}');` +
          `DELETE FROM inventory WHERE store_id IN ('${list}');` +
          `DELETE FROM wac_change_log WHERE store_id IN ('${list}');` +
          `DELETE FROM business_events WHERE (payload->>'store_id') IN ('${list}');` +
          `DELETE FROM audit_logs WHERE store_id IN ('${list}');` +
          `DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE store_id IN ('${list}'));` +
          `DELETE FROM receipts WHERE store_id IN ('${list}');` +
          `DELETE FROM master_change_log WHERE origin_store_id IN ('${list}');` +
          `DELETE FROM master_products WHERE sku LIKE 'E2E-P10-%${RUNID}';` +
          `DELETE FROM products WHERE store_id IN ('${list}');` +
          `DELETE FROM user_store_memberships WHERE store_id IN ('${list}');` +
          `DELETE FROM audit_logs WHERE store_id IN ('${list}');` +
          `UPDATE profiles SET role = 'usuario', active_store_id = NULL WHERE active_store_id IN ('${list}');` +
          `ALTER TABLE public.stores DISABLE TRIGGER trigger_audit_store_changes;` +
          `DELETE FROM stores WHERE id IN ('${list}');` +
          `ALTER TABLE public.stores ENABLE TRIGGER trigger_audit_store_changes;` +
          `SELECT set_config('app.restore_mode', 'false', false);`);
      }
      // Tenant del run: primero desvincular perfiles (FK profiles.tenant_id),
      // luego borrar el tenant ANTES de borrar el auth user dueño (FK owner_id).
      if (S.tenantId) {
        await q(`UPDATE profiles SET tenant_id = NULL WHERE tenant_id = $1`, [S.tenantId]);
        await q(`DELETE FROM tenants WHERE id = $1`, [S.tenantId]);
      }
      const runEmails = ['a', 'b', 'c', 'd'].map((t) => `p10-fix04-${t}-${RUNID.toLowerCase()}@costpro.test`);
      const users = (await q(`SELECT id FROM profiles WHERE email = ANY($1::text[])`, [runEmails])).map((r) => r.id);
      for (const uid of users) {
        await fetch(`${SUPA}/rest/v1/audit_logs?or=(user_id.eq.${uid},record_id.eq.${uid})`, { method: 'DELETE', headers: H_SVC });
        await sql.query(
          `ALTER TABLE public.profiles DISABLE TRIGGER prevent_hard_delete_profile;` +
          `DELETE FROM profiles WHERE id = '${uid}';` +
          `ALTER TABLE public.profiles ENABLE TRIGGER prevent_hard_delete_profile;`);
        await fetch(`${SUPA}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: H_SVC });
      }
      const residualStores = (await q(`SELECT count(*)::int AS n FROM stores WHERE name LIKE 'E2E P10 FIX04%'`))[0].n;
      const residualUsers = (await q(`SELECT count(*)::int AS n FROM profiles WHERE email = ANY($1::text[])`, [runEmails]))[0].n;
      const residualProducts = (await q(`SELECT count(*)::int AS n FROM products WHERE sku LIKE 'E2E-P10-%${RUNID}'`))[0].n;
      const residualTenants = S.tenantId
        ? (await q(`SELECT count(*)::int AS n FROM tenants WHERE id = $1`, [S.tenantId]))[0].n : 0;
      evidence.cleanup.push({ residualStores, residualUsers, residualProducts, residualTenants });
      console.log(`CLEANUP — residuo del run: stores=${residualStores} users=${residualUsers} products=${residualProducts} tenants=${residualTenants}`);
    } catch (e) {
      evidence.cleanup.push({ error: String(e.message).slice(0, 200) });
      console.error('CLEANUP — error:', e.message);
    } finally {
      await sql.end().catch(() => {});
    }
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.failures = failures;
  writeFileSync(`${ROOT}/scripts/e2e/pilot010-fix04-battery-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\n═══ RESULTADO: ${failures === 0 ? 'TODOS LOS PASOS PASS' : failures + ' FALLOS'} (${evidence.steps.length} pasos) ═══`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
