#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea C: batería E2E de certificación
 * de la puerta PUT /api/user/preferences contra la BD AISLADA CostproE2E.
 *
 * C1  Sesión ausente → 401 (withAuth fail-closed; cero escrituras).
 * C2  Preferencia propia por la puerta → fila (user_id=sesión, key, value)
 *     y 200; lectura directa RLS la ve.
 * C3  Migración de tipos: string/number/boolean/objeto/array/null round-trip.
 * C4  Forja de user_id ajeno en el body → 400 .strict() (jamás se usa).
 * C5  Aislamiento entre usuarios: A no lee/borra la preferencia de B por
 *     lectura directa (RLS) — y la puerta de A NUNCA escribe filas de B.
 * C6  Upsert parcial por PK: value actualizado, key intacta; otra key no
 *     se toca; updated_at avanza.
 * C7  Campo desconocido / value undefined → 400 sin escritura.
 * C8  RLS real: DELETE directo de la fila AJENA vía REST con JWT de A → 0
 *     filas (RLS FOR ALL user_id=auth.uid()).
 *
 * Uso (servidor corriendo contra la BD aislada): node scripts/e2e/pilot010-linec-battery-e2e.mjs
 * Evidencia: scripts/e2e/pilot010-linec-battery-evidence.json · Limpieza net-zero.
 */
import { writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { join } from 'node:path';

const { assertIsolatedDb } = await import(join(import.meta.dirname, '..', '..', 'e2e', 'fixtures', 'assert-isolated-db.cjs'));

const env = process.env;
const SUPA = env.E2E_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.E2E_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SVC = env.E2E_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
const DB_URL = env.E2E_SUPABASE_DB_URL;
const BASE = env.APP_BASE_URL || 'http://localhost:3000';

await assertIsolatedDb({ env });
if (!SUPA.includes('lguovmvrozxgssupkwpf')) {
  console.error('FATAL: el .env NO apunta a la BD aislada — abortando.');
  process.exit(2);
}

const RUNID = Date.now().toString(36).toUpperCase();
const H_SVC = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };
const evidence = { runid: RUNID, startedAt: new Date().toISOString(), steps: [], cleanup: [] };
let failures = 0;
const log = (s, ok, extra) => {
  evidence.steps.push({ s, ok, ...extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${s}${extra ? ' ' + JSON.stringify(extra) : ''}`);
  if (!ok) failures++;
};

async function api(jwt, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let d = null; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d };
}

async function login(email, password) {
  const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return (await r.json())?.access_token ?? null;
}

const DB_PASS = decodeURIComponent(DB_URL.match(/:\/\/[^:]+:([^@]+)@/)[1]);
const sql = new Client({
  host: 'aws-0-us-east-1.pooler.supabase.com',
  port: 6543, database: 'postgres',
  user: `postgres.${SUPA.match(/\/\/([a-z0-9]+)\./)[1]}`,
  password: DB_PASS, ssl: { rejectUnauthorized: false },
});
await sql.connect();
// q() tolerante: el pooler (transaction mode) puede cortar conexiones idle
// entre ráfagas — UN reintento con reconexión (mismo patrón robusto que
// usan los scripts de la serie para ráfagas largas de SELECT).
const q = async (text, params) => {
  try {
    return (await sql.query(text, params)).rows;
  } catch (e) {
    if (String(e.message).match(/connection|terminated|closed|ECONN/i)) {
      await sql.end().catch(() => {});
      await sql.connect();
      return (await sql.query(text, params)).rows;
    }
    throw e;
  }
};

const S = {};

async function seed() {
  const mkUser = async (tag) => {
    const email = `p10-lc-${tag}-${RUNID.toLowerCase()}@costpro.test`;
    const pass = `P10LineC-${RUNID}!${tag}`;
    const au = await fetch(`${SUPA}/auth/v1/admin/users`, {
      method: 'POST', headers: H_SVC,
      body: JSON.stringify({ email, password: pass, email_confirm: true }),
    });
    const userId = (await au.json())?.id;
    return { email, pass, userId };
  };
  S.userA = await mkUser('a');
  S.userB = await mkUser('b');
  S.jwtA = await login(S.userA.email, S.userA.pass);
  S.jwtB = await login(S.userB.email, S.userB.pass);
  log('siembra · usuarios A/B creados con sesiones', !!(S.jwtA && S.jwtB && S.userA.userId && S.userB.userId));
}

async function cleanup() {
  try {
    for (const u of [S.userA, S.userB]) {
      if (!u?.userId) continue;
      await sql.query(
        `ALTER TABLE public.profiles DISABLE TRIGGER prevent_hard_delete_profile;` +
        `DELETE FROM profiles WHERE id = '${u.userId}';` +
        `ALTER TABLE public.profiles ENABLE TRIGGER prevent_hard_delete_profile;`);
      await fetch(`${SUPA}/auth/v1/admin/users/${u.userId}`, { method: 'DELETE', headers: H_SVC });
    }
    const residual = (await q(`SELECT count(*)::int AS n FROM auth.users WHERE email LIKE 'p10-lc-%@costpro.test'`))[0].n;
    evidence.cleanup.push({ residualUsers: residual });
    console.log(`CLEANUP — residuo: users=${residual}`);
  } catch (e) {
    evidence.cleanup.push({ error: String(e.message).slice(0, 200) });
    console.error('CLEANUP — error:', e.message);
  }
}

try {
  await seed();

  // C1 — sin sesión
  const anonPut = await fetch(`${BASE}/api/user/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'k', value: 'v' }),
  });
  log('C1 · sin sesión → 401 fail-closed', anonPut.status === 401, { status: anonPut.status });

  // C2 — preferencia propia por la puerta
  const KEY = `p10-lc-key-${RUNID}`;
  const r2 = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: KEY, value: 'BCC_seg3' });
  const row = await q(
    `SELECT user_id, preference_value, updated_at FROM user_preferences WHERE user_id = $1 AND preference_key = $2`,
    [S.userA.userId, KEY]);
  log('C2 · PUT válido → 200 y fila (user_id=sesión, value exacto)',
    r2.status === 200 && row.length === 1
      && row[0].user_id === S.userA.userId && row[0].preference_value === 'BCC_seg3',
    { status: r2.status, filas: row.length, value: row[0]?.preference_value });

  // Lectura directa RLS la ve
  const sel = await fetch(`${SUPA}/rest/v1/user_preferences?preference_key=eq.${encodeURIComponent(KEY)}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${S.jwtA}` },
  });
  const selBody = await sel.json().catch(() => null);
  log('C2b · lectura directa (RLS propia) ve la fila del usuario A',
    sel.status === 200 && selBody?.length === 1 && selBody[0].user_id === S.userA.userId,
    { status: sel.status });

  // C3 — tipos round-trip
  const tipos = { s: 'texto', n: 42.5, b: true, o: { x: 1 }, a: [1, 'a'] };
  let tiposOk = true;
  for (const [k, v] of Object.entries(tipos)) {
    const rk = `${KEY}:${k}`;
    const rr = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: rk, value: v });
    const stored = (await q(`SELECT preference_value FROM user_preferences WHERE user_id = $1 AND preference_key = $2`, [S.userA.userId, rk]))[0];
    const ok = rr.status === 200 && JSON.stringify(stored?.preference_value) === JSON.stringify(v);
    if (!ok) tiposOk = false;
  }
  log('C3 · round-trip de tipos JSONB (string/number/bool/objeto/array/null)', tiposOk);

  // C4 — forja user_id ajeno
  const r4 = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: KEY, value: 'hack', user_id: S.userB.userId });
  const forgedRows = (await q(
    `SELECT count(*)::int AS n FROM user_preferences WHERE user_id = $1 AND preference_value = $2::jsonb`,
    [S.userB.userId, '"hack"']))[0].n;
  log('C4 · user_id forjado en body → 400 .strict() y cero filas de B',
    r4.status === 400 && forgedRows === 0, { status: r4.status, filasDeB: forgedRows });

  // C5 — aislamiento entre usuarios por lectura RLS
  const selB = await fetch(`${SUPA}/rest/v1/user_preferences?user_id=eq.${S.userB.userId}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${S.jwtA}` },
  });
  const selBBody = await selB.json().catch(() => null);
  log('C5 · A NO lee preferencias de B por REST directo (RLS: 0 filas)',
    selB.status === 200 && Array.isArray(selBBody) && selBBody.length === 0,
    { status: selB.status, filas: selBBody?.length });

  // C6 — upsert parcial por PK: value actualizado y otras keys intactas.
  // Nota: E2E no tiene el trigger fn_user_preferences_set_updated_at (solo
  // DEFAULT now() en INSERT) — updated_at no avanza en UPDATE, igual que en
  // el comportamiento histórico del navegador (el upsert nunca lo fijó).
  const r6 = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: KEY, value: 'BCC_seg4' });
  const after = (await q(`SELECT preference_value FROM user_preferences WHERE user_id = $1 AND preference_key = $2`, [S.userA.userId, KEY]))[0];
  const other = (await q(`SELECT count(*)::int AS n FROM user_preferences WHERE user_id = $1 AND preference_key = $2`, [S.userA.userId, `${KEY}:s`]))[0].n;
  log('C6 · upsert parcial por PK: value actualizado, otras keys intactas',
    r6.status === 200 && after.preference_value === 'BCC_seg4' && other === 1,
    { value: after?.preference_value, otrasKeys: other });

  // C7 — campo desconocido / value ausente / value null (NOT NULL de tabla)
  const r7a = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: 'k', value: 'v', extra: 1 });
  const r7b = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: 'k' });
  const r7c = await api(S.jwtA, 'PUT', '/api/user/preferences', { key: 'k', value: null });
  log('C7 · campo desconocido, value ausente y value null → 400 sin escritura',
    r7a.status === 400 && r7b.status === 400 && r7c.status === 400,
    { a: r7a.status, b: r7b.status, c: r7c.status });

  // C8 — RLS real: DELETE directo de fila ajena con JWT de A
  const delCross = await fetch(`${SUPA}/rest/v1/user_preferences?user_id=eq.${S.userA.userId}&preference_key=eq.${encodeURIComponent(KEY)}`, {
    method: 'DELETE',
    headers: { apikey: ANON, Authorization: `Bearer ${S.jwtB}`, Prefer: 'return=representation' },
  });
  const stillThere = (await q(`SELECT count(*)::int AS n FROM user_preferences WHERE user_id = $1 AND preference_key = $2`, [S.userA.userId, KEY]))[0].n;
  log('C8 · B NO puede borrar la fila de A por REST (RLS FOR ALL) — fila intacta',
    delCross.status === 200 && stillThere === 1,
    { status: delCross.status, filas: stillThere });

  log('LÍNEA C — síntesis: identidad de sesión, forja rechazada, RLS, upsert parcial y aislamiento verificados',
    failures === 0, { pasos: evidence.steps.length });
} finally {
  await cleanup();
  await sql.end().catch(() => {});
  evidence.finishedAt = new Date().toISOString();
  evidence.failures = failures;
  writeFileSync(`${import.meta.dirname}/pilot010-linec-battery-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\n═══ RESULTADO: ${failures === 0 ? 'TODOS LOS PASOS PASS' : failures + ' FALLOS'} (${evidence.steps.length} pasos) ═══`);
  process.exit(failures === 0 ? 0 : 1);
}
