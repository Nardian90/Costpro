/**
 * cell-updates.ts — fuente única de verdad de los CAMBIOS de fila que produce
 * editar una celda (VH o Total) con un valor crudo del usuario.
 *
 * La usan DOS consumidores que antes duplicaban la lógica:
 *  1. useCellEditor (saveVH / saveTotal) — el guardado REAL en el store.
 *  2. formula-preview.ts — la vista previa del Editor de Cálculo, que aplica
 *     exactamente los mismos cambios de forma virtual (immer) antes de llamar
 *     al motor. Así la vista previa y el guardado nunca divergen.
 *
 * FP-FORMULA-001 (Misión Fichas de Costo 2026-12-01): refactor para que la
 * «vista previa inmediata» del Editor de Cálculo use el MISMO pipeline del
 * motor existente — nunca un segundo sistema de cálculo paralelo.
 */

import { classifyFormula } from './formula-classifier';
import type { CostSheetRow } from '@/types/cost-sheet';

export type CellField = 'vh' | 'total';
export type CellUpdates = Record<string, string | number | boolean | null>;

const FIJO_METHODS = new Set(['FIJO', 'MANUAL', 'ValorFijo']);

/**
 * Computes the exact field updates for writing `raw` into `field` of `row`.
 * Mirrors the previous inline logic of useCellEditor.saveVH/saveTotal:
 *  • '=…' / función del motor / 'AnexoI' / aritmética implícita ('10+20')
 *    → se persiste como fórmula (vhFormula / formula+totalFormula).
 *  • número puro → se persiste como valor fijo (valorHistorico, FIJO).
 */
export function computeCellUpdates(row: CostSheetRow, raw: string, field: CellField): CellUpdates {
  const cls = classifyFormula(raw);
  const trimmed = raw.trim();

  if (field === 'vh') {
    if (cls.kind === 'EQUATION' || cls.kind === 'ENGINE_FUNC') {
      const formulaStr = trimmed.startsWith('=') ? trimmed : '=' + trimmed;
      return { vhFormula: formulaStr, valorHistorico: 0 };
    }
    if (cls.kind === 'ANNEX_REF') {
      return { vhFormula: '=' + trimmed, valorHistorico: 0 };
    }
    // NUMERIC / EMPTY / desconocido → valor fijo
    return { vhFormula: null, valorHistorico: parseFloat(trimmed) || 0 };
  }

  // field === 'total'
  if (cls.kind === 'EQUATION' || cls.kind === 'ENGINE_FUNC' || cls.kind === 'ANNEX_REF') {
    const formulaStr = trimmed.startsWith('=') ? trimmed : '=' + trimmed;
    const updates: CellUpdates = {
      formula: formulaStr,
      totalFormula: formulaStr,
    };
    if (row.calculationMethod && FIJO_METHODS.has(row.calculationMethod)) {
      updates.calculationMethod = 'FORMULA';
    }
    if (cls.annexRoman) {
      updates.baseDeCalculoRef = cls.annexRoman;
    }
    return updates;
  }

  const numericVal = parseFloat(trimmed);
  const updates: CellUpdates = {
    formula: null,
    totalFormula: null,
    total: numericVal || 0,
    // El motor calcula total = vh para filas FIJO → escribir también valorHistorico.
    valorHistorico: numericVal || 0,
    calculationMethod: 'FIJO',
    baseDeCalculoRef: null,
  };
  if ('baseRef' in row) {
    updates.baseRef = null;
  }
  return updates;
}

/**
 * Applies `updates` onto a plain row object (mutación local de una copia).
 * Exported para reutilizar en previews y pruebas puras.
 */
export function applyCellUpdates(row: CostSheetRow, updates: CellUpdates): CostSheetRow {
  return { ...row, ...updates };
}
