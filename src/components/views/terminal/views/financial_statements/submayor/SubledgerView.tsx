'use client';

/**
 * CP-FIN-SUBMAYOR-001 — Vista «Submayor Contable por Movimientos».
 *
 * Vista INDEPENDIENTE de consulta/auditoría del motor de partida doble
 * (ViewType 'fin-submayor', deep-link /?view=fin-submayor). Se accede desde
 * Estados Financieros («Consultar submayor») y desde el drilldown de
 * categoría («Ver todos los movimientos») — el resumen de los últimos 20
 * movimientos de la pantalla actual SE CONSERVA intacto (restricción de la
 * misión). No reemplaza el motor ni duplica información: consulta el mayor
 * real (generación activa, FIN-015).
 *
 * Estructura:
 *  · Filtros combinables (FASE 2.A): tipo documental (multi, criterio
 *    principal), rango de fechas (default: mes en curso — NUNCA un histórico
 *    ilimitado que perjudique el rendimiento), tienda (membresías del
 *    usuario), estado de contabilización, evento, moneda original, cuenta,
 *    documento de referencia y búsqueda por concepto. «Consultar» aplica;
 *    «Restablecer» devuelve al estado inicial.
 *  · Indicadores dinámicos (FASE 6): movimientos, asientos, Debe, Haber,
 *    diferencia, equilibrados/desequilibrados, incidencias pendientes,
 *    saldos inicial/final (con cuenta única) y desglose por moneda (FIN-009:
 *    nunca se suman monedas distintas).
 *  · Tabla contable por partidas agrupadas por asiento (SubledgerTable).
 *  · Detalle de asiento (EntryDetailDialog) y trazabilidad al documento
 *    original (origin-navigation).
 *  · Exportación PDF/Excel de TODAS las filas filtradas (FASE 7).
 *  · Los filtros se CONSERVAN al navegar a un documento y volver
 *    (useSubmayorStore — estado de sesión, sin persist).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Landmark,
} from 'lucide-react';
import { cn, formatLabeledCurrency } from '@/lib/utils';
import { useAuthStore, useUIStore } from '@/store';
import { useSubmayorStore } from '@/store/submayor-store';
import { toast } from 'sonner';
import { havanaNow, toDateInputValue } from '@/lib/sales-dashboard/periods';
import { fetchSubledger } from './submayor-api';
import { SubledgerTable } from './SubledgerTable';
import { EntryDetailDialog } from './EntryDetailDialog';
import {
  exportSubledgerExcel,
  exportSubledgerPdf,
  fetchAllSubledgerRows,
} from './subledger-exporters';
import type {
  SubledgerCategoriaCatalog,
  SubledgerData,
  SubledgerFilters,
  SubledgerTipoCatalog,
} from './types';

const PAGE_SIZE = 50;

const pad2 = (n: number): string => String(n).padStart(2, '0');
const todayYMD = (): string => toDateInputValue(havanaNow());
const firstOfMonthYMD = (): string => {
  const t = todayYMD();
  return `${t.slice(0, 7)}-01`;
};

function defaultFilters(activeStoreId: string): SubledgerFilters {
  return {
    storeId: activeStoreId,
    from: firstOfMonthYMD(),
    to: todayYMD(),
    tipos: [],
    evento: '',
    estado: '',
    categoria: '',
    moneda: '',
    docRef: '',
    busqueda: '',
  };
}

const EVENTOS = [
  { value: '', label: 'Todos los eventos' },
  { value: 'reconocimiento', label: 'Reconocimiento' },
  { value: 'pago', label: 'Pago' },
  { value: 'anulacion', label: 'Anulación' },
  { value: 'apertura', label: 'Apertura' },
  { value: 'ajuste_manual', label: 'Ajuste manual' },
];

const ESTADOS = [
  { value: '', label: 'Todos los estados' },
  { value: 'posted', label: 'Contabilizados' },
  { value: 'reversed', label: 'Reversados' },
];

const MONEDAS = [
  { value: '', label: 'Todas las monedas' },
  { value: 'CUP', label: 'CUP' },
  { value: 'USD', label: 'USD' },
  { value: 'EUR', label: 'EUR' },
  { value: 'MLC', label: 'MLC' },
];

const selectCls =
  'h-11 rounded-lg border border-border bg-background px-2.5 text-xs font-bold outline-none min-h-[44px] max-w-full';

export default function SubledgerView() {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const setCurrentView = useUIStore((s) => s.setCurrentView);
  const savedFilters = useSubmayorStore((s) => s.filters);
  const setSavedFilters = useSubmayorStore((s) => s.setFilters);
  const clearSavedFilters = useSubmayorStore((s) => s.clearFilters);

  const activeStoreId = user?.activeStoreId ?? '';

  // Borradores de filtros (se aplican con «Consultar» — patrón de la vista).
  const [draft, setDraft] = useState<SubledgerFilters>(
    () => savedFilters ?? defaultFilters(activeStoreId),
  );
  // Filtros APLICADOS: los consume la consulta y se conservan en el store.
  const [applied, setApplied] = useState<SubledgerFilters>(
    () => savedFilters ?? defaultFilters(activeStoreId),
  );

  const [data, setData] = useState<SubledgerData | null>(null);
  const [rows, setRows] = useState<SubledgerData['filas']>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entryOpen, setEntryOpen] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Catálogos de filtros (llegan con la primera página del submayor).
  const tiposCatalog: SubledgerTipoCatalog[] = data?.tipos_disponibles ?? [];
  const categoriasCatalog: SubledgerCategoriaCatalog[] = data?.categorias_disponibles ?? [];

  /** Tiendas accesibles del usuario (membresías → legacy stores). */
  const stores = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    for (const m of user?.memberships ?? []) {
      if (m.store_id && m.store?.name) out.push({ id: m.store_id, name: m.store.name });
    }
    const legacy = (user as unknown as { stores?: { id: string; name: string }[] } | undefined)?.stores ?? [];
    for (const s of legacy) {
      if (s?.id && !out.some((o) => o.id === s.id)) out.push({ id: s.id, name: s.name });
    }
    if (activeStoreId && !out.some((o) => o.id === activeStoreId)) {
      out.push({ id: activeStoreId, name: 'Tienda activa' });
    }
    return out;
  }, [user, activeStoreId]);

  const storeName = useMemo(
    () => stores.find((s) => s.id === applied.storeId)?.name ?? 'Tienda',
    [stores, applied.storeId],
  );

  const tiposLabel = useMemo(() => {
    if (applied.tipos.length === 0) return 'Todos los tipos';
    const names = applied.tipos.map(
      (code) => tiposCatalog.find((t) => t.code === code)?.name ?? code,
    );
    return names.length <= 2 ? names.join(' + ') : `${names.slice(0, 2).join(' + ')} (+${names.length - 2})`;
  }, [applied.tipos, tiposCatalog]);

  const categoriaNombre = useMemo(
    () =>
      applied.categoria
        ? categoriasCatalog.find((c) => c.code === applied.categoria)
          ? `${applied.categoria} · ${categoriasCatalog.find((c) => c.code === applied.categoria)!.name}`
          : applied.categoria
        : undefined,
    [applied.categoria, categoriasCatalog],
  );

  const load = useCallback(
    async (filters: SubledgerFilters, offset: number) => {
      if (offset === 0) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const page = await fetchSubledger(filters, PAGE_SIZE, offset, token);
        setData(page);
        setRows((prev) => (offset === 0 ? page.filas ?? [] : [...prev, ...(page.filas ?? [])]));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Error al consultar el submayor');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [token],
  );

  // Primera carga automática (default mes en curso o filtros conservados).
  useEffect(() => {
    if (!activeStoreId) return;
    void load(applied, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** «Consultar»: valida, aplica los borradores y conserva la selección. */
  const consultar = useCallback(() => {
    if (!draft.storeId) {
      toast.error('Selecciona una tienda (membresía) para consultar');
      return;
    }
    if (!draft.from || !draft.to) {
      toast.error('Indica un período válido (desde/hasta)');
      return;
    }
    if (draft.from > draft.to) {
      toast.error('El período es inválido: la fecha inicial es posterior a la final');
      return;
    }
    setApplied(draft);
    setSavedFilters(draft);
    void load(draft, 0);
  }, [draft, load, setSavedFilters]);

  /** «Restablecer»: vuelve al estado inicial (mes en curso, sin filtros). */
  const restablecer = useCallback(() => {
    const fresh = defaultFilters(activeStoreId || draft.storeId);
    setDraft(fresh);
    clearSavedFilters();
    setApplied(fresh);
    void load(fresh, 0);
  }, [activeStoreId, draft.storeId, load, clearSavedFilters]);

  const verMas = useCallback(() => {
    void load(applied, rows.length);
  }, [applied, rows.length, load]);

  // Exportación: TODAS las filas de los filtros APLICADOS (no las visibles).
  const exportCtx = useMemo(
    () => ({ storeName, tiposLabel, filters: applied, categoriaNombre }),
    [storeName, tiposLabel, applied, categoriaNombre],
  );

  const handleExportExcel = useCallback(async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const result = await fetchAllSubledgerRows(applied, token);
      await exportSubledgerExcel(result, exportCtx);
      toast.success(
        `Excel generado: ${result.filas.length} de ${result.data.indicadores.movimientos} partidas (hojas Submayor + Resumen)`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al exportar a Excel');
    } finally {
      setExportingExcel(false);
    }
  }, [applied, token, exportCtx, exportingExcel]);

  const handleExportPdf = useCallback(async () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const result = await fetchAllSubledgerRows(applied, token);
      await exportSubledgerPdf(result, exportCtx);
      toast.success(
        `PDF generado: ${result.filas.length} partidas (${applied.from} — ${applied.to})`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Error al generar el PDF');
    } finally {
      setExportingPdf(false);
    }
  }, [applied, token, exportCtx, exportingPdf]);

  const toggleTipo = useCallback((code: string) => {
    setDraft((d) => ({
      ...d,
      tipos: d.tipos.includes(code) ? d.tipos.filter((t) => t !== code) : [...d.tipos, code],
    }));
  }, []);

  const ind = data?.indicadores;
  const total = data?.total ?? 0;
  const canExport = !!data && !loading && (ind?.movimientos ?? 0) > 0;

  // Sin tienda activa/membresías: mensaje canónico del repo.
  if (!activeStoreId && stores.length === 0) {
    return (
      <div className="w-full max-w-7xl mx-auto p-4">
        <div className="flex flex-col items-center justify-center py-20 gap-4 text-center bg-card border border-border rounded-2xl">
          <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center">
            <Landmark className="w-8 h-8 text-muted-foreground" />
          </div>
          <div className="max-w-md space-y-1">
            <h2 className="text-lg font-black uppercase tracking-tight text-foreground">
              Submayor Contable
            </h2>
            <p className="text-xs text-muted-foreground">
              Selecciona una tienda activa para consultar su submayor. El motor de partida doble
              genera la información por tienda.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1400px] mx-auto space-y-4 p-4" data-testid="submayor-view">
      {/* Encabezado */}
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => setCurrentView('financial-statements')}
          title="Volver a Estados Financieros (los filtros de esta consulta se conservan)"
          aria-label="Volver a Estados Financieros"
          data-testid="volver-estados-financieros"
          className="rounded-xl border border-border p-2.5 hover:bg-muted transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-4.5 h-4.5" />
        </button>
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-success flex items-center justify-center shrink-0">
          <BookOpen className="w-7 h-7 text-white" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tighter text-foreground truncate">
            Submayor Contable por Movimientos
          </h1>
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mt-0.5">
            Estados Financieros · Motor de partida doble · Consulta y auditoría
          </p>
        </div>
      </div>

      {/* Filtros (FASE 2.A) */}
      <div className="rounded-xl border border-border bg-card p-3 sm:p-4 shadow-sm" data-testid="submayor-filtros">
        <div className="flex flex-col gap-3">
          {/* Tipos documentales: criterio principal (chips multi-selección) */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              Tipo de movimiento (criterio principal — combinable)
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipos de movimiento">
              <button
                type="button"
                onClick={() => setDraft((d) => ({ ...d, tipos: [] }))}
                aria-pressed={draft.tipos.length === 0}
                className={cn(
                  'h-10 px-3 rounded-lg border text-xs font-black uppercase tracking-wide transition-all min-h-[40px]',
                  draft.tipos.length === 0
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted',
                )}
                data-testid="chip-tipo-todos"
              >
                Todos los tipos
              </button>
              {tiposCatalog.map((t) => {
                const selected = draft.tipos.includes(t.code);
                return (
                  <button
                    key={t.code}
                    type="button"
                    onClick={() => toggleTipo(t.code)}
                    aria-pressed={selected}
                    title={t.name}
                    className={cn(
                      'h-10 px-3 rounded-lg border text-xs font-black uppercase tracking-wide transition-all min-h-[40px]',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-muted',
                    )}
                    data-testid={`chip-tipo-${t.code}`}
                  >
                    {t.name}
                  </button>
                );
              })}
              {/* Catálogo aún no cargado pero selección previa conservada. */}
              {draft.tipos
                .filter((code) => !tiposCatalog.some((t) => t.code === code))
                .map((code) => (
                  <span
                    key={code}
                    className="h-10 px-3 rounded-lg border border-primary bg-primary/10 text-primary text-xs font-black uppercase tracking-wide flex items-center"
                  >
                    {code}
                  </span>
                ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            {/* Tienda (membresías del usuario; el gate real vive en el RPC) */}
            {stores.length > 1 && (
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tienda</span>
                <select
                  value={draft.storeId}
                  onChange={(e) => setDraft((d) => ({ ...d, storeId: e.target.value }))}
                  className={selectCls}
                  aria-label="Tienda a consultar"
                  data-testid="filtro-tienda"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Desde</span>
              <input
                type="date"
                value={draft.from}
                max={todayYMD()}
                onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                className={selectCls}
                aria-label="Fecha inicial"
                data-testid="filtro-desde"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Hasta</span>
              <input
                type="date"
                value={draft.to}
                max={todayYMD()}
                onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                className={selectCls}
                aria-label="Fecha final"
                data-testid="filtro-hasta"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Estado</span>
              <select
                value={draft.estado}
                onChange={(e) => setDraft((d) => ({ ...d, estado: e.target.value as SubledgerFilters['estado'] }))}
                className={selectCls}
                aria-label="Estado de contabilización"
                data-testid="filtro-estado"
              >
                {ESTADOS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Evento</span>
              <select
                value={draft.evento}
                onChange={(e) => setDraft((d) => ({ ...d, evento: e.target.value }))}
                className={selectCls}
                aria-label="Evento del asiento"
                data-testid="filtro-evento"
              >
                {EVENTOS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Moneda original</span>
              <select
                value={draft.moneda}
                onChange={(e) => setDraft((d) => ({ ...d, moneda: e.target.value }))}
                className={selectCls}
                aria-label="Moneda original del documento"
                data-testid="filtro-moneda"
              >
                {MONEDAS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Cuenta o clasificación</span>
              <select
                value={draft.categoria}
                onChange={(e) => setDraft((d) => ({ ...d, categoria: e.target.value }))}
                className={selectCls}
                aria-label="Cuenta o clasificación contable"
                data-testid="filtro-categoria"
              >
                <option value="">Todas las cuentas</option>
                {categoriasCatalog.map((c) => (
                  <option key={c.code} value={c.code}>{c.code} · {c.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Documento / referencia</span>
              <input
                type="search"
                value={draft.docRef}
                onChange={(e) => setDraft((d) => ({ ...d, docRef: e.target.value }))}
                placeholder="Nº o ID del documento"
                className={cn(selectCls, 'w-44')}
                aria-label="Documento o referencia"
                data-testid="filtro-doc-ref"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Concepto / búsqueda</span>
              <input
                type="search"
                value={draft.busqueda}
                onChange={(e) => setDraft((d) => ({ ...d, busqueda: e.target.value }))}
                placeholder="Concepto, descripción o asiento"
                className={cn(selectCls, 'w-52')}
                aria-label="Búsqueda por concepto"
                data-testid="filtro-busqueda"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={consultar}
                className="h-11 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-black uppercase tracking-wide hover:opacity-90 transition-all min-h-[44px] flex items-center gap-1.5"
                data-testid="btn-consultar-submayor"
              >
                <Search className="w-3.5 h-3.5" /> Consultar
              </button>
              <button
                type="button"
                onClick={restablecer}
                className="h-11 px-3 rounded-lg border border-border text-xs font-black uppercase tracking-wide text-muted-foreground hover:bg-muted transition-all min-h-[44px] flex items-center gap-1.5"
                data-testid="btn-restablecer-submayor"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restablecer
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="font-bold">{storeName}</span>
            <span aria-hidden>·</span>
            <span>Período: {applied.from} — {applied.to}</span>
            <span aria-hidden>·</span>
            <span>{tiposLabel}</span>
            <span aria-hidden>·</span>
            <span>Generación contable: {data?.generacion?.code ?? '—'}</span>
            <span aria-hidden>·</span>
            <span>Importes en CUP (moneda contable); la moneda original se muestra por línea</span>
          </div>
        </div>
      </div>

      {/* Indicadores (FASE 6) */}
      {ind && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5" data-testid="submayor-indicadores">
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Partidas</p>
            <p className="text-lg font-black tabular-nums text-foreground" data-testid="ind-movimientos">{ind.movimientos}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Asientos</p>
            <p className="text-lg font-black tabular-nums text-foreground" data-testid="ind-asientos">{ind.asientos}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Debe</p>
            <p className="text-sm font-black tabular-nums text-foreground break-all" data-testid="ind-debe">{formatLabeledCurrency(ind.debe, 'CUP')}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Haber</p>
            <p className="text-sm font-black tabular-nums text-foreground break-all" data-testid="ind-haber">{formatLabeledCurrency(ind.haber, 'CUP')}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Diferencia D − H</p>
            <p
              className={cn('text-sm font-black tabular-nums break-all', Math.abs(ind.diferencia) > 0.01 ? 'text-destructive' : 'text-foreground')}
              data-testid="ind-diferencia"
            >
              {formatLabeledCurrency(ind.diferencia, 'CUP')}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Equilibrio / incidencias</p>
            <p className="text-sm font-black tabular-nums" data-testid="ind-equilibrio">
              <span className={ind.asientos_desequilibrados > 0 ? 'text-destructive' : 'text-success'}>
                {ind.asientos_equilibrados} ✓
              </span>
              {ind.asientos_desequilibrados > 0 && (
                <span className="text-destructive"> · {ind.asientos_desequilibrados} desequilibrados</span>
              )}
            </p>
            {ind.con_incidencias > 0 && (
              <p className="text-[11px] font-bold text-warning" data-testid="ind-incidencias">
                {ind.con_incidencias} documento(s) con contabilización pendiente
              </p>
            )}
          </div>
          {data?.saldo_inicial != null && (
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 col-span-2 sm:col-span-3 lg:col-span-6">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Submayor de la cuenta {categoriaNombre ?? applied.categoria} (naturaleza {data.clase_categoria})
              </p>
              <div className="flex flex-wrap gap-x-8 gap-y-1 mt-1">
                <p className="text-xs font-black tabular-nums">
                  Saldo inicial: {formatLabeledCurrency(data.saldo_inicial, 'CUP')}
                </p>
                <p className="text-xs font-black tabular-nums">
                  Saldo final: {formatLabeledCurrency(data.saldo_final ?? 0, 'CUP')}
                </p>
              </div>
            </div>
          )}
          {(data?.monedas?.length ?? 0) > 1 && (
            <div className="rounded-xl border border-border bg-card p-3 col-span-2 sm:col-span-3 lg:col-span-6" data-testid="submayor-monedas">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Desglose por moneda original (importes nominales — las monedas no se suman entre sí)
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-1 mt-1">
                {data!.monedas.map((mm) => (
                  <p key={mm.moneda} className="text-xs font-bold tabular-nums">
                    <span className="font-black">{mm.moneda}</span>: {mm.movimientos} mov. ·{' '}
                    {formatLabeledCurrency(mm.importe, mm.moneda)} nominal ·{' '}
                    {formatLabeledCurrency(mm.importe_cup, 'CUP')} contable
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Resultados */}
      {loading && (
        <div className="flex items-center justify-center gap-2 py-14 text-muted-foreground" data-testid="submayor-cargando">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-xs font-bold uppercase tracking-widest">Consultando el submayor…</span>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center space-y-3" data-testid="submayor-error">
          <p className="text-xs text-destructive font-bold">{error}</p>
          <button
            type="button"
            onClick={() => void load(applied, 0)}
            className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-widest text-primary hover:underline min-h-[36px]"
          >
            <RefreshCw className="w-3 h-3" /> Reintentar
          </button>
        </div>
      )}

      {!loading && !error && rows.length === 0 && (
        <div className="rounded-xl border border-border bg-card p-10 text-center space-y-2" data-testid="submayor-vacio">
          <BookOpen className="w-8 h-8 text-muted-foreground mx-auto" />
          <p className="text-sm font-black text-foreground">Sin movimientos con los filtros aplicados</p>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            No hay partidas contables para {tiposLabel.toLowerCase()} en el período {applied.from} — {applied.to}
            {applied.categoria ? ' con la cuenta seleccionada' : ''}. Amplía el rango de fechas, cambia el tipo de
            movimiento o restablece los filtros.
          </p>
        </div>
      )}

      {!loading && !error && rows.length > 0 && (
        <>
          <SubledgerTable rows={rows} onOpenEntry={(entryId) => setEntryOpen(entryId)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground tabular-nums" data-testid="submayor-contador">
              {rows.length} de {total} partida{total !== 1 ? 's' : ''} · {data?.total_asientos ?? 0} asiento
              {(data?.total_asientos ?? 0) !== 1 ? 's' : ''}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={!canExport || exportingPdf}
                title="Reporte PDF profesional con TODAS las partidas del filtro activo (identidad, período, Debe/Haber, contrapartidas, totales y comprobación de partida doble)"
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-muted-foreground hover:bg-muted transition-colors min-h-[38px] disabled:opacity-50 disabled:cursor-not-allowed"
                data-testid="btn-export-pdf-submayor"
              >
                {exportingPdf ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                Exportar PDF
              </button>
              <button
                type="button"
                onClick={() => void handleExportExcel()}
                disabled={!canExport || exportingExcel}
                title="Excel con TODAS las partidas del filtro activo (hojas Submayor + Resumen)"
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-muted-foreground hover:bg-muted transition-colors min-h-[38px] disabled:opacity-50 disabled:cursor-not-allowed"
                data-testid="btn-export-excel-submayor"
              >
                {exportingExcel ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileSpreadsheet className="w-3 h-3" />}
                Exportar Excel
              </button>
              {rows.length < total && (
                <button
                  type="button"
                  onClick={verMas}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-widest text-primary hover:underline disabled:opacity-50 min-h-[38px]"
                  data-testid="btn-ver-mas-submayor"
                >
                  {loadingMore ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  Ver más
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Detalle de asiento (FASE 3) */}
      <EntryDetailDialog open={!!entryOpen} onClose={() => setEntryOpen(null)} entryId={entryOpen ?? undefined} />
    </div>
  );
}
