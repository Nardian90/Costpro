#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea D: batería E2E de certificación
 * de las rutas server-side de reportes contra la BD AISLADA CostproE2E.
 *
 * D1  saveDefinition (POST /api/reports/definitions): created_by del SERVIDOR
 *     (body forjado → 400), tienda con membresía, fila upsert real.
 * D2  deleteDefinition (DELETE): propietario → 200; usuario ajeno → 404/403;
 *     política «Reports unified» (ALL) cubre DELETE (hallazgo: probe 204).
 * D3  logRun (POST /api/reports/runs): executed_by del SERVIDOR, store_id
 *     visible preservado, tienda ajena → 403, fila de historial exacta.
 * D4  saveScheduleConfig (PATCH schedule): layout = {schedule} aplicado;
 *     definición ajena → 404.
 * D5  Admin global: opera sin membresía (autoridad de plataforma).
 * D6  RLS real de segunda barrera: lectura directa filtra ajeno.
 *
 * Uso (servidor corriendo contra la BD aislada): node scripts/e2e/pilot010-lined-battery-e2e.mjs
 * Evidencia: scripts/e2e/pilot010-lined-battery-evidence.json · Limpieza net-zero.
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
const q = async (text, params) => (await sql.query(text, params)).rows;

const S = {};

async function seed() {
  const mkUser = async (tag) => {
    const email = `p10-ld-${tag}-${RUNID.toLowerCase()}@costpro.test`;
    const pass = `P10LineD-${RUNID}!${tag}`;
    const au = await fetch(`${SUPA}/auth/v1/admin/users`, {
      method: 'POST', headers: H_SVC,
      body: JSON.stringify({ email, password: pass, email_confirm: true }),
    });
    return { email, pass, userId: (await au.json())?.id };
  };
  S.userA = await mkUser('a'); // propietario con membresía
  S.userB = await mkUser('b'); // ajeno, sin membresía
  S.admin = await mkUser('adm'); // admin global
  const mkStore = async (tag) => {
    const r = await fetch(`${SUPA}/rest/v1/stores?select=id`, {
      method: 'POST', headers: { ...H_SVC, Prefer: 'return=representation' },
      body: JSON.stringify({ name: `E2E P10-LD ${tag} ${RUNID}`, is_active: true }),
    });
    return (await r.json())[0]?.id;
  };
  S.storeA = await mkStore('A');
  // membresía activa para A
  await fetch(`${SUPA}/rest/v1/user_store_memberships`, {
    method: 'POST', headers: H_SVC,
    body: JSON.stringify({ user_id: S.userA.userId, store_id: S.storeA, role: 'clerk', status: 'active' }),
  });
  // admin global (perfil role=admin)
  await fetch(`${SUPA}/rest/v1/profiles?id=eq.${S.admin.userId}`, {
    method: 'PATCH', headers: H_SVC,
    body: JSON.stringify({ role: 'admin', is_active: true }),
  });
  S.jwtA = await login(S.userA.email, S.userA.pass);
  S.jwtB = await login(S.userB.email, S.userB.pass);
  S.jwtAdmin = await login(S.admin.email, S.admin.pass);
  log('siembra · propietario A (membresía), ajeno B, admin global + tienda', !!(S.jwtA && S.jwtB && S.jwtAdmin && S.storeA));
}

