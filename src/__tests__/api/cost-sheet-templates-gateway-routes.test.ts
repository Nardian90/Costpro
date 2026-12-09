/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea B: contrato funcional de la
 * puerta server-side de Plantillas de Fichas de Costo.
 *
 * Drive de los REAL handlers (mismo patrón que receptions-import-resolve-route
 * de Línea A / transfers-gateway-routes de PILOT-009):
 *   POST   /api/cost-sheet-templates            (create private / public-admin)
 *   PATCH  /api/cost-sheet-templates/[id]       (update)
 *   DELETE /api/cost-sheet-templates/[id]       (delete)
 *   POST   /api/cost-sheet-templates/[id]/publish
 *   POST   /api/cost-sheet-templates/[id]/unpublish
 *   PATCH  /api/cost-sheet-templates/[id]/store
 *   POST   /api/cost-sheet-templates/[id]/duplicate
 *
 * Invariantes:
 *  · La identidad (created_by) SIEMPRE del servidor (session.user.id) —
 *    jamás del body (contrato .strict(): campos ajenos → 400).
 *  · Espejo de la RLS 20261110120000: pública/system + publish/unpublish/
 *    changeStore exigen isAdminLevel; la privada ajena es invisible (404);
 *    la ejecución corre con el JWT del usuario (RLS = segunda barrera).
 *  · El parche de edición NUNCA porta type/created_by/store_id.
 *  · Errores 42501 de la BD → 403 ERR_UNAUTHORIZED (mismo contrato que la UI
 *    mapeaba del PostgREST histórico).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const POST_CREATE = (await import('@/app/api/cost-sheet-templates/route')).POST;
const ROUTE_ID = await import('@/app/api/cost-sheet-templates/[id]/route');
const ROUTE_PUBLISH = (await import('@/app/api/cost-sheet-templates/[id]/publish/route')).POST;
const ROUTE_UNPUBLISH = (await import('@/app/api/cost-sheet-templates/[id]/unpublish/route')).POST;
const ROUTE_STORE = (await import('@/app/api/cost-sheet-templates/[id]/store/route')).PATCH;
const ROUTE_DUP = (await import('@/app/api/cost-sheet-templates/[id]/duplicate/route')).POST;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TPL = '33333333-3333-4333-8333-333333333333';
const STORE = '44444444-4444-4444-8444-444444444444';

const sessionState = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/with-security', () => ({
  withSecurity: (fn: any) => fn,
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: async () => ({ allowed: true, remaining: 30, resetAt: new Date() }),
}));

// La puerta ejecuta con el cliente DEL USUARIO (getSupabaseForSession).
type Row = Record<string, unknown>;
const dbState = {
  rows: [] as Row[],          // "tabla" visible para SELECT de la sesión (RLS)
  insertResult: { data: null as Row | null, error: null as unknown },
  updateError: null as unknown,
  deleteError: null as unknown,
  insertError: null as unknown,
};
const inserts: Row[] = [];
const updates: Array<{ id: string; patch: Row }> = [];
const deletes: string[] = [];

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: (table: string) => {
      if (table !== 'cost_sheet_templates') throw new Error(`tabla inesperada: ${table}`);
      return {
        select: () => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({ data: dbState.rows.find((r) => r.id === val) ?? null, error: null }),
          }),
        }),
        insert: (row: Row) => {
          inserts.push(row);
          // PostgrestFilterBuilder real: PromiseLike {data,error} + .select()
          // encadenable — create usa .select().single(), duplicate usa el
          // await directo; AMBOS deben ver el mismo error.
          const promise = Promise.resolve({
            data: dbState.insertResult.data,
            error: dbState.insertResult.error,
          });
          const builder: any = {
            select: () => ({
              single: async () => ({
                data: dbState.insertResult.data,
                error: dbState.insertResult.error,
              }),
            }),
          };
          builder.then = promise.then.bind(promise);
          builder.catch = promise.catch.bind(promise);
          builder.finally = promise.finally.bind(promise);
          return builder;
        },
        update: (patch: Row) => ({
          eq: (_col: string, val: string) => {
            updates.push({ id: val, patch });
            return Promise.resolve({ error: dbState.updateError }) as any;
          },
        }),
        delete: () => ({
          eq: (_col: string, val: string) => {
            deletes.push(val);
            return Promise.resolve({ error: dbState.deleteError }) as any;
          },
        }),
      };
    },
  }),
}));

function sessionFor(role: string, userId = ACTOR): any {
  return { user: { id: userId, role, memberships: [] } };
}

function makeReq(body: unknown, pathname: string, method = 'POST'): Request {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    method,
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => (text ? JSON.parse(text) : {}),
    text: async () => text,
    nextUrl: { pathname },
    url: `http://localhost:3000${pathname}`,
  } as any;
}

