'use client';

/**
 * CP-CYCLE5-FINAL-CLOSURE-001 · Conciliación — Bloque 4 «Cobertura contable
 * por tipo documental» (integración de la RPC fin_coverage_report ·
 * CP-MASTER-001 P3 en los reportes de gestión).
 *
 * Responde de forma permanente a: ¿todo documento terminal del período llegó
 * realmente al mayor contable de la generación activa? El motor devuelve, por
 * tipo documental: universo operativo, asientos posted (activa vs superseded),
 * sin asiento, reversados, errores de contabilización pendientes y SKIP
 * resueltos. El cliente SOLO agrega totales y etiquetas — ningún cálculo
 * contable se duplica en frontend (requisito de la misión).
 *
 * Consumo: RPC `fin_coverage_report` vía el cliente Supabase de sesión
 (mismo patrón canónico del bloque hermano FinDocumentConfigAlert — la
 * sesión de usuario del cliente lleva el JWT y el gate fail-closed de la
 * función evalúa is_admin()/can_manage_store_as(auth.uid(), store)).
 * Recarga automática al cambiar tienda, período o refreshKey («Actualizar»
 * global); la consulta es solo lectura (STABLE) y barata: auto-carga aquí no
 * contradice el modelo bajo demanda de la matriz pesada de conciliación.
 *
 * Sin pantalla aislada: vive como bloque centralizado de la pestaña
 * Conciliación, visible en todos sus estados, tras Valoración, Caja física y
 * Configuración pendiente. Exportación CSV client-side (BOM UTF-8) con los
 * datos EXACTOS del RPC — sin re-render ni recálculo.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ClipboardCheck, Download, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabaseClient';
import type { FinCoverageRow, FinCoverageSummary } from './types';

interface FinCoverageBlockProps {
  storeId: string;
  /** Período consultado (mismos filtros de la pestaña: created_at del documento). */
  from: string;
  to: string;
  /** Cambia con «Actualizar» global: re-consulta. */
  refreshKey: number;
}

/**
 * Etiquetas legibles por código de tipo documental. Nombres EXACTOS del
 * catálogo fin_document_types de producción (consulta en vivo 2026-11-30);
 * cualquier código nuevo/ajeno se muestra tal cual — no se inventa semántica.
 */
const DOC_TYPE_LABELS: Record<string, string> = {
  VENTA: 'Ventas',
  DEVOLUCION_VENTA: 'Devoluciones de venta',
  RECEPCION: 'Entradas de almacén',
  VALE_SALIDA: 'Vales de salida',
  AJUSTE_INVENTARIO: 'Ajustes de inventario',
  TRANSFERENCIA: 'Transferencias entre almacenes',
  ORDEN_COMPRA: 'Órdenes de compra',
  ORDEN_PRODUCCION: 'Órdenes de producción',
  ORDEN_TRABAJO: 'Órdenes de trabajo',
  DEVOLUCION_PROV: 'Devoluciones a proveedores',
  SERVICIO_RECIBIDO: 'Servicios recibidos',
  COMISION: 'Comisiones',
  NOMINA: 'Nóminas de salario',
  FLUJO_CAJA: 'Ingresos y egresos de caja',
};

const docTypeLabel = (code: string): string => DOC_TYPE_LABELS[code] ?? code;

/** Agregación de solo lectura sobre las filas del RPC (los totales no reemplazan la fila). */
function summarize(rows: FinCoverageRow[]): FinCoverageSummary {
  let sinAsiento = 0, erroresPendientes = 0, skipsResueltos = 0,
    enSuperseded = 0, totalDocumentos = 0, tiposConBrecha = 0, filasError = 0;
  for (const r of rows) {
    if (r.universo === null) { filasError += 1; continue; } // fila ERR_ESQUEMA
    sinAsiento += r.sin_asiento ?? 0;
    erroresPendientes += r.errores_pendientes ?? 0;
    skipsResueltos += r.skips_resueltos ?? 0;
    enSuperseded += r.en_superseded ?? 0;
    totalDocumentos += r.universo;
    if ((r.sin_asiento ?? 0) > 0 || (r.errores_pendientes ?? 0) > 0) tiposConBrecha += 1;
  }
  return { sinAsiento, erroresPendientes, skipsResueltos, enSuperseded, totalDocumentos, tiposConBrecha, filasError };
}

