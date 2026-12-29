/**
 * engine.ts — Motor de cálculo de Fichas de Costo v2 (MISIÓN 001).
 *
 * Garantías (§20 de la misión):
 *  1. Ningún error se convierte en 0: una fila que no puede calcularse lleva
 *     `error` y la ficha queda INVALID / NON_CONVERGED.
 *  2. Aritmética Decimal de extremo a extremo; `number` solo en el borde, ya
 *     redondeado. Redondeo explícito: cada fila a `decimals` (HALF_UP).
 *  3. Referencias: ID exacto primero, clasificación después. Las referencias
 *     inexistentes se informan (MISSING_REF) — nunca desaparecen.
 *  4. Grafo de dependencias explícito (SCC). Solo las filas en un ciclo se
 *     iteran y deben demostrar convergencia; sin amortiguación silenciosa.
 *  5. Resumen por roles de la metodología: suma de FILAS HOJA por tipo, sin
 *     doble contabilización de padres ni de subtotales.
 *  6. Resultado estructurado: estado, issues, certificación, huella determinista.
 */
import Decimal from 'decimal.js';
import {
  toDecimal,
  roundTo,
  assertAmountInRange,
  withinTolerance,
  DECIMAL_POLICY,
  NumericInputError,
  AmountRangeError,
} from './money';
import {
  FormulaError,
  compileFormula,
  evaluateFormula,
  type FormulaValue,
  type EvalContext,
  type FormulaErrorCode,
  type DomainFunction,
} from './formula/evaluator';
import { smartTranslate, getFormulaReferenceIssue } from './formula-utils';
import { createSafeParser } from './parser-factory';
import {
  resolveMethodologyForTemplate,
  getMethodology,
  methodologyValidationStatus,
  type CostSheetMethodology,
  type RowRole,
} from './methodology/registry';
import type { MathNode } from 'mathjs';
import type {
  FichaJSON,
  CostRow,
  CalculatedRow,
  AuditEntry,
  ValidationError,
  CalculationResult,
  CalculationIssue,
  CalculationStatus,
  IssueCode,
  RowCalculationError,
  Anexo,
} from './types';
import { ROMAN_MAP } from './constants';

export const ENGINE_VERSION = '2.0.0';
const DEFAULT_MAX_ITER = 50;
const HARD_MAX_ITER = 1000;

/** Error de cálculo de una fila: transporta el código del problema. */
class RowError extends Error {
  constructor(public readonly code: IssueCode, message: string, public readonly reference?: string) {
    super(message);
    this.name = 'RowError';
  }
}

const FORMULA_CODE_MAP: Record<FormulaErrorCode, IssueCode> = {
  EMPTY_FORMULA: 'INVALID_FORMULA',
  PARSE_ERROR: 'INVALID_FORMULA',
  TOO_LONG: 'INVALID_FORMULA',
  TOO_COMPLEX: 'INVALID_FORMULA',
  NOT_ALLOWED_NODE: 'INVALID_FORMULA',
  NOT_ALLOWED_OPERATOR: 'INVALID_FORMULA',
  NOT_ALLOWED_FUNCTION: 'INVALID_FORMULA',
  NOT_ALLOWED_SYMBOL: 'INVALID_FORMULA',
  UNDEFINED_SYMBOL: 'UNDEFINED_SYMBOL',
  UNDEFINED_FUNCTION: 'INVALID_FORMULA',
  MISSING_REF: 'MISSING_REF',
  DIVISION_BY_ZERO: 'DIVISION_BY_ZERO',
  NON_NUMERIC_RESULT: 'FORMULA_ERROR',
  NON_NUMERIC_INPUT: 'NON_NUMERIC_INPUT',
  AMOUNT_OUT_OF_RANGE: 'FORMULA_ERROR',
  ARGUMENT_COUNT: 'INVALID_FORMULA',
  ARGUMENT_TYPE: 'INVALID_FORMULA',
};

const ACTION_BY_CODE: Partial<Record<IssueCode, string>> = {
  INVALID_FORMULA: 'Corrija la fórmula en el Editor de Cálculo: solo operadores (+ − * /), comparaciones y las funciones ref(), vh(), SUMA(), PCT(), ROUND2(), SI().',
  UNDEFINED_SYMBOL: 'Reemplace la variable por un valor, por ref(\'fila\') o vh(\'fila\'), o por quantity.',
  DIVISION_BY_ZERO: 'Revise el denominador: la cantidad a producir o la fila de referencia no puede ser 0.',
  NON_NUMERIC_INPUT: 'Escriba un número válido (sin letras ni separadores de miles) en la fila indicada.',
  MISSING_REF: 'La fila referenciada no existe en esta ficha. Cree la fila, corrija el identificador o quite la referencia.',
  MISSING_ANNEX: 'El anexo referenciado no existe. Seleccione un anexo válido como base de cálculo.',
  MISSING_ANNEX_MATCH: 'No hay filas del anexo clasificadas para esta fila. Complete el anexo o revise la clasificación.',
  MISSING_BASE: 'Seleccione la fila base de cálculo en el Editor de Cálculo.',
  NON_CONVERGENCE: 'Las filas indicadas forman un bucle que no se estabiliza. Reformule las fórmulas para eliminar la dependencia mutua.',
  DEPENDENCY_ERROR: 'Resuelva primero el error de la fila referenciada.',
  AMBIGUOUS_REF: 'La referencia coincide con el ID de una fila y con la numeración de otra. Use el ID explícito o renumere.',
  ANNEX_NON_NUMERIC: 'Corrija el importe de la fila del anexo indicada: debe ser un número.',
  FORMULAS_DISABLED: 'Las fórmulas están deshabilitadas en la configuración de esta ficha.',
  CYCLE: 'Elimine la autorreferencia de la fila indicada.',
  SEMANTIC_DISCREPANCY: 'El total del padre debe coincidir con la suma de sus hijos. Revise la fórmula del padre o de los hijos.',
  DUPLICATE_ID: 'Dos filas comparten el mismo ID. Asigne un ID único a cada fila.',
  STRUCTURE_RULE: 'La fila indicada no cumple la estructura de la metodología aplicada. Revise su fórmula.',
};

const actionFor = (code: IssueCode): string | undefined => ACTION_BY_CODE[code];

const NUMERIC_STRING_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const isNumericString = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '' && NUMERIC_STRING_RE.test(v.trim());
const normalizedName = (s: unknown): string => String(s ?? '').split(' - ')[0].trim();

// ─── Contexto ────────────────────────────────────────────────────────────────

