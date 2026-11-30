'use client';

/**
 * CP-FIN-SUBMAYOR-001 (FASE 3 y FASE 5) — Detalle de asiento contable.
 *
 * Componente REUTILIZABLE (un solo mecanismo, sin un modal por módulo):
 *  · Modo asiento: abre directamente un entry_id (submayor, drilldown de
 *    categoría, relacionados).
 *  · Modo documento: dada la tienda + tipo + id del documento operativo,
 *    consulta los asientos que generó (fin_get_entries_for_document) y:
 *      - 0 asientos  → estado explícito «Sin contabilización registrada»
 *        (sin regla activa, sin efectos o error reprocesable — NUNCA se
 *        inventa un asiento).
 *      - 1 asiento   → abre su detalle.
 *      - varios      → selector interno (evento + fecha) para inspeccionar
 *        cada uno (reconocimiento, pagos, anulaciones).
 *
 * Muestra el encabezado del asiento, TODAS las partidas (ninguna oculta),
 * la comprobación de partida doble (Debe/Haber/diferencia/equilibrio con
 * tolerancia 0,01 — un asiento desequilibrado NUNCA se presenta como
 * correcto), la regla del motor que lo originó (versión, vigencia, notas,
 * snapshot de plantillas) y los asientos relacionados del mismo documento y
 * de la cadena de reversión. Consulta de solo lectura: sin edición (las
 * correcciones son asientos compensatorios por diseño del motor).
 *
 * Overlay propio del repo (patrón ExportPeriodDialog): sin modales nativos
 * ni alertas del navegador; Escape cierra.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  ExternalLink,
  Loader2,
  RefreshCw,
  Scale,
  X,
} from 'lucide-react';
import { cn, formatLabeledCurrency } from '@/lib/utils';
import { useAuthStore } from '@/store';
import { toast } from 'sonner';
import { fetchEntriesForDocument, fetchEntryDetail } from './submayor-api';
import { openOriginDocument } from './origin-navigation';
import {
  subledgerEventLabel,
  type DocumentEntrySummary,
  type EntryDetailData,
} from './types';

export interface EntryDetailDialogProps {
  open: boolean;
  onClose: () => void;
  /** Modo asiento: identificador real del asiento a inspeccionar. */
  entryId?: string;
  /** Modo documento: asientos generados por este documento operativo. */
  document?: {
    storeId: string;
    documentType: string;
    documentId: string;
    /** Etiqueta del documento para el encabezado (ej: nº de recepción). */
    label?: string;
  };
}

const RELACION_LABELS: Record<string, string> = {
  mismo_documento: 'Mismo documento (otro evento)',
  reversa_de: 'Reversa de este asiento (origen)',
  reversado_por: 'Reversado por',
};

function Field({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className={cn('text-xs font-bold text-foreground break-words', mono && 'font-mono')}>{value ?? '—'}</p>
    </div>
  );
}

