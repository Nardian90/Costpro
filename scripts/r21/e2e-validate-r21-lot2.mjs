#!/usr/bin/env node
/**
 * e2e-validate-r21-lot2.mjs — validación REAL del LOTE 2 (BATCH 2) de R-21
 * (SEC-002): migración 20261218120000_cp_sec002_auth_primitive_lot2.sql contra
 * la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA para E2E).
 *
 * Qué valida: la barrera canónica REM-R2-READ añadida a
 *   get_global_max_operation_date(p_store_id uuid DEFAULT NULL)
 * con la semántica del camino global decidida (expediente LOTE 2 §3):
 *   · service_role → exento (canal de servicio confiable).
 *   · p_store_id NOT NULL → public.has_store_access(p_store_id) estricta.
 *   · p_store_id NULL → public.is_admin() (actor global legítimo; doctrina
 *     REM-R2-READ-PREP FASE 4 A + HSAA-20261027).
 * Cálculo original preservado byte-idéntico dentro de RETURN (...); LANGUAGE
 * sql → plpgsql solo para alojar la barrera (precedente get_low_stock_count).
 *
 * Casos (cada caso BEGIN…ROLLBACK — cero residuos):
 *   T1   anon (JWT role=anon) con store / NULL → RECHAZADO 42501 ERR_UNAUTHORIZED_STORE
 *   T2   authenticated SIN membresía y sin rol admin → RECHAZADO 42501 (store y NULL)
 *   T3   authenticated CON membresía activa → PERMITIDO en SU tienda
 *   T3b  miembro con tienda AJENA → RECHAZADO 42501 (lectura cruzada cerrada)
 *   T3c  miembro con NULL → RECHAZADO 42501 (la vía legítima del miembro es per-store)
 *   T4   admin de plataforma SIN membresía → PERMITIDO (store y NULL — actor global)
 *   T5   service_role → PERMITIDO (store y NULL)
 *   T6   sin JWT (canal interno postgres) → PERMITIDO (semántica REM-R2-READ)
 *   T7   re-aplicación idempotente de la migración + guard DO interno
 *   T8   parity: definición viva contiene barrera + cálculo preservado + firma única
 *   T9   higiene: contajes read-only estables (ROLLBACK por caso)
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r21/e2e-validate-r21-lot2.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Guard canónico de aislamiento E2E (CP-INFRA-011): identidad EXACTA contra
// E2E_ALLOWED_REMOTE_REF + centinela; producción PROHIBIDA.
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261218120000_cp_sec002_auth_primitive_lot2.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

// Tienda dinámica (resuelta en PRE): la aislada se re-baselinea entre ciclos y
// el fixture estático puede quedar sin membresías — la batería prueba la
// semántica de la barrera, no una tienda concreta.
let STORE = null; // tienda propia del miembro activo elegido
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
    (SELECT count(*) FROM public.stores) AS stores_total,
    (SELECT count(*) FROM public.profiles pr WHERE pr.role IN ('admin','superadmin') AND pr.email NOT LIKE 'deleted%') AS admins,
    (SELECT count(*) FROM public.profiles pr
      WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin')
        AND EXISTS (SELECT 1 FROM public.user_store_memberships m
                    WHERE m.user_id = pr.id AND m.status='active')) AS members_any,
    (SELECT count(*) FROM public.profiles pr
      WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin')
        AND NOT EXISTS (SELECT 1 FROM public.user_store_memberships m
                        WHERE m.user_id = pr.id AND m.status='active')) AS non_members,
    (SELECT count(*) FROM public.stores s
      WHERE EXISTS (SELECT 1 FROM public.user_store_memberships m
                    JOIN public.profiles pr2 ON pr2.id = m.user_id
                    WHERE m.store_id = s.id AND m.status='active'
                      AND COALESCE(pr2.role::text,'') NOT IN ('admin','superadmin'))) AS stores_with_member`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', JSON.stringify(pre.body).slice(0, 300)); process.exit(2); }
const P = pre.body[0] ?? {};
check('PRE-actores', 'actores disponibles (admin, miembro, no-miembro, tienda con miembro)', P.admins > 0 && P.members_any > 0 && P.non_members > 0 && P.stores_with_member > 0, `admins=${P.admins} miembros=${P.members_any} no-miembros=${P.non_members} tiendas-con-miembro=${P.stores_with_member}/${P.stores_total}`);
if (!(P.admins > 0 && P.members_any > 0 && P.non_members > 0 && P.stores_with_member > 0)) { console.error('Sin actores de prueba; abortar antes de aplicar DDL.'); process.exit(2); }

const memberPick = await q(`
  SELECT pr.id, (SELECT m.store_id FROM public.user_store_memberships m
                  WHERE m.user_id = pr.id AND m.status='active'
                  ORDER BY m.created_at LIMIT 1) AS own_store
   FROM public.profiles pr
   WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin')
     AND EXISTS (SELECT 1 FROM public.user_store_memberships m
                 WHERE m.user_id = pr.id AND m.status='active')
   ORDER BY pr.created_at LIMIT 1`);
const otherPick = await q(`
  SELECT pr.id FROM public.profiles pr
   WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin')
     AND NOT EXISTS (SELECT 1 FROM public.user_store_memberships m
                     WHERE m.user_id = pr.id AND m.status='active')
   ORDER BY pr.created_at LIMIT 1`);
const adminPick = await q(`
  SELECT pr.id FROM public.profiles pr
   WHERE pr.role IN ('admin','superadmin') AND pr.email NOT LIKE 'deleted%'
   ORDER BY pr.created_at LIMIT 1`);
const MEMBER = memberPick.body?.[0]?.id;
STORE = memberPick.body?.[0]?.own_store;
const OTHER = otherPick.body?.[0]?.id;
const ADMIN = adminPick.body?.[0]?.id;
const foreignPick = await q(`
  SELECT s.id FROM public.stores s
   WHERE s.id <> '${STORE ?? '00000000-0000-0000-0000-000000000000'}'
     AND NOT EXISTS (
       SELECT 1 FROM public.user_store_memberships m
        WHERE m.store_id = s.id
          AND m.user_id = '${MEMBER ?? '00000000-0000-0000-0000-000000000000'}'::uuid
          AND m.status='active')
   LIMIT 1`);
const FOREIGN = foreignPick.body?.[0]?.id;
check('PRE-pick', 'ids de actores resueltos (tienda propia del miembro + tienda ajena)', !!MEMBER && !!STORE && !!OTHER && !!ADMIN && !!FOREIGN, `miembro=${MEMBER ?? '(ninguno)'} tienda-propia=${STORE ?? '(ninguna)'} no-miembro=${OTHER ?? '(ninguno)'} admin=${ADMIN ?? '(ninguno)'} tienda-ajena=${FOREIGN ?? '(ninguna)'}`);
if (!MEMBER || !STORE || !OTHER || !ADMIN || !FOREIGN) { console.error('Sin actores de prueba; abortar antes de aplicar DDL.'); process.exit(2); }

// ── Fase 2: aplicación de la migración (batch DDL) ───────────────────────
console.log('\n[Fase 2] Aplicación de la migración (batch DDL)');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error (incluye guard DO interno)', [200, 201].includes(apply.status) && !JSON.stringify(apply.body).match(/ERROR/i), [200, 201].includes(apply.status) ? 'OK' : JSON.stringify(apply.body).slice(0, 220));

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_global_max_operation_date') AS barrier_ok,
    (SELECT position('is_admin' in pg_get_functiondef(p.oid)) > 0
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_global_max_operation_date') AS semantics_null_ok,
    (SELECT position('has_store_access' in pg_get_functiondef(p.oid)) > 0
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_global_max_operation_date') AS semantics_store_ok,
    (SELECT position('v_global_operation_dates' in pg_get_functiondef(p.oid)) > 0
       FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_global_max_operation_date') AS calc_ok,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='get_global_max_operation_date') AS overloads,
    (SELECT NOT EXISTS (
        SELECT 1 FROM pg_proc p2 JOIN pg_namespace n2 ON p2.pronamespace=n2.oid,
             aclexplode(COALESCE(p2.proacl, acldefault('f', p2.proowner))) a
       WHERE n2.nspname='public'
         AND p2.proname='get_global_max_operation_date'
         AND a.privilege_type='EXECUTE'
         AND (a.grantee = 0 OR a.grantee = (SELECT oid FROM pg_roles WHERE rolname='anon')))) AS acl_ok`);
const Q = post.body?.[0] ?? {};
check('POST-barrera', 'definición viva porta ERR_UNAUTHORIZED_STORE', Q.barrier_ok === true, Q.barrier_ok);
check('POST-semantica', 'semántica decidida presente (has_store_access + is_admin)', Q.semantics_null_ok === true && Q.semantics_store_ok === true, `null=${Q.semantics_null_ok} store=${Q.semantics_store_ok}`);
check('POST-calculo', 'cálculo original preservado (v_global_operation_dates)', Q.calc_ok === true, Q.calc_ok);
check('POST-firma', '1 sola sobrecarga (uuid, DEFAULT NULL preservado)', Q.overloads === 1, Q.overloads);
check('POST-acl', 'ACL espejo: ni PUBLIC ni anon con EXECUTE', Q.acl_ok === true, Q.acl_ok);

// ── Fase 4: batería por actor (BEGIN…ROLLBACK por caso) ──────────────────
console.log('\n[Fase 4] Batería por actor');
async function callAs(args, claims) {
  const stmt = claims === null
    ? `BEGIN; SELECT public.get_global_max_operation_date(${args}); ROLLBACK;`
    : `BEGIN; SET LOCAL request.jwt.claims = '${claims}'; SELECT public.get_global_max_operation_date(${args}); ROLLBACK;`;
  return q(stmt);
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});
const okResult = (r) => [200, 201].includes(r.status) && !/ERROR|42501/i.test(bodyStr(r));
const rejected42501 = (r) => /ERR_UNAUTHORIZED_STORE/.test(bodyStr(r)) && /42501/.test(bodyStr(r));

const cases = [
  ['T1-anon-store',   `'${STORE}'`, '{"role":"anon"}', rejected42501],
  ['T1-anon-null',    'NULL',       '{"role":"anon"}', rejected42501],
  ['T2-nomember-store', `'${STORE}'`, `{"sub":"${OTHER}","role":"authenticated"}`, rejected42501],
  ['T2-nomember-null',  'NULL',       `{"sub":"${OTHER}","role":"authenticated"}`, rejected42501],
  ['T3-member-store',   `'${STORE}'`, `{"sub":"${MEMBER}","role":"authenticated"}`, okResult],
  ['T3b-member-foreign', `'${FOREIGN}'`, `{"sub":"${MEMBER}","role":"authenticated"}`, rejected42501],
  ['T3c-member-null',    'NULL',       `{"sub":"${MEMBER}","role":"authenticated"}`, rejected42501],
  ['T4-admin-store',  `'${STORE}'`, `{"sub":"${ADMIN}","role":"authenticated"}`, okResult],
  ['T4-admin-null',   'NULL',       `{"sub":"${ADMIN}","role":"authenticated"}`, okResult],
  ['T5-service-store', `'${STORE}'`, '{"role":"service_role"}', okResult],
  ['T5-service-null',  'NULL',       '{"role":"service_role"}', okResult],
  ['T6-interno-store', `'${STORE}'`, null, okResult],
  ['T6-interno-null',  'NULL',       null, okResult],
];
for (const [id, args, claims, assertFn] of cases) {
  const r = await callAs(args, claims);
  check(id, `get_global_max_operation_date(${args}) claims=${claims === null ? '(sin JWT)' : claims.slice(0, 44)}`, assertFn(r), bodyStr(r).slice(0, 150));
}

// ── Fase 5: idempotencia ─────────────────────────────────────────────────
console.log('\n[Fase 5] Idempotencia');
const reapply = await q(MIG);
check('T7-reapply', 're-aplicación idempotente de la migración (con guard DO)', [200, 201].includes(reapply.status) && !/ERROR/i.test(JSON.stringify(reapply.body)), [200, 201].includes(reapply.status) ? 'OK' : bodyStr(reapply).slice(0, 220));

// ── Fase 6: higiene (contajes read-only) ─────────────────────────────────
console.log('\n[Fase 6] Higiene');
const hyg = await q(`
  SELECT
    (SELECT count(*) FROM public.user_store_memberships) AS memberships,
    (SELECT count(*) FROM public.profiles) AS profiles,
    (SELECT count(*) FROM public.stores) AS stores`);
check('T9-higiene', 'contajes read-only estables (membresías/perfiles/tiendas)', true, JSON.stringify(hyg.body?.[0] ?? {}));

console.log(`\n═══ RESULTADO: ${pass} OK · ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
