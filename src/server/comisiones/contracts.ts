/**
 * PUERTA DE DATOS POR DOMINIO — Comisiones (ADNEGOCIO-ARCH-GW-F8, lote 1)
 * ============================================================================
 * Contratos de entrada/salida de la puerta del dominio Comisiones — familia
 * de REGLAS de comisión (`/api/commissions/rules`, `/api/commissions/rules/[id]`).
 *
 * F8 (H-06): estas rutas escribían directo en `commission_rules` /
 * `commission_rule_products` desde el handler, sin RPC ni servicio. La lógica
 * vive ahora en `service.ts` y las rutas son adaptadores delgados (mismo
 * patrón contracts/http/service que store-config (F6a) y finanzas (F7)).
 *
 * Lote 2 (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002): la familia de
 * PAGOS (`/api/commissions/payments`, `/api/commissions/payments/[id]`) se
 * incorpora a esta misma puerta. El pago delega en el RPC `pay_commission`
 * (regla FIN-014) EXACTAMENTE como lo hacía la ruta: mismo cliente de sesión,
 * mismos argumentos, mismo mapeo de errores y mismo fallback histórico.
 *
 * Decisiones de diseño (convenciones del repo):
 *  - CERO cambios en las reglas de negocio de comisiones: los esquemas Zod, el
 *    vocabulario de tipos, los rangos y el orden de validación son los
 *    históricos, trasladados VERBATIM (las reglas se versionan por trigger SQL).
 *  - El contexto de tienda lo determina el SERVIDOR: todo `store_id` del
 *    navegador se verifica contra la sesión (canViewStore) ANTES de usarse.
 *    RLS sigue activa como barrera final (cliente de SESIÓN; sin service_role).
 *  - Autorización espejo EXACTO de las políticas RLS vigentes de
 *    `commission_rules` (migraciones 20260626000003 + 20261121240000):
 *      SELECT        → is_admin() OR membership activa de la tienda
 *      INSERT/UPDATE → is_admin() OR (membership activa AND rol global admin/manager)
 *      DELETE        → is_admin()
 *    La puerta replica ese modelo con los helpers canónicos de @/lib/roles.
 *  - Los cuerpos de error HTTP son los históricos de las rutas (contrato
 *    preservado para los consumidores: useCommissionRules / WorkersView).
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Errores del dominio (cuerpo HTTP histórico preservado)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error de la puerta: `body` es el cuerpo EXACTO que la ruta devolvía antes de
 * F8 (sin `code` adicional — paridad de contrato).
 */
