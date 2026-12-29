/**
 * MassiveGenerator.utils.ts — Generación masiva de Fichas de Costo (MISIÓN 001 §8).
 *
 * Cambio clave: la generación masiva usa el MISMO adaptador canónico y el MISMO
 * motor que el editor (`injectProductIntoSheet` + `buildEngineFichaDetailed` +
 * `calculateFicha`). Antes existía un segundo mapeo (`prepareFichaForProduct`)
 * con reglas distintas (clasificación por ID, tipos semánticos diferentes,
 * prioridad formula/totalFormula invertida, sin vhFormula ni indirectConfig).
 *
 * Reglas de integridad:
 *  • Una ficha INVALID o NON_CONVERGED NO recibe precio de venta ni se exporta;
 *    el resultado muestra el motivo en lenguaje comprensible.
 *  • El PDF recibe `calculatedValues` (mapa), cabecera calculada con el estado
 *    del cálculo y los anexos — antes enviaba `rows[]` y todos los totales
 *    salían 0.00.
 */
import JSZip from 'jszip';
import { toast } from 'sonner';
import { useAuthStore } from '@/store';
import { calculateFicha } from '@/lib/cost-engine';
import type { FichaJSON, CalculationResult } from '@/lib/cost-engine/types';
import { buildEngineFichaDetailed, injectProductIntoSheet, type BuiltFicha } from '@/lib/cost-engine/build-ficha';
import type { CostSheetData } from '@/types/cost-sheet';
import { MassiveResult, ProductItem, RunMassiveGenerationParams } from './MassiveGenerator.types';

export interface PreparedFicha extends BuiltFicha {
  ficha: FichaJSON;
}

/** Mapeo canónico ficha base + producto → FichaJSON (misma ruta que el editor). */
export function prepareFichaForProduct(
  baseSheet: Record<string, unknown>,
  product: ProductItem,
): PreparedFicha {
  const sheet = injectProductIntoSheet(baseSheet as unknown as CostSheetData, {
    name: product.name || product.sku || 'Producto',
    sku: product.sku || '',
    cost_price: (product.cost as number | string | undefined) ?? (product.price as number | string | undefined) ?? 0,
    price: (product.salePrice as number | string | undefined) ?? (product.sale_price as number | string | undefined) ?? null,
    unit_of_measure: (product.um as string | undefined) || (product.unit_of_measure as string | undefined) || 'u',
    quantity: (product.quantity as number | string | undefined) ?? null,
  });
  return buildEngineFichaDetailed(sheet);
}

const CRITICAL_LABEL: Record<string, string> = {
  DIVISION_BY_ZERO: 'División entre cero (revise la cantidad a producir o los valores históricos).',
  INVALID_FORMULA: 'Una fórmula no puede interpretarse.',
  UNDEFINED_SYMBOL: 'Una fórmula usa una variable que no existe.',
  NON_NUMERIC_INPUT: 'Hay un valor que no es un número válido.',
  MISSING_ANNEX: 'Falta un anexo referenciado.',
  MISSING_BASE: 'Falta la base de cálculo de un prorrateo.',
  CYCLE: 'Existe una referencia circular.',
  NON_CONVERGENCE: 'El cálculo no converge (bucle entre filas).',
  DEPENDENCY_ERROR: 'Una fila depende de otra que no pudo calcularse.',
  FORMULAS_DISABLED: 'Las fórmulas están deshabilitadas en esta ficha.',
  DUPLICATE_ID: 'Hay filas con identificador duplicado.',
};

/** Mensaje comprensible del primer problema bloqueante. */
export function describeBlockingIssues(result: CalculationResult): string {
  const critical = result.issues.filter((i) => i.severity === 'CRITICAL');
  if (critical.length === 0) return 'La ficha no pudo calcularse.';
  const first = critical[0];
  const label = CRITICAL_LABEL[first.code] ?? first.message;
  const where = first.rowId ? ` (fila ${first.rowId})` : '';
  return `${label}${where}`;
}

export interface ProductCalculation {
  result: CalculationResult;
  /** Ajuste aplicado para alcanzar el precio objetivo (transparente para el usuario). */
  adjustment?: { rowId: string; field: 'valorHistorico' | 'coeficiente'; from: number; to: number };
  sheet: CostSheetData;
}

