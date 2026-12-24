import { z } from 'zod';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Esquema del read model.
 *
 * El modelo es una PROYECCIÓN DE SOLO LECTURA de la documentación canónica
 * (docs/governance/*, ROADMAP, RISK-REGISTER, viewRegistry, DOMAIN-MATRIX,
 * DATA-ACCESS-MAP). NO es una segunda fuente de verdad: cada campo derivado
 * conserva el ID/referencia del documento de origen.
 *
 * Validación: Zod (dependencia existente del proyecto). Cualquier fuente que
 * no pueda parsearse de forma segura se representa como NOT_ASSESSED con su
 * referencia — nunca se descarta silenciosamente un ítem.
 */

// ─── Estados y vocabularios canónicos ────────────────────────────────────────

/** Estados de verificación por dimensión (PRODUCT-READINESS). */
export const VerificationState = z.enum([
  'VERIFIED',
  'PARTIALLY_VERIFIED',
  'NEEDS_ATTENTION',
  'NOT_ASSESSED',
  'BLOCKED',
]);
export type VerificationState = z.infer<typeof VerificationState>;

/** Estados de ítems abiertos (vocabulario de OPEN-ITEMS). */
export const ItemStatus = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'BLOCKED',
  'WAITING_OWNER',
  'DEFERRED',
  'ACCEPTED_RISK',
  'RESOLVED_PENDING_VERIFICATION',
  'CLOSED_VERIFIED',
]);
export type ItemStatus = z.infer<typeof ItemStatus>;

/** Prioridades de acción (vocabulario de OPEN-ITEMS). */
export const ItemPriority = z.enum(['P0', 'P1', 'P2', 'P3', 'SIN_PRIORIDAD']);
export type ItemPriority = z.infer<typeof ItemPriority>;

/** Categorías de filtro de la pestaña Hallazgos (normalización de dominios). */
export const FindingCategory = z.enum([
  'quality_testing',
  'security',
  'architecture',
  'ui_ux',
  'data_database',
  'platform_operations',
  'documentation',
]);
export type FindingCategory = z.infer<typeof FindingCategory>;

/** Categorías de impacto cualitativo del simulador de escenarios. */
export const QualitativeImpact = z.enum(['low', 'medium', 'high', 'not_quantifiable']);
export type QualitativeImpact = z.infer<typeof QualitativeImpact>;

/** Estado del registro de riesgos (vocabulario del RISK-REGISTER). */
export const RiskStatus = z.enum([
  'VERIFIED',
  'OPEN',
  'IN_PROGRESS',
  'IN_REVIEW',
  'SOLVED',
  'ACCEPTED',
]);

// ─── Procedencia ─────────────────────────────────────────────────────────────

