#!/usr/bin/env node
/**
 * pilot010-check-e2e-state.mjs — Verifica el estado actual de CostproE2E
 * respecto a PILOT-010: firma de register_reception, existencia de la
 * política DELETE de report_definitions, y estado del ledger de migraciones.
 * SOLO LECTURA. Uso: node scripts/e2e/pilot010-check-e2e-state.mjs
 */
const E2E_REF = 'lguovmvrozxgssupkwpf';
const SUPA_TOKEN = process.env.SUPABASE_ACCESS_TOKEN;

if (!SUPA_TOKEN) {
  console.error('FALLO: SUPABASE_ACCESS_TOKEN requerido.');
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

// 1. Firma vigente de register_reception (¿tiene p_items con update_price? La
//    firma no cambia — el flag vive dentro del JSON de p_items; lo que cambia
//    es el CUERPO. Verificamos cuerpo + firma.)
const f1 = await runSql(`
select pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_reception';
`);
console.log('=== register_reception firma ===');
console.log(`HTTP ${f1.status}`);
console.log(f1.text.slice(0, 600));
if (!f1.ok) process.exit(1);

// 2. ¿El cuerpo contiene el bloque FIX-04?
const f2 = await runSql(`
select position('RECEPTION_FIX04_PRICE_UPDATED' in pg_get_functiondef(p.oid)) > 0 as tiene_fix04,
       position('price_updated_products' in pg_get_functiondef(p.oid)) > 0 as tiene_metadata
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'register_reception';
`);
console.log('\n=== cuerpo FIX-04 en register_reception ===');
console.log(`HTTP ${f2.status}`);
console.log(f2.text.slice(0, 400));

// 3. Políticas RLS de report_definitions (¿existe DELETE?)
const f3 = await runSql(`
select policyname, cmd from pg_policies
 where schemaname = 'public' and tablename = 'report_definitions' order by cmd, policyname;
`);
console.log('\n=== políticas report_definitions ===');
console.log(`HTTP ${f3.status}`);
console.log(f3.text.slice(0, 1200));

// 4. Ledger de migraciones (¿hay filas 20261209*?)
const f4 = await runSql(`
select version, file, applied_at from production_migration_ledger
 where version like '20261209%' order by version;
`);
console.log('\n=== ledger 20261209* (E2E) ===');
console.log(`HTTP ${f4.status}`);
console.log(f4.text.slice(0, 800));

// 5. Centinela de aislamiento
const f5 = await runSql(`select public.e2e_is_isolated_db() as isolated;`);
console.log('\n=== centinela aislamiento ===');
console.log(`HTTP ${f5.status}`);
console.log(f5.text.slice(0, 200));
