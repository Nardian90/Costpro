'use client';

/**
 * ValeSalidaPreviewModal — Vista previa documental de un Vale de Salida.
 *
 * MEJORA 1.2 (ADN-OPS-SALES-IMPROVEMENTS-001): reutiliza el MISMO sistema
 * documental de la pestaña «Vista previa» del Reporte Entrega
 * (OPERACIÓN → Ventas → Reporte Entrega), sin un segundo visor:
 *
 *   · El MISMO builder que la descarga (SC-2-08 real): el iframe muestra
 *     exactamente el documento que el botón «Descargar PDF» exporta
 *     (identidad de ADNegocio, número, fecha, establecimiento/almacén,
 *     productos, SKU, cantidades, observaciones y responsable).
 *   · jspdf se carga en diferido SOLO al previsualizar/exportar (patrón §4
 *     del CashReportView: nada pesado al abrir el listado).
 *   · Cache por firma (vale + modalidad): reabrir la misma vista es gratis;
 *     cambiar la modalidad regenera. El blob se revoca al regenerar/desmontar.
 *   · La paginación/zoom nativo del visor de PDF del navegador (iframe con
 *     blob:URL), Ajuste al espacio: contenedor alto, responsive.
 *   · La vista previa NO descarga nada y NO modifica el vale: 100% lectura
 *     (reglas de integridad del brief). La devolución sigue siendo una acción
 *     separada e independiente (módulo ValesSalidaView).
 *
 * También funciona con vales «En Revisión» (estado impreso real + saldo
 * proyectado documentado al pie del documento).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileSearch, Download, AlertTriangle, Loader2 } from 'lucide-react';
import { BaseModal } from '@/components/ui/BaseModal';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { DocumentStatusBadge } from '@/components/ui/DocumentStatusBadge';
import { useAuthStore } from '@/store';
import { buildSc208Preview, downloadSc208Pdf, type Sc208ModelData } from '@/lib/legal/sc208';
import { toast } from 'sonner';

interface ValeSalidaPreviewModalProps {
  open: boolean;
  onClose: () => void;
  vale: import('./ValeSalidaDetalleModal').ValeSalidaDoc | null;
}

export function ValeSalidaPreviewModal({ open, onClose, vale }: ValeSalidaPreviewModalProps) {
  const activeStoreId = useAuthStore(s => s.user?.activeStoreId) ?? null;

  // ── §4 Vista previa: mismo builder que la descarga, cache por firma ──
  const [incluirValores, setIncluirValores] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const previewSigRef = useRef<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const modelRef = useRef<Sc208ModelData | null>(null);
  // Reintentar invalida la caché por firma y fuerza la reconstrucción.
  const [retryTick, setRetryTick] = useState(0);

  // Firma del documento: vale + modalidad (caché — regenera solo si cambia).
  const signature = useMemo(
    () => (vale ? `${vale.id}|${incluirValores ? 'valorizado' : 'fisico'}` : ''),
    [vale, incluirValores],
  );

  // Construcción de la vista previa (deferida: solo con el modal abierto).
  useEffect(() => {
    if (!open || !vale) return;
    // Cache vigente: no re-construye el documento idéntico.
    if (previewUrlRef.current && previewSigRef.current === signature) return;
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      try {
        const preview = await buildSc208Preview(
          { ...vale, items: vale.items ?? [] },
          activeStoreId,
          { incluirValores },
        );
        if (cancelled) {
          try { URL.revokeObjectURL(preview.url); } catch { /* noop */ }
          return;
        }
        // Revoca el blob anterior y adopta el nuevo (mismo documento que la descarga).
        const old = previewUrlRef.current;
        previewUrlRef.current = preview.url;
        previewSigRef.current = signature;
        modelRef.current = preview.model;
        setPreviewUrl(preview.url);
        if (old && old !== preview.url) {
          try { URL.revokeObjectURL(old); } catch { /* noop */ }
        }
      } catch (e) {
        if (!cancelled) setPreviewError('No se pudo generar la vista previa del documento.');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // vale (referencia del documento seleccionado) + firma + tienda + reintento.
  }, [open, vale, signature, activeStoreId, retryTick]);

  // Desmontar/cerrar: revoca el blob (higiene del patrón §4).
  useEffect(() => {
    if (open) return;
    if (previewUrlRef.current) {
      try { URL.revokeObjectURL(previewUrlRef.current); } catch { /* noop */ }
    }
    previewUrlRef.current = null;
    previewSigRef.current = null;
    modelRef.current = null;
    setPreviewUrl(null);
  }, [open]);

  // Limpieza total al desmontar.
  useEffect(() => () => {
    if (previewUrlRef.current) {
      try { URL.revokeObjectURL(previewUrlRef.current); } catch { /* noop */ }
    }
  }, []);

  // Descarga explícita: MISMO modelo ya construido (datos del vale SELECCIONADO,
  // nunca de otro vale abierto previamente — el modelo vive en esta instancia).
  const handleDownload = async () => {
    if (!vale || !modelRef.current) return;
    setDownloading(true);
    try {
      await downloadSc208Pdf(modelRef.current);
      toast.success(`Modelo SC-2-08 generado (${vale.slip_number})`);
    } catch {
      toast.error('No se pudo generar el PDF SC-2-08. Intente nuevamente.');
    } finally {
      setDownloading(false);
    }
  };

  if (!vale) return null;

  return (
    <BaseModal
      open={open}
      onOpenChange={o => { if (!o && !downloading) onClose(); }}
      aria-label={`Vista previa del Vale de Salida ${vale.slip_number}`}
      maxWidth="sm:max-w-4xl"
      title={
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-xl font-black uppercase tracking-tight">Vista previa · Vale de Salida</span>
          <span className="font-mono text-sm font-black text-primary">{vale.slip_number}</span>
          <DocumentStatusBadge type="issue_slip" status={vale.status} size="xs" />
        </div>
      }
      description="Documento real (mismo sistema documental del Reporte Entrega) — la vista previa no modifica el vale"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <p className="text-[10px] text-muted-foreground font-bold hidden sm:block">
            El documento mostrado es exactamente el que se exporta. Visualizar no cambia el estado ni el inventario.
          </p>
          <div className="flex items-center gap-2 ml-auto flex-wrap justify-end">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-1.5">
              <Checkbox
                id="vale-preview-incluir-valores"
                checked={incluirValores}
                onCheckedChange={(v: boolean | 'indeterminate') => setIncluirValores(v === true)}
                disabled={previewLoading || downloading}
                aria-label="Incluir valores en el documento (vale valorizado)"
              />
              <Label
                htmlFor="vale-preview-incluir-valores"
                className="text-[11px] font-bold leading-tight cursor-pointer select-none"
              >
                Incluir valores
              </Label>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleDownload}
              disabled={downloading || !previewUrl}
              className="h-9 px-4 rounded-lg gap-1.5 font-bold"
              aria-label={`Exportar el vale ${vale.slip_number} a PDF`}
            >
              {downloading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              {downloading ? 'Generando…' : 'Exportar PDF'}
            </Button>
            <Button type="button" variant="outline" onClick={onClose} className="h-9 rounded-lg">
              Cerrar
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {previewLoading ? (
          <div className="p-10 text-center text-muted-foreground" aria-live="polite">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-2" />
            <p className="text-xs">Generando vista previa del documento…</p>
          </div>
        ) : previewError ? (
          <div className="p-6 text-center space-y-2" role="alert">
            <AlertTriangle className="w-8 h-8 mx-auto text-destructive/60" aria-hidden="true" />
            <p className="text-xs text-destructive">{previewError}</p>
            <Button
              type="button"
              variant="outline"
              className="h-9 rounded-lg"
              onClick={() => { previewSigRef.current = null; setPreviewError(null); setRetryTick(t => t + 1); }}
            >
              Reintentar
            </Button>
          </div>
        ) : previewUrl ? (
          <div className="rounded-lg overflow-hidden border border-border/40 bg-white" style={{ height: 'min(72vh, 900px)' }}>
            {/* El iframe muestra el MISMO documento que se descarga (blob del builder compartido). */}
            <iframe
              key={previewUrl}
              src={previewUrl}
              title={`Vista previa del vale de salida ${vale.slip_number}`}
              className="w-full h-full"
            />
          </div>
        ) : (
          <div className="p-8 text-center space-y-2">
            <FileSearch className="w-8 h-8 mx-auto text-muted-foreground/40" aria-hidden="true" />
            <p className="text-xs text-muted-foreground">Generando el documento…</p>
          </div>
        )}
      </div>
    </BaseModal>
  );
}
