import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildSc208ModelData,
  sc208FileName,
  renderSc208Pdf,
  fetchSc208SourceData,
  type Sc208SourceData,
} from '@/lib/legal/sc208';
import {
  buildSc213ModelData,
  sc213FileName,
  renderSc213Pdf,
  type Sc213SourceData,
} from '@/lib/legal/sc213';
import {
  buildSc201ModelData,
  sc201FileName,
  renderSc201Pdf,
  type Sc201SourceData,
} from '@/lib/legal/sc201';
import {
  buildSc209ModelData,
  sc209FileName,
  renderSc209Pdf,
  type Sc209SourceData,
} from '@/lib/legal/sc209';
import {
  buildSc212ModelData,
  sc212FileName,
  renderSc212Pdf,
  type Sc212SourceData,
} from '@/lib/legal/sc212';
import {
  buildSc216ModelData,
  sc216FileName,
  renderSc216Pdf,
  SC216_CONCEPTOS,
  type Sc216SourceData,
} from '@/lib/legal/sc216';
import { renderSc204Pdf } from '@/lib/legal/sc204';
import {
  formatRes11Money,
  formatRes11Quantity,
  res11FileName,
  estadoDocumentoLabel,
  RES11_BLANK_LINE,
} from '@/lib/legal/res11-shared';

/**
 * MISIÓN RESOLUCIÓN 11 — EXPORTACIONES PDF DE DOCUMENTOS OFICIALES (2026-10-30)
 * ==============================================================================
 * Pruebas de los 6 nuevos modelos SC-2-xx de la Resolución No. 11/2007 del MFP
 * + verificación de IMPRESIÓN ECONÓMICA a nivel de bytes (FASE 5/6):
 *  - Los datos de uso obligatorio quedan representados en cada modelo.
 *  - Los datos que COSTPRO no gestiona quedan EN BLANCO ('') — nunca «N/A»,
 *    ceros ni valores inventados.
 *  - Los valores almacenados se respetan (sin recálculos ni redondeos
 *    distintos de la fuente; solo se elimina el ruido de representación
 *    binaria del float64).
 *  - El PDF no contiene NINGÚN rectángulo relleno con color oscuro (fondo
 *    blanco, texto negro, líneas finas) — criterio de ahorro de tinta.
 */

function decodePdf(bytes: ArrayBuffer): string {
  return new TextDecoder('latin1').decode(bytes);
}

/** Detecta rectángulos rellenos con color oscuro (< 0.5) en el stream PDF. */
function countDarkFilledRects(pdfText: string): number {
  let lastColor: { value: number; kind: string } | null = null;
  let dark = 0;
  const opRe = /([\d.]+) (g|rg)\b|([\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+) re\s*([a-zA-Z*]+)/g;
  for (const m of pdfText.matchAll(opRe)) {
    if (m[1] !== undefined) {
      lastColor = { value: parseFloat(m[1]), kind: m[2] };
    } else if (lastColor && /f|B/.test(m[4])) {
      if (lastColor.value < 0.5) dark += 1;
    }
  }
  return dark;
}

// ────────────────────────────────────────────────────────────────────────────
// Utilidades compartidas
// ────────────────────────────────────────────────────────────────────────────

describe('res11-shared — formateo y nombres de archivo', () => {
  it('elimina el ruido de representación binaria sin alterar el valor', () => {
    // 8.5 × 120.4 = 1023.4000000000001 en float64 → se imprime 1.023,40
    expect(formatRes11Money(8.5 * 120.4)).toBe('1,023.40');
    expect(formatRes11Quantity(0.1 + 0.2)).toBe('0.3');
    // Los valores reales se conservan íntegros (escala ≤ 6 decimales)
    expect(formatRes11Money(1234.567)).toBe('1,234.567');
    expect(formatRes11Quantity(2.5)).toBe('2.5');
    expect(formatRes11Money(NaN)).toBe('');
  });

  it('genera nombres de archivo seguros SC-2-XX_<Documento>_<id>', () => {
    expect(res11FileName('SC-2-08', 'Vale_de_Salida', 'VS-000123-2026')).toBe(
      'SC-2-08_Vale_de_Salida_VS-000123-2026.pdf',
    );
    // Tildes y caracteres especiales se transliteran
    expect(res11FileName('SC-2-12', 'Factura', 'FV-2026/A#1')).toBe('SC-2-12_Factura_FV-2026_A_1.pdf');
  });

  it('etiqueta los estados documentales sin inventar valores', () => {
    expect(estadoDocumentoLabel('reversed')).toBe('Devuelto');
    expect(estadoDocumentoLabel('CONFIRMADA')).toBe('Confirmada');
    expect(estadoDocumentoLabel('sent')).toBe('Enviada');
    expect(estadoDocumentoLabel('desconocido')).toBe('desconocido');
    expect(RES11_BLANK_LINE).toMatch(/^_+$/);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-08 — Vale de Entrega o Devolución (Vales de Salida)
// ────────────────────────────────────────────────────────────────────────────

const mkVale = (overrides: Partial<Sc208SourceData['vale']> = {}): Sc208SourceData['vale'] => ({
  id: 'bbbbbbbb-2222-4222-8222-222222222222',
  slip_number: 'VS-000123-2026',
  status: 'completed',
  notes: 'Consumo cafetería',
  total_cost: 4210.9,
  created_at: '2026-10-22T10:15:00Z',
  voided_at: null,
  void_reason: null,
  creator: { full_name: 'Marta Rodríguez' },
  items: [
    {
      quantity: 5,
      unit_cost: 320.18,
      total_cost: 1600.9,
      products: { name: 'Azúcar 1 kg', sku: 'AZU-1K', unit_of_measure: 'unidades' },
    },
  ],
  ...overrides,
});

describe('SC-2-08 — modelo según Resolución 11/2007', () => {
  it('cubre los 11 datos de uso obligatorio con la correspondencia COSTPRO', () => {
    const model = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: mkVale() });
    expect(model.fechaEmision).toBe('22/10/2026');            // 1
    expect(model.entidadNombre).toBe('Tienda QA');            // 2
    expect(model.entidadCodigo).toBe('');                     //    (no gestionado)
    expect(model.almacenNombre).toBe('Tienda QA');            // 3
    expect(model.almacenCodigo).toBe('');
    expect(model.concepto).toBe('Consumo cafetería');         // 4 (notes real)
    expect(model.areaDestino).toBe('');                       //    (no gestionado)
    expect(model.centroCosto).toBe('');
    expect(model.lineas[0].codigo).toBe('AZU-1K');            // 5
    expect(model.lineas[0].cantidad).toBe('5');
    expect(model.lineas[0].importe).toBe('1,600.90');         // total_cost almacenado
    expect(model.lineas[0].saldoExistencia).toBe('');         //    (no gestionado)
    expect(model.importeTotal).toBe('4,210.90');              // 6 (almacenado por el servidor)
    expect(model.entregadoPor).toBe('Marta Rodríguez');       // 7 (nombre; firma en blanco)
    expect(model.numeroConsecutivo).toBe('VS-000123-2026');   // 11
  });

  it('el vale devuelto imprime el bloque de DEVOLUCIÓN con datos reales', () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({
        status: 'reversed',
        voided_at: '2026-10-24T16:40:00Z',
        void_reason: 'No se consumió el material',
        voider: { full_name: 'Luis Gómez' },
      }),
    });
    expect(model.estado).toBe('Devuelto');
    expect(model.devolucion?.fecha).toBe('24/10/2026');
    expect(model.devolucion?.responsable).toBe('Luis Gómez');
    expect(model.devolucion?.motivo).toBe('No se consumió el material');
  });

  it('el vale completado no inventa datos de devolución', () => {
    const model = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: mkVale() });
    expect(model.devolucion).toBeNull();
  });

  it('usa el número real del vale en el nombre de archivo', () => {
    expect(sc208FileName({ slip_number: 'VS-000123-2026', id: 'bbbbbbbb' })).toBe(
      'SC-2-08_Vale_de_Salida_VS-000123-2026.pdf',
    );
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-08 — MISIÓN CP-WH-EXIT-VOUCHER-PDF-VALUATION-001: dos modalidades de
// exportación (valorizado / sin valorar — solo físico)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-08 — modalidad valorizada (comportamiento vigente)', () => {
  it('el default (sin opciones) es VALORIZADO — sin sorpresas para el usuario', () => {
    const model = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: mkVale() });
    expect(model.valorizado).toBe(true);
    expect(model.lineas[0].precioUnitario).toBe('320.18'); // costo almacenado
    expect(model.lineas[0].importe).toBe('1,600.90');      // importe almacenado
    expect(model.importeTotal).toBe('4,210.90');           // total almacenado
  });

  it('incluirValores:true explícito produce el mismo modelo valorizado', () => {
    const model = buildSc208ModelData(
      { entidadNombre: 'Tienda QA', vale: mkVale() },
      { incluirValores: true },
    );
    expect(model.valorizado).toBe(true);
    expect(model.importeTotal).toBe('4,210.90');
  });

  it('el PDF valorizado contiene las columnas económicas y el total (regresión)', async () => {
    const model = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: mkVale() });
    const text = decodePdf((await renderSc208Pdf(model)).output('arraybuffer'));
    // La celda de cabecera se ajusta por línea en la columna estrecha:
    expect(text).toContain('Precio unitario');
    expect(text).toContain('Importe');
    expect(text).toContain('Importe Total del Vale'); // el paréntesis se escapa en el stream
    expect(text).toContain('320.18');
    expect(text).toContain('1,600.90');
    expect(text).toContain('4,210.90');
  }, 30_000);
});

