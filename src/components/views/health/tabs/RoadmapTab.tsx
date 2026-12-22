'use client';

import React, { useMemo, useState } from 'react';
import { Route, Info, FlaskConical, RotateCcw, ChevronDown } from 'lucide-react';
import { SignalChip, SignalDot, GatePills } from '../components/ControlSignals';
import {
  EVIDENCE_LADDER,
  STATE_LABELS,
  STATE_TONES,
  evidenceComplete,
  missionsByState,
  predictScenario,
  scenarioFromConditions,
  type ScenarioState,
} from '@/lib/control-center/scenario';
import type { ControlCenterReadModel, RoadmapMission, RoadmapMissionState } from '@/lib/control-center/schema';
import { cn } from '@/lib/utils';

/**
 * CENTRO DE CONTROL — ROADMAP (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Panel maestro del roadmap arquitectónico con su vocabulario de estados
 * EXCLUSIVO (un ítem fusionado no es un ítem verificado) y el simulador de
 * escenarios de SOLO LECTURA: las condiciones del dictamen se pueden activar
 * hipotéticamente para razonar sobre el efecto, sin mutar ningún estado real
 * (sin escrituras, sin llamadas a la API, estado en memoria que se reinicia).
 */

export const RoadmapTab: React.FC<{ controlCenter: ControlCenterReadModel }> = ({ controlCenter }) => {
  const { missions, vocabulary } = controlCenter.roadmap;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [scenario, setScenario] = useState<ScenarioState>(() => scenarioFromConditions(controlCenter.readiness.conditions));

  const byState = useMemo(() => missionsByState(missions), [missions]);
  const prediction = useMemo(() => predictScenario(scenario, controlCenter), [scenario, controlCenter]);

  const toggleCondition = (key: keyof ScenarioState) => {
    setScenario((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Vocabulario de estados: la escalera es explícita */}
      <section className="rounded-2xl bg-card border border-border/50 p-5">
        <h2 className="text-xs font-black uppercase tracking-tight flex items-center gap-2">
          <Info className="w-4 h-4 text-primary" />
          Vocabulario de estados (exclusivo, con evidencia)
        </h2>
        <p className="mt-2 text-[11px] font-semibold text-muted-foreground leading-relaxed max-w-4xl">
          Un mismo ítem puede estar abierto en PR, fusionado en main, desplegado, migrado o verificado en producción —
          y cada escalón es un estado DISTINTO que no se colapsa en un «listo». La columna de la derecha muestra cuántas
          misiones de la fotografía están hoy en cada estado.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {EVIDENCE_LADDER.map((step, i) => (
            <React.Fragment key={step.key}>
              {i > 0 && <span className="text-[10px] font-black text-muted-foreground/50">≠</span>}
              <span
                title={step.meaning}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/50 bg-background/50 px-2.5 py-1 text-[9px] font-black uppercase tracking-widest"
              >
                <span className="text-muted-foreground/50">{i + 1}</span>
                {step.label}
              </span>
            </React.Fragment>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
          {vocabulary.map((v) => (
            <div key={v.state} className="flex items-start gap-2">
              <SignalChip tone={STATE_TONES[v.state as RoadmapMissionState]} title={v.meaning}>
                {STATE_LABELS[v.state as RoadmapMissionState]}
                <span className="opacity-60">· {byState[v.state as RoadmapMissionState] ?? 0}</span>
              </SignalChip>
            </div>
          ))}
        </div>
      </section>

      {/* Simulador de escenarios (solo lectura) */}
      <section className="rounded-2xl bg-card border border-[var(--signal-warn-border)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
          <h2 className="text-xs font-black uppercase tracking-tight flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-amber-500" />
            Simulación de escenarios — condiciones del dictamen
          </h2>
          <span className="text-[9px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400">
            Solo lectura · no ejecuta acciones
          </span>
        </div>
        <p className="text-[11px] font-semibold text-muted-foreground leading-relaxed">
          El dictamen actual es <span className="text-foreground font-black">{controlCenter.readiness.verdict}</span>.
          Active hipotéticamente las condiciones y observe el efecto previsto sobre el dictamen y los ítems que
          cerraría — una predicción no es evidencia: cada cierre real exige sus 4 puertas.
        </p>
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            {controlCenter.readiness.conditions.map((cond) => {
              const key = CONDITION_KEYS[cond.id];
              const active = key ? scenario[key] : false;
              return (
                <label
                  key={cond.id}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-all select-none',
                    active
                      ? 'border-[var(--signal-ok-border)] bg-[var(--signal-ok-bg)]'
                      : 'border-border/50 bg-background/50 hover:border-primary/30'
                  )}
                >
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={() => key && toggleCondition(key)}
                    className="mt-0.5 w-4 h-4 accent-emerald-500"
                    aria-label={`Condición ${cond.id}: ${cond.condition}`}
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      Condición {cond.id} · {cond.item}
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold text-foreground leading-snug">{cond.condition}</div>
                    <div className="mt-0.5 text-[9px] font-semibold text-muted-foreground/70">
                      Verificable cuando: {cond.verifiableWhen}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
          <div className="rounded-2xl border border-border/50 bg-background/50 p-4 flex flex-col">
            <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Predicción del escenario</div>
            <div className="mt-2 flex items-center gap-3">
              <div className="text-3xl font-black tracking-tighter leading-none">
                {prediction.met}/{prediction.total}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground leading-tight">
                condiciones
                <br />
                cubiertas
              </div>
            </div>
            <div className="mt-3 text-[11px] font-black leading-snug">{prediction.verdict}</div>
            <div className="mt-3">
              <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Ítems que prevé cerrar</div>
              {prediction.closedItems.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {prediction.closedItems.map((id) => (
                    <SignalChip key={id} tone="info">{id}</SignalChip>
                  ))}
                </div>
              ) : (
                <div className="mt-1 text-[10px] font-semibold text-muted-foreground/60">
                  Ninguno — el escenario coincide con la fotografía actual.
                </div>
              )}
            </div>
            <p className="mt-auto pt-3 text-[9px] font-semibold text-muted-foreground/70 leading-relaxed border-t border-border/30 mt-3">
              {prediction.disclaimer}
            </p>
            <button
              type="button"
              onClick={() => setScenario(scenarioFromConditions(controlCenter.readiness.conditions))}
              className="mt-3 self-start inline-flex items-center gap-2 h-8 px-3.5 rounded-xl border border-border/50 bg-card text-[10px] font-black uppercase tracking-widest text-muted-foreground hover:border-primary/40 transition-all"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer escenario
            </button>
          </div>
        </div>
      </section>

      {/* Panel maestro de misiones */}
      <section className="rounded-2xl bg-card border border-border/50 overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/40">
          <h2 className="text-xs font-black uppercase tracking-tight flex items-center gap-2">
            <Route className="w-4 h-4 text-primary" />
            Panel maestro — {missions.length} misiones/líneas
          </h2>
          <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
            Fotografía {controlCenter.source.fotografia} · ROADMAP §2
          </span>
        </div>
        <ul className="divide-y divide-border/20">
          {missions.map((mission) => (
            <MissionRow
              key={mission.id}
              mission={mission}
              expanded={expanded === mission.id}
              onToggle={() => setExpanded(expanded === mission.id ? null : mission.id)}
            />
          ))}
        </ul>
      </section>

      <p className="text-[9px] font-semibold text-muted-foreground/70 leading-relaxed">
        Fuente canónica: docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md (documento único de misiones). Las puertas de
        evidencia de cada misión se derivan de su estado y evidencia citada; lo que la fuente no declara se muestra como
        «no declarado».
      </p>
    </div>
  );
};

const CONDITION_KEYS: Record<number, keyof ScenarioState> = {
  1: 'ciOperativo',
  2: 'migracionesAplicadas',
  3: 'decisionesAcl',
  4: 'credencialesRotadas',
  5: 'cicloDiarioVerde',
};

function MissionRow({
  mission,
  expanded,
  onToggle,
}: {
  mission: RoadmapMission;
  expanded: boolean;
  onToggle: () => void;
}) {
  const complete = evidenceComplete(mission.gates);
  return (
    <li className="px-5 py-3.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left flex flex-wrap items-start justify-between gap-x-4 gap-y-2 group"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground/60">{mission.area}</span>
            {mission.priority && (
              <span className="text-[9px] font-black uppercase tracking-widest text-primary/70">{mission.priority}</span>
            )}
            {complete && (
              <SignalChip tone="ok" title="Las 4 puertas de evidencia cubiertas">Evidencia completa</SignalChip>
            )}
          </div>
          <div className="mt-0.5 text-[11px] font-bold text-foreground leading-snug">{mission.mission}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SignalChip tone={STATE_TONES[mission.state]} title={mission.stateOriginal}>
            {STATE_LABELS[mission.state]}
          </SignalChip>
          <ChevronDown
            className={cn('w-4 h-4 text-muted-foreground/50 transition-transform', expanded && 'rotate-180')}
            aria-hidden="true"
          />
        </div>
      </button>
      {expanded && (
        <div className="mt-3 space-y-3 pl-1 animate-in fade-in slide-in-from-top-1 duration-200">
          <div className="rounded-xl border border-border/40 bg-background/50 p-3">
            <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground mb-2">
              Puertas de evidencia (4) — estado original: «{mission.stateOriginal}»
            </div>
            <GatePills gates={mission.gates} />
          </div>
          {mission.evidence && (
            <div>
              <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Evidencia citada</div>
              <p className="mt-1 text-[10px] font-semibold text-muted-foreground leading-relaxed">{mission.evidence}</p>
            </div>
          )}
          {mission.remaining && (
            <div>
              <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Trabajo restante</div>
              <p className="mt-1 text-[10px] font-semibold text-muted-foreground leading-relaxed">{mission.remaining}</p>
            </div>
          )}
        </div>
      )}
      {!expanded && (
        <div className="mt-2">
          <GatePills gates={mission.gates} compact />
        </div>
      )}
    </li>
  );
}
