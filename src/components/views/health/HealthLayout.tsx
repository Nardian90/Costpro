'use client';

import React from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Activity, Map, ClipboardList, Milestone, RefreshCw, AlertTriangle } from 'lucide-react';
import { ResumenTab } from './tabs/ResumenTab';
import { MapTab } from './tabs/MapTab';
import { FindingsTab } from './tabs/FindingsTab';
import { RoadmapTab } from './tabs/RoadmapTab';
import { HealthData, RefreshState } from './hooks/useHealthData';
import type { EngineeringControlResponse } from '@/lib/engineering-control/schema';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — SALUD (centro de control).
 *
 * Cuatro pestañas primarias (AC-02): RESUMEN · MAPA · HALLAZGOS · ROADMAP.
 * Se eliminan Conocimiento y Documentación (AC-03): el explorador duplicaba
 * el Centro de Ayuda y el grafo no aporta la función de control; el contrato
 * de /api/intelligence se conserva intacto para sus consumidores.
 *
 * La navegación cruzada (mapa/roadmap → hallazgo) se orquesta aquí con pestaña
 * controlada + foco de ítem.
 */

interface HealthLayoutProps {
  data: HealthData;
  onRefresh: () => void;
  isRefreshing: boolean;
  refreshState: RefreshState;
  dataStale: boolean;
  error: string | null;
  lastRefresh: Date | null;
  model: EngineeringControlResponse | null;
  modelError: string | null;
  onModelRefresh: () => void;
  /** Última consulta de la API del read model (para la procedencia del Resumen). */
  modelLastSync?: Date | null;
}

/** Etiqueta honesta del estado de datos según la semántica de FASE D. */
function dataStateLabel(refreshState: RefreshState, dataStale: boolean): { text: string; tone: 'ok' | 'partial' | 'stale' | 'pending' } {
  if (refreshState === 'refreshing') return { text: 'Comprobando…', tone: 'pending' };
  if (dataStale || refreshState === 'failed') return { text: 'Datos anteriores', tone: 'stale' };
  if (refreshState === 'partial') return { text: 'Actualizado parcialmente', tone: 'partial' };
  if (refreshState === 'ok') return { text: 'Actualizado', tone: 'ok' };
  return { text: 'Sin comprobación', tone: 'pending' };
}

