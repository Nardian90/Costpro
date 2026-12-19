// e2e-validate-r34.mjs — Batería REAL aislada de R-34 (CP-SYS-001) contra CostproE2E.
// Ciclo diario 2026-12-19 (agente diario, cron 555207).
//
// Contrato: la migración 20261219120000 VERSIONA el estado vivo (RLS ON en las
// 4 tablas + 3 policies fuera de banda). Sobre un entorno vivo-idéntico (la
// aislada, espejo del baseline de producción) la aplicación debe ser NO-OP
// byte-consistente: nada cambia (md5 de policies/functions antes==después),
// y re-aplicarla es idempotente. SIN DML: cero residuos de datos.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261219120000_cp_sys001_enable_rls_four_tables.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});

const TABLES = ['roles', 'tax_configurations', 'bulk_confirmation_tokens', 'idempotency_keys'];
const tl = TABLES.map((t) => `'${t}'`).join(',');

// Estado por tabla: rls/force/policies + md5 de la DEFINICIÓN de sus policies
// (pg_policies completo, determinista) — la paridad antes==después prueba el
// NO-OP byte-consistente del versionado sobre el estado vivo.
const STATE_SQL = `
  SELECT json_object_agg(tab, state) AS t
  FROM (
    SELECT c.relname AS tab, json_build_object(
      'rls', c.relrowsecurity,
      'force_rls', c.relforcerowsecurity,
      'policies', (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname),
      'pol_md5', (SELECT md5(string_agg(p.policyname || '|' || p.cmd || '|' || array_to_string(p.roles, ',') || '|' ||
                     COALESCE(p.qual, '~') || '|' || COALESCE(p.with_check, '~'), ';;' ORDER BY p.policyname))
                  FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname)
    ) AS state
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN (${tl})
  ) x`;

// md5 de las funciones auxiliares referenciadas (NO re-emitidas por el fix)
const FN_SQL = `
  SELECT json_object_agg(proname, md5_def) AS f
  FROM (
    SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS md5_def
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('is_admin','has_store_access','has_store_role_as')
  ) y`;

