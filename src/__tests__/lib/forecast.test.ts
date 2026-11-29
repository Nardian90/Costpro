/**
 * forecast.test.ts — CP-FX-UX-REDESIGN-002 (FASE 3/6): motor único de
 * proyección.
 *
 * Prueba los contratos de la misión:
 *   - «Cuando las entradas, las fechas, el modelo y el conjunto de datos
 *     sean iguales, el motor compartido debe producir resultados iguales»
 *     (raíz del caso 843 vs 989: dos consumidores, mismo motor → mismo
 *     número; distinta ventana → distinto número PERO comunicado).
 *   - Eje x en días REALES de calendario: los huecos NO comprimen el tiempo
 *     (el salto elToque→Diviza de ~3 meses no cuenta como 1 paso).
 *   - Puerta de honestidad: < 5 obs. o R² < 0.4 → sin proyección, con
 *     explicación (misión §3.2).
 *   - Caso de referencia 28/11/2026: la ventana de 30 días sobre la serie
 *     Diviza real (25/10→28/11) proyecta desde 980 con la pendiente real.
 */
import { describe, it, expect } from 'vitest';
import {
  linearTrendFromDatedSeries,
  forecastDatedSeries,
  confidenceFromR2,
  type DatedPoint,
} from '@/lib/exchange-intelligence/forecast';

/** Serie Diviza REAL de producción (25/10 → 28/11/2026), 35 observaciones. */
const DIVIZA_REAL: DatedPoint[] = [
  { date: '2026-10-25', value: 840 }, { date: '2026-10-26', value: 845 },
  { date: '2026-10-27', value: 845 }, { date: '2026-10-28', value: 850 },
  { date: '2026-10-29', value: 860 }, { date: '2026-10-30', value: 870 },
  { date: '2026-10-31', value: 880 }, { date: '2026-11-01', value: 900 },
  { date: '2026-11-02', value: 900 }, { date: '2026-11-03', value: 910 },
  { date: '2026-11-04', value: 915 }, { date: '2026-11-05', value: 920 },
  { date: '2026-11-06', value: 930 }, { date: '2026-11-07', value: 935 },
  { date: '2026-11-08', value: 930 }, { date: '2026-11-09', value: 925 },
  { date: '2026-11-10', value: 915 }, { date: '2026-11-11', value: 910 },
  { date: '2026-11-12', value: 910 }, { date: '2026-11-13', value: 910 },
  { date: '2026-11-14', value: 915 }, { date: '2026-11-15', value: 920 },
  { date: '2026-11-16', value: 925 }, { date: '2026-11-17', value: 930 },
  { date: '2026-11-18', value: 935 }, { date: '2026-11-19', value: 935 },
  { date: '2026-11-20', value: 950 }, { date: '2026-11-21', value: 955 },
  { date: '2026-11-22', value: 960 }, { date: '2026-11-23', value: 970 },
  { date: '2026-11-24', value: 970 }, { date: '2026-11-25', value: 975 },
  { date: '2026-11-26', value: 980 }, { date: '2026-11-27', value: 980 },
  { date: '2026-11-28', value: 980 },
];

describe('CP-FX-UX-REDESIGN-002 · motor único — determinismo e igualdad de resultados', () => {
  it('iguales entradas + igual ventana + igual modelo → resultado EXACTAMENTE igual (raíz del 843 vs 989)', () => {
    // Dos «consumidores» distintos (producto y escenarios) con la misma
    // serie y ventana reciben el MISMO número del motor compartido.
    const a = forecastDatedSeries(DIVIZA_REAL, 30, 7);
    const b = forecastDatedSeries(DIVIZA_REAL, 30, 7);
    expect(a.projectedRate).toBe(b.projectedRate);
    expect(a.r2).toBe(b.r2);
    expect(a.windowLabel).toBe(b.windowLabel);
  });

  it('ventanas distintas producen valores distintos PERO ambas comunicables y reproducibles', () => {
    const w30 = forecastDatedSeries(DIVIZA_REAL, 30, 7);
    const w90 = forecastDatedSeries(DIVIZA_REAL, 90, 7);
    // Ambas ventanas son válidas y están etiquetadas — la diferencia ya no
    // es una «inconsistencia inexplicable» sino una elección visible.
    expect(w30.windowLabel).toContain('30 días');
    expect(w90.windowLabel).toContain('90 días');
    expect(w30.projectedRate).not.toBe(w90.projectedRate);
  });

  it('determinista: el mismo input re-evaluado produce idéntica pendiente e intercepto', () => {
    const m1 = linearTrendFromDatedSeries(DIVIZA_REAL, 30);
    const m2 = linearTrendFromDatedSeries([...DIVIZA_REAL].reverse().slice().reverse(), 30);
    expect(m1?.slope).toBe(m2?.slope);
    expect(m1?.intercept).toBe(m2?.intercept);
    expect(m1?.r2).toBe(m2?.r2);
  });
});

