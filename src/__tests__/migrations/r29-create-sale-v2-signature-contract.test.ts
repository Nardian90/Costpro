/**
 * CP-SYS-004 (R-29) — Contrato de firma PostgREST ↔ código create_sale_v2.
 *
 * Ciclo diario 2026-12-24 (agente diario, cron 555207).
 *
 * Contrato del fix:
 *
 *   · Defecto R-29: las claves CONDICIONALES de firma (patrón CP-MONEY-002:
 *     `...(dato ? { p_x: dato } : {})`) hacen que la resolución de overloads
 *     de PostgREST dependa del estado operativo-deployment de la BD:
 *       - omitir una clave resuelve SOLO si el parámetro lleva DEFAULT
 *         (si no: PGRST202 «Could not find the function …»);
 *       - enviar una clave exige que exista en la firma vigente;
 *       - dos definiciones simultáneas provocan PGRST203 «Could not choose
 *         the best candidate function» (ya ocurrió: overloads 24/26 del
 *         2026-10-17, verificado contra la BD viva).
 *     Nada enforcementaba ese contrato: una re-emisión futura de
 *     create_sale_v2 (churn extremo — R-31: 1165 CREATE vs 456 únicas)
 *     podía romper TODA venta (online y replay offline) sin señal previa.
 *   · Fix mínimo (guardrail, sin tocar el patrón documentado por el
 *     propietario ni la firma vigente): este test parsea la ÚLTIMA
 *     migración que define create_sale_v2 y las 2 superficies de llamada
 *     (/api/pos/checkout y /api/sync/batch) y exige:
 *       T1 — UNA sola definición en la última migración (anti-overload);
 *       T2 — toda clave p_* enviada por las rutas ∈ firma (anti-PGRST202);
 *       T3 — todo parámetro sin DEFAULT ∈ {p_store_id, p_seller_id,
 *            p_items} (anti-fragilidad original R-29);
 *       T4 — ambas rutas envían los 3 obligatorios;
 *       T5 — toda clave condicional (spread ternario, patrón CP-MONEY-002)
 *            existe en la firma y lleva DEFAULT.
 *   · Sonda equivalente en scripts/quality/risk-scan.mjs (--probe R-29)
 *     para la señal diaria del ciclo (modelo operativo §9).
 *   · SIN cambios de comportamiento: no toca rutas, ni el RPC, ni migraciones.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const repoRoot = process.cwd();
const MIG_DIR = join(repoRoot, 'supabase/migrations');

// Parámetros que históricamente NO llevan DEFAULT y ambas rutas envían siempre.
const REQUIRED_OK = new Set(['p_store_id', 'p_seller_id', 'p_items']);

/** Quita comentarios // por línea (los bloques de doc citan claves p_*). */
const stripComments = (src: string): string =>
  src
    .split('\n')
    .map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n');

/** Quita comentarios -- por línea (SQL). */
const stripSqlComments = (src: string): string =>
  src
    .split('\n')
    .map((l) => l.replace(/(^|\s)--.*$/, '$1'))
    .join('\n');

/** Parte una lista de parámetros SQL por comas a profundidad 0. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  let inStr = false;
  for (const ch of list) {
    if (inStr) {
      cur += ch;
      if (ch === "'") inStr = false;
      continue;
    }
    if (ch === "'") {
      inStr = true;
      cur += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      cur += ch;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      cur += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/** Extrae el bloque { … } balanceado que sigue al ancla (índice del ancla incluido). */
function balancedBlock(src: string, anchor: string): string | null {
  const i = src.indexOf(anchor);
  if (i < 0) return null;
  let depth = 0;
  for (let j = i + anchor.length - 1; j < src.length; j++) {
    if (src[j] === '{') depth += 1;
    else if (src[j] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(i, j);
    }
  }
  return null;
}

/** Claves p_* enviadas en un bloque de llamada (explícitas y en spreads). */
function rpcKeys(block: string): Set<string> {
  return new Set([...block.matchAll(/\b(p_[a-z0-9_]+)\s*:/g)].map((m) => m[1]));
}

