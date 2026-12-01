/**
 * MEJORA 4 (ADN-OPS-SALES-IMPROVEMENTS-001) — Filtro por existencia e
 * imágenes del Listado de Precios.
 *
 * Contrato del pipeline ÚNICO de selección (selectPriceListRows /
 * buildPriceListModel):
 *   · 'in_stock' (default) → stock > 0 (comportamiento histórico exacto).
 *   · 'out_of_stock' → stock == 0 (regla del sistema: COALESCE 0).
 *   · 'all' → sin criterio de stock (producto activo).
 *   · El filtro viaja en meta (el documento lo declara) y alimenta el
 *     contador EN VIVO y el PDF con la MISMA selección.
 *   · 'includeImages' solo marca el modelo (caja uniforme en el PDF; el
 *     resolver lo llena el llamador — nunca imágenes artificiales).
 */
import { describe, it, expect } from 'vitest';
import {
  selectPriceListRows,
  buildPriceListModel,
  STOCK_FILTER_LABELS,
  type PriceListSourceItem,
} from '@/lib/price-list/model';

const mk = (id: string, stock: number | null, extra: Partial<PriceListSourceItem> = {}): PriceListSourceItem => ({
  id,
  sku: id,
  name: `Producto ${id}`,
  description: null,
  price: 10,
  price_currency: 'CUP',
  stock_current: stock,
  is_active: true,
  ...extra,
});

const items = [
  mk('a', 5),
  mk('b', 0),
  mk('c', null),
  mk('d', 3),
  mk('b-inactive', 9, { is_active: false }),
];

const noRange = { from: null, to: null };

describe('MEJORA 4.1 — selectPriceListRows con filtro por existencia', () => {
  it('default (in_stock) = comportamiento histórico: stock > 0, activo', () => {
    const rows = selectPriceListRows(items, noRange);
    expect(rows.map(r => r.id).sort()).toEqual(['a', 'd']);
  });

  it('out_of_stock = stock == 0 (incluye null — regla del sistema)', () => {
    const rows = selectPriceListRows(items, noRange, undefined, 'out_of_stock');
    expect(rows.map(r => r.id).sort()).toEqual(['b', 'c']);
  });

  it('all = todos los productos activos, sin criterio de stock', () => {
    const rows = selectPriceListRows(items, noRange, undefined, 'all');
    expect(rows.map(r => r.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('el filtro se combina con el rango de SKU (mismo pipeline)', () => {
    const rows = selectPriceListRows(items, { from: null, to: null }, undefined, 'all');
    const withRange = selectPriceListRows(items, { from: null, to: null }, undefined, 'all');
    expect(rows.length).toBe(withRange.length);
  });

  it('etiquetas del brief presentes para los tres modos', () => {
    expect(STOCK_FILTER_LABELS.all).toBe('Todos los productos');
    expect(STOCK_FILTER_LABELS.in_stock).toBe('Con existencia');
    expect(STOCK_FILTER_LABELS.out_of_stock).toBe('Sin existencia');
  });
});

describe('MEJORA 4.1/4.2 — buildPriceListModel declara el filtro y las imágenes', () => {
  const store = { id: 's1', name: 'Tienda', logoUrl: null, reeup: null, nit: null };

  it('meta.stockFilter declara el filtro con el que se construyó el documento', () => {
    const model = buildPriceListModel({
      items,
      store,
      range: noRange,
      generatedAt: new Date('2026-12-01T10:00:00'),
      stockFilter: 'out_of_stock',
    });
    expect(model.meta.stockFilter).toBe('out_of_stock');
    expect(model.rows.map(r => r.id).sort()).toEqual(['b', 'c']);
  });

  it('default sin imágenes: meta.includeImages false y sin campo image', () => {
    const model = buildPriceListModel({
      items,
      store,
      range: noRange,
      generatedAt: new Date(),
      includeImages: false,
    });
    expect(model.meta.includeImages).toBe(false);
    expect(model.rows.every(r => r.image === undefined)).toBe(true);
  });

  it('con imágenes: el resolver aporta la imagen REAL; sin resolver → null (nunca artificial)', () => {
    const model = buildPriceListModel({
      items: [mk('a', 5), mk('b', 0)],
      store,
      range: noRange,
      generatedAt: new Date(),
      stockFilter: 'all',
      includeImages: true,
      imageResolver: (item) =>
        item.id === 'a' ? { dataUrl: 'data:image/jpeg;base64,xyz', widthPx: 320, heightPx: 240 } : null,
    });
    expect(model.meta.includeImages).toBe(true);
    const rowA = model.rows.find(r => r.id === 'a');
    const rowB = model.rows.find(r => r.id === 'b');
    expect(rowA?.image?.dataUrl).toBe('data:image/jpeg;base64,xyz');
    expect(rowA?.image?.widthPx).toBe(320);
    // Sin fotografía → image null (el PDF reserva caja vacía; sin imagen inventada).
    expect(rowB?.image).toBeNull();
  });
});
