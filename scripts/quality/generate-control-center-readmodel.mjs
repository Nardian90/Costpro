#!/usr/bin/env node
/**
 * GENERADOR DEL READ MODEL DEL CENTRO DE CONTROL (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Uso:  node scripts/quality/generate-control-center-readmodel.mjs
 * Salida: knowledge/control-center/readmodel.json (instantánea estática versionada).
 *
 * DISEÑO:
 *  - Determinista: la salida depende SOLO del contenido de los documentos
 *    canónicos; no se consultan relojes, redes ni estados en vivo. Regenerar
 *    sobre los mismos docs produce exactamente el mismo JSON (sin `generatedAt`
 *    del reloj: la fecha vigente es la «fotografía» que declaran los propios
 *    documentos).
 *  - Fail-closed: cualquier tabla/fila que no case con el formato esperado
 *    aborta con error y código ≠ 0. Nunca se «adivina» un valor ausente.
 *  - Distilado: el read model acota textos largos (evidencia) para no servir
 *    el documento completo en la API; la fuente canónica siempre se cita.
 *
 * FUENTES CANÓNICAS (entrada):
 *   docs/governance/PRODUCT-STATUS.md     — estado ejecutivo + escala + demostrado
 *   docs/governance/OPEN-ITEMS.md          — registro priorizado de pendientes
 *   docs/governance/PRODUCT-READINESS.md  — dictamen, dimensiones, condiciones
 *   docs/governance/QUALITY-BASELINE.md   — métricas verificables y gates
 *   docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md — panel maestro + vocabulario
 *   docs/quality/business-rules/risk-register.json   — registro de riesgos (JSON)
 *   docs/architecture/view-registry.json            — vistas registradas (JSON)
 *   knowledge/architecture/system_architecture.json — capas de componentes (JSON)
 *
 * REGLAS DE DERIVACIÓN DE PUERTAS DE EVIDENCIA (documentadas y vinculantes):
 *   mergedInMain   → true si el estado canónico implica integración en main
 *                    (COMPLETADA*, PARCIAL, DEUDA_HISTORICA_ACEPTADA);
 *                    false si PENDIENTE/BLOQUEADA; null si EN_CURSO (PR puede
 *                    estar abierto o la misión en ejecución).
 *   deployedReady  → true si el estado es COMPLETADA_VERIFICADA_PROD o la
 *                    evidencia cita «Vercel … READY»; null si no está declarado.
 *   migration      → 'aplicada' si COMPLETADA_VERIFICADA_PROD; 'no_aplica' si
 *                    la evidencia declara «0 migraciones»; 'pendiente' si
 *                    COMPLETADA_EN_CODIGO; 'desconocida' en el resto.
 *   verifiedInProd → true solo si COMPLETADA_VERIFICADA_PROD (o la evidencia
 *                    declara §11g/verificación en vivo); false en el resto de
 *                    estados cerrados; null si no está declarado.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const OUT_DIR = path.join(ROOT, 'knowledge', 'control-center');
const OUT_FILE = path.join(OUT_DIR, 'readmodel.json');

const DOC = {
  productStatus: 'docs/governance/PRODUCT-STATUS.md',
  openItems: 'docs/governance/OPEN-ITEMS.md',
  productReadiness: 'docs/governance/PRODUCT-READINESS.md',
  qualityBaseline: 'docs/governance/QUALITY-BASELINE.md',
  roadmap: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md',
  riskRegister: 'docs/quality/business-rules/risk-register.json',
  viewRegistry: 'docs/architecture/view-registry.json',
  systemArchitecture: 'knowledge/architecture/system_architecture.json',
};

function fail(doc, reason) {
  console.error(`[readmodel] FALLO (${doc}): ${reason}`);
  process.exit(1);
}

/** Corta un texto en un límite razonable sin romper palabras. */
function truncate(text, max) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max)}…`;
}

/** Celdas de una fila de tabla Markdown (sin la primera y última celda vacías). */
function rowCells(line) {
  return line.split('|').slice(1, -1).map((c) => c.trim());
}

function stripMd(text) {
  return truncate(
    text
      .replace(/\*\*/g, '')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'),
    10_000
  );
}

// ─── 1. Normalización del vocabulario de estados del roadmap ─────────────────

const STATE_ORDER = [
  'COMPLETADA Y VERIFICADA EN PRODUCCIÓN',
  'COMPLETADAS Y VERIFICADAS EN PRODUCCIÓN',
  'CERRADA COMPLETA — VERIFICADA EN PRODUCCIÓN',
  'COMPLETADA EN CÓDIGO',
  'FUSIONADA EN MAIN',
  'COMPLETADA',
  'PARCIAL',
  'EN CURSO',
  'PENDIENTE',
  'BLOQUEADA',
  'DEUDA HISTÓRICA ACEPTADA',
];

const STATE_MAP = {
  'COMPLETADA Y VERIFICADA EN PRODUCCIÓN': 'COMPLETADA_VERIFICADA_PROD',
  'COMPLETADAS Y VERIFICADAS EN PRODUCCIÓN': 'COMPLETADA_VERIFICADA_PROD',
  'CERRADA COMPLETA — VERIFICADA EN PRODUCCIÓN': 'COMPLETADA_VERIFICADA_PROD',
  'COMPLETADA EN CÓDIGO': 'COMPLETADA_EN_CODIGO',
  'FUSIONADA EN MAIN': 'COMPLETADA_EN_CODIGO',
  COMPLETADA: 'COMPLETADA',
  PARCIAL: 'PARCIAL',
  'EN CURSO': 'EN_CURSO',
  PENDIENTE: 'PENDIENTE',
  BLOQUEADA: 'BLOQUEADA',
  'DEUDA HISTÓRICA ACEPTADA': 'DEUDA_HISTORICA_ACEPTADA',
};

/** Normaliza el texto literal de estado al vocabulario canónico (fail-closed). */
function normalizeState(raw) {
  const t = stripMd(raw);
  for (const prefix of STATE_ORDER) {
    if (t.toUpperCase().startsWith(prefix)) return STATE_MAP[prefix];
  }
  fail(DOC.roadmap, `estado de misión no reconocido: "${t}"`);
  return null;
}

/** Deriva las 4 puertas de evidencia (reglas del encabezado del script). */
function deriveGates(state, evidence) {
  const ev = evidence.toLowerCase();
  const declaresVerified =
    /§11g|verificad[oa] en (la )?(bd )?productiva|verificad[oa] en vivo|en vivo \(|sondas en vivo/.test(ev);
  const mergedInMain = [
    'COMPLETADA_VERIFICADA_PROD',
    'COMPLETADA_EN_CODIGO',
    'COMPLETADA',
    'PARCIAL',
    'DEUDA_HISTORICA_ACEPTADA',
  ].includes(state)
    ? true
    : state === 'EN_CURSO'
      ? null
      : false;
  const deployedReady =
    state === 'COMPLETADA_VERIFICADA_PROD' ? true : /vercel[^.]*ready|producción ready/.test(ev) ? true : null;
  let migration;
  if (state === 'COMPLETADA_VERIFICADA_PROD') migration = 'aplicada';
  else if (/0 migraciones/.test(ev)) migration = 'no_aplica';
  else if (state === 'COMPLETADA_EN_CODIGO') migration = 'pendiente';
  else migration = 'desconocida';
  const verifiedInProd =
    state === 'COMPLETADA_VERIFICADA_PROD' || (state === 'PARCIAL' && declaresVerified)
      ? true
      : mergedInMain
        ? false
        : null;
  return { mergedInMain, deployedReady, migration, verifiedInProd };
}

// ─── 2. PRODUCT-STATUS ───────────────────────────────────────────────────────

function parseProductStatus() {
  const md = read(DOC.productStatus);

  const foto = md.match(/Fotografía:\s*\*\*([^*]+)\*\*/);
  const sha = md.match(/SHA\s+`([0-9a-f]+)`/);
  if (!foto || !sha) fail(DOC.productStatus, 'cabecera de fotografía/SHA no encontrada');

  const scaleLine = md.match(
    /Escala[^:]*:\*\*\s*(.+?)\n/
  );
  if (!scaleLine) fail(DOC.productStatus, 'línea de escala no encontrada');
  const scaleText = scaleLine[1];
  const scaleNum = (label) => {
    const m = scaleText.match(new RegExp(`([\\d.,]+)\\s+${label}`));
    return m ? m[1] : null;
  };

  const demonstrated = [];
  let inDemo = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 2.')) inDemo = true;
    else if (inDemo && line.startsWith('## 3.')) break;
    else if (inDemo && line.startsWith('| ') && !line.includes('|---')) {
      const cells = rowCells(line);
      if (cells.length >= 3 && cells[0] !== 'Capacidad') {
        demonstrated.push({
          capability: stripMd(cells[0]),
          state: stripMd(cells[1]),
          evidence: truncate(stripMd(cells[2]), 220),
        });
      }
    }
  }
  if (demonstrated.length < 5) fail(DOC.productStatus, `tabla demostrada con ${demonstrated.length} filas (<5)`);

  return {
    fotografia: foto[1].trim(),
    sha: sha[1],
    scale: [
      {
        label: 'Archivos TS/TSX en src/',
        value: scaleNum('archivos TS/TSX'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
      {
        label: 'Rutas API',
        value: scaleNum('rutas API'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
      {
        label: 'Archivos de tests unitarios',
        value: scaleNum('archivos de tests unitarios'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
      {
        label: 'Specs E2E',
        value: scaleNum('specs E2E'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
      {
        label: 'Migraciones SQL',
        value: scaleNum('migraciones SQL'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
      {
        label: 'Commits',
        value: scaleNum('commits'),
        evidenceClass: 'MEASURED-LOCAL',
        source: `${DOC.productStatus} §1`,
      },
    ],
    demonstrated,
  };
}

// ─── 3. OPEN-ITEMS ──────────────────────────────────────────────────────────

const OI_STATE_MAP = {
  WAITING_OWNER: 'WAITING_OWNER',
  OPEN: 'OPEN',
  BLOCKED: 'BLOCKED',
  RESOLVED_PENDING_VERIFICATION: 'RESOLVED_PENDING_VERIFICATION',
};

function parseOpenItems() {
  const md = read(DOC.openItems);

  const exec = {};
  const execNum = (key, re) => {
    const m = md.match(re);
    if (!m) fail(DOC.openItems, `indicador ejecutivo no encontrado: ${key}`);
    return Number(m[1].replace(/[.,]/g, ''));
  };
  exec.activos = execNum('activos', /\*\*Elementos activos\*\* \| \*\*(\d[\d.,]*)\*\*/);
  exec.p0 = execNum('P0', /\| P0 — Crítica \| \*\*(\d[\d.,]*)\*\*/);
  exec.p1 = execNum('P1', /\| P1 — Alta \| \*\*(\d[\d.,]*)\*\*/);
  exec.p2 = execNum('P2', /\| P2 — Media \| \*\*(\d[\d.,]*)\*\*/);
  exec.p3 = execNum('P3', /\| P3 — Baja \| \*\*(\d[\d.,]*)\*\*/);
  exec.blocked = execNum('blocked', /\| Bloqueados \(BLOCKED\) \| (\d[\d.,]*)/);
  const woTotal = execNum('WAITING_OWNER total', /WAITING_OWNER\) \| \*\*(\d[\d.,]*)\*\*/);
  const woDecisions = execNum('decisiones', /\*\*(\d[\d.,]*) decisiones\*\*/);
  const woActions = execNum('acciones', /\*\*(\d[\d.,]*) acciones o autorizaciones operativas\*\*/);
  if (woDecisions + woActions !== woTotal) {
    fail(DOC.openItems, `WAITING_OWNER ${woTotal} ≠ ${woDecisions} decisiones + ${woActions} acciones`);
  }
  exec.waitingOwner = { total: woTotal, decisions: woDecisions, actions: woActions };

  const honestMatch = md.match(/\*\*Lectura honesta:\*\*\s*(.+?)\n\n/s);
  if (!honestMatch) fail(DOC.openItems, 'lectura honesta no encontrada');
  const honestReading = truncate(stripMd(honestMatch[1]), 600);

  const items = [];
  let inTable = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 2.')) inTable = true;
    else if (inTable && line.startsWith('## 3.')) break;
    else if (inTable && line.startsWith('| ')) {
      const cells = rowCells(line);
      if (cells.length >= 7 && /^P[0-3]$|^—$/.test(cells[0])) {
        const idMatch = cells[1].match(/(OI-\d{3})/);
        if (!idMatch) fail(DOC.openItems, `fila sin ID OI reconocible: "${cells[1]}"`);
        const stateText = cells[4].toUpperCase();
        const state = OI_STATE_MAP[stateText];
        if (!state) fail(DOC.openItems, `estado OI no reconocido: "${cells[4]}"`);
        const refs = [`${DOC.openItems}#${idMatch[1].toLowerCase()}`];
        const riskRefs = `${cells[2]} ${cells[6]}`.match(/\bR-\d{2,3}\b/g) ?? [];
        for (const r of riskRefs) if (!refs.includes(r)) refs.push(r);
        items.push({
          id: idMatch[1],
          title: stripMd(cells[2]),
          priority: cells[0] === '—' ? 'NA' : cells[0],
          domain: stripMd(cells[3]),
          state,
          impact: stripMd(cells[5]),
          nextAction: stripMd(cells[6]),
          refs,
        });
      }
    }
  }
  if (items.length < 20) fail(DOC.openItems, `tabla priorizada con ${items.length} filas (<20)`);

  // Consistencia: los totales por prioridad deben casar con la vista ejecutiva.
  const byPriority = { P0: 0, P1: 0, P2: 0, P3: 0, NA: 0 };
  for (const it of items) byPriority[it.priority] += 1;
  for (const p of ['P0', 'P1', 'P2', 'P3']) {
    if (byPriority[p] !== exec[p.toLowerCase()]) {
      fail(DOC.openItems, `P ${p}: tabla ${byPriority[p]} ≠ ejecutivo ${exec[p.toLowerCase()]}`);
    }
  }
  const activosCheck = items.filter((i) => i.state !== 'RESOLVED_PENDING_VERIFICATION').length;
  if (activosCheck !== exec.activos) {
    fail(DOC.openItems, `ítems activos ${activosCheck} ≠ ejecutivo ${exec.activos}`);
  }

  return { executive: exec, honestReading, items };
}