/**
 * Calcula la ficha de un producto. Opcionalmente ajusta la fila indicada para
 * alcanzar un precio objetivo; el ajuste solo se acepta si la ficha resultante
 * es VÁLIDA (o con advertencias) y se registra en el resultado.
 */
export function calculateProductSheet(
  baseSheet: Record<string, unknown>,
  product: ProductItem,
  options: { targetPrice?: number | null; adjustRowId?: string | null } = {},
): ProductCalculation {
  const prepared = prepareFichaForProduct(baseSheet, product);
  let result = calculateFicha(prepared.ficha, { actor: 'massive-generation' });
  let adjustment: ProductCalculation['adjustment'];

  const targetPrice = options.targetPrice;
  const rowId = options.adjustRowId;
  if (targetPrice && targetPrice > 0 && rowId && (result.status === 'VALID' || result.status === 'VALID_WITH_WARNINGS')) {
    const rowIndex = prepared.ficha.rows.findIndex((r) => r.id === rowId || r.classification === rowId);
    if (rowIndex !== -1 && Math.abs(result.summary.grandTotal - targetPrice) > 0.01) {
      const row = prepared.ficha.rows[rowIndex];
      const field: 'valorHistorico' | 'coeficiente' = row.formaCalculo === 'COEFICIENTE' ? 'coeficiente' : 'valorHistorico';
      const original = Number(row[field] ?? 0);
      const simulate = (v: number): number => {
        const probe = structuredClone(prepared.ficha);
        probe.rows[rowIndex][field] = v;
        const r = calculateFicha(probe, { actor: 'massive-generation' });
        return r.status === 'INVALID' || r.status === 'NON_CONVERGED' ? NaN : r.summary.grandTotal;
      };
      const base = simulate(original);
      const delta = 10;
      const probe = simulate(original + delta);
      const sensitivity = (probe - base) / delta;
      if (Number.isFinite(sensitivity) && Math.abs(sensitivity) > 1e-6) {
        const candidate = original + (targetPrice - base) / sensitivity;
        const finalResult = calculateFicha({ ...prepared.ficha, rows: prepared.ficha.rows.map((r, i) => (i === rowIndex ? { ...r, [field]: candidate } : r)) }, { actor: 'massive-generation' });
        if (finalResult.status === 'VALID' || finalResult.status === 'VALID_WITH_WARNINGS') {
          adjustment = { rowId: row.id, field, from: original, to: candidate };
          result = finalResult;
        }
      }
    }
  }
  return { result, adjustment, sheet: prepared.sheet };
}

/** Cuerpo correcto para /api/cost-sheets/export-pdf (lo que esperan los renderizadores). */
export function buildMassiveExportBody(calc: ProductCalculation, exportOptions: Record<string, unknown>): Record<string, unknown> {
  const { result, sheet } = calc;
  const calculatedValues: Record<string, unknown> = {};
  for (const r of result.rows) {
    calculatedValues[r.id] = r;
  }
  const firstIssue = result.issues.find((i) => i.severity !== 'INFO');
  return {
    data: {
      header: sheet.header ?? {},
      sections: sheet.sections ?? [],
      annexes: sheet.annexes ?? [],
    },
    options: exportOptions,
    calculatedValues,
    calculatedHeader: {
      ...(sheet.header ?? {}),
      __calculationStatus: {
        status: result.status,
        certifiable: result.certification.certifiable,
        normativelyVerified: result.certification.normativelyVerified,
        reasons: [...result.certification.reasons, ...(calc.adjustment ? [`Precio ajustado a objetivo modificando la fila ${calc.adjustment.rowId} (${calc.adjustment.from} → ${calc.adjustment.to}).`] : []), ...(firstIssue ? [`Advertencia: ${firstIssue.message}`] : [])],
        methodology: result.certification.methodology,
        engineVersion: result.engineVersion,
      },
      totalCost: result.summary.totalCost,
      costoTotal: result.summary.totalCost,
      salePrice: result.summary.grandTotal,
      precioVenta: result.summary.grandTotal,
    },
    calculatedAnnexes: result.anexos ?? [],
  };
}

// --- runMassiveGeneration (standalone async function) ---

