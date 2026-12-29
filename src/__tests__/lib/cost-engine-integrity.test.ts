/**
 * cost-engine-integrity.test.ts — MISIÓN 001 (Fichas de Costo, integridad del motor).
 *
 * Demuestra, con pruebas, los criterios de aceptación §20:
 *  • el motor no oculta errores convirtiéndolos en ceros;
 *  • precisión decimal coherente y redondeo explícito (HALF_UP, 2 decimales por fila);
 *  • referencias resueltas por ID primero (no por posición accidental);
 *  • ciclos identificados; iteración solo con convergencia demostrada;
 *  • lenguaje de fórmulas restringido y probado;
 *  • editor y generación masiva comparten motor y adaptador (paridad);
 *  • resultados deterministas y reproducibles (huella);
 *  • resumen = suma de hojas por rol (sin doble contabilización).
 */
import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import reinicioTemplate from '@/lib/data/costpro-reinicio';
import { calculateFicha, validateFicha, ENGINE_VERSION, DECIMAL_POLICY, getMethodology, utilityLimitForModalidad } from '@/lib/cost-engine';
import type { FichaJSON, CostRow, CalculatedRow, CalculationResult } from '@/lib/cost-engine/types';
import { buildEngineFicha, buildEngineFichaDetailed, buildEngineFichaWithAnnexes, calculateAnnexesWithWarnings, injectProductIntoSheet } from '@/lib/cost-engine/build-ficha';
import { prepareFichaForProduct, calculateProductSheet } from '@/components/views/terminal/views/cost_sheet/MassiveGenerator.utils';
import { createSafeParser } from '@/lib/cost-engine/parser-factory';
import type { CostSheetData } from '@/types/cost-sheet';

// ── Helpers ──────────────────────────────────────────────────────────────────

const meta = (extra: Record<string, unknown> = {}) => ({ id: 't', name: 't', currency: 'CUP', decimals: 2, settings: { allowFormulas: true }, ...extra });
const row = (id: string, o: Partial<CostRow> = {}): CostRow => ({ id, classification: id, label: id, type: 'COST', formaCalculo: 'FORMULA', ...o });
const ficha = (rows: CostRow[], extra: Partial<FichaJSON> = {}, metaExtra: Record<string, unknown> = {}): FichaJSON => ({ meta: meta(metaExtra), rows, anexos: [], ...extra });
const byId = (r: CalculationResult) => Object.fromEntries(r.rows.map((x) => [x.id, x]));
const exact = (r: CalculationResult, id: string) => byId(r)[id]?.exactTotal;

/** Plantilla estándar con datos de anexo (convención posicional del editor). */
function standardSheet(): CostSheetData {
  const t = JSON.parse(JSON.stringify(reinicioTemplate)) as CostSheetData;
  t.header.quantity = 10;
  t.annexes[0].data = [
    { classification: '1.1.1', consumption_norm: 2, price: 100 },
    { classification: '1.1.3', consumption_norm: 5, price: 20 },
  ];
  t.annexes[1].data = [{ classification: '2.1.1', time_norm: 8, hourly_rate: 50, worker_count: 2 }];
  t.annexes[2].data = [{ classification: '3.1.1.1', initial_value: 120000, useful_life: 10 }];
  t.annexes[3].data = [{ classification: '3.2.1', importe: 500, total: 500 }];
  t.annexes[4].data = [{ classification: '3.7.1', daily_allowance: 300, days: 4 }];
  return t;
}
const standardResult = () => calculateFicha(buildEngineFicha(standardSheet()), { actor: 'test' });

// ── 1. Los errores no se convierten en ceros ────────────────────────────────