export function EntryDetailDialog({ open, onClose, entryId, document }: EntryDetailDialogProps) {
  const token = useAuthStore((s) => s.token);
  const [detail, setDetail] = useState<EntryDetailData | null>(null);
  const [docEntries, setDocEntries] = useState<DocumentEntrySummary[] | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Reintento del modo documento (vuelve a ejecutar la consulta). */
  const [retryKey, setRetryKey] = useState(0);

  const loadEntry = useCallback(
    async (id: string) => {
      setLoading(true);
      setError(null);
      try {
        const d = await fetchEntryDetail(id, token);
        setDetail(d);
        setSelectedEntryId(id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Error al cargar el asiento');
        setDetail(null);
      } finally {
        setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    if (!open) {
      setDetail(null);
      setDocEntries(null);
      setSelectedEntryId(null);
      setError(null);
      return;
    }
    let cancelled = false;
    (async () => {
      if (entryId) {
        await loadEntry(entryId);
        return;
      }
      if (!document) return;
      setLoading(true);
      setError(null);
      try {
        const entries = await fetchEntriesForDocument(
          document.storeId,
          document.documentType,
          document.documentId,
          token,
        );
        if (cancelled) return;
        setDocEntries(entries ?? []);
        if ((entries ?? []).length === 1) {
          await loadEntry(entries[0].entry_id);
        } else {
          setLoading(false);
        }
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Error al consultar la contabilización');
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // retryKey reintenta la consulta del modo documento tras un error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entryId, document, loadEntry, token, retryKey]);

  // Escape cierra (patrón accesible, sin confirmaciones improvisadas).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const a = detail?.asiento;
  const comp = detail?.comprobacion;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/50 p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Detalle de asiento contable"
      data-testid="dialog-detalle-asiento"
    >
      <div className="w-full max-w-4xl rounded-2xl border border-border bg-card shadow-xl my-4">
        {/* Barra superior */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 sm:px-5 py-3.5 sticky top-0 bg-card rounded-t-2xl z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <BookOpen className="w-4.5 h-4.5 text-primary" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black uppercase tracking-tight text-foreground truncate">
                Contabilización del motor de partida doble
              </h2>
              <p className="text-[11px] text-muted-foreground truncate">
                {a ? `${a.document_type_name ?? a.document_type} · ${subledgerEventLabel(a.event)}` : (document?.label ?? 'Consulta de asiento')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg p-2 hover:bg-muted transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
            data-testid="cerrar-detalle-asiento"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-5">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground" data-testid="detalle-asiento-cargando">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="text-xs font-bold uppercase tracking-widest">Consultando el asiento…</span>
            </div>
          )}

          {!loading && error && (
            <div className="py-6 text-center space-y-3" data-testid="detalle-asiento-error">
              <p className="text-xs text-destructive font-bold">{error}</p>
              <button
                type="button"
                onClick={() => (entryId ? void loadEntry(entryId) : setRetryKey((k) => k + 1))}
                className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-widest text-primary hover:underline min-h-[36px]"
              >
                <RefreshCw className="w-3 h-3" /> Reintentar
              </button>
            </div>
          )}

          {/* Modo documento: sin contabilización registrada (hecho explícito) */}
          {!loading && !error && !detail && docEntries && docEntries.length === 0 && (
            <div className="rounded-xl border border-border bg-muted/30 p-6 text-center space-y-2" data-testid="detalle-asiento-sin-contabilizacion">
              <Scale className="w-8 h-8 text-muted-foreground mx-auto" />
              <p className="text-sm font-black text-foreground">Sin contabilización registrada</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Este documento no generó asientos en la generación contable activa. Puede ocurrir cuando el tipo
                documental no tiene regla activa, cuando la operación no produce efectos económicos (p. ej. una
                transferencia interna) o cuando el intento quedó registrado como incidencia reprocesable en la
                Configuración de Documentos.
              </p>
            </div>
          )}

          {/* Modo documento con varios asientos: selector (reconocimiento, pagos, anulación) */}
          {!loading && !error && docEntries && docEntries.length > 1 && !detail && (
            <div className="space-y-3" data-testid="detalle-asiento-selector">
              <p className="text-xs font-bold text-muted-foreground">
                Este documento generó {docEntries.length} asientos. Selecciona cuál inspeccionar:
              </p>
              <div className="grid gap-2">
                {docEntries.map((en) => (
                  <button
                    key={en.entry_id}
                    type="button"
                    onClick={() => void loadEntry(en.entry_id)}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-3 text-left hover:bg-muted transition-colors min-h-[52px]"
                    data-testid={`selector-asiento-${en.event}`}
                  >
                    <span className="text-xs font-black uppercase tracking-wide text-foreground">
                      {subledgerEventLabel(en.event)}
                      <span className="ml-2 font-mono font-bold text-muted-foreground normal-case">
                        {en.economic_date}
                      </span>
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      Debe {formatLabeledCurrency(en.total_debe, 'CUP')} · Haber {formatLabeledCurrency(en.total_haber, 'CUP')}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Detalle del asiento */}
          {!loading && detail && a && comp && (
            <>
              {/* Encabezado del asiento */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3" data-testid="detalle-asiento-encabezado">
                <Field label="Identificador del asiento" value={<span className="font-mono">{a.id.slice(0, 13)}…</span>} />
                <Field label="Fecha contable" value={a.economic_date} />
                <Field label="Tipo de movimiento" value={a.document_type_name ?? a.document_type} />
                <Field label="Evento" value={subledgerEventLabel(a.event)} />
                <Field label="Tienda" value={a.store_name || '—'} />
                <Field label="Moneda contable" value="CUP" />
                <Field label="Documento de origen" value={a.document_number ?? (a.document_id ? `ID ${a.document_id.slice(0, 8)}…` : 'Sin documento (apertura/ajuste)')} mono={!a.document_number} />
                <Field label="Estado" value={a.status === 'reversed' ? 'Reversado' : a.event === 'anulacion' ? 'Anulación (compensatorio)' : 'Contabilizado'} />
                <div className="col-span-2 sm:col-span-3 lg:col-span-4">
                  <Field label="Descripción del movimiento" value={a.description ?? '—'} />
                </div>
              </div>

              {/* Partidas del asiento (TODAS — sin ocultar) */}
              <div className="overflow-x-auto rounded-xl border border-border/60" data-testid="detalle-asiento-partidas">
                <table className="w-full text-xs min-w-[560px]">
                  <thead className="bg-muted/50">
                    <tr className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      <th className="px-3 py-2 text-left">Cuenta o clasificación</th>
                      <th className="px-3 py-2 text-left">Descripción</th>
                      <th className="px-3 py-2 text-left">Moneda original</th>
                      <th className="px-3 py-2 text-right">Debe (CUP)</th>
                      <th className="px-3 py-2 text-right">Haber (CUP)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {detail.partidas.map((p) => (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className="font-mono font-bold">{p.category_code}</span>
                          {p.category_name && (
                            <span className="block text-[10px] text-muted-foreground">{p.category_name}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground max-w-[260px] truncate" title={p.description ?? ''}>
                          {(p.description ?? '').trim() || '—'}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                          {p.currency_origin && p.currency_origin !== 'CUP'
                            ? p.amount_origin != null
                              ? formatLabeledCurrency(p.amount_origin, p.currency_origin)
                              : `${p.currency_origin} (no registrado)`
                            : '—'}
                        </td>
                        <td className={cn('px-3 py-2 text-right tabular-nums font-bold whitespace-nowrap', p.sense === 'debito' ? 'text-foreground' : 'text-muted-foreground')}>
                          {p.sense === 'debito' ? formatLabeledCurrency(p.amount_cup, 'CUP') : '—'}
                        </td>
                        <td className={cn('px-3 py-2 text-right tabular-nums font-bold whitespace-nowrap', p.sense === 'credito' ? 'text-foreground' : 'text-muted-foreground')}>
                          {p.sense === 'credito' ? formatLabeledCurrency(p.amount_cup, 'CUP') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Comprobación de partida doble */}
              <div
                className={cn(
                  'rounded-xl border p-4 grid grid-cols-2 sm:grid-cols-4 gap-3',
                  comp.equilibrado ? 'border-success/40 bg-success/5' : 'border-destructive/40 bg-destructive/5',
                )}
                data-testid="detalle-asiento-comprobacion"
              >
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Debe</p>
                  <p className="text-sm font-black tabular-nums text-foreground">{formatLabeledCurrency(comp.total_debe, 'CUP')}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Haber</p>
                  <p className="text-sm font-black tabular-nums text-foreground">{formatLabeledCurrency(comp.total_haber, 'CUP')}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Diferencia</p>
                  <p className="text-sm font-black tabular-nums text-foreground">{formatLabeledCurrency(comp.diferencia, 'CUP')}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Estado de equilibrio</p>
                  <p
                    className={cn('text-sm font-black', comp.equilibrado ? 'text-success' : 'text-destructive')}
                    data-testid="estado-equilibrio-asiento"
                  >
                    {comp.equilibrado ? 'EQUILIBRADO' : 'DESEQUILIBRADO'}
                  </p>
                </div>
                {!comp.equilibrado && (
                  <p className="col-span-2 sm:col-span-4 text-[11px] font-bold text-destructive">
                    La suma del Debe NO coincide con la del Haber: este asiento no debe presentarse como una
                    contabilización correcta (la tolerancia del motor es 0,01 CUP). Repórtelo como incidencia.
                  </p>
                )}
              </div>

              {/* Origen y regla del motor */}
              <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-3" data-testid="detalle-asiento-origen">
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  Origen de la contabilización
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <Field
                    label="Regla del motor"
                    value={a.regla ? `v${a.regla.version} (${a.regla.status})${a.regla.ambito_tienda ? ' · ámbito tienda' : ' · global'}` : 'No registrada'}
                  />
                  <Field label="Vigencia de la regla" value={a.regla?.effective_from ?? '—'} />
                  <Field label="Generación contable" value={a.generacion?.code ?? '—'} />
                  <Field label="Documento/evento que la disparó" value={`${a.document_type} · ${subledgerEventLabel(a.event)}`} />
                  <Field label="Fecha y hora de generación" value={(a.posted_at ?? '').slice(0, 19).replace('T', ' ')} />
                  <Field label="Registro original" value={a.document_id ? `ID ${a.document_id.slice(0, 13)}…` : 'Sin documento (apertura/ajuste manual)'} mono />
                </div>
                {a.regla?.notes && (
                  <p className="text-[11px] text-muted-foreground">Notas de la regla: {a.regla.notes}</p>
                )}
              </div>

              {/* Asientos relacionados (misma operación / reversión) */}
              {detail.relacionados.length > 0 && (
                <div className="space-y-2" data-testid="detalle-asiento-relacionados">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Asientos relacionados de la misma operación
                  </p>
                  <div className="grid gap-2">
                    {detail.relacionados.map((r) => (
                      <button
                        key={`${r.relacion}-${r.entry_id}`}
                        type="button"
                        onClick={() => void loadEntry(r.entry_id)}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5 text-left hover:bg-muted transition-colors min-h-[48px]"
                        data-testid={`relacionado-${r.relacion}`}
                        title="Inspeccionar este asiento relacionado"
                      >
                        <span className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-foreground">
                          <ArrowLeftRight className="w-3.5 h-3.5 text-primary" />
                          {RELACION_LABELS[r.relacion] ?? r.relacion}
                          <span className="font-mono font-bold text-muted-foreground normal-case">{r.economic_date}</span>
                          <span className="font-normal text-muted-foreground normal-case">{subledgerEventLabel(r.event)}</span>
                        </span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          D {formatLabeledCurrency(r.total_debe, 'CUP')} · H {formatLabeledCurrency(r.total_haber, 'CUP')}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Trazabilidad al documento original (FASE 4) */}
              {a.document_id && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
                  <p className="text-[11px] text-muted-foreground max-w-md">
                    Camino de auditoría: Submayor → Movimiento → Contabilización → Documento original. Los filtros
                    del submayor se conservan al volver.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      openOriginDocument({ documentType: a.document_type, documentId: a.document_id });
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-background px-3 py-2 text-[11px] font-black uppercase tracking-wider text-primary hover:bg-primary/10 transition-colors min-h-[40px]"
                    data-testid="ver-documento-origen-asiento"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Ver documento
                  </button>
                </div>
              )}

              <p className="text-[10px] text-muted-foreground text-center">
                Consulta de solo lectura: las correcciones contables se realizan mediante reversos o movimientos
                compensatorios, por diseño del motor.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
