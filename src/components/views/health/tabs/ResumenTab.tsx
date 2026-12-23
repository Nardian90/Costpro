import React from 'react';
import { Activity, Database, UserCheck, ShieldCheck, RefreshCw, Layers, Radar, AlertTriangle, BookCheck, Clock, HelpCircle } from 'lucide-react';
import type { HealthData, RefreshState } from '../hooks/useHealthData';
import type { EngineeringControlResponse, VerificationState } from '@/lib/engineering-control/schema';
import { cn } from '@/lib/utils';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — TAB 1: RESUMEN.
 *
 * Dos bloques CLARAMENTE separados (AC-14, sin conflacionar):
 *  1) Salud del sistema EN TIEMPO REAL: comprobaciones API/BD/sesión bajo
 *     demanda (contrato /api/intelligence existente).
 *  2) Salud del producto/ingeniería: proyección del read model (dimensiones,
 *     problemas, riesgos, misiones, cobertura de evidencia).
 *
 * SIN puntuación global 0–100: cada dimensión muestra su estado verificado y
 * su evidencia por separado (AC-13).
 */

interface ResumenTabProps {
  data: HealthData;
  refreshState: RefreshState;
  dataStale: boolean;
  lastRefresh: Date | null;
  onRefresh: () => void;
  isRefreshing: boolean;
  model: EngineeringControlResponse | null;
  /** Última consulta de la API del read model (frescura de la lectura, no de las fuentes). */
  modelLastSync?: Date | null;
}

const STATE_LABELS: Record<VerificationState, string> = {
  VERIFIED: 'Verificada',
  PARTIALLY_VERIFIED: 'Parcialmente verificada',
  NEEDS_ATTENTION: 'Requiere atención',
  NOT_ASSESSED: 'No evaluada',
  BLOCKED: 'Bloqueada',
};

const STATE_STYLES: Record<VerificationState, string> = {
  VERIFIED: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
  PARTIALLY_VERIFIED: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400',
  NEEDS_ATTENTION: 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400',
  NOT_ASSESSED: 'bg-muted/30 border-border/50 text-muted-foreground',
  BLOCKED: 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400',
};

const formatTime = (iso: string | undefined): string => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('es-CU');
  } catch {
    return '—';
  }
};

const formatDateTime = (iso: string | undefined): string => {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return `${d.toLocaleDateString('es-CU')} ${d.toLocaleTimeString('es-CU')}`;
  } catch {
    return '—';
  }
};

