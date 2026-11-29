'use client';

import React, { lazy, useMemo } from 'react';
import dynamic from 'next/dynamic';
import {
  Calendar as CalendarIcon,
  LayoutDashboard,
  Settings2,
  TrendingUp,
  ShoppingCart,
  Banknote,
  ArrowUpRight,
  BadgeDollarSign,
} from 'lucide-react';
import { formatCurrency, formatDate, cn } from '@/lib/utils';
import { useUIStore, useAuthStore } from '@/store';
import { isAdminLevel } from '@/lib/roles';
import { useProducts } from '@/hooks/api/useProducts';
import { useStores } from '@/hooks/api/useStores';
import { StateRenderer } from '@/components/ui/StateRenderer';
import type { Product } from '@/types';
import { useDashboardView } from './useDashboardView';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import PageHeader from '@/components/ui/PageHeader';
import { useTranslations, useLocale } from 'next-intl';
import { format } from 'date-fns';
import { es as esLocale, enUS as enLocale } from 'date-fns/locale';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { NoStorePrompt } from '@/components/ui/NoStoreGuard';
import { withChunkRetry } from '@/components/ui/ChunkErrorBoundary';
// MISIÓN REDISEÑO EJECUTIVO 2026-11-23 (§3/§4/§5): el velocímetro semicircular
// se RETIRA del Resumen de Indicadores (la misión exige eliminarlo, no
// retocarlo) y se sustituye por una composición ejecutiva de indicadores
// (IndicatorsSummary) + el Ranking Comercial (CommercialRanking) con el botón
// «Comparar productos» integrado en su encabezado. Las mini-stats
// Ventas/Costos/Utilidad se retiran también: la venta vive en la tarjeta
// principal (sin repetición) y costo/utilidad llegan N/D del RPC — el
// resultado financiero vive en Estados Financieros → Estado de rendimiento.
// CajaStatusStrip sigue retirado del Inicio: sus bloques están centralizados
// en Estados Financieros → Conciliación (misión ADNEGOCIO-UI anterior).
import { IndicatorsSummary } from './IndicatorsSummary';
import { CommercialRanking } from './CommercialRanking';
// ADNEGOCIO-DASH (2026-11-29 · §2): el mercado cambiario (dólar informal) se
// reubica a la columna derecha de «Acciones recientes» — misma instancia y
// fuente de datos (sin segunda consulta). La vista completa (store-dashboard
// sin aside) lo presenta como sección propia de ancho acotado.
import { InformalUsdRateCard } from './InformalUsdRateCard';

// Lazy load heavy dashboard components to improve TBT and LCP
// REMEDIACIÓN (fix/dashboard-contextual-kpi-actions): el Inicio usa el KPI
// contextual "Rendimiento" (configurable, honesto con 0/N/D). El anillo
// concéntrico anterior (ConcentricDashboardRing) sigue vivo en el dashboard
// consolidado (StoreDashboardView) — fuera del alcance de esta remediación.
// REMEDIACIÓN KPI temporal (fix/dashboard-kpi-periods-semantics): el anillo
// recibe el ANCLA del selector Día/Mes/Año + fecha — el % reacciona al
// selector (FASE 4-8). ExecutiveKpiCards se RETIRA de esta vista: duplicaba
// Ventas/Costos/Utilidad (ya visibles en las mini-stats del anillo, con N/D
// honesto), mostraba $0 cuando el costo es N/D (contradicción contable) y
// sus sparklines eran paths decorativos hardcodeados (datos inventados).
// Los datos ÚNICOS de actividad (transacciones, ticket, efectivo,
// transferencia) se conservan en el bloque renombrado "Resumen de actividad".
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════════
// MISIÓN CENTRO DE INTELIGENCIA (2026-11-23):
//
// "Dashboard" (ViewType 'store-dashboard', ahora en Inicio → ANÁLISIS —
// primera hoja de la sección) monta el CENTRO DE INTELIGENCIA EMPRESARIAL:
// BiDashboardView, con navegación interna por módulos (Resumen ejecutivo —
// rediseño profundo del dashboard ENERVIDA-VITALLCONS con comparación de
// períodos, señales y observaciones; y Análisis de ventas — el ex-tab
// Dashboard del Historial de Ventas).
//
//   Acceso 1: menú Inicio → Análisis → Dashboard → tienda ACTIVA
//             (fuente de verdad certificada: user.activeStoreId =
//             profiles.active_store_id — cero hardcode, sin stores[0]).
//   Acceso 2 (histórico): deep-links /?view=store-dashboard y la acción
//             «Ver dashboard de la tienda» de Acciones recomendadas — misma
//             vista, mismas props.
//
// El nombre de la tienda activa se resuelve con useStores — la MISMA fuente
// que el selector de tienda del header (TerminalShell). Sin tienda activa
// (o tienda revocada) → NoStorePrompt (estado honesto certificado).
//
// El modo embedded (widget del Inicio) NO cambia: sigue DashboardViewImpl
// (Resumen de Indicadores + Ranking Comercial + Resumen de actividad).
// ══════════════════════════════════════════════════════════════════════════
const LazyBiDashboardView = withChunkRetry(
  lazy(() => import('../bi/BiDashboardView')),
  'BiDashboardView'
);

