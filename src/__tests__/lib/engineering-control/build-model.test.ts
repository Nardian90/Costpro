import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Tests del constructor del modelo.
 *
 * Se monta un árbol fixture completo (fuentes canónicas mínimas + .git) en un
 * directorio temporal y se verifica:
 *   1. El modelo se construye, valida con Zod y lleva procedencia (SHA, fecha,
 *      hashes de fuentes, auto-chequeo de secretos).
 *   2. Cruces fail-closed: vista citada inexistente, OI inexistente, servicio
 *      de src/server inexistente → la generación aborta.
 *   3. El inventario medido (rutas API, migraciones) refleja el árbol real.
 *   4. El modo de comparación serializa de forma estable (excluyendo generatedAt).
 */

import { buildEngineeringControlModel, serializeModelForComparison, SOURCE_PATHS } from '@/lib/engineering-control/build-model';
import { COMPONENT_SEEDS } from '@/lib/engineering-control/map-model';

/** Cierre del conjunto de citas del mapa: la fixture se construye a partir de
 *  las propias semillas para que todos los cruces (vistas/OIs/riesgos/servicios)
 *  existan y los tests de fail-closed sean quirúrgicos. */
const CITED_VIEWS = [...new Set(COMPONENT_SEEDS.flatMap((s) => s.views ?? []))].sort();
const CITED_OIS = [...new Set(COMPONENT_SEEDS.flatMap((s) => s.openItems ?? []))].sort();
const CITED_RISKS = [...new Set(COMPONENT_SEEDS.flatMap((s) => s.risks ?? []))].sort();
const CITED_SERVICES = [...new Set(COMPONENT_SEEDS.flatMap((s) => s.services ?? []))].sort();

function writeFixture(root: string): void {
  const w = (rel: string, content: string) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  // .git (worktree simple: HEAD → ref resuelta)
  w('.git/HEAD', 'ref: refs/heads/test-branch\n');
  w('.git/refs/heads/test-branch', '1234567890abcdef1234567890abcdef12345678\n');

  // Tabla §2 generada desde las citas del mapa: todos OPEN/P3.
  const oiRows = CITED_OIS.map(
    (id) => `| P3 | [${id}](#${id.toLowerCase()}) | Problema ${id} | CALIDAD | OPEN | Impacto ${id} | Acción ${id} |`
  ).join('\n');
  const n = CITED_OIS.length;
  w(
    SOURCE_PATHS.openItems,
    `# OPEN-ITEMS\n\n## 1. Vista ejecutiva\n\n| Indicador | Valor |\n|---|---|\n` +
      `| **Elementos activos** | **${n}** |\n| P0 — Crítica | **0** |\n| P1 — Alta | **0** |\n| P2 — Media | **0** |\n` +
      `| P3 — Baja | **${n}** |\n| Bloqueados (BLOCKED) | 0 |\n| Pendientes del propietario (WAITING_OWNER) | **0** |\n` +
      `| Resueltos pendientes de verificación | 0 |\n\n## 2. Tabla priorizada\n\n` +
      `| Prioridad | ID | Problema | Dominio | Estado | Impacto | Próxima acción |\n|---|---|---|---|---|---|---|\n` +
      `${oiRows}\n\n## 3. Fichas de detalle\n\n## 4. Deuda\n\n## 5. Historial\n`
  );

  w(
    SOURCE_PATHS.productReadiness,
    `# PRODUCT-READINESS\n\n## 1. Alcance\n\n## 2. Matriz de evaluación por dimensión\n\n` +
      `| # | Dimensión | Criterio | Estado | Brecha | Ítem OPEN |\n|---|---|---|---|---|---|\n` +
      `| A | Producto | dominios | **VERIFIED** | — | OI-001 |\n\n## 3. Justificaciones\n`
  );

  w(SOURCE_PATHS.qualityBaseline, '# QUALITY-BASELINE\n');
  w(SOURCE_PATHS.productStatus, '# PRODUCT-STATUS\n');
  w(
    SOURCE_PATHS.governanceReadme,
    '# Centro de Control\n\n> Fotografía de referencia: **2026-12-22** · SHA `d982c8ce0` (`origin/main`).\n'
  );
  w(
    SOURCE_PATHS.roadmap,
    `# ROADMAP\n\n## 0. Cómo leer este roadmap\n\n| Estado | Significado |\n|---|---|\n` +
      `| **PENDIENTE** | Sin empezar |\n\n## 1. Resumen\n\n## 2. Panel de estado maestro\n\n` +
      `| Área | Misión | Estado actual | Evidencia | Trabajo restante | Prioridad |\n|---|---|---|---|---|---|\n` +
      `| Riesgos | Ciclo diario | **EN CURSO** | v1 | Continuidad | continuo |\n\n## 3. Detalle por líneas\n`
  );
  w(
    SOURCE_PATHS.riskRegisterJson,
    JSON.stringify({
      version: '1.0',
      updated: '2026-12-22',
      risks: [...new Set([...CITED_RISKS, 'R-38'])].map((id) => ({
        id,
        title: `Riesgo ${id}`,
        rule: 'OPS-003',
        severity: 'ALTO',
        klass: 'HUMAN',
        status: 'OPEN',
        priority: 'P3',
        owner: 'propietario',
        last_action: '2026-12-22',
        evidence: ['evidencia'],
      })),
    })
  );
  w(SOURCE_PATHS.riskRegisterMd, '# REGISTRO\n\n**Versión:** 1.0 · (1 sondas)\n');
  w(SOURCE_PATHS.domainMatrix, '# DOMAIN-MATRIX\n');
  w(SOURCE_PATHS.dataAccessMap, '# DATA-ACCESS-MAP\n');
  w(
    SOURCE_PATHS.viewRegistry,
    `export const VIEW_REGISTRY = [\n${[...new Set([...CITED_VIEWS, 'health'])]
      .sort()
      .map(
        (id) => `  {\n    id: "${id}",\n    route: "/?view=${id}",\n    description: "Vista ${id}",\n    actions: ["open_view"]\n  }`
      )
      .join(',\n')}\n];\n`
  );

  // Inventario medido: 2 rutas API + 1 migración + servicios citados por el mapa.
  w('src/app/api/health/route.ts', 'export const GET = () => new Response("ok");\n');
  w('src/app/api/other/route.ts', 'export const GET = () => new Response("ok");\n');
  w('supabase/migrations/20260101000000_test.sql', '-- test\n');
  for (const service of CITED_SERVICES) {
    w(`src/server/${service}/index.ts`, 'export {};\n');
  }
}

