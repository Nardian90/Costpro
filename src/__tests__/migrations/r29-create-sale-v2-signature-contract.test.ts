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
import { describe, expect, test, beforeAll, afterAll } from 'vitest';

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

/**
 * P2 Codex ronda 2 (ADNEGOCIO-3BR-001, 2026-12-25) «Check the accumulated
 * function signatures»: reconstruye las firmas ACTIVAS aplicando la
 * secuencia histórica — PostgreSQL identifica funciones por NOMBRE + TIPOS,
 * así que un CREATE OR REPLACE con lista de argumentos DISTINTA AÑADE un
 * overload sin retirar la anterior (lección 42725 del 2026-10-24). Los DROP
 * calificados retiran la firma exacta (los nombres p_* se ignoran); un drop
 * SIN calificar solo es válido con una única firma activa.
 */
function activeSignatures(files: string[]): Map<string, { file: string; argList: string }> {
  const active = new Map<string, { file: string; argList: string }>();
  const splitTopSql = (list: string): string[] => {
    const parts: string[] = [];
    let depth = 0, cur = '', inStr = false;
    for (const ch of list) {
      if (inStr) { cur += ch; if (ch === "'") inStr = false; continue; }
      if (ch === "'") { inStr = true; cur += ch; continue; }
      if (ch === '(') { depth++; cur += ch; continue; }
      if (ch === ')') { depth--; cur += ch; continue; }
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts;
  };
  const normType = (el: string): string => {
    let x = el.replace(/\s+/g, ' ').trim().toLowerCase();
    const m = x.match(/^p_[a-z0-9_]+\s+(.+)$/);
    if (m) x = m[1].trim();
    const d = x.match(/^(.+?)\s+default\s+.+$/i);
    if (d) x = d[1].trim();
    return x;
  };
  for (const f of files) {
    const t = stripSqlComments(readFileSync(join(MIG_DIR, f), 'utf8'));
    if (!/create_sale_v2/.test(t)) continue;
    for (const m of t.matchAll(/DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(?:public\.)?create_sale_v2\s*\(([^;]*?)\)\s*;/gi)) {
      const types = splitTopSql(m[1]).filter((p) => p.trim()).map((p) => normType(p));
      active.delete(types.join(','));
    }
    const tNoCall = t.replace(/create_sale_v2\s*\(/i, 'create_sale_v2_NOCALL(');
    if (/\bDROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(?:public\.)?create_sale_v2\s*(;|--|$)/im.test(tNoCall)) {
      if (active.size > 1) throw new Error(`${f}: DROP sin calificar con ${active.size} firmas activas — 42725 determinista`);
      active.clear();
    }
    for (const m of t.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/gi)) {
      const types = splitTopSql(m[1]).filter((p) => p.trim()).map((p) => normType(p));
      active.set(types.join(','), { file: f, argList: m[1] });
    }
  }
  return active;
}

const activeSigs = activeSignatures(migFiles);

let latest: string | null = null;
let latestSql: string | null = null;
for (const f of migFiles) {
  const t = readFileSync(join(MIG_DIR, f), 'utf8');
  const code = stripSqlComments(t);
  if (/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(/i.test(code)) {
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

// la firma ACTIVA única es la referencia del contrato (la última migración
// puede contener una definición válida y AÚN así quedar un overload legado)
if (activeSigs.size !== 1) {
  throw new Error(
    'firmas ACTIVAS de create_sale_v2 tras la secuencia: ' + activeSigs.size +
    ' — ' + [...activeSigs.values()].map((v) => v.file).join(', '),
  );
}
const activeDef = [...activeSigs.values()][0];
const sigMatch = latestSql?.match(
  /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(([\s\S]*?)\)\s*RETURNS/i,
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

  test('T1: la secuencia HISTÓRICA de migraciones deja UNA sola firma ACTIVA de create_sale_v2 (anti-PGRST203/42725)', () => {
    expect(
      activeSigs.size,
      `overloads residuales: ${[...activeSigs.entries()].map(([k, v]) => v.file + ' (' + k.split(',').length + ' args)').join(' + ')} — PostgreSQL conserva la firma anterior ante un CREATE OR REPLACE con argumentos distintos (lección 42725 del 2026-10-24)`,
    ).toBe(1);
    // la firma activa debe ser la última escrita: si no, hay una definición
    // más antigua viva que la última (falso verde si solo se mira la última)
    expect(activeDef.file).toBe(latest);
    const defCount = (
      latestSql?.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_sale_v2\s*\(/gi) ?? []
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

// ─── ADNEGOCIO-3BR-001 (2026-12-25) — P2 Codex «Check the accumulated
// function signatures»: la sonda REAL contra árboles de fixtures controlados
// (RISK_SCAN_REPO). Matriz exigida por la misión: firma única correcta,
// CREATE OR REPLACE conservando overload, eliminación explícita, dos firmas
// incompatibles, orden histórico, parámetro enviado inexistente, DEFAULT
// perdido, y el FALSO POSITIVO de inspeccionar solo la última migración.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const SCANNER = join(repoRoot, 'scripts', 'quality', 'risk-scan.mjs');

function runR29Probe(repoRoot2: string): { risk_still_open: boolean; note: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, RISK_SCAN_REPO: repoRoot2 };
  delete env.RISK_SCAN_REPO_CACHE;
  const out = execFileSync('node', [SCANNER, '--probe', 'R-29'], { encoding: 'utf8', env, timeout: 60_000 });
  const report = JSON.parse(out);
  const c = report.checks.find((x: { id: string }) => x.id === 'R-29');
  if (!c) throw new Error('sonda R-29 ausente');
  return { risk_still_open: !!c.risk_still_open, note: c.note as string };
}

const ROUTE_OK = `const t = 1;
export async function POST(req: Request) {
  await supabase.rpc('create_sale_v2', {
    p_store_id: 'a',
    p_seller_id: 'b',
    p_items: [],
    ...(cond ? { p_optional: 'x' } : {}),
  });
  return Response.json({ ok: true });
}
`;
const ROUTE_EXTRA_KEY = `const t = 1;
export async function POST(req: Request) {
  await supabase.rpc('create_sale_v2', {
    p_store_id: 'a',
    p_seller_id: 'b',
    p_items: [],
    p_removed_key: 1,
  });
  return Response.json({ ok: true });
}
`;

function writeR29Repo(root: string, migrations: Array<[string, string]>, routes?: { checkout?: string; sync?: string }) {
  // aislamiento entre casos: cada fixture parte de un árbol LIMPIO
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, 'supabase', 'migrations'), { recursive: true });
  for (const [name, sql] of migrations) writeFileSync(join(root, 'supabase', 'migrations', name), sql);
  mkdirSync(join(root, 'docs', 'quality', 'business-rules'), { recursive: true });
  writeFileSync(
    join(root, 'docs', 'quality', 'business-rules', 'risk-register.json'),
    JSON.stringify({
      version: '1.0-fixture', updated: '2026-12-25',
      vocabulary: {
        status: ['OPEN', 'IN_PROGRESS', 'IN_REVIEW', 'SOLVED', 'VERIFIED', 'ACCEPTED'],
        klass: ['AUTO', 'HUMAN', 'HYBRID'],
        severity: ['CRITICO', 'ALTO', 'MEDIO', 'BAJO'],
        owner: ['agente-diario', 'propietario'],
      },
      risks: [{ id: 'R-29', title: 'fixture', status: 'IN_REVIEW' }],
    }),
  );
  writeFileSync(join(root, 'docs', 'quality', 'business-rules', 'RISK-REGISTER.md'), '# REGISTRO (fixture)\n\nRiesgos: R-29. (1 sondas)\n');
  const routeCheckout = routes?.checkout ?? ROUTE_OK;
  const routeSync = routes?.sync ?? `const v2Payload = { p_store_id: 'a', p_seller_id: 'b', p_items: [] };\nexport const POST = 1;\n`;
  mkdirSync(join(root, 'src', 'app', 'api', 'pos', 'checkout'), { recursive: true });
  mkdirSync(join(root, 'src', 'app', 'api', 'sync', 'batch'), { recursive: true });
  writeFileSync(join(root, 'src', 'app', 'api', 'pos', 'checkout', 'route.ts'), routeCheckout);
  writeFileSync(join(root, 'src', 'app', 'api', 'sync', 'batch', 'route.ts'), routeSync);
}

// firma base con 4 parámetros (3 obligatorios + 1 con DEFAULT)
const SIG_A = (extra = '') =>
  `CREATE OR REPLACE FUNCTION public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional${extra} text DEFAULT 'x') RETURNS void LANGUAGE sql AS $$ BEGIN END $$;`;
// firma B: MISMO cuerpo, un argumento MÁS → para PostgreSQL es OTRA función
const SIG_B = `CREATE OR REPLACE FUNCTION public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text DEFAULT 'x', p_extra text DEFAULT 'y') RETURNS void LANGUAGE sql AS $$ BEGIN END $$;`;

describe('CP-SYS-004 (R-29) — firmas ACUMULADAS: sonda real contra fixtures (P2 Codex ronda 2)', () => {
  let root: string;
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'r29-acc-')); });
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });

  test('FX1: firma única correcta (antigua y nueva con MISMA firma, en orden) → VERDE', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', SIG_A()],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  test('FX2: CREATE OR REPLACE conservando el overload anterior (falso verde si solo se mira la última) → ROJA', () => {
    // la ÚLTIMA migración tiene UNA definición impecable; la anterior vive
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', SIG_B], // firma distinta = overload añadido
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
    expect(r.note).toMatch(/firmas ACTIVAS de create_sale_v2 tras la secuencia de migraciones: 2/);
  });

  test('FX3: eliminación EXPLÍCITA del overload previo (DROP calificado) → VERDE', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text);\n` + SIG_B],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  test('FX3b: DROP calificado con NOMBRES p_* (PostgreSQL matchea por tipos) también retira la firma → VERDE', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text);\n` + SIG_A()],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  // ── Ronda 3 (ADNEGOCIO-4BR): P2 Codex «Parse CASCADE when replaying function
  // drops» — un DROP FUNCTION válido con sufijo CASCADE/RESTRICT debe retirar
  // la firma del replay igual que uno sin sufijo ──

  test('FX3c. ronda 3: DROP calificado con CASCADE que elimina la ÚLTIMA firma (sin reemplazo) → ROJA (el replay anterior la daba por viva: falso verde)', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000002_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text) CASCADE;\n`],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
    expect(r.note).toMatch(/firmas ACTIVAS de create_sale_v2 tras la secuencia de migraciones: 0/);
  });

  test('FX3d. ronda 3: DROP calificado con CASCADE + firma NUEVA (DEFAULTs correctos) → VERDE (el drop retiró la legada)', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000002_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text) CASCADE;\n` + SIG_B],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  test('FX3e. ronda 3: DROP calificado con RESTRICT también retira la firma → VERDE', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000002_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text) RESTRICT;\n` + SIG_A()],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  test('FX3f. ronda 3: DROP SIN paréntesis con CASCADE (una firma activa) → retira y la firma nueva queda VERDE', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000002_b.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2 CASCADE;\n` + SIG_B],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });

  test('FX4: dos firmas activas incompatibles (sin drop) → ROJA', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', SIG_B],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
  });

  test('FX5: parámetro enviado que YA NO existe en la firma activa → ROJA', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
    ], { checkout: ROUTE_EXTRA_KEY });
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
    expect(r.note).toMatch(/p_removed_key/);
  });

  test('FX6: parámetro opcional que PIERDE su DEFAULT → ROJA', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', `CREATE OR REPLACE FUNCTION public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_optional text) RETURNS void LANGUAGE sql AS $$ BEGIN END $$;`],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
    expect(r.note).toMatch(/p_optional sin DEFAULT/);
  });

  test('FX7: drop SIN calificar con DOS firmas activas → ROJA (42725 determinista del stream)', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', SIG_A()],
      ['20260102000001_b.sql', SIG_B],
      ['20260103000001_c.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2;\n` + SIG_A()],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(true);
    expect(r.note).toMatch(/DROP FUNCTION sin calificar con 2 firmas activas/);
  });

  test('FX8: drop SIN calificar con UNA firma activa → VERDE (válido en PostgreSQL)', () => {
    writeR29Repo(root, [
      ['20260101000001_a.sql', `DROP FUNCTION IF EXISTS public.create_sale_v2;\n` + SIG_A()],
    ]);
    const r = runR29Probe(root);
    expect(r.risk_still_open).toBe(false);
  });
});
