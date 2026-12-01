'use client';

/**
 * ReceptionPreviewModal — Vista previa del documento de recepción
 * (ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001).
 *
 * Reutiliza LA MISMA experiencia de «Reporte Entrega → Vista previa»: el
 * núcleo de presentación es el componente COMPARTIDO PdfPreviewPanel
 * (extraído del Reporte Entrega) y el documento es el MISMO motor documental
 * de la recepción (SC-2-04, src/lib/legal/sc204.ts) que la descarga — el blob
 * del iframe y el PDF descargado salen del MISMO builder, por construcción
 * son idénticos.
 *
 * SOLO LECTURA: generar la vista previa o descargar el PDF no modifica la
 * recepción, su tasa de cambio, el inventario, el kardex ni la contabilidad
 * (las lecturas van bajo RLS con el cliente Supabase del usuario).
 */

import React from 'react';
import { FileSearch } from 'lucide-react';
import { BaseModal } from '@/components/ui/BaseModal';
import { PdfPreviewPanel } from '@/components/ui/PdfPreviewPanel';
import type { Receipt } from '@/types';
import { formatDate } from '@/lib/utils';

interface ReceptionPreviewModalProps {
  receipt: Receipt | null;
  isOpen: boolean;
  onClose: () => void;
  /** Blob del builder SC-2-04 compartido (doc.output('bloburl')). */
  previewUrl: string | null;
  previewLoading: boolean;
  previewError: string | null;
  /** Regenerar el blob (mismo builder de la descarga). */
  onRegenerate: () => void;
  /** Descargar el PDF (acción explícita e independiente). */
  onExport: () => void;
  isExporting: boolean;
  /** Configuración vigente de exportación de Recepciones (CP-RECEP-001 §1). */
  incluirValores: boolean;
}

export function ReceptionPreviewModal({
  receipt,
  isOpen,
  onClose,
  previewUrl,
  previewLoading,
  previewError,
  onRegenerate,
  onExport,
  isExporting,
  incluirValores,
}: ReceptionPreviewModalProps) {
  if (!receipt) return null;

  const docLabel = receipt.document_number || receipt.reference_doc || receipt.id.split('-')[0];

  return (
    <BaseModal
      open={isOpen}
      onOpenChange={(open) => { if (!open) onClose(); }}
      aria-label="Vista previa de la recepción"
      title={
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
            <FileSearch className="w-6 h-6 text-primary" />
          </div>
          Vista previa de la recepción
        </div>
      }
      description="Documento SC-2-04 real (el mismo que se descarga). Solo lectura: no modifica la recepción ni su tasa de cambio."
      maxWidth="sm:max-w-4xl"
    >
      <div className="px-2 pb-4">
        <PdfPreviewPanel
          headerLabel={
            <>
              Recepción <strong className="text-foreground">{docLabel}</strong>
              {receipt.reception_date ? <> · {formatDate(receipt.reception_date)}</> : null}
              {receipt.supplier ? <> · {receipt.supplier}</> : null}
              {' · '}Valores económicos: <strong className="text-foreground">{incluirValores ? 'Sí' : 'No'}</strong>
            </>
          }
          previewUrl={previewUrl}
          previewLoading={previewLoading}
          previewError={previewError}
          onBuild={onRegenerate}
          onExport={onExport}
          exportLabel={isExporting ? 'Generando…' : 'Descargar PDF'}
          iframeTitle={`Vista previa del documento de recepción (${docLabel})`}
          heightClass="h-[min(56vh,700px)]"
          emptyHint={
            <div className="p-8 text-center space-y-2">
              <FileSearch className="w-8 h-8 mx-auto text-muted-foreground/40" />
              <p className="text-xs text-muted-foreground">
                Generando el documento de la recepción…
              </p>
            </div>
          }
          footnote={
            <p className="text-[9px] text-muted-foreground text-center">
              La descarga del PDF es una acción separada y explícita; la vista previa no descarga nada.
            </p>
          }
        />
      </div>
    </BaseModal>
  );
}