interface EngineContext {
  ficha: FichaJSON;
  methodology: CostSheetMethodology;
  decimals: number;
  maxIter: number;
  rows: CostRow[];
  rowIndex: Map<string, number>;
  rowsById: Map<string, CostRow[]>;
  rowsByClass: Map<string, CostRow[]>;
  childrenOf: Map<string, CostRow[]>;
  annexSumMap: Map<string, Map<string, Decimal>>;
  annexTotals: Map<string, Decimal>;
  annexRows: Map<string, Anexo['rows']>;
  calculated: Map<string, CalculatedRow>;
  /** Valores exactos en curso: `totals` y `vhs` por id de fila. */
  totals: Map<string, Decimal>;
  vhs: Map<string, Decimal>;
  issues: CalculationIssue[];
  issueKeys: Set<string>;
  strictReferences: boolean;
  currentRowId: string | null;
  functions: Record<string, DomainFunction>;
  allowedFunctions: Set<string>;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function addIssue(ctx: EngineContext, issue: CalculationIssue): void {
  const key = [issue.code, issue.rowId ?? '', issue.reference ?? '', issue.anexoId ?? '', issue.severity].join('|');
  if (ctx.issueKeys.has(key)) return;
  ctx.issueKeys.add(key);
  ctx.issues.push(issue);
}

function resolveDecimals(ficha: FichaJSON): number {
  const d = Number(ficha.meta?.decimals);
  return Number.isInteger(d) && d >= 0 && d <= 6 ? d : DECIMAL_POLICY.moneyScale;
}

function resolveMaxIter(ficha: FichaJSON, override?: number): number {
  const raw = override ?? ficha.meta?.settings?.maxIter ?? DEFAULT_MAX_ITER;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_ITER;
  return Math.min(Math.floor(n), HARD_MAX_ITER);
}

/** Referencia → filas objetivo: 1) ID exacto, 2) clasificación exacta. */
function resolveReference(ctx: EngineContext, name: string): CostRow[] {
  const byId = ctx.rowsById.get(name);
  if (byId && byId.length > 0) return byId;
  return ctx.rowsByClass.get(name) ?? [];
}

function rowLabel(ctx: EngineContext, row: CostRow): string {
  return row.label || row.id;
}

/** ¿La fila consume este anexo? (importación directa o fórmula que lo referencia). */
function rowConsumesAnnex(row: CostRow, anexo: Anexo, anexoIdx: number): boolean {
  if (row.baseCalculo?.type === 'ANEXO' && row.baseCalculo.anexoId === anexo.id) return true;
  const formula = `${row.formula || ''} ${row.totalFormula || ''}`;
  const roman = ROMAN_MAP[anexoIdx + 1];
  const names = [anexo.id, `Anexo${anexo.id}`, `ANEXO${anexo.id}`, ...(roman ? [`Anexo${roman}`, `ANEXO${roman}`, `TotalAnexo${roman}`] : []), `TotalAnexo${anexo.id}`];
  return names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(formula));
}

/**
 * Asigna una clasificación de anexo a las filas de costo que debe alimentar.
 * Convenciones coexistentes (todas legítimas en datos históricos):
 *  1. ID exacto de fila («1.1», «3.1.1» — combobox del editor, inyección de producto);
 *  2. numeración posicional exacta o por prefijo («1.1.1» = fila 1.1 en la plantilla);
 *  3. prefijo del ID («3.2.1» → fila 3.2).
 * Cada clase del anexo se asigna a UNA fila (o a las que compartan numeración);
 * nunca a varias por coincidencia de prefijos.
 */
function annexRowsForRow(ctx: EngineContext, anexoId: string, row: CostRow): Decimal[] {
  const classMap = ctx.annexSumMap.get(anexoId);
  if (!classMap) return [];
  const anexoIdx = (ctx.ficha.anexos ?? []).findIndex((a) => a.id === anexoId);
  const anexo = ctx.ficha.anexos?.[anexoIdx];
  const consumers = anexo ? ctx.rows.filter((r) => rowConsumesAnnex(r, anexo, anexoIdx)) : [];
  const candidates = consumers.length > 0 ? consumers : ctx.rows;
  const out: Decimal[] = [];
  classMap.forEach((val, cls) => {
    const owners =
      candidates.filter((r) => r.id === cls).length ? candidates.filter((r) => r.id === cls)
      : candidates.filter((r) => r.classification === cls).length ? candidates.filter((r) => r.classification === cls)
      : candidates.filter((r) => cls.startsWith(r.classification + '.')).length ? candidates.filter((r) => cls.startsWith(r.classification + '.'))
      : candidates.filter((r) => cls.startsWith(r.id + '.'));
    if (owners.some((r) => r.id === row.id)) out.push(val);
  });
  return out;
}

function annexPrefixSum(ctx: EngineContext, anexoId: string, row: CostRow): Decimal | null {
  const parts = annexRowsForRow(ctx, anexoId, row);
  return parts.length === 0 ? null : parts.reduce((acc, v) => acc.plus(v), new Decimal(0));
}

function buildContext(ficha: FichaJSON, decimals: number, maxIter: number): EngineContext {
  const methodology = getMethodology(ficha.meta?.methodology)
    ?? resolveMethodologyForTemplate(ficha.meta?.templateKey ?? null);
  const ctx: EngineContext = {
    ficha,
    methodology,
    decimals,
    maxIter,
    rows: ficha.rows ?? [],
    rowIndex: new Map(),
    rowsById: new Map(),
    rowsByClass: new Map(),
    childrenOf: new Map(),
    annexSumMap: new Map(),
    annexTotals: new Map(),
    annexRows: new Map(),
    calculated: new Map(),
    totals: new Map(),
    vhs: new Map(),
    issues: [],
    issueKeys: new Set(),
    strictReferences: methodology.missingReferencePolicy === 'error',
    currentRowId: null,
    functions: {},
    allowedFunctions: new Set(),
  };

  ctx.rows.forEach((row, idx) => {
    ctx.rowIndex.set(row.id, idx);
    push(ctx.rowsById, row.id, row);
    push(ctx.rowsByClass, row.classification, row);
  });
  ctx.rows.forEach((row) => {
    if (row.parentId) push(ctx.childrenOf, row.parentId, row);
  });

  (ficha.anexos ?? []).forEach((anexo) => {
    const classMap = new Map<string, Decimal>();
    (anexo.rows ?? []).forEach((r, i) => {
      const cls = normalizedName(r.classification ?? r.label);
      if (!cls) {
        addIssue(ctx, {
          code: 'ANNEX_NON_NUMERIC', severity: 'WARNING', anexoId: anexo.id,
          message: `Anexo ${anexo.id}: la fila ${i + 1} no tiene clasificación y no alimenta ninguna fila de costo.`,
          action: 'Asigne la clasificación (número de fila de costo) a la fila del anexo.',
        });
        return;
      }
      try {
        const amount = roundTo(toDecimal(r.importe ?? 0, `importe (anexo ${anexo.id}, fila ${i + 1})`), decimals);
        classMap.set(cls, (classMap.get(cls) ?? new Decimal(0)).plus(amount));
      } catch (e) {
        addIssue(ctx, {
          code: 'ANNEX_NON_NUMERIC', severity: 'CRITICAL', anexoId: anexo.id, reference: cls,
          message: `Anexo ${anexo.id}, fila ${i + 1} («${cls}»): ${e instanceof Error ? e.message : String(e)}`,
          action: actionFor('ANNEX_NON_NUMERIC'),
        });
      }
    });
    ctx.annexSumMap.set(anexo.id, classMap);
    ctx.annexRows.set(anexo.id, anexo.rows ?? []);
    ctx.annexTotals.set(anexo.id, Array.from(classMap.values()).reduce((acc, v) => acc.plus(v), new Decimal(0)));
  });

  ctx.functions = buildDomainFunctions(ctx);
  ctx.allowedFunctions = new Set(Object.keys(ctx.functions));
  return ctx;
}

// ─── Funciones del dominio ───────────────────────────────────────────────────

/** Importe exacto de una fila; propaga el error si la fila no pudo calcularse. */
function totalOf(ctx: EngineContext, id: string): Decimal {
  const c = ctx.calculated.get(id);
  if (c?.error) {
    throw new RowError('DEPENDENCY_ERROR', `Depende de la fila «${c.label}», que no pudo calcularse (${c.error.message}).`, id);
  }
  return ctx.totals.get(id) ?? new Decimal(0);
}

function vhOf(ctx: EngineContext, id: string): Decimal {
  const c = ctx.calculated.get(id);
  if (c?.error?.code === 'NON_NUMERIC_INPUT') {
    throw new RowError('DEPENDENCY_ERROR', `Depende del valor histórico de la fila «${c.label}», que no es numérico.`, id);
  }
  return ctx.vhs.get(id) ?? new Decimal(0);
}