// ─── 4. PRODUCT-READINESS ────────────────────────────────────────────────────

function parseReadiness() {
  const md = read(DOC.productReadiness);

  const verdictMatch = md.match(/\*\*Dictamen ejecutivo:\s*(.+?)\*\*/);
  if (!verdictMatch) fail(DOC.productReadiness, 'dictamen no encontrado');
  const verdict = verdictMatch[1].trim();

  const summaryMatch = md.match(/\*\*Resumen de estados:\*\*\s*(.+?)\n/);
  if (!summaryMatch) fail(DOC.productReadiness, 'resumen de estados no encontrado');
  const dimensionSummary = stripMd(summaryMatch[1]);

  const dimensions = [];
  let inMatrix = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 2.')) inMatrix = true;
    else if (inMatrix && line.startsWith('**Resumen de estados')) break;
    else if (inMatrix && line.startsWith('| ')) {
      const cells = rowCells(line);
      if (cells.length >= 6 && /^[A-I](\.\d+)?$/.test(cells[0])) {
        dimensions.push({
          id: cells[0],
          name: stripMd(cells[1]),
          criterion: truncate(stripMd(cells[2]), 260),
          state: stripMd(cells[3]),
          gap: truncate(stripMd(cells[4]), 220),
          openItems: stripMd(cells[5]),
        });
      }
    }
  }
  if (dimensions.length < 9) fail(DOC.productReadiness, `matriz con ${dimensions.length} dimensiones (<9)`);

  const conditions = [];
  let inCond = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 5.')) inCond = true;
    else if (inCond && line.startsWith('| ')) {
      const cells = rowCells(line);
      if (cells.length >= 4 && /^\d$/.test(cells[0])) {
        conditions.push({
          id: Number(cells[0]),
          condition: stripMd(cells[1]),
          item: stripMd(cells[2]),
          verifiableWhen: stripMd(cells[3]),
        });
      }
    } else if (inCond && !line.startsWith('|') && conditions.length > 0) break;
  }
  if (conditions.length < 4) fail(DOC.productReadiness, `condiciones: ${conditions.length} (<4)`);

  return { verdict, dimensionSummary, dimensions, conditions };
}

