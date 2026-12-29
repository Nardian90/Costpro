/**
 * formula/evaluator.ts — Lenguaje de fórmulas RESTRINGIDO de Fichas de Costo (MISIÓN 001, §6).
 *
 * Diseño:
 *  • mathjs se usa EXCLUSIVAMENTE como parser sintáctico (instancia configurada en modo
 *    BigNumber para que los literales numéricos no pierdan precisión). NUNCA se ejecuta
 *    `node.evaluate` de mathjs: esto elimina de raíz `evaluate`, `import`, `range`,
 *    `simplify`, `createUnit`, asignaciones, acceso a propiedades, funciones anónimas…
 *  • El árbol sintáctico se valida contra una LISTA BLANTA explícita de tipos de nodo,
 *    operadores, funciones matemáticas y símbolos. Todo lo que no está en la lista se
 *    rechaza con un error identificable (nunca se sustituye por 0).
 *  • La evaluación la hace un intérprete propio con aritmética Decimal; los errores
 *    matemáticos (división entre cero, símbolo indefinido, resultado no finito, etc.)
 *    se lanzan como `FormulaError` con código estable.
 *  • Límites de complejidad: longitud, número de nodos y profundidad del árbol.
 */
import { create, all, type MathNode } from 'mathjs';
import Decimal from 'decimal.js';
import { DECIMAL_POLICY, assertAmountInRange, toDecimal } from '../money';

export type FormulaErrorCode =
  | 'EMPTY_FORMULA'
  | 'PARSE_ERROR'
  | 'TOO_LONG'
  | 'TOO_COMPLEX'
  | 'NOT_ALLOWED_NODE'
  | 'NOT_ALLOWED_OPERATOR'
  | 'NOT_ALLOWED_FUNCTION'
  | 'NOT_ALLOWED_SYMBOL'
  | 'UNDEFINED_SYMBOL'
  | 'UNDEFINED_FUNCTION'
  | 'MISSING_REF'
  | 'DIVISION_BY_ZERO'
  | 'NON_NUMERIC_RESULT'
  | 'NON_NUMERIC_INPUT'
  | 'AMOUNT_OUT_OF_RANGE'
  | 'ARGUMENT_COUNT'
  | 'ARGUMENT_TYPE';

export class FormulaError extends Error {
  readonly name = 'FormulaError';
  constructor(
    public readonly code: FormulaErrorCode,
    message: string,
    public readonly reference?: string,
  ) {
    super(message);
  }
}

export type FormulaValue = Decimal | boolean | string | Decimal[];

/** Función del dominio: recibe argumentos ya evaluados y devuelve un valor del lenguaje. */
export type DomainFunction = (args: FormulaValue[]) => FormulaValue | number | null | undefined;

export interface EvalContext {
  /** Símbolos admitidos con su valor (VH, COEF, quantity, AnexoI…). */
  symbols?: Record<string, FormulaValue | Decimal[]>;
  /** Funciones del dominio (ref, vh, sum, pct, REDONDEO, header…). */
  functions?: Record<string, DomainFunction>;
  /**
   * Tratamiento de 0/0: por defecto es un error (DIVISION_BY_ZERO). Si se
   * suministra este callback, el dominio decide: se invoca y la división vale 0.
   * Lo usa el motor para el prorrateo con numerador 0 (se registra una
   * advertencia explícita en lugar de ocultar el caso).
   */
  onZeroOverZero?: (what: string) => void;
}

export interface FormulaLimits {
  maxLength: number;
  maxNodes: number;
  maxDepth: number;
  maxExponent: number;
}

export const DEFAULT_FORMULA_LIMITS: FormulaLimits = {
  maxLength: 2000,
  maxNodes: 500,
  maxDepth: 32,
  maxExponent: 1000,
};

/** Parser en modo BigNumber: los literales conservan todos sus dígitos. */
const mathParser = create(all, { number: 'BigNumber', precision: 64 });

const ALLOWED_BINARY_OPS = new Set(['+', '-', '*', '/', '^', '%']);
const ALLOWED_COMPARE_OPS = new Set(['==', '!=', '<', '>', '<=', '>=']);
const ALLOWED_LOGICAL_OPS = new Set(['and', 'or', 'xor']);
const ALLOWED_UNARY_OPS = new Set(['-', '+', 'not']);