export const HealthLayout: React.FC<HealthLayoutProps> = ({
  data,
  onRefresh,
  isRefreshing,
  refreshState,
  dataStale,
  error,
  lastRefresh,
  model,
  modelError,
  onModelRefresh,
  modelLastSync,
}) => {
  const summary = data.checkSummary;
  const db = data.checks.database;
  const api = data.checks.api;
  const allOk = summary.status === 'ok' && summary.failed === 0;

  const dataState = dataStateLabel(refreshState, dataStale);
  const lastCheckText = lastRefresh ? lastRefresh.toLocaleTimeString('es-CU') : '—';

  const toneClasses: Record<string, string> = {
    ok: 'text-emerald-500',
    partial: 'text-amber-500',
    stale: 'text-amber-500',
    pending: 'text-muted-foreground',
  };

  const showAlert = dataStale || refreshState === 'failed' || summary.failed > 0;

  // Navegación cruzada: componente/misión → hallazgo concreto.
  const [activeTab, setActiveTab] = React.useState('resumen');
  const [findingFocus, setFindingFocus] = React.useState<string | null>(null);

  const openFinding = React.useCallback((itemId: string) => {
    setFindingFocus(itemId);
    setActiveTab('hallazgos');
  }, []);

  const TABS = [
    { id: 'resumen', label: 'Resumen', icon: Activity },
    { id: 'mapa', label: 'Mapa', icon: Map },
    { id: 'hallazgos', label: 'Hallazgos', icon: ClipboardList },
    { id: 'roadmap', label: 'Roadmap', icon: Milestone },
  ];

  return (
    <div className="flex flex-col min-h-screen bg-background text-foreground overflow-hidden font-sans selection:bg-primary/20">
      {/* HEADER COMPACTO — 2 líneas */}
      <header className="px-4 sm:px-6 py-4 border-b border-border/30 bg-card/20 backdrop-blur-md">
        {/* Línea 1: título + estados + acción */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight leading-none truncate">
              Salud del Sistema
            </h1>
            <span
              className={cn(
                'shrink-0 inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[10px] font-black uppercase tracking-widest',
                allOk
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500'
                  : 'bg-amber-500/10 border-amber-500/20 text-amber-500'
              )}
            >
              <span className={cn('w-2 h-2 rounded-full', allOk ? 'bg-emerald-500' : 'bg-amber-500')} />
              {allOk ? 'Operativo' : 'Degradado'}
              <span className="opacity-60">·</span>
              <span>{summary.passed}/{summary.total} comprobaciones</span>
            </span>
            {model && (
              <span
                className="shrink-0 hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border/40 bg-muted/20 font-mono text-[10px] text-muted-foreground"
                title={`Modelo de ingeniería: fotografía ${model.model.snapshot.date} @ ${model.model.snapshot.sha.slice(0, 10)} · generado sobre ${model.model.meta.sourceCommit.slice(0, 10)}`}
              >
                <Milestone className="w-3 h-3" aria-hidden />
                {model.model.snapshot.sha.slice(0, 10)} · {model.model.snapshot.date}
              </span>
            )}
          </div>

          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="h-10 px-5 rounded-xl bg-primary text-primary-foreground font-black text-[11px] uppercase tracking-widest shadow-lg hover:scale-[1.02] active:scale-95 transition-all flex items-center gap-2.5 disabled:opacity-60 disabled:hover:scale-100"
          >
            <RefreshCw className={cn('w-4 h-4', isRefreshing && 'animate-spin')} />
            <span className="whitespace-nowrap">{isRefreshing ? 'Comprobando…' : 'Refrescar núcleo'}</span>
          </button>
        </div>

        {/* Línea 2: indicadores compactos */}
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          <span>
            ADNegocio <span className="text-foreground font-black">v{data.app.version}</span>
          </span>
          <span
            title="Tiempo total de procesamiento de esta solicitud (incluye la comprobación de BD); no se suma con la latencia de BD."
          >
            <span className={cn('w-1.5 h-1.5 rounded-full inline-block', api.status === 'ok' ? 'bg-emerald-500' : 'bg-destructive')} />
            {' '}Respuesta del endpoint {api.latencyMs != null ? `${api.latencyMs} ms` : '—'}
          </span>
          <span className="flex items-center gap-1.5">
            <span className={cn('w-1.5 h-1.5 rounded-full', db.status === 'ok' ? 'bg-emerald-500' : 'bg-destructive')} />
            BD {db.status === 'ok' ? `${db.latencyMs ?? '—'} ms` : 'Sin conectar'}
          </span>
          <span>
            Última comprobación: <span className="text-foreground font-black">{lastCheckText}</span>
          </span>
          <span className={cn('font-black', toneClasses[dataState.tone])}>{dataState.text}</span>
          {modelError && (
            <button
              onClick={onModelRefresh}
              className="inline-flex items-center gap-1.5 text-amber-500 hover:underline"
              title={modelError}
            >
              Modelo de ingeniería no disponible — reintentar
            </button>
          )}
        </div>

        {/* Alerta visible solo si hay un fallo que requiere atención */}
        {showAlert && (
          <div
            role="alert"
            className={cn(
              'mt-3 flex items-start gap-3 rounded-xl border px-4 py-2.5 text-[11px] font-semibold leading-relaxed',
              dataStale || refreshState === 'failed'
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400'
                : 'bg-destructive/10 border-destructive/20 text-destructive'
            )}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              {dataStale || refreshState === 'failed' ? (
                <>
                  La última actualización no pudo completarse
                  {error ? `: ${error}` : ''}. Se muestran los datos de la última comprobación válida
                  {lastRefresh ? ` (${lastRefresh.toLocaleTimeString('es-CU')})` : ''}.
                </>
              ) : (
                <>
                  La comprobación de base de datos falló: {db.detail}. Verifique la conexión y reintente con «Refrescar núcleo».
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* CONTENIDO — Resumen, Mapa, Hallazgos y Roadmap */}
      <main className="flex-1 px-4 sm:px-6 py-6 overflow-auto no-scrollbar bg-background">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="sticky top-0 z-40 mb-6 bg-background/80 backdrop-blur-xl border border-border/30 rounded-2xl p-1.5 shadow-sm max-w-6xl mx-auto">
            <TabsList className="flex flex-row w-full items-center justify-start gap-1.5 bg-transparent p-0 no-scrollbar">
              {TABS.map((tab) => (
                <TabsTrigger
                  key={tab.id}
                  value={tab.id}
                  className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 sm:px-5 sm:flex-1 py-2.5 text-[10px] font-black uppercase tracking-widest transition-all data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-lg"
                >
                  <tab.icon className="size-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <div className="max-w-6xl mx-auto pb-24">
            <TabsContent value="resumen" className="mt-0 focus-visible:outline-none ring-0 border-none outline-none">
              <ResumenTab
                data={data}
                refreshState={refreshState}
                dataStale={dataStale}
                lastRefresh={lastRefresh}
                onRefresh={onRefresh}
                isRefreshing={isRefreshing}
                model={model}
                modelLastSync={modelLastSync}
              />
            </TabsContent>
            <TabsContent value="mapa" className="mt-0 focus-visible:outline-none ring-0 border-none outline-none">
              {model ? (
                <MapTab model={model} onOpenFinding={openFinding} />
              ) : (
                <ModelUnavailable onRetry={onModelRefresh} error={modelError} />
              )}
            </TabsContent>
            <TabsContent value="hallazgos" className="mt-0 focus-visible:outline-none ring-0 border-none outline-none">
              {model ? (
                <FindingsTab
                  model={model}
                  focusItemId={findingFocus}
                  onFocusHandled={() => setFindingFocus(null)}
                />
              ) : (
                <ModelUnavailable onRetry={onModelRefresh} error={modelError} />
              )}
            </TabsContent>
            <TabsContent value="roadmap" className="mt-0 focus-visible:outline-none ring-0 border-none outline-none">
              {model ? (
                <RoadmapTab model={model} onOpenFinding={openFinding} />
              ) : (
                <ModelUnavailable onRetry={onModelRefresh} error={modelError} />
              )}
            </TabsContent>
          </div>
        </Tabs>
      </main>
    </div>
  );
};

function ModelUnavailable({ onRetry, error }: { onRetry: () => void; error: string | null }) {
  return (
    <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-6 text-center space-y-3">
      <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
        El modelo de ingeniería no está disponible ahora mismo
        {error ? ` (${error})` : ''}. Esta pestaña depende de la proyección de los documentos canónicos.
      </p>
      <button
        onClick={onRetry}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-[10px] font-black uppercase tracking-widest shadow hover:scale-[1.02] active:scale-95 transition-all"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Reintentar
      </button>
    </div>
  );
}
