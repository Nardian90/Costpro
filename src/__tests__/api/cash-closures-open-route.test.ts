/**
 * MISIÓN CP-CASH-OPENING-001 + F6d (ADNEGOCIO-GW-F6D-001) — POST /api/cash-closures/open.
 *
 * Drive del handler REAL: la apertura de turno pasa por el RPC autoritativo
 * open_cash_shift (service_role) con validación Zod, CSRF, rate-limit y
 * mapeo explícito de los códigos de negocio del RPC:
 *   · PGRST202 (RPC ausente) → FALLBACK LEGADO SERVER-SIDE (F6d): la propia
 *     ruta ejecuta el INSERT con user_id de la SESIÓN + autorización de rol de
 *     caja + auditoría con actor — el NAVEGADOR ya no inserta jamás (antes:
 *     501 {fallback:true} → INSERT desde el cliente bajo RLS). El turno abre
 *     igual (degradación, no bloqueo) y la respuesta trae via:'legacy'.
 *   · ERR_SHIFT_ALREADY_OPEN → 409 (un solo turno pendiente por tienda).
 *   · ERR_OPENING_DIFFERENCE_NOTE_REQUIRED → 422 (diferencia contado vs
 *     libro físico exige causa ≥ 10 caracteres).
 *   · ERR_EXCHANGE_RATE_UNAVAILABLE → 409 (apertura en USD sin tasa).
 *   · ERR_FORBIDDEN_ROLE / ERR_UNAUTHORIZED → 403.
 *   · Éxito → 200 con el resultado del RPC (counted/expected/diferencias).
 * Cero conexiones reales: el admin client es un mock capturador.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const sessionState = {
  value: { user: { id: 'user-1', role: 'manager', memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }] } } as any,
};

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));
vi.mock('@/lib/csrf', () => ({ validateOrigin: vi.fn(() => true) }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock('@/lib/observability', () => ({ withTracing: (fn: any) => fn }));
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: vi.fn(() => adminClient),
}));

// ── Mock capturador del admin client (service_role) ──
const rpcCalls: Array<Record<string, unknown>> = [];
let rpcResult: { data: unknown; error: unknown } = { data: { status: 'success' }, error: null };

// Cadena PostgREST del fallback legado (from('cash_closures')/audit_logs).
const insertCalls: Array<{ table: string; payload: Record<string, unknown> }> = [];
let insertResult: { data: unknown; error: unknown } = { data: { id: 'cc-1' }, error: null };

const adminClient = {
  rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return rpcResult;
  }),
  from: vi.fn((table: string) => {
    if (table === 'cash_closures') {
      return {
        insert: (payload: Record<string, unknown>) => {
          insertCalls.push({ table, payload });
          return {
            select: () => ({
              single: async () => insertResult,
            }),
          };
        },
      };
    }
    if (table === 'audit_logs') {
      return {
        insert: vi.fn(async (payload: Record<string, unknown>) => {
          insertCalls.push({ table, payload });
          return { error: null };
        }),
      };
    }
    return {};
  }),
};

import { POST } from '@/app/api/cash-closures/open/route';

const STORE = '11111111-1111-1111-1111-111111111111';

function jsonReq(body: unknown) {
  return new Request('http://localhost/api/cash-closures/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
  rpcCalls.length = 0;
  insertCalls.length = 0;
  rpcResult = { data: { status: 'success' }, error: null };
  insertResult = { data: { id: 'cc-1' }, error: null };
  // Membresía del actor sobre STORE (el fallback F6d valida rol de caja
  // EN LA RUTA; el camino RPC lo valida dentro del propio RPC mockeado).
  sessionState.value = {
    user: { id: 'user-1', role: 'manager', memberships: [{ store_id: STORE, role: 'manager', status: 'active' }] },
  };
});

describe('CP-CASH-OPENING-001 · /api/cash-closures/open — validación y mapeo de errores', () => {
  it('cuerpo válido → llama a open_cash_shift con el actor de sesión y devuelve 200', async () => {
    const res = await POST(jsonReq({
      store_id: STORE,
      counted_cup: 3000,
      counted_usd: 100,
      opening_note: 'Turno matutino',
      difference_note: 'Faltan billetes por entrega no registrada',
      idempotency_key: 'open-abc-123',
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'success' });
    expect(rpcCalls.length).toBe(1);
    expect(rpcCalls[0].fn).toBe('open_cash_shift');
    expect(rpcCalls[0].args).toMatchObject({
      p_store_id: STORE,
      p_opening_balance_cup: 3000,
      p_opening_balance_usd: 100,
      p_opening_note: 'Turno matutino',
      p_difference_note: 'Faltan billetes por entrega no registrada',
      p_idempotency_key: 'open-abc-123',
      p_user_id: 'user-1',
    });
  });

  it('store_id no-uuid / negativos / 3 decimales → 400 sin tocar el RPC', async () => {
    for (const bad of [
      { store_id: 'no-uuid', counted_cup: 100 },
      { store_id: STORE, counted_cup: -1 },
      { store_id: STORE, counted_cup: 10.005 },
    ]) {
      const res = await POST(jsonReq(bad));
      expect(res.status).toBe(400);
    }
    expect(rpcCalls.length).toBe(0);
  });

  it('counted_usd omitido → default 0 en el RPC (apertura solo CUP)', async () => {
    await POST(jsonReq({ store_id: STORE, counted_cup: 500 }));
    expect(rpcCalls[0].args).toMatchObject({ p_opening_balance_cup: 500, p_opening_balance_usd: 0 });
  });

  it('ERR_SHIFT_ALREADY_OPEN → 409 con mensaje accionable (un turno por tienda)', async () => {
    rpcResult = { data: null, error: { message: 'ERR_SHIFT_ALREADY_OPEN: ya existe un turno pendiente (abierto 2026-10-26)' } };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 500 }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('Ya existe un turno pendiente');
  });

  it('ERR_OPENING_DIFFERENCE_NOTE_REQUIRED → 422 (diferencia vs libro exige causa)', async () => {
    rpcResult = {
      data: null,
      error: { message: 'ERR_OPENING_DIFFERENCE_NOTE_REQUIRED: lo contado difiere del saldo del libro (CUP 0, USD 0) — documente la causa autorizada de la diferencia' },
    };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 3000 }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe('ERR_OPENING_DIFFERENCE_NOTE_REQUIRED');
    expect(body.error).toContain('documente la causa');
  });

  it('ERR_EXCHANGE_RATE_UNAVAILABLE → 409 (USD sin tasa configurada)', async () => {
    rpcResult = { data: null, error: { message: 'ERR_EXCHANGE_RATE_UNAVAILABLE: configure la tasa USD de la tienda' } };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 0, counted_usd: 50 }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('tasa USD');
  });

  it('ERR_FORBIDDEN_ROLE → 403 (sin rol de caja en la tienda)', async () => {
    rpcResult = { data: null, error: { message: 'ERR_FORBIDDEN_ROLE: requiere admin, manager, encargado o clerk en la tienda' } };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 500 }));
    expect(res.status).toBe(403);
  });
});

describe('F6d (ADNEGOCIO-GW-F6D-001) · /api/cash-closures/open — fallback legado SERVER-SIDE', () => {
  const PGRST202 = {
    data: null,
    error: { code: 'PGRST202', message: 'Could not find the function public.open_cash_shift in the schema cache' },
  };

  it('PGRST202 → la RUTA inserta el turno legado con user_id de sesión y auditoría → 200 via:legacy', async () => {
    rpcResult = PGRST202;
    // get_cash_shift_expected también puede fallar en entornos sin migración.
    const res = await POST(jsonReq({
      store_id: STORE,
      counted_cup: 2500,
      counted_usd: 10,
      opening_note: 'Apertura de contigencia',
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.via).toBe('legacy');
    expect(body.success).toBe(true);

    const insert = insertCalls.find((c) => c.table === 'cash_closures');
    expect(insert).toBeDefined();
    expect(insert!.payload).toMatchObject({
      store_id: STORE,
      user_id: 'user-1', // SESIÓN, no body
      declared_cash: 2500,
      opening_balance: 2500,
      opening_balance_cup: 2500,
      opening_balance_usd: 10,
      declared_cash_usd: 10,
      declared_vouchers: 0,
      declared_total: 2500,
      system_expected_total: 0,
      difference: 0,
      status: 'pendiente',
      notes: 'Apertura de contigencia',
    });
    expect(insert!.payload).not.toHaveProperty('closed_at');

    const audit = insertCalls.find((c) => c.table === 'audit_logs');
    expect(audit).toBeDefined();
    expect(audit!.payload).toMatchObject({
      user_id: 'user-1',
      store_id: STORE,
      action: 'cash_shift_opened_legacy_fallback',
      table_name: 'cash_closures',
    });
  });

  it('PGRST202 sin membresía ni rol de caja en la tienda → 403, NINGÚN insert', async () => {
    rpcResult = PGRST202;
    sessionState.value = {
      user: { id: 'user-2', role: 'customer', memberships: [{ store_id: 'otra-tienda', role: 'clerk', status: 'active' }] },
    };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 100 }));
    expect(res.status).toBe(403);
    expect(insertCalls.filter((c) => c.table === 'cash_closures')).toHaveLength(0);
  });

  it('PGRST202 con get_cash_shift_expected disponible → diferencias calculadas server-side (contado − libro)', async () => {
    rpcResult = PGRST202;
    // Primera llamada RPC (open_cash_shift) falla; la segunda
    // (get_cash_shift_expected) devuelve libro físico CUP 2400 / USD 0.
    let call = 0;
    adminClient.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      call += 1;
      rpcCalls.push({ fn, args });
      if (call === 1) return PGRST202 as never;
      return {
        data: { physical_cash: { CUP: 2400, USD: 0 }, expected_cash: 3000, expected_cash_usd: 0 },
        error: null,
      } as never;
    });
    try {
      const res = await POST(jsonReq({
        store_id: STORE,
        counted_cup: 2500,
        counted_usd: 0,
        opening_note: 'Nota',
        difference_note: 'Faltan billetes del cambio de turno anterior',
      }));
      expect(res.status).toBe(200);
      expect((await res.json()).via).toBe('legacy');
      const insert = insertCalls.find((c) => c.table === 'cash_closures');
      expect(insert!.payload).toMatchObject({
        opening_difference_cup: 100, // 2500 − 2400 (libro físico, no esperado canónico)
        opening_difference_usd: null,
        opening_difference_note: 'Faltan billetes del cambio de turno anterior',
      });
      expect(String(insert!.payload.notes)).toContain('[APERTURA CON DIFERENCIA DOCUMENTADA]');
    } finally {
      adminClient.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return rpcResult;
      });
    }
  });

  it('PGRST202 + índice único (23505, turno ya abierto) → 409 con el mensaje amigable histórico', async () => {
    rpcResult = PGRST202;
    insertResult = {
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    };
    const res = await POST(jsonReq({ store_id: STORE, counted_cup: 500 }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('Ya existe un turno pendiente para esta tienda');
  });
});
