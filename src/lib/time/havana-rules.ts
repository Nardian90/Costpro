/**
 * havana-rules.ts — AUTORIDAD TEMPORAL DEL DÍA DE NEGOCIO (PILOT-005).
 *
 * Fuente ÚNICA de la regla temporal de `America/Havana`, VERSIONADA e
 * independiente del ICU/tzdata del runtime (navegador, Node, Bun, Vercel).
 *
 * ── Problema demostrado (Fase A1, docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005) ──
 * IANA tzdata 2026f (2026-10-27): Cuba NO retrocedió el 2026-11-01; mantiene
 * UTC−4 continuo desde 2026-03-08T05:00Z hasta 2027-11-07T05:00Z. Los runtimes
 * con tzdata atrasada (Node 24, Bun 1.3.x, PostgreSQL 17.x de Supabase) sí
 * aplican el retroceso anulado → divergen del mundo real en la ventana diaria
 * 04:00–05:00 UTC durante TODO el período. Solo Chromium 159 lleva 2026f.
 *
 * ── Diseño ──
 * · Tabla de transiciones versionada (rule_version '2026f') verificada contra
 *   Chromium 159 (= 2026f) por sonda dirigida: 32 transiciones (todas a
 *   05:00Z) sobre una base EST −300; horizonte cubierto 2024-01-01 →
 *   2041-01-01T00:00:00Z.
 * · Instantes ANTERIORES al horizonte inferior (2024-01-01Z): fallback Intl.
 *   SEGURIDAD DEL FALLBACK: la divergencia de tzdata solo existe dentro del
 *   período 2026-11-01 → 2027-11-07; para instantes anteriores, tzdata vieja y
 *   nueva producen EXACTAMENTE el mismo resultado (verificado A1), por lo que el
 *   fallback Intl es exacto para documentos históricos.
 * · Instantes posteriores al horizonte superior: FAIL-CLOSED
 *   (`ERR_TIME_RULES_UNCOVERED`) — jamás se adivina el futuro. Estrategia de
 *   actualización: regenerar tabla+módulo desde la nueva release IANA (ver
 *   docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005/DIAGNOSTICO.md §4).
 * · Paridad con la BD: la migración `20261205000000_autoridad_temporal_dia_negocio.sql`
 *   siembra LA MISMA tabla en `app_time.havana_transitions`; los tests de
 *   límites (unit) y las pruebas E2E de ventanas prueban la coherencia.
 *
 * Este módulo es PURO (sin I/O ni efectos) y se usa igual en cliente y servidor.
 */

/** Versión IANA de la que proviene la tabla de reglas. */
export const HAVANA_RULES_VERSION = '2026f';

/** Zona horaria de negocio de COSTPRO. */
export const BUSINESS_TIMEZONE = 'America/Havana';

/** Instante (ISO) a partir del cual la tabla cubre todas las reglas. */
export const RULES_FLOOR_UTC = '2024-01-01T00:00:00Z';

/** Instante (ISO) del último instante cubierto (exclusivo). FAIL-CLOSED después. */
export const RULES_HORIZON_UTC = '2041-01-01T00:00:00Z';

/** Offset vigente ANTES de la primera transición de la tabla (invierno 2024: EST). */
const BASE_OFFSET_MINUTES = -300;

/**
 * Transiciones America/Havana según tzdata 2026f (verificadas contra Chromium
 * 159 por sonda dirigida de 34 instantes candidatos; todas a 05:00Z).
 * La excepción 2026f es explícita: NO existe transición 2026-11-01 ni
 * 2027-03-14 (UTC−4 continuo entre 2026-03-08T05:00Z y 2027-11-07T05:00Z).
 */
