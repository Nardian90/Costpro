/**
 * ADNEGOCIO-SEC-B8-VOID-POLICY-C — contrato funcional de la ruta
 * POST /api/pos/undo (B-8 MODELO C, Nivel 1 — POS Undo server-side).
 *
 * Drive del REAL POST handler con mocks del cliente admin (mismo patrón
 * que reverse-route-recovery.test.ts):
 *  - el actor SIEMPRE es la sesión (p_user_id = session.user.id); ningún
 *    campo del body puede sustituirlo;
 *  - la DECISIÓN la toma can_pos_undo_transaction ANTES de ejecutar
 *    void_transaction (boundary; la RPC sigue siendo la última barrera);
 *  - códigos estables: 404 no encontrada · 409 ya anulada · 422 estado no
 *    elegible · 403 venta ajena / ventana expirada / rol POS requerido;
 *  - sin confirmaciones falsas: el error de la RPC se propaga como error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST as POS_UNDO } from '@/app/api/pos/undo/route';

const sessionState = {
  value: {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      role: 'clerk',
      memberships: [{ store_id: 'store-1', role: 'clerk', status: 'active' }],
    },
  } as any,
};

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));

const rpcCalls: Array<{ name: string; args: any }> = [];
const txState = {
  value: {
    store_id: 'store-1',
    status: 'completed',
    seller_id: '11111111-1111-4111-8111-111111111111',
    created_at: new Date(Date.now() - 10_000).toISOString(), // edad 10 s
  } as any,
};
const canUndoState = { value: true as boolean };
const boundaryErrorState = { value: null as { message: string } | null };
const rpcResult = { value: { data: null as any, error: null as any } };

const mockAdminClient = {
  rpc: (name: string, args: any) => {
    rpcCalls.push({ name, args });
    if (name === 'can_pos_undo_transaction') {
      if (boundaryErrorState.value) {
        return Promise.resolve({ data: null, error: boundaryErrorState.value });
      }
      return Promise.resolve({ data: canUndoState.value, error: null });
    }
    return Promise.resolve(rpcResult.value);
  },
  from: () => ({
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: txState.value, error: null }),
      }),
    }),
  }),
};
vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdminSafe: () => mockAdminClient }));

function makeReq(body: any): Request {
  return {
    method: 'POST',
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => body,
    url: 'http://localhost:3000/api/pos/undo',
  } as any;
}

const TX = '22222222-2222-4222-8222-222222222222';
const ACTOR = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  canUndoState.value = true;
  boundaryErrorState.value = null;
  rpcResult.value = { data: { status: 'success', transaction_id: TX }, error: null };
  txState.value = {
    store_id: 'store-1',
    status: 'completed',
    seller_id: ACTOR,
    created_at: new Date(Date.now() - 10_000).toISOString(),
  };
  sessionState.value = {
    user: { id: ACTOR, role: 'clerk', memberships: [{ store_id: 'store-1', role: 'clerk', status: 'active' }] },
  };
});

describe('POST /api/pos/undo — flujo autorizado', () => {
  it('clerk deshace su propia venta dentro de la ventana → 200 con resultado de la RPC', async () => {
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('success');

    // Orden de la puerta: boundary ANTES de la ejecución
    const boundaryIdx = rpcCalls.findIndex((c) => c.name === 'can_pos_undo_transaction');
    const execIdx = rpcCalls.findIndex((c) => c.name === 'void_transaction');
    expect(boundaryIdx).toBeGreaterThan(-1);
    expect(execIdx).toBeGreaterThan(boundaryIdx);

    // El actor es la sesión — nunca un campo del body
    expect(rpcCalls[execIdx].args).toEqual({
      p_transaction_id: TX,
      p_reason: 'Venta errónea de prueba',
      p_user_id: ACTOR,
    });
    expect(rpcCalls[boundaryIdx].args).toEqual({ p_transaction_id: TX, p_actor: ACTOR });
  });

  it('campos de identidad forjados en el body → 400 (contrato .strict())', async () => {
    const res = await POS_UNDO(makeReq({
      transactionId: TX,
      reason: 'Venta errónea de prueba',
      user_id: '99999999-9999-4999-8999-999999999999',
      seller_id: '99999999-9999-4999-8999-999999999999',
      store_id: 'otra-tienda',
    }));
    expect(res.status).toBe(400);
    // La RPC jamás se alcanzó — nada ejecutado
    expect(rpcCalls.filter((c) => c.name === 'void_transaction')).toHaveLength(0);
  });
});

describe('POST /api/pos/undo — denegaciones con código estable', () => {
  it('venta inexistente → 404 ERR_TX_NOT_FOUND', async () => {
    txState.value = null;
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('ERR_TX_NOT_FOUND');
  });

  it('venta ya anulada (boundary false) → 409 ERR_ALREADY_VOIDED', async () => {
    canUndoState.value = false;
    txState.value = { ...txState.value, status: 'voided' };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ERR_ALREADY_VOIDED');
    expect(rpcCalls.filter((c) => c.name === 'void_transaction')).toHaveLength(0);
  });

  it('venta ajena (boundary false, seller ≠ actor) → 403 ERR_NOT_SELLER', async () => {
    canUndoState.value = false;
    txState.value = { ...txState.value, seller_id: '99999999-9999-4999-8999-999999999999' };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_NOT_SELLER');
  });

  it('ventana expirada (edad 301 s, boundary false) → 403 ERR_UNDO_WINDOW_EXPIRED', async () => {
    canUndoState.value = false;
    txState.value = { ...txState.value, created_at: new Date(Date.now() - 301_000).toISOString() };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_UNDO_WINDOW_EXPIRED');
  });

  it('fecha futura (edad −60 s, boundary false) → 403 (inconsistente, no ventana)', async () => {
    canUndoState.value = false;
    txState.value = { ...txState.value, created_at: new Date(Date.now() + 60_000).toISOString() };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_UNDO_WINDOW_INVALID');
  });

  it('rol sin privilegio POS (boundary false, todo lo demás válido) → 403 ERR_POS_ROLE_REQUIRED', async () => {
    canUndoState.value = false;
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_POS_ROLE_REQUIRED');
  });

  it('boundary en error de DB → 500 sin ejecutar nada (fail-closed)', async () => {
    boundaryErrorState.value = { message: 'connection lost' };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(500);
    expect(rpcCalls.filter((c) => c.name === 'void_transaction')).toHaveLength(0);
  });
});

describe('POST /api/pos/undo — la RPC es la última barrera', () => {
  it('ERR_ALREADY_VOIDED de la RPC (carrera tras el boundary) → 409, sin éxito falso', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_ALREADY_VOIDED' } };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ERR_ALREADY_VOIDED');
  });

  it('ERR_UNAUTHORIZED de la RPC (política Nivel 1) → 403, sin éxito falso', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_UNAUTHORIZED: POS undo requiere venta propia, dentro de la ventana de 5 minutos y rol operativo POS en la tienda' } };
    const res = await POS_UNDO(makeReq({ transactionId: TX, reason: 'Venta errónea de prueba' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_UNAUTHORIZED');
  });

  it('payload inválido (sin motivo / UUID mal formado) → 400 sin tocar la DB', async () => {
    const noReason = await POS_UNDO(makeReq({ transactionId: TX }));
    expect(noReason.status).toBe(400);
    const badUuid = await POS_UNDO(makeReq({ transactionId: 'no-soy-uuid', reason: 'Venta errónea de prueba' }));
    expect(badUuid.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });
});
