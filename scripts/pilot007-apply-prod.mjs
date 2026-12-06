#!/usr/bin/env node
/**
 * PILOT-007 — Aplicación GOBERNADA de la migración del Catálogo
 * `20261206120000_pilot007_bulk_update_product_prices.sql` (RPC transaccional
 * `bulk_update_product_prices`) a PRODUCCIÓN CostproBD (wthkddeleylijmonclxg).
 *
 * ESTADO REAL (documentado en el expediente PILOT-007):
 *   · La sesión del 2026-12-06 aplicó esta migración en CostproBD mediante un
 *     script transitorio (patrón pilot005-apply-prod, Management API
 *     /database/query + NOTIFY pgrst reload). Las sondas post-aplicación
 *     fallaron POR RESOLUCIÓN DE TIPOS DE ARRAYS (`ARRAY[]` sin cast explícito)
 *     — no por un defecto del objeto. La función quedó aplicada.
 *   · Este script VERSIONADO reemplaza aquel mecanismo transitorio para
 *     reproducibilidad y gobernanza: re-verifica TODO con casts explícitos
 *     (`ARRAY[]::uuid[]`) y solo aplicaría si el objeto NO existiera.
 *
 * AUTORIZACIÓN: el propietario la concedió EXPRESAMENTE en el encargo de
 * PILOT-007 (§0, 06/12/2026) y la reconfirmó en la continuación post-merge
 * («la autorización de producción concedida… sigue vigente para la migración
 * 20261206120000 y las operaciones aditivas necesarias dentro de su alcance»).
 *
 * Uso:
 *   ALLOW_PROD=read-only node scripts/pilot007-apply-prod.mjs --check
 *     → SOLO verificación read-only (nada aplica; 24 comprobaciones).
 *
 *   ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *     node scripts/pilot007-apply-prod.mjs --target prod --confirm-prod
 *     → Pre-verifica; si la función YA existe → RECHAZO CONTROLADO (exit 0,
 *       sin re-aplicar); si NO existe → aplica UNA SOLA VEZ + post-verificación.
 *
 * Cumplimiento (CP-INFRA-019 + Writers Gate):
 *   · Guard assertNotProduction con projectRef REAL en CADA llamada.
 *   · Doble flag para escritura (--confirm-prod + ALLOW_PROD_WRITE=I_UNDERSTAND).
 *   · Identificación inequívoca del proyecto (ref wthkddeleylijmonclxg).
 *   · Comprobación de estado previo + aborto ante estado inesperado.
 *   · Post-verificación completa (firma, ACL, RLS, search_path, definición,
 *     guards no mutantes con casts explícitos, PostgREST, schema cache).
 *   · Sin secretos versionados (TOKEN del .env local).
 *   · Registrado en scripts/lib/writers.manifest.json (guardProtected).
 *   · Idempotente por diseño (CREATE OR REPLACE) + rechazo controlado.
 *   · SIN escrituras de datos comerciales: las sondas usan parámetros
 *     INVÁLIDOS que abortan en los guards ANTES de cualquier UPDATE/INSERT.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const TOKEN = env.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m)[1].trim();
const ANON = env.match(/^NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)$/m)[1].trim();
const PROD_REF = 'wthkddeleylijmonclxg';

const MIGRATION = 'supabase/migrations/20261206120000_pilot007_bulk_update_product_prices.sql';
const EVIDENCE_DIR = process.env.PILOT007_EVIDENCE_DIR || join(ROOT, '.pilot007-linea-b-evidence');
mkdirSync(EVIDENCE_DIR, { recursive: true });

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const confirmProd = args.includes('--confirm-prod');
const wantsApply = args.includes('--target') && args.includes('prod');

if (!args.length) {
  console.error('USO: node scripts/pilot007-apply-prod.mjs [--check | --target prod --confirm-prod]');
  console.error('     (lectura exige ALLOW_PROD=read-only; escritura además ALLOW_PROD_WRITE=I_UNDERSTAND — CP-INFRA-019)');
  process.exit(2);
}
if (wantsApply && !confirmProd) {
  console.error('SEGURIDAD: para aplicar en PRODUCCIÓN se exige --confirm-prod (doble flag).');
  process.exit(2);
}

async function runSql(query, mode = 'read') {
  assertNotProduction({ mode, projectRef: PROD_REF, context: 'scripts/pilot007-apply-prod.mjs' });
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${text.slice(0, 800)}`);
    err.httpStatus = res.status;
    err.body = text.slice(0, 2000);
    throw err;
  }
  return JSON.parse(text);
}

const migSql = readFileSync(join(ROOT, MIGRATION), 'utf8');
const migSha = createHash('sha256').update(migSql).digest('hex');

// ── PRE-VERIFICACIÓN READ-ONLY (siempre) ─────────────────────────────────────
const funcsBefore = await runSql(`
  SELECT p.oid::int AS oid, pg_get_function_identity_arguments(p.oid) AS args,
         p.prosecdef AS security_definer, array_to_string(p.proconfig, '; ') AS config,
         pg_get_functiondef(p.oid) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'bulk_update_product_prices';
`);
const estado = {
  funcion_existe: funcsBefore.length > 0,
  sobrecargas: funcsBefore.length,
};
console.log(`PRE-VERIFICACIÓN (producción ${PROD_REF}, read-only):`, JSON.stringify(estado));
console.log(`Migración: ${MIGRATION} · sha256 ${migSha.slice(0, 16)}…`);

if (checkOnly) {
  // Modo verificación completa: delega en la batería íntegra (abajo).
}

// ── APLICACIÓN (solo si NO existe; rechazo controlado si ya está aplicada) ──
let aplicoAhora = false;
if (wantsApply) {
  if (estado.funcion_existe) {
    console.log('RECHAZO CONTROLADO: la función YA está aplicada en producción — no se re-aplica (gobernanza: el objeto existente ES la evidencia).');
    console.log('Para certificar el estado, ejecutar: ALLOW_PROD=read-only node scripts/pilot007-apply-prod.mjs --check');
  } else {
    console.log(`Aplicando ${MIGRATION} → producción (${PROD_REF}) …`);
    assertNotProduction({ mode: 'write', projectRef: PROD_REF, context: 'scripts/pilot007-apply-prod.mjs' });
    const applyRes = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: migSql }),
    });
    const applyText = await applyRes.text();
    console.log('HTTP', applyRes.status);
    if (!applyRes.ok) {
      console.error('FALLO DE APLICACIÓN:', applyText.slice(0, 3000));
      console.error('PROTOCOLO: NO continuar con cambios parciales. Ejecutar --check para inspeccionar qué objetos alcanzaron a crearse.');
      process.exit(1);
    }
    aplicoAhora = true;
    console.log('resultado:', applyText.slice(0, 300) || '(sin filas)');
    const reload = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
    });
    console.log('pgrst reload: HTTP', reload.status);
  }
}

// ── POST-VERIFICACIÓN READ-ONLY COMPLETA (siempre al final) ─────────────────
const out = {
  fecha: new Date().toISOString(),
  proyecto: PROD_REF,
  migracion: MIGRATION,
  sha256: migSha,
  mecanismo: aplicoAhora ? 'aplicación gobernada (este script)' : 'verificación read-only (aplicación previa de la sesión 2026-12-06)',
};
const checks = [];
const check = (id, ok, detalle) => {
  checks.push({ id, ok: !!ok, detalle });
  console.log(`${ok ? 'PASS' : 'FALLA'} — ${id}${detalle ? ` :: ${detalle}` : ''}`);
};

const funcs = await runSql(`
  SELECT p.oid::int AS oid, pg_get_function_identity_arguments(p.oid) AS args,
         pg_get_function_result(p.oid) AS ret, p.prosecdef AS security_definer,
         array_to_string(p.proconfig, '; ') AS config, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'bulk_update_product_prices'
   ORDER BY p.oid;
`);
out.funciones = funcs.map((f) => ({ oid: f.oid, args: f.args, ret: f.ret, security_definer: f.security_definer, config: f.config }));
check('funcion_presente', funcs.length === 1, `encontradas: ${funcs.length}`);
check('sin_sobrecargas_ni_duplicados', funcs.length <= 1, funcs.map((f) => f.oid).join(','));

if (funcs.length >= 1) {
  const f = funcs[0];
  check('firma_exacta',
    f.args === 'p_store_id uuid, p_product_ids uuid[], p_variant_ids uuid[], p_field text, p_method text, p_value numeric, p_change_params jsonb',
    f.args);
  check('retorno_jsonb', f.ret === 'jsonb', f.ret);
  check('security_invoker', f.security_definer === false, `prosecdef=${f.security_definer}`);
  const sp = f.config || '';
  check('search_path_acotado', sp.includes('search_path') && sp.includes('public') && sp.includes('pg_temp'), sp);

  const def = f.def || '';
  writeFileSync(join(EVIDENCE_DIR, 'bulk_update_product_prices-PROD.sql'), def);
  const defN = def.replace(/\s+/g, ' ').trim();
  // NOTA: pg_get_functiondef() NO emite «SECURITY INVOKER» cuando es el default
  // (fuente autoritativa: pg_proc.prosecdef arriba). La cláusula SET sí se emite.
  const fragmentosClave = [
    'CREATE OR REPLACE FUNCTION public.bulk_update_product_prices(',
    "SET search_path TO 'public', 'pg_temp'",
    'p_store_id uuid',
    'ERR_VALIDATION: storeId es obligatorio',
    'ERR_VALIDATION: campo de precio inválido',
    'ERR_VALIDATION: método de cálculo inválido',
    'ERR_VALIDATION: el valor debe estar entre -100 y 1000',
    'ERR_VALIDATION: se requiere al menos un producto o variante',
    'ERR_VALIDATION: máximo 500 productos y 500 variantes por lote',
    'ERR_NOT_FOUND: tienda no encontrada o sin tenant',
    'ERR_NOT_FOUND: no se encontraron productos de la tienda en el lote',
    'WITH matched AS (',
    'FOR UPDATE',
    'GET DIAGNOSTICS v_updated_products = ROW_COUNT',
    'GET DIAGNOSTICS v_updated_variants = ROW_COUNT',
    'INSERT INTO public.price_change_history (',
    'auth.uid()',
    "'updated_products', v_updated_products",
    "'updated_variants', v_updated_variants",
    'round(coalesce(p.price, 0) * (1 + p_value / 100.0), 2)',
    'round(coalesce(coalesce(p.precio_empresa, p.price), 0) + p_value, 2)',
  ];
  const faltantes = fragmentosClave.filter((fr) => !defN.includes(fr));
  check('definicion_coincide_con_migracion', faltantes.length === 0, faltantes.length ? `faltan: ${faltantes.join(' | ').slice(0, 200)}` : 'todos los fragmentos clave presentes');
  out.definicion_len = def.length;
}

const acl = await runSql(`
  SELECT r.grantee, r.privilege_type
    FROM information_schema.role_routine_grants r
   WHERE r.routine_name = 'bulk_update_product_prices' AND r.routine_schema = 'public'
   ORDER BY r.grantee;
`);
out.acl = acl;
const grantees = new Map(acl.map((a) => [a.grantee, a.privilege_type]));
check('acl_authenticated_execute', grantees.get('authenticated') === 'EXECUTE', grantees.get('authenticated') || '(sin grant)');
check('acl_service_role_execute', grantees.get('service_role') === 'EXECUTE', grantees.get('service_role') || '(sin grant)');
check('acl_anon_sin_execute', grantees.get('anon') !== 'EXECUTE', grantees.get('anon') || '(sin grant)');
check('acl_public_sin_execute', grantees.get('PUBLIC') !== 'EXECUTE', grantees.get('PUBLIC') || '(sin grant)');

const aclRaw = await runSql(`
  SELECT p.proacl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname='bulk_update_product_prices';
`);
out.proacl = aclRaw[0]?.proacl;
check('proacl_no_null_public_default', aclRaw[0]?.proacl !== null, `proacl=${JSON.stringify(aclRaw[0]?.proacl)}`);

const rls = await runSql(`
  SELECT c.relname AS tabla, c.relrowsecurity AS rls_activo,
         (SELECT count(*) FROM pg_policies pp WHERE pp.tablename = c.relname AND pp.schemaname='public') AS politicas
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN ('products', 'product_variants', 'price_change_history')
     AND c.relkind = 'r';
`);
out.rls = rls;
check('rls_products', rls.find((r) => r.tabla === 'products')?.rls_activo === true && Number(rls.find((r) => r.tabla === 'products')?.politicas) > 0);
check('rls_product_variants', rls.find((r) => r.tabla === 'product_variants')?.rls_activo === true && Number(rls.find((r) => r.tabla === 'product_variants')?.politicas) > 0);
check('rls_price_change_history', rls.find((r) => r.tabla === 'price_change_history')?.rls_activo === true && Number(rls.find((r) => r.tabla === 'price_change_history')?.politicas) > 0);

// anon NO debe poder ejecutarla vía PostgREST (401/403 = ACL ok; 404 PGRST202 = cache)
try {
  const r = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/rpc/bulk_update_product_prices`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_store_id: null, p_product_ids: [], p_variant_ids: [] }),
  });
  const t = await r.text();
  out.postgrest_anon = { http: r.status, body: t.slice(0, 300) };
  check('postgrest_anon_bloqueado', r.status === 404 || r.status === 403 || r.status === 401, `HTTP ${r.status} — ${t.slice(0, 120)}`);
} catch (e) {
  out.postgrest_anon = { error: String(e.message) };
  check('postgrest_anon_bloqueado', false, e.message);
}

// Schema cache operativo vía RPC expuesta conocida (get_business_date_info → 200)
try {
  const r = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/rpc/get_business_date_info`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const t = await r.text();
  out.postgrest_rpc_conocida = { http: r.status, body: t.slice(0, 300) };
  check('schema_cache_operativo', r.status === 200 && t.includes('rulesVersion'), `get_business_date_info → HTTP ${r.status}`);
} catch (e) {
  check('schema_cache_operativo', false, e.message);
}

// SONDAS DE GUARDS (no mutantes) — CASTS EXPLÍCITOS: parámetros inválidos que
// abortan ANTES de cualquier UPDATE/INSERT. SIN escrituras comerciales.
const GUARD_PROBES = [
  { id: 'guard_store_null', esperado: 'ERR_VALIDATION: storeId es obligatorio',
    sql: `SELECT public.bulk_update_product_prices(NULL::uuid, ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[], 'price', 'markup', 10, NULL::jsonb)` },
  { id: 'guard_campo_invalido', esperado: 'ERR_VALIDATION: campo de precio inválido',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000aa'::uuid, ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[], 'campo_inexistente', 'markup', 10, NULL::jsonb)` },
  { id: 'guard_metodo_invalido', esperado: 'ERR_VALIDATION: método de cálculo inválido',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000aa'::uuid, ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[], 'price', 'metodo_x', 10, NULL::jsonb)` },
  { id: 'guard_valor_fuera_rango', esperado: 'ERR_VALIDATION: el valor debe estar entre -100 y 1000',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000aa'::uuid, ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[], 'price', 'markup', 99999, NULL::jsonb)` },
  { id: 'guard_lotes_vacios', esperado: 'ERR_VALIDATION: se requiere al menos un producto o variante',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000aa'::uuid, ARRAY[]::uuid[], ARRAY[]::uuid[], 'price', 'markup', 10, NULL::jsonb)` },
  { id: 'guard_limite_500', esperado: 'ERR_VALIDATION: máximo 500',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000aa'::uuid, (SELECT array_agg(gen_random_uuid()) FROM generate_series(1,501))::uuid[], ARRAY[]::uuid[], 'price', 'markup', 10, NULL::jsonb)` },
  { id: 'guard_tienda_inexistente', esperado: 'ERR_NOT_FOUND: tienda no encontrada',
    sql: `SELECT public.bulk_update_product_prices('00000000-0000-0000-0000-0000000000bb'::uuid, ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[], 'price', 'markup', 10, NULL::jsonb)` },
];
out.guards = [];
for (const probe of GUARD_PROBES) {
  try {
    const r = await runSql(probe.sql);
    out.guards.push({ id: probe.id, resultado: 'SIN_EXCEPCION (INESPERADO)', filas: r.length });
    check(`guard_${probe.id}`, false, 'la llamada NO lanzó excepción — revisar');
  } catch (e) {
    const msg = String(e.message);
    const ok = msg.includes(probe.esperado);
    out.guards.push({ id: probe.id, esperado: probe.esperado, obtenido: msg.slice(0, 220), ok });
    check(`guard_${probe.id}`, ok, msg.slice(0, 160));
  }
}

// Snapshot de datos comerciales (solo lectura) — evidencia de no alteración
const snapshot = await runSql(`
  SELECT 'products' AS t, count(*) AS n, max(updated_at)::text AS max_upd FROM public.products
  UNION ALL SELECT 'product_variants', count(*), max(updated_at)::text FROM public.product_variants
  UNION ALL SELECT 'price_change_history', count(*), max(created_at)::text FROM public.price_change_history
`);
out.snapshot_datos_comerciales = snapshot;

out.checks = checks;
out.resultado = checks.every((c) => c.ok) ? 'TODO PASS' : `FALLAS: ${checks.filter((c) => !c.ok).map((c) => c.id).join(', ')}`;
writeFileSync(join(EVIDENCE_DIR, 'bulk-prices-prod-verify.json'), JSON.stringify(out, null, 2));
console.log('\nRESULTADO:', out.resultado);
console.log('Evidencia:', join(EVIDENCE_DIR, 'bulk-prices-prod-verify.json'));
process.exit(checks.every((c) => c.ok) ? 0 : 4);
