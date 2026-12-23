import React from 'react';
import { Filter, X, ClipboardList, ChevronDown } from 'lucide-react';
import type {
  EngineeringControlResponse,
  FindingCategory,
  ItemPriority,
  ItemStatus,
  OpenItem,
} from '@/lib/engineering-control/schema';
import { ProvenanceLine } from '../components/ProvenanceLine';
import { ScenarioPanel, isScenarioEligible } from '../components/ScenarioPanel';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — TAB 3: HALLAZGOS.
 *
 * Consume el registro canónico OPEN-ITEMS (proyección del read model) con
 * filtros por categoría y estado/prioridad (AC-06). Los riesgos formales NO
 * se duplican: se referencian con su ID y estado del registro canónico.
 *
 * El checkbox «Incluir en escenario» SOLO construye una hipótesis reversible
 * en estado local del navegador (AC-07): no marca resuelto, no toca OPEN-ITEMS,
 * el registro de riesgos ni el roadmap.
 */

interface FindingsTabProps {
  model: EngineeringControlResponse;
  /** Ítem a abrir en el drawer (navegación desde Mapa/Roadmap). */
  focusItemId?: string | null;
  onFocusHandled?: () => void;
}

const CATEGORIES: Array<{ id: FindingCategory; label: string }> = [
  { id: 'quality_testing', label: 'Calidad / Testing' },
  { id: 'security', label: 'Seguridad' },
  { id: 'architecture', label: 'Arquitectura' },
  { id: 'ui_ux', label: 'UI/UX' },
  { id: 'data_database', label: 'Datos / BD' },
  { id: 'platform_operations', label: 'Plataforma / Ops' },
  { id: 'documentation', label: 'Documentación' },
];

const PRIORITIES: ItemPriority[] = ['P0', 'P1', 'P2', 'P3'];

const STATUSES: Array<{ id: ItemStatus; label: string }> = [
  { id: 'OPEN', label: 'Abierto' },
  { id: 'IN_PROGRESS', label: 'En progreso' },
  { id: 'BLOCKED', label: 'Bloqueado' },
  { id: 'WAITING_OWNER', label: 'Esperando al propietario' },
  { id: 'DEFERRED', label: 'Aplazado' },
  { id: 'ACCEPTED_RISK', label: 'Riesgo aceptado' },
  { id: 'RESOLVED_PENDING_VERIFICATION', label: 'Resuelto sin verificar' },
  { id: 'CLOSED_VERIFIED', label: 'Cerrado verificado' },
];

const STATUS_STYLE: Record<ItemStatus, string> = {
  OPEN: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400',
  IN_PROGRESS: 'bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-400',
  BLOCKED: 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400',
  WAITING_OWNER: 'bg-violet-500/10 border-violet-500/30 text-violet-600 dark:text-violet-400',
  DEFERRED: 'bg-muted/30 border-border/50 text-muted-foreground',
  ACCEPTED_RISK: 'bg-muted/30 border-border/50 text-muted-foreground',
  RESOLVED_PENDING_VERIFICATION: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
  CLOSED_VERIFIED: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
};

const PRIORITY_STYLE: Record<ItemPriority, string> = {
  P0: 'bg-red-500/15 text-red-600 dark:text-red-400',
  P1: 'bg-red-500/15 text-red-600 dark:text-red-400',
  P2: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  P3: 'bg-muted/40 text-muted-foreground',
  SIN_PRIORIDAD: 'bg-muted/40 text-muted-foreground',
};

