#!/usr/bin/env node
/**
 * archsec-f3-apply-prod.mjs — ADNEGOCIO-ARCH-SEC-F3-001 · FASE D (§11g).
 * ───────────────────────────────────────────────────────────────────────────
 * Aplica a PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) el endurecimiento ACL
 * de public.audit_events (cierre H-03, P2) UNA SOLA VEZ (regla de oro §11g),
 * por el canal gobernado (patrón CP-INFRA-019 / cpsec-fx-apply-prod.mjs):
 *   · guard scripts/lib/assert-not-production.mjs con doble flag explícito;
 *   · PRE: captura del estado previo (RLS, FORCE, grants, políticas, nº filas,
 *     hash de contenido) + detección de «ya aplicada» (idempotente);
 *   · aplicación UNA SOLA VEZ + NOTIFY pgrst (recarga PostgREST);
 *   · POST: verificación de 8 marcas re-ejecutables (--check);
 *   · sondeos REST read-only PRE/POST (anon debe quedar 401; service_role 200);
 *   · registro en public.production_migration_ledger (solo-adición, idempotente:
 *     solo INSERTa si no existe fila de esta versión) — autorizado por el
 *     propietario dentro del alcance exclusivo ARCH-SEC-F3 (mandato §6).
 *
 *   Check producción: ALLOW_PROD=read-only node scripts/archsec-f3-apply-prod.mjs --check
 *   Aplicación:      ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                     node scripts/archsec-f3-apply-prod.mjs
 * Expediente: docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/
 * ───────────────────────────────────────────────────────────────────────────
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SR_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');
const MIG_FILE = 'supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql';
const LEDGER_VERSION = '20261210130000';
const T = 'audit_events';
const COLS = `id::text, coalesce(tx_id::text,''), actor_id::text, coalesce(role,''),
  coalesce(tenant_id::text,''), coalesce(store_id::text,''), action, payload_hash,
  coalesce(previous_event_hash,''), coalesce(utc_timestamp::text,''), event_hash, seq_id::text`;

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }

const checkOnly = process.argv.includes('--check');
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'archsec-f3-apply-prod.mjs' });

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
async function restProbe(key, label) {
  const res = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/${T}?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const body = await res.text();
  return { sonda: label, http: res.status, body_head: body.slice(0, 140) };
}

const sqlPath = join(REPO, MIG_FILE);
const fileSha = createHash('sha256').update(readFileSync(sqlPath)).digest('hex');
console.log(`[sha256] ${MIG_FILE}\n  ${fileSha}`);

/* ── PRE: estado previo en producción (read-only) ───────────────────────── */
const pre = (await runSql(`
  SELECT
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = '${T}' AND n.nspname = 'public' AND c.relkind = 'r') AS tabla_existe,
    (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = '${T}' AND n.nspname = 'public') AS rls_on,
    (SELECT c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = '${T}' AND n.nspname = 'public') AS force_rls,
    (SELECT count(*) FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon,
    (SELECT count(*) FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='authenticated') AS grants_auth,
    (SELECT count(*) FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='PUBLIC') AS grants_public,
    (SELECT count(*) FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='service_role') AS grants_sr,
    (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
    (SELECT count(*)::int FROM public.${T}) AS filas,
    (SELECT md5(coalesce(string_agg(concat_ws('|', ${COLS}), E'\\n' ORDER BY id), 'EMPTY'))
      FROM public.${T}) AS content_hash;
`))[0];
console.log('\n=== PRE (evidencia del estado previo en producción) ===');
console.log(JSON.stringify(pre, null, 1));

if (!pre.tabla_existe) {
  console.error('\nFALLO: la tabla NO existe en producción — nada que endurecer. Abortando (unexpected).');
  process.exit(1);
}
const preSondas = {
  anon: ANON_KEY ? await restProbe(ANON_KEY, 'anon REST PRE') : null,
  service_role: SR_KEY ? await restProbe(SR_KEY, 'service_role REST PRE') : null,
};
console.log('Sondas REST PRE:', JSON.stringify(preSondas));

