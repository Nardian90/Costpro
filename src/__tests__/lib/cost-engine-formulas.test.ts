/**
 * Cost-engine formula regression suite — MISIÓN FICHAS DE COSTO 2026-12-01 §9.
 *
 * Cubre los 8 criterios de aceptación calculables (los 6 restantes son de
 * interfaz y se verifican en el navegador):
 *  1. =10+20 → 30          5. Valores de anexos utilizables
 *  2. =10*20 → 200         6. Cambio de origen actualiza dependencias
 *  3. =(10+20)*2 → 60      7. Valor histórico conserva su integridad
 *  4. Referencias entre celdas
 *
 * Todo pasa por el pipeline REAL del cliente: buildEngineFicha →
 * calculateFicha (con la ficha derivada de la plantilla de reinicio, como
 * en la UI) — nunca un motor de prueba separado.
 */

import { describe, it, expect } from 'vitest';
import { produce } from 'immer';
import reinicioTemplate from '@/lib/data/costpro-reinicio';
import { buildEngineFicha } from '@/lib/cost-engine/build-ficha';
import { calculateFicha } from '@/lib/cost-engine';
import { smartTranslate } from '@/lib/cost-engine/formula-utils';
import { classifyFormula } from '@/lib/cost-engine/formula-classifier';
import { computeCellUpdates } from '@/lib/cost-engine/cell-updates';
import { previewCellFormula } from '@/lib/cost-engine/formula-preview';
import type { CostSheetData } from '@/types/cost-sheet';

// ── Fixture: ficha realista derivada de la plantilla de reinicio ──────

function makeFicha(): CostSheetData {
  const base = JSON.parse(JSON.stringify(reinicioTemplate)) as CostSheetData;

  // Anexo I con dos materias primas (columns: no, classification, code,
  // description, um, consumption_norm, price, total=formula)
  base.annexes[0].data = [
    { no: 1, classification: '1.1.1 - Harina', code: 'MP-001', description: 'Harina', um: 'kg', consumption_norm: 2, price: 25, total: 0 },
    { no: 2, classification: '1.1.2 - Diesel', code: 'MP-002', description: 'Diesel', um: 'L', consumption_norm: 3, price: 10, total: 0 },
  ];
  return base;
}

/** Ejecuta el pipeline real del cliente y devuelve { result, byId } */
function calc(data: CostSheetData) {
  const result = calculateFicha(buildEngineFicha(data));
  const byId = (id: string) => result.rows.find(r => r.id === id) || result.rows.find(r => r.classification === id);
  return { result, byId };
}

/** Aplica `updates` a la fila con id `rowId` (búsqueda recursiva por hijos). */
function setRow(d: CostSheetData, rowId: string, updates: Record<string, unknown>) {
  const walk = (rows: any[]): boolean => {
    for (const r of rows) {
      if (r.id === rowId) { Object.assign(r, updates); return true; }
      if (r.children?.length && walk(r.children)) return true;
    }
    return false;
  };
  for (const s of d.sections) {
    if (walk(s.rows || [])) return;
  }
  throw new Error(`Fila ${rowId} no encontrada en la ficha de prueba`);
}

/** Lee la fila con id `rowId` (búsqueda recursiva por hijos). */
function getRow(d: CostSheetData, rowId: string): any {
  const walk = (rows: any[]): any => {
    for (const r of rows) {
      if (r.id === rowId) return r;
      const found = r.children?.length ? walk(r.children) : null;
      if (found) return found;
    }
    return null;
  };
  for (const s of d.sections) {
    const found = walk(s.rows || []);
    if (found) return found;
  }
  throw new Error(`Fila ${rowId} no encontrada`);
}

/** Fija una fórmula de Total en `rowId` (como haría saveTotal del editor). */
const setTotalFormula = (d: CostSheetData, rowId: string, formula: string) =>
  setRow(d, rowId, { totalFormula: formula, formula, calculationMethod: 'FORMULA' });

// ── 1-3. Aritmética exacta (el bug histórico: =10+20 mostraba 20) ────

describe('Aritmética básica exacta (FP-FORMULA-001)', () => {
  it('=10+20 devuelve 30', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=10+20');
    expect(calc(data).byId('8.2')!.total).toBe(30);
  });

  it('=10*20 devuelve 200', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=10*20');
    expect(calc(data).byId('8.2')!.total).toBe(200);
  });

  it('=(10+20)*2 devuelve 60 (precedencia y paréntesis)', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=(10+20)*2');
    expect(calc(data).byId('8.2')!.total).toBe(60);
  });

  it('decimales intactos: =1.1+2 → 3.1 y =2*3.5 → 7', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=1.1+2');
    expect(calc(data).byId('8.2')!.total).toBe(3.1);

    const data2 = makeFicha();
    setTotalFormula(data2, '8.2', '=2*3.5');
    expect(calc(data2).byId('8.2')!.total).toBe(7);
  });

  it('PCT con decimal 9.09 se mantiene literal (regresión del tokenRegex roto)', () => {
    const translated = smartTranslate("PCT(ref('2.1'), 9.09)", new Set(['1', '2', '2.1']), new Set(['1', '2', '2.1']));
    expect(translated).toContain('9.09');
    expect(translated).not.toMatch(/ref\('\d+'\)\d/); // nunca ref('9')0 pegado
  });
});

