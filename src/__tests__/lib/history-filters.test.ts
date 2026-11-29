/**
 * history-filters.test.ts — CP-FX-UX-REDESIGN-002 (FASE 1 y FASE 8).
 *
 * Pruebas de los filtros persistentes del tab Histórico:
 *   1. Rango predeterminado = MES ACTUAL (primer día del mes → fecha de
 *      referencia), calculado dinámicamente — nunca «todo el histórico».
 *   2. La opción «Todo el período» NO existe como estado posible: los
 *      presets válidos son exactamente 7/30/90 (el 9999 legado se
 *      rechaza/sanea a rango personalizado, jamás a «todo»).
 *   3. Restauración exacta: el rango personalizado se aplica tal cual fue
 *      seleccionado (cadenas de fecha civil, comparación lexicográfica —
 *      sin desplazamientos UTC↔local).
 *   4. Presets como ventanas de CALENDARIO ancladas al último dato
 *      disponible (no «últimas N observaciones»).
 *   5. Restablecer devuelve al mes actual.
 *   6. Saneado de valores persistidos corruptos/inversos → mes actual.
 */
import { describe, it, expect } from 'vitest';
import {
  defaultHistoryFilter,
  sanitizeHistoryFilter,
  resolveHistoryRange,
  firstDayOfMonth,
  shiftDays,
  HISTORY_PRESET_DAYS,
  type HistoryFilterState,
} from '@/lib/exchange-intelligence/history-filters';

describe('CP-FX-UX-REDESIGN-002 · defaultHistoryFilter — rango predeterminado = mes actual', () => {
  it('para el 28 de noviembre de 2026 → desde 01/11/2026 hasta 28/11/2026 (caso de la misión §1.1)', () => {
    const f = defaultHistoryFilter('2026-11-28');
    expect(f.mode).toBe('custom');
    expect(f.start).toBe('2026-11-01');
    expect(f.end).toBe('2026-11-28');
  });

  it('primer día del mes se calcula dinámicamente (cero valores fijos): mes de enero y de diciembre', () => {
    expect(defaultHistoryFilter('2027-01-09').start).toBe('2027-01-01');
    expect(defaultHistoryFilter('2025-12-31').start).toBe('2025-12-01');
    expect(firstDayOfMonth('2026-02-14')).toBe('2026-02-01');
  });

  it('NUNCA selecciona «todo el histórico» por defecto: el rango inicial es acotado al mes en curso', () => {
    // Aunque la serie tenga años de datos, el filtro inicial cubre solo el mes.
    const f = defaultHistoryFilter('2026-11-28');
    const range = resolveHistoryRange(f, '2026-11-28');
    expect(range.start).toBe('2026-11-01');
    expect(range.end).toBe('2026-11-28');
    expect(range.end > range.start).toBe(true);
    // Duración máxima del rango: el propio mes (≤ 31 días).
    const days = (Date.parse(range.end) - Date.parse(range.start)) / 86_400_000 + 1;
    expect(days).toBeLessThanOrEqual(31);
  });

  it('cambia de mes correctamente en el paso de mes (28/02 → 01/02)', () => {
    expect(defaultHistoryFilter('2026-02-28').start).toBe('2026-02-01');
    expect(defaultHistoryFilter('2026-03-01').start).toBe('2026-03-01');
  });
});

describe('CP-FX-UX-REDESIGN-002 · eliminación de «Todo el período» (misión §1.3)', () => {
  it('los presets válidos son EXACTAMENTE 7/30/90 — el 9999 legado no existe en el dominio', () => {
    expect(HISTORY_PRESET_DAYS).toEqual([7, 30, 90]);
    expect((HISTORY_PRESET_DAYS as readonly number[]).includes(9999)).toBe(false);
  });

  it('un valor persistido legado con presetDays=9999 se sanea: jamás «todo»', () => {
    const legacy = sanitizeHistoryFilter(
      { mode: 'preset', presetDays: 9999, start: '2026-11-01', end: '2026-11-28' } as any,
      '2026-11-28',
    );
    // El 9999 NO es un preset válido → se degrada al rango por defecto (mes actual)
    expect(legacy.presetDays).toBe(30);
    expect(legacy.mode).toBe('custom');
    expect(legacy.start).toBe('2026-11-01');
    expect(legacy.end).toBe('2026-11-28');
  });

  it('un rango «todo el histórico» solo puede ser EXPLÍCITO y manual (custom), nunca automático', () => {
    // El usuario PUEDE guardar manualmente un rango amplio — se respeta tal cual…
    const wide = sanitizeHistoryFilter(
      { mode: 'custom', presetDays: 30, start: '2025-12-25', end: '2026-11-28' },
      '2026-11-28',
    );
    expect(wide.start).toBe('2025-12-25');
    expect(wide.end).toBe('2026-11-28');
    // …pero ningún preset lo fabrica por sí mismo.
    for (const days of HISTORY_PRESET_DAYS) {
      const r = resolveHistoryRange({ mode: 'preset', presetDays: days, start: '', end: '' }, '2026-11-28');
      const span = (Date.parse(r.end) - Date.parse(r.start)) / 86_400_000 + 1;
      expect(span).toBe(days);
    }
  });
});