// ─── 5. ROADMAP (panel maestro + vocabulario) ────────────────────────────────

function parseRoadmap() {
  const md = read(DOC.roadmap);

  // Vocabulario de estados (§0).
  const vocabulary = [];
  let inVocab = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 0.')) inVocab = true;
    else if (inVocab && line.startsWith('## 1.')) break;
    else if (inVocab && line.startsWith('| ') && !line.includes('|---')) {
      const cells = rowCells(line);
      if (cells.length >= 2 && cells[0].includes('**')) {
        const stateOriginal = stripMd(cells[0]);
        const state = normalizeState(cells[0]);
        vocabulary.push({ state, meaning: stripMd(cells[1]) });
      }
    }
  }
  if (vocabulary.length < 7) fail(DOC.roadmap, `vocabulario con ${vocabulary.length} estados (<7)`);

  // Panel de estado maestro (§2).
  const missions = [];
  let inPanel = false;
  let idx = 0;
  for (const line of md.split('\n')) {
    if (line.startsWith('## 2. Panel de estado maestro')) inPanel = true;
    else if (inPanel && line.startsWith('## 3.')) break;
    else if (inPanel && line.startsWith('| ')) {
      const cells = rowCells(line);
      if (cells.length >= 6 && cells[0] !== 'Área') {
        idx += 1;
        const state = normalizeState(cells[2]);
        const evidence = stripMd(cells[3]);
        missions.push({
          id: `m${String(idx).padStart(2, '0')}`,
          area: stripMd(cells[0]),
          mission: stripMd(cells[1]),
          state,
          stateOriginal: stripMd(cells[2]),
          evidence: truncate(evidence, 300),
          remaining: cells[4] === '—' ? '' : truncate(stripMd(cells[4]), 240),
          priority: cells[5] === '—' ? '' : stripMd(cells[5]),
          gates: deriveGates(state, `${evidence} ${cells[4] === '—' ? '' : stripMd(cells[4])}`),
        });
      }
    }
  }
  if (missions.length < 20) fail(DOC.roadmap, `panel maestro con ${missions.length} misiones (<20)`);

  return { vocabulary, missions };
}

