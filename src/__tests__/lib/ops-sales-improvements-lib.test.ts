/**
 * MEJORA 1.2 + 2 (ADN-OPS-SALES-IMPROVEMENTS-001) — pruebas del módulo de
 * tasas y del SC-2-08 con vales «En Revisión».
 *
 *   · ratesEqual / ratesMapsEqual: tolerancia canónica de 4 decimales
 *     (compartida por el hook de confirmación diaria y el panel «Tasas»).
 *   · SC-2-08: un vale 'pending' construye el modelo con estado «Pendiente»
 *     y nota de proyección del saldo (cuando el submayor proyecta);
 *     un vale 'completed' conserva la nota vacía de proyección.
 */
import { describe, it, expect } from 'vitest';
import { ratesEqual, evaluateRatesConfirmation } from '@/lib/pos/rates-confirmation';
import { ratesMapsEqual } from '@/lib/pos/rates-freshness';
import { buildSc208ModelData, type Sc208SourceData } from '@/lib/legal/sc208';
import type { SaldoPosteriorResultado } from '@/lib/inventory/saldo-posterior';

describe('MEJORA 2 — comparación de tasas con tolerancia canónica', () => {
  it('ratesMapsEqual: iguales dentro de 0.0001 y distintas fuera', () => {
    expect(ratesMapsEqual({ USD: 320, EUR: 340 }, { USD: 320.00005, EUR: 340 })).toBe(true);
    expect(ratesMapsEqual({ USD: 320 }, { USD: 320.001 })).toBe(false);
    expect(ratesMapsEqual({}, {})).toBe(true);
    expect(ratesMapsEqual({ USD: 320 }, { USD: 320, MLC: 200 })).toBe(false);
    // valores como strings (JSONB) coercionan numéricamente (robustez)
    expect(ratesMapsEqual({ USD: '320.0000' } as never, { USD: 320 })).toBe(true);
  });

  it('ratesEqual exportada (la usa el hook y el panel) mantiene la tolerancia', () => {
    expect(ratesEqual({ USD: 1.2 }, { USD: 1.20004 })).toBe(true);
    expect(ratesEqual({ USD: 1.2 }, { USD: 1.21 })).toBe(false);
  });

  it('evaluateRatesConfirmation: sin cambios tras confirmar → no se vuelve a pedir', () => {
    const record = {
      confirmedAt: new Date().toISOString(),
      businessDay: '2026-12-01',
      storeId: 's1',
      rates: { USD: 320 },
    };
    expect(evaluateRatesConfirmation(record, { USD: 320 }, { businessDay: '2026-12-01', storeId: 's1' }).needed).toBe(false);
    const changed = evaluateRatesConfirmation(record, { USD: 330 }, { businessDay: '2026-12-01', storeId: 's1' });
    expect(changed.needed).toBe(true);
    expect(changed.reason).toBe('rates_changed');
  });
});

describe('MEJORA 1.2 — SC-2-08 de un vale «En Revisión» (pending)', () => {
  const baseVale: Sc208SourceData['vale'] = {
    id: '11111111-1111-1111-1111-111111111111',
    store_id: 's1',
    slip_number: 'VS-000001-2026',
    status: 'pending',
    notes: 'Consumo interno',
    total_cost: 50,
    created_at: '2026-12-01T09:00:00Z',
    voided_at: null,
    void_reason: null,
    items: [
      {
        product_id: 'p1',
        quantity: 2,
        unit_cost: 10,
        total_cost: 20,
        products: { name: 'Producto 1', sku: 'SKU1', unit_of_measure: 'u' },
      },
    ],
    creator: { full_name: 'Encargado' },
  };

  const storeInfo = {
    entidadNombre: 'Tienda Activa',
    entidadCodigo: '',
    logoUrl: null,
  };

  const proyeccion = (v: number): SaldoPosteriorResultado => ({
    saldoAnterior: v + 2,
    saldoPosterior: v,
    fuente: 'proyeccion',
  } as SaldoPosteriorResultado);

  it('estado impreso = Pendiente (real, sin inventar despacho)', () => {
    const model = buildSc208ModelData({
      vale: baseVale,
      ...storeInfo,
      saldosPorProducto: { p1: proyeccion(8) },
    });
    expect(model.estado).toBe('Pendiente');
    expect(model.numeroConsecutivo).toBe('VS-000001-2026');
  });

  it('nota al pie documenta la PROYECCIÓN del saldo (vale pendiente de confirmar)', () => {
    const model = buildSc208ModelData({
      vale: baseVale,
      ...storeInfo,
      saldosPorProducto: { p1: proyeccion(8) },
    });
    expect(model.saldoNota).toContain('proyección del saldo posterior');
    expect(model.saldoNota).toContain('vale pendiente de confirmar');
  });

  it('un vale completed con saldo real NO lleva nota de proyección (comportamiento histórico)', () => {
    const ledger: SaldoPosteriorResultado = {
      saldoAnterior: 10,
      saldoPosterior: 8,
      fuente: 'ledger',
    } as SaldoPosteriorResultado;
    const model = buildSc208ModelData({
      vale: { ...baseVale, status: 'completed' },
      ...storeInfo,
      saldosPorProducto: { p1: ledger },
    });
    expect(model.estado).toBe('Completado');
    expect(model.saldoNota).toBeUndefined();
  });

  it('el importe y las líneas se conservan (documento valorizado idéntico)', () => {
    const model = buildSc208ModelData({
      vale: baseVale,
      ...storeInfo,
      saldosPorProducto: { p1: proyeccion(8) },
    });
    expect(model.lineas.length).toBe(1);
    expect(model.lineas[0].cantidad).toBe('2');
    expect(model.importeTotal).toBe('50.00');
  });
});