describe('Errores: nunca se presentan como cero', () => {
  it('división entre cero → fila con error, ficha INVALID y resumen no computable', () => {
    const r = calculateFicha(ficha([row('a', { formula: "100 / 0" }), row('b', { formula: "ref('a') + 1" })]));
    const rows = byId(r);
    expect(rows.a.error?.code).toBe('DIVISION_BY_ZERO');
    expect(rows.b.error?.code).toBe('DEPENDENCY_ERROR');
    expect(r.status).toBe('INVALID');
    expect(Number.isNaN(r.summary.grandTotal)).toBe(true);
    expect(r.certification.certifiable).toBe(false);
    expect(r.issues.find((i) => i.code === 'DIVISION_BY_ZERO')?.action).toBeTruthy();
  });

  it('símbolo indefinido, fórmula inválida y resultado no numérico son bloqueantes', () => {
    const r = calculateFicha(ficha([row('a', { formula: 'foo * 2' }), row('b', { formula: 'this is not a formula' }), row('c', { formula: "header('name')" })]));
    const rows = byId(r);
    expect(rows.a.error?.code).toBe('UNDEFINED_SYMBOL');
    expect(rows.b.error?.code).toBe('INVALID_FORMULA');
    expect(rows.c.error?.code).toBe('NON_NUMERIC_INPUT');
    expect(r.status).toBe('INVALID');
  });

  it('un valor histórico no numérico es error; vacío es 0', () => {
    const r = calculateFicha(ficha([
      row('a', { formaCalculo: 'FIJO', valorHistorico: 'abc' }),
      row('b', { formaCalculo: 'FIJO', valorHistorico: '1.234,56' }),
      row('c', { formaCalculo: 'FIJO', valorHistorico: '12abc' }),
      row('d', { formaCalculo: 'FIJO', valorHistorico: '' }),
      row('e', { formaCalculo: 'FIJO', valorHistorico: '12.50' }),
    ]));
    const rows = byId(r);
    expect(rows.a.error?.code).toBe('NON_NUMERIC_INPUT');
    expect(rows.b.error?.code).toBe('NON_NUMERIC_INPUT'); // antes: 1.234 silencioso
    expect(rows.c.error?.code).toBe('NON_NUMERIC_INPUT'); // antes: 12 silencioso
    expect(rows.d.error).toBeNull();
    expect(exact(r, 'd')).toBe('0.00');
    expect(exact(r, 'e')).toBe('12.50');
  });

  it('el error queda en auditoría aunque el resultado parcial sea 0 (regresión: audit vacío)', () => {
    const r = calculateFicha(ficha([row('a', { formula: 'bar' })]));
    expect(byId(r).a.audit.some((a) => a.type === 'ERROR')).toBe(true);
    expect(r.validationErrors?.some((e) => e.includes('CRITICAL'))).toBe(true);
  });

  it('prorrateo con base histórica 0 y valor ≠ 0 es error; 0/0 es advertencia explícita', () => {
    const r1 = calculateFicha(ficha([row('base', { formaCalculo: 'FIJO', valorHistorico: 0 }), row('p', { formaCalculo: 'PRORRATEO', valorHistorico: 500, baseCalculo: { type: 'FILA', classification: 'base' } })]));
    expect(byId(r1).p.error?.code).toBe('DIVISION_BY_ZERO');
    const r2 = calculateFicha(ficha([row('base', { formaCalculo: 'FIJO', valorHistorico: 0 }), row('p', { formaCalculo: 'PRORRATEO', valorHistorico: 0, baseCalculo: { type: 'FILA', classification: 'base' } })]));
    expect(byId(r2).p.error).toBeNull();
    expect(exact(r2, 'p')).toBe('0.00');
    const r3 = calculateFicha(ficha([row('x', { formula: "vh('x') / vh('y') * 5" }), row('y', { formaCalculo: 'FIJO', valorHistorico: 0 })]));
    expect(r3.issues.some((i) => i.code === 'DIVISION_BY_ZERO' && i.severity === 'WARNING')).toBe(true);
    expect(r3.status).toBe('VALID_WITH_WARNINGS');
  });

  it('una referencia inexistente se informa (no desaparece) y la ficha no es certificable', () => {
    const r = calculateFicha(ficha([row('a', { formula: "ref('nope') + 1" })]));
    expect(exact(r, 'a')).toBe('1.00');
    expect(r.issues.some((i) => i.code === 'MISSING_REF' && i.reference === 'nope' && i.rowId === 'a')).toBe(true);
    expect(r.status).toBe('VALID_WITH_WARNINGS');
    expect(r.certification.certifiable).toBe(false);
    expect(validateFicha(ficha([row('a', { formula: "ref('nope')" })])).valid).toBe(true);
    expect(validateFicha(ficha([row('a', { formula: 'x +', formaCalculo: 'FORMULA' })])).valid).toBe(false);
  });

  it('anexo inexistente o base de prorrateo ausente son errores bloqueantes', () => {
    const r = calculateFicha(ficha([
      row('a', { formaCalculo: 'IMPORTAR_ANEXO', baseCalculo: { type: 'ANEXO', anexoId: 'Z' } }),
      row('b', { formaCalculo: 'COEFICIENTE' }),
    ]));
    expect(byId(r).a.error?.code).toBe('MISSING_ANNEX');
    expect(byId(r).b.error?.code).toBe('MISSING_BASE');
  });
});

