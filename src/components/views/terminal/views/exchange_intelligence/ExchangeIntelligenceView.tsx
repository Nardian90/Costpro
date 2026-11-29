'use client';

import { isAdminLevel } from '@/lib/roles';
import React, { useState, useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
import { cn } from '@/lib/utils';
import { UnifiedTabs } from '@/components/views/terminal/views/cost_sheet/UnifiedTabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  BarChart3,
  Bell,
  Activity,
  DollarSign,
  RefreshCw,
  Database,
  CheckCircle2,
  Info,
  Sigma,
  Target,
  Globe,
  Upload,
  Download,
  FileSpreadsheet,
  X,
  ChevronDown,
} from 'lucide-react';
// FIX: Code splitting — HistoryTab usa recharts (1.8MB); se carga con
// lazy solo cuando el usuario abre esa tab.
// CP-FX-UX-REDESIGN-002 (FASE 3): SIMULADOR UNIFICADO — el nuevo
// lazy/SimulatorTab.tsx consolida «Mi Producto» (tab ELIMINADO tras la
// migración funcional completa), el «Simulador de Escenarios» (antes
// inline en este archivo), el «Simulador de inversión» y la tabla de
// variaciones (antes tab «Variaciones», ELIMINADO — su información vive
// ahora como franja compacta de contexto dentro del Simulador).
const HistoryTab = lazy(() => import('./lazy/HistoryTab'));
const SimulatorTab = lazy(() => import('./lazy/SimulatorTab'));
import { supabase } from '@/lib/supabaseClient';
import { toast } from 'sonner';
import { useIntervalWhenVisible } from '@/hooks/ui/use-interval-when-visible';
import { useAuthStore } from '@/store';
import { BaseModal } from '@/components/ui/BaseModal';
// IC-DIVIZA-002 (misión §3): fecha operativa compartida cliente/servidor
// (civil de Cuba, America/Havana) — única regla de vigencia diaria.
import { getOperativeDate, BUSINESS_TIMEZONE, byOperativeDateFirstThenFreshness } from '@/lib/operative-date';
// IC-DIVIZA-003: registro único de fuentes — la informal ACTIVA es Diviza;
// elToque es archivo histórico y jamás alimenta la tasa vigente.
import { isActiveInformalSource } from '@/lib/exchange-sources';
// CP-FX-UX-REDESIGN-002 (FASE 4/6): proyección del Dashboard con el MOTOR
// COMPARTIDO (misma serie+ventana+modelo que Simulador e Histórico →
// mismos resultados) y helpers de calendario civil puro.
import { forecastDatedSeries, type DatedPoint } from '@/lib/exchange-intelligence/forecast';
import { shiftDays } from '@/lib/exchange-intelligence/history-filters';

/**
 * IC-2: Inteligencia Cambiaria — AUDIT-2/3/5: Conectado a datos reales de Supabase.
 *
 * IC-DIVIZA (2026-10-26): fuente informal activa = Diviza (cubadivisas.com);
 * solucionescuba.com está caído (última tasa informal previa: 2026-07-28, se
 * conserva como serie histórica source='elToque').
 *
 * IC-DIVIZA-003 (2026-10-26): elToque RETIRADA de la ruta de datos vigentes
 * (ver src/lib/exchange-sources.ts). La selección del informal vigente, la
 * brecha, los indicadores y los simuladores usan EXCLUSIVAMENTE Diviza. El
 * histórico elToque (2025-12-25 → 2026-07-28) se conserva como archivo
 * verificable y NO se muestra como serie actual ni genera avisos de arrastre
 * de un supuesto servicio que «se restablecerá».
 *
 * SISTEMA VISUAL (rediseño 2026-10-26): una superficie neutra (bg-card +
 * border) para TODAS las tarjetas; UN solo acento (primary) para selección y
 * énfasis; semánticos moderados: success (favorable), destructive (adverso),
 * warning (advertencia/estimación/tasa antigua). Series de gráficos con
 * asignación categórica consistente entre tabs (oficial azul, informal
 * naranja). Sin gradientes arcoíris ni acentos morados.
 *
 * MEJORAS ACCESIBILIDAD (WCAG 2.2 AA):
 * - Tipografía ampliada: ejes 14px, tooltip 14px, leyenda 14px
 * - Grid opacity 0.5 — visible en dark mode
 * - Stroke width 3 — líneas más gruesas
 * - Foco visible con outline de tokens del tema; navegación por teclado
 * - Estados con texto + color (nunca solo color); aria-selected/aria-pressed
 * - Áreas táctiles ≥ 44×44px en controles principales
 */

interface ExchangeRate {
  id: string;
  rate_date: string;
  captured_at: string;
  currency: string;
  source: string;
  segment?: string;
  rate: number;
  variation_daily: number;
  variation_weekly: number;
  variation_monthly: number;
  variation_yearly: number;
  // Método de captura. 'real' = cotización válida y verificable del proveedor
  // que se registra (Diviza para el informal vigente; API BCC para el oficial).
  // 'estimated' = histórico calculado (BCC×1.15) — nunca como 'real'.
  // 'carry_forward' = virtual: último valor real arrastrado (solo lectura API).
  capture_method?: 'real' | 'estimated' | 'carry_forward';
  // Hora en que el PROVEEDOR actualizó la cotización (Diviza). Metadato de
  // presentación — NO criterio de frescura. NULL en BCC/histórico/manual.
  source_updated_at?: string | null;
  // Fecha real de la fila de la que deriva una virtual carry_forward.
  original_rate_date?: string;
}

interface HistoryPoint {
  date: string;
  oficial: number | null;
  informal: number | null;
}

const ALL_TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { id: 'history', label: 'Histórico', icon: TrendingUp },
  // CP-FX-UX-REDESIGN-002 (FASE 3): consolidación de los simuladores.
  // Las tabs «Variaciones» y «Mi Producto» quedan ELIMINADAS del
  // navegador (del render y de los imports — nada del componente se
  // carga aunque se pida):
  //   - «Mi Producto» → SECCIÓN B del Simulador (funcionalidad íntegra:
  //     veredicto, utilidad/margen real, precio recomendado, ajuste
  //     necesario, pérdida mensual, historia 3 momentos, comparativa
  //     informal vs BCC — ahora con recargo/margen bruto explícitos).
  //   - «Variaciones» → franja compacta de mercado + SECCIÓN A
  //     (simulador de inversión) dentro del Simulador.
  //   - «Simulador de Escenarios» → SECCIÓN C del Simulador.
  // El tab independiente «simulator» (antes «Simulador de Escenarios»)
  // pasa a ser el UNICO tab «Simulador».
  { id: 'simulator', label: 'Simulador', icon: Target },
  { id: 'alerts', label: 'Alertas', icon: Bell },
  { id: 'configuracion', label: 'Configuración', icon: RefreshCw },
];

// Fallback si Supabase no tiene datos aún (solo visual, marcado como estimado)
const FALLBACK_OFFICIAL = { USD: 120, EUR: 128, MLC: 120 };

/**
 * Proveedor informal ACTIVO registrado en exchange_rates.source.
 * Diviza = fuente activa (cubadivisas.com, desde 2026-10-26) — la ÚNICA con
 * derecho a la tasa vigente (IC-DIVIZA-003; registro en exchange-sources.ts).
 * elToque = serie histórica congelada (2025-12-25 → 2026-07-28): archivo
 * verificable, excluida EXPRESAMENTE de la selección, la brecha y los
 * indicadores — nunca se presenta como serie actual de un proveedor activo.
 */
const isInformalSource = isActiveInformalSource;

/**
 * REGLA DE SELECCIÓN DEL INFORMAL VIGENTE (IC-DIVIZA-002, misión §5):
 * el registro REAL más reciente por (rate_date DESC, captured_at DESC).
 *
 * Las filas virtuales carry_forward se EXCLUYEN de la selección: son una
 * copia presentacional de un dato viejo que la API crea para continuidad
 * de gráficos. Antes de esta misión, la virtual de elToque (fuente muerta
 * desde 2026-07-28) llevaba captured_at = «ahora» y desplazaba a la
 * captura REAL de Diviza del propio día — la tarjeta mostraba 675 (elToque)
 * en lugar de 840 (Diviza) aunque la fila real existía en la respuesta.
 * La regla es EXACTAMENTE la misma que resuelve /api/exchange-rates
 * (informal_latest): sin divergencia cliente/servidor.
 */
const isRealCaptureRow = (r: ExchangeRate): boolean => r.capture_method !== 'carry_forward';

/**
 * CP-FX-001: OBSERVACIÓN verificada — real y no reconstruida. La selección de
 * la tasa VIGENTE (tarjeta, brecha, indicadores) exige capture_method='real':
 * las reconstrucciones estadísticas históricas ('estimated', importadas para
 * continuidad por CP-FX-001) JAMÁS se presentan como tasa actual del mercado,
 * igual que las virtuales carry_forward. Regla idéntica a informal_latest de
 * /api/exchange-rates (sin divergencia cliente/servidor).
 */
const isObservedCaptureRow = (r: ExchangeRate): boolean =>
  r.capture_method === 'real' || (r.capture_method ?? '') === '';

/**
 * De varias filas informales del MISMO día, devuelve la prioritaria: la
 * REAL con captured_at más reciente (las virtuales solo si no hay reales —
 * continuidad del gráfico, nunca la selección de la tarjeta).
 */
const pickInformalRow = (rows: ExchangeRate[]): ExchangeRate | undefined => {
  const reales = rows.filter(isRealCaptureRow);
  const pool = reales.length > 0 ? reales : rows;
  return [...pool].sort((a, b) => (b.captured_at || '').localeCompare(a.captured_at || ''))[0];
};

// Nota: Los colores del gráfico viven en HistoryTab.tsx con asignación
// categórica consistente entre tabs: BCC azul (#3b82f6) e informal naranja
// (#ea580c) — identidades de serie, no estados semánticos.

