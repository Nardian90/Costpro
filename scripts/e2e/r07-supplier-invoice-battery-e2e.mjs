#!/usr/bin/env node
/**
 * r07-supplier-invoice-battery-e2e.mjs — ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001 · FASE 4.
 * ─────────────────────────────────────────────────────────────────────────
 * Batería de aceptación de la corrección de identidad de facturas por
 * proveedor sobre la BD AISLADA CostproE2E (lguovmvrozxgssupkwpf).
 *
 * Regla aprobada (decisión expresa del propietario, 2026-12-13):
 *   identidad única de factura = TIENDA + PROVEEDOR + NÚMERO NORMALIZADO.
 *
 * Fases:
 *   PRE        — estado previo esperado (B1 + R-07 índices sin proveedor
 *                vivos, sin normalize_supplier_key, precheck sin proveedor).
 *   APLICAR    — migración REAL 20261213120000 (Management API).
 *   POST       — esquema: B1/R-07 retirados, índice final presente,
 *                funciones IMMUTABLE, precheck consciente del proveedor.
 *   HISTÓRICO  — par FAC-0009 (Tienda Pueblo FAC-0009 + Juan Carlos Fac-0009,
 *                misma tienda) AMBAS permitidas; snapshot antes/después de
 *                TODA la batería: sin modificaciones.
 *   MATRIZ     — (BEGIN…ROLLBACK) exacta repetida / mayúsculas / espacios →
 *                ERR_INVOICE_DUPLICATE; proveedor distinto mismo número → OK;
 *                mismo proveedor factura distinta → OK; otra tienda mismo
 *                proveedor y número → OK; inserción directa PostgREST
 *                (authenticated con RLS) respeta la misma regla.
 *   ATOMICIDAD — registro que falla a mitad (item 2 inválido) → cero filas
 *                parciales (cabecera/ítems/movimientos/auditoría).
 *   CONCURRENCIA — dos register_reception paralelos (misma tienda+proveedor+
 *                factura, ítems distintos) → SOLO UNA persiste.
 *   IDEMPOTENCIA — re-aplicación de la migración sin error.
 *   ROLLBACK   — DOWN documentado restaura el PRE; re-aplicación final.
 *   NET-ZERO   — todas las filas del experimento eliminadas; delta 0.
 *
 * La clasificación offline/sync (ERR_INVOICE_DUPLICATE = error de negocio NO
 * reintentable) está cubierta por los tests unitarios
 * src/__tests__/lib/sync-error-classification.test.ts y
 * src/__tests__/integration/sync-batch-classification.test.ts.
 *
 * Uso:  set -a; source .env; set +a; node scripts/e2e/r07-supplier-invoice-battery-e2e.mjs
 * Salida: JSON de evidencia en docs/audits/ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001/evidence/battery-e2e.json + exit 0/1.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..');
const E2E_REF = process.env.E2E_ALLOWED_REMOTE_REF || 'lguovmvrozxgssupkwpf';
const MGMT = process.env.SUPABASE_ACCESS_TOKEN;
const MIG_REL = 'supabase/migrations/20261213120000_receipts_supplier_invoice_identity_correction.sql';
const PREV_RPC_REL = 'supabase/migrations/20261209000000_pilot010_register_reception_fix04_price.sql';

for (const v of ['E2E_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN']) {
  if (!process.env[v]) { console.error(`FALLO: falta ${v}`); process.exit(2); }
}

/* — Guard de aislamiento (CP-INFRA-011): fail-closed antes de tocar nada — */
const { assertIsolatedDb } = await import(join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs'));
await assertIsolatedDb();

const apiBase = `https://api.supabase.com/v1/projects/${E2E_REF}/database/query`;
async function mgmtQuery(sql) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 400); }
  return { status: res.status, ok: res.ok, body };
}

const MIG = readFileSync(join(REPO, MIG_REL), 'utf8');
const MIG_SHA = createHash('sha256').update(MIG).digest('hex');
const PREV_RPC_SQL = readFileSync(join(REPO, PREV_RPC_REL), 'utf8');
const PREV_RPC_BODY = PREV_RPC_SQL.slice(
  PREV_RPC_SQL.indexOf('CREATE OR REPLACE FUNCTION public.register_reception'),
  PREV_RPC_SQL.indexOf("NOTIFY pgrst, 'reload schema';"),
);

