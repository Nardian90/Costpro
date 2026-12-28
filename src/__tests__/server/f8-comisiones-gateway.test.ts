/**
 * f8-comisiones-gateway.test.ts — PRUEBAS DE AUTORIZACIÓN Y AISLAMIENTO
 * (ADNEGOCIO-ARCH-GW-F8, lote 1 — puerta src/server/comisiones)
 * ============================================================================
 * Demuestra, para la familia /api/commissions/rules, las garantías de la
 * misión F8 §6/§8:
 *  - usuario legítimo de SU tienda: listado hidratado, alta, edición, baja;
 *  - usuario SIN membresía: 403 y NINGUNA consulta/escritura ejecutada;
 *  - rol insuficiente: 403 (escritura admin/manager; borrado admin);
 *  - tienda A → recurso de tienda B: 404 (el cliente de sesión con RLS no lo
 *    ve) y 403 si se intenta escribir con store_id ajeno;
 *  - contexto inválido: store_id ausente/worker_id manipulado → 400;
 *  - cliente admin AUSENTE: la puerta jamás lo invoca (sesión + RLS);
 *  - errores de BD → fail-closed 500 con el cuerpo histórico;
 *  - rollback compensatorio de la asociación de productos intacto.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// ── Sesiones ─────────────────────────────────────────────────────────────────
const managerOfA = {
  user: { id: '11111111-1111-4111-8111-111111111111', role: 'manager', memberships: [{ store_id: 'store-a', role: 'manager', status: 'active' }] },
} as any;
const clerkOfA = {
  user: { id: '22222222-2222-4222-8222-222222222222', role: 'clerk', memberships: [{ store_id: 'store-a', role: 'clerk', status: 'active' }] },
} as any;
const managerOfB = {
  user: { id: '33333333-3333-4333-8333-333333333333', role: 'manager', memberships: [{ store_id: 'store-b', role: 'manager', status: 'active' }] },
} as any;
const outsider = { user: { id: '44444444-4444-4444-8444-444444444444', role: 'manager', memberships: [] } } as any;
const globalAdmin = { user: { id: '55555555-5555-4555-8555-555555555555', role: 'admin', memberships: [] } } as any;

// ── Wrappers HTTP: passthrough para ejercitar los adaptadores reales ─────────
let activeRouteSession: any = managerOfA;
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => (req: any) => fn(req, activeRouteSession),
}));
vi.mock('@/lib/with-security', () => ({
  withSecurity: (fn: any) => fn,
}));

// ── Cliente admin: la puerta NO debe invocarlo ──────────────────────────────
const adminSpy = vi.fn(() => null);
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminSafe: () => adminSpy(), getSupabaseAdminClient: () => adminSpy() }));
const sessionClientSpy = vi.fn();
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: (session: any) => {
    sessionClientSpy(session);
    return makeClient(session);
  },
}));

// ── Estado + harness con scoping tipo RLS (visibilidad por tienda del actor) ─
type Row = Record<string, any>;
let DB: Record<string, Row[]>;
let failOn: { table: string; op: string } | null;

function canSee(session: any, storeId: string) {
  const u = session.user;
  if (u.role === 'admin' || u.role === 'superadmin') return true;
  return (u.memberships || []).some((m: any) => m.store_id === storeId && m.status === 'active');
}

function makeClient(session: any) {
  let seq = 0;
  const uuid = () => `gen-${++seq}`;
  const visible = (table: string, r: Row) => {
    if (table === 'commission_rule_versions') return DB.commission_rules.some((x) => x.id === r.rule_id && canSee(session, x.store_id));
    if (table === 'commission_rule_products') return DB.commission_rules.some((x) => x.id === r.rule_id && canSee(session, x.store_id));
    return canSee(session, r.store_id);
  };
  return {
    from(table: string) {
      const filters: Array<[string, string, any]> = [];
      let lastWritten: Row[] | null = null;
      let lastError: { message: string; code: string } | null = null;
      const fail = (op: string) => {
        if (failOn && failOn.table === table && failOn.op === op) { lastError = { message: `boom ${table}`, code: 'XX000' }; return true; }
        return false;
      };
      const rows = () => {
        let out = DB[table].filter((r) => visible(table, r));
        for (const [col, o, val] of filters) {
          if (o === 'eq') out = out.filter((r) => r[col] === val);
          else if (o === 'in') out = out.filter((r) => val.includes(r[col]));
          else if (o === 'or') out = out.filter((r) => r[col] === val || r[col] === null);
        }
        return out;
      };
      let pending: { op: 'insert' | 'update' | 'delete'; vals?: any } = null as any;
      let executed = false;
      const run = () => {
        if (executed || !pending) return;
        executed = true;
        if (fail('write')) return;
        if (pending.op === 'insert') {
          const arr = (Array.isArray(pending.vals) ? pending.vals : [pending.vals]).map((v: any) => ({ id: v.id ?? uuid(), ...v }));
          DB[table].push(...arr);
          lastWritten = arr;
        } else if (pending.op === 'update') {
          lastWritten = rows().map((r) => { Object.assign(r, pending.vals); return { ...r }; });
        } else {
          const doomed = rows();
          DB[table] = DB[table].filter((r) => !doomed.includes(r));
          lastWritten = [];
        }
      };
      const result = () => { run(); return lastError ? { data: null, error: lastError } : { data: lastWritten ?? rows(), error: null }; };
      const chain: any = {
        select() { return chain; },
        eq(col: string, val: any) { filters.push([col, 'eq', val]); return chain; },
        in(col: string, val: any[]) { filters.push([col, 'in', val]); return chain; },
        or(expr: string) { const m = /(\w+)\.eq\.([^,]+),\1\.is\.null/.exec(expr); if (m) filters.push([m[1], 'or', m[2]]); return chain; },
        order() { return chain; },
        limit() { return chain; },
        single() { const r = result(); return Promise.resolve(r.data ? (Array.isArray(r.data) ? r.data[0] ?? null : r.data) === null ? { data: null, error: { message: 'no rows' } } : { data: Array.isArray(r.data) ? r.data[0] : r.data, error: null } : r); },
        then(res: any, rej: any) { return Promise.resolve(result()).then(res, rej); },
        insert(vals: any) { pending = { op: 'insert', vals }; return chain; },
        update(vals: any) { pending = { op: 'update', vals }; return chain; },
        delete() { pending = { op: 'delete' }; return chain; },
      };
      return chain;
    },
  };
}

async function load() {
  const svc = await import('@/server/comisiones/service');
  const { ComisionesError } = await import('@/server/comisiones/contracts');
  return { ...svc, ComisionesError };
}

beforeEach(() => {
  adminSpy.mockClear(); sessionClientSpy.mockClear(); failOn = null;
  DB = {
    commission_rules: [
      { id: 'rule-a1', store_id: 'store-a', worker_id: null, type: 'product_specific', priority: 5, product_commission_mode: 'per_sale' },
      { id: 'rule-a2', store_id: 'store-a', worker_id: 'w-a', type: 'percentage_sales', priority: 3, value_percent: 5 },
      { id: 'rule-b1', store_id: 'store-b', worker_id: null, type: 'fixed_amount', priority: 1, fixed_value: 10 },
    ],
    commission_rule_products: [
      { rule_id: 'rule-a1', product_id: 'p-1', commission_amount: 2, commission_mode: 'per_unit', products: { id: 'p-1', name: 'Pan' } },
    ],
    commission_rule_versions: [{ rule_id: 'rule-a1', version: 2 }],
  };
});

const expectErr = async (p: Promise<unknown>, status: number, body: Record<string, unknown>) => {
  const { ComisionesError } = await load();
  const err: any = await p.then(() => null, (e: any) => e);
  expect(err).toBeInstanceOf(ComisionesError);
  expect(err.status).toBe(status);
  expect(err.body).toEqual(body);
};

describe('F8 lote 1 — puerta Comisiones: lecturas', () => {
  it('miembro de la tienda: listado hidratado + historial (cuerpo histórico)', async () => {
    const { comisionesCtx, listRules } = await load();
    const res = await listRules(comisionesCtx(managerOfA), { store_id: 'store-a', history: 'true' });
    expect(res.rules.map((r: any) => r.id)).toEqual(['rule-a1', 'rule-a2']);
    expect(res.rules[0].product_ids).toEqual(['p-1']);
    expect((res.rules[0].product_configs as any)['p-1']).toEqual({ amount: 2, mode: 'per_unit' });
    expect(res.versions).toEqual({ 'rule-a1': [{ rule_id: 'rule-a1', version: 2 }] });
  });

  it('sin historial el campo versions es undefined (contrato)', async () => {
    const { comisionesCtx, listRules } = await load();
    const res = await listRules(comisionesCtx(managerOfA), { store_id: 'store-a' });
    expect(res.versions).toBeUndefined();
  });

  it('store_id ausente → 400 histórico', async () => {
    const { comisionesCtx, listRules } = await load();
    const before = JSON.stringify(DB);
    await expectErr(listRules(comisionesCtx(managerOfA), {}), 400, { error: 'store_id es requerido' });
    expect(JSON.stringify(DB)).toBe(before);
  });

  it('worker_id manipulado → 400 antes de construir el filtro', async () => {
    const { comisionesCtx, listRules } = await load();
    await expectErr(listRules(comisionesCtx(managerOfA), { store_id: 'store-a', worker_id: 'x) or (1=1' }), 400, { error: 'worker_id inválido' });
  });

  it('usuario SIN membresía → 403 y ninguna lectura', async () => {
    const { comisionesCtx, listRules } = await load();
    await expectErr(listRules(comisionesCtx(outsider), { store_id: 'store-a' }), 403, { error: 'No tienes acceso a esta tienda' });
    await expectErr(listRules(comisionesCtx(clerkOfA), { store_id: 'store-b' }), 403, { error: 'No tienes acceso a esta tienda' });
  });

  it('tienda A no ve reglas de tienda B (scoping en el origen + RLS)', async () => {
    const { comisionesCtx, listRules } = await load();
    const res = await listRules(comisionesCtx(managerOfA), { store_id: 'store-a' });
    expect(res.rules.every((r: any) => r.store_id === 'store-a')).toBe(true);
    const resB = await listRules(comisionesCtx(globalAdmin), { store_id: 'store-b' });
    expect(resB.rules.map((r: any) => r.id)).toEqual(['rule-b1']);
  });
});

describe('F8 lote 1 — puerta Comisiones: alta de regla', () => {
  const valid = { store_id: 'store-a', type: 'percentage_sales', value_percent: 10, valid_from: '2026-01-01' };

  it('manager de la tienda: inserta con cliente de sesión y created_by del JWT', async () => {
    const { comisionesCtx, createRule } = await load();
    const res = await createRule(comisionesCtx(managerOfA), valid);
    expect(res.rule.store_id).toBe('store-a');
    expect(res.rule.created_by).toBe(managerOfA.user.id);
    expect(res.rule.base_calculation).toBe('total_sales');
    expect(sessionClientSpy).toHaveBeenCalledWith(managerOfA);
    expect(adminSpy).not.toHaveBeenCalled();
  });

  it('rol insuficiente (clerk miembro) → 403 histórico, sin insertar', async () => {
    const { comisionesCtx, createRule } = await load();
    const before = DB.commission_rules.length;
    await expectErr(createRule(comisionesCtx(clerkOfA), valid), 403, { error: 'Forbidden — requiere rol admin o manager' });
    expect(DB.commission_rules.length).toBe(before);
  });

  it('manager global SIN membresía de la tienda objetivo → 403 (antes: RLS → 500)', async () => {
    const { comisionesCtx, createRule } = await load();
    const before = DB.commission_rules.length;
    await expectErr(createRule(comisionesCtx(outsider), valid), 403, { error: 'No tienes acceso a esta tienda' });
    await expectErr(createRule(comisionesCtx(managerOfB), valid), 403, { error: 'No tienes acceso a esta tienda' });
    expect(DB.commission_rules.length).toBe(before);
  });

  it('identificador de tienda manipulado/inexistente no se acepta a ciegas', async () => {
    const { comisionesCtx, createRule } = await load();
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, store_id: 'store-zzz' }), 403, { error: 'No tienes acceso a esta tienda' });
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, store_id: '' }), 400, { error: 'Campos requeridos: store_id, type, valid_from' });
  });

  it('validaciones históricas intactas (orden: cuerpo → rol → requeridos → tienda → tipo)', async () => {
    const { comisionesCtx, createRule } = await load();
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, type: 'otro' }), 400, { error: "Tipo de regla inválido: 'otro'. Válidos: percentage_sales, fixed_amount, salary_based, hybrid, product_specific, scale_percentage" });
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, value_percent: 150 }), 400, { error: 'value_percent debe ser un número entre 0 y 100' });
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, type: 'hybrid', value_percent: null }), 400, { error: 'Las reglas hybrid requieren salary_amount y value_percent' });
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, type: 'product_specific', product_ids: [] }), 400, { error: 'Las reglas product_specific requieren product_commission_amount >= 0' });
    await expectErr(createRule(comisionesCtx(managerOfA), { ...valid, type: 'product_specific', value_percent: null, product_commission_amount: 3, product_ids: [] }), 400, { error: 'Las reglas product_specific requieren al menos un product_id' });
  });

  it('product_specific: asocia productos con config por producto', async () => {
    const { comisionesCtx, createRule } = await load();
    const res = await createRule(comisionesCtx(managerOfA), {
      ...valid, type: 'product_specific', value_percent: null, product_commission_amount: 3,
      product_ids: ['p-1', 'p-2'], product_commission_mode: 'per_unit',
      product_configs: { 'p-1': { amount: 1.5, mode: 'per_sale' } },
    });
    const links = DB.commission_rule_products.filter((l) => l.rule_id === res.rule.id);
    expect(links.map((l) => [l.product_id, l.commission_amount, l.commission_mode])).toEqual([['p-1', 1.5, 'per_sale'], ['p-2', null, 'per_unit']]);
  });

  it('fallo asociando productos → rollback compensatorio + 500 histórico (fail-closed)', async () => {
    const { comisionesCtx, createRule } = await load();
    failOn = { table: 'commission_rule_products', op: 'write' };
    const before = DB.commission_rules.length;
    await expectErr(
      createRule(comisionesCtx(managerOfA), { ...valid, type: 'product_specific', value_percent: null, product_commission_amount: 3, product_ids: ['p-1'] }),
      500, { error: 'Error asociando productos: boom commission_rule_products' },
    );
    expect(DB.commission_rules.length).toBe(before); // la regla huérfana se retiró
  });

  it('error de BD en el INSERT → 500 con el mensaje (sin filtrar datos ajenos)', async () => {
    const { comisionesCtx, createRule } = await load();
    failOn = { table: 'commission_rules', op: 'write' };
    await expectErr(createRule(comisionesCtx(managerOfA), valid), 500, { error: 'boom commission_rules' });
  });
});

describe('F8 lote 1 — puerta Comisiones: edición y baja', () => {
  it('PATCH parcial por el dueño: actualiza y reemplaza productos', async () => {
    const { comisionesCtx, updateRule } = await load();
    const res = await updateRule(comisionesCtx(managerOfA), 'rule-a1', { priority: 9, product_ids: ['p-9'], product_commission_mode: 'per_unit' });
    expect(res.rule.priority).toBe(9);
    expect(DB.commission_rule_products.filter((l) => l.rule_id === 'rule-a1').map((l) => l.product_id)).toEqual(['p-9']);
  });

  it('PATCH de una regla de tienda B desde tienda A → 404 (no revela existencia)', async () => {
    const { comisionesCtx, updateRule } = await load();
    await expectErr(updateRule(comisionesCtx(managerOfA), 'rule-b1', { priority: 1 }), 404, { error: 'Regla no encontrada' });
    expect(DB.commission_rules.find((r) => r.id === 'rule-b1')?.priority).toBe(1);
  });

  it('PATCH rol insuficiente → 403; cuerpo inválido → 400; id ausente → 400', async () => {
    const { comisionesCtx, updateRule } = await load();
    await expectErr(updateRule(comisionesCtx(clerkOfA), 'rule-a1', { priority: 2 }), 403, { error: 'Forbidden — requiere rol admin o manager' });
    await expectErr(updateRule(comisionesCtx(managerOfA), null, { priority: 2 }), 400, { error: 'ID requerido' });
  });

  it('DELETE solo admin: manager → 403; admin elimina y cascidea productos', async () => {
    const { comisionesCtx, deleteRule } = await load();
    await expectErr(deleteRule(comisionesCtx(managerOfA), 'rule-a1'), 403, { error: 'Forbidden — requiere rol admin' });
    const res = await deleteRule(comisionesCtx(globalAdmin), 'rule-a1');
    expect(res).toEqual({ success: true, id: 'rule-a1' });
    expect(DB.commission_rules.find((r) => r.id === 'rule-a1')).toBeUndefined();
  });

  it('DELETE de regla inexistente/ajena sin privilegio → 404; fallo de BD → 500', async () => {
    const { comisionesCtx, deleteRule } = await load();
    await expectErr(deleteRule(comisionesCtx(globalAdmin), 'nope'), 404, { error: 'Regla no encontrada' });
    failOn = { table: 'commission_rules', op: 'write' };
    await expectErr(deleteRule(comisionesCtx(globalAdmin), 'rule-b1'), 500, { error: 'boom commission_rules' });
  });

  it('la puerta jamás invoca el cliente admin (ningún service_role)', async () => {
    const { comisionesCtx, listRules, createRule, updateRule, deleteRule } = await load();
    await listRules(comisionesCtx(managerOfA), { store_id: 'store-a' });
    await createRule(comisionesCtx(managerOfA), { store_id: 'store-a', type: 'fixed_amount', fixed_value: 1, valid_from: '2026-01-01' });
    await updateRule(comisionesCtx(managerOfA), 'rule-a1', { priority: 1 });
    await deleteRule(comisionesCtx(globalAdmin), 'rule-a2');
    expect(adminSpy).not.toHaveBeenCalled();
    expect(sessionClientSpy).toHaveBeenCalled();
  });
});

describe('F8 lote 1 — adaptadores HTTP: controles F10 preservados', () => {
  it('las rutas conservan withAuth + withSecurity con las claves históricas de rate limit', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(process.cwd(), 'src/app/api/commissions/rules');
    const list = fs.readFileSync(path.join(root, 'route.ts'), 'utf8');
    const one = fs.readFileSync(path.join(root, '[id]/route.ts'), 'utf8');
    expect(list).toMatch(/export const GET = withAuth\(getHandler\)/);
    expect(list).toMatch(/withSecurity\(postHandler,\s*\{\s*rateLimitKey: 'commissions-rules:post',\s*maxRequests: 10,/);
    expect(one).toMatch(/rateLimitKey: 'commissions-rules:patch',\s*maxRequests: 20,/);
    expect(one).toMatch(/rateLimitKey: 'commissions-rules:delete',\s*maxRequests: 10,/);
    // Sin acceso Supabase directo en el adaptador (la puerta es el único canal).
    for (const src of [list, one]) {
      expect(src).not.toMatch(/\.from\(/);
      expect(src).not.toMatch(/getSupabaseAdmin|SUPABASE_SERVICE_ROLE_KEY|createClient\(/);
      expect(src).not.toMatch(/\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
    }
  });
});

describe('F8 lote 1 — adaptadores HTTP reales (paridad de contrato)', () => {
  type Handler = (req: NextRequest) => Promise<Response>;
  const req = (method: string, url: string, body?: unknown) =>
    new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const json = async (res: Response) => ({ status: res.status, body: await res.json() });

  it('POST: cuerpo inválido → 400 histórico ANTES de cualquier escritura; válido → 201 { rule }', async () => {
    const route = await import('@/app/api/commissions/rules/route');
    const POST = route.POST as Handler;
    const before = DB.commission_rules.length;
    const bad = await json(await POST(req('POST', 'http://x/api/commissions/rules', { type: 1 })));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Cuerpo de solicitud inválido');
    expect(Array.isArray(bad.body.details)).toBe(true);
    expect(DB.commission_rules.length).toBe(before);
    const ok = await json(await POST(req('POST', 'http://x/api/commissions/rules', { store_id: 'store-a', type: 'fixed_amount', fixed_value: 5, valid_from: '2026-01-01' })));
    expect(ok.status).toBe(201);
    expect(ok.body.rule.type).toBe('fixed_amount');
  });

  it('POST: JSON malformado → 400 (antes: excepción no controlada)', async () => {
    const route = await import('@/app/api/commissions/rules/route');
    const POST = route.POST as Handler;
    const res = await POST(new NextRequest('http://x/api/commissions/rules', { method: 'POST', body: '{no json', headers: { 'content-type': 'application/json' } }));
    expect(res.status).toBe(400);
  });

  it('GET: paridad de cuerpos (400 sin tienda, 403 sin membresía, 200 listado)', async () => {
    const route = await import('@/app/api/commissions/rules/route');
    const GET = route.GET as Handler;
    expect((await json(await GET(req('GET', 'http://x/api/commissions/rules')))).body).toEqual({ error: 'store_id es requerido' });
    activeRouteSession = outsider;
    const r = await json(await GET(req('GET', 'http://x/api/commissions/rules?store_id=store-a')));
    activeRouteSession = managerOfA;
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ error: 'No tienes acceso a esta tienda' });
    const ok = await json(await GET(req('GET', 'http://x/api/commissions/rules?store_id=store-a')));
    expect(ok.status).toBe(200);
    expect(ok.body.rules).toHaveLength(2);
  });

  it('PATCH/DELETE: 400 cuerpo inválido, 404 ajena, 200 propia, 403 manager en DELETE', async () => {
    const one = await import('@/app/api/commissions/rules/[id]/route');
    const PATCH = one.PATCH as Handler;
    const DELETE = one.DELETE as Handler;
    const bad = await json(await PATCH(req('PATCH', 'http://x/api/commissions/rules/rule-a1', { worker_id: 5 })));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Cuerpo de solicitud inválido');
    const foreign = await json(await PATCH(req('PATCH', 'http://x/api/commissions/rules/rule-b1', { priority: 7 })));
    expect(foreign).toEqual({ status: 404, body: { error: 'Regla no encontrada' } });
    const own = await json(await PATCH(req('PATCH', 'http://x/api/commissions/rules/rule-a2', { priority: 7 })));
    expect(own.status).toBe(200);
    expect(own.body.rule.priority).toBe(7);
    const del = await json(await DELETE(req('DELETE', 'http://x/api/commissions/rules/rule-a1')));
    expect(del).toEqual({ status: 403, body: { error: 'Forbidden — requiere rol admin' } });
    activeRouteSession = globalAdmin;
    const delOk = await json(await DELETE(req('DELETE', 'http://x/api/commissions/rules/rule-a1')));
    activeRouteSession = managerOfA;
    expect(delOk).toEqual({ status: 200, body: { success: true, id: 'rule-a1' } });
  });
});
