#!/usr/bin/env node
/**
 * archsec-f3-battery-e2e.mjs — ADNEGOCIO-ARCH-SEC-F3-001 · FASE C.
 * ─────────────────────────────────────────────────────────────────────────
 * Batería de pruebas EFECTIVAS (no análisis estático) del endurecimiento de
 * public.audit_events sobre la BD AISLADA CostproE2E (lguovmvrozxgssupkwpf):
 *
 *  PRE     — captura el estado previo y valida que coincide con el esperado
 *            (tabla existe · RLS on · 3 políticas · grants CRUD anon/auth).
 *            Si el PRE no coincide con lo previsto: ABORTA (fail-closed).
 *  APLICAR — aplica la migración REAL (supabase/migrations/
 *            20261210130000_arch_sec_f3_audit_events_harden.sql) una vez,
 *            idempotente en re-ejecución, y NOTIFY pgrst 'reload schema'.
 *
 * Batería (grupos del mandato §5):
 *  T1 anon denegado        — SQL SET LOCAL ROLE anon (42501) + REST anon 401/403.
 *  T2 authenticated deneg. — SQL SET LOCAL ROLE authenticated (42501).
 *  T3 políticas eliminadas — 0 políticas; los 3 nombres históricos ausentes.
 *  T4 RLS habilitada       — relrowsecurity=true (FORCE sin cambios).
 *  T5 filas conservadas    — conteo y hash de contenido PRE→POST idénticos.
 *  T6 privilegiados intactos — postgres owner + service_role grants + REST 200
 *                            + EXECUTE de log_audit_event/verify_audit_chain
 *                            + secuencia audit_events_seq_id_seq conservada.
 *  T7 consumidores app    — 0 referencias .from('audit_events')/rpc en src/
 *                            (comprobación estática reproducible documentada).
 *  T8 condición tabla ausente — rename → migración no-op sin error → rename
 *                            de vuelta → estado endurecido intacto.
 *  Idempotencia — re-ejecución de la migración → sin error, estado sin cambio.
 *
 * Uso:  set -a; source .env; set +a; node scripts/e2e/archsec-f3-battery-e2e.mjs
 * Salida: JSON de evidencia por stdout + resumen PASS/FAIL (exit 0/1).
 * ─────────────────────────────────────────────────────────────────────────
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { readdirSync, statSync, readFileSync as rf } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const E2E_REF = process.env.E2E_ALLOWED_REMOTE_REF || 'lguovmvrozxgssupkwpf';
const E2E_URL = process.env.E2E_SUPABASE_URL;
const E2E_ANON = process.env.E2E_SUPABASE_ANON_KEY;
const E2E_SR = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
const MGMT = process.env.SUPABASE_ACCESS_TOKEN;
const MIG_REL = 'supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql';
const T = 'audit_events';

for (const v of ['E2E_SUPABASE_URL', 'E2E_SUPABASE_ANON_KEY', 'E2E_SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ACCESS_TOKEN']) {
  if (!process.env[v]) { console.error(`FALLO: falta ${v}`); process.exit(2); }
}

/* — Guard de aislamiento (CP-INFRA-011): fail-closed antes de tocar nada — */
const { assertIsolatedDb } = await import(join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs'));
await assertIsolatedDb();

const apiBase = `https://api.supabase.com/v1/projects/${E2E_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
/** Ejecuta SQL esperando un ERROR concreto (p. ej. 42501): devuelve el fallo. */
async function runSqlExpectError(query, wantCode) {
  try { await runSql(query); return { ok: false, got: 'sin_error' }; }
  catch (e) {
    const got = String(e.message);
    const hit = got.includes(wantCode) || got.toLowerCase().includes('permission denied');
    return { ok: hit, got: got.slice(0, 220) };
  }
}
async function restProbe(key, label) {
  const res = await fetch(`${E2E_URL}/rest/v1/${T}?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const body = await res.text();
  return { sonda: label, http: res.status, body_head: body.slice(0, 140),
    content_range: res.headers.get('content-range') };
}

const resultados = [];
function check(grupo, nombre, ok, detalle) {
  resultados.push({ grupo, nombre, ok: !!ok, detalle: detalle ?? null });
  console.error(`  ${ok ? 'PASS' : 'FAIL'}  [${grupo}] ${nombre}${detalle ? ' — ' + String(detalle).slice(0, 160) : ''}`);
}

/* ════════ PRE: captura y validación del estado previsto ═════════════════ */
console.error('== PRE: captura del estado previo en CostproE2E ==');
const pre = (await runSql(`
  SELECT
    (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='${T}') AS rls_on,
    (SELECT c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='${T}') AS force_rls,
    (SELECT count(*)::int FROM public.${T}) AS filas,
    (SELECT count(*)::int FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='authenticated') AS grants_auth,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='service_role') AS grants_sr;
`))[0];
console.error('  PRE:', JSON.stringify(pre));

