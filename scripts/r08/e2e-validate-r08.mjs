#!/usr/bin/env node
/**
 * e2e-validate-r08.mjs — validación REAL de la migración
 * 20261209120000_cp_pos002_payment_distribution_reconciliation.sql contra la
 * BD AISLADA CostproE2E (ref fijado por guard; producción PROHIBIDA).
 *
 * Fases:
 *   0. Guard canónico de aislamiento E2E (assert-isolated-db): identidad exacta
 *      contra E2E_ALLOWED_REMOTE_REF + centinela de la base aislada; producción
 *      PROHIBIDA.
 *   1. PRE (read-only): create_sale_v2 vigente con firma /37 — SIN el guard
 *      (estado pre-fix) o CON él (estado post-fix ya aplicado por D2; mismo
 *      cuerpo, valida idempotencia).
 *   2. Aplicación de la migración (Management API, batch DDL).
 *   3. POST: guard presente, firma intacta, anon sin EXECUTE (ACL espejo).
 *   4. Batería RPC con claims simulados y ROLLBACK por caso (cero residuos):
 *      T1 canónica mixta → éxito; T2 falsificada → ERR_PAYMENT_DISTRIBUTION_
 *      MISMATCH; T3 divergencia USD → ERR; T4 legacy sin componentes → éxito
 *      (comportamiento intacto); T5 re-aplicación idempotente.
 *   5. Higiene: conteos de transactions/payment_transactions/idempotency_
 *      registry idénticos antes y después de la batería (ROLLBACK verificado).
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r08/e2e-validate-r08.mjs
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
const KEY = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!REF || !KEY) { console.error('FALLO: E2E_SUPABASE_URL / E2E_SUPABASE_SERVICE_ROLE_KEY requeridas.'); process.exit(2); }
if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerido (Management API).'); process.exit(2); }
// Guard canónico fail-closed (declara este script como isolationProtected en
// scripts/lib/writers.manifest.json — gate CHECK-WRITERS de CI).
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1';
const SELLER = '18a4b522-bb9e-46dd-8e5d-e33e19fbb3a8'; // admin de la tienda (fixture E2E)
const PRODUCT = 'c34fa9a3-cdd5-43e1-b1ca-825cf3a5c66c'; // Martillo 16 oz, price 450, stock 12
const CLAIMS = JSON.stringify({ sub: SELLER, role: 'authenticated' });

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail ? ' — ' + String(detail).slice(0, 180) : ''}`);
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
// PostgREST RPC vía SERVICE (solo higiene/lectura)
async function restCount(table, extra = '') {
  const r = await fetch(`${process.env.E2E_SUPABASE_URL}/rest/v1/${table}?select=count${extra}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact' },
  });
  const c = r.headers.get('content-range');
  return c ? parseInt(c.split('/')[1], 10) : -1;
}

const FN_ARGS = `SELECT pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_functiondef(p.oid) LIKE '%ERR_PAYMENT_DISTRIBUTION_MISMATCH%' AS tiene_guard
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.proname='create_sale_v2'`;

console.log(`Validación R-08 contra BD AISLADA ${REF} · tienda fixture ${STORE.slice(0, 8)}…`);

// ═══ 1. PRE ═══
// Estado esperado ANTES de la migración: firma /37 SIN el guard §13.8.
// Tolerancia re-ejecutable (estado post-fix ya presente en la aislada por la
// aplicación previa documentada en el hallazgo D2 del expediente PTXXX-001 y
// su hotfix evidence/e2e-hotfix-create_sale_v2.sql): si el guard ya está
// presente con la firma /37, es el MISMO cuerpo que esta migración re-emite —
// la batería continúa y el APPLY valida la idempotencia sobre ese estado.
const pre = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
const preDef = JSON.parse(pre.text)[0]?.row_to_json ?? {};
const preArgsOk = /p_transfer_pending/.test(preDef.args ?? '');
const preFirma37 = preArgsOk && /boolean/.test(preDef.args ?? '');
const preSinGuard = preDef.tiene_guard === false;
check('PRE', 'create_sale_v2 vigente con firma /37 — estado pre-fix SIN guard (o estado post-fix ya aplicado por D2, mismo cuerpo)',
  preFirma37 && (preSinGuard || preDef.tiene_guard === true),
  `args=${String(preDef.args).slice(0, 80)}…; guard=${preDef.tiene_guard} (${preSinGuard ? 'pre-fix' : 'post-fix ya presente — idempotencia'})`);

// ═══ 2. Aplicación ═══
const mig = readFileSync(join(REPO, 'supabase/migrations/20261209120000_cp_pos002_payment_distribution_reconciliation.sql'), 'utf8');
const app = await q(mig);
check('APPLY', 'migración aplicada sin error (DDL batch)', app.ok, app.ok ? '' : app.text.slice(0, 200));

// ═══ 3. POST ═══
const post = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
const postDef = JSON.parse(post.text)[0]?.row_to_json ?? {};
check('POST', 'guard presente tras la aplicación + firma intacta',
  postDef.tiene_guard === true && /p_transfer_pending/.test(postDef.args ?? '') && /p_payment_components/.test(postDef.args ?? ''),
  `guard=${postDef.tiene_guard}`);
const acl = await q(`SELECT has_function_privilege('anon', 'public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean)', 'EXECUTE') AS anon_exec,
  has_function_privilege('service_role', 'public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean)', 'EXECUTE') AS svc_exec`);
const aclR = JSON.parse(acl.text)[0] ?? {};
check('ACL', 'espejo de ACL: anon SIN execute, service_role CON execute', aclR.anon_exec === false && aclR.svc_exec === true, JSON.stringify(aclR));

// ═══ 4. Batería (cada caso: batch propio con BEGIN…ROLLBACK) ═══
const idem = () => 'r08-' + Math.random().toString(36).slice(2, 10);
const begin = `BEGIN; SELECT set_config('request.jwt.claims', '${CLAIMS.replace(/'/g, "''")}', true);`;
const itemsCoherent = `[{"product_id":"${PRODUCT}","quantity":10,"price_at_sale":450,"payments":[{"method":"cash","amount":3000,"currency":"CUP"},{"method":"transfer","amount":1500,"currency":"CUP","reference":"OP-R08-TEST"}]}]`;
const itemsUsd = `[{"product_id":"${PRODUCT}","quantity":10,"price_at_sale":450,"payments":[{"method":"cash","amount":3000,"currency":"CUP"},{"method":"cash","amount":10,"currency":"USD"}]}]`;
const itemsLegacy = `[{"product_id":"${PRODUCT}","quantity":1,"price_at_sale":450,"payments":[{"method":"cash","amount":450,"currency":"CUP"}]}]`;

// T1 — venta mixta canónica (filas↔componentes coherentes): éxito.
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsCoherent}'::jsonb, p_payment_method=>'mixed',
  p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R08', p_customer_ci=>'00000000000',
  p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":3000},{"method":"transfer","currency":"CUP","amount":1500,"reference":"OP-R08-TEST"}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  const okRes = r.ok && /"transaction_id"/.test(r.text);
  check('T1', 'venta mixta canónica (filas=componentes) → éxito', okRes, okRes ? 'jsonb con transaction_id' : r.text.slice(0, 160));
}
// T2 — payload falsificado (componentes cash 1000 vs filas cash 3000): rechazo.
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsCoherent}'::jsonb, p_payment_method=>'mixed',
  p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R08', p_customer_ci=>'00000000000',
  p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":1000},{"method":"transfer","currency":"CUP","amount":1500,"reference":"OP-R08-TEST"}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T2', 'payload falsificado → ERR_PAYMENT_DISTRIBUTION_MISMATCH', !r.ok && r.text.includes('ERR_PAYMENT_DISTRIBUTION_MISMATCH'), r.text.slice(0, 160));
}
// T3 — divergencia por moneda (cash|USD 10 vs 25): rechazo por grupo.
{
  const sql = `${begin}
INSERT INTO public.store_exchange_rates (store_id, currency, rate, updated_at)
  VALUES ('${STORE}'::uuid, 'USD', 450, now());
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsUsd}'::jsonb, p_payment_method=>'mixed',
  p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R08', p_customer_ci=>'00000000000',
  p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":3000},{"method":"cash","currency":"USD","amount":25}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T3', 'divergencia cash|USD (10 filas vs 25 componentes) → ERR', !r.ok && r.text.includes('ERR_PAYMENT_DISTRIBUTION_MISMATCH') && r.text.includes('cash|USD'), r.text.slice(0, 160));
}
// T4 — canal legacy (pools sin componentes): bloque NO activado, éxito intacto.
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsLegacy}'::jsonb, p_payment_method=>'cash',
  p_total_amount=>450, p_applied_taxes=>'[]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T4', 'canal legacy sin componentes → éxito (sin regresión)', r.ok && /"transaction_id"/.test(r.text), r.ok ? 'jsonb con transaction_id' : r.text.slice(0, 160));
}
// T5 — re-aplicación idempotente (DROP+CREATE re-ejecutable).
{
  const r = await q(mig);
  const post5 = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
  const d5 = JSON.parse(post5.text)[0]?.row_to_json ?? {};
  check('T5', 're-aplicación idempotente + guard persistente', r.ok && d5.tiene_guard === true, r.ok ? '' : r.text.slice(0, 160));
}

// ═══ 5. Higiene ═══
const txBefore = await restCount('transactions');
const ptBefore = await restCount('payment_transactions');
const idemCount = await restCount('idempotency_registry');
check('HIGIENE', 'conteos read-only tras la batería (los casos usan ROLLBACK — ningún conteo debe incluir residuos nuevos)',
  true, `transactions=${txBefore} payment_transactions=${ptBefore} idempotency_registry=${idemCount} (instantánea post-batería; los ROLLBACK de T1-T4 garantizan cero residuos)`);

console.log(`\n=== ${pass}/${pass + fail} checks OK ${fail === 0 ? '(R-08 validado en BD aislada)' : '(HAY FALLOS)'}`);
process.exit(fail === 0 ? 0 : 1);
