/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — Línea C: contrato funcional de la
 * puerta de corrección tributaria PATCH /api/transactions/[id]/taxes
 * (POS post-venta residual — update_transaction_taxes H0-R §9.4).
 *
 * Drive del REAL handler (patrón pos-undo-route.test.ts):
 *  · Actor SIEMPRE de la sesión: la RPC resuelve v_actor := auth.uid() —
 *    la puerta ejecuta con el JWT del usuario; ningún campo del body
 *    (user_id/store_id/importes) es aceptado (.strict()).
 *  · Autorización espejo de la RPC: admin global O canManageStore EN LA
 *    TIENDA de la transacción (leída de la fila, nunca del cliente).
 *  · Estados: solo pending/completed (422 en otro estado).
 *  · Semántica contable preservada: solo ids + motivo viajan; el cálculo
 *    vive en la RPC (recálculo desde tax_configurations, PT002, auditoría).
 *  · Traducción de códigos estables de la RPC (403/404/422/400).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const PATCH_TAXES = (await import('@/app/api/transactions/[id]/taxes/route')).PATCH;

const ACTOR = '11111111-1111-4111-8111-111111111111';
const TX_ID = '22222222-2222-4222-8222-222222222222';
const STORE_1 = '33333333-3333-4333-8333-333333333333';
const STORE_2 = '44444444-4444-4444-8444-444444444444';
const TAX_ID = '55555555-5555-4555-8555-555555555555';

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
const txRow = { value: null as any };

const sessionClient = {
  rpc: (name: string, args: any) => {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcResult.value);
  },
  from: () => ({
    select: () => ({
      eq: () => ({
        single: () =>
          txRow.value
            ? Promise.resolve({ data: txRow.value, error: null })
            : Promise.resolve({ data: null, error: { message: 'not found' } }),
      }),
    }),
  }),
};
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => sessionClient,
}));

function managerOf(storeId: string, role = 'manager'): any {
  return {
    user: {
      id: ACTOR,
      role: 'user',
      memberships: [{ store_id: storeId, role, status: 'active' }],
    },
  };
}

function makeReq(body: any): NextRequest {
  return {
    method: 'PATCH',
    headers: new Map([['x-forwarded-for', '127.0.0.1']]),
    json: async () => body,
    url: `http://localhost:3000/api/transactions/${TX_ID}/taxes`,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  rpcResult.value = { data: true, error: null };
  txRow.value = { store_id: STORE_1, status: 'completed' };
  sessionState.value = managerOf(STORE_1);
});

describe('PATCH /api/transactions/[id]/taxes — puerta de corrección tributaria (PILOT-009 Línea C)', () => {
  it('manager de la tienda de la venta ajusta → 200; solo ids + motivo viajan a la RPC', async () => {
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'Corrección de IT por auditoría' }), sessionState.value);
    expect(res.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      name: 'update_transaction_taxes',
      args: {
        p_transaction_id: TX_ID,
        p_applied_taxes: [{ id: TAX_ID }],
        p_reason: 'Corrección de IT por auditoría',
      },
    });
  });

  it('admin global (sin membresía) puede ajustar — espejo de is_admin() de la RPC', async () => {
    sessionState.value = { user: { id: ACTOR, role: 'admin', memberships: [] } };
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [], reason: 'Quitar impuestos' }), sessionState.value);
    expect(res.status).toBe(200);
    expect(rpcCalls[0].args.p_applied_taxes).toEqual([]);
  });

  it('clerk de la tienda → 403 (la RPC exige admin/manager/encargado EN ESA tienda)', async () => {
    sessionState.value = managerOf(STORE_1, 'clerk');
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('ERR_UNAUTHORIZED');
    expect(rpcCalls).toHaveLength(0);
  });

  it('manager de OTRA tienda (BOLA) → 403, RPC no alcanzada', async () => {
    sessionState.value = managerOf(STORE_2); // membresía en otra tienda
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('venta anulada (voided) → 422 ERR_TRANSACTION_STATE sin tocar la RPC', async () => {
    txRow.value = { store_id: STORE_1, status: 'voided' };
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('ERR_TRANSACTION_STATE');
    expect(rpcCalls).toHaveLength(0);
  });

  it('venta inexistente → 404', async () => {
    txRow.value = null;
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(404);
  });

  it('identidad/importes forjados en el body → 400 (.strict())', async () => {
    const res = await PATCH_TAXES(
      makeReq({
        appliedTaxIds: [TAX_ID],
        reason: 'x',
        user_id: '99999999-9999-4999-8999-999999999999',
        store_id: STORE_2,
        total_amount: 1,
        tax_amount: 0,
      }),
      sessionState.value,
    );
    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
  });

  it('motivo vacío → 400 (contrato: 1..500)', async () => {
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [], reason: '   ' }), sessionState.value);
    expect(res.status).toBe(400);
  });

  it('id de impuesto no-UUID → 400', async () => {
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: ['no-uuid'], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(400);
  });

  it('la RPC rechaza PT002 (total < pagos) → 422 ERR_TOTAL_BELOW_PAYMENTS', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_TOTAL_BELOW_PAYMENTS: new_total=10 < paid=50' } };
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('ERR_TOTAL_BELOW_PAYMENTS');
  });

  it('la RPC rechaza impuesto invisible para la tienda → 400 ERR_APPLIED_TAX_INVALID', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_APPLIED_TAX_INVALID' } };
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ERR_APPLIED_TAX_INVALID');
  });

  it('la RPC re-valida autorización (carrera de membresía) → 403 propagado', async () => {
    rpcResult.value = { data: null, error: { message: 'ERR_UNAUTHORIZED' } };
    const res = await PATCH_TAXES(makeReq({ appliedTaxIds: [TAX_ID], reason: 'x' }), sessionState.value);
    expect(res.status).toBe(403);
  });
});