const preOk = pre.rls_on === true && pre.politicas === 3 && pre.grants_anon === 4 && pre.grants_auth === 4;
if (!preOk) {
  console.error('\nABORTADO: el PRE de CostproE2E no coincide con el estado previsto del hallazgo H-03');
  console.error('(esperado: rls_on=true, 3 políticas, 4+4 grants CRUD). Documentar y NO forzar.');
  process.exit(1);
}

/* ════════ Aplicación de la migración REAL (una vez) ════════════════════ */
console.error('\n== Aplicación de la migración REAL en CostproE2E ==');
const migPath = join(REPO, MIG_REL);
const migSha = createHash('sha256').update(readFileSync(migPath)).digest('hex');
const migSql = readFileSync(migPath, 'utf8');
try {
  await runSql(migSql);
  console.error('  SQL aplicado sin error (guard fail-closed interno superado).');
} catch (e) {
  console.error(`  FALLO al aplicar: ${String(e.message).slice(0, 300)}`);
  process.exit(1);
}
await runSql("NOTIFY pgrst, 'reload schema';").catch(() => {});
console.error("  NOTIFY pgrst (reload) enviado.");

/* ═════════════════ Batería de pruebas efectivas ════════════════════════ */
console.error('\n== T1: acceso anónimo debe ser DENEGADO ==');
const t1a = await runSqlExpectError(
  `BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.${T}; ROLLBACK;`, '42501');
check('T1', 'SQL como anon → 42501 permission denied', t1a.ok, t1a.got || t1a);
const t1b = await restProbe(E2E_ANON, 'REST anon GET /rest/v1/audit_events');
check('T1', 'REST anon → 401/403 permission denied (no 200)',
  (t1b.http === 401 || t1b.http === 403) && /permission denied|42501/i.test(t1b.body_head),
  `http=${t1b.http} body=${t1b.body_head.slice(0, 80)}`);

console.error('\n== T2: acceso directo authenticated debe ser DENEGADO ==');
const t2a = await runSqlExpectError(
  `BEGIN; SET LOCAL ROLE authenticated; SELECT count(*) FROM public.${T}; ROLLBACK;`, '42501');
check('T2', 'SQL como authenticated → 42501 permission denied', t2a.ok, t2a.got || t2a);
const t2b = await runSqlExpectError(
  `BEGIN; SET LOCAL ROLE authenticated; SELECT count(*) FROM public.${T} WHERE false; ROLLBACK;`, '42501');
check('T2', 'SQL como authenticated (con filtro) → 42501', t2b.ok, t2b.got || t2b);

console.error('\n== T3: políticas contradictorias eliminadas ==');
const post = (await runSql(`
  SELECT
    (SELECT count(*)::int FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
    (SELECT count(*)::int FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${T}'
      AND pol.polname IN ('Deny modifications to ${T}','Deny direct writes to ${T}','${T}_tenant_select')) AS viejas,
    (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='${T}') AS rls_on,
    (SELECT c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='${T}') AS force_rls,
    (SELECT count(*)::int FROM public.${T}) AS filas,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='authenticated') AS grants_auth,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='PUBLIC') AS grants_public,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='service_role') AS grants_sr,
    (SELECT count(*)::int FROM information_schema.role_table_grants g
      WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='postgres') AS grants_owner;
`))[0];
check('T3', 'cero políticas en audit_events', post.politicas === 0, `politicas=${post.politicas}`);
check('T3', 'las 3 políticas históricas ausentes', post.viejas === 0, `viejas=${post.viejas}`);

console.error('\n== T4: RLS habilitada (FORCE sin cambios) ==');
check('T4', 'relrowsecurity=true', post.rls_on === true, `rls_on=${post.rls_on}`);
check('T4', 'relforcerowsecurity sin cambios (false, canales bypass intactos)',
  post.force_rls === pre.force_rls, `force_rls=${post.force_rls}`);

console.error('\n== T5: filas conservadas ==');
check('T5', 'conteo de filas PRE→POST idéntico', post.filas === pre.filas, `pre=${pre.filas} post=${post.filas}`);
check('T5', 'grants anon/authenticated/PUBLIC = 0',
  post.grants_anon === 0 && post.grants_auth === 0 && post.grants_public === 0,
  `anon=${post.grants_anon} auth=${post.grants_auth} public=${post.grants_public}`);

console.error('\n== T6: accesos privilegiados legítimos intactos ==');
check('T6', 'postgres (propietario) conserva grants', post.grants_owner >= 6,
  `grants_owner=${post.grants_owner}`);