// ── 4. Referencias entre celdas ─────────────────────────────────────

describe('Referencias entre celdas', () => {
  it("ref('X') + ref('Y') suma totales de otras filas", () => {
    const data = makeFicha();
    // Motor: la clasificación es la numeración posicional visible — la
    // fila '8.1' del template es la clasificación '8.1.1'.
    setRow(data, '8.1', { valorHistorico: 100, formula: null, totalFormula: null, calculationMethod: 'FIJO' });
    setRow(data, '9', { valorHistorico: 50, formula: null, totalFormula: null, calculationMethod: 'FIJO' });
    setTotalFormula(data, '8.2', "=ref('8.1.1') + ref('9.1')");
    expect(calc(data).byId('8.2')!.total).toBe(150);
  });

  it("vh('X') devuelve el valor histórico de la fila referida", () => {
    const data = makeFicha();
    setRow(data, '8.1', { valorHistorico: 40 });
    setTotalFormula(data, '8.2', "=vh('8.1.1')*2");
    expect(calc(data).byId('8.2')!.total).toBe(80);
  });

  it('ids multi-punto (1.1.1) se auto-referencian; enteros/decimales no', () => {
    const ids = new Set(['1', '1.1', '1.1.1']);
    expect(smartTranslate('1.1.1*2', ids, ids)).toContain("ref('1.1.1')");
    expect(smartTranslate('10+20', ids, ids)).toBe('10+20');
    expect(smartTranslate('1.1+2', ids, ids)).toBe('1.1+2');
  });
});

// ── 5. Valores de anexos utilizables ─────────────────────────────────

describe('Valores de anexos', () => {
  it('TotalAnexoI = total del anexo I (2×25 + 3×10 = 80)', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=TotalAnexoI');
    expect(calc(data).byId('8.2')!.total).toBe(80);
  });

  it("SUM_ANEXO('I','1.1.1') devuelve la fila de anexo por clasificación", () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', "=SUM_ANEXO('I','1.1.1')");
    // classification almacenada: '1.1.1 - Harina' → el motor usa el prefijo antes de ' - '
    expect(calc(data).byId('8.2')!.total).toBe(50); // 2×25
  });

  it("GET_ANEXO_DATO lee un campo concreto de la fila del anexo", () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', "=GET_ANEXO_DATO('I','1.1.1','price')");
    expect(calc(data).byId('8.2')!.total).toBe(25);
  });

  it('ruta ANEXO (baseCalculo IMPORTAR_ANEXO) importa la suma por prefijo', () => {
    const data = makeFicha();
    setRow(data, '1.1', { calculationMethod: 'ANEXO', baseDeCalculoRef: 'I' });
    // fila '1.1' (Insumos, clasificación 1.1.1) matchea por prefijo la fila
    // '1.1.1 - Harina' del anexo I → 2×25 = 50
    expect(calc(data).byId('1.1')!.total).toBe(50);
  });
});

// ── 6. Cambio de origen actualiza dependencias ───────────────────────

describe('Dependencias reactivas del motor', () => {
  it('modificar el VH de origen actualiza la fórmula dependiente', () => {
    const build = (vh: number) => {
      const data = makeFicha();
      setRow(data, '8.1', { valorHistorico: vh });
      setTotalFormula(data, '8.2', "=vh('8.1')*2");
      return data;
    };
    expect(calc(build(10)).byId('8.2')!.total).toBe(20);
    expect(calc(build(33)).byId('8.2')!.total).toBe(66);
  });

  it('cambiar un dato del anexo de origen actualiza TotalAnexoI', () => {
    const data = makeFicha();
    setTotalFormula(data, '8.2', '=TotalAnexoI');
    expect(calc(data).byId('8.2')!.total).toBe(80);

    const data2 = produce(data, d => {
      (d.annexes[0].data[0] as any).consumption_norm = 10; // 10×25 = 250 → total 280
    });
    expect(calc(data2).byId('8.2')!.total).toBe(280);
  });
});

// ── 7. Valor histórico: integridad ────────────────────────────────────

