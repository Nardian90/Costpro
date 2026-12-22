/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Parsers de las fuentes canónicas.
 *
 * FUNCIONES PURAS (texto → tipos): sin fs ni red, para testeabilidad directa.
 * Reglas de normalización documentadas junto a cada tabla. Ante un formato
 * inesperado los parsers LANZAN (build fail-closed): nada se descarta en
 * silencio y ninguna fuente malformada produce un modelo «a medias».
 */

import type {
  Dimension,
  FindingCategory,
  ItemPriority,
  ItemStatus,
  OpenItem,
  OpenItemsExecutive,
  RoadmapMission,
  RoadmapMissionState,
  RoadmapVocabulary,
} from './schema';

// ─── Utilidades de tablas Markdown ──────────────────────────────────────────

export function splitMarkdownTable(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return [];
  return trimmed.slice(1, -1).split('|').map((c) => c.trim());
}

export function isTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

/** Extrae todas las filas de datos de una tabla Markdown (sin cabecera). */
export function parseMarkdownTableBlock(lines: string[]): string[][] {
  const rows: string[][] = [];
  let inTable = false;
  let headerSkipped = false;
  for (const line of lines) {
    const cells = splitMarkdownTable(line);
    if (cells.length === 0) {
      inTable = false;
      headerSkipped = false;
      continue;
    }
    if (!inTable) {
      inTable = true;
      headerSkipped = false; // primera fila = cabecera
      continue;
    }
    if (!headerSkipped) {
      if (isTableSeparator(cells)) {
        headerSkipped = true;
        continue;
      }
      // Tabla sin separador: no es el formato canónico.
      continue;
    }
    rows.push(cells);
  }
  return rows;
}

/** Elimina el formato inline común (negrita/código) preservando el texto. */
export function stripInline(md: string): string {
  return md
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();
}

/** Extrae todos los IDs de riesgo R-xx de un texto. */
export function extractRiskRefs(text: string): string[] {
  const matches = text.match(/\bR-\d{2}\b/g) ?? [];
  return [...new Set(matches)];
}

/** Extrae todos los IDs de ítems abiertos OI-xxx de un texto. */
export function extractOpenItemRefs(text: string): string[] {
  const matches = text.match(/\bOI-\d{3}\b/g) ?? [];
  return [...new Set(matches)];
}

/** Expande referencias «OI-008–OI-015» (rango con guion largo) a IDs. */
export function expandOpenItemRefs(text: string): string[] {
  const ids = new Set<string>();
  const range = /OI-(\d{3})\s*[–-]\s*OI-(\d{3})/g;
  let m: RegExpExecArray | null;
  while ((m = range.exec(text)) !== null) {
    const from = parseInt(m[1], 10);
    const to = parseInt(m[2], 10);
    for (let i = from; i <= to; i++) ids.add(`OI-${String(i).padStart(3, '0')}`);
  }
  for (const single of extractOpenItemRefs(text)) ids.add(single);
  return [...ids].sort();
}

// ─── OPEN-ITEMS.md ────────────────────────────────────────────────────────────

/** Normalización de estado: el vocabulario canónico por PREFIJO (la ficha
 *  puede añadir matiz entre paréntesis, p. ej. «WAITING_OWNER (ventana §11g)»). */
const STATUS_PREFIXES: ItemStatus[] = [
  'RESOLVED_PENDING_VERIFICATION',
  'CLOSED_VERIFIED',
  'ACCEPTED_RISK',
  'WAITING_OWNER',
  'IN_PROGRESS',
  'BLOCKED',
  'DEFERRED',
  'OPEN',
];

export function normalizeItemStatus(raw: string): ItemStatus {
  const up = stripInline(raw).toUpperCase();
  for (const status of STATUS_PREFIXES) {
    if (up.startsWith(status)) return status;
  }
  throw new Error(`OPEN-ITEMS: estado desconocido «${raw}» — actualizar el normalizador`);
}

export function normalizeItemPriority(raw: string): ItemPriority {
  const up = stripInline(raw).toUpperCase();
  if (up.startsWith('P0')) return 'P0';
  if (up.startsWith('P1')) return 'P1';
  if (up.startsWith('P2')) return 'P2';
  if (up.startsWith('P3')) return 'P3';
  if (up === '—' || up === '-' || up === '') return 'SIN_PRIORIDAD';
  throw new Error(`OPEN-ITEMS: prioridad desconocida «${raw}» — actualizar el normalizador`);
}