/* — Constantes del piloto E2E (fixtures verificadas en vivo) — */
const STORE_A = 'cc0000b1-0000-4000-8000-00000000000a'; // Tienda Verificación 1
const STORE_B = 'cc0000b2-0000-4000-8000-00000000000a'; // Tienda Verificación 2
const USER_ENC = 'cc0000c1-0000-4000-8000-00000000000a'; // encargado activo de A+B
const PROD_1 = 'cc0000e1-0000-4000-8000-00000000000a';   // Detergente multiuso (A)
const PROD_2 = '7d822cd9-8666-4fec-8812-f720c055fb91';   // Tornillo especial (A)
const PROD_B = 'cc0000e3-0000-4000-8000-00000000000a';   // Detergente multiuso (B)
const CLAIMS = `{"sub":"${USER_ENC}","role":"authenticated"}`;

/* — Llamada RPC register_reception con items jsonb — */
function buildRpc(store, supplier, invoice, items) {
  return `SELECT public.register_reception(p_store_id := '${store}', p_supplier := '${supplier}', p_reception_date := now(), p_invoice_number := ${invoice === null ? 'NULL' : `'${invoice}'`}, p_items := '${JSON.stringify(items)}'::jsonb, p_user_id := '${USER_ENC}') AS receipt_id;`;
}
const lineItem = (pid, qty, cost) => ({ product_id: pid, quantity: qty, unit_cost: cost });
const withClaims = (inner) => `BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claims = '${CLAIMS}';\n${inner}\nROLLBACK;`;
const withClaimsCommit = (inner) => `BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claims = '${CLAIMS}';\n${inner}\nCOMMIT;`;

const out = {
  mision: 'ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001',
  base: `CostproE2E (${E2E_REF}) — BD aislada`,
  migracion: MIG_REL, sha256: MIG_SHA,
  actores: { usuario: USER_ENC, tienda_1: STORE_A, tienda_2: STORE_B, productos: [PROD_1, PROD_2] },
  resultados: [], resumen: {},
};
function check(group, name, ok, detail) {
  out.resultados.push({ group, name, ok, detail: detail === undefined ? null : String(detail).slice(0, 220) });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} [${group}] ${name}${detail !== undefined ? ' — ' + String(detail).slice(0, 160) : ''}`);
}
function summary() {
  const total = out.resultados.length, pass = out.resultados.filter((x) => x.ok).length;
  out.resumen = { total, pass, fail: total - pass };
  console.log(`\n== RESUMEN: ${pass}/${total} PASS, ${total - pass} FAIL ==`);
  return total === pass;
}
const hasErr = (r, code) => r.ok === false && JSON.stringify(r.body).includes(code);

/* ═══ PRE: estado previo esperado (unicidades SIN proveedor) — fail-closed ═══ */
console.log('== PRE: captura del estado previo en CostproE2E ==');
const preState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc') AS b1_vivo,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized') AS r07_vivo,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized') AS final_vivo,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_supplier_key') AS fn_supplier,
    (SELECT pg_get_functiondef(p.oid) LIKE '%normalize_supplier_key(p_supplier)%' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS precheck_supplier;
`)).body?.[0];
out.pre = preState;
console.log('  PRE:', JSON.stringify(preState));

if (Number(preState?.b1_vivo) !== 1 || Number(preState?.r07_vivo) !== 1 || Number(preState?.final_vivo) !== 0 || Number(preState?.fn_supplier) !== 0 || preState?.precheck_supplier !== false) {
  if (Number(preState?.b1_vivo) === 0 && Number(preState?.final_vivo) === 1 && preState?.precheck_supplier === true) {
    console.error('\nFALLO fail-closed: la BD aislada YA tiene la correctiva aplicada. Restaurar antes el PRE con el DOWN documentado (sección ROLLBACK) para re-rodar la batería completa.');
  } else {
    console.error('\nFALLO fail-closed: el PRE no coincide con el esperado (B1+R-07 vivos, sin correctiva). Abortando SIN escribir.');
  }
  process.exit(1);
}