export const SourceRefSchema = z.object({
  /** Documento canónico (ruta relativa al repo). */
  doc: z.string(),
  /** Sección/ancla dentro del documento (p. ej. «§2», «OI-004»). */
  section: z.string().optional(),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const ModelSourceSchema = z.object({
  /** Ruta del fichero fuente canónico. */
  path: z.string(),
  /** sha256 del contenido en el momento de la generación. */
  sha256: z.string(),
  /** ¿Se pudo leer y parsear? (false: la fuente solo se lee para hash) */
  parsedOk: z.boolean(),
  /** Error legible si no se pudo parsear (sin contenido del fichero). */
  parseError: z.string().optional(),
  /**
   * Cómo entra la fuente al modelo (corrección hallazgo Codex 2026-12-23:
   * «Keep projected content in sync before marking hashes fresh»):
   *  - 'derived': el contenido del modelo SE DERIVA de su texto (parseo);
   *    un hash vigente en runtime certifica que la proyección está al día.
   *  - 'hashOnly': el modelo solo registra su hash; los valores que representa
   *    viven en constantes del generador (QUALITY_FIGURES, MISSION_HISTORY,
   *    COMPONENT_SEEDS…) mantenidas MANUALMENTE — un hash vigente NO
   *    certifica que esa proyección refleje el texto actual del documento.
   *    El Resumen nunca afirma «frescura verificada» sobre estas fuentes.
   */
  projection: z.enum(['derived', 'hashOnly']),
});
export type ModelSource = z.infer<typeof ModelSourceSchema>;

export const ModelMetaSchema = z.object({
  /** ISO 8601 del momento de generación. */
  generatedAt: z.string(),
  /** SHA completo del commit fuente (git rev-parse HEAD al generar). */
  sourceCommit: z.string(),
  /** Versión del generador (bump al cambiar reglas de derivación). */
  generatorVersion: z.number(),
  /** Huellas de cada fuente canónica leída. */
  sources: z.array(ModelSourceSchema),
  /** Resumen del auto-chequeo de secretos sobre el modelo generado. */
  secretScan: z.object({
    passed: z.boolean(),
    patterns: z.array(z.string()),
  }),
});
export type ModelMeta = z.infer<typeof ModelMetaSchema>;

// ─── OPEN-ITEMS (Hallazgos) ─────────────────────────────────────────────────

export const OpenItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Campo «Tipo» de la ficha (p. ej. «OPS / BLOCKER externo»). */
  type: z.string(),
  priority: ItemPriority,
  status: ItemStatus,
  /** Dominio crudo tal como aparece en la tabla canónica. */
  domainRaw: z.string(),
  /** Categoría normalizada para filtros (regla documentada en el parser). */
  category: FindingCategory,
  impact: z.string(),
  nextAction: z.string(),
  /** Texto del campo «Dependencias» de la ficha; vacío si no aplica. */
  dependencies: z.string(),
  /** Texto del campo «Evidencia» de la ficha; vacío si no aplica. */
  evidence: z.string(),
  /** Criterios de aceptación de la ficha; vacío si no aplica. */
  acceptanceCriteria: z.string(),
  /** Riesgos formales referenciados (IDs R-xx extraídos de referencias). */
  referencedRisks: z.array(z.string()),
  /** Dimensiones de PRODUCT-READINESS afectadas (referencia cruzada). */
  affectedDimensions: z.array(z.string()),
  /** Componentes del mapa asociados (IDs de componente del modelo). */
  mapComponents: z.array(z.string()),
  /** Estado del ítem: activo o de referencia (§4: deuda aceptada). */
  active: z.boolean(),
  /** Referencia al documento y sección canónicos. */
  source: SourceRefSchema,
});
export type OpenItem = z.infer<typeof OpenItemSchema>;

export const OpenItemsExecutiveSchema = z.object({
  totalActive: z.number(),
  p0: z.number(),
  p1: z.number(),
  p2: z.number(),
  p3: z.number(),
  blocked: z.number(),
  waitingOwner: z.number(),
  resolvedPendingVerification: z.number(),
});
export type OpenItemsExecutive = z.infer<typeof OpenItemsExecutiveSchema>;

// ─── RIESGOS (RISK-REGISTER, referencia canónica) ────────────────────────────

export const RiskItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  rule: z.string(),
  severity: z.string(),
  klass: z.string(),
  status: RiskStatus,
  priority: z.string(),
  owner: z.string(),
  lastAction: z.string(),
  evidence: z.array(z.string()),
});
export type RiskItem = z.infer<typeof RiskItemSchema>;

export const RiskSummarySchema = z.object({
  version: z.string(),
  updated: z.string(),
  total: z.number(),
  verified: z.number(),
  open: z.number(),
  solved: z.number(),
  accepted: z.number(),
  openAuto: z.number(),
  openHuman: z.number(),
  openHybrid: z.number(),
  probes: z.number(),
});
export type RiskSummary = z.infer<typeof RiskSummarySchema>;

// ─── DIMENSIONES (PRODUCT-READINESS) ────────────────────────────────────────

export const DimensionSchema = z.object({
  /** Letra/clave de la matriz (A, A.2, B, …). */
  key: z.string(),
  name: z.string(),
  /** Estado declarado en la matriz canónica. */
  state: VerificationState,
  /** Brecha principal citada (resumen textual del documento). */
  mainGap: z.string(),
  /** Ítems OPEN referenciados por la fila. */
  openItems: z.array(z.string()),
  source: SourceRefSchema,
});
export type Dimension = z.infer<typeof DimensionSchema>;

// ─── ROADMAP (misiones) ─────────────────────────────────────────────────────

/**
 * Vocabulario EXACTO del ROADMAP §0. La distinción entre «fusionada en main»,
 * «aplicada a producción» y «verificada en producción» es vinculante
 * (AC-10: un PR abierto nunca se representa como fusionado o verificado).
 */
