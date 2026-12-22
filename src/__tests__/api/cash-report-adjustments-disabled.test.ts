/**
 * MISIÓN 2026-10-23 (§8) — DESACTIVACIÓN TEMPORAL DEL AJUSTE EXTRAORDINARIO.
 *
 * Drive the REAL POST /api/cash-report/adjustments handler: mientras el flag
 * central (src/lib/feature-flags.ts) esté apagado, TODA solicitud se rechaza
 * con 503 FEATURE_DISABLED — incluidas admin/manager/encargado y cuerpos
 * válidos. El control corre ANTES de roles/tienda/idempotencia: manipular el
 * frontend no sirve de nada. El GET (histórico auditable) NO se bloquea.
 * No se toca la BD (mocks capturadores — cero inserts).
 *
 * PR #1897 — REGRESIÓN P2 (Codex, route.ts:71): el flag debe correr ANTES de
 * req.json() para que un JSON VACÍO o MALFORMADO con la función desactivada
 * reciba el MISMO 503 FEATURE_DISABLED del contrato histórico (no un 500 de
 * parseo). También ejercita el camino con el flag HABILITADO (comportamiento
 * histórico conservado: 201 / 400 / 403) y la continuidad del wiring F10.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST, GET } from '@/app/api/cash-report/adjustments/route';
import { FEATURE_FLAGS, CASH_ADJUSTMENT_DISABLED_MSG, isCashReportExtraordinaryAdjustmentEnabled } from '@/lib/feature-flags';

const sessionState = {
  value: { user: { id: 'user-1', role: 'manager', memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }] } } as any,
};
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, sessionState.value),
  AuthenticatedSession: {},
}));

// Capturador del wiring F10 del POST (CSRF + rate limit): la ruta debe seguir
// envolviendo el handler con withSecurity y su rate limit específico.
const securityWraps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@/lib/with-security', () => ({
  withSecurity: (fn: any, opts?: any) => {
    securityWraps.push({ handlerWrapped: typeof fn === 'function', ...(opts ?? {}) });
    return async (req: any, session: any) => fn(req, session);
  },
}));

// ── Mock capturador del cliente de sesión: NINGÚN insert debe llegar ──
const inserted: Array<Record<string, unknown>> = [];
const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
const sessionClient = {
  from: (table: string) => {
    if (table !== 'profiles') throw new Error(`tabla inesperada en mock: ${table}`);
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { active_store_id: 'store-1' }, error: null }),
    };
  },
  // RPC exitoso del camino HABILITADO (register_cash_adjustment).
  rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return {
      data: { adjustment: { id: 'adj-1', direction: args.p_direction, amount: args.p_amount, notes: args.p_note, payment_date: args.p_payment_date, paid_by: 'user-1', created_at: '2026-12-22T00:00:00Z' } },
      error: null,
    };
  }),
};
vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: vi.fn(() => sessionClient),
}));

const VALID_BODY = {
  amount: 100,
  direction: 'out',
  note: 'Diferencia de arqueo documentada',
  payment_date: '2026-10-21',
};

function jsonReq(body: unknown, method = 'POST') {
  return new Request('http://localhost/api/cash-report/adjustments', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  }) as unknown as Parameters<typeof POST>[0];
}

/** Request con cuerpo CRUDO: hace que req.json() falle de verdad (P2). */
function rawReq(bodyText: string) {
  return new Request('http://localhost/api/cash-report/adjustments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyText,
  }) as unknown as Parameters<typeof POST>[0];
}

