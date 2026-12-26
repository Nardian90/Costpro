/**
 * R-30 (OPS-001) — Sincronía exacta config↔documento de umbrales de cobertura.
 *
 * Origen (P2 Codex #1912, comentario 5055506807): la sonda anterior comprobaba
 * presencia GLOBAL de los 10 números de `vitest.config.ts` en el documento
 * (`doc.includes(n + "%")`). Si un ámbito cambiaba a un porcentaje que ya
 * existía en OTRA fila (p. ej. `src/services` de 30% a 40% cuando el doc ya
 * documentaba 40% en cost-engine), la comprobación daba un FALSO VERDE.
 *
 * Invariante codificada aquí (usada por la sonda `--probe R-30` y por el test
 * adversarial `src/__tests__/quality/r30-coverage-doc-sync.test.ts`):
 *
 *   CADA ámbito de `vitest.config.ts` (global incluido) debe tener UNA fila
 *   propia en la tabla de umbrales de `docs/branch-protection.md`, con el
 *   umbral EXACTO de ese ámbito en la columna correcta (Lines/Functions/
 *   Branches/Statements). Sin filas ausentes, duplicadas o ambiguas; sin filas
 *   de ámbitos inexistentes; sin afirmaciones heredadas de cobertura ≥80%;
 *   y la cita de umbrales del registro (risk-register.json, evidencia más
 *   reciente que los cite) debe coincidir con la config viva.
 *
 * Todo funciona sobre CONTENIDO (strings) para que el test pueda inyectar
 * fixtures sintéticos sin tocar el repo.
 */

