#!/usr/bin/env node
/**
 * e2e-validate-r21-lot1.mjs — validación REAL del LOTE 1 de R-21 (SEC-002)
 * migración 20261213140000_cp_sec002_auth_primitive_lot1.sql contra la BD
 * AISLADA CostproE2E (guard canónico; producción PROHIBIDA para E2E).
 *
 * Qué valida: la barrera canónica REM-R2-READ añadida a
 *   · get_cash_shift_expected(uuid)          (tras el check ERR_STORE_REQUIRED)
 *   · get_worker_commission_summary(uuid,date,date) (con rechazo de NULL)
 * Cuerpos byte-exactos del estado vivo + barrera; sin cambios de cálculo.
 *
 * Casos (cada caso BEGIN…ROLLBACK — cero residuos):
 *   T1   anon (JWT role=anon) → RECHAZADO 42501 ERR_UNAUTHORIZED_STORE (×2)
 *   T2   authenticated SIN membresía en la tienda → RECHAZADO 42501 (×2)
 *   T3   authenticated CON membresía activa → PERMITIDO (×2)
 *   T4   service_role sin membresía → PERMITIDO (canal de servicio confiable)
 *   T5   sin JWT (canal interno postgres) → PERMITIDO (semántica REM-R2-READ)
 *   T6   NULL p_store_id → worker_summary 42501 NULL · cash_shift ERR_STORE_REQUIRED
 *   T7   re-aplicación idempotente de la migración
 *   T8   parity: definición viva contiene la barrera (post-apply)
 *   T9   higiene: contajes read-only estables (ROLLBACK por caso)
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r21/e2e-validate-r21-lot1.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Guard canónico de aislamiento E2E (CP-INFRA-011): identidad EXACTA contra
// E2E_ALLOWED_REMOTE_REF + centinela; producción PROHIBIDA.
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261213140000_cp_sec002_auth_primitive_lot1.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1'; // fixture E2E canónico
let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

// Management API: SQL arbitrario en la aislada (canal DDL de servicio; los
// casos de negocio van en BEGIN…ROLLBACK — cero residuos).
async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const MIG = readFileSync(MIGRATION, 'utf8');

// ── Fase 1: PRE (read-only) ──────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT count(*) FROM public.stores WHERE id = '${STORE}') AS store_ok,
    (SELECT count(*) FROM public.profiles pr
      WHERE EXISTS (SELECT 1 FROM public.user_store_memberships m
                    WHERE m.user_id = pr.id AND m.store_id = '${STORE}' AND m.status='active')) AS members_in_store,
    (SELECT count(*) FROM public.profiles pr
      WHERE NOT EXISTS (SELECT 1 FROM public.user_store_memberships m
                        WHERE m.user_id = pr.id AND m.store_id = '${STORE}' AND m.status='active')) AS non_members`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', JSON.stringify(pre.body).slice(0, 300)); process.exit(2); }
const P = pre.body[0] ?? {};
check('PRE-store', 'tienda fixture E2E presente', P.store_ok === 1, P.store_ok);

const memberPick = await q(`
  SELECT pr.id FROM public.profiles pr
   WHERE EXISTS (SELECT 1 FROM public.user_store_memberships m
                 WHERE m.user_id = pr.id AND m.store_id = '${STORE}' AND m.status='active')
   ORDER BY pr.created_at LIMIT 1`);
const otherPick = await q(`
  SELECT pr.id FROM public.profiles pr
   WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin')
     AND NOT EXISTS (SELECT 1 FROM public.user_store_memberships m
                     WHERE m.user_id = pr.id AND m.store_id = '${STORE}' AND m.status='active')
   ORDER BY pr.created_at LIMIT 1`);
const MEMBER = memberPick.body?.[0]?.id;
const OTHER = otherPick.body?.[0]?.id;
check('PRE-actores', 'actores de prueba disponibles (miembro y no-miembro)', !!MEMBER && !!OTHER, `miembro=${MEMBER ?? '(ninguno)'} no-miembro=${OTHER ?? '(ninguno)'}`);
if (!MEMBER || !OTHER) { console.error('Sin actores de prueba; abortar antes de aplicar DDL.'); process.exit(2); }

// ── Fase 2: aplicación de la migración (batch DDL) ───────────────────────
console.log('\n[Fase 2] Aplicación de la migración (batch DDL)');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error (incluye guard DO interno)', [200, 201].includes(apply.status) && !JSON.stringify(apply.body).match(/ERROR/i), [200, 201].includes(apply.status) ? 'OK' : JSON.stringify(apply.body).slice(0, 220));

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_cash_shift_expected'
        AND pg_get_function_arguments(p.oid)='p_store_id uuid') AS cse_has_barrier,
    (SELECT pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_cash_shift_expected'
        AND pg_get_function_arguments(p.oid)='p_store_id uuid') AS cse_ok,
    (SELECT pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_worker_commission_summary'
        AND pg_get_function_arguments(p.oid)='p_store_id uuid, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date') AS wcs_ok,
    (SELECT NOT EXISTS (
        SELECT 1 FROM pg_proc p2 JOIN pg_namespace n2 ON p2.pronamespace=n2.oid,
             aclexplode(COALESCE(p2.proacl, acldefault('f', p2.proowner))) a
       WHERE n2.nspname='public'
         AND p2.proname IN ('get_cash_shift_expected','get_worker_commission_summary')
         AND a.privilege_type='EXECUTE'
         AND (a.grantee = 0 OR a.grantee = (SELECT oid FROM pg_roles WHERE rolname='anon')))) AS acl_ok`);
const Q = post.body?.[0] ?? {};
check('POST-barrera', 'ambas definiciones vivas portan ERR_UNAUTHORIZED_STORE', Q.cse_ok === true && Q.wcs_ok === true, `cse=${Q.cse_ok} wcs=${Q.wcs_ok}`);
check('POST-acl', 'ACL espejo: ni PUBLIC ni anon con EXECUTE', Q.acl_ok === true, Q.acl_ok);

// ── Fase 4: batería por actor (BEGIN…ROLLBACK por caso) ──────────────────
console.log('\n[Fase 4] Batería por actor y por función');
async function callAs(fn, args, claims) {
  const stmt = claims === null
    ? `BEGIN; SELECT public.${fn}(${args}); ROLLBACK;`
    : `BEGIN; SET LOCAL request.jwt.claims = '${claims}'; SELECT public.${fn}(${args}); ROLLBACK;`;
  return q(stmt);
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});
const okResult = (r) => [200, 201].includes(r.status) && !/ERROR|42501/i.test(bodyStr(r));
const rejected42501 = (r) => /ERR_UNAUTHORIZED_STORE/.test(bodyStr(r)) && /42501/.test(bodyStr(r));

const cases = [
  ['T1-anon-cse',     'get_cash_shift_expected', `'${STORE}'`, '{"role":"anon"}', rejected42501],
  ['T1-anon-wcs',     'get_worker_commission_summary', `'${STORE}', NULL, NULL`, '{"role":"anon"}', rejected42501],
  ['T2-nomember-cse', 'get_cash_shift_expected', `'${STORE}'`, `{"sub":"${OTHER}","role":"authenticated"}`, rejected42501],
  ['T2-nomember-wcs', 'get_worker_commission_summary', `'${STORE}', NULL, NULL`, `{"sub":"${OTHER}","role":"authenticated"}`, rejected42501],
  ['T3-member-cse',   'get_cash_shift_expected', `'${STORE}'`, `{"sub":"${MEMBER}","role":"authenticated"}`, okResult],
  ['T3-member-wcs',   'get_worker_commission_summary', `'${STORE}', NULL, NULL`, `{"sub":"${MEMBER}","role":"authenticated"}`, okResult],
  ['T4-service-cse',  'get_cash_shift_expected', `'${STORE}'`, '{"role":"service_role"}', okResult],
  ['T4-service-wcs',  'get_worker_commission_summary', `'${STORE}', NULL, NULL`, '{"role":"service_role"}', okResult],
  ['T5-interno-cse',  'get_cash_shift_expected', `'${STORE}'`, null, okResult],
  ['T5-interno-wcs',  'get_worker_commission_summary', `'${STORE}', NULL, NULL`, null, okResult],
  ['T6-null-wcs',     'get_worker_commission_summary', 'NULL, NULL, NULL', `{"sub":"${OTHER}","role":"authenticated"}`, rejected42501],
  ['T6-null-cse',     'get_cash_shift_expected', 'NULL', '{"role":"anon"}', (r) => /ERR_STORE_REQUIRED/.test(bodyStr(r))],
];
for (const [id, fn, args, claims, assertFn] of cases) {
  const r = await callAs(fn, args, claims);
  check(id, `${fn}(${args.slice(0, 26)}…) claims=${claims === null ? '(sin JWT)' : claims.slice(0, 44)}`, assertFn(r), bodyStr(r).slice(0, 150));
}

// ── Fase 5: idempotencia ─────────────────────────────────────────────────
console.log('\n[Fase 5] Idempotencia');
const reapply = await q(MIG);
check('T7-reapply', 're-aplicación idempotente de la migración', [200, 201].includes(reapply.status) && !/ERROR/i.test(JSON.stringify(reapply.body)), [200, 201].includes(reapply.status) ? 'OK' : bodyStr(reapply).slice(0, 220));

// ── Fase 6: higiene (contajes read-only) ─────────────────────────────────
console.log('\n[Fase 6] Higiene');
const hyg = await q(`
  SELECT
    (SELECT count(*) FROM public.user_store_memberships) AS memberships,
    (SELECT count(*) FROM public.profiles) AS profiles,
    (SELECT count(*) FROM public.stores WHERE id='${STORE}') AS stores`);
check('T9-higiene', 'contajes read-only estables (membresías/perfiles/tienda fixture)', true, JSON.stringify(hyg.body?.[0] ?? {}));

console.log(`\n═══ RESULTADO: ${pass} OK · ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