function missingReference(ctx: EngineContext, fn: string, name: string): Decimal {
  const issue: CalculationIssue = {
    code: 'MISSING_REF',
    severity: ctx.strictReferences ? 'CRITICAL' : 'WARNING',
    message: `Referencia inexistente: ${fn}('${name}') no corresponde a ninguna fila de esta ficha. Se computó como 0.`,
    rowId: ctx.currentRowId ?? undefined,
    reference: name,
    action: actionFor('MISSING_REF'),
  };
  addIssue(ctx, issue);
  if (ctx.strictReferences) throw new RowError('MISSING_REF', issue.message, name);
  return new Decimal(0);
}

/**
 * Referencia resuelta por NUMERACIÓN (no por ID): depende de la posición de las
 * filas. Es la convención que usan las plantillas para el valor histórico
 * (p. ej. vh('4.1.1') = VH de la fila 4.1). Se registra una vez por ficha para
 * que conste; las referencias por ID no lo requieren.
 */
function notePositionalReference(ctx: EngineContext, fn: string, name: string, targets: CostRow[]): void {
  if (ctx.rowsById.has(name)) return;
  const target = targets[0];
  addIssue(ctx, {
    code: 'POSITIONAL_REF', severity: 'INFO', rowId: ctx.currentRowId ?? undefined, reference: `${fn}('${name}')`,
    message: `Referencia posicional: ${fn}('${name}') se resuelve por numeración a la fila «${target.label}» (ID ${target.id}). Depende de la posición; si reordena filas, revísela.`,
  });
}

function requireAnnex(ctx: EngineContext, anexoId: string): Map<string, Decimal> {
  const map = ctx.annexSumMap.get(anexoId);
  if (!map) throw new RowError('MISSING_ANNEX', `El anexo «${anexoId}» no existe en esta ficha.`, anexoId);
  return map;
}

function buildDomainFunctions(ctx: EngineContext): Record<string, DomainFunction> {
  const base = createSafeParser().functions;
  const functions: Record<string, DomainFunction> = {};
  for (const [name, fn] of Object.entries(base)) {
    functions[name] = (args) => {
      const out = fn(args);
      if (typeof out === 'number') return new Decimal(String(out));
      return out as FormulaValue;
    };
  }
  const str = (v: FormulaValue | undefined): string => (typeof v === 'string' ? v : v instanceof Decimal ? v.toFixed() : String(v ?? ''));

  functions.ref = (args) => {
    const name = str(args[0]);
    const targets = resolveReference(ctx, name);
    if (targets.length === 0) return missingReference(ctx, 'ref', name);
    notePositionalReference(ctx, 'ref', name, targets);
    return targets.reduce((acc, t) => acc.plus(totalOf(ctx, t.id)), new Decimal(0));
  };
  functions.vh = (args) => {
    const name = str(args[0]);
    const targets = resolveReference(ctx, name);
    if (targets.length === 0) return missingReference(ctx, 'vh', name);
    notePositionalReference(ctx, 'vh', name, targets);
    return targets.reduce((acc, t) => acc.plus(vhOf(ctx, t.id)), new Decimal(0));
  };
  functions.header = (args) => {
    const key = str(args[0]);
    const val = (ctx.ficha.meta as Record<string, unknown>)[key];
    if (typeof val === 'string') return isNumericString(val) ? new Decimal(val.trim()) : val;
    if (typeof val === 'number' || typeof val === 'boolean') return new Decimal(String(val));
    return new Decimal(0);
  };
  functions.GET_ANEXO_FILA_DATO = (args) => {
    const anexoId = str(args[0]);
    const rowIndex = (args[1] as Decimal).toNumber();
    const field = str(args[2]);
    requireAnnex(ctx, anexoId);
    const rows = ctx.annexRows.get(anexoId) ?? [];
    const index = rowIndex - 1;
    if (index < 0 || index >= rows.length) {
      addIssue(ctx, { code: 'MISSING_ANNEX_MATCH', severity: 'INFO', rowId: ctx.currentRowId ?? undefined, anexoId, message: `El anexo ${anexoId} no tiene fila ${rowIndex} (tiene ${rows.length}).`, action: 'Complete el anexo.' });
      return '';
    }
    const val = rows[index][field];
    if (typeof val === 'string') return isNumericString(val) ? new Decimal(val.trim()) : val;
    if (typeof val === 'number') return toDecimal(val, `${anexoId}[${rowIndex}].${field}`);
    if (val === undefined || val === null) return '';
    throw new RowError('NON_NUMERIC_INPUT', `Anexo ${anexoId}, fila ${rowIndex}, campo «${field}»: valor no numérico.`, anexoId);
  };
  functions.GET_ANEXO_DATO = (args) => {
    const anexoId = str(args[0]);
    const cls = normalizedName(str(args[1]));
    const field = str(args[2]);
    requireAnnex(ctx, anexoId);
    const matches = (ctx.annexRows.get(anexoId) ?? []).filter((r) => normalizedName(r.classification ?? r.label) === cls);
    if (matches.length === 0) {
      addIssue(ctx, { code: 'MISSING_ANNEX_MATCH', severity: 'INFO', rowId: ctx.currentRowId ?? undefined, anexoId, reference: cls, message: `El anexo ${anexoId} no tiene filas clasificadas «${cls}».`, action: actionFor('MISSING_ANNEX_MATCH') });
      return new Decimal(0);
    }
    return matches.reduce((acc, r) => {
      const v = r[field];
      if (v === undefined || v === null || v === '') return acc;
      try {
        return acc.plus(toDecimal(v, `${anexoId}.${cls}.${field}`));
      } catch (e) {
        throw new RowError('NON_NUMERIC_INPUT', `Anexo ${anexoId}, fila «${cls}», campo «${field}»: ${e instanceof Error ? e.message : String(e)}`, anexoId);
      }
    }, new Decimal(0));
  };
  functions.GET_FILA_DATO = (args) => {
    const search = str(args[0]);
    const field = str(args[1]);
    const targets = resolveReference(ctx, search);
    if (targets.length === 0) return missingReference(ctx, 'GET_FILA_DATO', search);
    const id = targets[0].id;
    if (field === 'total') return totalOf(ctx, id);
    if (field === 'calculatedVH' || field === 'valorHistorico') return vhOf(ctx, id);
    const val = (ctx.calculated.get(id) as unknown as Record<string, unknown> | undefined)?.[field];
    if (typeof val === 'string') return isNumericString(val) ? new Decimal(val.trim()) : val;
    return toDecimal(val ?? 0, `${search}.${field}`);
  };
  functions.SUM_ANEXO = (args) => {
    const anexoId = str(args[0]);
    const cls = normalizedName(str(args[1]));
    const map = requireAnnex(ctx, anexoId);
    const val = map.get(cls);
    if (val === undefined) {
      addIssue(ctx, { code: 'MISSING_ANNEX_MATCH', severity: 'INFO', rowId: ctx.currentRowId ?? undefined, anexoId, reference: cls, message: `El anexo ${anexoId} no tiene importes clasificados «${cls}».`, action: actionFor('MISSING_ANNEX_MATCH') });
      return new Decimal(0);
    }
    return val;
  };
  return functions;
}

// ─── Evaluación ──────────────────────────────────────────────────────────────

type Symbols = Record<string, FormulaValue | Decimal[]>;

function translate(formula: string, ctx: EngineContext): string {
  return smartTranslate(formula, new Set(ctx.rowsById.keys()), new Set(ctx.rowsByClass.keys()));
}

