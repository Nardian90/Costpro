import { describe, it, expect } from 'vitest';
import {
  buildSc204ModelData,
  type Sc204SourceData,
  type Sc204SourceItem,
} from '@/lib/legal/sc204';

/**
 * ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001 — «Moneda y tasa de cambio aplicada»
 * en el documento de recepción (SC-2-04).
 *
 * Contrato (solo REPRESENTACIÓN — nunca altera valores almacenados):
 *  - La tasa viaja por LÍNEA (receipt_items.tasa_cambio_recepcion, congelada
 *    al confirmar); el modelo la agrega por MONEDA en el bloque de totales:
 *      · una sola tasa para la divisa → «Tasa de cambio aplicada: 1 USD = X CUP»;
 *      · varias tasas (líneas históricas distintas) → lista «según línea»;
 *      · sin líneas en divisa → sin nota (CUP no lleva tasa);
 *      · modo «sin valores económicos» → sin nota (pertenece a la información
 *        económica excluida);
 *  - NO añade columnas al modelo oficial (las columnas de la tabla quedan
 *    intactas) ni inventa tasas: solo tasas > 0 finitas de líneas reales.
 *  - La vista previa y la descarga consumen el MISMO modelo (renderSc204Pdf),
 *    por lo que este contrato garantiza documento idéntico en ambas acciones.
 */

const mkItem = (overrides: Partial<Sc204SourceItem> = {}): Sc204SourceItem => ({
  quantity: 10,
  unit_cost: 25,
  moneda_recepcion: 'CUP',
  tasa_cambio_recepcion: 1,
  products: { name: 'Cerveza Bucanero 350ml', sku: 'BUC-350', unit_of_measure: 'unidades' },
  ...overrides,
});

const mkSource = (items: Sc204SourceItem[]): Sc204SourceData => ({
  entidadNombre: 'Tienda QA',
  entidadCodigo: '3',
  receipt: {
    id: 'aaaaaaaa-1111-4111-8111-111111111111',
    reference_doc: 'FAC-101',
    document_number: 'ENT-000014-2026',
    supplier: 'Proveedor Central',
    supplier_tax_id: 'J-31015873-2',
    reception_date: '2026-10-20T09:00:00Z',
    status: 'active',
    store_id: 'store-a',
  },
  items,
  emissionDate: new Date('2026-12-02T15:30:00Z'),
});

describe('SC-2-04 — nota «Tasa de cambio aplicada» (RECEPCIONES-PREVIEW-PDF-001)', () => {
  it('línea USD con tasa congelada → nota única bajo el total de la divisa', () => {
    const model = buildSc204ModelData(mkSource([
      mkItem(),
      mkItem({ quantity: 3, unit_cost: 2.5, moneda_recepcion: 'USD', tasa_cambio_recepcion: 680 }),
    ]));
    const totalUsd = model.importesTotales.find((t) => t.label.includes('USD'));
    expect(totalUsd).toBeDefined();
    expect(totalUsd!.tasaNota).toBe('Tasa de cambio aplicada: 1 USD = 680.00 CUP');
    // El total de la divisa NO cambia por la nota (representación separada)
    expect(totalUsd!.importe).toBe('7.50 USD');
    // Total CUP sin tasa (CUP no lleva conversión)
    const totalCup = model.importesTotales.find((t) => t.label.includes('CUP'));
    expect(totalCup!.tasaNota).toBeUndefined();
    // Sin columnas nuevas: la tabla sigue siendo la de 7 datos por línea
    expect(model.lineas[0]).toHaveProperty('codigo');
    expect(model.lineas[0]).toHaveProperty('saldoExistencia');
  });

  it('varias tasas históricas de la misma divisa → lista «según línea» (sin promedios)', () => {
    const model = buildSc204ModelData(mkSource([
      mkItem({ quantity: 1, unit_cost: 10, moneda_recepcion: 'USD', tasa_cambio_recepcion: 400 }),
      mkItem({ quantity: 2, unit_cost: 5, moneda_recepcion: 'USD', tasa_cambio_recepcion: 680 }),
    ]));
    const totalUsd = model.importesTotales.find((t) => t.label.includes('USD'));
    expect(totalUsd!.tasaNota).toBe('Tasas de cambio aplicadas (USD): 400.00 / 680.00 CUP según línea');
  });

  it('recepción 100% CUP → sin nota de tasa (no aplica conversión)', () => {
    const model = buildSc204ModelData(mkSource([mkItem()]));
    expect(model.importesTotales).toHaveLength(1);
    expect(model.importesTotales[0].tasaNota).toBeUndefined();
  });

  it('modo «sin valores económicos» → sin totales y sin nota de tasa', () => {
    const model = buildSc204ModelData(mkSource([
      mkItem({ moneda_recepcion: 'USD', tasa_cambio_recepcion: 680 }),
    ]), { incluirValoresEconomicos: false });
    expect(model.importesTotales).toHaveLength(0);
    expect(model.lineas[0].precioUnitario).toBe('');
    expect(model.lineas[0].importe).toBe('');
  });

  it('tasa ausente, cero o inválida en línea FX → sin nota (jamás se inventa)', () => {
    const model = buildSc204ModelData(mkSource([
      mkItem({ moneda_recepcion: 'USD', tasa_cambio_recepcion: null }),
      mkItem({ quantity: 2, moneda_recepcion: 'EUR', tasa_cambio_recepcion: 0 }),
    ]));
    const totalUsd = model.importesTotales.find((t) => t.label.includes('USD'));
    const totalEur = model.importesTotales.find((t) => t.label.includes('EUR'));
    expect(totalUsd!.tasaNota).toBeUndefined();
    expect(totalEur!.tasaNota).toBeUndefined();
  });
});
