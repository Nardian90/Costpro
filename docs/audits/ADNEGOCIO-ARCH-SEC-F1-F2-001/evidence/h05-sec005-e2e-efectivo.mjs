#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — PREFLIGHT H-05/SEC-005 (CostproE2E, EFECTIVO).
 * Prueba el RESULTADO del UPDATE de profiles.plan como usuario autenticado REAL
 * (usuarios existentes de la BD aislada, dentro de BEGIN...ROLLBACK):
 *   T1: encargado (no-admin) intenta cambiar SOLO su plan → EXCEPCIÓN 42501 esperada (trigger vigente)
 *   T2: admin legítimo cambia su plan → UPDATE 1 (bypass is_admin) + verificación en tx
 *   T3: contexto server (auth.uid() NULL, postgres) → passthrough UPDATE 1 (canal webhook/billing)
 *   T4: net-zero — planes de ambos usuarios SIN cambios persistentes
 */
import fs from 'node:fs';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — BD AISLADA

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
  return { status: res.status, ok: res.ok, body };
}

// Usuarios EXISTENTES de la BD aislada (roles verificados arriba)
const NO_ADMIN = { id: 'ba6fbb9d-7f71-42e5-aeee-767ab1b24eaf', email: 'f5-catmaestro-mww6oac0@costpro-e2e.test', role: 'encargado', plan: 'free' };
const ADMIN = { id: 'eee572b4-4bfb-4215-a847-befd1060e57d', email: 'cpnav-finanzas-20261125@costpro.test', role: 'admin', plan: 'free' };

const out = { project: REF, generated: new Date().toISOString(),
  proposito: 'H-05/SEC-005 — prueba EFECTIVA del UPDATE profiles.plan con usuarios reales (BEGIN/ROLLBACK, net-zero)',
  usuarios: { no_admin: NO_ADMIN, admin: ADMIN } };

out.centinela = await q('SELECT public.e2e_is_isolated_db() AS aislada');

// Estado inicial (evidencia antes)
out.estado_inicial = await q(`SELECT id, email, role, plan FROM public.profiles WHERE id IN ('${NO_ADMIN.id}','${ADMIN.id}') ORDER BY email;`);

// T1 — no-admin autenticado intenta cambiar SOLO su plan
out.T1_no_admin_update_plan = await q(`
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"${NO_ADMIN.id}","role":"authenticated"}', true);
UPDATE public.profiles SET plan = 'pro' WHERE id = '${NO_ADMIN.id}';
ROLLBACK;`);

// T2 — admin legítimo cambia su plan (bypass is_admin)
out.T2_admin_update_plan = await q(`
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"${ADMIN.id}","role":"authenticated"}', true);
UPDATE public.profiles SET plan = 'pro' WHERE id = '${ADMIN.id}';
SELECT id, email, plan FROM public.profiles WHERE id = '${ADMIN.id}';
ROLLBACK;`);

// T3 — contexto server (sin jwt → auth.uid() NULL → passthrough del trigger)
out.T3_server_ctx_update = await q(`
BEGIN;
UPDATE public.profiles SET plan = 'pro' WHERE id = '${NO_ADMIN.id}';
SELECT id, email, plan FROM public.profiles WHERE id = '${NO_ADMIN.id}';
ROLLBACK;`);

// T4 — net-zero: estado final idéntico al inicial
out.estado_final = await q(`SELECT id, email, role, plan FROM public.profiles WHERE id IN ('${NO_ADMIN.id}','${ADMIN.id}') ORDER BY email;`);

fs.writeFileSync('h05-sec005-e2e-efectivo.json', JSON.stringify(out, null, 2));
console.log('OK — h05-sec005-e2e-efectivo.json');
console.log('Centinela:', JSON.stringify(out.centinela.body));
console.log('Inicial:', JSON.stringify(out.estado_inicial.body));
console.log('T1 no-admin (esperado 42501 COSTPRO_GUARD):', out.T1_no_admin_update_plan.status, JSON.stringify(out.T1_no_admin_update_plan.body).slice(0, 350));
console.log('T2 admin (esperado UPDATE 1 + plan=pro en tx):', out.T2_admin_update_plan.status, JSON.stringify(out.T2_admin_update_plan.body).slice(0, 350));
console.log('T3 server ctx (esperado UPDATE 1 + plan=pro en tx):', out.T3_server_ctx_update.status, JSON.stringify(out.T3_server_ctx_update.body).slice(0, 350));
console.log('Final (esperado = inicial):', JSON.stringify(out.estado_final.body));
