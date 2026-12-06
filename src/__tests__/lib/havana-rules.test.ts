/**
 * Pruebas de la AUTORIDAD TEMPORAL (PILOT-005) — src/lib/time/havana-rules.ts
 *
 * Vectores de la misión (docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005 §2-3),
 * verificados contra Chromium 159 (tzdata 2026f, la única runtime CORRECTA
 * medida en la Fase A1) y contra la regla oficial IANA 2026f.
 *
 * Estos vectores NO son fechas hardcodeadas de producción: son vectores de
 * PRUEBA documentados (la misión los define expresamente).
 */
import { describe, it, expect } from 'vitest';
import {
  havanaOffsetMinutesAt,
  havanaOffsetMinutesAtLocalWallTime,
  havanaBusinessDayAt,
  currentHavanaBusinessDay,
  nextHavanaTransitionAfter,
  havanaRulesInfo,
  HAVANA_RULES_VERSION,
  HAVANA_TRANSITIONS,
  TimeRulesUncoveredError,
} from '@/lib/time/havana-rules';
import { todayBusinessDay, businessDayOf } from '@/lib/cash-report/period-attribution';
import { getOperativeDate } from '@/lib/operative-date';

const ms = (iso: string) => Date.parse(iso);

describe('havana-rules — vectores de límite de la misión (ventana dic-2026, regla UTC-4)', () => {
  it.each([
    ['2026-12-04T03:59:59Z', '2026-12-03', '23:59:59'],
    ['2026-12-04T04:00:00Z', '2026-12-04', '00:00:00'],
    ['2026-12-04T04:59:59Z', '2026-12-04', '00:59:59'],
    ['2026-12-04T05:00:00Z', '2026-12-04', '01:00:00'],
    ['2026-12-04T04:36:52Z', '2026-12-04', '00:36:52'], // instante del fallo CI PILOT-004
    ['2026-12-15T12:00:00Z', '2026-12-15', '08:00:00'],
  ])('%s → Habana %s %s con offset -240', (utc, day, wall) => {
    const t = ms(utc);
    expect(havanaOffsetMinutesAt(t)).toBe(-240);
    expect(havanaBusinessDayAt(t)).toBe(day);
    // Hora de pared = instante + offset (-240 min), leída como UTC del ancla.
    const shifted = new Date(t + -240 * 60_000);
    const expectedWall = `${day.slice(0, 4)}-${day.slice(5, 7)}-${day.slice(8, 10)}T${wall}Z`;
    expect(shifted.toISOString().slice(0, 19) + 'Z').toBe(expectedWall);
  });
});

describe('havana-rules — la excepción 2026f está codificada (sin retroceso 2026-11-01)', () => {
  it('2026-11-01T05:00:00Z NO retrocede (permanece -240)', () => {
    expect(havanaOffsetMinutesAt(ms('2026-11-01T04:59:59Z'))).toBe(-240);
    expect(havanaOffsetMinutesAt(ms('2026-11-01T05:00:00Z'))).toBe(-240);
    expect(havanaBusinessDayAt(ms('2026-11-01T05:00:00Z'))).toBe('2026-11-01');
  });

  it('2027-03-14 NO adelanta (UTC-4 continuo)', () => {
    expect(havanaOffsetMinutesAt(ms('2027-03-14T04:59:59Z'))).toBe(-240);
    expect(havanaOffsetMinutesAt(ms('2027-03-14T05:00:00Z'))).toBe(-240);
  });

  it('el retroceso previsto ocurre 2027-11-07T05:00Z', () => {
    expect(havanaOffsetMinutesAt(ms('2027-11-07T04:59:59Z'))).toBe(-240);
    expect(havanaOffsetMinutesAt(ms('2027-11-07T05:00:00Z'))).toBe(-300);
    expect(havanaBusinessDayAt(ms('2027-11-07T05:00:00Z'))).toBe('2027-11-07');
  });

  it('el período 2026-03-08 → 2027-11-07 NO tiene ninguna transición en la tabla', () => {
    const inside = HAVANA_TRANSITIONS.filter(
      (t) => t.at > '2026-03-08T05:00:00Z' && t.at < '2027-11-07T05:00:00Z',
    );
    expect(inside).toHaveLength(0);
  });

  it('las reglas estándar se reanudan después (2028 ciclo completo)', () => {
    expect(havanaOffsetMinutesAt(ms('2028-03-12T04:59:59Z'))).toBe(-300);
    expect(havanaOffsetMinutesAt(ms('2028-03-12T05:00:00Z'))).toBe(-240);
    expect(havanaOffsetMinutesAt(ms('2028-11-05T05:00:00Z'))).toBe(-300);
  });
});