function evaluate(ctx: EngineContext, formula: string, symbols: Symbols): FormulaValue {
  const translated = translate(formula, ctx);
  const node = compileFormula(translated, undefined, ctx.allowedFunctions);
  return evaluateFormula(node, {
    symbols,
    functions: ctx.functions,
    // 0/0 en un prorrateo (numerador 0): vale 0, pero queda registrado como advertencia.
    onZeroOverZero: () => {
      addIssue(ctx, {
        code: 'DIVISION_BY_ZERO', severity: 'WARNING', rowId: ctx.currentRowId ?? undefined, formula,
        message: `«${ctx.currentRowId ? ctx.calculated.get(ctx.currentRowId)?.label ?? '' : ''}»: división 0/0 (el numerador y el denominador — valores históricos — son 0). Se computó 0; no es un prorrateo calculado.`,
        action: 'Si la fila debe tener costo, introduzca los valores históricos (numerador y base). Si no debe tenerlo, deje la fórmula como 0 para que la ficha sea certificable.',
      });
    },
  });
}

function baseSymbols(ctx: EngineContext): Symbols {
  const q = toDecimal(ctx.ficha.meta.quantity ?? 0, 'quantity');
  return { QUANTITY: q, quantity: q, cantidad: q, children: [], hijos: [] };
}

function annexSymbols(ctx: EngineContext, row: CostRow, symbols: Symbols): Symbols {
  ctx.ficha.anexos.forEach((anexo, idx) => {
    const own = annexPrefixSum(ctx, anexo.id, row) ?? new Decimal(0);
    const total = ctx.annexTotals.get(anexo.id) ?? new Decimal(0);
    for (const v of new Set([anexo.id, `Anexo${anexo.id}`, anexo.id.toUpperCase(), `ANEXO${anexo.id.toUpperCase()}`])) symbols[v] = own;
    for (const v of new Set([`TotalAnexo${anexo.id}`, `Total${anexo.id}`, `TotalAnexo${anexo.id.toUpperCase()}`, `Total${anexo.id.toUpperCase()}`])) symbols[v] = total;
    const roman = ROMAN_MAP[idx + 1];
    if (roman) {
      symbols[`Anexo${roman}`] = own;
      symbols[`ANEXO${roman}`] = own;
      symbols[`TotalAnexo${roman}`] = total;
      symbols[`Total${roman}`] = total;
    }
  });
  return symbols;
}

function toRowError(e: unknown, row: CostRow): RowError {
  if (e instanceof RowError) return e;
  const label = row.label || row.id;
  if (e instanceof FormulaError) return new RowError(FORMULA_CODE_MAP[e.code] ?? 'FORMULA_ERROR', `Fila «${label}»: ${e.message}`, e.reference);
  if (e instanceof NumericInputError) return new RowError('NON_NUMERIC_INPUT', `Fila «${label}»: ${e.message}`, row.id);
  if (e instanceof AmountRangeError) return new RowError('FORMULA_ERROR', `Fila «${label}»: ${e.message}`);
  return new RowError('FORMULA_ERROR', `Fila «${label}»: ${e instanceof Error ? e.message : String(e)}`);
}

/** Valor histórico (Decimal) de la fila: entrada estricta + vhFormula opcional. */
function computeVH(ctx: EngineContext, row: CostRow): Decimal {
  let vh: Decimal;
  try {
    vh = toDecimal(row.valorHistorico ?? 0, `valor histórico de la fila «${row.label}»`);
  } catch (e) {
    throw new RowError('NON_NUMERIC_INPUT', `Fila «${row.label}»: ${e instanceof Error ? e.message : String(e)}`, row.id);
  }
  const isParent = ctx.childrenOf.has(row.id);
  let vhFormula: string | null | undefined = null;
  if (row.formaCalculo !== 'FIJO') vhFormula = isParent ? 'sum(children)' : row.vhFormula;
  if (!vhFormula || !String(vhFormula).trim()) return roundTo(vh, ctx.decimals);

  const children = ctx.childrenOf.get(row.id) ?? [];
  const q = toDecimal(ctx.ficha.meta.quantity ?? 0, 'quantity');
  const symbols: Symbols = { VH: vh, QUANTITY: q, quantity: q, cantidad: q, children: children.map((c) => vhOf(ctx, c.id)), hijos: children.map((c) => vhOf(ctx, c.id)) };
  ctx.ficha.anexos.forEach((anexo) => {
    const total = ctx.annexTotals.get(anexo.id) ?? new Decimal(0);
    symbols[`TotalAnexo${anexo.id}`] = total;
    symbols[`Total${anexo.id}`] = total;
    const own = annexPrefixSum(ctx, anexo.id, row) ?? new Decimal(0);
    symbols[anexo.id] = own;
    symbols[`Anexo${anexo.id}`] = own;
  });
  try {
    const result = evaluate(ctx, String(vhFormula), symbols);
    if (!(result instanceof Decimal)) throw new RowError('NON_NUMERIC_INPUT', `El valor histórico de «${row.label}» produjo un valor no numérico.`, row.id);
    return roundTo(assertAmountInRange(result, `valor histórico de «${row.label}»`), ctx.decimals);
  } catch (e) {
    throw toRowError(e, row);
  }
}

interface RowOutcome { total: Decimal; note: string; type: AuditEntry['type']; fuente: string; baseTotal: Decimal; baseHist: Decimal }