export const RoadmapMissionState = z.enum([
  'COMPLETADA_VERIFICADA_PRODUCCION',
  'COMPLETADA_EN_CODIGO',
  'FUSIONADA_EN_MAIN',
  'PARCIAL',
  'EN_CURSO',
  'PENDIENTE',
  'BLOQUEADA',
  'DEUDA_HISTORICA_ACEPTADA',
  'NO_DETERMINADO',
]);
export type RoadmapMissionState = z.infer<typeof RoadmapMissionState>;

export const RoadmapMissionSchema = z.object({
  /** ID del área/fila del panel (§2) o ID de misión (§6). */
  id: z.string(),
  title: z.string(),
  area: z.string(),
  /** Estado canónico mapeado (reglas documentadas en el parser). */
  state: RoadmapMissionState,
  /** Texto EXACTO del estado en el ROADMAP (para mostrar sin ambigüedad). */
  stateRaw: z.string(),
  priority: z.string(),
  /** Evidencia citada (PRs, merges, SHAs) tal como aparece en el documento. */
  evidence: z.string(),
  /** Trabajo restante citado; «—» si no aplica. */
  remainingWork: z.string(),
  /** Ítems OPEN relacionados (referencias detectables en la evidencia). */
  relatedOpenItems: z.array(z.string()),
  /** Criterios de aceptación si la misión §6 los documenta; vacío si no. */
  acceptanceCriteria: z.string(),
  source: SourceRefSchema,
});
export type RoadmapMission = z.infer<typeof RoadmapMissionSchema>;

/** Vocabulario de estados del ROADMAP §0 (definiciones textuales). */
export const RoadmapVocabularySchema = z.array(
  z.object({ label: z.string(), meaning: z.string() })
);
export type RoadmapVocabulary = z.infer<typeof RoadmapVocabularySchema>;

// ─── MAPA DEL PRODUCTO (capas) ───────────────────────────────────────────────

export const MapLayerId = z.enum([
  'experiencia',
  'api',
  'servicios',
  'datos',
  'plataforma',
]);
export type MapLayerId = z.infer<typeof MapLayerId>;

export const ComponentHealth = z.enum([
  'verified',
  'partially_verified',
  'attention',
  'unresolved',
  'not_assessed',
]);
export type ComponentHealth = z.infer<typeof ComponentHealth>;

export const MapEdgeKind = z.enum(['documented', 'inferred']);
export type MapEdgeKind = z.infer<typeof MapEdgeKind>;

export const MapComponentSchema = z.object({
  id: z.string(),
  layer: MapLayerId,
  /** Dominio funcional (DOMAIN-MATRIX §matriz, 14 dominios) o grupo de sistema. */
  domain: z.string(),
  title: z.string(),
  description: z.string(),
  health: ComponentHealth,
  /** Vistas del viewRegistry asociadas (capa experiencia). */
  views: z.array(z.string()),
  /** Rutas API asociadas (familias, capa api). */
  apiRoutes: z.array(z.string()),
  /** Servicios de dominio asociados (src/server/*). */
  services: z.array(z.string()),
  /** Dependencias de datos (tablas/RPC) citadas en DOMAIN-MATRIX. */
  dataDependencies: z.array(z.string()),
  /** Ítems OPEN asociados. */
  openItems: z.array(z.string()),
  /** Riesgos formales asociados. */
  risks: z.array(z.string()),
  /** Cifra de tests citada por dominio (DOMAIN-MATRIX, fecha de medición). */
  tests: z.string().optional(),
  /** Referencias de evidencia del componente. */
  evidence: z.array(z.string()),
  /** Estado arquitectónico del dominio (DOMAIN-MATRIX: MADURO/EN TRANSICIÓN…). */
  domainState: z.string().optional(),
  source: SourceRefSchema,
});
export type MapComponent = z.infer<typeof MapComponentSchema>;

export const MapEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: MapEdgeKind,
  /** Referencia que documenta la relación. */
  source: SourceRefSchema,
});
export type MapEdge = z.infer<typeof MapEdgeSchema>;

export const ProductMapSchema = z.object({
  layers: z.array(
    z.object({
      id: MapLayerId,
      title: z.string(),
      description: z.string(),
      components: z.array(z.string()),
    })
  ),
  components: z.array(MapComponentSchema),
  edges: z.array(MapEdgeSchema),
  /** Conteos medidos del árbol (deterministas por SHA). */
  inventory: z.object({
    viewsInRegistry: z.number(),
    apiRoutes: z.number(),
    apiRouteFamilies: z.array(z.object({ family: z.string(), routes: z.number() })),
    domainServices: z.array(z.string()),
    migrations: z.number(),
  }),
});
export type ProductMap = z.infer<typeof ProductMapSchema>;