export async function runMassiveGeneration(params: RunMassiveGenerationParams): Promise<void> {
  const {
    isQuickAction,
    products,
    selectedIds,
    currentSheet,
    mappingConfig,
    exportOptions,
    setIsProcessing,
    isProcessingRef,
    setResults,
    setCurrentIndex,
    setProgress,
  } = params;

  if (products.length === 0) {
    toast.error('No hay productos cargados para procesar.');
    return;
  }

  setIsProcessing(true);
  isProcessingRef.current = true;

  const initialResults: MassiveResult[] = products.map((p) => ({
    sku: p.sku || 'N/A',
    name: p.name || '',
    cost: 0,
    salePrice: 0,
    utility: 0,
    status: 'pending' as const,
  }));
  setResults(initialResults);

  const zip = new JSZip();
  const blobs: { name: string; blob: Blob }[] = [];

  const itemsToProcess = products.filter((p) => selectedIds.has(p.sku || ''));
  let blockedCount = 0;

  for (let i = 0; i < itemsToProcess.length; i++) {
    if (!isProcessingRef.current) {
      toast.info('Proceso cancelado por el usuario');
      break;
    }

    setCurrentIndex(i);
    const product = itemsToProcess[i];
    const sku = product.sku || '';

    try {
      setResults((prev) => prev.map((r) => (r.sku === sku ? { ...r, status: 'processing' as const } : r)));

      // 1 + 2. Mapeo canónico y cálculo (mismo motor que el editor)
      const wantsTargetPrice = ['price', 'sale_price'].includes(mappingConfig.targetColumn);
      const targetPrice = wantsTargetPrice
        ? ((product.salePrice as number | undefined) ?? (product.sale_price as number | undefined) ?? null)
        : null;
      const calc = calculateProductSheet(currentSheet, product, {
        targetPrice,
        adjustRowId: wantsTargetPrice ? mappingConfig.modificationRow || '13.1' : null,
      });
      const { result } = calc;

      // 3. Una ficha que no pudo calcularse NO recibe precio ni se exporta.
      if (result.status === 'INVALID' || result.status === 'NON_CONVERGED') {
        blockedCount += 1;
        const message = `No se calculó: ${describeBlockingIssues(result)}`;
        setResults((prev) => prev.map((r) => (r.sku === sku ? { ...r, status: 'error' as const, error: message } : r)));
        setProgress(((i + 1) / itemsToProcess.length) * 100);
        continue;
      }

      // 4. Export PDF con el cuerpo correcto
      const response = await fetch('/api/cost-sheets/export-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${useAuthStore.getState().token}`,
        },
        body: JSON.stringify(buildMassiveExportBody(calc, isQuickAction
          ? { ...exportOptions, pdfFormat: 'standard', includeAudit: false, includeFC: true, alwaysZip: false }
          : exportOptions)),
      });

      if (!response.ok) {
        throw new Error('No se pudo generar el PDF');
      }
      const blob = await response.blob();
      blobs.push({ name: `${product.sku || product.name || 'ficha'}.pdf`, blob });

      // 5. Resultado: importes del motor validado
      setResults((prev) =>
        prev.map((r) =>
          r.sku === sku
            ? {
                ...r,
                status: 'completed' as const,
                cost: result.summary.totalCost,
                salePrice: result.summary.grandTotal,
                utility: result.summary.totalMargin,
              }
            : r,
        ),
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      console.error(`Error processing ${product.name}:`, error);
      setResults((prev) => prev.map((r) => (r.sku === sku ? { ...r, status: 'error' as const, error: message } : r)));
    }

    setProgress(((i + 1) / itemsToProcess.length) * 100);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const shouldZip = (isQuickAction ? true : exportOptions.alwaysZip) || blobs.length > 2;

  if (shouldZip && blobs.length > 0) {
    blobs.forEach((item) => { zip.file(item.name, item.blob); });
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(zipBlob, `Fichas_Costo_Masivas_${new Date().toISOString().split('T')[0]}.zip`);
  } else {
    blobs.forEach((item) => downloadBlob(item.blob, item.name));
  }

  setIsProcessing(false);
  isProcessingRef.current = false;
  if (blockedCount > 0) {
    toast.warning(`Generación finalizada: ${blobs.length} ficha(s) exportada(s); ${blockedCount} no se pudo calcular (revise los errores indicados).`);
  } else {
    toast.success('Generación masiva finalizada');
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}