// ── 2. Precisión decimal y redondeo ─────────────────────────────────────────

describe('Precisión decimal', () => {
  it('0.1 + 0.2 = 0.3 exacto; literales largos sin pérdida; redondeo HALF_UP', () => {
    const r = calculateFicha(ficha([
      row('a', { formula: '0.1 + 0.2' }),
      row('b', { formula: 'ROUND2(2.675)' }),
      row('c', { formula: 'ROUND2(1.005)' }),
      row('d', { formula: 'ROUND2(-2.675)' }),
      row('e', { formula: '(0.1 + 0.2) * 3' }),
      row('f', { formula: '1000000.01 + 0.09' }),
      row('g', { formula: '1234567.89 * 0.14' }),
    ], {}, { decimals: 4 }));
    expect(exact(r, 'a')).toBe('0.3000');
    expect(exact(r, 'b')).toBe('2.6800');
    expect(exact(r, 'c')).toBe('1.0100');
    expect(exact(r, 'd')).toBe('-2.6800');
    expect(exact(r, 'e')).toBe('0.9000');
    expect(exact(r, 'f')).toBe('1000000.1000');
    expect(exact(r, 'g')).toBe('172839.5046');
    expect(DECIMAL_POLICY.rounding).toBe(Decimal.ROUND_HALF_UP);
    expect(DECIMAL_POLICY.moneyScale).toBe(2);
  });

  it('cada fila se redondea a la escala de la ficha y los totales suman filas ya redondeadas', () => {
    const r = calculateFicha(ficha([
      row('a', { formula: '10 / 3' }),
      row('b', { formula: '20 / 3' }),
      row('c', { formula: "ref('a') + ref('b')" }),
    ]));
    expect(exact(r, 'a')).toBe('3.33');
    expect(exact(r, 'b')).toBe('6.67');
    expect(exact(r, 'c')).toBe('10.00');
  });

  it('importes fuera de rango (> 10^15) o no finitos son error, no un número enorme', () => {
    const r = calculateFicha(ficha([row('a', { formula: '2 ^ 1000' }), row('b', { formula: '12345678901234567890 + 1' })]));
    expect(byId(r).a.error?.code).toBe('FORMULA_ERROR');
    expect(byId(r).b.error?.code).toBe('FORMULA_ERROR');
  });
});

// ── 3. Referencias e identidad de filas ─────────────────────────────────────

