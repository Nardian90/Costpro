/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea D: contrato funcional de las
 * rutas server-side de reportes.
 *
 *   POST   /api/reports/definitions         (saveDefinition)
 *   DELETE /api/reports/definitions?id=      (deleteDefinition)
 *   PATCH  /api/reports/definitions/schedule (saveScheduleConfig)
 *   POST   /api/reports/runs                 (logRun)
 *
 * Invariantes:
 *  · created_by/executed_by SIEMPRE de la sesión (body forjado → 400
 *    .strict(); jamás se usa).
 *  · store_id validado por membresía activa en servidor (ajena → 403).
 *  · DELETE: fila leída con JWT (RLS) + ámbito verificado antes de borrar;
 *    404 para fila invisible.
 *  · logRun: fila de historial con store_id visible preservada.
 *  · Errores del motor → 500 observable (sin éxito falso).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const POST_DEFS = (await import('@/app/api/reports/definitions/route')).POST;
const DELETE_DEFS = (await import('@/app/api/reports/definitions/route')).DELETE;
const PATCH_SCHED = (await import('@/app/api/reports/definitions/schedule/route')).PATCH;
const POST_RUNS = (await import('@/app/api/reports/runs/route')).POST;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const STORE = '33333333-3333-4333-8333-333333333333';
const OTHER_STORE = '44444444-4444-4444-8444-444444444444';
const DEF_ID = '55555555-5555-4555-8555-555555555555';

const sessionState = { value: null as any };
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => {
    if (!sessionState.value) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    return fn(req, sessionState.value);
  },
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
const csrfState = { valid: true };
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => csrfState.valid }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: async () => ({ allowed: true, remaining: 30, resetAt: new Date() }),
}));

// Cliente del USUARIO (getSupabaseForSession) — captura todo:
const state = {
  membershipStore: STORE as string | null,
  role: 'usuario' as string,
  definitions: [] as any[],
  runs: [] as any[],
  writeError: null as any,
};
const fromCalls: string[] = [];
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: (table: string) => {
      fromCalls.push(table);
      if (table === 'user_store_memberships') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: state.membershipStore === STORE ? { store_id: STORE } : null }) }),
              }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: state.role } }) }) }) };
      }
      if (table === 'report_definitions') {
        return {
          upsert: (payload: any) => ({
            select: () => ({
              single: async () => ({ data: state.writeError ? null : { id: 'new-def', ...payload }, error: state.writeError }),
            }),
          }),
          select: (cols: string) => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: state.definitions.find(d => d.id === DEF_ID) || null,
              }),
            }),
          }),
          delete: () => ({
            eq: () => async () => ({ error: state.writeError }),
          }),
          update: () => ({
            eq: () => async () => ({ error: state.writeError }),
          }),
        };
      }
      if (table === 'report_runs') {
        return {
          insert: async (payload: any) => {
            if (state.writeError) return { error: state.writeError };
            state.runs.push(payload);
            return { error: null };
          },
        };
      }
      return {} as any;
    },
  }),
}));

