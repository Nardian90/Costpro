#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — F2: batería de verificación en CostproE2E
 * POST-aplicación de 20261210120000 (encargo §5.4, casos 1-7).
 * Todo lo que escribe (casos 4-7) va dentro de BEGIN...ROLLBACK → net-zero.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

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

const out = { project: REF, generated: new Date().toISOString(),
  proposito: 'F2 batería §5.4 casos 1-7 — post-migración 20261210120000 (net-zero)' };

const KEY = 'e2e-archsec-f2-' + crypto.randomUUID().slice(0, 8);
const HASH1 = 'hash-' + crypto.randomUUID().slice(0, 12);
const RECORD_ID = crypto.randomUUID();
const HASH2 = 'hash-' + crypto.randomUUID().slice(0, 12);

// Caso 1: authenticated NO puede leer la tabla (denegación por grants)
out.c1_authenticated_read = await q(`
BEGIN;
SET LOCAL ROLE authenticated;
SELECT count(*) FROM public.idempotency_registry;
ROLLBACK;`);

// Caso 2: anon NO puede leer la tabla
out.c2_anon_read = await q(`
BEGIN;
SET LOCAL ROLE anon;
SELECT count(*) FROM public.idempotency_registry;
ROLLBACK;`);

// Caso 3: service_role CONSERVA el acceso (lectura con bypass RLS)
out.c3_service_role_read = await q(`
BEGIN;
SET LOCAL ROLE service_role;
SELECT count(*) AS filas FROM public.idempotency_registry;
ROLLBACK;`);

// Casos 4-7: flujo de idempotencia del negocio (canal SD) — dentro de ROLLBACK
// 4/6: check_idempotency inserta pending → NULL; register completa; re-check devuelve resultado
out.c4_c6_flujo_replay = await q(`
BEGIN;
SELECT public.check_idempotency('${KEY}', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH1}') AS primer_check;
SELECT public.register_idempotency('${KEY}', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH1}', '{"status":"success","probe":"archsec-f2"}'::jsonb);
SELECT public.check_idempotency('${KEY}', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH1}') AS replay_check;
SELECT count(*) AS filas_creadas FROM public.idempotency_registry WHERE idempotency_key='${KEY}';
ROLLBACK;`);

// 7: misma clave con param_hash DISTINTO → ERR_IDEMPOTENCY_KEY_REUSE
out.c7_key_reuse = await q(`
BEGIN;
SELECT public.check_idempotency('${KEY}b', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH1}');
SELECT public.register_idempotency('${KEY}b', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH1}', '{"status":"success"}'::jsonb);
SELECT public.check_idempotency('${KEY}b', 'e2e_archsec_f2_probe', '${RECORD_ID}', '${HASH2}');
ROLLBACK;`);

// Net-zero: ninguna fila de la sonda persiste
out.net_zero = await q(`SELECT count(*) AS residuos FROM public.idempotency_registry WHERE idempotency_key LIKE 'e2e-archsec-f2-%';`);

fs.writeFileSync('f2-bateria-e2e.json', JSON.stringify(out, null, 2));
const r = (o) => JSON.stringify(o.body).slice(0, 260);
console.log('OK — f2-bateria-e2e.json');
console.log('C1 authenticated read (esperado DENEGADO 42501):', out.c1_authenticated_read.status, r(out.c1_authenticated_read));
console.log('C2 anon read (esperado DENEGADO 42501):', out.c2_anon_read.status, r(out.c2_anon_read));
console.log('C3 service_role read (esperado filas>0):', out.c3_service_role_read.status, r(out.c3_service_role_read));
console.log('C4/C6 flujo replay (esperado NULL→result→1 fila):', out.c4_c6_flujo_replay.status, r(out.c4_c6_flujo_replay));
console.log('C7 key reuse (esperado ERR_IDEMPOTENCY_KEY_REUSE):', out.c7_key_reuse.status, r(out.c7_key_reuse));
console.log('Net-zero (esperado 0):', r(out.net_zero));