/** Quita comentarios // de una fuente TS (por línea, respetando strings). */
function stripTsLineComments(src) {
  return src
    .split("\n")
    .map((line) => {
      let inStr = false;
      let quote = "";
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inStr) {
          if (ch === quote && line[i - 1] !== "\\") inStr = false;
        } else if (ch === '"' || ch === "'" || ch === "`") {
          inStr = true;
          quote = ch;
        } else if (ch === "/" && line[i + 1] === "/") {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

/** Extrae el bloque balanceado `{...}` que sigue a `key:`. */
function balancedBlockAfter(src, key) {
  const idx = src.indexOf(key);
  if (idx < 0) return null;
  const start = src.indexOf("{", idx);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

const METRIC_KEYS = ["lines", "functions", "branches", "statements"];

/**
 * Parsea el bloque `coverage.thresholds` de vitest.config.ts.
 * @param {string} configSource
 * @returns {{ global: Record<string, number>, scopes: Record<string, Record<string, number>> } | null}
 */
export function parseVitestThresholds(configSource) {
  if (typeof configSource !== "string") return null;
  const cleaned = stripTsLineComments(configSource);
  const cov = balancedBlockAfter(cleaned, "thresholds:");
  if (!cov) return null;
  const globalMatch = cov.match(/global:\s*\{([^}]*)\}/);
  if (!globalMatch) return null;
  const global = {};
  for (const k of METRIC_KEYS) {
    const m = globalMatch[1].match(new RegExp(`\\b${k}\\s*:\\s*(\\d+)`));
    if (m) global[k] = parseInt(m[1], 10);
  }
  const scopes = {};
  for (const m of cov.matchAll(/['"]([^'"]+)['"]\s*:\s*\{([^}]*)\}/g)) {
    const scope = m[1];
    const metrics = {};
    for (const k of METRIC_KEYS) {
      const mm = m[2].match(new RegExp(`\\b${k}\\s*:\\s*(\\d+)`));
      if (mm) metrics[k] = parseInt(mm[1], 10);
    }
    scopes[scope] = metrics;
  }
  if (Object.keys(global).length === 0 && Object.keys(scopes).length === 0) return null;
  return { global, scopes };
}

/** Normaliza la etiqueta de ámbito de una fila del doc hacia la clave de config. */
function normalizeScopeLabel(label) {
  return String(label)
    .replace(/[`*]/g, "")
    .replace(/['"]/g, "")
    .trim()
    .toLowerCase();
}

const HEADER_METRICS = { lines: "lines", funciones: "functions", functions: "functions", branches: "branches", statements: "statements" };

/**
 * Parsea la tabla de umbrales de docs/branch-protection.md (sección
 * "Umbrales de cobertura"). Devuelve filas con celdas posicionales.
 * @param {string} docSource
 * @returns {{ columns: Array<string|null>, rows: Array<{ raw: string, scopeLabel: string, cells: Array<string> }> } | null}
 */
export function parseDocCoverageTable(docSource) {
  if (typeof docSource !== "string") return null;
  const heading = docSource.match(/^#{2,4}\s.*umbrales de cobertura.*$/im);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const nextHeading = docSource.slice(start).search(/^#{2,4}\s/m);
  const section = nextHeading >= 0 ? docSource.slice(start, start + nextHeading) : docSource.slice(start);
  const lines = section.split("\n");

  let columns = null;
  const rows = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith("|")) continue;
    const cells = t.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length === 0) continue;
    if (cells.every((c) => c === "" || /^:?-{2,}:?$/.test(c))) continue; // separador
    if (!columns) {
      const lower = cells.map((c) => c.toLowerCase());
      if (lower.includes("lines") || lower.includes("líneas")) {
        const cols = [];
        for (const c of lower.slice(1)) {
          cols.push(HEADER_METRICS[c] ?? null);
        }
        columns = cols;
        continue;
      }
    }
    if (cells.length >= 2) {
      rows.push({ raw: t, scopeLabel: cells[0], cells: cells.slice(1) });
    }
  }
  if (!columns || rows.length === 0) return null;
  return { columns, rows };
}

/**
 * Compara la config viva con la tabla documental y la cita del registro.
 * @param {{ config: string, doc: string, register?: { risks?: Array<{id:string, evidence?:string[]}> } }} input
 * @returns {{ ok: boolean, problems: string[], detail: string }}
 */
export function compareCoverageDoc({ config, doc, register }) {
  const problems = [];
  const parsed = parseVitestThresholds(config);
  if (!parsed) {
    return { ok: false, problems: ["vitest.config.ts sin bloque coverage.thresholds interpretable"], detail: "config no interpretable" };
  }
  const table = parseDocCoverageTable(doc);
  if (!table) {
    return { ok: false, problems: ["docs/branch-protection.md sin tabla de umbrales interpretable (sección «Umbrales de cobertura»)"], detail: "doc sin tabla" };
  }

  // Mapa etiqueta documental → fila(s)
  const rowsByLabel = new Map();
  for (const row of table.rows) {
    const key = normalizeScopeLabel(row.scopeLabel);
    if (!rowsByLabel.has(key)) rowsByLabel.set(key, []);
    rowsByLabel.get(key).push(row);
  }

  const configEntries = [
    { scope: "global", metrics: parsed.global, docLabel: "global" },
    ...Object.entries(parsed.scopes).map(([scope, metrics]) => ({
      scope, metrics, docLabel: normalizeScopeLabel(scope),
    })),
  ];

  for (const entry of configEntries) {
    const found = rowsByLabel.get(entry.docLabel) ?? [];
    if (found.length === 0) {
      problems.push(`ámbito ${entry.scope} de vitest.config.ts SIN fila propia en la tabla del documento`);
      continue;
    }
    if (found.length > 1) {
      problems.push(`ámbito ${entry.scope} con ${found.length} filas DUPLICADAS en la tabla del documento`);
      continue;
    }
    const row = found[0];
    // Comparación POSICIONAL por columna: una fila que use el porcentaje de
    // OTRO ámbito queda detectada aunque ese número exista en el documento.
    table.columns.forEach((col, i) => {
      if (!col) return;
      const cell = row.cells[i] ?? "";
      const expected = entry.metrics[col];
      const cellNum = cell.match(/≥?\s*(\d+)\s*%/);
      if (expected === undefined) {
        if (cellNum) {
          problems.push(`ámbito ${entry.scope}: la tabla documenta ${col}=${cellNum[1]}% pero vitest.config.ts NO define ${col} para ese ámbito`);
        }
        return;
      }
      if (!cellNum) {
        problems.push(`ámbito ${entry.scope}: celda ${col} vacía o ilegible («${cell}») — se esperaba ≥${expected}%`);
        return;
      }
      if (parseInt(cellNum[1], 10) !== expected) {
        problems.push(`ámbito ${entry.scope}: ${col} documentado=${cellNum[1]}% vs config=${expected}% (umbral de OTRA fila o desincronizado)`);
      }
    });
    // Celdas numéricas en columnas sin correspondencia en la config.
    row.cells.forEach((cell, i) => {
      const col = table.columns[i];
      if (col) return;
      if (/\d+\s*%/.test(cell)) {
        problems.push(`ámbito ${entry.scope}: columna extra «${cell}» sin correspondencia en vitest.config.ts`);
      }
    });
  }

  // Filas documentales sin ámbito en la config (incluye filas ambiguas: la
  // etiqueta no coincide EXACTAMENTE con ningún ámbito de la config).
  const knownLabels = new Set(configEntries.map((e) => e.docLabel));
  for (const [label, rows] of rowsByLabel) {
    if (!knownLabels.has(label)) {
      problems.push(`fila documental «${rows[0].scopeLabel}» SIN ámbito correspondiente en vitest.config.ts`);
    }
  }

  // Afirmación heredada del defecto original: cobertura ≥80% afirmada como
  // estado VIGENTE (el doc viejo lo declaraba; la config nunca lo hizo).
  // Las menciones históricas explicativas (líneas de cita «>» que relatan el
  // defecto corregido: «obsoleta», «declaraba», «anterior», «heredada») no
  // cuentan — solo un 80% afirmado como umbral actual enciende la sonda.
  const eighty = doc
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^>/.test(l) === false)
    .filter((l) => !/(obsolet|declaraba|anterior|heredada|hist[oó]ric|versi[oó]n previa)/i.test(l))
    .find((l) => /≥?\s*80\s*%/.test(l));
  if (eighty) {
    problems.push(`el documento afirma «${eighty.slice(0, 60)}» con cobertura 80% — afirmación heredada del defecto original R-30 (la config nunca definió 80%)`);
  }

  // Coherencia con la cita de umbrales del registro (cuando corresponda):
  // cualquier evidencia de R-30 que cite `global N/N/N/N` o `ámbito N/N`
  // debe citar los umbrales VIVOS de la config.
  if (register && Array.isArray(register.risks)) {
    const r30 = register.risks.find((r) => r && r.id === "R-30");
    const evidence = Array.isArray(r30?.evidence) ? r30.evidence : [];
    const scopePatterns = [
      { re: /global\s+(\d+)\/(\d+)\/(\d+)\/(\d+)/i, scope: "global", keys: ["lines", "functions", "branches", "statements"] },
      { re: /services\s+(\d+)\/(\d+)/i, scope: "src/services/**", keys: ["lines", "functions"] },
      { re: /cost-engine\s+(\d+)\/(\d+)/i, scope: "src/lib/cost-engine/**", keys: ["lines", "functions"] },
      { re: /\bapi\s+(\d+)\/(\d+)/i, scope: "src/app/api/**", keys: ["lines", "functions"] },
    ];
    for (const entry of evidence) {
      if (typeof entry !== "string") continue;
      for (const { re, scope, keys } of scopePatterns) {
        const m = entry.match(re);
        if (!m) continue;
        const cfgScope = scope === "global" ? parsed.global : parsed.scopes[scope];
        if (!cfgScope) continue; // la cita refiere un ámbito que ya no existe: lo cubre el chequeo de filas
        const cited = keys.map((_, i) => parseInt(m[i + 1], 10));
        const actual = keys.map((k) => cfgScope[k]);
        if (cited.some((v, i) => actual[i] !== undefined && v !== actual[i])) {
          problems.push(
            `registro (evidencia R-30 «${entry.slice(0, 40)}…») cita ${scope}=${cited.join("/")} pero la config viva es ${actual.join("/")} — registro y config divergen`
          );
        }
        break; // solo la primera cita de ese ámbito dentro de la entrada
      }
    }
  }

  const detail = `${configEntries.length} ámbito(s) verificados fila a fila contra ${table.rows.length} fila(s) documentales`;
  return { ok: problems.length === 0, problems, detail };
}
