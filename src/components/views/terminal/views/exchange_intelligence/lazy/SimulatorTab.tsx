'use client';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import {
  TrendingUp,
  TrendingDown,
  Info,
  Calculator,
  Scale,
  Target,
  LineChart,
  ShieldAlert,
  ArrowRight,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { differenceInCalendarDays, parseISO } from 'date-fns';
// IC-UX-HISTORY-004: serie informal UNIFICADA (Diviza activa + archivo) —
// la fecha de compra/inversión puede ser CUALQUIER observación verificada;
// la tasa de HOY sigue viniendo solo de la fuente activa (props del padre).
import { buildUnifiedHistorySeries, type UnifiedHistoryPoint } from '@/lib/exchange-history';
// CP-FX-UX-REDESIGN-002 (FASE 3): fórmulas centralizadas con el MODO de
// precio explícito (recargo sobre costo vs margen bruto sobre venta).
import {
  computeProductAnalysis,
  type ProductAnalysisResult,
  type PricingMode,
} from '@/lib/exchange-intelligence/product-analysis';
// CP-FX-UX-REDESIGN-002 (FASE 3/6): MOTOR ÚNICO de proyección — mismo
// motor en producto, escenarios y dashboard: iguales entradas + igual
// ventana → iguales resultados (raíz del 843 vs 989 eliminada).
import {
  forecastDatedSeries,
  type ForecastResult,
  type DatedPoint,
} from '@/lib/exchange-intelligence/forecast';
// Consulta del archivo compartida con «Histórico» (caché + dedup en vuelo).
import { loadExchangeArchive, getCachedArchiveRows } from '@/lib/exchange-intelligence/archive-loader';
import { shiftDays } from '@/lib/exchange-intelligence/history-filters';

// ═══ Identidad de series (coordinada con HistoryTab) ═══
// Azul = BCC oficial · Naranja = informal. Identidad categórica de serie,
// no semántica de estado (los estados usan tokens success/warning/destructive).
const COLOR_BCC = '#3b82f6';
const COLOR_INFORMAL = '#ea580c';

type RateSource = 'informal' | 'oficial';
const RATE_SOURCES: { id: RateSource; label: string; dotColor: string }[] = [
  { id: 'informal', label: 'Informal (Diviza)', dotColor: COLOR_INFORMAL },
  { id: 'oficial', label: 'BCC (oficial)', dotColor: COLOR_BCC },
];

// ═══ Formato numérico compartido ═══
const nf = new Intl.NumberFormat('es', { maximumFractionDigits: 0 });
const fmt = (v: number | null | undefined) =>
  v != null && Number.isFinite(v) ? nf.format(v) : '—';

// ═══ Modos de precio (misión §3.B — JAMÁS mezclados) ═══
const PRICING_MODES: { id: PricingMode; label: string; formula: string }[] = [
  { id: 'markup', label: 'Recargo sobre costo', formula: 'precio = costo × (1 + %)' },
  { id: 'margin', label: 'Margen bruto sobre venta', formula: 'precio = costo / (1 − %)' },
];

// ─── Helper InfoTooltip (local, mismo contrato que HistoryTab) ───
function InfoTooltip({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Más información sobre ${title}`}
          className="inline-flex items-center justify-center w-6 h-6 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
        >
          <Info className="w-4 h-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        className="w-80 text-sm leading-relaxed border-border bg-popover text-popover-foreground p-4 rounded-xl shadow-xl"
      >
        <p className="font-black uppercase tracking-widest text-xs mb-2 text-foreground">{title}</p>
        <div className="text-muted-foreground">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

// ─── Tasa de hace N días CALENDARIO (no N observaciones) ───
// FASE 6: «las variaciones a siete y treinta días deben respetar el rango
// utilizado» — antes se miraba N posiciones hacia atrás, comprimiendo los
// huecos. Aquí: fecha objetivo = última fecha − N días calendario.
function rateNDaysBefore(series: DatedPoint[], nDays: number): number | null {
  if (series.length === 0) return null;
  const last = series[series.length - 1];
  const target = shiftDays(last.date, -nDays);
  let best: DatedPoint | null = null;
  for (const p of series) {
    if (p.date <= target) best = p;
  }
  return best?.value ?? null;
}

// ════════════════════════════════════════════════════════════════════
// SIMULADOR — experiencia unificada (CP-FX-UX-REDESIGN-002, FASE 3).
//
// Consolida en UN solo tab las experiencias antes fragmentadas:
//   SECCIÓN A · Simulador de inversión (antes en «Variaciones»).
//   SECCIÓN B · Costo y margen de producto (antes «Mi Producto»).
//   SECCIÓN C · Escenarios (antes «Simulador de Escenarios»).
//   Contexto compacto de mercado (antes tabla de «Variaciones»).
//
// Reglas transversales:
//   - La tasa de HOY llega por PROPS del padre (informal = Diviza activa,
//     null = sin dato fiable; oficial = BCC) — MISMA cifra que la tarjeta
//     del Dashboard: sin divergencias (misión FASE 6.1).
//   - Toda proyección sale del MOTOR compartido forecast.ts con ventana
//     explícita y puerta de honestidad (§3.2).
//   - Recargo y margen bruto se identifican sin ambigüedad (§3.B).
//   - Menos tarjetas, más información: tablas compactas y jerarquía clara.
// ════════════════════════════════════════════════════════════════════
function SimulatorTab({
  historyData,
  informalUsd,
  officialUsd,
  bccSegment = '3',
}: {
  /** Serie de la vista (90d, fuentes activas) — fallback inicial honesto. */
  historyData?: Array<{ date: string; oficial: number | null; informal: number | null }>;
  /** Tasa informal ACTIVA (Diviza) del sistema — null = sin dato fiable. */
  informalUsd: number | null;
  /** Tasa oficial BCC del segmento seleccionado (sistema). */
  officialUsd: number;
  bccSegment?: string;
}) {
  // ─── Consulta del archivo unificado (compartida con «Histórico») ───
  const [archiveRows, setArchiveRows] = useState<any[] | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setArchiveLoading(true);
    const cached = getCachedArchiveRows(bccSegment);
    if (cached) {
      setArchiveRows(cached);
      setArchiveError(null);
      setArchiveLoading(false);
      return;
    }
    loadExchangeArchive(bccSegment)
      .then(rows => {
        if (!cancelled) {
          setArchiveRows(rows);
          setArchiveError(null);
        }
      })
      .catch((e: any) => {
        if (!cancelled) setArchiveError(e?.message || 'Error al consultar la serie histórica');
      })
      .finally(() => {
        if (!cancelled) setArchiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bccSegment, reloadKey]);

  const reloadArchive = useCallback(() => setReloadKey(k => k + 1), []);

  // Serie diaria unificada (archivo; fallback: prop de la vista).
  const series: UnifiedHistoryPoint[] = useMemo(() => {
    if (archiveRows) return buildUnifiedHistorySeries(archiveRows, { segment: bccSegment });
    return (historyData ?? []).map(d => ({
      date: d.date,
      oficial: d.oficial ?? null,
      informal: d.informal ?? null,
      informalSource: null,
      informalCaptureMethod: null,
      informalOriginalRateDate: null,
    }));
  }, [archiveRows, historyData, bccSegment]);

  const informalSeries: DatedPoint[] = useMemo(
    () => series.filter(d => d.informal != null).map(d => ({ date: d.date, value: d.informal as number })),
    [series],
  );
  const oficialSeries: DatedPoint[] = useMemo(
    () => series.filter(d => d.oficial != null).map(d => ({ date: d.date, value: d.oficial as number })),
    [series],
  );

  // ═══ Contexto de mercado (compacto): tasas + variaciones calendario ═══
  const context = useMemo(() => {
    const last = informalSeries[informalSeries.length - 1];
    const v = (n: number) => {
      const before = rateNDaysBefore(informalSeries, n);
      return before != null && before > 0 && last ? ((last.value - before) / before) * 100 : null;
    };
    return {
      informal: last?.value ?? informalUsd,
      informalDate: last?.date ?? null,
      pct24h: v(1),
      pct7d: v(7),
      pct30d: v(30),
      bcc: officialUsd,
    };
  }, [informalSeries, informalUsd, officialUsd]);

  return (
    <div className="space-y-4 sm:space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* ═══ Contexto de mercado — una sola franja compacta ═══ */}
      <MarketContext context={context} archiveLoading={archiveLoading} archiveError={archiveError} onReload={reloadArchive} />

      {/* ═══ SECCIÓN A — Simulador de inversión ═══ */}
      <InvestmentSection series={series} informalUsd={informalUsd} officialUsd={officialUsd} />

      {/* ═══ SECCIÓN B — Simulador de costo y margen de producto ═══ */}
      <ProductSection series={series} informalUsd={informalUsd} officialUsd={officialUsd} />

      {/* ═══ SECCIÓN C — Simulador de escenarios ═══ */}
      <ScenarioSection informalSeries={informalSeries} oficialSeries={oficialSeries} informalUsd={informalUsd} officialUsd={officialUsd} />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// Franja de contexto de mercado — reemplaza a la tabla «Variaciones de
// tasa» del antiguo tab: MISMA información, ~un tercio de superficie.
// ════════════════════════════════════════════════════════════════════
function MarketContext({
  context,
  archiveLoading,
  archiveError,
  onReload,
}: {
  context: { informal: number | null; informalDate: string | null; pct24h: number | null; pct7d: number | null; pct30d: number | null; bcc: number };
  archiveLoading: boolean;
  archiveError: string | null;
  onReload: () => void;
}) {
  const PctChip = ({ label, value }: { label: string; value: number | null }) => (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{label}</span>
      {value == null ? (
        <span className="font-mono text-xs text-muted-foreground">—</span>
      ) : (
        <span className={cn('font-mono text-xs font-bold', value >= 0 ? 'text-destructive' : 'text-success')} aria-label={`${label}: ${value.toFixed(1)}%`}>
          {value >= 0 ? '+' : ''}{value.toFixed(1)}%
        </span>
      )}
    </div>
  );

  return (
    <div className="bg-card rounded-2xl border-2 border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {/* Tasa informal (fuente activa) */}
          <div className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLOR_INFORMAL }} aria-hidden="true" />
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground leading-none">USD informal</p>
              <p className="font-mono text-lg font-black text-foreground leading-tight">
                {context.informal != null ? fmt(context.informal) : '—'} <span className="text-xs font-bold text-muted-foreground">CUP</span>
              </p>
            </div>
          </div>
          {/* Tasa oficial */}
          <div className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLOR_BCC }} aria-hidden="true" />
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground leading-none">USD oficial BCC</p>
              <p className="font-mono text-lg font-black text-foreground leading-tight">
                {fmt(context.bcc)} <span className="text-xs font-bold text-muted-foreground">CUP</span>
              </p>
            </div>
          </div>
        </div>
        {/* Variaciones calendario (24h/7d/30d) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <PctChip label="24h" value={context.pct24h} />
          <PctChip label="7d" value={context.pct7d} />
          <PctChip label="30d" value={context.pct30d} />
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
        <p className="text-[11px] text-muted-foreground">
          Variaciones sobre la serie informal unificada en días de calendario · subida (rojo) = CUP devaluado, bajada (verde) = CUP apreciado.
        </p>
        {archiveLoading && <span className="text-[11px] text-muted-foreground" data-testid="simulator-archive-loading">Consultando serie completa…</span>}
        {!archiveLoading && archiveError && (
          <span className="text-[11px] text-warning" data-testid="simulator-archive-error">
            Serie completa no disponible ({archiveError}) — se usan los últimos 90 días.{' '}
            <button onClick={onReload} className="underline font-bold">Reintentar</button>
          </span>
        )}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// SECCIÓN A — Simulador de inversión (antes tab «Variaciones»).
//
// Calcula cómo habría evolucionado una inversión en USD expresada en CUP.
// La tasa de HOY llega por props (misma cifra que el Dashboard — misión
// FASE 6.1: coherencia Dashboard/Simulador garantizada por construcción).
// ════════════════════════════════════════════════════════════════════
function InvestmentSection({
  series,
  informalUsd,
  officialUsd,
}: {
  series: UnifiedHistoryPoint[];
  informalUsd: number | null;
  officialUsd: number;
}) {
  const [rateSource, setRateSource] = useState<RateSource>('informal');
  const [investUsd, setInvestUsd] = useState('100');
  const [investDateIdx, setInvestDateIdx] = useState(0);

  const valid = useMemo(
    () => series.filter(d => (rateSource === 'informal' ? d.informal != null : d.oficial != null)),
    [series, rateSource],
  );
  const rateAt = (d: UnifiedHistoryPoint | undefined) =>
    (rateSource === 'informal' ? d?.informal : d?.oficial) ?? null;

  // Reset del índice al cambiar de escenario (fuera de rango jamás).
  useEffect(() => {
    setInvestDateIdx(Math.max(0, valid.length - 8));
  }, [rateSource, valid.length]);

  const safeIdx = Math.min(Math.max(0, investDateIdx), Math.max(0, valid.length - 1));
  const investPoint = valid[safeIdx];
  const investRate = rateAt(investPoint);
  const investDate = investPoint?.date ?? '';
  // Tasa ACTUAL del SISTEMA (props) — no del final de la serie: garantiza
  // la MISMA cifra de la tarjeta del Dashboard (misión FASE 6.1).
  const currentRate = rateSource === 'informal' ? informalUsd : officialUsd;
  const currentDate = valid[valid.length - 1]?.date ?? '';
  const noData = currentRate == null || investRate == null;

  const usd = parseFloat(investUsd) || 0;
  const initialValueCup = investRate != null ? usd * investRate : null;
  const currentValueCup = currentRate != null ? usd * currentRate : null;
  const gainLoss = initialValueCup != null && currentValueCup != null ? currentValueCup - initialValueCup : null;
  const gainLossPct =
    initialValueCup != null && initialValueCup > 0 && gainLoss != null ? (gainLoss / initialValueCup) * 100 : null;
  const isGain = gainLoss != null && gainLoss >= 0;

  let daysBetween = 0;
  try {
    if (investDate && currentDate) {
      daysBetween = Math.max(0, differenceInCalendarDays(parseISO(currentDate), parseISO(investDate)));
    }
  } catch { /* fechas inválidas → 0 */ }

  const rateSourceMeta = RATE_SOURCES.find(r => r.id === rateSource)!;

  return (
    <section className="bg-card rounded-2xl border-2 border-border" aria-labelledby="sim-inversion-title">
      <div className="p-4 sm:p-5 border-b border-border/60">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
              <LineChart className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <div>
              <h3 id="sim-inversion-title" className="text-sm font-black uppercase tracking-widest text-foreground">
                Simulador de inversión
              </h3>
              <p className="text-xs text-muted-foreground">Cuánto valdría hoy una inversión en USD hecha en una fecha pasada</p>
            </div>
            <InfoTooltip title="Simulador de inversión — lectura económica">
              <p className="mb-2">
                Convierte el monto con la tasa de la fecha elegida y con la tasa <strong>actual del sistema</strong> (la misma del Dashboard).
              </p>
              <p>
                Mantener USD puede incrementar su equivalente nominal en CUP cuando la moneda nacional se deprecia. Esto <strong>no implica necesariamente</strong> una ganancia real de poder adquisitivo en términos de todos los bienes y servicios.
              </p>
            </InfoTooltip>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/50 border border-border" role="group" aria-label="Escenario de tasa">
            {RATE_SOURCES.map(r => (
              <button
                key={r.id}
                onClick={() => setRateSource(r.id)}
                aria-pressed={rateSource === r.id}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] inline-flex items-center gap-1.5',
                  rateSource === r.id ? 'bg-primary text-primary-foreground shadow-md' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: r.dotColor }} aria-hidden="true" />
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Entradas */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="sim-inversion-usd" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">
              Cantidad invertida (USD)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-muted-foreground" aria-hidden="true">$</span>
              <input
                id="sim-inversion-usd"
                type="number"
                value={investUsd}
                onChange={e => setInvestUsd(e.target.value)}
                className="w-full h-10 pl-7 pr-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground font-mono"
                step="0.01"
                min="0"
              />
            </div>
          </div>
          <div>
            <label htmlFor="sim-inversion-fecha" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">
              Fecha de inversión
              <span className="ml-1.5 font-bold normal-case tracking-normal text-muted-foreground">(serie unificada)</span>
            </label>
            <select
              id="sim-inversion-fecha"
              value={safeIdx}
              onChange={e => setInvestDateIdx(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground"
              disabled={valid.length === 0}
            >
              {valid.length === 0 && <option value={0}>Sin observaciones todavía</option>}
              {valid.slice().reverse().slice(0, 120).map((d: UnifiedHistoryPoint) => {
                const i = valid.indexOf(d);
                const v = rateAt(d);
                const prov = rateSource === 'informal' && d.informalSource ? ` · ${d.informalSource}` : '';
                return (
                  <option key={d.date} value={i}>
                    {d.date} — {v != null ? fmt(v) : '—'} CUP{prov}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Resultado */}
        {noData ? (
          <div role="alert" className="rounded-xl border-2 border-warning/40 bg-warning/10 p-4" data-testid="sim-inversion-sin-dato">
            <p className="text-sm text-foreground">
              Sin tasa verificada del escenario <strong>{rateSourceMeta.label}</strong> — no se calcula (nunca se usan valores inventados).
            </p>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
              <p className="text-sm text-foreground leading-relaxed">
                Si el <strong className="font-mono">{investDate}</strong> hubieras invertido{' '}
                <strong>{fmt(usd)} USD</strong> (equivalentes a <strong className="font-mono">{fmt(initialValueCup)} CUP</strong> a la tasa{' '}
                {rateSourceMeta.label}), hoy — {currentDate}, {daysBetween} días después — valdría{' '}
                <strong className={cn('font-mono', isGain ? 'text-success' : 'text-destructive')}>{fmt(currentValueCup)} CUP</strong>.
              </p>
              <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-2.5" data-testid="sim-inversion-kpis">
                <MiniStat label="Valor inicial" value={`${fmt(initialValueCup)} CUP`} sub={investDate} />
                <MiniStat label="Valor actual" value={`${fmt(currentValueCup)} CUP`} sub={currentDate} />
                <MiniStat
                  label={isGain ? 'Ganancia nominal' : 'Pérdida nominal'}
                  value={`${gainLoss != null ? (isGain ? '+' : '') + fmt(gainLoss) : '—'} CUP`}
                  tone={isGain ? 'success' : 'destructive'}
                />
                <MiniStat
                  label="Variación nominal"
                  value={gainLossPct != null ? `${isGain ? '+' : ''}${gainLossPct.toFixed(1)}%` : '—'}
                  tone={isGain ? 'success' : 'destructive'}
                />
              </div>
              <p className="text-[11px] text-muted-foreground italic mt-3">
                Fechas y tasas utilizadas: {investDate} → {fmt(investRate)} CUP/USD · hoy ({currentDate}) → {fmt(currentRate)} CUP/USD.
                El período transcurrido es de {daysBetween} días. Ganancia NOMINAL en CUP: no equivale a ganancia real de poder adquisitivo.
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function MiniStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'success' | 'destructive' }) {
  return (
    <div className="bg-background/70 rounded-lg p-2.5 border border-border/50">
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">{label}</p>
      <p className={cn('text-sm font-black font-mono', tone === 'success' ? 'text-success' : tone === 'destructive' ? 'text-destructive' : 'text-foreground')}>
        {value}
      </p>
      {sub && <p className="text-[10px] text-muted-foreground font-mono mt-0.5">{sub}</p>}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// SECCIÓN B — Simulador de costo y margen de producto (antes «Mi Producto»).
//
// Analiza cómo la variación de la tasa afecta el costo de reposición, el
// precio de venta y la rentabilidad. Auditoría del margen (misión §3.B):
// el usuario introduce RECARGO sobre costo o MARGEN BRUTO sobre venta —
// fórmulas explícitas, nunca mezcladas, sin cambio silencioso de
// significado (default = recargo, la fórmula histórica).
// ════════════════════════════════════════════════════════════════════
function ProductSection({
  series,
  informalUsd,
  officialUsd,
}: {
  series: UnifiedHistoryPoint[];
  informalUsd: number | null;
  officialUsd: number;
}) {
  // ─── Entradas ───
  const [productName, setProductName] = useState('Pomo de aceite');
  const [rateSource, setRateSource] = useState<RateSource>('informal');
  const [purchaseDateIdx, setPurchaseDateIdx] = useState(0);
  const [costUsd, setCostUsd] = useState('1');
  const [pricingMode, setPricingMode] = useState<PricingMode>('markup');
  const [marginPct, setMarginPct] = useState('30');
  const [unitsPerMonth, setUnitsPerMonth] = useState('100');
  const [forecastDays, setForecastDays] = useState(7);
  const [forecastWindow, setForecastWindow] = useState(30);

  const dataForRate = useMemo(
    () => series.filter(d => (rateSource === 'informal' ? d.informal != null : d.oficial != null)),
    [series, rateSource],
  );
  useEffect(() => {
    setPurchaseDateIdx(Math.max(0, dataForRate.length - 8));
  }, [rateSource, dataForRate.length]);
  const safePurchaseIdx = Math.min(Math.max(0, purchaseDateIdx), Math.max(0, dataForRate.length - 1));
  const purchasePoint = dataForRate[safePurchaseIdx];
  const purchaseRate = (rateSource === 'informal' ? purchasePoint?.informal : purchasePoint?.oficial) ?? null;
  const purchaseDate = purchasePoint?.date ?? '';
  const purchaseSourceLabel = rateSource === 'informal' ? purchasePoint?.informalSource ?? null : 'BCC';
  const currentDate = dataForRate[dataForRate.length - 1]?.date ?? '';

  // Tasa actual del SISTEMA (props) — coherente con el Dashboard (FASE 6.1).
  const currentRate: number | null = rateSource === 'informal' ? informalUsd : officialUsd;
  const noReliableRate = currentRate == null || !Number.isFinite(currentRate) || currentRate <= 0;

  // ─── Proyección: MOTOR compartido con ventana explícita (§3.2) ───
  const forecastSource = useMemo(() => {
    if (rateSource === 'informal') {
      return series.filter(d => d.informal != null).map(d => ({ date: d.date, value: d.informal as number }));
    }
    return series.filter(d => d.oficial != null).map(d => ({ date: d.date, value: d.oficial as number }));
  }, [series, rateSource]);

  const forecast: ForecastResult = useMemo(
    () => forecastDatedSeries(forecastSource, forecastWindow, forecastDays),
    [forecastSource, forecastWindow, forecastDays],
  );

  // ─── Cálculo central (fórmulas probadas en product-analysis.test.ts) ───
  const usd = parseFloat(costUsd) || 0;
  const margin = parseFloat(marginPct) || 0;
  const units = Math.max(0, parseFloat(unitsPerMonth) || 0);
  const marginImpossible = pricingMode === 'margin' && margin >= 100;

  const analysis: ProductAnalysisResult | null = useMemo(() => {
    if (noReliableRate || purchaseRate == null || marginImpossible) return null;
    return computeProductAnalysis({
      costUsd: usd,
      purchaseRate,
      currentRate: currentRate as number,
      forecastRate: forecast.reliable ? forecast.projectedRate : null,
      forecastDays,
      marginPct: margin,
      pricingMode,
      unitsPerMonth: units,
    });
  }, [usd, purchaseRate, currentRate, forecast, forecastDays, margin, pricingMode, units, noReliableRate, marginImpossible]);

  // Etiquetas según el modo de precio (sin ambigüedad, misión §3.B).
  const modeLabel = PRICING_MODES.find(m => m.id === pricingMode)!.label;
  const realPctLabel = pricingMode === 'markup' ? 'Recargo real sobre costo' : 'Margen bruto real';

  // ─── Comparativa informal vs BCC (misión §3.3) ───
  const scenarioCompare = useMemo(() => {
    if (analysis == null) return null;
    const point = purchaseDate ? series.find(p => p.date === purchaseDate) : undefined;
    const build = (rateAtPurchase: number | null, rateNow: number | null) => {
      const costAtPurchase = rateAtPurchase != null ? usd * rateAtPurchase : null;
      const salePrice = costAtPurchase != null ? (pricingMode === 'markup' ? costAtPurchase * (1 + margin / 100) : margin < 100 ? costAtPurchase / (1 - margin / 100) : null) : null;
      const costNow = rateNow != null ? usd * rateNow : null;
      const recommended = costNow != null ? (pricingMode === 'markup' ? costNow * (1 + margin / 100) : margin < 100 ? costNow / (1 - margin / 100) : null) : null;
      const realUtility = salePrice != null && costNow != null ? salePrice - costNow : null;
      const realMarkupPct = realUtility != null && costNow != null && costNow > 0 ? (realUtility / costNow) * 100 : null;
      return { rateAtPurchase, rateNow, costAtPurchase, salePrice, costNow, recommended, realUtility, realMarkupPct };
    };
    return {
      informal: build(point?.informal ?? null, informalUsd),
      oficial: build(point?.oficial ?? null, officialUsd),
    };
  }, [analysis, series, purchaseDate, usd, margin, pricingMode, informalUsd, officialUsd]);

  const isIncrease = analysis ? analysis.priceAdjustmentCup >= 0 : true;

  return (
    <section className="bg-card rounded-2xl border-2 border-border" aria-labelledby="sim-producto-title">
      <div className="p-4 sm:p-5 border-b border-border/60">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <div>
              <h3 id="sim-producto-title" className="text-sm font-black uppercase tracking-widest text-foreground">
                Costo y margen de producto
              </h3>
              <p className="text-xs text-muted-foreground">Cuánto cuesta reponer mercancía y a qué precio venderla</p>
            </div>
            <InfoTooltip title="Costo y margen — reglas de cálculo">
              <p className="mb-2">
                El costo de reposición usa la tasa <strong>vigente del sistema</strong> (la misma del Dashboard). La fecha de compra puede ser cualquier observación de la serie unificada.
              </p>
              <p className="mb-2">
                <strong>Recargo sobre costo:</strong> precio = costo × (1 + %). Con 30% sobre 980 → 1274 CUP.
                <br />
                <strong>Margen bruto sobre venta:</strong> precio = costo / (1 − %). Con 30% sobre 980 → 1400 CUP.
              </p>
              <p>Un recargo de 30% equivale a un margen bruto de 30/130 ≈ 23,1% sobre ventas: conceptos distintos, jamás mezclados.</p>
            </InfoTooltip>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/50 border border-border" role="group" aria-label="Escenario de tasa">
            {RATE_SOURCES.map(r => (
              <button
                key={r.id}
                onClick={() => setRateSource(r.id)}
                aria-pressed={rateSource === r.id}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] inline-flex items-center gap-1.5',
                  rateSource === r.id ? 'bg-primary text-primary-foreground shadow-md' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: r.dotColor }} aria-hidden="true" />
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Entradas agrupadas lógicamente (misión §3.4) */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label htmlFor="sim-producto-nombre" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Nombre del producto</label>
            <input
              id="sim-producto-nombre"
              type="text"
              value={productName}
              onChange={e => setProductName(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground"
              placeholder="Pomo de aceite"
            />
          </div>
          <div>
            <label htmlFor="sim-producto-costo" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Costo (USD)</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-muted-foreground" aria-hidden="true">$</span>
              <input
                id="sim-producto-costo"
                type="number"
                value={costUsd}
                onChange={e => setCostUsd(e.target.value)}
                className="w-full h-10 pl-7 pr-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground font-mono"
                step="0.01"
                min="0"
              />
            </div>
          </div>
          <div>
            <label htmlFor="sim-producto-fecha" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">
              Fecha de compra <span className="ml-1 font-bold normal-case tracking-normal text-muted-foreground">(serie unificada)</span>
            </label>
            <select
              id="sim-producto-fecha"
              value={safePurchaseIdx}
              onChange={e => setPurchaseDateIdx(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground"
              disabled={dataForRate.length === 0}
            >
              {dataForRate.length === 0 && <option value={0}>Sin observaciones todavía</option>}
              {dataForRate.slice().reverse().slice(0, 120).map((d: UnifiedHistoryPoint) => {
                const i = dataForRate.indexOf(d);
                const v = rateSource === 'informal' ? d.informal : d.oficial;
                const prov = rateSource === 'informal' && d.informalSource ? ` · ${d.informalSource}` : '';
                return (
                  <option key={d.date} value={i}>
                    {d.date} — {v != null ? fmt(v) : '—'} CUP{prov}
                  </option>
                );
              })}
            </select>
            {purchaseRate != null && (
              <p className="text-[11px] text-muted-foreground mt-1">
                Tasa al comprar: <strong className="text-foreground font-mono">{fmt(purchaseRate)} CUP/USD</strong>
                {purchaseSourceLabel && <> · fuente: {purchaseSourceLabel}</>}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* MODO de precio — selector explícito (auditoría del margen) */}
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5 flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5" aria-hidden="true" /> Modo de precio
            </span>
            <div className="flex flex-col gap-1.5">
              {PRICING_MODES.map(m => (
                <button
                  key={m.id}
                  onClick={() => setPricingMode(m.id)}
                  aria-pressed={pricingMode === m.id}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border text-left',
                    pricingMode === m.id
                      ? 'bg-primary text-primary-foreground shadow-md border-primary'
                      : 'bg-background text-muted-foreground hover:bg-primary/10 hover:text-primary border-border',
                  )}
                  data-testid={`sim-producto-mode-${m.id}`}
                >
                  {m.label}
                  <span className={cn('block normal-case tracking-normal font-bold text-[10px] mt-0.5 font-mono', pricingMode === m.id ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                    {m.formula}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="sim-producto-margen" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">
              {pricingMode === 'markup' ? 'Recargo deseado (%)' : 'Margen bruto deseado (%)'}
            </label>
            <div className="relative">
              <input
                id="sim-producto-margen"
                type="number"
                value={marginPct}
                onChange={e => setMarginPct(e.target.value)}
                className="w-full h-10 px-3 pr-8 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground font-mono"
                step="1"
                min="0"
                max={pricingMode === 'margin' ? 99 : undefined}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm font-black text-muted-foreground" aria-hidden="true">%</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1" data-testid="sim-producto-margen-nota">
              {pricingMode === 'markup'
                ? 'Precio = costo × (1 + %). Es la fórmula histórica de esta herramienta.'
                : 'Precio = costo / (1 − %). Margen contable sobre el precio de venta; máximo 99%.'}
            </p>
            {marginImpossible && (
              <p className="text-[11px] text-destructive font-bold mt-1" role="alert">
                Margen bruto ≥ 100% es imposible: el precio sería infinito. Reduce el porcentaje.
              </p>
            )}
          </div>
          <div>
            <label htmlFor="sim-producto-unidades" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Unidades vendidas / mes</label>
            <input
              id="sim-producto-unidades"
              type="number"
              value={unitsPerMonth}
              onChange={e => setUnitsPerMonth(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold min-h-[40px] text-foreground font-mono"
              step="1"
              min="0"
            />
            <p className="text-[11px] text-muted-foreground mt-1">Dimensiona la pérdida mensual si no ajustas el precio</p>
          </div>
        </div>

        {/* Horizonte y ventana de proyección (motor común, §3.2) */}
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 pt-3 border-t border-border/60">
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Horizonte</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[3, 7, 14, 30].map(d => (
                <button
                  key={d}
                  onClick={() => setForecastDays(d)}
                  aria-pressed={forecastDays === d}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border',
                    forecastDays === d ? 'bg-primary text-primary-foreground shadow-md border-primary' : 'bg-background text-muted-foreground hover:bg-primary/10 hover:text-primary border-border',
                  )}
                >
                  +{d}d
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">
              Ventana del modelo
              <InfoTooltip title="Ventana de la proyección">
                <p className="mb-2">
                  La regresión lineal se entrena con las observaciones de los últimos N días <strong>de calendario</strong> de la serie del escenario. El eje x son días reales: los huecos no comprimen el tiempo.
                </p>
                <p>La misma ventana + la misma serie + el mismo modelo producen <strong>el mismo resultado</strong> en toda la aplicación (producto, escenarios y dashboard).</p>
              </InfoTooltip>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[30, 60, 90].map(w => (
                <button
                  key={w}
                  onClick={() => setForecastWindow(w)}
                  aria-pressed={forecastWindow === w}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border',
                    forecastWindow === w ? 'bg-primary text-primary-foreground shadow-md border-primary' : 'bg-background text-muted-foreground hover:bg-primary/10 hover:text-primary border-border',
                  )}
                >
                  {w}d
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Aviso honesto: sin tasa verificada no se calcula */}
        {noReliableRate && !marginImpossible && (
          <div role="alert" data-testid="sim-producto-sin-dato" className="rounded-xl border-2 border-warning/40 bg-warning/10 p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-sm text-foreground leading-relaxed">
              <strong className="text-warning uppercase tracking-widest text-xs block mb-1">Sin dato fiable — no se calcula</strong>
              {rateSource === 'informal'
                ? 'No hay tasa informal verificada de la fuente activa (Diviza) en este momento. Este análisis nunca usa valores inventados ni arrastra tasas antiguas como actuales. Captura la tasa (tab Configuración) o cambia al escenario BCC.'
                : 'No hay tasa oficial BCC disponible en este momento.'}
            </p>
          </div>
        )}

        {analysis && (
          <>
            {/* Veredicto — una sola tarjeta con los KPIs decisivos */}
            <div
              className={cn(
                'rounded-xl border-2 p-4',
                analysis.isLosing ? 'bg-destructive/10 border-destructive/40' : analysis.realMarginPct < margin ? 'bg-warning/10 border-warning/40' : 'bg-success/10 border-success/40',
              )}
              data-testid="sim-producto-veredicto"
            >
              <p className="text-sm text-foreground leading-relaxed mb-3">
                <strong className={cn('uppercase tracking-widest text-xs block mb-1',
                  analysis.isLosing ? 'text-destructive' : analysis.realMarginPct < margin ? 'text-warning' : 'text-success')}>
                  {analysis.isLosing
                    ? 'Estás perdiendo dinero al vender'
                    : analysis.realMarginPct < margin
                      ? 'Tu margen se redujo — ajusta el precio'
                      : 'Rentabilidad saludable'}
                </strong>
                {analysis.isLosing
                  ? `Vendes a ${fmt(analysis.salePriceSetCup)} CUP pero reponer cuesta ${fmt(analysis.costNowCup)} CUP: pierdes ${fmt(Math.abs(analysis.realUtilityPerUnitCup))} CUP por unidad.`
                  : analysis.realMarginPct < margin
                    ? `Tu ${pricingMode === 'markup' ? 'recargo' : 'margen'} real bajó a ${analysis.realMarginPct.toFixed(1)}% (sobre costo de reposición). Para sostener el ${fmt(margin)}% objetivo, vende a ${fmt(analysis.recommendedPriceNowCup)} CUP.`
                    : `Tu ${pricingMode === 'markup' ? 'recargo' : 'margen'} real se mantiene en ${analysis.realMarginPct.toFixed(1)}%: no necesitas ajustar precios aún.`}
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5" data-testid="sim-producto-kpis">
                <MiniStat
                  label="Utilidad real / unidad"
                  value={`${analysis.realUtilityPerUnitCup >= 0 ? '+' : ''}${fmt(analysis.realUtilityPerUnitCup)} CUP`}
                  tone={analysis.isLosing ? 'destructive' : 'success'}
                />
                <MiniStat label={realPctLabel} value={`${analysis.realMarginPct.toFixed(1)}%`} />
                <MiniStat label="Precio recomendado hoy" value={`${fmt(analysis.recommendedPriceNowCup)} CUP`} />
                <MiniStat
                  label={isIncrease ? 'Aumento necesario' : 'Disminución necesaria'}
                  value={`${isIncrease ? '+' : ''}${fmt(analysis.priceAdjustmentCup)} CUP (${analysis.priceAdjustmentPct >= 0 ? '+' : ''}${analysis.priceAdjustmentPct.toFixed(1)}%)`}
                  tone={isIncrease ? 'destructive' : 'success'}
                />
              </div>
              {analysis.isLosing && units > 0 && (
                <p className="text-xs text-foreground font-bold mt-3">
                  Pérdida mensual estimada: {fmt(analysis.monthlyLossCup)} CUP ({fmt(units)} unidades × {fmt(Math.abs(analysis.realUtilityPerUnitCup))} CUP).
                </p>
              )}
            </div>

            {/* Historia del producto — tabla compacta de 3 momentos (§3.4) */}
            <div className="rounded-xl border border-border/60 overflow-hidden" data-testid="sim-producto-historia">
              <div className="px-4 py-2.5 bg-muted/40 border-b border-border/60 flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-black uppercase tracking-widest text-foreground">
                  Historia de «{productName || 'producto'}»
                </p>
                <p className="text-[11px] text-muted-foreground">{modeLabel} {fmt(margin)}% · costo {fmt(usd)} USD</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60">
                      <th className="text-left px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Momento</th>
                      <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tasa (CUP/USD)</th>
                      <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Costo (CUP)</th>
                      <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Precio de venta (CUP)</th>
                      <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Δ costo</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-border/40">
                      <td className="px-4 py-2.5 font-bold text-foreground">1 · Compra <span className="font-mono text-[11px] text-muted-foreground">{purchaseDate}</span></td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(purchaseRate)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(analysis.costAtPurchaseCup)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(analysis.salePriceSetCup)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">—</td>
                    </tr>
                    <tr className="border-b border-border/40">
                      <td className="px-4 py-2.5 font-bold text-foreground">2 · Hoy <span className="font-mono text-[11px] text-muted-foreground">{currentDate}</span></td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(currentRate)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(analysis.costNowCup)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{fmt(analysis.recommendedPriceNowCup)}</td>
                      <td className={cn('px-4 py-2.5 text-right font-mono font-bold', analysis.costChangeCup >= 0 ? 'text-destructive' : 'text-success')}>
                        {analysis.costChangeCup >= 0 ? '+' : ''}{fmt(analysis.costChangeCup)} ({analysis.costChangePct >= 0 ? '+' : ''}{analysis.costChangePct.toFixed(1)}%)
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-bold text-foreground">
                        3 · En +{forecastDays} días
                        {forecast.reliable && <span className="ml-1.5 text-[10px] font-black uppercase tracking-widest text-warning">(proyección)</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {forecast.reliable ? fmt(forecast.projectedRate) : <span className="text-muted-foreground text-xs">sin proyección confiable</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">{analysis.hasForecast ? fmt(analysis.costFutureCup) : '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{analysis.recommendedPriceFutureCup != null ? fmt(analysis.recommendedPriceFutureCup) : '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                        {analysis.costChangeFuturePct != null ? `${analysis.costChangeFuturePct >= 0 ? '+' : ''}${analysis.costChangeFuturePct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-2.5 border-t border-border/60 bg-muted/20">
                <p className="text-[11px] text-muted-foreground leading-relaxed" data-testid="sim-producto-forecast-note">
                  {forecast.reliable ? (
                    <>
                      <strong>Proyección:</strong> {forecast.note} Ventana: {forecast.windowLabel}. Es un <strong>escenario estadístico, no una garantía</strong>: decide con margen, no con la proyección.
                    </>
                  ) : (
                    <>
                      <strong>Sin proyección confiable:</strong> {forecast.note} La decisión de precio debe tomarse con la observación vigente ({fmt(currentRate)} CUP/USD del {currentDate}).
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Comparativa informal vs BCC (§3.3 — compacta) */}
            {scenarioCompare && (
              <div className="rounded-xl border border-border/60 overflow-hidden" data-testid="sim-producto-comparativa">
                <div className="px-4 py-2.5 bg-muted/40 border-b border-border/60 flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-black uppercase tracking-widest text-foreground">Reposición en los dos mercados</p>
                  <p className="text-[11px] text-muted-foreground">Compra del {purchaseDate} · {modeLabel} {fmt(margin)}%</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border/60">
                        <th className="text-left px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Escenario</th>
                        <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tasa al comprar</th>
                        <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Reposición hoy</th>
                        <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Precio recomendado</th>
                        <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Utilidad/unidad</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['informal', 'oficial'] as const).map(key => {
                        const s = scenarioCompare[key];
                        const label = key === 'informal' ? 'Informal (Diviza)' : 'BCC oficial';
                        return (
                          <tr key={key} className={cn('border-b border-border/40', key === 'oficial' && 'border-b-0')}>
                            <td className="px-4 py-2.5">
                              <span className="inline-flex items-center gap-1.5 font-bold text-foreground">
                                <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: key === 'informal' ? COLOR_INFORMAL : COLOR_BCC }} aria-hidden="true" />
                                {label}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">{s.rateAtPurchase != null ? fmt(s.rateAtPurchase) : '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono">{s.costNow != null ? fmt(s.costNow) : '—'}</td>
                            <td className="px-4 py-2.5 text-right font-mono">{s.recommended != null ? fmt(s.recommended) : '—'}</td>
                            <td className={cn('px-4 py-2.5 text-right font-mono font-bold', s.realUtility == null ? 'text-muted-foreground' : s.realUtility >= 0 ? 'text-success' : 'text-destructive')}>
                              {s.realUtility != null ? `${s.realUtility >= 0 ? '+' : ''}${fmt(s.realUtility)}` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// ════════════════════════════════════════════════════════════════════
// SECCIÓN C — Simulador de escenarios (antes «Simulador de Escenarios»).
//
// Compara la tasa inicial de referencia, la tasa informal actual, la tasa
// oficial aplicable y la proyección a 7 días — todo con el MOTOR compartido
// (misma serie, ventana y modelo que el resto de la app: sin las
// contradicciones 843 vs 989 de la era de las 4 regresiones duplicadas).
// ════════════════════════════════════════════════════════════════════
function ScenarioSection({
  informalSeries,
  oficialSeries,
  informalUsd,
  officialUsd,
}: {
  informalSeries: DatedPoint[];
  oficialSeries: DatedPoint[];
  informalUsd: number | null;
  officialUsd: number;
}) {
  const [rateSource, setRateSource] = useState<RateSource>('informal');
  const [startMode, setStartMode] = useState<'manual' | 'date'>('manual');
  const [manualStartRate, setManualStartRate] = useState(String(informalUsd != null ? informalUsd.toFixed(0) : '840'));
  const [startIdx, setStartIdx] = useState(0);
  const [costUsd, setCostUsd] = useState('100');
  const [forecastWindow, setForecastWindow] = useState(30);
  const horizon = 7; // proyección a SIETE días (misión §3.C)

  const seriesForScenario = rateSource === 'informal' ? informalSeries : oficialSeries;

  useEffect(() => {
    setManualStartRate(String((rateSource === 'informal' ? informalUsd : officialUsd) != null ? (rateSource === 'informal' ? informalUsd : officialUsd)!.toFixed(0) : '0'));
    setStartIdx(Math.max(0, seriesForScenario.length - 8));
  }, [rateSource]);

  // Proyección con el motor compartido (ventana explícita + puerta R²).
  const forecast: ForecastResult = useMemo(
    () => forecastDatedSeries(seriesForScenario, forecastWindow, horizon),
    [seriesForScenario, forecastWindow, horizon],
  );

  const currentRate = rateSource === 'informal' ? informalUsd : officialUsd;
  const startRate =
    startMode === 'manual'
      ? parseFloat(manualStartRate) || (currentRate ?? 0)
      : seriesForScenario[startIdx]?.value ?? currentRate ?? 0;
  const startDate = startMode === 'manual' ? 'valor manual' : seriesForScenario[startIdx]?.date ?? '—';

  const usd = parseFloat(costUsd) || 0;
  const costAtStart = usd * startRate;
  const costNow = currentRate != null ? usd * currentRate : null;
  const projRate = forecast.reliable ? forecast.projectedRate : null;
  const costIn7d = projRate != null ? usd * projRate : null;
  const changeToNow = costNow != null ? costNow - costAtStart : null;
  const changeToNowPct = costAtStart > 0 && changeToNow != null ? (changeToNow / costAtStart) * 100 : null;
  const changeTo7d = costIn7d != null && costNow != null ? costIn7d - costNow : null;

  return (
    <section className="bg-card rounded-2xl border-2 border-border" aria-labelledby="sim-escenarios-title">
      <div className="p-4 sm:p-5 border-b border-border/60">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
              <Target className="w-5 h-5 text-primary" aria-hidden="true" />
            </div>
            <div>
              <h3 id="sim-escenarios-title" className="text-sm font-black uppercase tracking-widest text-foreground">
                Simulador de escenarios
              </h3>
              <p className="text-xs text-muted-foreground">Tasa inicial vs. actual vs. proyección a 7 días — motor compartido</p>
            </div>
            <InfoTooltip title="Escenarios — qué compara">
              <p className="mb-2">Compara en un mismo costo: la <strong>tasa inicial</strong> de referencia (manual o de la serie), la <strong>tasa actual</strong> del sistema y la <strong>proyección a 7 días</strong>.</p>
              <p>La proyección usa el motor compartido con ventana explícita eje-x en días reales y puerta de honestidad: R² &lt; 0.40 → «sin proyección confiable».</p>
            </InfoTooltip>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/50 border border-border" role="group" aria-label="Escenario de tasa">
            {RATE_SOURCES.map(r => (
              <button
                key={r.id}
                onClick={() => setRateSource(r.id)}
                aria-pressed={rateSource === r.id}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] inline-flex items-center gap-1.5',
                  rateSource === r.id ? 'bg-primary text-primary-foreground shadow-md' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: r.dotColor }} aria-hidden="true" />
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Entradas */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Tasa inicial</span>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setStartMode('manual')}
                  aria-pressed={startMode === 'manual'}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border flex-1',
                    startMode === 'manual' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border hover:text-primary',
                  )}
                >
                  Valor manual
                </button>
                <button
                  onClick={() => setStartMode('date')}
                  aria-pressed={startMode === 'date'}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border flex-1',
                    startMode === 'date' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border hover:text-primary',
                  )}
                >
                  De la serie
                </button>
              </div>
              {startMode === 'manual' ? (
                <input
                  type="number"
                  value={manualStartRate}
                  onChange={e => setManualStartRate(e.target.value)}
                  aria-label="Tasa inicial manual (CUP/USD)"
                  className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold text-foreground font-mono min-h-[40px]"
                  step="1"
                  min="0"
                />
              ) : (
                <select
                  value={startIdx}
                  onChange={e => setStartIdx(Number(e.target.value))}
                  aria-label="Fecha de la tasa inicial en la serie"
                  className="w-full h-10 px-3 rounded-xl border-2 border-border bg-background text-sm font-bold text-foreground min-h-[40px]"
                  disabled={seriesForScenario.length === 0}
                >
                  {seriesForScenario.slice().reverse().slice(0, 120).map((p, i) => {
                    const idx = seriesForScenario.indexOf(p);
                    return (
                      <option key={p.date} value={idx}>
                        {p.date} — {fmt(p.value)} CUP
                      </option>
                    );
                  })}
                </select>
              )}
            </div>
          </div>
          <div>
            <label htmlFor="sim-escenarios-costo" className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Costo del producto (USD)</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-muted-foreground" aria-hidden="true">$</span>
              <input
                id="sim-escenarios-costo"
                type="number"
                value={costUsd}
                onChange={e => setCostUsd(e.target.value)}
                className="w-full h-10 pl-7 pr-3 rounded-xl border-2 border-border bg-background text-sm font-bold text-foreground font-mono min-h-[40px]"
                step="1"
                min="0"
              />
            </div>
          </div>
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Ventana del modelo</span>
            <div className="flex flex-wrap gap-1.5">
              {[30, 60, 90].map(w => (
                <button
                  key={w}
                  onClick={() => setForecastWindow(w)}
                  aria-pressed={forecastWindow === w}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all min-h-[32px] border',
                    forecastWindow === w ? 'bg-primary text-primary-foreground shadow-md border-primary' : 'bg-background text-muted-foreground hover:bg-primary/10 hover:text-primary border-border',
                  )}
                >
                  {w}d
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-foreground block mb-1.5">Modelo</span>
            <div className="rounded-xl border-2 border-border bg-muted/30 px-3 py-2 min-h-[40px] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
              <div>
                <p className="text-xs font-black text-foreground leading-none">Regresión lineal</p>
                <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">eje x = días reales · puerta R² 0.40</p>
              </div>
            </div>
          </div>
        </div>

        {/* Resultado — tabla de los 3 momentos (tasa + costo) */}
        <div className="rounded-xl border border-border/60 overflow-hidden" data-testid="sim-escenarios-tabla">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 bg-muted/40">
                  <th className="text-left px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Momento</th>
                  <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tasa (CUP/USD)</th>
                  <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Costo (CUP)</th>
                  <th className="text-right px-4 py-2 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Variación del costo</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border/40">
                  <td className="px-4 py-2.5 font-bold text-foreground">Tasa inicial <span className="font-mono text-[11px] text-muted-foreground">({startDate})</span></td>
                  <td className="px-4 py-2.5 text-right font-mono">{fmt(startRate)}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{fmt(costAtStart)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">—</td>
                </tr>
                <tr className="border-b border-border/40">
                  <td className="px-4 py-2.5 font-bold text-foreground">Actual (sistema) <span className="font-mono text-[11px] text-muted-foreground">({rateSource === 'informal' ? 'Diviza' : 'BCC'})</span></td>
                  <td className="px-4 py-2.5 text-right font-mono">{currentRate != null ? fmt(currentRate) : '—'}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{costNow != null ? fmt(costNow) : '—'}</td>
                  <td className={cn('px-4 py-2.5 text-right font-mono font-bold', changeToNowPct == null ? 'text-muted-foreground' : changeToNowPct >= 0 ? 'text-destructive' : 'text-success')}>
                    {changeToNowPct != null ? `${changeToNowPct >= 0 ? '+' : ''}${changeToNowPct.toFixed(1)}%` : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-bold text-foreground">
                    Proyección +{horizon} días
                    {projRate != null && <span className="ml-1.5 text-[10px] font-black uppercase tracking-widest text-warning">(estimación)</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono">
                    {projRate != null ? fmt(projRate) : <span className="text-muted-foreground text-xs">sin proyección confiable</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono">{costIn7d != null ? fmt(costIn7d) : '—'}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                    {changeTo7d != null ? `${changeTo7d >= 0 ? '+' : ''}${fmt(changeTo7d)} CUP` : '—'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-border/60 bg-muted/20 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-[11px] text-muted-foreground leading-relaxed" data-testid="sim-escenarios-modelo">
              <strong>Calidad del ajuste:</strong>{' '}
              {forecast.reliable
                ? `R²=${forecast.r2.toFixed(2)} (confianza ${forecast.confidence}) · ventana ${forecast.windowLabel} · ${forecast.note}`
                : `${forecast.note} Ventana: ${forecast.windowLabel}.`}
              {' '}Un R² alto mide el ajuste al pasado, <strong>no garantiza</strong> el futuro: es un escenario estadístico para dimensionar riesgo, no una promesa.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export default SimulatorTab;
