/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-010 — Línea C: contrato funcional de la
 * puerta server-side de preferencias de usuario.
 *
 * Drive del REAL handler (mismo patrón que los tests de ruta de líneas A/B):
 *   PUT /api/user/preferences
 *
 * Invariantes:
 *  · user_id SIEMPRE de la sesión del servidor — NUNCA del body (un
 *    user_id forjado en el body → 400 por .strict() y jamás se usa).
 *  · Contrato Zod .strict(): { key, value } — campos ajenos → 400.
 *  · Upsert por (user_id de la sesión, key) — la PK conserva columnas
 *    omitidas (comportamiento upsert histórico preservado).
 *  · El upsert corre con el JWT del usuario → RLS «Users can write own
 *    preferences» como segunda barrera (42501 del motor → 500 observable).
 *  · Sin sesión → 401 (withAuth).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const PUT_PREFS = (await import('@/app/api/user/preferences/route')).PUT;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const FORGED = '22222222-2222-4222-8222-222222222222';

const sessionState = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => {
    if (!sessionState.value) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
    }
    return fn(req, sessionState.value);
  },
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: async () => ({ allowed: true, remaining: 60, resetAt: new Date() }),
}));

// Cliente Supabase del USUARIO (getSupabaseForSession) — mockeado: captura
// el upsert para verificar que user_id va SIEMPRE de la sesión.
const upsertCalls: Array<{ table: string; payload: any }> = [];
const upsertResult = { value: { data: null, error: null as any } };
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: (table: string) => ({
      upsert: (payload: any) => {
        upsertCalls.push({ table, payload });
        return upsertResult.value;
      },
    }),
  }),
}));

// CSRF con estado mutable (patrón sessionState) — el import dinámico del
// test 12 no es un mock de vitest; se muta la fábrica.
const csrfState = { valid: true };
vi.mock('@/lib/csrf', () => ({
  validateOrigin: () => csrfState.valid,
}));

const mkReq = (body: unknown) =>
  new Request('http://localhost:3000/api/user/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const withSession = () => {
  sessionState.value = {
    user: { id: ACTOR, role: 'usuario' },
    token: 'jwt-actor',
  };
};

beforeEach(() => {
  upsertCalls.length = 0;
  upsertResult.value = { data: null, error: null };
});

describe('PUT /api/user/preferences — puerta PILOT-010 Línea C', () => {
  it('1. sin sesión → 401 (withAuth fail-closed)', async () => {
    sessionState.value = null;
    const res = await PUT_PREFS(mkReq({ key: 'k', value: 'v' }) as any);
    expect(res.status).toBe(401);
    expect(upsertCalls.length).toBe(0);
  });

  it('2. contrato válido → upsert con user_id de la SESIÓN (nunca del body) y 200', async () => {
    withSession();
    const res = await PUT_PREFS(
      mkReq({ key: 'costeo-dinamico:rate-source', value: 'BCC_seg3' }) as any,
    );
    expect(res.status).toBe(200);
    expect(upsertCalls.length).toBe(1);
    expect(upsertCalls[0].table).toBe('user_preferences');
    expect(upsertCalls[0].payload.user_id).toBe(ACTOR);
    expect(upsertCalls[0].payload.preference_key).toBe('costeo-dinamico:rate-source');
    expect(upsertCalls[0].payload.preference_value).toBe('BCC_seg3');
  });

  it('3. user_id forjado en el body → 400 .strict() (ignorado, NUNCA se escribe)', async () => {
    withSession();
    const res = await PUT_PREFS(
      mkReq({ key: 'k', value: 'v', user_id: FORGED }) as any,
    );
    expect(res.status).toBe(400);
    expect(upsertCalls.length).toBe(0);
  });

  it('4. campo ajeno cualquiera → 400 .strict()', async () => {
    withSession();
    const res = await PUT_PREFS(mkReq({ key: 'k', value: 'v', extra: 1 }) as any);
    expect(res.status).toBe(400);
    expect(upsertCalls.length).toBe(0);
  });

  it('5. key vacía → 400', async () => {
    withSession();
    const res = await PUT_PREFS(mkReq({ key: '', value: 'v' }) as any);
    expect(res.status).toBe(400);
  });

  it('6. key ausente → 400', async () => {
    withSession();
    const res = await PUT_PREFS(mkReq({ value: 'v' }) as any);
    expect(res.status).toBe(400);
  });

  it('7. value de tipos JSONB válidos (string/number/boolean/null/objeto/array) → 200', async () => {
    withSession();
    for (const value of ['s', 42, true, { a: 1 }, [1, 2]]) {
      upsertCalls.length = 0;
      const res = await PUT_PREFS(mkReq({ key: 'k', value }) as any);
      expect(res.status).toBe(200);
      expect(upsertCalls[0].payload.preference_value).toEqual(value);
    }
  });

  it('8. value undefined (ausente) → 400 (no se persiste undefined)', async () => {
    withSession();
    const res = await PUT_PREFS(mkReq({ key: 'k' }) as any);
    expect(res.status).toBe(400);
    expect(upsertCalls.length).toBe(0);
  });

  it('8b. value null → 400 (columna NOT NULL de la tabla 20260703000005)', async () => {
    withSession();
    const res = await PUT_PREFS(mkReq({ key: 'k', value: null }) as any);
    expect(res.status).toBe(400);
    expect(upsertCalls.length).toBe(0);
  });

  it('9. upsert parcial por PK: la segunda llamada con otra key NO toca la primera', async () => {
    withSession();
    await PUT_PREFS(mkReq({ key: 'k1', value: 'v1' }) as any);
    await PUT_PREFS(mkReq({ key: 'k2', value: 'v2' }) as any);
    expect(upsertCalls.length).toBe(2);
    expect(upsertCalls[0].payload.preference_key).toBe('k1');
    expect(upsertCalls[1].payload.preference_key).toBe('k2');
    expect(upsertCalls[1].payload.user_id).toBe(ACTOR);
  });

  it('10. error del motor (RLS 42501 u otro) → 500 observable (sin éxito falso)', async () => {
    withSession();
    upsertResult.value = {
      data: null,
      error: { code: '42501', message: 'row-level security policy' },
    };
    const res = await PUT_PREFS(mkReq({ key: 'k', value: 'v' }) as any);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_DATABASE');
  });

  it('11. JSON inválido en el body → 400', async () => {
    withSession();
    const req = new Request('http://localhost:3000/api/user/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    });
    const res = await PUT_PREFS(req as any);
    expect(res.status).toBe(400);
  });

  it('12. CSRF: origen inválido → 403 (nunca llega al upsert)', async () => {
    withSession();
    csrfState.valid = false;
    try {
      const res = await PUT_PREFS(mkReq({ key: 'k', value: 'v' }) as any);
      expect(res.status).toBe(403);
      expect(upsertCalls.length).toBe(0);
    } finally {
      csrfState.valid = true;
    }
  });
});