function computeRow(ctx: EngineContext, row: CostRow, vh: Decimal): RowOutcome {
  const base = row.baseCalculo ?? null;
  let note = '';
  let type: AuditEntry['type'] = 'INFO';
  const fuenteParts: string[] = [row.formaCalculo];
  let baseTotal = new Decimal(0);
  let baseHist = new Decimal(0);
  const isParent = ctx.childrenOf.has(row.id);

  const ruleOverride = (ctx.ficha.rules ?? [])
    .filter((r) => r.enabled)
    .filter((r) => (!r.targetClassification || row.classification.startsWith(r.targetClassification)) && (!r.targetType || row.type === r.targetType))
    .sort((a, b) => b.priority - a.priority)[0];

  let formula = row.formula || row.totalFormula || null;
  let forma: CostRow['formaCalculo'] = row.formaCalculo;
  if (isParent && forma !== 'FIJO' && !formula) formula = 'sum(children)';
  if (ruleOverride?.formulaOverride) {
    formula = ruleOverride.formulaOverride;
    forma = 'FORMULA';
    note += `Regla «${ruleOverride.name}» aplicada. `;
    type = 'RULE_APPLIED';
  }

  switch (forma) {
    case 'FIJO':
      return { total: roundTo(vh, ctx.decimals), note: note + `Valor fijo ${vh.toFixed(ctx.decimals)}.`, type, fuente: fuenteParts.join('|'), baseTotal, baseHist };

    case 'ANEXO':
    case 'IMPORTAR_ANEXO': {
      if (base?.type !== 'ANEXO') throw new RowError('MISSING_ANNEX', `La fila «${row.label}» importa de un anexo no indicado.`);
      requireAnnex(ctx, base.anexoId);
      fuenteParts.push(base.anexoId);
      const sum = annexPrefixSum(ctx, base.anexoId, row);
      if (sum === null) {
        addIssue(ctx, { code: 'MISSING_ANNEX_MATCH', severity: 'INFO', rowId: row.id, anexoId: base.anexoId, message: `«${row.label}»: el anexo ${base.anexoId} no tiene filas clasificadas «${row.classification}» ni «${row.id}». Se computó como 0.`, action: actionFor('MISSING_ANNEX_MATCH') });
        note += `Sin filas en ${base.anexoId} para ${row.classification}/${row.id}. `;
      } else {
        note += `Importado de ${base.anexoId} (${row.classification}). `;
      }
      baseTotal = sum ?? new Decimal(0);
      baseHist = baseTotal;
      return { total: baseTotal, note, type, fuente: fuenteParts.join('|'), baseTotal, baseHist };
    }

    case 'PRORRATEO':
    case 'COEFICIENTE': {
      if (base?.type === 'ANEXO') {
        requireAnnex(ctx, base.anexoId);
        baseTotal = annexPrefixSum(ctx, base.anexoId, row) ?? ctx.annexTotals.get(base.anexoId) ?? new Decimal(0);
        baseHist = baseTotal;
        fuenteParts.push(`Anexo:${base.anexoId}`);
      } else if (base?.type === 'FILA') {
        const targets = resolveReference(ctx, base.classification);
        if (targets.length === 0) throw new RowError('MISSING_BASE', `La fila base «${base.classification}» (prorrateo de «${row.label}») no existe.`, base.classification);
        for (const t of targets) {
          baseTotal = baseTotal.plus(totalOf(ctx, t.id));
          baseHist = baseHist.plus(toDecimal(t.valorHistorico ?? 0, `valor histórico de «${t.label}»`));
        }
        fuenteParts.push(`Fila:${base.classification}`);
      } else {
        throw new RowError('MISSING_BASE', `La fila «${row.label}» es de prorrateo/coeficiente y no tiene base de cálculo.`);
      }
      if (forma === 'PRORRATEO') {
        if (baseHist.isZero()) {
          if (vh.isZero()) return { total: new Decimal(0), note: note + 'Base histórica 0 y valor histórico 0.', type, fuente: fuenteParts.join('|'), baseTotal, baseHist };
          throw new RowError('DIVISION_BY_ZERO', `Prorrateo de «${row.label}»: la base histórica es 0 y no puede distribuirse ${vh.toFixed(ctx.decimals)}.`);
        }
        return { total: roundTo(vh.div(baseHist).times(baseTotal), ctx.decimals), note: note + `Prorrateado (${vh.toFixed(ctx.decimals)} / ${baseHist.toFixed(ctx.decimals)}) × ${baseTotal.toFixed(ctx.decimals)}.`, type, fuente: fuenteParts.join('|'), baseTotal, baseHist };
      }
      let coef: Decimal;
      try {
        coef = toDecimal(row.coeficiente ?? 0, `coeficiente de «${row.label}»`);
      } catch (e) {
        throw new RowError('NON_NUMERIC_INPUT', `Fila «${row.label}»: ${e instanceof Error ? e.message : String(e)}`, row.id);
      }
      return { total: roundTo(coef.times(baseTotal), ctx.decimals), note: note + `Coeficiente ${coef.toFixed(6)} × ${baseTotal.toFixed(ctx.decimals)}.`, type, fuente: fuenteParts.join('|'), baseTotal, baseHist };
    }

    case 'FORMULA': {
      if (ctx.ficha.meta.settings?.allowFormulas === false && !ruleOverride) throw new RowError('FORMULAS_DISABLED', `Las fórmulas están deshabilitadas en esta ficha («${row.label}»).`);
      if (!formula || !String(formula).trim()) throw new RowError('INVALID_FORMULA', `La fila «${row.label}» es de fórmula pero no tiene fórmula.`);
      if (base?.type === 'ANEXO') {
        requireAnnex(ctx, base.anexoId);
        baseTotal = ctx.annexTotals.get(base.anexoId) ?? new Decimal(0);
      } else if (base?.type === 'FILA') {
        const targets = resolveReference(ctx, base.classification);
        if (targets.length === 0) throw new RowError('MISSING_BASE', `La fila base «${base.classification}» de «${row.label}» no existe.`, base.classification);
        for (const t of targets) baseTotal = baseTotal.plus(totalOf(ctx, t.id));
      }
      const symbols = annexSymbols(ctx, row, { ...baseSymbols(ctx), VH: vh, BASE_TOTAL: baseTotal, COEF: toDecimal(row.coeficiente ?? 0, 'coeficiente') });
      const children = ctx.childrenOf.get(row.id) ?? [];
      symbols.children = children.map((c) => totalOf(ctx, c.id));
      symbols.hijos = symbols.children;
      let result: FormulaValue;
      try {
        result = evaluate(ctx, String(formula), symbols);
      } catch (e) {
        throw toRowError(e, row);
      }
      if (!(result instanceof Decimal)) {
        throw new RowError('NON_NUMERIC_INPUT', `La fórmula de «${row.label}» produjo un valor no numérico (${typeof result === 'string' ? `texto «${result}»` : String(result)}).`, row.id);
      }
      try {
        return { total: roundTo(assertAmountInRange(result, `resultado de «${row.label}»`), ctx.decimals), note: note + `Evaluada: ${formula} = ${result.toFixed()}.`, type, fuente: fuenteParts.join('|'), baseTotal, baseHist };
      } catch (e) {
        throw toRowError(e, row);
      }
    }

    default:
      throw new RowError('FORMULA_ERROR', `Método de cálculo desconocido («${String(forma)}») en la fila «${row.label}».`);
  }
}

// ─── Grafo de dependencias ───────────────────────────────────────────────────

const REF_FUNCTIONS = new Set(['ref', 'vh', 'GET_FILA_DATO']);

/**
 * Dependencias (ids de fila) que una fórmula impone al valor que calcula:
 *  - kind 'total': ref()/GET_FILA_DATO()/children → el total depende de esos totales.
 *    Las llamadas vh('X') NO crean dependencia del total: dependen de una ENTRADA
 *    (el valor histórico), incluido vh('propia fila') en las fórmulas de prorrateo.
 *  - kind 'vh': vh()/children/ref() → el valor histórico depende de esos VH/totales.
 */
function formulaDependencies(ctx: EngineContext, formula: string, row: CostRow, kind: 'total' | 'vh'): string[] {
  const deps = new Set<string>();
  let node: MathNode;
  try {
    node = compileFormula(translate(formula, ctx), undefined, ctx.allowedFunctions);
  } catch {
    return []; // el error de fórmula se reporta al validar/calcular
  }
  node.traverse((n) => {
    if (n.type !== 'FunctionNode') return;
    const fn = n as unknown as { fn: MathNode; args: MathNode[] };
    if (fn.fn.type !== 'SymbolNode') return;
    const name = (fn.fn as unknown as { name: string }).name;
    const isVh = name === 'vh';
    const isTotalRef = name === 'ref' || name === 'GET_FILA_DATO';
    if ((kind === 'total' && isTotalRef) || (kind === 'vh' && (isVh || isTotalRef))) {
      if (fn.args[0]?.type === 'ConstantNode') {
        const arg = (fn.args[0] as unknown as { value: unknown }).value;
        for (const t of resolveReference(ctx, String(arg))) deps.add(t.id);
      }
    }
  });
  if (/\bchildren\b/.test(node.toString())) {
    for (const c of ctx.childrenOf.get(row.id) ?? []) deps.add(c.id);
  }
  return Array.from(deps);
}

function rowDependencies(ctx: EngineContext, row: CostRow): string[] {
  const deps = new Set<string>();
  const isParent = ctx.childrenOf.has(row.id);
  if (isParent && row.formaCalculo !== 'FIJO') depsAddChildren(deps, ctx, row);
  if (row.formaCalculo === 'FORMULA') {
    for (const d of formulaDependencies(ctx, row.formula || row.totalFormula || '', row, 'total')) deps.add(d);
  }
  if (row.vhFormula && row.formaCalculo !== 'FIJO' && !isParent) {
    for (const d of formulaDependencies(ctx, row.vhFormula, row, 'vh')) deps.add(d);
  }
  const base = row.baseCalculo;
  if (base?.type === 'FILA') for (const t of resolveReference(ctx, base.classification)) deps.add(t.id);
  return Array.from(deps);
}

function depsAddChildren(deps: Set<string>, ctx: EngineContext, row: CostRow): void {
  for (const c of ctx.childrenOf.get(row.id) ?? []) deps.add(c.id);
}

