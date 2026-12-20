/**
 * PUERTA DE DATOS POR DOMINIO — Finanzas · contracts.ts
 * (ADNEGOCIO-ARCH-GW-F7-FINANCE-SERVICE-001)
 * ============================================================================
 * Contratos de la puerta del dominio Finanzas (familia /api/cash-report/*):
 * error tipado con códigos estables, esquemas de entrada y tipos de los
 * agregados del Reporte de Entrega.
 *
 * Regla de la casa (F7, doctrina del roadmap):
 *   UI → servicio/módulo Finanzas → puerta canónica (este módulo) → datos.
 *
 *  - Las reglas financieras PURAS siguen viviendo en src/lib/cash-report/*
 *    (fuente única compartida por ruta, pantalla, PDF, Excel y Word).
 *  - El ACCESO A DATOS vive en service.ts (cliente de sesión — RLS como
 *    barrera final; cliente admin SOLO para la apertura del libro, patrón
 *    documentado del libro de caja).
 *  - Las rutas /api/cash-report/* son adaptadores HTTP delgados.
 *
 * Este módulo NO introduce ni altera NINGUNA fórmula financiera: consolida
 * el canal de acceso. Las respuestas mantienen EXACTAMENTE los contratos
 * históricos de cada ruta (ver pruebas de paridad F7 antes/después).
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Error de la puerta — contrato estable { error, code?, ...detalle }
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error tipado de la puerta Finanzas. `payload` permite reproducir el cuerpo
 * EXACTO de una respuesta histórica (p. ej. 503 FEATURE_DISABLED con el campo
 * `feature`); sin payload, la respuesta es { error: message }.
 */
export class FinanzasError extends Error {
  constructor(
    public status: number,
    public code: string | undefined,
    message: string,
    public payload?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'FinanzasError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Entradas
// ─────────────────────────────────────────────────────────────────────────────

/** Ajuste extraordinario — POST /api/cash-report/adjustments.
 *  MISMO esquema que la ruta histórica (MISIÓN 2026-10-23 §8 / Fase A 2026-10-26):
 *  importe > 0 (el signo lo da direction), nota obligatoria ≤500, fecha YYYY-MM-DD,
 *  idempotencia opcional (uuid). La validación DEFINITIVA vive en el RPC
 *  register_cash_adjustment (PostgreSQL); este esquema es la barrera de formato. */
export const cashAdjustmentSchema = z.object({
  amount: z.number().positive({ message: 'El importe debe ser mayor que cero' }),
  direction: z.enum(['in', 'out']),
  note: z.string().trim().min(1, 'La nota justificativa es obligatoria').max(500, 'La nota no puede exceder 500 caracteres'),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'payment_date debe ser YYYY-MM-DD'),
  idempotency_key: uuidLoose.optional(),
});
export type CashAdjustmentInput = z.infer<typeof cashAdjustmentSchema>;

/** Parámetros del Reporte Entrega — GET /api/cash-report. */
export interface CashReportQuery {
  startDate: string;
  endDate: string;
  includeAllDates: boolean;
}

/** Parámetros del detalle por grupo — GET /api/cash-report/details. */
export interface PaymentDetailsQuery {
  type: string;
  method: string;
  currency: string;
  refType: string | null;
  startDate: string;
  endDate: string;
}

/** Parámetros del listado de ajustes — GET /api/cash-report/adjustments. */
export interface AdjustmentListQuery {
  startDate: string | null;
  endDate: string | null;
}

/** Ventana ISO simple (items-summary / payment-totals / commissions-summary). */
export interface PeriodQuery {
  startDate: string;
  endDate: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Agregados del Reporte Entrega (formas históricas — solo lectura)
// ─────────────────────────────────────────────────────────────────────────────

export interface SalesSplitRow { cash: number; transfer: number; zelle: number; mixedUnsplit: number; total: number; }
export type SalesSplit = Record<string, SalesSplitRow>;

export interface SaleBucket { method: string; currency: string; amount: number; amount_cup: number; }

export interface SaleRow {
  id: string;
  created_at: string;
  customer_name: string | null;
  reference: string | null;
  status: string;
  seller_id: string | null;
  source: string;
  settlement: Record<string, number | null> | null;
  buckets: SaleBucket[];
  tx: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  payments: Array<Record<string, unknown>>;
}

export interface MethodCurrencyGroup {
  payment_method: string;
  currency: string;
  transaction_count: number;
  total: number;
  total_cup: number;
}

export interface AdjustmentEntry {
  id: string;
  direction: 'in' | 'out';
  amount: number;
  note: string;
  created_by: string | null;
  created_at: string;
}

export interface CashFlowEntry {
  id: string;
  direction: 'in' | 'out';
  amount: number;
  currency: string;
  amount_cup: number;
  note: string;
  document_number: string | null;
  created_by: string | null;
  created_at: string;
}

export interface RefundEntry {
  id: string;
  payment_method: string;
  currency: string;
  amount: number;
  amount_cup: number;
  devolution_id: string | null;
  transaction_id: string | null;
  note: string;
  payment_date: string;
}

export interface SalesByUserCard {
  seller_id: string | null;
  seller_name: string | null;
  transaction_count: number;
  total_cup: number;
  native: Array<{ currency: string; total: number }>;
}

export interface CashReportResponse extends Record<string, unknown> {
  sales_split: SalesSplit;
  adjustments: AdjustmentEntry[];
  cash_flows: CashFlowEntry[];
  refund_rows: RefundEntry[];
  sales_rows: SaleRow[];
  sales_rows_truncated: boolean;
  sales_equiv_cash_other_cup: number;
  sales_equiv_voucher_other_cup: number;
  opening_balance: Record<string, number>;
  sales_bills_split: Record<string, number>;
  pending_obligations: { services: unknown[]; receipts: unknown[] };
  sales_by_user: SalesByUserCard[];
  sales_by_user_total_cup: number;
  cash_breakdown: Array<{ denom: number; count: number; total: number }>;
  cash_balance_cup: number;
  period: { start: string; end: string };
}