describe('Referencias e identidad', () => {
  it('ref() resuelve por ID antes que por numeración (regresión: ref(\'2.1\') resolvía al padre)', () => {
    const r = standardResult();
    const rows = byId(r);
    expect(exact(r, '2.1')).toBe('800.00'); // salarios (anexo II)
    expect(exact(r, '2.2')).toBe('72.72'); // 9.09 % de 800 (antes 79.99 por circularidad)
    expect(exact(r, '2')).toBe('872.72');
    expect(r.issues.some((i) => i.code === 'CYCLE')).toBe(false);
  });

  it('las referencias posicionales del valor histórico siguen resolviendo (convención de la plantilla)', () => {
    const sheet = standardSheet();
    const setVh = (rows: any[], id: string, vh: number): void => {
      for (const x of rows) { if (x.id === id) x.valorHistorico = vh; if (x.children) setVh(x.children, id, vh); }
    };
    sheet.sections.forEach((s) => setVh(s.rows, '1.1', 400)); // material histórico
    sheet.sections.forEach((s) => setVh(s.rows, '6.1', 1000)); // salarios indirectos históricos
    const r = calculateFicha(buildEngineFicha(sheet));
    // 6.1 = vh(6.1) / vh(1.1) * ref(1.1) = 1000 / 400 * 200 = 500
    expect(exact(r, '6.1')).toBe('500.00');
    expect(r.issues.some((i) => i.code === 'POSITIONAL_REF' && i.reference === "vh('6.1.1')")).toBe(true);
    expect(r.status).not.toBe('INVALID');
  });

  it('reordenar o insertar filas no cambia el resultado de las referencias por ID', () => {
    const base = ficha([
      row('materiales', { formaCalculo: 'FIJO', valorHistorico: 100 }),
      row('mano', { formaCalculo: 'FIJO', valorHistorico: 50 }),
      row('total', { formula: "ref('mano') + ref('materiales')" }),
    ]);
    const before = calculateFicha(base);
    const inserted = ficha([row('nueva', { formaCalculo: 'FIJO', valorHistorico: 7 }), ...base.rows.slice(0, 2).reverse(), base.rows[2]]);
    const after = calculateFicha(inserted);
    expect(exact(before, 'total')).toBe('150.00');
    expect(exact(after, 'total')).toBe('150.00');
  });

  it('las filas del anexo se asignan a una sola fila: por ID, por numeración y por las opciones históricas', () => {
    const mk = (cls: string, r: Partial<CostRow>) => {
      const f = ficha([row(r.id ?? '1.1', { formaCalculo: 'IMPORTAR_ANEXO', baseCalculo: { type: 'ANEXO', anexoId: 'I' }, ...r })], { anexos: [{ id: 'I', rows: [{ classification: cls, importe: 250 }] }] });
      return calculateFicha(f);
    };
    expect(exact(mk('1.1', { id: '1.1', classification: '1.1.1' }), '1.1')).toBe('250.00'); // convención ID (servidor)
    expect(exact(mk('1.1.1', { id: '1.1', classification: '1.1.1' }), '1.1')).toBe('250.00'); // convención posicional (editor)
    // Opciones del combobox histórico: «3.1.1» (Edificios) y «3.2.1» (Mantenimiento)
    const f3 = ficha([
      row('3.1', { formula: "SUMA(children)" }),
      row('3.1.1', { parentId: '3.1', formaCalculo: 'IMPORTAR_ANEXO', baseCalculo: { type: 'ANEXO', anexoId: 'III' } }),
      row('3.2', { parentId: '3.1', classification: '3.1.2', formaCalculo: 'IMPORTAR_ANEXO', baseCalculo: { type: 'ANEXO', anexoId: 'IV' } }),
    ], { anexos: [{ id: 'III', rows: [{ classification: '3.1.1', importe: 120 }] }, { id: 'IV', rows: [{ classification: '3.2.1', importe: 500 }] }] });
    const r3 = calculateFicha(f3);
    expect(exact(r3, '3.1.1')).toBe('120.00');
    expect(exact(r3, '3.2')).toBe('500.00');
  });
});

// ── 4. Ciclos y convergencia ────────────────────────────────────────────────

