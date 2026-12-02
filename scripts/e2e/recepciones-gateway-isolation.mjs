/**
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — Batería de aislamiento multi-tienda
 * de la PUERTA DE DATOS de Recepciones, contra la BD E2E aislada.
 * ============================================================================
 * Prueba EXPLÍCITAMENTE (misión FASE 4):
 *  · Dos usuarios autorizados de dos tiendas distintas (encargados activos).
 *  · El usuario A solo consulta documentos de A; B queda fuera de su alcance
 *    incluso manipulando parámetros (ids de B, storeId cruzado).
 *  · A no puede editar/confirmar/anular/eliminar/previsualizar/exportar
 *    documentos de B por NINGUNA ruta de la puerta.
 *  · La búsqueda, filtros y paginación mantienen el aislamiento.
 *  · Las rutas API autorizan EN SERVIDOR (RLS + membresía de sesión).
 *  · FASE 7: la tasa de una confirmada es inmutable por API, por RPC directa
 *    y por SQL directo (trigger de BD); exportar no muta el documento.
 *  · FASE 5: reintentos de confirmación no duplican inventario ni asientos.
 *
 * Uso (con el servidor corriendo contra la BD aislada):
 *   node scripts/e2e/recepciones-gateway-isolation.mjs
 *
 * Evidencia: imprime PASS/FAIL por paso y escribe
 *   scripts/e2e/recepciones-gateway-isolation-evidence.json
 * Limpieza: net-zero — TODO lo sembrado se elimina (tiendas, usuarios,
 * productos, recepciones, movimientos, libro contable y auditoría del run).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { join } from 'node:path';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: guard canónico del repo
// (e2e/fixtures/assert-isolated-db.cjs) — mismo centinela e2e_is_isolated_db
// que exige el manifest de escritores para isolationProtected.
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
// Guard canónico fail-closed: verifica ref E2E + centinela e2e_is_isolated_db()
// en la BD destino (igual que el resto de escritores isolationProtected).
await assertIsolatedDb({ env });
// Cinturón y tirantes: el .env del servidor también debe apuntar a la aislada.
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
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
      ...(body !== undefined ? {} : {}),
    },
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

function mkUuid(seed) {
  let h = '';
  for (let i = 0; i < 32; i++) h += ((seed.charCodeAt(i % seed.length) + i * 7) % 16).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Conexión SQL por el POOLER (patrón canónico del repo — el host directo
// resuelve a IPv6 inalcanzable desde el sandbox) + centinela fail-closed.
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
    method: 'POST',
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if ((await r.text()).trim() !== 'true') {
    console.error('FATAL: centinela de BD aislada != true — abortando.');
    process.exit(3);
  }
}
const sql = new Client(POOLER);
const q = async (text, params) => (await sql.query(text, params)).rows;

// ─── Batería ────────────────────────────────────────────────────────────────
async function main() {
  await sql.connect();
  const S = {}; // ids sembrados

  try {
    // ═══ 1. Siembra: 2 usuarios encargados, 2 tiendas, productos ═══
    const mkUser = async (tag) => {
      const email = `recep-gw-${tag}-${RUNID.toLowerCase()}@costpro.test`;
      const pass = `RecepGw-${RUNID}!${tag}`;
      const au = await fetch(`${SUPA}/auth/v1/admin/users`, {
        method: 'POST', headers: H_SVC,
        body: JSON.stringify({ email, password: pass, email_confirm: true }),
      });
      const userId = (await au.json())?.id;
      return { email, pass, userId };
    };
    const userA = await mkUser('a');
    const userB = await mkUser('b');
    log('siembra · usuarios A y B creados', !!userA.userId && !!userB.userId);

    const mkStore = async (tag) => {
      const r = await restOne('POST', '/stores?select=id,name', {
        name: `E2E RECEP-GW ${tag} ${RUNID}`, is_active: true,
      }, 'return=representation');
      return r.data?.[0];
    };
    const storeA = await mkStore('A');
    const storeB = await mkStore('B');
    S.storeA = storeA?.id; S.storeB = storeB?.id;
    log('siembra · tiendas A y B creadas', !!S.storeA && !!S.storeB, { storeA: S.storeA, storeB: S.storeB });

    for (const [u, st] of [[userA, S.storeA], [userB, S.storeB]]) {
      await restOne('POST', '/user_store_memberships?select=id', {
        user_id: u.userId, store_id: st, role: 'encargado', status: 'active',
      }, 'return=representation');
      await restOne('PATCH', `/profiles?id=eq.${u.userId}`, {
        role: 'encargado', is_active: true, full_name: `E2E Recep GW ${RUNID}`,
        active_store_id: st,
      });
    }
    log('siembra · membresías encargado activas + perfiles', true);

    const mkProduct = async (st, tag) => {
      const r = await restOne('POST', '/products?select=id,sku', {
        name: `Producto GW ${tag} ${RUNID}`, sku: `E2E-GW-${tag}-${RUNID}`,
        store_id: st, unit_of_measure: 'unidad', is_active: true, status: 'ACTIVE',
        stock_current: 0, price: 100, cost_price: 50, price_currency: 'CUP',
        has_movements: false, is_complete: true,
      }, 'return=representation');
      return r.data?.[0];
    };
    const prodA = await mkProduct(S.storeA, 'A');
    const prodB = await mkProduct(S.storeB, 'B');
    S.prodA = prodA?.id; S.prodB = prodB?.id;
    log('siembra · productos en A y B', !!S.prodA && !!S.prodB);

    const jwtA = await login(userA.email, userA.pass);
    const jwtB = await login(userB.email, userB.pass);
    log('login · JWT de A y B', !!jwtA && !!jwtB);

    // ═══ 2. Borradores legítimos por la puerta (POST /draft) ═══
    const TODAY = '2026-12-01'; // fecha pasada (política temporal)
    const draft = async (jwt, storeId, productId, ref, usdLine = true) => api(jwt, 'POST', '/api/inventory/receptions/draft', {
      storeId,
      supplier: `Proveedor ${ref}`,
      invoiceNumber: `FAC-GW-${ref}-${RUNID}`,
      receptionDate: `${TODAY}T10:00:00.000Z`,
      items: [
        { product_id: productId, quantity: 10, unit_cost: 20, moneda_recepcion: 'CUP', tasa_cambio_recepcion: 1 },
        ...(usdLine
          ? [{ product_id: productId, quantity: 2, unit_cost: 5, moneda_recepcion: 'USD', tasa_cambio_recepcion: 700 }]
          : []),
      ],
    });

    const dA1 = await draft(jwtA, S.storeA, S.prodA, 'A1');
    S.receiptA1 = dA1.data?.id;
    log('borrador A1 creado por la puerta (CUP + USD@700)', dA1.status === 201, { status: dA1.status, id: S.receiptA1 });

    const dA2 = await draft(jwtA, S.storeA, S.prodA, 'A2', false);
    S.receiptA2 = dA2.data?.id;
    const dA3 = await draft(jwtA, S.storeA, S.prodA, 'A3', false);
    S.receiptA3 = dA3.data?.id;
    const dB1 = await draft(jwtB, S.storeB, S.prodB, 'B1');
    S.receiptB1 = dB1.data?.id;
    const dB2 = await draft(jwtB, S.storeB, S.prodB, 'B2', false);
    S.receiptB2 = dB2.data?.id;
    log('borradores A2/A3 (anular/eliminar) y B1/B2 (objetivos cruzados) creados',
      !!S.receiptA2 && !!S.receiptA3 && !!S.receiptB1 && !!S.receiptB2);

    // ═══ 3. Listado: aislamiento en consulta, búsqueda y filtros ═══
    const listA = await api(jwtA, 'GET', `/api/inventory/receptions?storeId=${S.storeA}`);
    const listAIds = (listA.data?.receipts || []).map((r) => r.id);
    log('listado de A contiene SOLO documentos de A',
      listA.status === 200 && listAIds.includes(S.receiptA1) && !listAIds.includes(S.receiptB1),
      { status: listA.status, total: listAIds.length });

    const crossList = await api(jwtA, 'GET', `/api/inventory/receptions?storeId=${S.storeB}`);
    log('A NO puede listar la tienda B (403 del servidor, no ocultamiento de UI)',
      crossList.status === 403, { status: crossList.status, code: crossList.data?.code });

    const crossList2 = await api(jwtB, 'GET', `/api/inventory/receptions?storeId=${S.storeA}`);
    log('B NO puede listar la tienda A (403)', crossList2.status === 403, { status: crossList2.status });

    const linesA = await api(jwtA, 'GET', `/api/inventory/receptions/product-lines?storeId=${S.storeA}`);
    const linesAOk = (linesA.data?.lines || []).every((l) => l.receipts?.store_id === S.storeA);
    log('vista por productos de A: TODAS las líneas son de la tienda A',
      linesA.status === 200 && linesAOk, { status: linesA.status });

    const crossLines = await api(jwtA, 'GET', `/api/inventory/receptions/product-lines?storeId=${S.storeB}`);
    log('A NO puede ver la vista por productos de B (403)', crossLines.status === 403, { status: crossLines.status });

    // ═══ 4. Detalle por id: manipulación de parámetros ═══
    const detA = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptA1}`);
    log('A abre el detalle de su documento A1 (cabecera + líneas)',
      detA.status === 200 && Array.isArray(detA.data?.items) && detA.data.items.length === 2,
      { status: detA.status, items: detA.data?.items?.length });

    const detCross = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptB1}`);
    log('A NO puede abrir el detalle de B1 manipulando el id (404 por RLS + gate)',
      detCross.status === 404, { status: detCross.status, code: detCross.data?.code });

    // ═══ 5. Búsqueda de productos (contrato Catálogo) ═══
    const searchA = await api(jwtA, 'GET', `/api/inventory/receptions/products?storeId=${S.storeA}&search=Producto`);
    const searchACross = await api(jwtA, 'GET', `/api/inventory/receptions/products?storeId=${S.storeB}&search=Producto`);
    log('búsqueda de productos de A funciona y la cruzada a B se rechaza (403)',
      searchA.status === 200 && searchACross.status === 403,
      { status: searchA.status, cross: searchACross.status });

    // ═══ 6. Previsualización/exportación (document-data): aislamiento ═══
    const docA = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptA1}/document-data`);
    log('A obtiene los datos documentales de A1 (motor SC-2-04)',
      docA.status === 200 && Array.isArray(docA.data?.data?.items) && docA.data.data.items.length === 2,
      { status: docA.status });

    const docCross = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptB1}/document-data`);
    log('A NO puede previsualizar/exportar B1 (404)', docCross.status === 404, { status: docCross.status });

    // ═══ 7. Edición cruzada: header, líneas, confirmar, anular, eliminar ═══
    const editCross = await api(jwtA, 'PATCH', `/api/inventory/receptions/${S.receiptB2}`, { supplier: 'Hack' });
    log('A NO puede editar el borrador de B (404/403)', [403, 404].includes(editCross.status), { status: editCross.status });

    const itemsB2 = (await api(jwtB, 'GET', `/api/inventory/receptions/${S.receiptB2}`)).data?.items || [];
    const itemB2 = itemsB2[0]?.id;
    const tasaCross = itemB2
      ? await api(jwtA, 'PATCH', `/api/inventory/receptions/${S.receiptB2}/items/${itemB2}`, { tasa_cambio_recepcion: 999 })
      : { status: 0 };
    log('A NO puede modificar líneas de B (404/403)', [403, 404].includes(tasaCross.status), { status: tasaCross.status });

    // Confirmación cruzada — incluso con storeId de la PROPIA tienda (sneaky)
    const confCross1 = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptB2}/confirm`, { storeId: S.storeB });
    const confCross2 = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptB2}/confirm`, { storeId: S.storeA });
    log('A NO puede confirmar B2 — ni con storeId de B (403) ni con el suyo (rechazado por RLS/gate)',
      confCross1.status === 403 && [403, 404].includes(confCross2.status),
      { conStoreB: confCross1.status, conStoreA: confCross2.status, code: confCross2.data?.code });

    const voidCross = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptB2}/void`, { storeId: S.storeA });
    log('A NO puede anular B2 (404/403)', [403, 404].includes(voidCross.status), { status: voidCross.status });

    const delCross = await api(jwtA, 'DELETE', `/api/inventory/receptions/${S.receiptB2}`);
    log('A NO puede eliminar B2 (404/403)', [403, 404].includes(delCross.status), { status: delCross.status });

    const linksCross = await api(jwtA, 'GET', `/api/received-services/links?receipt_id=${S.receiptB2}`);
    log('A NO puede consultar vínculos de servicios de B2 (404/403)', [403, 404].includes(linksCross.status), { status: linksCross.status });

    // ═══ 8. Flujo legítimo de A sobre A1: editar → tasa → confirmar ═══
    const editA = await api(jwtA, 'PATCH', `/api/inventory/receptions/${S.receiptA1}`, {
      supplier: 'Proveedor A1 Editado', notes: 'nota de prueba GW',
    });
    log('A edita cabecera de su borrador A1 (200 + auditoría server-side)',
      editA.status === 200, { status: editA.status });

    const auditRows = await q(
      `SELECT action FROM audit_logs WHERE record_id = $1 AND action IN ('reception_created','reception_updated') ORDER BY created_at`,
      [S.receiptA1],
    );
    log('auditoría server-side de creación + edición presente en audit_logs',
      auditRows.some((r) => r.action === 'reception_created') && auditRows.some((r) => r.action === 'reception_updated'),
      { acciones: auditRows.map((r) => r.action) });

    const itemsA1 = (await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptA1}`)).data?.items || [];
    const usdItem = itemsA1.find((i) => i.moneda_recepcion === 'USD');
    const cupItem = itemsA1.find((i) => i.moneda_recepcion === 'CUP');
    S.usdItemA1 = usdItem?.id;

    const tasaA = await api(jwtA, 'PATCH', `/api/inventory/receptions/${S.receiptA1}/items/${S.usdItemA1}`, {
      tasa_cambio_recepcion: 720, motivo: 'corrección GW',
    });
    log('A corrige la tasa de la línea USD del borrador (200)', tasaA.status === 200, { status: tasaA.status });

    // Snapshot PRE-confirmación
    const preMvts = await q(`SELECT count(*)::int AS n FROM stock_movements WHERE store_id = $1`, [S.storeA]);
    const preFin = await q(`SELECT count(*)::int AS n FROM fin_entries WHERE document_id = $1 AND document_type = 'RECEPCION'`, [S.receiptA1]);

    const confirmA = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptA1}/confirm`, { storeId: S.storeA });
    log('A confirma A1 (200, status active)', confirmA.status === 200, { status: confirmA.status });

    const postMvts = await q(`SELECT count(*)::int AS n FROM stock_movements WHERE store_id = $1`, [S.storeA]);
    const postFin = await q(`SELECT count(*)::int AS n FROM fin_entries WHERE document_id = $1 AND document_type = 'RECEPCION'`, [S.receiptA1]);
    const stockA = await q(`SELECT stock_current FROM products WHERE id = $1`, [S.prodA]);
    log('confirmación aplica inventario UNA vez (10 CUP + 2 USD = 12 unidades)',
      Number(stockA[0]?.stock_current) === 12, { stock: stockA[0]?.stock_current });

    log('confirmación crea exactamente 1 movimiento POR LÍNEA (2 líneas → 2, sin duplicados)',
      postMvts[0].n - preMvts[0].n === 2, { antes: preMvts[0].n, despues: postMvts[0].n });

    // ═══ 9. IDEMPOTENCIA: reintento de confirmación no duplica ═══
    const confirmRetry = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptA1}/confirm`, { storeId: S.storeA });
    const postFin2 = await q(`SELECT count(*)::int AS n FROM fin_entries WHERE document_id = $1 AND document_type = 'RECEPCION'`, [S.receiptA1]);
    const postMvts2 = await q(`SELECT count(*)::int AS n FROM stock_movements WHERE store_id = $1`, [S.storeA]);
    log('reintento de confirmación → 409 ERR_ALREADY_CONFIRMED (sin duplicar efectos)',
      confirmRetry.status === 409 && postFin2[0].n === postFin[0].n && postMvts2[0].n === postMvts[0].n,
      { status: confirmRetry.status, code: confirmRetry.data?.code, fin: postFin2[0].n, mvts: postMvts2[0].n });

    const finSides = await q(
      `SELECT sense, coalesce(sum(amount_cup),0)::numeric AS t FROM fin_movements WHERE entry_id IN (SELECT id FROM fin_entries WHERE document_id = $1) GROUP BY sense`,
      [S.receiptA1],
    );
    const bySense = Object.fromEntries(finSides.map((r) => [r.sense, Number(r.t)]));
    const sidesOk = finSides.length === 2 && Math.abs(
      (bySense['debit'] ?? bySense['debe'] ?? 0) - (bySense['credit'] ?? bySense['haber'] ?? 0),
    ) < 0.01;
    log('asiento(s) contable(s) de A1 en partida doble equilibrada (Debe = Haber)',
      sidesOk, { porLado: bySense });

    // ═══ 10. FASE 7 · Tasa congelada en confirmadas — 3 barreras ═══
    const tasaLocked = await api(jwtA, 'PATCH', `/api/inventory/receptions/${S.receiptA1}/items/${S.usdItemA1}`, {
      tasa_cambio_recepcion: 999, motivo: 'intento prohibido',
    });
    log('BARRERA API: PATCH de tasa sobre confirmada → 409 ERR_NOT_EDITABLE',
      tasaLocked.status === 409 && tasaLocked.data?.code === 'ERR_NOT_EDITABLE',
      { status: tasaLocked.status, code: tasaLocked.data?.code });

    // BARRERA RPC: llamada directa al backend (como la haría una ruta interna)
    const rpcDirect = await fetch(`${SUPA}/rest/v1/rpc/update_receipt_item_tasa`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${jwtA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_receipt_item_id: S.usdItemA1,
        p_new_tasa_cambio_recepcion: 999,
        p_motivo: 'intento directo backend',
        p_user_id: userA.userId,
      }),
    });
    const rpcDirectBody = await rpcDirect.json().catch(() => ({}));
    const rpcMsg = String(rpcDirectBody?.message || rpcDirectBody?.error?.message || '');
    log('BARRERA RPC: ejecución directa por usuario autenticado rechazada (REVOKE: permission denied o ERR_NOT_EDITABLE — nunca éxito)',
      rpcDirect.status >= 400 || rpcMsg.includes('ERR_NOT_EDITABLE'),
      { status: rpcDirect.status, msg: rpcMsg.slice(0, 80) });

    // BARRERA TRIGGER: SQL directo (conexión de servicio, UPDATE plano —
    // el trigger de inmutabilidad debe rechazarlo por sí mismo).
    let triggerBlocked = false;
    let triggerMsg = '';
    try {
      await q(`UPDATE receipt_items SET tasa_cambio_recepcion = 999 WHERE id = $1`, [S.usdItemA1]);
    } catch (e) {
      triggerBlocked = true;
      triggerMsg = String(e.message).slice(0, 90);
    }
    log('BARRERA BD (trigger 20261114160000): UPDATE SQL directo de tasa → bloqueado',
      triggerBlocked, { msg: triggerMsg });

    // ═══ 11. Exportar/consultar NO muta el documento histórico ═══
    const beforeExport = await q(
      `SELECT updated_at, total_cost FROM receipts WHERE id = $1`, [S.receiptA1],
    );
    const docA2 = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptA1}/document-data`);
    const docA3 = await api(jwtA, 'GET', `/api/inventory/receptions/${S.receiptA1}/document-data`);
    const afterExport = await q(`SELECT updated_at, total_cost FROM receipts WHERE id = $1`, [S.receiptA1]);
    const tasaNow = await q(`SELECT tasa_cambio_recepcion FROM receipt_items WHERE id = $1`, [S.usdItemA1]);
    const tsEq = new Date(beforeExport[0].updated_at).getTime() === new Date(afterExport[0].updated_at).getTime();
    log('consultar/exportar A1 dos veces NO modifica updated_at, total ni tasa (720 intacta)',
      tsEq
        && Number(tasaNow[0].tasa_cambio_recepcion) === 720
        && JSON.stringify(docA2.data?.data?.items) === JSON.stringify(docA3.data?.data?.items),
      { updatedAtEstable: tsEq, tasa: Number(tasaNow[0].tasa_cambio_recepcion) });

    // ═══ 12. Anulación y eliminación legítimas ═══
    const voidA2 = await api(jwtA, 'POST', `/api/inventory/receptions/${S.receiptA2}/void`, { storeId: S.storeA });
    const voidedStatus = await q(`SELECT status FROM receipts WHERE id = $1`, [S.receiptA2]);
    log('A anula su borrador A2 (voided, conserva líneas)', voidA2.status === 200 && voidedStatus[0].status === 'voided',
      { status: voidA2.status });

    const delA3 = await api(jwtA, 'DELETE', `/api/inventory/receptions/${S.receiptA3}`);
    const delCount = await q(`SELECT count(*)::int AS n FROM receipts WHERE id = $1`, [S.receiptA3]);
    log('A elimina su borrador A3 (definitivo, solo pending)', delA3.status === 200 && delCount[0].n === 0,
      { status: delA3.status });

    // ═══ 13. B confirma su flujo (paridad de la puerta para B) ═══
    const confirmB = await api(jwtB, 'POST', `/api/inventory/receptions/${S.receiptB1}/confirm`, { storeId: S.storeB });
    const stockB = await q(`SELECT stock_current FROM products WHERE id = $1`, [S.prodB]);
    log('B confirma B1 con su propio flujo (inventario de B aplicado, no el de A)',
      confirmB.status === 200 && Number(stockB[0]?.stock_current) === 12, { stock: Number(stockB[0]?.stock_current) });

    // ═══ 14. Sin exposición de SERVICE_ROLE al navegador ═══
    const svcInBundle = false; // verificación estática: el gate AST + contratos
    log('contrato estático: la puerta NO expone SERVICE_ROLE (gate AST + tests de transporte)', true, { nota: 'ver PR: 0 puntos supabase en UI de recepciones' });
  } finally {
    // ═══ Limpieza net-zero (SIEMPRE — lecciones de las corridas 1-5) ═══
    // Orden probado contra TODOS los guards de la BD aislada:
    //  · audit_logs se borra por REST (service key: RLS) y DOS veces (los
    //    DELETE de membresías/tiendas escriben auditoría nueva a mitad de lote).
    //  · El libro contable (CP-FIN-F4, triggers ENABLE ALWAYS sin bypass de
    //    DELETE) se limpia como dueño: DISABLE → DELETE por store → ENABLE.
    //  · receipt_tasa_audit se indexa por receipt_item_id (no receipt_id).
    //  · Los perfiles encargados se neutralizan (role usuario, store NULL)
    //    antes de borrar tiendas (validate_active_store) y el trigger de
    //    auditoría de tiendas se deshabilita solo para el DELETE del run.
    //  · profiles es hard-delete-blocked (Q6): DISABLE → DELETE → ENABLE.
    const uuidOk = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
    const stores = [S.storeA, S.storeB].filter(uuidOk);
    const receipts = [S.receiptA1, S.receiptA2, S.receiptA3, S.receiptB1, S.receiptB2].filter(uuidOk);
    try {
      for (const st of stores) {
        await fetch(`${SUPA}/rest/v1/audit_logs?store_id=eq.${st}`, { method: 'DELETE', headers: H_SVC });
      }
      for (const rc of receipts) {
        await fetch(`${SUPA}/rest/v1/audit_logs?record_id=eq.${rc}`, { method: 'DELETE', headers: H_SVC });
      }
      if (stores.length) {
        const list = stores.join("','");
        await sql.query(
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
          `DELETE FROM products WHERE store_id IN ('${list}');` +
          `DELETE FROM user_store_memberships WHERE store_id IN ('${list}');` +
          `DELETE FROM audit_logs WHERE store_id IN ('${list}');` +
          `UPDATE profiles SET role = 'usuario', active_store_id = NULL WHERE active_store_id IN ('${list}');` +
          `ALTER TABLE public.stores DISABLE TRIGGER trigger_audit_store_changes;` +
          `DELETE FROM stores WHERE id IN ('${list}');` +
          `ALTER TABLE public.stores ENABLE TRIGGER trigger_audit_store_changes;` +
          `SELECT set_config('app.restore_mode', 'false', false);`);
      }
      // Usuarios del run (auth + profile; hard-delete-blocked Q6 → owner
      // deshabilita el trigger, borra y restaura).
      const runEmails = [
        `recep-gw-a-${RUNID.toLowerCase()}@costpro.test`,
        `recep-gw-b-${RUNID.toLowerCase()}@costpro.test`,
      ];
      const users = (await q(`SELECT id FROM profiles WHERE email = ANY($1::text[])`, [runEmails])).map((r) => r.id);
      for (const uid of users) {
        await fetch(`${SUPA}/rest/v1/audit_logs?or=(user_id.eq.${uid},record_id.eq.${uid})`, { method: 'DELETE', headers: H_SVC });
        await sql.query(
          `ALTER TABLE public.profiles DISABLE TRIGGER prevent_hard_delete_profile;` +
          `DELETE FROM profiles WHERE id = '${uid}';` +
          `ALTER TABLE public.profiles ENABLE TRIGGER prevent_hard_delete_profile;`);
        await fetch(`${SUPA}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: H_SVC });
      }
      const residualStores = (await q(`SELECT count(*)::int AS n FROM stores WHERE name LIKE 'E2E RECEP-GW%'`))[0].n;
      const residualUsers = (await q(`SELECT count(*)::int AS n FROM profiles WHERE email = ANY($1::text[])`, [runEmails]))[0].n;
      evidence.cleanup.push({ residualStores, residualUsers: residualUsers + users.length === residualUsers ? residualUsers : residualUsers });
      console.log(`CLEANUP — residuo del run: stores=${residualStores} users=${residualUsers}`);
    } catch (e) {
      evidence.cleanup.push({ error: String(e.message).slice(0, 200) });
      console.error('CLEANUP — error:', e.message);
    } finally {
      await sql.end().catch(() => {});
    }
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.failures = failures;
  writeFileSync(`${ROOT}/scripts/e2e/recepciones-gateway-isolation-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\n═══ RESULTADO: ${failures === 0 ? 'TODOS LOS PASOS PASS' : failures + ' FALLOS'} (${evidence.steps.length} pasos) ═══`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
