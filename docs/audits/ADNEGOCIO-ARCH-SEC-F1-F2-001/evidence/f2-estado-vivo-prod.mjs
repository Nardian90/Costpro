#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — F2: estado VIVO de idempotency_registry en PRODUCCIÓN (read-only).
 * RLS/FORCE, grants por rol, políticas, columnas, ACL de funciones de idempotencia,
 * atributos bypassrls/super de los roles, conteos. CERO escrituras.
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

const out = { project: REF, generated: new Date().toISOString(), proposito: 'F2 — estado vivo idempotency_registry + funciones + roles (read-only)' };

// 1) RLS / FORCE / propietario
out.tabla_estado = await q(`
SELECT c.relname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('idempotency_registry', 'idempotency_keys');`);

// 2) Grants por rol y privilegio
out.grants = await q(`
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name IN ('idempotency_registry', 'idempotency_keys')
ORDER BY table_name, grantee, privilege_type;`);

// 3) Todas las políticas de la tabla
out.politicas = await q(`
SELECT p.polname, p.polcmd, p.polpermissive,
       pg_get_expr(p.polqual, p.polrelid) AS using_expr,
       pg_get_expr(p.polwithcheck, p.polrelid) AS with_check_expr,
       (SELECT array_agg(r.rolname ORDER BY r.rolname) FROM pg_roles r WHERE r.oid = ANY(p.polroles)) AS roles
FROM pg_policy p
JOIN pg_class c ON c.oid = p.polrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'idempotency_registry';`);

// 4) Columnas reales (verificar que NO existe store_id)
out.columnas = await q(`
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'idempotency_registry'
ORDER BY ordinal_position;`);

// 5) Atributos de roles (bypassrls / super)
out.roles_atributos = await q(`
SELECT rolname, rolbypassrls, rolsuper, rolcanlogin
FROM pg_roles
WHERE rolname IN ('postgres', 'service_role', 'authenticated', 'anon', 'supabase_admin', 'supabase_service_admin');`);

// 6) ACL de las funciones de idempotencia
out.funciones_idempotencia = await q(`
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS sd,
       p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec,
       has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
       p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('check_idempotency', 'register_idempotency', 'cleanup_expired_idempotency_keys')
ORDER BY p.proname;`);

// 7) Conteo de filas (evidencia del estado actual)
out.conteos = await q(`SELECT count(*) AS total, count(DISTINCT operation) AS operaciones,
       min(created_at) AS mas_antigua, max(created_at) AS mas_reciente
FROM public.idempotency_registry;`);

out.operaciones_distintas = await q(`SELECT operation, count(*) AS n
FROM public.idempotency_registry GROUP BY operation ORDER BY n DESC;`);

// 8) ¿Algún otro rol tiene grants sobre la tabla?
out.grants_otros = await q(`
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'idempotency_registry'
  AND grantee NOT IN ('postgres', 'service_role', 'authenticated', 'anon', 'PUBLIC');`);

fs.writeFileSync('f2-estado-vivo-prod.json', JSON.stringify(out, null, 2));
console.log('OK — f2-estado-vivo-prod.json');
console.log('Tabla:', JSON.stringify(out.tabla_estado));
console.log('Roles bypassrls:', JSON.stringify(out.roles_atributos.map(r => ({r: r.rolname, bypass: r.rolbypassrls, super: r.rolsuper}))));
console.log('Políticas:', out.politicas.map(p => `${p.polname} [${p.polcmd}] permissive=${p.polpermissive} roles={${p.roles}}`).join(' | '));
console.log('Grants:', out.grants.map(g => `${g.grantee}:${g.privilege_type}`).join(' '));
console.log('Funciones:', out.funciones_idempotencia.map(f => `${f.proname}(${f.args}) SD=${f.sd} auth=${f.auth_exec} svc=${f.svc_exec}`).join(' | '));
console.log('Conteo:', JSON.stringify(out.conteos));