async function cleanup() {
  try {
    if (S.storeA) {
      // Patrón probado de la batería de recepciones: el libro contable
      // (triggers ENABLE ALWAYS) y la auditoría de tiendas se limpian como
      // dueño — restore_mode + triggers deshabilitados SOLO durante el
      // DELETE del run (reactivados inmediatamente).
      await sql.query(`SELECT set_config('app.restore_mode', 'true', false);`);
      await sql.query(
        `ALTER TABLE public.fin_movements DISABLE TRIGGER fin_trg_movements_immutable;` +
        `ALTER TABLE public.fin_entries DISABLE TRIGGER fin_trg_entries_immutable;` +
        `ALTER TABLE public.stores DISABLE TRIGGER trigger_audit_store_changes;`);
      for (const stmt of [
        `DELETE FROM report_runs WHERE store_id = $1`,
        `DELETE FROM report_definitions WHERE store_id = $1`,
        `DELETE FROM audit_logs WHERE store_id = $1`,
        `DELETE FROM user_store_memberships WHERE store_id = $1`,
        `UPDATE profiles SET active_store_id = NULL WHERE active_store_id = $1`,
        // segundo barrido: los DELETE de membresía/tienda generan auditoría
        // nueva a mitad del lote (patrón documentado en la batería de
        // recepciones) — se limpia justo antes de borrar la tienda.
        `DELETE FROM audit_logs WHERE store_id = $1`,
        `DELETE FROM stores WHERE id = $1`,
      ]) {
        await sql.query(stmt, [S.storeA]);
      }
      await sql.query(
        `ALTER TABLE public.fin_movements ENABLE ALWAYS TRIGGER fin_trg_movements_immutable;` +
        `ALTER TABLE public.fin_entries ENABLE ALWAYS TRIGGER fin_trg_entries_immutable;` +
        `ALTER TABLE public.stores ENABLE TRIGGER trigger_audit_store_changes;` +
        `SELECT set_config('app.restore_mode', 'false', false);`);
    }
    for (const u of [S.userA, S.userB, S.admin]) {
      if (!u?.userId) continue;
      await sql.query(
        `ALTER TABLE public.profiles DISABLE TRIGGER prevent_hard_delete_profile;` +
        `DELETE FROM profiles WHERE id = '${u.userId}';` +
        `ALTER TABLE public.profiles ENABLE TRIGGER prevent_hard_delete_profile;`);
      await fetch(`${SUPA}/auth/v1/admin/users/${u.userId}`, { method: 'DELETE', headers: H_SVC });
    }
    const residual = (await q(`SELECT count(*)::int AS n FROM auth.users WHERE email LIKE 'p10-ld-%@costpro.test'`))[0].n;
    const residualStores = (await q(`SELECT count(*)::int AS n FROM stores WHERE name LIKE 'E2E P10-LD%'`))[0].n;
    evidence.cleanup.push({ residualUsers: residual, residualStores });
    console.log(`CLEANUP — residuo: users=${residual} stores=${residualStores}`);
  } catch (e) {
    evidence.cleanup.push({ error: String(e.message).slice(0, 200) });
    console.error('CLEANUP — error:', e.message);
  }
}

