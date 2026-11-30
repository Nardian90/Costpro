#!/usr/bin/env node
/**
 * CP-FIN-SUBMAYOR-001 — Aplicación gobernada §11g a PRODUCCIÓN.
 * Migra: supabase/migrations/20261130120000_cp_fin_submayor.sql
 * Destino: CostproBD (wthkddeleylijmonclxg) — UNA SOLA VEZ (regla de oro §11g).
 * ─────────────────────────────────────────────────────────────────────────────
 * Autorización: propietario 2026-12-01 tras CP-FIN-SUBMAYOR-REVIEW-001
 * (matriz CONFIRMADA en las 6 dimensiones — docs/audits/
 * 2026-11-30-cp-fin-submayor-review/REVISION.md) con la instrucción explícita
 * «Aplicar la migración 20261130120000 a producción (flujo §11g)». El SQL
 * aplicado INCLUYE el pulido R5 (universo del indicador Equilibrio) aprobado
 * en la misma autorización.
 *
 * Patrón canónico §11g (misma mecánica certificada R-05/R-26/R-03/FASE 4):
 *   · guard scripts/lib/assert-not-production.mjs (CP-INFRA-019) doble flag
 *     ALLOW_PROD=read-only + ALLOW_PROD_WRITE=I_UNDERSTAND;
 *   · guard de DESTINO REAL (projectRef de la Management API certificado);
 *   · PRE read-only: precondiciones del DO-guard, funciones NO presentes,
 *     SALVA de conteos de las 5 tablas fin_* y SUPERFICIE de funciones fin_%;
 *   · aplicación ÚNICA (lote del archivo completo, BEGIN/COMMIT interno,
 *     sin reintentos) + NOTIFY pgrst 'reload schema';
 *   · POST fail-closed: 15 marcas re-ejecutables (firmas, ACL service_role
 *     exclusiva, STABLE/SECURITY DEFINER/search_path, gate F2, FIN-015,
 *     FIN-009, fixes R1/R2/R5, comentarios, datos intactos delta=0,
 *     superficie +3 exactas).
 *   · idempotente: si las 3 funciones ya existen, NO re-aplica (salta a POST).
 *
 * Uso:
 *   ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *   node scripts/fin-submayor-apply-prod.mjs [--check]
 * Expediente: docs/audits/2026-12-01-cp-fin-submayor-produccion/
 */
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');
loadEnv({ path: join(REPO, '.env') });

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const CHECK_ONLY = process.argv.includes('--check');
const MIGRATION = 'supabase/migrations/20261130120000_cp_fin_submayor.sql';
const ROLLBACK = 'supabase/rollbacks/20261130120000_rollback_cp_fin_submayor.sql';
const SALVA_TABLES = ['fin_entries', 'fin_movements', 'fin_categories', 'fin_rule_versions', 'fin_posting_errors'];

if (!TOKEN) { console.error('[fin-submayor-§11g] FALLO: SUPABASE_ACCESS_TOKEN requerido.'); process.exit(2); }

// GUARD CP-INFRA-019 — destino REAL (producción) + doble flag del operador.
const prodUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || `https://${PROD_REF}.supabase.co`;
assertNotProduction({ mode: 'write', url: prodUrl, context: 'fin-submayor-apply-prod.mjs' });
assertNotProduction({ mode: 'write', projectRef: PROD_REF, context: 'fin-submayor-apply-prod.mjs' });

const MIG_PATH = join(REPO, MIGRATION);
if (!existsSync(MIG_PATH)) { console.error(`[fin-submayor-§11g] FALLO: migración ausente ${MIGRATION}`); process.exit(2); }
const migSha = createHash('sha256').update(readFileSync(MIG_PATH)).digest('hex');
console.log(`[fin-submayor-§11g] migración ${MIGRATION}`);
console.log(`[fin-submayor-§11g] sha256: ${migSha}`);
console.log(`[fin-submayor-§11g] rollback disponible: ${existsSync(join(REPO, ROLLBACK)) ? 'SÍ' : 'NO'}`);

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}

// ── PRE (read-only): precondiciones + estado previo ─────────────────────────
const PRE_SQL = `SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('fin_get_category_detail','fin_active_generation','can_manage_store_as')) AS base_fns,
  (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='fin_movements' AND column_name='currency_origin')) AS col_currency_origin,
  (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='fin_entries' AND column_name='generation_id')) AS col_generation_id,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('fin_get_subledger','fin_get_entry_detail','fin_get_entries_for_document')) AS submayor_fns`;