describe('CP-FX-UX-REDESIGN-002 · resolveHistoryRange — presets calendario y restauración exacta', () => {
  it('preset 7 días anclado al último dato disponible: [2026-11-22, 2026-11-28]', () => {
    const r = resolveHistoryRange({ mode: 'preset', presetDays: 7, start: 'x', end: 'y' } as HistoryFilterState, '2026-11-28');
    expect(r.start).toBe('2026-11-22');
    expect(r.end).toBe('2026-11-28');
  });

  it('preset 30 días: ventana calendario real (no 30 observaciones — los huecos no comprimen el tiempo)', () => {
    const r = resolveHistoryRange({ mode: 'preset', presetDays: 30, start: '', end: '' } as HistoryFilterState, '2026-11-28');
    expect(r.start).toBe('2026-10-30');
    expect(r.end).toBe('2026-11-28');
    expect(shiftDays(r.end, -29)).toBe(r.start);
  });

  it('custom: el rango se aplica EXACTAMENTE como fue seleccionado (inmune a zona horaria)', () => {
    // Día de inicio en el límite: comparación lexicográfica de cadenas — el
    // día «Desde» SIEMPRE queda incluido (el bug UTC lo excluía ~5 horas).
    const r = resolveHistoryRange({ mode: 'custom', presetDays: 30, start: '2026-11-01', end: '2026-11-28' }, '2026-11-28');
    expect(r).toEqual({ start: '2026-11-01', end: '2026-11-28' });
    expect('2026-11-01' >= r.start).toBe(true); // inclusivo por cadena
  });

  it('sin último dato disponible, el preset se ancla a la fecha de referencia', () => {
    const r = resolveHistoryRange({ mode: 'preset', presetDays: 7, start: '', end: '' } as HistoryFilterState, '2026-11-28');
    expect(r.end).toBe('2026-11-28');
  });
});

describe('CP-FX-UX-REDESIGN-002 · sanitizeHistoryFilter — restauración robusta', () => {
  it('valor nulo o corrupto → mes actual (el tab nunca se rompe)', () => {
    for (const bad of [null, undefined, 'basura', 42, {}]) {
      const f = sanitizeHistoryFilter(bad, '2026-11-28');
      expect(f.start).toBe('2026-11-01');
      expect(f.end).toBe('2026-11-28');
    }
  });

  it('rango invertido (start > end) se degrada al mes actual — defensa', () => {
    const f = sanitizeHistoryFilter({ mode: 'custom', presetDays: 30, start: '2026-11-28', end: '2026-11-01' }, '2026-11-28');
    expect(f.start).toBe('2026-11-01');
    expect(f.end).toBe('2026-11-28');
  });

  it('fechas con formato inválido → se reemplazan por las del mes actual', () => {
    const f = sanitizeHistoryFilter({ mode: 'custom', presetDays: 30, start: '2026/11/01', end: '28-11-2026' }, '2026-11-28');
    expect(f.start).toBe('2026-11-01');
    expect(f.end).toBe('2026-11-28');
  });

  it('un estado válido persistido se conserva INTACTO (restauración exacta de la selección)', () => {
    const original: HistoryFilterState = { mode: 'custom', presetDays: 90, start: '2026-10-15', end: '2026-11-20' };
    expect(sanitizeHistoryFilter(original, '2026-11-28')).toEqual(original);
  });

  it('«Restablecer» = defaultHistoryFilter(fecha vigente) → SIEMPRE el mes actual (misión §1.4)', () => {
    // El restablecimiento recalcula con la fecha del momento del clic.
    const reset = defaultHistoryFilter('2026-11-28');
    expect(reset.mode).toBe('custom');
    expect(reset.start).toBe('2026-11-01');
    // Y si se restablece otro día, el mes es el de ESA fecha (dinámico).
    const otroDia = defaultHistoryFilter('2026-12-03');
    expect(otroDia.start).toBe('2026-12-01');
    expect(otroDia.end).toBe('2026-12-03');
  });
});

describe('CP-FX-UX-REDESIGN-002 · shiftDays — aritmética calendario pura (sin zona horaria)', () => {
  it('desplaza días sin deriva DST ni UTC (cruce de mes y de año)', () => {
    expect(shiftDays('2026-11-28', -7)).toBe('2026-11-21');
    expect(shiftDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('preserva el día civil exacto (2026-11-22 + 6 = 2026-11-28, sin off-by-one)', () => {
    expect(shiftDays('2026-11-22', 6)).toBe('2026-11-28');
  });
});