// ── Fase 1: PRE (read-only) ───────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT public.e2e_is_isolated_db()) AS sentinel,
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN (${tl})) AS tables_n,
    (SELECT count(*) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename IN (${tl})) AS policies_total`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
check('PRE-sentinel', 'centinela E2E presente y true', P.sentinel === true, P.sentinel);
check('PRE-tables', 'las 4 tablas existen en la aislada', P.tables_n === 4, P.tables_n);
check('PRE-policies', 'policies vivas: roles=2 + tax=5 + bulk=1 + idem=0', P.policies_total === 8, P.policies_total);

const preState = await q(STATE_SQL);
const S0 = preState.body?.[0]?.t ?? {};
check('PRE-state', 'estado por tabla capturado (4/4)', Object.keys(S0).length === 4, Object.keys(S0).join(','));
const preVivoRls = TABLES.every((t) => S0[t]?.rls === true);
check('PRE-vivo-rls', 'estado vivo: RLS ya ON en las 4 (hallazgo R-34: fuera de banda)', preVivoRls, TABLES.map((t) => `${t}=${S0[t]?.rls}`).join(' '));
const preVivoForce = TABLES.every((t) => S0[t]?.force_rls === false);
check('PRE-vivo-force', 'estado vivo: FORCE RLS=false en las 4 (el fix NO debe forzar)', preVivoForce, TABLES.map((t) => `${t}=${S0[t]?.force_rls}`).join(' '));

const preFn = await q(FN_SQL);
const F0 = preFn.body?.[0]?.f ?? {};
check('PRE-fn', 'is_admin/has_store_access/has_store_role_as vivas y capturadas', Object.keys(F0).length === 3, Object.keys(F0).join(','));

// ── Fase 2: aplicación de la migración ───────────────────────────────────
console.log('\n[Fase 2] Aplicación de la migración (sobre estado vivo-idéntico)');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error (NO-OP byte-consistente esperado)', [200, 201].includes(apply.status), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));

// ── Fase 3: POST estructural y paridad ───────────────────────────────────
console.log('\n[Fase 3] POST estructural + paridad byte-consistente');
const postState = await q(STATE_SQL);
const S1 = postState.body?.[0]?.t ?? {};
check('POST-rls', 'RLS ON en las 4 tras aplicar', TABLES.every((t) => S1[t]?.rls === true), TABLES.map((t) => `${t}=${S1[t]?.rls}`).join(' '));
check('POST-force', 'FORCE RLS sigue false en las 4 (sin FORCE)', TABLES.every((t) => S1[t]?.force_rls === false), TABLES.map((t) => `${t}=${S1[t]?.force_rls}`).join(' '));
check('POST-counts', 'conteo de policies por tabla intacto (roles=2 tax=5 bulk=1 idem=0)',
  S1.roles?.policies === 2 && S1.tax_configurations?.policies === 5 && S1.bulk_confirmation_tokens?.policies === 1 && S1.idempotency_keys?.policies === 0,
  TABLES.map((t) => `${t}=${S1[t]?.policies}`).join(' '));
const md5Parity = TABLES.every((t) => S0[t]?.pol_md5 === S1[t]?.pol_md5);
check('POST-md5-policies', 'md5 de DEFINICIÓN de policies antes==después por tabla (NO-OP byte-consistente)', md5Parity,
  TABLES.map((t) => `${t}:${S0[t]?.pol_md5 === S1[t]?.pol_md5 ? '=' : `!${String(S0[t]?.pol_md5).slice(0, 6)}→${String(S1[t]?.pol_md5).slice(0, 6)}`}`).join(' '));
const postFn = await q(FN_SQL);
const F1 = postFn.body?.[0]?.f ?? {};
check('POST-md5-fn', 'md5 de is_admin/has_store_access/has_store_role_as antes==después (sin re-emisión)',
  Object.keys(F0).length === 3 && Object.keys(F1).length === 3 && Object.keys(F0).every((k) => F0[k] === F1[k]),
  JSON.stringify(F0) === JSON.stringify(F1) ? '3 funciones idénticas' : `antes=${JSON.stringify(F0)} después=${JSON.stringify(F1)}`);

// ── Fase 4: idempotencia REAL (re-aplicación completa) ───────────────────
console.log('\n[Fase 4] Idempotencia (re-aplicación de la migración)');
const apply2 = await q(MIG);
check('APPLY-2', 're-aplicación sin error', [200, 201].includes(apply2.status), [200, 201].includes(apply2.status) ? 'OK' : bodyStr(apply2).slice(0, 220));
const postState2 = await q(STATE_SQL);
const S2 = postState2.body?.[0]?.t ?? {};
check('IDEM-rls', 'tras 2ª aplicación: RLS sigue ON en las 4', TABLES.every((t) => S2[t]?.rls === true), TABLES.map((t) => `${t}=${S2[t]?.rls}`).join(' '));
check('IDEM-counts', 'tras 2ª aplicación: conteos de policies intactos (sin duplicados)',
  S2.roles?.policies === 2 && S2.tax_configurations?.policies === 5 && S2.bulk_confirmation_tokens?.policies === 1 && S2.idempotency_keys?.policies === 0,
  TABLES.map((t) => `${t}=${S2[t]?.policies}`).join(' '));
const md5Parity2 = TABLES.every((t) => S0[t]?.pol_md5 === S2[t]?.pol_md5);
check('IDEM-md5', 'tras 2ª aplicación: md5 de policies sigue antes==después (idempotencia byte-consistente)', md5Parity2, md5Parity2 ? 'estable' : 'deriva');

// ── Fase 5: higiene ──────────────────────────────────────────────────────
console.log('\n[Fase 5] Higiene (sin residuos: el fix no hace DML)');
const hygiene = await q(`
  SELECT
    (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN (${tl})) AS policies_total,
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN (${tl}) AND c.relrowsecurity) AS rls_n`);
const H = hygiene.body?.[0] ?? {};
check('HYG-policies', 'total de policies de las 4 tablas = 8 (idéntico al PRE)', H.policies_total === 8, H.policies_total);
check('HYG-rls', 'total de tablas con RLS ON = 4', H.rls_n === 4, H.rls_n);

console.log(`\nRESULTADO: ${pass} OK / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
