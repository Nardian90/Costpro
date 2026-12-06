#!/usr/bin/env node
/**
 * PILOT-005/007 — Aplicación GOBERNADA de la migración 20261205000000
 * (autoridad temporal del día de negocio) a PRODUCCIÓN CostproBD
 * (wthkddeleylijmonclxg).
 *
 * AUTORIZACIÓN: el propietario la concedió EXPRESAMENTE en el encargo de
 * PILOT-007 (§0.1, 06/12/2026) tras el protocolo completo: migración ya
 * aplicada y verificada en CostproE2E (10/10 vectores de paridad), preflight
 * read-only de producción documentado en
 * docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-007/.
 *
 * Patrón del repo (pilot003-apply-prod.mjs + pilot005-apply-e2e.mjs):
 *   --check                      → SOLO verificación read-only (nada aplica).
 *   --target prod --confirm-prod → aplica UNA SOLA VEZ con doble flag +
 *                                  requiere ALLOW_PROD=read-only y
 *                                  ALLOW_PROD_WRITE=I_UNDERSTAND (CP-INFRA-019)
 *                                  + post-verificación COMPLETA (objetos, gate,
 *                                  ACL, RLS, vectores de paridad, contrato).
 *
 * La migración es aditiva e idempotente (CREATE SCHEMA/TABLE IF NOT EXISTS +
 * CREATE OR REPLACE + INSERT ON CONFLICT). NO toca datos comerciales: crea
 * schema app_time + tablas de reglas públicas + funciones de autoridad y
 * reemplaza SOLO la definición de validate_operation_date (misma firma,
 * mismos ERR_*, piso 6 meses y tope HOY intactos). La definición ANTERIOR se
 * captura como evidencia de rollback antes de aplicar.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
// GUARD CP-INFRA-019: toda operación contra producción pasa por
// assertNotProduction con el projectRef REAL resuelto (fail-closed).
import { assertNotProduction } from './lib/assert-not-production.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const TOKEN = env.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m)[1].trim();
const ANON = env.match(/^NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)$/m)[1].trim();
const PROD_REF = 'wthkddeleylijmonclxg';

const MIGRATION = 'supabase/migrations/20261205000000_autoridad_temporal_dia_negocio.sql';
const EVIDENCE_DIR = process.env.PILOT007_EVIDENCE_DIR || join(ROOT, '.pilot007-linea-a-evidence');
mkdirSync(EVIDENCE_DIR, { recursive: true });

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const confirmProd = args.includes('--confirm-prod');
const wantsApply = args.includes('--target') && args.includes('prod');

if (!args.length) {
  console.error('USO: node scripts/pilot005-apply-prod.mjs [--check | --target prod --confirm-prod]');
  console.error('     (escritura además exige ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND — CP-INFRA-019)');
  process.exit(2);
}
if (wantsApply && !confirmProd) {
  console.error('SEGURIDAD: para aplicar en PRODUCCIÓN se exige --confirm-prod (doble flag).');
  process.exit(2);
}

async function runSql(query, mode = 'read-only') {
  assertNotProduction({ mode, projectRef: PROD_REF, context: 'scripts/pilot005-apply-prod.mjs' });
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

// ── PRE-VERIFICACIÓN READ-ONLY (siempre) ─────────────────────────────────────
const gateBefore = await runSql(
  `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'validate_operation_date'`,
);
const schemaBefore = await runSql(
  `SELECT count(*) AS n FROM information_schema.schemata WHERE schema_name = 'app_time'`,
);
const rpcBefore = await runSql(
  `SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_business_date_info'`,
);
const engine = await runSql(`SELECT version() AS v`);

const state = {
  engine: engine[0]?.v?.split(',')[0],
  schema_app_time_existe: Number(schemaBefore[0]?.n ?? 0) > 0,
  rpc_existe: Number(rpcBefore[0]?.n ?? 0) > 0,
  gate_presente: gateBefore.length > 0,
  gate_usa_at_time_zone_viejo: gateBefore[0]?.def?.includes("AT TIME ZONE 'America/Havana'") ?? null,
};
console.log('PRE-VERIFICACIÓN (producción, read-only):', JSON.stringify(state, null, 2));

// Evidencia de rollback: definición ANTERIOR del gate.
if (gateBefore[0]?.def) {
  writeFileSync(join(EVIDENCE_DIR, 'validate_operation_date-ANTES.sql'), gateBefore[0].def);
  console.log(`Rollback: definición ANTERIOR del gate guardada en ${EVIDENCE_DIR}/validate_operation_date-ANTES.sql`);
}

if (checkOnly) {
  console.log('CHECK TERMINADO (sin escrituras).');
  process.exit(0);
}
if (!wantsApply) process.exit(0);

// Condiciones de seguridad para aplicar
if (state.schema_app_time_existe || state.rpc_existe) {
  console.error('ABORTADO: app_time/get_business_date_info YA existen (¿aplicación previa?). Verificar estado antes de re-aplicar.');
  process.exit(3);
}
if (!state.gate_presente) {
  console.error('ABORTADO: validate_operation_date no existe — estado inesperado (la migración lo reemplaza, debe existir antes).');
  process.exit(3);
}
if (!state.gate_usa_at_time_zone_viejo) {
  console.error('ABORTADO: el gate presente no es la implementación antigua esperada — revisar manualmente antes de reemplazar.');
  process.exit(3);
}

// ── APLICACIÓN (UNA SOLA VEZ, autorización explícita PILOT-007 §0.1) ────────
const sql = readFileSync(join(ROOT, MIGRATION), 'utf8');
const sha = createHash('sha256').update(sql).digest('hex');
console.log(`Aplicando ${MIGRATION} (sha256 ${sha.slice(0, 16)}…) → producción (${PROD_REF}) …`);
assertNotProduction({ mode: 'write', projectRef: PROD_REF, context: 'scripts/pilot005-apply-prod.mjs' });
const applyRes = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const applyText = await applyRes.text();
console.log('HTTP', applyRes.status);
if (!applyRes.ok) {
  console.error('FALLO DE APLICACIÓN:', applyText.slice(0, 3000));
  console.error('PROTOCOLO §3.5: NO continuar con cambios parciales. Ejecutar --check para inspeccionar qué objetos alcanzaron a crearse.');
  process.exit(1);
}
console.log('resultado:', applyText.slice(0, 300) || '(sin filas)');

// Recarga de caché de PostgREST (procedimiento oficial del repo)
const reload = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
});
console.log('pgrst reload: HTTP', reload.status);

// ── POST-VERIFICACIÓN READ-ONLY ──────────────────────────────────────────────
const post = {};
post.filas_transiciones = Number(
  (await runSql(`SELECT count(*) AS n FROM app_time.havana_transitions`))[0]?.n ?? 0,
);
post.rules_version = (await runSql(`SELECT value FROM app_time.rules_meta WHERE key='rules_version'`))[0]?.value;
post.rls_policies = (await runSql(
  `SELECT tablename, policyname FROM pg_policies WHERE schemaname='app_time' ORDER BY tablename`,
)).map((r) => `${r.tablename}:${r.policyname}`);

const aclRpc = (await runSql(`
  SELECT coalesce(array_to_string(array_agg(DISTINCT r.grantee), ','), '') AS grantees
    FROM information_schema.role_routine_grants r
   WHERE r.routine_name = 'get_business_date_info' AND r.privilege_type = 'EXECUTE'`))[0]?.grantees || '';
post.acl_get_business_date_info = aclRpc;

const gateAfter = await runSql(
  `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'validate_operation_date'`,
);
const gateDef = gateAfter[0]?.def || '';
post.gate_sin_at_time_zone = !gateDef.includes("AT TIME ZONE 'America/Havana'");
post.gate_usa_autoridad_versionada = gateDef.includes('app_time.current_business_date');
if (gateDef) writeFileSync(join(EVIDENCE_DIR, 'validate_operation_date-DESPUES.sql'), gateDef);

// VECTORES DE PARIDAD (los mismos 10 de la misión, vía funciones de LECTURA)
const VECTORES = [
  ['2026-11-01T04:59:59Z', '2026-11-01', 'sin retroceso anulado (1s antes)'],
  ['2026-11-01T05:00:00Z', '2026-11-01', 'sin retroceso anulado (instante)'],
  ['2026-12-04T03:59:59Z', '2026-12-03', 'ventana CI 03:59:59Z'],
  ['2026-12-04T04:00:00Z', '2026-12-04', 'ventana CI medianoche 2026f'],
  ['2026-12-04T04:36:52Z', '2026-12-04', 'instante fallo CI PILOT-004'],
  ['2026-12-04T04:59:59Z', '2026-12-04', 'ventana CI 04:59:59Z'],
  ['2026-12-04T05:00:00Z', '2026-12-04', 'ventana CI 05:00Z'],
  ['2027-11-07T04:59:59Z', '2027-11-07', 'retroceso previsto (1s antes)'],
  ['2027-11-07T05:00:00Z', '2027-11-07', 'retroceso previsto (instante)'],
  ['2028-01-15T12:00:00Z', '2028-01-15', 'reglas estándar reanudadas'],
];
let vectoresOk = true;
const vectorResults = [];
for (const [instante, esperado, nota] of VECTORES) {
  const r = await runSql(
    `SELECT app_time.business_date_of('${instante}'::timestamptz) AS dia,
            app_time.current_havana_offset('${instante}'::timestamptz) AS offset`,
  );
  const ok = r[0]?.dia === esperado;
  if (!ok) vectoresOk = false;
  vectorResults.push({ instante, esperado, obtenido: r[0]?.dia, offset: r[0]?.offset, ok, nota });
  console.log(`VECTOR ${ok ? 'OK ' : 'FALLA'} ${instante} → ${r[0]?.dia} (offset ${r[0]?.offset}) — esperado ${esperado} — ${nota}`);
}
post.vectores_paridad = vectoresOk ? 'PASS (10/10)' : 'FALLA';

// LÍMITES fail-closed del horizonte y pre-piso (funciones de LECTURA)
try {
  await runSql(`SELECT app_time.business_date_of('2042-06-01T12:00:00Z'::timestamptz)`);
  post.horizonte_fail_closed = 'FALLA (2042 devolvió valor sin excepción)';
} catch (e) {
  post.horizonte_fail_closed = String(e.message).includes('ERR_TIME_RULES_UNCOVERED')
    ? 'OK (ERR_TIME_RULES_UNCOVERED)' : `INESPERADO: ${String(e.message).slice(0, 120)}`;
}
const prePiso = await runSql(`SELECT app_time.business_date_of('2020-06-01T12:00:00Z'::timestamptz) AS dia`);
post.pre_piso_null = prePiso[0]?.dia === null ? 'OK (NULL histórico)' : `INESPERADO: ${prePiso[0]?.dia}`;

// GATE — comportamiento REAL sin escrituras (función de validación void)
// hoy (now) pasa; +1 día → ERR_FUTURE_DATED_DOCUMENT; −7 meses → ERR_BACKDATED_DOCUMENT; −5 meses pasa.
const gateBeh = {};
try {
  await runSql(`SELECT public.validate_operation_date(now()::timestamptz, NULL::uuid)`);
  gateBeh.hoy_pasa = true;
} catch (e) { gateBeh.hoy_pasa = false; gateBeh.hoy_error = String(e.message).slice(0, 160); }
try {
  await runSql(`SELECT public.validate_operation_date((now() + interval '1 day')::timestamptz, NULL::uuid)`);
  gateBeh.futuro_rechazado = false;
} catch (e) {
  gateBeh.futuro_rechazado = String(e.message).includes('ERR_FUTURE_DATED_DOCUMENT');
}
try {
  await runSql(`SELECT public.validate_operation_date((now() - interval '7 months')::timestamptz, NULL::uuid)`);
  gateBeh.backdated_rechazado = false;
} catch (e) {
  gateBeh.backdated_rechazado = String(e.message).includes('ERR_BACKDATED_DOCUMENT');
}
try {
  await runSql(`SELECT public.validate_operation_date((now() - interval '5 months')::timestamptz, NULL::uuid)`);
  gateBeh.historico_5m_pasa = true;
} catch (e) { gateBeh.historico_5m_pasa = false; gateBeh.historico_5m_error = String(e.message).slice(0, 160); }
post.gate_comportamiento = gateBeh;

// CAPA DE CONTRATO — la MISMA vía del endpoint /api/business-date (anon vía PostgREST)
const hoyDb = await runSql(`SELECT app_time.current_business_date() AS hoy, app_time.current_havana_offset() AS offset_hoy`);
post.hoy_bd = hoyDb[0]?.hoy;
post.offset_hoy_bd = hoyDb[0]?.offset_hoy;
const infoRpc = await runSql(`SELECT public.get_business_date_info() AS info`);
post.rpc_info_via_mgmt = infoRpc[0]?.info;
try {
  const r = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/rpc/get_business_date_info`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const t = await r.text();
  post.rpc_via_postgrest_anon = { http: r.status, body: t.slice(0, 400) };
} catch (e) { post.rpc_via_postgrest_anon = { error: String(e.message) }; }

console.log('POST-VERIFICACIÓN:', JSON.stringify(post, null, 2));
writeFileSync(join(EVIDENCE_DIR, 'apply-prod-post-verify.json'), JSON.stringify(post, null, 2));
writeFileSync(join(EVIDENCE_DIR, 'vectores-paridad.json'), JSON.stringify(vectorResults, null, 2));

const fallos =
  post.filas_transiciones !== 33 ||
  post.rules_version !== '2026f' ||
  !post.acl_get_business_date_info.includes('anon') ||
  !post.acl_get_business_date_info.includes('authenticated') ||
  !post.gate_sin_at_time_zone ||
  !post.gate_usa_autoridad_versionada ||
  !vectoresOk ||
  !post.horizonte_fail_closed.startsWith('OK') ||
  !post.pre_piso_null.startsWith('OK') ||
  !gateBeh.hoy_pasa ||
  !gateBeh.futuro_rechazado ||
  !gateBeh.backdated_rechazado ||
  !gateBeh.historico_5m_pasa ||
  post.rpc_via_postgrest_anon.http !== 200;
if (fallos) {
  console.error('POST-VERIFY: alguna verificación falló — ver evidencia en', EVIDENCE_DIR);
  process.exit(4);
}
console.log('APLICACIÓN COMPLETA Y VERIFICADA ✓ (producción CostproBD — sin escrituras de datos comerciales)');