const mkReq = (method: string, url: string, body?: unknown) =>
  new Request(`http://localhost:3000${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const withSession = () => { sessionState.value = { user: { id: ACTOR, role: 'usuario' }, token: 'jwt' }; };

beforeEach(() => {
  fromCalls.length = 0;
  state.membershipStore = STORE;
  state.role = 'usuario';
  state.definitions = [{ id: DEF_ID, store_id: STORE, created_by: ACTOR, layout: {} }];
  state.runs = [];
  state.writeError = null;
});

describe('POST /api/reports/definitions — saveDefinition', () => {
  const validBody = {
    name: 'Ventas del mes', type: 'sales', filters: {},
    date_range: { from: '2026-01-01', to: '2026-01-31' }, columns: [],
    layout: {}, store_id: STORE,
  };

  it('1. sin sesión → 401', async () => {
    sessionState.value = null;
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', validBody) as any);
    expect(res.status).toBe(401);
  });

  it('2. válido → 201 y created_by = sesión (nunca del body)', async () => {
    withSession();
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', { ...validBody, created_by: 'forged' }) as any);
    // .strict() rechaza el created_by forjado ANTES de escribir
    expect(res.status).toBe(400);
    // llamada válida (sin identidad forjada)
    const res2 = await POST_DEFS(mkReq('POST', '/api/reports/definitions', validBody) as any);
    expect(res2.status).toBe(201);
    const body = await res2.json();
    expect(body.definition.created_by).toBe(ACTOR);
  });

  it('3. tienda ajena (sin membresía ni admin) → 403 sin upsert', async () => {
    withSession();
    state.membershipStore = null; // sin membresía
    state.role = 'usuario'; // y no admin
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', { ...validBody, store_id: OTHER_STORE }) as any);
    expect(res.status).toBe(403);
  });

  it('4. admin global sin membresía → pasa (autoridad de plataforma)', async () => {
    withSession();
    state.membershipStore = null;
    state.role = 'admin';
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', { ...validBody, store_id: OTHER_STORE }) as any);
    expect(res.status).toBe(201);
  });

  it('5. campo ajeno → 400 .strict()', async () => {
    withSession();
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', { ...validBody, extra: 1 }) as any);
    expect(res.status).toBe(400);
  });

  it('6. error del motor (RLS/23503) → 500 observable', async () => {
    withSession();
    state.writeError = { code: '42501', message: 'rls' };
    const res = await POST_DEFS(mkReq('POST', '/api/reports/definitions', validBody) as any);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_DATABASE');
  });
});

describe('DELETE /api/reports/definitions?id=', () => {
  it('7. id ausente/inválido → 400', async () => {
    withSession();
    const res = await DELETE_DEFS(mkReq('DELETE', '/api/reports/definitions') as any);
    expect(res.status).toBe(400);
  });

  it('8. fila invisible (RLS) → 404 sin delete', async () => {
    withSession();
    state.definitions = []; // RLS la oculta
    const res = await DELETE_DEFS(mkReq('DELETE', `/api/reports/definitions?id=${DEF_ID}`) as any);
    expect(res.status).toBe(404);
  });

  it('9. fila de tienda ajena al ámbito → 403', async () => {
    withSession();
    state.definitions = [{ id: DEF_ID, store_id: OTHER_STORE, created_by: 'otro' }];
    state.membershipStore = null;
    state.role = 'usuario';
    const res = await DELETE_DEFS(mkReq('DELETE', `/api/reports/definitions?id=${DEF_ID}`) as any);
    expect(res.status).toBe(403);
  });

  it('10. propietario con membresía → 200 con deletedId', async () => {
    withSession();
    const res = await DELETE_DEFS(mkReq('DELETE', `/api/reports/definitions?id=${DEF_ID}`) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deletedId).toBe(DEF_ID);
    expect(body.success).toBe(true);
  });
});

describe('PATCH /api/reports/definitions/schedule', () => {
  const sched = { definition_id: DEF_ID, schedule: { enabled: true, frequency: 'daily', time: '08:00', active: true } };

  it('11. válido → 200 (layout = {schedule})', async () => {
    withSession();
    const res = await PATCH_SCHED(mkReq('PATCH', '/api/reports/definitions/schedule', sched) as any);
    expect(res.status).toBe(200);
  });

  it('12. time inválido → 400 (formato distinto de HH:MM)', async () => {
    withSession();
    const res = await PATCH_SCHED(mkReq('PATCH', '/api/reports/definitions/schedule', { ...sched, schedule: { ...sched.schedule, time: '8:5' } }) as any);
    expect(res.status).toBe(400);
  });

  it('13. definición ajena → 404 (RLS invisible)', async () => {
    withSession();
    state.definitions = [];
    const res = await PATCH_SCHED(mkReq('PATCH', '/api/reports/definitions/schedule', sched) as any);
    expect(res.status).toBe(404);
  });

  it('14. frequency inválida → 400', async () => {
    withSession();
    const res = await PATCH_SCHED(mkReq('PATCH', '/api/reports/definitions/schedule', { ...sched, schedule: { ...sched.schedule, frequency: 'hourly' } }) as any);
    expect(res.status).toBe(400);
  });
});

describe('POST /api/reports/runs — logRun', () => {
  const runBody = { store_id: STORE, parameters_snapshot: { name: 'R' }, status: 'completed' };

  it('15. válido → 201 y executed_by = sesión (identidad del navegador ignorada)', async () => {
    withSession();
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', runBody) as any);
    expect(res.status).toBe(201);
    expect(state.runs.length).toBe(1);
    expect(state.runs[0].executed_by).toBe(ACTOR);
    expect(state.runs[0].store_id).toBe(STORE); // historial visible preservado
  });

  it('16. executed_by forjado en body → 400 .strict()', async () => {
    withSession();
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', { ...runBody, executed_by: 'forged' }) as any);
    expect(res.status).toBe(400);
    expect(state.runs.length).toBe(0);
  });

  it('17. tienda ajena → 403 sin INSERT', async () => {
    withSession();
    state.membershipStore = null;
    state.role = 'usuario';
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', { ...runBody, store_id: OTHER_STORE }) as any);
    expect(res.status).toBe(403);
    expect(state.runs.length).toBe(0);
  });

  it('18. status inválido → 400', async () => {
    withSession();
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', { ...runBody, status: 'pending' }) as any);
    expect(res.status).toBe(400);
  });

  it('19. error del motor → 500 observable (sin éxito falso)', async () => {
    withSession();
    state.writeError = { code: '42501', message: 'rls' };
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', runBody) as any);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_DATABASE');
  });

  it('20. sin sesión → 401', async () => {
    sessionState.value = null;
    const res = await POST_RUNS(mkReq('POST', '/api/reports/runs', runBody) as any);
    expect(res.status).toBe(401);
  });
});
