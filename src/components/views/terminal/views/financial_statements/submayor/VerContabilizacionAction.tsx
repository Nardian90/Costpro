'use client';

/**
 * CP-FIN-SUBMAYOR-001 (FASE 5) — Acción contextual «Ver contabilización».
 *
 * Botón REUTILIZABLE para las listas de documentos operativos (recepciones,
 * servicios recibidos, drilldown de Estados Financieros, …): abre el
 * EntryDetailDialog con los asientos que el motor de partida doble generó
 * para ese documento (o directamente un asiento por entry_id). Un solo
 * componente y una sola lógica para todos los módulos — sin un modal
 * diferente por vista. La consulta respeta permisos y ámbito de tienda (el
 * gate vive en el RPC, igual que el resto de /api/fin).
 */
import React, { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EntryDetailDialog } from './EntryDetailDialog';

export interface VerContabilizacionActionProps {
  /** Modo documento: asientos generados por el documento operativo. */
  storeId: string;
  documentType: string;
  documentId: string;
  /** Etiqueta corta del documento (nº operativo) para el encabezado. */
  label?: string;
  /** Presentación compacta (icono) o con texto. */
  variant?: 'icon' | 'text';
  className?: string;
  testId?: string;
}

export function VerContabilizacionAction({
  storeId,
  documentType,
  documentId,
  label,
  variant = 'icon',
  className,
  testId,
}: VerContabilizacionActionProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Ver la contabilización que generó este documento: partidas al Debe y al Haber, contrapartidas y equilibrio del asiento"
        aria-label="Ver contabilización"
        data-testid={testId ?? 'ver-contabilizacion'}
        className={cn(
          'inline-flex items-center gap-1 rounded-lg text-primary hover:bg-primary/10 transition-colors',
          variant === 'icon'
            ? 'p-2 min-h-[36px] min-w-[36px] justify-center'
            : 'px-2.5 py-1.5 min-h-[36px] text-[10px] font-black uppercase tracking-wider border border-border',
          className,
        )}
      >
        <BookOpen className={variant === 'icon' ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
        {variant === 'text' && 'Ver contabilización'}
      </button>
      <EntryDetailDialog
        open={open}
        onClose={() => setOpen(false)}
        document={{ storeId, documentType, documentId, label }}
      />
    </>
  );
}
