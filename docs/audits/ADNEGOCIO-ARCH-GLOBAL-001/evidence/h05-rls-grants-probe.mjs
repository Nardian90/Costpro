#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-GLOBAL-001 — AJUSTE FINAL: evidencia read-only para la
 * reclasificación de H-05. Políticas RLS + grants de las tablas afectadas por
 * las 39 escrituras directas UI→tabla, y demostración no destructiva de la
 * posibilidad real de modificación de profiles.plan (SELECT-only dentro de
 * BEGIN/ROLLBACK; CERO escrituras).
 * Producción wthkddeleylijmonclxg. Solo lecturas.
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

const TABLES = ['profiles', 'ai_api_keys', 'tax_configurations', 'cash_closures', 'products',
  'telegram_messages', 'whatsapp_messages', 'whatsapp_configs', 'rss_feeds', 'rss_settings',
  'audit_logs', 'user_store_memberships'];

const out = { project: REF, generated: new Date().toISOString(), proposito: 'H-05 reclasificación: políticas RLS + grants + demostración profiles.plan (read-only)' };

// 1) Políticas RLS completas de las tablas afectadas
out.politicas = await q(`
SELECT c.relname AS tabla, p.polname AS politica, p.polcmd AS cmd,
       pg_get_expr(p.polqual, p.polrelid) AS using_expr,
       pg_get_expr(p.polwithcheck, p.polrelid) AS with_check_expr,
       (SELECT array_agg(r.rolname ORDER BY r.rolname) FROM pg_roles r WHERE r.oid = ANY(p.polroles)) AS roles
FROM pg_policy p
JOIN pg_class c ON c.oid = p.polrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN (${TABLES.map(t => `'${t}'`).join(',')})
ORDER BY c.relname, p.polname;`);

// 2) Grants de escritura a authenticated/anon en esas tablas
out.grants = await q(`
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (${TABLES.map(t => `'${t}'`).join(',')})
  AND grantee IN ('authenticated', 'anon')
  AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
ORDER BY table_name, grantee, privilege_type;`);

// 3) Columnas de control: profiles.plan y ai_api_keys (para el dictamen)
out.columnas = await q(`
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'profiles' AND column_name IN ('plan', 'role', 'id'))
    OR (table_name = 'ai_api_keys'))
ORDER BY table_name, ordinal_position;`);

// 4) Demostración profiles.plan — read-only: evaluar, como authenticated con
//    claims de un usuario real, cuántas filas permitiría actualizar la política
//    UPDATE vigente (SELECT con la misma expresión USING; CERO escrituras).
const usuarios = await q(`SELECT id, email, plan, role FROM public.profiles ORDER BY created_at LIMIT 3;`);
out.usuarios_muestra = usuarios.map(u => ({ id: u.id, email: u.email, plan: u.plan, role: u.role }));

// localizar la política UPDATE de profiles para authenticated
const polProfiles = out.politicas.filter(p => p.tabla === 'profiles');
out.resumen_profiles = polProfiles;

// Simulación no destructiva con el PRIMER usuario de la muestra (claims sub=uid)
if (usuarios.length > 0) {
  const u = usuarios[0];
  const claims = JSON.stringify({ sub: u.id, role: 'authenticated' }).replace(/'/g, "''");
  const updates = polProfiles.filter(p => p.cmd === 'W'); // W = UPDATE en polcmd
  const simulaciones = [];
  for (const pol of updates) {
    const using = (pol.using_expr ?? 'true').replace(/'/g, "''");
    const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claims}';
SELECT count(*)::int AS filas_actualizables, bool_or(id::text = '${u.id}') AS incluye_propia_fila
FROM public.profiles WHERE (${using});
ROLLBACK;`;
    const r = await q(sql);
    simulaciones.push({ politica: pol.politica, roles: pol.roles, resultado: r });
  }
  // Si no hay política UPDATE para authenticated, demostrarlo explícitamente
  if (updates.length === 0) {
    simulaciones.push({ nota: 'NO EXISTE política UPDATE sobre profiles — evaluar denegación por defecto (RLS)' });
  }
  out.simulacion_profiles_plan = { usuario: { id: u.id, email: u.email, plan: u.plan }, politicas_UPDATE_evaluadas: simulaciones };
}

// 5) Fila de otro usuario: ¿la expresión USING permitiría a usuario A tocar la fila de B?
if (usuarios.length > 1) {
  const a = usuarios[0], b = usuarios[1];
  const claimsA = JSON.stringify({ sub: a.id, role: 'authenticated' }).replace(/'/g, "''");
  const updates = polProfiles.filter(p => p.cmd === 'W');
  const cross = [];
  for (const pol of updates) {
    const using = (pol.using_expr ?? 'true').replace(/'/g, "''");
    const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claimsA}';
SELECT count(*)::int AS filas_de_B_actualizables
FROM public.profiles WHERE (${using}) AND id = '${b.id}';
ROLLBACK;`;
    cross.push({ politica: pol.politica, resultado: await q(sql) });
  }
  out.simulacion_cross_user = { usuario_A: a.email, usuario_B: b.email, evaluaciones: cross };
}

// 6) ¿La función handleChangePlan funciona hoy? Verificar sin escribir:
//    como authenticated, SELECT de la propia fila (lo que la política permitiría).
fs.writeFileSync('/home/z/my-project/download/arch-global-001/evidence/h05-rls-grants-probe.json',
  JSON.stringify(out, null, 2));
console.log('OK — escrito download/arch-global-001/evidence/h05-rls-grants-probe.json');
console.log('Tablas con políticas:', [...new Set(out.politicas.map(p => p.tabla))].join(', '));
console.log('Políticas UPDATE profiles:', JSON.stringify(polProfiles.filter(p => p.cmd === 'W'), null, 1).slice(0, 800));
console.log('Usuarios muestra:', JSON.stringify(out.usuarios_muestra));