/**
 * Normalización de la categoría de filtro a partir del dominio crudo de la
 * tabla §2 de OPEN-ITEMS. Regla determinista por tokens («A/B»):
 *  - PRODUCTO/X se resuelve por el segundo token (ARCH/SEGURIDAD);
 *  - el primer token mapea en el resto de casos (SEGURIDAD/ARCH → security);
 *  - DEUDA → architecture sigue la clasificación «Mantenibilidad» del ROADMAP.
 * Un token no contemplado LANZA (fail-closed): nunca se adivina categoría.
 */
const DOMAIN_TOKEN_TO_CATEGORY: Record<string, FindingCategory> = {
  OPS: 'platform_operations',
  CALIDAD: 'quality_testing',
  SEGURIDAD: 'security',
  BUG: 'data_database',
  BD: 'data_database',
  ARCH: 'architecture',
  DEUDA: 'architecture',
  UX: 'ui_ux',
  DOC: 'documentation',
};

export function normalizeCategory(domainRaw: string): FindingCategory {
  const clean = stripInline(domainRaw)
    .toUpperCase()
    .replace(/\s*\(.*?\)\s*/g, '') // «BUG (BD)» → «BUG»
    .trim();
  const parts = clean.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new Error(`OPEN-ITEMS: dominio vacío «${domainRaw}»`);
  }
  if (parts[0] === 'PRODUCTO' && parts.length > 1) {
    // «PRODUCTO/ARCH» → architecture · «PRODUCTO/SEGURIDAD» → security.
    const second = DOMAIN_TOKEN_TO_CATEGORY[parts[1]];
    if (second) return second;
    throw new Error(
      `OPEN-ITEMS: dominio «${domainRaw}» sin categoría — ampliar normalizeCategory`
    );
  }
  const byFirst = DOMAIN_TOKEN_TO_CATEGORY[parts[0]];
  if (byFirst) return byFirst;
  throw new Error(
    `OPEN-ITEMS: dominio «${domainRaw}» sin categoría — ampliar normalizeCategory`
  );
}

export interface ParsedOpenItems {
  executive: OpenItemsExecutive;
  items: OpenItem[];
}

/** Campos de la ficha §3 que se proyectan al modelo. */
interface FichaFields {
  tipo: string;
  estado: string;
  dominio: string;
  impacto: string;
  evidencia: string;
  criterios: string;
  dependencias: string;
  proximaAccion: string;
}

const FICHA_FIELD_MAP: Record<string, keyof FichaFields> = {
  'Tipo': 'tipo',
  'Estado': 'estado',
  'Dominio': 'dominio',
  'Impacto': 'impacto',
  'Evidencia': 'evidencia',
  'Criterios de aceptación': 'criterios',
  'Dependencias': 'dependencias',
  'Próxima acción': 'proximaAccion',
};

/**
 * Parsea OPEN-ITEMS.md completo:
 *  §1 → vista ejecutiva (números declarados, para validar contra §2/§3);
 *  §2 → tabla priorizada (fila por ítem activo o resuelto pendiente);
 *  §3 → fichas de detalle (campos enriquecidos).
 * Los números de §1 se VALIDAN contra los conteos reales de las filas.
 */
