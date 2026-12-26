/**
 * Stripe — ARQUITECTURA FUTURA, INTEGRACIÓN NO IMPLEMENTADA (decisión del
 * propietario, 2026-12-25 — misión ADNEGOCIO-3BR-001).
 *
 * Estado real y vinculante:
 *   - El SDK `stripe` NO es dependencia de este proyecto (package.json /
 *     bun.lock no lo resuelven).
 *   - Este módulo NO carga, instancia ni puede cargar el SDK: no existe
 *     ninguna vía de carga del paquete en runtime (ni import estático/dinámico
 *     ni carga síncrona de tipo CJS).
 *   - Ninguna función de este módulo realiza llamadas de red a Stripe ni
 *     ninguna operación de facturación. Todas devuelven `null` de forma
 *     estructural (no por ausencia de una clave): la razón es que la
 *     integración NO EXISTE, no que falte configuración.
 *   - Ninguna combinación de variables de entorno puede activar la
 *     integración: el código que la implementaría no está en runtime.
 *
 * La arquitectura de la futura implementación está documentada en:
 *   docs/architecture/ADNEGOCIO-STRIPE-WEBHOOK-INBOX-TENANT-AUDIT-DESIGN-001
 * (PR #1908 — inbox persistente, idempotencia, leases, concurrencia,
 * reconciliación y auditoría transaccional). Su implementación requerirá una
 * misión independiente con migración revisada y pruebas PostgreSQL.
 *
 * El tratamiento de errores de auditoría/efectos de negocio validado en #1905
 * queda preservado en el historial de git (merge d063efec6) y en ese diseño
 * como referencia de la futura implementación; el webhook actual es un
 * fail-closed 503 (src/app/api/billing/webhook/route.ts).
 */

import { logger } from '@/lib/logger';

/** Etiqueta estructurada de todos los rechazos future-only (log, no secreto). */
const FUTURE_ONLY = {
  reason: 'stripe-future-only-architecture',
  implemented: false,
} as const;

function logDisabled(operation: string): void {
  logger.info('BILLING', 'STRIPE_FUTURE_ONLY_DISABLED', { operation, ...FUTURE_ONLY });
}

/**
 * Operaciones de facturación — FUTURE-ONLY. Devuelven `null` SIEMPRE:
 * los endpoints responden 503 de funcionalidad no implementada.
 */
export async function createCheckoutSession(
  _customerId: string | undefined,
  _tenantId: string,
  _plan: 'pro' | 'enterprise',
  _successUrl: string,
  _cancelUrl: string
): Promise<null> {
  logDisabled('createCheckoutSession');
  return null;
}

export async function createCustomerPortalSession(
  _customerId: string,
  _returnUrl: string
): Promise<null> {
  logDisabled('createCustomerPortalSession');
  return null;
}

export async function createCustomer(
  _email: string,
  _tenantId: string
): Promise<null> {
  logDisabled('createCustomer');
  return null;
}

/**
 * Verificación de firma — NO EXISTE. Se eliminó junto con el SDK (#1905 →
 * desactivación): sin cliente no hay verificación posible, y sin verificación
 * el webhook NO debe procesar nada. La ruta del webhook no llama a esta
 * función: responde 503 antes de cualquier operación. Se conserva la
 * exportación con retorno `null` permanente para que cualquier llamada
 * accidental (presente o futura) sea fail-closed y auditable en log.
 */
export function verifyWebhookSignature(_payload: string, _signature: string): null {
  logDisabled('verifyWebhookSignature');
  return null;
}
