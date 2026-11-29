/**
 * CP-FX-UX-REDESIGN-002 (FASE 1) — Filtros persistentes del tab Histórico.
 *
 * Estado de filtro serializable (se persiste por usuario vía
 * useUserPreferences — tabla `user_preferences` + fallback localStorage
 * `costpro:` — el mecanismo canónico de la app, sin almacenamiento
 * duplicado). Las fechas viajan como cadenas ISO 'yyyy-MM-dd' (día civil):
 * la comparación de rango es LEXICOGRÁFICA sobre cadenas, inmune a los
 * desplazamientos UTC↔local que causaban el off-by-one del día «Desde»
 * (parseISO produce medianoche UTC y el Calendar produce medianoche local:
 * en Cuba UTC-5 el día inicial quedaba excluido por ~5 horas).
 *
 * Reglas de la misión:
 *   - Rango inicial: primer día del MES ACTUAL → fecha actual (operativa de
 *     Cuba). Nunca «todo el histórico» como selección automática.
 *   - No existe la opción «Todo el período»: el usuario puede elegir un
 *     rango amplio manualmente con los selectores de fecha.
 *   - Restablecer devuelve SIEMPRE al mes actual (no al histórico completo).
 *   - Los presets 7/30/90 son ventanas de CALENDARÍAS ancladas al último
 *     dato disponible (no «últimas N observaciones»: los huecos sin
 *     cotización no comprimen el tiempo).
 */

/** Modo de selección del rango. */
export type HistoryFilterMode = 'preset' | 'custom';

/** Días de los presets rápidos (ventanas calendario). */
export const HISTORY_PRESET_DAYS = [7, 30, 90] as const;
export type HistoryPresetDays = (typeof HISTORY_PRESET_DAYS)[number];

/** Estado persistente del filtro del Histórico. */
export interface HistoryFilterState {
  mode: HistoryFilterMode;
  /** Preset activo (solo se usa en mode='preset'). */
  presetDays: HistoryPresetDays;
  /** Inicio del rango personalizado — 'yyyy-MM-dd' (día civil). */
  start: string;
  /** Fin del rango personalizado — 'yyyy-MM-dd' (día civil). */
  end: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** ¿Cadena con formato de fecha civil válida (yyyy-MM-dd)? */
export function isValidIsoDate(s: unknown): s is string {
  return typeof s === 'string' && ISO_DATE.test(s);
}

/**
 * Primer día (civil) del mes de una fecha 'yyyy-MM-dd'.
 * Puro: opera sobre cadenas — sin Date, sin zona horaria, sin deriva.
 */
export function firstDayOfMonth(dateStr: string): string {
  if (!isValidIsoDate(dateStr)) return dateStr; // defensive: caller sanea antes
  return `${dateStr.slice(0, 7)}-01`;
}

/**
 * Estado inicial del filtro: MES ACTUAL (primer día → fecha de referencia).
 * La fecha de referencia debe ser la FECHA OPERATIVA de Cuba
 * (America/Havana) — la misma regla que usa el backend para la vigencia
 * diaria (ver src/lib/operative-date.ts). Ejemplo para 2026-11-28:
 *   { mode: 'custom', start: '2026-11-01', end: '2026-11-28' }
 */
export function defaultHistoryFilter(today: string): HistoryFilterState {
  return {
    mode: 'custom',
    presetDays: 30,
    start: firstDayOfMonth(today),
    end: today,
  };
}

/**
 * Guard del estado persistido: la preferencia puede haber sido escrita por
 * una versión anterior o corromperse en el almacenamiento — un valor no
 * válido debe degradar al rango por defecto (mes actual), nunca romper el
 * tab ni resurrectar «Todo» (misión §1.3: el legado 9999 jamás vuelve a
 * ser una selección automática — degrada al mes actual).
 */
export function sanitizeHistoryFilter(
  raw: unknown,
  today: string,
): HistoryFilterState {
  const fallback = defaultHistoryFilter(today);
  if (raw == null || typeof raw !== 'object') return fallback;
  const r = raw as Record<string, unknown>;
  const validPreset = (HISTORY_PRESET_DAYS as readonly number[]).includes(Number(r.presetDays));
  const start = isValidIsoDate(r.start) ? r.start : fallback.start;
  const end = isValidIsoDate(r.end) ? r.end : fallback.end;
  const presetDays = validPreset ? (Number(r.presetDays) as HistoryPresetDays) : fallback.presetDays;
  const mode: HistoryFilterMode = r.mode === 'preset' && validPreset ? 'preset' : 'custom';
  // Coherencia mínima del rango personalizado: inicio ≤ fin; si queda
  // invertido, se degrada al mes actual (defensa, no silent-fix mágico).
  const coherent = start <= end;
  return { mode, presetDays, start: coherent ? start : fallback.start, end: coherent ? end : fallback.end };
}

/**
 * Resuelve el rango EFECTIVO (start/end, cadenas yyyy-MM-dd) que se aplica
 * a la serie:
 *   - mode='custom' → exactamente el rango guardado (se restaura tal cual
 *     fue seleccionado).
 *   - mode='preset' → ventana calendario de N días anclada al último dato
 *     disponible de la serie (incluye hoy, retrocede N-1 días): si el
 *     último dato es 2026-11-28 y el preset es 7 → [2026-11-22, 2026-11-28].
 */
export function resolveHistoryRange(
  filter: HistoryFilterState,
  lastAvailableDate: string,
): { start: string; end: string } {
  if (filter.mode === 'preset') {
    const end = isValidIsoDate(lastAvailableDate) ? lastAvailableDate : filter.end;
    return { start: shiftDays(end, -(filter.presetDays - 1)), end };
  }
  return { start: filter.start, end: filter.end };
}

/**
 * Desplaza una fecha 'yyyy-MM-dd' N días (calendario puro, sin zona
 * horaria — aritmética sobre días desde epoch civil, sin DST).
 */
export function shiftDays(dateStr: string, days: number): string {
  if (!isValidIsoDate(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