describe('havana-rules — era pre-divergencia (fallback Intl exacto por pre-2026-11)', () => {
  it('verano e invierno 2025 coinciden con tzdata vieja y nueva', () => {
    expect(havanaOffsetMinutesAt(ms('2025-06-15T12:00:00Z'))).toBe(-240);
    expect(havanaBusinessDayAt(ms('2025-01-15T12:00:00Z'))).toBe('2025-01-15');
  });

  it('instante 2024-01-01 (inicio del piso) usa la base EST', () => {
    expect(havanaOffsetMinutesAt(ms('2024-01-01T00:00:00Z'))).toBe(-300);
  });
});

describe('havana-rules — fail-closed fuera del horizonte', () => {
  it('instante posterior al horizonte (2041+) lanza ERR_TIME_RULES_UNCOVERED', () => {
    expect(() => havanaOffsetMinutesAt(ms('2041-06-01T12:00:00Z'))).toThrow(TimeRulesUncoveredError);
    expect(() => havanaBusinessDayAt(ms('2042-01-01T00:00:00Z'))).toThrow(TimeRulesUncoveredError);
  });

  it('instante no finito lanza ERR_TIME_RULES_UNCOVERED', () => {
    expect(() => havanaOffsetMinutesAt(NaN)).toThrow(TimeRulesUncoveredError);
  });
});

describe('havana-rules — política de caché (nextTransitionUtc)', () => {
  it('desde dic-2026 la próxima transición es 2027-11-07T05:00Z', () => {
    expect(nextHavanaTransitionAfter(ms('2026-12-05T00:00:00Z'))).toBe('2027-11-07T05:00:00Z');
  });

  it('justo después de una transición devuelve la siguiente', () => {
    expect(nextHavanaTransitionAfter(ms('2028-03-12T05:00:01Z'))).toBe('2028-11-05T05:00:00Z');
  });
});

describe('núcleo compartido rewired (period-attribution / operative-date)', () => {
  it('todayBusinessDay() usa la autoridad versionada en el instante del fallo CI simulado', () => {
    // Con el reloj real no podemos clavar el instante; validamos la forma y la
    // coherencia con la autoridad (el valor por reloj real pertenece a hoy).
    const now = new Date();
    expect(todayBusinessDay()).toBe(havanaBusinessDayAt(now.getTime()));
    expect(/^\d{4}-\d{2}-\d{2}$/.test(todayBusinessDay())).toBe(true);
  });

  it('businessDayOf convierte el instante del fallo CI al día correcto (2026-12-04)', () => {
    expect(businessDayOf('2026-12-04T04:36:52Z')).toBe('2026-12-04');
    expect(businessDayOf('2026-12-04T03:59:59Z')).toBe('2026-12-03');
  });

  it('businessDayOf pasa date-only sin tocarlo', () => {
    expect(businessDayOf('2026-12-04')).toBe('2026-12-04');
  });

  it('getOperativeDate (Diviza) usa la autoridad versionada', () => {
    expect(getOperativeDate(new Date('2026-10-26T00:30:00Z'))).toBe('2026-10-25');
    expect(getOperativeDate(new Date('2026-10-26T05:30:00Z'))).toBe('2026-10-26');
    expect(getOperativeDate(new Date('2026-12-04T04:36:52Z'))).toBe('2026-12-04');
  });

  it('currentHavanaBusinessDay acepta inyección de reloj (determinista en tests)', () => {
    expect(currentHavanaBusinessDay(ms('2026-12-04T04:00:00Z'))).toBe('2026-12-04');
    expect(currentHavanaBusinessDay(ms('2026-12-04T03:59:59Z'))).toBe('2026-12-03');
  });

  it('havanaRulesInfo produce el contrato completo con versión', () => {
    const info = havanaRulesInfo(ms('2026-12-04T04:36:52Z'));
    expect(info.businessDate).toBe('2026-12-04');
    expect(info.timezone).toBe('America/Havana');
    expect(info.serverInstant).toBe('2026-12-04T04:36:52Z');
    expect(info.rulesVersion).toBe(HAVANA_RULES_VERSION);
    expect(info.nextTransitionUtc).toBe('2027-11-07T05:00:00Z');
  });
});