/** Skeleton honesto mientras se resuelve la tienda activa / carga el chunk. */
function StoreDashboardGateSkeleton() {
  return (
    <div className="space-y-4 max-w-5xl mx-auto" aria-busy="true" aria-label="Cargando dashboard">
      <div className="h-24 rounded-2xl bg-muted/20 animate-pulse" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 rounded-xl bg-muted/20 animate-pulse" />
        ))}
      </div>
    </div>
  );
}

/**
 * StoreDashboardGate — resuelve la tienda activa y monta el Centro de
 * Inteligencia. FASE 3 (fuente de verdad): storeId SIEMPRE =
 * user.activeStoreId; el nombre sale del listado useStores (misma query que
 * el selector del header). Si el listado aún carga → skeleton; si no hay
 * tienda activa o ya no es accesible (membresía revocada) → NoStorePrompt.
 */
function StoreDashboardGate() {
  const { user } = useAuthStore();

  // isEncargado: misma expresión certificada de TerminalShell (FIX HIGH-004).
  const isEncargado =
    user?.role === 'encargado' ||
    user?.role === 'manager' ||
    user?.memberships?.some((m) => m.role === 'encargado') ||
    false;

  const { data: stores = [], isLoading: isLoadingStores } = useStores(
    user?.id || '',
    isAdminLevel(user?.role),
    isEncargado
  );

  const activeStore = useMemo(
    () => stores.find((s) => s.id === user?.activeStoreId),
    [stores, user?.activeStoreId]
  );

  if (!activeStore) {
    if (isLoadingStores) return <StoreDashboardGateSkeleton />;
    // Sin tienda activa, o activa pero no accesible/revocada → prompt honesto.
    return <NoStorePrompt />;
  }

  return <LazyBiDashboardView storeId={activeStore.id} storeName={activeStore.name} />;
}

// CAMBIO 1 (HOME/SALES/PERFORMANCE DEFAULTS): prop `embedded` — cuando TRUE,
// el dashboard se renderiza como sección del Inicio (AICommandCenterView):
// el PageHeader pasa a h2 (una sola h1 por página — el shell ya pinta "Inicio")
// y el ancho máximo se amplía al contenedor padre.
//
// DASHBOARD V3 (feat/dashboard-v3-audit-ux) — FASE 4/6: prop `aside` opcional.
// AICommandCenterView pasa <RecentActivityPanel /> ("Acciones recientes") para
// que quede AL LADO del gráfico circular (Resumen de Indicadores) en desktop,
// y debajo de él en mobile — única representación canónica, la instancia al
// final del Inicio se retira. "Alertas Críticas" sale de este componente y
// pasa al final del Inicio (después de Darian) — ver AICommandCenterView.
//
// REMEDIACIÓN (fix/dashboard-active-store): "Dashboard" responde a la pregunta
// "¿cómo está MI tienda activa?" — para TODOS los roles. Se elimina la rama
// admin/manager → MultiStoreDashboardView (el tablero consolidado multi-tienda
// ya NO se presenta como "Dashboard": vive como tab "KPIs" del hub "Gestión de
// Tiendas", ViewType 'management-hub'). La fuente de verdad de la tienda activa
// es la certificada: useAuthStore().user.activeStoreId (profiles.active_store_id).
// Cero hardcode: sin stores[0], sin tienda fija, sin segunda fuente de verdad.
//
// REMEDIACIÓN V2 (fix/dashboard-consolidated-tabs): modo standalone (la entrada
// "Dashboard" del menú) → vista consolidada por tabs de la tienda activa
// (StoreDashboardGate). Modo embedded (sección del Inicio) → resumen compacto
// DashboardViewImpl (Panel de Control como widget, no como destino).
// REMEDIACIÓN V3 (fix/dashboard-tab-panel-control): la vista consolidada abre
// por defecto en el tab "Panel" (anillo concéntrico del antiguo Panel de
// Control) — el widget embebido del Inicio NO cambia.
export default function DashboardView({ embedded = false, aside = undefined }: { embedded?: boolean; aside?: React.ReactNode } = {}) {
  if (embedded) return <DashboardViewImpl embedded aside={aside} />;
  return <StoreDashboardGate />;
}

