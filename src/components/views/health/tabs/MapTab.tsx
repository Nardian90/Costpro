import React from 'react';
import {
  Boxes,
  ArrowDown,
  Eye,
  ShieldAlert,
  CircleAlert,
  CircleHelp,
  CircleCheck,
  Route,
  ServerCog,
  Database,
  CloudCog,
  X,
  ArrowUpRight,
} from 'lucide-react';
import type {
  ComponentHealth,
  EngineeringControlResponse,
  MapComponent,
  MapLayerId,
  OpenItem,
} from '@/lib/engineering-control/schema';
import { ProvenanceLine } from '../components/ProvenanceLine';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — TAB 2: MAPA DEL PRODUCTO.
 *
 * Tablero visual por capas (no grafo dirigido): EXPERIENCIA → API →
 * SERVICIOS → DATOS → PLATAFORMA. Cada tarjeta es un componente REAL del
 * producto (vista/puerta/servicio/elemento de datos/plataforma) con su estado
 * de salud derivado de OIs abiertos + verificación documentada (AC-04).
 *
 * Al seleccionar un componente se resaltan sus relaciones documentadas y se
 * abre el panel lateral con vistas/rutas/servicios/datos, problemas, riesgos,
 * tests y evidencia (AC-05).
 */

interface MapTabProps {
  model: EngineeringControlResponse;
  /** Abre el hallazgo indicado en la pestaña Hallazgos (navegación componente → problema). */
  onOpenFinding: (itemId: string) => void;
}

type HealthFilter = 'all' | 'verified' | 'attention' | 'unresolved' | 'not_assessed';

const FILTERS: Array<{ id: HealthFilter; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'all', label: 'Todos', icon: Boxes },
  { id: 'verified', label: 'Verificados', icon: CircleCheck },
  { id: 'attention', label: 'Atención / parcial', icon: ShieldAlert },
  { id: 'unresolved', label: 'Sin resolver', icon: CircleAlert },
  { id: 'not_assessed', label: 'No evaluados', icon: CircleHelp },
];