try {
  await seed();

  // ═══ D1 — saveDefinition ═══
  const def1 = {
    name: `Reporte P10 ${RUNID}`, type: 'sales', filters: { min: 100 },
    date_range: { from: '2026-01-01', to: '2026-01-31' }, columns: ['date', 'total'],
    layout: { orient: 'v' }, store_id: S.storeA,
  };
  const r1 = await api(S.jwtA, 'POST', '/api/reports/definitions', def1);
  const row1 = r1.data?.definition;
  S.def1Id = row1?.id;
  log('D1.1 · saveDefinition por la puerta → 201 con id',
    r1.status === 201 && !!S.def1Id, { status: r1.status });
  const stored = (await q(`SELECT created_by, store_id, name FROM report_definitions WHERE id = $1`, [S.def1Id]))[0];
  log('D1.2 · created_by = sesión del servidor (fila real en BD)',
    stored?.created_by === S.userA.userId && stored?.store_id === S.storeA,
    { created_by_ok: stored?.created_by === S.userA.userId });

  const forged = await api(S.jwtA, 'POST', '/api/reports/definitions', { ...def1, created_by: S.userB.userId });
  log('D1.3 · created_by forjado en body → 400 .strict()',
    forged.status === 400, { status: forged.status });

  // ═══ D2 — deleteDefinition ═══
  const crossDel = await api(S.jwtB, 'DELETE', `/api/reports/definitions?id=${S.def1Id}`);
  const stillThere = (await q(`SELECT count(*)::int AS n FROM report_definitions WHERE id = $1`, [S.def1Id]))[0].n;
  log('D2.1 · ajeno B NO borra la definición de A (RLS invisible → 404, fila intacta)',
    crossDel.status === 404 && stillThere === 1, { status: crossDel.status, filas: stillThere });

  const ownerDel = await api(S.jwtA, 'DELETE', `/api/reports/definitions?id=${S.def1Id}`);
  const goneNow = (await q(`SELECT count(*)::int AS n FROM report_definitions WHERE id = $1`, [S.def1Id]))[0].n;
  log('D2.2 · propietario A SÍ borra (política ALL cubre DELETE — hallazgo D2)',
    ownerDel.status === 200 && goneNow === 0, { status: ownerDel.status, filas: goneNow });

  // ═══ D3 — logRun ═══
  const runBody = {
    store_id: S.storeA,
    parameters_snapshot: { name: 'R1', type: 'sales' },
    status: 'completed',
    file_url: 'https://example.test/r1.pdf',
  };
  const r3 = await api(S.jwtA, 'POST', '/api/reports/runs', runBody);
  const runRow = (await q(
    `SELECT executed_by, store_id, status, file_url FROM report_runs WHERE store_id = $1 ORDER BY executed_at DESC LIMIT 1`,
    [S.storeA]))[0];
  log('D3.1 · logRun por la puerta → 201 con fila de historial',
    r3.status === 201, { status: r3.status });
  log('D3.2 · executed_by = sesión del servidor; store_id visible preservado',
    runRow?.executed_by === S.userA.userId && runRow?.store_id === S.storeA
      && runRow?.status === 'completed' && runRow?.file_url === runBody.file_url,
    { executed_by_ok: runRow?.executed_by === S.userA.userId });

  const forgedRun = await api(S.jwtA, 'POST', '/api/reports/runs', { ...runBody, executed_by: S.userB.userId });
  log('D3.3 · executed_by forjado → 400 .strict()', forgedRun.status === 400, { status: forgedRun.status });

  // tienda ajena para B: crear otra tienda sin su membresía
  const storeB = (await q(`SELECT id FROM stores WHERE name LIKE 'E2E P10-LD B%' LIMIT 1`))[0]?.id;
  const ajeno = await api(S.jwtB, 'POST', '/api/reports/runs', { ...runBody, store_id: S.storeA });
  log('D3.4 · B (sin membresía) NO escribe historial en tienda de A → 403',
    ajeno.status === 403, { status: ajeno.status });

  // ═══ D4 — saveScheduleConfig ═══
  // recrear definición para schedule
  const def2 = await api(S.jwtA, 'POST', '/api/reports/definitions', { ...def1, name: `Reporte Sched ${RUNID}` });
  S.def2Id = def2.data?.definition?.id;
  const sched = { definition_id: S.def2Id, schedule: { enabled: true, frequency: 'daily', time: '08:00', active: true } };
  const r4 = await api(S.jwtA, 'PATCH', '/api/reports/definitions/schedule', sched);
  const schedRow = (await q(`SELECT layout FROM report_definitions WHERE id = $1`, [S.def2Id]))[0];
  log('D4.1 · saveScheduleConfig por la puerta → 200 con layout = {schedule}',
    r4.status === 200 && schedRow?.layout?.schedule?.time === '08:00'
      && schedRow?.layout?.schedule?.frequency === 'daily',
    { status: r4.status, time: schedRow?.layout?.schedule?.time });

  const ajenoSched = await api(S.jwtB, 'PATCH', '/api/reports/definitions/schedule', sched);
  log('D4.2 · B NO programa la definición de A (RLS invisible → 404)',
    ajenoSched.status === 404, { status: ajenoSched.status });

  // ═══ D5 — admin global ═══
  const adminDef = await api(S.jwtAdmin, 'POST', '/api/reports/definitions', { ...def1, name: `Admin Def ${RUNID}` });
  const adminRow = (await q(`SELECT created_by FROM report_definitions WHERE name = $2 AND store_id = $1`, [S.storeA, `Admin Def ${RUNID}`]))[0];
  log('D5.1 · admin global opera sin membresía → 201 (autoridad de plataforma)',
    adminDef.status === 201 && adminRow?.created_by === S.admin.userId,
    { status: adminDef.status });

  // ═══ D6 — RLS de segunda barrera (lectura directa) ═══
  const selB = await fetch(`${SUPA}/rest/v1/report_definitions?store_id=eq.${S.storeA}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${S.jwtB}` },
  });
  const selBBody = await selB.json().catch(() => null);
  log('D6.1 · lectura directa de B sobre la tienda de A → 0 filas (RLS)',
    selB.status === 200 && Array.isArray(selBBody) && selBBody.length === 0,
    { filas: selBBody?.length });

  const selA = await fetch(`${SUPA}/rest/v1/report_definitions?store_id=eq.${S.storeA}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${S.jwtA}` },
  });
  const selABody = await selA.json().catch(() => null);
  log('D6.2 · lectura de A (miembro) ve sus definiciones (RLS)',
    selA.status === 200 && Array.isArray(selABody) && selABody.length >= 2,
    { filas: selABody?.length });

  log('LÍNEA D — síntesis: identidad de servidor, ámbito de tienda, RLS y política DELETE (hallazgo) verificados',
    failures === 0, { pasos: evidence.steps.length });
} finally {
  await cleanup();
  await sql.end().catch(() => {});
  evidence.finishedAt = new Date().toISOString();
  evidence.failures = failures;
  writeFileSync(`${import.meta.dirname}/pilot010-lined-battery-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\n═══ RESULTADO: ${failures === 0 ? 'TODOS LOS PASOS PASS' : failures + ' FALLOS'} (${evidence.steps.length} pasos) ═══`);
  process.exit(failures === 0 ? 0 : 1);
}
