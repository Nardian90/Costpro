#!/usr/bin/env node
/**
 * archsec-d1d4-apply-prod.mjs — ADNEGOCIO-ARCH-SEC-D1-D4-001 · FASE 7 (§11g).
 * ───────────────────────────────────────────────────────────────────────────
 * Aplica a PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) el endurecimiento
 * D1-D4 del dominio Servicios Recibidos UNA SOLA VEZ (regla de oro §11g), por
 * el canal gobernado (patrón CP-INFRA-019 / archsec-f3-apply-prod.mjs):
 *   · guard scripts/lib/assert-not-production.mjs con doble flag explícito;
 *   · PRE: captura del estado previo (políticas D1/D2/D4, RPC D3, contrato,
 *     nº filas) + detección de «ya aplicada» (idempotente);
 *   · preflight fail-closed: aborta si el PRE no coincide con lo esperado;
 *   · aplicación UNA SOLA VEZ (transaccional, verificación interna fail-closed)
 *     + NOTIFY pgrst (recarga PostgREST);
 *   · POST: verificación de marcas re-ejecutables (--check);
 *   · registro en public.production_migration_ledger (solo-adición, idempotente)
 *     con sha256 del artefacto aplicado, con verificación final tras el INSERT.
 *
 *   v2 (2026-12-11, corrección post-aplicación del ciclo CLOSURE): (a) el POST
 *   de marcas ya NO incluye «ledger_sin_duplicar» antes del INSERT (era una
 *   marca evaluada antes de poder cumplirse — abortaba sin registrar el ledger
 *   pese a 13/13 marcas funcionales OK); (b) la rama «YA APLICADO» recupera el
 *   registro §11g si la fila del ledger está ausente (INSERT idempotente).
 *
 *   Check producción: ALLOW_PROD=read-only node scripts/archsec-d1d4-apply-prod.mjs --check
 *   Aplicación:      ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                     node scripts/archsec-d1d4-apply-prod.mjs --target prod --confirm-prod
 * Expediente: docs/audits/ADNEGOCIO-ARCH-SEC-D1-D4-001/
 * ───────────────────────────────────────────────────────────────────────────
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');
const MIG_FILE = 'supabase/migrations/20261211120000_arch_sec_d1_d4_received_services_hardening.sql';
const LEDGER_VERSION = '20261211120000';

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }

const checkOnly = process.argv.includes('--check');
const confirm = process.argv.includes('--confirm-prod');
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'archsec-d1d4-apply-prod.mjs' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

const sqlPath = join(REPO, MIG_FILE);
const fileSha = createHash('sha256').update(readFileSync(sqlPath)).digest('hex');
console.log(`[sha256] ${MIG_FILE}\n  ${fileSha}`);

const PREQ = `
  SELECT
    (SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_reception_links' AND pol.polname='srl_insert_authenticated') AS wc_srl,
    (SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_cost_distributions' AND pol.polname='scd_insert_authenticated') AS wc_scd,
    (SELECT pg_get_expr(pol.polqual, pol.polrelid) FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_production_order_links' AND pol.polname='spol_read') AS us_spol,
    (SELECT p.prosrc LIKE '%rsx.store_id = p_store_id%' FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_acotado,
    (SELECT pg_get_function_identity_arguments(p.oid) FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_args,
    (SELECT pg_get_function_result(p.oid) FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_ret,
    (SELECT p.prosecdef FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_sd,
    (SELECT array_to_string(p.proconfig, ';') FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_sp,
    (SELECT array_to_string(p.proacl::text[], ',') FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_acl,
    (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('service_reception_links','service_cost_distributions','service_production_order_links')
        AND pol.polname IN ('srl_select_authenticated','srl_update_deny','srl_delete_deny','scd_select_authenticated',
            'scd_update_deny','scd_delete_deny','spol_write')) AS preservadas,
    (SELECT count(*) FROM public.service_reception_links) AS filas_srl,
    (SELECT count(*) FROM public.service_cost_distributions) AS filas_scd,
    (SELECT count(*) FROM public.service_production_order_links) AS filas_spol,
    (SELECT count(*)::int FROM public.production_migration_ledger WHERE version='${LEDGER_VERSION}') AS ledger_ya;
`;

/* ── PRE: estado previo en producción (read-only) ───────────────────────── */
const pre = (await runSql(PREQ))[0];
console.log('\n=== PRE (evidencia del estado previo en producción) ===');
console.log(JSON.stringify({
  wc_srl: pre.wc_srl, wc_scd: pre.wc_scd, us_spol: pre.us_spol, rpc_acotado: pre.rpc_acotado,
  rpc_args: pre.rpc_args, rpc_sd: pre.rpc_sd, rpc_sp: pre.rpc_sp, rpc_acl: pre.rpc_acl,
  preservadas: pre.preservadas, filas: [pre.filas_srl, pre.filas_scd, pre.filas_spol], ledger_ya: pre.ledger_ya,
}, null, 1));