/** Claves condicionales (spread ternario — patrón CP-MONEY-002) de un bloque. */
function conditionalKeys(block: string): Set<string> {
  return new Set(
    [...block.matchAll(/\.\.\.\s*\([^;]*?\?\s*\{\s*(p_[a-z0-9_]+)\s*:/g)].map((m) => m[1]),
  );
}

// ---------------------------------------------------------------- fixture
const migFiles = readdirSync(MIG_DIR)
  .filter((f) => /^\d{14}_.*\.sql$/.test(f))
  .sort();

let latest: string | null = null;
let latestSql: string | null = null;
for (const f of migFiles) {
  const t = readFileSync(join(MIG_DIR, f), 'utf8');
  const code = stripSqlComments(t);
  if (/CREATE OR REPLACE FUNCTION\s+public\.create_sale_v2\s*\(/.test(code)) {
    latest = f;
    latestSql = code;
  }
}

const checkout = stripComments(
  readFileSync(join(repoRoot, 'src/app/api/pos/checkout/route.ts'), 'utf8'),
);
const syncBatch = stripComments(
  readFileSync(join(repoRoot, 'src/app/api/sync/batch/route.ts'), 'utf8'),
);

const checkoutBlock = balancedBlock(checkout, ".rpc('create_sale_v2', {");
const syncBlock = balancedBlock(syncBatch, 'const v2Payload = {');

const sigMatch = latestSql?.match(
  /CREATE OR REPLACE FUNCTION\s+public\.create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/i,
);
const params = (sigMatch ? splitTopLevel(sigMatch[1]) : [])
  .map((p) => ({ name: (p.match(/^\s*(p_[a-z0-9_]+)\s/i) ?? [])[1], hasDefault: /DEFAULT/i.test(p) }))
  .filter((p): p is { name: string; hasDefault: boolean } => Boolean(p.name));
const paramNames = new Set(params.map((p) => p.name));

const checkoutKeys = checkoutBlock ? rpcKeys(checkoutBlock) : new Set<string>();
const syncKeys = syncBlock ? rpcKeys(syncBlock) : new Set<string>();

describe('CP-SYS-004 (R-29) — contrato de firma PostgREST de create_sale_v2', () => {
  test('fixture: existe una migración que define create_sale_v2 y las 2 rutas la llaman', () => {
    expect(latest).not.toBeNull();
    expect(latestSql).not.toBeNull();
    expect(checkoutBlock).not.toBeNull();
    expect(syncBlock).not.toBeNull();
    expect(params.length).toBeGreaterThan(0);
  });

  test('T1: la última migración que define create_sale_v2 tiene UNA sola definición (anti-PGRST203)', () => {
    const defCount = (
      latestSql?.match(/CREATE OR REPLACE FUNCTION\s+public\.create_sale_v2\s*\(/g) ?? []
    ).length;
    expect(defCount, `overload en ${latest}: ${defCount} definiciones — PostgREST no puede desambiguar (lección 2026-10-17/18)`).toBe(1);
  });

  test('T2: toda clave p_* enviada por checkout o sync/batch existe en la firma vigente (anti-PGRST202)', () => {
    for (const k of checkoutKeys) {
      expect(paramNames.has(k), `checkout envía ${k}, ausente en la firma de ${latest}`).toBe(true);
    }
    for (const k of syncKeys) {
      expect(paramNames.has(k), `sync/batch envía ${k}, ausente en la firma de ${latest}`).toBe(true);
    }
  });

  test('T3: todo parámetro sin DEFAULT ∈ {p_store_id, p_seller_id, p_items} (anti-fragilidad R-29)', () => {
    const sinDefault = params.filter((p) => !p.hasDefault).map((p) => p.name);
    for (const name of sinDefault) {
      expect(
        REQUIRED_OK.has(name),
        `${name} en ${latest} sin DEFAULT: toda llamada que lo omita deja de resolver (PGRST202) — añadir DEFAULT o actualizar el contrato (R-29)`,
      ).toBe(true);
    }
    expect(params.length).toBeGreaterThan(REQUIRED_OK.size);
    expect(sinDefault.length).toBeGreaterThanOrEqual(REQUIRED_OK.size);
  });

  test('T4: ambas rutas envían los 3 parámetros obligatorios', () => {
    for (const req of REQUIRED_OK) {
      expect(checkoutKeys.has(req), `checkout no envía ${req}`).toBe(true);
      expect(syncKeys.has(req), `sync/batch no envía ${req}`).toBe(true);
    }
  });

  test('T5: toda clave condicional (patrón CP-MONEY-002) existe en la firma y lleva DEFAULT', () => {
    for (const k of conditionalKeys(checkoutBlock ?? '')) {
      const p = params.find((x) => x.name === k);
      expect(p, `clave condicional ${k} (checkout) ausente en la firma de ${latest}`).toBeDefined();
      expect(p?.hasDefault ?? false, `clave condicional ${k} (checkout) sin DEFAULT — omitirla rompe la resolución (R-29)`).toBe(true);
    }
    for (const k of conditionalKeys(syncBlock ?? '')) {
      const p = params.find((x) => x.name === k);
      expect(p, `clave condicional ${k} (sync/batch) ausente en la firma de ${latest}`).toBeDefined();
      expect(p?.hasDefault ?? false, `clave condicional ${k} (sync/batch) sin DEFAULT — omitirla rompe la resolución (R-29)`).toBe(true);
    }
    // el patrón documentado sigue vivo en ambas superficies (mínimo 1 por ruta)
    expect(conditionalKeys(checkoutBlock ?? '').size).toBeGreaterThan(0);
    expect(conditionalKeys(syncBlock ?? '').size).toBeGreaterThan(0);
  });
});