describe('Valor histórico', () => {
  it('FIJO conserva valorHistorico y total = VH', () => {
    const data = makeFicha();
    setRow(data, '8.1', { valorHistorico: 123.45, formula: null, totalFormula: null, vhFormula: null, calculationMethod: 'FIJO' });
    const row = calc(data).byId('8.1')!;
    expect(row.calculatedVH).toBeCloseTo(123.45, 2);
    expect(row.total).toBeCloseTo(123.45, 2);
  });

  it('vhFormula calcula el VH sin pisar el histórico guardado (presentación vs datos)', () => {
    const data = makeFicha();
    setRow(data, '8.1', { valorHistorico: 5, vhFormula: '=10+10' });
    const row = calc(data).byId('8.1')!;
    expect(row.calculatedVH).toBe(20);
    // el dato histórico de la ficha NO se altera:
    expect(getRow(data, '8.1').valorHistorico).toBe(5);
  });

  it('Total procesa números y fórmulas con el MISMO pipeline (todas las vistas)', () => {
    // computeCellUpdates es la fuente única compartida por guardado y vista previa
    expect(computeCellUpdates({ id: 'x' } as never, '=10+20', 'total')).toEqual(
      expect.objectContaining({ formula: '=10+20', totalFormula: '=10+20' }),
    );
    expect(computeCellUpdates({ id: 'x' } as never, '500', 'total')).toEqual(
      expect.objectContaining({ calculationMethod: 'FIJO', valorHistorico: 500 }),
    );
    expect(computeCellUpdates({ id: 'x' } as never, '10+20', 'total')).toEqual(
      expect.objectContaining({ formula: '=10+20' }),
    );
  });

  it('VH usa el MISMO pipeline computeCellUpdates: fórmula ↔ valor fijo', () => {
    // Auditoría independiente PR #1768: la columna VALOR HISTÓRICO comparte la
    // misma fuente única de cambios (preview del Editor de Cálculo = guardado).
    expect(computeCellUpdates({ id: 'x' } as never, '=10+20', 'vh')).toEqual(
      expect.objectContaining({ vhFormula: '=10+20', valorHistorico: 0 }),
    );
    // Aritmética implícita sin «=» también se persiste como fórmula (antes 10)
    expect(computeCellUpdates({ id: 'x' } as never, '10+20', 'vh')).toEqual(
      expect.objectContaining({ vhFormula: '=10+20', valorHistorico: 0 }),
    );
    // Referencia de anexo → fórmula (no número)
    expect(computeCellUpdates({ id: 'x' } as never, 'AnexoI', 'vh')).toEqual(
      expect.objectContaining({ vhFormula: '=AnexoI' }),
    );
    // Número puro → valor fijo (integridad del histórico)
    expect(computeCellUpdates({ id: 'x' } as never, '3.5', 'vh')).toEqual(
      expect.objectContaining({ vhFormula: null, valorHistorico: 3.5 }),
    );
  });
});

// ── Clasificación de entrada del usuario (sin '=' implícito) ─────────

describe('classifyFormula: aritmética implícita sin «=»', () => {
  it('promueve «10+20» a EQUATION (antes parseFloat → 10, pérdida silenciosa)', () => {
    expect(classifyFormula('10+20').kind).toBe('EQUATION');
    expect(classifyFormula('(10+20)*2').kind).toBe('EQUATION');
  });
  it('números puros siguen siendo NUMERIC (incluidos negativos y decimales)', () => {
    expect(classifyFormula('500').kind).toBe('NUMERIC');
    expect(classifyFormula('-3.14').kind).toBe('NUMERIC');
    expect(classifyFormula('3.14').kind).toBe('NUMERIC');
  });
  it('=AnexoI detecta el anexo, AnexoI sin = también', () => {
    expect(classifyFormula('=AnexoI').annexRoman).toBe('I');
    expect(classifyFormula('TotalAnexoIII').annexRoman).toBe('III');
  });
});

// ── Vista previa del Editor de Cálculo = motor real ──────────────────

describe('previewCellFormula (vista previa inmediata del Editor de Cálculo)', () => {
  it('previsualiza =10+20 → 30 SIN tocar la ficha guardada', () => {
    const data = makeFicha();
    const original = getRow(data, '8.2').totalFormula; // valor de plantilla ('0')
    const preview = previewCellFormula(data, '8.2', 'total', '=10+20', '0');
    expect(preview.result).toBe(30);
    expect(preview.parseError).toBeNull();
    // la ficha original queda intacta (edición segura):
    expect(getRow(data, '8.2').totalFormula).toBe(original);
  });

  it('previsualiza referencias y dependencias del motor real', () => {
    const data = makeFicha();
    setRow(data, '8.1', { valorHistorico: 21 });
    const preview = previewCellFormula(data, '8.2', 'total', "=vh('8.1.1')*2", '0');
    expect(preview.result).toBe(42);
  });

  it('detecta errores de fórmula y los hace comprensibles', () => {
    const data = makeFicha();
    const preview = previewCellFormula(data, '8.2', 'total', '=ref("NOEXISTE")*3', '0');
    expect(preview.result).not.toBeNull();
    expect(preview.rowErrors.some(e => e.code === 'MISSING_REF')).toBe(true);
  });

  it('marca dirty solo cuando el borrador difiere del original', () => {
    const data = makeFicha();
    expect(previewCellFormula(data, '8.2', 'total', '=10+20', '=10+20').dirty).toBe(false);
    expect(previewCellFormula(data, '8.2', 'total', '=10+21', '=10+20').dirty).toBe(true);
  });
});