/* ── Registro §11g en production_migration_ledger (solo-adición, idempotente) ─ */
async function insertLedgerRow() {
  await runSql(`
    INSERT INTO public.production_migration_ledger
      (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
    VALUES (
      '${LEDGER_VERSION}',
      '${MIG_FILE}',
      '${fileSha}',
      now(),
      'management_api',
      'docs/audits/ADNEGOCIO-ARCH-SEC-D1-D4-001/ (canal §11g)',
      'owner_authorized:security-cycle-closure',
      'applied',
      'ARCH-SEC-D1-D4 cierre D1-D4 (derivados F1+F2): WITH CHECK bilateral en srl_insert_authenticated (D1) y scd_insert_authenticated (D2), spol_read acotada por tienda (D4), RPC get_product_cost_analysis con acote de tienda en el propio join de scd (D3). Contrato del RPC (firma/SD/search_path/ACL) verificado PRE=POST. Cero DML. Filas intactas.'
    );`);
}

if (pre.rpc_acotado === true && String(pre.us_spol).includes('has_store_access')) {
  console.log('\n→ Endurecimiento D1-D4 YA APLICADO en producción (RPC acotado + spol acotada).');
  if (Number(pre.ledger_ya) === 0) {
    console.log('   Fila del ledger AUSENTE — recuperación del registro §11g (INSERT idempotente, solo-adición).');
    await insertLedgerRow();
    const ledger = (await runSql(`SELECT count(*)::int AS n FROM public.production_migration_ledger WHERE version='${LEDGER_VERSION}'`))[0];
    console.log(`   Fila registrada (verificación: ${Number(ledger.n)} fila(s) para ${LEDGER_VERSION}).`);
    if (Number(ledger.n) !== 1) { console.error('   FALLO: la fila del ledger no quedó registrada.'); process.exit(1); }
  } else {
    console.log('   Fila del ledger presente — nada que hacer.');
  }
  process.exit(0);
}

console.log('\nDestino: wthkddeleylijmonclxg (PRODUCCIÓN CostproBD)');

if (checkOnly) {
  console.log('\n== --check (no escribe) ==');
  console.log('CHECK: endurecimiento D1-D4 NO aplicado en producción (marcas ausentes).');
  process.exit(1);
}

/* ── Preflight fail-closed: el PRE debe coincidir con lo esperado ───────── */
const preflightOk =
  String(pre.wc_srl).includes('received_services') && !String(pre.wc_srl).includes('receipts') &&
  String(pre.wc_scd).includes('received_services') && !String(pre.wc_scd).includes('receipt_items') &&
  pre.us_spol === 'true' &&
  pre.rpc_acotado === false &&
  pre.rpc_args === 'p_product_id uuid, p_store_id uuid' &&
  pre.rpc_sd === true &&
  String(pre.rpc_sp).includes('pg_catalog') &&
  String(pre.rpc_acl).includes('service_role=X') && String(pre.rpc_acl).includes('postgres=X') &&
  Number(pre.preservadas) === 7 &&
  Number(pre.ledger_ya) === 0;
if (!preflightOk) {
  console.error('\nFALLO PREFLIGHT: el PRE de producción NO coincide con las condiciones esperadas (políticas unilaterales + spol USING true + RPC sin acote + contrato íntegro + ledger vacío). DETENER y documentar la discrepancia — no forzar la migración.');
  process.exit(1);
}
if (!confirm) {
  console.error('\nFALLO: aplicación de producción exige --confirm-prod (doble autorización técnica, §11g).');
  process.exit(2);
}
console.log('PREFLIGHT OK: PRE coincide con lo esperado.');

