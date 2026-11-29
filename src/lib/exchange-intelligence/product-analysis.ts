/**
 * product-analysis.ts — Cálculos puros del análisis de producto.
 *
 * CP-FX-UX-REDESIGN-002 (FASE 3, misión §3.B «AUDITAR LOS CÁLCULOS DEL
 * MARGEN»): se AUDITÓ la fórmula histórica y se hizo explícita la
 * distinción que antes se confundía:
 *
 *   - RECARGO sobre costo (markup):   precio = costo × (1 + pct/100).
 *     Con 30%: 980 → 1274 CUP. El «margen real» histórico de esta vista
 *     (utilidad/costo de reposición) es ESTA semántica y se CONSERVA
 *     íntegra en `realMarginPct` (sin cambio silencioso de significado).
 *   - MARGEN BRUTO sobre precio de venta: precio = costo / (1 − pct/100).
 *     Con 30%: 980 → 1400 CUP. El margen bruto contable equivalente al
 *     recargo del 30% es 30/130 ≈ 23,1% (no 30%): ambos conceptos
 *     conviven ahora explícitamente en la interfaz y en las salidas
 *     (`realMarginOnSalesPct` = utilidad/precio de venta).
 *
 * La interfaz identifica SIN AMBIGÜEDAD cuál introduce el usuario; el
 * default es 'markup' — exactamente la fórmula histórica (compatibilidad
 * total: las pruebas existentes no cambian de significado).
 *
 * FÓRMULAS BASE (conservadas verbatim de las vistas originales):
 *   costoX        = USD × tasa(X)                    [conversión del costo]
 *   precioVenta   = f(costo; modo de precio)          [markup o margen bruto]
 *   costoHoy      = USD × tasaHoy                    [reposición]
 *   utilidadReal  = precioVenta − costoHoy           [por unidad]
 *   ajuste        = precioRecHoy − precioVenta       [Δ necesario, con signo]
 *   proyección    = motor compartido forecast.ts (misión §3.2: una sola
 *                   implementación con eje x en días reales y puerta R²).
 *
 * Diferenciación de valores (misión §3):
 *   - introducidos por el usuario: costUsd, marginPct, pricingMode,
 *     unitsPerMonth, forecastDays, purchaseDateIdx;
 *   - leídos del sistema: purchaseRate, currentRate, forecastRate;
 *   - calculados: TODO el resultado de computeProductAnalysis.
 *
 * Módulo PURO (sin React ni efectos) — determinista para las mismas
 * entradas.
 */

/** Modo de precio del usuario (misión §3.B: identificar explícitamente). */
export type PricingMode = 'markup' | 'margin';

export interface ProductAnalysisInput {
  /** Costo del producto en USD (usuario). */
  costUsd: number;
  /** Tasa (CUP/USD) en la fecha de compra (sistema). */
  purchaseRate: number;
  /** Tasa vigente del escenario seleccionado (sistema). */
  currentRate: number;
  /** Tasa proyectada a forecastDays (motor compartido; null si no hay modelo). */
  forecastRate: number | null;
  /** Días de la proyección (usuario). */
  forecastDays: number;
  /** Porcentaje deseado (usuario) — recargo sobre costo o margen bruto según pricingMode. */
  marginPct: number;
  /** Modo de precio: 'markup' = recargo sobre costo (default, fórmula
   * histórica) · 'margin' = margen bruto sobre precio de venta. */
  pricingMode?: PricingMode;
  /** Unidades vendidas al mes (usuario) — proyección de pérdida mensual. */
  unitsPerMonth: number;
}