/** Funciones matemáticas puras admitidas (deterministas, sin estado). */
export const ALLOWED_MATH_FUNCTIONS: ReadonlySet<string> = new Set([
  'abs', 'ceil', 'floor', 'round', 'sqrt', 'cbrt', 'pow', 'exp', 'log', 'log10', 'log2',
  'max', 'min', 'sign', 'trunc',
]);

/** Convierte el valor de un ConstantNode a Decimal sin pasar por `number`. */
function literalToDecimal(value: unknown): Decimal {
  if (typeof value === 'number') return new Decimal(String(value));
  // BigNumber de mathjs (clon de decimal.js): usar su representación exacta.
  if (value && typeof value === 'object' && typeof (value as { toString: () => string }).toString === 'function') {
    return new Decimal((value as { toString: () => string }).toString());
  }
  return new Decimal(String(value));
}

function isDecimalArray(v: unknown): v is Decimal[] {
  return Array.isArray(v) && v.every((x) => x instanceof Decimal);
}
void isDecimalArray;

/**
 * Funciones mathjs que el lenguaje rechaza de forma explícita cuando no se
 * suministra una lista blanca de funciones del dominio (p. ej. calculadora
 * genérica): evaluación anidada, importación, generación de rangos/matrices,
 * closures, fechas, unidades y acceso dinámico. Nunca son funciones del dominio.
 */
const DENIED_MATHJS_FUNCTIONS: ReadonlySet<string> = new Set([
  'import', 'evaluate', 'parse', 'compile', 'simplify', 'derivative', 'createUnit', 'typed',
  'range', 'map', 'filter', 'forEach', 'reduce', 'recursive', 'random', 'randomInt', 'pickRandom',
  'print', 'format', 'matrix', 'sparse', 'complex', 'unit', 'date', 'dateTime', 'number',
  'bignumber', 'fraction', 'index', 'subset', 'concat', 'resize', 'reshape', 'ones', 'zeros',
  'identity', 'det', 'inv', 'eigs', 'lu', 'qr', 'lusolve', 'usolve', 'lsolve', 'svd',
  'variance', 'std', 'median', 'mode', 'hypot', 'hasOwnProperty', 'get', 'set', 'size', 'count',
  'clone', 'deepEqual', 'equal', 'compare', 'compareNatural', 'equalText', 'to', 'toNumeric',
  'toTex', 'combinations', 'combinationsWithRep', 'gamma', 'factorial', 'multinomial', 'permute',
  'nthRoot', 'arg', 're', 'im', 'conj', 'partitionSelect', 'flatten', 'transpose', 'squeeze',
]);

/**
 * Parsea y valida una expresión. Lanza FormulaError con código estable.
 * Si se indica `allowedFunctionNames` (funciones del dominio registradas), la lista
 * blanca es estricta: solo esas funciones y las matemáticas puras admitidas.
 */
export function compileFormula(
  source: string,
  limits: FormulaLimits = DEFAULT_FORMULA_LIMITS,
  allowedFunctionNames?: ReadonlySet<string>,
): MathNode {
  const raw = typeof source === 'string' ? source.trim() : '';
  if (raw === '' || raw === '=') {
    throw new FormulaError('EMPTY_FORMULA', 'La fórmula está vacía.');
  }
  if (raw.length > limits.maxLength) {
    throw new FormulaError('TOO_LONG', `Fórmula demasiado larga (${raw.length} > ${limits.maxLength} caracteres).`);
  }
  const expr = raw.startsWith('=') ? raw.slice(1).trim() : raw;
  if (expr === '') {
    throw new FormulaError('EMPTY_FORMULA', 'La fórmula está vacía.');
  }

  let node: MathNode;
  try {
    node = mathParser.parse(expr);
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new FormulaError('PARSE_ERROR', `No se pudo interpretar la fórmula «${expr.slice(0, 80)}»: ${detail}`);
  }

  validateNode(node, 0, limits, allowedFunctionNames);
  return node;
}

