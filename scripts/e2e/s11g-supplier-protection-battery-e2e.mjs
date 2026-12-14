#!/usr/bin/env node
/**
 * s11g-supplier-protection-battery-e2e.mjs — ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001
 * ─────────────────────────────────────────────────────────────────────────
 * Batería de aceptación de la protección de capa de datos
 * (20261214150000_receipts_supplier_required_with_invoice.sql) sobre la BD
 * AISLADA CostproE2E (lguovmvrozxgssupkwpf).
 *
 * Fases:
 *   PRE        — correctiva R-07 aplicada (estado post-A2 realista) y
 *                constraint AUSENTE; 0 filas violadoras.
 *   GAP        — (BEGIN…ROLLBACK, cero residuos) se documenta QUE HOY ES
 *                posible guardar factura sin proveedor: RPC con solo
 *                espacios (B2 pasa) e INSERT directo PostgREST con
 *                NULL/''/'   ' — todos permitidos por el esquema actual.
 *   APLICAR    — migración REAL (Management API).
 *   POST       — constraint presente y validada; matriz: NULL/''/'   ' con
 *                factura → RECHAZADOS (INSERT directo y RPC); proveedor
 *                válido → PERMITIDO; UPDATE que vacía el proveedor con
 *                factura viva → RECHAZADO; SIN factura y sin proveedor →
 *                PERMITIDO (alcance mínimo).
 *   IDEMPOTENCIA — re-aplicación sin error.
 *   DOWN       — documentado restaura el PRE; re-aplicación final endurece.
 *   NET-ZERO   — cero residuos (todas las escrituras de prueba en
 *                BEGIN…ROLLBACK).
 *
 * Uso:  set -a; source .env; set +a; node scripts/e2e/s11g-supplier-protection-battery-e2e.mjs
 * Salida: docs/audits/ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001/evidence/supplier-protection-battery-e2e.json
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
const MIG_REL = 'supabase/migrations/20261214150000_receipts_supplier_required_with_invoice.sql';

for (const v of ['E2E_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN']) {
  if (!process.env[v]) { console.error(`FALLO: falta ${v}`); process.exit(2); }
}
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

const STORE_A = 'cc0000b1-0000-4000-8000-00000000000a'; // Tienda Verificación 1
const USER_ENC = 'cc0000c1-0000-4000-8000-00000000000a'; // encargado activo
const PROD_1 = 'cc0000e1-0000-4000-8000-00000000000a';   // Detergente multiuso (A)
const CLAIMS = `{"sub":"${USER_ENC}","role":"authenticated"}`;

function buildRpc(store, supplier, invoice, items) {
  return `SELECT public.register_reception(p_store_id := '${store}', p_supplier := ${supplier === null ? 'NULL' : `'${supplier}'`}, p_reception_date := now(), p_invoice_number := ${invoice === null ? 'NULL' : `'${invoice}'`}, p_items := '${JSON.stringify(items)}'::jsonb, p_user_id := '${USER_ENC}') AS receipt_id;`;
}
const lineItem = (pid, qty, cost) => ({ product_id: pid, quantity: qty, unit_cost: cost });
const withClaims = (inner) => `BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claims = '${CLAIMS}';\n${inner}\nROLLBACK;`;
const directInsert = (supplierSql, invoiceSql) =>
  `INSERT INTO public.receipts (id, store_id, user_id, supplier, reference_doc, reception_date, total_cost, status) VALUES (gen_random_uuid(), '${STORE_A}', '${USER_ENC}', ${supplierSql}, ${invoiceSql}, now(), 0, 'pending');`;

const out = {
  mision: 'ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001',
  base: `CostproE2E (${E2E_REF}) — BD aislada`,
  migracion: MIG_REL, sha256: MIG_SHA,
  resultados: [], resumen: {},
};
function check(group, name, ok, detail) {
  out.resultados.push({ group, name, ok, detail: detail === undefined ? null : String(detail).slice(0, 260) });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} [${group}] ${name}${detail !== undefined ? ' — ' + String(detail).slice(0, 180) : ''}`);
}
function summary() {
  const total = out.resultados.length, pass = out.resultados.filter((x) => x.ok).length;
  out.resumen = { total, pass, fail: total - pass };
  console.log(`\n== RESUMEN: ${pass}/${total} PASS, ${total - pass} FAIL ==`);
  return total === pass;
}
const hasErr = (r, code) => r.ok === false && JSON.stringify(r.body).includes(code);

/* ═══ PRE: estado previo — correctiva aplicada, constraint ausente, 0 violadoras ═══ */
console.log('== PRE: captura del estado previo en CostproE2E ==');
const preState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized') AS idx_final,
    (SELECT count(*) FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice') AS check_nuevo,
    (SELECT count(*) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) = '') AS violadoras,
    (SELECT count(*) FROM public.receipts) AS receipts_total;`)).body?.[0];
out.pre = preState;
console.log('  PRE:', JSON.stringify(preState));
if (Number(preState?.idx_final) !== 1 || Number(preState?.check_nuevo) !== 0) {
  if (Number(preState?.idx_final) !== 1) {
    console.error('\nFALLO fail-closed: la BD aislada NO tiene la correctiva R-07 aplicada (se requiere el estado post-A2 realista para esta batería).');
  } else {
    console.error('\nAVISO: la constraint YA está aplicada — se ejecuta la batería en modo re-endurecimiento (IDEMPOTENCIA/DOWN/POST); los GAP pre-migración se saltan.');
  }
}
const constraintYaAplicada = Number(preState?.check_nuevo) === 1;
if (!constraintYaAplicada) {
  check('PRE', 'correctiva R-07 viva (índice final) + constraint AUSENTE + 0 filas violadoras',
    Number(preState?.idx_final) === 1 && Number(preState?.check_nuevo) === 0 && Number(preState?.violadoras) === 0, JSON.stringify(preState));
}

/* ═══ GAP (pre-migración): la factura sin proveedor ES posible hoy ═══ */
if (!constraintYaAplicada) {
  console.log('\n== GAP (pre-migración, BEGIN…ROLLBACK): lo que HOY se puede guardar ==');
  const g1 = await mgmtQuery(withClaims(buildRpc(STORE_A, '   ', 'GAP-WS-0001', [lineItem(PROD_1, 1, 10)])));
  check('GAP', "G1 RPC register_reception con proveedor solo-espacios '   ' + factura → HOY PERMITIDO (B2 no cubre espacios; queda fuera del índice único)",
    g1.ok === true, JSON.stringify(g1.body).slice(0, 140));

  const g2 = await mgmtQuery(withClaims(directInsert('NULL', `'GAP-N-0002'`)));
  check('GAP', 'G2 INSERT directo PostgREST con supplier NULL + factura → HOY PERMITIDO (RLS pasa; sin CHECK)',
    g2.ok === true, JSON.stringify(g2.body).slice(0, 140));

  const g3 = await mgmtQuery(withClaims(directInsert(`''`, `'GAP-E-0003'`)));
  check('GAP', "G3 INSERT directo con supplier '' + factura → HOY PERMITIDO",
    g3.ok === true, JSON.stringify(g3.body).slice(0, 140));

  const g4 = await mgmtQuery(withClaims(directInsert(`'   '`, `'GAP-W-0004'`)));
  check('GAP', "G4 INSERT directo con supplier '   ' + factura → HOY PERMITIDO",
    g4.ok === true, JSON.stringify(g4.body).slice(0, 140));

  const g5 = await mgmtQuery(withClaims(directInsert(`'Proveedor Válido'`, `'GAP-OK-0005'`)));
  check('GAP', 'G5 control positivo: INSERT directo con proveedor válido + factura → PERMITIDO (camino legítimo intacto)',
    g5.ok === true, JSON.stringify(g5.body).slice(0, 140));
}

/* ═══ APLICAR: migración REAL ═══ */
console.log('\n== APLICAR: migración REAL (Management API, transacción implícita atómica) ==');
const apply = await mgmtQuery(MIG);
check('APLICAR', 'migración aplicada sin error (DO idempotente + verificación interna fail-closed superada)',
  apply.ok, JSON.stringify(apply.body).slice(0, 160));

/* ═══ POST: matriz de aceptación ═══ */
console.log('\n== POST: la regla por todos los caminos ==');
const postState = (await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice') AS presente,
    (SELECT convalidated FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice') AS validada;`)).body?.[0];