export const HAVANA_TRANSITIONS: ReadonlyArray<{
  /** Instante UTC (ISO) en el que entra en vigor el offset. */
  at: string;
  /** Nuevo offset en minutos (negativo = oeste). */
  offsetMinutes: number;
}> = Object.freeze([
  { at: '2024-03-10T05:00:00Z', offsetMinutes: -240 },
  { at: '2024-11-03T05:00:00Z', offsetMinutes: -300 },
  { at: '2025-03-09T05:00:00Z', offsetMinutes: -240 },
  { at: '2025-11-02T05:00:00Z', offsetMinutes: -300 },
  { at: '2026-03-08T05:00:00Z', offsetMinutes: -240 },
  // ── Excepción 2026f: sin retroceso 2026-11-01 y sin adelanto 2027-03-14 ──
  { at: '2027-11-07T05:00:00Z', offsetMinutes: -300 },
  { at: '2028-03-12T05:00:00Z', offsetMinutes: -240 },
  { at: '2028-11-05T05:00:00Z', offsetMinutes: -300 },
  { at: '2029-03-11T05:00:00Z', offsetMinutes: -240 },
  { at: '2029-11-04T05:00:00Z', offsetMinutes: -300 },
  { at: '2030-03-10T05:00:00Z', offsetMinutes: -240 },
  { at: '2030-11-03T05:00:00Z', offsetMinutes: -300 },
  { at: '2031-03-09T05:00:00Z', offsetMinutes: -240 },
  { at: '2031-11-02T05:00:00Z', offsetMinutes: -300 },
  { at: '2032-03-14T05:00:00Z', offsetMinutes: -240 },
  { at: '2032-11-07T05:00:00Z', offsetMinutes: -300 },
  { at: '2033-03-13T05:00:00Z', offsetMinutes: -240 },
  { at: '2033-11-06T05:00:00Z', offsetMinutes: -300 },
  { at: '2034-03-12T05:00:00Z', offsetMinutes: -240 },
  { at: '2034-11-05T05:00:00Z', offsetMinutes: -300 },
  { at: '2035-03-11T05:00:00Z', offsetMinutes: -240 },
  { at: '2035-11-04T05:00:00Z', offsetMinutes: -300 },
  { at: '2036-03-09T05:00:00Z', offsetMinutes: -240 },
  { at: '2036-11-02T05:00:00Z', offsetMinutes: -300 },
  { at: '2037-03-08T05:00:00Z', offsetMinutes: -240 },
  { at: '2037-11-01T05:00:00Z', offsetMinutes: -300 },
  { at: '2038-03-14T05:00:00Z', offsetMinutes: -240 },
  { at: '2038-11-07T05:00:00Z', offsetMinutes: -300 },
  { at: '2039-03-13T05:00:00Z', offsetMinutes: -240 },
  { at: '2039-11-06T05:00:00Z', offsetMinutes: -300 },
  { at: '2040-03-11T05:00:00Z', offsetMinutes: -240 },
  { at: '2040-11-04T05:00:00Z', offsetMinutes: -300 },
]);

const TRANSITION_MS: ReadonlyArray<{ ms: number; offsetMinutes: number }> =
  HAVANA_TRANSITIONS.map((t) => ({ ms: Date.parse(t.at), offsetMinutes: t.offsetMinutes }));

const FLOOR_MS = Date.parse(RULES_FLOOR_UTC);
const HORIZON_MS = Date.parse(RULES_HORIZON_UTC);

/** Error estable cuando la fecha canónica no puede determinarse (fail-closed). */
export class TimeRulesUncoveredError extends Error {
  readonly code = 'ERR_TIME_RULES_UNCOVERED';
  constructor(message: string) {
    super(message);
    this.name = 'TimeRulesUncoveredError';
  }
}

/**
 * Offset (minutos) de America/Havana respecto a UTC en el instante dado (ms).
 *
 * · [FLOOR, HORIZON) → tabla versionada (determinista en TODOS los runtimes).
 * · < FLOOR → fallback Intl (exacto: era pre-divergencia, tzdata vieja y nueva
 *   coinciden; ver cabecera). Si el runtime ni siquiera soporta Havana en Intl,
 *   lanza fail-closed (no se inventa un offset).
 * · ≥ HORIZON → FAIL-CLOSED (ERR_TIME_RULES_UNCOVERED).
 */
export function havanaOffsetMinutesAt(instantMs: number): number {
  if (!Number.isFinite(instantMs)) {
    throw new TimeRulesUncoveredError('instante no finito: no se puede determinar el offset de negocio');
  }
  if (instantMs >= HORIZON_MS) {
    throw new TimeRulesUncoveredError(
      `el instante ${new Date(instantMs).toISOString()} supera el horizonte de las reglas temporales (${RULES_HORIZON_UTC}, versión ${HAVANA_RULES_VERSION})`,
    );
  }
  if (instantMs >= FLOOR_MS) {
    let offset = BASE_OFFSET_MINUTES;
    for (const t of TRANSITION_MS) {
      if (instantMs >= t.ms) offset = t.offsetMinutes;
      else break;
    }
    return offset;
  }
  // Era pre-horizonte-inferior: fallback Intl (seguro por pre-divergencia).
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIMEZONE, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts: Record<string, string> = {};
    for (const part of dtf.formatToParts(new Date(instantMs))) {
      if (part.type !== 'literal') parts[part.type] = part.value;
    }
    const asUtc = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour) % 24, Number(parts.minute), Number(parts.second),
    );
    return Math.round((asUtc - instantMs) / 60000);
  } catch (e) {
    throw new TimeRulesUncoveredError(
      `el runtime no puede resolver America/Havana para un instante pre-${RULES_FLOOR_UTC}: ${(e as Error).message}`,
    );
  }
}