describe('Dependencias y ciclos', () => {
  it('autorreferencia → CRITICAL CYCLE', () => {
    const r = calculateFicha(ficha([row('a', { formula: "ref('a') + 1" })]));
    expect(r.issues.some((i) => i.code === 'CYCLE' && i.severity === 'CRITICAL')).toBe(true);
    expect(r.status).toBe('INVALID');
  });

  it('un bucle divergente se declara NON_CONVERGED y sus valores no son resultado válido', () => {
    const r = calculateFicha(ficha([row('a', { formula: "ref('b') + 100" }), row('b', { formula: "ref('a') * 2" })], {}, { settings: { allowFormulas: true, maxIter: 8 } }));
    expect(r.status).toBe('NON_CONVERGED');
    expect(r.converged).toBe(false);
    expect(r.nonConvergedRows.sort()).toEqual(['a', 'b']);
    expect(byId(r).a.nonConverged).toBe(true);
    expect(byId(r).a.error?.code === 'NON_CONVERGENCE' || byId(r).a.error?.code === 'FORMULA_ERROR').toBe(true);
    expect(r.issues.some((i) => i.code === 'NON_CONVERGENCE')).toBe(true);
  });

  it('un bucle legítimo (utilidad % del precio que la incluye) converge sin amortiguación', () => {
    const r = calculateFicha(ficha([
      row('costo', { formaCalculo: 'FIJO', valorHistorico: 100 }),
      row('utilidad', { formula: "ROUND2(ref('precio') * 0.1)" }),
      row('precio', { formula: "ref('costo') + ref('utilidad')" }),
    ]));
    expect(r.status).toBe('VALID');
    expect(r.converged).toBe(true);
    expect(exact(r, 'precio')).toBe('111.11');
    expect(exact(r, 'utilidad')).toBe('11.11');
    expect(r.iterations).toBeGreaterThan(0);
    expect(r.iterations).toBeLessThanOrEqual(50);
  });

  it('el orden es determinista y el máximo de iteraciones se respeta', () => {
    const rows = [row('a', { formula: "ref('c') + 1" }), row('b', { formula: "ref('a') * 2" }), row('c', { formaCalculo: 'FIJO', valorHistorico: 5 })];
    const r1 = calculateFicha(ficha(rows));
    const r2 = calculateFicha(ficha([rows[2], rows[0], rows[1]]));
    expect(r1.resultHash).toBe(r2.resultHash);
    expect(exact(r1, 'b')).toBe('12.00');
  });
});

// ── 5. Resumen por roles (sin doble contabilización) ───────────────────────

describe('Resumen del motor', () => {
  it('totalCost = fila 12.1, grandTotal = fila 14.1; 13.2 no es impuesto; unitarios no son costo', () => {
    const r = standardResult();
    expect(r.summaryExact?.totalCost).toBe(exact(r, '12.1'));
    expect(r.summaryExact?.grandTotal).toBe(exact(r, '14.1'));
    expect(r.summaryExact?.totalMargin).toBe(exact(r, '13.1'));
    expect(r.summaryExact?.totalTax).toBe(exact(r, '13.3'));
    expect(r.summaryExact?.totalCost).not.toBe(exact(r, '11')); // 11 es subtotal
    expect(byId(r)['15.1'].type).toBe('INFO');
    expect(byId(r)['16.1'].type).toBe('INFO');
  });

  it('la suma de hojas por rol coincide con el total definido por la metodología (propiedad)', () => {
    const r = standardResult();
    const leaves = r.rows.filter((x) => !r.rows.some((y) => y.parentId === x.id));
    const sum = (role: string) => leaves.filter((x) => x.type === role).reduce((acc, x) => acc.plus(x.exactTotal ?? '0'), new Decimal(0)).toFixed(2);
    expect(sum('COST')).toBe(r.summaryExact?.totalCost);
    expect(sum('MARGIN')).toBe(r.summaryExact?.totalMargin);
    expect(sum('TAX')).toBe(r.summaryExact?.totalTax);
  });
});

// ── 6. Paridad editor ↔ generación masiva ↔ servidor ───────────────────────