check('POST', 'constraint presente Y validada (convalidated=true)',
  Number(postState?.presente) === 1 && postState?.validada === true, JSON.stringify(postState));

const h1 = await mgmtQuery(withClaims(directInsert('NULL', `'H1-INV-0001'`)));
check('POST', 'H1 INSERT directo NULL + factura → RECHAZADO por la constraint (23514/CHECK)',
  h1.ok === false && (hasErr(h1, '23514') || /check constraint|violates/i.test(JSON.stringify(h1.body))), JSON.stringify(h1.body).slice(0, 150));

const h2 = await mgmtQuery(withClaims(directInsert(`''`, `'H2-INV-0002'`)));
check('POST', "H2 INSERT directo '' + factura → RECHAZADO",
  h2.ok === false && (hasErr(h2, '23514') || /check constraint|violates/i.test(JSON.stringify(h2.body))), JSON.stringify(h2.body).slice(0, 150));

const h3 = await mgmtQuery(withClaims(directInsert(`'   '`, `'H3-INV-0003'`)));
check('POST', "H3 INSERT directo '   ' (solo espacios) + factura → RECHAZADO",
  h3.ok === false && (hasErr(h3, '23514') || /check constraint|violates/i.test(JSON.stringify(h3.body))), JSON.stringify(h3.body).slice(0, 150));

const h4 = await mgmtQuery(withClaims(directInsert(`'Proveedor Válido'`, `'H4-INV-0004'`)));
check('POST', 'H4 control positivo: proveedor válido + factura → PERMITIDO (camino legítimo intacto)',
  h4.ok === true, JSON.stringify(h4.body).slice(0, 120));

