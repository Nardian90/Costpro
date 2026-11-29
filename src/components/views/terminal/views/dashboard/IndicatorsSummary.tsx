'use client';

/**
 * MISIÓN REDISEÑO EJECUTIVO 2026-11-23 · §3 — «Resumen de Indicadores»
 * ADNEGOCIO-DASH (2026-11-29 · §1) — REORGANIZACIÓN: el Resumen de Indicadores
 * conserva ÚNICAMENTE los tres indicadores operativos (Transacciones · Ticket
 * promedio · Unidades vendidas), distribuidos en TRES columnas equilibradas en
 * escritorio y apiladas sin comprimir en móvil.
 *
 *   · La tarjeta héroe de ventas netas se RETIRA de esta sección (misión
 *     2026-11-29 §1: «mantener únicamente los tres indicadores operativos»).
 *     Sus datos siguen viviendo en el MISMO RPC y en el Ranking Comercial —
 *     sin cambiar cálculos ni fuentes (§1/§6 de la misión).
 *   · La tarjeta del dólar informal (mercado cambiario) se REUBICA a la
 *     columna derecha de «Acciones recientes» (misión §2) — InformalUsdRateCard
 *     ya no vive aquí; se renderiza desde DashboardView.
 *
 * REGLAS CONSERVADAS tal cual (2026-11-23):
 *  · Transacciones y Ticket promedio comparan contra el MISMO TRAMO del mes
 *    anterior (valor anterior visible + variación absoluta y % con dirección).
 *    Sin base de comparación (anterior ≤ 0) NO se calcula porcentaje ni se
 *    divide entre cero.
 *  · Unidades vendidas: el RPC no expone unidades del período anterior →
 *    sin variación inventada.
 *
 * FUENTE ÚNICA (sin cambios): RPC get_sales_dashboard_analytics en DOS llamadas
 * (mes en curso acumulado + mismo tramo del mes anterior,
 * previousMonthEquivalentWindow, La Habana DST-safe) vía useProductComparison —
 * el MISMO hook y queryKey que consume el Ranking Comercial y la vista
 * «Comparar productos»: una sola consulta por superficie.
 */
import React from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus, RefreshCw } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { useAuthStore } from '@/store';
import { useProductComparison } from '@/hooks/api/useProductComparison';
import { percentChange, previousMonthEquivalentWindow, toDateInputValue } from '@/lib/sales-dashboard/periods';

/** Variación absoluta con signo, redondeada al centavo. */
function absDiff(current: number, previous: number): number {
  return Math.round((current - previous) * 100) / 100;
}

type Tone = 'positive' | 'negative' | 'neutral';

const TONE_BADGE: Record<Tone, string> = {
  positive: 'bg-success/10 text-success',
  negative: 'bg-destructive/10 text-destructive',
  neutral: 'bg-muted text-muted-foreground',
};

const TONE_TEXT: Record<Tone, string> = {
  positive: 'text-success',
  negative: 'text-destructive',
  neutral: 'text-muted-foreground',
};

/**
 * Badge compacto de variación % con dirección (null = sin base).
 * `unit`: 'CUP' (importe, con centavos) | 'ops' (conteo, entero sin unidad).
 * El VALOR de la diferencia no cambia — solo su presentación legible.
 */
function VariationBadge({ pct, diff, unit = 'CUP' }: { pct: number | null; diff: number; unit?: 'CUP' | 'ops' }) {
  const tone: Tone = pct === null ? 'neutral' : pct > 0 ? 'positive' : pct < 0 ? 'negative' : 'neutral';
  const Icon = pct === null ? Minus : pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : Minus;
  const diffLabel =
    unit === 'ops'
      ? `${diff > 0 ? '+' : ''}${Math.round(diff).toLocaleString('es-CU')}`
      : `${diff > 0 ? '+' : ''}${formatCurrency(diff)} CUP`;
  return (
    <span className="flex items-center gap-2">
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black tabular-nums',
          TONE_BADGE[tone],
        )}
        data-testid="kpi-variation-badge"
      >
        <Icon className="w-3 h-3" />
        {pct !== null ? `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%` : 'Sin base'}
      </span>
      <span className={cn('text-[11px] font-black tabular-nums', TONE_TEXT[tone])} data-testid="kpi-variation-diff">
        {diffLabel}
      </span>
    </span>
  );
}