// ─── MÉTRICAS E HISTÓRICO DE MISIONES ───────────────────────────────────────

/** Serie de valores de una métrica con su fecha/fuente (nunca inventada). */
export const MetricSeriesSchema = z.object({
  id: z.string(),
  name: z.string(),
  unit: z.string(),
  /** true = valores históricos de documento, no re-medidos ahora. */
  historical: z.boolean(),
  points: z.array(
    z.object({
      value: z.number(),
      at: z.string(),
      /** Etiqueta del hito (misión/PR/fecha de medición documentada). */
      label: z.string(),
      source: SourceRefSchema,
    })
  ),
  /** Última medición documentada y su fecha (para detectar antigüedad). */
  lastMeasuredAt: z.string(),
});
export type MetricSeries = z.infer<typeof MetricSeriesSchema>;

export const MissionHistoryEntrySchema = z.object({
  missionId: z.string(),
  title: z.string(),
  /** PR y SHA de fusión citados en el ROADMAP. */
  pr: z.string(),
  mergeSha: z.string(),
  date: z.string(),
  affectedComponents: z.array(z.string()),
  problemsAddressed: z.array(z.string()),
  /** Métricas antes/después SOLO si existe medición comparable documentada. */
  metrics: z.array(
    z.object({
      metricId: z.string(),
      metricName: z.string(),
      before: z.union([z.number(), z.literal('Baseline pendiente')]),
      after: z.union([z.number(), z.literal('Baseline pendiente')]),
      comparable: z.boolean(),
      unit: z.string(),
      source: SourceRefSchema,
    })
  ),
  testsExecuted: z.string(),
  /** Cambios de estado de riesgos citados. */
  riskChanges: z.array(z.string()),
  /** Estado de verificación en producción (texto del documento). */
  productionVerification: z.string(),
  limitations: z.string(),
  source: SourceRefSchema,
});
export type MissionHistoryEntry = z.infer<typeof MissionHistoryEntrySchema>;

// ─── CALIDAD (QUALITY-BASELINE, cifras con método) ───────────────────────────

export const QualityFigureSchema = z.object({
  id: z.string(),
  name: z.string(),
  value: z.string(),
  method: z.string(),
  /** Clasificación de evidencia del documento (MEASURED-LOCAL, etc.). */
  evidenceClass: z.string(),
  source: SourceRefSchema,
});
export type QualityFigure = z.infer<typeof QualityFigureSchema>;

// ─── MODELO COMPLETO ─────────────────────────────────────────────────────────

export const EngineeringControlModelSchema = z.object({
  meta: ModelMetaSchema,
  executive: OpenItemsExecutiveSchema,
  openItems: z.array(OpenItemSchema),
  risks: z.array(RiskItemSchema),
  riskSummary: RiskSummarySchema,
  dimensions: z.array(DimensionSchema),
  missions: z.array(RoadmapMissionSchema),
  roadmapVocabulary: RoadmapVocabularySchema,
  map: ProductMapSchema,
  metrics: z.array(MetricSeriesSchema),
  missionHistory: z.array(MissionHistoryEntrySchema),
  qualityBaseline: z.array(QualityFigureSchema),
  /** Estado de las fuentes al generar: foto y fecha de la documentación. */
  snapshot: z.object({
    date: z.string(),
    sha: z.string(),
    /** Fuente donde se declara la fotografía (README del centro de control). */
    source: SourceRefSchema,
  }),
});

export type EngineeringControlModel = z.infer<typeof EngineeringControlModelSchema>;

/** Respuesta de la API (modelo + estado de frescura de fuentes). */
export const EngineeringControlResponseSchema = z.object({
  model: EngineeringControlModelSchema,
  freshness: z.object({
    /** Fuentes cuyo contenido actual difiere del hash registrado. */
    staleSources: z.array(z.object({ path: z.string() })),
    /** Fuentes que no se pudieron re-verificar (p. ej. sin fs en runtime). */
    unverifiable: z.array(z.object({ path: z.string() })),
  }),
});

export type EngineeringControlResponse = z.infer<typeof EngineeringControlResponseSchema>;
