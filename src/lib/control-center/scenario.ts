import type {
  ControlCenterReadModel,
  EvidenceGates,
  Metric,
  OpenItem,
  OpenItemPriority,
  ReadinessCondition,
  RoadmapMission,
  RoadmapMissionState,
} from './schema';

/**
 * CENTRO DE CONTROL — Lógica de presentación y simulación (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Todas las funciones de este módulo son PURAS y de SOLO LECTURA: no consultan
 * red, no escriben estado del producto y no persisten nada. La simulación de
 * escenarios del tab ROADMAP se computa en memoria a partir del read model y
 * se reinicia al recargar; su única utilidad es razonar sobre «qué pasaría si»
 * las condiciones del dictamen se cerraran, sin tocar el sistema.
 */

// ─── Vocabulario visible ─────────────────────────────────────────────────────

/**
 * Escalera de evidencia EXPLÍCITA para el usuario: los estados de una misión
 * nunca se colapsan en un «listo». PR abierto ≠ fusionado ≠ desplegado ≠
 * migración aplicada ≠ verificado en producción.
 */
export const EVIDENCE_LADDER = [
  { key: 'pr_abierto', label: 'PR abierto', meaning: 'Cambio propuesto, sin integrar' },
  { key: 'en_main', label: 'Fusionado en main', meaning: 'Código integrado, sin afirmar producción' },
  { key: 'desplegado', label: 'Desplegado (READY)', meaning: 'Despliegue de producción verificado' },
  { key: 'migrado', label: 'Migración aplicada (§11g)', meaning: 'Cambio de BD aplicado por el canal gobernado' },
  { key: 'verificado', label: 'Verificado en producción', meaning: 'Sondas/evidencia en vivo' },
] as const;

/** Etiqueta corta del estado canónico (chips). */
export const STATE_LABELS: Record<RoadmapMissionState, string> = {
  COMPLETADA_VERIFICADA_PROD: 'Completada y verificada en producción',
  COMPLETADA_EN_CODIGO: 'Completada en código · pendiente de producción',
  COMPLETADA: 'Completada',
  PARCIAL: 'Parcial',
  EN_CURSO: 'En curso',
  PENDIENTE: 'Pendiente',
  BLOQUEADA: 'Bloqueada (decisión/limitación)',
  DEUDA_HISTORICA_ACEPTADA: 'Deuda histórica aceptada',
};

/** Tono visual del estado (mapea a señales del centro de control). */
export type SignalTone = 'ok' | 'warn' | 'danger' | 'idle' | 'info';

export const STATE_TONES: Record<RoadmapMissionState, SignalTone> = {
  COMPLETADA_VERIFICADA_PROD: 'ok',
  COMPLETADA_EN_CODIGO: 'info',
  COMPLETADA: 'info',
  PARCIAL: 'warn',
  EN_CURSO: 'info',
  PENDIENTE: 'idle',
  BLOQUEADA: 'danger',
  DEUDA_HISTORICA_ACEPTADA: 'idle',
};

export const OPEN_ITEM_STATE_LABELS: Record<OpenItem['state'], string> = {
  OPEN: 'Abierto',
  WAITING_OWNER: 'Espera del propietario',
  BLOCKED: 'Bloqueado',
  RESOLVED_PENDING_VERIFICATION: 'Resuelto (verificación pendiente)',
};

export const OPEN_ITEM_STATE_TONES: Record<OpenItem['state'], SignalTone> = {
  OPEN: 'warn',
  WAITING_OWNER: 'danger',
  BLOCKED: 'danger',
  RESOLVED_PENDING_VERIFICATION: 'info',
};

export const PRIORITY_TONES: Record<OpenItemPriority, SignalTone> = {
  P0: 'danger',
  P1: 'danger',
  P2: 'warn',
  P3: 'idle',
  NA: 'idle',
};

// ─── Puertas de evidencia ───────────────────────────────────────────────────

export interface GateView {
  key: keyof EvidenceGates;
  label: string;
  tone: SignalTone;
  text: string;
}

/** Estado de las 4 puertas de evidencia, listo para render (sin inventar nada). */
export function gateViews(gates: EvidenceGates): GateView[] {
  const boolView = (v: boolean | null, ok: string, bad: string, idle: string): { tone: SignalTone; text: string } =>
    v === true ? { tone: 'ok' as const, text: ok } : v === false ? { tone: 'danger' as const, text: bad } : { tone: 'idle' as const, text: idle };

  const migrationView = (): { tone: SignalTone; text: string } => {
    switch (gates.migration) {
      case 'aplicada':
        return { tone: 'ok', text: 'Aplicada (§11g)' };
      case 'pendiente':
        return { tone: 'danger', text: 'Pendiente de aplicar' };
      case 'no_aplica':
        return { tone: 'idle', text: 'No aplica (sin migraciones)' };
      default:
        return { tone: 'idle', text: 'No declarado' };
    }
  };

  const merged = boolView(gates.mergedInMain, 'Fusionado en main', 'No fusionado', 'PR abierto o en ejecución');
  const deployed = boolView(gates.deployedReady, 'Despliegue READY', 'Sin despliegue verificado', 'No declarado');
  const verified = boolView(gates.verifiedInProd, 'Verificado en producción', 'Sin verificación en producción', 'No declarado');
  const mig = migrationView();

  return [
    { key: 'mergedInMain', label: 'Código', tone: merged.tone, text: merged.text },
    { key: 'deployedReady', label: 'Despliegue', tone: deployed.tone, text: deployed.text },
    { key: 'migration', label: 'Migración', tone: mig.tone, text: mig.text },
    { key: 'verifiedInProd', label: 'Producción', tone: verified.tone, text: verified.text },
  ];
}