export function parseOpenItems(md: string): ParsedOpenItems {
  const lines = md.split('\n');

  // ── §3: fichas de detalle ──
  const fichas = new Map<string, { title: string; fields: FichaFields; section: string }>();
  let currentId: string | null = null;
  let currentTitle = '';
  let currentFields: FichaFields | null = null;
  for (const line of lines) {
    const fichaHeader = line.match(/^### (OI-\d{3}) · (.+)$/);
    if (fichaHeader) {
      if (currentId && currentFields) {
        fichas.set(currentId, { title: currentTitle, fields: currentFields, section: currentId });
      }
      currentId = fichaHeader[1];
      currentTitle = stripInline(fichaHeader[2]);
      currentFields = {
        tipo: '',
        estado: '',
        dominio: '',
        impacto: '',
        evidencia: '',
        criterios: '',
        dependencias: '',
        proximaAccion: '',
      };
      continue;
    }
    if (currentId && currentFields && line.trim().startsWith('|')) {
      const cells = splitMarkdownTable(line);
      if (cells.length >= 2 && cells[0] !== 'Campo') {
        const field = FICHA_FIELD_MAP[cells[0]];
        if (field) currentFields[field] = stripInline(cells[1]);
      }
    }
  }
  if (currentId && currentFields) {
    fichas.set(currentId, { title: currentTitle, fields: currentFields, section: currentId });
  }

  // ── §2: tabla priorizada ──
  const tableStart = lines.findIndex((l) => l.startsWith('## 2. Tabla priorizada'));
  const tableEnd = lines.findIndex((l) => l.startsWith('## 3. Fichas de detalle'));
  if (tableStart < 0 || tableEnd < 0) {
    throw new Error('OPEN-ITEMS: no se encontró §2 o §3 (estructura inesperada)');
  }
  const rows = parseMarkdownTableBlock(lines.slice(tableStart, tableEnd));
  if (rows.length === 0) throw new Error('OPEN-ITEMS: §2 sin filas');

  const items: OpenItem[] = rows.map((cells) => {
    if (cells.length < 7) {
      throw new Error(`OPEN-ITEMS §2: fila con ${cells.length} columnas (se esperaban 7)`);
    }
    const [, idCell, problem, domainRaw, statusRaw, impact, nextAction] = cells;
    const idMatch = idCell.match(/(OI-\d{3})/);
    if (!idMatch) throw new Error(`OPEN-ITEMS §2: fila sin ID OI-xxx: «${idCell}»`);
    const id = idMatch[1];
    const status = normalizeItemStatus(statusRaw);
    const priority = normalizeItemPriority(cells[0]);
    const ficha = fichas.get(id);
    const evidenceText = ficha?.fields.evidencia ?? '';
    const refsText = `${problem} ${ficha?.title ?? ''} ${evidenceText} ${ficha?.fields.impacto ?? ''}`;
    return {
      id,
      title: stripInline(problem),
      type: ficha?.fields.tipo ?? '',
      priority,
      status,
      domainRaw: stripInline(domainRaw),
      category: normalizeCategory(domainRaw),
      impact: stripInline(impact),
      nextAction: stripInline(nextAction),
      dependencies: ficha?.fields.dependencias ?? '',
      evidence: evidenceText,
      acceptanceCriteria: ficha?.fields.criterios ?? '',
      referencedRisks: extractRiskRefs(refsText),
      affectedDimensions: [], // se completa con parseReadiness (cruce)
      mapComponents: [], // se completa en build-model (cruce con el mapa)
      active: ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'WAITING_OWNER'].includes(status),
      source: { doc: 'docs/governance/OPEN-ITEMS.md', section: id },
    };
  });

  // Toda ficha §3 debe existir en §2 (si no, la fuente está desalineada).
  for (const id of fichas.keys()) {
    if (!items.some((i) => i.id === id)) {
      throw new Error(`OPEN-ITEMS: la ficha ${id} (§3) no aparece en la tabla §2`);
    }
  }

  // ── §1: vista ejecutiva (números DECLARADOS) ──
  const declared = parseExecutiveNumbers(lines);
  const executive = computeExecutive(items);
  validateExecutive(declared, executive);
  return { executive, items };
}

function parseExecutiveNumbers(lines: string[]): OpenItemsExecutive {
  const grab = (pattern: RegExp): number => {
    for (const line of lines) {
      const m = line.match(pattern);
      if (m) return parseInt(m[1], 10);
    }
    throw new Error(`OPEN-ITEMS §1: no se encontró «${pattern.source}»`);
  };
  return {
    totalActive: grab(/\| \*\*Elementos activos\*\* \| \*\*(\d+)\*\*/),
    p0: grab(/\| P0 — Crítica \| \*\*(\d+)\*\*/),
    p1: grab(/\| P1 — Alta \| \*\*(\d+)\*\*/),
    p2: grab(/\| P2 — Media \| \*\*(\d+)\*\*/),
    p3: grab(/\| P3 — Baja \| \*\*(\d+)\*\*/),
    blocked: grab(/\| Bloqueados \(BLOCKED\) \| (\d+)/),
    waitingOwner: grab(/\| Pendientes del propietario \(WAITING_OWNER\) \| \*\*(\d+)\*\*/),
    resolvedPendingVerification: grab(/\| Resueltos pendientes de verificación \| (\d+)/),
  };
}

export function computeExecutive(items: OpenItem[]): OpenItemsExecutive {
  const active = items.filter((i) => i.active);
  return {
    totalActive: active.length,
    p0: active.filter((i) => i.priority === 'P0').length,
    p1: active.filter((i) => i.priority === 'P1').length,
    p2: active.filter((i) => i.priority === 'P2').length,
    p3: active.filter((i) => i.priority === 'P3').length,
    blocked: items.filter((i) => i.status === 'BLOCKED').length,
    waitingOwner: items.filter((i) => i.status === 'WAITING_OWNER').length,
    resolvedPendingVerification: items.filter(
      (i) => i.status === 'RESOLVED_PENDING_VERIFICATION'
    ).length,
  };
}