/**
 * Offset (minutos) de America/Havana para una HORA LOCAL DE PARED dada como
 * instante "tal cual UTC" (p. ej. Date.UTC(2026, 10, 25, 17, 30) para el
 * texto "25/10/2026 5:30 p. m." de un proveedor).
 *
 * PILOT-007 · Línea D (diviza-scraper): sustituye la aproximación manual
 * «2.º domingo de marzo → 1.º de noviembre» — EQUIVOCADA desde el 2026-11-01
 * (excepción 2026f: Cuba SIN retroceso hasta 2027-11-07).
 *
 * Semántica: el período k cubre horas de pared
 *   [T_k + O_k , T_{k+1} + O_{k+1})
 * (la pared salta de T_{k+1}+O_k a T_{k+1}+O_{k+1}). En la hora repetida del
 * retroceso (solapamiento) se atribuye al período POSTERIOR; en el hueco del
 * adelanto (hora inexistente) al período ANTERIOR — decisión documentada para
 * un metadato de frescura (minute-granularity).
 *
 * Fail-closed: fuera de [FLOOR, HORIZON) lanza TimeRulesUncoveredError
 * (el llamador decide; en diviza-scraper el metadato queda null, la captura
 * NO falla — mismo contrato que parseDivizaUpdatedAt).
 */
export function havanaOffsetMinutesAtLocalWallTime(localWallMs: number): number {
  if (!Number.isFinite(localWallMs)) {
    throw new TimeRulesUncoveredError('hora local no finita: no se puede determinar el offset de negocio');
  }
  if (localWallMs >= HORIZON_MS + 24 * 60 * 60 * 1000) {
    throw new TimeRulesUncoveredError(
      `la hora local ${new Date(localWallMs).toISOString()} supera el horizonte de las reglas temporales (${RULES_HORIZON_UTC}, versión ${HAVANA_RULES_VERSION})`,
    );
  }
  if (localWallMs < FLOOR_MS - 24 * 60 * 60 * 1000) {
    throw new TimeRulesUncoveredError(
      `la hora local ${new Date(localWallMs).toISOString()} es anterior al piso de las reglas (${RULES_FLOOR_UTC})`,
    );
  }
  // Período 0 = base (EST −300) antes de la primera transición; el margen de
  // ±24h cubre la imprecisión de tratar la pared "tal cual UTC".
  let lo = FLOOR_MS - 24 * 60 * 60 * 1000;
  let loOffset = BASE_OFFSET_MINUTES;
  for (let i = 0; i < TRANSITION_MS.length; i++) {
    const t = TRANSITION_MS[i];
    const hi = i + 1 < TRANSITION_MS.length ? TRANSITION_MS[i + 1].ms : HORIZON_MS;
    // Rango de pared del período i.
    const wallStart = t.ms + t.offsetMinutes * 60_000;
    const hiOffset = TRANSITION_MS[i + 1]?.offsetMinutes ?? t.offsetMinutes;
    const wallEnd = hi + hiOffset * 60_000;
    if (localWallMs >= wallStart && localWallMs < wallEnd) {
      return t.offsetMinutes;
    }
    lo = t.ms;
    loOffset = t.offsetMinutes;
  }
  // Antes de la primera transición (pared < primera transición + su offset).
  const first = TRANSITION_MS[0];
  if (localWallMs < first.ms + first.offsetMinutes * 60_000) {
    return BASE_OFFSET_MINUTES;
  }
  return loOffset;
}

/**
 * Día de negocio (YYYY-MM-DD) de un instante (ms) según la autoridad versionada.
 */
export function havanaBusinessDayAt(instantMs: number): string {
  const offset = havanaOffsetMinutesAt(instantMs);
  // El día local = instante + offset, leído como fecha UTC del ancla desplazada.
  const shifted = new Date(instantMs + offset * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Día de negocio ACTUAL (YYYY-MM-DD). Nunca lanza en operación normal
 * (el instante actual está dentro del horizonte hasta 2041).
 */
export function currentHavanaBusinessDay(nowMs: number = Date.now()): string {
  return havanaBusinessDayAt(nowMs);
}

/**
 * Próxima transición de la tabla después del instante (ms), o null si no hay
 * (más allá del horizonte). Se usa para la política de caché del contrato
 * (`/api/business-date`): la caché expira ANTES de la próxima transición para
 * que el día de ayer jamás sobreviva a la medianoche Habana.
 */
export function nextHavanaTransitionAfter(instantMs: number): string | null {
  for (const t of TRANSITION_MS) {
    if (t.ms > instantMs) return new Date(t.ms).toISOString().replace('.000Z', 'Z');
  }
  return null;
}

/** Información completa de la autoridad (misma forma que la RPC de la BD). */
export function havanaRulesInfo(nowMs: number = Date.now()): {
  businessDate: string;
  timezone: string;
  serverInstant: string;
  rulesVersion: string;
  nextTransitionUtc: string | null;
} {
  return {
    businessDate: currentHavanaBusinessDay(nowMs),
    timezone: BUSINESS_TIMEZONE,
    serverInstant: new Date(nowMs).toISOString().replace('.000Z', 'Z'),
    rulesVersion: HAVANA_RULES_VERSION,
    nextTransitionUtc: nextHavanaTransitionAfter(nowMs),
  };
}