function validateNode(
  node: MathNode,
  depth: number,
  limits: FormulaLimits,
  allowedFunctionNames?: ReadonlySet<string>,
): number {
  let count = 1;
  if (depth > limits.maxDepth) {
    throw new FormulaError('TOO_COMPLEX', `Fórmula demasiado anidada (profundidad > ${limits.maxDepth}).`);
  }

  switch (node.type) {
    case 'ConstantNode':
      return count;
    case 'SymbolNode': {
      // El nombre se comprueba en evaluación contra ctx.symbols; aquí solo se
      // rechazan identificadores que intenten sortear la lista blanca.
      const name = (node as unknown as { name: string }).name;
      if (/__proto__|constructor|prototype/i.test(name)) {
        throw new FormulaError('NOT_ALLOWED_SYMBOL', `Identificador no permitido: ${name}`);
      }
      return count;
    }
    case 'ParenthesisNode':
      return count + validateNode((node as unknown as { content: MathNode }).content, depth + 1, limits);
    case 'ConditionalNode': {
      const c = node as unknown as { condition: MathNode; trueExpr: MathNode; falseExpr: MathNode };
      return count
        + validateNode(c.condition, depth + 1, limits)
        + validateNode(c.trueExpr, depth + 1, limits)
        + validateNode(c.falseExpr, depth + 1, limits);
    }
    case 'OperatorNode': {
      const op = node as unknown as { op: string; args: MathNode[] };
      const ok =
        ALLOWED_BINARY_OPS.has(op.op) || ALLOWED_COMPARE_OPS.has(op.op) ||
        ALLOWED_LOGICAL_OPS.has(op.op) || ALLOWED_UNARY_OPS.has(op.op);
      if (!ok) throw new FormulaError('NOT_ALLOWED_OPERATOR', `Operador no permitido: ${op.op}`);
      for (const a of op.args) count += validateNode(a, depth + 1, limits);
      return count;
    }
    case 'FunctionNode': {
      const fn = node as unknown as { fn: MathNode; args: MathNode[] };
      if (fn.fn.type !== 'SymbolNode') {
        throw new FormulaError('NOT_ALLOWED_FUNCTION', 'Solo se admiten llamadas a funciones por nombre (sin acceso a propiedades).');
      }
      const name = (fn.fn as unknown as { name: string }).name;
      const allowed =
        ALLOWED_MATH_FUNCTIONS.has(name) ||
        (allowedFunctionNames ? allowedFunctionNames.has(name) : !DENIED_MATHJS_FUNCTIONS.has(name));
      if (!allowed) {
        throw new FormulaError('NOT_ALLOWED_FUNCTION', `Función no permitida en fórmulas de costo: ${name}()`, name);
      }
      for (const a of fn.args) count += validateNode(a, depth + 1, limits, allowedFunctionNames);
      return count;
    }
    default:
      throw new FormulaError(
        'NOT_ALLOWED_NODE',
        `Construcción no permitida en fórmulas de costo (${node.type}). Use operadores aritméticos, comparaciones y las funciones del catálogo.`,
      );
  }
}

export function validateFormula(source: string, limits?: FormulaLimits): void {
  const node = compileFormula(source, limits);
  let nodes = 0;
  node.traverse(() => { nodes += 1; });
  if (nodes > (limits?.maxNodes ?? DEFAULT_FORMULA_LIMITS.maxNodes)) {
    throw new FormulaError('TOO_COMPLEX', `Fórmula demasiado compleja (${nodes} nodos).`);
  }
}

function asDecimal(v: FormulaValue, what: string): Decimal {
  if (v instanceof Decimal) return v;
  throw new FormulaError('ARGUMENT_TYPE', `${what} debe ser numérico; se recibió ${typeof v === 'string' ? `texto «${v}»` : String(v)}.`);
}

function checkResult(d: Decimal, what: string): Decimal {
  if (!d.isFinite()) {
    throw new FormulaError('NON_NUMERIC_RESULT', `${what} produjo un valor no finito (${d.isNaN() ? 'NaN' : 'Infinito'}).`);
  }
  assertAmountInRange(d, what);
  return d;
}

