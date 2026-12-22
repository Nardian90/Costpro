import React from 'react';
import { FlaskConical, RotateCcw, Info } from 'lucide-react';
import type { EngineeringControlModel, OpenItem } from '@/lib/engineering-control/schema';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Simulador de escenarios.
 *
 * CONTRATO VINCULANTE (AC-07/AC-08):
 *  - La selección SOLO construye una hipótesis en estado local del navegador:
 *    no marca resuelto, no escribe en OPEN-ITEMS/riesgos/roadmap, no persiste.
 *  - Sin puntuación global ni porcentajes inventados: la proyección numérica
 *    solo se permite con (1) baseline medida, (2) objetivo documentado,
 *    (3) método de cálculo y (4) evidencia trazable. Hoy ningún ítem cumple
 *    los cuatro requisitos → el panel muestra SOLO impacto cualitativo
 *    (Bajo/Medio/Alto) con su porqué, y las métricas sin objetivo documentado
 *    se listan con su baseline medido y «objetivo pendiente».
 */

interface ScenarioPanelProps {
  model: EngineeringControlModel;
  selectedIds: Set<string>;
  onReset: () => void;
}

/** Solo los ítems activos (no resueltos/aceptados) son seleccionables. */
export function isScenarioEligible(item: OpenItem): boolean {
  return (
    item.active &&
    ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'WAITING_OWNER'].includes(item.status)
  );
}

/**
 * Impacto cualitativo determinista, derivado de la prioridad de acción documentada.
 *
 * Clasificación vinculante (corrección hallazgo Codex 2026-12-22):
 *   P0 → Alto — crítico (nivel máximo del registro, por encima de P1)
 *   P1 → Alto · P2 → Medio · P3 → Bajo
 * P0 se evalúa EXPLÍCITAMENTE y en primer lugar: jamás cae al caso por defecto
 * de P3, y su explicación deja claro que es prioridad crítica, no deuda baja.
 */
export function qualitativeImpact(item: OpenItem): {
  level: 'Bajo' | 'Medio' | 'Alto';
  critical: boolean;
  reason: string;
} {
  if (item.priority === 'P0') {
    return {
      level: 'Alto',
      critical: true,
      reason:
        'P0 — prioridad CRÍTICA del registro (máxima urgencia, por encima de P1): exige atención inmediata; no es deuda de baja prioridad',
    };
  }
  if (item.priority === 'P1') {
    return { level: 'Alto', critical: false, reason: 'P1 — prioridad de acción máxima del registro (bloquea la verificación de todo cambio futuro)' };
  }
  if (item.priority === 'P2') {
    return { level: 'Medio', critical: false, reason: 'P2 — prioridad media del registro; impacto funcional o de proceso documentado' };
  }
  if (item.priority === 'P3') {
    return { level: 'Bajo', critical: false, reason: 'P3 — prioridad baja del registro (deuda documentada sin bloqueo operativo)' };
  }
  return { level: 'Bajo', critical: false, reason: 'SIN_PRIORIDAD — el registro no documenta prioridad para este ítem; se trata como deuda documentada' };
}