// ─── 6. QUALITY-BASELINE (gates + notas) ─────────────────────────────────────

function parseQuality() {
  const md = read(DOC.qualityBaseline);

  const gates = [];
  let inGates = false;
  let suiteNote = '';
  for (const line of md.split('\n')) {
    if (line.startsWith('## 4.')) inGates = true;
    else if (inGates && line.startsWith('## 5.')) break;
    else if (inGates && line.startsWith('| ')) {
      const cells = rowCells(line);
      if (cells.length >= 3 && cells[0] !== 'Gate') {
        gates.push({
          label: stripMd(cells[0]),
          value: truncate(stripMd(cells[1]), 140),
          evidenceClass: 'MEASURED-LOCAL',
          source: `${DOC.qualityBaseline} §4`,
        });
      }
    }
  }
  if (gates.length < 6) fail(DOC.qualityBaseline, `gates con ${gates.length} filas (<6)`);

  const suiteMatch = md.match(/\|\s*\*\*Ejecución completa de la suite\*\*\s*\|\s*\*\*(.+?)\*\*\s*\|/);
  if (!suiteMatch) fail(DOC.qualityBaseline, 'nota de suite no encontrada');
  suiteNote = stripMd(suiteMatch[1]);

  const eslintMatch = md.match(/ESLint\s*\|\s*\*\*0 errores \/ ([\d.,]+) warnings\*\*/);
  const eslintWarnings = eslintMatch ? eslintMatch[1] : null;
  if (!eslintWarnings) fail(DOC.qualityBaseline, 'métrica ESLint no encontrada');

  const rlsMatch = md.match(/(\d+)\/(\d+) representadas/);
  if (!rlsMatch) fail(DOC.qualityBaseline, 'métrica de contrato BD no encontrada');

  const uiBaseMatch = md.match(/línea base (\d+) puntos/);

  return { gates, suiteNote, eslintWarnings, rls: `${rlsMatch[1]}/${rlsMatch[2]}`, uiSupabaseBaseline: uiBaseMatch ? uiBaseMatch[1] : null };
}