/* ═══ APLICAR la migración REAL ═══ */
console.log('\n== Aplicación de la migración REAL en CostproE2E ==');
const applyRes = await mgmtQuery(MIG);
if (!applyRes.ok) { console.error('FALLO al aplicar:', JSON.stringify(applyRes.body).slice(0, 400)); process.exit(1); }
console.log('  SQL aplicado sin error (guard + verificación interna fail-closed superados).');

/* ═══ POST: esquema final esperado ═══ */
console.log('\n== POST: esquema tras la correctiva ==');
const postState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc') AS b1_vivo,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized') AS r07_vivo,
    (SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized') AS final_def,
    (SELECT p.provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_supplier_key') AS fn_supplier_vol,
    (SELECT p.provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_invoice_key') AS fn_invoice_vol,
    (SELECT pg_get_functiondef(p.oid) LIKE '%normalize_supplier_key(p_supplier)%' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS precheck_supplier,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS rpc_overloads;
`)).body?.[0];
out.post = postState;
console.log('  POST:', JSON.stringify(postState));
check('POST', 'B1 exacta (sin proveedor) retirada', Number(postState?.b1_vivo) === 0, `b1=${postState?.b1_vivo}`);
check('POST', 'R-07 normalizada (sin proveedor) retirada', Number(postState?.r07_vivo) === 0, `r07=${postState?.r07_vivo}`);
check('POST', 'índice final único por (tienda, proveedor, factura) normalizados',
  /CREATE UNIQUE INDEX idx_receipts_store_supplier_invoice_normalized ON public\.receipts USING btree \(store_id, (public\.)?normalize_supplier_key\(supplier\), (public\.)?normalize_invoice_key\(reference_doc\)\)/.test(postState?.final_def || ''),
  (postState?.final_def || '').slice(0, 170));
check('POST', 'normalize_supplier_key IMMUTABLE', postState?.fn_supplier_vol === 'i', `vol=${postState?.fn_supplier_vol}`);
check('POST', 'normalize_invoice_key IMMUTABLE', postState?.fn_invoice_vol === 'i', `vol=${postState?.fn_invoice_vol}`);
check('POST', 'precheck de register_reception consciente del proveedor', postState?.precheck_supplier === true);
check('POST', 'register_reception sin overloads (firma /11 única)', Number(postState?.rpc_overloads) === 1, `overloads=${postState?.rpc_overloads}`);

/* ═══ HISTÓRICO: par FAC-0009 (persistente durante la batería) ═══ */
console.log('\n== HISTÓRICO: par FAC-0009 (Tienda Pueblo FAC-0009 + Juan Carlos Fac-0009, misma tienda) ==');
const pairA = await mgmtQuery(withClaimsCommit(buildRpc(STORE_A, 'Tienda Pueblo', 'FAC-0009', [lineItem(PROD_1, 2, 10)])));
check('HISTORICO', 'Tienda Pueblo FAC-0009 registrada (permitida)', pairA.ok, JSON.stringify(pairA.body).slice(0, 120));
const pairB = await mgmtQuery(withClaimsCommit(buildRpc(STORE_A, 'Juan Carlos', 'Fac-0009', [lineItem(PROD_1, 1, 12)])));
check('HISTORICO', 'Juan Carlos Fac-0009 registrada (distinto proveedor, mismo número y tienda: PERMITIDA — el bug histórico ya no bloquea)', pairB.ok, JSON.stringify(pairB.body).slice(0, 120));
if (!pairA.ok || !pairB.ok) { console.error('FALLO: el par histórico no pudo registrarse; abortando.'); process.exit(1); }

const SNAP_SQL = `
  SELECT id, supplier, COALESCE(supplier_code,'(null)') AS supplier_code, COALESCE(supplier_tax_id,'(null)') AS supplier_tax_id,
         reference_doc, status, total_cost, created_at
  FROM public.receipts
  WHERE store_id='${STORE_A}' AND upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))='FAC-0009'
  ORDER BY created_at;`;
const pairBefore = (await mgmtQuery(SNAP_SQL)).body;
const pairBeforeJson = JSON.stringify(pairBefore);
out.par_fac0009_antes = pairBefore;
check('HISTORICO', 'par histórico persistido y snapshot tomado', Array.isArray(pairBefore) && pairBefore.length === 2, `filas=${Array.isArray(pairBefore) ? pairBefore.length : 0}`);

/* ═══ MATRIZ DE ACEPTACIÓN (BEGIN…ROLLBACK — cero residuos) ═══ */
console.log('\n== MATRIZ: la regla por todos los caminos (BEGIN…ROLLBACK) ==');

const m1 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Tienda Pueblo', 'FAC-0009', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M1 mismo store+proveedor, FAC-0009 exacta repetida → ERR_INVOICE_DUPLICATE', hasErr(m1, 'ERR_INVOICE_DUPLICATE'), JSON.stringify(m1.body).slice(0, 140));

const m2 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Tienda Pueblo', 'Fac-0009', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M2 mismo proveedor, Fac-0009 (mayúsculas) → ERR_INVOICE_DUPLICATE', hasErr(m2, 'ERR_INVOICE_DUPLICATE'), JSON.stringify(m2.body).slice(0, 140));

const m3 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Tienda Pueblo', '  FAC-0009  ', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M3 mismo proveedor, "  FAC-0009  " (espacios) → ERR_INVOICE_DUPLICATE', hasErr(m3, 'ERR_INVOICE_DUPLICATE'), JSON.stringify(m3.body).slice(0, 140));

const m4 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'María López', 'FAC-0009', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M4 proveedor distinto (María López) con FAC-0009 en la misma tienda → PERMITIDA', m4.ok, JSON.stringify(m4.body).slice(0, 120));

const m5 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Tienda Pueblo', 'FAC-7777', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M5 mismo proveedor, factura distinta FAC-7777 → PERMITIDA', m5.ok, JSON.stringify(m5.body).slice(0, 120));

const m6 = await mgmtQuery(withClaims(buildRpc(STORE_B, 'Tienda Pueblo', 'FAC-0009', [lineItem(PROD_B, 1, 10)])));
check('MATRIZ', 'M6 otra tienda (B), mismo proveedor y FAC-0009 → PERMITIDA', m6.ok, JSON.stringify(m6.body).slice(0, 120));

const m7 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'TIENDA   PUEBLO', 'FAC-0009', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M7 grafía del mismo proveedor ("TIENDA   PUEBLO") + FAC-0009 → ERR_INVOICE_DUPLICATE (misma clave normalizada)', hasErr(m7, 'ERR_INVOICE_DUPLICATE'), JSON.stringify(m7.body).slice(0, 140));

const m8a = await mgmtQuery(withClaims(`
  INSERT INTO public.receipts (id, store_id, user_id, supplier, reference_doc, reception_date, total_cost, status)
  VALUES (gen_random_uuid(), '${STORE_A}', '${USER_ENC}', 'Tienda Pueblo', 'FAC-0009', now(), 0, 'pending');`));
check('MATRIZ', 'M8a PostgREST directo (authenticated, RLS): Tienda Pueblo FAC-0009 → 23505 unicidad',
  hasErr(m8a, '23505') || /duplicate key|unique constraint/i.test(JSON.stringify(m8a.body)), JSON.stringify(m8a.body).slice(0, 140));

const m8b = await mgmtQuery(withClaims(`
  INSERT INTO public.receipts (id, store_id, user_id, supplier, reference_doc, reception_date, total_cost, status)
  VALUES (gen_random_uuid(), '${STORE_A}', '${USER_ENC}', 'Juan Carlos', 'FAC-7777', now(), 0, 'pending');`));
check('MATRIZ', 'M8b PostgREST directo: Juan Carlos FAC-7777 (proveedor distinto, factura nueva) → PERMITIDA (RLS)', m8b.ok, JSON.stringify(m8b.body).slice(0, 120));

const m9 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Tienda Pueblo', 'FAC-0009', [lineItem(PROD_1, 1, 10)])));
check('MATRIZ', 'M9 el mensaje distingue duplicado accionable (cita proveedor y factura), no error técnico',
  hasErr(m9, 'ERR_INVOICE_DUPLICATE') && /para el proveedor/i.test(JSON.stringify(m9.body)), JSON.stringify(m9.body).slice(0, 140));

/* ═══ ATOMICIDAD: rechazo sin estado parcial (commit real, cero residuos) ═══ */
console.log('\n== ATOMICIDAD: registro que falla a mitad → sin recepciones parciales ==');
const atomic = await mgmtQuery(withClaimsCommit(buildRpc(STORE_A, 'Atomicidad Test', 'FAC-9999', [
  lineItem(PROD_1, 1, 10),                                              // ítem válido
  { product_id: '00000000-0001-4000-8000-111111111111', quantity: 1, unit_cost: 5 }, // producto inexistente
])));
check('ATOMICIDAD', 'register_reception con segundo ítem inválido → ERR_PRODUCT_NOT_IN_STORE', hasErr(atomic, 'ERR_PRODUCT_NOT_IN_STORE'), JSON.stringify(atomic.body).slice(0, 140));
const atomicState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM public.receipts WHERE store_id='${STORE_A}' AND reference_doc='FAC-9999') AS receipts,
    (SELECT count(*) FROM public.receipt_items ri JOIN public.receipts r ON r.id=ri.receipt_id WHERE r.store_id='${STORE_A}' AND r.reference_doc='FAC-9999') AS items,
    (SELECT count(*) FROM public.stock_movements sm JOIN public.receipts r ON r.id::text=sm.notes WHERE r.store_id='${STORE_A}' AND r.reference_doc='FAC-9999') AS movimientos,
    (SELECT count(*) FROM public.audit_logs al WHERE al.store_id='${STORE_A}' AND al.metadata::text LIKE '%FAC-9999%') AS auditoria;
`)).body?.[0];
check('ATOMICIDAD', 'cero filas parciales (cabecera/ítems/movimientos/auditoría = 0)',
  Number(atomicState?.receipts) === 0 && Number(atomicState?.items) === 0 && Number(atomicState?.movimientos) === 0 && Number(atomicState?.auditoria) === 0,
  JSON.stringify(atomicState));

