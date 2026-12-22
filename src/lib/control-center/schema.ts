import { z } from 'zod';

/**
 * CENTRO DE CONTROL DE INGENIERÍA — Contrato del read model (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * El read model es una PROYECCIÓN TIPADA de los documentos canónicos del repositorio
 * (docs/governance/*.md, ROADMAP maestro, risk-register.json, view-registry.json y
 * knowledge/architecture/*.json). Se genera en tiempo de build/mantenimiento con el
 * generador determinista `scripts/quality/generate-control-center-readmodel.mjs` y se
 * versiona como instantánea estática en `knowledge/control-center/readmodel.json`.
 *
 * Reglas del contrato:
 *  - Determinismo: el artefacto solo depende del contenido de los documentos fuente;
 *    el generador NO introduce fechas del reloj ni valores calculados no reproducibles.
 *  - Honestidad de métricas: una métrica sin valor medido lleva `value: null` y la
 *    UI la muestra como «Baseline pendiente» — nunca se inventa un número.
 *  - Vocabulario de estados EXCLUSIVO: un ítem de roadmap nunca muestra «listo»
 *    por estar fusionado; el estado distingue PR abierto / en main / desplegado /
 *    migración aplicada / verificado en producción (ver `EvidenceGates`).
 *  - Solo lectura: este read model alimenta una vista observacional; no muta estado
 *    del producto ni ejecuta acciones.
 */

// ─── Vocabulario de estados (fuente: ROADMAP §0, con evidencia obligatoria) ───

/** Estado canónico de una misión/línea del roadmap maestro. */
export const RoadmapMissionStateSchema = z.enum([
  /** Fusionada Y aplicada/verificada en la BD productiva (§11g o equivalente). */
  'COMPLETADA_VERIFICADA_PROD',
  /** PR fusionado a main pero SIN aplicar a producción todavía. */
  'COMPLETADA_EN_CODIGO',
  /** Entregada; la evidencia dirá hasta dónde llegó la verificación. */
  'COMPLETADA',
  /** Parte entregada y verificada; parte pendiente (campo «trabajo restante» vinculante). */
  'PARCIAL',
  /** Trabajo activo con PR abierto o misión en ejecución. */
  'EN_CURSO',
  /** Definida, sin empezar. */
  'PENDIENTE',
  /** No puede avanzar sin decisión/autorización del propietario o por limitación documentada. */
  'BLOQUEADA',
  /** Divergencia o vacío preexistente, documentado y aceptado como está. */
  'DEUDA_HISTORICA_ACEPTADA',
]);
export type RoadmapMissionState = z.infer<typeof RoadmapMissionStateSchema>;

/** Estado de un ítem del registro OPEN-ITEMS. */
export const OpenItemStateSchema = z.enum([
  'OPEN',
  'WAITING_OWNER',
  'BLOCKED',
  'RESOLVED_PENDING_VERIFICATION',
]);
export type OpenItemState = z.infer<typeof OpenItemStateSchema>;

/** Prioridad de acción del registro OPEN-ITEMS. */
export const OpenItemPrioritySchema = z.enum(['P0', 'P1', 'P2', 'P3', 'NA']);
export type OpenItemPriority = z.infer<typeof OpenItemPrioritySchema>;

/** Clase de evidencia (fuente: PRODUCT-STATUS / QUALITY-BASELINE). */
export const EvidenceClassSchema = z.enum([
  'VERIFIED-REPO',
  'MEASURED-LOCAL',
  'VERIFIED-GITHUB',
  'REPORTED-UNVERIFIED',
  'INFERIDO',
  'NOT-ASSESSED',
]);
export type EvidenceClass = z.infer<typeof EvidenceClassSchema>;

// ─── Las 4 puertas de evidencia (predicción basada en evidencia) ───

/**
 * Cada misión del roadmap declara su posición en la escalera de evidencia.
 * El estado de las puertas se DERIVA del estado canónico de la misión y de su
 * evidencia citada (reglas documentadas en el generador); una predicción de
 * impacto solo se considera «con evidencia completa» cuando las cuatro puertas
 * aplicables están cubiertas. Las puertas NO se suman ni se presumen: lo que la
 * fuente no declara queda `null` / «desconocida» y la UI lo muestra como tal.
 */
export const EvidenceGatesSchema = z.object({
  /** PR fusionado a main (código integrado). */
  mergedInMain: z.boolean().nullable(),
  /** Despliegue de producción verificado como READY (p. ej. Vercel). */
  deployedReady: z.boolean().nullable(),
  /** Migración aplicada por el canal gobernado (§11g), cuando aplica. */
  migration: z.enum(['aplicada', 'pendiente', 'no_aplica', 'desconocida']),
  /** Verificación en producción con sondas/evidencia en vivo. */
  verifiedInProd: z.boolean().nullable(),
});
export type EvidenceGates = z.infer<typeof EvidenceGatesSchema>;