/** Tarjan: componentes fuertemente conexas en orden topológico inverso (dependencias primero). */
function stronglyConnectedComponents(ctx: EngineContext, deps: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  let counter = 0;

  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of deps.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const scc: string[] = [];
      let w = '';
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      result.push(scc);
    }
  };

  // Orden determinista: por índice de fila; dentro, por índice de fila objetivo.
  const orderedDeps = new Map<string, string[]>();
  for (const [k, v] of deps) orderedDeps.set(k, [...v].sort((a, b) => (ctx.rowIndex.get(a) ?? 0) - (ctx.rowIndex.get(b) ?? 0)));
  for (const row of ctx.rows) if (!index.has(row.id)) visit(row.id);
  return result;
}

// ─── Núcleo: cálculo ─────────────────────────────────────────────────────────

function applyOutcome(ctx: EngineContext, row: CostRow, outcome: RowOutcome, vh: Decimal, actor: string): void {
  const c = ctx.calculated.get(row.id)!;
  ctx.totals.set(row.id, outcome.total);
  ctx.vhs.set(row.id, vh);
  c.total = decimalToNumberCompat(outcome.total);
  c.exactTotal = outcome.total.toFixed(ctx.decimals);
  c.calculatedVH = decimalToNumberCompat(vh);
  c.baseTotal = decimalToNumberCompat(outcome.baseTotal);
  c.baseHist = decimalToNumberCompat(outcome.baseHist);
  c.fuente = outcome.fuente;
  c.error = null;
  c.nonConverged = false;
  c.audit.push({ ts: new Date().toISOString(), actor, type: outcome.type, rowId: row.id, now: outcome.total.toFixed(), note: outcome.note });
}

function markRowError(ctx: EngineContext, row: CostRow, err: RowError, actor: string): void {
  const c = ctx.calculated.get(row.id)!;
  c.error = { code: err.code, message: err.message, reference: err.reference };
  c.audit.push({ ts: new Date().toISOString(), actor, type: 'ERROR', rowId: row.id, now: c.exactTotal ?? '0', note: err.message });
  addIssue(ctx, {
    code: err.code, severity: err.code === 'MISSING_REF' && !ctx.strictReferences ? 'WARNING' : 'CRITICAL',
    message: err.message, rowId: row.id, reference: err.reference, formula: row.formula || row.totalFormula || undefined, action: actionFor(err.code),
  });
}

const decimalToNumberCompat = (d: Decimal): number => d.toNumber();

function evaluateRow(ctx: EngineContext, row: CostRow, actor: string): { totalDelta: Decimal; vhDelta: Decimal } {
  ctx.currentRowId = row.id;
  try {
    const vh = computeVH(ctx, row);
    ctx.vhs.set(row.id, vh); // el total de la fila ve su propio VH ya calculado
    ctx.calculated.get(row.id)!.calculatedVH = decimalToNumberCompat(vh);
    const outcome = computeRow(ctx, row, vh);
    const prevTotal = ctx.totals.get(row.id);
    const prevVh = ctx.vhs.get(row.id);
    const totalDelta = prevTotal ? outcome.total.minus(prevTotal).abs() : outcome.total;
    const vhDelta = prevVh ? vh.minus(prevVh).abs() : vh;
    applyOutcome(ctx, row, outcome, vh, actor);
    return { totalDelta, vhDelta };
  } catch (e) {
    const err = e instanceof RowError ? e : toRowError(e, row);
    markRowError(ctx, row, err, actor);
    return { totalDelta: new Decimal(0), vhDelta: new Decimal(0) };
  } finally {
    ctx.currentRowId = null;
  }
}

function solve(ctx: EngineContext, actor: string): { converged: boolean; iterations: number; nonConverged: string[] } {
  const deps = new Map<string, string[]>();
  for (const row of ctx.rows) deps.set(row.id, rowDependencies(ctx, row));
  const sccs = stronglyConnectedComponents(ctx, deps);
  let converged = true;
  let iterations = 0;
  const nonConverged: string[] = [];

  for (const scc of sccs) {
    const cyclic = scc.length > 1 || (deps.get(scc[0]) ?? []).includes(scc[0]);
    if (!cyclic) {
      evaluateRow(ctx, ctx.calculated.get(scc[0])!, actor);
      continue;
    }
    const members = scc.map((id) => ctx.calculated.get(id)!).sort((a, b) => (ctx.rowIndex.get(a.id) ?? 0) - (ctx.rowIndex.get(b.id) ?? 0));
    // Estado inicial: VH de entrada y total 0 (punto de partida determinista).
    for (const m of members) {
      try {
        ctx.vhs.set(m.id, roundTo(toDecimal(m.valorHistorico ?? 0, 'valor histórico'), ctx.decimals));
      } catch {
        ctx.vhs.set(m.id, new Decimal(0));
      }
      ctx.totals.set(m.id, new Decimal(0));
    }
    let stable = false;
    let lastIteration = 0;
    let erroredAfterFirstPass = false;
    for (let it = 1; it <= ctx.maxIter; it += 1) {
      lastIteration = it;
      let maxDelta = new Decimal(0);
      for (const m of members) {
        const { totalDelta, vhDelta } = evaluateRow(ctx, m, actor);
        maxDelta = Decimal.max(maxDelta, totalDelta, vhDelta);
        if (m.error) break;
      }
      if (members.some((m) => m.error)) {
        // Si el bucle calculó al menos una vez y luego «explota» (desbordamiento,
        // división por cero por valores crecientes), es DIVERGENCIA, no error de datos.
        erroredAfterFirstPass = it > 1;
        break;
      }
      // Los importes se redondean por fila a `decimals`: la estabilidad es exacta (delta 0).
      if (maxDelta.isZero()) {
        stable = true;
        break;
      }
    }
    iterations = Math.max(iterations, lastIteration);
    if (!stable && (erroredAfterFirstPass || !members.some((m) => m.error))) {
      converged = false;
      if (erroredAfterFirstPass) {
        // El «error» (desbordamiento por divergencia) se reclasifica: la causa es la
        // falta de convergencia, no un dato inválido.
        for (const m of members) {
          if (m.error && m.error.code !== 'NON_CONVERGENCE') {
            const idx = ctx.issues.findIndex((i) => i.severity === 'CRITICAL' && i.rowId === m.id && i.code !== 'NON_CONVERGENCE');
            if (idx >= 0) ctx.issues.splice(idx, 1);
          }
        }
      }
      for (const m of members) {
        nonConverged.push(m.id);
        m.nonConverged = true;
        m.error = { code: 'NON_CONVERGENCE', message: `La fila «${m.label}» forma parte de un bucle que no convergió tras ${ctx.maxIter} iteraciones El valor mostrado NO es un resultado contable válido.` };
        addIssue(ctx, {
          code: 'NON_CONVERGENCE', severity: 'CRITICAL', rowId: m.id, reference: members.map((x) => x.id).join(', '),
          message: `Bucle no convergente: ${members.map((x) => `«${x.label}»`).join(' ↔ ')}. No se alcanzó estabilidad en ${ctx.maxIter} iteraciones.`,
          action: actionFor('NON_CONVERGENCE'),
        });
      }
    }
  }
  return { converged, iterations, nonConverged };
}

// ─── Resumen por roles ───────────────────────────────────────────────────────

function roleOf(ctx: EngineContext, row: CostRow): RowRole {
  const fromMethodology = ctx.methodology.rowRoles[row.id];
  if (fromMethodology) return fromMethodology;
  const t = row.type;
  if (t === 'COST' || t === 'MARGIN' || t === 'TAX' || t === 'TOTAL' || t === 'INFO') return t;
  return 'COST';
}

