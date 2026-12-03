/**
 * MISIÓN 2026-12-04 · Modelo puro de los reportes de Servicios Recibidos.
 *
 * Cubre las reglas financieras obligatorias de la misión (§3.3):
 *  · Conversión CUP canónica (fórmula del motor de pagos) — sin mezclar monedas.
 *  · Período: mes actual por defecto, rango mensual correcto.
 *  · Paginación: bounds/totales estables (PostgREST inclusivo).
 *  · Agrupación por documento SIN doble contabilización (reparto por
 *    allocated_amount) + sección «Sin documento asociado» + residuo visible.
 *  · Análisis diario: % diario correcto, días sin ventas → «—» (sin división
 *    por cero), % GLOBAL sobre totales del período (NUNCA promedio diario).
 *  · Ventas legacy sin conversión válida → excluidas y contabilizadas aparte.
 */
import { describe, it, expect } from 'vitest';
import {
  amountCupEquivalent,
  hasValidCupConversion,
  legacySaleCupEquivalent,
  monthRangeOfDay,
  currentMonthRange,
  isWithinRange,
  normalizePageSize,
  normalizePage,
  pageBounds,
  totalPages,
  totalsByCurrency,
  groupServicesByDocument,
  analyzeDaily,
  dailyPercent,
  type ServiceRowForGrouping,
} from '@/lib/received-services/report-model';

describe('Conversión CUP canónica (fórmula del motor de pagos)', () => {
  it('CUP nativo no se multiplica', () => {
    expect(amountCupEquivalent(12500, 'CUP', null)).toBe(12500);
    expect(amountCupEquivalent(12500, undefined, 0)).toBe(12500);
  });

  it('otra moneda × tasa (con redondeo a 2 decimales)', () => {
    expect(amountCupEquivalent(100, 'USD', 680)).toBe(68000);
    expect(amountCupEquivalent(10.555, 'USD', 680)).toBe(7177.4);
  });

  it('sin tasa válida → 0 (el llamador contabiliza el caso aparte)', () => {
    expect(amountCupEquivalent(100, 'USD', null)).toBe(0);
    expect(amountCupEquivalent(100, 'USD', 0)).toBe(0);
    expect(amountCupEquivalent(100, 'USD', -5)).toBe(0);
  });

  it('hasValidCupConversion distingue CUP de monedas con/sin tasa', () => {
    expect(hasValidCupConversion('CUP', null)).toBe(true);
    expect(hasValidCupConversion('USD', 680)).toBe(true);
    expect(hasValidCupConversion('USD', null)).toBe(false);
  });
});

describe('Ventas legacy sin payment_transactions', () => {
  it('venta CUP: cash + transfer', () => {
    expect(legacySaleCupEquivalent({
      saleCurrency: 'CUP', saleExchangeRate: null,
      cashAmount: 1000, transferAmount: 500, zelleAmount: 0, totalAmount: 1500,
    })).toBe(1500);
  });

  it('venta USD con tasa: total × tasa', () => {
    expect(legacySaleCupEquivalent({
      saleCurrency: 'USD', saleExchangeRate: 680,
      cashAmount: 100, transferAmount: 0, zelleAmount: 0, totalAmount: 100,
    })).toBe(68000);
  });

  it('venta USD sin tasa → null (sin conversión inventada)', () => {
    expect(legacySaleCupEquivalent({
      saleCurrency: 'USD', saleExchangeRate: null,
      cashAmount: 100, transferAmount: 0, zelleAmount: 0, totalAmount: 100,
    })).toBeNull();
  });

  it('venta CUP con zelle sin tasa → null (no se mezcla)', () => {
    expect(legacySaleCupEquivalent({
      saleCurrency: null, saleExchangeRate: null,
      cashAmount: 1000, transferAmount: 0, zelleAmount: 10, totalAmount: 1000,
    })).toBeNull();
  });

  it('venta CUP con zelle y tasa: cash + transfer + zelle × tasa', () => {
    expect(legacySaleCupEquivalent({
      saleCurrency: 'CUP', saleExchangeRate: 680,
      cashAmount: 1000, transferAmount: 0, zelleAmount: 10, totalAmount: 1000,
    })).toBe(7800);
  });
});