export interface ProductAnalysisResult {
  // ── Compra (fecha seleccionada) ──
  /** Costo convertido en la compra: USD × tasa(compra) [CUP]. */
  costAtPurchaseCup: number;
  /** Precio de venta fijado entonces según el modo de precio [CUP]. */
  salePriceSetCup: number;
  // ── Hoy (tasa vigente del escenario) ──
  /** Costo de reposición hoy: USD × tasa(hoy) [CUP]. */
  costNowCup: number;
  /** Precio recomendado hoy para mantener el objetivo de precio [CUP]. */
  recommendedPriceNowCup: number;
  /** Utilidad real por unidad si vende al precio fijado [CUP, con signo]. */
  realUtilityPerUnitCup: number;
  /** Recargo real sobre el costo de reposición hoy [%] (fórmula histórica,
   * conservada SIN cambio de significado: utilidad/costo × 100). */
  realMarginPct: number;
  /** Margen bruto real sobre el PRECIO DE VENTA fijado [%] (contable:
   * utilidad/precio × 100 — nunca confundir con recargo). */
  realMarginOnSalesPct: number;
  /** Modo de precio usado (para etiquetas coherentes en la interfaz). */
  pricingMode: PricingMode;
  /** Ajuste de precio necesario: recomendado hoy − fijado [CUP, con signo]. */
  priceAdjustmentCup: number;
  /** Ajuste de precio necesario [% sobre el precio fijado, con signo]. */
  priceAdjustmentPct: number;
  /** ¿Vende por debajo de la reposición? (pérdida por unidad). */
  isLosing: boolean;
  /** Pérdida mensual si mantiene el precio fijado [CUP/mes, ≥0]. */
  monthlyLossCup: number;
  // ── Variación desde la compra ──
  /** Δ costo de reposición desde la compra [CUP, con signo]. */
  costChangeCup: number;
  /** Δ % del costo de reposición desde la compra [con signo]. */
  costChangePct: number;
  // ── Proyección (motor compartido; valores null cuando no hay modelo) ──
  /** Costo proyectado a forecastDays [CUP | null]. */
  costFutureCup: number | null;
  /** Precio recomendado proyectado a forecastDays [CUP | null]. */
  recommendedPriceFutureCup: number | null;
  /** Δ % del costo proyectado vs hoy [con signo | null]. */
  costChangeFuturePct: number | null;
  /** ¿Hay proyección disponible? */
  hasForecast: boolean;
}

/** Umbral de R² a partir del cual la proyección se muestra (mismo criterio
 * que las vistas originales: 0.4 media, 0.7 alta). */
export const FORECAST_R2_MIN = 0.4;
export const FORECAST_R2_HIGH = 0.7;

/**
 * Regresión lineal por mínimos cuadrados con x = índice de observación
 * (fórmula histórica, extraída para probarla). DEPRECADA para proyección:
 * comprime los huecos de la serie (misión §3.2) — el motor de proyección
 * es src/lib/exchange-intelligence/forecast.ts (x = días reales). Se
 * conserva para compatibilidad con consumidores existentes del ajuste por
 * índice y para su prueba unitaria.
 */
export interface LinearModel {
  slope: number;
  intercept: number;
  r2: number;
  /** Tasa proyectada a `daysAhead` días de la última observación. */
  projected: (daysAhead: number) => number;
}

