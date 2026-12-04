#!/usr/bin/env node
/**
 * PILOT-005 — Aplicación GOBERNADA de la migración 20261205000000 al proyecto
 * AISLADO CostproE2E (lguovmvrozxgssupkwpf). PRODUCCIÓN NO SE TOCA
 * ( CostproBD queda FUERA de este script: aplicar a producción requiere
 *   autorización explícita del propietario — documentado en el expediente).
 *
 * Patrón del repo (pilot003-apply-prod.mjs):
 *   --check → SOLO verificación read-only.
 *   --apply → aplica al proyecto E2E + NOTIFY pgrst + post-verificación
 *             + VECTORES DE PARIDAD (límites de la misión vía app_time).
 *
 * La migración es idempotente (CREATE OR REPLACE + INSERT ON CONFLICT).
 *
 * GUARD CP-INFRA-011 (Writers Gate): fail-closed via assertIsolatedDb — SOLO
 * puede operar contra el proyecto aislado CostproE2E. PRODUCCIÓN (CostproBD)
 * jamás pasa por aquí: la aplicación a producción es una acción SEPARADA
 * autorizada explícitamente por el propietario.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { assertIsolatedDb } from '../e2e/fixtures/assert-isolated-db';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// .env (SUPABASE_ACCESS_TOKEN) + .env.e2e-run (variables del guard de aislamiento)
loadEnv({ path: join(ROOT, '.env') });
loadEnv({ path: join(ROOT, '.env.e2e-run'), override: false });
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const E2E_REF = 'lguovmvrozxgssupkwpf'; // proyecto aislado EXCLUSIVO para E2E

const MIGRATION = 'supabase/migrations/20261205000000_autoridad_temporal_dia_negocio.sql';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const apply = args.includes('--apply');

if (!checkOnly && !apply) {
  console.error('USO: node scripts/pilot005-apply-e2e.mjs [--check | --apply]');
  process.exit(2);
}

// Guard fail-closed (CP-INFRA-011): el destino REAL debe ser el proyecto aislado.
await assertIsolatedDb();

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}

// ── PRE-VERIFICACIÓN READ-ONLY ────────────────────────────────────────────────
const schemaExists = await runSql(
  `SELECT count(*) AS n FROM information_schema.schemata WHERE schema_name = 'app_time'`,
);
const gateDef = await runSql(
  `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'validate_operation_date'`,
);
console.log('PRE:', JSON.stringify({
  schema_app_time: Number(schemaExists[0]?.n ?? 0) > 0,
  gate_presente: gateDef.length > 0,
  gate_usa_at_time_zone_havana: gateDef[0]?.def?.includes("AT TIME ZONE 'America/Havana'") ?? null,
}));

if (checkOnly) {
  console.log('CHECK TERMINADO (sin escrituras).');
  process.exit(0);
}

// ── APLICACIÓN (proyecto aislado E2E) ────────────────────────────────────────
const sql = readFileSync(join(ROOT, MIGRATION), 'utf8');
console.log(`Aplicando ${MIGRATION} → CostproE2E (${E2E_REF}) …`);
const applyRes = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const applyText = await applyRes.text();
console.log('HTTP', applyRes.status);
if (!applyRes.ok) {
  console.error('FALLO:', applyText.slice(0, 3000));
  process.exit(1);
}

const reload = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
});
console.log('pgrst reload: HTTP', reload.status);

// ── POST-VERIFICACIÓN: estructura, ACL y VECTORES DE PARIDAD ─────────────────
const rows = await runSql(`
  SELECT count(*) AS filas FROM app_time.havana_transitions;
`);
const version = await runSql(`SELECT value FROM app_time.rules_meta WHERE key='rules_version'`);
const acl = await runSql(`
  SELECT coalesce(array_to_string(array_agg(DISTINCT r.grantee), ','), '') AS grantees
    FROM information_schema.role_routine_grants r
   WHERE r.routine_name = 'get_business_date_info' AND r.privilege_type = 'EXECUTE'
`);
const gatePost = await runSql(
  `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'validate_operation_date'`,
);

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
for (const [instante, esperado, nota] of VECTORES) {
  const r = await runSql(
    `SELECT app_time.business_date_of('${instante}'::timestamptz) AS dia,
            app_time.current_havana_offset('${instante}'::timestamptz) AS offset`,
  );
  const ok = r[0]?.dia === esperado;
  if (!ok) vectoresOk = false;
  console.log(`VECTOR ${ok ? 'OK ' : 'FALLA'} ${instante} → ${r[0]?.dia} (offset ${r[0]?.offset}) — esperado ${esperado} — ${nota}`);
}

// La función current_business_date() (hoy) debe funcionar y devolver YYYY-MM-DD.
const hoy = await runSql(`SELECT app_time.current_business_date() AS hoy, app_time.current_havana_offset() AS offset_hoy`);
const info = await runSql(`SELECT public.get_business_date_info() AS info`);

const post = {
  filas_transiciones: Number(rows[0]?.filas ?? 0),
  rules_version: version[0]?.value,
  acl_get_business_date_info: acl[0]?.grantees || '',
  gate_sin_at_time_zone: !gatePost[0]?.def?.includes("AT TIME ZONE 'America/Havana'"),
  gate_usa_autoridad: gatePost[0]?.def?.includes('app_time.current_business_date') ?? false,
  hoy_bd: hoy[0]?.hoy,
  offset_hoy: hoy[0]?.offset_hoy,
  rpc_info: info[0]?.info,
  vectores_paridad: vectoresOk ? 'PASS (10/10)' : 'FALLA',
};

console.log('POST-VERIFICACIÓN:', JSON.stringify(post, null, 2));

const fallos =
  post.filas_transiciones !== 33 ||
  post.rules_version !== '2026f' ||
  !post.acl_get_business_date_info.includes('anon') ||
  !post.acl_get_business_date_info.includes('authenticated') ||
  !post.gate_sin_at_time_zone ||
  !post.gate_usa_autoridad ||
  !vectoresOk;
if (fallos) {
  console.error('POST-VERIFY: alguna verificación falló');
  process.exit(4);
}
console.log('APLICACIÓN COMPLETA Y VERIFICADA ✓ (CostproE2E — producción SIN tocar)');