function validateExecutive(declared: OpenItemsExecutive, computed: OpenItemsExecutive): void {
  const keys = Object.keys(declared) as (keyof OpenItemsExecutive)[];
  for (const key of keys) {
    if (declared[key] !== computed[key]) {
      throw new Error(
        `OPEN-ITEMS: §1 declara ${key}=${declared[key]} pero la tabla §2 computa ${computed[key]} ` +
          `— reconciliar el documento antes de generar el modelo`
      );
    }
  }
}

// ─── PRODUCT-READINESS.md (dimensiones) ──────────────────────────────────────

const STATE_TOKENS = ['VERIFIED', 'PARTIALLY_VERIFIED', 'NEEDS_ATTENTION', 'NOT_ASSESSED', 'BLOCKED'];

export function parseReadinessDimensions(md: string): Dimension[] {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## 2. Matriz de evaluación'));
  const end = lines.findIndex((l) => l.startsWith('## 3.'));
  if (start < 0 || end < 0) throw new Error('PRODUCT-READINESS: no se encontró la matriz §2');
  const rows = parseMarkdownTableBlock(lines.slice(start, end));
  if (rows.length === 0) throw new Error('PRODUCT-READINESS: matriz sin filas');

  return rows.map((cells) => {
    if (cells.length < 6) {
      throw new Error(`PRODUCT-READINESS: fila con ${cells.length} columnas (se esperaban 6)`);
    }
    const [key, name, , stateRaw, gap, openItemsCell] = cells;
    const token = stripInline(stateRaw).toUpperCase();
    const state = STATE_TOKENS.find((t) => token.startsWith(t));
    if (!state) {
      throw new Error(`PRODUCT-READINESS: estado desconocido «${stateRaw}» en la dimensión ${key}`);
    }
    return {
      key,
      name: stripInline(name),
      state: state as Dimension['state'],
      mainGap: stripInline(gap),
      openItems: expandOpenItemRefs(stripInline(openItemsCell)),
      source: { doc: 'docs/governance/PRODUCT-READINESS.md', section: `§2 ${key}` },
    };
  });
}

// ─── ROADMAP.md ───────────────────────────────────────────────────────────────

/** Mapeo del texto de estado EXACTO del ROADMAP al vocabulario interno. */
const ROADMAP_STATE_RULES: Array<{ prefix: string; state: RoadmapMissionState }> = [
  { prefix: 'COMPLETADA Y VERIFICADA EN PRODUCCIÓN', state: 'COMPLETADA_VERIFICADA_PRODUCCION' },
  { prefix: 'COMPLETADAS Y VERIFICADAS EN PRODUCCIÓN', state: 'COMPLETADA_VERIFICADA_PRODUCCION' },
  { prefix: 'CERRADA COMPLETA', state: 'COMPLETADA_VERIFICADA_PRODUCCION' },
  { prefix: 'COMPLETADA EN CÓDIGO', state: 'COMPLETADA_EN_CODIGO' },
  // «COMPLETADA» a secas (pilotos responsive): merge documentado SIN afirmación
  // de verificación productiva → se representa como completada en código.
  { prefix: 'COMPLETADA', state: 'COMPLETADA_EN_CODIGO' },
  { prefix: 'FUSIONADA EN MAIN', state: 'FUSIONADA_EN_MAIN' },
  { prefix: 'PARCIAL', state: 'PARCIAL' },
  { prefix: 'EN CURSO', state: 'EN_CURSO' },
  { prefix: 'PENDIENTE', state: 'PENDIENTE' },
  { prefix: 'BLOQUEADA POR DECISIÓN', state: 'BLOQUEADA' },
  { prefix: 'BLOQUEADA POR LIMITACIÓN', state: 'BLOQUEADA' },
  { prefix: 'DEUDA HISTÓRICA ACEPTADA', state: 'DEUDA_HISTORICA_ACEPTADA' },
];

export function normalizeRoadmapState(stateRaw: string): RoadmapMissionState {
  const up = stripInline(stateRaw).toUpperCase();
  for (const rule of ROADMAP_STATE_RULES) {
    if (up.startsWith(rule.prefix)) return rule.state;
  }
  return 'NO_DETERMINADO';
}