/* ═══ CONCURRENCIA: solo una persiste (commits reales, sesiones paralelas) ═══ */
console.log('\n== CONCURRENCIA: dos inserciones paralelas de la misma factura y proveedor ==');
const [concA, concB] = await Promise.all([
  mgmtQuery(withClaimsCommit(buildRpc(STORE_A, 'Concurrencia Test', 'FAC-8888', [lineItem(PROD_1, 1, 10)]))),
  mgmtQuery(withClaimsCommit(buildRpc(STORE_A, 'Concurrencia Test', 'FAC-8888', [lineItem(PROD_2, 1, 10)]))),
]);
const winners = [concA, concB].filter((r) => r.ok).length;
const losers = [concA, concB].filter((r) => !r.ok);
check('CONCURRENCIA', 'exactamente UNA de las dos inserciones paralelas persiste', winners === 1, `wins=${winners}`);
check('CONCURRENCIA', 'la perdedora falla por unicidad (23505/ERR_INVOICE_DUPLICATE)',
  losers.length === 1 && (hasErr(losers[0], '23505') || hasErr(losers[0], 'ERR_INVOICE_DUPLICATE') || /duplicate key|unique constraint/i.test(JSON.stringify(losers[0].body))),
  JSON.stringify(losers[0]?.body).slice(0, 140));

