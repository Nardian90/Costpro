/**
 * forecast.ts — CP-FX-UX-REDESIGN-002 (FASE 3/6): MOTOR ÚNICO de proyección
 * lineal para toda Inteligencia Cambiaria.
 *
 * Antes existían 4 copias del mismo algoritmo OLS con series, ventanas,
 * mínimos de muestras y puertas de confianza DIVERGENTES (product-analysis
 * ×1, SimulatorTab ×1, forecastTrend del Dashboard ×1, HistoryTab ×1) —
 * con los mismos datos producían respuestas distintas (caso real: 843 vs
 * 989 CUP/USD para el mismo horizonte de 7 días) porque cada una entrenaba
 * sobre un conjunto distinto (serie unificada completa ~7 meses vs últimos
 * 90 días) y usaba x = ÍNDICE de observación (que comprime los huecos: el
 * salto elToque→Diviza de ~3 meses se leía como 1 paso).
 *
 * Este módulo es la ÚNICA implementación:
 *   - x = días reales de calendario (epoch civil) — los huecos preservan su
 *     duración verdadera y la pendiente queda expresada en CUP/DÍA.
 *   - Ventana EXPLÍCITA y comunicable («últimos N días») — igual entrada +
 *     igual ventana + igual modelo = igual resultado, garantizado por
 *     construcción (misión §3.2: «el motor compartido debe producir
 *     resultados iguales»).
 *   - Puerta de honestidad: sin 5+ observaciones o con R² < 0.4 NO se
 *     ofrece proyección — se reporta la razón. R² alto NO se presenta como
 *     garantía: la proyección es un escenario estadístico (misión §3.2).
 *
 * Puro y determinista: sin fechas del sistema, sin estado, sin red.
 */

import { shiftDays } from './history-filters';

/** Punto de serie con fecha civil ('yyyy-MM-dd') y valor. */
export interface DatedPoint {
  date: string;
  value: number;
}

export type ForecastConfidence = 'alta' | 'media' | 'baja';

/** Umbrales de la puerta de honestidad (documentados, no negociables). */
export const FORECAST_MIN_SAMPLES = 5;
export const FORECAST_R2_MEDIUM = 0.4;
export const FORECAST_R2_HIGH = 0.7;