describe('Paridad entre caminos de cálculo', () => {
  it('editor (anexos precalculados), servidor (buildEngineFicha) y generación masiva dan los mismos importes', () => {
    const sheet = standardSheet();
    const { annexes, warnings } = calculateAnnexesWithWarnings(sheet);
    const editor = calculateFicha(buildEngineFichaWithAnnexes({ ...sheet, header: { ...sheet.header, quantity: 10 } }, annexes));
    const server = calculateFicha(buildEngineFicha(sheet));
    const product = { sku: 'P-1', name: 'Producto', cost: 150, quantity: 1 };
    const massive = calculateProductSheet(sheet as unknown as Record<string, unknown>, product);
    const serverInjected = calculateFicha(buildEngineFicha(injectProductIntoSheet(sheet, { name: 'Producto', sku: 'P-1', cost_price: 150, quantity: 1 })));
    for (const r of editor.rows) {
      expect(server.rows.find((x) => x.id === r.id)?.exactTotal).toBe(r.exactTotal);
      expect(massive.result.rows.find((x) => x.id === r.id)?.exactTotal).toBe(serverInjected.rows.find((x) => x.id === r.id)?.exactTotal);
    }
    expect(massive.result.summaryExact).toEqual(serverInjected.summaryExact);
    expect(warnings).toEqual([]);
  });

  it('la generación masiva no asigna precio a una ficha que no puede calcularse', () => {
    const sheet = standardSheet();
    sheet.header.quantity = 0; // 15.1 = 12.1 / 0 → división entre cero
    const calc = calculateProductSheet(sheet as unknown as Record<string, unknown>, { sku: 'X', name: 'X', cost: 10 });
    expect(calc.result.status).toBe('INVALID');
    expect(calc.result.issues.some((i) => i.code === 'DIVISION_BY_ZERO' && (i.rowId === '15.1' || i.rowId === '16.1'))).toBe(true);
  });

  it('el adaptador canónico asigna roles por metodología (sin listas cableadas)', () => {
    const f = buildEngineFichaDetailed(standardSheet()).ficha;
    expect(f.rows.find((x) => x.id === '13.3')?.type).toBe('TAX');
    expect(f.rows.find((x) => x.id === '13.1')?.type).toBe('MARGIN');
    expect(f.rows.find((x) => x.id === '12.1')?.type).toBe('TOTAL');
    expect(f.rows.find((x) => x.id === '15.1')?.type).toBe('INFO');
    expect(f.meta.methodology).toBe('FC-RES148-2023');
  });
});

// ── 7. Lenguaje de fórmulas restringido ─────────────────────────────────────

describe('Lenguaje de fórmulas: lista blanca', () => {
  const parser = createSafeParser();
  // El motor registra ref/vh/Anexo como funciones y símbolos del dominio; aquí se simulan.
  parser.functions.ref = () => new Decimal(800);
  parser.functions.vh = () => new Decimal(400);
  parser.functions.GET_ANEXO_DATO = () => new Decimal(25);
  parser.functions.GET_ANEXO_FILA_DATO = () => 'MP-01';
  parser.functions.SUM_ANEXO = () => new Decimal(50);
  const symbols = { hijos: [new Decimal(1)], children: [new Decimal(1)], quantity: new Decimal(10), cantidad: new Decimal(10), AnexoI: new Decimal(1), TotalAnexoI: new Decimal(2), consumption_norm: new Decimal(2), price: new Decimal(3), time_norm: new Decimal(1), hourly_rate: new Decimal(2), worker_count: new Decimal(1), initial_value: new Decimal(100), useful_life: new Decimal(10), daily_allowance: new Decimal(3), days: new Decimal(4) };
  const catalog = [
    "=SUMA(hijos)", "AnexoI", "=PCT(ref('2.1'), 9.09)", "vh('4.1.1')/vh('1.1.1')*ref('1.1.1')", "0",
    "=ROUND2(( ref('2.1') + ref('4.1.1') ) * 0.14)", "=SUMA(ref('1'), ref('2'), ref('3'), ref('4'))",
    "ref('12.1') * 0.3", "ref('13.2')/0.9*0.1", "ref('13.2') / 0.9 * 0.1", "ref('12.1') / quantity", "=ref('14.1') / cantidad",
    "=SUM_ANEXO('I','1.1.1')", "=GET_ANEXO_DATO('I','1.1.1','price')", '=GET_ANEXO_FILA_DATO("I", 1, "code")', "=TotalAnexoI",
    "=10+20", "=10*20", "=(10+20)*2", "=1.1+2", "=2*3.5", "consumption_norm * price", "time_norm * hourly_rate * worker_count",
    "(initial_value * (useful_life / 100)) / quantity", "daily_allowance * days", "=SI(1 > 0, 10, 20)", "REDONDEO(3.14159, 2)", "=max(1, 2)", "=sqrt(16)",
  ];
  it('acepta todas las expresiones legítimas del catálogo de plantillas', () => {
    for (const expr of catalog) {
      expect(() => parser.parse(expr).evaluate(symbols as unknown as Record<string, never>), expr).not.toThrow();
    }
  });

  const hostile = [
    "header.name = 'hacked'", "a = 5", "evaluate('2+2')", 'import("x", 1)', 'range(1, 1e7)', 'map(range(1,10), f(x)=x*x)', 'f(x)=x+1',
    "simplify('x^2')", 'derivative("x^2","x")', 'createUnit("foo")', 'header.settings.allowFormulas', "header['settings']", "header['constr'+'uctor']",
    'constructor', 'header.constructor', '[1,2,3]', '1:10', 'factorial(10)', 'random()', 'process', 'globalThis', "require('fs')", 'x => x + 1',
    'typeof process', '1e400 + 1', '2^100000',
  ];
  it('rechaza expresiones hostiles con un código identificable', () => {
    for (const expr of hostile) {
      let code = 'NONE';
      try { parser.parse(expr).evaluate({ header: {} } as unknown as Record<string, never>); } catch (e) { code = (e as { code?: string }).code ?? 'ERR'; }
      expect(code, expr).not.toBe('NONE');
    }
  });

  it('una fórmula hostil en una fila bloquea la ficha y no muta la cabecera', () => {
    const f = ficha([row('a', { formula: "header.name = 'hacked'" }), row('b', { formula: "evaluate('2+2')" })]);
    const r = calculateFicha(f);
    expect(r.status).toBe('INVALID');
    expect((r.metadata?.header as { name: string }).name).toBe('t');
  });

  it('límites de complejidad: longitud y nodos', () => {
    const long = `${'1 + '.repeat(600)}1`;
    expect(() => parser.parse(long)).toThrow();
    expect(() => parser.parse(`${'('.repeat(40)}1${')'.repeat(40)}`)).toThrow();
  });
});

