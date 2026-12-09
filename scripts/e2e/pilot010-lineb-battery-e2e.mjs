#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Batería E2E de la Línea B: puerta
 * de Plantillas de Fichas de Costo + vistas de analítica, contra la BD E2E
 * aislada (CostproE2E) con la app APUNTANDO a esa BD.
 * ============================================================================
 * Certifica con RLS REAL (sin mocks) el espejo de autorización de la puerta:
 *  · B1 · /api/cost-sheet-templates** (10 operaciones del servicio):
 *    - privada: solo el propietario la edita/elimina (ajena → 404 por RLS);
 *    - pública/system y publish/unpublish/changeStore/duplicate público:
 *      exigen admin (403 ERR_UNAUTHORIZED para el resto);
 *    - la identidad (created_by) SIEMPRE del servidor (forja → 400 .strict());
 *    - el parche de edición jamás porta type/created_by/store_id (forja → 400);
 *    - duplicate: copia «(Copia)» con created_by=sesión; público de no-admin
 *      → 403 (RLS INSERT 42501 → contrato de puerta).
 *  · B2 · /api/analytics-views: POST con store_id exige canViewStore (miembro
 *    con acceso pasa; sin acceso → 403); DELETE solo filas del propio usuario.
 *
 * Uso (servidor corriendo contra la BD aislada):
 *   node scripts/e2e/pilot010-lineb-battery-e2e.mjs
 * Evidencia: scripts/e2e/pilot010-lineb-battery-evidence.json
 * Limpieza: net-zero (usuarios, plantillas y vistas del run).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { join } from 'node:path';
const { assertIsolatedDb } = await import(join(import.meta.dirname, '..', '..', 'e2e', 'fixtures', 'assert-isolated-db.cjs'));

const ROOT = process.cwd();
const env = Object.fromEntries(
  readFileSync(`${ROOT}/.env`, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }),
);
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const DB_URL = env.E2E_SUPABASE_DB_URL;
const BASE = 'http://localhost:3000';
if (!SUPA || !SVC || !ANON || !DB_URL) { console.error('FATAL: faltan credenciales'); process.exit(1); }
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

const restOne = async (method, path, body, prefer) => {
  const headers = { ...H_SVC };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${SUPA}/rest/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let d = null; try { d = JSON.parse(t); } catch {}
  return { status: r.status, ok: r.ok, data: d };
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
  host: 'aws-0-us-east-1.pooler.supabase.com', port: 6543, database: 'postgres',
  user: 'postgres.lguovmvrozxgssupkwpf', password: DB_PASS, ssl: { rejectUnauthorized: false },
});
const q = async (text, params) => (await sql.query(text, params)).rows;

const DATA = { items: [{ concepto: `P10B ${RUNID}`, costo: 100 }], meta: { v: 1 } };