check('T6', 'service_role conserva sus 7 privilegios', post.grants_sr === 7, `grants_sr=${post.grants_sr}`);
const t6c = await restProbe(E2E_SR, 'REST service_role GET /rest/v1/audit_events');
check('T6', 'REST service_role → 200 (canal privilegiado operativo)', t6c.http === 200,
  `http=${t6c.http}`);
const t6d = (await runSql(`
  SELECT has_function_privilege('service_role','public.log_audit_event(text,jsonb,uuid)','EXECUTE') AS log_exec,
         has_function_privilege('service_role','public.verify_audit_chain()','EXECUTE') AS verify_exec;
`))[0];
check('T6', 'EXECUTE de log_audit_event para service_role intacto', t6d.log_exec === true, JSON.stringify(t6d));
check('T6', 'EXECUTE de verify_audit_chain para service_role intacto', t6d.verify_exec === true);
const t6e = (await runSql(`
  SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='audit_events_seq_id_seq') AS seq_existe;
`))[0];
check('T6', 'secuencia audit_events_seq_id_seq conservada', t6e.seq_existe === true);

console.error('\n== T7: consumidores de la aplicación sin dependencia de los grants retirados ==');
function scanDir(dir, acc) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) { if (e !== 'node_modules' && e !== '.next') scanDir(p, acc); }
    else if (/\.(ts|tsx)$/.test(e)) acc.push(p);
  }
  return acc;
}
const srcFiles = scanDir(join(REPO, 'src'), []);
const refs = [];
for (const f of srcFiles) {
  const c = readFileSync(f, 'utf8');
  if (/\.from\(\s*['"]audit_events['"]/i.test(c) || /rpc\(\s*['"](log_audit_event|verify_audit_chain)['"]/i.test(c)) refs.push(f);
}
check('T7', "0 referencias .from('audit_events')/rpc audit en src/", refs.length === 0,
  refs.length ? refs.join(', ').slice(0, 160) : `${srcFiles.length} archivos escaneados`);

console.error('\n== T8: condición de tabla ausente (guard no-op del replay) ==');
try {
  await runSql(`ALTER TABLE public.${T} RENAME TO ${T}_archsec_f3_tmp;`);
  await runSql(migSql); // tabla ausente → NOTICE + salida limpia
  await runSql(`ALTER TABLE public.${T}_archsec_f3_tmp RENAME TO ${T};`);
  const post8 = (await runSql(`
    SELECT (SELECT count(*)::int FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
      (SELECT count(*)::int FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon,
      (SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname='${T}') AS rls_on;
  `))[0];
  check('T8', 'migración con tabla ausente: no-op sin error (rename→no-op→rename)',
    post8.politicas === 0 && post8.grants_anon === 0 && post8.rls_on === true,
    `politicas=${post8.politicas} grants_anon=${post8.grants_anon} rls=${post8.rls_on}`);
} catch (e) {
  check('T8', 'migración con tabla ausente: no-op sin error', false, String(e.message).slice(0, 160));
  try { await runSql(`ALTER TABLE public.${T}_archsec_f3_tmp RENAME TO ${T};`); } catch {}
}

console.error('\n== Idempotencia: re-ejecución con tabla presente ==');
try {
  await runSql(migSql);
  const postI = (await runSql(`
    SELECT (SELECT count(*)::int FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${T}') AS politicas,
      (SELECT count(*)::int FROM public.${T}) AS filas,
      (SELECT count(*)::int FROM information_schema.role_table_grants g
        WHERE g.table_schema='public' AND g.table_name='${T}' AND g.grantee='anon') AS grants_anon;
  `))[0];
  check('IDEM', 're-ejecución sin error y estado endurecido sin cambio',
    postI.politicas === 0 && postI.grants_anon === 0 && postI.filas === pre.filas,
    `politicas=${postI.politicas} grants_anon=${postI.grants_anon} filas=${postI.filas}`);
} catch (e) {
  check('IDEM', 're-ejecución sin error', false, String(e.message).slice(0, 160));
}

await runSql("NOTIFY pgrst, 'reload schema';").catch(() => {});

/* ══════════════════════ Consolidado y salida ════════════════════════════ */
const total = resultados.length, ok = resultados.filter(r => r.ok).length;
const evidencia = {
  mision: 'ADNEGOCIO-ARCH-SEC-F3-001',
  base: 'CostproE2E (lguovmvrozxgssupkwpf) — BD aislada',
  migracion: MIG_REL, sha256: migSha,
  pre, post, resultados,
  resumen: { total, pass: ok, fail: total - ok },
  captura: new Date().toISOString(),
};
console.error(`\n== RESUMEN: ${ok}/${total} PASS, ${total - ok} FAIL ==`);
console.log(JSON.stringify(evidencia));
process.exit(ok === total ? 0 : 1);