describe('CP-FX-UX-REDESIGN-002 · eje x en días REALES de calendario (huecos sin comprimir)', () => {
  it('un hueco de 87 días NO se comprime a 1 paso: la pendiente respeta la duración real', () => {
    // Dos puntos con hueco de 87 días (el salto elToque→Diviza) + rampa final.
    const withGap: DatedPoint[] = [
      { date: '2026-07-28', value: 675 },
      { date: '2026-10-25', value: 840 }, // +87 días, +165 CUP
      { date: '2026-11-10', value: 900 },
      { date: '2026-11-20', value: 950 },
      { date: '2026-11-28', value: 980 },
    ];
    const m = linearTrendFromDatedSeries(withGap, 365);
    expect(m).not.toBeNull();
    // Pendiente media real ≈ (980-675)/123 días ≈ +2.48 CUP/día.
    // Con x=índice (comprimido) sería (980-675)/4 pasos ≈ +76/paso.
    expect(m!.slope).toBeGreaterThan(1.5);
    expect(m!.slope).toBeLessThan(4);
  });

  it('series con el MISMO recorrido pero distinta densidad de obs. dan pendientes equivalentes', () => {
    // Recta exacta de +4 CUP/día (900 el 2026-11-01 → 980 el 2026-11-21).
    const daily = [
      { date: '2026-11-01', value: 900 }, { date: '2026-11-06', value: 920 },
      { date: '2026-11-11', value: 940 }, { date: '2026-11-16', value: 960 },
      { date: '2026-11-21', value: 980 },
    ];
    // Misma recta con observaciones intermedias (misma pendiente CUP/día).
    const denser = [
      { date: '2026-11-01', value: 900 }, { date: '2026-11-03', value: 908 },
      { date: '2026-11-06', value: 920 }, { date: '2026-11-08', value: 928 },
      { date: '2026-11-11', value: 940 }, { date: '2026-11-13', value: 948 },
      { date: '2026-11-16', value: 960 }, { date: '2026-11-18', value: 968 },
      { date: '2026-11-21', value: 980 },
    ];
    const m1 = linearTrendFromDatedSeries(daily, 60)!;
    const m2 = linearTrendFromDatedSeries(denser, 60)!;
    expect(m2.slope).toBeCloseTo(m1.slope, 6); // misma pendiente CUP/día
    expect(m1.slope).toBeCloseTo(4, 6);
    expect(m1.r2).toBeCloseTo(1, 6);
    expect(m2.r2).toBeCloseTo(1, 6);
  });

  it('la pendiente se expresa por DÍA de calendario (misma serie, ventana 30: ≈ +4.9 CUP/día)', () => {
    const m = linearTrendFromDatedSeries(DIVIZA_REAL, 30);
    // Ventana 30 días sobre la serie real: ~ (980-935ish)/29 días.
    expect(m!.slope).toBeGreaterThan(1);
    expect(m!.slope).toBeLessThan(8);
    expect(m!.samples).toBeGreaterThanOrEqual(5);
  });
});

describe('CP-FX-UX-REDESIGN-002 · puerta de honestidad (misión §3.2)', () => {
  it('menos de 5 observaciones → SIN modelo ni proyección', () => {
    const few: DatedPoint[] = [
      { date: '2026-11-25', value: 975 },
      { date: '2026-11-26', value: 980 },
      { date: '2026-11-27', value: 980 },
      { date: '2026-11-28', value: 980 },
    ];
    const r = forecastDatedSeries(few, 30, 7);
    expect(r.model).toBeNull();
    expect(r.projectedRate).toBeNull();
    expect(r.reliable).toBe(false);
    expect(r.note).toContain('suficientes observaciones');
  });

  it('serie sin tendencia (ruido plano) → R² bajo → sin proyección confiable y con explicación', () => {
    // Ruido alternante sin dirección: la recta no explica nada.
    const noise: DatedPoint[] = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-10-${String(1 + i).padStart(2, '0')}`,
      value: i % 2 === 0 ? 960 : 940,
    }));
    const r = forecastDatedSeries(noise, 60, 7);
    expect(r.r2).toBeLessThan(0.4);
    expect(r.projectedRate).toBeNull();
    expect(r.reliable).toBe(false);
    expect(r.note).toContain('R²');
  });

  it('R² alto NO es garantía: la nota siempre aclara «escenario estadístico»', () => {
    const r = forecastDatedSeries(DIVIZA_REAL, 30, 7);
    expect(r.reliable).toBe(true);
    expect(r.note).toContain('Escenario estadístico');
    expect(r.note).toContain('R²');
    expect(r.windowLabel).toContain('→');
  });

  it('confidenceFromR2: umbrales 0.70/0.40 idénticos en toda la app', () => {
    expect(confidenceFromR2(0.9)).toBe('alta');
    expect(confidenceFromR2(0.7)).toBe('alta');
    expect(confidenceFromR2(0.55)).toBe('media');
    expect(confidenceFromR2(0.4)).toBe('media');
    expect(confidenceFromR2(0.2)).toBe('baja');
  });
});

describe('CP-FX-UX-REDESIGN-002 · caso de referencia 28/11/2026 (980 CUP/USD)', () => {
  it('la proyección a 7 días PARTE de la última observación real (980) con la pendiente de la ventana', () => {
    const r = forecastDatedSeries(DIVIZA_REAL, 30, 7);
    expect(r.reliable).toBe(true);
    expect(r.model!.windowEnd).toBe('2026-11-28');
    // Proyección razonable: sube desde 980 con pendiente positiva moderada.
    expect(r.projectedRate!).toBeGreaterThan(980);
    expect(r.projectedRate!).toBeLessThan(1030);
    // valueAt reproduce la recta en la última fecha observada (cerca de 980).
    expect(r.model!.valueAt('2026-11-28')).toBeGreaterThan(950);
  });

  it('el motor funciona idéntico sobre la serie informal o la BCC (mismo contrato para ambas fuentes)', () => {
    const bcc: DatedPoint[] = DIVIZA_REAL.map(p => ({
      date: p.date,
      value: Math.round(p.value * 0.9),
    }));
    const r = forecastDatedSeries(bcc, 30, 10);
    expect(r.reliable).toBe(true);
    expect(r.model!.slope).toBeGreaterThan(0);
  });
});