export const FindingsTab: React.FC<FindingsTabProps> = ({ model, focusItemId, onFocusHandled }) => {
  const { openItems, executive, riskSummary } = model.model;
  const [category, setCategory] = React.useState<FindingCategory | 'all'>('all');
  const [priority, setPriority] = React.useState<ItemPriority | null>(null);
  const [status, setStatus] = React.useState<ItemStatus | null>(null);
  const [drawerId, setDrawerId] = React.useState<string | null>(null);
  const [scenario, setScenario] = React.useState<Set<string>>(new Set());

  // Navegación desde otras pestañas: abrir el drawer del ítem enfocado.
  React.useEffect(() => {
    if (focusItemId) {
      setDrawerId(focusItemId);
      onFocusHandled?.();
    }
  }, [focusItemId, onFocusHandled]);

  const riskById = React.useMemo(
    () => new Map(model.model.risks.map((r) => [r.id, r])),
    [model.model.risks]
  );

  const filtered = React.useMemo(
    () =>
      openItems.filter((item) => {
        if (category !== 'all' && item.category !== category) return false;
        if (priority && item.priority !== priority) return false;
        if (status && item.status !== status) return false;
        return true;
      }),
    [openItems, category, priority, status]
  );

  const toggleScenario = (id: string) => {
    setScenario((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearFilters = () => {
    setCategory('all');
    setPriority(null);
    setStatus(null);
  };

  const hasActiveFilter = category !== 'all' || priority !== null || status !== null;
  const drawerItem = drawerId ? openItems.find((i) => i.id === drawerId) ?? null : null;

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <header>
        <h2 className="text-sm font-black uppercase tracking-widest">Hallazgos</h2>
        <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
          Registro canónico OPEN-ITEMS · {executive.totalActive} activos ({executive.p1} P1 · {executive.p2} P2 ·{' '}
          {executive.p3} P3) · fotografía {model.model.snapshot.date}. Riesgos formales: {riskSummary.total} en
          el registro v{riskSummary.version} ({riskSummary.open} abiertos) — se referencian, no se duplican.
        </p>
      </header>

      {/* Filtros */}
      <div className="space-y-2 rounded-2xl border border-border/30 bg-card/30 p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por categoría">
          <Filter className="w-3.5 h-3.5 text-muted-foreground/60 mr-1" aria-hidden />
          <FilterChip active={category === 'all'} onClick={() => setCategory('all')}>
            Todas
          </FilterChip>
          {CATEGORIES.map((cat) => (
            <FilterChip key={cat.id} active={category === cat.id} onClick={() => setCategory(cat.id)}>
              {cat.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por prioridad y estado">
          {PRIORITIES.map((p) => (
            <FilterChip key={p} active={priority === p} onClick={() => setPriority(priority === p ? null : p)}>
              {p}
            </FilterChip>
          ))}
          <span aria-hidden className="text-muted-foreground/30 mx-1">|</span>
          {STATUSES.map((s) => (
            <FilterChip key={s.id} active={status === s.id} onClick={() => setStatus(status === s.id ? null : s.id)}>
              {s.label}
            </FilterChip>
          ))}
          {hasActiveFilter && (
            <button
              onClick={clearFilters}
              className="ml-1 text-[10px] font-bold uppercase tracking-wider text-primary hover:underline"
            >
              Limpiar
            </button>
          )}
        </div>
        <p className="text-[10px] text-muted-foreground/60">{filtered.length} de {openItems.length} ítems mostrados.</p>
      </div>

      {/* Lista de hallazgos */}
      <ul className="space-y-2">
        {filtered.map((item) => {
          const eligible = isScenarioEligible(item);
          const selected = scenario.has(item.id);
          return (
            <li
              key={item.id}
              className={cn(
                'rounded-xl border bg-card/60 p-3 transition-all',
                selected ? 'border-primary/50 ring-1 ring-primary/30' : 'border-border/40'
              )}
            >
              <div className="flex items-start gap-3">
                {eligible && (
                  <label className="flex items-center gap-1.5 shrink-0 pt-1 cursor-pointer select-none" title="Incluir en escenario hipotético">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleScenario(item.id)}
                      className="w-4 h-4 rounded border-border accent-primary cursor-pointer"
                      aria-label={`Incluir ${item.id} en escenario`}
                    />
                    <span className="hidden sm:inline text-[9px] font-black uppercase tracking-wider text-muted-foreground/70">
                      Escenario
                    </span>
                  </label>
                )}
                <button
                  onClick={() => setDrawerId(item.id)}
                  className="flex-1 min-w-0 text-left group"
                  aria-label={`Abrir detalle de ${item.id}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-black text-primary">{item.id}</span>
                    <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider', PRIORITY_STYLE[item.priority])}>
                      {item.priority}
                    </span>
                    <span className={cn('px-1.5 py-0.5 rounded border text-[9px] font-black uppercase tracking-wider', STATUS_STYLE[item.status])}>
                      {item.status.replaceAll('_', ' ')}
                    </span>
                    {!item.active && (
                      <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground/60">
                        (referencia)
                      </span>
                    )}
                    <ChevronDown className="ml-auto w-3.5 h-3.5 text-muted-foreground/40 transition-transform group-hover:translate-y-0.5 shrink-0" aria-hidden />
                  </div>
                  <p className="mt-1 text-xs font-bold leading-snug">{item.title}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground/80 leading-snug line-clamp-1">{item.impact}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] font-semibold text-muted-foreground/60">
                    <span>{item.domainRaw}</span>
                    {item.affectedDimensions.length > 0 && <span>Dims: {item.affectedDimensions.join('·')}</span>}
                    {item.referencedRisks.length > 0 && (
                      <span className="font-mono">{item.referencedRisks.map((r) => riskById.get(r)?.status ?? '').filter(Boolean).length > 0 ? item.referencedRisks.join('·') : item.referencedRisks.join('·')}</span>
                    )}
                  </div>
                </button>
              </div>
            </li>
          );
        })}
        {filtered.length === 0 && (
          <li className="rounded-xl border border-border/40 bg-card/40 p-6 text-center text-[11px] text-muted-foreground">
            Sin ítems para el filtro seleccionado.
          </li>
        )}
      </ul>

      {/* Panel de escenario (separado del estado real) */}
      <ScenarioPanel model={model.model} selectedIds={scenario} onReset={() => setScenario(new Set())} />

      {/* Drawer de detalle */}
      <FindingDrawer item={drawerItem} riskById={riskById} onClose={() => setDrawerId(null)} />
    </div>
  );
};

// ─── Ficha de detalle (drawer) ────────────────────────────────────────────────

interface FindingDrawerProps {
  item: OpenItem | null;
  riskById: Map<string, { id: string; title: string; status: string; severity: string; priority: string }>;
  onClose: () => void;
}

function FindingDrawer({ item, riskById, onClose }: FindingDrawerProps) {
  if (!item) return null;
  return (
    <aside
      aria-label={`Detalle de ${item.id}`}
      className="fixed inset-x-0 bottom-0 z-50 sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[27rem] max-h-[80vh] sm:max-h-none overflow-y-auto no-scrollbar border-t sm:border-t-0 sm:border-l border-border/40 bg-card/95 backdrop-blur-xl shadow-2xl p-4 sm:p-5 animate-in slide-in-from-bottom-4 sm:slide-in-from-right-4 duration-300"
    >
      <header className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-black text-primary">{item.id}</span>
            <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider', PRIORITY_STYLE[item.priority])}>
              {item.priority}
            </span>
            <span className={cn('px-1.5 py-0.5 rounded border text-[9px] font-black uppercase tracking-wider', STATUS_STYLE[item.status])}>
              {item.status.replaceAll('_', ' ')}
            </span>
          </div>
          <h3 className="mt-1.5 text-sm font-black leading-tight">{item.title}</h3>
        </div>
        <button onClick={onClose} aria-label="Cerrar detalle" className="shrink-0 p-1.5 rounded-lg hover:bg-muted/40 transition-colors">
          <X className="w-4 h-4" aria-hidden />
        </button>
      </header>

      <div className="space-y-3 text-[11px]">
        {item.type && <DrawerField label="Tipo">{item.type}</DrawerField>}
        <DrawerField label="Dominio">{item.domainRaw}</DrawerField>
        <DrawerField label="Impacto">{item.impact}</DrawerField>
        <DrawerField label="Próxima acción">{item.nextAction}</DrawerField>
        {item.acceptanceCriteria && <DrawerField label="Criterios de aceptación">{item.acceptanceCriteria}</DrawerField>}
        {item.dependencies && <DrawerField label="Dependencias">{item.dependencies}</DrawerField>}
        {item.evidence && (
          <DrawerField label="Evidencia">
            <p className="leading-relaxed text-muted-foreground">{item.evidence}</p>
          </DrawerField>
        )}

        {item.affectedDimensions.length > 0 && (
          <DrawerField label="Dimensiones afectadas">
            <div className="flex flex-wrap gap-1">
              {item.affectedDimensions.map((d) => (
                <code key={d} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">{d}</code>
              ))}
            </div>
          </DrawerField>
        )}

        {item.mapComponents.length > 0 && (
          <DrawerField label="Componentes del mapa">
            <div className="flex flex-wrap gap-1">
              {item.mapComponents.map((c) => (
                <code key={c} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">{c}</code>
              ))}
            </div>
          </DrawerField>
        )}

        {item.referencedRisks.length > 0 && (
          <DrawerField label="Riesgos formales (canónicos: RISK-REGISTER)">
            <ul className="space-y-1">
              {item.referencedRisks.map((id) => {
                const risk = riskById.get(id);
                return (
                  <li key={id} className="rounded-lg border border-border/40 bg-card/70 px-2.5 py-1.5">
                    <span className="font-mono text-[10px] font-bold text-primary">{id}</span>
                    {risk && (
                      <span className="ml-2 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                        {risk.status} · {risk.severity}
                      </span>
                    )}
                    {risk && <span className="block mt-0.5 text-[11px] leading-snug">{risk.title}</span>}
                  </li>
                );
              })}
            </ul>
          </DrawerField>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-border/30">
        <ProvenanceLine source={item.source} />
      </div>
    </aside>
  );
}

function DrawerField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground/60 mb-1">{label}</p>
      <div className="leading-relaxed text-foreground/90">{children}</div>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'px-2.5 py-1 rounded-lg border text-[10px] font-bold uppercase tracking-wider transition-all',
        active
          ? 'bg-primary text-primary-foreground border-primary shadow'
          : 'bg-card/60 border-border/40 text-muted-foreground hover:border-border'
      )}
    >
      {children}
    </button>
  );
}