describe('Período y paginación', () => {
  it('rango mensual de un día dado (incluye el último día del mes)', () => {
    expect(monthRangeOfDay('2026-12-04')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthRangeOfDay('2026-02-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRangeOfDay('2024-02-10')).toEqual({ from: '2024-02-01', to: '2024-02-29' }); // bisiesto
  });

  it('currentMonthRange produce un rango válido en zona de negocio', () => {
    const r = currentMonthRange();
    expect(r.from.endsWith('-01')).toBe(true);
    expect(isWithinRange(r.from, r.from, r.to)).toBe(true);
    expect(r.from <= r.to).toBe(true);
  });

  it('pageBounds es inclusivo (PostgREST .range)', () => {
    expect(pageBounds(1, 25)).toEqual({ from: 0, to: 24 });
    expect(pageBounds(3, 25)).toEqual({ from: 50, to: 74 });
  });

  it('totalPages y normalizadores', () => {
    expect(totalPages(0, 25)).toBe(1);
    expect(totalPages(26, 25)).toBe(2);
    expect(normalizePageSize('100')).toBe(100);
    expect(normalizePageSize('7')).toBe(25);
    expect(normalizePage('0')).toBe(1);
    expect(normalizePage('3')).toBe(3);
  });
});

describe('Totales por moneda (sin mezclar)', () => {
  it('suma por moneda con conteo', () => {
    const t = totalsByCurrency([
      { amount: 1000, currency: 'CUP' },
      { amount: 500, currency: 'CUP' },
      { amount: 20, currency: 'USD' },
      { amount: null as any, currency: null }, // 0 CUP
    ]);
    expect(t['CUP']).toEqual({ total: 1500, count: 3 });
    expect(t['USD']).toEqual({ total: 20, count: 1 });
  });
});

describe('Agrupación por documento (PDF §1.4)', () => {
  const svc = (over: Partial<ServiceRowForGrouping>): ServiceRowForGrouping => ({
    id: over.id || 'svc-1',
    service_number: 'SR-0001',
    service_date: '2026-12-01',
    service_type_name: 'Comisión',
    supplier: 'ACME',
    reference_doc: null,
    total_amount: 1000,
    currency: 'CUP',
    status: 'active',
    ...over,
  });

  it('servicio con 2 documentos se REPARTE (no se duplica): Σ partes = total', () => {
    const rows = [svc({
      id: 'svc-multi',
      total_amount: 1000,
      links: [
        { kind: 'receipt', documentId: 'r1', documentNumber: 'ENT-000123-2026', referenceDoc: null, allocatedAmount: 600 },
        { kind: 'receipt', documentId: 'r2', documentNumber: 'ENT-000124-2026', referenceDoc: null, allocatedAmount: 400 },
      ],
    })];
    const g = groupServicesByDocument(rows);
    expect(g.documentCount).toBe(2);
    expect(g.serviceCount).toBe(1); // el servicio cuenta UNA vez
    expect(g.grandTotalByCurrency['CUP'].total).toBe(1000); // ni 2000 ni 600+400+1000
    expect(g.unallocatedByCurrency['CUP']?.total ?? 0).toBe(0);
  });

  it('servicio sin documento → sección «Sin documento asociado» con su total', () => {
    const g = groupServicesByDocument([svc({ id: 'solo', total_amount: 750 })]);
    expect(g.groups).toHaveLength(1);
    expect(g.groups[0].label).toBe('Sin documento asociado');
    expect(g.groups[0].subtotalByCurrency['CUP'].total).toBe(750);
    expect(g.grandTotalByCurrency['CUP'].total).toBe(750);
    expect(g.documentCount).toBe(0);
    expect(g.serviceCount).toBe(1);
  });

  it('servicio NUNCA desaparece: con vínculos mal formados cae en sin-documento', () => {
    const g = groupServicesByDocument([svc({ links: [] as any })]);
    expect(g.groups[0].kind).toBe('no-doc');
    expect(g.serviceCount).toBe(1);
  });

  it('residuo de asignación visible: Σ asignado ≠ total del servicio', () => {
    const g = groupServicesByDocument([svc({
      total_amount: 1000,
      links: [
        { kind: 'receipt', documentId: 'r1', documentNumber: 'ENT-1', referenceDoc: null, allocatedAmount: 600 },
      ],
    })]);
    expect(g.grandTotalByCurrency['CUP'].total).toBe(600);
    expect(g.unallocatedByCurrency['CUP'].total).toBe(400);
  });

  it('monedas separadas dentro de un mismo documento', () => {
    const g = groupServicesByDocument([
      svc({ id: 'a', total_amount: 100, currency: 'CUP' }),
      svc({ id: 'b', total_amount: 50, currency: 'USD' }),
    ]);
    const noDoc = g.groups[0];
    expect(noDoc.subtotalByCurrency['CUP'].total).toBe(100);
    expect(noDoc.subtotalByCurrency['USD'].total).toBe(50);
    expect(g.grandTotalByCurrency['CUP'].total).toBe(100);
    expect(g.grandTotalByCurrency['USD'].total).toBe(50);
  });

  it('orden: recepciones → órdenes de producción → sin documento', () => {
    const g = groupServicesByDocument([
      svc({ id: 'x', links: [{ kind: 'production_order', documentId: 'op1', documentNumber: 'OP-1', referenceDoc: null, allocatedAmount: 0 }] }),
      svc({ id: 'y', links: [{ kind: 'receipt', documentId: 'r1', documentNumber: 'ENT-1', referenceDoc: null, allocatedAmount: 100 }] }),
      svc({ id: 'z' }),
    ]);
    expect(g.groups.map(gr => gr.kind)).toEqual(['receipt', 'production_order', 'no-doc']);
  });
});

describe('Análisis diario Servicios vs. Ventas (Parte 2)', () => {
  it('% diario correcto (12500/150000 = 8.33%)', () => {
    expect(dailyPercent(12500, 150000)).toBe(8.33);
  });

  it('día sin ventas → null («—»), sin división por cero', () => {
    expect(dailyPercent(8000, 0)).toBeNull();
  });

  it('% GLOBAL sobre totales del período, NO promedio diario (misión §2.3)', () => {
    // Día 1: 100/1000 = 10% · Día 2: 900/1000 = 90% → promedio diario 50%,
    // pero el global correcto es 1000/2000 = 50%... usar datos asimétricos:
    // Día 1: 10/1000 = 1% · Día 2: 100/100 = 100% → global real 110/1100 = 10%.
    const res = analyzeDaily(
      '2026-12-01', '2026-12-02',
      [
        { service_date: '2026-12-01', total_amount: 10, currency: 'CUP', exchange_rate: null },
        { service_date: '2026-12-02', total_amount: 100, currency: 'CUP', exchange_rate: null },
      ],
      [
        { day: '2026-12-01', amountCup: 1000 },
        { day: '2026-12-02', amountCup: 100 },
      ],
    );
    expect(res.days[0].servicesCup).toBe(10);
    expect(res.days[0].salesCup).toBe(1000);
    expect(res.days[0].salesCup > 0 ? true : false).toBe(true);
    expect(res.totals.servicesCup).toBe(110);
    expect(res.totals.salesCup).toBe(1100);
    expect(res.totals.percent).toBe(10); // NO 50.5 (promedio diario)
  });

  it('servicios en USD se convierten con la tasa del documento; sin mezclar monedas nativas', () => {
    const res = analyzeDaily(
      '2026-12-01', '2026-12-01',
      [
        { service_date: '2026-12-01', total_amount: 100, currency: 'USD', exchange_rate: 680 },
        { service_date: '2026-12-01', total_amount: 500, currency: 'CUP', exchange_rate: null },
      ],
      [{ day: '2026-12-01', amountCup: 100000 }],
    );
    expect(res.days[0].servicesCup).toBe(68500); // 100×680 + 500
    expect(res.days[0].servicesByCurrency['USD'].total).toBe(100); // línea aparte
    expect(res.days[0].servicesByCurrency['CUP'].total).toBe(500);
    expect(res.totals.percent).toBeCloseTo(68.5, 2);
  });

  it('día con servicios pero SIN ventas: importe visible y % «—»', () => {
    const res = analyzeDaily(
      '2026-12-01', '2026-12-02',
      [{ service_date: '2026-12-01', total_amount: 5000, currency: 'CUP', exchange_rate: null }],
      [{ day: '2026-12-02', amountCup: 1000 }],
    );
    const d1 = res.days.find(x => x.date === '2026-12-01')!;
    expect(d1.servicesCup).toBe(5000);
    expect(d1.salesCup).toBe(0);
    expect(dailyPercent(d1.servicesCup, d1.salesCup)).toBeNull();
    // El día 2 (solo ventas) también existe en la serie (alimentó ventas)
    expect(res.days.some(x => x.date === '2026-12-02')).toBe(true);
  });

  it('ventas sin conversión válida (null) se separan del % y se avisan', () => {
    const res = analyzeDaily(
      '2026-12-01', '2026-12-01',
      [{ service_date: '2026-12-01', total_amount: 100, currency: 'CUP', exchange_rate: null }],
      [
        { day: '2026-12-01', amountCup: 1000 },
        { day: '2026-12-01', amountCup: null }, // legacy USD sin tasa
      ],
    );
    expect(res.days[0].salesCup).toBe(1000); // la venta convertible sola
    expect(res.days[0].salesWithoutValidConversionCup).toBe(true);
    expect(res.salesWithoutRateCount).toBe(1);
    expect(res.totals.salesCup).toBe(1000);
  });

  it('rango inválido lanza error explícito', () => {
    expect(() => analyzeDaily('2026-12-10', '2026-12-01', [], [])).toThrow();
    expect(() => analyzeDaily('2026/12/01', '2026-12-10', [], [])).toThrow();
  });

  it('fuera de rango: ni servicios ni ventas ajenos al período contaminan', () => {
    const res = analyzeDaily(
      '2026-12-01', '2026-12-31',
      [
        { service_date: '2026-11-30', total_amount: 999, currency: 'CUP', exchange_rate: null },
        { service_date: '2026-12-05', total_amount: 1, currency: 'CUP', exchange_rate: null },
      ],
      [{ day: '2027-01-01', amountCup: 99999 }],
    );
    expect(res.totals.servicesCup).toBe(1);
    expect(res.totals.salesCup).toBe(0);
    expect(res.days).toHaveLength(1);
  });
});
