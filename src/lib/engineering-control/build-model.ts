/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Constructor del read model.
 *
 * Orquesta la lectura de las fuentes canónicas y produce el modelo validado
 * (Zod) del centro de control. Determinista: mismas fuentes + mismo árbol →
 * mismo modelo (salvo meta.generatedAt/sourceCommit, que son procedencia).
 *
 * Fail-closed: cualquier fuente ilegible, malformada o con referencias
 * cruzadas rotas (vista/OI inexistente) aborta la generación con error
 * explícito — nunca se genera un modelo «a medias».
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
  EngineeringControlModelSchema,
  type EngineeringControlModel,
  type MapComponent,
  type OpenItem,
  type RiskItem,
  type RiskSummary,
} from './schema';
import {
  parseGovernanceSnapshot,
  parseOpenItems,
  parseReadinessDimensions,
  parseRoadmap,
  parseViewRegistry,
} from './parsers';
import {
  COMPONENT_SEEDS,
  EDGE_SEEDS,
  MAP_LAYERS,
  computeComponentHealth,
  findUnknownViews,
} from './map-model';
import { METRIC_SERIES, MISSION_HISTORY, QUALITY_FIGURES } from './history';

export const GENERATOR_VERSION = 3;

/** Fuentes canónicas leídas por la generación. */
export const SOURCE_PATHS = {
  openItems: 'docs/governance/OPEN-ITEMS.md',
  productReadiness: 'docs/governance/PRODUCT-READINESS.md',
  qualityBaseline: 'docs/governance/QUALITY-BASELINE.md',
  productStatus: 'docs/governance/PRODUCT-STATUS.md',
  governanceReadme: 'docs/governance/README.md',
  roadmap: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md',
  riskRegisterJson: 'docs/quality/business-rules/risk-register.json',
  riskRegisterMd: 'docs/quality/business-rules/RISK-REGISTER.md',
  domainMatrix: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md',
  dataAccessMap: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md',
  viewRegistry: 'src/config/viewRegistry.ts',
} as const;

/**
 * Clasificación de proyección de cada fuente (corrección hallazgo Codex
 * 2026-12-23: «Keep projected content in sync before marking hashes fresh»).
 *
 * 'hashOnly' = el modelo NO deriva valores del texto de la fuente; solo
 * registra su hash para detectar modificaciones sin regenerar. Los valores
 * que representa viven en constantes mantenidas manualmente:
 *   - QUALITY-BASELINE.md / PRODUCT-STATUS.md → history.ts
 *     (METRIC_SERIES, MISSION_HISTORY, QUALITY_FIGURES)
 *   - DOMAIN-MATRIX.md / DATA-ACCESS-MAP.md → map-model.ts
 *     (COMPONENT_SEEDS, EDGE_SEEDS)
 * Un hash vigente de una fuente 'hashOnly' NO certifica que esa proyección
 * manual siga reflejando el documento: el Resumen la excluye de la afirmación
 * «Frescura verificada» y muestra la limitación de forma permanente.
 *
 * Toda fuente NUEVA debe clasificarse aquí de forma explícita: si el modelo la
 * parsea y proyecta su contenido, es 'derived' (fuera del set); si solo se
 * hashea, se añade al set junto a la prueba de clasificación.
 */
export const HASH_ONLY_SOURCES: ReadonlySet<keyof typeof SOURCE_PATHS> = new Set<
  keyof typeof SOURCE_PATHS
>(['qualityBaseline', 'productStatus', 'domainMatrix', 'dataAccessMap']);

/**
 * Patrones de secreto vetados en el modelo generado (auto-chequeo). Mismo
 * convenio que scripts/quality/risk-scan.mjs: prefijo + cuantificador de
 * longitud, de modo que el patrón NO puede coincidir consigo mismo (la lista
 * de detección no es un secreto).
 */
const SECRET_PATTERNS: RegExp[] = [
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /sbp_[A-Za-z0-9_]{20,}/,
  /sb_publishable__[A-Za-z0-9_]{20,}/,
  /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9[A-Za-z0-9._-]{20,}/,
  /AIza[A-Za-z0-9_-]{20,}/,
];

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export interface BuildModelOptions {
  /** Directorio raíz del repo (por defecto, cwd). */
  repoRoot?: string;
  /** SHA del commit fuente (si no se pasa, se intenta git rev-parse). */
  sourceCommit?: string;
  /** Timestamp de generación (inyectable para tests). */
  generatedAt?: string;
}

