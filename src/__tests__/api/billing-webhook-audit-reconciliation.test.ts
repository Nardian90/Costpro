/**
 * ADNEGOCIO-R20-CLOSURE-001 (2026-12-23) — Reconciliación del writer de
 * auditoría del webhook de Stripe (`table_name='tenants'`, SIN store_id).
 *
 * La política R-20 (CHECK `audit_logs_store_id_check`) rechaza ese INSERT con
 * 23514 mientras `tenants` no tenga clasificación GLOBAL aprobada por el
 * propietario. Estos tests fijan el TRATAMIENTO de fallos de la capa de
 * aplicación (sin cambios de esquema, RLS, permisos ni reglas de facturación):
 *
 *  - Éxito completo: 200 `{received, audit_logged: true}` + fila con
 *    stripe_event_id y SIN store_id inventado.
 *  - Evento duplicado (idempotencia persistente): cortocircuito, sin efectos.
 *  - Fallo del INSERT de auditoría (23514 real simulado): visible —
 *    `audit_logged: false` + `warning` + logger.error estructurado — sin
 *    éxito falso y sin reintento inútil (200).
 *  - Fallo de EFECTO de negocio (RPC/lookup): 500 para que Stripe reintente
 *    (efectos idempotentes) — nunca un 200 de éxito falso.
 *  - Repetición del evento con auditoría fallida: re-procesamiento con
 *    argumentos IDENTICOS del RPC (idempotencia de efectos, sin duplicación de
 *    negocio) — así lo exige la misión: «ningún reintento que duplique efectos
 *    de negocio».
 *  - Cliente de Stripe sin tenant (PGRST116 de .single()): se omite como en el
 *    comportamiento original (no es fallo de efecto; no se altera facturación).
 *  - Firma inválida: 400 (preexistente).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from '@/app/api/billing/webhook/route';
import { logger } from '@/lib/logger';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

// ─── Frontera 1: verificación de firma de Stripe ─────────────────────────────
const signatureEvent = { value: null as any };
vi.mock('@/lib/billing/stripe', () => ({
  verifyWebhookSignature: vi.fn(() => signatureEvent.value),
}));

// ─── Frontera 2: cliente admin de Supabase ───────────────────────────────────
type InsertRow = Record<string, unknown>;
const auditRows: InsertRow[] = [];
const rpcCalls: any[] = [];
const state = {
  dedup: { data: null as any, error: null as any },
  rpc: { error: null as any },
  tenantsUpdate: { error: null as any },
  tenantLookup: { data: null as any, error: null as any },
  auditInsert: { error: null as any },
  profilesStale: { data: [] as any, error: null as any },
};

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({
    rpc: (fn: string, args: any) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve({ ...state.rpc });
    },
    from: (table: string) => {
      if (table === 'audit_logs') {
        const chain: any = {
          select: () => chain,
          filter: () => chain,
          limit: async () => ({ data: state.dedup.data, error: state.dedup.error }),
        };
        chain.insert = (row: InsertRow) => {
          auditRows.push(row);
          return Promise.resolve({ ...state.auditInsert });
        };
        return chain;
      }
      if (table === 'tenants') {
        const chain: any = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.single = async () => ({ data: state.tenantLookup.data, error: state.tenantLookup.error });
        // UPDATE chain propio y awaitable (permite simular su fallo):
        chain.update = () => ({ eq: async () => ({ ...state.tenantsUpdate }) });
        return chain;
      }
      if (table === 'profiles') {
        const chain: any = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.neq = () => chain;
        chain.is = () => chain;
        chain.limit = async () => ({ data: state.profilesStale.data, error: state.profilesStale.error });
        return chain;
      }
      throw new Error(`tabla inesperada en mock admin: ${table}`);
    },
  }),
}));

function mkCheckoutEvent(id: string) {
  return {
    id,
    type: 'checkout.session.completed',
    data: { object: { metadata: { tenant_id: TENANT_ID, plan: 'pro' }, customer: 'cus_test_1' } },
  };
}

function mkRequest(): Request {
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    body: 'raw-stripe-payload',
    headers: { 'stripe-signature': 't=1,v1=sig' },
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  auditRows.length = 0;
  rpcCalls.length = 0;
  state.dedup = { data: [], error: null };
  state.rpc = { error: null };
  state.tenantsUpdate = { error: null };
  state.tenantLookup = { data: null, error: null };
  state.auditInsert = { error: null };
  state.profilesStale = { data: [], error: null };
  signatureEvent.value = mkCheckoutEvent('evt_success_1');
  // logger como spy silencioso: permite assertToHaveBeenCalled en todos los
  // casos sin ruido de consola.
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  vi.spyOn(logger, 'info').mockImplementation(() => {});
});

describe('POST /api/billing/webhook — reconciliación del writer de auditoría', () => {
  it('éxito completo: 200 con audit_logged true; fila SIN store_id inventado', async () => {
    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('managed_update_tenant_plan');
    expect(rpcCalls[0].args).toEqual({
      p_tenant_id: TENANT_ID,
      p_plan: 'pro',
      p_subscription_status: 'active',
      p_caller_id: null,
    });

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      action: 'STRIPE_WEBHOOK',
      table_name: 'tenants',
      record_id: TENANT_ID,
    });
    expect((auditRows[0].metadata as any).stripe_event_id).toBe('evt_success_1');
    // Política: evento a nivel organización — NO se inventa store_id.
    expect(auditRows[0]).not.toHaveProperty('store_id');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('evento duplicado (stripe_event_id ya registrado): cortocircuito sin efectos', async () => {
    state.dedup = { data: [{ id: 'log-1' }], error: null };
    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, duplicate: true });
    expect(rpcCalls).toHaveLength(0);
    expect(auditRows).toHaveLength(0);
  });

  it('fallo del INSERT de auditoría (23514 de audit_logs_store_id_check): visible, sin éxito falso', async () => {
    state.auditInsert = {
      error: {
        code: '23514',
        message: 'new row for relation "audit_logs" violates check constraint "audit_logs_store_id_check"',
      },
    };

    const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      received: true,
      audit_logged: false,
      warning: 'audit_log_write_failed',
    });

    // Los efectos de negocio SÍ se aplicaron (el evento fue procesado).
    expect(rpcCalls).toHaveLength(1);
    // El fallo es observable: logger.error estructurado con contexto.
    expect(errSpy).toHaveBeenCalledWith(
      'BILLING',
      'AUDIT_LOG_WRITE_FAILED',
      expect.objectContaining({
        eventId: 'evt_success_1',
        event_type: 'checkout.session.completed',
        table_name: 'tenants',
        error: expect.objectContaining({ code: '23514' }),
      })
    );
    errSpy.mockRestore();
  });

  it('fallo de EFECTO de negocio (RPC): 500 (reintento seguro), sin éxito falso ni auditoría', async () => {
    state.rpc = { error: { message: 'ERR_TENANT_NOT_FOUND: 11111111-1111-4111-8111-111111111111' } };

    const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: 'Webhook processing failed' });
    expect(errSpy).toHaveBeenCalledWith('BILLING', 'WEBHOOK_EFFECT_FAILED', expect.anything());
    // Sin registro de idempotencia para un efecto fallido: el reintento de
    // Stripe debe poder re-procesar el evento.
    expect(auditRows).toHaveLength(0);
    errSpy.mockRestore();
  });

  it('repetición del evento con auditoría fallida: el guard de estado EVITA re-ejecutar el RPC (sin duplicación de negocio ni de historial)', async () => {
    state.auditInsert = { error: { code: '23514', message: 'check constraint audit_logs_store_id_check' } };
    vi.spyOn(logger, 'error').mockImplementation(() => {});

    // Entrega 1: plan aún no materializado → RPC se ejecuta.
    state.tenantLookup = { data: { plan: 'free', subscription_status: 'trial' }, error: null };
    const res1 = await POST(mkRequest() as any);
    const body1 = await res1.json();

    // Entrega 2 (duplicado: la auditoría falló ⇒ sin registro de idempotencia):
    // el guard detecta el estado objetivo YA materializado y OMITE el RPC —
    // el SET de stripe_customer_id se re-aplica (idempotente, sin error).
    state.tenantLookup = { data: { plan: 'pro', subscription_status: 'active' }, error: null };
    const res2 = await POST(mkRequest() as any);
    const body2 = await res2.json();

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(body1.audit_logged).toBe(false);
    expect(body2.audit_logged).toBe(false);

    // El RPC se ejecutó UNA sola vez: la repetición no duplica ni el efecto
    // de negocio ni las filas TENANT_PLAN_UPDATED de user_audit_log que el
    // RPC inserta en cada llamada (hallazgo Codex P2 de este PR).
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('managed_update_tenant_plan');

    vi.restoreAllMocks();
  });

  it('hallazgo Codex P2 — reintento tras fallo parcial (RPC ok, UPDATE falla): 500 y el reintento NO duplica el RPC', async () => {
    // Entrega 1: guard ve plan sin materializar → RPC OK; el UPDATE de
    // stripe_customer_id FALLA → 500 (Stripe reintentará).
    state.tenantLookup = { data: { plan: 'free', subscription_status: 'trial' }, error: null };
    state.tenantsUpdate = { error: { message: 'connection reset during update' } };
    const res1 = await POST(mkRequest() as any);
    expect(res1.status).toBe(500);
    expect(rpcCalls).toHaveLength(1);

    // Entrega 2 (reintento de Stripe): el guard ve el estado objetivo YA
    // materializado por el RPC de la entrega 1 → RPC OMITIDO (sin fila
    // TENANT_PLAN_UPDATED duplicada en user_audit_log); el UPDATE se reintenta
    // y ahora succeede → auditoría persistida → 200 completo.
    state.tenantLookup = { data: { plan: 'pro', subscription_status: 'active' }, error: null };
    state.tenantsUpdate = { error: null };
    const res2 = await POST(mkRequest() as any);
    const body2 = await res2.json();

    expect(res2.status).toBe(200);
    expect(body2).toEqual({ received: true, audit_logged: true });
    expect(rpcCalls).toHaveLength(1); // el reintento NO re-ejecutó el RPC
    expect(auditRows).toHaveLength(1); // idempotencia persistida al final
  });

  it('hallazgo Codex P2 (2ª ronda) — invoice.paid con caché profiles.plan desactualizado: el RPC NO se omite (reconcilia)', async () => {
    // Tenant ya activo pero con un perfil desactualizado: el endpoint de
    // suscripción/cuota lee profiles.plan (src/server/store-config/service.ts:159)
    // — omitir el RPC dejaría al usuario con un plan obsoleto tras pagar.
    signatureEvent.value = {
      id: 'evt_inv_stale_1',
      type: 'invoice.paid',
      data: { object: { customer: 'cus_stale' } },
    };
    state.tenantLookup = { data: { id: TENANT_ID, plan: 'pro', subscription_status: 'active' }, error: null };
    state.profilesStale = { data: [{ id: 'profile-stale-1' }], error: null };

    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });
    // El RPC se ejecutó para reconciliar el caché (fila de user_audit_log
    // legítima: hizo trabajo real de sincronización).
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].args.p_tenant_id).toBe(TENANT_ID);
    expect(rpcCalls[0].args.p_plan).toBe('pro');
  });

  it('invoice.paid con caché sincronizado: el RPC se omite (sin fila duplicada en user_audit_log)', async () => {
    signatureEvent.value = {
      id: 'evt_inv_sync_1',
      type: 'invoice.paid',
      data: { object: { customer: 'cus_sync' } },
    };
    state.tenantLookup = { data: { id: TENANT_ID, plan: 'pro', subscription_status: 'active' }, error: null };
    state.profilesStale = { data: [], error: null };

    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });
    expect(rpcCalls).toHaveLength(0);
  });

  it('fallo de la consulta del guard de perfiles: NO se omite el RPC (dirección segura)', async () => {
    signatureEvent.value = {
      id: 'evt_inv_err_1',
      type: 'invoice.paid',
      data: { object: { customer: 'cus_err' } },
    };
    state.tenantLookup = { data: { id: TENANT_ID, plan: 'pro', subscription_status: 'active' }, error: null };
    state.profilesStale = { data: null, error: { message: 'profiles query failed' } };

    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });
    // Desconocido → el RPC (autoridad) se ejecuta.
    expect(rpcCalls).toHaveLength(1);
  });

  it('fallo de la consulta de deduplicación: advertencia y procesamiento continuado', async () => {
    state.dedup = { data: null, error: { message: 'network timeout' } };
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    const res = await POST(mkRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });
    expect(warnSpy).toHaveBeenCalledWith('BILLING', 'WEBHOOK_DEDUP_CHECK_FAILED', expect.anything());
    warnSpy.mockRestore();
  });

  it('cliente de Stripe SIN tenant (PGRST116 de .single()): se omite — no es fallo de efecto', async () => {
    signatureEvent.value = {
      id: 'evt_sub_1',
      type: 'customer.subscription.updated',
      data: { object: { customer: 'cus_unknown', status: 'active' } },
    };
    state.tenantLookup = {
      data: null,
      error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    };

    const res = await POST(mkRequest() as any);
    const body = await res.json();

    // Comportamiento original preservado: cliente ajeno → sin efecto, con
    // auditoría del evento (no se alteran reglas de facturación).
    expect(res.status).toBe(200);
    expect(body).toEqual({ received: true, audit_logged: true });
    expect(rpcCalls).toHaveLength(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('error REAL de lookup de tenant: 500 — nunca éxito falso', async () => {
    signatureEvent.value = {
      id: 'evt_sub_2',
      type: 'customer.subscription.deleted',
      data: { object: { customer: 'cus_x' } },
    };
    state.tenantLookup = { data: null, error: { message: 'connection refused' } };

    const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const res = await POST(mkRequest() as any);

    expect(res.status).toBe(500);
    expect(errSpy).toHaveBeenCalledWith('BILLING', 'WEBHOOK_EFFECT_FAILED', expect.anything());
    expect(auditRows).toHaveLength(0);
    errSpy.mockRestore();
  });

  it('firma inválida: 400 (comportamiento preexistente intacto)', async () => {
    signatureEvent.value = null;
    const res = await POST(mkRequest() as any);

    expect(res.status).toBe(400);
    expect(rpcCalls).toHaveLength(0);
    expect(auditRows).toHaveLength(0);
  });
});