/* ── Marcas POST re-ejecutables ─────────────────────────────────────────── */
async function checkMarks() {
  const post = (await runSql(`
    SELECT
      (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname='${T}' AND n.nspname='public') AS rls_on,
      (SELECT count(*) FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon,
      (SELECT count(*) FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='authenticated') AS grants_auth,
      (SELECT count(*) FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='PUBLIC') AS grants_public,
      (SELECT count(*) FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='service_role') AS grants_sr,
      (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
      (SELECT count(*)::int FROM public.${T}) AS filas,
      (SELECT md5(coalesce(string_agg(concat_ws('|', ${COLS}), E'\\n' ORDER BY id), 'EMPTY'))
        FROM public.${T}) AS content_hash,
      (SELECT obj_description('${T}'::regclass, 'pg_class') LIKE '%EXCLUSIVAMENTE PRIVADA%') AS comment_doc;
  `))[0];
  const marks = {
    rls_habilitada: post.rls_on === true,
    grants_anon_cero: Number(post.grants_anon) === 0,
    grants_authenticated_cero: Number(post.grants_auth) === 0,
    grants_public_cero: Number(post.grants_public) === 0,
    politicas_cero: Number(post.politicas) === 0,
    grants_service_role_intactos: Number(post.grants_sr) === Number(pre.grants_sr),
    filas_conservadas: Number(post.filas) === Number(pre.filas),
    hash_datos_intacto: post.content_hash === pre.content_hash,
    comment_documental: post.comment_doc === true,
  };
  let allOk = true;
  for (const [k, ok] of Object.entries(marks)) {
    if (!ok) allOk = false;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${k}`);
  }
  return { allOk, post };
}

if (pre.rls_on && Number(pre.grants_anon) === 0 && Number(pre.grants_auth) === 0 && Number(pre.politicas) === 0) {
  console.log('\n→ Endurecimiento YA APLICADO en producción (RLS on + grants revocados + 0 políticas). Nada que hacer.');
  const { allOk } = await checkMarks();
  process.exit(allOk ? 0 : 1);
}

console.log('\nDestino: wthkddeleylijmonclxg (PRODUCCIÓN CostproBD)');

if (checkOnly) {
  console.log('\n== --check (no escribe) ==');
  const { allOk } = await checkMarks();
  console.log(allOk ? '\nCHECK OK — endurecimiento presente en producción.'
                   : '\nCHECK: marcas ausentes (migración NO aplicada en producción).');
  process.exit(allOk ? 0 : 1);
}

console.log('\n== Aplicando (UNA SOLA VEZ) ==');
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

console.log('\n== POST: verificación de marcas ==');
const { allOk, post } = await checkMarks();
if (!allOk) { console.error('FALLO: marcas ausentes tras aplicar. DETENER y diagnosticar.'); process.exit(1); }

/* ── Sondas REST POST (read-only) ───────────────────────────────────────── */
await new Promise(r => setTimeout(r, 2000));
const postSondas = {
  anon: ANON_KEY ? await restProbe(ANON_KEY, 'anon REST POST') : null,
  service_role: SR_KEY ? await restProbe(SR_KEY, 'service_role REST POST') : null,
};
console.log('Sondas REST POST:', JSON.stringify(postSondas));
const anonBloqueado = postSondas.anon
  ? ((postSondas.anon.http === 401 || postSondas.anon.http === 403)
     && /permission denied|42501/i.test(postSondas.anon.body_head))
  : null;
console.log(`  ${anonBloqueado ? 'OK  ' : 'WARN'} anon REST bloqueado (401/42501): ${anonBloqueado}`);

/* ── Registro en production_migration_ledger (§11g paso 2, idempotente) ── */
console.log('\n== Registro en production_migration_ledger ==');
const yaExiste = (await runSql(
  `SELECT count(*)::int AS n FROM public.production_migration_ledger WHERE version='${LEDGER_VERSION}'`
))[0].n;
if (yaExiste === 0) {
  await runSql(`
    INSERT INTO public.production_migration_ledger
      (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
    VALUES (
      '${LEDGER_VERSION}',
      '${MIG_FILE}',
      '${fileSha}',
      now(),
      'management_api',
      'docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/ (canal §11g)',
      'owner_authorized:arch-sec-f3',
      'applied',
      'ARCH-SEC-F3 cierre H-03 (P2): endurecimiento public.audit_events — REVOKE ALL a anon/authenticated/PUBLIC, DROP 3 políticas PERMISSIVE contradictorias, RLS sin policies (deny-all), 0 DML, filas/hash intactos, canales privilegiados (postgres/service_role bypassrls) conservados.'
    );`);
  console.log('Fila INSERTada en el ledger (solo-adición).');
} else {
  console.log('Ya existe fila del ledger para esta versión — no se duplica.');
}

console.log(`\nDatos INTACTOS: ${pre.filas} filas, hash ${String(pre.content_hash).slice(0, 12)}… PRE→POST idéntico.`);
console.log('\n→ Endurecimiento H-03 aplicado y verificado en producción (superficie exclusivamente privada).');
console.log(JSON.stringify({ pre, post, preSondas, postSondas }, null, 1));
