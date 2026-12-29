/**
 * money.ts — Política decimal única del módulo Fichas de Costo (MISIÓN 001).
 *
 * Principios (§5.1 de la misión):
 *  • Toda operación financiera se realiza con Decimal.js; `number` solo aparece
 *    en el borde de presentación/serialización, cuando el valor ya está redondeado.
 *  • El parseo de importes es ESTRICTO: un valor no numérico (p. ej. "abc",
 *    "12abc", "1.234,56") es un error explícito, nunca un 0 silencioso.
 *    Vacío (null / undefined / "") significa 0: es la única conversión admitida.
 *  • Modo de redondeo: HALF_UP (redondeo mitad hacia arriba, alejándose de cero en
 *    negativos). Es el modo que la implementación histórica aplicaba implícitamente
 *    (valor por defecto de Decimal.js); se conserva y ahora queda declarado.
 *  • Escalas: importes 2 decimales; tasas/coeficientes 6; cantidades 4.
 */
import Decimal from 'decimal.js';

Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export const DECIMAL_POLICY = {
  /** Dígitos significativos de la aritmética intermedia (valor por defecto de Decimal.js). */
  precision: 34,
  /** Escala de los importes monetarios (línea de costo, totales, precios). */
  moneyScale: 2,
  /** Escala de tasas y coeficientes (14 % → 0.14; 1/11 → 0.090909). */
  rateScale: 6,
  /** Escala de cantidades físicas. */
  quantityScale: 4,
  /** Modo de redondeo único del módulo. */
  rounding: Decimal.ROUND_HALF_UP,
  /** Magnitud máxima admisible para un resultado monetario (10^15). */
  maxAmountExponent: 15,
} as const;

export type RoundingMode = typeof Decimal.ROUND_HALF_UP;

/** Error de entrada numérica: el valor no es un número válido. */
export class NumericInputError extends Error {
  readonly code = 'NON_NUMERIC_INPUT';
  constructor(public readonly raw: unknown, public readonly field: string) {
    super(`Valor no numérico en «${field}»: ${JSON.stringify(raw) ?? String(raw)}`);
    this.name = 'NumericInputError';
  }
}

/** Error de rango: el resultado excede la magnitud máxima admisible. */
export class AmountRangeError extends Error {
  readonly code = 'AMOUNT_OUT_OF_RANGE';
  constructor(public readonly value: string, public readonly field: string) {
    super(`Importe fuera de rango en «${field}»: ${value}`);
    this.name = 'AmountRangeError';
  }
}

const NUMERIC_LITERAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Convierte una entrada a Decimal de forma estricta.
 * - Decimal → se devuelve tal cual.
 * - number finito → Decimal (a partir de su representación más corta).
 * - string vacío → 0. string numérico canónico → Decimal.
 * - Cualquier otra cosa → NumericInputError.
 */
export function toDecimal(value: unknown, field = 'valor'): Decimal {
  if (value instanceof Decimal) return value;
  if (value === null || value === undefined) return new Decimal(0);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new NumericInputError(value, field);
    return new Decimal(String(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return new Decimal(0);
    if (!NUMERIC_LITERAL_RE.test(trimmed)) throw new NumericInputError(value, field);
    try {
      return new Decimal(trimmed);
    } catch {
      throw new NumericInputError(value, field);
    }
  }
  throw new NumericInputError(value, field);
}

/** ¿Es un valor convertible a Decimal sin error? */
export function isDecimalable(value: unknown): boolean {
  try {
    toDecimal(value, 'check');
    return true;
  } catch {
    return false;
  }
}

export function roundTo(value: Decimal, scale: number): Decimal {
  return value.toDecimalPlaces(scale, DECIMAL_POLICY.rounding);
}

export const roundMoney = (value: Decimal): Decimal => roundTo(value, DECIMAL_POLICY.moneyScale);

/** Comprueba que un resultado esté dentro del rango monetario admisible. */
export function assertAmountInRange(value: Decimal, field = 'resultado'): Decimal {
  if (!value.isFinite()) throw new AmountRangeError(value.toString(), field);
  if (value.abs().gte(new Decimal(10).pow(DECIMAL_POLICY.maxAmountExponent))) {
    throw new AmountRangeError(value.toString(), field);
  }
  return value;
}

/** |a − b| ≤ 10^(-scale) */
export function withinTolerance(a: Decimal, b: Decimal, scale: number): boolean {
  return a.minus(b).abs().lte(new Decimal(10).pow(-scale));
}

/** Representación canónica para serializar (sin notación exponencial). */
export const decimalToString = (value: Decimal): string => value.toFixed();

/** Conversión de borde: SOLO para presentar/serializar valores ya redondeados. */
export const decimalToNumber = (value: Decimal): number => value.toNumber();