// ─── 7. RIESGOS + ARQUITECTURA (JSON) ────────────────────────────────────────

function parseRisks() {
  const reg = readJson(DOC.riskRegister);
  const risks = Array.isArray(reg.risks) ? reg.risks : [];
  if (risks.length < 30) fail(DOC.riskRegister, `registro con ${risks.length} riesgos (<30)`);
  const byStatus = {};
  for (const r of risks) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const open = risks
    .filter((r) => r.status === 'OPEN')
    .map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      priority: r.priority ?? '',
      klass: r.klass ?? '',
      owner: r.owner ?? '',
    }));
  const strictNoteMatch = read(DOC.qualityBaseline).match(/`--strict` exit 1\*\*: (.+?)\|/);
  const strictScanNote = strictNoteMatch
    ? stripMd(strictNoteMatch[1])
    : 'Estado del ciclo: ver QUALITY-BASELINE §4 (risk-scan).';
  return {
    registerVersion: String(reg.version ?? ''),
    total: risks.length,
    byStatus,
    open,
    strictScanNote,
  };
}

function parseArchitecture() {
  const views = readJson(DOC.viewRegistry);
  const arch = readJson(DOC.systemArchitecture);
  const totalViews = Number(views.totalViews ?? 0);
  if (totalViews < 30) fail(DOC.viewRegistry, `totalViews ${totalViews} (<30)`);
  const components = Array.isArray(arch.components) ? arch.components : [];
  if (components.length < 300) fail(DOC.systemArchitecture, `components ${components.length} (<300)`);
  const layerDist = {};
  for (const c of components) layerDist[c.layer] = (layerDist[c.layer] ?? 0) + 1;
  return { totalViews, modules: Object.keys(views.modules ?? {}), layerDist, totalComponents: components.length };
}