/* ── Aplicación UNA SOLA VEZ ───────────────────────────────────────────── */
console.log('\n== Aplicando (UNA SOLA VEZ, transaccional con verificación interna fail-closed) ==');
try {
  await runSql(readFileSync(sqlPath, 'utf8'));
  console.log('SQL ejecutado sin error (verificación fail-closed interna superada).');
} catch (e) {
  console.error(`FALLO al aplicar: ${String(e.message).slice(0, 400)}`);
  process.exit(1);
}

console.log('\n== Recarga PostgREST (mecanismo canónico) ==');
await runSql("NOTIFY pgrst, 'reload schema';");
console.log("NOTIFY pgrst 'reload schema' enviado.");

/* ── POST: verificación de marcas re-ejecutables ────────────────────────── */
async function checkMarks() {
  const post = (await runSql(PREQ))[0];
  const marks = {
    d1_bilateral: String(post.wc_srl).includes('receipts') && String(post.wc_srl).includes('received_services'),
    d2_bilateral: String(post.wc_scd).includes('receipt_items') && String(post.wc_scd).includes('received_services'),
    d4_acotada: String(post.us_spol).includes('has_store_access') && post.us_spol !== 'true',
    d3_rpc_acotado: post.rpc_acotado === true,
    firma_intacta: post.rpc_args === pre.rpc_args,
    retorno_intacto: String(post.rpc_ret) === String(pre.rpc_ret),
    security_definer_intacto: post.rpc_sd === true,
    search_path_intacto: String(post.rpc_sp) === String(pre.rpc_sp),
    acl_intacta: String(post.rpc_acl) === String(pre.rpc_acl),
    politicas_preservadas: Number(post.preservadas) === Number(pre.preservadas),
    filas_srl_conservadas: Number(post.filas_srl) === Number(pre.filas_srl),
    filas_scd_conservadas: Number(post.filas_scd) === Number(pre.filas_scd),
    filas_spol_conservadas: Number(post.filas_spol) === Number(pre.filas_spol),
  };
  let allOk = true;
  for (const [k, ok] of Object.entries(marks)) {
    if (!ok) allOk = false;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${k}`);
  }
  return { allOk, post };
}
console.log('\n== POST: verificación de marcas ==');
const { allOk, post } = await checkMarks();
if (!allOk) { console.error('FALLO: marcas ausentes tras aplicar. DETENER y diagnosticar.'); process.exit(1); }

/* ── Registro en production_migration_ledger (§11g paso 2, idempotente) ── */
console.log('\n== Registro en production_migration_ledger ==');
const yaExiste = Number(post.ledger_ya) === 1;
if (!yaExiste) {
  await insertLedgerRow();
  console.log('Fila INSERTada en el ledger (solo-adición).');
} else {
  console.log('Ya existe fila del ledger para esta versión — no se duplica.');
}
console.log('\n== Verificación final del registro ==');
const ledgerFinal = (await runSql(`SELECT count(*)::int AS n FROM public.production_migration_ledger WHERE version='${LEDGER_VERSION}'`))[0];
const ledgerOk = Number(ledgerFinal.n) === 1;
console.log(`  ${ledgerOk ? 'OK  ' : 'FAIL'} ledger_registrado (${ledgerFinal.n} fila(s) para ${LEDGER_VERSION})`);
if (!ledgerOk) { console.error('FALLO: la fila del ledger no quedó registrada.'); process.exit(1); }

console.log(`\nDatos INTACTOS: srl=${pre.filas_srl} scd=${pre.filas_scd} spol=${pre.filas_spol} filas PRE→POST idéntico.`);
console.log('\n→ Endurecimiento D1-D4 aplicado y verificado en producción.');
console.log(JSON.stringify({ pre: { wc_srl: pre.wc_srl, wc_scd: pre.wc_scd, us_spol: pre.us_spol, rpc_acotado: pre.rpc_acotado },
  post: { wc_srl: post.wc_srl, wc_scd: post.wc_scd, us_spol: post.us_spol, rpc_acotado: post.rpc_acotado } }, null, 1));
