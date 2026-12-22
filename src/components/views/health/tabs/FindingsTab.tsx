import React, { useMemo, useState } from 'react';
import { Search, ShieldAlert, Clock as UserClockIcon, AlertTriangle, Ban } from 'lucide-react';
import { SignalChip } from '../components/ControlSignals';
import {
  OPEN_ITEM_STATE_LABELS,
  OPEN_ITEM_STATE_TONES,
  PRIORITY_TONES,
} from '@/lib/control-center/scenario';
import type { ControlCenterReadModel, OpenItem, OpenItemPriority, OpenItemState } from '@/lib/control-center/schema';

/**
 * CENTRO DE CONTROL — HALLAZGOS (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Registro priorizado de pendientes (OPEN-ITEMS) y estado del registro de
 * riesgos, proyectados desde el read model documental. El filtro es de solo
 * lectura (estado local de la vista); los estados usan el vocabulario estricto:
 * nada se marca «resuelto» sin su verificación.
 */

type StateFilter = 'TODOS' | OpenItemState;

const PRIORITY_ORDER: Record<OpenItemPriority, number> = { P0: 0, P1: 1, P2: 2, P3: 3, NA: 4 };

export const FindingsTab: React.FC<{ controlCenter: ControlCenterReadModel }> = ({ controlCenter }) => {
  const { executive, items, honestReading } = controlCenter.openItems;
  const [stateFilter, setStateFilter] = useState<StateFilter>('TODOS');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((it) => (stateFilter === 'TODOS' ? true : it.state === stateFilter))
      .filter((it) => (q ? `${it.id} ${it.title} ${it.domain} ${it.nextAction}`.toLowerCase().includes(q) : true))
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.id.localeCompare(b.id));
  }, [items, stateFilter, query]);

  const stateCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const it of items) counts[it.state] = (counts[it.state] ?? 0) + 1;
    return counts;
  }, [items]);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Resumen ejecutivo de hallazgos */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <SummaryTile label="Activos" value={executive.activos} tone="warn" icon={ShieldAlert} />
        <SummaryTile label="P0 críticos" value={executive.p0} tone={executive.p0 > 0 ? 'danger' : 'ok'} icon={ShieldAlert} />
        <SummaryTile label="P1 altos" value={executive.p1} tone={executive.p1 > 0 ? 'danger' : 'ok'} icon={ShieldAlert} />
        <SummaryTile label="P2 medios" value={executive.p2} tone="warn" icon={ShieldAlert} />
        <SummaryTile label="P3 bajos" value={executive.p3} tone="idle" icon={ShieldAlert} />
        <SummaryTile
          label="Esperan al propietario"
          value={executive.waitingOwner.total}
          tone="danger"
          icon={UserClockIcon}
          caption={`${executive.waitingOwner.decisions} decisiones + ${executive.waitingOwner.actions} acciones`}
        />
      </div>

      {/* Lectura honesta */}
      <section className="rounded-2xl bg-card border border-border/50 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" />
          <p className="text-[11px] font-semibold text-muted-foreground leading-relaxed">
            <span className="font-black uppercase tracking-widest text-foreground">Lectura honesta del registro:</span>{' '}
            {honestReading}
          </p>
        </div>
      </section>

      {/* Filtros de solo lectura */}
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip active={stateFilter === 'TODOS'} onClick={() => setStateFilter('TODOS')}>
          Todos ({items.length})
        </FilterChip>
        {(Object.keys(OPEN_ITEM_STATE_LABELS) as OpenItemState[]).map((s) =>
          stateCounts[s] ? (
            <FilterChip key={s} active={stateFilter === s} onClick={() => setStateFilter(s)}>
              {OPEN_ITEM_STATE_LABELS[s]} ({stateCounts[s]})
            </FilterChip>
          ) : null
        )}
        <div className="relative ml-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/60" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por ID, problema, dominio o acción…"
            aria-label="Filtrar hallazgos"
            className="h-8 w-full sm:w-72 rounded-xl border border-border/50 bg-card pl-8 pr-3 text-[11px] font-semibold placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
      </div>

      {/* Tabla priorizada de pendientes */}
      <section className="rounded-2xl bg-card border border-border/50 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border/40 text-[9px] font-black uppercase tracking-widest text-muted-foreground">
                <th className="px-4 py-3 whitespace-nowrap">Prioridad</th>
                <th className="px-4 py-3">Ítem</th>
                <th className="px-4 py-3 whitespace-nowrap">Dominio</th>
                <th className="px-4 py-3 whitespace-nowrap">Estado</th>
                <th className="px-4 py-3">Próxima acción</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => (
                <OpenItemRow key={it.id} item={it} />
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[11px] font-semibold text-muted-foreground">
                    Ningún ítem cumple el filtro actual.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Registro de riesgos */}
      <section className="rounded-2xl bg-card border border-border/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-xs font-black uppercase tracking-tight">Registro de riesgos (v{controlCenter.risks.registerVersion})</h2>
          <span className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
            {controlCenter.risks.total} riesgos · ciclo diario risk-scan
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(controlCenter.risks.byStatus).map(([status, count]) => (
            <SignalChip
              key={status}
              tone={status === 'VERIFIED' ? 'ok' : status === 'OPEN' ? 'warn' : status === 'SOLVED' ? 'info' : 'idle'}
              title={`Riesgos con estado ${status}`}
            >
              {status}: {count}
            </SignalChip>
          ))}
        </div>
        <p className="mt-3 text-[10px] font-semibold text-muted-foreground/80 leading-relaxed">
          {controlCenter.risks.strictScanNote}
        </p>
        {controlCenter.risks.open.length > 0 && (
          <ul className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-2">
            {controlCenter.risks.open.map((risk) => (
              <li
                key={risk.id}
                className="flex items-start gap-2 rounded-xl border border-border/40 bg-background/50 px-3 py-2"
                title={`${risk.klass} · ${risk.owner}`}
              >
                <Ban className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" />
                <div className="min-w-0 text-[10px] font-semibold leading-relaxed">
                  <span className="font-black text-foreground">{risk.id}</span>{' '}
                  <span className="text-muted-foreground">{risk.title}</span>{' '}
                  <span className="text-muted-foreground/60">({risk.priority} · {risk.klass})</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-[9px] font-semibold text-muted-foreground/70 leading-relaxed">
        Fuente canónica: docs/governance/OPEN-ITEMS.md (fotografía {controlCenter.source.fotografia}) y
        docs/quality/business-rules/risk-register.json v{controlCenter.risks.registerVersion}. «Resuelto (verificación
        pendiente)» no es «verificado»: el vocabulario distingue cada estado.
      </p>
    </div>
  );
};

function OpenItemRow({ item }: { item: OpenItem }) {
  return (
    <tr className="border-b border-border/20 last:border-none hover:bg-muted/20 transition-colors align-top">
      <td className="px-4 py-3 whitespace-nowrap">
        <SignalChip tone={PRIORITY_TONES[item.priority]}>{item.priority === 'NA' ? '—' : item.priority}</SignalChip>
      </td>
      <td className="px-4 py-3 min-w-64">
        <div className="text-[11px] font-black leading-snug">
          <span className="text-foreground">{item.id}</span> · {item.title}
        </div>
        <div className="mt-1 text-[9px] font-semibold text-muted-foreground/70 leading-snug">{item.impact}</div>
      </td>
      <td className="px-4 py-3 whitespace-nowrap text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
        {item.domain}
      </td>
      <td className="px-4 py-3 whitespace-nowrap">
        <SignalChip tone={OPEN_ITEM_STATE_TONES[item.state]}>{OPEN_ITEM_STATE_LABELS[item.state]}</SignalChip>
      </td>
      <td className="px-4 py-3 text-[10px] font-semibold text-muted-foreground leading-relaxed min-w-56">
        {item.nextAction}
      </td>
    </tr>
  );
}

function SummaryTile({
  label,
  value,
  tone,
  icon: Icon,
  caption,
}: {
  label: string;
  value: number;
  tone: 'ok' | 'warn' | 'danger' | 'idle';
  icon: React.ComponentType<{ className?: string }>;
  caption?: string;
}) {
  const borderTone = {
    ok: 'border-[var(--signal-ok-border)]',
    warn: 'border-[var(--signal-warn-border)]',
    danger: 'border-[var(--signal-danger-border)]',
    idle: 'border-[var(--signal-idle-border)]',
  }[tone];
  return (
    <div className={`rounded-2xl border ${borderTone} bg-card p-4`}>
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className="w-3.5 h-3.5" />
        <span className="text-[9px] font-black uppercase tracking-widest leading-tight">{label}</span>
      </div>
      <div className="mt-2 text-2xl font-black tracking-tighter leading-none">{value}</div>
      {caption && <div className="mt-1 text-[9px] font-bold uppercase tracking-widest text-muted-foreground/60">{caption}</div>}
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
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cnChip(active)}
    >
      {children}
    </button>
  );
}

function cnChip(active: boolean): string {
  return [
    'h-8 px-3.5 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-all',
    active
      ? 'bg-primary text-primary-foreground border-primary shadow-lg'
      : 'bg-card text-muted-foreground border-border/50 hover:border-primary/40',
  ].join(' ');
}