/** Tarjeta compacta de indicador operativo (transacciones/ticket/unidades). */
function KpiCard({
  label,
  value,
  sub,
  pct,
  diff,
  unit,
  testId,
}: {
  label: string;
  value: string;
  sub?: string;
  pct: number | null;
  diff: number;
  unit?: 'CUP' | 'ops';
  testId: string;
}) {
  return (
    <div
      className="rounded-xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md"
      data-testid={testId}
    >
      <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">{sub}</p>}
      <div className="mt-2.5">
        <VariationBadge pct={pct} diff={diff} unit={unit} />
      </div>
    </div>
  );
}

function LoadingState() {
  return (
    // PERF-ADN-MOBILE-001: alturas calibradas por medición (360×800 / ≥sm) —
    // la tarjeta cargada mide ~150px apilada en móvil / ~130px en 3 columnas:
    // el esqueleto anterior (h-28 = 112px) dejaba +118px de salto CLS al
    // resolverse la consulta.
    <div className="space-y-2.5" aria-busy="true" data-testid="indicators-summary-loading">
      <div className="h-4 w-44 rounded bg-muted/20 animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
        <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
        <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
      </div>
    </div>
  );
}

export function IndicatorsSummary() {
  const { user } = useAuthStore();
  const q = useProductComparison(user?.activeStoreId ?? null);

  if (q.isLoading) return <LoadingState />;

  if (q.isError || !q.data) {
    return (
      <div
        className="flex items-start justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4"
        data-testid="indicators-summary-error"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed text-foreground">
            No se pudo consultar las ventas del período.
            {q.error instanceof Error ? ` ${q.error.message}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => q.refetch()}
          className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-border text-[11px] font-black uppercase tracking-widest text-muted-foreground hover:bg-muted transition-colors min-h-[36px]"
          data-testid="indicators-summary-retry"
        >
          <RefreshCw className="w-3 h-3" /> Reintentar
        </button>
      </div>
    );
  }

  const { actual, ventana, updatedAt } = q.data;
  const kpi = actual.kpi;
  const prev = kpi.prev;
  const ventanaAnterior = previousMonthEquivalentWindow(ventana);

  const varOps = prev.ops > 0 ? percentChange(kpi.ops, prev.ops) : null;
  const difOps = absDiff(kpi.ops, prev.ops);

  const varTicket = prev.avg_ticket_cup > 0 ? percentChange(kpi.avg_ticket_cup, prev.avg_ticket_cup) : null;
  const difTicket = absDiff(kpi.avg_ticket_cup, prev.avg_ticket_cup);

  return (
    <div className="min-w-0 space-y-3" data-testid="indicators-summary">
      {/* Encabezado de sección + contexto de períodos (misma información que
          mostraba la tarjeta héroe — conservada por misión §1 «períodos»). */}
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1">
        <div className="flex items-center gap-2">
          <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
            Resumen de Indicadores
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[10px] text-muted-foreground">
          <span data-testid="kpi-periods" className="tabular-nums">
            Mes en curso: {toDateInputValue(ventana.from)} — {toDateInputValue(ventana.to)}
            {' · vs '}
            {toDateInputValue(ventanaAnterior.from)} — {toDateInputValue(ventanaAnterior.to)}
          </span>
          {updatedAt && (
            <span className="tabular-nums" data-testid="kpi-updated">
              Actualizado: {toDateInputValue(new Date(updatedAt))} · {new Date(updatedAt).toLocaleTimeString('es-CU', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
      </header>

      {/* Misión 2026-11-29 §1 — tres indicadores operativos en TRES columnas
          equilibradas (escritorio); apiladas a ancho completo en móvil (§5). */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard
          label="Transacciones"
          value={kpi.ops.toLocaleString('es-CU')}
          sub={`antes: ${prev.ops.toLocaleString('es-CU')}`}
          pct={varOps}
          diff={difOps}
          unit="ops"
          testId="kpi-ops"
        />
        <KpiCard
          label="Ticket promedio"
          value={formatCurrency(kpi.avg_ticket_cup)}
          sub={`antes: ${formatCurrency(prev.avg_ticket_cup)}`}
          pct={varTicket}
          diff={difTicket}
          unit="CUP"
          testId="kpi-avg-ticket"
        />
        <div
          className="rounded-xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md"
          data-testid="kpi-units"
        >
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Unidades vendidas</p>
          <p className="mt-1.5 text-2xl font-black tabular-nums tracking-tight text-foreground">
            {kpi.units_sold.toLocaleString('es-CU')}
          </p>
          <p className="mt-2.5 text-[10px] leading-relaxed text-muted-foreground">
            El histórico del período anterior no expone unidades: sin variación inventada.
          </p>
        </div>
      </div>
    </div>
  );
}