function readSource(repoRoot: string, relPath: string): string {
  const full = path.join(repoRoot, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Fuente canónica ausente: ${relPath}`);
  }
  return fs.readFileSync(full, 'utf8');
}

function gitHeadSha(repoRoot: string): string {
  try {
    const gitPath = path.join(repoRoot, '.git');
    const stat = fs.statSync(gitPath);
    let isWorktree = false;
    let worktreeGitdir = gitPath;
    if (stat.isFile()) {
      // Worktree vinculado: .git es un fichero «gitdir: /ruta/.git/worktrees/X».
      const content = fs.readFileSync(gitPath, 'utf8').trim();
      isWorktree = content.startsWith('gitdir:');
      if (isWorktree) worktreeGitdir = content.replace('gitdir:', '').trim();
    }
    // En worktrees vinculados las refs viven en el .git principal (dos niveles arriba).
    const candidates = isWorktree
      ? [worktreeGitdir, path.resolve(worktreeGitdir, '../..')]
      : [worktreeGitdir];
    const headRef = fs.readFileSync(path.join(worktreeGitdir, 'HEAD'), 'utf8').trim();
    if (headRef.startsWith('ref:')) {
      const refPath = headRef.slice(4).trim();
      for (const dir of candidates) {
        const refFile = path.join(dir, refPath);
        if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim();
      }
      // Packed-refs (ref compactada): se resuelve por git si está disponible.
      return resolveViaGitCommand(repoRoot);
    }
    return headRef;
  } catch {
    return resolveViaGitCommand(repoRoot);
  }
}

function resolveViaGitCommand(repoRoot: string): string {
  const { execFileSync } = require('child_process') as typeof import('child_process');
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No se pudo determinar el SHA del commit fuente (.git/HEAD)');
  }
}

// ─── Inventario del árbol (determinista por SHA) ──────────────────────────────

function listApiRouteFiles(repoRoot: string): string[] {
  const base = path.join(repoRoot, 'src/app/api');
  const results: string[] = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') results.push(path.relative(repoRoot, full).replace(/\\/g, '/'));
    }
  };
  if (fs.existsSync(base)) walk(base);
  return results.sort();
}

function listApiRouteFamilies(routeFiles: string[]): Array<{ family: string; routes: number }> {
  const families = new Map<string, number>();
  for (const file of routeFiles) {
    const rel = file.replace('src/app/api/', '');
    const family = rel.split('/')[0] ?? 'raíz';
    families.set(family, (families.get(family) ?? 0) + 1);
  }
  return [...families.entries()]
    .map(([family, routes]) => ({ family, routes }))
    .sort((a, b) => b.routes - a.routes || a.family.localeCompare(b.family));
}

function listDomainServices(repoRoot: string): string[] {
  const base = path.join(repoRoot, 'src/server');
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function countMigrations(repoRoot: string): number {
  const base = path.join(repoRoot, 'supabase/migrations');
  if (!fs.existsSync(base)) return 0;
  return fs.readdirSync(base).filter((f) => f.endsWith('.sql')).length;
}

// ─── Riesgos ──────────────────────────────────────────────────────────────────

const RiskRegisterJsonSchema = z.object({
  version: z.string(),
  updated: z.string(),
  risks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      rule: z.string(),
      severity: z.string(),
      klass: z.string(),
      status: z.string(),
      priority: z.string(),
      owner: z.string(),
      last_action: z.string(),
      evidence: z.array(z.string()),
    })
  ),
});

function buildRisks(registerJson: unknown, riskRegisterMd: string): {
  risks: RiskItem[];
  summary: RiskSummary;
} {
  const parsed = RiskRegisterJsonSchema.safeParse(registerJson);
  if (!parsed.success) {
    throw new Error(`risk-register.json no valida contra el esquema: ${parsed.error.issues[0]?.message ?? 'error'}`);
  }
  const register = parsed.data;
  // Vocabulario COMPLETO del RISK-REGISTER.md («Estado»: OPEN → IN_PROGRESS →
  // IN_REVIEW → SOLVED → VERIFIED | ACCEPTED). IN_PROGRESS/IN_REVIEW son estados
  // legítimos del ciclo (p. ej. R-20 IN_REVIEW en #1901): rechazarlos aquí
  // rompería la generación del read model cada vez que un riesgo entra en
  // revisión — el estado se conserva como cadena y NO cuenta como «open».
  const validStatuses = new Set(['VERIFIED', 'OPEN', 'IN_PROGRESS', 'IN_REVIEW', 'SOLVED', 'ACCEPTED']);
  const risks: RiskItem[] = register.risks.map((r) => {
    if (!validStatuses.has(r.status)) {
      throw new Error(`risk-register.json: estado desconocido «${r.status}» en ${r.id}`);
    }
    return {
      id: r.id,
      title: r.title,
      rule: r.rule,
      severity: r.severity,
      klass: r.klass,
      status: r.status as RiskItem['status'],
      priority: r.priority,
      owner: r.owner,
      lastAction: r.last_action,
      evidence: r.evidence,
    };
  });
  const open = risks.filter((r) => r.status === 'OPEN');
  // El recuento de sondas se cita en la cabecera del MD de la versión vigente
  // ("… (20 sondas)"); la primera aparición del documento es la versión actual.
  const probesMatch = riskRegisterMd.match(/\((\d+) sondas\)/);
  const summary: RiskSummary = {
    version: register.version,
    updated: register.updated,
    total: risks.length,
    verified: risks.filter((r) => r.status === 'VERIFIED').length,
    open: open.length,
    solved: risks.filter((r) => r.status === 'SOLVED').length,
    accepted: risks.filter((r) => r.status === 'ACCEPTED').length,
    openAuto: open.filter((r) => r.klass === 'AUTO').length,
    openHuman: open.filter((r) => r.klass === 'HUMAN').length,
    openHybrid: open.filter((r) => r.klass === 'HYBRID').length,
    probes: probesMatch ? parseInt(probesMatch[1], 10) : 0,
  };
  return { risks, summary };
}

// ─── Modelo principal ─────────────────────────────────────────────────────────

export function buildEngineeringControlModel(options: BuildModelOptions = {}): EngineeringControlModel {
  const repoRoot = options.repoRoot ?? process.cwd();
  const read = (p: string) => readSource(repoRoot, p);

  const sources = {
    openItems: read(SOURCE_PATHS.openItems),
    productReadiness: read(SOURCE_PATHS.productReadiness),
    qualityBaseline: read(SOURCE_PATHS.qualityBaseline),
    productStatus: read(SOURCE_PATHS.productStatus),
    governanceReadme: read(SOURCE_PATHS.governanceReadme),
    roadmap: read(SOURCE_PATHS.roadmap),
    riskRegisterJson: read(SOURCE_PATHS.riskRegisterJson),
    riskRegisterMd: read(SOURCE_PATHS.riskRegisterMd),
    domainMatrix: read(SOURCE_PATHS.domainMatrix),
    dataAccessMap: read(SOURCE_PATHS.dataAccessMap),
    viewRegistry: read(SOURCE_PATHS.viewRegistry),
  };

  // ── Parseo (cada fallo aborta con contexto) ──
  let openItems: OpenItem[];
  let executive;
  try {
    const parsed = parseOpenItems(sources.openItems);
    openItems = parsed.items;
    executive = parsed.executive;
  } catch (err) {
    throw new Error(`OPEN-ITEMS: ${(err as Error).message}`);
  }

  let dimensions;
  try {
    dimensions = parseReadinessDimensions(sources.productReadiness);
  } catch (err) {
    throw new Error(`PRODUCT-READINESS: ${(err as Error).message}`);
  }

  let roadmap;
  try {
    roadmap = parseRoadmap(sources.roadmap);
  } catch (err) {
    throw new Error(`ROADMAP: ${(err as Error).message}`);
  }

  const registryViews = parseViewRegistry(sources.viewRegistry);
  if (registryViews.length === 0) throw new Error('viewRegistry: no se extrajo ninguna vista');

  const snapshot = parseGovernanceSnapshot(sources.governanceReadme);

  let risks: RiskItem[];
  let riskSummary: RiskSummary;
  try {
    const built = buildRisks(JSON.parse(sources.riskRegisterJson), sources.riskRegisterMd);
    risks = built.risks;
    riskSummary = built.summary;
  } catch (err) {
    throw new Error(`RISK-REGISTER: ${(err as Error).message}`);
  }

  // ── Cruce de referencias (fail-closed) ──
  // 1) Toda vista citada en el mapa debe existir en el registry.
  const unknownViews = findUnknownViews(COMPONENT_SEEDS, registryViews);
  if (unknownViews.length > 0) {
    throw new Error(`Mapa: vistas inexistentes en viewRegistry → ${unknownViews.join(', ')}`);
  }
  // 2) Todo OI citado en el mapa debe existir en OPEN-ITEMS.
  const knownItemIds = new Set(openItems.map((i) => i.id));
  const unknownItems: string[] = [];
  for (const seed of COMPONENT_SEEDS) {
    for (const oi of seed.openItems ?? []) {
      if (!knownItemIds.has(oi)) unknownItems.push(`${seed.id}: ${oi}`);
    }
  }
  if (unknownItems.length > 0) {
    throw new Error(`Mapa: OIs inexistentes en OPEN-ITEMS → ${unknownItems.join(', ')}`);
  }
  // 3) Todo riesgo citado en el mapa debe existir en el registro.
  const knownRiskIds = new Set(risks.map((r) => r.id));
  const unknownRisks: string[] = [];
  for (const seed of COMPONENT_SEEDS) {
    for (const r of seed.risks ?? []) {
      if (!knownRiskIds.has(r)) unknownRisks.push(`${seed.id}: ${r}`);
    }
  }
  if (unknownRisks.length > 0) {
    throw new Error(`Mapa: riesgos inexistentes en RISK-REGISTER → ${unknownRisks.join(', ')}`);
  }
  // 4) Los OIs referenciados por PRODUCT-READINESS deben existir (referencia
  //    informativa: una referencia externa no rompe el modelo pero se informa).
  const missingDimRefs = dimensions.flatMap((d) =>
    d.openItems.filter((oi) => !knownItemIds.has(oi)).map((oi) => `${d.key}: ${oi}`)
  );
  if (missingDimRefs.length > 0) {
    throw new Error(`PRODUCT-READINESS: OIs referenciados inexistentes → ${missingDimRefs.join(', ')}`);
  }

  // ── Enriquecimiento cruzado ──
  // OI → dimensiones afectadas (inverso de la columna «Ítem OPEN»).
  const dimsByItem = new Map<string, string[]>();
  for (const dim of dimensions) {
    for (const oi of dim.openItems) {
      dimsByItem.set(oi, [...(dimsByItem.get(oi) ?? []), dim.key]);
    }
  }
  for (const item of openItems) {
    item.affectedDimensions = dimsByItem.get(item.id) ?? [];
  }

  // Mapa: salud computada + OI → componentes (inverso).
  const riskById = new Map(risks.map((r) => [r.id, r]));
  const components: MapComponent[] = COMPONENT_SEEDS.map((seed) => {
    const linked = (seed.openItems ?? [])
      .map((id) => openItems.find((i) => i.id === id))
      .filter((i): i is OpenItem => Boolean(i));
    return {
      id: seed.id,
      layer: seed.layer,
      domain: seed.domain,
      title: seed.title,
      description: seed.description,
      health: computeComponentHealth(seed, linked),
      views: seed.views ?? [],
      apiRoutes: seed.apiRoutes ?? [],
      services: seed.services ?? [],
      dataDependencies: seed.dataDependencies ?? [],
      openItems: seed.openItems ?? [],
      risks: (seed.risks ?? []).map((id) => riskById.get(id)?.id ?? id),
      tests: seed.tests,
      evidence: seed.evidence ?? [],
      domainState: seed.domainState,
      source: seed.source,
    };
  });
  for (const item of openItems) {
    item.mapComponents = components.filter((c) => c.openItems.includes(item.id)).map((c) => c.id);
  }

  // ── Inventario medido del árbol ──
  const apiRouteFiles = listApiRouteFiles(repoRoot);
  const domainServices = listDomainServices(repoRoot);
  const migrations = countMigrations(repoRoot);
  // Los servicios citados en el mapa deben existir en src/server (los citados
  // como familias de ruta NO aplican).
  const knownServices = new Set(domainServices);
  const unknownServices = COMPONENT_SEEDS.flatMap((seed) =>
    (seed.services ?? []).filter((s) => !knownServices.has(s)).map((s) => `${seed.id}: ${s}`)
  );
  if (unknownServices.length > 0) {
    throw new Error(`Mapa: servicios inexistentes en src/server → ${unknownServices.join(', ')}`);
  }

  const productMap = {
    layers: MAP_LAYERS.map((layer) => ({
      ...layer,
      components: components.filter((c) => c.layer === layer.id).map((c) => c.id),
    })),
    components,
    edges: EDGE_SEEDS,
    inventory: {
      viewsInRegistry: registryViews.length,
      apiRoutes: apiRouteFiles.length,
      apiRouteFamilies: listApiRouteFamilies(apiRouteFiles),
      domainServices,
      migrations,
    },
  };

  // ── Meta + procedencia ──
  const sourceCommit = options.sourceCommit ?? gitHeadSha(repoRoot);
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  const modelDraft = {
    meta: {
      generatedAt,
      sourceCommit,
      generatorVersion: GENERATOR_VERSION,
      sources: Object.entries(SOURCE_PATHS).map(([key, relPath]) => {
        const hashOnly = HASH_ONLY_SOURCES.has(key as keyof typeof SOURCE_PATHS);
        return {
          path: relPath,
          sha256: sha256(sources[key as keyof typeof sources]),
          // Solo las 'derived' se leen Y parsean al modelo; las 'hashOnly'
          // únicamente se leen para calcular su hash.
          parsedOk: !hashOnly,
          projection: (hashOnly ? 'hashOnly' : 'derived') as 'hashOnly' | 'derived',
        };
      }),
      // Nota: `patterns` se deja VACÍO aquí para no auto-contener los patrones
      // del chequeo (el escaneo se hace sobre el JSON serializado del draft).
      secretScan: { passed: true, patterns: [] },
    },
    executive,
    openItems,
    risks,
    riskSummary,
    dimensions,
    missions: roadmap.missions,
    roadmapVocabulary: roadmap.vocabulary,
    map: productMap,
    metrics: METRIC_SERIES,
    missionHistory: MISSION_HISTORY,
    qualityBaseline: QUALITY_FIGURES,
    snapshot: {
      date: snapshot.date,
      sha: snapshot.sha,
      source: { doc: 'docs/governance/README.md', section: 'Fotografía de referencia' },
    },
  };

  // ── Auto-chequeo de secretos (fail-closed sobre el JSON serializado) ──
  // La cita truncada «AIzaSy…» de OI-007/R-35 (evidencia documental del
  // hallazgo histórico) NO casa con el patrón: exige 20+ caracteres de clave.
  const serialized = JSON.stringify(modelDraft);
  const leaked = SECRET_PATTERNS.filter((pattern) => pattern.test(serialized));
  if (leaked.length > 0) {
    throw new Error(
      `Auto-chequeo de secretos: patrones detectados en el modelo → ${leaked.map((p) => p.source).join(' | ')}`
    );
  }
  modelDraft.meta.secretScan = { passed: true, patterns: [] };

  // ── Validación Zod del modelo completo ──
  const validated = EngineeringControlModelSchema.safeParse(modelDraft);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    throw new Error(
      `El modelo generado no valida el esquema en «${issue?.path.join('.')}»: ${issue?.message}`
    );
  }
  return validated.data;
}

/**
 * Serialización canónica estable (claves ordenadas) para --check.
 * Se excluyen los campos de PROCEDENCIA volátil (meta.generatedAt y
 * meta.sourceCommit): el SHA del commit solo puede registrarse ANTES de
 * commitear el propio artefacto, por lo que compararlo haría imposible que
 * el JSON commiteado coincida con su propio commit. El --check compara el
 * CONTENIDO derivado de las fuentes, que es lo que debe estar sincronizado.
 */
export function serializeModelForComparison(model: EngineeringControlModel): string {
  const { meta, ...rest } = model;
  const comparable = {
    ...rest,
    meta: { ...meta, generatedAt: 'EXCLUDED', sourceCommit: 'EXCLUDED' },
  };
  return JSON.stringify(sortKeys(comparable));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    const result: Record<string, unknown> = {};
    for (const [key, val] of entries) result[key] = sortKeys(val);
    return result;
  }
  return value;
}