/** Evalúa un árbol ya validado. */
export function evaluateFormula(node: MathNode, ctx: EvalContext): FormulaValue {
  switch (node.type) {
    case 'ConstantNode': {
      const v = (node as unknown as { value: unknown }).value;
      if (typeof v === 'string') return v;
      if (typeof v === 'boolean') return v;
      if (v === null || v === undefined) throw new FormulaError('ARGUMENT_TYPE', 'Literal nulo no permitido.');
      return literalToDecimal(v);
    }
    case 'SymbolNode': {
      const name = (node as unknown as { name: string }).name;
      const symbols = ctx.symbols ?? {};
      if (!Object.prototype.hasOwnProperty.call(symbols, name)) {
        throw new FormulaError('UNDEFINED_SYMBOL', `Variable desconocida: ${name}`, name);
      }
      const val = symbols[name];
      // Las listas (children/hijos) solo son válidas como argumento de funciones del
      // dominio (sum(children)); asDecimal() rechaza usarlas en operaciones.
      return val as FormulaValue;
    }
    case 'ParenthesisNode':
      return evaluateFormula((node as unknown as { content: MathNode }).content, ctx);
    case 'ConditionalNode': {
      const c = node as unknown as { condition: MathNode; trueExpr: MathNode; falseExpr: MathNode };
      const cond = evaluateFormula(c.condition, ctx);
      if (typeof cond !== 'boolean') {
        throw new FormulaError('ARGUMENT_TYPE', 'La condición de «? :» debe ser verdadera o falsa.');
      }
      return cond ? evaluateFormula(c.trueExpr, ctx) : evaluateFormula(c.falseExpr, ctx);
    }
    case 'OperatorNode':
      return evaluateOperator(node as unknown as { op: string; args: MathNode[]; implicit?: boolean }, ctx);
    case 'FunctionNode': {
      const fn = node as unknown as { fn: MathNode; args: MathNode[] };
      const name = (fn.fn as unknown as { name: string }).name;
      const args = fn.args.map((a) => evaluateFormula(a, ctx));
      const domain = ctx.functions?.[name];
      if (typeof domain === 'function') {
        const out = domain(args);
        if (out === null || out === undefined) {
          throw new FormulaError('ARGUMENT_TYPE', `La función ${name}() no devolvió un valor.`);
        }
        if (typeof out === 'number') return toDecimal(out, `${name}()`);
        return out;
      }
      return evaluateMathFunction(name, args);
    }
    default:
      // validateNode ya lo impide; se mantiene por seguridad (fail-closed).
      throw new FormulaError('NOT_ALLOWED_NODE', `Construcción no permitida (${node.type}).`);
  }
}

function evaluateOperator(op: { op: string; args: MathNode[]; implicit?: boolean }, ctx: EvalContext): FormulaValue {
  const { op: symbol, args } = op;

  // Unarios
  if (args.length === 1) {
    if (symbol === 'not') {
      const v = evaluateFormula(args[0], ctx);
      if (typeof v !== 'boolean') throw new FormulaError('ARGUMENT_TYPE', '«not» requiere verdadero/falso.');
      return !v;
    }
    const v = asDecimal(evaluateFormula(args[0], ctx), `operando de «${symbol}»`);
    return symbol === '-' ? checkResult(v.neg(), '-x') : v;
  }

  const left = evaluateFormula(args[0], ctx);

  // Lógicos
  if (ALLOWED_LOGICAL_OPS.has(symbol)) {
    const right = evaluateFormula(args[1], ctx);
    if (typeof left !== 'boolean' || typeof right !== 'boolean') {
      throw new FormulaError('ARGUMENT_TYPE', `«${symbol}» requiere comparaciones verdaderas/falsas a ambos lados.`);
    }
    if (symbol === 'and') return left && right;
    if (symbol === 'or') return left || right;
    return left !== right;
  }

  // Comparaciones
  if (ALLOWED_COMPARE_OPS.has(symbol)) {
    const right = evaluateFormula(args[1], ctx);
    if (typeof left === 'string' || typeof right === 'string') {
      if (typeof left !== 'string' || typeof right !== 'string') {
        throw new FormulaError('ARGUMENT_TYPE', `«${symbol}» no puede comparar texto con números.`);
      }
      if (symbol === '==') return left === right;
      if (symbol === '!=') return left !== right;
      throw new FormulaError('ARGUMENT_TYPE', `«${symbol}» no admite texto.`);
    }
    const a = asDecimal(left, `lado izquierdo de «${symbol}»`);
    const b = asDecimal(right, `lado derecho de «${symbol}»`);
    switch (symbol) {
      case '==': return a.eq(b);
      case '!=': return !a.eq(b);
      case '<': return a.lt(b);
      case '>': return a.gt(b);
      case '<=': return a.lte(b);
      case '>=': return a.gte(b);
    }
  }

  // Aritmética binaria
  const a = asDecimal(left, `lado izquierdo de «${symbol}»`);
  const b = asDecimal(evaluateFormula(args[1], ctx), `lado derecho de «${symbol}»`);
  switch (symbol) {
    case '+': return checkResult(a.plus(b), 'a + b');
    case '-': return checkResult(a.minus(b), 'a - b');
    case '*': return checkResult(a.times(b), 'a * b');
    case '/':
      if (b.isZero()) {
        if (a.isZero() && ctx.onZeroOverZero) {
          ctx.onZeroOverZero('a / b');
          return new Decimal(0);
        }
        throw new FormulaError('DIVISION_BY_ZERO', 'División entre cero: el denominador es 0 (revise la cantidad o la fila de referencia).');
      }
      return checkResult(a.div(b), 'a / b');
    case '%':
      if (b.isZero()) {
        throw new FormulaError('DIVISION_BY_ZERO', 'Módulo entre cero.');
      }
      return checkResult(a.mod(b), 'a % b');
    case '^': {
      if (b.abs().gt(DEFAULT_FORMULA_LIMITS.maxExponent)) {
        throw new FormulaError('AMOUNT_OUT_OF_RANGE', `Exponente fuera de rango (|${b.toFixed()}| > ${DEFAULT_FORMULA_LIMITS.maxExponent}).`);
      }
      return checkResult(a.pow(b), 'a ^ b');
    }
    default:
      throw new FormulaError('NOT_ALLOWED_OPERATOR', `Operador no permitido: ${symbol}`);
  }
}

