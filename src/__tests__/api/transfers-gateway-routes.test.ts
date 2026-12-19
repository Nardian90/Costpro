/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — Línea A: contrato funcional de las
 * puertas server-side de transferencias.
 *
 * Drive de los REAL handlers (mismo patrón que pos-undo-route.test.ts de B-8):
 *  POST /api/transfers                — crear (operation_date + espejo RPC)
 *  POST /api/transfers/[id]/cancel    — cancelar (nueva puerta)
 *
 * Invariantes:
 *  · El actor SIEMPRE es la sesión (p_user_id = session.user.id); ningún
 *    campo del body puede sustituirlo (contrato .strict()).
 *  · Autorización espejo de las RPC (canViewStore ≡ has_store_access_as):
 *    origen+destino en create, origen en cancel. La RPC re-valida siempre.
 *  · operation_date: tope HOY estricto en defensa de ruta (misma regla que
 *    confirm) + propagación al gate BD (p_operation_date a la RPC).
 *  · Estado PENDIENTE pre-verificado (409) antes de ejecutar cancel.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { todayBusinessDay } from '@/lib/cash-report/period-attribution';

const POST_CREATE = (await import('@/app/api/transfers/route')).POST;
const POST_CANCEL = (await import('@/app/api/transfers/[transferId]/cancel/route')).POST;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const ORIGIN = '33333333-3333-4333-8333-333333333333';
const DEST = '44444444-4444-4444-8444-444444444444';
const TRANSFER_ID = '22222222-2222-4222-8222-222222222222';

const sessionState = { value: null as any };

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));

const rpcCalls: Array<{ name: string; args: any }> = [];
const rpcResult = { value: { data: null as any, error: null as any } };
const transferRow = { value: null as any };

const mockAdminClient = {
  rpc: (name: string, args: any) => {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcResult.value);
  },
  from: () => ({
    select: () => ({
      eq: () => ({
        single: () =>
          transferRow.value
            ? Promise.resolve({ data: transferRow.value, error: null })
            : Promise.resolve({ data: null, error: { message: 'not found' } }),
      }),
    }),
  }),
};
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminSafe: () => mockAdminClient }));

function memberOf(storeIds: string[], role = 'warehouse'): any {
  return {
    user: {
      id: ACTOR,
      role: 'user',
      memberships: storeIds.map((store_id) => ({ store_id, role, status: 'active' })),
    },
  };
}

function makeReq(url: string, body: any): Request {
  return {
    method: 'POST',
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => body,
    url,
  } as any;
}

/**
 * Día de NEGOCIO (Habana, autoridad versionada del sistema — la misma que usa
 * la ruta vía todayBusinessDay()) con desfase de días.
 *
 * FIX CI 2026-12-19 (F6c): antes usaba `new Date().toISOString()` (día UTC).
 * Entre las 00:00 y las 05:00 UTC Habana sigue en el día civil ANTERIOR, así
 * que "hoy" en UTC es MAÑANA para el negocio → la ruta rechazaba con 422
 * ERR_FUTURE_OPERATION_DATE el caso válido (hoy → 200) y el test fallaba en
 * esa ventana (clase de flake horario documentada en worklog
 * arquitectura-003: divergencia de autoridades temporales UTC vs Habana).
 * El PRODUCTO es correcto (su autoridad es Habana); el test debe hablar el
 * mismo idioma.
 */