export function linearRegression(values: number[]): LinearModel | null {
  if (values.length < 5) return null;
  const n = values.length;
  const xs = values.map((_, i) => i);
  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = values.reduce((a, b) => a + b, 0);
  const sumXY = xs.reduce((s, x, i) => s + x * values[i], 0);
  const sumXX = xs.reduce((s, x) => s + x * x, 0);
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  const ssTot = values.reduce((s, y) => s + (y - meanY) ** 2, 0);
  const ssRes = values.reduce((s, y, i) => s + (y - (slope * i + intercept)) ** 2, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  const projectedFn = (daysAhead: number) => slope * (n - 1 + daysAhead) + intercept;
  return { slope, intercept, r2, projected: projectedFn };
}

/**
 * Precio de venta según el MODO de precio (misión §3.B — auditoría del
 * margen: dos conceptos, dos fórmulas, JAMÁS mezcladas):
 *   - 'markup': precio = costo × (1 + pct/100)  — recargo sobre costo.
 *   - 'margin': precio = costo / (1 − pct/100)  — margen bruto sobre PVP.
 * Con margen ≥ 100% el denominador es ≤ 0: configuración IMPOSIBLE → null
 * (la vista lo comunica; nunca un precio infinito o inventado).
 */
export function salePriceFromCost(
  cost: number,
  pct: number,
  mode: PricingMode,
): number | null {
  if (!Number.isFinite(cost) || cost < 0) return null;
  if (mode === 'markup') return cost * (1 + pct / 100);
  const denominator = 1 - pct / 100;
  if (denominator <= 0) return null;
  return cost / denominator;
}

/**
 * Cálculo central de análisis de producto. Todas las salidas se derivan de
 * las entradas con las fórmulas documentadas — sin supuestos silenciosos
 * ni datos inventados: si falta la tasa vigente la vista NO llama a esta
 * función (estado «sin dato fiable»), y sin proyección los campos future
 * quedan null. Con pricingMode='margin' y pct ≥ 100 devuelve null
 * (configuración imposible), igual que con tasa fiable ausente.
 */
export function computeProductAnalysis(input: ProductAnalysisInput): ProductAnalysisResult | null {
  const { costUsd, purchaseRate, currentRate, forecastRate, marginPct, unitsPerMonth } = input;
  const pricingMode: PricingMode = input.pricingMode ?? 'markup';

  const costAtPurchaseCup = costUsd * purchaseRate;
  const salePriceSetCup = salePriceFromCost(costAtPurchaseCup, marginPct, pricingMode);
  if (salePriceSetCup == null) return null; // margen bruto ≥ 100%: imposible

  const costNowCup = costUsd * currentRate;
  const recommendedPriceNowCup = salePriceFromCost(costNowCup, marginPct, pricingMode)!;

  const realUtilityPerUnitCup = salePriceSetCup - costNowCup;
  const realMarginPct = costNowCup > 0 ? (realUtilityPerUnitCup / costNowCup) * 100 : 0;
  const realMarginOnSalesPct =
    salePriceSetCup > 0 ? (realUtilityPerUnitCup / salePriceSetCup) * 100 : 0;

  const priceAdjustmentCup = recommendedPriceNowCup - salePriceSetCup;
  const priceAdjustmentPct = salePriceSetCup > 0 ? (priceAdjustmentCup / salePriceSetCup) * 100 : 0;

  const isLosing = realUtilityPerUnitCup < 0;
  // Pérdida mensual solo si hay pérdida (con ganancia es 0, no negativo).
  const monthlyLossCup = isLosing ? Math.abs(realUtilityPerUnitCup) * Math.max(0, unitsPerMonth) : 0;

  const costChangeCup = costNowCup - costAtPurchaseCup;
  const costChangePct = costAtPurchaseCup > 0 ? (costChangeCup / costAtPurchaseCup) * 100 : 0;

  const hasForecast = forecastRate != null && Number.isFinite(forecastRate);
  const costFutureCup = hasForecast ? costUsd * (forecastRate as number) : null;
  const recommendedPriceFutureCup = hasForecast
    ? salePriceFromCost(costFutureCup as number, marginPct, pricingMode)
    : null;
  const costChangeFuturePct =
    hasForecast && costNowCup > 0
      ? (((costFutureCup as number) - costNowCup) / costNowCup) * 100
      : null;

  return {
    costAtPurchaseCup,
    salePriceSetCup,
    costNowCup,
    recommendedPriceNowCup,
    realUtilityPerUnitCup,
    realMarginPct,
    realMarginOnSalesPct,
    pricingMode,
    priceAdjustmentCup,
    priceAdjustmentPct,
    isLosing,
    monthlyLossCup,
    costChangeCup,
    costChangePct,
    costFutureCup,
    recommendedPriceFutureCup,
    costChangeFuturePct,
    hasForecast,
  };
}
