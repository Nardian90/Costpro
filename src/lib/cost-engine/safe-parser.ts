/**
 * safe-parser.ts — API compatible con el parser histórico, implementada sobre el
 * lenguaje de fórmulas RESTRINGIDO (formula/evaluator.ts).
 *
 * MISIÓN 001 (§6): la versión anterior ejecutaba `node.evaluate` de mathjs con una
 * lista NEGRA de tres palabras. El sondeo de seguridad demostró que permitía
 * `evaluate("…")` (evaluador anidado que saltaba la lista negra), `range(1,1e7)`
 * (agotamiento de memoria), `simplify`/`derivative`/`createUnit`, acceso a
 * propiedades (`header.settings.x`) y ASIGNACIONES (`header.name = "x"` mutaba la
 * cabecera real de la ficha).
 *
 * Ahora mathjs solo PARSEA; el árbol se valida contra una lista blanca y lo evalúa
 * un intérprete propio en Decimal. Cualquier expresión no admitida lanza
 * `FormulaError` con código estable — nunca se sustituye por 0.
 *
 * Contrato de la API pública (se conserva):
 *   - `new Parser()`; `parser.functions` registro de funciones del dominio.
 *     Las funciones reciben argumentos ya evaluados (Decimal | boolean | string |
 *     Decimal[]) y pueden devolver Decimal | number | string | boolean.
 *   - `parser.parse(expr).evaluate(context)` → Decimal | boolean | string.
 *   - `parser.evaluate(expr, context?)` → number (lanza FormulaError si el
 *     resultado no es numérico o la expresión es inválida).
 */
import Decimal from 'decimal.js';
import {
  compileFormula,
  evaluateFormula,
  FormulaError,
  type DomainFunction,
  type EvalContext,
  type FormulaValue,
} from './formula/evaluator';

export type ExprValue = string | number | boolean | null | undefined;

export interface Expression {
  evaluate(context?: Record<string, ExprValue>): FormulaValue;
}

export type DomainFn = (args: FormulaValue[]) => FormulaValue | number | null | undefined | Decimal[];

/** Convierte un valor de contexto heredado al tipo del lenguaje. */
function toFormulaValue(name: string, value: unknown): FormulaValue {
  if (value instanceof Decimal) return value;
  if (value === null || value === undefined) return new Decimal(0);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new FormulaError('NON_NUMERIC_INPUT', `La variable ${name} no es un número finito.`, name);
    }
    return new Decimal(String(value));
  }
  if (typeof value === 'string') {
    // Vacío = 0; numérico = Decimal; cualquier otro texto se conserva como texto.
    const t = value.trim();
    if (t === '') return new Decimal(0);
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return new Decimal(t);
    return value;
  }
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map((v) => {
      if (v instanceof Decimal) return v;
      if (typeof v === 'number' && Number.isFinite(v)) return new Decimal(String(v));
      throw new FormulaError('NON_NUMERIC_INPUT', `La lista ${name} contiene un valor no numérico.`, name);
    });
  }
  throw new FormulaError(
    'NOT_ALLOWED_SYMBOL',
    `«${name}» es un objeto; las fórmulas solo pueden acceder a valores escalares (use header('campo')).`,
    name,
  );
}

export class Parser {
  functions: Record<string, DomainFn> = {};

  /**
   * Evaluación directa — devuelve number. Lanza FormulaError ante expresiones
   * inválidas o no admitidas (antes devolvía 0).
   */
  evaluate(expression: string, context?: Record<string, ExprValue>): number {
    const compiled = this.parse(expression);
    const result = compiled.evaluate(context);
    if (result instanceof Decimal) return result.toNumber();
    if (typeof result === 'boolean') return result ? 1 : 0;
    throw new FormulaError('NON_NUMERIC_RESULT', `La expresión produjo un valor no numérico; se esperaba un número.`);
  }

  parse(expression: string): Expression {
    // Lista blanca estricta: funciones matemáticas puras + las registradas en este parser.
    const node = compileFormula(expression, undefined, new Set(Object.keys(this.functions)));
    const functions = this.functions;

    /** Adapta una función registrada: normaliza su resultado al tipo del lenguaje. */
    const adapt = (name: string, fn: DomainFn): DomainFunction => (args: FormulaValue[]) => {
      const out = fn(args);
      if (out === null || out === undefined) {
        throw new FormulaError('ARGUMENT_TYPE', `La función ${name}() no devolvió un valor.`);
      }
      if (typeof out === 'number') {
        if (!Number.isFinite(out)) {
          throw new FormulaError('NON_NUMERIC_RESULT', `${name}() produjo NaN/Infinito.`);
        }
        return new Decimal(String(out));
      }
      return out;
    };

    return {
      evaluate: (context?: Record<string, ExprValue>): FormulaValue => {
        const symbols: Record<string, FormulaValue | Decimal[]> = {};
        if (context) {
          for (const [key, value] of Object.entries(context)) {
            if (typeof value === 'function') continue; // funciones por contexto: no admitidas
            symbols[key] = toFormulaValue(key, value);
          }
        }
        const domainFunctions: Record<string, DomainFunction> = {};
        for (const [name, fn] of Object.entries(functions)) {
          if (typeof fn === 'function') domainFunctions[name] = adapt(name, fn);
        }
        return evaluateFormula(node, { symbols, functions: domainFunctions });
      },
    };
  }
}

export type Values = Record<string, ExprValue>;