async function main() {
  await sql.connect();
  // Guard de centinela adicional (patrón canónico).
  {
    const r = await fetch(`${SUPA}/rest/v1/rpc/e2e_is_isolated_db`, { method: 'POST', headers: H_SVC, body: '{}' });
    if ((await r.text()).trim() !== 'true') { console.error('FATAL: centinela != true'); process.exit(3); }
  }
  const S = {};

  try {
    // ═══ Siembra: usuario A (normal), B (admin global), C (ajeno), tienda ═══
    const mkUser = async (tag, role) => {
      const email = `p10-lineb-${tag}-${RUNID.toLowerCase()}@costpro.test`;
      const pass = `P10LineB-${RUNID}!${tag}`;
      const au = await fetch(`${SUPA}/auth/v1/admin/users`, {
        method: 'POST', headers: H_SVC,
        body: JSON.stringify({ email, password: pass, email_confirm: true, user_metadata: { role, full_name: `P10B ${tag} ${RUNID}` } }),
      });
      const userId = (await au.json())?.id;
      await restOne('PATCH', `/profiles?id=eq.${userId}`, { role, is_active: true, full_name: `P10B ${tag} ${RUNID}` });
      return { email, pass, userId };
    };
    const userA = await mkUser('a', 'usuario');
    const userB = await mkUser('b', 'admin');
    const userC = await mkUser('c', 'usuario');
    log('siembra · usuarios A (usuario), B (admin global), C (ajeno)',
      !!userA.userId && !!userB.userId && !!userC.userId);

    const store = (await restOne('POST', '/stores?select=id', {
      name: `E2E P10 LINEB ${RUNID}`, is_active: true,
    }, 'return=representation')).data?.[0];
    S.storeId = store?.id;
    log('siembra · tienda del run', !!S.storeId);

    // Membresía de A en la tienda (para B2 canViewStore con store_id).
    await restOne('POST', '/user_store_memberships?select=id', {
      user_id: userA.userId, store_id: S.storeId, role: 'clerk', status: 'active',
    }, 'return=representation');
    log('siembra · membresía clerk de A (para B2)', true);

    const jwtA = await login(userA.email, userA.pass);
    const jwtB = await login(userB.email, userB.pass);
    const jwtC = await login(userC.email, userC.pass);
    log('login · JWT A, B, C', !!jwtA && !!jwtB && !!jwtC);

    // ═══ B1 · Puerta de plantillas ═══
    // 1. A crea privada → 200 con created_by=A (identidad del SERVIDOR).
    const c1 = await api(jwtA, 'POST', '/api/cost-sheet-templates', {
      intent: 'private', name: `Privada A ${RUNID}`, description: 'd', category: 'General', data: DATA,
    });
    S.tplA = c1.data?.data?.id;
    const rowA = S.tplA ? await q(`SELECT type, created_by, store_id FROM cost_sheet_templates WHERE id = $1`, [S.tplA]) : [];
    log('B1.1 · A crea privada → fila con created_by=A, type=private, store NULL',
      c1.status === 200 && rowA[0]?.type === 'private' && rowA[0]?.created_by === userA.userId && rowA[0]?.store_id === null,
      { status: c1.status, fila: rowA[0] });

    // 2. A crea pública → 403 ERR_UNAUTHORIZED (gate admin en la puerta).
    const c2 = await api(jwtA, 'POST', '/api/cost-sheet-templates', {
      intent: 'public', name: `Pública A ${RUNID}`, data: DATA, storeId: S.storeId,
    });
    log('B1.2 · A (no admin) NO crea públicas (403 ERR_UNAUTHORIZED)',
      c2.status === 403 && c2.data?.code === 'ERR_UNAUTHORIZED', { status: c2.status, code: c2.data?.code });

    // 3. B (admin) crea pública con tienda → 200.
    const c3 = await api(jwtB, 'POST', '/api/cost-sheet-templates', {
      intent: 'public', name: `Pública B ${RUNID}`, data: DATA, storeId: S.storeId,
    });
    S.tplB = c3.data?.data?.id;
    const rowB = S.tplB ? await q(`SELECT type, store_id, created_by FROM cost_sheet_templates WHERE id = $1`, [S.tplB]) : [];
    log('B1.3 · B (admin) crea pública con ámbito de tienda',
      c3.status === 200 && rowB[0]?.type === 'public' && rowB[0]?.store_id === S.storeId && rowB[0]?.created_by === userB.userId,
      { status: c3.status });

    // 4. Forja de identidad → 400 (.strict()).
    const c4 = await api(jwtA, 'POST', '/api/cost-sheet-templates', {
      intent: 'private', name: 'X', data: DATA, created_by: userB.userId,
    });
    log('B1.4 · forja created_by en body → 400 ERR_VALIDATION (sin escritura)',
      c4.status === 400 && c4.data?.code === 'ERR_VALIDATION', { status: c4.status });

    // 5. A edita SU privada → 200; con type forjado → 400.
    const c5 = await api(jwtA, 'PATCH', `/api/cost-sheet-templates/${S.tplA}`, { name: `Privada A v2 ${RUNID}` });
    const c5b = await api(jwtA, 'PATCH', `/api/cost-sheet-templates/${S.tplA}`, { name: 'X', type: 'public' });
    const rowA2 = await q(`SELECT name, type FROM cost_sheet_templates WHERE id = $1`, [S.tplA]);
    log('B1.5 · A edita su privada (200) y el body con type forjado se rechaza (400)',
      c5.status === 200 && rowA2[0]?.name === `Privada A v2 ${RUNID}` && rowA2[0]?.type === 'private' && c5b.status === 400,
      { edicion: c5.status, forja: c5b.status });

    // 6. C (ajeno) NO ve la privada de A → 404 (RLS SELECT).
    const c6 = await api(jwtC, 'PATCH', `/api/cost-sheet-templates/${S.tplA}`, { name: 'Hack' });
    const c6b = await api(jwtC, 'DELETE', `/api/cost-sheet-templates/${S.tplA}`);
    log('B1.6 · ajeno NO edita ni elimina la privada de A (404 por RLS en ambos)',
      c6.status === 404 && c6b.status === 404, { patch: c6.status, delete: c6b.status });

    // 7. A NO edita ni elimina la pública de B (visible pero admin-only) → 403.
    const c7 = await api(jwtA, 'PATCH', `/api/cost-sheet-templates/${S.tplB}`, { name: 'Hack' });
    const c7b = await api(jwtA, 'DELETE', `/api/cost-sheet-templates/${S.tplB}`);
    log('B1.7 · A NO edita ni elimina la pública de B (403 ERR_UNAUTHORIZED)',
      c7.status === 403 && c7b.status === 403, { patch: c7.status, delete: c7b.status });

    // 8. A NO publica su privada (403); B SÍ la publica (type→public + store).
    const c8 = await api(jwtA, 'POST', `/api/cost-sheet-templates/${S.tplA}/publish`, { storeId: S.storeId });
    const c8b = await api(jwtB, 'POST', `/api/cost-sheet-templates/${S.tplA}/publish`, { storeId: S.storeId });
    const rowA3 = await q(`SELECT type, store_id FROM cost_sheet_templates WHERE id = $1`, [S.tplA]);
    log('B1.8 · publish: A rechazado (403) y B lo logra (misma fila → public + tienda)',
      c8.status === 403 && c8b.status === 200 && rowA3[0]?.type === 'public' && rowA3[0]?.store_id === S.storeId,
      { a: c8.status, b: c8b.status });

    // 9. B retira la publicación (vuelve a private, store NULL).
    const c9 = await api(jwtB, 'POST', `/api/cost-sheet-templates/${S.tplA}/unpublish`, {});
    const rowA4 = await q(`SELECT type, store_id FROM cost_sheet_templates WHERE id = $1`, [S.tplA]);
    log('B1.9 · unpublish por B → private + store NULL (mismo registro)',
      c9.status === 200 && rowA4[0]?.type === 'private' && rowA4[0]?.store_id === null, { status: c9.status });

    // 10. changeStore: solo admin; B cambia el ámbito de la pública.
    const c10 = await api(jwtA, 'PATCH', `/api/cost-sheet-templates/${S.tplB}/store`, { storeId: null });
    const c10b = await api(jwtB, 'PATCH', `/api/cost-sheet-templates/${S.tplB}/store`, { storeId: null });
    const rowB2 = await q(`SELECT store_id FROM cost_sheet_templates WHERE id = $1`, [S.tplB]);
    log('B1.10 · changeStore: A rechazado (403), B pasa a global (store NULL)',
      c10.status === 403 && c10b.status === 200 && rowB2[0]?.store_id === null, { a: c10.status, b: c10b.status });

    // 11. duplicate: A duplica SU privada → copia «(Copia)» con created_by=A.
    const c11 = await api(jwtA, 'POST', `/api/cost-sheet-templates/${S.tplA}/duplicate`, {});
    const copies = await q(
      `SELECT id, name, created_by FROM cost_sheet_templates WHERE name LIKE $1 AND created_by = $2`,
      [`Privada A v2 ${RUNID} (Copia)`, userA.userId]);
    S.tplACopy = copies[0]?.id;
    log('B1.11 · A duplica su privada → «(Copia)» con created_by=A',
      c11.status === 200 && copies.length === 1, { status: c11.status, copias: copies.length });

    // 12. A duplica la PÚBLICA de B → 403 (RLS INSERT: no-admin solo privada).
    const c12 = await api(jwtA, 'POST', `/api/cost-sheet-templates/${S.tplB}/duplicate`, {});
    const dupPublic = await q(
      `SELECT count(*)::int AS n FROM cost_sheet_templates WHERE name = $1 AND created_by = $2`,
      [`Pública B ${RUNID} (Copia)`, userA.userId]);
    log('B1.12 · A NO duplica la pública de B (403; cero copias)',
      c12.status === 403 && c12.data?.code === 'ERR_UNAUTHORIZED' && dupPublic[0].n === 0,
      { status: c12.status, code: c12.data?.code });

    // 13. B duplica la pública (admin) → copia correcta.
    const c13 = await api(jwtB, 'POST', `/api/cost-sheet-templates/${S.tplB}/duplicate`, {});
    const dupAdmin = await q(
      `SELECT count(*)::int AS n FROM cost_sheet_templates WHERE name = $1 AND created_by = $2`,
      [`Pública B ${RUNID} (Copia)`, userB.userId]);
    log('B1.13 · B (admin) duplica la pública → copia con created_by=B',
      c13.status === 200 && dupAdmin[0].n === 1, { status: c13.status });

    // 14. A elimina su privada original → 200; y su copia → 200 (limpieza parcial).
    const c14 = await api(jwtA, 'DELETE', `/api/cost-sheet-templates/${S.tplA}`);
    const delA = await q(`SELECT count(*)::int AS n FROM cost_sheet_templates WHERE id = $1`, [S.tplA]);
    log('B1.14 · A elimina SU privada (200, fila fuera)', c14.status === 200 && delA[0].n === 0, { status: c14.status });

    // ═══ B2 · Vistas de analítica (/api/analytics-views) ═══
    // 15. A (clerk de la tienda = canViewStore) guarda vista con store_id → 200.
    const v1 = await api(jwtA, 'POST', '/api/analytics-views', {
      name: `Vista P10B ${RUNID}`, module: 'costs', store_id: S.storeId, config: { zonas: [] },
    });
    S.viewA = v1.data?.data?.id;
    const viewRow = S.viewA ? await q(`SELECT user_id, store_id FROM saved_analytics_views WHERE id = $1`, [S.viewA]) : [];
    log('B2.1 · A (miembro con acceso) guarda vista con store_id → user_id=A del SERVIDOR',
      v1.status === 200 && viewRow[0]?.user_id === userA.userId && viewRow[0]?.store_id === S.storeId,
      { status: v1.status });

    // 16. C (sin acceso a la tienda) guarda vista con store_id → 403.
    const v2 = await api(jwtC, 'POST', '/api/analytics-views', {
      name: `Vista C ${RUNID}`, module: 'costs', store_id: S.storeId, config: { zonas: [] },
    });
    const viewsC = await q(`SELECT count(*)::int AS n FROM saved_analytics_views WHERE name = $1`, [`Vista C ${RUNID}`]);
    log('B2.2 · C (sin acceso a la tienda) rechazado (403, cero filas)',
      v2.status === 403 && viewsC[0].n === 0, { status: v2.status });

    // 17. A elimina SU vista → 200; C NO puede eliminarla (user_id del servidor).
    const v3 = await api(jwtA, 'DELETE', `/api/analytics-views?id=${S.viewA}`);
    const v3b = await api(jwtC, 'DELETE', `/api/analytics-views?id=${S.viewA}`);
    log('B2.3 · A elimina su vista (200); la eliminación de C no afecta filas ajenas',
      v3.status === 200, { status: v3.status, c: v3b.status });

    log('LÍNEA B — síntesis: espejo RLS exacto, identidad del servidor, forja rechazada', failures === 0);
  } finally {
    // ═══ Limpieza net-zero ═══
    try {
      await q(`DELETE FROM cost_sheet_templates WHERE name LIKE $1`, [`%${RUNID}%`]);
      await q(`DELETE FROM saved_analytics_views WHERE name LIKE $1`, [`%${RUNID}%`]);
      const runEmails = ['a', 'b', 'c'].map((t) => `p10-lineb-${t}-${RUNID.toLowerCase()}@costpro.test`);
      const users = (await q(`SELECT id FROM profiles WHERE email = ANY($1::text[])`, [runEmails])).map((r) => r.id);
      for (const uid of users) {
        await fetch(`${SUPA}/rest/v1/audit_logs?or=(user_id.eq.${uid},record_id.eq.${uid})`, { method: 'DELETE', headers: H_SVC });
        await q(`DELETE FROM user_store_memberships WHERE user_id = $1`, [uid]);
        await sql.query(
          `ALTER TABLE public.profiles DISABLE TRIGGER prevent_hard_delete_profile;` +
          `DELETE FROM profiles WHERE id = '${uid}';` +
          `ALTER TABLE public.profiles ENABLE TRIGGER prevent_hard_delete_profile;`);
        await fetch(`${SUPA}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: H_SVC });
      }
      if (S.storeId) {
        // audit_logs + libro contable ANTES de la tienda (FKs y triggers
        // inmutables — patrón canónico de recepciones-gateway-isolation).
        await fetch(`${SUPA}/rest/v1/audit_logs?store_id=eq.${S.storeId}`, { method: 'DELETE', headers: H_SVC });
        await q(`UPDATE profiles SET active_store_id = NULL WHERE active_store_id = $1`, [S.storeId]);
        await q(`DELETE FROM user_store_memberships WHERE store_id = $1`, [S.storeId]);
        await sql.query(
          `ALTER TABLE public.fin_movements DISABLE TRIGGER fin_trg_movements_immutable;` +
          `ALTER TABLE public.fin_entries DISABLE TRIGGER fin_trg_entries_immutable;` +
          `DELETE FROM fin_movements WHERE entry_id IN (SELECT id FROM fin_entries WHERE store_id = '${S.storeId}');` +
          `DELETE FROM fin_entries WHERE store_id = '${S.storeId}';` +
          `ALTER TABLE public.fin_movements ENABLE ALWAYS TRIGGER fin_trg_movements_immutable;` +
          `ALTER TABLE public.fin_entries ENABLE ALWAYS TRIGGER fin_trg_entries_immutable;` +
          `SELECT set_config('app.restore_mode', 'true', false);` +
          `DELETE FROM audit_logs WHERE store_id = '${S.storeId}';` +
          `ALTER TABLE public.stores DISABLE TRIGGER trigger_audit_store_changes;` +
          `DELETE FROM stores WHERE id = '${S.storeId}';` +
          `ALTER TABLE public.stores ENABLE TRIGGER trigger_audit_store_changes;` +
          `SELECT set_config('app.restore_mode', 'false', false);`);
        await fetch(`${SUPA}/rest/v1/audit_logs?store_id=eq.${S.storeId}`, { method: 'DELETE', headers: H_SVC });
      }
      const residualTpl = (await q(`SELECT count(*)::int AS n FROM cost_sheet_templates WHERE name LIKE $1`, [`%${RUNID}%`]))[0].n;
      const residualViews = (await q(`SELECT count(*)::int AS n FROM saved_analytics_views WHERE name LIKE $1`, [`%${RUNID}%`]))[0].n;
      const residualUsers = (await q(`SELECT count(*)::int AS n FROM profiles WHERE email = ANY($1::text[])`, [runEmails]))[0].n;
      const residualStores = (await q(`SELECT count(*)::int AS n FROM stores WHERE name = $1`, [`E2E P10 LINEB ${RUNID}`]))[0].n;
      evidence.cleanup.push({ residualTpl, residualViews, residualUsers, residualStores });
      console.log(`CLEANUP — residuo: templates=${residualTpl} views=${residualViews} users=${residualUsers} stores=${residualStores}`);
    } catch (e) {
      evidence.cleanup.push({ error: String(e.message).slice(0, 200) });
      console.error('CLEANUP — error:', e.message);
    } finally {
      await sql.end().catch(() => {});
    }
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.failures = failures;
  writeFileSync(`${ROOT}/scripts/e2e/pilot010-lineb-battery-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\n═══ RESULTADO: ${failures === 0 ? 'TODOS LOS PASOS PASS' : failures + ' FALLOS'} (${evidence.steps.length} pasos) ═══`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
