/**
 * ADNEGOCIO-3BR-001 (2026-12-25) — Webhook de Stripe DESACTIVADO
 * (arquitectura futura, corrección de alcance del SDK de #1905).
 *
 * #1905 validó aquí el tratamiento de errores del PROCESAMIENTO de eventos
 * (efectos de negocio, auditoría visible, idempotencia, PGRST116,
 * reconciliación de profiles.plan). Ese procesamiento NO está en runtime:
 * la ruta responde 503 de funcionalidad no implementada antes de cualquier
 * operación de negocio o persistencia (decisión del propietario — Stripe
 * future-only). Las mejoras de #1905 quedan preservadas donde NO dependen de
 * Stripe (health-alerts: writer de auditoría reconciliado) y como diseño de
 * la futura implementación (docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-
 * TENANT-AUDIT-DESIGN-001, PR #1908; historial: merge d063efec6).
 *
 * Esta suite fija la frontera ACTUAL de forma conductual:
 *   - 503 con cualquier payload/firma, incluso con env sintéticas completas.
 *   - CERO interacción con la base de datos aunque el cliente admin esté
 *     disponible: ni dedup, ni RPC, ni INSERT de auditoría, ni UPDATE.
 *   - CERO efectos de negocio: no hay plan, tenant ni estado de facturación
 *     que pueda moverse desde este endpoint.
 *   - Sin éxito falso: el 503 es explícito y auditable en log estructurado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from '@/app/api/billing/webhook/route';
import { logger } from '@/lib/logger';

// ─── Frontera DB: cliente admin DISPONIBLE pero intocable ───────────────────
// Si cualquier código de la ruta (presente o futuro) intentara usar el
// cliente admin durante el manejo del webhook, este mock lo registra: la
// aserción es CERO usos — no "fallo silencioso".
const adminUsages: string[] = [];
const adminClient = {
  rpc: (fn: string) => {
    adminUsages.push(`rpc:${fn}`);
    return Promise.resolve({ data: null, error: null });
  },
  from: (table: string) => {
    adminUsages.push(`from:${table}`);
    const chain: any = {
      select: () => chain, filter: () => chain, eq: () => chain, limit: async () => ({ data: [], error: null }),
    };
    chain.insert = (row: unknown) => {
      adminUsages.push(`insert:${table}`);
      return Promise.resolve({ data: null, error: null });
    };
    chain.update = () => {
      adminUsages.push(`update:${table}`);
      return { eq: async () => ({ error: null }) };
    };
    return chain;
  },
};

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => {
    adminUsages.push('getSupabaseAdminSafe');
    return adminClient;
  },
}));

const SYNTHETIC_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_only_synthetic_probe',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_only_synthetic_probe',
};

function mkRequest(payload: string, signature = 't=1,v1=synthetic'): Request {
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    body: payload,
    headers: { 'stripe-signature': signature },
  });
}

const BEFORE_EACH_ENV: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const [k, v] of Object.entries(SYNTHETIC_ENV)) {
    BEFORE_EACH_ENV[k] = process.env[k];
    process.env[k] = v;
  }
  adminUsages.length = 0;
  vi.spyOn(logger, 'info').mockImplementation(() => {});
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  vi.spyOn(logger, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const [k, v] of Object.entries(BEFORE_EACH_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

describe('POST /api/billing/webhook — desactivado (future-only): 503 y cero persistencia', () => {
  it('responde 503 con env sintéticas completas y firma/payload plausibles', async () => {
    const res = await POST(
      mkRequest(
        JSON.stringify({
          id: 'evt_deactivation_1',
          type: 'checkout.session.completed',
          data: { object: { metadata: { tenant_id: '11111111-1111-4111-8111-111111111111', plan: 'pro' }, customer: 'cus_x' } },
        }),
      ) as any,
    );
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ error: expect.stringContaining('not implemented') });
  });

  it('CERO uso del cliente admin: sin dedup, sin RPC, sin auditoría, sin updates', async () => {
    await POST(mkRequest('{"id":"evt_2","type":"customer.subscription.deleted"}') as any);
    await POST(mkRequest('{"id":"evt_3","type":"invoice.paid"}') as any);
    await POST(mkRequest('payload-invalido') as any);

    expect(adminUsages).toEqual([]);
  });

  it('sin éxito falso ni aceptación: nunca 200, nunca received:true', async () => {
    for (const payload of ['{"id":"a","type":"checkout.session.completed"}', 'garbage']) {
      const res = await POST(mkRequest(payload) as any);
      const body = await res.json();
      expect(res.status).not.toBe(200);
      expect(res.status).not.toBe(400); // no es "firma inválida": es NO IMPLEMENTADO
      expect(body).not.toHaveProperty('received');
    }
  });

  it('el rechazo es visible: log estructurado BILLING/STRIPE_WEBHOOK_DISABLED', async () => {
    await POST(mkRequest('{}') as any);
    expect(logger.info).toHaveBeenCalledWith(
      'BILLING',
      'STRIPE_WEBHOOK_DISABLED',
      expect.objectContaining({ reason: 'stripe-future-only-architecture' }),
    );
  });
});
