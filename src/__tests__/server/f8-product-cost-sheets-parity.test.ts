/**
 * f8-product-cost-sheets-parity.test.ts — PARIDAD DE CONTRATO HTTP
 * (ADNEGOCIO-ARCH-F8-AUTONOMOUS-COMPLETION-001, F8 lote 3 — fichas de costo)
 * ============================================================================
 * Demuestra que la puerta `src/server/product-cost-sheets` reproduce
 * EXACTAMENTE las respuestas HTTP (status + cuerpo + cabecera de rate limit)
 * de las rutas ORIGINALES de la familia:
 *   GET/POST/PATCH /api/product-cost-sheets · POST /api/product-cost-sheets/invalidate
 * para todo comportamiento que NO cambia a propósito.
 *
 * Método (mismo que F7 / lotes 1-2 de F8):
 *  1. CAPTURA: con F8_CAPTURE=1 F8_TARGET=old se ejecutan las rutas ORIGINALES
 *     (extraídas del commit 4c3915f4f — main tras fusionar #1918 — a
 *     src/__f8_old__/pcs/, SOLO en local: no se versionan) contra un harness
 *     determinista (BD en memoria con visibilidad tipo RLS por cliente, reloj
 *     fijo) y se escribe el fixture dorado `fixtures/f8-product-cost-sheets-golden.json`.
 *  2. VERIFICACIÓN (por defecto): se ejecutan las rutas NUEVAS con el MISMO
 *     harness y cada respuesta debe serializarse idéntica a la capturada.
 *
 * Lo que cambia A PROPÓSITO (producto/FC de otra tienda → 404 en lugar de
 * leerlo con service_role y responder 403; POST con producto de otra tienda
 * → 404 en lugar de crear y enlazar) NO está en el fixture dorado: lo cubre
 * f8-product-cost-sheets-security.test.ts con aserciones directas.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const NOW = '2026-12-29T10:00:00.000Z';
const TARGET = process.env.F8_TARGET === 'old' ? 'old' : 'new';
const CAPTURE = process.env.F8_CAPTURE === '1';
const GOLDEN = path.join(process.cwd(), 'src', '__tests__', 'server', 'fixtures', 'f8-product-cost-sheets-golden.json');
const OLD_DIR = path.join(process.cwd(), 'src', '__f8_old__', 'pcs');

// ── Identidades ───────────────────────────────────────────────────────────────
const A = '11111111-1111-4111-8111-000000000001';
const B = '22222222-2222-4222-8222-000000000002';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const T2 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const U = {
  admin: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1',
  manager: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a2',
  encargado: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a3',
  costo: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a4',
  clerk: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a5',
  outsider: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a6',
  dual: 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a7',
};
const mem = (store_id: string, role: string) => ({ store_id, role, status: 'active' });
const sess = (id: string, role: string, memberships: any[]) => ({ user: { id, role, memberships } });
const SESSIONS: Record<string, any> = {
  admin: sess(U.admin, 'admin', []),
  manager: sess(U.manager, 'manager', [mem(A, 'manager')]),
  encargado: sess(U.encargado, 'encargado', [mem(A, 'encargado')]),
  costo: sess(U.costo, 'vendedor', [mem(A, 'costo')]),
  clerk: sess(U.clerk, 'vendedor', [mem(A, 'vendedor')]),
  outsider: sess(U.outsider, 'manager', [mem(B, 'manager')]),
  dual: sess(U.dual, 'manager', [mem(A, 'manager'), mem(B, 'manager')]),
};
let activeSession: any = SESSIONS.manager;
let RATE: { allowed: boolean; remaining: number } = { allowed: true, remaining: 42 };
let ORIGIN_OK = true;

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => (req: any) => fn(req, activeSession),
  withRole: (_r: any, fn: any) => (req: any) => fn(req, activeSession),
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => ORIGIN_OK }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ ...RATE }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} } }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => makeClient('admin') }));
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClient: async () => makeClient('admin'),
  getSupabaseAdminClient: async () => makeClient('admin'),
  getSupabaseAdminSafe: async () => makeClient('admin'),
}));
vi.mock('@/lib/supabase-session', () => ({ getSupabaseForSession: () => makeClient('session') }));

// ── Harness: BD en memoria con visibilidad tipo RLS ────────────────────────────
type Row = Record<string, any>;
let DB: Record<string, Row[]>;
let FAIL: { table: string; op: string; message: string } | null;
let seq = 0;
const adminCalls: Array<{ op: string; table: string; keys: string[] }> = [];

function baseDB(): Record<string, Row[]> {
  const sheet = (id: string, product_id: string, store_id: string, sync: string, deleted: string | null = null) => ({
    id, product_id, store_id, template_id: 'costpro-reinicio', modalidad: 'produccion',
    calculated_data: { items: [{ nombre: 'Harina', costo: 10 }] }, cost_price: 12.5,
    cost_price_updated_at: '2026-11-01T08:00:00.000Z', sync_status: sync,
    created_at: '2026-10-01T08:00:00.000Z', updated_at: '2026-11-02T08:00:00.000Z', deleted_at: deleted,
  });
  return {
    profiles: Object.values(U).map((id) => ({ id, role: id === U.admin ? 'admin' : 'vendedor', tenant_id: T1, active_store_id: A })),
    user_store_memberships: Object.values(SESSIONS).flatMap((s: any) =>
      s.user.memberships.map((m: any) => ({ user_id: s.user.id, ...m }))),
    products: [
      { id: 'd0000000-0000-4000-8000-0000000000a1', name: 'Pan', store_id: A, tenant_id: T1, cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1', fc_auto_enabled: false, cost_price: 12.5, price: 20 },
      { id: 'd0000000-0000-4000-8000-0000000000a2', name: 'Pizza', store_id: A, tenant_id: T1, cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a2', fc_auto_enabled: false, cost_price: 30, price: 50 },
      { id: 'd0000000-0000-4000-8000-0000000000a3', name: 'Galleta', store_id: A, tenant_id: T1, cost_sheet_id: null, fc_auto_enabled: false, cost_price: 5, price: 9 },
      { id: 'd0000000-0000-4000-8000-0000000000a4', name: 'Legacy', store_id: A, tenant_id: null, cost_sheet_id: null, fc_auto_enabled: false, cost_price: 1, price: 2 },
      { id: 'd0000000-0000-4000-8000-0000000000a5', name: 'Huérfano', store_id: null, tenant_id: null, cost_sheet_id: null, fc_auto_enabled: false, cost_price: 1, price: 2 },
      { id: 'd0000000-0000-4000-8000-0000000000b1', name: 'Torta B', store_id: B, tenant_id: T1, cost_sheet_id: 'e0000000-0000-4000-8000-0000000000b1', fc_auto_enabled: false, cost_price: 40, price: 70 },
    ],
    product_cost_sheets: [
      sheet('e0000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-0000000000a1', A, 'synced'),
      sheet('e0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-0000000000a2', A, 'synced', '2026-11-20T08:00:00.000Z'),
      sheet('e0000000-0000-4000-8000-0000000000b1', 'd0000000-0000-4000-8000-0000000000b1', B, 'synced'),
    ],
    store_cost_templates: [
      { id: 'tplA', store_id: A, template_id: 'costpro-reinicio', template_data: { secciones: ['insumos'] }, modalidad: 'produccion', pdf_format: 'A4', is_active: true, created_at: '2026-10-01T08:00:00.000Z', updated_at: '2026-10-01T08:00:00.000Z' },
    ],
  };
}
// RLS se evalúa contra la BD (membresías/perfil), igual que is_global_admin()/has_store_role().
const isAdmin = (s: any) => ['admin', 'superadmin'].includes(profile(s)?.role);
const isMember = (s: any, sid: any) => Boolean(DB.user_store_memberships.some(
  (m: any) => m.user_id === s.user.id && m.store_id === sid && m.status === 'active'));
const hasRole = (s: any, sid: any) => Boolean(DB.user_store_memberships.some(
  (m: any) => m.user_id === s.user.id && m.store_id === sid && m.status === 'active' && ['admin', 'manager', 'encargado', 'costo'].includes(m.role),
));
const profile = (s: any) => DB.profiles.find((p) => p.id === s.user.id);

/** Espejo de las políticas SELECT vigentes (ver catálogo E2E en contracts.ts). */
function sessionReadable(table: string, r: Row, s: any): boolean {
  if (isAdmin(s)) return true;
  if (table === 'products') return isMember(s, r.store_id);
  if (table === 'product_cost_sheets' || table === 'store_cost_templates') return isMember(s, r.store_id);
  return true;
}
/** Espejo de las políticas UPDATE vigentes. */
function sessionUpdatable(table: string, r: Row, s: any): boolean {
  if (table === 'product_cost_sheets') return isAdmin(s) || hasRole(s, r.store_id);
  if (table === 'products') return r.tenant_id === profile(s)?.tenant_id && (isAdmin(s) || isMember(s, r.store_id));
  return true;
}
/** Espejo de las políticas INSERT vigentes (pcs_insert_auth OR pcs_insert_roles). */
function sessionInsertable(table: string, v: Row, s: any): boolean {
  if (table === 'product_cost_sheets') {
    return isAdmin(s) || hasRole(s, v.store_id) || profile(s)?.active_store_id === v.store_id || profile(s)?.role === 'admin';
  }
  return true;
}