export const ScenarioPanel: React.FC<ScenarioPanelProps> = ({ model, selectedIds, onReset }) => {
  const selected = React.useMemo(
    () => model.openItems.filter((i) => selectedIds.has(i.id) && isScenarioEligible(i)),
    [model.openItems, selectedIds]
  );

  if (selected.length === 0) {
    return (
      <section
        aria-label="Simulador de escenarios"
        className="rounded-2xl border border-dashed border-border/50 bg-muted/10 p-4 flex items-start gap-3"
      >
        <FlaskConical className="w-4 h-4 text-muted-foreground/50 shrink-0 mt-0.5" aria-hidden />
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          <span className="font-bold">Simulador de escenarios:</span> marque ítems con el checkbox «Escenario»
          para explorar una hipótesis de mejora. La selección nunca modifica el estado real del producto ni
          ningún registro canónico, y se revierte con un clic.
        </p>
      </section>
    );
  }

  // ── Cálculos del escenario (todo en memoria, sobre datos de solo lectura) ──
  const hypotheticalRemaining = model.executive.totalActive - selected.length;

  const affectedComponents = [...new Set(selected.flatMap((i) => i.mapComponents))];
  const componentTitles = affectedComponents.map((id) => model.map.components.find((c) => c.id === id)?.title ?? id);

  const dimensions = [...new Set(selected.flatMap((i) => i.affectedDimensions))];
  const dimensionNames = dimensions.map(
    (key) => `${key} · ${model.dimensions.find((d) => d.key === key)?.name ?? ''}`.trim()
  );

  // Dependencias ENTRE los seleccionados (IDs citados en el campo Dependencias).
  const dependencyLinks = selected
    .map((item) => {
      const refs = item.dependencies.match(/\bOI-\d{3}\b/g) ?? [];
      const within = refs.filter((r) => r !== item.id && selectedIds.has(r));
      return within.length > 0 ? { item: item.id, dependsOn: [...new Set(within)] } : null;
    })
    .filter((x): x is { item: string; dependsOn: string[] } => x !== null);

  // Métricas medibles que podrían mejorar: SOLO las series documentadas cuyo
  // histórico cita componentes afectados por la selección; se muestra el
  // ÚLTIMO VALOR MEDIDO (nunca una proyección) + objetivo pendiente.
  const relatedMetrics = model.missionHistory
    .filter((entry) => entry.affectedComponents.some((c) => affectedComponents.includes(c)))
    .flatMap((entry) =>
      entry.metrics.map((metric) => ({
        metricName: metric.metricName,
        lastValue: typeof metric.after === 'number' ? metric.after : null,
        source: entry.source,
      }))
    );
  const uniqueMetrics = Array.from(
    new Map(relatedMetrics.map((m) => [m.metricName, m])).values()
  );

  return (
    <section
      aria-label="Escenario hipotético de mejora"
      className="rounded-2xl border border-primary/40 bg-primary/5 p-4 space-y-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-primary">
          <FlaskConical className="w-4 h-4" aria-hidden />
          Escenario hipotético — simulación, NO estado real
        </h3>
        <button
          onClick={onReset}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border/50 bg-card text-[10px] font-black uppercase tracking-wider hover:border-primary/50 transition-all"
        >
          <RotateCcw className="w-3 h-3" aria-hidden />
          Reiniciar escenario
        </button>
      </header>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <ScenarioStat value={`${selected.length}`} label="Problemas seleccionados" />
        <ScenarioStat
          value={`${Math.max(0, hypotheticalRemaining)}`}
          label="Activos restantes (hipotético)"
          highlight
        />
        <ScenarioStat value={`${affectedComponents.length}`} label="Componentes afectados" />
        <ScenarioStat value={`${dimensions.length}`} label="Dimensiones que mejorarían" />
      </div>

      <div className="space-y-2.5 text-[11px]">
        {componentTitles.length > 0 && (
          <ScenarioRow label="Componentes del producto afectados">
            <div className="flex flex-wrap gap-1">
              {componentTitles.slice(0, 12).map((title) => (
                <span key={title} className="px-1.5 py-0.5 rounded bg-card/70 border border-border/40 text-[10px]">
                  {title}
                </span>
              ))}
              {componentTitles.length > 12 && (
                <span className="text-[10px] text-muted-foreground/70">+{componentTitles.length - 12} más</span>
              )}
            </div>
          </ScenarioRow>
        )}

        {dimensionNames.length > 0 ? (
          <ScenarioRow label="Dimensiones de calidad que mejorarían">
            <div className="flex flex-wrap gap-1">
              {dimensionNames.map((name) => (
                <span key={name} className="px-1.5 py-0.5 rounded bg-card/70 border border-border/40 text-[10px] font-mono">
                  {name}
                </span>
              ))}
            </div>
          </ScenarioRow>
        ) : (
          <ScenarioRow label="Dimensiones de calidad que mejorarían">
            <p className="text-muted-foreground/70">
              Ninguna dimensión de PRODUCT-READINESS referencia directamente estos ítems.
            </p>
          </ScenarioRow>
        )}

        <ScenarioRow label="Dependencias entre el trabajo seleccionado">
          {dependencyLinks.length === 0 ? (
            <p className="text-muted-foreground/70">
              Sin dependencias cruzadas documentadas entre los ítems seleccionados.
            </p>
          ) : (
            <ul className="space-y-0.5 font-mono text-[10px]">
              {dependencyLinks.map((link) => (
                <li key={link.item}>
                  {link.item} depende de {link.dependsOn.join(' · ')}
                </li>
              ))}
            </ul>
          )}
        </ScenarioRow>

        <ScenarioRow label="Métricas medibles que podrían mejorar">
          {uniqueMetrics.length === 0 ? (
            <p className="text-muted-foreground/70">
              Ninguna métrica medida del histórico está asociada a los componentes seleccionados →{' '}
              <span className="font-bold">Baseline pendiente</span>. No se proyectan cifras sin método.
            </p>
          ) : (
            <ul className="space-y-1">
              {uniqueMetrics.map((metric) => (
                <li key={metric.metricName} className="rounded-lg border border-border/40 bg-card/70 px-2.5 py-1.5">
                  <span className="font-bold">{metric.metricName}</span>
                  {metric.lastValue != null && (
                    <span className="ml-2 text-muted-foreground">último medido: {metric.lastValue}</span>
                  )}
                  <span className="block mt-0.5 text-[10px] text-muted-foreground/70">
                    Objetivo para este escenario: no documentado → solo impacto cualitativo.
                    {` Fuente: ${metric.source.doc} ${metric.source.section ?? ''}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ScenarioRow>

        <ScenarioRow label="Impacto esperado por ítem (cualitativo)">
          <ul className="space-y-1">
            {selected.map((item) => {
              const impact = qualitativeImpact(item);
              return (
                <li key={item.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-mono text-[10px] font-bold text-primary">{item.id}</span>
                  <span
                    className={cn(
                      'px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider',
                      impact.critical && 'bg-red-500/15 text-red-600 dark:text-red-400',
                      !impact.critical && impact.level === 'Alto' && 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                      !impact.critical && impact.level === 'Medio' && 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
                      !impact.critical && impact.level === 'Bajo' && 'bg-muted/40 text-muted-foreground'
                    )}
                  >
                    {impact.critical ? 'Alto — crítico' : impact.level}
                  </span>
                  <span className="text-[10px] text-muted-foreground/70">{impact.reason}</span>
                </li>
              );
            })}
          </ul>
        </ScenarioRow>
      </div>

      <p className="flex items-start gap-2 text-[10px] text-muted-foreground/70 leading-relaxed border-t border-border/30 pt-2.5">
        <Info className="w-3 h-3 shrink-0 mt-0.5" aria-hidden />
        Este panel es una hipótesis reversible calculada en el navegador. No marca problemas como resueltos,
        no modifica OPEN-ITEMS, el registro de riesgos ni el roadmap, y no cambia el estado real de salud del
        producto. No se muestran porcentajes de mejora porque ningún ítem reúne baseline + objetivo + método +
        evidencia trazable. Confianza: media — deriva de prioridades documentadas, no de mediciones del escenario.
      </p>
    </section>
  );
};

function ScenarioStat({ value, label, highlight }: { value: string; label: string; highlight?: boolean }) {
  return (
    <div className={cn('rounded-xl border p-3', highlight ? 'border-primary/40 bg-primary/10' : 'border-border/40 bg-card/70')}>
      <p className="text-xl font-black tabular-nums leading-none">{value}</p>
      <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-muted-foreground leading-tight">{label}</p>
    </div>
  );
}

function ScenarioRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground/60 mb-1">{label}</p>
      {children}
    </div>
  );
}
