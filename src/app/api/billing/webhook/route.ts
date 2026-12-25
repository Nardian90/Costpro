import { NextRequest, NextResponse } from 'next/server';
import { withTracing } from '@/lib/observability';
import { logger } from '@/lib/logger';

/**
 * Webhook de Stripe — FAIL-CLOSED PERMANENTE (decisión del propietario,
 * 2026-12-25: Stripe es arquitectura futura, no integración activa).
 *
 * Estado vinculante:
 *   - Responde 503 (funcionalidad no implementada) ANTES de cualquier
 *     operación de negocio o persistencia: no lee cuerpo, no verifica ni
 *     acepta eventos, no escribe en base de datos, no toca planes/tenants,
 *     no produce cobros/suscripciones/cancelaciones y no realiza ninguna
 *     llamada de red a Stripe.
 *   - NINGUNA combinación de variables de entorno lo activa: el handler no
 *     consulta ninguna variable — la deshabilitación es estructural, no por
 *     ausencia de secrets.
 *   - No existe ruta de procesamiento parcialmente funcional: el procesador
 *     de eventos NO está en runtime (la arquitectura futura está en
 *     docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001,
 *     PR #1908).
 *
 * El tratamiento de errores (efectos de negocio, auditoría, idempotencia,
 * PGRST116, reconciliación de profiles.plan) validado en #1905 queda
 * preservado en el historial de git (merge d063efec6) y en ese diseño como
 * referencia de la futura implementación — aquí no puede ejecutarse porque
 * no hay nada que procesar.
 */

async function postHandler(req: NextRequest) {
  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', {
    reason: 'stripe-future-only-architecture',
    implemented: false,
    // Sin cuerpo, sin eventos, sin secrets: solo la constatación del rechazo.
  });
  return NextResponse.json(
    { error: 'Stripe webhook not implemented — Stripe is future-only architecture' },
    { status: 503 },
  );
}

export const POST = withTracing(postHandler as Parameters<typeof withTracing>[0], 'POST /api/billing/webhook');