/** CSV con BOM UTF-8 (Excel) a partir de las filas EXACTAS del RPC. */
function exportCsv(rows: FinCoverageRow[], from: string, to: string): void {
  const headers = [
    'tipo_documental', 'universo', 'con_asiento', 'en_generacion_activa',
    'en_superseded', 'sin_asiento', 'asientos_reversados',
    'errores_pendientes', 'skips_resueltos', 'ultimo_documento', 'ultimo_asiento',
  ];
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.doc_type,
      r.universo, r.con_asiento, r.en_generacion_activa, r.en_superseded,
      r.sin_asiento, r.asientos_reversados, r.errores_pendientes,
      r.skips_resueltos,
      r.ultimo_documento ?? '', r.ultimo_asiento ?? '',
    ].map((v) => (v === null ? '' : esc(String(v)))).join(','),
  );
  const csv = `\uFEFF${esc('Cobertura contable por tipo documental')} (${esc(from)} a ${esc(to)})\n${headers.join(',')}\n${lines.join('\n')}\n`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cobertura-contable_${from}_${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function FinCoverageBlock({ storeId, from, to, refreshKey }: FinCoverageBlockProps) {
  const [rows, setRows] = useState<FinCoverageRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('fin_coverage_report', {
        p_store_id: storeId,
        p_from: from,
        p_to: to,
      });
      if (rpcError) throw new Error(rpcError.message);
      setRows((data as FinCoverageRow[] | null) ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al consultar la cobertura contable');
      setRows(null);
    } finally {
      setLoading(false);
    }
  }, [storeId, from, to]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const summary = useMemo(() => (rows ? summarize(rows) : null), [rows]);
  const hayBrecha = !!summary && (summary.sinAsiento > 0 || summary.erroresPendientes > 0 || summary.filasError > 0);

  if (loading && rows === null) {
    return (
      <div className="h-[88px] rounded-xl border border-border bg-card animate-pulse" data-testid="fin-coverage-loading" />
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3" data-testid="fin-coverage-error">
        <p className="text-xs text-foreground">
          No se pudo consultar la cobertura contable: {error}
        </p>
        <button
          type="button"
          onClick={load}
          className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-border text-[11px] font-black uppercase tracking-widest hover:bg-muted"
        >
          <RefreshCw className="w-3 h-3" /> Reintentar
        </button>
      </div>
    );
  }

  if (!rows || !summary) return null;

  const periodoLabel = `Período: ${from} — ${to}`;

  return (
    <section
      className={cn(
        'rounded-xl border p-3 sm:p-4',
        hayBrecha ? 'border-warning/40 bg-warning/5' : 'border-success/30 bg-success/5',
      )}
      aria-label="Cobertura contable por tipo documental"
      data-testid="fin-coverage-block"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <ClipboardCheck className={cn('w-4 h-4 shrink-0 mt-0.5', hayBrecha ? 'text-warning' : 'text-success')} />
          <div className="min-w-0">
            <h3 className="text-xs font-black uppercase tracking-widest text-foreground">
              Cobertura contable por tipo documental
            </h3>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {periodoLabel} · Motor de partida doble · consulta solo lectura
            </p>
          </div>
        </div>
        {rows.length > 0 && (
          <button
            type="button"
            onClick={() => exportCsv(rows, from, to)}
            title="Descarga los datos exactos del informe en CSV"
            className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-border text-[11px] font-black uppercase tracking-widest hover:bg-muted transition-all"
            data-testid="fin-coverage-export"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        )}
      </div>

      {/* Resumen agregado del período (totales calculados sobre las filas del RPC) */}
      <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="fin-coverage-kpis">
        {[
          { label: 'Documentos', value: summary.totalDocumentos, tone: 'normal', testId: 'fin-coverage-kpi-universo' },
          { label: 'Sin asiento', value: summary.sinAsiento, tone: summary.sinAsiento > 0 ? 'warn' : 'ok', testId: 'fin-coverage-kpi-sin-asiento' },
          { label: 'Errores pendientes', value: summary.erroresPendientes, tone: summary.erroresPendientes > 0 ? 'bad' : 'ok', testId: 'fin-coverage-kpi-errores' },
          { label: 'Skip → asiento', value: summary.skipsResueltos, tone: 'normal', testId: 'fin-coverage-kpi-skips' },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-border bg-background px-2.5 py-1.5">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{k.label}</p>
            <p
              className={cn(
                'text-sm font-black tabular-nums',
                k.tone === 'bad' ? 'text-destructive' : k.tone === 'warn' ? 'text-warning' : 'text-foreground',
              )}
              data-testid={k.testId}
            >
              {k.value}
            </p>
          </div>
        ))}
      </div>

      {/* Tabla por tipo documental (scroll horizontal en pantallas angostas) */}
      {rows.length === 0 ? (
        <p className="mt-2.5 text-xs text-muted-foreground" data-testid="fin-coverage-empty">
          Sin documentos en estado terminal ni errores de contabilización en el período consultado.
        </p>
      ) : (
        <div className="mt-2.5 overflow-x-auto -mx-1 px-1" style={{ scrollbarWidth: 'thin' }}>
          <table className="w-full min-w-[680px] text-left border-collapse" data-testid="fin-coverage-table">
            <thead>
              <tr className="border-b border-border">
                {['Tipo documental', 'Univ.', 'Con asiento', 'Generación activa', 'Superseded', 'Sin asiento', 'Reversados', 'Errores pend.', 'Skip→asiento', 'Último documento', 'Último asiento'].map((h) => (
                  <th key={h} className="pb-1.5 pr-3 text-[10px] font-black uppercase tracking-widest text-muted-foreground whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const esError = r.universo === null;
                return (
                  <tr
                    key={r.doc_type}
                    className="border-b border-border/50 last:border-0"
                    data-testid={`fin-coverage-row-${r.doc_type}`}
                  >
                    <td className="py-1.5 pr-3 text-[11px] font-bold text-foreground whitespace-nowrap">
                      {docTypeLabel(r.doc_type)}
                      <span className="ml-1.5 text-[9px] font-normal text-muted-foreground">({r.doc_type})</span>
                    </td>
                    {esError ? (
                      <td colSpan={10} className="py-1.5 pr-3 text-[11px] text-warning" data-testid={`fin-coverage-err-${r.doc_type}`}>
                        <AlertTriangle className="inline w-3 h-3 mr-1 -mt-0.5" aria-hidden="true" />
                        {r.ultimo_documento}
                      </td>
                    ) : (
                      <>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-foreground">{r.universo}</td>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-foreground">{r.con_asiento}</td>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-foreground">{r.en_generacion_activa}</td>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-foreground">{r.en_superseded}</td>
                        <td
                          className={cn('py-1.5 pr-3 text-[11px] tabular-nums font-black', (r.sin_asiento ?? 0) > 0 ? 'text-warning' : 'text-foreground')}
                        >
                          {r.sin_asiento}
                        </td>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-muted-foreground">{r.asientos_reversados}</td>
                        <td
                          className={cn('py-1.5 pr-3 text-[11px] tabular-nums font-black', (r.errores_pendientes ?? 0) > 0 ? 'text-destructive' : 'text-muted-foreground')}
                        >
                          {r.errores_pendientes}
                        </td>
                        <td className="py-1.5 pr-3 text-[11px] tabular-nums text-muted-foreground">{r.skips_resueltos}</td>
                        <td className="py-1.5 pr-3 text-[10px] text-muted-foreground whitespace-nowrap">{r.ultimo_documento ?? '—'}</td>
                        <td className="py-1.5 pr-3 text-[10px] text-muted-foreground whitespace-nowrap">{r.ultimo_asiento ?? '—'}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
        {hayBrecha
          ? 'Los documentos «sin asiento» y los errores pendientes requieren atención: la operación quedó registrada pero no llegó al mayor contable activo (o su contabilización falló y está aislada para reproceso).'
          : 'Cobertura completa: todo documento terminal del período tiene su asiento posted en la generación activa.'}
        {summary.enSuperseded > 0 && ' Existen asientos en generaciones superseded (históricas) — la generación activa NO los contiene.'}
        {' '}Fuente: RPC fin_coverage_report (solo lectura); la consulta respeta los permisos de gestión del usuario autenticado.
      </p>
    </section>
  );
}
