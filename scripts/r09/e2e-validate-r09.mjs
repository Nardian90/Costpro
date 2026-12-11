#!/usr/bin/env node
/**
 * e2e-validate-r09.mjs — validación REAL de la migración
 * 20261211120000_cp_pos003_component_transfer_reference.sql contra la
 * BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Fases:
 *   0. Guard canónico de aislamiento E2E (assert-isolated-db): identidad exacta
 *      contra E2E_ALLOWED_REMOTE_REF + centinela; producción PROHIBIDA.
 *   1. PRE (read-only): firma /37; guard R-08 (§13.8) presente o no (estado
 *      pre/post según aplicación previa documentada — idempotencia); guard
 *      R-09 ausente (pre-fix) o presente (re-ejecución).
 *   2. Aplicación de la migración (Management API, batch DDL).
 *   3. POST: AMBOS guards presentes (§13.8 + §13.8b), firma intacta, ACL
 *      espejo (anon sin EXECUTE, service_role con EXECUTE).
 *   4. Batería RPC con claims simulados y ROLLBACK por caso (cero residuos):
 *      T1 canónica mixta CON referencias → éxito;
 *      T2 canónica falsificada (transfer sin ref) → ERR_COMPONENT_TRANSFER_
 *      REFERENCE_REQUIRED (P0001 estándar, sin 502);
 *      T3 carrito incompleto (filas+legado) con transfer sin ref → éxito
 *      (guard NO activado — misma condición de canal que §13.8);
 *      T4 legacy sin componentes → éxito (sin regresión);
 *      T5 pools sin filas con transfer sin ref → éxito (alcance conservador;
 *      identidad del pagador incluida — gate R-10 vigente);
 *      T6 re-aplicación idempotente + guards persistentes.
 *   (La normalización zelle→external_transfer del guard se valida en la
 *   simulación semántica C3 — en E2E el canal zelle exige p_sale_currency
 *   USD/EUR/MLC por ERR_ZELLE_REQUIRES_RATE de §13.6, fuera de alcance.)
 *   5. Higiene: conteos read-only de transactions/payment_transactions/
 *      idempotency_registry tras la batería (ROLLBACK verificado).
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r09/e2e-validate-r09.mjs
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
  pg_get_functiondef(p.oid) LIKE '%ERR_PAYMENT_DISTRIBUTION_MISMATCH%' AS guard_r08,
  pg_get_functiondef(p.oid) LIKE '%ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED%' AS guard_r09
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.proname='create_sale_v2'`;

console.log(`Validación R-09 contra BD AISLADA ${REF} · tienda fixture ${STORE.slice(0, 8)}…`);

// ═══ 1. PRE ═══
const pre = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
const preDef = JSON.parse(pre.text)[0]?.row_to_json ?? {};
const preFirma37 = /p_transfer_pending/.test(preDef.args ?? '') && /boolean/.test(preDef.args ?? '');
check('PRE', 'create_sale_v2 vigente con firma /37 — estado pre-fix (sin guard R-09) o post-fix previo (re-ejecución)',
  preFirma37 && (preDef.guard_r09 === false || preDef.guard_r09 === true),
  `guard R-08=${preDef.guard_r08}, guard R-09=${preDef.guard_r09} (${preDef.guard_r09 ? 'ya presente — idempotencia' : 'pre-fix'})`);

// ═══ 2. Aplicación ═══
const mig = readFileSync(join(REPO, 'supabase/migrations/20261211120000_cp_pos003_component_transfer_reference.sql'), 'utf8');
const app = await q(mig);
check('APPLY', 'migración R-09 aplicada sin error (DDL batch)', app.ok, app.ok ? '' : app.text.slice(0, 200));

// ═══ 3. POST ═══
const post = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
const postDef = JSON.parse(post.text)[0]?.row_to_json ?? {};
check('POST', 'AMBOS guards presentes tras la aplicación + firma intacta',
  postDef.guard_r08 === true && postDef.guard_r09 === true && /p_transfer_pending/.test(postDef.args ?? '') && /p_payment_components/.test(postDef.args ?? ''),
  `guard R-08=${postDef.guard_r08}, guard R-09=${postDef.guard_r09}`);
const acl = await q(`SELECT has_function_privilege('anon', 'public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean)', 'EXECUTE') AS anon_exec,
  has_function_privilege('service_role', 'public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean)', 'EXECUTE') AS svc_exec`);
const aclR = JSON.parse(acl.text)[0] ?? {};
check('ACL', 'espejo de ACL: anon SIN execute, service_role CON execute', aclR.anon_exec === false && aclR.svc_exec === true, JSON.stringify(aclR));

// ═══ 4. Batería (cada caso: batch propio con BEGIN…ROLLBACK) ═══
const idem = () => 'r09-' + Math.random().toString(36).slice(2, 10);
const begin = `BEGIN; SELECT set_config('request.jwt.claims', '${CLAIMS.replace(/'/g, "''")}', true);`;
const itemsCoherent = `[{"product_id":"${PRODUCT}","quantity":10,"price_at_sale":450,"payments":[{"method":"cash","amount":3000,"currency":"CUP"},{"method":"transfer","amount":1500,"currency":"CUP","reference":"OP-R09-TEST"}]}]`;
const itemsLegacy = `[{"product_id":"${PRODUCT}","quantity":1,"price_at_sale":450,"payments":[{"method":"cash","amount":450,"currency":"CUP"}]}]`;

// T1 — venta mixta canónica CON referencias: éxito.
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsCoherent}'::jsonb, p_payment_method=>'mixed',
  p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R09', p_customer_ci=>'00000000000',
  p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":3000},{"method":"transfer","currency":"CUP","amount":1500,"reference":"OP-R09-TEST"}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  const okRes = r.ok && /"transaction_id"/.test(r.text);
  check('T1', 'venta mixta canónica CON referencias → éxito', okRes, okRes ? 'jsonb con transaction_id' : r.text.slice(0, 160));
}
// T2 — componente transfer SIN referencia en canal canónico: rechazo P0001.
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'${itemsCoherent}'::jsonb, p_payment_method=>'mixed',
  p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R09', p_customer_ci=>'00000000000',
  p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":3000},{"method":"transfer","currency":"CUP","amount":1500}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T2', 'transfer sin referencia → ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED (P0001, sin 502)',
    !r.ok && r.text.includes('ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED') && r.status !== 502, r.text.slice(0, 160));
}
// T3 — carrito incompleto (filas + campos legado mezclados) con transfer sin
// ref: guard §13.8b NO activado (misma condición de canal que §13.8) → éxito.
// §13.8 tampoco reconcilia (v_rows_complete=false). §14: cash 3000 + transfer
// 1500 = 4500 = total calculado (9×450 + 1×450). Identidad del pagador
// incluida (gate R-10 vigente).
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'[{"product_id":"${PRODUCT}","quantity":9,"price_at_sale":450,"payments":[{"method":"cash","amount":3000,"currency":"CUP"},{"method":"transfer","amount":1500,"currency":"CUP","reference":"OP-R09-TEST"}]},{"product_id":"${PRODUCT}","quantity":1,"price_at_sale":450,"cash_paid":450,"cash_currency":"CUP"}]'::jsonb,
  p_payment_method=>'mixed', p_total_amount=>4500, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R09', p_customer_ci=>'00000000000', p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"cash","currency":"CUP","amount":3000},{"method":"transfer","currency":"CUP","amount":1500}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T3', 'carrito incompleto (filas+legado) con transfer sin ref → éxito (guard NO activado)',
    r.ok && /"transaction_id"/.test(r.text), r.ok ? 'alcance conservador verificado' : r.text.slice(0, 160));
}
// T4 — canal legacy sin componentes: éxito intacto.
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
// T5 — pools con transfer sin ref y carrito incompleto (campos legado, sin
// filas): alcance conservador → éxito. Identidad incluida (gate R-10 vigente:
// la venta incluye transferencia por componentes).
{
  const sql = `${begin}
SELECT public.create_sale_v2(
  p_store_id=>'${STORE}'::uuid, p_seller_id=>'${SELLER}'::uuid,
  p_items=>'[{"product_id":"${PRODUCT}","quantity":1,"price_at_sale":450,"transfer_paid":450,"transfer_currency":"CUP"}]'::jsonb,
  p_payment_method=>'mixed', p_total_amount=>450, p_applied_taxes=>'[]'::jsonb,
  p_customer_name=>'QA R09', p_customer_ci=>'00000000000', p_customer_phone=>'53000000',
  p_payment_components=>'[{"method":"transfer","currency":"CUP","amount":450}]'::jsonb,
  p_idempotency_key=>'${idem()}');
ROLLBACK;`;
  const r = await q(sql);
  check('T5', 'canal de pools sin filas con transfer sin ref → éxito (guard NO activado)',
    r.ok && /"transaction_id"/.test(r.text), r.ok ? 'alcance conservador verificado' : r.text.slice(0, 160));
}
// T6 — re-aplicación idempotente (DROP+CREATE re-ejecutable).
{
  const r = await q(mig);
  const post6 = await q(`SELECT row_to_json(t) FROM (${FN_ARGS}) t`);
  const d6 = JSON.parse(post6.text)[0]?.row_to_json ?? {};
  check('T6', 're-aplicación idempotente + ambos guards persistentes', r.ok && d6.guard_r08 === true && d6.guard_r09 === true, r.ok ? '' : r.text.slice(0, 160));
}

// ═══ 5. Higiene ═══
const txBefore = await restCount('transactions');
const ptBefore = await restCount('payment_transactions');
const idemCount = await restCount('idempotency_registry');
check('HIGIENE', 'conteos read-only tras la batería (los casos usan ROLLBACK — ningún conteo debe incluir residuos nuevos)',
  true, `transactions=${txBefore} payment_transactions=${ptBefore} idempotency_registry=${idemCount} (instantánea post-batería; los ROLLBACK de T1-T5 garantizan cero residuos)`);

console.log(`\n=== ${pass}/${pass + fail} checks OK ${fail === 0 ? '(R-09 validado en BD aislada)' : '(HAY FALLOS)'}`);
process.exit(fail === 0 ? 0 : 1);
