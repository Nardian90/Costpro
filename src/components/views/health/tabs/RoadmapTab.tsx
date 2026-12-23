import React from 'react';
import {
  GitBranch,
  GitMerge,
  Rocket,
  Ban,
  Hourglass,
  Infinity as InfinityIcon,
  CheckCircle2,
  AlertTriangle,
  CircleDashed,
  History,
  Github,
  ArrowUpRight,
} from 'lucide-react';
import type { EngineeringControlResponse, RoadmapMissionState } from '@/lib/engineering-control/schema';
import { ProvenanceLine } from '../components/ProvenanceLine';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — TAB 4: ROADMAP.
 *
 * Tablero del roadmap arquitectónico canónico con su vocabulario EXACTO de
 * estados (§0). Distinción vinculante (AC-09/AC-10): un PR abierto NUNCA se
 * representa como fusionado o verificado; «fusionada en main» ≠ «aplicada a
 * producción» ≠ «verificada en producción». Sin conector GitHub autorizado,
 * el tablero muestra la última fotografía verificada con su SHA y fecha.
 */

interface RoadmapTabProps {
  model: EngineeringControlResponse;
  onOpenFinding: (itemId: string) => void;
}

const BOARD_ORDER: RoadmapMissionState[] = [
  'EN_CURSO',
  'PENDIENTE',
  'BLOQUEADA',
  'PARCIAL',
  'FUSIONADA_EN_MAIN',
  'COMPLETADA_EN_CODIGO',
  'COMPLETADA_VERIFICADA_PRODUCCION',
  'DEUDA_HISTORICA_ACEPTADA',
  'NO_DETERMINADO',
];

const BOARD_COLUMNS: Record<
  RoadmapMissionState,
  { title: string; icon: React.ComponentType<{ className?: string }>; tone: string; hint: string }
> = {
  EN_CURSO: {
    title: 'En curso',
    icon: InfinityIcon,
    tone: 'border-primary/40 bg-primary/5',
    hint: 'Trabajo activo documentado',
  },
  PENDIENTE: {
    title: 'Pendiente',
    icon: Hourglass,
    tone: 'border-border/40 bg-card/30',
    hint: 'Definida, sin empezar',
  },
  BLOQUEADA: {
    title: 'Bloqueada (propietario/limitación)',
    icon: Ban,
    tone: 'border-red-500/30 bg-red-500/5',
    hint: 'Requiere decisión/autorización o resolver la limitación',
  },
  PARCIAL: {
    title: 'Parcial',
    icon: AlertTriangle,
    tone: 'border-amber-500/30 bg-amber-500/5',
    hint: 'Parte entregada y verificada; «trabajo restante» vinculante',
  },
  FUSIONADA_EN_MAIN: {
    title: 'Fusionada en main — producción pendiente de verificar',
    icon: GitMerge,
    tone: 'border-sky-500/30 bg-sky-500/5',
    hint: 'Merge SÍ; CI/verificación NO disponible (R-38)',
  },
  COMPLETADA_EN_CODIGO: {
    title: 'Completada en código',
    icon: GitBranch,
    tone: 'border-emerald-500/25 bg-emerald-500/5',
    hint: 'PR fusionado; sin afirmación de verificación productiva §11g',
  },
  COMPLETADA_VERIFICADA_PRODUCCION: {
    title: 'Completada y verificada en producción',
    icon: Rocket,
    tone: 'border-emerald-500/40 bg-emerald-500/10',
    hint: 'Merge + aplicación/verificación §11g con sondas en vivo',
  },
  DEUDA_HISTORICA_ACEPTADA: {
    title: 'Deuda histórica aceptada',
    icon: CircleDashed,
    tone: 'border-border/30 bg-muted/20',
    hint: 'Divergencia documentada y aceptada como está',
  },
  NO_DETERMINADO: {
    title: 'Estado no determinado',
    icon: CircleDashed,
    tone: 'border-border/30 bg-muted/10',
    hint: 'La fuente no permite determinar el estado — se muestra sin inventar',
  },
};

