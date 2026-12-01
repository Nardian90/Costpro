/**
 * Reserved names that conflict with the expr-eval parser built-ins,
 * engine context variables, or custom engine functions.
 *
 * If a row's `id` (which becomes `classification` in the engine) matches
 * any of these, the formula translator or parser could misinterpret bare
 * references — producing silent incorrect calculations.
 *
 * The set includes:
 *  - expr-eval built-in functions  (sin, cos, round, …)
 *  - expr-eval built-in constants  (PI, E, true, NaN, …)
 *  - engine context variables      (VH, COEF, cantidad, …)
 *  - engine custom functions       (ref, vh, pct, sum, …)
 *  - Spanish keyword tokens        (SUMA, MAX, REDONDEO, …)
 *  - single-letter identifiers    (e, i) that overlap with math constants
 */
export const RESERVED_FORMULA_NAMES: ReadonlySet<string> = new Set([
  // expr-eval built-in functions
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'log', 'ln', 'sqrt', 'abs', 'ceil', 'floor', 'round',
  'max', 'min', 'pow', 'exp', 'random', 'sign', 'trunc',
  'typeof', 'constrain', 'map', 'lerp', 'clamp',
  'hypot', 'log2', 'log10', 'cbrt',
  // expr-eval built-in constants / JS literals
  'PI', 'E', 'e', 'i',
  'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  // engine context variables
  'VH', 'BASE_TOTAL', 'COEF', 'QUANTITY', 'cantidad',
  'header', 'children', 'hijos',
  // engine custom functions
  'ref', 'vh', 'pct', 'round2', 'sum', 'average',
  'valor', 'REDONDEO',
  'SUM_ANEXO', 'GET_ANEXO_FILA_DATO', 'GET_ANEXO_DATO', 'GET_FILA_DATO',
  // Spanish keyword tokens (would be replaced by translateFormulaFromSpanish)
  'SUMA', 'SUM', 'PROMEDIO', 'MAX', 'MIN', 'PCT', 'ROUND2',
  'HIJOS', 'VALOR', 'PROR',
]);

/**
 * Returns a human-readable explanation of why a name is invalid,
 * or `null` if the name is valid.
 */
export function getFormulaReferenceIssue(name: string): string | null {
  if (!name || !name.trim()) return 'El nombre no puede estar vacío.';
  const trimmed = name.trim();
  // Only flag single-letter IDs (a-z) — single-digit numeric IDs (0-9) are safe
  if (trimmed.length === 1 && /^[a-zA-Z]$/.test(trimmed)) {
    return `El identificador "${trimmed}" es una letra reservada potencial del motor de fórmulas. Use al menos 2 caracteres para evitar conflictos.`;
  }
  if (RESERVED_FORMULA_NAMES.has(trimmed) || RESERVED_FORMULA_NAMES.has(trimmed.toLowerCase())) {
    return `"${trimmed}" es una palabra reservada del motor de fórmulas (función matemática, constante o variable interna). Elija otro nombre o use ref('${trimmed}') explícitamente.`;
  }
  return null;
}