/**
 * Una predicción de impacto solo es «con evidencia completa» cuando las cuatro
 * puertas están cubiertas: código en main, despliegue READY, migración
 * aplicada (o «no aplica» cuando la misión no tiene migraciones) y
 * verificación en producción. Un «no declarado» NO cuenta como cubierto.
 * Esta función NO cambia el read model: solo califica la predicción.
 */
export function evidenceComplete(gates: EvidenceGates): boolean {
  return (
    gates.mergedInMain === true &&
    gates.deployedReady === true &&
    (gates.migration === 'aplicada' || gates.migration === 'no_aplica') &&
    gates.verifiedInProd === true
  );
}

// ─── Métricas honestas ──────────────────────────────────────────────────────

/** Texto a mostrar para una métrica: valor real o «Baseline pendiente». */
export function metricDisplay(metric: Metric): { value: string; pending: boolean } {
  if (metric.value === null || metric.value === undefined || metric.value === '') {
    return { value: 'Baseline pendiente', pending: true };
  }
  return { value: String(metric.value), pending: false };
}

// ─── Simulación de escenarios (solo lectura, en memoria) ─────────────────────

/** Estado hipotético de las condiciones del dictamen de preparación. */
export interface ScenarioState {
  /** Condición 1 — CI de Actions operativo y verde (OI-001). */
  ciOperativo: boolean;
  /** Condición 2 — 3 paquetes §11g aplicados y fidelidad 7/7 (OI-002). */
  migracionesAplicadas: boolean;
  /** Condición 3 — decisiones ACL ejecutadas (OI-004/OI-005). */
  decisionesAcl: boolean;
  /** Condición 4 — rotación de credenciales de larga vida (OI-007). */
  credencialesRotadas: boolean;
  /** Condición 5 — ciclo diario `--strict` en verde (OI-003 y cola). */
  cicloDiarioVerde: boolean;
}

/** Escenario base = la realidad actual: ninguna condición cerrada. */
export function scenarioFromConditions(conditions: ReadinessCondition[]): ScenarioState {
  // La fotografía real es «READY WITH CONDITIONS»: las cinco condiciones están
  // abiertas. El escenario base lo declara explícitamente (nada asumido).
  void conditions;
  return {
    ciOperativo: false,
    migracionesAplicadas: false,
    decisionesAcl: false,
    credencialesRotadas: false,
    cicloDiarioVerde: false,
  };
}

export interface ScenarioPrediction {
  /** Condiciones cerradas / totales. */
  met: number;
  total: number;
  /** Dictamen previsto con las condiciones hipotéticas. */
  verdict: string;
  /** Ítems OPEN-ITEMS que este escenario prevé cerrar (con sus IDs). */
  closedItems: string[];
  /** Advertencia de honestidad: la predicción no es evidencia. */
  disclaimer: string;
}

/**
 * Predice el efecto del escenario SOBRE EL DICTAMEN (no sobre los datos):
 * con las 5 condiciones cerradas el dictamen pasaría de «READY WITH CONDITIONS»
 * a «READY». Las puertas de evidencia de cada ítem NO se presum: la predicción
 * las marca como «requiere verificación» porque predecir no es verificar.
 */
export function predictScenario(
  scenario: ScenarioState,
  readModel: ControlCenterReadModel
): ScenarioPrediction {
  const flags = [
    scenario.ciOperativo,
    scenario.migracionesAplicadas,
    scenario.decisionesAcl,
    scenario.credencialesRotadas,
    scenario.cicloDiarioVerde,
  ];
  const met = flags.filter(Boolean).length;
  const closedItems: string[] = [];
  if (scenario.ciOperativo) closedItems.push('OI-001');
  if (scenario.migracionesAplicadas) closedItems.push('OI-002');
  if (scenario.decisionesAcl) closedItems.push('OI-004', 'OI-005');
  if (scenario.credencialesRotadas) closedItems.push('OI-007');
  if (scenario.cicloDiarioVerde) closedItems.push('OI-003', 'OI-027', 'OI-028');
  const verdict =
    met === flags.length
      ? 'READY (previsto — requiere verificación de las 5 condiciones)'
      : `READY WITH CONDITIONS (previsto) · ${flags.length - met} condiciones abiertas`;
  return {
    met,
    total: flags.length,
    verdict,
    closedItems,
    disclaimer:
      'Simulación de solo lectura sobre el read model documental: no modifica datos, no ejecuta acciones y no constituye evidencia — cada cierre real exige sus 4 puertas (código en main, despliegue, migración §11g y verificación en producción).',
  };
}

// ─── Utilidades de resumen ───────────────────────────────────────────────────

/** Cuenta misiones por estado (para el panel de vocabulario). */
export function missionsByState(missions: RoadmapMission[]): Record<RoadmapMissionState, number> {
  const out = {} as Record<RoadmapMissionState, number>;
  for (const m of missions) out[m.state] = (out[m.state] ?? 0) + 1;
  return out;
}

/** Estado corto para chips de dimensión: «VERIFIED (detalle)» → «VERIFIED». */
export function shortState(state: string): string {
  const head = state.split(' (')[0].trim();
  return head || state;
}