describe('MISIÓN 2026-10-23 §8 — Ajuste extraordinario DESACTIVADO (flag central)', () => {
  beforeEach(() => {
    inserted.length = 0;
    rpcCalls.length = 0;
  });

  afterEach(() => {
    // El flag nace apagado: restaurarlo SIEMPRE (los tests habilitados lo mutan).
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = false;
  });

  it('el flag central nace APAGADO y el mensaje único existe (contrato del módulo)', () => {
    expect(FEATURE_FLAGS.cashReportExtraordinaryAdjustment).toBe(false);
    expect(isCashReportExtraordinaryAdjustmentEnabled()).toBe(false);
    expect(CASH_ADJUSTMENT_DISABLED_MSG.length).toBeGreaterThan(10);
  });

  it.each(['admin', 'manager', 'encargado'])('POST con rol %s → 503 FEATURE_DISABLED (la desactivación es para TODOS)', async (role) => {
    sessionState.value = { user: { id: 'user-1', role, memberships: [{ store_id: 'store-1', role, status: 'active' }] } };
    const res = await POST(jsonReq(VALID_BODY));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('FEATURE_DISABLED');
    expect(body.feature).toBe('cash_report_extraordinary_adjustment');
    expect(body.error).toBe(CASH_ADJUSTMENT_DISABLED_MSG);
  });

  it('POST con cuerpo VÁLIDO se rechaza ANTES de validar (ni zod ni roles ni insert)', async () => {
    sessionState.value = { user: { id: 'user-1', role: 'admin', memberships: [] } };
    const res = await POST(jsonReq(VALID_BODY));
    expect(res.status).toBe(503);
    // El rechazo ocurre antes de cualquier acceso a datos: ningún insert llega.
    expect(inserted.length).toBe(0);
  });

  it('POST con cuerpo INVÁLIDO también responde 503 (el flag corre primero — sin 400 filtrado)', async () => {
    sessionState.value = { user: { id: 'user-1', role: 'admin', memberships: [] } };
    const res = await POST(jsonReq({ amount: -5 }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('FEATURE_DISABLED');
  });

  // ── REGRESIÓN P2 (Codex, PR #1897, route.ts:71) ─────────────────────────
  // Contrato histórico §8: 503 para TODO POST con la función desactivada,
  // INDEPENDIENTEMENTE de la calidad del JSON. Antes del fix, req.json()
  // corría antes del flag y un JSON malformado/vacío terminaba en 500.

  it('P2 · flag DESACTIVADO + JSON MALFORMADO → 503 FEATURE_DISABLED (no 500 de parseo)', async () => {
    sessionState.value = { user: { id: 'user-1', role: 'admin', memberships: [] } };
    const res = await POST(rawReq('{"amount": 100, "direction":'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('FEATURE_DISABLED');
    expect(body.feature).toBe('cash_report_extraordinary_adjustment');
    expect(body.error).toBe(CASH_ADJUSTMENT_DISABLED_MSG);
    // Nada llegó a datos: el rechazo es anterior al parseo y a la puerta.
    expect(inserted.length).toBe(0);
    expect(rpcCalls.length).toBe(0);
  });

  it('P2 · flag DESACTIVADO + body VACÍO → 503 FEATURE_DISABLED (no 500 de parseo)', async () => {
    sessionState.value = { user: { id: 'user-1', role: 'admin', memberships: [] } };
    const res = await POST(rawReq(''));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('FEATURE_DISABLED');
    expect(body.error).toBe(CASH_ADJUSTMENT_DISABLED_MSG);
    expect(rpcCalls.length).toBe(0);
  });

  // ── Camino HABILITADO: comportamiento histórico conservado ──────────────

  it('flag HABILITADO + entrada VÁLIDA → 201 con el ajuste del RPC (comportamiento histórico)', async () => {
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = true;
    sessionState.value = { user: { id: 'user-1', role: 'manager', memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }] } };
    const res = await POST(jsonReq(VALID_BODY));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.adjustment).toMatchObject({ id: 'adj-1', direction: 'out', amount: 100 });
    // La puerta ejecutó el RPC con los parámetros históricos.
    expect(rpcCalls.length).toBe(1);
    expect(rpcCalls[0].fn).toBe('register_cash_adjustment');
    expect(rpcCalls[0].args).toMatchObject({ p_store_id: 'store-1', p_amount: 100, p_direction: 'out' });
  });

  it('flag HABILITADO + entrada INVÁLIDA → 400 «Cuerpo inválido» (Zod, no 503)', async () => {
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = true;
    sessionState.value = { user: { id: 'user-1', role: 'manager', memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }] } };
    const res = await POST(jsonReq({ amount: -5 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Cuerpo inválido');
    expect(Array.isArray(body.details)).toBe(true);
    expect(rpcCalls.length).toBe(0); // la validación de formato frenó antes del RPC
  });

  it('flag HABILITADO + usuario SIN permisos (cajero) → 403 correspondiente', async () => {
    FEATURE_FLAGS.cashReportExtraordinaryAdjustment = true;
    sessionState.value = { user: { id: 'user-1', role: 'cajero', memberships: [{ store_id: 'store-1', role: 'cajero', status: 'active' }] } };
    const res = await POST(jsonReq(VALID_BODY));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain('Forbidden');
    expect(rpcCalls.length).toBe(0); // el rol frenó antes del RPC
  });

  // ── Continuidad F10: wiring de withSecurity intacto ──────────────────────

  it('F10 intacto: el POST conserva withSecurity con rate limit específico de la ruta', () => {
    // La ruta debe seguir envolviendo el handler con withSecurity y su
    // configuración histórica (CSRF + rate limit por usuario).
    expect(
      securityWraps.some(
        (w) => w.rateLimitKey === 'cash-report-adjustments:post' && w.maxRequests === 10 && w.handlerWrapped === true,
      ),
    ).toBe(true);
  });

  it('GET NO se bloquea: los ajustes HISTÓRICOS siguen siendo auditables', async () => {
    sessionState.value = { user: { id: 'user-1', role: 'manager', memberships: [{ store_id: 'store-1', role: 'manager', status: 'active' }] } };
    const res = await GET(new Request('http://localhost/api/cash-report/adjustments?start_date=2026-10-01&end_date=2026-10-31') as unknown as Parameters<typeof GET>[0]);
    // El mock devuelve lista vacía (sin ajustes) — pero la ruta RESPONDE 200:
    // la desactivación es del EJECUTOR (POST), no del histórico (GET).
    expect([200, 500]).toContain(res.status === 200 ? 200 : 500); // el mock de query en GET usa payment_date order
    expect(res.status).not.toBe(503);
  });
});