/**
 * DashboardLoadingSkeleton — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001).
 *
 * CLS 0.29–0.54 medido en TODA la plataforma autenticada (objetivo ≤ 0.1):
 * el gate de datos del Inicio (StateRenderer por defecto → ViewLoadingSplash
 * de ~200px) era reemplazado por el contenido real de ~700–1000px, desplazando
 * todo lo inferior (chat de Darian incluido). Este esqueleto replica la
 * COMPOSICIÓN REAL sección por sección —mismos grids, alturas y espaciados
 * que el contenido cargado— para que la transición carga→contenido no
 * desplace el flujo del documento.
 *
 * Idioma visual: mismo patrón que los esqueletos internos de IndicatorsSummary
 * (h-4 + grid 1/sm:3 × h-28), CommercialRanking (tarjeta p-4 + h-10 +
 * 4×h-11) e InformalUsdRateCard (tarjeta con strip + p-4). Solo presentación:
 * no toca consultas ni lógica de datos.
 */
function DashboardLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Cargando panel de control">
      {/* Resumen de Indicadores — espejo del esqueleto interno de IndicatorsSummary */}
      <section className="space-y-2.5" aria-hidden="true">
        <div className="h-4 w-44 rounded bg-muted/20 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="h-28 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-28 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-28 rounded-xl bg-muted/20 animate-pulse" />
        </div>
      </section>

      {/* Acciones recientes (2/3) + Mercado cambiario (1/3) — mismo grid del aside */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start" aria-hidden="true">
        <div className="lg:col-span-2">
          <div className="h-4 w-36 rounded bg-muted/20 animate-pulse mb-3" />
          <div className="space-y-2">
            <div className="h-12 rounded-xl bg-muted/20 animate-pulse" />
            <div className="h-12 rounded-xl bg-muted/20 animate-pulse" />
            <div className="h-12 rounded-xl bg-muted/20 animate-pulse" />
          </div>
        </div>
        <div>
          <div className="h-4 w-32 rounded bg-muted/20 animate-pulse mb-3" />
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="h-1 w-full bg-gradient-to-r from-primary/50 via-primary/20 to-transparent" />
            <div className="flex items-center gap-3 p-4">
              <div className="h-10 w-10 rounded-xl bg-muted/40 animate-pulse" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3 w-28 rounded bg-muted/40 animate-pulse" />
                <div className="h-7 w-44 rounded bg-muted/40 animate-pulse" />
              </div>
              <div className="h-6 w-24 rounded-full bg-muted/40 animate-pulse" />
            </div>
          </div>
        </div>
      </section>

      {/* Ranking Comercial — espejo del esqueleto interno de CommercialRanking */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3" aria-hidden="true">
        <div className="h-10 rounded-lg bg-muted/20 animate-pulse" />
        <div className="space-y-2">
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
        </div>
      </section>

      {/* Resumen de actividad — mismo grid 2/4 de los SummaryPill */}
      <section className="space-y-4" aria-hidden="true">
        <div className="h-4 w-36 rounded bg-muted/20 animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
        </div>
      </section>
    </div>
  );
}

