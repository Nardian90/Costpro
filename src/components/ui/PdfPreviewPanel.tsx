'use client';

/**
 * PdfPreviewPanel — núcleo de presentación de «Vista previa» de documentos PDF
 * (ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001).
 *
 * EXTRAÍDO del panel de Vista previa del Reporte Entrega
 * (Inicio → OPERACIÓN → Ventas → Reporte Entrega, CashReportView §4) para que
 * la experiencia documental sea EL MISMO COMPONENTE en toda la aplicación:
 * misma barra superior con «Descargar PDF», mismo spinner de generación,
 * mismo estado de error con reintento y el MISMO iframe del blob del builder
 * compartido (la descarga y la vista previa consumen el MISMO documento).
 *
 * El panel es de PRESENTACIÓN: el caller construye el blob con su builder
 * documental (doc.output('bloburl')) y decide cómo descargarlo — aquí no hay
 * generación ni fuente de datos (sin lógica duplicada).
 */

import React from 'react';
import { AlertTriangle, Download, FileSearch } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PdfPreviewPanelProps {
  /** Línea informativa superior (documento + periodo/recepción). */
  headerLabel: React.ReactNode;
  /** URL del blob PDF construido con el MISMO builder que la descarga. */
  previewUrl: string | null;
  previewLoading: boolean;
  previewError: string | null;
  /** true → el blob corresponde a una configuración/datos anteriores. */
  previewStale?: boolean;
  /** Regenerar la vista previa (construir el blob con el builder compartido). */
  onBuild: () => void;
  /** Descargar el PDF (acción explícita e independiente de la vista previa). */
  onExport: () => void;
  /** Título accesible del iframe. */
  iframeTitle: string;
  /** Etiqueta del botón de descarga (default «Descargar PDF»). */
  exportLabel?: string;
  /** Contenido cuando aún no hay blob (default: hint de regenerar). */
  emptyHint?: React.ReactNode;
  /** Controles extra de la barra superior (toggles, opciones…). */
  extras?: React.ReactNode;
  /** Nota al pie del panel (default: la nota del Reporte Entrega). */
  footnote?: React.ReactNode;
  /** Altura del contenedor del iframe. */
  heightClass?: string;
}

export function PdfPreviewPanel(p: PdfPreviewPanelProps) {
  return (
    <div className="space-y-3">
      {p.previewStale && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-3 py-2.5 text-xs text-warning">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-[200px]">La vista previa corresponde a la configuración anterior (datos, plantilla o desgloses). Regenera antes de considerar el documento vigente.</span>
          <button onClick={p.onBuild} className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-[10px] font-black uppercase hover:bg-warning/20 shrink-0 min-h-[36px]">
            Regenerar vista previa
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>{p.headerLabel}</span>
        <div className="flex flex-wrap items-center gap-2">
          {p.extras}
          <button onClick={p.onExport} className="rounded-lg border border-border/40 px-3 py-1.5 text-[10px] font-black uppercase hover:bg-muted flex items-center gap-1.5 min-h-[36px]">
            <Download className="w-3.5 h-3.5" /> {p.exportLabel || 'Descargar PDF'}
          </button>
        </div>
      </div>

      {p.previewLoading ? (
        <div className="p-10 text-center text-muted-foreground" aria-live="polite">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          <p className="text-xs">Generando vista previa del documento…</p>
        </div>
      ) : p.previewError ? (
        <div className="p-6 text-center space-y-2" role="alert">
          <AlertTriangle className="w-8 h-8 mx-auto text-destructive/60" />
          <p className="text-xs text-destructive">{p.previewError}</p>
          <button onClick={p.onBuild} className="rounded-lg border border-border/40 px-3 py-2 text-[10px] font-black uppercase hover:bg-muted min-h-[36px]">Reintentar</button>
        </div>
      ) : p.previewUrl ? (
        <div className={cn('rounded-lg overflow-hidden border border-border/40 bg-white', p.heightClass || 'h-[min(72vh,900px)]')}>
          {/* El iframe muestra el MISMO documento que se descarga (blob del builder compartido) */}
          <iframe
            key={p.previewUrl}
            src={p.previewUrl}
            title={p.iframeTitle}
            className="w-full h-full"
          />
        </div>
      ) : (
        p.emptyHint || (
          <div className="p-8 text-center space-y-2">
            <FileSearch className="w-8 h-8 mx-auto text-muted-foreground/40" />
            <p className="text-xs text-muted-foreground">Pulsa «Regenerar vista previa» para construir el documento.</p>
          </div>
        )
      )}
      {p.footnote !== undefined ? (
        p.footnote
      ) : (
        <p className="text-[9px] text-muted-foreground text-center">
          La descarga del PDF es una acción separada y explícita; la vista previa no descarga nada.
        </p>
      )}
    </div>
  );
}
