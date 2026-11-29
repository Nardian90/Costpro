#!/usr/bin/env node
/**
 * cp-master-c2-apply-prod.mjs — CP-MASTER-001 (V2) · Ciclo 2.
 * ───────────────────────────────────────────────────────────────────────────
 * Aplica a PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) la migración del fix
 * de vales 20261129120000_cp_fin_fix_vale_posting.sql (PR #1752 FUSIONADO en
 * main 292152c90) UNA SOLA VEZ (regla de oro §11g), por el canal gobernado:
 *   · guard scripts/lib/assert-not-production.mjs con doble flag explícito;
 *   · PRE: estado previo (trigger, cuerpo del motor, fin_record_skip, conteos
 *     de fin_entries/fin_movements/fin_posting_errors) + detección de «ya
 *     aplicada» (idempotente — si las marcas están, se SALTA);
 *   · aplicación UNA SOLA VEZ + NOTIFY pgrst (recarga PostgREST);
 *   · POST: marcas re-ejecutables (--check) con verificación fail-closed:
 *     trigger UPDATE OF status,total_cost · motor con SKIP_SIN_EFECTOS +
 *     resolved_at · fin_record_skip sin EXECUTE público · CONTEOS DE DATOS
 *     INTACTOS (la migración NO toca filas).
 *
 *   Check producción: node scripts/cp-master-c2-apply-prod.mjs --check
 *   Aplicación:      ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                     node scripts/cp-master-c2-apply-prod.mjs
 * Expediente: docs/audits/CP-MASTER-001/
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
const MIG_FILE = 'supabase/migrations/20261129120000_cp_fin_fix_vale_posting.sql';

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }

const checkOnly = process.argv.includes('--check');
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'cp-master-c2-apply-prod.mjs' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

const sqlPath = join(REPO, MIG_FILE);
const fileSha = createHash('sha256').update(readFileSync(sqlPath)).digest('hex');
console.log(`[sha256] ${MIG_FILE}\n  ${fileSha}`);

/* ── PRE: estado previo en producción (read-only) ───────────────────────── */
const pre = await runSql(`
  SELECT
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      WHERE c.relname='issue_slips' AND t.tgname='fin_trg_issue_slips' AND NOT t.tgisinternal) AS trigger_def,
    (SELECT pg_get_functiondef('public.fin_post_document(text,uuid,text,uuid,uuid,uuid)'::regprocedure)
       LIKE '%SKIP_SIN_EFECTOS%') AS motor_con_skip,
    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='fin_record_skip') AS fin_record_skip,
    (SELECT count(*)::int FROM fin_entries) AS fin_entries,
    (SELECT count(*)::int FROM fin_movements) AS fin_movements,
    (SELECT count(*)::int FROM fin_posting_errors) AS fin_posting_errors;
`);
console.log('\n=== PRE (evidencia del estado previo en producción) ===');
const p = pre[0];
console.log(JSON.stringify({ trigger_def: (p.trigger_def||'').slice(0,110), motor_con_skip: p.motor_con_skip, fin_record_skip: p.fin_record_skip, fin_entries: p.fin_entries, fin_movements: p.fin_movements, fin_posting_errors: p.fin_posting_errors }, null, 1));

/* ── Marcas POST re-ejecutables ─────────────────────────────────────────── */
async function checkMarks() {
  const post = await runSql(`
    SELECT
      (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        WHERE c.relname='issue_slips' AND t.tgname='fin_trg_issue_slips' AND NOT t.tgisinternal) AS trigger_def,
      (SELECT pg_get_functiondef('public.fin_post_document(text,uuid,text,uuid,uuid,uuid)'::regprocedure)
         LIKE '%SKIP_SIN_EFECTOS%') AS motor_con_skip,
      (SELECT pg_get_functiondef('public.fin_post_document(text,uuid,text,uuid,uuid,uuid)'::regprocedure)
         LIKE '%resolved_at = now()%') AS motor_resuelve_skips,
      (SELECT pg_get_functiondef('public.fin_post_document(text,uuid,text,uuid,uuid,uuid)'::regprocedure)
         LIKE '%advisory_xact_lock%') AS motor_con_lock,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname='fin_record_skip') AS fin_record_skip,
      (SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='public' AND p.proname='fin_record_skip')
        THEN NOT has_function_privilege('anon', 'public.fin_record_skip(text, uuid, text, uuid, text, text)', 'EXECUTE')
        ELSE false END) AS sin_execute_anon,
      (SELECT count(*)::int FROM fin_entries) AS fin_entries,
      (SELECT count(*)::int FROM fin_movements) AS fin_movements,
      (SELECT count(*)::int FROM fin_posting_errors) AS fin_posting_errors;
  `);
  const q = post[0];
  const marks = {
    trigger_con_costo: /UPDATE OF status,\s*total_cost/.test(q.trigger_def || ''),
    motor_registra_skip: q.motor_con_skip === true,
    motor_resuelve_skips: q.motor_resuelve_skips === true,
    motor_con_lock: q.motor_con_lock === true,
    fin_record_skip_presente: Number(q.fin_record_skip) === 1,
    fin_record_skip_sin_execute_anon: q.sin_execute_anon === true,
    datos_intactos_fin_entries: Number(q.fin_entries) === Number(p.fin_entries),
    datos_intactos_fin_movements: Number(q.fin_movements) === Number(p.fin_movements),
    sin_errores_nuevos: Number(q.fin_posting_errors) === Number(p.fin_posting_errors),
  };
  let allOk = true;
  for (const [k, ok] of Object.entries(marks)) {
    if (!ok) allOk = false;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${k}`);
  }
  return allOk;
}

if (p.motor_con_skip === true && p.fin_record_skip >= 1) {
  console.log('\n→ Fix YA APLICADO en producción (motor con SKIP + fin_record_skip presentes). Nada que hacer.');
  const ok = await checkMarks();
  process.exit(ok ? 0 : 1);
}

console.log('\nDestino: wthkddeleylijmonclxg (PRODUCCIÓN CostproBD)');

if (checkOnly) {
  console.log('\n== --check (no escribe) ==');
  const ok = await checkMarks();
  console.log(ok ? '\nCHECK OK — fix presente en producción.' : '\nCHECK: marcas ausentes (migración NO aplicada en producción).');
  process.exit(ok ? 0 : 1);
}

console.log('\n== Aplicando (UNA SOLA VEZ) ==');
try {
  await runSql(readFileSync(sqlPath, 'utf8'));
  console.log('SQL ejecutado sin error.');
} catch (e) {
  console.error(`FALLO al aplicar: ${String(e.message).slice(0, 400)}`);
  process.exit(1);
}

console.log('\n== Recarga PostgREST (mecanismo canónico) ==');
await runSql("NOTIFY pgrst, 'reload schema';");
console.log("NOTIFY pgrst 'reload schema' enviado.");

console.log('\n== POST: verificación de marcas ==');
const okNow = await checkMarks();
if (!okNow) { console.error('FALLO: marcas ausentes tras aplicar. DETENER y diagnosticar (rollback disponible).'); process.exit(1); }

console.log(`\nDATOS INTACTOS: fin_entries=${p.fin_entries} · fin_movements=${p.fin_movements} · fin_posting_errors=${p.fin_posting_errors} (PRE→POST idénticos; la migración no toca filas).`);
console.log('\n→ Fix de vales aplicado y verificado en producción (reintento por costo + fin del fallo silencioso).');
console.log('   Los 4 vales históricos NO se tocaron: regularización pendiente de G2-M13.');
