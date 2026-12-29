/**
 * build-ficha.ts — Adaptador CANÓNICO de CostSheetData (modelo de interfaz) a
 * FichaJSON (modelo del motor). MISIÓN 001 §7/§8: única capa de adaptación.
 *
 * Todos los caminos (editor, cálculo individual, generación masiva, servidor)
 * pasan por aquí; no existe un segundo mapeo.
 *
 * Used by: solver, simulateForVerification, useCostSheetCalculator, massive
 * generation, fc-generator-service (server).
 */
import Decimal from 'decimal.js';
import type { CostSheetData } from '@/types/cost-sheet';
import type { FichaJSON } from './types';
import { DEFAULT_METHODOLOGY, type CostSheetMethodology } from './methodology/registry';
import { roundMoney } from './money';
import {
  createSharedParser,
  evaluateEarlyHeader,
  buildVHSums,
  buildEngineRows,
  assembleFichaJSON,
  calculateAnnexesWithWarnings,
} from './shared-mapping';

export { calculateAnnexesPure, calculateAnnexesWithWarnings, evaluateEarlyHeader, buildVHSums, buildEngineRows, assembleFichaJSON } from './shared-mapping';
export type CalculatedAnnex = ReturnType<typeof calculateAnnexesWithWarnings>['annexes'][number];

export interface BuiltFicha {
  ficha: FichaJSON;
  calculatedAnnexes: CalculatedAnnex[];
  earlyHeader: CostSheetData['header'];
  /** Advertencias del cálculo de anexos (columnas con fórmula, datos no numéricos…). */
  warnings: string[];
  /** La ficha de interfaz a partir de la cual se construyó (para exportación). */
  sheet: CostSheetData;
}

/**
 * Full pipeline: build engine-ready FichaJSON from a CostSheetData template.
 */
export function buildEngineFichaDetailed(template: CostSheetData, methodology: CostSheetMethodology = DEFAULT_METHODOLOGY): BuiltFicha {
  const parser = createSharedParser();
  const { annexes, warnings } = calculateAnnexesWithWarnings(template, parser);
  const earlyHeader = evaluateEarlyHeader(template.header, annexes, parser);
  const vhSums = buildVHSums(template.sections);
  const engineRows = buildEngineRows(template, vhSums, methodology);
  const ficha = assembleFichaJSON(earlyHeader, annexes, engineRows, methodology);
  return { ficha, calculatedAnnexes: annexes, earlyHeader, warnings, sheet: template };
}

/** Compatibilidad: solo la FichaJSON. */
export function buildEngineFicha(template: CostSheetData): FichaJSON {
  return buildEngineFichaDetailed(template).ficha;
}

/**
 * Like buildEngineFicha but accepts pre-calculated annexes.
 * Used by useCostSheetCalculator to avoid double annex computation.
 */
export function buildEngineFichaWithAnnexes(
  template: CostSheetData,
  calculatedAnnexes: CalculatedAnnex[],
  methodology: CostSheetMethodology = DEFAULT_METHODOLOGY,
): FichaJSON {
  const vhSums = buildVHSums(template.sections);
  const engineRows = buildEngineRows(template, vhSums, methodology);
  return assembleFichaJSON(template.header, calculatedAnnexes, engineRows, methodology);
}

export interface ProductForCostSheet {
  name: string;
  sku?: string | null;
  /** Costo unitario del producto (materia prima). */
  cost_price: number | string;
  price?: number | string | null;
  unit_of_measure?: string | null;
  category?: string | null;
  quantity?: number | string | null;
}

/**
 * Inyecta un producto como insumo (fila del Anexo I) en una COPIA de la ficha.
 * Única implementación: la usan la generación masiva (cliente) y la generación
 * desde plantilla (servidor). La clasificación usa el ID de la primera fila
 * alimentada por el Anexo I (convención de la plantilla); el motor también
 * acepta la clasificación posicional.
 */
export function injectProductIntoSheet(template: CostSheetData, product: ProductForCostSheet): CostSheetData {
  const data = JSON.parse(JSON.stringify(template)) as CostSheetData;
  const anexoI = (data.annexes || []).find((a) => a.id === 'I' || a.id === '1');
  if (!anexoI) return data;

  // Fila de costo alimentada por el Anexo I (p. ej. 1.1 Insumos).
  const findAnnexRowId = (): string | null => {
    for (const section of data.sections || []) {
      for (const r of section.rows || []) {
        const formula = `${r.totalFormula || ''} ${r.formula || ''}`;
        if (/Anexo\s*I\b/i.test(formula) || r.baseDeCalculoRef === 'I') return r.id;
      }
    }
    return null;
  };
  const rowId = findAnnexRowId();
  const quantity = new Decimal(String(product.quantity ?? 1));
  const unitCost = new Decimal(String(product.cost_price ?? 0));
  const total = roundMoney(unitCost.times(quantity)).toNumber();

  const productRow: Record<string, unknown> = {
    classification: rowId ?? '1.1',
    code: product.sku || '',
    description: product.name,
    um: product.unit_of_measure || 'u',
    consumption_norm: quantity.toNumber(),
    price: unitCost.toNumber(),
    price_total: total,
    amount: total,
    total,
    importe: total,
  };
  anexoI.data = [productRow, ...(anexoI.data || [])];
  if (data.header) {
    data.header.name = product.name;
    data.header.product_code = product.sku || '';
    // La cantidad a producir (nivel de producción) es la de la ficha; solo se
    // sobrescribe si el producto trae una explícita.
    if (product.quantity !== undefined && product.quantity !== null) data.header.quantity = product.quantity;
    if (product.category) data.header.category = product.category;
    if (product.price !== undefined && product.price !== null) data.header.sale_price = product.price as CostSheetData['header']['sale_price'];
  }
  return data;
}
