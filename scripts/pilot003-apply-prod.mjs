#!/usr/bin/env node
/**
 * PILOT-003/004 — Aplicación GOBERNADA de la migración 20261204150000 a producción.
 *
 * Patrón del repo (§11g del prompt + cpai-apply-migrations-governed.mjs):
 *   --check        → SOLO verifica estado (read-only), no aplica nada.
 *   --target prod --confirm-prod → aplica UNA SOLA VEZ con doble flag.
 *
 * La migración es aditiva (CREATE OR REPLACE FUNCTION + ACL), con guard y
 * verificación fail-closed incluidos en el propio SQL.
 */
import { readFileSync } from 'node:fs';
// GUARD CP-INFRA-019: toda operación contra producción pasa por
// assertNotProduction con el projectRef REAL resuelto (fail-closed).
import { assertNotProduction } from './lib/assert-not-production.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const TOKEN = env.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m)[1].trim();
const PROD_REF = 'wthkddeleylijmonclxg';

const MIGRATION = 'supabase/migrations/20261204150000_pilot003_create_inventory_adjustment_draft.sql';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const confirmProd = args.includes('--confirm-prod');

if (!args.length) {
  console.error('USO: node scripts/pilot003-apply-prod.mjs [--check | --target prod --confirm-prod]');
  process.exit(2);
}
const wantsApply = args.includes('--target') && args.includes('prod');
if (wantsApply && !confirmProd) {
  console.error('SEGURIDAD: para aplicar en PRODUCCIÓN se exige --confirm-prod (doble flag).');
  process.exit(2);
}

async function runSql(query) {
  assertNotProduction({ mode: 'read-only', projectRef: PROD_REF, context: 'scripts/pilot003-apply-prod.mjs' });
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

// ── PRE-VERIFICACIÓN READ-ONLY (siempre) ─────────────────────────────────────
// 1) La función NO debe existir aún en producción.
const fn = await runSql(`SELECT p.oid, p.prosecdef, pg_get_functiondef(p.oid) AS def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'create_inventory_adjustment_draft'`);
// 2) Las tablas base y el enum deben existir (guard del SQL las exige).
const tables = await runSql(`SELECT c.relname FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN ('inventory_adjustments','inventory_adjustment_items','products')`);
const enumOk = await runSql(`SELECT count(*) AS n FROM pg_type t
  JOIN pg_namespace n2 ON n2.oid = t.typnamespace
  WHERE n2.nspname = 'public' AND t.typname = 'inventory_adjustment_reason'`);

const state = {
  fnExists: fn.length > 0,
  tablesFound: tables.map((r) => r.relname).sort(),
  enumExists: Number(enumOk[0]?.n ?? 0) > 0,
};
console.log('PRE-VERIFICACIÓN (producción, read-only):', JSON.stringify(state, null, 2));

if (checkOnly) {
  console.log('CHECK TERMINADO (sin escrituras).');
  process.exit(0);
}
if (!wantsApply) process.exit(0);

// Condiciones de seguridad para aplicar
if (state.fnExists) {
  console.error('ABORTADO: la función ya existe en producción — idempotencia la cubre el SQL (CREATE OR REPLACE), pero se aborta para documentar antes.');
  process.exit(3);
}
if (state.tablesFound.length < 3 || !state.enumExists) {
  console.error('ABORTADO: guard del SQL fallaría (tablas/enum ausentes) — estado inesperado.');
  process.exit(3);
}

// ── APLICACIÓN (UNA SOLA VEZ, documentada) ───────────────────────────────────
const sql = readFileSync(join(ROOT, MIGRATION), 'utf8');
console.log(`Aplicando ${MIGRATION} → producción (${PROD_REF}) …`);
assertNotProduction({ mode: 'write', projectRef: PROD_REF, context: 'scripts/pilot003-apply-prod.mjs' });
const applyRes = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const applyText = await applyRes.text();
console.log('HTTP', applyRes.status);
if (!applyRes.ok) { console.error('FALLO:', applyText.slice(0, 3000)); process.exit(1); }
console.log('resultado:', applyText.slice(0, 400) || '(sin filas)');

// Recarga de caché de PostgREST (procedimiento oficial del repo)
const reload = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
});
console.log('pgrst reload: HTTP', reload.status);

// ── POST-VERIFICACIÓN READ-ONLY ──────────────────────────────────────────────
const post = await runSql(`SELECT p.prosecdef, pg_get_functiondef(p.oid) AS def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'create_inventory_adjustment_draft'`);
if (post.length === 0) { console.error('POST-VERIFY FALLO: función ausente tras aplicar'); process.exit(4); }
const def = post[0].def || '';
const checks = {
  security_invoker: post[0].prosecdef === false,
  no_definer: !def.includes('SECURITY DEFINER'),
  guard_unauth: def.includes('ERR_UNAUTHENTICATED'),
  guard_validation: def.includes('ERR_VALIDATION'),
  guard_notfound: def.includes('ERR_NOT_FOUND'),
};
const acl = await runSql(`SELECT coalesce(array_to_string(array_agg(r.grantee || '=' || r.privilege_type), ','), '') AS acl
  FROM information_schema.role_routine_grants r
  WHERE r.specific_schema = 'public' AND r.routine_name = 'create_inventory_adjustment_draft' AND r.privilege_type = 'EXECUTE'`);
checks.acl = (acl[0]?.acl || '').includes('authenticated') && (acl[0]?.acl || '').includes('service_role');
console.log('POST-VERIFICACIÓN:', JSON.stringify(checks, null, 2));
if (Object.values(checks).some((v) => v === false)) { console.error('POST-VERIFY: alguna verificación falló'); process.exit(4); }
console.log('APLICACIÓN COMPLETA Y VERIFICADA ✓');