describe('SC-2-08 — modalidad SIN VALORAR (solo físico)', () => {
  const fisico = (overrides: Partial<Sc208SourceData['vale']> = {}) =>
    buildSc208ModelData(
      { entidadNombre: 'Tienda QA', vale: mkVale(overrides) },
      { incluirValores: false },
    );

  it('el modelo físico no contiene precio unitario, importe ni total', () => {
    const model = fisico();
    expect(model.valorizado).toBe(false);
    expect(model.lineas[0].precioUnitario).toBe('');
    expect(model.lineas[0].importe).toBe('');
    expect(model.importeTotal).toBe('');
  });

  it('conserva la identidad documental COMPLETA del vale', () => {
    const model = fisico({
      production_orders: { order_number: 'OT-2026-45', order_type: 'PRODUCCION' },
    });
    expect(model.numeroConsecutivo).toBe('VS-000123-2026');   // No. consecutivo
    expect(model.fechaEmision).toBe('22/10/2026');            // fecha
    expect(model.entidadNombre).toBe('Tienda QA');            // entidad
    expect(model.almacenNombre).toBe('Tienda QA');            // almacén
    expect(model.concepto).toBe('Consumo cafetería');         // notas (Nota)
    expect(model.ordenProduccion).toBe('OT-2026-45 (PRODUCCION)'); // OT
    expect(model.lineas[0].codigo).toBe('AZU-1K');            // SKU
    expect(model.lineas[0].descripcion).toBe('Azúcar 1 kg');  // descripción
    expect(model.lineas[0].unidadMedida).toBe('unidades');    // U.M.
    expect(model.lineas[0].cantidad).toBe('5');               // cantidad entregada
    expect(model.lineas[0].saldoExistencia).toBe('');         // dato 5 (manual)
    expect(model.entregadoPor).toBe('Marta Rodríguez');       // responsable
    expect(model.estado).toBe('Completado');
  });

  it('el vale devuelto conserva el bloque DEVOLUCIÓN en modo físico', () => {
    const model = fisico({
      status: 'reversed',
      voided_at: '2026-10-24T16:40:00Z',
      void_reason: 'No se consumió el material',
      voider: { full_name: 'Luis Gómez' },
    });
    expect(model.devolucion?.fecha).toBe('24/10/2026');
    expect(model.devolucion?.responsable).toBe('Luis Gómez');
    expect(model.devolucion?.motivo).toBe('No se consumió el material');
  });

  it('el PDF físico NO contiene NINGÚN importe económico a nivel de bytes', async () => {
    const model = fisico();
    const text = decodePdf((await renderSc208Pdf(model)).output('arraybuffer'));
    // Sin columnas económicas ni total ni moneda:
    expect(text).not.toContain('Precio unitario');
    expect(text).not.toContain('Importe');
    expect(text).not.toContain('CUP');
    // Sin los importes del fixture (ni recortados):
    expect(text).not.toContain('320.18');
    expect(text).not.toContain('1,600.90');
    expect(text).not.toContain('4,210.90');
    expect(text).not.toContain('1,600');
    // Identidad física presente:
    expect(text).toContain('VALE DE ENTREGA O DEVOLUCIÓN');
    expect(text).toContain('VS-000123-2026');
    expect(text).toContain('AZU-1K');
    expect(text).toContain('Azúcar 1 kg');
    expect(text).toContain('unidades');
    expect(text).toContain('Consumo cafetería');
    expect(text).toContain('Documento emitido sin valoración económica');
    // Firmas (datos 7–10) presentes — los cargos se imprimen en MAYÚSCULAS:
    expect(text).toContain('ENTREGA POR EL ALMACÉN');
    expect(text).toContain('RECIBE');
    expect(text).toContain('CONTABILIZA');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('ambos formatos son el MISMO documento: mismas cantidades e identidad', async () => {
    const valorizado = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: mkVale() });
    const fisicoModel = fisico();
    expect(fisicoModel.numeroConsecutivo).toBe(valorizado.numeroConsecutivo);
    expect(fisicoModel.fechaEmision).toBe(valorizado.fechaEmision);
    expect(fisicoModel.entidadNombre).toBe(valorizado.entidadNombre);
    expect(fisicoModel.concepto).toBe(valorizado.concepto);
    expect(fisicoModel.lineas.length).toBe(valorizado.lineas.length);
    expect(fisicoModel.lineas[0].cantidad).toBe(valorizado.lineas[0].cantidad);
    expect(fisicoModel.lineas[0].codigo).toBe(valorizado.lineas[0].codigo);
    expect(fisicoModel.entregadoPor).toBe(valorizado.entregadoPor);
  });

  it('paginación: 30 líneas físicas — sin cortes de fila, todas las líneas y firmas presentes', async () => {
    const muchas = Array.from({ length: 30 }, (_, i) => ({
      quantity: i + 1,
      unit_cost: 10 + i,
      total_cost: (10 + i) * (i + 1),
      products: { name: `Producto línea ${i + 1}`, sku: `SKU-${String(i + 1).padStart(3, '0')}`, unit_of_measure: 'unidades' },
    }));
    const model = buildSc208ModelData(
      { entidadNombre: 'Tienda QA', vale: mkVale({ items: muchas }) },
      { incluirValores: false },
    );
    const doc = await renderSc208Pdf(model);
    const text = decodePdf(doc.output('arraybuffer'));
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2); // paginó de verdad
    for (let i = 1; i <= 30; i++) {
      expect(text).toContain(`SKU-${String(i).padStart(3, '0')}`);
      expect(text).toContain(`Producto línea ${i}`);
    }
    expect(text).toContain('CONTABILIZA'); // firmas al final del documento
    expect(text).not.toContain('Importe');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-08 — fetchSc208SourceData: el modo físico NO solicita ni transmite
// datos económicos (misión CP-WH-EXIT-VOUCHER-PDF-VALUATION-001 §4)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-08 — fetchSc208SourceData sin valores económicos en modo físico', () => {
  // vi.hoisted: la factory de vi.mock corre en la primera importación de
  // sc208.ts (antes de que existan las const del describe).
  const supabaseMock = vi.hoisted(() => ({ from: vi.fn() }));
  vi.mock('@/lib/supabaseClient', () => ({ supabase: supabaseMock }));

  function chain(result: { data: unknown; error: unknown | null }) {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order']) c[m] = vi.fn(() => c);
    for (const m of ['maybeSingle']) c[m] = vi.fn(() => Promise.resolve(result));
    c.then = (res?: (v: unknown) => unknown) => Promise.resolve(result).then(res);
    return c;
  }

  beforeEach(() => supabaseMock.from.mockReset());

  it('el SELECT físico no incluye unit_cost ni total_cost (product_id SIEMPRE va — dato físico del saldo)', async () => {
    supabaseMock.from.mockImplementation(() => chain({ data: [], error: null }));
    await fetchSc208SourceData(
      mkVale({ items: [] }),
      'store-1',
      { incluirValores: false },
    );
    expect(supabaseMock.from).toHaveBeenCalledWith('issue_slip_items');
    const itemsChain = supabaseMock.from.mock.results[0].value as { select: ReturnType<typeof vi.fn> };
    expect(itemsChain.select).toHaveBeenCalledWith('product_id, quantity, products(name, sku, unit_of_measure)');
  });

  it('el SELECT valorizado conserva la lectura actual de costos (con product_id del saldo)', async () => {
    supabaseMock.from.mockImplementation(() => chain({ data: [], error: null }));
    await fetchSc208SourceData(mkVale({ items: [] }), 'store-1');
    expect(supabaseMock.from).toHaveBeenCalledWith('issue_slip_items');
    const itemsChain = supabaseMock.from.mock.results[0].value as { select: ReturnType<typeof vi.fn> };
    expect(itemsChain.select).toHaveBeenCalledWith(
      'product_id, quantity, unit_cost, total_cost, products(name, sku, unit_of_measure)',
    );
  });

  it('ítems precargados: en modo físico se eliminan unit_cost/total_cost antes de construir el PDF', async () => {
    supabaseMock.from.mockImplementation(() => chain({ data: [], error: null }));
    const source = await fetchSc208SourceData(
      mkVale(), // items con unit_cost/total_cost del modal
      'store-1',
      { incluirValores: false },
    );
    expect(source.vale.items?.[0]).not.toHaveProperty('unit_cost');
    expect(source.vale.items?.[0]).not.toHaveProperty('total_cost');
    expect(source.vale.items?.[0]?.quantity).toBe(5);
    // y el modelo construido desde esa fuente no puede mostrar importes:
    const model = buildSc208ModelData(source, { incluirValores: false });
    expect(model.importeTotal).toBe('');
    expect(model.lineas[0].importe).toBe('');
  });

  // ── Misión saldo 2026-11-23: el fetch deriva el saldo del submayor real ──

  /** Chain que soporta el recorrido completo de fetchMovimientosPorProducto. */
  function chainLedger(result: { data: unknown; error: unknown }) {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'range']) c[m] = vi.fn(() => c);
    c.maybeSingle = vi.fn(() => Promise.resolve(result));
    c.then = (res?: (v: unknown) => unknown) => Promise.resolve(result).then(res);
    return c;
  }

  const PID_SALDO = 'prod-azucar-1';
  const STORE_VALE = 'store-vale-9';
  const VALE_ID_SALDO = 'bbbbbbbb-2222-4222-8222-222222222222';

  const mkLedger = () => [
    { id: 'm0', product_id: PID_SALDO, quantity_change: 50, movement_type: 'purchase', notes: null, reference_id: null, created_at: '2026-10-01T09:00:00Z' },
    // Movimientos PROPIOS del vale (enlace reference_id = vale.id):
    { id: 'm1', product_id: PID_SALDO, quantity_change: -3, movement_type: 'issue_slip_out', notes: null, reference_id: VALE_ID_SALDO, created_at: '2026-10-22T10:15:00Z' },
    { id: 'm2', product_id: PID_SALDO, quantity_change: -2, movement_type: 'production_out', notes: null, reference_id: VALE_ID_SALDO, created_at: '2026-10-22T10:15:01Z' },
    // Venta posterior (no es del vale) y reversión posterior (no altera el
    // saldo histórico del documento):
    { id: 'm4', product_id: PID_SALDO, quantity_change: -1, movement_type: 'sale', notes: null, reference_id: 'tx-1', created_at: '2026-10-23T12:00:00Z' },
    { id: 'm3', product_id: PID_SALDO, quantity_change: 5, movement_type: 'issue_slip_reverse', notes: null, reference_id: VALE_ID_SALDO, created_at: '2026-10-24T16:00:00Z' },
  ];

  it('deriva el saldo del ledger por (producto, tienda del vale) con SOLO los movimientos propios', async () => {
    const chains: Record<string, { eq: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn> }> = {};
    supabaseMock.from.mockImplementation((table: string) => {
      let result: { data: unknown; error: unknown } = { data: [], error: null };
      if (table === 'stores') {
        result = { data: [{ name: 'ENERVIDA-VITALLCONS', logo_url: null, store_code: 8 }], error: null };
      } else if (table === 'stock_movements') {
        result = { data: mkLedger(), error: null };
      }
      const chain = chainLedger(result);
      chains[table] = chain as never;
      return chain;
    });
    const vale = mkVale({
      id: VALE_ID_SALDO,
      store_id: STORE_VALE,
      items: [
        { product_id: PID_SALDO, quantity: 5, unit_cost: 320.18, total_cost: 1600.9, products: { name: 'Azúcar 1 kg', sku: 'AZU-1K', unit_of_measure: 'unidades' } },
      ],
    });
    // La tienda ACTIVA es OTRA: el saldo debe salir de la tienda del vale.
    const source = await fetchSc208SourceData(vale, 'otra-tienda');
    // saldo anterior = Σ antes del primer movimiento propio (purchase 50);
    // saldo posterior = 50 + (−3 −2) = 45; la reversión (+5) y la venta
    // posterior (−1) NO alteran el saldo histórico del documento.
    expect(source.saldosPorProducto?.[PID_SALDO]).toEqual({
      saldoAnterior: 50,
      saldoPosterior: 45,
      fuente: 'ledger',
    });
    // El ledger se leyó de la TIENDA DEL VALE (aislamiento por tienda):
    expect(chains.stock_movements?.eq).toHaveBeenCalledWith('store_id', STORE_VALE);
    expect(chains.stock_movements?.in).toHaveBeenCalledWith('product_id', [PID_SALDO]);
    // La entidad se leyó de la tienda del vale (no de la activa):
    expect(chains.stores?.eq).toHaveBeenCalledWith('id', STORE_VALE);
    const model = buildSc208ModelData(source);
    expect(model.lineas[0].saldoExistencia).toBe('45');
  });

  it('modo físico: product_id se preserva en ítems precargados (solo se eliminan costos) y el saldo queda s/d sin ledger', async () => {
    supabaseMock.from.mockImplementation(() => chainLedger({ data: [], error: null }));
    const vale = mkVale({
      store_id: STORE_VALE,
      items: [
        { product_id: PID_SALDO, quantity: 5, unit_cost: 320.18, total_cost: 1600.9, products: { name: 'Azúcar 1 kg', sku: 'AZU-1K', unit_of_measure: 'unidades' } },
      ],
    });
    const source = await fetchSc208SourceData(vale, STORE_VALE, { incluirValores: false });
    expect(source.vale.items?.[0]).not.toHaveProperty('unit_cost');
    expect(source.vale.items?.[0]).not.toHaveProperty('total_cost');
    expect(source.vale.items?.[0]?.product_id).toBe(PID_SALDO);
    // Ledger vacío y vale ya contabilizado → sin evidencia → limitación:
    expect(source.saldosPorProducto?.[PID_SALDO]?.fuente).toBe('limitacion');
    const model = buildSc208ModelData(source, { incluirValores: false });
    expect(model.lineas[0].saldoExistencia).toBe('s/d');
    expect(model.saldoNota).toContain('no se inventa cifra');
  });

  it('vale anulado (voided, desde En Revisión) → sin saldo posterior: «s/d» documentado', async () => {
    // El modelo oficial SC-2-08 solo cubre estados con despacho real — el
    // modal bloquea 'pending' (guard existente). Un vale 'voided' nunca
    // generó movimientos: no hay operación de inventario que documentar →
    // «s/d» + nota al pie (NUNCA se presenta el saldo actual como si fuera
    // el saldo del documento).
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === 'stock_movements') {
        return chainLedger({
          data: [
            { id: 'm0', product_id: PID_SALDO, quantity_change: 50, movement_type: 'purchase', notes: null, reference_id: null, created_at: '2026-10-01T09:00:00Z' },
          ],
          error: null,
        });
      }
      return chainLedger({ data: [], error: null });
    });
    const vale = mkVale({
      id: VALE_ID_SALDO,
      store_id: STORE_VALE,
      status: 'voided',
      items: [
        { product_id: PID_SALDO, quantity: 5, unit_cost: 320.18, total_cost: 1600.9, products: { name: 'Azúcar 1 kg', sku: 'AZU-1K', unit_of_measure: 'unidades' } },
      ],
    });
    const source = await fetchSc208SourceData(vale, STORE_VALE);
    // Sin movimientos propios ni proyección → limitación documentada:
    expect(source.saldosPorProducto?.[PID_SALDO]?.fuente).toBe('limitacion');
    const model = buildSc208ModelData(source);
    expect(model.lineas[0].saldoExistencia).toBe('s/d');
    expect(model.saldoNota).toContain('no se inventa cifra');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-08 — SALDO EN EXISTENCIA según almacén en el modelo (misión 2026-11-23)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-08 — saldo en existencia según almacén (modelo)', () => {
  const PID = 'prod-azucar-1';
  const itemAzucar = (qty: number) => ({
    product_id: PID,
    quantity: qty,
    unit_cost: 320.18,
    total_cost: qty * 320.18,
    products: { name: 'Azúcar 1 kg', sku: 'AZU-1K', unit_of_measure: 'unidades' },
  });

  it('muestra el saldo posterior derivado del submayor; varias líneas del mismo SKU comparten el saldo del documento', () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5), itemAzucar(3)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: 50, saldoPosterior: 42, fuente: 'ledger' } },
    });
    expect(model.lineas).toHaveLength(2);
    expect(model.lineas[0].saldoExistencia).toBe('42');
    expect(model.lineas[1].saldoExistencia).toBe('42');
  });

  it('sin evidencia de saldo → «s/d» (jamás cifra inventada ni cero)', () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5)] }),
    });
    expect(model.lineas[0].saldoExistencia).toBe('s/d');
  });

  it('limitación del historial → nota al pie documentada', () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: NaN, saldoPosterior: NaN, fuente: 'limitacion' } },
    });
    expect(model.lineas[0].saldoExistencia).toBe('s/d');
    expect(model.saldoNota).toContain('s/d');
    expect(model.saldoNota).toContain('no se inventa cifra');
  });

  it('MEJORA 1.2 — estados con despacho real NO anotan proyecciones; un vale «En Revisión» sí la documenta', () => {
    // Estados con despacho real (completed por defecto en mkVale): el saldo es
    // histórico del submayor — una fuente 'proyeccion' anómala NO se anota.
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: 50, saldoPosterior: 42, fuente: 'proyeccion' } },
    });
    // El vale COMPLETADO conserva el comportamiento histórico: la fuente
    // 'proyeccion' solo es real en vales «En Revisión» → sin nota.
    expect(model.estado).toBe('Completado');
    expect(model.saldoNota).toBeUndefined();
    // Vale «En Revisión» (pending): la proyección del saldo se documenta.
    const modelPending = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ status: 'pending', items: [itemAzucar(5)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: 50, saldoPosterior: 42, fuente: 'proyeccion' } },
    });
    expect(modelPending.estado).toBe('Pendiente');
    expect(modelPending.saldoNota).toContain('proyección del saldo posterior');
  });

  it('el saldo es dato FÍSICO: visible también en la modalidad sin valorar', () => {
    const model = buildSc208ModelData(
      {
        entidadNombre: 'Tienda QA',
        vale: mkVale({ items: [itemAzucar(5)] }),
        saldosPorProducto: { [PID]: { saldoAnterior: 50, saldoPosterior: 42, fuente: 'ledger' } },
      },
      { incluirValores: false },
    );
    expect(model.valorizado).toBe(false);
    expect(model.lineas[0].importe).toBe('');
    expect(model.lineas[0].saldoExistencia).toBe('42');
  });

  it('el PDF imprime la cifra del saldo y NO la nota cuando el saldo es ledger', async () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: 50, saldoPosterior: 42, fuente: 'ledger' } },
    });
    const text = decodePdf((await renderSc208Pdf(model)).output('arraybuffer'));
    expect(text).toContain('42');
    expect(text).not.toContain('no se inventa cifra');
  }, 30_000);

  it('el PDF imprime la nota de limitación cuando el saldo no es determinable', async () => {
    const model = buildSc208ModelData({
      entidadNombre: 'Tienda QA',
      vale: mkVale({ items: [itemAzucar(5)] }),
      saldosPorProducto: { [PID]: { saldoAnterior: NaN, saldoPosterior: NaN, fuente: 'limitacion' } },
    });
    const text = decodePdf((await renderSc208Pdf(model)).output('arraybuffer'))
      // La nota se ajusta por línea (maxWidth): se normalizan espacios para
      // comparar fragmentos con independencia del salto de línea.
      .replace(/\s+/g, ' ');
    expect(text).toContain('s/d');
    // Fragmento de UNA sola línea del ajuste (la frase se parte en el stream):
    expect(text).toContain('no permite determinar el saldo');
  }, 30_000);
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-13 — Submayor de Inventario (Kardex)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-13 — modelo según Resolución 11/2007', () => {
  const base: Sc213SourceData = {
    producto: {
      id: 'prod-1',
      name: 'Cerveza Bucanero 350 ml',
      sku: 'BUC-350',
      unit_of_measure: 'unidades',
      cost_average: 45.75,
    },
    entidadNombre: 'Tienda QA',
    movimientos: [
      { id: 'm1', created_at: '2026-09-01T12:00:00Z', movement_type: 'purchase', quantity_change: 30, balance_after: 30, reference_doc: 'OC-1' },
      { id: 'm2', created_at: '2026-09-02T12:00:00Z', movement_type: 'sale', quantity_change: -8.5, balance_after: 21.5, reference_doc: 'VTA-1' },
      { id: 'm3', created_at: '2026-09-03T12:00:00Z', movement_type: 'issue_slip_out', quantity_change: -5, balance_after: 16.5, reference_doc: 'VS-1' },
    ],
  };

  it('cubre los 13 datos de uso obligatorio; los importes por movimiento van EN BLANCO', () => {
    const model = buildSc213ModelData(base);
    expect(model.entidadNombre).toBe('Tienda QA');            // 1–2
    expect(model.productoDescripcion).toBe('Cerveza Bucanero 350 ml'); // 3
    expect(model.productoCodigo).toBe('BUC-350');             // 4
    expect(model.unidadMedida).toBe('unidades');              // 5
    expect(model.ubicacionSeccion).toBe('');                  // 6 (no gestionado)
    expect(model.cuentaContable).toBe('');                    // 7
    expect(model.lineas).toHaveLength(3);                     // 8–11
    expect(model.lineas[0].fecha).toBe('01/09/2026');
    expect(model.lineas[0].documento).toBe('OC-1');
    expect(model.lineas[0].entradaUF).toBe('30');
    expect(model.lineas[1].salidaUF).toBe('8.5');
    expect(model.lineas[1].existenciaUF).toBe('21.5');        // balance_after real
    // Importes ME/MN por movimiento: no gestionados → EN BLANCO (nunca inventados)
    for (const l of model.lineas) {
      expect(l.entradaImporteME).toBe('');
      expect(l.entradaImporteMN).toBe('');
      expect(l.salidaImporteME).toBe('');
      expect(l.salidaImporteMN).toBe('');
      expect(l.existenciaImporteME).toBe('');
      expect(l.existenciaImporteMN).toBe('');
    }
    expect(model.resumen).toEqual({
      saldoInicial: '0', entradas: '30', salidas: '13.5', saldoFinal: '16.5',
    });
    expect(model.precioCostoPromedioMN).toBe('45.75');        // 12 (MN real)
    expect(model.precioCostoPromedioME).toBe('');             //    (ME no gestionada)
  });

  it('deriva el saldo cronológicamente cuando balance_after falta (misma regla que la vista)', () => {
    const model = buildSc213ModelData({
      ...base,
      movimientos: base.movimientos.map((m) => ({ ...m, balance_after: null })),
    });
    expect(model.lineas.map((l) => l.existenciaUF)).toEqual(['30', '21.5', '16.5']);
  });

  it('usa el SKU real en el nombre de archivo', () => {
    expect(sc213FileName(base.producto)).toBe('SC-2-13_Submayor_Inventario_BUC-350.pdf');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-01 — Solicitud de Compra (Órdenes de Compra)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-01 — modelo según Resolución 11/2007', () => {
  const base: Sc201SourceData = {
    order: {
      id: 'cccccccc-3333-4333-8333-333333333333',
      po_number: 'OC-2026-00077',
      supplier_name: 'Proveedor Central',
      status: 'sent',
      total_amount: 18750.4,
      notes: 'Entregar en puerta de carga 2',
      expected_date: '2026-11-05',
      created_by: 'user-1',
      created_at: '2026-10-28T09:30:00Z',
    },
    items: [
      { product_name: 'Harina Panadera 50 kg', sku: 'HAR-50', quantity_ordered: 20, unit_cost: 610.5, unit_of_measure: 'sacos' },
    ],
    entidadNombre: 'Tienda QA',
    creadorNombre: 'José Díaz',
  };

  it('cubre los 9 datos de uso obligatorio con los datos bancarios EN BLANCO', () => {
    const model = buildSc201ModelData(base);
    expect(model.fechaEmision).toBe('28/10/2026');            // 1
    expect(model.proveedorNombre).toBe('Proveedor Central');  // 2
    expect(model.proveedorCodigo).toBe('');
    expect(model.proveedorDireccion).toBe('');
    expect(model.solicitanteNombre).toBe('Tienda QA');        // 3
    expect(model.solicitanteCuentaBancaria).toBe('');
    expect(model.solicitanteSucursalBancaria).toBe('');
    expect(model.viaEntrega).toBe('');                        // 4 (no gestionado)
    expect(model.fechaEntrega).toBe('05/11/2026');            //    (fecha esperada real)
    expect(model.lugarEntrega).toBe('');
    expect(model.lineas[0].importe).toBe('12,210.00');        // 5 = 20 × 610.5
    expect(model.totalSolicitud).toBe('18,750.40');           // 6 (almacenado)
    expect(model.emisorNombre).toBe('José Díaz');             // 7 (nombre real)
    expect(model.numeroConsecutivo).toBe('OC-2026-00077');    // 9
  });

  it('usa el número real de la orden en el nombre de archivo', () => {
    expect(sc201FileName(base.order)).toBe('SC-2-01_Solicitud_de_Compras_OC-2026-00077.pdf');
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-09 — Transferencia entre Almacenes
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-09 — modelo según Resolución 11/2007', () => {
  const base: Sc209SourceData = {
    transfer: {
      id: 'dddddddd-4444-4444-8444-444444444444',
      status: 'CONFIRMADA',
      notes: null,
      created_at: '2026-10-25T08:00:00Z',
      confirmed_at: '2026-10-26T14:20:00Z',
      origin_store: { name: 'Tienda Origen' },
      destination_store: { name: 'Tienda Destino' },
      creator: { full_name: 'Marta Rodríguez' },
      items: [
        { quantity: 30, unit_cost: 45.75, products: { name: 'Cerveza', sku: 'BUC-350', unit_of_measure: 'unidades' } },
        { quantity: 8.5, unit_cost: 120.4, products: { name: 'Detergente', sku: 'DET-1L', unit_of_measure: 'unidades' } },
      ],
    },
  };

  it('transferencia CONFIRMADA: cantidad recibida e importes de recepción reales', () => {
    const model = buildSc209ModelData(base);
    expect(model.fechaEmision).toBe('25/10/2026');            // 1
    expect(model.almacenEntregaNombre).toBe('Tienda Origen'); // 3
    expect(model.almacenReceptorNombre).toBe('Tienda Destino'); // 4
    expect(model.lineas[1].cantidadRemitida).toBe('8.5');     // 5
    expect(model.lineas[1].cantidadRecibida).toBe('8.5');     //    (confirmación traslada la cantidad)
    expect(model.lineas[1].importeRemitido).toBe('1,023.40'); //    sin ruido de float
    expect(model.lineas[1].importeRecibido).toBe('1,023.40');
    expect(model.lineas[0].saldoEntrega).toBe('');            //    (no gestionado)
    expect(model.importeTotalEntrega).toBe('2,395.90');
    expect(model.importeTotalRecepcion).toBe('2,395.90');
    expect(model.entregaNombre).toBe('Marta Rodríguez');      // 6
    expect(model.recepcionFecha).toBe('26/10/2026');          // 7 (confirmed_at real)
    expect(model.numeroConsecutivo).toBe('');                 // 11 (no gestionado)
  });

  it('transferencia PENDIENTE: los datos de recepción van EN BLANCO (no se inventan)', () => {
    const model = buildSc209ModelData({
      transfer: { ...base.transfer, status: 'PENDIENTE', confirmed_at: null },
    });
    expect(model.lineas[0].cantidadRecibida).toBe('');
    expect(model.lineas[0].importeRecibido).toBe('');
    expect(model.importeTotalRecepcion).toBe('');
    expect(model.recepcionNombre).toBe('');
    expect(model.recepcionFecha).toBe('');
  });

  it('transferencia REVERSADA anota fecha y motivo reales', () => {
    const model = buildSc209ModelData({
      transfer: {
        ...base.transfer,
        status: 'REVERSADA',
        reversed_at: '2026-10-27T10:00:00Z',
        reversal_reason: 'Error de destino',
      },
    });
    expect(model.estado).toBe('Reversada');
    expect(model.reversal?.fecha).toBe('27/10/2026');
    expect(model.reversal?.motivo).toBe('Error de destino');
  });

  it('usa el identificador real en el nombre de archivo', () => {
    expect(sc209FileName('dddddddd-4444-4444-8444-444444444444')).toBe(
      'SC-2-09_Transferencia_Almacenes_dddddddd.pdf',
    );
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-12 — Factura (Ventas)
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-12 — modelo según Resolución 11/2007', () => {
  const base: Sc212SourceData = {
    transaction: {
      id: 'eeeeeeee-5555-4555-8555-555555555555',
      status: 'completed',
      total_amount: 5487.3,
      subtotal: 5680,
      discount_value: 192.7,
      sale_currency: 'CUP',
      customer_name: 'Combinado Deportivo',
      invoice_number: 'FV-2026-003412',
      completed_at: '2026-10-27T11:45:00Z',
      created_at: '2026-10-27T11:45:00Z',
      seller_id: 'seller-1',
      store_id: 'store-a',
    },
    items: [
      { quantity: 12, price_at_sale: 210, price_currency: 'CUP', products: { name: 'Aceite 1 L', sku: 'ACE-1L', unit_of_measure: 'unidades' } },
      { quantity: 25, price_at_sale: 115.5, price_currency: 'CUP', products: { name: 'Picadillo 500 g', sku: 'PIC-500', unit_of_measure: 'paquetes' } },
    ],
    entidadNombre: 'Tienda QA',
    vendedorNombre: 'Ana Torres',
  };

  it('cubre los 12 datos de uso obligatorio; identificación desde la configuración de la tienda (CP-SALES-024)', () => {
    const model = buildSc212ModelData(base);
    expect(model.fechaEmision).toBe('27/10/2026');            // 1
    expect(model.proveedorNombre).toBe('Tienda QA');          // 2 (entidad vendedora)
    // CP-SALES-024: sin storeConfig en la fuente, los datos de identificación
    // quedan en blanco (línea manual) — nunca «undefined» ni inventados.
    expect(model.proveedorNIT).toBe('');
    expect(model.proveedorCuentaBancaria).toBe('');
    expect(model.compradorNombre).toBe('Combinado Deportivo'); // 3
    expect(model.compradorDireccion).toBe('');
    expect(model.tipoOperacion).toBe('Venta');                // 4
    expect(model.transportadorNombre).toBe('');               // 5
    expect(model.lineas[0].importe).toBe('2,520.00 CUP');     // 6 (12 × 210)
    // MISIÓN 2026-11-07: sin ledger en la fuente → «s/d» (jamás cifra inventada;
    // con saldosPorProducto muestra el saldo posterior real).
    expect(model.lineas[0].saldoExistencia).toBe('s/d');
    expect(model.importesTotales[0].importe).toBe('5,487.30 CUP'); // 7 (almacenado)
    expect(model.entregaNombre).toBe('');                     // 8 (CP-SALES-024: leyenda genérica, sin nombre)
    expect(model.numeroConsecutivo).toBe('FV-2026-003412');   // 12 (invoice_number real)
  });

  it('venta sin número de factura deja el consecutivo EN BLANCO y usa el id en el archivo', () => {
    const model = buildSc212ModelData({
      ...base,
      transaction: { ...base.transaction, invoice_number: null },
    });
    expect(model.numeroConsecutivo).toBe('');
    expect(sc212FileName({ invoice_number: null, id: 'eeeeeeee-5555' })).toBe(
      'SC-2-12_Factura_eeeeeeee.pdf',
    );
  });
});

// ────────────────────────────────────────────────────────────────────────────
// SC-2-16 — Ajuste de Inventario
// ────────────────────────────────────────────────────────────────────────────

describe('SC-2-16 — modelo según Resolución 11/2007', () => {
  const base: Sc216SourceData = {
    adjustment: {
      id: 'ffffffff-6666-4666-8666-666666666666',
      status: 'confirmed',
      reason: 'STOCKTAKE_SHRINKAGE',
      notes: 'Faltantes del conteo de octubre',
      created_at: '2026-10-23T17:00:00Z',
      reversed_at: null,
      reversal_reason: null,
      source_physical_inventory: { pi_number: 'IF-2026-021', cutoff_date: '2026-10-23T00:00:00Z' },
      items: [
        {
          expected_quantity: 48,
          counted_quantity: 45,
          products: { name: 'Jabón 110 g', sku: 'JAB-110', unit_of_measure: 'unidades' },
        },
      ],
      creator: { full_name: 'Marta Rodríguez' },
    },
    entidadNombre: 'Tienda QA',
  };

  it('cubre los 11 datos de uso obligatorio con costo/importe EN BLANCO', () => {
    const model = buildSc216ModelData(base);
    expect(model.entidadNombre).toBe('Tienda QA');            // 1–2
    expect(model.fechaEmision).toBe('23/10/2026');            // 3
    expect(model.conceptoAjuste).toBe(SC216_CONCEPTOS.STOCKTAKE_SHRINKAGE); // 4
    expect(model.referenciaInventarioFisico).toContain('IF-2026-021');
    expect(model.lineas[0].codigoInterno).toBe('JAB-110');    // 5
    expect(model.lineas[0].cantidad).toBe('-3');              //    (45 − 48, como la vista)
    expect(model.lineas[0].precioUnitario).toBe('');          //    (no gestionado)
    expect(model.lineas[0].importe).toBe('');
    expect(model.lineas[0].saldoExistencia).toBe(''); // SC-2-16: saldo no gestionado → en blanco
    expect(model.totalAjuste).toBe('');                       // 6 (no gestionado)
    expect(model.realizaInventarioNombre).toBe('Marta Rodríguez'); // 8 (nombre real)
    expect(model.numeroConsecutivo).toBe('');                 // 11 (no gestionado)
  });

  it('los conceptos son la traducción literal del enum real de la BD', () => {
    expect(SC216_CONCEPTOS.STOCKTAKE_SHRINKAGE).toBe('Faltante según conteo físico (merma)');
    expect(SC216_CONCEPTOS.STOCKTAKE_SURPLUS).toBe('Sobrante según conteo físico');
    expect(SC216_CONCEPTOS.DAMAGED_GOODS).toBe('Productos dañados');
    expect(SC216_CONCEPTOS.OTHER).toBe('Otro');
  });

  it('usa el identificador real en el nombre de archivo', () => {
    expect(sc216FileName('ffffffff-6666-4666-8666-666666666666')).toBe(
      'SC-2-16_Ajuste_Inventario_ffffffff.pdf',
    );
  });
});

// ────────────────────────────────────────────────────────────────────────────
// IMPRESIÓN ECONÓMICA (FASE 5/6) — verificación a nivel de bytes
// ────────────────────────────────────────────────────────────────────────────

describe('Impresión económica — ningún relleno oscuro en los 7 modelos', () => {
  // Fixtures locales (independientes de los bloques anteriores)
  const inkVale = mkVale();
  const inkTransfer: Sc209SourceData = {
    transfer: {
      id: 'dddddddd-4444-4444-8444-444444444444',
      status: 'CONFIRMADA',
      notes: null,
      created_at: '2026-10-25T08:00:00Z',
      confirmed_at: '2026-10-26T14:20:00Z',
      origin_store: { name: 'Tienda Origen' },
      destination_store: { name: 'Tienda Destino' },
      items: [{ quantity: 30, unit_cost: 45.75, products: { name: 'Cerveza', sku: 'BUC-350', unit_of_measure: 'unidades' } }],
    },
  };
  const inkSale: Sc212SourceData = {
    transaction: {
      id: 'eeeeeeee-5555-4555-8555-555555555555',
      status: 'completed',
      total_amount: 5487.3,
      subtotal: 5680,
      discount_value: 192.7,
      sale_currency: 'CUP',
      customer_name: 'Combinado Deportivo',
      invoice_number: 'FV-2026-003412',
      completed_at: '2026-10-27T11:45:00Z',
      created_at: '2026-10-27T11:45:00Z',
      seller_id: null,
      store_id: 'store-a',
    },
    items: [
      { quantity: 12, price_at_sale: 210, price_currency: 'CUP', products: { name: 'Aceite 1 L', sku: 'ACE-1L', unit_of_measure: 'unidades' } },
    ],
    entidadNombre: 'Tienda QA',
  };
  const inkAdjustment: Sc216SourceData = {
    adjustment: {
      id: 'ffffffff-6666-4666-8666-666666666666',
      status: 'confirmed',
      reason: 'STOCKTAKE_SHRINKAGE',
      notes: 'Faltantes del conteo',
      created_at: '2026-10-23T17:00:00Z',
      reversed_at: null,
      reversal_reason: null,
      source_physical_inventory: { pi_number: 'IF-2026-021', cutoff_date: '2026-10-23T00:00:00Z' },
      items: [
        { expected_quantity: 48, counted_quantity: 45, products: { name: 'Jabón 110 g', sku: 'JAB-110', unit_of_measure: 'unidades' } },
      ],
      creator: { full_name: 'Marta Rodríguez' },
    },
    entidadNombre: 'Tienda QA',
  };
  it('SC-2-04: fondo blanco en todas las celdas (la banda negra anterior está corregida)', async () => {
    const doc = await renderSc204Pdf({
      entidadNombre: 'Tienda QA',
      entidadCodigo: '',
      almacenNombre: '',
      almacenCodigo: '',
      fechaEmision: '30/10/2026',
      proveedorNombre: 'Proveedor',
      proveedorCodigo: '',
      documentoNombre: '',
      documentoNumero: 'FAC-1',
      fechaRecepcion: '20/10/2026',
      transportadorNombre: '',
      transportadorCarne: '',
      transportadorChapa: '',
      transportadorCasilla: '',
      transportadorGuiaAerea: '',
      lineas: [{ codigo: 'A', descripcion: 'Prod', unidadMedida: 'u', cantidad: '1', precioUnitario: '10,00 CUP', importe: '10,00 CUP', saldoExistencia: '' }],
      importesTotales: [{ label: 'Importe Total del modelo (CUP):', importe: '10,00 CUP' }],
      numeroConsecutivo: '',
      identificadorRecepcion: 'aaaaaaaa',
    });
    const text = decodePdf(doc.output('arraybuffer'));
    expect(text).toContain('MODELO SC-2-04');
    expect(text).toContain('INFORME DE RECEPCIÓN');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-08: sin rellenos oscuros y con el título oficial', async () => {
    const model = buildSc208ModelData({ entidadNombre: 'Tienda QA', vale: inkVale });
    const text = decodePdf((await renderSc208Pdf(model)).output('arraybuffer'));
    expect(text).toContain('VALE DE ENTREGA O DEVOLUCIÓN');
    expect(text).toContain('VS-000123-2026');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-13: sin rellenos oscuros en múltiples páginas (tabla amplia)', async () => {
    const model = buildSc213ModelData({
      producto: { id: 'p1', name: 'Prod', sku: 'SKU-1', unit_of_measure: 'u', cost_average: 10 },
      entidadNombre: 'Tienda QA',
      movimientos: Array.from({ length: 40 }, (_, i) => ({
        id: `m${i}`,
        created_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
        movement_type: i % 2 ? 'sale' : 'purchase',
        quantity_change: i % 2 ? -2 : 5,
        balance_after: 5 * Math.ceil((i + 1) / 2) - 2 * Math.floor(i / 2),
        reference_doc: `DOC-${i}`,
      })),
    });
    const doc = await renderSc213Pdf(model);
    const text = decodePdf(doc.output('arraybuffer'));
    expect(text).toContain('SUBMAYOR DE INVENTARIO');
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2); // paginación real
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-01: sin rellenos oscuros y con el título oficial', async () => {
    const model = buildSc201ModelData({
      order: {
        id: 'cccccccc',
        po_number: 'OC-1',
        supplier_name: 'Proveedor',
        status: 'sent',
        total_amount: 100,
        notes: null,
        expected_date: '2026-11-01',
        created_by: null,
        created_at: '2026-10-28T09:30:00Z',
      },
      items: [{ product_name: 'Harina', sku: 'HAR', quantity_ordered: 2, unit_cost: 25, unit_of_measure: 'sacos' }],
      entidadNombre: 'Tienda QA',
    });
    const text = decodePdf((await renderSc201Pdf(model)).output('arraybuffer'));
    expect(text).toContain('SOLICITUD DE COMPRA');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-09: sin rellenos oscuros y con el título oficial', async () => {
    const model = buildSc209ModelData(inkTransfer);
    const text = decodePdf((await renderSc209Pdf(model)).output('arraybuffer'));
    expect(text).toContain('TRANSFERENCIA ENTRE ALMACENES');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-12: sin rellenos oscuros y con el título oficial', async () => {
    const model = buildSc212ModelData(inkSale);
    const text = decodePdf((await renderSc212Pdf(model)).output('arraybuffer'));
    expect(text).toContain('FACTURA');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);

  it('SC-2-16: sin rellenos oscuros y con el título oficial', async () => {
    const model = buildSc216ModelData(inkAdjustment);
    const text = decodePdf((await renderSc216Pdf(model)).output('arraybuffer'));
    expect(text).toContain('AJUSTE DE INVENTARIO');
    expect(countDarkFilledRects(text)).toBe(0);
  }, 30_000);
});
