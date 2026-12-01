/**
 * formula-preview.ts — vista previa de una fórmula de celda usando el MOTOR
 * EXISTENTE (buildEngineFicha + calculateFicha), sin guardar nada.
 *
 * Uso: Editor de Cálculo (vista previa inmediata antes de guardar).
 *
 * Estrategia: aplicar virtualmente (immer) los MISMOS cambios que produciría
 * useCellEditor (computeCellUpdates) sobre la ficha actual y correr el motor
 * completo — así las dependencias entre filas, anexos y totales se reflejan
 * exactamente igual que tras un guardado real.
 */

import { produce } from 'immer';
import { buildEngineFicha } from './build-ficha';
import { calculateFicha } from './index';
import { computeCellUpdates, type CellField } from './cell-updates';
import type { CostSheetData, CostSheetRow } from '@/types/cost-sheet';

export interface FormulaPreview {
  /** Resultado que mostraría la celda con la fórmula en borrador (null = no calculable). */
  result: number | null;
  /** Error de sintaxis/parseo legible, si lo hay. */
  parseError: string | null;
  /** Errores/avisos de validación del motor para la fila objetivo. */
  rowErrors: { message: string; type: string; code: string }[];
  /** true si el borrador difiere del valor guardado actual. */
  dirty: boolean;
}

/** Busca una fila por id (recursivo) y devuelve { row, sectionIndex, rowIndex, trail } */
interface RowLocation {
  sectionIndex: number;
  rowIndex: number;
  trail: (string | number)[];
  row: CostSheetRow;
}

function locateRow(
  rows: CostSheetRow[],
  rowId: string,
  base: Omit<RowLocation, 'row'>,
): RowLocation | null {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.id === rowId) return { ...base, rowIndex: i, row };
    if (row.children?.length) {
      const found = locateRow(row.children, rowId, {
        sectionIndex: base.sectionIndex,
        rowIndex: i,
        trail: [...base.trail, i, 'children'],
      });
      if (found) return found;
    }
  }
  return null;
}

/**
 * Calcula la vista previa de escribir `rawValue` en la celda (rowId, field)
 * de la ficha `data`. Puro: no muta el store ni persiste nada.
 */
export function previewCellFormula(
  data: CostSheetData,
  rowId: string,
  field: CellField,
  rawValue: string,
  currentStoredRaw: string,
): FormulaPreview {
  const dirty = rawValue.trim() !== currentStoredRaw.trim();

  try {
    const virtualData = produce(data, (draft) => {
      outer: for (let s = 0; s < draft.sections.length; s++) {
        const located = locateRow(draft.sections[s].rows, rowId, {
          sectionIndex: s,
          rowIndex: -1,
          trail: ['sections', s, 'rows'],
        });
        if (located) {
          const updates = computeCellUpdates(located.row, rawValue, field);
          Object.assign(located.row, updates);
          break outer;
        }
      }
    });

    const engineFicha = buildEngineFicha(virtualData as CostSheetData);
    const result = calculateFicha(engineFicha);
    const calcRow = result.rows.find((r) => r.id === rowId);

    const rowErrors = (result.deepValidationErrors || [])
      .filter((e) => e.rowId === rowId)
      .map((e) => ({ message: e.message, type: e.type, code: e.code }));

    const parseError = calcRow?.audit
      ?.filter((a) => a.type === 'ERROR' && /formula error/i.test(a.note || ''))
      .map((a) => (a.note || '').replace(/^Formula error:\s*/i, ''))[0] ?? null;

    const value =
      field === 'vh'
        ? (calcRow?.calculatedVH ?? null)
        : (calcRow?.total ?? null);

    return { result: value, parseError, rowErrors, dirty };
  } catch (e) {
    return {
      result: null,
      parseError: e instanceof Error ? e.message : String(e),
      rowErrors: [],
      dirty,
    };
  }
}
