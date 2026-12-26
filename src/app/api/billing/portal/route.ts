import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { logger } from '@/lib/logger';
import { withSecurity } from '@/lib/with-security';

/**
 * Portal de facturación de Stripe — FAIL-CLOSED PERMANENTE (decisión del
 * propietario, 2026-12-25: Stripe es arquitectura futura, no integración
 * activa).
 *
 * Responde 503 (funcionalidad no implementada) ANTES de cualquier operación
 * de negocio o persistencia: no consulta profiles/tenants, no crea sesiones de
 * portal y no realiza ninguna llamada de red a Stripe. Ninguna combinación
 * de variables de entorno lo activa: no hay SDK, no hay cliente. La
 * arquitectura futura: docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-
 * TENANT-AUDIT-DESIGN-001 (PR #1908).
 */
async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  logger.info('BILLING', 'STRIPE_FUTURE_ONLY_DISABLED', {
    route: 'billing-portal',
    reason: 'stripe-future-only-architecture',
    implemented: false,
    userId: session.user?.id,
  });
  return NextResponse.json(
    { error: 'Billing not implemented — Stripe is future-only architecture' },
    { status: 503 },
  );
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, { rateLimitKey: 'billing-portal', maxRequests: 10 }) as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/billing/portal'
);
