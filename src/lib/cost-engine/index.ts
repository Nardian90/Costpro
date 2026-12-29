/**
 * index.ts — Punto de entrada del motor de cálculo de Fichas de Costo.
 *
 * MISIÓN 001: la implementación vive en engine.ts (v2). Este archivo conserva
 * el contrato público histórico (`calculateFicha`, `validateFicha`, solver)
 * para que todos los consumidores importen desde '@/lib/cost-engine'.
 */
export { calculateFicha, validateFicha, ENGINE_VERSION, type CalculateOptions } from './engine';
export * from './types';
export { DECIMAL_POLICY, toDecimal, roundTo, roundMoney, decimalToString, decimalToNumber } from './money';
export { FormulaError, ALLOWED_MATH_FUNCTIONS, DEFAULT_FORMULA_LIMITS, compileFormula, validateFormula, runFormula } from './formula/evaluator';
export { DEFAULT_METHODOLOGY, FC_RES148_2023, getMethodology, resolveMethodologyForTemplate, rowRoleFor, methodologyValidationStatus, utilityLimitForModalidad, utilityBaseUsesTotal } from './methodology/registry';
export type { CostSheetMethodology, MethodologyRate, NormativeSource, RowRole, ValidationStatus } from './methodology/registry';
// solver.ts is imported directly by consumers (CostSheetAnnexEditor, CostSheetSummary)
export * from './solver';