function makeClient(kind: 'admin' | 'session') {
  const s = activeSession;
  return {
    from(table: string) {
      const filters: Array<[string, string, any]> = [];
      let order: [string, boolean] | null = null;
      let cols: string[] | null = null;
      let pending: { op: 'insert' | 'update'; vals: any } | null = null;
      let lastWritten: any = null;
      let lastError: any = null;
      const matches = (r: Row) => filters.every(([c, o, v]) => {
        if (o === 'eq') return r[c] === v;
        if (o === 'neq') return r[c] !== v;
        if (o === 'is') return v === null ? r[c] == null : r[c] != null;
        return true;
      });
      const visible = (r: Row) => kind === 'admin' || sessionReadable(table, r, s);
      const rows = () => DB[table].filter((r) => visible(r) && matches(r));
      const project = (r: Row) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r });
      const run = () => {
        if (!pending) return;
        if (FAIL && FAIL.table === table && FAIL.op === pending.op) {
          lastError = { code: 'XX000', message: FAIL.message };
          return;
        }
        if (pending.op === 'insert') {
          if (kind === 'session' && !sessionInsertable(table, pending.vals, s)) {
            lastError = { code: '42501', message: 'new row violates row-level security policy' };
            return;
          }
          // Índice único parcial real: idx_product_cost_sheets_unique_active (product_id) WHERE deleted_at IS NULL
          if (table === 'product_cost_sheets' && DB[table].some((r: Row) => r.product_id === pending!.vals.product_id && r.deleted_at == null)) {
            lastError = { code: '23505', message: 'duplicate key value violates unique constraint "idx_product_cost_sheets_unique_active"' };
            return;
          }
          const row = {
            id: `e0000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, created_at: NOW, updated_at: NOW, cost_price_updated_at: NOW, ...pending.vals,
          };
          DB[table].push(row);
          lastWritten = [row];
          return;
        }
        const targets = DB[table].filter((r) => visible(r) && matches(r) && (kind === 'admin' || sessionUpdatable(table, r, s)));
        if (pending.op === 'update') {
          if (kind === 'admin') adminCalls.push({ op: 'update', table, keys: Object.keys(pending!.vals) });
          lastWritten = targets.map((r) => {
            Object.assign(r, pending!.vals);
            if (table === 'product_cost_sheets') r.updated_at = NOW; // trigger update_updated_at_column()
            return { ...r };
          });
        }
      };
      const result = () => {
        if (pending) run(); else if (FAIL && FAIL.table === table && FAIL.op === 'read') lastError = { code: 'XX000', message: FAIL.message };
        return lastError ? { data: null, error: lastError } : { data: lastWritten ?? rows().map(project), error: null };
      };
      const chain: any = {
        select(c?: string) { if (c) cols = c.split(',').map((x) => x.trim()); return chain; },
        eq(c: string, v: any) { filters.push([c, 'eq', v]); return chain; },
        neq(c: string, v: any) { filters.push([c, 'neq', v]); return chain; },
        is(c: string, v: any) { filters.push([c, 'is', v]); return chain; },
        order(c: string, o: any) { order = [c, Boolean(o?.ascending)]; return chain; },
        insert(vals: any) { pending = { op: 'insert', vals: Array.isArray(vals) ? vals[0] : vals }; return chain; },
        update(vals: any) { pending = { op: 'update', vals }; return chain; },
        async then(res: any) { const out = result(); if (order && out.data) out.data.sort((x: Row, y: Row) => (order![1] ? 1 : -1) * String(x[order![0]]).localeCompare(String(y[order![0]]))); return res(out); },
        async single() {
          const out = await chain.then((x: any) => x);
          if (out.error) return out;
          if (!out.data || out.data.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
          return { data: out.data[0], error: null };
        },
        async maybeSingle() {
          const out = await chain.then((x: any) => x);
          if (out.error) return out;
          if (!out.data || out.data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' } };
          return { data: out.data?.[0] ?? null, error: null };
        },
      };
      return chain;
    },
  };
}

// ── Carga de rutas (antiguas o nuevas) ────────────────────────────────────────
let GET: any, POST: any, PATCH: any, INVALIDATE: any;
const oldAvailable = fs.existsSync(path.join(OLD_DIR, 'route.ts')) && fs.existsSync(path.join(OLD_DIR, 'invalidate-route.ts'));
beforeAll(async () => {
  if (TARGET === 'old') {
    if (!oldAvailable) throw new Error(`F8_TARGET=old pero faltan rutas antiguas en ${OLD_DIR}`);
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://e2e.local';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    const main = await import(/* @vite-ignore */ path.join(OLD_DIR, 'route.ts'));
    const inv = await import(/* @vite-ignore */ path.join(OLD_DIR, 'invalidate-route.ts'));
    GET = main.GET; POST = main.POST; PATCH = main.PATCH; INVALIDATE = inv.POST;
  } else {
    const main = await import('@/app/api/product-cost-sheets/route');
    const inv = await import('@/app/api/product-cost-sheets/invalidate/route');
    GET = main.GET; POST = main.POST; PATCH = main.PATCH; INVALIDATE = inv.POST;
  }
});
function reset() {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  DB = baseDB(); FAIL = null; seq = 0; RATE = { allowed: true, remaining: 42 }; ORIGIN_OK = true; adminCalls.length = 0;
}
beforeEach(reset);
afterAll(() => vi.useRealTimers());

const req = (query: string, body?: unknown) => ({
  url: `http://localhost:3000/api/product-cost-sheets${query}`,
  nextUrl: new URL(`http://localhost:3000/api/product-cost-sheets${query}`),
  headers: new Headers(),
  json: async () => { if (body === '__invalid__') throw new SyntaxError('Unexpected token'); return body; },
});
async function call(h: any, r: any) {
  const res = await h(r, activeSession);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), rl: res.headers.get('X-RateLimit-Remaining') };
}

