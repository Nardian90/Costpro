'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { RefreshCw, Search, CalendarRange, ChevronDown, FileDown, Printer, BarChart3, TriangleAlert, FileText } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { toast } from 'sonner';
import { useAuthStore } from '@/store';
import { useUIStore } from '@/store';
import { BaseModal } from '@/components/ui/BaseModal';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

// Colores LITERALES (patrón CostSheetNarrative): los tokens del tema son HEX
// (—primary: #22c55e), así que hsl(var(--primary)) sería inválido y la serie
// Ventas quedaría invisible (verificado en la verificación visual).
const CHART_VENTAS = '#64748b'; // slate — serie de referencia
const CHART_SERVICIOS = '#22c55e'; // verde de marca — serie analizada
import { useServiceTypes, type ServiceType } from '@/hooks/useServiceTypes';
import { buildServicesVsSalesPdf } from './services-vs-sales-pdf';
import { currentMonthRange, formatDateEs, type DayAnalysisRow, type PeriodAnalysisTotals } from '@/lib/received-services/report-model';

/**
 * Análisis de Servicios vs. Ventas — misión 2026-12-04 (Parte 2).
 *
 * Reporte ANALÍTICO (consulta/presentación pura — no contabiliza ni modifica
 * importes): proporción diaria que representan los servicios recibidos
 * respecto a las ventas del mismo día.
 *
 *  · Fila diaria: [Fecha | Total de servicios | Total de ventas | % S/V].
 *  · % diario = servicios del día / ventas del día × 100; ventas 0 → «—»
 *    (sin división por cero; el importe de servicios sigue visible).
 *  · % GLOBAL = Σ servicios del período / Σ ventas del período — NUNCA el
 *    promedio de los % diarios (misión §2.3).
 *  · Moneda común de comparación: equivalente CUP canónico (servicios con la
 *    fórmula del motor de pagos; ventas con payment_transactions.amount_cup).
 *    Ventas legacy sin conversión válida → aviso explícito (sin % engañoso).
 *  · La columna «Total de ventas» es la venta REAL del día — no se duplica
 *    por cada tipo de servicio seleccionado (el API cuenta la venta UNA vez).
 */
