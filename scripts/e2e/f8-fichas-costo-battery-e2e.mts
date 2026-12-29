/**
 * f8-fichas-costo-battery-e2e.mts — Batería E2E a nivel de API de la puerta
 * `src/server/product-cost-sheets` (ADNEGOCIO-ARCH-F8-AUTONOMOUS-COMPLETION-001, lote 3).
 *
 * Ejercita las rutas migradas contra el servidor REAL con RLS REAL de la BD
 * aislada CostproE2E (nunca producción: fail-closed en provisionRunEnv), sin
 * navegador (no compila la vista principal). Usa el ciclo de vida estándar de
 * las E2E (provisionRunEnv → teardownRunEnv → net delta 0).
 *
 *   bun scripts/e2e/f8-fichas-costo-battery-e2e.mts
 * Requiere: servidor con .env de E2E en :3000 y E2E_TARGET_KIND=project.
 */
import { provisionRunEnv, teardownRunEnv, signInRunUser, generateRunId } from '../../e2e/fixtures/run-env';

process.env.E2E_ISOLATION = '1';
process.env.E2E_RUN_ID = process.env.E2E_RUN_ID || generateRunId();

const BASE = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
let pass = 0; let fail = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; results.push(`  ✓ ${name}`); } else { fail++; results.push(`  ✗ ${name} ${detail}`); }
}

async function api(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: BASE };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: any = null; try { json = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, json, rl: res.headers.get('x-ratelimit-remaining') };
}