// ── Escenarios de paridad (comportamiento que NO cambia) ──────────────────────
type Sc = { name: string; as: keyof typeof U; h: () => any; q: string; body?: unknown; fail?: typeof FAIL; rate?: boolean };
const SCENARIOS: Sc[] = [
  // GET list-by-store
  { name: 'GET list · manager A', as: 'manager', h: () => GET, q: `?store_id=${A}` },
  { name: 'GET list · clerk A (membresía activa, solo lectura)', as: 'clerk', h: () => GET, q: `?store_id=${A}` },
  { name: 'GET list · admin global', as: 'admin', h: () => GET, q: `?store_id=${B}` },
  { name: 'GET list · sin store_id (cae en modo producto) → 400', as: 'manager', h: () => GET, q: '' },
  { name: 'GET list · store_id inválido → 400', as: 'manager', h: () => GET, q: '?store_id=abc' },
  { name: 'GET list · sin acceso → 403', as: 'outsider', h: () => GET, q: `?store_id=${A}` },
  { name: 'GET list · error BD → 500', as: 'manager', h: () => GET, q: `?store_id=${A}`, fail: { table: 'product_cost_sheets', op: 'read', message: 'boom' } },
  { name: 'GET list · rate limit → 429', as: 'manager', h: () => GET, q: `?store_id=${A}`, rate: true },
  // GET producto
  { name: 'GET producto · FC vigente', as: 'manager', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000a1' },
  { name: 'GET producto · FC vigente con store_id explícito', as: 'manager', h: () => GET, q: `?product_id=d0000000-0000-4000-8000-0000000000a1&store_id=${A}` },
  { name: 'GET producto · FC borrada (csA2) → plantilla pendiente', as: 'manager', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000a2' },
  { name: 'GET producto · sin FC, hay plantilla → pendiente', as: 'encargado', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000a3' },
  { name: 'GET producto · clerk A', as: 'clerk', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000a1' },
  { name: 'GET producto · admin global', as: 'admin', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000b1' },
  { name: 'GET producto · inexistente → 404', as: 'manager', h: () => GET, q: '?product_id=nope' },
  { name: 'GET producto · sin product_id → 400', as: 'manager', h: () => GET, q: '' },
  { name: 'GET producto · product_id inválido → 400', as: 'manager', h: () => GET, q: '?product_id=abc' },
  { name: 'GET producto · sin tienda y sin store_id → 400', as: 'admin', h: () => GET, q: '?product_id=d0000000-0000-4000-8000-0000000000a5' },
  { name: 'GET producto · store_id ajeno explícito → 403', as: 'manager', h: () => GET, q: `?product_id=d0000000-0000-4000-8000-0000000000a1&store_id=${B}` },
  // POST
  { name: 'POST · inserta FC nueva', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 'costpro-reinicio', modalidad: 'produccion', calculated_data: { a: 1 }, cost_price: 5.5 } },
  { name: 'POST · actualiza FC existente (cost_price_updated_at intacta)', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a1', store_id: A, template_id: 'costpro-reinicio', modalidad: 'comercializacion', calculated_data: { a: 2 }, cost_price: 13 } },
  { name: 'POST · encargado', as: 'encargado', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · rol costo', as: 'costo', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · admin global', as: 'admin', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000b1', store_id: B, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · clerk → 403', as: 'clerk', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · sin acceso a la tienda → 403', as: 'outsider', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · modalidad inválida → 400', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'otra', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · cost_price negativo → 400', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: -1 } },
  { name: 'POST · falta template_id → 400', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · JSON inválido → 500 (histórico)', as: 'manager', h: () => POST, q: '', body: '__invalid__' },
  { name: 'POST · origen inválido → 403', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 } },
  { name: 'POST · error update BD → 500', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a1', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 }, fail: { table: 'product_cost_sheets', op: 'update', message: 'upd-boom' } },
  { name: 'POST · error insert BD → 500', as: 'manager', h: () => POST, q: '', body: { product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, template_id: 't', modalidad: 'servicios', calculated_data: {}, cost_price: 1 }, fail: { table: 'product_cost_sheets', op: 'insert', message: 'ins-boom' } },
  { name: 'POST · rate limit → 429', as: 'manager', h: () => POST, q: '', body: {}, rate: true },
  // PATCH
  { name: 'PATCH · desconecta FC', as: 'manager', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' } },
  { name: 'PATCH · idempotente (ya borrada)', as: 'manager', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a2' } },
  { name: 'PATCH · encargado', as: 'encargado', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' } },
  { name: 'PATCH · admin global en tienda B', as: 'admin', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000b1' } },
  { name: 'PATCH · inexistente → 404', as: 'manager', h: () => PATCH, q: '', body: { cost_sheet_id: 'ffff0000-0000-4000-8000-000000000000' } },
  { name: 'PATCH · clerk → 403', as: 'clerk', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' } },
  { name: 'PATCH · body inválido → 400', as: 'manager', h: () => PATCH, q: '', body: { cost_sheet_id: 'no-uuid' } },
  { name: 'PATCH · JSON inválido → 500 (histórico)', as: 'manager', h: () => PATCH, q: '', body: '__invalid__' },
  { name: 'PATCH · error BD → 500', as: 'manager', h: () => PATCH, q: '', body: { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' }, fail: { table: 'product_cost_sheets', op: 'update', message: 'sd-boom' } },
  { name: 'PATCH · rate limit → 429', as: 'manager', h: () => PATCH, q: '', body: {}, rate: true },
  // invalidate
  { name: 'invalidate · manager A', as: 'manager', h: () => INVALIDATE, q: '', body: { storeId: A } },
  { name: 'invalidate · admin global B', as: 'admin', h: () => INVALIDATE, q: '', body: { storeId: B } },
  { name: 'invalidate · clerk → 403', as: 'clerk', h: () => INVALIDATE, q: '', body: { storeId: A } },
  { name: 'invalidate · tienda ajena → 403', as: 'outsider', h: () => INVALIDATE, q: '', body: { storeId: A } },
  { name: 'invalidate · storeId inválido → 400', as: 'manager', h: () => INVALIDATE, q: '', body: { storeId: 'x' } },
  { name: 'invalidate · error BD → 500', as: 'manager', h: () => INVALIDATE, q: '', body: { storeId: A }, fail: { table: 'product_cost_sheets', op: 'update', message: 'inv-boom' } },
];

async function run(s: Sc) {
  reset(); // cada escenario parte de un estado limpio (también dentro de la captura)
  activeSession = SESSIONS[s.as];
  if (s.fail) FAIL = s.fail;
  if (s.rate) RATE = { allowed: false, remaining: 0 };
  if (s.name.includes('origen inválido')) ORIGIN_OK = false;
  return call(s.h(), req(s.q, s.body));
}

describe(`F8 lote 3 — paridad fichas de costo (target=${TARGET})`, () => {
  it('tiene rutas antiguas disponibles cuando se captura', () => {
    if (TARGET === 'old') expect(oldAvailable).toBe(true);
  });

  if (TARGET === 'old' && !oldAvailable) return;

  if (CAPTURE) {
    it('captura el fixture dorado desde las rutas ORIGINALES', async () => {
      const golden: Record<string, unknown> = {};
      for (const s of SCENARIOS) golden[s.name] = await run(s);
      fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
      fs.writeFileSync(GOLDEN, JSON.stringify(golden, null, 2) + '\n');
      expect(Object.keys(golden).length).toBe(SCENARIOS.length);
    });
  } else {
    it('existe el fixture dorado', () => { expect(fs.existsSync(GOLDEN)).toBe(true); });
    const golden = fs.existsSync(GOLDEN) ? JSON.parse(fs.readFileSync(GOLDEN, 'utf8')) : {};
    for (const s of SCENARIOS) {
      it(s.name, async () => {
        const actual = await run(s);
        const expected = golden[s.name];
        expect(expected, `falta "${s.name}" en el fixture dorado`).toBeDefined();
        expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
      });
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Seguridad y aislamiento (solo target=new): divergencias INTENCIONALES,
// brecha cross-tienda cerrada, excepción admin acotada y RLS como barrera.
// ─────────────────────────────────────────────────────────────────────────────
const saveBody = (product_id: string, store_id: string) => ({ product_id, store_id, template_id: 't', modalidad: 'produccion', calculated_data: { a: 1 }, cost_price: 2 });
const sheetCount = () => DB.product_cost_sheets.length;
const product = (id: string) => DB.products.find((p) => p.id === id);
const sheet = (id: string) => DB.product_cost_sheets.find((c) => c.id === id);
type AdminCall = { op: string; table: string; keys: string[] };
const isLink = (c: AdminCall) => c.op === 'update' && c.table === 'products' && [...c.keys].sort().join() === 'cost_sheet_id';
const isOrphanRepair = (c: AdminCall) => c.op === 'update' && c.table === 'product_cost_sheets' && c.keys.join() === 'deleted_at';
const ONLY_LINK = (calls: AdminCall[]) => {
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) expect(isLink(c)).toBe(true);
};

if (TARGET !== 'old') {
  describe('F8 lote 3 — seguridad y aislamiento de la puerta de fichas de costo', () => {
    it('POST · producto de OTRA tienda con store_id propio → 404, nada escrito (brecha F8 cerrada)', async () => {
      reset(); activeSession = SESSIONS.manager;
      const before = sheetCount();
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000b1', A)));
      expect(r.status).toBe(404);
      expect(r.body.key).toBe('apiErrors.productNotFound');
      expect(sheetCount()).toBe(before);
      expect(product('d0000000-0000-4000-8000-0000000000b1')?.cost_sheet_id).toBe('e0000000-0000-4000-8000-0000000000b1'); // intacto
      expect(adminCalls).toEqual([]); // ni siquiera se llegó a enlazar
    });

    it('POST · producto sin tienda asignada → 404', async () => {
      reset(); activeSession = SESSIONS.admin;
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a5', A)));
      expect(r.status).toBe(404);
      expect(sheetCount()).toBe(3);
    });

    it('POST · usuario con rol en ambas tiendas no puede guardar una FC de A para un producto de B', async () => {
      reset(); activeSession = SESSIONS.dual;
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000b1', A)));
      expect(r.status).toBe(404);
      expect(sheetCount()).toBe(3);
      expect(product('d0000000-0000-4000-8000-0000000000b1')?.cost_sheet_id).toBe('e0000000-0000-4000-8000-0000000000b1');
    });

    it('GET producto · producto de otra tienda con store_id propio → 404 (antes devolvía la FC ajena leída con service_role)', async () => {
      reset(); activeSession = SESSIONS.manager;
      const r = await call(GET, req(`?product_id=d0000000-0000-4000-8000-0000000000b1&store_id=${A}`));
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: 'Producto no encontrado', key: 'apiErrors.productNotFound' });
    });

    it('PATCH · FC de otra tienda → 404 y la FC sigue activa', async () => {
      reset(); activeSession = SESSIONS.manager;
      const r = await call(PATCH, req('', { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000b1' }));
      expect(r.status).toBe(404);
      expect(sheet('e0000000-0000-4000-8000-0000000000b1')?.deleted_at).toBeNull();
      expect(adminCalls).toEqual([]);
    });

    it('excepción admin acotada · el enlace FK se aplica también a productos con tenant_id NULL', async () => {
      reset(); activeSession = SESSIONS.manager;
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a4', A)));
      expect(r.status).toBe(201);
      expect(product('d0000000-0000-4000-8000-0000000000a4')?.cost_sheet_id).toBe(r.body.data.id);
      ONLY_LINK(adminCalls);
    });

    it('excepción admin acotada · el desenlace limpia cost_sheet_id en productos de cualquier tenant', async () => {
      reset(); activeSession = SESSIONS.manager;
      const saved = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a4', A)));
      adminCalls.length = 0;
      const r = await call(PATCH, req('', { cost_sheet_id: saved.body.data.id }));
      expect(r.status).toBe(200);
      expect(product('d0000000-0000-4000-8000-0000000000a4')?.cost_sheet_id).toBeNull();
      ONLY_LINK(adminCalls);
    });

    it('RLS como barrera · membresía revocada en BD (sesión desactualizada): POST → 404 y nada persistido', async () => {
      reset(); activeSession = SESSIONS.manager;
      DB.user_store_memberships = DB.user_store_memberships.filter((m: any) => m.user_id !== U.manager);
      const before = sheetCount();
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      expect(r.status).toBe(404);
      expect(r.body.key).toBe('apiErrors.productNotFound');
      expect(sheetCount()).toBe(before);
      expect(adminCalls).toEqual([]);
    });

    it('RLS como barrera · invalidate con membresía revocada → 0 filas afectadas (fail-closed)', async () => {
      reset(); activeSession = SESSIONS.manager;
      DB.user_store_memberships = DB.user_store_memberships.filter((m: any) => m.user_id !== U.manager);
      const r = await call(INVALIDATE, req('', { storeId: A }));
      expect(r.status).toBe(200);
      expect(r.body.affected).toBe(0);
      expect(sheet('e0000000-0000-4000-8000-0000000000a1')?.sync_status).toBe('synced');
    });

    it('RLS como barrera · PATCH con membresía revocada: la FC no es visible → 404', async () => {
      reset(); activeSession = SESSIONS.manager;
      DB.user_store_memberships = DB.user_store_memberships.filter((m: any) => m.user_id !== U.manager);
      const r = await call(PATCH, req('', { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' }));
      expect(r.status).toBe(404);
      expect(sheet('e0000000-0000-4000-8000-0000000000a1')?.deleted_at).toBeNull();
    });

    it('desconexión con membresía degradada en BD (sesión desactualizada) → RLS no aplica el UPDATE → 403 y SIN desenlace admin (Codex #1919)', async () => {
      reset(); activeSession = SESSIONS.encargado;                        // la sesión claims encargado…
      DB.user_store_memberships = DB.user_store_memberships.map((m: any) => (m.user_id === U.encargado ? { ...m, role: 'clerk' } : m)); // …pero la BD dice clerk
      const r = await call(PATCH, req('', { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' }));
      expect(r.status).toBe(403);
      expect(sheet('e0000000-0000-4000-8000-0000000000a1')?.deleted_at).toBeNull(); // la FC sigue activa
      expect(product('d0000000-0000-4000-8000-0000000000a1')?.cost_sheet_id).toBe('e0000000-0000-4000-8000-0000000000a1'); // y enlazada
      expect(adminCalls).toEqual([]);
    });

    it('roles de solo lectura (clerk) · ninguna escritura prospera', async () => {
      reset(); activeSession = SESSIONS.clerk;
      const before = JSON.stringify(DB.product_cost_sheets);
      expect((await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)))).status).toBe(403);
      expect((await call(PATCH, req('', { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000a1' }))).status).toBe(403);
      expect((await call(INVALIDATE, req('', { storeId: A }))).status).toBe(403);
      expect(JSON.stringify(DB.product_cost_sheets)).toBe(before);
      expect(adminCalls).toEqual([]);
    });

    it('tras un lote mixto de operaciones, el cliente admin solo escribió products.cost_sheet_id', async () => {
      reset(); activeSession = SESSIONS.manager;
      await call(GET, req(`?store_id=${A}`));
      await call(GET, req('?product_id=d0000000-0000-4000-8000-0000000000a1'));
      const created = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      await call(PATCH, req('', { cost_sheet_id: created.body.data.id }));
      await call(INVALIDATE, req('', { storeId: A }));
      reset(); activeSession = SESSIONS.admin;
      await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000b1', B)));
      await call(PATCH, req('', { cost_sheet_id: 'e0000000-0000-4000-8000-0000000000b1' }));
      ONLY_LINK(adminCalls);
    });

    it('estático · ni los adaptadores ni la puerta conservan service_role artesanal', () => {
      const files = [
        'src/app/api/product-cost-sheets/route.ts',
        'src/app/api/product-cost-sheets/invalidate/route.ts',
        'src/server/product-cost-sheets/contracts.ts',
        'src/server/product-cost-sheets/http.ts',
      ];
      for (const f of files) {
        const src = fs.readFileSync(path.join(process.cwd(), f), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        expect(src, f).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
        expect(src, f).not.toMatch(/createClient\s*\(/);
        expect(src, f).not.toMatch(/supabase-admin/);
      }
      const svc = fs.readFileSync(path.join(process.cwd(), 'src/server/product-cost-sheets/service.ts'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
      expect(svc).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY|createClient\s*\(/);
      // La fábrica admin solo aparece en el helper del enlace FK (una definición).
      expect(svc.match(/getSupabaseAdminClient\(/g)?.length).toBe(1);
      expect(svc).toMatch(/admin\.from\('products'\)\.update\(\{ cost_sheet_id: csData\.id \}\)/);
      expect(svc).toMatch(/admin\.from\('products'\)\.update\(\{ cost_sheet_id: null \}\)/);
      // Enlace FK en guardar/desconectar (2) + lectura y retirada de la FC huérfana (2) — hallazgo Codex #1919.
      expect(svc.match(/admin\s*\.from\(/g)?.length).toBe(4);
    });

    it('reparación (Codex #1919) · FC activa del producto registrada en OTRA tienda se retira y el producto vuelve a ser editable', async () => {
      reset(); activeSession = SESSIONS.manager;
      const orphanId = 'e0000000-0000-4000-8000-0000000000b9';
      // FC huérfana: producto de A registrada bajo la tienda B (la fixture `sheet` vive dentro de baseDB).
      const anySheet = DB.product_cost_sheets[0];
      DB.product_cost_sheets.push({ ...anySheet, id: orphanId, product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: B, deleted_at: null });
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      expect(r.status).toBe(201);
      expect(r.body.data.id).not.toBe(orphanId);
      const orphan = sheet(orphanId)!;
      expect(orphan.deleted_at).toBe(NOW);                 // retirada lógicamente
      expect(DB.product_cost_sheets.find((c) => c.id === r.body.data.id)?.store_id).toBe(A);
      expect(product('d0000000-0000-4000-8000-0000000000a3')?.cost_sheet_id).toBe(r.body.data.id);
      // Solo se usó el cliente admin para: leer la huérfana, marcar deleted_at y enlazar el producto.
      const writes = adminCalls;
      expect(writes.filter(isOrphanRepair).length).toBe(1);
      expect(writes.filter(isLink).length).toBe(1);
      expect(writes.length).toBe(2);
    });

    it('reparación (Codex #1919) · si la lectura de sesión falla NO se retira nada con admin (comportamiento histórico)', async () => {
      reset(); activeSession = SESSIONS.manager;
      const orphanId = 'e0000000-0000-4000-8000-0000000000b9';
      DB.product_cost_sheets.push({ ...DB.product_cost_sheets[0], id: orphanId, product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: B, deleted_at: null });
      FAIL = { table: 'product_cost_sheets', op: 'read', message: 'read-boom' }; // la consulta de sesión (sin escritura pendiente) falla
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      expect(r.status).toBe(500); // insert → índice único parcial (histórico)
      expect(sheet(orphanId)?.deleted_at).toBeNull(); // la huérfana NO se tocó
      expect(adminCalls.filter(isOrphanRepair)).toHaveLength(0);
      expect(adminCalls.filter(isLink)).toHaveLength(0);
    });

    it('reparación (Codex #1919) · una FC activa en la MISMA tienda nunca se retira con admin', async () => {
      reset(); activeSession = SESSIONS.manager;
      await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));   // crea la FC en A
      reset(); activeSession = SESSIONS.manager;
      DB.product_cost_sheets.push({ ...DB.product_cost_sheets[0], id: 'e0000000-0000-4000-8000-0000000000c9', product_id: 'd0000000-0000-4000-8000-0000000000a3', store_id: A, deleted_at: null });
      const r = await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      expect(r.status).toBe(201); // actualiza la visible; no hay escritura admin sobre product_cost_sheets
      expect(adminCalls.filter(isOrphanRepair)).toHaveLength(0);
    });

    it('sin FC huérfana no hay escritura admin sobre product_cost_sheets', async () => {
      reset(); activeSession = SESSIONS.manager;
      await call(POST, req('', saveBody('d0000000-0000-4000-8000-0000000000a3', A)));
      expect(adminCalls.filter(isOrphanRepair)).toHaveLength(0);
    });
  });
}