/** Día civil como número (epoch de días UTC puro — sin zona horaria). */
function epochDay(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.trunc(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Modelo de tendencia lineal con eje x en días REALES de calendario. */
export interface LinearTrendModel {
  /** Pendiente en unidades de valor POR DÍA de calendario (p.ej. CUP/día). */
  slope: number;
  /** Valor en el día x=0 del eje interno (no interpretar como «valor día 0»). */
  intercept: number;
  /** Coeficiente de determinación del ajuste (0..1). */
  r2: number;
  /** Ventana de entrenamiento realmente usada (días calendario). */
  windowDays: number;
  /** Observaciones usadas por el ajuste. */
  samples: number;
  /** Primera/última fecha de la ventana de entrenamiento. */
  windowStart: string;
  windowEnd: string;
  /** Valor ajustado (recta) en una fecha concreta. */
  valueAt(date: string): number;
  /** Valor proyectado a N días de la última observación de la ventana. */
  projected(daysAhead: number): number;
}

/** Resultado del motor con la puerta de honestidad ya aplicada. */
export interface ForecastResult {
  /** Modelo si el ajuste fue posible (null si ni siquiera se ajustó). */
  model: LinearTrendModel | null;
  /** Ventana comunicable al usuario ('primera → última · N días · M obs.'). */
  windowLabel: string;
  /** Tasa proyectada a daysAhead — null cuando NO es confiable. */
  projectedRate: number | null;
  r2: number;
  confidence: ForecastConfidence | null;
  /** true si pasó la puerta (5+ obs. y R² >= 0.4). */
  reliable: boolean;
  /** Razón honesta cuando no hay proyección confiable. */
  note: string;
}

/**
 * Regresión lineal OLS sobre los últimos `windowDays` días calendario de una
 * serie fechada (orden ascendente por fecha). Solo fechas con valor entran
 * al ajuste; los huecos conservan su duración real en el eje x.
 */
export function linearTrendFromDatedSeries(
  series: DatedPoint[],
  windowDays: number,
): LinearTrendModel | null {
  const valid = series.filter(p => Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  if (valid.length === 0) return null;
  const last = valid[valid.length - 1];
  const windowStart = shiftDays(last.date, -(windowDays - 1));
  const window = valid.filter(p => p.date >= windowStart && p.date <= last.date);
  if (window.length < FORECAST_MIN_SAMPLES) return null;

  const xs = window.map(p => epochDay(p.date));
  const ys = window.map(p => p.value);
  const n = window.length;
  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = ys.reduce((a, b) => a + b, 0);
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumXY += xs[i] * ys[i];
    sumXX += xs[i] * xs[i];
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null; // todas las fechas iguales — imposible
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;

  const meanY = sumY / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - meanY) ** 2;
    ssRes += (ys[i] - (slope * xs[i] + intercept)) ** 2;
  }
  const r2 = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;

  const lastX = xs[n - 1];
  const valueAtDate = (date: string): number => slope * epochDay(date) + intercept;

  return {
    slope,
    intercept,
    r2,
    windowDays,
    samples: n,
    windowStart: window[0].date,
    windowEnd: last.date,
    valueAt: valueAtDate,
    projected: (daysAhead: number) => slope * (lastX + daysAhead) + intercept,
  };
}

/** Etiqueta de confianza a partir del R² (misma escala en todos los tabs). */
export function confidenceFromR2(r2: number): ForecastConfidence {
  if (r2 >= FORECAST_R2_HIGH) return 'alta';
  if (r2 >= FORECAST_R2_MEDIUM) return 'media';
  return 'baja';
}

/**
 * Proyección de serie fechada a N días con la puerta de honestidad:
 * si no hay 5+ observaciones en la ventana o R² < 0.4, projectedRate=null
 * y `note` explica por qué (misión §3.2: «cuando no haya evidencia
 * suficiente, mostrar que no existe una proyección confiable»).
 */
export function forecastDatedSeries(
  series: DatedPoint[],
  windowDays: number,
  daysAhead: number,
): ForecastResult {
  const model = linearTrendFromDatedSeries(series, windowDays);
  const windowLabel = model
    ? `${model.windowStart} → ${model.windowEnd} · ${model.windowDays} días · ${model.samples} obs.`
    : 'sin datos suficientes';
  if (!model) {
    return {
      model: null,
      windowLabel,
      projectedRate: null,
      r2: 0,
      confidence: null,
      reliable: false,
      note: 'No hay suficientes observaciones en la ventana para ajustar una tendencia.',
    };
  }
  const projected = model.projected(daysAhead);
  const r2 = model.r2;
  const confidence = confidenceFromR2(r2);
  if (r2 < FORECAST_R2_MEDIUM || !Number.isFinite(projected) || projected <= 0) {
    return {
      model,
      windowLabel,
      projectedRate: null,
      r2,
      confidence,
      reliable: false,
      note:
        r2 < FORECAST_R2_MEDIUM
          ? `El ajuste es débil (R²=${r2.toFixed(2)} < 0.40): los datos no siguen una recta — no existe una proyección lineal confiable.`
          : 'La extrapolación cae fuera de un rango físico válido.',
    };
  }
  return {
    model,
    windowLabel,
    projectedRate: projected,
    r2,
    confidence,
    reliable: true,
    note:
      `Escenario estadístico (no garantía): recta ajustada sobre ${model.samples} observaciones de los últimos ${model.windowDays} días, pendiente ${model.slope >= 0 ? '+' : ''}${model.slope.toFixed(2)} por día, R²=${r2.toFixed(2)}.`,
  };
}