function summarize(ctx: EngineContext): CalculationResult['summary'] & { exact: CalculationResult['summaryExact']; computable: boolean } {
  const sums = { COST: new Decimal(0), MARGIN: new Decimal(0), TAX: new Decimal(0) };
  let computable = true;
  for (const row of ctx.rows) {
    if (ctx.childrenOf.has(row.id)) continue; // solo filas hoja
    const role = roleOf(ctx, row);
    if (role !== 'COST' && role !== 'MARGIN' && role !== 'TAX') continue;
    const c = ctx.calculated.get(row.id)!;
    if (c.error) {
      computable = false;
      continue;
    }
    sums[role] = sums[role].plus(ctx.totals.get(row.id) ?? new Decimal(0));
  }
  const grand = sums.COST.plus(sums.MARGIN).plus(sums.TAX);
  const exact = {
    totalCost: roundTo(sums.COST, ctx.decimals).toFixed(),
    totalMargin: roundTo(sums.MARGIN, ctx.decimals).toFixed(),
    totalTax: roundTo(sums.TAX, ctx.decimals).toFixed(),
    grandTotal: roundTo(grand, ctx.decimals).toFixed(),
  };
  const n = (d: Decimal): number => (computable ? d.toNumber() : NaN);
  return {
    totalCost: n(roundTo(sums.COST, ctx.decimals)),
    totalMargin: n(roundTo(sums.MARGIN, ctx.decimals)),
    totalTax: n(roundTo(sums.TAX, ctx.decimals)),
    grandTotal: n(roundTo(grand, ctx.decimals)),
    exact,
    computable,
  };
}

// ─── Validación estructural ──────────────────────────────────────────────────

function structuralValidation(ctx: EngineContext): void {
  const { ficha } = ctx;
  const ids = new Map<string, number>();
  ficha.rows.forEach((r) => ids.set(r.id, (ids.get(r.id) ?? 0) + 1));
  for (const [id, count] of ids) {
    if (count > 1) {
      addIssue(ctx, { code: 'DUPLICATE_ID', severity: 'CRITICAL', rowId: id, message: `Identificador de fila duplicado: «${id}» (${count} filas). Las referencias a él son ambiguas.`, action: actionFor('DUPLICATE_ID') });
    }
  }
  const classes = new Map<string, number>();
  ficha.rows.forEach((r) => classes.set(r.classification, (classes.get(r.classification) ?? 0) + 1));
  for (const [cls, count] of classes) {
    if (count > 1) addIssue(ctx, { code: 'AMBIGUOUS_REF', severity: 'INFO', reference: cls, message: `La numeración «${cls}» se repite en ${count} filas; ref('${cls}') sumará todas.` });
  }
  for (const row of ficha.rows) {
    const idIssue = getFormulaReferenceIssue(row.id);
    if (idIssue) addIssue(ctx, { code: 'RESERVED_NAME', severity: 'WARNING', rowId: row.id, message: `ID reservado: ${idIssue}`, action: 'Use un identificador distinto para la fila.' });
    const classIssue = getFormulaReferenceIssue(row.classification);
    if (classIssue && row.classification !== row.id) addIssue(ctx, { code: 'RESERVED_NAME', severity: 'WARNING', rowId: row.id, message: `Numeración reservada: ${classIssue}` });

    if (row.formaCalculo === 'FORMULA') {
      const formula = row.formula || row.totalFormula || '';
      if (!formula.trim()) {
        addIssue(ctx, { code: 'INVALID_FORMULA', severity: 'CRITICAL', rowId: row.id, formula, message: `La fila «${rowLabel(ctx, row)}» es de fórmula pero no tiene fórmula.`, action: actionFor('INVALID_FORMULA') });
      } else {
        try {
          const node = compileFormula(translate(formula, ctx), undefined, ctx.allowedFunctions);
          if (node.toString().trim() === '0') addIssue(ctx, { code: 'TRIVIAL_FORMULA', severity: 'WARNING', rowId: row.id, formula, message: `Fórmula trivial (0) en «${rowLabel(ctx, row)}».` });
        } catch (e) {
          addIssue(ctx, { code: 'INVALID_FORMULA', severity: 'CRITICAL', rowId: row.id, formula, message: `Fórmula inválida en «${rowLabel(ctx, row)}»: ${e instanceof Error ? e.message : String(e)}`, action: actionFor('INVALID_FORMULA') });
        }
      }
      if (ficha.meta.settings?.allowFormulas === false) {
        addIssue(ctx, { code: 'FORMULAS_DISABLED', severity: 'CRITICAL', rowId: row.id, message: `Las fórmulas están deshabilitadas («${rowLabel(ctx, row)}»).`, action: actionFor('FORMULAS_DISABLED') });
      }
    }

    const base = row.baseCalculo;
    if (base?.type === 'FILA' && resolveReference(ctx, base.classification).length === 0) {
      addIssue(ctx, { code: 'MISSING_REF', severity: 'CRITICAL', rowId: row.id, reference: base.classification, message: `Referencia inexistente: la base de cálculo «${base.classification}» de «${rowLabel(ctx, row)}» no es una fila de esta ficha.`, action: actionFor('MISSING_REF') });
    }
    if (base?.type === 'ANEXO' && !ctx.annexSumMap.has(base.anexoId)) {
      addIssue(ctx, { code: 'MISSING_ANNEX', severity: 'CRITICAL', rowId: row.id, anexoId: base.anexoId, message: `Anexo inexistente: «${base.anexoId}» (base de «${rowLabel(ctx, row)}»).`, action: actionFor('MISSING_ANNEX') });
    }
    if ((row.formaCalculo === 'PRORRATEO' || row.formaCalculo === 'COEFICIENTE') && !base) {
      addIssue(ctx, { code: 'MISSING_BASE', severity: 'CRITICAL', rowId: row.id, message: `«${rowLabel(ctx, row)}» es de prorrateo/coeficiente y no tiene base de cálculo.`, action: actionFor('MISSING_BASE') });
    }
  }

  // Autorreferencia y jerarquía.
  const deps = new Map<string, string[]>();
  for (const row of ficha.rows) deps.set(row.id, rowDependencies(ctx, row));
  for (const row of ficha.rows) {
    const d = deps.get(row.id) ?? [];
    if (d.includes(row.id)) {
      addIssue(ctx, { code: 'CYCLE', severity: 'CRITICAL', rowId: row.id, reference: row.id, message: `Referencia circular: «${rowLabel(ctx, row)}» se referencia a sí misma.`, action: actionFor('CYCLE') });
    }
    const ancestors = new Set<string>();
    let p = row.parentId ?? null;
    while (p) {
      ancestors.add(p);
      p = ctx.calculated.get(p)?.parentId ?? null;
    }
    for (const dep of d) {
      if (ancestors.has(dep)) {
        addIssue(ctx, { code: 'HIERARCHY', severity: 'WARNING', rowId: row.id, reference: dep, message: `Jerarquía: «${rowLabel(ctx, row)}» depende de su fila superior «${ctx.calculated.get(dep)?.label ?? dep}». Verifique que no esté incluida en la sumatoria del padre para evitar duplicidad.` });
      }
    }
  }
}