const pre = (await runSql(PRE_SQL))[0];
console.log(`[fin-submayor-§11g] PRE: base_fns=${pre.base_fns} (esperado 3) · currency_origin=${pre.col_currency_origin} · generation_id=${pre.col_generation_id}`);
if (pre.base_fns !== 3 || pre.col_currency_origin !== true || pre.col_generation_id !== true) {
  console.error('[fin-submayor-§11g] FALLO: precondiciones del DO-guard ausentes en producción — NO se aplica.');
  process.exit(1);
}
if (pre.submayor_fns > 0 && CHECK_ONLY) {
  console.log(`[fin-submayor-§11g] PRE: las 3 funciones YA existen (${pre.submayor_fns}/3) — en --check se verifica estado POST.`);
}
console.log('[fin-submayor-§11g] PRE: precondiciones OK.');

// ── SALVA read-only: conteos + superficie fin_% (delta cero esperado) ───────
const salvaSql = `SELECT ${SALVA_TABLES.map((t) => `(SELECT count(*) FROM public.${t}) AS ${t}`).join(', ')}`;
const salvaPre = (await runSql(salvaSql))[0];
console.log(`[fin-submayor-§11g] SALVA conteos PRE: ${JSON.stringify(salvaPre)}`);
const surfaceSql = `SELECT coalesce(string_agg(p.proname || '/' || p.pronargs, ',' ORDER BY p.proname, p.pronargs), '') AS surface
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.proname LIKE 'fin\\_%' ESCAPE '\\'`;
const surfacePre = (await runSql(surfaceSql))[0].surface ?? '';
console.log(`[fin-submayor-§11g] SALVA superficie fin_* PRE: ${surfacePre.split(',').filter(Boolean).length} funciones`);

// ¿La versión instalada (si existe) ya es la FINAL (con pulido R5)?
const r5Presente = (await runSql(`SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.prosrc LIKE '%PULIDO R5%') AS ok`))[0].ok === true;

// ── APLICACIÓN (UNA vez; CREATE OR REPLACE permite actualizar la versión) ──
let applied = false;
if (!CHECK_ONLY) {
  if (pre.submayor_fns === 3 && r5Presente) {
    console.log('[fin-submayor-§11g] Las 3 funciones ya existen en su versión FINAL (R5 incluido) — NO se re-aplica; se verifica POST.');
  } else if (pre.submayor_fns > 0 && pre.submayor_fns < 3) {
    console.error(`[fin-submayor-§11g] FALLO: estado parcial (${pre.submayor_fns}/3 funciones) — abortado, sin reintentos a ciegas.`);
    process.exit(1);
  } else {
    const motivo = pre.submayor_fns === 0
      ? 'instalación inicial de las 3 funciones'
      : 'ACTUALIZACIÓN de versión (pre-R5 → final con pulido R5; misma migración, CREATE OR REPLACE, lote único)';
    const sql = readFileSync(MIG_PATH, 'utf8');
    console.log(`[fin-submayor-§11g] APLICANDO a PRODUCCIÓN ${PROD_REF} (UNA SOLA VEZ, guard doble flag) — ${motivo}...`);
    await runSql(sql);
    applied = true;
    console.log('[fin-submayor-§11g] Lote aplicado sin error.');
    await runSql("NOTIFY pgrst, 'reload schema';");
    console.log("[fin-submayor-§11g] NOTIFY pgrst 'reload schema' enviado.");
  }
} else {
  console.log(`[fin-submayor-§11g] --check: SOLO verificación, sin escritura. Versión instalada: ${pre.submayor_fns === 3 ? (r5Presente ? 'FINAL (R5)' : 'pre-R5 (R1/R2)') : pre.submayor_fns === 0 ? 'ausente' : 'parcial'}.`);
}

// ── POST fail-closed: 15 marcas re-ejecutables ──────────────────────────────
const SIG_SUB = 'public.fin_get_subledger(uuid, date, date, text, text, text, text, text, text, text, integer, integer, uuid)';
const SIG_DET = 'public.fin_get_entry_detail(uuid, uuid)';
const SIG_DOC = 'public.fin_get_entries_for_document(uuid, text, uuid, uuid)';
const aclCheck = (sig) => `(SELECT NOT has_function_privilege('anon', '${sig}', 'EXECUTE')
   AND NOT has_function_privilege('authenticated', '${sig}', 'EXECUTE')
   AND NOT has_function_privilege('public', '${sig}', 'EXECUTE')
   AND has_function_privilege('service_role', '${sig}', 'EXECUTE'))`;
const defCheck = (name) => `(SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname='${name}' AND p.prosecdef AND p.provolatile='s'
     AND array_to_string(p.proconfig, ',') LIKE '%search_path%')`;
const gateCheck = (name) => `(SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname='${name}'
     AND p.prosrc LIKE '%ERR_UNAUTHORIZED%'
     AND p.prosrc LIKE '%is_admin_check%'
     AND p.prosrc LIKE '%can_manage_store_as%')`;
