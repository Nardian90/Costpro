#!/usr/bin/env node
/**
 * pilot010-apply-e2e.mjs — Aplica las migraciones de PILOT-010 a la BD
 * AISLADA CostproE2E (Management API + guard canónico de aislamiento).
 * --check = solo pre/post estado, sin aplicar.
 *
 * Migraciones del alcance:
 *   20261209000000_pilot010_register_reception_fix04_price.sql  (Línea A)
 *   20261209000100_pilot010_report_definitions_delete_policy.sql (Línea D)
 *
 * Uso: node scripts/e2e/pilot010-apply-e2e.mjs [--check] [--only <versión>]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E_REF = 'lguovmvrozxgssupkwpf';
const SUPA_TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');

if (!SUPA_TOKEN) {
  console.error('FALLO: SUPABASE_ACCESS_TOKEN requerido.');
  process.exit(2);
}

const { assertIsolatedDb } = await import(join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs'));
await assertIsolatedDb();

const ALL = [
  'supabase/migrations/20261209000000_pilot010_register_reception_fix04_price.sql',
  'supabase/migrations/20261209000100_pilot010_report_definitions_delete_policy.sql',
];
const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > -1 ? process.argv[onlyIdx + 1] : null;
const MIGRATIONS = only ? ALL.filter((m) => m.includes(only)) : ALL;
if (MIGRATIONS.length === 0) {
  console.error(`FALLO: ninguna migración coincide con --only ${only}`);
  process.exit(2);
}

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SUPA_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

const checkOnly = process.argv.includes('--check');

// ── PRE: estado actual ──────────────────────────────────────────────────────
const pre = await runSql(`
select p.proname,
       position('RECEPTION_FIX04_PRICE_UPDATED' in pg_get_functiondef(p.oid)) > 0 as fix04,
       position('price_updated_products' in pg_get_functiondef(p.oid)) > 0 as meta_fix04
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_reception';
`);
console.log('=== PRE register_reception (E2E) ===');
console.log(`HTTP ${pre.status}`);
console.log(pre.text.slice(0, 500));
if (!pre.ok) process.exit(1);

const prePol = await runSql(`
select policyname, cmd from pg_policies
 where schemaname='public' and tablename='report_definitions' order by cmd, policyname;
`);
console.log('\n=== PRE políticas report_definitions (E2E) ===');
console.log(prePol.text.slice(0, 800));

if (!checkOnly) {
  for (const m of MIGRATIONS) {
    const path = join(REPO, m);
    if (!existsSync(path)) {
      console.error(`ABORT: no existe ${m}`);
      process.exit(1);
    }
    const sql = readFileSync(path, 'utf8');
    console.log(`\n=== Aplicando ${m} ===`);
    const r = await runSql(sql);
    console.log(`HTTP ${r.status}`);
    console.log(r.text.slice(0, 2000));
    if (!r.ok) { console.error('ABORT: fallo aplicando migración'); process.exit(1); }
  }
}

// ── POST: verificación de efectos ───────────────────────────────────────────
const post = await runSql(`
select pg_get_function_identity_arguments(p.oid) as args,
       position('RECEPTION_FIX04_PRICE_UPDATED' in pg_get_functiondef(p.oid)) > 0 as fix04,
       position('price_updated_products' in pg_get_functiondef(p.oid)) > 0 as meta_fix04,
       position('update_price' in pg_get_functiondef(p.oid)) > 0 as flag_update_price
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_reception';
`);
console.log('\n=== POST register_reception (E2E) ===');
console.log(post.text.slice(0, 700));

const postAcl = await runSql(`
select proacl::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='register_reception';
`);
console.log('\n=== POST ACL register_reception ===');
console.log(postAcl.text.slice(0, 400));

if (MIGRATIONS.some((m) => m.includes('20261209000100'))) {
  const postPol = await runSql(`
select policyname, cmd from pg_policies
 where schemaname='public' and tablename='report_definitions' order by cmd, policyname;
`);
  console.log('\n=== POST políticas report_definitions (E2E) ===');
  console.log(postPol.text.slice(0, 900));
}

console.log('\nOK: verificación POST completada.');