/* ═══ HISTÓRICO (post): el par FAC-0009 sin modificaciones ═══ */
console.log('\n== HISTÓRICO (post): el par FAC-0009 permanece sin modificaciones ==');
const pairAfter = (await mgmtQuery(SNAP_SQL)).body;
out.par_fac0009_despues = pairAfter;
check('HISTORICO', 'par FAC-0009 intacto tras TODA la batería (byte a byte)', JSON.stringify(pairAfter) === pairBeforeJson, JSON.stringify(pairAfter).slice(0, 120));

/* ═══ IDEMPOTENCIA ═══ */
console.log('\n== IDEMPOTENCIA: re-aplicación de la migración ==');
const reapply = await mgmtQuery(MIG);
check('IDEMPOTENCIA', 're-aplicación sin error (guard ve 0 conflictos; IF EXISTS/IF NOT EXISTS)', reapply.ok, JSON.stringify(reapply.body).slice(0, 120));

/* ═══ NET-ZERO: limpieza total del experimento (antes del ROLLBACK: el DOWN
   restaura el índice R-07 que colisionaría con el par FAC-0009 si viviera) ═══ */
console.log('\n== NET-ZERO: limpieza de las filas del experimento ==');
const cleanup = await mgmtQuery(`
BEGIN;
CREATE TEMP TABLE _r07_del AS
  SELECT id FROM public.receipts
  WHERE store_id IN ('${STORE_A}','${STORE_B}')
    AND (
      upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) IN ('FAC-0009','FAC-8888')
      OR supplier = 'Concurrencia Test'
    );
DELETE FROM public.stock_movements WHERE notes IN (SELECT id::text FROM _r07_del);
DELETE FROM public.audit_logs WHERE record_id IN (SELECT id FROM _r07_del) AND table_name = 'receipts';
DELETE FROM public.receipt_items WHERE receipt_id IN (SELECT id FROM _r07_del);
DELETE FROM public.receipts WHERE id IN (SELECT id FROM _r07_del);
DROP TABLE _r07_del;
COMMIT;
NOTIFY pgrst, 'reload schema';
`);
check('NET-ZERO', 'recepciones del experimento eliminadas (par FAC-0009 + ganadora de concurrencia)', cleanup.ok, JSON.stringify(cleanup.body).slice(0, 120));
const zeroState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM public.receipts WHERE store_id IN ('${STORE_A}','${STORE_B}')
       AND (upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) IN ('FAC-0009','FAC-8888') OR supplier = 'Concurrencia Test')) AS receipts,
    (SELECT count(*) FROM public.receipt_items ri JOIN public.receipts r ON r.id = ri.receipt_id
       WHERE r.store_id IN ('${STORE_A}','${STORE_B}') AND (r.reference_doc IN ('FAC-0009','Fac-0009','FAC-8888') OR r.supplier = 'Concurrencia Test')) AS items;