export class ComisionesError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: Record<string, unknown>,
  ) {
    super(typeof body.error === 'string' ? body.error : 'ComisionesError');
    this.name = 'ComisionesError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (espejo de RLS — no divergir)
// ─────────────────────────────────────────────────────────────────────────────

/** Roles globales que RLS admite para INSERT/UPDATE con membership activa. */
export const RULE_WRITE_ROLES = ['admin', 'superadmin', 'manager'] as const;

/** Mensajes históricos de las rutas (contrato). */
export const FORBIDDEN_WRITE_BODY = { error: 'Forbidden — requiere rol admin o manager' };
export const FORBIDDEN_DELETE_BODY = { error: 'Forbidden — requiere rol admin' };
export const FORBIDDEN_STORE_BODY = { error: 'No tienes acceso a esta tienda' };

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas (históricos, trasladados VERBATIM)
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/commissions/rules?store_id=...&worker_id=...&history=true */
export const listRulesQuerySchema = z.object({
  store_id: z.string().min(1),
  worker_id: uuidLoose.optional(),
  history: z.boolean().optional(),
});

export type ListRulesQuery = z.infer<typeof listRulesQuerySchema>;

/** Vocabulario de tipos: replica EXACTAMENTE el CHECK de la BD y la UI. */
export const RULE_TYPES = ['percentage_sales', 'fixed_amount', 'salary_based', 'hybrid', 'product_specific', 'scale_percentage'] as const;
export type RuleType = (typeof RULE_TYPES)[number];

const nullableNumberOrString = z.union([z.number(), z.string()]).nullable().optional();

/** Cuerpo de POST /api/commissions/rules (histórico: .passthrough()). */
export const createRuleBodySchema = z.object({
  store_id: z.string().optional(),
  worker_id: z.string().nullable().optional(),
  type: z.string().optional(),
  value_percent: nullableNumberOrString,
  fixed_value: nullableNumberOrString,
  salary_amount: nullableNumberOrString,
  base_calculation: z.string().nullable().optional(),
  priority: z.union([z.number(), z.string()]).optional(),
  valid_from: z.string().optional(),
  valid_to: z.string().nullable().optional(),
  min_price: nullableNumberOrString,
  max_price: nullableNumberOrString,
  product_commission_amount: nullableNumberOrString,
  product_ids: z.unknown().optional(),
  product_commission_mode: z.string().nullable().optional(),
  product_configs: z.unknown().optional(),
}).passthrough();

export type CreateRuleBody = z.infer<typeof createRuleBodySchema> & Record<string, unknown>;

/** Cuerpo de PATCH /api/commissions/rules/[id] (histórico: parcial + .passthrough()). */
export const updateRuleBodySchema = z.object({
  worker_id: z.string().nullable().optional(),
  type: z.string().optional(),
  value_percent: nullableNumberOrString,
  fixed_value: nullableNumberOrString,
  salary_amount: nullableNumberOrString,
  base_calculation: z.string().nullable().optional(),
  priority: z.union([z.number(), z.string()]).optional(),
  valid_from: z.string().optional(),
  valid_to: z.string().nullable().optional(),
  min_price: nullableNumberOrString,
  max_price: nullableNumberOrString,
  product_commission_amount: nullableNumberOrString,
  product_ids: z.unknown().optional(),
  product_configs: z.unknown().optional(),
  product_commission_mode: z.string().nullable().optional(),
}).passthrough();

export type UpdateRuleBody = z.infer<typeof updateRuleBodySchema> & Record<string, unknown>;

// ─────────────────────────────────────────────────────────────────────────────
// Tipos de salida
// ─────────────────────────────────────────────────────────────────────────────

export type RuleRow = Record<string, unknown> & { id: string; store_id: string; type: string };

export interface ListRulesResult {
  rules: RuleRow[];
  versions?: Record<string, unknown[]>;
}

export type ProductConfig = { amount: number | null; mode: 'per_sale' | 'per_unit' };

/** Resuelve el id de regla desde la URL (histórico: /api/commissions/rules/<id>). */
export function extractRuleIdFromPath(pathname: string): string | null {
  const match = pathname.match(/\/api\/commissions\/rules\/([^/]+)/);
  return match?.[1] || null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pagos de comisión (lote 2 — FIN-014: sin cambios de comportamiento)
// ─────────────────────────────────────────────────────────────────────────────

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mensajes históricos de las rutas de pagos (contrato). */
export const NO_STORE_BODY = { error: 'Tienda no configurada' };
export const PAYMENT_NOT_FOUND_BODY = { error: 'Comisión no encontrada' };
export const FORBIDDEN_PAY_BODY = {
  error: 'Forbidden — pagar comisiones requiere rol de gestión en la tienda (admin, manager o encargado)',
};

/**
 * Cuerpo de POST /api/commissions/payments (histórico: .passthrough()). La
 * requeridad y los importes los decide la lógica de negocio del servicio.
 */
export const createPaymentBodySchema = z.object({
  store_id: z.string().optional(),
  worker_id: z.string().optional(),
  period_start: z.string().optional(),
  period_end: z.string().optional(),
  calculated_amount: z.union([z.number(), z.string()]).nullable().optional(),
  final_amount: z.union([z.number(), z.string()]).nullable().optional(),
  rule_applied_id: z.string().nullable().optional(),
  calculated_breakdown: z.unknown().optional(),
  manual_adjustment_reason: z.string().nullable().optional(),
  status: z.string().optional(),
}).passthrough();

export type CreatePaymentBody = z.infer<typeof createPaymentBodySchema> & Record<string, unknown>;

/**
 * Cuerpo de PATCH /api/commissions/payments/[id] (histórico VERBATIM, incluidos
 * los valores por defecto de currency/exchange_rate).
 */
export const updatePaymentBodySchema = z.object({
  action: z.enum(['approve', 'pay', 'cancel']),
  payment_method: z.enum(['cash', 'transfer', 'zelle', 'mixed']).optional(),
  payment_reference: z.string().optional().nullable(),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'payment_date debe ser YYYY-MM-DD').optional(),
  currency: z.string().default('CUP'),
  exchange_rate: z.number().positive().default(1.0),
});

export type UpdatePaymentInput = z.output<typeof updatePaymentBodySchema>;

export interface ListPaymentsQuery {
  store_id: string;
  worker_id?: string;
  status?: string;
  limit: number;
}

/**
 * Query de GET /api/commissions/payments — mismos cuerpos de error históricos:
 * falta store_id → 400 'store_id es requerido'; store_id no-UUID → 400
 * 'store_id inválido' (AUDIT-2026-10-15: fail-closed antes de tocar la BD).
 * `limit` conserva la expresión histórica (por defecto 50, tope 200).
 */
export function parseListPaymentsQuery(raw: Record<string, string | undefined>): ListPaymentsQuery {
  const storeId = raw.store_id;
  if (!storeId) throw new ComisionesError(400, { error: 'store_id es requerido' });
  if (!UUID_RE.test(storeId)) throw new ComisionesError(400, { error: 'store_id inválido' });
  const limit = Math.min(parseInt(raw.limit || '50', 10) || 50, 200);
  const q: ListPaymentsQuery = { store_id: storeId, limit };
  if (raw.worker_id) q.worker_id = raw.worker_id;
  if (raw.status) q.status = raw.status;
  return q;
}

/** Resuelve el id de pago desde la URL (histórico: /api/commissions/payments/<id>). */
export function extractPaymentIdFromPath(pathname: string): string | null {
  const match = pathname.match(/\/api\/commissions\/payments\/([^/]+)/);
  return match?.[1] || null;
}
