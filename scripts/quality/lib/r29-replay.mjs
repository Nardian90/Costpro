/**
 * r29-replay.mjs — Motor de replay COMPARTIDO de las firmas ACTIVAS de
 * `create_sale_v2` a lo largo de la secuencia histórica de migraciones
 * (SYS-004 / R-29, contrato de firma PostgREST ↔ código).
 *
 * P2 Codex ronda 4 (ADNEGOCIO-4BR-002, 2026-12-26) sobre #1909:
 *   · P2-1 «Replay function DDL in statement order» — el análisis por FASES
 *     (todos los DROP y luego todos los CREATE) reintroduce una función que
 *     PostgreSQL eliminó cuando el archivo trae `CREATE OR REPLACE …; DROP
 *     FUNCTION …;` en ese orden: el replay se aplica ahora EN ORDEN REAL DE
 *     SENTENCIAS de cada migración (fixture adversarial: CREATE+DROP en el
 *     MISMO archivo ⇒ estado final: función AUSENTE).
 *   · P2-3 «Parse comma-separated function drops» — PostgreSQL admite
 *     `DROP FUNCTION public.create_sale_v2(…), public.other_rpc(…);`: cada
 *     spec de la lista separada por comas se extrae respetando tipos,
 *     paréntesis y argumentos; el drop de create_sale_v2 en una lista NO se
 *     puede pasar por alto (la firma eliminada NO se conserva).
 *   · Sufijos CASCADE/RESTRICT (ronda 3) y drops sin paréntesis (42725)
 *     conservados.
 *
 * UN SOLO parser para la sonda (`scripts/quality/risk-scan.mjs`, probe R-29)
 * y el test de contrato (`src/__tests__/migrations/r29-create-sale-v2-
 * signature-contract.test.ts`): sin duplicar gramáticas divergentes — ambos
 * importan ESTE módulo (el test lo verifica explícitamente).
 *
 * Semántica replicada de PostgreSQL:
 *   · CREATE [OR REPLACE] FUNCTION name(args) RETURNS … — reemplaza la firma
 *     con los MISMOS tipos; AÑADE un overload si los tipos difieren
 *     (lección 42725 del 2026-10-24, 20261024140000_replay_unblock_legacy).
 *   · DROP FUNCTION [IF EXISTS] name(args) [CASCADE|RESTRICT] — retira la
 *     firma EXACTA (los nombres p_* del drop se ignoran: PostgreSQL matchea
 *     por tipos).
 *   · DROP FUNCTION [IF EXISTS] name[, name…] — sin paréntesis: retira TODAS
 *     las firmas del nombre; con VARIAS activas el propio stream aborta con
 *     42725 (problema del replay, determinista).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/** Quita comentarios `--` por línea (SQL). Texto citado NO es código. */
export function stripSqlLineComments(s) {
  return s.split("\n").map((l) => l.replace(/(^|\s)--.*$/, "$1")).join("\n");
}

/**
 * Parte una lista SQL por comas a profundidad 0 — respeta paréntesis
 * anidados (p. ej. `numeric(10,2)`) y literales entre comillas simples.
 */