function expectNumbers(name: string, args: FormulaValue[], min: number, max: number = Infinity): Decimal[] {
  if (args.length < min || args.length > max) {
    throw new FormulaError('ARGUMENT_COUNT', `${name}() recibió ${args.length} argumento(s); se esperaban entre ${min} y ${max === Infinity ? '∞' : max}.`);
  }
  return args.map((a, i) => asDecimal(a, `argumento ${i + 1} de ${name}()`));
}

function evaluateMathFunction(name: string, args: FormulaValue[]): FormulaValue {
  switch (name) {
    case 'abs': return expectNumbers(name, args, 1, 1)[0].abs();
    case 'ceil': return Decimal.ceil(expectNumbers(name, args, 1, 1)[0]);
    case 'floor': return Decimal.floor(expectNumbers(name, args, 1, 1)[0]);
    case 'round': {
      const [v, d] = expectNumbers(name, args, 1, 2);
      return v.toDecimalPlaces(d === undefined ? 0 : d.toNumber(), DECIMAL_POLICY.rounding);
    }
    case 'sqrt': {
      const v = expectNumbers(name, args, 1, 1)[0];
      if (v.isNegative()) throw new FormulaError('NON_NUMERIC_RESULT', 'sqrt() de un número negativo.');
      return v.sqrt();
    }
    case 'cbrt': return expectNumbers(name, args, 1, 1)[0].cbrt();
    case 'pow': {
      const [b, e] = expectNumbers(name, args, 2, 2);
      if (e.abs().gt(DEFAULT_FORMULA_LIMITS.maxExponent)) throw new FormulaError('AMOUNT_OUT_OF_RANGE', 'Exponente fuera de rango.');
      return checkResult(b.pow(e), 'pow()');
    }
    case 'exp': {
      const v = expectNumbers(name, args, 1, 1)[0];
      if (v.abs().gt(1000)) throw new FormulaError('AMOUNT_OUT_OF_RANGE', 'exp() fuera de rango.');
      return checkResult(v.exp(), 'exp()');
    }
    case 'log': return expectNumbers(name, args, 1, 1)[0].ln();
    case 'log10': return expectNumbers(name, args, 1, 1)[0].log(10);
    case 'log2': return expectNumbers(name, args, 1, 1)[0].log(2);
    case 'max': {
      const nums = expectNumbers(name, args, 1);
      return nums.reduce((acc, v) => (v.gt(acc) ? v : acc));
    }
    case 'min': {
      const nums = expectNumbers(name, args, 1);
      return nums.reduce((acc, v) => (v.lt(acc) ? v : acc));
    }
    case 'sign': {
      const v0 = expectNumbers(name, args, 1, 1)[0];
      return new Decimal(v0.isZero() ? 0 : v0.isNegative() ? -1 : 1);
    }
    case 'trunc': return Decimal.trunc(expectNumbers(name, args, 1, 1)[0]);
    default:
      throw new FormulaError('UNDEFINED_FUNCTION', `Función no admitida en fórmulas de costo: ${name}()`, name);
  }
}

/** Conveniencia: compila, valida y evalúa en un paso. Lanza FormulaError. */
export function runFormula(source: string, ctx: EvalContext, limits?: FormulaLimits): FormulaValue {
  const node = compileFormula(source, limits);
  let nodes = 0;
  node.traverse(() => { nodes += 1; });
  if (nodes > (limits?.maxNodes ?? DEFAULT_FORMULA_LIMITS.maxNodes)) {
    throw new FormulaError('TOO_COMPLEX', `Fórmula demasiado compleja (${nodes} nodos).`);
  }
  return evaluateFormula(node, ctx);
}