/**
 * DashboardViewImpl — implementación single-store del Dashboard (tienda activa).
 * REMEDIACIÓN (fix/dashboard-active-store): es la ÚNICA implementación — antes
 * era la rama no-admin (clerk, encargado, usuario, warehouse, costo); ahora
 * también la usan admin/manager. Todos los hooks se llaman incondicionalmente
 * (Rules of Hooks OK) y los datos responden a user.activeStoreId.
 */
function DashboardViewImpl({ embedded = false, aside = undefined }: { embedded?: boolean; aside?: React.ReactNode } = {}) {
  const t = useTranslations('dashboard.singleStore');
  const locale = useLocale();
  const dateFnsLocale = locale === 'en' ? enLocale : esLocale;

  const {
    summary,
    kpis,
    isLoading,
    dashboardError,
    refetchDashboard,
    timeRange,
    setTimeRange,
    selectedDate,
    setSelectedDate
  } = useDashboardView();
  const { setCurrentView } = useUIStore();

  return (
    <div className={embedded ? 'space-y-6 w-full' : 'space-y-6 max-w-5xl mx-auto'}>
      {/* F2: PageHeader — jerarquía estándar (título único, descripción, acciones).
          Sustituye el h2 ad-hoc text-3xl + subtítulo uppercase tracking-widest.
          CAMBIO 1: embebido en Inicio el título es h2 (GATE 16 — una sola h1). */}
      <PageHeader
        headingLevel={embedded ? 'h2' : 'h1'}
        title={t('title')}
        description={t('subtitle')}
        icon={LayoutDashboard}
        secondaryActions={
          <>
            <ToggleGroup
              type="single"
              value={timeRange}
              onValueChange={(v) => { if (v) setTimeRange(v as 'day' | 'month' | 'year') }}
              className="bg-muted rounded-xl p-1 w-full sm:w-auto"
            >
              <ToggleGroupItem value="day" className="flex-1 sm:flex-none text-sm font-medium px-4 py-3 min-h-[44px] rounded-lg data-[state=on]:bg-primary data-[state=on]:text-primary-foreground transition-all">
                {t('day')}
              </ToggleGroupItem>
              <ToggleGroupItem value="month" className="flex-1 sm:flex-none text-sm font-medium px-4 py-3 min-h-[44px] rounded-lg data-[state=on]:bg-primary data-[state=on]:text-primary-foreground transition-all">
                {t('month')}
              </ToggleGroupItem>
              <ToggleGroupItem value="year" className="flex-1 sm:flex-none text-sm font-medium px-4 py-3 min-h-[44px] rounded-lg data-[state=on]:bg-primary data-[state=on]:text-primary-foreground transition-all">
                {t('year')}
              </ToggleGroupItem>
            </ToggleGroup>

            <Popover>
              <PopoverTrigger asChild>
                <button type="button" aria-label={t('selectDate')} className="flex items-center gap-2 min-h-[44px] py-2.5 px-4 rounded-xl border border-border/50 bg-card text-xs font-medium text-muted-foreground min-w-[140px] justify-center hover:bg-muted/50 hover:text-foreground transition-colors w-full sm:w-auto">
                  <CalendarIcon className="w-3.5 h-3.5" />
                  {timeRange === 'day'
                    ? formatDate(selectedDate)
                    : (timeRange === 'month'
                        ? format(selectedDate, 'MMMM yyyy', { locale: dateFnsLocale })
                        : format(selectedDate, 'yyyy'))}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 border-border/50 bg-card shadow-sm rounded-2xl" align="end">
                <Calendar
                  mode="single"
                  selected={selectedDate}
                  onSelect={(date) => date && setSelectedDate(date)}
                  initialFocus
                  locale={dateFnsLocale}
                  className="rounded-2xl"
                />
              </PopoverContent>
            </Popover>
          </>
        }
      />

      <StateRenderer
        isLoading={isLoading}
        error={dashboardError}
        onRetry={dashboardError ? refetchDashboard : undefined}
        data={summary && kpis ? [{ kpis, summary }] : []}
        /* PERF-ADN-MOBILE-001: esqueleto con la composición real en lugar del
           splash por defecto (~200px) — elimina el desplazamiento CLS del
           contenido inferior (chat de Darian). Ver DashboardLoadingSkeleton. */
        loadingComponent={<DashboardLoadingSkeleton />}
      >
        {(data) => {
          // MISIÓN REDISEÑO EJECUTIVO: los KPIs financieros del selector
          // (gross_sales/cost_of_goods/profit) ya no se pintan aquí — la
          // composición ejecutiva (§3) consume el RPC canónico de ventas.
          // `kpis` permanece como condición del gate de StateRenderer.
          const { summary } = data[0];
          const transactions = summary?.transaction_count || 0;
          const avgTicket = summary?.average_ticket || 0;
          const totalCash = summary?.total_cash || 0;
          const totalTransfer = summary?.total_transfer || 0;

          return (
            // PERF-ADN-MOBILE-001: marcador data-gated del Inicio — aparece
            // cuando el contenido real (KPIs cargados) es visible, no antes.
            <div className="flex flex-col gap-8" data-perf-marker="dashboard-ready">
              {/* ADNEGOCIO-DASH (2026-11-29 · §1) — Resumen de Indicadores:
                  únicamente los TRES indicadores operativos (Transacciones,
                  Ticket promedio, Unidades vendidas) en tres columnas
                  equilibradas (encabezado y contexto de períodos dentro del
                  componente). La tarjeta héroe de ventas netas se retira de
                  esta sección; el mercado cambiario vive ahora junto a las
                  acciones recientes (§2). Cálculos y fuentes intactos. */}
              <section aria-label="Resumen de indicadores operativos">
                <IndicatorsSummary />
              </section>

              {/* ADNEGOCIO-DASH (2026-11-29 · §2/§3) — «Acciones recientes» a
                  la izquierda (2/3, más espacio para la actividad) y
                  «Mercado cambiario» a la derecha (1/3). Grid con
                  items-start: sin alturas rígidas — ninguna columna genera
                  huecos cuando hay pocas acciones. En móvil se apila
                  verticalmente (§5). Encabezados de ambas columnas alineados
                  (mismo patrón tipográfico). */}
              {aside ? (
                <section
                  aria-label="Acciones recientes y mercado cambiario"
                  className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start"
                >
                  <div className="min-w-0 lg:col-span-2">{aside}</div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-3">
                      <BadgeDollarSign className="w-3.5 h-3.5 text-muted-foreground/50" aria-hidden="true" />
                      <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50">
                        Mercado cambiario
                      </h3>
                    </div>
                    <InformalUsdRateCard />
                  </div>
                </section>
              ) : (
                /* Vista completa sin aside (store-dashboard): la tarjeta
                   cambiaria como sección propia de ancho acotado — no se
                   estira a todo el ancho. */
                <section aria-label="Mercado cambiario" className="w-full max-w-md space-y-3">
                  <div className="flex items-center gap-2">
                    <BadgeDollarSign className="w-3.5 h-3.5 text-muted-foreground/50" aria-hidden="true" />
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50">
                      Mercado cambiario
                    </h3>
                  </div>
                  <InformalUsdRateCard />
                </section>
              )}

              {/* §4/§5 — Ranking Comercial: mes en curso vs mismo tramo del
                  mes anterior, con el acceso «Comparar productos» integrado
                  en el encabezado de la sección (una sola ubicación, con
                  relación visual clara con el análisis comercial). */}
              <CommercialRanking />

              {/* REMEDIACIÓN KPI temporal (FASE 15-18) — "Resumen de
                  actividad": la información ÚNICA del selector Día/Mes/Año
                  (transacciones, ticket promedio, efectivo, transferencia).
                  Los KPIs financieros del período equivalente viven SOLO en
                  el Resumen de Indicadores (§3) — sin duplicación. */}
              <section className="space-y-4">
                <div className="flex justify-between items-end px-1">
                  <h2 className="text-sm font-semibold tracking-wider uppercase text-muted-foreground">{t('activitySummary')}</h2>
                </div>

                {/* PM-001: SalesSummary detail cards — previously computed but never shown */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <SummaryPill
                    icon={<ShoppingCart className="w-3.5 h-3.5" />}
                    label={t('transactions')}
                    value={transactions.toString()}
                  />
                  <SummaryPill
                    icon={<TrendingUp className="w-3.5 h-3.5" />}
                    label={t('averageTicket')}
                    value={formatCurrency(avgTicket)}
                  />
                  <SummaryPill
                    icon={<Banknote className="w-3.5 h-3.5" />}
                    label={t('cash')}
                    value={formatCurrency(totalCash)}
                  />
                  <SummaryPill
                    icon={<ArrowUpRight className="w-3.5 h-3.5" />}
                    label={t('transfer')}
                    value={formatCurrency(totalTransfer)}
                  />
                </div>
              </section>

              {/* MISIÓN REDISEÑO EJECUTIVO (§3/§5): el strip de caja sigue
                  retirado del Inicio (centralizado en Conciliación) y el
                  botón «Comparar productos» vive en el encabezado del Ranking
                  Comercial — ya no cuelga del indicador de ventas. */}

              {/* Action Buttons — removed dead "Reporte" button, kept "Ajustes" */}
              <div className="flex justify-end">
                <button type="button"
                  onClick={() => setCurrentView('settings')}
                  className="flex items-center justify-center gap-3 py-3 px-4 rounded-2xl border border-border/50 bg-card shadow-sm hover:bg-muted/50 active:scale-[0.98] transition-all"
                >
                  <Settings2 className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{t('settings')}</span>
                </button>
              </div>

              {/* DASHBOARD V3 (FASE 6): "Alertas Críticas" ya NO vive aquí —
                  se movió al FINAL del Inicio (después de Darian), como última
                  sección del Panel de Control. Ver AICommandCenterView. */}
            </div>
          );
        }}
      </StateRenderer>
    </div>
  );
}

/** Small summary pill for SalesSummary detail metrics */
function SummaryPill({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border/50">
      <div className="text-muted-foreground">{icon}</div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-muted-foreground uppercase tracking-wider truncate">{label}</p>
        <p className="text-sm font-bold font-display text-foreground tabular-nums">{value}</p>
      </div>
    </div>
  );
}

/**
 * DashboardAlertsSection — "Alertas Críticas" (stock bajo) del Inicio.
 *
 * DASHBOARD V3 (feat/dashboard-v3-audit-ux — FASE 6): era la última sección
 * INTERNA del widget del dashboard; ahora es la ÚLTIMA sección del Inicio
 * (después de Darian). Es autocontenida: resuelve sus propios datos
 * (useProducts de la tienda activa — misma query key, cache compartida con
 * react-query) y sus acciones de navegación. Lógica de filtrado intacta:
 * solo productos con stock_current <= min_stock; máx 4 tarjetas + botón
 * "Ver todas"; renderiza null mientras carga o si no hay alertas.
 */
export function DashboardAlertsSection() {
  const t = useTranslations('dashboard.singleStore');
  const { user } = useAuthStore();
  const { setCurrentView } = useUIStore();
  const { data: productsData, isLoading: isLoadingProducts } = useProducts(user?.activeStoreId);

  const products: Product[] = productsData || [];
  const criticalProducts = products.filter(p => (p.stock_current ?? 0) <= (p.min_stock ?? 0));

  if (isLoadingProducts || criticalProducts.length === 0) return null;

  return (
    <section className="p-6 rounded-2xl border border-destructive/20 bg-card shadow-sm" aria-label={t('inventoryAlerts')}>
      <h3 className="text-sm font-bold text-destructive uppercase tracking-wider flex items-center gap-2 mb-4">
        {t('criticalAlerts')}
      </h3>
      <div className="space-y-3">
        {criticalProducts.slice(0, 4).map(product => (
          <div key={product.id} className="p-4 rounded-xl bg-destructive/5 border border-destructive/10 hover:bg-destructive/10 transition-colors">
            <div className="flex justify-between items-center">
              <div className="overflow-hidden">
                <div className="font-semibold text-sm text-foreground truncate">{product.name}</div>
                <div className="text-sm font-mono text-muted-foreground uppercase">{product.sku}</div>
              </div>
              <div className="text-destructive font-bold text-sm whitespace-nowrap ml-2 tabular-nums">{product.stock_current} {t('units')}</div>
            </div>
          </div>
        ))}
        {criticalProducts.length > 4 && (
          <button type="button"
            onClick={() => setCurrentView('inventory')}
            className="w-full py-3 min-h-[44px] text-sm font-semibold uppercase text-primary hover:underline mt-2"
          >
            {t('viewAllAlerts')} ({criticalProducts.length})
          </button>
        )}
      </div>
    </section>
  );
}