const HEALTH_STYLE: Record<ComponentHealth, { dot: string; chip: string; label: string }> = {
  verified: { dot: 'bg-emerald-500', chip: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400', label: 'Verificado' },
  partially_verified: { dot: 'bg-amber-400', chip: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400', label: 'Parcial' },
  attention: { dot: 'bg-amber-500', chip: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400', label: 'Atención' },
  unresolved: { dot: 'bg-red-500', chip: 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400', label: 'Sin resolver' },
  not_assessed: { dot: 'bg-muted-foreground/40', chip: 'bg-muted/30 border-border/50 text-muted-foreground', label: 'No evaluado' },
};

const LAYER_ICONS: Record<MapLayerId, React.ComponentType<{ className?: string }>> = {
  experiencia: Eye,
  api: Route,
  servicios: ServerCog,
  datos: Database,
  plataforma: CloudCog,
};

const LAYER_HINT: Record<MapLayerId, string> = {
  experiencia: 'Lo que el usuario ve y toca',
  api: 'Contratos HTTP que separan UI del dominio',
  servicios: 'Lógica de dominio tras las puertas',
  datos: 'PostgreSQL/Supabase, RLS, migraciones, auditoría',
  plataforma: 'Donde todo corre y se verifica',
};

function matchesFilter(health: ComponentHealth, filter: HealthFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'verified') return health === 'verified';
  if (filter === 'attention') return health === 'attention' || health === 'partially_verified';
  if (filter === 'unresolved') return health === 'unresolved';
  return health === 'not_assessed';
}

export const MapTab: React.FC<MapTabProps> = ({ model, onOpenFinding }) => {
  const { map, openItems, risks } = model.model;
  const [filter, setFilter] = React.useState<HealthFilter>('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const itemsById = React.useMemo(() => {
    const idx = new Map<string, OpenItem>();
    for (const item of openItems) idx.set(item.id, item);
    return idx;
  }, [openItems]);

  const riskById = React.useMemo(() => new Map(risks.map((r) => [r.id, r])), [risks]);

  const selected = selectedId ? map.components.find((c) => c.id === selectedId) ?? null : null;

  // Relaciones del componente seleccionado (aristas documentadas/inferidas).
  const relatedIds = React.useMemo(() => {
    if (!selectedId) return new Set<string>();
    const related = new Set<string>();
    for (const edge of map.edges) {
      if (edge.from === selectedId) related.add(edge.to);
      else if (edge.to === selectedId) related.add(edge.from);
    }
    return related;
  }, [map.edges, selectedId]);

  const visibleComponents = (layerId: MapLayerId) =>
    map.components.filter((c) => c.layer === layerId && matchesFilter(c.health, filter));

  const inventory = map.inventory;
  const topFamilies = inventory.apiRouteFamilies.slice(0, 8);

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Encabezado del mapa + filtros + leyenda */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-widest">Mapa del producto</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground leading-relaxed">
              {inventory.viewsInRegistry} vistas · {inventory.apiRoutes} rutas API ·{' '}
              {inventory.domainServices.length} servicios de dominio · {inventory.migrations} migraciones —
              medidos sobre <span className="font-mono">{model.model.meta.sourceCommit.slice(0, 10)}</span>
            </p>
          </div>
          {/* Filtros */}
          <div role="group" aria-label="Filtrar componentes por estado" className="flex flex-wrap gap-1.5">
            {FILTERS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setFilter(id)}
                aria-pressed={filter === id}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-wider transition-all',
                  filter === id
                    ? 'bg-primary text-primary-foreground border-primary shadow'
                    : 'bg-card/60 border-border/40 text-muted-foreground hover:border-border'
                )}
              >
                <Icon className="w-3 h-3" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Leyenda compacta */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 rounded-xl border border-border/30 bg-card/40 text-[10px] font-semibold text-muted-foreground">
          {(Object.keys(HEALTH_STYLE) as ComponentHealth[]).map((health) => (
            <span key={health} className="inline-flex items-center gap-1.5">
              <span className={cn('w-2 h-2 rounded-full', HEALTH_STYLE[health].dot)} aria-hidden />
              {HEALTH_STYLE[health].label}
            </span>
          ))}
          <span className="text-muted-foreground/60">
            El flujo de petición baja por capas: experiencia → API → servicios → datos.
          </span>
        </div>
      </div>

      {/* Tablero por capas */}
      <div className="space-y-3">
        {map.layers.map((layer, layerIndex) => {
          const LayerIcon = LAYER_ICONS[layer.id];
          const components = visibleComponents(layer.id);
          return (
            <React.Fragment key={layer.id}>
              <section
                aria-label={`Capa ${layer.title}`}
                className="rounded-2xl border border-border/30 bg-card/30 p-3 sm:p-4"
              >
                <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
                  <span className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-foreground">
                    <LayerIcon className="w-4 h-4 text-primary" aria-hidden />
                    {layer.title}
                  </span>
                  <span className="text-[10px] text-muted-foreground/70">{LAYER_HINT[layer.id]}</span>
                  <span className="ml-auto text-[10px] font-mono text-muted-foreground/60">
                    {components.length} componente(s)
                  </span>
                </header>

                {components.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground/60 py-2">
                    Sin componentes con el filtro seleccionado.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                    {components.map((component) => {
                      const health = HEALTH_STYLE[component.health];
                      const isRelated = relatedIds.has(component.id);
                      const isSelected = component.id === selectedId;
                      const hasHighPriority = component.openItems.some((id) => {
                        const item = itemsById.get(id);
                        return item?.active && (item.priority === 'P1' || item.priority === 'P2');
                      });
                      // Corrección hallazgo Codex (2026-12-23, «Count only
                      // active findings in map badges»): el enlace del OI al
                      // componente es estático, así que un OI que pasó a estado
                      // inactivo (RESOLVED_PENDING_VERIFICATION, CLOSED_VERIFIED,
                      // DEFERRED, ACCEPTED_RISK) sigue listado en
                      // component.openItems — NO cuenta como abierto.
                      const activeOpenCount = component.openItems.filter(
                        (id) => itemsById.get(id)?.active
                      ).length;
                      return (
                        <button
                          key={component.id}
                          onClick={() => setSelectedId(isSelected ? null : component.id)}
                          aria-pressed={isSelected}
                          className={cn(
                            'group text-left rounded-xl border p-3 bg-card/70 transition-all hover:border-primary/50 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                            isSelected && 'border-primary/70 ring-1 ring-primary/40',
                            isRelated && !isSelected && 'border-primary/40',
                            hasHighPriority && !isSelected && 'border-red-500/25'
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold leading-tight">{component.title}</span>
                            <span className={cn('shrink-0 w-2 h-2 mt-1 rounded-full', health.dot)} aria-label={health.label} />
                          </div>
                          <p className="mt-1 text-[10px] text-muted-foreground/70 leading-snug line-clamp-2">
                            {component.domain}
                            {component.domainState ? ` · ${component.domainState}` : ''}
                          </p>
                          {(activeOpenCount > 0 || component.risks.length > 0) && (
                            <p className="mt-1.5 text-[10px] font-semibold text-muted-foreground/80">
                              {activeOpenCount > 0 && (
                                <span className={cn(hasHighPriority && 'text-red-600 dark:text-red-400')}>
                                  {activeOpenCount} ítem(s) abierto(s)
                                </span>
                              )}
                              {activeOpenCount > 0 && component.risks.length > 0 && ' · '}
                              {component.risks.length > 0 && <span>{component.risks.join(' · ')}</span>}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Conector visual entre capas (flujo de petición) */}
              {layerIndex < map.layers.length - 1 && (
                <div aria-hidden className="flex justify-center">
                  <ArrowDown className="w-4 h-4 text-muted-foreground/30" />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Inventario de familias API (medido) */}
      <section aria-labelledby="map-families-title" className="rounded-2xl border border-border/30 bg-card/30 p-4">
        <h3 id="map-families-title" className="text-[11px] font-black uppercase tracking-widest mb-2">
          Familias de rutas API (medición del árbol)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {topFamilies.map((family) => (
            <span
              key={family.family}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border/40 bg-card/70 text-[10px] font-mono"
            >
              {family.family}
              <span className="font-bold text-primary">{family.routes}</span>
            </span>
          ))}
          {inventory.apiRouteFamilies.length > topFamilies.length && (
            <span className="text-[10px] text-muted-foreground/70 self-center">
              +{inventory.apiRouteFamilies.length - topFamilies.length} familias más (
              {inventory.apiRouteFamilies.length} en total)
            </span>
          )}
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground/60 leading-relaxed">
          Recuento determinista de <code className="font-mono">src/app/api/**/route.ts</code> sobre el commit
          fuente; la cobertura de auth/CSRF por familia se documenta en DATA-ACCESS-MAP §1-§4.
        </p>
      </section>

      {/* Panel lateral de detalle */}
      <MapSidePanel
        component={selected}
        itemsById={itemsById}
        riskById={riskById}
        onClose={() => setSelectedId(null)}
        onOpenFinding={onOpenFinding}
      />
    </div>
  );
};

// ─── Panel lateral de componente ─────────────────────────────────────────────

interface MapSidePanelProps {
  component: MapComponent | null;
  itemsById: Map<string, OpenItem>;
  riskById: Map<string, { id: string; title: string; status: string; severity: string; priority: string }>;
  onClose: () => void;
  onOpenFinding: (itemId: string) => void;
}

function MapSidePanel({ component, itemsById, riskById, onClose, onOpenFinding }: MapSidePanelProps) {
  if (!component) return null;
  const health = HEALTH_STYLE[component.health];
  // Corrección hallazgo Codex (2026-12-23): solo hallazgos ACTIVOS se listan
  // como abiertos — un OI resuelto/verificado/diferido/aceptado que siga
  // enlazado estáticamente NO se reporta como problema abierto.
  const activeItems = component.openItems
    .map((id) => itemsById.get(id))
    .filter((i): i is OpenItem => Boolean(i && i.active));

  return (
    <aside
      aria-label={`Detalle de ${component.title}`}
      className="fixed inset-x-0 bottom-0 z-50 sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[26rem] max-h-[75vh] sm:max-h-none overflow-y-auto no-scrollbar border-t sm:border-t-0 sm:border-l border-border/40 bg-card/95 backdrop-blur-xl shadow-2xl p-4 sm:p-5 animate-in slide-in-from-bottom-4 sm:slide-in-from-right-4 duration-300"
    >
      <header className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
            {component.layer} · {component.domain}
          </p>
          <h3 className="mt-1 text-base font-black leading-tight">{component.title}</h3>
        </div>
        <button
          onClick={onClose}
          aria-label="Cerrar detalle"
          className="shrink-0 p-1.5 rounded-lg hover:bg-muted/40 transition-colors"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>
      </header>

      <span className={cn('inline-flex px-2.5 py-1 rounded-full border text-[10px] font-black uppercase tracking-widest', health.chip)}>
        {health.label}
        {component.domainState ? ` · ${component.domainState}` : ''}
      </span>

      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">{component.description}</p>

      <div className="mt-4 space-y-3 text-[11px]">
        {component.views.length > 0 && (
          <Field label="Vistas asociadas">
            <div className="flex flex-wrap gap-1">
              {component.views.map((v) => (
                <code key={v} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">{v}</code>
              ))}
            </div>
          </Field>
        )}
        {component.apiRoutes.length > 0 && (
          <Field label="Rutas / contratos">
            <div className="flex flex-wrap gap-1">
              {component.apiRoutes.map((r) => (
                <code key={r} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">{r}</code>
              ))}
            </div>
          </Field>
        )}
        {component.services.length > 0 && (
          <Field label="Servicios de dominio">
            <div className="flex flex-wrap gap-1">
              {component.services.map((s) => (
                <code key={s} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">src/server/{s}</code>
              ))}
            </div>
          </Field>
        )}
        {component.dataDependencies.length > 0 && (
          <Field label="Dependencias de datos">
            <div className="flex flex-wrap gap-1">
              {component.dataDependencies.map((d) => (
                <code key={d} className="px-1.5 py-0.5 rounded bg-muted/40 font-mono text-[10px]">{d}</code>
              ))}
            </div>
          </Field>
        )}

        <Field label="Problemas vinculados">
          {activeItems.length === 0 ? (
            <p className="text-[11px] text-muted-foreground/70">Sin ítems abiertos vinculados.</p>
          ) : (
            <ul className="space-y-1.5">
              {activeItems.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => onOpenFinding(item.id)}
                    className="w-full text-left rounded-lg border border-border/40 bg-card/70 px-2.5 py-2 hover:border-primary/50 transition-all group"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold text-primary">{item.id}</span>
                      <span className={cn(
                        'px-1.5 py-0.5 rounded text-[9px] font-black uppercase',
                        item.priority === 'P1' && 'bg-red-500/15 text-red-600 dark:text-red-400',
                        item.priority === 'P2' && 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                        item.priority === 'P3' && 'bg-muted/40 text-muted-foreground'
                      )}>
                        {item.priority}
                      </span>
                    </span>
                    <span className="block mt-0.5 text-[11px] leading-snug line-clamp-2">{item.title}</span>
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-primary opacity-0 group-hover:opacity-100 transition-opacity">
                      Ver en Hallazgos <ArrowUpRight className="w-3 h-3" aria-hidden />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Field>

        {component.risks.length > 0 && (
          <Field label="Riesgos formales (registro canónico)">
            <ul className="space-y-1">
              {component.risks.map((id) => {
                const risk = riskById.get(id);
                return (
                  <li key={id} className="rounded-lg border border-border/40 bg-card/70 px-2.5 py-1.5">
                    <span className="font-mono text-[10px] font-bold text-primary">{id}</span>
                    {risk && <span className="ml-2 text-[10px] text-muted-foreground">{risk.status} · {risk.severity}</span>}
                    {risk && <span className="block mt-0.5 text-[11px] leading-snug">{risk.title}</span>}
                  </li>
                );
              })}
            </ul>
          </Field>
        )}

        {component.tests && (
          <Field label="Pruebas (cifra citada por dominio)">
            <p className="text-[11px] text-muted-foreground">{component.tests}</p>
          </Field>
        )}

        {component.evidence.length > 0 && (
          <Field label="Evidencia">
            <ul className="space-y-1 text-[10px] text-muted-foreground/85 leading-relaxed list-disc pl-4">
              {component.evidence.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </Field>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-border/30">
        <ProvenanceLine source={component.source} />
      </div>
    </aside>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground/60 mb-1">{label}</p>
      {children}
    </div>
  );
}
