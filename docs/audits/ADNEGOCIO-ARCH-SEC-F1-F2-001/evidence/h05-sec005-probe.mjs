#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — PREFLIGHT H-05/SEC-005 (producción, READ-ONLY).
 * Verifica el estado vivo del trigger SEC-005 sobre profiles:
 * función, trigger, tgenabled, triggers BEFORE UPDATE, cuerpo (pg_get_functiondef),
 * hash vs documentado (421bd3645353d93f518331bbd7b2033a), ACL, semántica plan.
 * CERO escrituras: solo SELECT contra catálogos del sistema.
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

const out = { project: REF, generated: new Date().toISOString(), proposito: 'PREFLIGHT H-05/SEC-005 — estado vivo del guard de columns privilegiadas de profiles (read-only)' };

// 1+2+3+4+5) Función + trigger + tgenabled + todos los BEFORE UPDATE sobre profiles
out.funcion_profiles_block_privileged_update = await q(`
SELECT p.oid::int AS oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS security_definer, p.proconfig,
       pg_get_userbyid(p.proowner) AS owner,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec,
       has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'profiles_block_privileged_update';`);

out.triggers_before_update_profiles = await q(`
SELECT t.tgname, t.tgenabled, t.tgisinternal, t.tgtype,
       CASE t.tgenabled WHEN 'O' THEN 'origin (enabled)' WHEN 'D' THEN 'disabled'
            WHEN 'R' THEN 'replica' WHEN 'A' THEN 'always' END AS tgenabled_desc,
       pg_get_triggerdef(t.oid) AS definicion
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'profiles'
  AND NOT t.tgisinternal
ORDER BY t.tgname;`);

// 6+7) Cuerpo actual + hash
out.cuerpo_y_hash = await q(`
SELECT md5(pg_get_functiondef(p.oid)) AS hash_actual,
       '421bd3645353d93f518331bbd7b2033a' AS hash_documentado_sec005,
       (md5(pg_get_functiondef(p.oid)) = '421bd3645353d93f518331bbd7b2033a') AS coincide,
       pg_get_functiondef(p.oid) AS definicion
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'profiles_block_privileged_update';`);

// 8) Condición exacta que protege NEW.plan (extraída del cuerpo)
const cuerpo = (out.cuerpo_y_hash[0]?.definicion || '');
out.condicion_new_plan = {
  contiene_plan_distinct: cuerpo.includes('NEW.plan IS DISTINCT FROM OLD.plan'),
  contiene_is_admin_bypass: cuerpo.includes('is_admin()'),
  contiene_auth_uid_null_passthrough: cuerpo.includes('auth.uid() IS NULL'),
  errcode: (cuerpo.match(/ERRCODE = '(\d+)'/) || [])[1] || null,
  mensaje_excepcion: (cuerpo.match(/RAISE EXCEPTION '([^']{0,120})/) || [])[1] || null,
};

// 9) ACL de la función (proacl) + grants de la tabla profiles
out.acl_funcion = await q(`
SELECT pg_get_userbyid(p.proowner) AS owner, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'profiles_block_privileged_update';`);

out.grants_profiles = await q(`
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'profiles'
  AND grantee IN ('anon', 'authenticated', 'service_role')
ORDER BY grantee, privilege_type;`);

// 10) Semántica actual de profiles.plan vs tenants.plan
out.semantica_plan = await q(`
SELECT 'profiles' AS tabla, column_name, data_type, udt_name, is_nullable,
       column_default, character_maximum_length
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name IN ('plan', 'tenant_id', 'role')
UNION ALL
SELECT 'tenants', column_name, data_type, udt_name, is_nullable, column_default, character_maximum_length
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name IN ('plan', 'id')
ORDER BY tabla, column_name;`);

out.enum_values_plan = await q(`
SELECT t.typname, e.enumlabel
FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
WHERE t.typname IN ('plan_tier', 'plan', 'user_plan', 'subscription_plan')
ORDER BY t.typname, e.enumsortorder;`);

// ¿Quién escribe plan hoy? Consumidores conocidos (checkout/gateway)
out.referencias_update_plan_en_funciones = await q(`
SELECT p.proname
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosrc ILIKE '%profiles%'
  AND p.prosrc ILIKE '%plan%'
ORDER BY p.proname;`);

// Membresías de roles relevantes (para el análisis F2 también)
out.role_memberships = await q(`
SELECT r.rolname AS role, m.rolname AS member, am.admin_option
FROM pg_auth_members am
JOIN pg_roles r ON r.oid = am.roleid
JOIN pg_roles m ON m.oid = am.member
WHERE r.rolname IN ('authenticated', 'service_role', 'anon', 'costpro_transaction_adjuster')
   OR m.rolname IN ('postgres', 'service_role', 'supabase_admin')
ORDER BY r.rolname, m.rolname;`);

fs.writeFileSync('h05-sec005-probe.json', JSON.stringify(out, null, 2));
console.log('OK — h05-sec005-probe.json');
console.log('Función presente:', out.funcion_profiles_block_privileged_update.length === 1);
console.log('Triggers BEFORE UPDATE sobre profiles:', out.triggers_before_update_profiles.map(t => `${t.tgname}(${t.tgenabled_desc})`).join(', '));
console.log('Hash coincide con documentado:', out.cuerpo_y_hash[0]?.coincide);
console.log('Condición NEW.plan:', JSON.stringify(out.condicion_new_plan));
