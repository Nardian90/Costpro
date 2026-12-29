/**
 * parser-factory.ts — Parser seguro con las funciones básicas del lenguaje.
 * MISIÓN 001: todas las funciones son nativas en Decimal y fallan de forma
 * explícita (FormulaError) ante argumentos no numéricos.
 */
import Decimal from 'decimal.js';
import { Parser } from './safe-parser';
import { FormulaError, type FormulaValue } from './formula/evaluator';
import { DECIMAL_POLICY, roundTo } from './money';

/** Convierte un argumento a Decimal o lanza un error identificable. */
export function argToDecimal(fn: string, v: FormulaValue | undefined, idx: number): Decimal {
  if (v instanceof Decimal) return v;
  if (v === undefined) {
    throw new FormulaError('ARGUMENT_COUNT', `${fn}(): falta el argumento ${idx + 1}.`);
  }
  if (Array.isArray(v)) {
    throw new FormulaError('ARGUMENT_TYPE', `${fn}(): el argumento ${idx + 1} es una lista; se esperaba un número.`);
  }
  throw new FormulaError(
    'ARGUMENT_TYPE',
    `${fn}(): el argumento ${idx + 1} debe ser numérico (se recibió ${typeof v === 'string' ? `texto «${v}»` : String(v)}).`,
  );
}

/** Aplana listas y exige que todo elemento sea numérico. */
export function numericArgs(fn: string, args: FormulaValue[]): Decimal[] {
  const out: Decimal[] = [];
  args.forEach((a, i) => {
    if (Array.isArray(a)) {
      a.forEach((x, j) => {
        if (!(x instanceof Decimal)) {
          throw new FormulaError('ARGUMENT_TYPE', `${fn}(): la lista del argumento ${i + 1} contiene un valor no numérico (posición ${j + 1}).`);
        }
        out.push(x);
      });
    } else {
      out.push(argToDecimal(fn, a, i));
    }
  });
  return out;
}

export function createSafeParser(): Parser {
  const parser = new Parser();

  parser.functions.REDONDEO = (args) => {
    const value = argToDecimal('REDONDEO', args[0], 0);
    const decimals = args.length > 1 ? argToDecimal('REDONDEO', args[1], 1).toNumber() : DECIMAL_POLICY.moneyScale;
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) {
      throw new FormulaError('ARGUMENT_TYPE', 'REDONDEO(x, n): n debe ser un entero entre 0 y 10.');
    }
    return roundTo(value, decimals);
  };
  parser.functions.round = parser.functions.REDONDEO;
  parser.functions.ROUND2 = (args) => roundTo(argToDecimal('ROUND2', args[0], 0), 2);
  parser.functions.round2 = parser.functions.ROUND2;

  const sumAll = (fn: string) => (args: FormulaValue[]) =>
    numericArgs(fn, args).reduce((acc: Decimal, v: Decimal) => acc.plus(v), new Decimal(0));
  parser.functions.SUMA = sumAll('SUMA');
  parser.functions.SUM = parser.functions.SUMA;
  parser.functions.sum = parser.functions.SUMA;

  parser.functions.average = (args) => {
    const nums = numericArgs('average', args);
    if (nums.length === 0) throw new FormulaError('ARGUMENT_COUNT', 'average(): no recibió valores.');
    return nums.reduce((acc: Decimal, v: Decimal) => acc.plus(v), new Decimal(0)).div(nums.length);
  };
  parser.functions.PROMEDIO = parser.functions.average;

  parser.functions.SI = (args) => {
    if (args.length < 3) throw new FormulaError('ARGUMENT_COUNT', 'SI(condición, verdadero, falso): faltan argumentos.');
    const cond = args[0];
    if (typeof cond !== 'boolean') {
      throw new FormulaError('ARGUMENT_TYPE', 'SI(condición, …): la condición debe ser una comparación verdadera/falsa.');
    }
    return cond ? args[1] : args[2];
  };
  parser.functions.IF = parser.functions.SI;

  parser.functions.pct = (args) => {
    const value = argToDecimal('pct', args[0], 0);
    const pct = argToDecimal('pct', args[1], 1);
    return value.times(pct).div(100);
  };
  parser.functions.PCT = parser.functions.pct;

  parser.functions.valor = (args) => {
    if (args.length !== 1) throw new FormulaError('ARGUMENT_COUNT', 'valor(x): espera exactamente un argumento.');
    return args[0];
  };
  parser.functions.VALOR = parser.functions.valor;

  return parser;
}