describe('paridad estructural con la migración SQL (app_time.havana_transitions)', () => {
  it('el módulo TS contiene exactamente 32 transiciones, todas a 05:00Z', () => {
    expect(HAVANA_TRANSITIONS).toHaveLength(32);
    for (const t of HAVANA_TRANSITIONS) {
      expect(t.at.endsWith('T05:00:00Z')).toBe(true);
      expect([-240, -300]).toContain(t.offsetMinutes);
    }
  });
});


// ── PILOT-007 · Línea D — offset por HORA LOCAL DE PARED ────────────────────
describe('havanaOffsetMinutesAtLocalWallTime — autoridad para horas de pared', () => {
  const wall = (y: number, mo: number, d: number, h = 12, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

  it('excepción 2026f: 1 de noviembre de 2026 sigue UTC−4 (retroceso anulado)', () => {
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2026, 11, 1, 0, 30))).toBe(-240);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2026, 12, 15, 8))).toBe(-240);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2027, 3, 14, 9))).toBe(-240);
  });

  it('retroceso real 2027-11-07: pared 23:59 (6 nov) → −240; la hora repetida [00:00–01:00) → −300 (semántica documentada: período posterior)', () => {
    // La pared salta de 01:00 (UTC−4) a 00:00 (UTC−5) a las 05:00Z; las horas
    // de pared [00:00, 01:00) del 7-nov existen DOS veces — se atribuyen al
    // período POSTERIOR (decisión documentada para un metadato de frescura).
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2027, 11, 6, 23, 59))).toBe(-240);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2027, 11, 7, 0, 30))).toBe(-300);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2027, 11, 7, 0, 59))).toBe(-300);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2027, 11, 7, 1, 0))).toBe(-300);
  });

  it('adelanto 2026-03-08: 7 de marzo → −300; 8 de marzo → −240', () => {
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2026, 3, 7, 23))).toBe(-300);
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2026, 3, 8, 3))).toBe(-240);
  });

  it('invierno estándar 2026: enero → −300', () => {
    expect(havanaOffsetMinutesAtLocalWallTime(wall(2026, 1, 15, 15))).toBe(-300);
  });

  it('fail-closed fuera del horizonte y bajo el piso (margen 24h)', () => {
    expect(() => havanaOffsetMinutesAtLocalWallTime(wall(2042, 1, 15))).toThrow(TimeRulesUncoveredError);
    expect(() => havanaOffsetMinutesAtLocalWallTime(wall(2023, 1, 15))).toThrow(TimeRulesUncoveredError);
    // Dentro del margen de 24h del piso: resuelve con la base.
    expect(havanaOffsetMinutesAtLocalWallTime(Date.UTC(2024, 0, 1, 12))).toBe(-300);
  });
});
