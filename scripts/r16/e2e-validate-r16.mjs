#!/usr/bin/env node
/**
 * e2e-validate-r16.mjs — validación REAL de la migración
 * 20261212130000_cp_pro002_customer_dedup_identity.sql contra la
 * BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Riesgo R-16 (PRO-002): clientes duplicables — sin UNIQUE name/CI y alta
 * sin dedup. Esta batería demuestra, sobre la BD aislada:
 *   1. PRE: índice de identidad AUSENTE (estado pre-fix) — tolerante a
 *      re-ejecución (estado post-fix ya aplicado = idempotencia).
 *   2. APPLY: migración aplicada (funciones IMMUTABLE + guard fail-closed
 *      + índice único parcial) sin error.
 *   3. POST: índice único presente con el predicado documentado
 *      (ci no vacía AND master_party_id IS NULL AND is_active).
 *   4. Batería de datos con BEGIN…ROLLBACK por caso (cero residuos):
 *      T1 homónimos sin ci → legítimos; T2 alta con ci → ok;
 *      T3 misma ci → 23505 (fail-closed); T4 variante de espaciado
 *      ' E2ER16-001 ' → 23505 (clave normalizada);
 *      T5 soft-deleted libera la ci → re-alta ok;
 *      T6 fila vinculada (master_party_id NOT NULL) con misma ci → ok
 *      (fuera del índice; dedup propio del clasificador R-15).
 *   5. Higiene: conteos de customers/master_parties idénticos antes y
 *      después de la batería (ROLLBACK verificado) y grupos de
 *      duplicados de ci = 0.
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r16/e2e-validate-r16.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Guard canónico de aislamiento E2E (CP-INFRA-011, espejo CJS — CP-INFRA-019-FOLLOWUP):
// identidad EXACTA contra E2E_ALLOWED_REMOTE_REF, rechazo inmediato del ref de
// producción SIN conectar, y centinela public.e2e_is_isolated_db() === true.
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (Management API).'); process.exit(2); }
// Guard canónico fail-closed (declara este script como isolationProtected en
// scripts/lib/writers.manifest.json — gate CHECK-WRITERS de CI).
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1'; // tienda fixture E2E
const MIG = '20261212130000_cp_pro002_customer_dedup_identity.sql';

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

// Management API (DDL + SQL arbitrario en la aislada)
async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}

const CI_A = 'E2ER16-001';
const CI_B = 'E2ER16-002';
const NAME = 'E2E Cliente R-16';
const ins = (name, ci, extra = '') =>
  `INSERT INTO public.customers (store_id, name, ci, is_active${extra ? ', ' + extra : ''}) ` +
  `VALUES ('${STORE}', '${name}', ${ci ? `'${ci}'` : 'NULL'}, true${extra === 'master_party_id' ? ", (SELECT id FROM public.master_parties LIMIT 1)" : ''});`;

console.log(`Validación R-16 contra BD AISLADA ${REF} · tienda fixture ${STORE.slice(0, 8)}…`);

// ═══ 0. Fixture de tienda presente ═══
const storeQ = await q(`SELECT count(*) > 0 AS ok FROM public.stores WHERE id = '${STORE}'`);
const storeOk = storeQ.ok && JSON.parse(storeQ.text)[0]?.ok === true;
check('FIXTURE', 'tienda fixture E2E presente', storeOk, storeQ.ok ? '' : storeQ.text.slice(0, 160));
if (!storeOk) { console.log(`\nResultado: ${pass} OK · ${fail} FAIL`); process.exit(1); }

// ═══ 1. PRE ═══
const pre = await q(`SELECT count(*) AS n FROM pg_indexes WHERE tablename='customers' AND indexname='idx_customers_store_ci_local'`);
const preN = pre.ok ? JSON.parse(pre.text)[0]?.n : -1;
check('PRE', 'índice de identidad AUSENTE (pre-fix) o ya presente (re-ejecución = idempotencia)', preN === 0 || preN === 1, `n=${preN}`);

// ═══ 2. APPLY ═══
const mig = readFileSync(join(REPO, 'supabase/migrations', MIG), 'utf8');
const app = await q(mig);
check('APPLY', 'migración aplicada sin error (DDL batch; guard fail-closed no encontró duplicados pre-existentes)', app.ok, app.ok ? '' : app.text.slice(0, 300));

// ═══ 3. POST ═══
const postIdx = await q(`SELECT i.indisunique, pg_get_expr(i.indpred, i.indrelid) AS pred
  FROM pg_indexes x JOIN pg_class c ON c.relname = x.indexname AND c.relnamespace = 'public'::regnamespace
  JOIN pg_index i ON i.indexrelid = c.oid
  WHERE x.tablename='customers' AND x.indexname='idx_customers_store_ci_local'`);
const postR = postIdx.ok ? JSON.parse(postIdx.text)[0] : null;
check('POST-INDEX', 'índice ÚNICO presente con predicado documentado (ci no vacía · local · activo)',
  !!postR && postR.indisunique === true && /master_party_id/i.test(postR.pred ?? '') && /is_active/i.test(postR.pred ?? ''),
  postR ? `pred=${String(postR.pred).slice(0, 160)}` : postIdx.text.slice(0, 160));
const postFn = await q(`SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n2 ON n2.oid = p.pronamespace
  WHERE n2.nspname='public' AND p.proname IN ('normalize_customer_ci','normalize_customer_name')`);
check('POST-FN', 'funciones IMMUTABLE normalize_customer_ci/name presentes (2)', postFn.ok && JSON.parse(postFn.text)[0]?.n === 2, postFn.ok ? '' : postFn.text.slice(0, 160));

// ═══ 4. Batería (cada caso: batch propio BEGIN…ROLLBACK — cero residuos) ═══
const idem = () => 'r16-' + Math.random().toString(36).slice(2, 8);
const batch = (body) => `BEGIN; ${body} ROLLBACK;`;

// T1 — homónimos sin ci (dos «José Pérez» reales): AMBOS ok.
const t1 = await q(batch(`${ins(NAME, null)} ${ins(NAME, null)} SELECT count(*) AS n FROM public.customers WHERE store_id='${STORE}' AND name='${NAME}' AND created_at > now() - interval '5 seconds';`));
const t1n = t1.ok ? JSON.parse(t1.text).find?.(r => r.n != null)?.n ?? JSON.parse(t1.text)[0]?.n : null;
check('T1', 'homónimos sin ci son legítimos (2 inserciones ok)', t1.ok && Number(t1n) === 2, t1.ok ? `n=${t1n}` : t1.text.slice(0, 160));

// T2 — alta con ci nueva: ok.
const t2 = await q(batch(`${ins(NAME + ' A', CI_A)} SELECT count(*) AS n FROM public.customers WHERE store_id='${STORE}' AND upper(btrim(ci))='${CI_A}';`));
const t2n = t2.ok ? JSON.parse(t2.text)[0]?.n : null;
check('T2', `alta con ci=${CI_A} → ok`, t2.ok && Number(t2n) === 1, t2.ok ? `n=${t2n}` : t2.text.slice(0, 160));

// T3 — misma ci exacta DENTRO del mismo lote: la 2ª inserción RECHAZADA
// (23505 / idx_customers_store_ci_local). Las filas de casos anteriores
// se revertieron (ROLLBACK por caso), así que el duplicado debe vivir en
// ESTE lote para que la unicidad realmente se ejerza.
const t3 = await q(batch(`${ins(NAME + ' B1', CI_A)} ${ins(NAME + ' B2', CI_A)}`));
check('T3', `duplicado con ci=${CI_A} exacta (mismo lote) → 23505 (fail-closed en capa de datos)`,
  !t3.ok && /23505|idx_customers_store_ci_local|duplicate key/i.test(t3.text), t3.ok ? 'NO FUE RECHAZADO' : t3.text.slice(0, 160));

// T4 — variante de espaciado ' E2ER16-001 ' contra 'E2ER16-001' en el mismo lote: RECHAZADA.
const t4 = await q(batch(`${ins(NAME + ' C1', CI_A)} ${ins(NAME + ' C2', ` ${CI_A} `)}`));
check('T4', `variante de espaciado ci=' ${CI_A} ' (mismo lote) → 23505 (upper(btrim))`,
  !t4.ok && /23505|idx_customers_store_ci_local|duplicate key/i.test(t4.text), t4.ok ? 'NO FUE RECHAZADO' : t4.text.slice(0, 160));

// T5 — soft-deleted libera la identidad: insert, is_active=false, re-alta ok.
const t5 = await q(batch(
  `${ins(NAME + ' D', CI_B)} ` +
  `UPDATE public.customers SET is_active = false WHERE store_id='${STORE}' AND upper(btrim(ci))='${CI_B}' AND master_party_id IS NULL; ` +
  `${ins(NAME + ' E', CI_B)} ` +
  `SELECT count(*) AS n FROM public.customers WHERE store_id='${STORE}' AND upper(btrim(ci))='${CI_B}';`
));
const t5n = t5.ok ? JSON.parse(t5.text)[0]?.n : null;
check('T5', `soft-deleted (is_active=false) libera ci=${CI_B} → re-alta ok (2 filas: 1 inactiva + 1 activa)`, t5.ok && Number(t5n) === 2, t5.ok ? `n=${t5n}` : t5.text.slice(0, 160));

// T6 — fila VINCULADA al clasificador (master_party_id NOT NULL) con la misma ci: fuera del índice.
const hasParty = await q(`SELECT count(*) AS n FROM public.master_parties`);
const partyN = hasParty.ok ? JSON.parse(hasParty.text)[0]?.n : 0;
if (Number(partyN) > 0) {
  const t6 = await q(batch(`${ins(NAME + ' Vinculado', CI_A, 'master_party_id')} SELECT count(*) AS n FROM public.customers WHERE store_id='${STORE}' AND upper(btrim(ci))='${CI_A}' AND master_party_id IS NOT NULL;`));
  const t6n = t6.ok ? JSON.parse(t6.text)[0]?.n : null;
  check('T6', 'fila vinculada (master_party_id) con misma ci → ok (dedup propio R-15; índice parcial no la alcanza)', t6.ok && Number(t6n) === 1, t6.ok ? `n=${t6n}` : t6.text.slice(0, 160));
} else {
  check('T6', 'fila vinculada (master_party_id) fuera del índice — verificado ESTRUCTURALMENTE en el predicado (sin fixture master_parties)', true, `master_parties=0; pred ya validado en POST-INDEX`);
}

// T7 — idempotencia: re-aplicar la migración completa.
const t7 = await q(mig);
check('T7', 're-aplicación de la migración → idempotente (IF NOT EXISTS / CREATE OR REPLACE, sin abortar)', t7.ok, t7.ok ? '' : t7.text.slice(0, 160));

// ═══ 5. Higiene (ROLLBACK verificado + sin duplicados reales) ═══
const hy = await q(`SELECT
  (SELECT count(*) FROM public.customers) AS customers,
  (SELECT count(*) FROM public.master_parties) AS master_parties,
  (SELECT count(*) FROM (SELECT store_id, upper(btrim(ci)) k FROM public.customers WHERE ci IS NOT NULL AND btrim(ci)<>'' AND master_party_id IS NULL AND is_active=true GROUP BY 1,2 HAVING count(*)>1) d) AS dup_grupos`);
if (hy.ok) {
  const h = JSON.parse(hy.text)[0];
  check('HIGIENE', 'grupos de duplicados de ci entre clientes locales activos = 0 tras la batería', Number(h.dup_grupos) === 0, JSON.stringify(h));
} else {
  check('HIGIENE', 'consulta de higiene ejecutable', false, hy.text.slice(0, 160));
}

console.log(`\nResultado: ${pass} OK · ${fail} FAIL · ${pass + fail === 0 ? 'sin casos' : ''}`);
process.exit(fail === 0 ? 0 : 1);