export default function ServicesVsSalesView() {
  const { user } = useAuthStore();
  const authToken = useAuthStore((s) => s.token);
  const authHeaders = {
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  };
  const setCurrentView = useUIStore((s) => s.setCurrentView);

  const [dateFrom, setDateFrom] = useState<string>(() => currentMonthRange().from);
  const [dateTo, setDateTo] = useState<string>(() => currentMonthRange().to);
  const [selectedTypeIds, setSelectedTypeIds] = useState<string[]>([]);
  const [typesPopoverOpen, setTypesPopoverOpen] = useState(false);
  const { types, activeTypes, loading: typesLoading } = useServiceTypes();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<DayAnalysisRow[]>([]);
  const [totals, setTotals] = useState<PeriodAnalysisTotals | null>(null);
  const [warnings, setWarnings] = useState<{ salesWithoutRateCount: number; message: string | null } | null>(null);
  const [storeName, setStoreName] = useState('Tienda');

  // Vista previa del PDF (misma fuente que la tabla: el estado ya cargado).
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const pdfDocRef = useRef<Awaited<ReturnType<typeof buildServicesVsSalesPdf>> | null>(null);
  const pdfUrlRef = useRef<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!user?.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        store_id: user.activeStoreId,
        from: dateFrom,
        to: dateTo,
      });
      if (selectedTypeIds.length > 0) params.set('type_ids', selectedTypeIds.join(','));
      const res = await fetch(`/api/received-services/vs-sales?${params.toString()}`, {
        headers: authHeaders,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Error al cargar el análisis');
      }
      const json = await res.json();
      setDays(json.days || []);
      setTotals(json.totals || null);
      setWarnings(json.warnings || null);
      setStoreName(json.store?.name || 'Tienda');
    } catch (e: any) {
      setError(e.message || 'Error al cargar el análisis');
    } finally {
      setLoading(false);
    }
  }, [user?.activeStoreId, authToken, dateFrom, dateTo, selectedTypeIds]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const chartData = useMemo(() => days.map(d => ({
    date: formatDateEs(d.date),
    Servicios: d.servicesCup,
    Ventas: d.salesCup,
  })), [days]);

  const selectedTypeNames = useMemo(() => (
    selectedTypeIds.length > 0
      ? types.filter((t: ServiceType) => selectedTypeIds.includes(t.id)).map((t: ServiceType) => t.name)
      : null
  ), [selectedTypeIds, types]);

  const openPdfPreview = async () => {
    if (!days.length && !totals) return;
    setPdfOpen(true);
    setPdfLoading(true);
    setPdfError(null);
    try {
      const doc = await buildServicesVsSalesPdf({
        storeName,
        from: dateFrom,
        to: dateTo,
        typeNames: selectedTypeNames,
        generatedAt: new Date(),
        days,
        totals: totals ?? { servicesCup: 0, salesCup: 0, percent: null },
        warningsMessage: warnings?.message || null,
      });
      pdfDocRef.current = doc;
      if (pdfUrlRef.current) { try { URL.revokeObjectURL(pdfUrlRef.current); } catch {} }
      const url = doc.output('bloburl');
      pdfUrlRef.current = String(url);
      setPdfUrl(String(url));
    } catch (e: any) {
      setPdfError(e.message || 'No se pudo generar el PDF');
    } finally {
      setPdfLoading(false);
    }
  };

  const closePdfPreview = () => {
    setPdfOpen(false);
    if (pdfUrlRef.current) { try { URL.revokeObjectURL(pdfUrlRef.current); } catch {} pdfUrlRef.current = null; }
    pdfDocRef.current = null;
    setPdfUrl(null);
  };

  const downloadPdf = () => {
    const doc = pdfDocRef.current;
    if (!doc) return;
    doc.save(`Analisis-Servicios-vs-Ventas-${dateFrom}_${dateTo}.pdf`);
  };

  const printPdf = () => {
    const frame = document.getElementById('svs-pdf-frame') as HTMLIFrameElement | null;
    try { frame?.contentWindow?.focus(); frame?.contentWindow?.print(); } catch {
      toast.error('No se pudo abrir el diálogo de impresión — usa Descargar.');
    }
  };

  const applyCurrentMonth = () => {
    const r = currentMonthRange();
    setDateFrom(r.from);
    setDateTo(r.to);
  };

  const percentText = (p: number | null) => (p === null ? '—' : `${p.toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`);

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6 p-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-success flex items-center justify-center shrink-0">
            <BarChart3 className="w-7 h-7 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-black uppercase tracking-tighter text-foreground">
              Análisis de Servicios vs. Ventas
            </h1>
            <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mt-0.5">
              Qué proporción de las ventas representa cada tipo de servicio, día a día
            </p>
          </div>
        </div>
        <Button
          onClick={() => setCurrentView('received-services')}
          variant="outline"
          className="h-11 min-h-[44px] rounded-xl font-black uppercase tracking-widest text-xs gap-2"
        >
          <FileText className="w-4 h-4" />
          Ir a Servicios Recibidos
        </Button>
      </div>

      {/* Filtros — mismos criterios que Servicios Recibidos (§2.1) */}
      <div className="flex gap-3 flex-wrap items-center">
        <div className="flex items-center gap-2 flex-wrap bg-card border border-border rounded-xl px-3 py-1.5">
          <CalendarRange className="w-4 h-4 text-muted-foreground shrink-0" />
          <label className="flex flex-col">
            <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Desde</span>
            <input
              id="svs-date-from"
              type="date"
              value={dateFrom}
              max={dateTo}
              onChange={(e) => setDateFrom(e.target.value)}
              className="bg-transparent text-xs font-bold outline-none"
            />
          </label>
          <span className="text-muted-foreground text-xs">—</span>
          <label className="flex flex-col">
            <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Hasta</span>
            <input
              id="svs-date-to"
              type="date"
              value={dateTo}
              min={dateFrom}
              onChange={(e) => setDateTo(e.target.value)}
              className="bg-transparent text-xs font-bold outline-none"
            />
          </label>
          <button
            onClick={applyCurrentMonth}
            className="ml-1 h-8 px-2.5 rounded-lg bg-muted hover:bg-muted/70 text-[10px] font-black uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors min-h-[32px]"
            title="Volver al mes actual"
          >
            Mes actual
          </button>
        </div>
        {/* Tipos: uno, varios o todos (§2.4) — el filtro determina la columna servicios; las ventas NO se duplican */}
        <Popover open={typesPopoverOpen} onOpenChange={setTypesPopoverOpen}>
          <PopoverTrigger asChild>
            <button
              className={cn(
                "h-11 min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors min-w-[150px]",
                selectedTypeIds.length > 0
                  ? "border-primary/50 bg-primary/5 text-primary"
                  : "border-border bg-background text-muted-foreground",
              )}
              data-testid="svs-types-trigger"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {selectedTypeIds.length === 0
                  ? 'Todos los tipos'
                  : selectedTypeIds.length === 1
                    ? (types.find(t => t.id === selectedTypeIds[0])?.name || '1 tipo')
                    : `${selectedTypeIds.length} tipos seleccionados`}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tipos de servicio</span>
              {selectedTypeIds.length > 0 && (
                <button
                  onClick={() => setSelectedTypeIds([])}
                  className="text-[10px] font-bold text-primary hover:underline"
                >
                  Ver todos
                </button>
              )}
            </div>
            {typesLoading ? (
              <p className="text-xs text-muted-foreground py-2">Cargando catálogo…</p>
            ) : activeTypes.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">Catálogo sin tipos activos.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1">
                {activeTypes.map((t: ServiceType) => (
                  <label
                    key={t.id}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-muted/60 cursor-pointer"
                  >
                    <Checkbox
                      checked={selectedTypeIds.includes(t.id)}
                      onCheckedChange={(v) => {
                        setSelectedTypeIds(prev => v ? [...prev, t.id] : prev.filter(id => id !== t.id));
                      }}
                    />
                    <span className="text-xs font-medium">{t.name}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="text-[10px] text-muted-foreground mt-2 border-t border-border pt-2">
              {selectedTypeIds.length === 0
                ? 'Analizando TODOS los servicios recibidos'
                : `Analizando ${selectedTypeIds.length} de ${activeTypes.length} tipos`}
            </p>
          </PopoverContent>
        </Popover>
        <div className="relative flex-1 min-w-[180px] max-w-xs" />
        <Button
          onClick={openPdfPreview}
          disabled={loading || days.length === 0}
          className="h-11 min-h-[44px] rounded-xl font-black uppercase tracking-widest text-xs gap-2"
        >
          <FileDown className="w-4 h-4" />
          Exportar PDF
        </Button>
      </div>

      {/* Aviso de integridad (ventas legacy sin conversión — §3.2) */}
      {warnings?.message && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3" data-testid="svs-warning">
          <TriangleAlert className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
          <p className="text-xs font-medium text-foreground">{warnings.message}</p>
        </div>
      )}

      {/* Totales del período (§2.3) — % global sobre TOTALES, no promedio diario */}
      {!loading && !error && totals && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-card rounded-2xl border border-border px-4 py-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Total de servicios del período</p>
            <p className="text-xl font-black text-foreground mt-1 font-mono" data-testid="svs-total-services">
              {formatCurrency(totals.servicesCup, 'CUP')}
            </p>
          </div>
          <div className="bg-card rounded-2xl border border-border px-4 py-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Total de ventas del período</p>
            <p className="text-xl font-black text-foreground mt-1 font-mono" data-testid="svs-total-sales">
              {formatCurrency(totals.salesCup, 'CUP')}
            </p>
          </div>
          <div className="bg-card rounded-2xl border border-primary/40 px-4 py-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">% Servicios / Ventas (global)</p>
            <p className="text-xl font-black text-primary mt-1 font-mono" data-testid="svs-total-percent">
              {percentText(totals.percent)}
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Calculado sobre los totales del período (no promedio diario)
            </p>
          </div>
        </div>
      )}

      {/* Gráfica de evolución diaria (§2.5) */}
      {!loading && !error && days.length > 0 && (
        <div className="bg-card rounded-2xl border border-border p-4">
          <h2 className="text-xs font-black uppercase tracking-widest text-muted-foreground mb-3">Evolución diaria</h2>
          <div className="w-full h-[260px]" data-testid="svs-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 5, right: 12, bottom: 5, left: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#475569" strokeOpacity={0.35} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 9, fontWeight: 'bold', fill: '#94a3b8' }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis
                  tick={{ fontSize: 9, fontWeight: 'bold', fill: '#94a3b8' }}
                  tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
                />
                <Tooltip
                  formatter={(value: any) => formatCurrency(Number(value) || 0, 'CUP')}
                  contentStyle={{ fontSize: 11, borderRadius: 10 }}
                />
                <Legend wrapperStyle={{ fontSize: 11, fontWeight: 'bold' }} />
                <Line type="monotone" dataKey="Ventas" stroke={CHART_VENTAS} strokeWidth={2} dot={{ r: 2, fill: CHART_VENTAS }} />
                <Line type="monotone" dataKey="Servicios" stroke={CHART_SERVICIOS} strokeWidth={2} dot={{ r: 2, fill: CHART_SERVICIOS }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tabla de análisis diario (§2.2) */}
      <div className="bg-card rounded-2xl border border-border overflow-hidden">
        {loading ? (
          <div className="p-12 text-center">
            <RefreshCw className="w-8 h-8 animate-spin text-primary mx-auto mb-3" />
            <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Cargando análisis...</p>
          </div>
        ) : error ? (
          <div className="p-12 text-center">
            <TriangleAlert className="w-10 h-10 text-destructive mx-auto mb-3" />
            <p className="text-sm font-bold text-destructive">{error}</p>
            <Button variant="outline" onClick={fetchData} className="mt-4 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest gap-2">
              <RefreshCw className="w-4 h-4" /> Reintentar
            </Button>
          </div>
        ) : days.length === 0 ? (
          <div className="p-12 text-center">
            <BarChart3 className="w-12 h-12 text-muted-foreground/20 mx-auto mb-4" />
            <p className="text-sm font-bold text-muted-foreground">Sin servicios recibidos en el período seleccionado</p>
            <p className="text-xs text-muted-foreground/70 mt-1">Ajusta el rango de fechas o los tipos de servicio</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 border-b border-border">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-black uppercase tracking-widest text-muted-foreground">Fecha</th>
                  <th className="px-4 py-3 text-right text-xs font-black uppercase tracking-widest text-muted-foreground">Total de servicios</th>
                  <th className="px-4 py-3 text-right text-xs font-black uppercase tracking-widest text-muted-foreground">Total de ventas</th>
                  <th className="px-4 py-3 text-right text-xs font-black uppercase tracking-widest text-muted-foreground">% Servicios / Ventas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {days.map((d) => (
                  <tr key={d.date} className="hover:bg-primary/5 transition-colors" data-testid="svs-day-row">
                    <td className="px-4 py-3 text-xs font-bold">{formatDateEs(d.date)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-sm">
                      {formatCurrency(d.servicesCup, 'CUP')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-sm">
                      {formatCurrency(d.salesCup, 'CUP')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-sm">
                      {percentText(d.salesCup > 0 ? Math.round((d.servicesCup / d.salesCup) * 10000) / 100 : null)}
                    </td>
                  </tr>
                ))}
                {/* Fila de TOTALES del período (§2.3) */}
                <tr className="bg-muted/60 border-t-2 border-border">
                  <td className="px-4 py-3 text-xs font-black uppercase tracking-widest">Total período</td>
                  <td className="px-4 py-3 text-right font-mono font-black text-sm">{formatCurrency(totals?.servicesCup ?? 0, 'CUP')}</td>
                  <td className="px-4 py-3 text-right font-mono font-black text-sm">{formatCurrency(totals?.salesCup ?? 0, 'CUP')}</td>
                  <td className="px-4 py-3 text-right font-mono font-black text-sm text-primary">
                    {percentText(totals?.percent ?? null)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Vista previa del PDF */}
      <BaseModal
        open={pdfOpen}
        onOpenChange={(o) => { if (!o) closePdfPreview(); }}
        title="Análisis de Servicios vs. Ventas"
        description={`${storeName} · ${dateFrom} — ${dateTo}`}
        maxWidth="sm:max-w-4xl"
        aria-label="Vista previa del PDF de análisis de servicios vs. ventas"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="outline" onClick={closePdfPreview} className="min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest">
              Cerrar
            </Button>
            <Button variant="outline" onClick={printPdf} disabled={pdfLoading || !pdfUrl} className="min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest gap-2">
              <Printer className="w-4 h-4" /> Imprimir
            </Button>
            <Button onClick={downloadPdf} disabled={pdfLoading || !pdfUrl} className="min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest gap-2">
              <FileDown className="w-4 h-4" /> Descargar
            </Button>
          </div>
        }
      >
        <div className="w-full h-[64vh] min-h-[320px]">
          {pdfLoading && (
            <div className="h-full flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-8 h-8 animate-spin text-primary" />
              <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Generando reporte...</p>
            </div>
          )}
          {!pdfLoading && pdfError && (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-6">
              <TriangleAlert className="w-8 h-8 text-destructive" />
              <p className="text-sm font-bold text-destructive">{pdfError}</p>
              <Button variant="outline" onClick={openPdfPreview} className="mt-2 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest">
                Reintentar
              </Button>
            </div>
          )}
          {!pdfLoading && !pdfError && pdfUrl && (
            <iframe
              id="svs-pdf-frame"
              src={pdfUrl}
              title="Vista previa del Análisis de Servicios vs. Ventas"
              className="w-full h-full rounded-xl border border-border bg-background"
            />
          )}
        </div>
      </BaseModal>
    </div>
  );
}