async function main() {
  const ctx = await provisionRunEnv();
  const A = ctx.pilotStoreA.id; const B = ctx.pilotStoreB.id;
  const enc = await signInRunUser(ctx.users.encargado.email, ctx.users.encargado.password);
  const caj = await signInRunUser(ctx.users.cajero.email, ctx.users.cajero.password);
  const adm = await signInRunUser(ctx.users.admin.email, ctx.users.admin.password);
  const svcHeaders = { apikey: process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.E2E_SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  const svc = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${process.env.E2E_SUPABASE_URL}/rest/v1/${path}`, { method, headers: svcHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
    return r.json();
  };
  // Las fixtures estándar solo dan membresía al cajero (clerk). El encargado del run
  // necesita membresía con rol 'encargado' en la tienda A para ejercer la escritura.
  await svc('user_store_memberships', 'POST', [{ user_id: ctx.users.encargado.id, store_id: A, role: 'encargado', status: 'active' }]);
  const product = async (id: string) => (await svc(`products?id=eq.${id}&select=id,store_id,cost_sheet_id,tenant_id`))[0];
  const sheet = async (id: string) => (await svc(`product_cost_sheets?id=eq.${id}&select=id,store_id,deleted_at,sync_status`))[0];

  console.log(`[battery] run ${ctx.runId} · tienda A=${A.slice(0, 8)} B=${B.slice(0, 8)} · productoA=${ctx.productA.slice(0, 8)} (${(await product(ctx.productA)).store_id === A ? 'en A' : '¿?'}) · productoB=${ctx.productB.slice(0, 8)} (${(await product(ctx.productB)).store_id === B ? 'en B' : '¿?'})`);

  // ── Sin sesión: fail-closed ──────────────────────────────────────────────
  const anon = await api(null, 'GET', `/api/product-cost-sheets?store_id=${A}`);
  check('sin token → 401', anon.status === 401, `(${anon.status})`);

  // ── Lectura ──────────────────────────────────────────────────────────────
  const listEnc = await api(enc.token, 'GET', `/api/product-cost-sheets?store_id=${A}`);
  check('encargado: GET listado por tienda → 200 + cabecera de rate limit', listEnc.status === 200 && Array.isArray(listEnc.json?.data) && listEnc.rl !== null, `(${listEnc.status})`);
  const listCaj = await api(caj.token, 'GET', `/api/product-cost-sheets?store_id=${A}`);
  check('cajero (membresía activa): GET listado → 200 (lectura permitida por RLS)', listCaj.status === 200, `(${listCaj.status})`);

  const save = (product_id: string, store_id: string) => ({ product_id, store_id, template_id: 'costpro-reinicio', modalidad: 'produccion', calculated_data: { lineas: [{ nombre: 'Insumo', costo: 10 }] }, cost_price: 10 });

  // ── Escritura: roles ─────────────────────────────────────────────────────
  const cajPost = await api(caj.token, 'POST', '/api/product-cost-sheets', save(ctx.productA, A));
  check('cajero: POST guardar → 403', cajPost.status === 403, `(${cajPost.status})`);
  const cajInv = await api(caj.token, 'POST', '/api/product-cost-sheets/invalidate', { storeId: A });
  check('cajero: POST invalidate → 403', cajInv.status === 403, `(${cajInv.status})`);

  // ── Guardado correcto + enlace FK ────────────────────────────────────────
  const okPost = await api(enc.token, 'POST', '/api/product-cost-sheets', save(ctx.productA, A));
  check('encargado: POST guardar → 201 con id/product_id/sync_status', okPost.status === 201 && okPost.json?.data?.id && okPost.json?.data?.product_id === ctx.productA && okPost.json?.data?.sync_status === 'synced', `(${okPost.status} ${JSON.stringify(okPost.json).slice(0, 120)})`);
  const sheetId: string = okPost.json?.data?.id;
  if (sheetId) {
    const pA = await product(ctx.productA); const sh = await sheet(sheetId);
    check('BD: la FC quedó en la tienda A y el producto enlazado (cost_sheet_id)', sh?.store_id === A && pA?.cost_sheet_id === sheetId, `(${JSON.stringify({ sh, pA }).slice(0, 160)})`);
  }
  const upd = await api(enc.token, 'POST', '/api/product-cost-sheets', save(ctx.productA, A));
  check('encargado: POST repetido actualiza la misma FC (misma id)', upd.status === 201 && upd.json?.data?.id === sheetId, `(${upd.status} ${upd.json?.data?.id})`);

  // ── Aislamiento de tiendas ───────────────────────────────────────────────
  const cross = await api(enc.token, 'POST', '/api/product-cost-sheets', save(ctx.productB, A));
  const pB = await product(ctx.productB);
  check('encargado de A: POST con producto de B y store_id=A → 404 y el producto B queda intacto', cross.status === 404 && !pB?.cost_sheet_id, `(${cross.status} cost_sheet_id=${pB?.cost_sheet_id})`);
  const invBad = await api(enc.token, 'POST', '/api/product-cost-sheets/invalidate', { storeId: 'no-uuid' });
  check('invalidate con storeId inválido → 400', invBad.status === 400, `(${invBad.status})`);

  // ── Invalidación ─────────────────────────────────────────────────────────
  const inv = await api(enc.token, 'POST', '/api/product-cost-sheets/invalidate', { storeId: A });
  check('encargado: POST invalidate → 200 { success, affected, storeId }', inv.status === 200 && inv.json?.success === true && typeof inv.json?.affected === 'number' && inv.json?.storeId === A, `(${inv.status} ${JSON.stringify(inv.json).slice(0, 100)})`);
  if (sheetId) check('BD: la FC de A pasó a sync_status=pending', (await sheet(sheetId))?.sync_status === 'pending');

  // ── Desconexión ──────────────────────────────────────────────────────────
  const cajPatch = await api(caj.token, 'PATCH', '/api/product-cost-sheets', { cost_sheet_id: sheetId });
  check('cajero: PATCH desconectar → 403', cajPatch.status === 403, `(${cajPatch.status})`);
  const del = await api(enc.token, 'PATCH', '/api/product-cost-sheets', { cost_sheet_id: sheetId });
  check('encargado: PATCH desconectar → 200 soft_deleted', del.status === 200 && del.json?.data?.soft_deleted === true, `(${del.status})`);
  const shDel = sheetId ? await sheet(sheetId) : null; const pA2 = await product(ctx.productA);
  check('BD: FC con deleted_at y producto desenlazado', Boolean(shDel?.deleted_at) && pA2?.cost_sheet_id === null, `(${JSON.stringify({ shDel, pA2 }).slice(0, 160)})`);
  const again = await api(enc.token, 'PATCH', '/api/product-cost-sheets', { cost_sheet_id: sheetId });
  check('PATCH repetido → idempotente 200', again.status === 200, `(${again.status})`);

  // ── Admin global ─────────────────────────────────────────────────────────
  const admPost = await api(adm.token, 'POST', '/api/product-cost-sheets', save(ctx.productB, B));
  check('admin global: POST en tienda B → 201', admPost.status === 201, `(${admPost.status} ${JSON.stringify(admPost.json).slice(0, 100)})`);
  const admDel = adm.token && admPost.json?.data?.id ? await api(adm.token, 'PATCH', '/api/product-cost-sheets', { cost_sheet_id: admPost.json.data.id }) : { status: 0 };
  check('admin global: PATCH en tienda B → 200', admDel.status === 200, `(${admDel.status})`);

  console.log(results.join('\n'));
  console.log(`[battery] resultado: ${pass} OK · ${fail} FALLOS`);
  await teardownRunEnv();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (e) => { console.error('[battery] ERROR', e); try { await teardownRunEnv(); } catch { /* ya limpio */ } process.exit(2); });