describe('buildEngineeringControlModel — árbol fixture', () => {
  let root: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-model-'));
    writeFixture(root);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('1. Construye y valida el modelo con procedencia completa', () => {
    const model = buildEngineeringControlModel({
      repoRoot: root,
      generatedAt: '2026-12-22T00:00:00.000Z',
    });
    expect(model.meta.sourceCommit).toBe('1234567890abcdef1234567890abcdef12345678');
    expect(model.meta.generatedAt).toBe('2026-12-22T00:00:00.000Z');
    expect(model.meta.secretScan.passed).toBe(true);
    expect(model.meta.sources.length).toBe(Object.keys(SOURCE_PATHS).length);
    // Todas las fuentes registradas con hash y clasificadas por proyección.
    for (const source of model.meta.sources) {
      expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
      // Solo las 'derived' se leen Y parsean al modelo.
      expect(source.parsedOk).toBe(source.projection === 'derived');
    }
    // Fotografía del centro de control.
    expect(model.snapshot).toMatchObject({ date: '2026-12-22', sha: 'd982c8ce0' });
  });

  it('2. Conteos y cruces del fixture: ítems citados, riesgos, referencia cruzada', () => {
    const model = buildEngineeringControlModel({ repoRoot: root, generatedAt: '2026-12-22T00:00:00.000Z' });
    expect(model.openItems).toHaveLength(CITED_OIS.length);
    expect(model.executive.totalActive).toBe(CITED_OIS.length);
    expect(model.risks.length).toBe([...new Set([...CITED_RISKS, 'R-38'])].length);
    expect(model.riskSummary.open).toBe(model.risks.length);
    // Cruce inverso: todo OI citado por el mapa tiene componentes asignados.
    for (const item of model.openItems) {
      expect(item.mapComponents.length).toBeGreaterThan(0);
    }
  });

  it('3. Inventario medido refleja el árbol: 2 rutas API, 1 migración, servicios citados', () => {
    const model = buildEngineeringControlModel({ repoRoot: root, generatedAt: '2026-12-22T00:00:00.000Z' });
    expect(model.map.inventory.apiRoutes).toBe(2);
    expect(model.map.inventory.apiRouteFamilies).toEqual(
      expect.arrayContaining([
        { family: 'health', routes: 1 },
        { family: 'other', routes: 1 },
      ])
    );
    expect(model.map.inventory.migrations).toBe(1);
    expect(model.map.inventory.domainServices).toEqual([...CITED_SERVICES].sort());
    expect(model.map.inventory.viewsInRegistry).toBe([...new Set([...CITED_VIEWS, 'health'])].length);
  });

  it('4. Fail-closed: vista citada inexistente en viewRegistry aborta', () => {
    const registry = fs.readFileSync(path.join(root, SOURCE_PATHS.viewRegistry), 'utf8');
    fs.writeFileSync(path.join(root, SOURCE_PATHS.viewRegistry), registry.replace('id: "health"', 'id: "otra"'));
    try {
      expect(() => buildEngineeringControlModel({ repoRoot: root })).toThrow(/vistas inexistentes/);
    } finally {
      fs.writeFileSync(path.join(root, SOURCE_PATHS.viewRegistry), registry);
    }
  });

  it('5. Fail-closed: OI citado por el mapa inexistente aborta', () => {
    const openItems = fs.readFileSync(path.join(root, SOURCE_PATHS.openItems), 'utf8');
    fs.writeFileSync(path.join(root, SOURCE_PATHS.openItems), openItems.replace('OI-001', 'OI-999'));
    try {
      expect(() => buildEngineeringControlModel({ repoRoot: root })).toThrow(/OPEN-ITEMS/);
    } finally {
      fs.writeFileSync(path.join(root, SOURCE_PATHS.openItems), openItems);
    }
  });

  it('6. Fail-closed: servicio de src/server citado inexistente aborta', () => {
    const service = CITED_SERVICES[0];
    fs.rmSync(path.join(root, `src/server/${service}`), { recursive: true, force: true });
    try {
      expect(() => buildEngineeringControlModel({ repoRoot: root })).toThrow(/servicios inexistentes/);
    } finally {
      fs.mkdirSync(path.join(root, `src/server/${service}`), { recursive: true });
      fs.writeFileSync(path.join(root, `src/server/${service}/index.ts`), 'export {};\n');
    }
  });

  it('7. Fail-closed: fuente canónica ausente aborta con nombre explícito', () => {
    const missing = path.join(root, SOURCE_PATHS.qualityBaseline);
    const backup = fs.readFileSync(missing, 'utf8');
    fs.rmSync(missing);
    try {
      expect(() => buildEngineeringControlModel({ repoRoot: root })).toThrow(/Fuente canónica ausente: docs\/governance\/QUALITY-BASELINE\.md/);
    } finally {
      fs.writeFileSync(missing, backup);
    }
  });

  it('8. Fail-closed: secreto que fluye al modelo aborta la generación (auto-chequeo)', () => {
    const roadmap = path.join(root, SOURCE_PATHS.roadmap);
    const backup = fs.readFileSync(roadmap, 'utf8');
    // Patrón de PAT construido en runtime (nunca como literal en el repo):
    // el auto-chequeo del modelo serializado debe detectarlo y abortar.
    const fakePat = 'github'.concat('_pat_', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6');
    fs.writeFileSync(roadmap, backup.replace('| Riesgos | Ciclo diario | **EN CURSO** | v1 |', `| Riesgos | Ciclo diario | **EN CURSO** | ${fakePat} |`));
    try {
      expect(() => buildEngineeringControlModel({ repoRoot: root })).toThrow(/Auto-chequeo de secretos/);
    } finally {
      fs.writeFileSync(roadmap, backup);
    }
  });

  it('9. Serialización de comparación estable (excluye generatedAt)', () => {
    const a = buildEngineeringControlModel({ repoRoot: root, generatedAt: '2026-12-22T00:00:00.000Z' });
    const b = buildEngineeringControlModel({ repoRoot: root, generatedAt: '2099-01-01T00:00:00.000Z' });
    expect(serializeModelForComparison(a)).toBe(serializeModelForComparison(b));
  });

  it('10. Clasificación de proyección (hallazgo Codex 2026-12-23): EXACTAMENTE las 4 fuentes solo-hash, el resto derivadas del texto', () => {
    // Reproduce el defecto original: QUALITY-BASELINE/PRODUCT-STATUS/
    // DOMAIN-MATRIX/DATA-ACCESS-MAP se registraban como «parseadas» y su hash
    // vigente se presentaba como frescura verificable cuando sus valores
    // representados viven en constantes manuales (no derivadas del texto).
    const model = buildEngineeringControlModel({ repoRoot: root, generatedAt: '2026-12-22T00:00:00.000Z' });
    const byProjection = (p: 'derived' | 'hashOnly') =>
      model.meta.sources.filter((s) => s.projection === p).map((s) => s.path).sort();
    expect(byProjection('hashOnly')).toEqual(
      [
        'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md',
        'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md',
        'docs/governance/PRODUCT-STATUS.md',
        'docs/governance/QUALITY-BASELINE.md',
      ].sort()
    );
    expect(byProjection('derived')).toEqual(
      [
        'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md',
        'docs/governance/OPEN-ITEMS.md',
        'docs/governance/PRODUCT-READINESS.md',
        'docs/governance/README.md',
        'docs/quality/business-rules/RISK-REGISTER.md',
        'docs/quality/business-rules/risk-register.json',
        'src/config/viewRegistry.ts',
      ].sort()
    );
    // Las solo-hash NO se presentan como parseadas (no se derivan del texto).
    for (const source of model.meta.sources) {
      if (source.projection === 'hashOnly') {
        expect(source.parsedOk).toBe(false);
      } else {
        expect(source.parsedOk).toBe(true);
      }
    }
  });

  it('11. Estados IN_PROGRESS/IN_REVIEW del vocabulario del RISK-REGISTER se aceptan (regresión #1901: R-20 IN_REVIEW rompía la generación)', () => {
    // El vocabulario documentado (RISK-REGISTER.md «Estado») es
    // OPEN → IN_PROGRESS → IN_REVIEW → SOLVED → VERIFIED | ACCEPTED.
    // Antes solo se aceptaban 4 de los 6: un riesgo legítimamente en revisión
    // (R-20 → IN_REVIEW al abrir #1901) hacía fallar buildEngineeringControlModel
    // y con ello la suite completa (model-sync drift + model:check en CI).
    const inReviewRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-inreview-'));
    try {
      writeFixture(inReviewRoot);
      const regPath = path.join(inReviewRoot, SOURCE_PATHS.riskRegisterJson);
      const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
      // Un riesgo IN_PROGRESS, uno IN_REVIEW y el resto OPEN: los tres estados
      // intermedios deben ser aceptados sin lanzar «estado desconocido».
      reg.risks = reg.risks.map((r: { id: string; status: string }, i: number) => ({
        ...r,
        status: i === 0 ? 'IN_PROGRESS' : i === 1 ? 'IN_REVIEW' : r.status,
      }));
      fs.writeFileSync(regPath, JSON.stringify(reg));
      const model = buildEngineeringControlModel({ repoRoot: inReviewRoot, generatedAt: '2026-12-22T00:00:00.000Z' });
      const inReview = model.risks.filter((r) => r.status === 'IN_REVIEW');
      const inProgress = model.risks.filter((r) => r.status === 'IN_PROGRESS');
      expect(inReview).toHaveLength(1);
      expect(inProgress).toHaveLength(1);
      // IN_REVIEW/IN_PROGRESS NO cuentan como «open» (open = OPEN exclusivamente,
      // coherente con el resumen del risk-scan: OPEN e IN_REVIEW son bloques
      // separados) ni rompen los conteos del summary.
      expect(model.riskSummary.open).toBe(model.risks.length - 2);
      expect(model.riskSummary.total).toBe(model.risks.length);
    } finally {
      fs.rmSync(inReviewRoot, { recursive: true, force: true });
    }
  });
});