const h5 = await mgmtQuery(withClaims(buildRpc(STORE_A, '   ', 'H5-INV-0005', [lineItem(PROD_1, 1, 10)])));
check('POST', "H5 RPC register_reception con '   ' + factura → RECHAZADO (la constraint cierra el hueco de B2)",
  h5.ok === false && (hasErr(h5, '23514') || /check constraint|violates/i.test(JSON.stringify(h5.body))), JSON.stringify(h5.body).slice(0, 150));

const h6 = await mgmtQuery(withClaims(buildRpc(STORE_A, 'Proveedor Válido', 'H6-INV-0006', [lineItem(PROD_1, 1, 10)])));
check('POST', 'H6 control positivo: RPC con proveedor válido + factura → PERMITIDO',
  h6.ok === true, JSON.stringify(h6.body).slice(0, 120));

// H7: UPDATE que vacía el proveedor de una recepción con factura viva.
const h7 = await mgmtQuery(withClaims(`
  INSERT INTO public.receipts (id, store_id, user_id, supplier, reference_doc, reception_date, total_cost, status)
  VALUES (gen_random_uuid(), '${STORE_A}', '${USER_ENC}', 'Proveedor H7', 'H7-INV-0007', now(), 0, 'pending');
  UPDATE public.receipts SET supplier = '' WHERE store_id='${STORE_A}' AND reference_doc='H7-INV-0007';`));
check('POST', 'H7 UPDATE que VACÍA el proveedor dejando la factura → RECHAZADO (la constraint aplica a UPDATE)',
  h7.ok === false && (hasErr(h7, '23514') || /check constraint|violates/i.test(JSON.stringify(h7.body))), JSON.stringify(h7.body).slice(0, 150));

// H8: sin factura, proveedor vacío → PERMITIDO (alcance mínimo).
const h8 = await mgmtQuery(withClaims(directInsert(`''`, `''`)));
check('POST', 'H8 alcance mínimo: SIN factura + proveedor vacío → PERMITIDO (la exigencia la activa la factura)',
  h8.ok === true, JSON.stringify(h8.body).slice(0, 120));

/* ═══ HISTÓRICO: recepciones existentes intactas ═══ */
const histAfter = (await mgmtQuery(`SELECT count(*) AS total, count(*) FILTER (WHERE btrim(COALESCE(supplier,'')) <> '') AS con_proveedor FROM public.receipts;`)).body?.[0];
out.receipts_final = histAfter;
check('HISTORICO', 'ninguna recepción existente fue modificada por la migración (total sin cambios inesperados)',
  Number(histAfter?.total) === Number(preState?.receipts_total), `antes=${preState?.receipts_total} despues=${histAfter?.total}`);

/* ═══ IDEMPOTENCIA ═══ */
console.log('\n== IDEMPOTENCIA: re-aplicación ==');
const reapply = await mgmtQuery(MIG);
check('IDEMPOTENCIA', 're-aplicación sin error (DO IF NOT EXISTS)', reapply.ok, JSON.stringify(reapply.body).slice(0, 120));

/* ═══ DOWN documentado → re-aplicación final ═══ */
console.log('\n== DOWN: documentado → PRE restaurado → re-aplicación ==');
const DOWN_SQL = `ALTER TABLE public.receipts DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;`;
const rbk = await mgmtQuery(DOWN_SQL);
check('DOWN', 'DOWN documentado aplicado (constraint fuera)', rbk.ok, JSON.stringify(rbk.body).slice(0, 120));
const postRbk = (await mgmtQuery(`SELECT count(*) AS n FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice';`)).body?.[0];
check('DOWN', 'PRE restaurado (constraint ausente)', Number(postRbk?.n) === 0, JSON.stringify(postRbk));
const reapplyFinal = await mgmtQuery(MIG);
check('DOWN', 're-aplicación final (estado endurecido al cierre)', reapplyFinal.ok, JSON.stringify(reapplyFinal.body).slice(0, 120));

/* ═══ NET-ZERO: cero residuos ═══ */
console.log('\n== NET-ZERO ==');
const zero = (await mgmtQuery(`
  SELECT (SELECT count(*) FROM public.receipts WHERE reference_doc LIKE 'GAP-%' OR reference_doc LIKE 'H1-%' OR reference_doc LIKE 'H2-%'
      OR reference_doc LIKE 'H3-%' OR reference_doc LIKE 'H4-%' OR reference_doc LIKE 'H5-%' OR reference_doc LIKE 'H6-%'
      OR reference_doc LIKE 'H7-%' OR reference_doc LIKE 'H8-%') AS residuos;`)).body?.[0];
check('NET-ZERO', 'cero recepciones residuales de la batería (todas en BEGIN…ROLLBACK)',
  Number(zero?.residuos) === 0, JSON.stringify(zero));

const evidenceDir = join(REPO, 'docs', 'audits', 'ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(join(evidenceDir, 'supplier-protection-battery-e2e.json'), JSON.stringify(out, null, 2));
console.log(`\nEvidencia: docs/audits/ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001/evidence/supplier-protection-battery-e2e.json`);
process.exit(summary() ? 0 : 1);