/** Reglas estructurales de la metodología aplicada (Anexo I de la Res. 148/2023). */
function methodologyStructureChecks(ctx: EngineContext): void {
  const v = (id: string): Decimal | null => {
    const c = ctx.calculated.get(id);
    return c && !c.error ? ctx.totals.get(id) ?? null : null;
  };
  const rules: Array<{ key: string; total: string; parts: string[] }> = [
    { key: 'F05_COSTO_TOTAL', total: '5', parts: ['1', '2', '3', '4'] },
    { key: 'F11_TOTAL_GASTOS', total: '11', parts: ['6', '7', '8', '9', '10'] },
    { key: 'F12_TOTAL_COSTOS_GASTOS', total: '12.1', parts: ['5', '11'] },
    { key: 'F14_PRECIO', total: '14.1', parts: ['13.2', '13.3'] },
  ];
  for (const rule of rules) {
    const def = ctx.methodology.rules.find((r) => r.key === rule.key);
    if (!def) continue;
    const total = v(rule.total);
    const partValues: Array<Decimal | null> = rule.parts.map((id) => v(id));
    if (total === null || partValues.some((p): p is null => p === null)) continue; // estructura no presente o no calculable
    const expected = partValues.reduce<Decimal>((acc, p) => acc.plus(p as Decimal), new Decimal(0));
    if (!withinTolerance(total, expected, ctx.decimals)) {
      addIssue(ctx, {
        code: 'STRUCTURE_RULE', severity: 'WARNING', rowId: rule.total,
        message: `No conforme a la metodología ${ctx.methodology.code} v${ctx.methodology.version}: ${def.label}. Valor ${total.toFixed(ctx.decimals)}, esperado ${expected.toFixed(ctx.decimals)}.`,
        action: actionFor('STRUCTURE_RULE'),
      });
    }
  }
}

// ─── Estado y certificación ──────────────────────────────────────────────────

function deriveStatus(issues: CalculationIssue[], nonConverged: string[]): CalculationStatus {
  // Un error bloqueante ajeno a la convergencia (p. ej. autorreferencia) domina.
  if (issues.some((i) => i.severity === 'CRITICAL' && i.code !== 'NON_CONVERGENCE')) return 'INVALID';
  if (nonConverged.length > 0) return 'NON_CONVERGED';
  return issues.some((i) => i.severity === 'WARNING') ? 'VALID_WITH_WARNINGS' : 'VALID';
}

function certificationFor(ctx: EngineContext, status: CalculationStatus): CalculationResult['certification'] {
  const mv = methodologyValidationStatus(ctx.methodology);
  const reasons: string[] = [];
  if (status === 'INVALID') reasons.push('La ficha contiene errores bloqueantes.');
  if (status === 'NON_CONVERGED') reasons.push('El cálculo no convergió.');
  if (status === 'VALID_WITH_WARNINGS') reasons.push('La ficha contiene advertencias que deben revisarse.');
  if (mv.status !== 'verified') reasons.push(`Metodología con tasas pendientes de validación normativa: ${mv.pending.join(', ')}.`);
  return {
    certifiable: status === 'VALID',
    normativelyVerified: status === 'VALID' && mv.status === 'verified',
    methodology: { code: ctx.methodology.code, version: ctx.methodology.version, validationStatus: mv.status },
    reasons,
  };
}

function hashResult(ctx: EngineContext, summaryExact: CalculationResult['summaryExact']): string {
  let h = 0x811c9dc5;
  const feed = (s: string): void => {
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  for (const row of [...ctx.rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const c = ctx.calculated.get(row.id)!;
    feed(`${row.id}:${c.error ? 'ERR' : c.exactTotal ?? ''}:${c.nonConverged ? 'NC' : ''}|`);
  }
  feed(JSON.stringify(summaryExact));
  return h.toString(16).padStart(8, '0');
}

// ─── API pública ─────────────────────────────────────────────────────────────

export interface CalculateOptions { actor?: string; maxIter?: number; }

export function calculateFicha(ficha: FichaJSON, options: CalculateOptions = {}): CalculationResult {
  const started = Date.now();
  const actor = options.actor ?? 'system';
  const decimals = resolveDecimals(ficha);
  const ctx = buildContext(ficha, decimals, resolveMaxIter(ficha, options.maxIter));

  ctx.rows.forEach((row) => {
    ctx.calculated.set(row.id, { ...row, total: 0, calculatedVH: 0, audit: [], error: null, nonConverged: false });
    ctx.vhs.set(row.id, new Decimal(0));
    ctx.totals.set(row.id, new Decimal(0));
  });

  structuralValidation(ctx);
  const { converged, iterations, nonConverged } = solve(ctx, actor);

  // Comprobaciones semánticas posteriores: padre = suma de hijos cuando el padre usa children.
  for (const row of [...ctx.rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const c = ctx.calculated.get(row.id)!;
    if (c.error || !ctx.childrenOf.has(row.id)) continue;
    const usesChildren = /\b(children|hijos)\b/i.test(translate(c.formula || c.totalFormula || '', ctx)) || (!c.formula && !c.totalFormula && c.formaCalculo !== 'FIJO');
    if (!usesChildren) continue;
    const children = ctx.childrenOf.get(row.id)!;
    if (children.some((ch) => ctx.calculated.get(ch.id)?.error)) continue;
    const childrenSum = children.reduce((acc, ch) => acc.plus(ctx.totals.get(ch.id) ?? new Decimal(0)), new Decimal(0));
    const total = ctx.totals.get(row.id) ?? new Decimal(0);
    if (!withinTolerance(total, childrenSum, ctx.decimals)) {
      addIssue(ctx, {
        code: 'SEMANTIC_DISCREPANCY', severity: 'CRITICAL', rowId: row.id,
        message: `Error contable: el total de «${rowLabel(ctx, row)}» (${total.toFixed(ctx.decimals)}) no cuadra con la suma de sus componentes (${childrenSum.toFixed(ctx.decimals)}).`,
        action: actionFor('SEMANTIC_DISCREPANCY'),
      });
    }
  }
  methodologyStructureChecks(ctx);

  const summary = summarize(ctx);
  const issues = ctx.issues;
  const status = deriveStatus(issues, nonConverged);
  const certification = certificationFor(ctx, status);
  const rows = ctx.rows.map((r) => ctx.calculated.get(r.id)!);
  const maxAudit = ficha.meta.settings?.maxAuditEntries ?? 100;
  if (Number.isFinite(maxAudit) && maxAudit > 0) {
    for (const r of rows) if (r.audit.length > maxAudit) r.audit = r.audit.slice(-maxAudit);
  }
  const deepValidationErrors: ValidationError[] = issues.map((i) => ({ rowId: i.rowId ?? '', message: i.message, type: i.severity, code: i.code }));

  return {
    fichaId: ficha.meta.id,
    fichaName: ficha.meta.name,
    metadata: { header: ficha.meta },
    rows,
    anexos: ficha.anexos,
    audits: rows.flatMap((r) => r.audit),
    summary: { totalCost: summary.totalCost, totalMargin: summary.totalMargin, totalTax: summary.totalTax, grandTotal: summary.grandTotal },
    summaryExact: summary.exact,
    validationErrors: deepValidationErrors.map((e) => `${e.type}: ${e.message}`),
    deepValidationErrors,
    elapsedMs: Date.now() - started,
    status,
    issues,
    converged,
    iterations,
    nonConvergedRows: nonConverged,
    engineVersion: ENGINE_VERSION,
    certification,
    resultHash: hashResult(ctx, summary.exact),
  };
}

export function validateFicha(ficha: FichaJSON): { valid: boolean; errors: string[]; validationErrors: ValidationError[] } {
  const ctx = buildContext(ficha, resolveDecimals(ficha), resolveMaxIter(ficha));
  ctx.rows.forEach((row) => ctx.calculated.set(row.id, { ...row, total: 0, calculatedVH: 0, audit: [] }));
  structuralValidation(ctx);
  const validationErrors = ctx.issues.map((i) => ({ rowId: i.rowId ?? '', message: i.message, type: i.severity, code: i.code }));
  const blocking = validationErrors.filter((e) => e.type === 'CRITICAL');
  return { valid: blocking.length === 0, errors: blocking.map((e) => e.message), validationErrors };
}