function isoDay(offsetDays: number): string {
  const base = todayBusinessDay(); // YYYY-MM-DD en Habana
  const d = new Date(`${base}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  rpcResult.value = { data: { status: 'success', transfer_id: TRANSFER_ID }, error: null };
  transferRow.value = { id: TRANSFER_ID, origin_store_id: ORIGIN, status: 'PENDIENTE' };
  sessionState.value = memberOf([ORIGIN, DEST]);
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/transfers — crear
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/transfers — puerta de creación (PILOT-009 Línea A)', () => {
  const url = 'http://localhost:3000/api/transfers';
  const baseBody = {
    origin_store_id: ORIGIN,
    destination_store_id: DEST,
    items: [{ product_id: '55555555-5555-4555-8555-555555555555', quantity: 2, unit_cost: 10 }],
  };

  it('miembro de ambas tiendas crea → 200 y actor de la sesión en la RPC', async () => {
    const res = await POST_CREATE(makeReq(url, baseBody) as any, sessionState.value);
    expect(res.status).toBe(200);
    const call = rpcCalls.find((c) => c.name === 'create_transfer');
    expect(call).toBeTruthy();
    expect(call!.args.p_user_id).toBe(ACTOR);
    expect(call!.args.p_origin_store_id).toBe(ORIGIN);
    expect(call!.args.p_destination_store_id).toBe(DEST);
  });

  it('warehouse (membresía activa, sin rol de gestión) puede crear — espejo has_store_access_as', async () => {
    // Regresión PILOT-009: canManageStore excluía a warehouse; la RPC certificada
    // (has_store_access_as) lo permite. La puerta alinea el espejo.
    sessionState.value = memberOf([ORIGIN, DEST], 'warehouse');
    const res = await POST_CREATE(makeReq(url, baseBody) as any, sessionState.value);
    expect(res.status).toBe(200);
  });

  it('sin membresía en el destino → 403 y la RPC NO se ejecuta', async () => {
    sessionState.value = memberOf([ORIGIN]);
    const res = await POST_CREATE(makeReq(url, baseBody) as any, sessionState.value);
    expect(res.status).toBe(403);
    expect(rpcCalls.filter((c) => c.name === 'create_transfer')).toHaveLength(0);
  });

  it('operation_date válida (hoy) → se propaga a la RPC (gate BD)', async () => {
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, operation_date: `${isoDay(0)}T12:00:00.000Z` }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(200);
    const call = rpcCalls.find((c) => c.name === 'create_transfer')!;
    expect(call.args.p_operation_date).toContain(isoDay(0));
  });

  it('operation_date futura → 422 ERR_FUTURE_OPERATION_DATE y la RPC NO se ejecuta', async () => {
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, operation_date: `${isoDay(1)}T12:00:00.000Z` }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.code).toBe('ERR_FUTURE_OPERATION_DATE');
    expect(rpcCalls.filter((c) => c.name === 'create_transfer')).toHaveLength(0);
  });

  it('operation_date no parseable → 422 ERR_INVALID_OPERATION_DATE', async () => {
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, operation_date: 'no-es-una-fecha' }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.code).toBe('ERR_INVALID_OPERATION_DATE');
  });

  it('sin operation_date → p_operation_date null (NOW() en la RPC, conducta canónica)', async () => {
    const res = await POST_CREATE(makeReq(url, baseBody) as any, sessionState.value);
    expect(res.status).toBe(200);
    const call = rpcCalls.find((c) => c.name === 'create_transfer')!;
    expect(call.args.p_operation_date).toBeNull();
  });

  it('origen == destino → 400', async () => {
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, destination_store_id: ORIGIN }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });

  it('campo de identidad forjado en el body → 400 (contrato Zod: campos desconocidos)', async () => {
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, user_id: '99999999-9999-4999-8999-999999999999' }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(400);
  });

  it('gate BD rechaza fecha retroactiva → 422 con el código ERR_BACKDATED_DOCUMENT', async () => {
    rpcResult.value = {
      data: null,
      error: { message: 'ERR_BACKDATED_DOCUMENT: La fecha 01/06/2026 es anterior al límite' },
    };
    const res = await POST_CREATE(
      makeReq(url, { ...baseBody, operation_date: `${isoDay(-200)}T12:00:00.000Z` }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(String(json.error)).toContain('ERR_BACKDATED_DOCUMENT');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/transfers/[id]/cancel — cancelar (nueva puerta)
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/transfers/[id]/cancel — puerta de cancelación (PILOT-009 Línea A)', () => {
  const url = `http://localhost:3000/api/transfers/${TRANSFER_ID}/cancel`;

  it('miembro del origen cancela PENDIENTE → 200 y actor de la sesión (nunca del body)', async () => {
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(200);
    const call = rpcCalls.find((c) => c.name === 'cancel_transfer')!;
    expect(call.args).toEqual({
      p_transfer_id: TRANSFER_ID,
      p_reason: 'Cancelada',
      p_user_id: ACTOR,
    });
  });

  it('motivo explícito → viaja a la RPC (auditoría transfer_cancelled)', async () => {
    const res = await POST_CANCEL(
      makeReq(url, { reason: 'Destino cerrado por inventario' }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(200);
    const call = rpcCalls.find((c) => c.name === 'cancel_transfer')!;
    expect(call.args.p_reason).toBe('Destino cerrado por inventario');
  });

  it('identidad forjada en el body → 400 (contrato .strict())', async () => {
    const res = await POST_CANCEL(
      makeReq(url, { p_user_id: '99999999-9999-4999-8999-999999999999', origin_store_id: DEST }) as any,
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect(rpcCalls.filter((c) => c.name === 'cancel_transfer')).toHaveLength(0);
  });

  it('sin membresía en el ORIGEN → 403 y la RPC NO se ejecuta', async () => {
    sessionState.value = memberOf([DEST]); // miembro del destino, NO del origen
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(403);
    expect(rpcCalls.filter((c) => c.name === 'cancel_transfer')).toHaveLength(0);
  });

  it('transferencia inexistente → 404', async () => {
    transferRow.value = null;
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(404);
  });

  it('estado distinto de PENDIENTE → 409 y la RPC NO se ejecuta', async () => {
    transferRow.value = { id: TRANSFER_ID, origin_store_id: ORIGIN, status: 'CONFIRMADA' };
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(409);
    expect(rpcCalls.filter((c) => c.name === 'cancel_transfer')).toHaveLength(0);
  });

  it('la RPC re-valida y rechaza (carrera de estado) → 409 propagado', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_TRANSFER_NOT_PENDING' } };
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(409);
  });

  it('la RPC rechaza autorización (carrera de membresía) → 403 propagado', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_UNAUTHORIZED' } };
    const res = await POST_CANCEL(makeReq(url, {}) as any, sessionState.value);
    expect(res.status).toBe(403);
  });
});
