import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHmac, randomBytes } from 'node:crypto';
import { verifyWebhookSignature } from '@/lib/billing/stripe';

/**
 * ADNEGOCIO-OPEN-PR-BLOCKERS-RESOLUTION-001 (2026-12-24) — PR #1905.
 *
 * El SDK `stripe` se usaba (`require('stripe')` / `await import('stripe')`)
 * sin estar declarado como dependencia: en un despliegue real la carga
 * fallaba siempre y `verifyWebhookSignature` devolvía null por el catch —
 * ningún webhook podía verificar firma alguna aunque los secrets estuvieran
 * configurados. Ahora `stripe` es una DEPENDENCIA DIRECTA (package.json +
 * bun.lock) y este test la ejercita con el SDK REAL (sin mocks):
 *
 *   1. Resolución del paquete en runtime (import dinámico + require).
 *   2. Firma VÁLIDA (HMAC-SHA256 local, formato oficial `t=…,v1=…`) → evento.
 *   3. Firma INVÁLIDA → null (400 en la ruta) — nunca un evento fabricado.
 *   4. Payload alterado tras la firma → null.
 *   5. STRIPE_WEBHOOK_SECRET ausente → null EXPLÍCITO (fail-closed, sin
 *      simular verificación satisfactoria).
 *   6. STRIPE_SECRET_KEY ausente → null EXPLÍCITO (fail-closed).
 *   7. Firma calculada con OTRO secreto (secuestro de canal) → null.
 *
 * Los «secrets» de este test son valores sintéticos de prueba generados en
 * memoria: NO hay credenciales reales aquí ni en el diff.
 */

const TEST_WEBHOOK_SECRET = 'whsec_test_only_' + randomBytes(12).toString('hex');
const TEST_API_KEY = 'sk_test_only_' + randomBytes(12).toString('hex');

/** Firma con el formato oficial de Stripe: `t=<ts>,v1=<hmac-sha256>` (t en SEGUNDOS enteros). */
function sign(payload: string, secret: string, timestamp: number = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

const EVENT_PAYLOAD = JSON.stringify({
  id: 'evt_test_signature_probe_001',
  object: 'event',
  api_version: '2024-06-20',
  type: 'invoice.paid',
  data: { object: { customer: 'cus_test_123', id: 'in_test_123' } },
});

describe('verifyWebhookSignature — SDK REAL de Stripe como dependencia directa (PR #1905)', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ['STRIPE_WEBHOOK_SECRET', 'STRIPE_SECRET_KEY']) {
      savedEnv[k] = process.env[k];
    }
    process.env.STRIPE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    process.env.STRIPE_SECRET_KEY = TEST_API_KEY;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('1. el paquete `stripe` resuelve en runtime como dependencia declarada (import dinámico + require)', async () => {
    const mod = await import('stripe');
    expect(typeof mod.default).toBe('function');
    const client = new mod.default(TEST_API_KEY, { apiVersion: '2024-06-20' as never });
    expect(typeof client.webhooks.constructEvent).toBe('function');
  });

  it('2. firma VÁLIDA (HMAC-SHA256 local, formato t/v1 oficial) → evento construido con id y type', () => {
    const event = verifyWebhookSignature(EVENT_PAYLOAD, sign(EVENT_PAYLOAD, TEST_WEBHOOK_SECRET));
    expect(event).not.toBeNull();
    expect(event.id).toBe('evt_test_signature_probe_001');
    expect(event.type).toBe('invoice.paid');
    expect(event.data.object.customer).toBe('cus_test_123');
  });

  it('3. firma INVÁLIDA → null (sin evento fabricado; la ruta responde 400)', () => {
    const badSignature = `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`;
    expect(verifyWebhookSignature(EVENT_PAYLOAD, badSignature)).toBeNull();
  });

  it('4. payload ALTERADO tras la firma → null (la firma no cubre el cuerpo real)', () => {
    const signature = sign(EVENT_PAYLOAD, TEST_WEBHOOK_SECRET);
    const tampered = EVENT_PAYLOAD.replace('invoice.paid', 'checkout.session.completed');
    expect(verifyWebhookSignature(tampered, signature)).toBeNull();
  });

  it('5. STRIPE_WEBHOOK_SECRET ausente → null EXPLÍCITO fail-closed (jamás simula verificación satisfactoria)', () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect(verifyWebhookSignature(EVENT_PAYLOAD, sign(EVENT_PAYLOAD, TEST_WEBHOOK_SECRET))).toBeNull();
  });

  it('6. STRIPE_SECRET_KEY ausente → null EXPLÍCITO fail-closed (verificación imposible sin cliente)', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(verifyWebhookSignature(EVENT_PAYLOAD, sign(EVENT_PAYLOAD, TEST_WEBHOOK_SECRET))).toBeNull();
  });

  it('7. firma con OTRO secreto (secuestro de canal) → null', () => {
    const attacker = sign(EVENT_PAYLOAD, 'whsec_attacker_' + randomBytes(8).toString('hex'));
    expect(verifyWebhookSignature(EVENT_PAYLOAD, attacker)).toBeNull();
  });
});