`)).body?.[0];
check('NET-ZERO', 'delta neto 0 en receipts/receipt_items del experimento',
  Number(zeroState?.receipts) === 0 && Number(zeroState?.items) === 0, JSON.stringify(zeroState));

/* ═══ ROLLBACK: DOWN documentado restaura el PRE y re-aplicación final ═══ */
console.log('\n== ROLLBACK: DOWN documentado → PRE restaurado → re-aplicación ==');
const DOWN_SQL = `
DROP INDEX IF EXISTS public.idx_receipts_store_supplier_invoice_normalized;
DROP FUNCTION IF EXISTS public.normalize_supplier_key(text);
${PREV_RPC_BODY}
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_reference_doc
  ON public.receipts (store_id, reference_doc)
  WHERE reference_doc IS NOT NULL AND reference_doc != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_invoice_normalized
  ON public.receipts (store_id, public.normalize_invoice_key(reference_doc))
  WHERE reference_doc IS NOT NULL AND reference_doc <> '';
NOTIFY pgrst, 'reload schema';
`;
const rbk = await mgmtQuery(DOWN_SQL);
check('ROLLBACK', 'DOWN documentado aplicado (índice final fuera + B1/R-07 restauradas + RPC previo)', rbk.ok, JSON.stringify(rbk.body).slice(0, 120));
const postRbk = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc') AS b1_vivo,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized') AS r07_vivo,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized') AS final_vivo,
    (SELECT pg_get_functiondef(p.oid) LIKE '%normalize_supplier_key(p_supplier)%' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS precheck_supplier;
`)).body?.[0];
check('ROLLBACK', 'PRE restaurado (B1+R-07 vivas, correctiva fuera, precheck sin proveedor)',
  Number(postRbk?.b1_vivo) === 1 && Number(postRbk?.r07_vivo) === 1 && Number(postRbk?.final_vivo) === 0 && postRbk?.precheck_supplier === false,
  JSON.stringify(postRbk));
const reapplyFinal = await mgmtQuery(MIG);
check('ROLLBACK', 're-aplicación final de la correctiva (estado endurecido al cierre)', reapplyFinal.ok, JSON.stringify(reapplyFinal.body).slice(0, 120));

/* ═══ Resumen y evidencia ═══ */
const allOk = summary();
const evidenceDir = join(REPO, 'docs', 'audits', 'ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(join(evidenceDir, 'battery-e2e.json'), JSON.stringify(out, null, 2));
console.log(`\nEvidencia: docs/audits/ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001/evidence/battery-e2e.json`);
process.exit(allOk ? 0 : 1);