// ─── Métricas honestas ───

/**
 * Métrica con fuente. `value: null` significa «sin medición vigente» y la UI
 * debe mostrar «Baseline pendiente» en su lugar.
 */
export const MetricSchema = z.object({
  label: z.string(),
  value: z.union([z.string(), z.number()]).nullable(),
  evidenceClass: EvidenceClassSchema,
  /** Documento/comando de donde proviene la cifra (cita reproducible). */
  source: z.string(),
  note: z.string().optional(),
});
export type Metric = z.infer<typeof MetricSchema>;

// ─── Bloques del read model ───

export const RoadmapMissionSchema = z.object({
  id: z.string(),
  area: z.string(),
  mission: z.string(),
  state: RoadmapMissionStateSchema,
  /** Texto literal del estado tal como aparece en el documento canónico. */
  stateOriginal: z.string(),
  /** Resumen de la evidencia citada (acotado para el read model). */
  evidence: z.string(),
  /** Trabajo restante declarado. */
  remaining: z.string(),
  priority: z.string(),
  gates: EvidenceGatesSchema,
});
export type RoadmapMission = z.infer<typeof RoadmapMissionSchema>;

export const OpenItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  priority: OpenItemPrioritySchema,
  domain: z.string(),
  state: OpenItemStateSchema,
  impact: z.string(),
  nextAction: z.string(),
  refs: z.array(z.string()),
});
export type OpenItem = z.infer<typeof OpenItemSchema>;

export const ReadinessDimensionSchema = z.object({
  id: z.string(),
  name: z.string(),
  criterion: z.string(),
  state: z.string(),
  gap: z.string(),
  openItems: z.string(),
});
export type ReadinessDimension = z.infer<typeof ReadinessDimensionSchema>;

export const ReadinessConditionSchema = z.object({
  id: z.number(),
  condition: z.string(),
  item: z.string(),
  verifiableWhen: z.string(),
});
export type ReadinessCondition = z.infer<typeof ReadinessConditionSchema>;

export const DemonstratedCapabilitySchema = z.object({
  capability: z.string(),
  state: z.string(),
  evidence: z.string(),
});
export type DemonstratedCapability = z.infer<typeof DemonstratedCapabilitySchema>;

export const MapLayerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  tagline: z.string(),
  description: z.string(),
  metrics: z.array(MetricSchema),
  sourceDocs: z.array(z.string()),
});
export type MapLayer = z.infer<typeof MapLayerSchema>;

export const RiskSummaryItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  priority: z.string(),
  klass: z.string(),
  owner: z.string(),
});
export type RiskSummaryItem = z.infer<typeof RiskSummaryItemSchema>;

/** Read model completo del centro de control. */
export const ControlCenterReadModelSchema = z.object({
  schemaVersion: z.literal(1),
  source: z.object({
    /** Fecha de la fotografía declarada en los documentos fuente. */
    fotografia: z.string(),
    /** SHA de main citado por los documentos fuente. */
    sha: z.string(),
    riskRegisterVersion: z.string(),
    /** Nombre del generador (reproducibilidad). */
    generatedBy: z.string(),
    docs: z.array(z.string()),
  }),
  product: z.object({
    name: z.string(),
    tagline: z.string(),
    scale: z.array(MetricSchema),
    demonstrated: z.array(DemonstratedCapabilitySchema),
  }),
  openItems: z.object({
    executive: z.object({
      activos: z.number(),
      p0: z.number(),
      p1: z.number(),
      p2: z.number(),
      p3: z.number(),
      blocked: z.number(),
      waitingOwner: z.object({
        total: z.number(),
        decisions: z.number(),
        actions: z.number(),
      }),
    }),
    honestReading: z.string(),
    items: z.array(OpenItemSchema),
  }),
  readiness: z.object({
    verdict: z.string(),
    dimensionSummary: z.string(),
    dimensions: z.array(ReadinessDimensionSchema),
    conditions: z.array(ReadinessConditionSchema),
  }),
  roadmap: z.object({
    missions: z.array(RoadmapMissionSchema),
    vocabulary: z.array(
      z.object({
        state: RoadmapMissionStateSchema,
        meaning: z.string(),
      })
    ),
  }),
  risks: z.object({
    registerVersion: z.string(),
    total: z.number(),
    byStatus: z.record(z.string(), z.number()),
    open: z.array(RiskSummaryItemSchema),
    strictScanNote: z.string(),
  }),
  quality: z.object({
    gates: z.array(MetricSchema),
    suiteNote: z.string(),
  }),
  mapa: z.object({
    layers: z.array(MapLayerSchema).min(5).max(5),
  }),
});
export type ControlCenterReadModel = z.infer<typeof ControlCenterReadModelSchema>;