export function translateFormulaFromSpanish(formula: string): string {
  if (!formula) return formula;
  const mapping: Record<string, string> = {
    'SUMA': 'sum',
    'SUM': 'sum',
    'REDONDEO': 'REDONDEO',
    'PROMEDIO': 'average',
    'MAX': 'max',
    'MIN': 'min',
    'PCT': 'pct',
    'ROUND2': 'round2',
    'HIJOS': 'children',
    'VALOR': 'valor',
    'PROR': 'pror',
  };
  let translated = formula;

  // 1. First, handle functions vh(...) and ref(...) with existing quotes or naked IDs
  // Normalize to lowercase function name and ensure single quotes
  translated = translated.replace(/\b(vh|ref)\s*\(([^)]+)\)/gi, (match, fn, p1) => {
    const id = p1.trim().replace(/['"]/g, '');
    return `${fn.toLowerCase()}('${id}')`;
  });

  // 2. Map other Spanish keywords
  Object.entries(mapping).forEach(([spanish, english]) => {
    const regex = new RegExp(`\\b${spanish}\\b`, 'gi');
    translated = translated.replace(regex, english);
  });

  return translated;
}

/**
 * Smart formula translator: converts Spanish formulas with bare numbers/IDs
 * into engine-compatible formulas with ref('id') and vh('id') calls.
 *
 * FIX (FP-FORMULA-001): numeric literals (integers "10" / decimals "1.1") are
 * ALWAYS preserved as literals — only multi-dot ids ("1.1.1"), which cannot
 * be valid numeric literals, are auto-wrapped into ref('...').
 * FIX: Handles nested ref/ref() by protecting from inside out
 */
export function smartTranslate(formula: string, knownIds: Set<string>, knownClasses: Set<string>): string {
  if (!formula) return '0';

  // Pre-translate keywords and normalize vh/ref calls
  let translated = translateFormulaFromSpanish(formula);

  // Macro: pror(vh(X)) -> (VH / vh(X)) * ref(X)
  translated = translated.replace(/pror\s*\(\s*vh\s*\(\s*['"]?([^'"]+)['"]?\s*\)\s*\)/gi, (match, id) => {
    return `(VH / vh('${id.trim()}')) * ref('${id.trim()}')`;
  });

  const placeholders: string[] = [];

  // Generate a letter-based placeholder key (avoids digits that the token regex could match)
  const phKey = (i: number) => `__PH${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}__`;

  // FIX: Protect from inside out to handle nested calls like ref(ref('x'))
  // Keep replacing until no more nested calls remain
  let prevLength = 0;
  while (translated.length !== prevLength) {
    prevLength = translated.length;
    // Protect innermost ref/vh calls first (those whose argument is NOT a placeholder)
    translated = translated.replace(
      /\b(ref|vh)\s*\('([^']+?)'\)/gi,
      (match) => {
        // Only protect if the argument is NOT already a placeholder reference
        if (match.includes('__PH')) return match;
        placeholders.push(match);
        return phKey(placeholders.length - 1);
      }
    );
  }

  // Protect valor(X) content
  translated = translated.replace(/\bvalor\s*\(([^)]+)\)/gi, (_match, content) => {
    if (content.includes('__PH')) return _match; // Skip if contains placeholder
    placeholders.push(content);
    return `valor(${phKey(placeholders.length - 1)})`;
  });

  // ── FP-FORMULA-001 (Misión Fichas de Costo, 2026-12-01) ──────────────
  // Antes: el tokenRegex tenía clases con una letra `d` literal en lugar de
  // `\d`, de modo que en "10+20" el `\d+` hacía backtracking y casaba "1"
  // (prefijo del literal 10) como token completo → se convertía en ref('1')
  // y quedaba pegado al resto → "ref('1')0+20" → mathjs lo interpretaba como
  // multiplicación implícita ref('1')*0+20 → resultado 20 en vez de 30.
  //
  // Regla nueva (corrección + desambiguación):
  //  • Los literales numéricos válidos (enteros "10" y decimales "1.1") se
  //    conservan SIEMPRE como literales: la aritmética básica
  //    =10+20 / =10*20 / =(10+20)*2 debe evaluar exacto.
  //  • Solo se envuelven en ref('...') los identificadores "multi-punto"
  //    (p.ej. "1.1.1", "13.2.4") que NO pueden ser literales numéricos
  //    válidos y que sí existen como fila/clasificación conocida.
  //  • Para referenciar filas por número ("14.1") se usa ref('14.1')
  //    explícito — igual que todas las plantillas del repositorio —
  //    o el selector visual del Editor de Cálculo.
  translated = translated.replace(
    /(?<![\w.'"(])(\d+(?:\.\d+){2,})(?![\w.'")])/g,
    (match) => {
      if (knownIds.has(match) || knownClasses.has(match)) {
        return `ref('${match}')`;
      }
      return match;
    },
  );

  // Restore placeholders (from last to first to avoid index collision)
  for (let i = placeholders.length - 1; i >= 0; i--) {
    translated = translated.replaceAll(phKey(i), placeholders[i]);
  }

  return translated;
}
