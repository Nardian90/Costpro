#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 (continuación) — Re-verificación F2 en PRODUCCIÓN
 * (read-only). Confirma que la migración 20261210120000 sigue aplicada SIN
 * re-aplicación: 0 políticas sobre idempotency_registry, sin grants directos a
 * anon/authenticated, RLS+FORCE intacta, conteo de filas, ledger §11g fila 102.
 */
import fs from 'node:fs';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'wthkddeleylijmonclxg';

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) { throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`); }
  return res.json();
}

const out = { project: REF, generated: new Date().toISOString(), proposito: 'F2 — re-verificación post-sesión (read-only, sin escrituras)' };

out.rls = await q(`
SELECT relname, relrowsecurity AS rls_enabled, relforcerowsecurity AS rls_forced
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public' AND relname='idempotency_registry';`);

out.politicas = await q(`
SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='idempotency_registry';`);

out.grants_directos = await q(`
SELECT grantee, privilege_type FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name='idempotency_registry'
  AND grantee IN ('anon','authenticated');`);

out.conteo = await q(`SELECT count(*) AS filas FROM idempotency_registry;`);

out.funciones_acl = await q(`
SELECT proname, proacl::text IS NOT NULL AS tiene_acl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND proname IN ('check_idempotency','register_idempotency','cleanup_expired_idempotency_keys');`);

out.ledger_fila_102 = await q(`
SELECT * FROM production_migration_ledger WHERE id = 102;`);

fs.writeFileSync(new URL('./f2-reverify-prod.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('rls:', JSON.stringify(out.rls[0]));
console.log('politicas:', out.politicas.length === 0 ? 'NINGUNA (correcto)' : JSON.stringify(out.politicas));
console.log('grants anon/authenticated:', out.grants_directos.length === 0 ? 'NINGUNO (correcto)' : JSON.stringify(out.grants_directos));
console.log('filas:', out.conteo[0].filas);
console.log('ledger 102:', JSON.stringify(out.ledger_fila_102[0] || null).slice(0, 400));
