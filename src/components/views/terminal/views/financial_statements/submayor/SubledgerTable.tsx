'use client';

/**
 * CP-FIN-SUBMAYOR-001 (FASE 2.B) — Tabla contable del submayor.
 *
 * Una fila por PARTIDA (las líneas de un asiento NUNCA se colapsan: un
 * mismo asiento muestra todas sus cuentas). El asiento agrupa visualmente
 * sus partidas (borde superior + referencia en la primera línea del grupo)
 * para recorrer el camino Documento → Asiento → Partidas → Contrapartidas.
 *
 * Columnas contables: Debe y Haber INDEPENDIENTES y alineados a la derecha
 * (importes en CUP contable); Cuenta o clasificación (categoría económica
 * del motor); Contrapartida (otras categorías del MISMO asiento — lo que la
 * operación afectó en la otra pierna); Saldo acumulado por cuenta
 * (naturaleza-aware). Acciones: «Ver contabilización» (detalle del asiento
 * completo) y «Ver documento» (documento operativo real de origen).
 */
import React, { useMemo, useState } from 'react';
import { BookOpen, ExternalLink } from 'lucide-react';
import { cn, formatLabeledCurrency } from '@/lib/utils';
import { openOriginDocument } from './origin-navigation';
import {
  subledgerEventLabel,
  subledgerStatusEntryLabel,
  type SubledgerRow,
} from './types';

export interface SubledgerTableProps {
  rows: SubledgerRow[];
  /** Abre el detalle de un asiento (lo maneja la vista contenedora). */
  onOpenEntry: (entryId: string) => void;
}

/** Grupos contiguos por asiento (las partidas del mismo asiento llegan juntas). */
interface EntryGroup {
  entryId: string;
  rows: SubledgerRow[];
}

export function SubledgerTable({ rows, onOpenEntry }: SubledgerTableProps) {
  const groups = useMemo<EntryGroup[]>(() => {
    const out: EntryGroup[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      if (last && last.entryId === r.entry_id) {
        last.rows.push(r);
      } else {
        out.push({ entryId: r.entry_id, rows: [r] });
      }
    }
    return out;
  }, [rows]);

  if (rows.length === 0) return null;

  return (
    <div className="overflow-x-auto rounded-xl border border-border/60" data-testid="submayor-tabla">
      <table className="w-full text-xs min-w-[1080px]">
        <thead className="bg-muted/50 sticky top-0 z-10">
          <tr className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
            <th className="px-2.5 py-2 text-left">Fecha</th>
            <th className="px-2.5 py-2 text-left">Referencia / Documento</th>
            <th className="px-2.5 py-2 text-left">Tipo</th>
            <th className="px-2.5 py-2 text-left">Concepto</th>
            <th className="px-2.5 py-2 text-left">Cuenta o clasificación</th>
            <th className="px-2.5 py-2 text-left">Contrapartida</th>
            <th className="px-2.5 py-2 text-right">DEBE (CUP)</th>
            <th className="px-2.5 py-2 text-right">HABER (CUP)</th>
            <th className="px-2.5 py-2 text-right">Saldo acumulado</th>
            <th className="px-2.5 py-2 text-center">Acciones</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {groups.map((g) =>
            g.rows.map((m, idx) => {
              const first = idx === 0;
              return (
                <tr
                  key={m.id}
                  className={cn(
                    'hover:bg-muted/30',
                    // Separación visual de los asientos: la primera partida de
                    // cada asiento abre un borde superior más marcado.
                    first && 'border-t-2 border-border',
                  )}
                  data-testid={`submayor-fila-${m.id.slice(0, 8)}`}
                >
                  <td className="px-2.5 py-2 tabular-nums whitespace-nowrap">{m.economic_date}</td>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    {first ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="font-mono font-bold" title={`Asiento ${m.entry_id}`}>
                          Asiento {m.entry_id.slice(0, 8)}…
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {subledgerEventLabel(m.event)} ·{' '}
                          {m.document_number || (m.document_id ? `ID ${m.document_id.slice(0, 8)}…` : 'Sin documento')}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground" title={`Asiento ${m.entry_id}`}>
                        ↳ {subledgerEventLabel(m.event)}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    <span className="font-bold">{m.document_type}</span>
                    {first && (
                      <span
                        className={cn(
                          'ml-1.5 inline-block px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider',
                          m.status === 'reversed'
                            ? 'bg-destructive/10 text-destructive'
                            : m.event === 'anulacion'
                              ? 'bg-warning/10 text-warning'
                              : 'bg-success/10 text-success',
                        )}
                        title="Estado de contabilización del asiento"
                      >
                        {subledgerStatusEntryLabel(m)}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-muted-foreground max-w-[220px] truncate" title={m.description ?? ''}>
                    {(m.description ?? '').trim() || '—'}
                  </td>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    <span className="font-mono font-bold">{m.category_code}</span>
                    <span className="block text-[10px] text-muted-foreground">{m.category_name}</span>
                  </td>
                  <td className="px-2.5 py-2 text-muted-foreground max-w-[200px]" title={m.contrapartidas ?? ''}>
                    {m.contrapartidas ? (
                      <span className="font-mono text-[10px] leading-relaxed">{m.contrapartidas}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td
                    className={cn(
                      'px-2.5 py-2 text-right tabular-nums font-bold whitespace-nowrap',
                      m.debe != null ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {m.debe != null ? formatLabeledCurrency(m.debe, 'CUP') : '—'}
                  </td>
                  <td
                    className={cn(
                      'px-2.5 py-2 text-right tabular-nums font-bold whitespace-nowrap',
                      m.haber != null ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {m.haber != null ? formatLabeledCurrency(m.haber, 'CUP') : '—'}
                  </td>
                  <td
                    className={cn(
                      'px-2.5 py-2 text-right tabular-nums whitespace-nowrap',
                      m.saldo_acumulado < 0 ? 'text-destructive font-bold' : 'text-foreground',
                    )}
                    title="Saldo acumulado de la cuenta de esta fila (naturaleza contable: activo/gasto débito−crédito; resto crédito−débito)"
                  >
                    {formatLabeledCurrency(m.saldo_acumulado, 'CUP')}
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => onOpenEntry(m.entry_id)}
                        title="Ver la contabilización completa del asiento: todas las partidas, comprobación de partida doble y documentos relacionados"
                        aria-label="Ver contabilización"
                        data-testid={`ver-contabilizacion-${m.id.slice(0, 8)}`}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-black uppercase tracking-wider text-primary hover:bg-primary/10 transition-colors min-h-[32px]"
                      >
                        <BookOpen className="w-3.5 h-3.5" /> Contabilización
                      </button>
                      <button
                        type="button"
                        onClick={() => openOriginDocument({ documentType: m.document_type, documentId: m.document_id })}
                        title="Abrir el documento operativo que originó esta contabilización"
                        aria-label="Ver documento"
                        data-testid={`ver-documento-${m.id.slice(0, 8)}`}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors min-h-[32px]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Documento
                      </button>
                    </div>
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </div>
  );
}
