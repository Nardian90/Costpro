#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-GLOBAL-001 — AJUSTE FINAL (parte 2): simulación read-only de la
 * posibilidad real de modificación. CERO escrituras: se evalúa como authenticated
 * (claims de un usuario real de muestra) la expresión USING de cada política
 * UPDATE/ALL aplicable, mediante SELECT dentro de BEGIN/ROLLBACK.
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

// Usuario de muestra: NO admin (clerk) para demostrar el caso de un usuario sin privilegios
const users = await q(`SELECT id, email, role, plan FROM public.profiles WHERE role <> 'admin' ORDER BY created_at LIMIT 2`);
const A = users[0], B = users[1] || null;
const claimsA = JSON.stringify({ sub: A.id, role: 'authenticated' }).replace(/'/g, "''");
const claimsAnon = JSON.stringify({ role: 'anon' }).replace(/'/g, "''");

const out = { project: REF, generated: new Date().toISOString(), proposito: 'Simulación read-only H-05: filas que RLS permitiría modificar (SELECT-only)', usuario_A: A, usuario_B: B };

// Expresiones USING relevantes (obtenidas del probe 1, verificadas arriba)
const EXPR = {
  profiles_tenant_update: `CASE WHEN (current_setting('app.use_tenant_rls'::text, true) = 'true'::text) THEN ((id = auth.uid()) OR (is_admin() AND (tenant_id = current_user_tenant_id()))) ELSE ((id = auth.uid()) OR is_admin()) END`,
  ai_api_keys_own: `(auth.uid() = user_id)`,
  cash_closures_unified: `has_store_access(store_id)`,
};

async function simulate(label, table, using, extraWhere = '') {
  const using2 = using;
  const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claimsA}';
SELECT count(*)::int AS filas_modificables FROM public.${table} WHERE (${using2}) ${extraWhere};
ROLLBACK;`;
  const r = await q(sql);
  out[label] = r;
  console.log(label, '->', JSON.stringify(r));
}

// 1) profiles: ¿cuántas filas puede actualizar A? (política UPDATE profiles_tenant_update, rama ELSE por defecto)
await simulate('profiles_update_como_A', 'profiles', EXPR.profiles_tenant_update);
// 2) profiles: ¿puede A actualizar la fila de B (cross-user)?
if (B) {
  const using2 = EXPR.profiles_tenant_update;
  const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claimsA}';
SELECT count(*)::int AS filas_de_B_modificables FROM public.profiles WHERE (${using2}) AND id = '${B.id}';
ROLLBACK;`;
  out.profiles_update_fila_de_B_como_A = await q(sql);
  console.log('profiles fila de B como A ->', JSON.stringify(out.profiles_update_fila_de_B_como_A));
}
// 3) profiles: rama tenant estricta (app.use_tenant_rls=true) — misma conclusión esperada
{
  const using2 = `CASE WHEN (current_setting('app.use_tenant_rls'::text, true) = 'true'::text) THEN ((id = auth.uid()) OR (is_admin() AND (tenant_id = current_user_tenant_id()))) ELSE ((id = auth.uid()) OR is_admin()) END`;
  const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claimsA}';
SELECT set_config('app.use_tenant_rls', 'true', true);
SELECT count(*)::int AS filas_update_rama_tenant FROM public.profiles WHERE (${using2});
ROLLBACK;`;
  out.profiles_update_rama_tenant = await q(sql);
  console.log('profiles rama tenant ->', JSON.stringify(out.profiles_update_rama_tenant));
}
// 4) anon sin claims: auth.uid() null → 0 filas propias
{
  const using2 = EXPR.profiles_tenant_update;
  const sql = `
BEGIN;
SET LOCAL ROLE anon;
SELECT count(*)::int AS filas_update_como_anon FROM public.profiles WHERE (${using2});
ROLLBACK;`;
  out.profiles_update_como_anon = await q(sql);
  console.log('profiles como anon ->', JSON.stringify(out.profiles_update_como_anon));
}
// 5) ai_api_keys: filas que A puede tocar (política ALL auth.uid()=user_id)
await simulate('ai_api_keys_ALL_como_A', 'ai_api_keys', EXPR.ai_api_keys_own);
// 6) ai_api_keys: filas de OTROS usuarios (cross-user)
{
  const using2 = EXPR.ai_api_keys_own;
  const sql = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '${claimsA}';
SELECT count(*)::int AS filas_ajenas, count(*) FILTER (WHERE user_id = auth.uid())::int AS propias FROM public.ai_api_keys WHERE (${using2});
ROLLBACK;`;
  out.ai_api_keys_desglose = await q(sql);
  console.log('ai_api_keys desglose ->', JSON.stringify(out.ai_api_keys_desglose));
}
// 7) cash_closures: filas que A podría insertar/actualizar (USING has_store_access)
await simulate('cash_closures_update_como_A', 'cash_closures', EXPR.cash_closures_unified);

fs.writeFileSync('/home/z/my-project/download/arch-global-001/evidence/h05-simulacion-rls.json', JSON.stringify(out, null, 2));
console.log('\nOK — escrito download/arch-global-001/evidence/h05-simulacion-rls.json');