export const RoadmapTab: React.FC<RoadmapTabProps> = ({ model, onOpenFinding }) => {
  const { missions, roadmapVocabulary, missionHistory, snapshot, meta } = model.model;

  const byState = React.useMemo(() => {
    const groups = new Map<RoadmapMissionState, typeof missions>();
    for (const mission of missions) {
      const list = groups.get(mission.state) ?? [];
      list.push(mission);
      groups.set(mission.state, list);
    }
    return groups;
  }, [missions]);

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <header>
        <h2 className="text-sm font-black uppercase tracking-widest">Roadmap de ingeniería</h2>
        <div className="mt-1.5 rounded-xl border border-border/40 bg-card/40 px-3 py-2 text-[10px] text-muted-foreground leading-relaxed">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <Github className="w-3 h-3" aria-hidden />
            Fotografía verificada {snapshot.date} · <span className="font-mono">{snapshot.sha.slice(0, 10)}</span>
            {meta.sourceCommit.slice(0, 10) !== snapshot.sha.slice(0, 10) && (
              <>
                {' '}· modelo generado sobre <span className="font-mono">{meta.sourceCommit.slice(0, 10)}</span>
              </>
            )}
          </span>
          <span className="block mt-0.5">
            Sin sincronización en vivo con GitHub (no existe conector autorizado server-side): el tablero
            refleja el ROADMAP canónico del commit citado. Un PR abierto (p. ej. #1901) NO aparece aquí como
            fusionado ni verificado — solo la fusión y verificación documentadas cambian el estado.
          </span>
        </div>
      </header>

      {/* Vocabulario de estados (§0) — fuente de la semántica */}
      <details className="rounded-xl border border-border/40 bg-card/30 text-[10px]">
        <summary className="cursor-pointer px-3 py-2 font-black uppercase tracking-widest text-muted-foreground select-none">
          Vocabulario de estados del roadmap (canónico §0)
        </summary>
        <ul className="px-4 pb-3 pt-1 space-y-1">
          {roadmapVocabulary.map((term) => (
            <li key={term.label} className="leading-relaxed">
              <span className="font-bold">{term.label}:</span>{' '}
              <span className="text-muted-foreground">{term.meaning}</span>
            </li>
          ))}
        </ul>
      </details>

      {/* Tablero por estado */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {BOARD_ORDER.filter((state) => (byState.get(state)?.length ?? 0) > 0).map((state) => {
          const column = BOARD_COLUMNS[state];
          const list = byState.get(state) ?? [];
          const Icon = column.icon;
          return (
            <section
              key={state}
              aria-label={`Misiones: ${column.title}`}
              className={cn('rounded-2xl border p-3 sm:p-4', column.tone)}
            >
              <header className="flex items-baseline justify-between gap-2 mb-3">
                <h3 className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                  <Icon className="w-4 h-4" aria-hidden />
                  {column.title}
                </h3>
                <span className="text-[10px] font-mono text-muted-foreground/60">{list.length}</span>
              </header>
              <p className="sr-only">{column.hint}</p>
              <ul className="space-y-2">
                {list.map((mission) => (
                  <li key={`${mission.source.section}-${mission.id}`} className="rounded-xl border border-border/40 bg-card/70 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[11px] font-bold leading-snug">{mission.title}</p>
                      {mission.priority && mission.priority !== '—' && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-muted/40 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                          {mission.priority}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[9px] font-black uppercase tracking-widest text-muted-foreground/60">
                      {mission.area} · <span className="font-normal normal-case tracking-normal">{mission.stateRaw}</span>
                    </p>
                    {mission.evidence && (
                      <p className="mt-1.5 text-[10px] text-muted-foreground/80 leading-relaxed line-clamp-3" title={mission.evidence}>
                        {mission.evidence}
                      </p>
                    )}
                    {mission.remainingWork && mission.remainingWork !== '—' && (
                      <p className="mt-1 text-[10px] leading-relaxed text-amber-600/90 dark:text-amber-400/90 line-clamp-2">
                        Restante: {mission.remainingWork}
                      </p>
                    )}
                    {mission.acceptanceCriteria && (
                      <p className="mt-1 text-[10px] text-muted-foreground/70 leading-relaxed line-clamp-2">
                        Aceptación: {mission.acceptanceCriteria}
                      </p>
                    )}
                    {mission.relatedOpenItems.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {mission.relatedOpenItems.map((oi) => (
                          <button
                            key={oi}
                            onClick={() => onOpenFinding(oi)}
                            className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[9px] font-bold text-primary hover:bg-primary/10 transition-colors inline-flex items-center gap-1"
                          >
                            {oi}
                            <ArrowUpRight className="w-2.5 h-2.5" aria-hidden />
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-2 pt-1.5 border-t border-border/20">
                      <ProvenanceLine source={mission.source} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {/* Histórico antes/después por misión (solo medición comparable) */}
      <section aria-labelledby="roadmap-history-title">
        <h3 id="roadmap-history-title" className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest mb-3">
          <History className="w-4 h-4 text-primary" aria-hidden />
          Evolución por misión — antes/después con evidencia comparable
        </h3>
        <div className="space-y-2.5">
          {missionHistory.map((entry) => (
            <article key={entry.missionId} className="rounded-xl border border-border/40 bg-card/60 p-4">
              <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <h4 className="text-xs font-black leading-tight">{entry.title}</h4>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                    {entry.missionId} · {entry.pr} · {entry.date}
                  </p>
                </div>
                <span
                  className={cn(
                    'shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider',
                    entry.productionVerification.includes('VERIFICADA EN PRODUCCIÓN') ||
                      entry.productionVerification.includes('§11g')
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                      : 'bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-400'
                  )}
                >
                  {entry.productionVerification.includes('VERIFICADA EN PRODUCCIÓN') ? (
                    <CheckCircle2 className="w-3 h-3" aria-hidden />
                  ) : (
                    <GitMerge className="w-3 h-3" aria-hidden />
                  )}
                  {entry.productionVerification.includes('§11g') && entry.productionVerification.includes('FUSIONADA')
                    ? 'Fusionada — verificación §11g citada'
                    : entry.productionVerification}
                </span>
              </header>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {entry.metrics.map((metric) => (
                  <div key={`${entry.missionId}-${metric.metricId}`} className="rounded-lg border border-border/40 bg-card/70 p-2.5">
                    <p className="text-[10px] font-bold leading-tight">{metric.metricName}</p>
                    <p className="mt-1 flex items-baseline gap-2 font-black tabular-nums text-sm">
                      {metric.comparable && typeof metric.before === 'number' ? (
                        <>
                          <span className="text-muted-foreground/70">{metric.before}</span>
                          <span aria-hidden className="text-primary">→</span>
                          <span className="text-emerald-600 dark:text-emerald-400">{metric.after}</span>
                          <span className="text-[10px] font-bold text-muted-foreground">{metric.unit}</span>
                        </>
                      ) : (
                        <span className="text-[11px] font-bold text-muted-foreground">
                          {typeof metric.after === 'number' ? `${metric.after} ${metric.unit}` : ''} — Baseline pendiente (no comparable)
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-[9px] text-muted-foreground/60">
                      {metric.source.doc} {metric.source.section ?? ''}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[10px] text-muted-foreground/80 leading-relaxed">
                <p><span className="font-bold text-foreground/80">Pruebas:</span> {entry.testsExecuted}</p>
                {entry.riskChanges.length > 0 && (
                  <p><span className="font-bold text-foreground/80">Riesgos:</span> {entry.riskChanges.join(' · ')}</p>
                )}
                <p className="sm:col-span-2"><span className="font-bold text-foreground/80">Limitaciones:</span> {entry.limitations}</p>
              </div>
              <div className="mt-2 pt-1.5 border-t border-border/20">
                <ProvenanceLine source={entry.source} />
              </div>
            </article>
          ))}
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground/60 leading-relaxed">
          Solo misiones con mediciones comparables documentadas (mismo alcance y método). Los valores son
          mediciones fechadas de las fuentes citadas — no se promedian series de distinto SHA ni se infiere
          mejora de rendimiento por refactor sin medición.
        </p>
      </section>
    </div>
  );
};