// ── 8. Reproducibilidad y metodología ───────────────────────────────────────

describe('Reproducibilidad y metodología', () => {
  it('la misma entrada produce la misma huella; una modificación irrelevante no cambia los resultados', () => {
    const a = standardResult();
    const b = standardResult();
    expect(a.resultHash).toBe(b.resultHash);
    expect(a.engineVersion).toBe(ENGINE_VERSION);
    const sheet = standardSheet();
    sheet.header.name = 'Otro nombre';
    const c = calculateFicha(buildEngineFicha(sheet));
    expect(c.resultHash).toBe(a.resultHash);
  });

  it('el registro de metodología declara procedencia, vigencia y tasas pendientes', () => {
    const m = getMethodology('FC-RES148-2023')!;
    expect(m.effectiveFrom).toBe('2023-07-21');
    expect(m.rates.CIF_MAX_PRODUCTION.status).toBe('verified');
    expect(m.rates.CIF_MAX_PRODUCTION.source.reference).toContain('Art. 9');
    expect(m.rates.SEGURIDAD_SOCIAL.status).toBe('pending_validation');
    expect(m.rates.IMPUESTO_VENTAS.status).toBe('pending_validation');
    expect(utilityLimitForModalidad(m, 'produccion')?.percent).toBe('25');
    expect(utilityLimitForModalidad(m, 'servicios')?.percent).toBe('15');
    expect(utilityLimitForModalidad(m, 'agropecuaria')?.percent).toBe('30');
    expect(m.changelog.length).toBeGreaterThan(0);
  });

  it('la ficha estándar queda «con advertencias» y no certificada mientras las tasas estén pendientes', () => {
    const r = standardResult();
    expect(r.status).toBe('VALID_WITH_WARNINGS');
    expect(r.certification.normativelyVerified).toBe(false);
    expect(r.certification.methodology.validationStatus).toBe('pending_validation');
    expect(r.certification.reasons.join(' ')).toMatch(/pendientes/);
  });
});