export function splitTopLevelSql(list) {
  const parts = [];
  let depth = 0, cur = "", inStr = false;
  for (const ch of list) {
    if (inStr) { cur += ch; if (ch === "'") inStr = false; continue; }
    if (ch === "'") { inStr = true; cur += ch; continue; }
    if (ch === "(") { depth++; cur += ch; continue; }
    if (ch === ")") { depth--; cur += ch; continue; }
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/** Normaliza un parámetro al TIPO puro (PostgreSQL matchea por tipos). */
export function normType(el) {
  let x = el.replace(/\s+/g, " ").trim().toLowerCase();
  const m = x.match(/^p_[a-z0-9_]+\s+(.+)$/);
  if (m) x = m[1].trim();
  // separar DEFAULT (en creates el tipo va primero; el default no es tipo)
  const d = x.match(/^(.+?)\s+default\s+.+$/i);
  if (d) x = d[1].trim();
  return x;
}

/**
 * Índice del FINAL (incluido el `;`) de la sentencia que empieza en `from`,
 * respetando paréntesis anidados y literales `'…'` (un `;` dentro de ellos o
 * de paréntesis NO termina la sentencia).
 */
function scanStatementEnd(t, from) {
  let depth = 0, inStr = false;
  for (let i = from; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (ch === "'") inStr = false; continue; }
    if (ch === "'") { inStr = true; continue; }
    if (ch === "(") { depth++; continue; }
    if (ch === ")") { depth--; continue; }
    if (ch === ";" && depth === 0) return i;
  }
  return t.length;
}

const SPEC_RE = /^(?:(\w+)\s*\.\s*)?([\w$]+)\s*(\(([\s\S]*)\))?$/;

/**
 * Reconstruye las firmas ACTIVAS aplicando la secuencia de migraciones en
 * ORDEN DE SENTENCIAS (P2-1 ronda 4). `entries`: [{ file, sql }] ya ordenado
 * por nombre de migración. Devuelve { active, problems }:
 *   · active: Map<tipos normalizados (join ","), { file, argList }>
 *   · problems: hallazgos deterministas (drop sin calificar con overloads).
 */
export function replayCreateSaleV2Signatures(entries) {
  const active = new Map();
  const problems = [];
  for (const { file, sql } of entries) {
    const t = stripSqlLineComments(sql ?? "");
    if (!/create_sale_v2/.test(t)) continue;
    // ── recolectar eventos DDL con su índice: ORDEN REAL DE SENTENCIA ──
    const events = [];
    for (const m of t.matchAll(/DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?/gi)) {
      const end = scanStatementEnd(t, m.index + m[0].length);
      // lista separada por comas a nivel de sentencia (P2-3): cada spec se
      // extrae respetando tipos, paréntesis y argumentos
      const specs = splitTopLevelSql(t.slice(m.index + m[0].length, end));
      events.push({ idx: m.index, kind: "drop", specs, file });
    }
    for (const m of t.matchAll(
      /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/gi)) {
      events.push({ idx: m.index, kind: "create", argList: m[1], file });
    }
    events.sort((a, b) => a.idx - b.idx);
    // ── aplicar EN ORDEN: un CREATE seguido de su DROP deja la función AUSENTE ──
    for (const ev of events) {
      if (ev.kind === "create") {
        const types = splitTopLevelSql(ev.argList).filter((p) => p.trim()).map((p) => normType(p));
        active.set(types.join(","), { file: ev.file, argList: ev.argList });
        continue;
      }
      for (const raw of ev.specs) {
        let spec = raw.trim();
        if (!spec) continue;
        const suffix = spec.match(/\s+(CASCADE|RESTRICT)\s*$/i);
        if (suffix) spec = spec.slice(0, spec.length - suffix[0].length).trim();
        const m = spec.match(SPEC_RE);
        if (!m) continue; // spec no reconocible: no alterar el replay (fail-closed en la sonda por firma ≠1)
        if (m[2] !== "create_sale_v2") continue; // la lista retira OTRAS funciones: irrelevante aquí
        if (m[3] !== undefined) {
          // drop CALIFICADO: retira la firma EXACTA (match por tipos)
          const types = splitTopLevelSql(m[4]).filter((p) => p.trim()).map((p) => normType(p));
          active.delete(types.join(","));
        } else {
          // drop SIN paréntesis: retira TODAS las firmas del nombre; con
          // varias activas el stream aborta (42725 determinista)
          if (active.size > 1) {
            problems.push(ev.file + ": DROP FUNCTION sin calificar con " + active.size +
              " firmas activas de create_sale_v2 — el stream aborta con 42725 (lección 20261024140000)");
          } else {
            active.clear();
          }
        }
      }
    }
  }
  return { active, problems };
}

/** Conveniencia para la sonda y el test: lee y ordena las migraciones de un repo. */
export function loadMigrationEntries(migrationsDir) {
  let files = [];
  try {
    files = readdirSync(migrationsDir).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
  } catch { /* directorio ausente: sin entradas */ }
  return files.map((f) => ({
    file: f,
    sql: readFileSync(path.join(migrationsDir, f), "utf8"),
  }));
}
