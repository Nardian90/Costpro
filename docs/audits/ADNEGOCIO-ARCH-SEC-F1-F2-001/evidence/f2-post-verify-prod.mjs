#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — F2: POST-VERIFICACIÓN EN PRODUCCIÓN (read-only).
 * Tras aplicar 20261210120000: authenticated/anon sin lectura directa (SET LOCAL ROLE),
 * service_role intacto, funciones SD operativas, negocio anti-replay intacto
 * (check_idempotency dentro de BEGIN/ROLLBACK — cero escrituras persistentes).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'wthkddeleylijmonclxg'; // PRODUCCIÓN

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

const out = { project: REF, generated: new Date().toISOString(),
  proposito: 'F2 post-verificación productiva (read-only + flujo anti-replay en ROLLBACK)' };

// 1) authenticated ya NO puede leer (antes: 1637/1637 filas visibles)
out.authenticated_read = await q(`
BEGIN;
SET LOCAL ROLE authenticated;
SELECT count(*) FROM public.idempotency_registry;
ROLLBACK;`);

// 2) anon no puede leer
out.anon_read = await q(`
BEGIN;
SET LOCAL ROLE anon;
SELECT count(*) FROM public.idempotency_registry;
ROLLBACK;`);

// 3) service_role conserva lectura completa
out.service_role_read = await q(`
BEGIN;
SET LOCAL ROLE service_role;
SELECT count(*) AS filas FROM public.idempotency_registry;
ROLLBACK;`);

// 4) políticas restantes (debe ser cero)
out.politicas = await q(`
SELECT p.polname FROM pg_policy p
JOIN pg_class c ON c.oid = p.polrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public' AND c.relname='idempotency_registry';`);

// 5) flujo anti-replay del negocio (canal SD) dentro de ROLLBACK
const KEY = 'prod-verify-archsec-f2-' + crypto.randomUUID().slice(0, 8);
const REC = crypto.randomUUID();
const H1 = crypto.randomUUID();
const H2 = crypto.randomUUID();
out.anti_replay = await q(`
BEGIN;
SELECT public.check_idempotency('${KEY}', 'archsec_f2_verify', '${REC}', '${H1}') AS primer_check;
SELECT public.register_idempotency('${KEY}', 'archsec_f2_verify', '${REC}', '${H1}', '{"status":"success","verify":"archsec-f2"}'::jsonb);
SELECT public.check_idempotency('${KEY}', 'archsec_f2_verify', '${REC}', '${H1}') AS replay_mismo_hash;
ROLLBACK;`);

out.key_reuse_distinto_hash = await q(`
BEGIN;
SELECT public.check_idempotency('${KEY}x', 'archsec_f2_verify', '${REC}', '${H1}');
SELECT public.register_idempotency('${KEY}x', 'archsec_f2_verify', '${REC}', '${H1}', '{"status":"success"}'::jsonb);
SELECT public.check_idempotency('${KEY}x', 'archsec_f2_verify', '${REC}', '${H2}');
ROLLBACK;`);

// 6) net-zero
out.net_zero = await q(`SELECT count(*) AS residuos FROM public.idempotency_registry WHERE idempotency_key LIKE 'prod-verify-archsec-f2-%';`);

// 7) conteo total (integridad)
out.conteo = await q(`SELECT count(*) AS total FROM public.idempotency_registry;`);

fs.writeFileSync('f2-post-verify-prod.json', JSON.stringify(out, null, 2));
const r = (o) => JSON.stringify(o.body).slice(0, 220);
console.log('OK — f2-post-verify-prod.json');
console.log('1 authenticated read (esperado 42501 DENEGADO):', out.authenticated_read.status, r(out.authenticated_read));
console.log('2 anon read (esperado 42501 DENEGADO):', out.anon_read.status, r(out.anon_read));
console.log('3 service_role read (esperado filas):', r(out.service_role_read));
console.log('4 políticas restantes (esperado []):', r(out.politicas));
console.log('5 anti-replay (esperado NULL→result):', out.anti_replay.status, r(out.anti_replay));
console.log('5b key reuse distinto hash (esperado ERR_IDEMPOTENCY_KEY_REUSE):', out.key_reuse_distinto_hash.status, r(out.key_reuse_distinto_hash));
console.log('6 net-zero (esperado 0):', r(out.net_zero));
console.log('7 conteo total:', r(out.conteo));