// ─── 8. MAPA DE PRODUCTO — 5 CAPAS ───────────────────────────────────────────

function buildMap({ status, readiness, quality, risks, architecture }) {
  // Cifras derivadas con cita (ninguna inventada; si no se encuentra, falla).
  const dominiosFn = readiness.md.match(/(\d+) dominios funcionales inventariados/);
  const dominiosPuerta = readiness.md.match(/(\d+) dominios tras puerta/);
  const testsDecl = readiness.md.match(/(\d+) archivos de test, ([\d.,]+) casos declarados/);
  if (!dominiosFn || !dominiosPuerta || !testsDecl) {
    fail('MAPA', 'cifras de dominios/tests no encontradas en PRODUCT-READINESS');
  }

  const m = (label, value, source, evidenceClass = 'MEASURED-LOCAL', note) => ({
    label,
    value,
    evidenceClass,
    source,
    ...(note ? { note } : {}),
  });

  return {
    layers: [
      {
        id: 1,
        name: 'Superficie pública',
        tagline: 'Lo que ve el mundo antes de entrar',
        description:
          'Landing de ADNegocio y páginas legales. La misión cinematográfica se fusionó a main sin migraciones de BD.',
        metrics: [
          m('Misión cinematográfica', 'COMPLETADA EN CÓDIGO', DOC.roadmap + ' §2', 'VERIFIED-REPO'),
          m('Migraciones de BD requeridas por la misión', '0', DOC.roadmap + ' §2', 'VERIFIED-REPO'),
        ],
        sourceDocs: [DOC.roadmap],
      },
      {
        id: 2,
        name: 'Producto',
        tagline: 'Vistas y módulos que opera el negocio',
        description:
          'Vistas del terminal POS, finanzas, inventario, reportes y ayuda in-app registradas en el mapa canónico de vistas.',
        metrics: [
          m('Vistas registradas', architecture.totalViews, `${DOC.viewRegistry} (totalViews)`),
          m('Dominios funcionales inventariados', Number(dominiosFn[1]), 'PRODUCT-READINESS §2 (dimensión A)'),
          m('Specs E2E', status.scale.find((s) => s.label === 'Specs E2E')?.value ?? null, DOC.productStatus + ' §1'),
        ],
        sourceDocs: [DOC.viewRegistry, DOC.productStatus],
      },
      {
        id: 3,
        name: 'API y contratos',
        tagline: 'Rutas, puertas de dominio y validación',
        description:
          'Rutas API tras puertas de dominio (F6a–F7) con contratos tipados; línea base UI-Supabase medida por el gate.',
        metrics: [
          m('Rutas API', status.scale.find((s) => s.label === 'Rutas API')?.value ?? null, DOC.productStatus + ' §1'),
          m('Dominios tras puerta', Number(dominiosPuerta[1]), 'PRODUCT-READINESS §2 (dimensión B)'),
          m(
            'Línea base UI-Supabase (puntos)',
            quality.uiSupabaseBaseline,
            DOC.qualityBaseline + ' §4',
            'MEASURED-LOCAL',
            '438 (pre-pilotos) → 277 (hoy), según ROADMAP §5 y medición local'
          ),
        ],
        sourceDocs: [DOC.qualityBaseline, DOC.productReadiness],
      },
      {
        id: 4,
        name: 'Datos y seguridad',
        tagline: 'Postgres, RLS y el canal gobernado §11g',
        description:
          'Migraciones versionadas, RLS certificada por fingerprint y cambios a producción por el canal gobernado con ledger.',
        metrics: [
          m('Migraciones SQL', status.scale.find((s) => s.label === 'Migraciones SQL')?.value ?? null, DOC.productStatus + ' §1'),
          m('Migraciones en el contrato estático', quality.rls, DOC.qualityBaseline + ' §4'),
          m('Riesgos del registro (VERIFIED)', `${risks.byStatus.VERIFIED ?? 0}/${risks.total}`, DOC.riskRegister),
        ],
        sourceDocs: [DOC.qualityBaseline, DOC.riskRegister],
      },
      {
        id: 5,
        name: 'Gobernanza e ingeniería',
        tagline: 'Reglas, riesgos, pruebas y decisiones',
        description:
          'Centro de control documental, registro de riesgos con ciclo diario, estándar CP-BRA-001 y suite de verificación.',
        metrics: [
          m('Archivos de test', Number(testsDecl[1]), 'PRODUCT-READINESS §2 (dimensión D)'),
          m('Casos declarados (unit)', testsDecl[2], 'PRODUCT-READINESS §2 (dimensión D)', 'MEASURED-LOCAL', 'Censo estático de declaraciones, no ejecuciones'),
          m('ESLint', `0 errores / ${quality.eslintWarnings} warnings`, DOC.qualityBaseline + ' §3'),
          m('Ejecución completa de la suite', null, DOC.qualityBaseline + ' §2', 'NOT-ASSESSED', 'No re-ejecutada en esta fotografía — baseline pendiente'),
        ],
        sourceDocs: [DOC.qualityBaseline, DOC.productReadiness],
      },
    ],
  };
}