export interface ParsedRoadmap {
  vocabulary: RoadmapVocabulary;
  missions: RoadmapMission[];
}

export function parseRoadmap(md: string): ParsedRoadmap {
  const lines = md.split('\n');

  // ── §0: vocabulario de estados (tabla estado → significado) ──
  const vocabStart = lines.findIndex((l) => l.startsWith('## 0. Cómo leer este roadmap'));
  const vocabEnd = lines.findIndex((l) => l.startsWith('## 1.'));
  if (vocabStart < 0 || vocabEnd < 0) throw new Error('ROADMAP: no se encontró §0');
  const vocabRows = parseMarkdownTableBlock(lines.slice(vocabStart, vocabEnd));
  const vocabulary: RoadmapVocabulary = vocabRows.map((cells) => ({
    label: stripInline(cells[0] ?? ''),
    meaning: stripInline(cells[1] ?? ''),
  }));

  // ── §2: panel de estado maestro ──
  const panelStart = lines.findIndex((l) => l.startsWith('## 2. Panel de estado maestro'));
  const panelEnd = lines.findIndex((l) => l.startsWith('## 3. Detalle por líneas'));
  if (panelStart < 0 || panelEnd < 0) throw new Error('ROADMAP: no se encontró §2');
  const panelRows = parseMarkdownTableBlock(lines.slice(panelStart, panelEnd));
  if (panelRows.length === 0) throw new Error('ROADMAP: §2 sin filas');

  const missions: RoadmapMission[] = panelRows.map((cells) => {
    // El panel canónico tiene 6 columnas (Área·Misión·Estado·Evidencia·Restante·Prioridad).
    // La fila ARCH-CTR-F10 omite la prioridad final (5 columnas): se tolera
    // ÚNICAMENTE ese caso documentado; menos de 5 columnas es un error.
    if (cells.length < 5) {
      throw new Error(`ROADMAP §2: fila con ${cells.length} columnas (se esperaban 5-6)`);
    }
    const [area, missionCell, stateRaw, evidence, remaining, priority] = cells;
    const title = stripInline(missionCell);
    const evidenceText = stripInline(evidence);
    const remainingText = stripInline(remaining);
    // ID estable de fila: el ID de misión si existe (ARCH-XXX / ADNEGOCIO-…),
    // si no, un slug del área+título.
    const missionIdMatch =
      title.match(/\b(ARCH-[A-Z]+-\w+[-\w]*)\b/) ?? title.match(/\b(ADNEGOCIO-[\w-]+)\b/);
    const id = missionIdMatch ? missionIdMatch[1] : `${area} · ${title}`.slice(0, 80);
    const refs = extractOpenItemRefs(`${evidenceText} ${remainingText} ${title}`);
    return {
      id,
      title,
      area: stripInline(area),
      state: normalizeRoadmapState(stateRaw),
      stateRaw: stripInline(stateRaw),
      priority: stripInline(priority ?? '—'),
      evidence: evidenceText,
      remainingWork: remainingText,
      relatedOpenItems: refs,
      acceptanceCriteria: '',
      source: { doc: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md', section: '§2' },
    };
  });

  // ── §6: misiones priorizadas (cards con criterios/objetivo) ──
  const m6Start = lines.findIndex((l) => l.startsWith('## 6. Próximas 5 misiones'));
  if (m6Start >= 0) {
    let cursor = m6Start;
    while (cursor < lines.length) {
      const header = lines[cursor].match(/^### (M\d+\w*) — ([^·]+) · (.+)$/);
      if (header) {
        const missionCode = header[1];
        const missionId = stripInline(header[2]);
        const titleRest = stripInline(header[3]);
        // Lee el cuerpo hasta la siguiente card/heading.
        let bodyEnd = cursor + 1;
        while (
          bodyEnd < lines.length &&
          !lines[bodyEnd].startsWith('### ') &&
          !lines[bodyEnd].startsWith('## ')
        ) {
          bodyEnd += 1;
        }
        const body = lines.slice(cursor + 1, bodyEnd).join('\n');
        const objective = body.match(/\*\*Objetivo:\*\*\s*(.+)/);
        const tests = body.match(/\*\*Pruebas:\*\*\s*(.+)/);
        // Estado desde el sufijo del título («EJECUTADA (fecha)») o el cuerpo.
        const executed = /— \*\*EJECUTADA/.test(lines[cursor]) || /\*\*EJECUTADA\b/.test(titleRest);
        // Evidencia de aplicación PRODUCTIVA: marcadores del campo Resultado/
        // Integración («§11g», «fila 1xx», «APLICADA Y VERIFICADA») — nunca
        // menciones residuales (p. ej. «pendiente de §11g»).
        const resultLines = body
          .split('\n')
          .filter((l) => /^\d+\.\s+\*\*(Resultado|Integración)/.test(l.trim()));
        const productionEvidence = resultLines.some((l) =>
          /§11g|fila \d+|APLICADA Y VERIFICADA/.test(l)
        );
        // Bloqueo por decisión del propietario (§0: «no puede avanzar sin una
        // decisión/autorización expresa»), explícito o por autorización requerida.
        const blocked =
          /bloqueada/i.test(body) ||
          /\*\*Autorización requerida:\*\*/.test(body) ||
          /exige decisión del propietario/.test(body);
        // Si la ficha NO declara su propio estado, hereda del panel §2 cuando
        // este la cita por id o por código de misión (p. ej. M3 → ARCH-CTR-F10).
        const panelRow = missions.find(
          (m) =>
            m.id !== missionId &&
            (m.evidence.includes(missionId) ||
              m.title.includes(missionId) ||
              m.evidence.includes(`${missionCode}/`))
        );
        let state: RoadmapMissionState;
        let stateRaw: string;
        if (executed) {
          state = productionEvidence ? 'COMPLETADA_VERIFICADA_PRODUCCION' : 'COMPLETADA_EN_CODIGO';
          stateRaw = productionEvidence ? 'EJECUTADA (§6, con aplicación §11g/producción)' : 'EJECUTADA (§6, en código)';
        } else if (panelRow) {
          state = panelRow.state;
          stateRaw = `${panelRow.stateRaw} (heredado del panel §2)`;
        } else if (blocked) {
          state = 'BLOQUEADA';
          stateRaw = 'BLOQUEADA (§6, decisión/autorización del propietario)';
        } else {
          state = 'PENDIENTE';
          stateRaw = 'PENDIENTE (§6)';
        }
        missions.push({
          id: missionId,
          title: `${missionCode} · ${stripInline(header[3].split('—')[0] ?? header[3])}`.trim(),
          area: 'Próximas misiones (§6)',
          state,
          stateRaw,
          priority: '',
          evidence: stripInline(objective?.[1] ?? ''),
          remainingWork: stripInline(titleRest),
          relatedOpenItems: extractOpenItemRefs(body),
          acceptanceCriteria: stripInline(tests?.[1] ?? ''),
          source: { doc: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md', section: `§6 ${missionCode}` },
        });
        cursor = bodyEnd;
      } else {
        cursor += 1;
      }
    }
  }

  return { vocabulary, missions };
}

// ─── viewRegistry.ts ─────────────────────────────────────────────────────────

export interface RegistryView {
  id: string;
  route: string;
  description: string;
  actions: string[];
}

/**
 * Extrae el inventario de vistas de src/config/viewRegistry.ts.
 * El fichero es un array literal de datos (sin imports dinámicos), por lo que
 * una extracción por regex es determinista y verificable por tests.
 */
export function parseViewRegistry(ts: string): RegistryView[] {
  const views: RegistryView[] = [];
  const blocks = ts.split(/\n\s*\{/).slice(1);
  for (const block of blocks) {
    const id = block.match(/id:\s*["']([^"']+)["']/);
    const route = block.match(/route:\s*["']([^"']+)["']/);
    const description = block.match(/description:\s*["']([^"']+)["']/);
    const actions = block.match(/actions:\s*\[([^\]]*)\]/);
    if (id && route && description) {
      views.push({
        id: id[1],
        route: route[1],
        description: description[1],
        actions: actions ? (actions[1].match(/["']([^"']+)["']/g) ?? []).map((a) => a.replace(/["']/g, '')) : [],
      });
    }
  }
  return views;
}

// ─── Fotografía del centro de control (README de gobernanza) ─────────────────

export interface GovernanceSnapshot {
  date: string;
  sha: string;
}

export function parseGovernanceSnapshot(md: string): GovernanceSnapshot {
  const m = md.match(/Fotografía de referencia:\s*\*\*(\d{4}-\d{2}-\d{2})\*\* · SHA `([0-9a-f]+)`/);
  if (!m) {
    throw new Error('docs/governance/README.md: no se encontró la «Fotografía de referencia»');
  }
  return { date: m[1], sha: m[2] };
}
