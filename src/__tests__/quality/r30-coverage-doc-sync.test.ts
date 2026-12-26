/**
 * R-30 (OPS-001) — Sincronía exacta config↔documento de umbrales de cobertura.
 *
 * P2 Codex #1912 (comentario 5055506807): la sonda anterior buscaba los 10
 * números de `vitest.config.ts` por PRESENCIA GLOBAL en el documento
 * (`doc.includes(n + "%")`), sin asociarlos a su ámbito. Si `src/services`
 * cambiaba de 30% a 40% y el 40% ya aparecía en una fila global o de
 * cost-engine, la comprobación daba un FALSO VERDE y R-30 reportaba el
 * documento como sincronizado.
 *
 * Este test adversarial demuestra:
 *   T0 — el falso verde original: la lógica VIEJA (presencia global) pasa
 *        sobre un doc desincronizado y la NUEVA (fila↔ámbito) lo detecta;
 *   T1 — config y doc correctos → verde (repo real y fixture);
 *   T2 — cambio aislado de un ámbito (config) sin actualizar el doc → rojo;
 *   T3 — intercambio de porcentajes entre ámbitos (todos los números
 *        siguen presentes en el doc) → rojo;
 *   T4 — fila ausente / duplicada / ambigua → rojo;
 *   T5 — documento y JSON (registro) divergentes → rojo cuando corresponda;
 *   T6 — integración: la sonda real del escáner (RISK_SCAN_REPO) reproduce
 *        el falso verde y el verde legítimo;
 *   T7 — unitarias de los parsers (comentarios TS, ámbitos dinámicos,
 *        columnas posicionales, cita de 80% histórica vs vigente).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, afterAll } from 'vitest';
import {
  parseVitestThresholds,
  parseDocCoverageTable,
  compareCoverageDoc,
} from '../../../scripts/quality/lib/r30-coverage-doc-sync.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..', '..');
const SCANNER = join(REPO, 'scripts', 'quality', 'risk-scan.mjs');

// ─── Contenidos base (los del repo real, verdes hoy) ─────────────────────────
const REAL_CONFIG = readFileSync(join(REPO, 'vitest.config.ts'), 'utf8');
const REAL_DOC = readFileSync(join(REPO, 'docs', 'branch-protection.md'), 'utf8');

// Fixture sintético mínimo con la misma semántica (para mutaciones controladas).
const CONFIG = (overrides: Record<string, { lines: number; functions: number }> = {}) => {
  const base: Record<string, { lines: number; functions: number }> = {
    'src/services/**': { lines: 30, functions: 30 },
    'src/lib/cost-engine/**': { lines: 40, functions: 40 },
    'src/app/api/**': { lines: 50, functions: 45 },
    ...overrides,
  };
  const scopes = Object.entries(base)
    .map(([s, m]) => `      '${s}': { lines: ${m.lines}, functions: ${m.functions} },`)
    .join('\n');
  return `export default {
  test: {},
  coverage: {
    thresholds: {
      global: { lines: 50, functions: 40, branches: 40, statements: 45 },
${scopes}
    },
  },
};
`;
};

const DOC = (rows: Array<{ scope: string; cells: string[] }> = [
  { scope: 'Global', cells: ['≥50%', '≥40%', '≥40%', '≥45%'] },
  { scope: '`src/services/**`', cells: ['≥30%', '≥30%', '—', '—'] },
  { scope: '`src/lib/cost-engine/**`', cells: ['≥40%', '≥40%', '—', '—'] },
  { scope: '`src/app/api/**`', cells: ['≥50%', '≥45%', '—', '—'] },
]) => `# Branch protection

## 4. Umbrales de cobertura — sincronizados con \`vitest.config.ts\`

| Ámbito | Lines | Functions | Branches | Statements |
|---|---|---|---|---|
${rows.map((r) => `| ${r.scope} | ${r.cells.join(' | ')} |`).join('\n')}

Cualquier cambio de umbrales DEBE actualizar esta tabla.
`;

const REGISTER = (evidence: string[] = [
  'FIX 2026-12-25: umbrales REALES de vitest.config.ts (global 50/40/40/45; services 30/30; cost-engine 40/40; api 50/45)',
]) => JSON.stringify({
  version: 'fixture',
  vocabulary: {
    status: ['OPEN', 'IN_PROGRESS', 'IN_REVIEW', 'SOLVED', 'VERIFIED', 'ACCEPTED'],
    klass: ['AUTO', 'HUMAN', 'HYBRID'],
  },
  risks: [{ id: 'R-30', status: 'IN_REVIEW', klass: 'AUTO', evidence }],
});

/** Réplica EXACTA de la lógica vieja de la sonda (presencia global). */
const oldProbeLogic = (config: string, doc: string): boolean => {
  const m = config.match(/global:\s*\{\s*lines:\s*(\d+),\s*functions:\s*(\d+),\s*branches:\s*(\d+),\s*statements:\s*(\d+)/);
  const svc = config.match(/'src\/services\/\*\*':\s*\{\s*lines:\s*(\d+),\s*functions:\s*(\d+)/);
  const ce = config.match(/'src\/lib\/cost-engine\/\*\*':\s*\{\s*lines:\s*(\d+),\s*functions:\s*(\d+)/);
  const api = config.match(/'src\/app\/api\/\*\*':\s*\{\s*lines:\s*(\d+),\s*functions:\s*(\d+)/);
  const nums = m && svc && ce && api
    ? [m[1], m[2], m[3], m[4], svc[1], svc[2], ce[1], ce[2], api[1], api[2]]
    : null;
  return !!nums && nums.every((n) => doc.includes(n + '%'));
};

function runScannerProbe(root: string): { r30: { ok: boolean; risk_still_open: boolean; note: string } } {
  const out = execFileSync('node', [SCANNER, '--probe', 'R-30'], {
    encoding: 'utf8',
    env: { ...process.env, RISK_SCAN_REPO: root },
    timeout: 60_000,
  });
  const report = JSON.parse(out);
  const r30 = report.checks.find((c: { id: string }) => c.id === 'R-30');
  if (!r30) throw new Error('la sonda R-30 no aparece en el informe del escáner');
  return { r30 };
}

const tmpRoots: string[] = [];
function makeFixture(config: string, doc: string, register?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'r30-probe-'));
  tmpRoots.push(root);
  mkdirSync(join(root, 'docs', 'branch-protection.md', '..'), { recursive: true });
  mkdirSync(join(root, 'docs', 'quality', 'business-rules'), { recursive: true });
  writeFileSync(join(root, 'vitest.config.ts'), config);
  writeFileSync(join(root, 'docs', 'branch-protection.md'), doc);
  writeFileSync(join(root, 'docs', 'quality', 'business-rules', 'risk-register.json'), register ?? REGISTER());
  writeFileSync(join(root, 'docs', 'quality', 'business-rules', 'RISK-REGISTER.md'), '# Registro (fixture)\n\nR-30.\n');
  return root;
}
afterAll(() => { for (const r of tmpRoots) rmSync(r, { recursive: true, force: true }); });

describe('R-30 — sincronía fila↔ámbito de umbrales (P2 Codex #1912)', () => {
  it('T0. ADVERSARIAL: falso verde de la lógica vieja (presencia global) vs detección de la nueva', () => {
    // Escenario EXACTO del hallazgo: src/services cambia de 30 a 40 en la
    // config; el doc NO se actualiza (sigue documentando 30 para services).
    // El 40% ya existe en el documento (fila de cost-engine) → la lógica
    // vieja da verde; la nueva debe dar rojo.
    const config = CONFIG({ 'src/services/**': { lines: 40, functions: 40 } });
    const docStale = DOC(); // aún dice services ≥30%

    expect(oldProbeLogic(config, docStale)).toBe(true); // ← el falso verde original
    const r = compareCoverageDoc({ config, doc: docStale, register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/src\/services\/\*\*: lines documentado=30% vs config=40%/);
  });

  it('T1. config y doc correctos → verde (fixture y repo real)', () => {
    const r = compareCoverageDoc({ config: CONFIG(), doc: DOC(), register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
    // Repo real (regresión del estado actual):
    const realReg = JSON.parse(readFileSync(join(REPO, 'docs/quality/business-rules/risk-register.json'), 'utf8'));
    const real = compareCoverageDoc({ config: REAL_CONFIG, doc: REAL_DOC, register: realReg });
    expect(real.ok).toBe(true);
  });

  it('T2. cambio aislado de un ámbito sin actualizar el doc → rojo', () => {
    const r = compareCoverageDoc({ config: CONFIG({ 'src/lib/cost-engine/**': { lines: 45, functions: 40 } }), doc: DOC(), register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/src\/lib\/cost-engine\/\*\*: lines documentado=40% vs config=45%/);
  });

  it('T3. intercambio de porcentajes entre ámbitos → rojo (todos los números siguen presentes)', () => {
    // Se intercambian los Lines de services y api: el doc contiene TODOS los
    // números que la config usa — presencia global seguiría dando verde.
    const docSwapped = DOC([
      { scope: 'Global', cells: ['≥50%', '≥40%', '≥40%', '≥45%'] },
      { scope: '`src/services/**`', cells: ['≥50%', '≥30%', '—', '—'] },
      { scope: '`src/lib/cost-engine/**`', cells: ['≥40%', '≥40%', '—', '—'] },
      { scope: '`src/app/api/**`', cells: ['≥30%', '≥45%', '—', '—'] },
    ]);
    const config = CONFIG();
    expect(oldProbeLogic(config, docSwapped)).toBe(true); // el viejo no lo ve
    const r = compareCoverageDoc({ config, doc: docSwapped, register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/src\/services\/\*\*: lines documentado=50% vs config=30%/);
    expect(r.problems.join(' ')).toMatch(/src\/app\/api\/\*\*: lines documentado=30% vs config=50%/);
  });

  it('T4a. fila ausente → rojo', () => {
    const docMissingRow = DOC([
      { scope: 'Global', cells: ['≥50%', '≥40%', '≥40%', '≥45%'] },
      { scope: '`src/services/**`', cells: ['≥30%', '≥30%', '—', '—'] },
      { scope: '`src/app/api/**`', cells: ['≥50%', '≥45%', '—', '—'] },
    ]);
    const r = compareCoverageDoc({ config: CONFIG(), doc: docMissingRow, register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/cost-engine.*SIN fila propia/);
  });

  it('T4b. fila duplicada → rojo', () => {
    const docDup = DOC([
      { scope: 'Global', cells: ['≥50%', '≥40%', '≥40%', '≥45%'] },
      { scope: '`src/services/**`', cells: ['≥30%', '≥30%', '—', '—'] },
      { scope: '`src/services/**`', cells: ['≥30%', '≥30%', '—', '—'] },
      { scope: '`src/lib/cost-engine/**`', cells: ['≥40%', '≥40%', '—', '—'] },
      { scope: '`src/app/api/**`', cells: ['≥50%', '≥45%', '—', '—'] },
    ]);
    const r = compareCoverageDoc({ config: CONFIG(), doc: docDup, register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/src\/services\/\*\* con 2 filas DUPLICADAS/);
  });

  it('T4c. fila ambigua (ámbito que no existe en la config) → rojo', () => {
    const docAmbiguous = DOC([
      { scope: 'Global', cells: ['≥50%', '≥40%', '≥40%', '≥45%'] },
      { scope: '`src/lib/**`', cells: ['≥30%', '≥30%', '—', '—'] }, // ≠ src/lib/cost-engine/**
      { scope: '`src/lib/cost-engine/**`', cells: ['≥40%', '≥40%', '—', '—'] },
      { scope: '`src/app/api/**`', cells: ['≥50%', '≥45%', '—', '—'] },
    ]);
    const r = compareCoverageDoc({ config: CONFIG(), doc: docAmbiguous, register: JSON.parse(REGISTER()) });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/fila documental «`src\/lib\/\*\*`» SIN ámbito correspondiente/);
    expect(r.problems.join(' ')).toMatch(/src\/services\/\*\*.*SIN fila propia/);
  });

  it('T5. documento y JSON divergentes → rojo cuando corresponda; verde cuando la cita está al día', () => {
    // El registro cita umbrales VIEJOS mientras la config (y el doc) avanzaron:
    const regViejo = JSON.parse(REGISTER([
      'FIX: umbrales REALES de vitest.config.ts (global 55/40/40/45; services 30/30; cost-engine 40/40; api 50/45)',
    ]));
    const r1 = compareCoverageDoc({ config: CONFIG(), doc: DOC(), register: regViejo });
    expect(r1.ok).toBe(false);
    expect(r1.problems.join(' ')).toMatch(/cita global=55\/40\/40\/45 pero la config viva es 50\/40\/40\/45/);

    // Cita al día (la del registro real actual) → sin problema:
    const r2 = compareCoverageDoc({ config: CONFIG(), doc: DOC(), register: JSON.parse(REGISTER()) });
    expect(r2.ok).toBe(true);

    // Registro sin cita de umbrales → el sub-chequeo no aplica (cuando NO corresponde):
    const regSinCita = { risks: [{ id: 'R-30', status: 'IN_REVIEW', evidence: ['doc re-sincronizado el 2026-12-25'] }] };
    const r3 = compareCoverageDoc({ config: CONFIG(), doc: DOC(), register: regSinCita });
    expect(r3.ok).toBe(true);
  });

  it('T6. integración con la sonda real del escáner (RISK_SCAN_REPO)', () => {
    // Verde legítimo:
    const okRoot = makeFixture(CONFIG(), DOC());
    const green = runScannerProbe(okRoot);
    expect(green.r30.risk_still_open).toBe(false);
    expect(green.r30.note).toMatch(/todas las filas coinciden/);

    // Falso verde del hallazgo: la sonda del escáner debe encenderse.
    const staleRoot = makeFixture(CONFIG({ 'src/services/**': { lines: 40, functions: 40 } }), DOC());
    const red = runScannerProbe(staleRoot);
    expect(red.r30.risk_still_open).toBe(true);
    expect(red.r30.note).toMatch(/src\/services\/\*\*: lines documentado=30% vs config=40%/);
  });

  it('T7. unitarias de los parsers y del chequeo heredado de 80%', () => {
    // Parser de config: comentarios dentro del bloque no rompen la lectura.
    const configConComentarios = `export default {
  coverage: {
    // FIX-CI (2026-08-06): comentario histórico con 80% dentro.
    thresholds: {
      global: { lines: 50, functions: 40, branches: 40, statements: 45 }, // global
      // 'src/services/**': { lines: 99, functions: 99 }, // comentado: NO cuenta
      'src/services/**': { lines: 30, functions: 30 },
    },
  },
};
`;
    const parsed = parseVitestThresholds(configConComentarios);
    expect(parsed).not.toBeNull();
    expect(parsed!.global).toEqual({ lines: 50, functions: 40, branches: 40, statements: 45 });
    expect(Object.keys(parsed!.scopes)).toEqual(['src/services/**']);
    expect(parsed!.scopes['src/services/**']).toEqual({ lines: 30, functions: 30 });

    // Parser de tabla: cabecera y columnas posicionales.
    const table = parseDocCoverageTable(DOC());
    expect(table).not.toBeNull();
    expect(table!.columns).toEqual(['lines', 'functions', 'branches', 'statements']);
    expect(table!.rows).toHaveLength(4);

    // La mención HISTÓRICA de 80% (cita explicativa) no enciende; una
    // afirmación vigente de ≥80% sí.
    const docHistorico = DOC() + '\n> La versión anterior declaraba ≥80% (obsoleta).\n';
    const rHist = compareCoverageDoc({ config: CONFIG(), doc: docHistorico });
    expect(rHist.ok).toBe(true);
    const docVigente = DOC().replace('| Global | ≥50%', '| Global | ≥80%');
    const rVig = compareCoverageDoc({ config: CONFIG(), doc: docVigente });
    expect(rVig.ok).toBe(false);
    expect(rVig.problems.join(' ')).toMatch(/80%/);

    // Sin tabla / sin thresholds → rojo con mensaje claro.
    expect(compareCoverageDoc({ config: 'export default {};', doc: DOC() }).ok).toBe(false);
    expect(compareCoverageDoc({ config: CONFIG(), doc: '# Sin tabla\n' }).ok).toBe(false);
  });
});