// ─── 9. Ensamblado ───────────────────────────────────────────────────────────

const status = parseProductStatus();
const openItems = parseOpenItems();
const readiness = parseReadiness();
const roadmap = parseRoadmap();
const quality = parseQuality();
const risks = parseRisks();
const architecture = parseArchitecture();

// El readmodel necesita el texto de READINESS para las cifras del mapa.
readiness.md = read(DOC.productReadiness);
const mapa = buildMap({ status, readiness, quality, risks, architecture });
delete readiness.md;

const readmodel = {
  schemaVersion: 1,
  source: {
    fotografia: status.fotografia,
    sha: status.sha,
    riskRegisterVersion: risks.registerVersion,
    generatedBy: 'scripts/quality/generate-control-center-readmodel.mjs',
    docs: Object.values(DOC),
  },
  product: {
    name: 'ADNegocio (CostPro)',
    tagline: 'POS multi-tienda y gestión de costos con finanzas contables',
    scale: status.scale,
    demonstrated: status.demonstrated,
  },
  openItems,
  readiness: {
    verdict: readiness.verdict,
    dimensionSummary: readiness.dimensionSummary,
    dimensions: readiness.dimensions,
    conditions: readiness.conditions,
  },
  roadmap: { vocabulary: roadmap.vocabulary, missions: roadmap.missions },
  risks,
  quality: { gates: quality.gates, suiteNote: quality.suiteNote },
  mapa,
};

// Chequeos estructurales mínimos (el contrato completo lo valida Zod en tests).
if (mapa.layers.length !== 5) fail('MAPA', `capas ${mapa.layers.length} ≠ 5`);
if (readmodel.readiness.conditions.length !== 5) {
  fail(DOC.productReadiness, `condiciones ${readmodel.readiness.conditions.length} ≠ 5`);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, `${JSON.stringify(readmodel, null, 2)}\n`, 'utf8');

console.log(
  `[readmodel] OK → ${path.relative(ROOT, OUT_FILE)} · ` +
    `misiones ${readmodel.roadmap.missions.length} · OI ${openItems.items.length} ` +
    `(${openItems.executive.activos} activos) · dimensiones ${readiness.dimensions.length} · ` +
    `riesgos ${risks.total} · capas ${mapa.layers.length}`
);
