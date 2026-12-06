#!/usr/bin/env node
/**
 * PILOT-007 — Aplicación GOBERNADA de la migración 20261206120000 (RPC
 * transaccional bulk_update_product_prices) al proyecto AISLADO CostproE2E.
 * PRODUCCIÓN NO SE TOCA desde aquí (la aplicación productiva usa el mismo
 * patrón con doble flag — ver pilot005-apply-prod.mjs y el expediente).
 *
 *   --check → SOLO verificación read-only.
 *   --apply → aplica al proyecto E2E + NOTIFY pgrst + post-verificación.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { assertIsolatedDb } from '../e2e/fixtures/assert-isolated-db';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: join(ROOT, '.env') });
loadEnv({ path: join(ROOT, '.env.e2e-run'), override: false });
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const E2E_REF = 'lguovmvrozxgssupkwpf';

const MIGRATION = 'supabase/migrations/20261206120000_pilot007_bulk_update_product_prices.sql';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const apply = args.includes('--apply');
if (!checkOnly && !apply) {
  console.error('USO: bun scripts/pilot007-apply-e2e.mjs [--check | --apply]');
  process.exit(2);
}
await assertIsolatedDb();

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 800)}`);
  return JSON.parse(text);
}

const fn = await runSql(`
  SELECT p.prosecdef, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname='bulk_update_product_prices'`);
console.log('PRE:', JSON.stringify({ fn_existe: fn.length > 0 }));

if (checkOnly) { console.log('CHECK TERMINADO (sin escrituras).'); process.exit(0); }

const sql = readFileSync(join(ROOT, MIGRATION), 'utf8');
console.log(`Aplicando ${MIGRATION} → CostproE2E …`);
const applyRes = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const applyText = await applyRes.text();
console.log('HTTP', applyRes.status);
if (!applyRes.ok) { console.error('FALLO:', applyText.slice(0, 3000)); process.exit(1); }

const reload = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
});
console.log('pgrst reload: HTTP', reload.status);

// POST-VERIFICACIÓN: definición + ACL + guard
const post = await runSql(`
  SELECT p.prosecdef, pg_get_functiondef(p.oid) AS def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND p.proname='bulk_update_product_prices'`);
const def = post[0]?.def || '';
const acl = await runSql(`
  SELECT coalesce(array_to_string(array_agg(DISTINCT r.grantee), ','), '') AS grantees
    FROM information_schema.role_routine_grants r
   WHERE r.routine_name = 'bulk_update_product_prices' AND r.privilege_type = 'EXECUTE'`);
const checks = {
  security_invoker: post[0]?.prosecdef === false,
  guard_validacion: def.includes('ERR_VALIDATION'),
  guard_not_found: def.includes('ERR_NOT_FOUND'),
  historial_con_tenant: def.includes('price_change_history') && def.includes('v_tenant_id'),
  actor_auth_uid: def.includes('auth.uid()'),
  search_path_ok: def.includes("SET search_path TO 'public', 'pg_temp'"),
  acl: (acl[0]?.grantees || ''),
};
console.log('POST-VERIFICACIÓN:', JSON.stringify(checks, null, 2));
const fallos = !checks.security_invoker || !checks.guard_validacion || !checks.guard_not_found
  || !checks.historial_con_tenant || !checks.actor_auth_uid || !checks.search_path_ok
  || !checks.acl.includes('authenticated');
if (fallos) { console.error('POST-VERIFY: alguna verificación falló'); process.exit(4); }
console.log('APLICACIÓN COMPLETA Y VERIFICADA ✓ (CostproE2E — producción SIN tocar)');
