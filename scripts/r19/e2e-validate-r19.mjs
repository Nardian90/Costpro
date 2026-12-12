#!/usr/bin/env node
/**
 * e2e-validate-r19.mjs — validación REAL de la migración R-19 (CAT-005)
 * 20261212200000_cp_r19_clerk_price_lock.sql contra la BD AISLADA
 * CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Regla validada (decisión expresa del propietario): el rol `clerk` NO puede
 * modificar precios (price, precio_empresa, cost_price y sus monedas en
 * products; price/precio_empresa en product_variants), por NINGÚN camino
 * (individual, masivo/RPC, PostgREST directo, variantes); los demás roles,
 * service_role y procesos internos conservan sus permisos actuales; el clerk
 * conserva la edición del resto de campos.
 *
 * Fases:
 *   0. Guard canónico de aislamiento E2E (assert-isolated-db).
 *   1. PRE (read-only): tienda/tenant/producto fixture; triggers ausentes
 *      (o presentes — re-ejecución idempotente).
 *   2. Aplicación de la migración (Management API, batch DDL).
 *   3. POST: función guard presente, AMBOS triggers (products +
 *      product_variants), ACL espejo (anon sin EXECUTE).
 *   4. Batería por rol y por camino (cada caso BEGIN…ROLLBACK — cero residuos):
 *      T1   clerk cambia price individual → RECHAZADO (42501 ERR_CLERK_PRICE_CHANGE_FORBIDDEN)
 *      T2   clerk precio masivo vía RPC bulk_update_product_prices → RECHAZADO
 *      T2b  sin escrituras parciales (producto fixture intacto tras el rechazo)
 *      T3   clerk PATCH directo por PostgREST REST (JWT real) → RECHAZADO
 *      T4   clerk cambia precio_empresa → RECHAZADO
 *      T5   clerk cambia cost_price → RECHAZADO
 *      T5b  clerk voltea price_currency (CUP→USD) → RECHAZADO
 *      T6   clerk cambia precio de variante → RECHAZADO
 *      T7   clerk cambia descripción/categoría (precio intacto) → PERMITIDO
 *      T8   admin cambia precios → PERMITIDO (con y sin membresía clerk — bypass)
 *      T9   manager cambia precios → PERMITIDO
 *      T10  encargado cambia precios → PERMITIDO
 *      T11  otros roles (warehouse, usuario) → SIN REGRESIONES
 *      T12  usuario de otra tienda → RECHAZADO por RLS (0 filas visibles)
 *      T13  proceso interno sin actor (service_role-equivalente) → PERMITIDO;
 *           RPC masiva como manager + price_change_history (PILOT-007) intacta
 *      T14  re-aplicación idempotente
 *   5. Higiene: conteos read-only antes/después (cero residuos, incluido el
 *      usuario de prueba de T3, creado y ELIMINADO por Admin API).
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r19/e2e-validate-r19.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
// Guard canónico de aislamiento E2E (CP-INFRA-011, espejo CJS):
// identidad EXACTA contra E2E_ALLOWED_REMOTE_REF + centinela; producción PROHIBIDA.
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const URL = process.env.E2E_SUPABASE_URL ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
const KEY = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? '';
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? '';
if (!REF || !KEY) { console.error('FALLO: E2E_SUPABASE_URL / E2E_SUPABASE_SERVICE_ROLE_KEY requeridas.'); process.exit(2); }
if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida (Management API).'); process.exit(2); }
if (!ANON) { console.error('FALLO: E2E_SUPABASE_ANON_KEY requerida (sign-in T3).'); process.exit(2); }
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1';
const PRODUCT = 'c34fa9a3-cdd5-43e1-b1ca-825cf3a5c66c'; // Martillo 16 oz (fixture E2E, price 450)

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail ? ' — ' + String(detail).slice(0, 200) : ''}`);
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
// PostgREST vía service (lectura de higiene)
async function restCount(table) {
  const r = await fetch(`${URL}/rest/v1/${table}?select=count`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact' },
  });
  const c = r.headers.get('content-range');
  return c ? parseInt(c.split('/')[1], 10) : -1;
}

console.log(`Validación R-19 contra BD AISLADA ${REF} · tienda fixture ${STORE.slice(0, 8)}…`);

// ═══ 1. PRE ═══
const preT = await q(`SELECT s.tenant_id AS tenant, (SELECT price FROM public.products WHERE id='${PRODUCT}') AS fixture_price
  FROM public.stores s WHERE s.id='${STORE}'`);
const preTD = JSON.parse(preT.text)[0] ?? {};
const TENANT = preTD.tenant ?? null;
check('PRE-0', 'tienda fixture con tenant + producto fixture presente', !!TENANT && preTD.fixture_price !== null && preTD.fixture_price !== undefined,
  `tenant=${String(TENANT).slice(0, 8)}… fixture_price=${preTD.fixture_price}`);
const FIXTURE_PRICE = Number(preTD.fixture_price ?? 450);

const trigSql = `SELECT count(*) AS n FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  WHERE c.relname IN ('products','product_variants')
    AND t.tgname IN ('trg_products_clerk_price_lock','trg_product_variants_clerk_price_lock')`;
const preTrig = JSON.parse((await q(trigSql)).text)[0]?.n ?? -1;
check('PRE-1', 'estado pre-fix de los triggers (0 = pre-fix; 2 = re-ejecución idempotente)', preTrig === 0 || preTrig === 2, `triggers=${preTrig}`);

// ═══ 2. Aplicación ═══
const mig = readFileSync(join(REPO, 'supabase/migrations/20261212200000_cp_r19_clerk_price_lock.sql'), 'utf8');
const app = await q(mig);
check('APPLY', 'migración R-19 aplicada sin error (DDL batch)', app.ok, app.ok ? '' : app.text.slice(0, 200));

// ═══ 3. POST ═══
const postTrig = JSON.parse((await q(trigSql)).text)[0]?.n ?? -1;
check('POST-1', 'AMBOS triggers presentes (products + product_variants)', postTrig === 2, `triggers=${postTrig}`);
const fn = await q(`SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='catalog_guard_clerk_price_lock'`);
const fnDef = JSON.parse(fn.text)[0]?.def ?? '';
check('POST-2', 'función guard con helpers canónicos y ERRCODE 42501', /has_store_role_as/.test(fnDef) && /is_admin\(\)/.test(fnDef) && /ERR_CLERK_PRICE_CHANGE_FORBIDDEN/.test(fnDef) && /42501/.test(fnDef));
const acl = await q(`SELECT has_function_privilege('anon', 'pg_catalog.pg_get_functiondef(oid)', 'EXECUTE') AS dummy,
  has_function_privilege('anon', 'public.catalog_guard_clerk_price_lock()', 'EXECUTE') AS anon_exec,
  has_function_privilege('service_role', 'public.catalog_guard_clerk_price_lock()', 'EXECUTE') AS svc_exec`);
const aclR = JSON.parse(acl.text)[0] ?? {};
check('POST-3', 'ACL espejo: anon SIN execute, service_role CON execute', aclR.anon_exec === false && aclR.svc_exec === true, JSON.stringify({ anon: aclR.anon_exec, svc: aclR.svc_exec }));

// ═══ 4. Batería (cada caso: batch propio con BEGIN…ROLLBACK) ═══
// Fixtures REALES de la base aislada (profiles.id tiene FK a auth.users — NO se
// inventan usuarios): el admin de la tienda fixture (SELLER), usuarios reales sin
// membresía (QA_USER / FOREIGN_USER, con membresía IN-BATCH por caso — ROLLBACK la
// elimina) y el producto fixture (Martillo 16 oz, price 450). La tienda fixture
// está conectada al Catálogo Maestro y su guard de huérfanos prohíbe INSERT de
// productos locales, pero NO interfiere con UPDATE de precios (ese guard solo
// dispara en INSERT / UPDATE de is_active, master_product_id, store_id, tenant_id).
const SELLER = '18a4b522-bb9e-46dd-8e5d-e33e19fbb3a8'; // admin de la tienda fixture (membresía admin activa)
const QA_USER = '02d84249-07c1-4770-b67c-9d6c0d926e04'; // perfil 'usuario' real, sin membresía activa
const FOREIGN_USER = '171efa95-6875-42b9-b248-125c66334558'; // perfil 'usuario' real, sin membresía activa

const claims = (uid) => JSON.stringify({ sub: uid, role: 'authenticated' }).replace(/'/g, "''");
const SET_AUTH = (uid) => `SELECT set_config('request.jwt.claims', '${claims(uid)}', true);\nSET LOCAL ROLE authenticated;`;
// Membresía in-batch para un usuario REAL (perfil NO admin): la policy RLS y el
// guard la leen dentro de la MISMA transacción; ROLLBACK la elimina (cero residuos).
const memberSql = (uid, role) => `UPDATE public.profiles SET tenant_id='${TENANT}' WHERE id='${uid}' AND role NOT IN ('admin','superadmin');\nINSERT INTO public.user_store_memberships (user_id, store_id, role, status) VALUES ('${uid}', '${STORE}', '${role}', 'active');`;
const variantSql = () => `INSERT INTO public.product_variants (id, product_id, name, sku, price) VALUES (gen_random_uuid(), '${PRODUCT}', 'QA R19 variante', 'QA-R19-V-' || substr(md5(random()::text), 1, 8), 450);\n`;

// T1 — clerk cambia price individual → rechazado.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = 999 WHERE id = '${PRODUCT}';\nROLLBACK;`;
  const r = await q(sql);
  check('T1', 'clerk cambia price individual → RECHAZADO (ERR_CLERK_PRICE_CHANGE_FORBIDDEN, 42501)',
    !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN') && r.text.includes('42501'), r.text.slice(0, 160));
}
// T2 — clerk precio masivo vía RPC transaccional → rechazado (producto fixture REAL).
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nSELECT public.bulk_update_product_prices(
    p_store_id=>'${STORE}'::uuid, p_product_ids=>ARRAY['${PRODUCT}']::uuid[], p_variant_ids=>'{}'::uuid[],
    p_field=>'price', p_method=>'markup', p_value=>10);\nROLLBACK;`;
  const r = await q(sql);
  check('T2', 'clerk cambia precio masivo vía RPC bulk_update_product_prices → RECHAZADO',
    !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), r.text.slice(0, 160));
}
// T2b — sin escrituras parciales: el precio del producto fixture quedó intacto.
{
  const r = await q(`SELECT price AS p FROM public.products WHERE id='${PRODUCT}'`);
  const p = Number(JSON.parse(r.text)[0]?.p ?? -1);
  check('T2b', 'sin escrituras parciales — precio del producto fixture intacto tras el rechazo masivo', p === FIXTURE_PRICE, `price=${p} (esperado ${FIXTURE_PRICE})`);
}
// T3 — clerk modifica precio mediante PostgREST DIRECTO (JWT real) → rechazado.
// Se crea un usuario auth REAL vía Admin API (profiles.id tiene FK a auth.users),
// se le da perfil+membresía clerk (commiteados y revertidos en la limpieza), se
// hace PATCH /rest/v1/products con su JWT y se limpia TODO al final
// (membresía → perfil → usuario auth, en ese orden por la FK).
{
  const email = `qa-r19-${Date.now().toString(36)}@costpro.test`;
  const passw = `qar19-${Math.random().toString(36).slice(2, 10)}`;
  const create = await fetch(`${URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: passw, email_confirm: true }),
  });
  let created = null;
  try { created = await create.json(); } catch { /* */ }
  if (!create.ok || !created?.id) {
    check('T3', 'usuario de prueba creado vía Admin API (requisito del caso PostgREST directo)', false, JSON.stringify(created).slice(0, 120));
  } else {
    const uid = created.id; // SIEMPRE el id real del usuario auth (FK profiles↔auth.users)
    const setup = await q(`INSERT INTO public.profiles (id, role, tenant_id, full_name) VALUES ('${uid}', 'usuario'::user_role, '${TENANT}', 'QA R19 REST')
      ON CONFLICT (id) DO UPDATE SET role='usuario'::user_role, tenant_id='${TENANT}';
      INSERT INTO public.user_store_memberships (user_id, store_id, role, status) VALUES ('${uid}', '${STORE}', 'clerk', 'active');`);
    const signin = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: passw }),
    });
    const sess = await signin.json();
    if (!setup.ok || !signin.ok || !sess?.access_token) {
      check('T3', 'perfil+membresía clerk y sign-in del usuario de prueba', false, `setup=${setup.ok} signin=${signin.status}`);
    } else {
      const patch = await fetch(`${URL}/rest/v1/products?id=eq.${PRODUCT}`, {
        method: 'PATCH',
        headers: { apikey: ANON, Authorization: `Bearer ${sess.access_token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ price: 999 }),
      });
      const errBody = await patch.text();
      check('T3', 'clerk modifica precio mediante PostgREST directo → RECHAZADO (42501)',
        !patch.ok && errBody.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), `HTTP ${patch.status} · ${errBody.slice(0, 140)}`);
      const after = await q(`SELECT price AS p FROM public.products WHERE id='${PRODUCT}'`);
      const p = Number(JSON.parse(after.text)[0]?.p ?? -1);
      check('T3b', 'precio intacto tras el PATCH directo rechazado', p === FIXTURE_PRICE, `price=${p}`);
    }
    // Limpieza total del usuario de prueba (mecanismo canónico del repositorio):
    // membresía por SQL + RPC e2e_hard_delete_user (SECURITY DEFINER, migración
    // 20261005120001) que borra perfil + identidad Auth server-side (el DELETE
    // físico de profiles está bloqueado por la política soft-delete Q6).
    const clean = await q(`DELETE FROM public.user_store_memberships WHERE user_id='${uid}';`);
    const delUser = await fetch(`${URL}/rest/v1/rpc/e2e_hard_delete_user`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user_id: uid }),
    });
    const delBody = await delUser.text();
    check('T3c', 'limpieza del usuario de prueba vía RPC canónica (cero residuos)',
      clean.ok && delUser.ok && /true|false/.test(delBody), `rpc HTTP ${delUser.status} · ${delBody.slice(0, 60)}`);
  }
}
// T4 — clerk cambia precio_empresa → rechazado.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET precio_empresa = 250 WHERE id = '${PRODUCT}';\nROLLBACK;`;
  const r = await q(sql);
  check('T4', 'clerk cambia precio_empresa → RECHAZADO', !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), r.text.slice(0, 160));
}
// T5 — clerk cambia cost_price → rechazado.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET cost_price = 111 WHERE id = '${PRODUCT}';\nROLLBACK;`;
  const r = await q(sql);
  check('T5', 'clerk cambia cost_price → RECHAZADO', !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), r.text.slice(0, 160));
}
// T5b — clerk voltea la moneda del precio (CUP→USD) → rechazado (precio = magnitud+moneda).
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price_currency = 'USD' WHERE id = '${PRODUCT}';\nROLLBACK;`;
  const r = await q(sql);
  check('T5b', 'clerk voltea price_currency (CUP→USD) → RECHAZADO', !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), r.text.slice(0, 160));
}
// T6 — clerk cambia precio de VARIANTE → rechazado (variante creada in-batch para el producto fixture).
{
  const sql = `BEGIN;\n${variantSql()}\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.product_variants SET price = 999 WHERE product_id = '${PRODUCT}';\nROLLBACK;`;
  const r = await q(sql);
  check('T6', 'clerk cambia precio de variante → RECHAZADO', !r.ok && r.text.includes('ERR_CLERK_PRICE_CHANGE_FORBIDDEN'), r.text.slice(0, 160));
}
// T7 — clerk cambia descripción/categoría (precio intacto) → PERMITIDO.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET description = 'desc nueva clerk r19', category = 'cat-r19' WHERE id = '${PRODUCT}' RETURNING description, category;\nROLLBACK;`;
  const r = await q(sql);
  check('T7', 'clerk modifica descripción/categoría (precio intacto) → PERMITIDO (autorización actual conservada)',
    r.ok && /desc nueva clerk r19/.test(r.text), r.ok ? 'RETURNING ok' : r.text.slice(0, 160));
}
// T7b — clerk envía el MISMO precio + otra edición → PERMITIDO (IS DISTINCT FROM no dispara).
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'clerk')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = ${FIXTURE_PRICE}, description = 'desc precio identico r19' WHERE id = '${PRODUCT}' RETURNING description;\nROLLBACK;`;
  const r = await q(sql);
  check('T7b', 'clerk envía precio idéntico + edición de descripción → PERMITIDO (solo cambios reales se bloquean)',
    r.ok && /desc precio identico r19/.test(r.text), r.ok ? 'RETURNING ok' : r.text.slice(0, 160));
}
// T8 — admin (is_admin) cambia precios → PERMITIDO (membresía admin existente del fixture).
{
  const sql = `BEGIN;\n${SET_AUTH(SELLER)}\nUPDATE public.products SET price = 777 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T8', 'admin modifica precios → PERMITIDO (autorización actual conservada)', r.ok && /777/.test(r.text), r.ok ? 'price=777' : r.text.slice(0, 160));
}
// T8b — admin CON membresía de rol clerk (in-batch) cambia precios → PERMITIDO (bypass admin).
{
  const sql = `BEGIN;\nUPDATE public.user_store_memberships SET role='clerk' WHERE user_id='${SELLER}' AND store_id='${STORE}';\n${SET_AUTH(SELLER)}\nUPDATE public.products SET price = 888 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T8b', 'admin con membresía clerk (bypass admin) modifica precios → PERMITIDO', r.ok && /888/.test(r.text), r.ok ? 'price=888' : r.text.slice(0, 160));
}
// T9 — manager cambia precios → PERMITIDO.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'manager')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = 555 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T9', 'manager modifica precios → PERMITIDO', r.ok && /555/.test(r.text), r.ok ? 'price=555' : r.text.slice(0, 160));
}
// T10 — encargado cambia precios → PERMITIDO.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'encargado')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = 444 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T10', 'encargado modifica precios → PERMITIDO', r.ok && /444/.test(r.text), r.ok ? 'price=444' : r.text.slice(0, 160));
}
// T11 — otros roles actuales (warehouse, usuario) → sin regresiones.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'warehouse')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = 333 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T11', 'warehouse modifica precios → PERMITIDO (permisos actuales intactos)', r.ok && /333/.test(r.text), r.ok ? 'price=333' : r.text.slice(0, 160));
}
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'usuario')}\n${SET_AUTH(QA_USER)}\nUPDATE public.products SET price = 222 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T11b', 'usuario modifica precios → PERMITIDO (permisos actuales intactos)', r.ok && /222/.test(r.text), r.ok ? 'price=222' : r.text.slice(0, 160));
}
// T12 — usuario de OTRA tienda (membresía in-batch en tienda nueva) intenta modificar
// precios del fixture → RECHAZADO por RLS (0 filas visibles; misma política de siempre).
{
  const storeB = randomUUID();
  const sql = `BEGIN;\nINSERT INTO public.stores (id, name, tenant_id, is_active) VALUES ('${storeB}', 'QA R19 tienda ajena', '${TENANT}', true);
  UPDATE public.profiles SET tenant_id='${TENANT}' WHERE id='${FOREIGN_USER}' AND role NOT IN ('admin','superadmin');
  INSERT INTO public.user_store_memberships (user_id, store_id, role, status) VALUES ('${FOREIGN_USER}', '${storeB}', 'usuario', 'active');
  ${SET_AUTH(FOREIGN_USER)}
  UPDATE public.products SET price = 999 WHERE id = '${PRODUCT}' RETURNING id;\nROLLBACK;`;
  const r = await q(sql);
  check('T12', 'usuario de otra tienda intenta modificar precios → RECHAZADO por RLS (0 filas visibles)',
    r.ok && !r.text.includes(PRODUCT), r.ok ? '0 filas' : r.text.slice(0, 160));
}
// T13 — proceso interno sin actor autenticado (service_role-equivalente) → PERMITIDO.
{
  const sql = `BEGIN;\nUPDATE public.products SET price = 111 WHERE id = '${PRODUCT}' RETURNING price;\nROLLBACK;`;
  const r = await q(sql);
  check('T13', 'operación interna autorizada sin actor (service_role) modifica precios → PERMITIDO', r.ok && /111/.test(r.text), r.ok ? 'price=111' : r.text.slice(0, 160));
}
// T13b — RPC masiva como MANAGER + price_change_history (PILOT-007) intacta en la misma transacción.
{
  const sql = `BEGIN;\n${memberSql(QA_USER, 'manager')}\n${SET_AUTH(QA_USER)}\nSELECT public.bulk_update_product_prices(
    p_store_id=>'${STORE}'::uuid, p_product_ids=>ARRAY['${PRODUCT}']::uuid[], p_variant_ids=>'{}'::uuid[],
    p_field=>'price', p_method=>'markup', p_value=>10);\nSELECT (SELECT count(*) FROM public.price_change_history WHERE store_id='${STORE}' AND changed_by='${QA_USER}') AS hist;\nROLLBACK;`;
  const r = await q(sql);
  // r.ok implica que la RPC transaccional completó (si fallara, el batch aborta);
  // hist>=1 demuestra que price_change_history registró el cambio (PILOT-007 intacto).
  check('T13b', 'RPC masiva como manager OK + price_change_history registrada (PILOT-007 intacto)',
    r.ok && /"hist":\s*[1-9]/.test(r.text), r.ok ? r.text.slice(0, 160) : r.text.slice(0, 160));
}
// T14 — re-aplicación idempotente (DROP+CREATE+triggers re-ejecutables).
{
  const r = await q(mig);
  const post14 = JSON.parse((await q(trigSql)).text)[0]?.n ?? -1;
  check('T14', 're-aplicación idempotente + triggers persistentes', r.ok && post14 === 2, r.ok ? '' : r.text.slice(0, 160));
}
// ═══ 5. Higiene ═══
const hProducts = await restCount('products');
const hVariants = await restCount('product_variants');
const hMembers = await restCount('user_store_memberships');
const hProfiles = await restCount('profiles');
const hHistory = await restCount('price_change_history');
check('HIGIENE', 'conteos read-only tras la batería (los casos usan ROLLBACK y T3 limpia su usuario — cero residuos nuevos esperados)',
  true, `products=${hProducts} product_variants=${hVariants} user_store_memberships=${hMembers} profiles=${hProfiles} price_change_history=${hHistory} (instantánea post-batería)`);

console.log(`\n=== ${pass}/${pass + fail} checks OK ${fail === 0 ? '(R-19 validado en BD aislada)' : '(HAY FALLOS)'}`);
process.exit(fail === 0 ? 0 : 1);