export function ExchangeIntelligenceView() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [rates, setRates] = useState<ExchangeRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [lastCaptureInfo, setLastCaptureInfo] = useState<{ count: number; date: string } | null>(null);
  // IC-DIVIZA-002: fecha operativa reportada por el backend (civil de Cuba).
  // Fuente única de verdad para etiquetas de antigüedad — el fallback local
  // (getOperativeDate) aplica solo si la respuesta no la trae.
  const [operativeDateFromServer, setOperativeDateFromServer] = useState<string | null>(null);

  // IC-EXCEL-BULK-UPLOAD: carga masiva por Excel (admin only).
  // El botón solo se muestra si el usuario es admin; el endpoint valida
  // de nuevo el rol (defense in depth).
  const { user } = useAuthStore();
  // CP-ORG-001 ciclo 5: nivel administrativo transversal (admin|superadmin)
  const isAdmin = isAdminLevel(user?.role);
  // FIX (2026-07-23): tab Configuración solo visible para admin
  const TABS = useMemo(() => isAdmin ? ALL_TABS : ALL_TABS.filter(t => t.id !== 'configuracion'), [isAdmin]);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadResult, setUploadResult] = useState<{
    processed: number;
    total_rows: number;
    errors: Array<{ row: number; error: string }>;
  } | null>(null);

  // Fetch real de Supabase
  const fetchRates = useCallback(async (): Promise<ExchangeRate[]> => {
    setLoading(true);
    setError(null);
    try {
      // FIX-CARRY-FORWARD (2026-07-05): usar el API route en vez del cliente
      // Supabase directo. El API route tiene:
      // 1. Carry-forward automático (si hoy no hay tasa, usa la última disponible)
      // 2. Service role key (bypass RLS)
      // 3. Filtro por segmento (default 3 = MIPYMES)
      const { useAuthStore } = await import('@/store');
      const token = useAuthStore.getState().token;
      const res = await fetch('/api/exchange-rates?days=90&segment=3', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const json = await res.json();
      const data = json.rates || [];
      setRates(data);

      // IC-DIVIZA-002 (misión §3): el backend reporta la fecha operativa
      // (civil de Cuba) que gobierna vigencia/carry-forward — la adoptamos
      // como fuente única de verdad para las etiquetas de antigüedad.
      if (typeof json.operative_date === 'string' && json.operative_date) {
        setOperativeDateFromServer(json.operative_date);
      }

      // Detectar última fecha capturada
      if (data.length > 0) {
        const lastDate = data[data.length - 1].rate_date;
        setLastCaptureInfo({ count: data.length, date: lastDate });
      }

      // IC-DIVIZA-003 §2: el aviso «Tasa en arrastre (…) — Usando último
      // valor real disponible hasta que el servicio se restablezca» quedó
      // ELIMINADO. Los arrastres que la API reporta son SOLO de fuentes
      // activas (BCC/Diviza) y su antigüedad ya se comunica de forma precisa
      // en cada tarjeta («Tasa de la fecha operativa no disponible. Usando
      // último valor real del <fecha>») y en Configuración («Último valor
      // conocido»). Ninguna fuente muerta genera arrastres ni promesas de
      // restablecimiento.
      return data as ExchangeRate[];
    } catch (e: any) {
      setError(e.message || 'Error al cargar tasas');
      toast.error('No se pudieron cargar las tasas de cambio', {
        description: 'Verifica la conexión a Supabase.',
        action: { label: 'Reintentar', onClick: fetchRates },
      });
      return [] as ExchangeRate[];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRates();
  }, [fetchRates]);

  // FIX P0#1: Auto-refresh cada 5 minutos, pausa cuando el tab está oculto
  // (evita consumir 3G/batería del adulto mayor cuando cambió a otra app)
  useIntervalWhenVisible(fetchRates, 5 * 60 * 1000);

  // IC-AUDIT: Selector de segmento BCC (default = 3 = MIPYMES)
  const [bccSegment, setBccSegment] = useState('3');
  const segmentLabels: Record<string, string> = {
    '1': 'Segmento 1 — Estatal',
    '2': 'Segmento 2 — CADECA',
    '3': 'Segmento 3 — MIPYMES (default)',
  };
  // Etiquetas cortas para badges y tarjetas (no incluyen "Segmento X —")
  const segmentShortLabels: Record<string, string> = {
    '1': 'Estatal',
    '2': 'CADECA',
    '3': 'MIPYMES',
  };
  const segmentDescriptions: Record<string, string> = {
    '1': 'Empresas estatales y entidades del gobierno central. Tasa preferencial más baja.',
    '2': 'Casas de cambio (CADECA). Tasa para operaciones cambiarias del público en oficinas estatales.',
    '3': 'Micro, pequeñas y medianas empresas privadas. Tasa aplicable a importaciones y operaciones comerciales del sector no estatal.',
  };

  // Calcular KPIs desde datos reales — filtrar por segmento + currency + source
  // FIX-F10: Antes usábamos .slice(-6) que es frágil: si entre los últimos 6
  // registros había 7+ de EUR, el USD no se encontraba y caía al fallback 120/650.
  // FIX-BUG-TASA-HOY: Antes usábamos rates.find() que devuelve el PRIMER match
  // (el más antiguo, porque rates se carga con ascending=true). Ahora filtramos
  // y tomamos el ÚLTIMO match (el más reciente = tasa de hoy).
  // FIX-BADGE-REAL: Ordenar por fecha DESC + captured_at DESC antes de tomar
  // el primero, para garantizar que obtenemos el registro más reciente de hoy
  // (no el de ayer que podría ser 'estimated').
  //
  // IC-DIVIZA-002 (misión §3): la vigencia diaria se evalúa contra la FECHA
  // OPERATIVA (civil de Cuba, America/Havana) — la MISMA que usa el backend
  // (respuesta.operative_date cuando llega; cálculo local idéntico como
  // fallback). Antes se comparaba contra la fecha UTC (toISOString) y entre
  // las 20:00–01:00 de Cuba la tarjeta etiquetaba como «antigua» una tasa
  // vigente (o como vigente una antigua).
  const todayStr = operativeDateFromServer ?? getOperativeDate();
  // Comparador de frescura con prioridad de fecha operativa (misión §5):
  // la fila de HOY (Cuba) gana siempre a una futura legado (bug UTC) o
  // antigua; a igualdad de fecha, gana la captura más reciente.
  const byVigente = byOperativeDateFirstThenFreshness(todayStr);

  const usdOfficialRates = rates
    .filter(r => r.source === 'BCC' && r.segment === bccSegment && r.currency === 'USD')
    .sort(byVigente);
  // IC-DIVIZA-002 §5 + IC-DIVIZA-003 §1: informal vigente = el registro REAL
  // más fresco de la fuente ACTIVA (Diviza — isInformalSource es
  // isActiveInformalSource), PRIORIZANDO la fecha operativa (byVigente). Las
  // filas VIRTUALES carry_forward quedan EXCLUIDAS de la selección
  // (isRealCaptureRow) y las de elToque NO EXISTEN en `rates` (la API ya no
  // las devuelve en la consulta por defecto) — y aunque llegaran, el filtro
  // activo las excluye EXPRESAMENTE: una fuente muerta jamás alimenta la
  // tarjeta. Las filas FUTURAS legado del bug UTC tampoco ganan a la fila de
  // la fecha operativa. Misma regla que la API (informal_latest) y el RPC
  // contable.
  const usdInformalRates = rates
    .filter(r => isInformalSource(r.source) && r.currency === 'USD' && isObservedCaptureRow(r))
    .sort(byVigente);
  // El primero del array ordenado DESC es el más reciente (hoy).
  // Sin registro informal NO se inventa valor: null → estado "sin dato fiable".
  const usdOfficial = usdOfficialRates[0]?.rate ?? FALLBACK_OFFICIAL.USD;
  const usdInformal = usdInformalRates[0]?.rate ?? null;
  // IC-DIVIZA: método de captura + proveedor real del último registro informal
  // para el badge honesto ("Real · Diviza" / "Estimada"). Con la selección
  // activa-only el proveedor solo puede ser Diviza (o null → sin dato).
  // NULL/ausente → 'estimated' para no mentir al usuario.
  const lastInformalRecord = usdInformalRates[0];
  const informalCaptureMethod = lastInformalRecord?.capture_method ?? 'estimated';
  const informalProvider = lastInformalRecord?.source ?? null;

  const informalRateDate = lastInformalRecord?.rate_date ?? '';
  const informalIsCarryForward = informalRateDate !== '' && informalRateDate !== todayStr;
  // Metadatos de frescura de la tarjeta (misión §5): hora del PROVEEDOR
  // (Diviza) y hora de captura de CostPro, convertidas a Cuba.
  const informalSourceUpdatedAt = lastInformalRecord?.source_updated_at ?? null;
  const informalCapturedAt = lastInformalRecord?.captured_at ?? null;

  // Lo mismo para BCC
  const lastOfficialRecord = usdOfficialRates[0];
  const officialRateDate = lastOfficialRecord?.rate_date ?? '';
  const officialIsCarryForward = officialRateDate !== '' && officialRateDate !== todayStr;
  const officialCaptureMethod = lastOfficialRecord?.capture_method ?? 'estimated';
  const diff = usdInformal != null && usdOfficial > 0 ? usdInformal - usdOfficial : 0;
  const diffPct = usdInformal != null && usdOfficial > 0 ? ((diff / usdOfficial) * 100).toFixed(0) : '—';

  // Construir datos históricos para gráficos
  // IC-DIVIZA: por fecha, el punto informal se deduplica — si ambos proveedores
  // tienen fila ese día gana la de captured_at más reciente; jamás se suman ni
  // se duplican valores en los gráficos.
  // IC-DIVIZA-003: la serie informal de los gráficos es la del proveedor
  // ACTIVO (Diviza); el archivo elToque no se mezcla en la visualización por
  // defecto (misión §3: si no puede mostrarse sin confusión, se excluye,
  // preservando los registros originales en la BD).
  const historyData: HistoryPoint[] = useCallback(() => {
    const dates = [...new Set(rates.map(r => r.rate_date))].sort((a, b) => a.localeCompare(b));
    return dates.map(date => {
      const oficial = rates.find(r => r.rate_date === date && r.source === 'BCC' && r.currency === 'USD' && r.segment === bccSegment)?.rate ?? null;
      const informalRow = pickInformalRow(
        rates.filter(r => r.rate_date === date && isInformalSource(r.source) && r.currency === 'USD'),
      );
      return { date, oficial, informal: informalRow?.rate ?? null };
    });
  }, [rates, bccSegment])();

  // ═══ BOTÓN ACTUALIZAR BD: captura manual de 7 días desde BCC ═══
  // FIX C1+C2: llama al proxy /api/exchange-rates/refresh (server-side, con auth de sesión)
  // en lugar de /api/cron/exchange-rates con secrets en el cliente.
  //
  // IC-DIVIZA-002 (misión §4): la respuesta distingue el estado de cada
  // fuente (bcc/diviza) y el éxito parcial. El toast informa EXPLÍCITAMENTE:
  //   - ambas OK → éxito con la tasa informal capturada;
  //   - BCC OK + Diviza fallido → AVISO parcial con el error de Diviza y la
  //     última tasa real disponible (con su fecha real, jamás «actual»);
  //   - Diviza OK + BCC fallido → aviso parcial con el fallo oficial;
  //   - ambas fallidas → error honesto.
  // Después de la captura se vuelve a consultar la API (fetchRates) y la
  // tarjeta se re-renderiza SIN recarga manual ni segunda acción (misión §5).
  const handleManualCapture = useCallback(
    async (days: number = 7) => {
      setCapturing(true);
      const toastId = toast.loading(`Capturando últimos ${days} días — BCC + Diviza...`, {
        description: `BCC oficial + informal Diviza (fecha operativa de Cuba)`,
      });

      try {
        // El proxy usa withAuth — necesita Authorization header con token JWT
        const { useAuthStore } = await import('@/store');
        const token = useAuthStore.getState().token;
        const res = await fetch(`/api/exchange-rates/refresh?days=${days}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody.error || errBody.message || `HTTP ${res.status}`);
        }

        const data = await res.json();
        const bcc = data.bcc as { ok?: boolean; rows?: number; errors?: string[] } | undefined;
        const diviza = data.diviza as
          | { ok?: boolean; rows?: number; rates?: { usd?: number | null; eur?: number | null; mlc?: number | null }; source_updated_at?: string | null; errors?: string[] }
          | undefined;
        const bccOk = bcc?.ok === true;
        const divizaOk = diviza?.ok === true;

        // Refrescar datos locales ANTES de los toasts: si Diviza falló, la
        // descripción del aviso incluye la última tasa real disponible con su
        // fecha real (misión §4: «indica si existe una tasa anterior, con su
        // fecha real»). fetchRates DEVUELVE los datos frescos — el closure de
        // `rates` aún tendría el estado previo.
        const freshRates = await fetchRates();

        if (bccOk && divizaOk) {
          // Éxito completo — tasa informal vigente visible de inmediato.
          toast.success(
            `Captura completada — BCC ✓ · Diviza ✓${diviza?.rates?.usd != null ? ` (USD=${diviza.rates.usd})` : ''}`,
            {
              id: toastId,
              description:
                `BCC: ${bcc?.rows ?? 0} filas · Diviza: ${diviza?.rows ?? 0} filas · fecha operativa ${data.operative_date ?? '—'} · ${data.elapsed_ms ?? 0}ms`,
              duration: 8000,
              icon: <CheckCircle2 className="w-4 h-4" />,
            },
          );
        } else if (bccOk || divizaOk) {
          // Éxito parcial (misión §4): una fuente falla — aviso EXPLÍCITO con
          // el error de la fuente fallida. Nunca «Captura completada» genérico.
          const failedSource = !divizaOk ? 'Diviza (informal)' : 'BCC (oficial)';
          const okSource = divizaOk ? 'Diviza' : 'BCC';
          const failedErrors = (!divizaOk ? diviza?.errors : bcc?.errors) ?? [];
          let description = `${okSource} actualizado. ${failedSource} falló: ${failedErrors[0] ?? 'sin detalle'}`;
          // Si Diviza falló: informar la última tasa real con su FECHA REAL
          // (no marcar como actual una tasa antigua). Misma prioridad de
          // fecha operativa que la tarjeta (byVigente). IC-DIVIZA-003: solo
          // fuentes ACTIVAS — el archivo elToque jamás se cita como «última
          // tasa real» del proveedor informal vigente.
          if (!divizaOk) {
            const byVigenteNow = byOperativeDateFirstThenFreshness(
              (typeof data.operative_date === 'string' && data.operative_date) || todayStr,
            );
            const lastReal = (freshRates as ExchangeRate[])
              .filter(r => isInformalSource(r.source) && r.currency === 'USD' && isObservedCaptureRow(r))
              .sort(byVigenteNow)[0];
            if (lastReal) {
              description += `. Última tasa real: ${lastReal.rate} CUP/USD del ${lastReal.rate_date} (${lastReal.source})`;
            } else {
              description += '. No hay tasa informal real almacenada';
            }
          }
          toast.warning(`Éxito parcial — ${okSource} actualizado, ${failedSource} falló`, {
            id: toastId,
            description,
            duration: 12000,
          });
        } else {
          // Ambas fuentes fallaron (respuesta 200 con success=false es poco
          // probable — el endpoint responde 502 — pero cubrimos el estado).
          toast.error('Captura fallida — ni BCC ni Diviza aportaron filas', {
            id: toastId,
            description: [...(bcc?.errors ?? []), ...(diviza?.errors ?? [])].slice(0, 2).join(' · ') || 'Sin detalle',
            duration: 12000,
          });
        }
      } catch (e: any) {
        toast.error('Error en captura manual', {
          id: toastId,
          description: e.message || 'Error desconocido',
          duration: 10000,
        });
      } finally {
        setCapturing(false);
      }
    },
    [fetchRates],
  );

  // ═══ CAPTURAR TASA INFORMAL DESDE DIVIZA (proveedor activo) ═══
  // solucionescuba.com está caído (2026-07-28 fue la última tasa informal).
  // Diviza (cubadivisas.com) publica USD/EUR/MLC en HTML estático y se
  // persiste con source='Diviza', capture_method='real'. El endpoint usa la
  // MISMA lógica compartida que el cron (captureInformalToday).
  const [scraping, setScraping] = useState(false);

  const handleCaptureInformal = useCallback(async () => {
    setScraping(true);
    const toastId = toast.loading('Capturando tasa informal desde Diviza (cubadivisas.com)...', {
      description: 'Lectura del HTML público — misma lógica que el cron',
    });

    try {
      const { useAuthStore } = await import('@/store');
      const token = useAuthStore.getState().token;
      const res = await fetch('/api/exchange-rates/scrape-diviza', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Estado de error de conexión/extracción: mensaje honesto — nunca
        // éxito falso. La última tasa real y su fecha NO se tocan.
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const usdRate = data.rates?.usd ?? 0;
      const captured = data.captured ?? 0;
      const updated = data.sourceUpdatedAt
        ? new Date(data.sourceUpdatedAt).toLocaleString('es-CU', { dateStyle: 'short', timeStyle: 'short' })
        : null;

      toast.success(`Tasa informal USD=${usdRate} CUP capturada (Diviza, REAL)`, {
        id: toastId,
        description: `${captured} moneda(s) guardada(s)` +
          (updated ? ` · fuente actualizada: ${updated}` : '') +
          ' · el badge mostrará "Real · Diviza"',
        duration: 7000,
        icon: <CheckCircle2 className="w-4 h-4" />,
      });

      await fetchRates();
    } catch (e: any) {
      toast.error('No se pudo capturar la tasa informal de Diviza', {
        id: toastId,
        description: (e.message || 'Error desconocido') +
          ' — se conserva la última tasa real con su fecha. Reintenta o usa Excel.',
        duration: 10000,
      });
    } finally {
      setScraping(false);
    }
  }, [fetchRates]);

  // ═══ CARGA MASIVA POR EXCEL (admin only) ═══
  // Descarga plantilla con fechas hábiles (2021-01-01 → hoy) para que el
  // usuario llene bcc/informal manualmente. Luego sube el Excel lleno.
  const handleDownloadTemplate = useCallback(async () => {
    const toastId = toast.loading('Generando plantilla...', {
      description: 'Fechas hábiles desde enero 2021 hasta hoy',
    });
    try {
      const { useAuthStore: useAuth } = await import('@/store');
      const token = useAuth.getState().token;
      const res = await fetch('/api/exchange-rates/template', {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'plantilla-tasas-cuba.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Plantilla descargada', {
        id: toastId,
        description: 'Ábrela en Excel/Google Sheets y llena bcc/informal',
        icon: <Download className="w-4 h-4" />,
      });
    } catch (e: any) {
      toast.error('No se pudo descargar la plantilla', {
        id: toastId,
        description: e.message || 'Error desconocido',
      });
    }
  }, []);

  const handleUploadExcel = useCallback(async () => {
    if (!selectedFile) {
      toast.error('Selecciona un archivo primero');
      return;
    }
    setUploading(true);
    setUploadResult(null);
    const toastId = toast.loading(`Subiendo ${selectedFile.name}...`, {
      description: 'Procesando filas y guardando en Supabase',
    });
    try {
      const { useAuthStore: useAuth } = await import('@/store');
      const token = useAuth.getState().token;
      const formData = new FormData();
      formData.append('file', selectedFile);
      const res = await fetch('/api/exchange-rates/bulk-upload', {
        method: 'POST',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setUploadResult({
        processed: data.processed ?? 0,
        total_rows: data.total_rows ?? 0,
        errors: data.errors ?? [],
      });
      const errMsgs = (data.errors ?? []).length;
      toast.success(
        `Procesadas ${data.processed ?? 0} tasas (${data.total_rows ?? 0} filas)`,
        {
          id: toastId,
          description: errMsgs > 0 ? `${errMsgs} error(es) — revisa el detalle` : 'Sin errores',
          duration: 10000,
          icon: <CheckCircle2 className="w-4 h-4" />,
        }
      );
      // Refrescar datos locales para ver las nuevas tasas en los gráficos.
      await fetchRates();
    } catch (e: any) {
      toast.error('Error al subir el Excel', {
        id: toastId,
        description: e.message || 'Error desconocido',
        duration: 10000,
      });
    } finally {
      setUploading(false);
    }
  }, [selectedFile, fetchRates]);

  const handleCloseExcelModal = useCallback(() => {
    setShowExcelModal(false);
    setSelectedFile(null);
    setUploadResult(null);
  }, []);

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6 p-4" aria-busy={loading}>
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center shrink-0 shadow-md">
            <DollarSign className="w-7 h-7 text-primary-foreground" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-black uppercase tracking-tighter text-foreground">
              Inteligencia Cambiaria
            </h1>
            <p className="text-sm font-bold text-muted-foreground uppercase tracking-widest mt-0.5">
              Centro de inteligencia económica · {rates.length} registros cargados
              {lastCaptureInfo && (
                <span className="ml-2 text-foreground/80">· último: {lastCaptureInfo.date}</span>
              )}
            </p>
          </div>
        </div>

        {/* Botón de refresh — los botones de carga están en el tab Configuración */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={fetchRates}
            disabled={loading}
            className="p-2.5 min-h-[44px] min-w-[44px] rounded-xl bg-muted hover:bg-primary/15 text-muted-foreground hover:text-primary transition-colors border border-border"
            aria-label="Refrescar tasas desde la base de datos"
            title="Recargar datos desde Supabase"
          >
            <RefreshCw className={cn('w-5 h-5', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* IC-AUDIT: Selector de segmento BCC — ahora dentro del tab Dashboard */}

      {/* Tabs */}
      <UnifiedTabs
        tabs={TABS}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        variant="underline"
        ariaLabel="Secciones de inteligencia cambiaria"
      />

      {/* Contenido */}
      <div className="pt-4">
        {loading && rates.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <RefreshCw className="w-8 h-8 animate-spin text-primary" />
            <p className="text-sm font-black uppercase tracking-widest text-muted-foreground">
              Cargando tasas...
            </p>
          </div>
        ) : error && rates.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <AlertTriangle className="w-8 h-8 text-destructive" />
            <p className="text-sm text-muted-foreground">{error}</p>
            <button
              onClick={fetchRates}
              className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-black uppercase tracking-widest"
            >
              Reintentar
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'dashboard' && (
              <DashboardTab
                officialUsd={usdOfficial}
                informalUsd={usdInformal}
                diff={diff}
                diffPct={diffPct}
                rates={rates}
                bccSegment={bccSegment}
                setBccSegment={setBccSegment}
                segmentLabels={segmentLabels}
                segmentShortLabels={segmentShortLabels}
                segmentDescriptions={segmentDescriptions}
                informalCaptureMethod={informalCaptureMethod}
                informalProvider={informalProvider}
                informalIsCarryForward={informalIsCarryForward}
                informalRateDate={informalRateDate}
                informalSourceUpdatedAt={informalSourceUpdatedAt}
                informalCapturedAt={informalCapturedAt}
                operativeDate={todayStr}
                officialIsCarryForward={officialIsCarryForward}
                officialRateDate={officialRateDate}
                officialCaptureMethod={officialCaptureMethod}
                isAdmin={isAdmin}
                onManualCapture={handleManualCapture}
                capturing={capturing}
              />
            )}
            {activeTab === 'history' && <Suspense fallback={<div className="flex items-center justify-center py-24"><RefreshCw className="w-8 h-8 animate-spin text-primary" /></div>}><HistoryTab data={historyData} bccSegment={bccSegment} /></Suspense>}
            {/* CP-FX-UX-REDESIGN-002 (FASE 3): SIMULADOR ÚNICO. informalUsd
                se pasa TAL CUAL (number | null): sin tasa informal
                verificada el Simulador muestra «sin dato fiable» en vez de
                calcular con un valor inventado (nunca `?? 0`: calcular con
                0 era el riesgo del simulador antiguo — FASE 6.1). */}
            {activeTab === 'simulator' && (
              <Suspense fallback={<div className="flex items-center justify-center py-24"><RefreshCw className="w-8 h-8 animate-spin text-primary" /></div>}>
                <SimulatorTab historyData={historyData} informalUsd={usdInformal} officialUsd={usdOfficial} bccSegment={bccSegment} />
              </Suspense>
            )}
            {activeTab === 'alerts' && <AlertsTab diffPct={parseFloat(diffPct) || 0} historyData={historyData} />}
            {activeTab === 'configuracion' && (
              <ConfiguracionTab
                onManualCapture={handleManualCapture}
                onCaptureInformal={handleCaptureInformal}
                onOpenExcelModal={() => setShowExcelModal(true)}
                onDownloadTemplate={handleDownloadTemplate}
                capturing={capturing}
                scraping={scraping}
                uploading={uploading}
                loading={loading}
                isAdmin={isAdmin}
                rates={rates}
                lastCaptureInfo={lastCaptureInfo}
                fetchRates={fetchRates}
                bccSegment={bccSegment}
                informalProvider={informalProvider}
                informalCaptureMethod={informalCaptureMethod}
                informalRateDate={informalRateDate}
                informalIsCarryForward={informalIsCarryForward}
                informalSourceUpdatedAt={informalSourceUpdatedAt}
                informalCapturedAt={informalCapturedAt}
                operativeDate={todayStr}
                officialRateDate={officialRateDate}
                officialIsCarryForward={officialIsCarryForward}
                officialCaptureMethod={officialCaptureMethod}
              />
            )}
          </>
        )}
      </div>

      {/* IC-EXCEL-BULK-UPLOAD: modal para admin — descarga plantilla + sube Excel */}
      <BaseModal
        open={showExcelModal}
        onOpenChange={(o) => (o ? setShowExcelModal(true) : handleCloseExcelModal())}
        title="Cargar tasas por Excel"
        description="Para análisis de tendencias históricas. Descarga la plantilla, llénala con las tasas que recuerdes y súbelo."
        maxWidth="sm:max-w-2xl"
        footer={
          <>
            <button
              onClick={handleCloseExcelModal}
              disabled={uploading}
              className="px-4 py-2 min-h-[44px] rounded-xl bg-muted text-foreground hover:bg-muted/70 disabled:opacity-50 font-bold text-sm"
            >
              Cerrar
            </button>
            <button
              onClick={handleUploadExcel}
              disabled={uploading || !selectedFile}
              className="flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed font-bold text-sm"
            >
              <Upload className={cn('w-4 h-4', uploading && 'animate-pulse')} />
              {uploading ? 'Procesando...' : 'Subir y procesar'}
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Paso 1: descargar plantilla */}
          <div className="space-y-2">
            <p className="text-sm font-bold text-foreground">Paso 1 — Descargar plantilla</p>
            <p className="text-xs text-muted-foreground">
              Excel con todas las fechas hábiles desde enero 2021 hasta hoy (lunes-viernes).
              Las columnas bcc e informal están vacías para que las llenes.
            </p>
            <button
              onClick={handleDownloadTemplate}
              disabled={uploading}
              className="flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-xl bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-50 font-bold text-sm border border-primary/30"
            >
              <Download className="w-4 h-4" />
              Descargar plantilla (.xlsx)
            </button>
          </div>

          {/* Paso 2: subir Excel lleno */}
          <div className="space-y-2">
            <p className="text-sm font-bold text-foreground">Paso 2 — Subir Excel lleno</p>
            <p className="text-xs text-muted-foreground">
              Columnas aceptadas (case-insensitive): fecha | bcc | informal.
              Formatos de fecha: YYYY-MM-DD o DD/MM/YYYY. Máximo 1000 filas.
            </p>
            <label
              htmlFor="excel-upload-input"
              className="flex items-center gap-3 px-4 py-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 cursor-pointer transition-colors bg-muted/30"
            >
              <FileSpreadsheet className="w-6 h-6 text-primary shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-foreground truncate">
                  {selectedFile ? selectedFile.name : 'Seleccionar archivo...'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(1)} KB`
                    : '.xlsx, .xls o .csv'}
                </p>
              </div>
              {selectedFile && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    setSelectedFile(null);
                    setUploadResult(null);
                  }}
                  className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                  aria-label="Quitar archivo"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </label>
            <input
              id="excel-upload-input"
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                setSelectedFile(f ?? null);
                setUploadResult(null);
              }}
            />
          </div>

          {/* Resultado */}
          {uploadResult && (
            <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <p className="text-sm font-bold text-foreground">
                  {uploadResult.processed} tasas guardadas ({uploadResult.total_rows} filas)
                </p>
              </div>
              {uploadResult.errors.length > 0 ? (
                <details className="text-xs">
                  <summary className="cursor-pointer text-warning font-bold">
                    {uploadResult.errors.length} error(es) — click para ver
                  </summary>
                  <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                    {uploadResult.errors.map((e, i) => (
                      <li key={i} className="text-muted-foreground">
                        <span className="font-mono">fila {e.row}:</span> {e.error}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <p className="text-xs text-muted-foreground">Sin errores.</p>
              )}
            </div>
          )}

          {/* Nota informativa */}
          <div className="rounded-xl bg-muted/40 border border-border p-3 flex gap-2">
            <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-muted-foreground">
              Las tasas se guardan con <code className="font-mono">capture_method='real'</code>.
              Si ya existe una tasa para esa fecha+fuente, se sobreescribe (upsert).
              La columna <strong>informal</strong> alimenta la serie histórica (elToque); las capturas
              vigentes llegan automáticamente de Diviza.
            </p>
          </div>
        </div>
      </BaseModal>

    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// HELPERS: Análisis científico de brecha cambiaria y forecasting
// ════════════════════════════════════════════════════════════════════

/**
 * Calcula estadísticas de la brecha cambiaria sobre una ventana histórica.
 *
 * Métricas producidas:
 *  - current: brecha % actual
 *  - avg: promedio de la brecha en los últimos N días
 *  - std: desviación estándar (volatilidad histórica de la brecha)
 *  - zScore: cuántas desviaciones estándar se aleja la brecha actual del promedio
 *  - delta7d: cambio absoluto (puntos porcentuales) de la brecha en los últimos 7 días
 *  - isAbruptChange: true si |delta7d| > 2 * desviación estándar de cambios diarios
 *      (detección de anomalía estadística tipo z-score > 2σ)
 *  - dailyChangeStd: volatilidad diaria de la brecha
 *  - samples: cantidad de muestras usadas
 */
function calcBrechaStats(rates: ExchangeRate[], bccSegment: string, windowDays: number = 90) {
  const dates = [...new Set(rates.map(r => r.rate_date))].sort((a, b) => a.localeCompare(b));
  const brechas: { date: string; value: number }[] = [];
  for (const date of dates) {
    const oficial = rates.find(r => r.rate_date === date && r.source === 'BCC' && r.currency === 'USD' && r.segment === bccSegment)?.rate;
    // IC-DIVIZA: informal deduplicado por fecha (gana el captured_at más fresco)
    const informalRow = pickInformalRow(
      rates.filter(r => r.rate_date === date && isInformalSource(r.source) && r.currency === 'USD'),
    );
    const informal = informalRow?.rate;
    if (oficial && informal && oficial > 0) {
      brechas.push({ date, value: ((informal - oficial) / oficial) * 100 });
    }
  }
  const window = brechas.slice(-windowDays);
  if (window.length === 0) return null;

  const values = window.map(b => b.value);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - avg) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  const current = values[values.length - 1];
  const zScore = std > 0 ? (current - avg) / std : 0;

  // Detección de cambio abrupto: comparar delta de 7 días contra la
  // volatilidad típica diaria (z-score > 2σ).
  const dailyChanges: number[] = [];
  for (let i = 1; i < window.length; i++) {
    dailyChanges.push(window[i].value - window[i - 1].value);
  }
  const avgDailyChange = dailyChanges.length > 0
    ? dailyChanges.reduce((a, b) => a + b, 0) / dailyChanges.length
    : 0;
  const dailyChangeStd = dailyChanges.length > 0
    ? Math.sqrt(
        dailyChanges.reduce((s, v) => s + (v - avgDailyChange) ** 2, 0) / dailyChanges.length,
      )
    : 0;

  // Delta 7 días = brecha actual - brecha hace 7 días
  const weekAgoIdx = Math.max(0, values.length - 8);
  const weekAgo = values[weekAgoIdx];
  const delta7d = current - weekAgo;

  // Cambio abrupto si el delta de 7 días supera 2 desviaciones estándar del
  // cambio diario típico (umbral de anomalía 95% de confianza, distrib. normal)
  const isAbruptChange = dailyChangeStd > 0 && Math.abs(delta7d) > 2 * dailyChangeStd;

  return {
    avg,
    std,
    current,
    zScore,
    delta7d,
    isAbruptChange,
    dailyChangeStd,
    avgDailyChange,
    samples: window.length,
  };
}

/**
 * Clasifica el estado de la brecha cambiaria combinando dos enfoques:
 *  1) Umbral internacional (FMI / literatura económica) sobre el valor absoluto
 *  2) Detección estadística de anomalías (z-score y cambio abrupto 7d)
 *
 * El umbral FMI clásico para brechas cambiarias es:
 *   <5%   → régimen tipo de cambio fijo/administrado (normal)
 *   5-15% → presión leve (flotación administrada)
 *   15-30%→ desalineación moderada
 *   30-50%→ desalineación seria
 *   >50%  → crisis cambiaria / riesgo de dolarización
 *
 * Esta escala se combina con el z-score de la brecha vs su propio histórico
 * (90 días) para detectar anomalías incluso cuando el valor absoluto es bajo.
 */
function getBrechaStatus(stats: ReturnType<typeof calcBrechaStats>) {
  if (!stats) return null;
  const { current, avg, std, zScore, delta7d, isAbruptChange, samples } = stats;

  let level: 'normal' | 'warning' | 'risk' | 'critical';
  let label: string;
  let explanation: string;
  let internationalLabel: string;

  // Clasificación internacional (FMI)
  if (current > 50) {
    level = 'critical';
    internationalLabel = 'Crisis cambiaria (>50%)';
    label = 'Crisis cambiaria';
    explanation = `La brecha supera el 50%, umbral que el FMI clasifica como crisis cambiaria con riesgo severo de dolarización y pérdida de confianza en la moneda local. Se requiere ajuste urgente del tipo de cambio oficial o política estabilizadora.`;
  } else if (current > 30) {
    level = 'risk';
    internationalLabel = 'Desalineación seria (30-50%)';
    label = 'Desalineación seria';
    explanation = `La brecha está entre 30-50%, rango que la literatura económica (Reinhart-Rogoff, IMF AREAER) clasifica como desalineación seria del tipo de cambio. Sugiere que la tasa oficial está significativamente subvaluada respecto al mercado.`;
  } else if (current > 15) {
    level = 'warning';
    internationalLabel = 'Desalineación moderada (15-30%)';
    label = 'Desalineación moderada';
    explanation = `La brecha está entre 15-30%, lo que indica presión cambiaria moderada. El FMI monitorea brechas >15% como señal temprana de desalineación que requiere atención de política.`;
  } else if (current > 5) {
    level = 'warning';
    internationalLabel = 'Presión leve (5-15%)';
    label = 'Presión leve';
    explanation = `La brecha está entre 5-15%, rango típico de regímenes de flotación administrada con leve presión cambiaria. No implica crisis pero sí monitoreo continuo.`;
  } else {
    level = 'normal';
    internationalLabel = 'Estable (<5%)';
    label = 'Estable';
    explanation = `La brecha es menor al 5%, consistente con un régimen de tipo de cambio fijo o fuertemente administrado. La tasa oficial y la informal están alineadas.`;
  }

  // Override por anomalía estadística (z-score alto o cambio abrupto)
  if (isAbruptChange && Math.abs(delta7d) > 0) {
    // Si la anomalía es severa, elevar nivel
    if (Math.abs(delta7d) > 3 * (stats.dailyChangeStd || 1) && level === 'normal') {
      level = 'warning';
    }
    label = 'Cambio abrupto detectado';
    explanation = `La brecha ha cambiado ${delta7d >= 0 ? '+' : ''}${delta7d.toFixed(0)} puntos porcentuales en 7 días. Esto supera 2σ de la volatilidad diaria típica (${(stats.dailyChangeStd || 0).toFixed(0)}pp/día), lo que constituye una anomalía estadística al 95% de confianza. ${explanation}`;
  }

  return {
    level,
    label,
    explanation,
    internationalLabel,
    current,
    avg,
    std,
    zScore,
    delta7d,
    isAbruptChange,
    samples,
  };
}


/**
 * Calcula la volatilidad (desviación estándar) de los cambios diarios de una
 * serie temporal. Útil como KPI de "riesgo" en lugar del % de variación.
 */
function calcVolatility(values: number[]): number {
  if (values.length < 2) return 0;
  const changes: number[] = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1] > 0) {
      changes.push((values[i] - values[i - 1]) / values[i - 1]);
    }
  }
  if (changes.length === 0) return 0;
  const mean = changes.reduce((a, b) => a + b, 0) / changes.length;
  const variance = changes.reduce((s, v) => s + (v - mean) ** 2, 0) / changes.length;
  return Math.sqrt(variance) * 100; // en %
}

/**
 * InfoTooltip — pequeño ícono de información que abre un popover con explicación.
 * Útil para tarjetas donde el usuario necesita entender cómo se calcula un valor.
 */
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

// ════════════════════════════════════════════════════════════════════
// TAB 1: Dashboard Ejecutivo — KPIs reales de Supabase
// ════════════════════════════════════════════════════════════════════
function DashboardTab({
  officialUsd,
  informalUsd,
  diff,
  diffPct,
  rates,
  bccSegment,
  setBccSegment,
  segmentLabels,
  segmentShortLabels,
  segmentDescriptions,
  informalCaptureMethod,
  informalProvider,
  informalIsCarryForward,
  informalRateDate,
  informalSourceUpdatedAt,
  informalCapturedAt,
  operativeDate,
  officialIsCarryForward,
  officialRateDate,
  officialCaptureMethod,
  isAdmin,
  onManualCapture,
  capturing,
}: {
  officialUsd: number;
  informalUsd: number | null;
  diff: number;
  diffPct: string;
  rates: ExchangeRate[];
  bccSegment: string;
  setBccSegment: (s: string) => void;
  segmentLabels: Record<string, string>;
  segmentShortLabels: Record<string, string>;
  segmentDescriptions: Record<string, string>;
  informalCaptureMethod?: 'real' | 'estimated' | 'carry_forward';
  informalProvider?: string | null;
  informalIsCarryForward?: boolean;
  informalRateDate?: string;
  /** Hora en que DIVIZA actualizó la cotización (ISO con offset de Cuba). */
  informalSourceUpdatedAt?: string | null;
  /** Hora en que CostPro capturó (ISO UTC). */
  informalCapturedAt?: string | null;
  /** Fecha operativa (civil de Cuba) — regla compartida con el backend. */
  operativeDate?: string;
  officialIsCarryForward?: boolean;
  officialRateDate?: string;
  officialCaptureMethod?: 'real' | 'estimated' | 'carry_forward';
  isAdmin?: boolean;
  onManualCapture?: (days: number) => void;
  capturing?: boolean;
}) {
  // ═══ CP-FX-UX-REDESIGN-002 (FASE 4) — DASHBOARD POR NIVELES ═══
  // Estructura: N1 tasas principales (2 tarjetas) · N2 brecha compacta ·
  // N3 indicadores de mercado agrupados (detalles estadísticos en
  // desplegable) · N4 proyección identificada como estimación · N5 análisis
  // ejecutivo dinámico. Se ELIMINÓ la duplicación de diffPct / z-score /
  // promedio 90d / proyección / explicación (cada dato vive UNA vez).
  //
  // FASE 6 (consistencia): UNA sola serie informal canónica — deduplicada
  // por fecha (un punto/día), solo observaciones, ascendente — alimenta la
  // variación diaria, mensual, volatilidad y proyección. Antes existían DOS
  // series divergentes (una sin deduplicar, con filas virtuales cf y
  // ventanas «slice(-N)» por filas, no calendario).
  const formatInCubaTz = (iso: string | null | undefined): string => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('es-CU', {
        timeZone: BUSINESS_TIMEZONE,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  // ─── Serie informal canónica (dedup por fecha, observada, ascendente) ───
  const byVigenteLocal = byOperativeDateFirstThenFreshness(operativeDate ?? getOperativeDate());
  const informalDated = useMemo(() => {
    const rows = rates
      .filter(r => isInformalSource(r.source) && r.currency === 'USD' && isObservedCaptureRow(r))
      .sort(byVigenteLocal);
    const seen = new Set<string>();
    const desc: DatedPoint[] = [];
    for (const r of rows) {
      if (!seen.has(r.rate_date)) {
        seen.add(r.rate_date);
        desc.push({ date: r.rate_date, value: r.rate });
      }
    }
    return desc.reverse(); // ascendente por fecha
  }, [rates, operativeDate]);

  /** Valor de la observación más reciente con fecha ≤ (última fecha − n días). */
  const valueNDaysBefore = (nDays: number): number | null => {
    if (informalDated.length === 0) return null;
    const last = informalDated[informalDated.length - 1];
    const target = shiftDays(last.date, -nDays);
    let best: number | null = null;
    for (const p of informalDated) {
      if (p.date <= target) best = p.value;
    }
    return best;
  };

  const informalLast = informalDated[informalDated.length - 1] ?? null;
  const informalToday = informalLast?.value ?? informalUsd ?? null;
  const informalYesterday = informalDated.length >= 2 ? informalDated[informalDated.length - 2].value : null;
  const informalDailyChange = informalToday != null && informalYesterday != null ? informalToday - informalYesterday : 0;
  const informalDailyChangePct =
    informalYesterday != null && informalYesterday > 0 ? (informalDailyChange / informalYesterday) * 100 : 0;

  // Variación mensual (ventana CALENDARIO de 30 días — antes «slice(-30)
  // filas»: contaba el día de hoy dos veces por la virtual cf).
  const monthStartValue = valueNDaysBefore(30);
  const monthChange =
    informalToday != null && monthStartValue != null && monthStartValue > 0
      ? ((informalToday - monthStartValue) / monthStartValue) * 100
      : null;

  // ─── BCC: variación diaria sobre la serie deduplicada del segmento ───
  const officialDated = useMemo(() => {
    const rows = rates
      .filter(r => r.source === 'BCC' && r.currency === 'USD' && r.segment === bccSegment)
      .sort(byVigenteLocal);
    const seen = new Set<string>();
    const desc: DatedPoint[] = [];
    for (const r of rows) {
      if (!seen.has(r.rate_date)) {
        seen.add(r.rate_date);
        desc.push({ date: r.rate_date, value: r.rate });
      }
    }
    return desc.reverse();
  }, [rates, bccSegment, operativeDate]);
  const officialToday = officialDated[officialDated.length - 1]?.value ?? officialUsd;
  const officialYesterday = officialDated.length >= 2 ? officialDated[officialDated.length - 2].value : null;
  const officialDailyChange = officialToday != null && officialYesterday != null ? officialToday - officialYesterday : 0;
  const officialDailyChangePct =
    officialYesterday != null && officialYesterday > 0 ? (officialDailyChange / officialYesterday) * 100 : 0;

  // ─── Estadísticas de la brecha (90 días, serie deduplicada) ───
  const brechaStats = useMemo(() => calcBrechaStats(rates, bccSegment, 90), [rates, bccSegment]);
  const brechaStatus = useMemo(() => getBrechaStatus(brechaStats), [brechaStats]);

  // ─── Indicadores de mercado ───
  // Volatilidad 7d: σ de los cambios DIARIOS dentro de la ventana calendario
  // de 7 días (antes: últimas 8 FILAS sin dedup — duplicaba hoy por la
  // virtual cf — y toFixed(0) hacía ver «0%» una volatilidad de 0.4%).
  const last7Calendar = informalDated.filter(p => informalLast && p.date >= shiftDays(informalLast.date, -6));
  const volatility7d = calcVolatility(last7Calendar.map(p => p.value));
  const weekStartValue = valueNDaysBefore(7);
  const weeklyChange =
    informalToday != null && weekStartValue != null && weekStartValue > 0
      ? ((informalToday - weekStartValue) / weekStartValue) * 100
      : null;

  // ─── Proyección 10 días: MOTOR COMPARTIDO (FASE 6.8) ───
  // Misma serie (deduplicada), misma ventana 30d, mismo motor que el
  // Simulador y el Histórico — misma respuesta para las mismas entradas.
  const forecast10d = useMemo(() => forecastDatedSeries(informalDated, 30, 10), [informalDated]);

  const trend = brechaStatus?.level ?? 'normal';
  const trendColor =
    trend === 'critical' || trend === 'risk' ? 'text-destructive' : trend === 'warning' ? 'text-warning' : 'text-success';
  const trendBg =
    trend === 'critical' || trend === 'risk' ? 'bg-destructive/10' : trend === 'warning' ? 'bg-warning/10' : 'bg-success/10';

  const segmentShortLabel = segmentShortLabels?.[bccSegment] ?? bccSegment;
  const segmentDescription = segmentDescriptions?.[bccSegment] ?? '';

  // N5: análisis ejecutivo DINÁMICO — texto generado con los valores
  // vigentes (misión §N5: «a partir de los valores vigentes, no estático»).
  const executiveText = useMemo(() => {
    if (informalUsd == null) {
      return 'No hay una tasa informal verificada en este momento: los indicadores de brecha no deben leerse sin ese dato. Captura la tasa informal desde Configuración o consulta el Histórico.';
    }
    const brecha = diffPct === '—' ? null : diffPct;
    const mes =
      monthChange != null ? `${monthChange >= 0 ? '+' : ''}${monthChange.toFixed(0)}% en el último mes` : null;
    return `La brecha cambiaria se sitúa en torno al ${brecha ?? '—'}%: la tasa informal supera a la oficial en ${diff.toFixed(0)} CUP/USD.`
      + (mes ? ` En el último mes, el dólar informal aumentó un ${monthChange!.toFixed(0)}%.` : '')
      + ' Para las empresas que reponen mercancías en USD, esta variación exige revisar el costo de reposición y los precios de venta — usa el Simulador para dimensionar el ajuste.';
  }, [informalUsd, diffPct, diff, monthChange]);

  return (
    <div className="space-y-4 sm:space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* ─── N0: Segmento BCC + Actualizar BD (admin) — colapsable ─── */}
      <details className="rounded-xl border border-border bg-muted/20 overflow-hidden">
        <summary className="w-full flex items-center justify-between p-3 cursor-pointer hover:bg-muted/30 transition-colors min-h-[44px] list-none [&::-webkit-details-marker]:hidden">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black uppercase tracking-widest text-foreground">Segmento BCC:</span>
            <span className="px-2 py-0.5 rounded-lg bg-primary/10 text-primary text-[10px] font-black uppercase border border-primary/20">
              {segmentShortLabel}
            </span>
          </div>
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        </summary>
        <div className="p-3 border-t border-border/30 space-y-3">
          <div className="flex flex-wrap gap-2">
            {(Object.entries(segmentLabels) as [string, string][]).map(([seg, label]) => (
              <button
                key={seg}
                onClick={() => setBccSegment(seg)}
                className={cn(
                  'px-3 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all min-h-[44px] border',
                  bccSegment === seg
                    ? 'bg-primary text-primary-foreground shadow-lg border-primary'
                    : 'bg-background text-muted-foreground hover:bg-primary/10 hover:text-primary border-border',
                )}
                aria-pressed={bccSegment === seg}
              >
                {label}
              </button>
            ))}
          </div>
          {isAdmin && onManualCapture && (
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-primary/5 border border-primary/20">
              <div className="min-w-0">
                <p className="text-xs font-black text-foreground">Actualizar BD (7 días)</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">BCC oficial + informal Diviza (misma lógica del cron)</p>
              </div>
              <button
                onClick={() => onManualCapture(7)}
                disabled={capturing}
                className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors font-bold text-xs shrink-0"
              >
                <Database className={cn('w-3.5 h-3.5', capturing && 'animate-pulse')} />
                <span>{capturing ? '...' : 'Ejecutar'}</span>
              </button>
            </div>
          )}
        </div>
      </details>

      {/* ═══ NIVEL 1 — Indicadores principales: dos tarjetas compactas ═══ */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Tarjeta BCC — Oficial */}
        <div className="rounded-2xl border-2 border-border bg-card p-5 hover:shadow-lg transition-shadow">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center">
                <DollarSign className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-widest text-foreground">BCC · Oficial {segmentShortLabel}</h3>
                <p className="text-xs text-muted-foreground">Banco Central de Cuba</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <InfoTooltip title="Segmentos BCC">
                <p className="mb-2">
                  El BCC publica <strong>3 segmentos</strong> de tipo de cambio oficial:
                </p>
                <ul className="space-y-1.5 list-disc pl-4">
                  <li><strong>Estatal:</strong> empresas estatales y entidades del gobierno.</li>
                  <li><strong>CADECA:</strong> casas de cambio para operaciones del público.</li>
                  <li><strong>MIPYMES:</strong> empresas privadas (default). Tasa para importaciones y operaciones comerciales del sector no estatal.</li>
                </ul>
              </InfoTooltip>
              <span className="px-2 py-1 rounded-lg bg-primary/20 text-xs font-black uppercase tracking-widest text-primary border border-primary/40">
                {segmentShortLabel}
              </span>
            </div>
          </div>
          <div className="flex items-baseline gap-2 mb-2">
            <span className="text-3xl font-black font-mono text-foreground">{officialUsd.toFixed(0)}</span>
            <span className="text-sm font-bold text-muted-foreground">CUP / USD</span>
          </div>
          {officialIsCarryForward && (
            <div className="mb-2 px-2 py-1 rounded-md bg-warning/15 border border-warning/30 text-xs text-warning font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Tasa de la fecha operativa ({operativeDate ?? 'hoy'}) no disponible. Usando último valor de {officialRateDate}</span>
            </div>
          )}
          <div className="flex items-center gap-2 text-sm flex-wrap">
            <span className={cn('flex items-center gap-1 font-bold', officialDailyChange >= 0 ? 'text-destructive' : 'text-success')}>
              {officialDailyChange >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {officialDailyChange >= 0 ? '+' : ''}{officialDailyChange.toFixed(0)} CUP
              ({officialDailyChangePct >= 0 ? '+' : ''}{officialDailyChangePct.toFixed(1)}%) vs ayer
            </span>
            <span className="text-xs text-muted-foreground font-mono">{officialDated[officialDated.length - 1]?.date ?? ''}</span>
          </div>
          <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
            Tasa oficial para segmento <strong className="text-primary">{segmentShortLabel}</strong>. {segmentDescription}
          </p>
        </div>

        {/* Tarjeta Informal — fuente activa Diviza */}
        <div className="rounded-2xl border-2 border-border bg-card p-5 hover:shadow-lg transition-shadow">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center">
                <TrendingUp className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-widest text-foreground flex items-center flex-wrap gap-1.5">
                  InformalReal · Diviza
                  {informalUsd == null ? (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border bg-muted text-muted-foreground border-border">Sin dato fiable</span>
                  ) : informalCaptureMethod === 'real' ? (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border bg-success/15 text-success border-success/30">Real · {informalProvider ?? 'proveedor'}</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border bg-warning/15 text-warning border-warning/30">Estimada</span>
                  )}
                </h3>
                <p className="text-xs text-muted-foreground">Mercado informal · cubadivisas.com</p>
              </div>
            </div>
            <InfoTooltip title="Tasa informal — proveedor y método">
              <p className="mb-1">
                Capturada del proveedor activo <strong>Diviza</strong> (cubadivisas.com): mediana del mercado informal, actualizada cada 30 minutos con su hora visible.
              </p>
              <p className="mt-1">
                La serie informal anterior (elToque, hasta 2026-07-28) se conserva como <strong>archivo histórico</strong> y NO participa en la tasa vigente. Si la captura de Diviza falla, NO se inventa valor: se usa el último valor real disponible con su fecha visible.
              </p>
            </InfoTooltip>
          </div>
          <div className="flex items-baseline gap-2 mb-2">
            {informalUsd == null ? (
              <span className="text-3xl font-black font-mono text-muted-foreground">—</span>
            ) : (
              <span className="text-3xl font-black font-mono text-foreground">{informalUsd.toFixed(0)}</span>
            )}
            <span className="text-sm font-bold text-muted-foreground">CUP / USD</span>
          </div>
          {informalUsd == null && (
            <div className="mb-2 px-2 py-1 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Sin dato fiable disponible — captura la informal desde Configuración</span>
            </div>
          )}
          {informalIsCarryForward && informalUsd != null && (
            <div className="mb-2 px-2 py-1 rounded-md bg-warning/15 border border-warning/30 text-xs text-warning font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Tasa de la fecha operativa ({operativeDate ?? 'hoy'}) no disponible. Usando último valor real del {informalRateDate} ({informalProvider})
              </span>
            </div>
          )}
          {/* Trazabilidad de frescura (IC-DIVIZA-002 §5): hora del PROVEEDOR
              y de captura, en Cuba — fecha de observación ≠ hora de captura. */}
          {informalUsd != null && informalCaptureMethod === 'real' && (
            <div className="mb-2 flex flex-col gap-0.5 text-xs text-muted-foreground">
              {informalProvider === 'Diviza' && informalSourceUpdatedAt && (
                <span className="flex items-center gap-1.5" data-testid="diviza-source-updated">
                  <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Diviza actualizó: {formatInCubaTz(informalSourceUpdatedAt)} (Cuba)
                </span>
              )}
              {informalCapturedAt && (
                <span className="flex items-center gap-1.5" data-testid="costpro-captured">
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Captura ADNegocio: {formatInCubaTz(informalCapturedAt)} (Cuba)
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Fecha de observación: {informalRateDate || operativeDate || '—'} (Cuba)
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className={cn('flex items-center gap-1 font-bold', informalDailyChange >= 0 ? 'text-destructive' : 'text-success')}>
              {informalDailyChange >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {informalDailyChange >= 0 ? '+' : ''}{informalDailyChange.toFixed(0)} CUP
              ({informalDailyChangePct >= 0 ? '+' : ''}{informalDailyChangePct.toFixed(1)}%) vs ayer
            </span>
            {monthChange != null && (
              <span className={cn('flex items-center gap-1 font-bold text-xs', monthChange >= 0 ? 'text-destructive/80' : 'text-success/80')}>
                {monthChange >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                {monthChange >= 0 ? '+' : ''}{monthChange.toFixed(0)}% en 30 días
              </span>
            )}
            <span className="text-xs text-muted-foreground font-mono">{informalLast?.date ?? ''}</span>
          </div>
        </div>
      </div>

      {/* ═══ NIVEL 2 — Brecha cambiaria: componente compacto ═══ */}
      <div className={cn(
        'rounded-2xl border-2 bg-card p-5',
        trend === 'critical' || trend === 'risk' ? 'border-destructive/40' :
        trend === 'warning' ? 'border-warning/40' : 'border-success/40'
      )}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
              trend === 'critical' || trend === 'risk' ? 'bg-destructive/15' : trend === 'warning' ? 'bg-warning/15' : 'bg-success/15')}>
              {trend === 'critical' || trend === 'risk' || brechaStatus?.isAbruptChange
                ? <AlertTriangle className={cn('w-5 h-5', trendColor)} aria-hidden="true" />
                : <Activity className={cn('w-5 h-5', trendColor)} aria-hidden="true" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black uppercase tracking-widest text-foreground">Brecha cambiaria</h3>
                <InfoTooltip title="Brecha Cambiaria — cálculo y clasificación">
                  <p className="mb-2"><strong>Fórmula (misma convención en toda la app):</strong></p>
                  <code className="block bg-muted/60 rounded-md p-2 text-xs font-mono">
                    brecha% = ((tasaInformal − tasaOficial) / tasaOficial) × 100
                  </code>
                  <p className="mt-3 mb-1"><strong>Clasificación (estándar FMI / Reinhart-Rogoff):</strong></p>
                  <ul className="list-disc pl-4 space-y-0.5 text-xs">
                    <li>&lt;5% → Estable (régimen fijo/administrado)</li>
                    <li>5-15% → Presión leve (flotación administrada)</li>
                    <li>15-30% → Desalineación moderada</li>
                    <li>30-50% → Desalineación seria</li>
                    <li>&gt;50% → Crisis cambiaria / dolarización</li>
                  </ul>
                  {brechaStats && (
                    <>
                      <p className="mt-3 mb-1"><strong>Análisis estadístico (90 días):</strong></p>
                      <ul className="list-disc pl-4 space-y-0.5 text-xs">
                        <li>Promedio: <strong>{brechaStats.avg.toFixed(1)}%</strong></li>
                        <li>Desviación estándar: <strong>{brechaStats.std.toFixed(1)}%</strong></li>
                        <li>Z-score actual: <strong>{brechaStats.zScore.toFixed(1)}σ</strong> ({Math.abs(brechaStats.zScore) > 2 ? 'anómalo' : 'normal'})</li>
                        <li>Δ 7 días: <strong>{brechaStats.delta7d >= 0 ? '+' : ''}{brechaStats.delta7d.toFixed(1)}pp</strong></li>
                        <li>Muestras: <strong>{brechaStats.samples}</strong></li>
                      </ul>
                    </>
                  )}
                </InfoTooltip>
                <span className={cn('text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md border', trendColor,
                  trend === 'warning' ? 'border-warning/30 bg-warning/10' : trend === 'normal' ? 'border-success/30 bg-success/10' : 'border-destructive/30 bg-destructive/10')}>
                  {brechaStatus?.label ?? '—'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">Diferencia entre oficial e informal — el mismo cálculo en el Histórico y el Simulador</p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <p className={cn('text-3xl font-black font-mono', trendColor)}>+{diffPct}%</p>
            <p className="text-sm text-muted-foreground">+{diff.toFixed(0)} CUP</p>
          </div>
        </div>
        {/* Evolución respecto al período anterior — una sola línea compacta */}
        {brechaStats && (
          <p className="mt-3 pt-3 border-t border-border/60 text-xs text-muted-foreground">
            Promedio 90 días: <strong className="text-foreground font-mono">{brechaStats.avg.toFixed(1)}%</strong>
            {' · '}respecto al promedio: <strong className={cn('font-mono', brechaStats.current >= brechaStats.avg ? 'text-destructive' : 'text-success')}>
              {brechaStats.current >= brechaStats.avg ? '+' : ''}{(brechaStats.current - brechaStats.avg).toFixed(1)}pp
            </strong>
            {' · '}últimos 7 días: <strong className={cn('font-mono', brechaStats.delta7d >= 0 ? 'text-destructive' : 'text-success')}>
              {brechaStats.delta7d >= 0 ? '+' : ''}{brechaStats.delta7d.toFixed(1)}pp
            </strong>
            {brechaStatus?.isAbruptChange && ' · cambio abrupto detectado (anomalía estadística)'}
          </p>
        )}
        {brechaStatus && (
          <p className="mt-2 text-sm text-foreground leading-relaxed">{brechaStatus.explanation}</p>
        )}
      </div>

      {/* ═══ NIVEL 3 — Indicadores de mercado: UNA tarjeta agrupada ═══ */}
      <div className="rounded-2xl border-2 border-border bg-card p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-black uppercase tracking-widest text-foreground">Indicadores de mercado</h3>
          <p className="text-xs text-muted-foreground">
            Serie informal deduplicada · ref. {informalLast?.date ?? '—'} (Cuba)
          </p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          <div className="bg-background/60 rounded-lg p-2.5 border border-border/50">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Volatilidad 7 días</p>
            <p className={cn('text-base font-black font-mono', volatility7d > 5 ? 'text-destructive' : volatility7d > 2 ? 'text-warning' : 'text-success')}>
              {volatility7d.toFixed(1)}%
            </p>
          </div>
          <div className="bg-background/60 rounded-lg p-2.5 border border-border/50">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Cambio semanal</p>
            <p className={cn('text-base font-black font-mono', weeklyChange == null ? 'text-muted-foreground' : weeklyChange >= 0 ? 'text-destructive' : 'text-success')}>
              {weeklyChange != null ? `${weeklyChange >= 0 ? '+' : ''}${weeklyChange.toFixed(1)}%` : '—'}
            </p>
          </div>
          <div className="bg-background/60 rounded-lg p-2.5 border border-border/50">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Cambio mensual</p>
            <p className={cn('text-base font-black font-mono', monthChange == null ? 'text-muted-foreground' : monthChange >= 0 ? 'text-destructive' : 'text-success')}>
              {monthChange != null ? `${monthChange >= 0 ? '+' : ''}${monthChange.toFixed(1)}%` : '—'}
            </p>
          </div>
          <div className="bg-background/60 rounded-lg p-2.5 border border-border/50">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Presión cambiaria</p>
            <p className={cn('text-xs font-black uppercase leading-tight pt-1', trendColor)}>
              {brechaStatus?.internationalLabel ?? '—'}
            </p>
          </div>
        </div>
        {/* Detalles estadísticos — desplegable secundario (misión §N3) */}
        <details className="mt-3 group">
          <summary className="text-xs font-bold uppercase tracking-widest text-muted-foreground cursor-pointer hover:text-foreground min-h-[36px] flex items-center gap-1.5 list-none [&::-webkit-details-marker]:hidden">
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            Detalles estadísticos (90 días)
          </summary>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-2">
            <div className="bg-muted/30 rounded-lg p-2 border border-border/50">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Promedio brecha 90d</p>
              <p className="text-sm font-black font-mono text-foreground">{brechaStats ? `${brechaStats.avg.toFixed(1)}%` : '—'}</p>
            </div>
            <div className="bg-muted/30 rounded-lg p-2 border border-border/50">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Desv. estándar</p>
              <p className="text-sm font-black font-mono text-foreground">{brechaStats ? `${brechaStats.std.toFixed(1)}%` : '—'}</p>
            </div>
            <div className="bg-muted/30 rounded-lg p-2 border border-border/50">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Z-score</p>
              <p className={cn('text-sm font-black font-mono', brechaStats && Math.abs(brechaStats.zScore) > 2 ? 'text-warning' : 'text-foreground')}>
                {brechaStats ? `${brechaStats.zScore.toFixed(1)}σ` : '—'}
              </p>
            </div>
            <div className="bg-muted/30 rounded-lg p-2 border border-border/50">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-0.5">Volatilidad diaria brecha</p>
              <p className="text-sm font-black font-mono text-foreground">{brechaStats ? `${brechaStats.dailyChangeStd.toFixed(1)}pp/día` : '—'}</p>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">
            |z-score| &gt; 2 o |Δ7d| &gt; 2×σ diaria indican anomalía estadística al 95% de confianza. Muestras: {brechaStats?.samples ?? 0}.
          </p>
        </details>
      </div>

      {/* ═══ NIVEL 4 — Proyección: bloque compacto, identificada como ESTIMACIÓN ═══ */}
      <div className="rounded-2xl border-2 border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary border border-primary/25 flex items-center justify-center">
              <Target className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-widest text-foreground flex items-center gap-1.5">
                Proyección a 10 días
                <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border bg-warning/10 text-warning border-warning/30">Estimación</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Regresión lineal · ventana 30 días · {forecast10d.windowLabel}
              </p>
            </div>
          </div>
          <div className="text-right">
            {forecast10d.reliable && forecast10d.projectedRate != null ? (
              <>
                <p className="text-2xl font-black font-mono text-foreground">{forecast10d.projectedRate.toFixed(0)} <span className="text-xs font-bold text-muted-foreground">CUP/USD</span></p>
                <p className={cn('text-xs font-bold', forecast10d.confidence === 'alta' ? 'text-success' : forecast10d.confidence === 'media' ? 'text-warning' : 'text-destructive')}>
                  R²={forecast10d.r2.toFixed(2)} · confianza {forecast10d.confidence}
                </p>
              </>
            ) : (
              <p className="text-sm font-bold text-muted-foreground max-w-xs text-right">Sin proyección confiable</p>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed mt-3 border-t border-border/60 pt-3">
          {forecast10d.reliable ? (
            <>
              Escenario estadístico, <strong>no una garantía</strong>: recta sobre {forecast10d.model?.samples ?? 0} observaciones de los últimos 30 días
              (pendiente {forecast10d.model && forecast10d.model.slope >= 0 ? '+' : ''}{forecast10d.model?.slope.toFixed(2)} CUP/día). La regresión asume que la
              tendencia reciente continúa; no modela quiebres de régimen. El mismo motor alimenta el Simulador y el Histórico.
            </>
          ) : (
            <>
              {forecast10d.note} No se presenta estimación sin evidencia suficiente (R² &lt; 0.40): la decisión debe tomarse con la observación vigente
              ({informalToday != null ? `${informalToday.toFixed(0)} CUP/USD` : 'sin dato'}).
            </>
          )}
        </p>
      </div>

      {/* ═══ NIVEL 5 — Análisis ejecutivo: interpretación, no repetición ═══ */}
      <div className={cn('rounded-2xl border-2 p-5', trendBg,
        trend === 'critical' || trend === 'risk' ? 'border-destructive/40' :
        trend === 'warning' ? 'border-warning/40' : 'border-success/40'
      )}>
        <div className="flex items-center gap-3 mb-2">
          {brechaStatus?.isAbruptChange || trend === 'critical' || trend === 'risk'
            ? <AlertTriangle className={cn('w-5 h-5', trendColor)} aria-hidden="true" />
            : <Activity className={cn('w-5 h-5', trendColor)} aria-hidden="true" />}
          <h3 className="text-sm font-black uppercase tracking-widest text-foreground">Análisis ejecutivo</h3>
        </div>
        <p className="text-sm text-foreground leading-relaxed">{executiveText}</p>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// TAB 2: Evolución Histórica — ACCESIBILIDAD: tipografía grande, colores high-contrast
// ════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════
// TAB 3: Variaciones — análisis entre dos fechas con datos reales
// ════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════
// IC-UX-HISTORY-004 §2: TAB «Impacto sobre Precios» — ELIMINADA por
// completo (definición, render, imports y componente). Duplicaba la
// finalidad de «Mi Producto»; sus cálculos útiles se centralizaron en
// src/lib/exchange-intelligence/product-analysis.ts y su presentación
// se integró en la pestaña «Mi Producto» (lazy/MiProductoTab.tsx):
// veredicto utilidad/margen real, precio recomendado, ajuste necesario
// (aumento/disminución), pérdida mensual por unidades y comparativa de
// escenarios informal vs BCC.
// ════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════
// TAB 5: Alertas Estratégicas — calculadas desde datos reales
// ════════════════════════════════════════════════════════════════════
function AlertsTab({ diffPct, historyData }: any) {
  // CP-FX-UX-REDESIGN-002 (FASE 6): CONSISTENCIA de Alertas con el resto
  // del módulo — antes usaba umbrales de brecha absolutos propios
  // (300/400%) que contradecían la escala FMI del Dashboard (5/15/30/50%)
  // y ventanas «slice(-N)» por FILAS (30 observaciones ≠ 30 días cuando
  // hay huecos o duplicados). Ahora: serie deduplicada por fecha, ventanas
  // de CALENDARIO y la MISMA escala FMI que la tarjeta de brecha.
  const informalData = historyData.filter((d: any) => d.informal != null);
  const lastDate = informalData[informalData.length - 1]?.date ?? null;

  /** Valor de la observación más reciente con fecha ≤ (última − n días). */
  const valueNDaysBefore = (nDays: number): number | null => {
    if (!lastDate || informalData.length === 0) return null;
    const target = shiftDays(lastDate, -nDays);
    let best: number | null = null;
    for (const d of informalData) {
      if (d.date <= target) best = d.informal as number;
    }
    return best;
  };
  const endRate = informalData[informalData.length - 1]?.informal ?? null;

  const start30 = valueNDaysBefore(30);
  const monthlyChange =
    endRate != null && start30 != null && start30 > 0 ? ((endRate - start30) / start30) * 100 : null;

  const start7 = valueNDaysBefore(7);
  const weeklyChange =
    endRate != null && start7 != null && start7 > 0 ? ((endRate - start7) / start7) * 100 : null;

  const allRates = informalData.map((d: any) => d.informal).filter(Boolean);
  const maxRate = allRates.length ? Math.max(...allRates) : null;
  const minRate = allRates.length ? Math.min(...allRates) : null;
  const maxDate = maxRate != null ? informalData.find((d: any) => d.informal === maxRate)?.date : null;
  const minDate = minRate != null ? informalData.find((d: any) => d.informal === minRate)?.date : null;

  // Escala FMI — MISMA semántica que getBrechaStatus (Dashboard):
  // >50 crisis · >30 seria · >15 moderada · >5 leve · resto estable.
  const brechaLevel: 'critical' | 'high' | 'medium' | 'low' =
    diffPct > 50 ? 'critical' : diffPct > 30 ? 'high' : diffPct > 15 ? 'medium' : diffPct > 5 ? 'medium' : 'low';

  const alerts = [
    monthlyChange != null && {
      level: monthlyChange > 15 ? 'critical' : monthlyChange > 8 ? 'high' : monthlyChange > 3 ? 'medium' : 'low',
      title: 'Variación mensual del USD informal',
      message: `El USD informal ha ${monthlyChange >= 0 ? 'crecido' : 'decrecido'} ${Math.abs(monthlyChange).toFixed(0)}% en los últimos 30 días (de ${start30?.toFixed(0)} a ${endRate?.toFixed(0)} CUP).`,
      recommendation: monthlyChange > 10 ? 'Revisar precios de venta urgentemente — usa el Simulador' : monthlyChange > 5 ? 'Monitorear de cerca semanalmente' : 'Sin acción requerida',
    },
    {
      level: brechaLevel,
      title: 'Brecha cambiaria',
      message: `La brecha entre tasa oficial e informal es del ${diffPct.toFixed(0)}% (escala FMI: >5% presión leve, >15% moderada, >30% seria, >50% crisis).`,
      recommendation: diffPct > 30 ? 'Riesgo de pérdida de margen — revisar estrategia de reposición y precios' : diffPct > 15 ? 'Monitorear el costo de reposición semanalmente' : 'Niveles consistentes con la clasificación vigente',
    },
    weeklyChange != null && {
      level: weeklyChange > 5 ? 'high' : weeklyChange > 2 ? 'medium' : 'low',
      title: 'Cambio semanal',
      message: `El USD informal ha variado ${weeklyChange >= 0 ? '+' : ''}${weeklyChange.toFixed(0)}% en los últimos 7 días.`,
      recommendation: weeklyChange > 5 ? 'Volatilidad alta — considerar ajustes preventivos' : 'Variación normal',
    },
    maxRate != null && minRate != null && {
      level: 'low' as const,
      title: 'Rango histórico',
      message: `Máximo: ${maxRate.toFixed(0)} CUP (${maxDate}) · Mínimo: ${minRate.toFixed(0)} CUP (${minDate}).`,
      recommendation: 'Usar como referencia para análisis de tendencias',
    },
  ].filter(Boolean) as { level: string; title: string; message: string; recommendation: string }[];

  // ACCESIBILIDAD: bordes y fondos visibles; texto + color (nunca solo color).
  const levelColors: Record<string, { bg: string; border: string; text: string; icon: any }> = {
    critical: { bg: 'bg-destructive/15', border: 'border-destructive/50', text: 'text-destructive', icon: AlertTriangle },
    high: { bg: 'bg-warning/15', border: 'border-warning/50', text: 'text-warning', icon: AlertTriangle },
    medium: { bg: 'bg-primary/15', border: 'border-primary/50', text: 'text-primary', icon: Bell },
    low: { bg: 'bg-success/15', border: 'border-success/50', text: 'text-success', icon: TrendingUp },
  };

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {alerts.map((alert, i) => {
        const c = levelColors[alert.level];
        const Icon = c.icon;
        return (
          <div key={i} className={cn('rounded-2xl p-4 sm:p-5 border-2 flex items-start gap-4', c.bg, c.border)}>
            <div className={cn('w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border', c.bg, c.border)}>
              <Icon className={cn('w-5 h-5', c.text)} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className={cn('text-sm font-black uppercase tracking-widest px-2 py-0.5 rounded-md', c.bg, c.text)}>
                  {alert.level === 'critical' ? 'Crítico' : alert.level === 'high' ? 'Alto' : alert.level === 'medium' ? 'Medio' : 'Bajo'}
                </span>
                <h4 className="text-base font-black text-foreground">{alert.title}</h4>
              </div>
              <p className="text-sm text-foreground mb-2">{alert.message}</p>
              <p className="text-sm font-bold text-foreground">
                <span className="text-muted-foreground">Recomendación: </span>{alert.recommendation}
              </p>
            </div>
          </div>
        );
      })}
      {alerts.length === 0 && (
        <div className="rounded-2xl border-2 border-border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">Sin datos suficientes para evaluar alertas todavía.</p>
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// TAB 6: SIMULADOR — experiencia unificada (CP-FX-UX-REDESIGN-002,
// FASE 3). El componente vive en ./lazy/SimulatorTab.tsx (code splitting,
// recharts-free) y consolida las cuatro experiencias antes fragmentadas:
//   SECCIÓN A · Simulador de inversión (antes en «Variaciones»);
//   SECCIÓN B · Costo y margen de producto (antes tab «Mi Producto»,
//               ELIMINADO como tab independiente tras la migración);
//   SECCIÓN C · Simulador de escenarios (antes este componente inline);
//   franja compacta de mercado (antes tabla de «Variaciones»).
// Toda proyección usa el motor compartido src/lib/exchange-intelligence/
// forecast.ts — con igual serie + igual ventana + igual modelo produce el
// MISMO resultado que el Dashboard y el Histórico (raíz del 843 vs 989
// resuelta por construcción: ya no existen 4 regresiones divergentes).
// ════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════
// TAB: CONFIGURACIÓN — carga de datos, Excel, histórico, scraping
// ════════════════════════════════════════════════════════════════════
function ConfiguracionTab({
  onManualCapture,
  onCaptureInformal,
  onOpenExcelModal,
  onDownloadTemplate,
  capturing,
  scraping,
  uploading,
  loading,
  isAdmin,
  rates,
  lastCaptureInfo,
  bccSegment,
  informalProvider,
  informalCaptureMethod,
  informalRateDate,
  informalIsCarryForward,
  informalSourceUpdatedAt,
  informalCapturedAt,
  operativeDate,
  officialRateDate,
  officialIsCarryForward,
  officialCaptureMethod,
}: any) {
  // IC-DIVIZA-002 (misión §3): vigencia evaluada contra la FECHA OPERATIVA
  // (civil de Cuba) — la misma del backend. Antes: fecha UTC.
  const todayStr = operativeDate ?? getOperativeDate();
  const captureInProgress = capturing || scraping || uploading;
  // Horas convertidas a Cuba para el estado del proveedor (misión §5).
  const formatInCubaTz = (iso: string | null | undefined): string => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('es-CU', {
        timeZone: BUSINESS_TIMEZONE,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  // ── Estados del proveedor BCC (oficial) ──
  const bccStatus: {
    level: 'ok' | 'capturing' | 'stale' | 'nodata';
    label: string;
    detail: string;
  } = officialRateDate
    ? officialIsCarryForward
      ? {
          level: 'stale',
          label: 'Último valor conocido (antiguo)',
          detail: `Sin tasa de hoy. Último valor oficial del ${officialRateDate}.`,
        }
      : {
          level: 'ok',
          label: 'Actualizada hoy',
          detail: `Tasa oficial capturada de la API del BCC para ${todayStr}.`,
        }
    : { level: 'nodata', label: 'Sin dato fiable', detail: 'No hay tasas oficiales almacenadas.' };

  // ── Estados del proveedor informal activo (Diviza) ──
  const informalStatus: {
    level: 'ok' | 'capturing' | 'stale' | 'nodata';
    label: string;
    detail: string;
  } = scraping
    ? {
        level: 'capturing',
        label: 'Captura en curso',
        detail: 'Consultando cubadivisas.com…',
      }
    : informalRateDate
      ? informalIsCarryForward
        ? {
            level: 'stale',
            label: 'Último valor conocido (antiguo)',
            detail: `Sin captura de hoy. Último valor real del ${informalRateDate} (${informalProvider ?? '—'}).`,
          }
        : {
            level: 'ok',
            label: 'Actualizada y capturada',
            detail: `Tasa informal de hoy (${todayStr}) · ${informalProvider ?? '—'} · ${
              informalCaptureMethod === 'real' ? 'captura real verificable' : 'estimada (no usar como real)'
            }.`,
          }
      : {
          level: 'nodata',
          label: 'Sin dato fiable disponible',
          detail: 'Captura la informal desde el proveedor activo o carga por Excel.',
        };

  const statusStyles: Record<string, string> = {
    ok: 'bg-success/10 text-success border-success/30',
    capturing: 'bg-primary/10 text-primary border-primary/30',
    stale: 'bg-warning/10 text-warning border-warning/30',
    nodata: 'bg-destructive/10 text-destructive border-destructive/30',
  };

  const lastDivizaRow = rates
    .filter((r: ExchangeRate) => r.source === 'Diviza')
    .sort((a: ExchangeRate, b: ExchangeRate) => (b.captured_at || '').localeCompare(a.captured_at || ''))[0];

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* ── Estado de los proveedores ── */}
      <div className="bg-card rounded-2xl border-2 border-border p-6">
        <h3 className="text-base font-black uppercase tracking-widest text-foreground mb-1">
          Estado de los proveedores
        </h3>
        <p className="text-sm text-muted-foreground mb-4">
          Fuente, hora de captura, última actualización conocida y estado de cada cotización.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* BCC */}
          <div className={cn('rounded-xl border p-4', statusStyles[bccStatus.level])}>
            <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
              <p className="text-sm font-black uppercase tracking-widest">BCC — Oficial</p>
              <span className="text-[10px] font-black uppercase tracking-widest border rounded-md px-1.5 py-0.5 border-current">
                {capturing ? 'Capturando…' : bccStatus.label}
              </span>
            </div>
            <p className="text-xs leading-relaxed opacity-90">{bccStatus.detail}</p>
            <p className="text-[10px] mt-2 opacity-75">Fuente: api.bc.gob.cu (API pública) · método: {officialCaptureMethod === 'real' ? 'real' : 'estimado'}</p>
          </div>
          {/* Informal Diviza */}
          <div className={cn('rounded-xl border p-4', statusStyles[informalStatus.level])}>
            <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
              <p className="text-sm font-black uppercase tracking-widest">Informal — Diviza</p>
              <span className="text-[10px] font-black uppercase tracking-widest border rounded-md px-1.5 py-0.5 border-current">
                {informalStatus.label}
              </span>
            </div>
            <p className="text-xs leading-relaxed opacity-90">{informalStatus.detail}</p>
            <p className="text-[10px] mt-2 opacity-75">
              Fuente: cubadivisas.com (mediana del mercado, cada 30 min)
              {lastDivizaRow ? ` · capturada: ${new Date(lastDivizaRow.captured_at).toLocaleString('es-CU', { dateStyle: 'short', timeStyle: 'short', timeZone: BUSINESS_TIMEZONE })}` : ''}
            </p>
            {/* IC-DIVIZA-002 (misión §5): hora de actualización de DIVIZA (no la
                de CostPro) convertida a Cuba — visible en el estado del proveedor. */}
            {informalSourceUpdatedAt && (
              <p className="text-[10px] mt-1 opacity-75" data-testid="config-diviza-updated">
                Diviza actualizó su cotización: {formatInCubaTz(informalSourceUpdatedAt)} (Cuba)
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── Resumen de la base de datos ── */}
      <div className="bg-card rounded-2xl border-2 border-border p-6">
        <h3 className="text-base font-black uppercase tracking-widest text-foreground mb-4">
          Base de datos de tasas
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-muted/40 rounded-xl p-3 text-center border border-border">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-1">Total registros</p>
            <p className="text-lg font-black font-mono text-foreground">{rates.length}</p>
          </div>
          <div className="bg-muted/40 rounded-xl p-3 text-center border border-border">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-1">Última fecha</p>
            <p className="text-sm font-black font-mono text-foreground">{lastCaptureInfo?.date ?? '—'}</p>
          </div>
          <div className="bg-muted/40 rounded-xl p-3 text-center border border-border">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-1">Segmento BCC</p>
            <p className="text-sm font-black font-mono text-foreground">{bccSegment === '1' ? 'Estatal' : bccSegment === '2' ? 'CADECA' : 'MIPYMES'}</p>
          </div>
          <div className="bg-muted/40 rounded-xl p-3 text-center border border-border">
            <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-1">Capturas reales</p>
            <p className="text-lg font-black font-mono text-success">
              {rates.filter((r: ExchangeRate) => r.capture_method === 'real').length}
            </p>
          </div>
        </div>
      </div>

      {/* ── Acciones de actualización ── */}
      <div className="bg-card rounded-2xl border-2 border-border p-6 space-y-4">
        <h3 className="text-base font-black uppercase tracking-widest text-foreground">
          Actualización de tasas
        </h3>
        <p className="text-xs text-muted-foreground -mt-2">
          Cada acción indica qué datos actualiza y con qué fuente. La captura manual y el cron usan la misma lógica compartida.
        </p>

        {/* Consultar/actualizar tasas actuales (BCC + Diviza) */}
        <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-primary/5 border border-primary/20">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-black text-foreground">Consultar y actualizar tasas actuales</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              BCC oficial (api.bc.gob.cu) + informal Diviza — últimos 7 días, mismo flujo del cron automático.
            </p>
          </div>
          <button
            onClick={() => onManualCapture(7)}
            disabled={captureInProgress || loading}
            className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-bold text-sm shadow-sm shrink-0"
          >
            <Database className={cn('w-4 h-4', capturing && 'animate-pulse')} aria-hidden="true" />
            <span>{capturing ? 'Actualizando…' : 'Actualizar tasas'}</span>
          </button>
        </div>

        {/* Capturar informal desde el proveedor activo */}
        <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-muted/40 border border-border">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-black text-foreground">Capturar informal desde el proveedor activo</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Solo la informal de HOY desde Diviza (cubadivisas.com): USD, EUR y MLC como capture_method='real'.
              Si falla, se conserva la última tasa real con su fecha.
            </p>
          </div>
          <button
            onClick={onCaptureInformal}
            disabled={captureInProgress || loading}
            className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-bold text-sm shadow-sm shrink-0"
          >
            <Globe className={cn('w-4 h-4', scraping && 'animate-pulse')} aria-hidden="true" />
            <span>{scraping ? 'Capturando…' : 'Capturar informal'}</span>
          </button>
        </div>

        {/* Importar histórico por Excel */}
        {isAdmin && (
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-muted/40 border border-border">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-black text-foreground">Importar datos históricos por Excel</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Plantilla con fechas hábiles (2021→hoy). La columna informal alimenta la serie histórica (elToque);
                Diviza solo publica la cotización vigente, por eso el histórico se importa con fechas verificables.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
              <button
                onClick={onDownloadTemplate}
                disabled={uploading || loading}
                className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-background text-foreground border border-border hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-bold text-sm"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Plantilla</span>
              </button>
              <button
                onClick={onOpenExcelModal}
                disabled={uploading || loading}
                className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-bold text-sm shadow-sm"
              >
                <Upload className={cn('w-4 h-4', uploading && 'animate-pulse')} aria-hidden="true" />
                <span>Cargar Excel</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Fuentes de datos ── */}
      <div className="bg-muted/30 rounded-2xl border border-border p-4">
        <p className="text-xs text-muted-foreground leading-relaxed">
          <strong className="text-foreground">Fuentes de datos:</strong><br />
          • <strong>BCC (oficial):</strong> API pública del Banco Central de Cuba (api.bc.gob.cu), 3 segmentos por moneda.<br />
          • <strong>Informal vigente — Diviza:</strong> cubadivisas.com, HTML público con cotizaciones USD/EUR/MLC; metodología declarada (mediana del mercado informal) y actualización cada 30 minutos con hora visible.<br />
          • <strong>Informal histórico — elToque:</strong> serie 2025-12-25 → 2026-07-28 conservada con su procedencia original (el proveedor anterior, solucionescuba.com, está fuera de servicio).<br />
          • <strong>Excel:</strong> importación histórica manual con fechas verificables por el operador.<br />
          <br />
          <strong className="text-foreground">Ante fallos:</strong> si una captura falla no se inventa ningún valor — se conserva la última tasa real con su fecha y la interfaz muestra la antigüedad (estado "Último valor conocido"). Las estimaciones, cuando existan, se identifican siempre como <em>Estimada</em>, nunca como <em>Real</em>.
        </p>
      </div>
    </div>
  );
}

export default ExchangeIntelligenceView;