const DATA = { items: [{ concepto: 'Harina', costo: 100 }], meta: { v: 1 } };

beforeEach(() => {
  vi.clearAllMocks();
  inserts.length = 0; updates.length = 0; deletes.length = 0;
  dbState.rows = [];
  dbState.insertResult = { data: null, error: null };
  dbState.updateError = null; dbState.deleteError = null; dbState.insertError = null;
  sessionState.value = sessionFor('user');
});

describe('PILOT-010 Línea B — POST /api/cost-sheet-templates', () => {
  it('1. create private: cualquier autenticado → insert con created_by=SESIÓN, type=private, store NULL', async () => {
    dbState.insertResult = { data: { id: TPL, name: 'Mi plantilla', type: 'private' }, error: null };
    const res = await POST_CREATE(
      makeReq({ intent: 'private', name: 'Mi plantilla', data: DATA }, '/api/cost-sheet-templates'),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      name: 'Mi plantilla',
      type: 'private',
      created_by: ACTOR,
      store_id: null,
    });
    const body = await res.json();
    expect(body.data).toMatchObject({ id: TPL, type: 'private' });
  });

  it('2. create public SIN admin → 403 ERR_UNAUTHORIZED (antes de tocar la BD)', async () => {
    sessionState.value = sessionFor('user');
    const res = await POST_CREATE(
      makeReq({ intent: 'public', name: 'Pública', data: DATA, storeId: STORE }, '/api/cost-sheet-templates'),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('ERR_UNAUTHORIZED');
    expect(inserts).toHaveLength(0);
  });

  it('3. create public CON admin → insert type=public con el ámbito de tienda del body', async () => {
    sessionState.value = sessionFor('admin');
    dbState.insertResult = { data: { id: TPL, type: 'public' }, error: null };
    const res = await POST_CREATE(
      makeReq({ intent: 'public', name: 'Pública', data: DATA, storeId: STORE }, '/api/cost-sheet-templates'),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(inserts[0]).toMatchObject({ type: 'public', store_id: STORE, created_by: ACTOR });
  });

  it('4. forja de identidad en el body (created_by ajeno) → 400 por .strict()', async () => {
    const res = await POST_CREATE(
      makeReq({ intent: 'private', name: 'X', data: DATA, created_by: OTHER }, '/api/cost-sheet-templates'),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('ERR_VALIDATION');
    expect(inserts).toHaveLength(0);
  });

  it('5. data vacío → 400 (la plantilla exige datos)', async () => {
    const res = await POST_CREATE(
      makeReq({ intent: 'private', name: 'X', data: {} }, '/api/cost-sheet-templates'),
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });
});

describe('PILOT-010 Línea B — PATCH/DELETE /api/cost-sheet-templates/[id]', () => {
  it('6. propietario edita su privada → 200; el parche NO porta type/created_by/store_id', async () => {
    dbState.rows = [{ id: TPL, type: 'private', created_by: ACTOR }];
    const res = await ROUTE_ID.PATCH(
      makeReq({ name: 'Renombrada', category: 'Cocina' }, `/api/cost-sheet-templates/${TPL}`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ id: TPL, patch: { name: 'Renombrada', category: 'Cocina' } });
    expect(Object.keys(updates[0].patch)).not.toContain('type');
    expect(Object.keys(updates[0].patch)).not.toContain('created_by');
    expect(Object.keys(updates[0].patch)).not.toContain('store_id');
  });

  it('7. privada AJENA → 404 (la lectura con el JWT del usuario no la ve — RLS SELECT)', async () => {
    dbState.rows = []; // RLS: la privada de otro es invisible
    const res = await ROUTE_ID.PATCH(
      makeReq({ name: 'Hack' }, `/api/cost-sheet-templates/${TPL}`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('ERR_NOT_FOUND');
    expect(updates).toHaveLength(0);
  });

  it('8. pública editada por NO admin → 403 ERR_UNAUTHORIZED (espejo del WITH CHECK)', async () => {
    dbState.rows = [{ id: TPL, type: 'public', created_by: OTHER }];
    const res = await ROUTE_ID.PATCH(
      makeReq({ name: 'Hack' }, `/api/cost-sheet-templates/${TPL}`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it('9. parche con type forjado → 400 por .strict() (columnas protegidas)', async () => {
    dbState.rows = [{ id: TPL, type: 'private', created_by: ACTOR }];
    const res = await ROUTE_ID.PATCH(
      makeReq({ name: 'X', type: 'public' }, `/api/cost-sheet-templates/${TPL}`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect(updates).toHaveLength(0);
  });

  it('10. parche vacío → 400', async () => {
    const res = await ROUTE_ID.PATCH(
      makeReq({}, `/api/cost-sheet-templates/${TPL}`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });

  it('11. propietario elimina su privada → 200 con delete por id', async () => {
    dbState.rows = [{ id: TPL, type: 'private', created_by: ACTOR }];
    const res = await ROUTE_ID.DELETE(
      makeReq(undefined, `/api/cost-sheet-templates/${TPL}`, 'DELETE'),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(deletes).toEqual([TPL]);
  });

  it('12. NO admin elimina una pública → 403 sin DELETE', async () => {
    dbState.rows = [{ id: TPL, type: 'public', created_by: OTHER }];
    const res = await ROUTE_ID.DELETE(
      makeReq(undefined, `/api/cost-sheet-templates/${TPL}`, 'DELETE'),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(deletes).toHaveLength(0);
  });
});

describe('PILOT-010 Línea B — acciones explícitas publish/unpublish/store/duplicate', () => {
  it('13. publish por NO admin → 403 (gate ANTES de la lectura/escritura)', async () => {
    const res = await ROUTE_PUBLISH(
      makeReq({ storeId: STORE }, `/api/cost-sheet-templates/${TPL}/publish`),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it('14. publish por admin → UPDATE type=public + store_id (mismo registro)', async () => {
    sessionState.value = sessionFor('admin');
    dbState.rows = [{ id: TPL, type: 'private', created_by: ACTOR }];
    const res = await ROUTE_PUBLISH(
      makeReq({ storeId: STORE }, `/api/cost-sheet-templates/${TPL}/publish`),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ id: TPL, patch: { type: 'public', store_id: STORE } });
  });

  it('15. publish de plantilla inexistente/ajena → 404 (lectura RLS)', async () => {
    sessionState.value = sessionFor('admin');
    dbState.rows = [];
    const res = await ROUTE_PUBLISH(
      makeReq({}, `/api/cost-sheet-templates/${TPL}/publish`),
      sessionState.value,
    );
    expect(res.status).toBe(404);
  });

  it('16. unpublish por admin → UPDATE type=private + store_id NULL', async () => {
    sessionState.value = sessionFor('admin');
    dbState.rows = [{ id: TPL, type: 'public', created_by: ACTOR }];
    const res = await ROUTE_UNPUBLISH(
      makeReq({}, `/api/cost-sheet-templates/${TPL}/unpublish`),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ id: TPL, patch: { type: 'private', store_id: null } });
  });

  it('17. changeStore por admin → UPDATE store_id (ámbito de tienda)', async () => {
    sessionState.value = sessionFor('admin');
    dbState.rows = [{ id: TPL, type: 'public', created_by: ACTOR }];
    const res = await ROUTE_STORE(
      makeReq({ storeId: null }, `/api/cost-sheet-templates/${TPL}/store`, 'PATCH'),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ id: TPL, patch: { store_id: null } });
  });

  it('18. duplicate: fuente leída server-side → copia «Nombre (Copia)» con created_by=SESIÓN', async () => {
    dbState.rows = [{
      id: TPL, name: 'Plantilla Madre', description: 'd', category: 'General',
      data: DATA, type: 'private', created_by: OTHER, store_id: null,
    }];
    const res = await ROUTE_DUP(
      makeReq({}, `/api/cost-sheet-templates/${TPL}/duplicate`),
      sessionState.value,
    );
    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      name: 'Plantilla Madre (Copia)',
      description: 'd',
      category: 'General',
      type: 'private',
      store_id: null,
      created_by: ACTOR, // identidad del SERVIDOR, no de la fuente
    });
    expect((inserts[0] as Row).data).toEqual(DATA);
  });

  it('19. duplicate de fuente invisible → 404 (no se puede copiar lo que la RLS no muestra)', async () => {
    dbState.rows = [];
    const res = await ROUTE_DUP(
      makeReq({}, `/api/cost-sheet-templates/${TPL}/duplicate`),
      sessionState.value,
    );
    expect(res.status).toBe(404);
    expect(inserts).toHaveLength(0);
  });

  it('20. 42501 de la BD (RLS deniega el duplicate público de un no-admin) → 403 ERR_UNAUTHORIZED', async () => {
    dbState.rows = [{ id: TPL, name: 'Pública', description: null, category: null, data: DATA, type: 'public', created_by: OTHER, store_id: null }];
    dbState.insertResult = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
    const res = await ROUTE_DUP(
      makeReq({}, `/api/cost-sheet-templates/${TPL}/duplicate`),
      sessionState.value,
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('ERR_UNAUTHORIZED');
  });
});
