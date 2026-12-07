/**
 * SERVICIO DE AUDITORÍA SERVER-SIDE · events.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * Contratos de los eventos de auditoría que se ORIGINAN en una interacción
 * del cliente y se registran por la ruta autenticada POST /api/audit/events.
 *
 * NO es un registro genérico: es una UNIÓN DISCRIMINADA cerrada por `type`
 * con el shape EXACTO de cada evento admitido. El navegador NO puede:
 *  - elegir un `action` arbitrario (el action lo fija el servidor por tipo);
 *  - inyectar `user_id` (el actor SIEMPRE es la sesión autenticada);
 *  - apuntar a una `store_id` ajena (la ruta valida membresía);
 *  - fabricar `table_name`/`record_id`/`metadata` libres (campos fijos).
 *
 * Eventos cubiertos (los originados en navegador que quedan tras eliminar
 * los duplicados de RPC — ver diagnóstico §matriz):
 *  · sale_below_cost       — advertencia al agregar producto bajo coste.
 *  · sale_negative_rejected— intento de venta negativa rechazado en cliente.
 *  · rates_confirmed       — confirmación diaria de tasas del POS.
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

/** Moneda válida en las tasas de tienda (CUP/USD/EUR/MLC — 2-8 letras). */
const currencyCode = z.string().regex(/^[A-Z]{2,8}$/, 'Moneda inválida (código de 2 a 8 letras mayúsculas)');

/** Tasas: registro acotado (≤8 monedas) con valores > 0. */
const ratesRecord = z.record(currencyCode, z.number().positive()).refine(
  (r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 8,
  { message: 'Las tasas deben incluir entre 1 y 8 monedas' },
);

/** Día de negocio YYYY-MM-DD (America/Havana — criterio del POS). */
const businessDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'businessDay debe ser YYYY-MM-DD');

export const saleBelowCostEventSchema = z.object({
  type: z.literal('sale_below_cost'),
  productId: uuidLoose,
  storeId: uuidLoose,
  /** Precio mostrado al agregar (producto o variante). */
  price: z.number().min(0).max(1_000_000_000),
  /** Coste de referencia (> 0: sin coste no hay advertencia). */
  cost: z.number().positive().max(1_000_000_000),
}).strict().refine((v) => v.price < v.cost, {
  message: 'El evento sale_below_cost exige price < cost',
});

export const saleNegativeRejectedEventSchema = z.object({
  type: z.literal('sale_negative_rejected'),
  storeId: uuidLoose,
  /** Total negativo del intento (el guard del POS rechaza ≤ 0). */
  total: z.number().negative(),
  itemCount: z.number().int().min(1).max(100_000),
  detail: z.string().trim().max(500).optional(),
}).strict();

export const ratesConfirmedEventSchema = z.object({
  type: z.literal('rates_confirmed'),
  storeId: uuidLoose,
  businessDay,
  rates: ratesRecord,
  reason: z.string().trim().max(500).nullable().optional(),
}).strict();

/** Unión discriminada cerrada — el catálogo COMPLETO de eventos admitidos. */
export const auditEventSchema = z.discriminatedUnion('type', [
  saleBelowCostEventSchema,
  saleNegativeRejectedEventSchema,
  ratesConfirmedEventSchema,
]);

export type AuditEvent = z.infer<typeof auditEventSchema>;