export const ResumenTab: React.FC<ResumenTabProps> = ({
  data,
  refreshState,
  dataStale,
  lastRefresh,
  onRefresh,
  isRefreshing,
  model,
  modelLastSync,
}) => {
  const { checks, checkSummary, app } = data;
  const allOk = checkSummary.status === 'ok' && checkSummary.failed === 0;

  const checkList = [
    { key: 'api', icon: Activity, check: checks.api, label: 'API' },
    { key: 'database', icon: Database, check: checks.database, label: 'Base de datos' },
    { key: 'auth', icon: UserCheck, check: checks.auth, label: 'Sesión (admin)' },
  ];

  const m = model?.model;
  const stale = m ? model.freshness.staleSources : [];
  const unverifiable = m ? model.freshness.unverifiable : [];
  // Clasificación de proyección (corrección hallazgo Codex 2026-12-23):
  // 'derived' = el modelo deriva su contenido del texto; 'hashOnly' = solo se
  // registra el hash (contenido proyectado manualmente en constantes).
  const hashOnlySources = m ? m.meta.sources.filter((s) => s.projection === 'hashOnly') : [];
  const derivedCount = m ? m.meta.sources.length - hashOnlySources.length : 0;
  // Frescura solo declarable como correcta si TODAS las fuentes esperadas se
  // pudieron releer y TODAS coinciden con el hash de generación. La afirmación
  // «Frescura verificada» queda ACOTADA a las fuentes PROYECTADAS: las
  // solo-hash pueden tener hash vigente sin que su contenido proyectado
  // (manual) refleje el documento — la limitación se muestra siempre abajo.
  const freshnessOk = Boolean(m) && stale.length === 0 && unverifiable.length === 0;

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* ── BLOQUE 1: Salud del sistema (tiempo real, bajo demanda) ── */}
      <section aria-labelledby="resumen-runtime-title">
        <header className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-primary" aria-hidden />
            <h2 id="resumen-runtime-title" className="text-sm font-black uppercase tracking-widest">
              Salud del sistema · comprobación en vivo
            </h2>
          </div>
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-[10px] font-black uppercase tracking-widest shadow hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-60 disabled:hover:scale-100"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isRefreshing && 'animate-spin')} aria-hidden />
            {isRefreshing ? 'Comprobando…' : 'Refrescar'}
          </button>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {checkList.map(({ key, icon: Icon, check, label }) => (
            <div
              key={key}
              className={cn(
                'rounded-xl border p-4 bg-card/60',
                check.status === 'ok' ? 'border-emerald-500/25' : 'border-red-500/40'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  <Icon className="w-3.5 h-3.5" aria-hidden />
                  {label}
                </span>
                <span
                  className={cn(
                    'w-2 h-2 rounded-full shrink-0',
                    check.status === 'ok' ? 'bg-emerald-500' : 'bg-red-500 animate-pulse'
                  )}
                  aria-label={check.status === 'ok' ? 'correcto' : 'error'}
                />
              </div>
              <p className="mt-2 text-lg font-black tabular-nums leading-none">
                {check.status === 'ok' ? 'Correcto' : 'Fallo'}
                {check.latencyMs != null && (
                  <span className="ml-2 text-xs font-bold text-muted-foreground tabular-nums">
                    {check.latencyMs} ms
                  </span>
                )}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground/80 line-clamp-2" title={check.detail}>
                {check.detail}
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground/60">
                Comprobada {formatTime(check.checkedAt)}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          <span>
            ADNegocio <span className="text-foreground font-black">v{app.version}</span> · {app.environment}
          </span>
          <span>{allOk ? `${checkSummary.passed}/${checkSummary.total} comprobaciones superadas` : `${checkSummary.failed} comprobación(es) sin superar`}</span>
          <span>
            Última: <span className="text-foreground font-black">{lastRefresh ? lastRefresh.toLocaleTimeString('es-CU') : '—'}</span>
          </span>
          {dataStale && <span className="text-amber-500">Datos anteriores (lectura válida previa)</span>}
          {!dataStale && refreshState === 'partial' && <span className="text-amber-500">Actualizado parcialmente</span>}
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground/60 leading-relaxed">
          La comprobación operativa (API/BD/sesión) NO certifica por sí sola la calidad del producto completo:
          el estado de ingeniería se evalúa aparte, abajo, con evidencia documental.
        </p>
      </section>

      {/* ── BLOQUE 2: Salud del producto / ingeniería (read model) ── */}
      <section aria-labelledby="resumen-engineering-title">
        <header className="flex items-center gap-2.5 mb-3">
          <Layers className="w-4 h-4 text-primary" aria-hidden />
          <h2 id="resumen-engineering-title" className="text-sm font-black uppercase tracking-widest">
            Salud del producto · ingeniería
          </h2>
          {m && (
            <span className="text-[10px] font-mono text-muted-foreground/70" title="SHA del commit con el que se generó el modelo">
              {m.meta.sourceCommit.slice(0, 10)}
            </span>
          )}
        </header>

        {!m ? (
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
            El modelo de ingeniería no está disponible ahora mismo. Las pestañas Mapa, Hallazgos y Roadmap
            dependen de esa proyección; reintente desde la cabecera cuando el servidor responda.
          </div>
        ) : (
          <>
            {/* Contadores clave (todos con fuente) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <FigureCard
                icon={AlertTriangle}
                tone={m.executive.p0 > 0 ? 'critical' : 'warning'}
                value={`${m.executive.totalActive}`}
                label="Problemas activos"
                detail={`${m.executive.p0} P0 · ${m.executive.p1} P1 · ${m.executive.p2} P2 · ${m.executive.p3} P3`}
              />
              <FigureCard
                icon={Radar}
                tone={m.riskSummary.open > 0 ? 'warning' : 'ok'}
                value={`${m.riskSummary.open}`}
                label="Riesgos abiertos"
                detail={`de ${m.riskSummary.total} (${m.riskSummary.solved} resueltos sin verificar)`}
              />
              <FigureCard
                icon={Clock}
                tone="info"
                value={`${m.missions.filter((x) => x.state === 'EN_CURSO').length}`}
                label="Trabajo en curso"
                detail={`${m.missions.filter((x) => x.state === 'PENDIENTE' || x.state === 'BLOQUEADA').length} misiones pendientes/bloqueadas`}
              />
              <FigureCard
                icon={BookCheck}
                tone="ok"
                value={`${m.meta.sources.filter((s) => s.parsedOk).length}/${m.meta.sources.length}`}
                label="Fuentes canónicas leídas"
                detail={`Fotografía ${m.snapshot.date} · ${m.snapshot.sha.slice(0, 10)}`}
              />
            </div>

            {/* Avisos de frescura de fuentes (estados DIFERENCIADOS, corrección
                hallazgo Codex 2026-12-22: desactualizada ≠ no verificable ≠ OK) */}
            {stale.length > 0 && (
              <div role="alert" data-testid="freshness-stale" className="mb-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400 leading-relaxed">
                <span className="font-black uppercase tracking-wider">Fuentes desactualizadas</span> — el archivo existe y
                se leyó, pero su hash actual no coincide con el de generación:{' '}
                <span className="font-mono text-[10px]">{stale.map((s) => s.path).join(', ')}</span>. Regenerar con{' '}
                <code className="font-mono text-[10px]">bun scripts/health/generate-engineering-model.ts</code>.
              </div>
            )}
            {unverifiable.length > 0 && (
              <div role="alert" data-testid="freshness-unverifiable" className="mb-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-[11px] font-semibold text-red-600 dark:text-red-400 leading-relaxed">
                <span className="font-black uppercase tracking-wider">Frescura no verificable</span> — una o más fuentes
                canónicas no pudieron leerse o verificarse en el servidor:{' '}
                <span className="font-mono text-[10px]">{unverifiable.map((s) => s.path).join(', ')}</span>. No se afirma que
                el modelo esté actualizado: no puede comprobarse contra esas fuentes.
              </div>
            )}
            {m && freshnessOk && (
              <div data-testid="freshness-ok" className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-2 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 leading-relaxed">
                <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden />
                  Frescura verificada
                </span>
                <span className="text-muted-foreground">
                  las {derivedCount} fuentes canónicas PROYECTADAS (derivadas del texto) se releeron y coinciden
                  con el hash de generación
                  {hashOnlySources.length > 0 &&
                    `; las ${hashOnlySources.length} restantes son solo-hash: ver nota de proyección manual`}
                  .
                </span>
              </div>
            )}
            {/* Nota PERMANENTE de fuentes solo-hash (hallazgo Codex 2026-12-23):
                visible en cualquier estado de frescura, porque un hash vigente
                de estas fuentes NO certifica su contenido proyectado. */}
            {m && hashOnlySources.length > 0 && (
              <div data-testid="freshness-hashonly" className="mb-4 rounded-xl border border-border/60 bg-muted/20 px-4 py-2 text-[10px] text-muted-foreground leading-relaxed">
                <span className="font-black uppercase tracking-wider">
                  Proyección manual — {hashOnlySources.length} fuentes solo-hash
                </span>{' '}
                <span className="font-mono text-[9px] break-all">{hashOnlySources.map((s) => s.path).join(' · ')}</span>
                {' '}: su hash se verifica contra la generación, pero los valores que representan (cifras de
                calidad, histórico de misiones, semillas del mapa) se mantienen MANUALMENTE en constantes del
                generador y NO se derivan del texto — un hash vigente no certifica que esa proyección refleje
                el documento actual. Al editarlas: regenerar el modelo Y revisar la proyección
                (<code className="font-mono text-[9px]">QUALITY_FIGURES</code> ·{' '}
                <code className="font-mono text-[9px]">MISSION_HISTORY</code> ·{' '}
                <code className="font-mono text-[9px]">COMPONENT_SEEDS</code>).
              </div>
            )}

            {/* Procedencia diferenciada: fotografía ≠ commit de generación ≠ fecha
                de generación ≠ última consulta de la API (corrección §5) */}
            {m && (
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] text-muted-foreground/80 leading-relaxed">
                <span>
                  <span className="font-black uppercase tracking-wider">Fotografía documental:</span>{' '}
                  <span className="font-mono">{m.snapshot.date} · {m.snapshot.sha.slice(0, 10)}</span>
                </span>
                <span>
                  <span className="font-black uppercase tracking-wider">Commit de generación:</span>{' '}
                  <span className="font-mono" title="SHA completo del commit desde el que se generó el modelo">{m.meta.sourceCommit.slice(0, 10)}</span>
                </span>
                <span>
                  <span className="font-black uppercase tracking-wider">Modelo generado:</span>{' '}
                  <span className="font-mono">{formatDateTime(m.meta.generatedAt)}</span>
                </span>
                <span>
                  <span className="font-black uppercase tracking-wider">Última consulta API:</span>{' '}
                  <span className="font-mono">{modelLastSync ? modelLastSync.toLocaleString('es-CU') : '—'}</span>
                </span>
              </div>
            )}

            {/* Dimensiones por estado (PRODUCT-READINESS) */}
            <h3 className="text-[11px] font-black uppercase tracking-widest text-muted-foreground mb-2">
              Dimensiones de producto (dictamen: READY WITH CONDITIONS)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {m.dimensions.map((dim) => (
                <div
                  key={dim.key}
                  className={cn('rounded-xl border p-3 bg-card/60', STATE_STYLES[dim.state].split(' ')[1])}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold leading-tight">
                      <span className="text-muted-foreground font-mono text-[10px] mr-1.5">{dim.key}</span>
                      {dim.name}
                    </span>
                    <span className={cn('shrink-0 px-2 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider', STATE_STYLES[dim.state])}>
                      {STATE_LABELS[dim.state]}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[10px] text-muted-foreground/80 leading-relaxed line-clamp-3" title={dim.mainGap}>
                    {dim.mainGap || '—'}
                  </p>
                  {dim.openItems.length > 0 && (
                    <p className="mt-1.5 text-[10px] font-mono text-muted-foreground/60">
                      Ítems: {dim.openItems.join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground/60 leading-relaxed">
              Fuente: docs/governance/PRODUCT-READINESS.md (matriz §2). Estados por criterio con evidencia
              clasificada; ninguna dimensión recibe puntuación numérica global.
            </p>

            {/* Cobertura de evidencia (cifras con método) */}
            <h3 className="text-[11px] font-black uppercase tracking-widest text-muted-foreground mt-6 mb-2">
              Cobertura de evidencia (cifras con método)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
              {m.qualityBaseline.map((figure) => (
                <div key={figure.id} className="rounded-xl border border-border/40 bg-card/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground truncate" title={figure.name}>
                      {figure.name}
                    </span>
                    <span className={cn(
                      'shrink-0 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider',
                      /PASS|READY|0 errores/.test(figure.value)
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : /ROTO|exit 1/.test(figure.value)
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                          : 'bg-muted/40 text-muted-foreground'
                    )}>
                      {figure.evidenceClass}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-bold leading-snug">{figure.value}</p>
                  <p className="mt-0.5 text-[9px] text-muted-foreground/60 leading-snug line-clamp-2" title={`${figure.method} — ${figure.source.doc} ${figure.source.section ?? ''}`}>
                    {figure.method}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground/60 leading-relaxed">
              Fuente: docs/governance/QUALITY-BASELINE.md. Cada cifra cita su comando reproducible, fecha y SHA
              ({m.snapshot.sha.slice(0, 10)}, {m.snapshot.date}). Lo no re-medido se muestra con su fecha, sin promediar.
            </p>
          </>
        )}
      </section>

      {/* Lo que NO está evaluado (transparencia) */}
      <section aria-labelledby="resumen-notassessed-title" className="rounded-xl border border-border/40 bg-muted/10 p-4">
        <h3 id="resumen-notassessed-title" className="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-muted-foreground mb-1.5">
          <HelpCircle className="w-3.5 h-3.5" aria-hidden />
          Sin puntuación global — lo que este resumen NO afirma
        </h3>
        <ul className="space-y-1 text-[11px] text-muted-foreground/80 leading-relaxed list-disc pl-4">
          <li>No existe una puntuación numérica global del producto: solo estados por dimensión con evidencia.</li>
          <li>La suite completa de tests no se re-ejecutó en la fotografía actual (R-38 bloquea el CI remoto).</li>
          <li>El estado vivo de la BD de producción no se consulta desde esta vista (cifras §11g son mediciones fechadas).</li>
          <li>Rendimiento (LCP/INP/CLS), accesibilidad formal y verificación en dispositivos físicos: no evaluados en esta fotografía.</li>
        </ul>
      </section>
    </div>
  );
};

// ─── Tarjeta de cifra con fuente ─────────────────────────────────────────────

interface FigureCardProps {
  icon: React.ComponentType<{ className?: string }>;
  tone: 'ok' | 'warning' | 'info' | 'critical';
  value: string;
  label: string;
  detail: string;
}

const FigureCard: React.FC<FigureCardProps> = ({ icon: Icon, tone, value, label, detail }) => (
  <div
    className={cn(
      'rounded-xl border p-4 bg-card/60',
      tone === 'critical' && 'border-red-500/40'
    )}
  >
    <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
      <Icon
        className={cn(
          'w-3.5 h-3.5',
          tone === 'ok' && 'text-emerald-500',
          tone === 'warning' && 'text-amber-500',
          tone === 'info' && 'text-primary',
          tone === 'critical' && 'text-red-500'
        )}
        aria-hidden
      />
      {label}
    </div>
    <p className="mt-2 text-2xl font-black tabular-nums leading-none">{value}</p>
    <p className="mt-1 text-[10px] text-muted-foreground/70 leading-snug">{detail}</p>
  </div>
);
