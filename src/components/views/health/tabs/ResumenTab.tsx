import React from 'react';
import { MetricCard } from '../components/MetricCard';
import { SignalChip, SignalDot } from '../components/ControlSignals';
import { ShieldCheck, Database, CheckCircle2, XCircle, Clock, HelpCircle, Server, Activity, UserCheck, Gauge, ListChecks } from 'lucide-react';
import type { HealthData, RefreshState } from '../hooks/useHealthData';
import { cn } from '@/lib/utils';

/**
 * CENTRO DE CONTROL — RESUMEN (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Hereda el contrato honesto del Panorama 2026-10-24: solo métricas con fuente
 * identificada y significado operativo; lo que no está disponible se declara.
 * Se añade el estado canónico del producto (dictamen, bloqueo principal y cola
 * del propietario) proyectado desde el read model documental — con su
 * fotografía y SHA, nunca como «tiempo real».
 */

interface ResumenTabProps {
  data: HealthData;
  refreshState: RefreshState;
  dataStale: boolean;
  lastRefresh: Date | null;
}

const formatTime = (iso: string | undefined): string => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('es-CU');
  } catch {
    return '—';
  }
};

export const ResumenTab: React.FC<ResumenTabProps> = ({ data, refreshState, dataStale, lastRefresh }) => {
  const { checks, checkSummary, sourcesSummary, app } = data;
  const controlCenter = data.controlCenter ?? null;
  const oi = controlCenter?.openItems ?? null;
  const readiness = controlCenter?.readiness ?? null;
  const failedChecks = Object.values(checks).filter((c) => c.status !== 'ok');
  const allOk = failedChecks.length === 0;

  const checkList = [
    { key: 'api', icon: Activity, check: checks.api, latencyLabel: 'Respuesta del endpoint' },
    { key: 'database', icon: Database, check: checks.database, latencyLabel: 'Latencia' },
    { key: 'auth', icon: UserCheck, check: checks.auth, latencyLabel: 'Latencia' },
  ];

  const dataStateText =
    refreshState === 'refreshing'
      ? 'Comprobando…'
      : dataStale || refreshState === 'failed'
        ? 'Datos anteriores (última lectura válida)'
        : refreshState === 'partial'
          ? 'Actualizado parcialmente: alguna comprobación falló'
          : 'Actualizado: todas las comprobaciones respondieron';

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Indicadores comprobados */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <MetricCard
          title="Comprobaciones"
          value={`${checkSummary.passed}/${checkSummary.total}`}
          subtitle={allOk ? 'Todas superadas en la última comprobación' : `${checkSummary.failed} sin superar en la última comprobación`}
          icon={ShieldCheck}
          color={allOk ? 'success' : 'warning'}
          progress={(checkSummary.passed / Math.max(1, checkSummary.total)) * 100}
        />
        <MetricCard
          title="Fuentes de conocimiento"
          value={`${sourcesSummary.ok}/${sourcesSummary.total}`}
          subtitle="Artefactos leídos correctamente en el servidor"
          icon={Database}
          color={sourcesSummary.failed === 0 ? 'success' : 'warning'}
          progress={(sourcesSummary.ok / Math.max(1, sourcesSummary.total)) * 100}
        />
        <MetricCard
          title="Dictamen de preparación"
          value={readiness ? readiness.verdict : 'No disponible'}
          subtitle={controlCenter ? `Fotografía ${controlCenter.source.fotografia} · SHA ${controlCenter.source.sha.slice(0, 9)}` : 'Sin read model documental en este despliegue'}
          icon={Gauge}
          color={readiness ? 'primary' : 'warning'}
        />
        <MetricCard
          title="Pendientes activos (OI)"
          value={oi ? String(oi.executive.activos) : 'No disponible'}
          subtitle={oi ? `P1: ${oi.executive.p1} · P2: ${oi.executive.p2} · P3: ${oi.executive.p3} · Espera del propietario: ${oi.executive.waitingOwner.total}` : 'Sin read model documental en este despliegue'}
          icon={ListChecks}
          color={oi ? (oi.executive.p1 > 0 ? 'warning' : 'primary') : 'warning'}
        />
      </div>

      {/* Comprobaciones ejecutadas: fuente real de cada veredicto */}
      <section className="rounded-2xl bg-card border border-border/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-xs font-black uppercase tracking-tight">Comprobaciones ejecutadas</h2>
          <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
            <Clock className="w-3 h-3" />
            Última comprobación: {lastRefresh ? lastRefresh.toLocaleTimeString('es-CU') : '—'} · {dataStateText}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {checkList.map(({ key, icon: Icon, check, latencyLabel }) => (
            <div
              key={key}
              className={cn(
                'rounded-xl border p-4',
                check.status === 'ok' ? 'border-border/50 bg-background/50' : 'border-destructive/30 bg-destructive/5'
              )}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                  <Icon className="w-4 h-4 text-primary" />
                  {check.name}
                </span>
                <SignalChip tone={check.status === 'ok' ? 'ok' : 'danger'}>{check.status === 'ok' ? 'Ok' : 'Falló'}</SignalChip>
              </div>
              <div className="text-[10px] font-semibold text-muted-foreground leading-relaxed">
                {check.latencyMs != null && <div>{latencyLabel}: {check.latencyMs} ms</div>}
                <div>Comprobado: {formatTime(check.checkedAt)}</div>
                <div className="opacity-70">{check.detail}</div>
              </div>
            </div>
          ))}
        </div>

        {failedChecks.length > 0 && (
          <div role="alert" className="mt-4 flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-[11px] font-semibold text-destructive">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              {failedChecks.length === 1 ? 'Una comprobación requiere atención:' : `${failedChecks.length} comprobaciones requieren atención:`}{' '}
              {failedChecks.map((c) => `${c.name} — ${c.detail}`).join(' · ')}
            </div>
          </div>
        )}

        {/* Semántica de las duraciones: precisión sobre qué se mide (corrección post-fusión). */}
        <p className="mt-4 text-[9px] font-semibold text-muted-foreground/70 leading-relaxed">
          «Respuesta del endpoint» mide el tiempo total de procesamiento de la solicitud (incluye la consulta de BD y la
          lectura de artefactos). La «Latencia» de BD es una medida interna de esa misma operación: ambas duraciones no
          deben sumarse.
        </p>
      </section>

      {/* Estado canónico del producto (proyección documental, no tiempo real) */}
      {controlCenter && oi && readiness ? (
        <section className="rounded-2xl bg-card border border-border/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-xs font-black uppercase tracking-tight">Estado del producto (fotografía documental)</h2>
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              {controlCenter.source.fotografia} · SHA {controlCenter.source.sha} · registro de riesgos v{controlCenter.source.riskRegisterVersion}
            </span>
          </div>
          <ul className="space-y-2 text-[11px] font-semibold text-muted-foreground leading-relaxed">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-500" />
              <span>
                Dictamen de preparación: <span className="text-foreground font-black">{readiness.verdict}</span> — {readiness.dimensionSummary}.
              </span>
            </li>
            {controlCenter.product.demonstrated.slice(0, 4).map((cap) => (
              <li key={cap.capability} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-500" />
                <span>
                  {cap.capability}: <span className="text-foreground font-black">{cap.state}</span> — {cap.evidence}
                </span>
              </li>
            ))}
            <li className="flex items-start gap-2">
              <SignalDot tone="warn" className="mt-1.5" />
              <span>
                Pendientes activos: <span className="text-foreground font-black">{oi.executive.activos}</span> ({oi.executive.p1} P1 · {oi.executive.p2} P2 · {oi.executive.p3} P3) — {oi.executive.waitingOwner.total} esperan al propietario ({oi.executive.waitingOwner.decisions} decisiones + {oi.executive.waitingOwner.actions} acciones), {oi.executive.blocked} bloqueado.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <SignalDot tone="idle" className="mt-1.5" />
              <span className="opacity-80">
                Lectura honesta del registro: {oi.honestReading}
              </span>
            </li>
          </ul>
        </section>
      ) : (
        <section className="rounded-2xl bg-card border border-border/50 p-5">
          <div className="flex items-start gap-3">
            <HelpCircle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
            <p className="text-[11px] font-semibold text-muted-foreground leading-relaxed">
              <span className="font-black uppercase tracking-widest text-foreground">Estado del producto: No disponible.</span>{' '}
              El read model documental no está disponible en este despliegue; las comprobaciones en vivo de arriba siguen
              siendo reales. Los detalles por pestaña (Mapa, Hallazgos, Roadmap) requieren el artefacto
              knowledge/control-center/readmodel.json.
            </p>
          </div>
        </section>
      )}

      {/* Qué se sabe del sistema y qué no */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 rounded-2xl bg-card border border-border/50 p-5">
          <h2 className="text-xs font-black uppercase tracking-tight mb-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            Información comprobada
          </h2>
          <ul className="space-y-2 text-[11px] font-semibold text-muted-foreground leading-relaxed">
            <li>· Versión de la aplicación: <span className="text-foreground font-black">v{app.version}</span> (entorno: {app.environment}).</li>
            <li>· Endpoint del centro de control ({'/api/intelligence'}) operativo y con sesión de administrador validada.</li>
            <li>· Conectividad a la base de datos verificada con una consulta de solo lectura.</li>
            <li>· {sourcesSummary.ok} de {sourcesSummary.total} fuentes de conocimiento leídas correctamente en el servidor.</li>
            <li>· Read model documental: {data.controlCenterStatus === 'ok' ? 'presente y validado contra el contrato Zod' : 'no disponible (fail-closed)'}.</li>
            <li className="opacity-70">Los datos se obtienen en el momento de cada comprobación; la sección documental es una fotografía estática del repositorio (fotografía {controlCenter?.source.fotografia ?? '—'}), no una lectura en vivo.</li>
          </ul>
        </section>

        <section className="lg:col-span-5 rounded-2xl bg-card border border-border/50 p-5">
          <h2 className="text-xs font-black uppercase tracking-tight mb-3 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-muted-foreground" />
            No disponible en esta vista
          </h2>
          <ul className="space-y-2 text-[11px] font-semibold text-muted-foreground leading-relaxed">
            <li className="flex items-start gap-2">
              <Server className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-50" />
              <span>Recursos del servidor (RAM, CPU, tiempo de actividad): esta vista no recibe métricas de infraestructura de forma verificable.</span>
            </li>
            <li className="flex items-start gap-2">
              <Activity className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-50" />
              <span>Estado de servicios externos (mensajería, tasas de cambio): sin comprobación implementada.</span>
            </li>
            <li className="flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-50" />
              <span>Historial y tendencias de salud: sin almacenamiento de métricas implementado.</span>
            </li>
          </ul>
          <p className="mt-3 pt-3 border-t border-border/30 text-[10px] font-semibold text-muted-foreground/70 leading-relaxed">
            «No disponible» significa que COSTPRO no implementa hoy una fuente para ese dato. Se prefiere esta señal a presentar valores
            estimados o estáticos como si estuvieran vivos.
          </p>
        </section>
      </div>
    </div>
  );
};