const commentCheck = (sig) => `(SELECT obj_description('${sig}'::regprocedure, 'pg_proc') LIKE '%CP-FIN-SUBMAYOR-001%')`;

const MARKS = {
  firma_subledger_13args: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.pronargs=13))`,
  firma_detail_2args: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_entry_detail' AND p.pronargs=2))`,
  firma_document_4args: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_entries_for_document' AND p.pronargs=4))`,
  acl_subledger_service_role: aclCheck(SIG_SUB),
  acl_detail_service_role: aclCheck(SIG_DET),
  acl_document_service_role: aclCheck(SIG_DOC),
  definer_stable_searchpath_x3: `(SELECT (${defCheck('fin_get_subledger')}) AND (${defCheck('fin_get_entry_detail')}) AND (${defCheck('fin_get_entries_for_document')}))`,
  gate_f2_x3: `(SELECT (${gateCheck('fin_get_subledger')}) AND (${gateCheck('fin_get_entry_detail')}) AND (${gateCheck('fin_get_entries_for_document')}))`,
  fin015_generacion_activa: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname IN ('fin_get_subledger','fin_get_entries_for_document') AND p.prosrc LIKE '%fin_active_generation(p_store_id)%'))`,
  fin009_monedas_homogeneas: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.prosrc LIKE '%coalesce(l.currency_origin, l.currency) AS moneda%'))`,
  fix_r1_from_comprobacion: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_entry_detail' AND p.prosrc LIKE '%INTO v_debe, v_haber%FROM public.fin_movements m%WHERE m.entry_id = p_entry_id%'))`,
  fix_r2_ventana_canonica: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.prosrc LIKE '%ORDER BY l.economic_date, l.posted_at, l.entry_id, l.id%'))`,
  fix_r5_equilibrio_visible: `(SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.prosrc LIKE '%WHERE m.entry_id IN (SELECT entry_id FROM lines)%' AND p.prosrc LIKE '%PULIDO R5%'))`,
  comentarios_expediente: `(SELECT (${commentCheck(SIG_SUB)}) AND (${commentCheck(SIG_DET)}) AND (${commentCheck(SIG_DOC)}))`,
};

let failed = 0;
for (const [name, q] of Object.entries(MARKS)) {
  const rows = await runSql(`SELECT (${q}) AS ok`);
  const ok = rows?.[0]?.ok === true;
  console.log(`  ${ok ? 'OK ' : 'FALLO'} — ${name}`);
  if (!ok) failed++;
}

// ── POST: datos intactos (delta 0) + superficie (+3 exactas, 0 removidas) ───
const salvaPost = (await runSql(salvaSql))[0];
const deltaOk = SALVA_TABLES.every((t) => Number(salvaPost[t]) === Number(salvaPre[t]));
console.log(`  ${deltaOk ? 'OK ' : 'FALLO'} — datos_intactos_delta0 (PRE ${JSON.stringify(salvaPre)} → POST ${JSON.stringify(salvaPost)})`);
if (!deltaOk) failed++;

const surfacePost = (await runSql(surfaceSql))[0].surface ?? '';
const preSet = new Set(surfacePre.split(',').filter(Boolean));
const postSet = new Set(surfacePost.split(',').filter(Boolean));
const added = [...postSet].filter((x) => !preSet.has(x));
const removed = [...preSet].filter((x) => !postSet.has(x));
const EXPECTED_ADDED = ['fin_get_entry_detail/2', 'fin_get_entries_for_document/4', 'fin_get_subledger/13'];
// PRE sin las 3 → deben añadirse EXACTAMENTE esas 3; PRE con ellas → nada
// entra ni sale (CREATE OR REPLACE no altera la superficie).
const surfaceOk = removed.length === 0
  && added.every((x) => EXPECTED_ADDED.includes(x))
  && (pre.submayor_fns === 3 ? added.length === 0 : added.length === EXPECTED_ADDED.length);
console.log(`  ${surfaceOk ? 'OK ' : 'FALLO'} — superficie_fin_+3_exactas (añadidas: ${JSON.stringify(added.sort())} · removidas: ${JSON.stringify(removed)})`);
if (!surfaceOk) failed++;

const total = Object.keys(MARKS).length + 2;
if (failed > 0) {
  console.error(`[fin-submayor-§11g] ${failed} marca(s) en FALLO de ${total} en PRODUCCIÓN — estado NO vigente.`);
  process.exit(1);
}
console.log(`[fin-submayor-§11g] ${total}/${total} marcas OK${applied ? ' — aplicada UNA VEZ y verificada en producción' : ` (estado POST verificado${CHECK_ONLY ? ' en --check' : ' — ya vigente'})`}.`);
