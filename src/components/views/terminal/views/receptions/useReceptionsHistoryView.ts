'use client'

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store';
import { useReceptions, useReceptionDetails, useUpdateReception, useVoidReception, useConfirmPendingReception, useDeletePendingReception } from '@/hooks/api/useReceptions';
import { Receipt, ReceiptItem } from '@/types';
// MISIÓN RESOLUCIÓN 11 (2026-10-29): exportación del modelo oficial SC-2-04.
// ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001: el MISMO motor documental alimenta
// la vista previa (blob en iframe del panel compartido PdfPreviewPanel) y la
// descarga directa desde el listado — por construcción, idénticos.
import {
  buildSc204ModelData,
  exportSc204ForReceipt,
  fetchSc204SourceData,
  renderSc204Pdf,
  sc204FileName,
} from '@/lib/legal/sc204';
import { useInvertDocument } from '@/hooks/api/useDocumentActions';
import { useDuplicateDocumentV2 } from '@/hooks/api/useDuplicateDocumentV2';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: la vista ya no toca Supabase — las
// lecturas por id (apertura desde la pestaña Productos) pasan por la puerta
// del dominio (GET /api/inventory/receptions/[id]).
import { apiFetch } from '@/lib/api-fetch';
// CP-AP-ACCOUNTING-INTEGRITY-AND-SUPPLIER-RECONCILIATION-001 — FASE 4: guard
// de pagos vivos antes de anular/revertir un documento con pagos aplicados.
import {
  fetchDocumentPayments,
  computeLivePayments,
  parseUnresolvedPaymentsError,
  type LivePaymentsSummary,
  type DocumentPaymentRow,
} from '@/lib/payments/live-payments';

export interface UnresolvedPaymentsState {
  receipt: Receipt;
  summary: Pick<LivePaymentsSummary, 'liveCount' | 'liveTotalCup' | 'netPaidCup'>;
  liveRows: DocumentPaymentRow[];
}

export function useReceptionsHistoryView() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);

  // FM-06 additions
  const [editingReceiptId, setEditingReceiptId] = useState<string | null>(null);
  const [voidConfirmInput, setVoidConfirmInput] = useState('');
  // Reception-Flow-Fix: state para confirmar recepción pendiente.
  const [confirmingReceiptId, setConfirmingReceiptId] = useState<string | null>(null);

  const updateReceptionMutation = useUpdateReception();
  const voidReceptionMutation = useVoidReception();
  // Reception-Flow-Fix: hook para confirmar recepción pendiente.
  const confirmPendingMutation = useConfirmPendingReception();
  // MISIÓN RECEPCIONES (2026-10-27) — Defecto D-C: hook para ELIMINAR
  // borradores de recepción (status='pending') de forma definitiva.
  const deletePendingMutation = useDeletePendingReception();
  // MISIÓN RECEPCIONES: recepción pendiente cuya eliminación se confirma.
  const [deletingReceipt, setDeletingReceipt] = useState<Receipt | null>(null);
  // CP-AP-ACCOUNTING-INTEGRITY-AND-SUPPLIER-RECONCILIATION-001 §FASE4:
  // recepción con pagos vivos cuya anulación/reversión queda bloqueada hasta
  // resolver sus pagos (reversión oficial por pago).
  const [unresolvedPayments, setUnresolvedPayments] = useState<UnresolvedPaymentsState | null>(null);

  // Document Actions Hooks
  const invertDocumentMutation = useInvertDocument();
  const duplicateDocumentMutation = useDuplicateDocumentV2();

  // Data Fetching
  // F3-B1: exponer error + refetch — antes los errores de red se tragaban (error={null} en la vista).
  const { data: receptions = [], isLoading, error: receptionsError, refetch: refetchReceptions } = useReceptions(user?.activeStoreId);

  const filteredReceipts = useMemo(() => {
    return receptions.filter((r: any) => {
      const matchesSearch = (r.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             r.supplier?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                             r.reference_doc?.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchesStatus = !selectedStatus || r.status === selectedStatus;

      let matchesDate = true;
      if (dateFrom || dateTo) {
        const date = new Date(r.reception_date || r.created_at || '');
        if (dateFrom && date < new Date(dateFrom)) matchesDate = false;
        if (dateTo && date > new Date(dateTo)) matchesDate = false;
      }

      return matchesSearch && matchesStatus && matchesDate;
    });
  }, [receptions, searchTerm, selectedStatus, dateFrom, dateTo]);

  // Fetching items for the modal or action
  const { data: items = [], isLoading: loadingDetails } = useReceptionDetails(selectedReceiptId || undefined);

  // MISIÓN RECEPCIONES (2026-10-28) — Vista por productos:
  // override para abrir desde la pestaña Productos el documento de origen
  // aunque no esté en la lista paginada de Documentos (tope 200). La fila
  // se lee con el mismo cliente Supabase (RLS activa) — solo lectura.
  const [overrideReceipt, setOverrideReceipt] = useState<Receipt | null>(null);

  const selectedReceipt = useMemo(() => {
    if (overrideReceipt && selectedReceiptId === overrideReceipt.id) return overrideReceipt;
    return receptions.find((r: any) => r.id === selectedReceiptId) || null;
  }, [receptions, selectedReceiptId, overrideReceipt]);

  const handleViewDetails = (receipt: Receipt) => {
    setOverrideReceipt(null);
    setSelectedReceiptId(receipt.id);
  };

  // MISIÓN RECEPCIONES (2026-10-28): abrir el documento de origen desde una
  // línea de la pestaña Productos. Si el documento ya está en la lista
  // cargada se reutiliza; si no (documentos antiguos fuera del tope), la
  // PUERTA del dominio lee su cabecera por id — el servidor valida el acceso
  // a la tienda del documento y RLS aplica (sin lectura directa del navegador).
  const handleViewDetailsById = useCallback(async (receiptId: string) => {
    const inList = receptions.find((r: any) => r.id === receiptId);
    if (inList) {
      setOverrideReceipt(null);
      setSelectedReceiptId(receiptId);
      return;
    }
    try {
      const res = await apiFetch<{ receipt: Receipt }>(`/api/inventory/receptions/${receiptId}`);
      if (!res?.receipt) {
        toast.error('No se encontró el documento de origen (¿fue eliminado?).');
        return;
      }
      setOverrideReceipt(res.receipt as Receipt);
      setSelectedReceiptId(receiptId);
    } catch (error) {
      logger.error('DATABASE', 'RECEPTION_OPEN_FROM_LINE_FAILED', { error, receiptId });
      toast.error('No se pudo abrir el documento de origen');
    }
  }, [receptions]);

  const handleCloseDetails = () => {
    setSelectedReceiptId(null);
    setEditingReceiptId(null);
    setOverrideReceipt(null);
  };

  const handleEdit = (receipt: Receipt) => {
    setEditingReceiptId(receipt.id);
    setSelectedReceiptId(receipt.id); // abre el modal existente en modo edición
  };

  /**
   * CP-AP-ACCOUNTING-INTEGRITY-001 §FASE4 — pre-chequeo reutilizable de pagos
   * vivos. Devuelve true (y abre el diálogo informativo) si el documento
   * tiene pagos aplicados sin resolver; false si puede continuarse. El
   * pre-chequeo NO es la barrera (el guard del RPC lo es, fail-closed en
   * servidor): solo enriquece la experiencia antes de la confirmación.
   */
  const checkUnresolvedPayments = useCallback(async (receipt: Receipt): Promise<boolean> => {
    if (!user?.activeStoreId) return false;
    try {
      const rows = await fetchDocumentPayments('receipt', receipt.id, user.activeStoreId);
      const summary = computeLivePayments(rows);
      if (summary.liveCount > 0) {
        setUnresolvedPayments({ receipt, summary, liveRows: summary.liveRows });
        return true;
      }
    } catch (e) {
      logger.warn('DATABASE', 'RECEPTION_PAYMENTS_PRECHECK_FAILED', { e, receiptId: receipt.id });
    }
    return false;
  }, [user?.activeStoreId]);

  const handleVoidRequest = async (receipt: Receipt) => {
    // CP-AP-ACCOUNTING-INTEGRITY-001 §FASE4: pre-chequeo de pagos vivos. Un
    // documento con pagos confirmados/aplicados no se anula ignorando sus
    // pagos: se guía al usuario a resolverlos primero (reversión oficial) y
    // después vuelve a completar la anulación (misión §2 regla empresarial).
    if (await checkUnresolvedPayments(receipt)) return;
    setSelectedReceiptId(receipt.id); // abre modal en modo anulación
    setEditingReceiptId(null);
    setVoidConfirmInput('');
  };

  const handleVoidConfirm = async (receipt: Receipt) => {
    if (!user?.activeStoreId) { toast.error('No hay tienda activa'); return; }
    try {
      await voidReceptionMutation.mutateAsync({
        receiptId: receipt.id,
        storeId: user?.activeStoreId || '',
        reason: 'Anulada por su creador'
        // operationDate se omite intencionalmente: las anulaciones usan NOW()
        // (que siempre pasa la validación forward-only).
      });
      setSelectedReceiptId(null);
      toast.success('Recepción anulada correctamente');
    } catch (error) {
      logger.error('DATABASE', 'RECEPTION_VOID_FAILED', { error });
      const msg = error instanceof Error ? error.message : String(error);
      // CP-AP-ACCOUNTING-INTEGRITY-001: backstop del guard server-side (la
      // carrera cliente/servidor puede cambiar el estado entre ambos).
      const guard = parseUnresolvedPaymentsError(msg);
      if (guard) {
        setUnresolvedPayments({
          receipt,
          summary: { liveCount: guard.liveCount, liveTotalCup: guard.liveTotalCup, netPaidCup: guard.totalDocumento - guard.saldoActual },
          liveRows: [],
        });
        setSelectedReceiptId(null);
        return;
      }
      if (msg.includes('ERR_BACKDATED_DOCUMENT')) {
        toast.error('No se puede retroceder en el tiempo operativo. Revisa la "Fecha de Operación" en el dashboard MULTI-TIENDA.', { duration: 8000 });
      } else {
        toast.error('Error al anular la recepción: ' + msg);
      }
    }
  };

  // Reception-Flow-Fix: confirmar una recepción pendiente.
  // Aplica los cambios de stock y marca la recepción como 'active' (no editable).
  const handleConfirmPendingRequest = (receipt: Receipt) => {
    setConfirmingReceiptId(receipt.id);
    setSelectedReceiptId(receipt.id); // abre el modal de detalles
  };

  const handleConfirmPendingExecute = async (receipt: Receipt) => {
    if (!user?.activeStoreId || !user?.id) {
      toast.error('No hay tienda activa o sesión válida');
      return;
    }
    try {
      await confirmPendingMutation.mutateAsync({
        receiptId: receipt.id,
        storeId: user.activeStoreId,
        userId: user.id,
      });
      setSelectedReceiptId(null);
      setConfirmingReceiptId(null);
      toast.success('Recepción confirmada correctamente. El inventario ha sido actualizado.');
    } catch (error: any) {
      logger.error('DATABASE', 'RECEPTION_CONFIRM_FAILED', { error });
      toast.error(error?.message || 'Error al confirmar la recepción pendiente');
    }
  };

  const handleConfirmPendingCancel = () => {
    setConfirmingReceiptId(null);
  };

  // MISIÓN RECEPCIONES (2026-10-27) — Eliminar borrador de recepción (pending).
  // Diferencia con Anular: Anular conserva el registro como 'voided' para
  // auditoría; Eliminar lo borra DEFINITIVAMENTE (solo permitido sobre
  // borradores sin efectos de inventario) para descartar intentos fallidos.
  const handleDeleteDraftRequest = (receipt: Receipt) => {
    if (receipt.status !== 'pending') {
      toast.error('Solo se pueden eliminar recepciones en estado Pendiente (borrador).');
      return;
    }
    setDeletingReceipt(receipt);
  };

  const handleDeleteDraftConfirm = async () => {
    if (!deletingReceipt) return;
    try {
      await deletePendingMutation.mutateAsync({ receiptId: deletingReceipt.id });
      toast.success('Borrador de recepción eliminado correctamente');
      setDeletingReceipt(null);
      // Si el modal de detalles estaba abierto sobre esa recepción, cerrarlo
      if (selectedReceiptId === deletingReceipt.id) setSelectedReceiptId(null);
    } catch (error: any) {
      logger.error('DATABASE', 'RECEPTION_DELETE_DRAFT_FAILED', { error });
      toast.error(error?.message || 'Error al eliminar el borrador de recepción', { duration: 8000 });
    }
  };

  const handleDeleteDraftCancel = () => setDeletingReceipt(null);

  const handleUpdateSubmit = async (receiptId: string, updates: {
    supplier?: string;
    referenceDoc?: string;
    notes?: string;
    itemUpdates?: Array<{ id: string; quantity: number; unit_cost: number; deleted: boolean }>;
    // CP-RECEPCIONES-CATALOGO-MAESTRO-001 (fase 3): líneas nuevas del borrador.
    newItems?: Array<{
      product_id?: string | null;
      sku?: string | null;
      name?: string | null;
      barcode?: string | null;
      quantity: number;
      unit_cost: number;
      unit_of_measure?: string | null;
      sale_price?: number | null;
      moneda_recepcion?: string;
      tasa_cambio_recepcion?: number;
    }>;
  }) => {
    try {
      // FIX R-1+R-2: Una sola llamada API route que hace header + items atómicamente en una transacción.
      // Antes: 2 llamadas separadas (mutation header + RPC items) → estado parcial si la 2ª fallaba.
      // Ahora: la API route /api/inventory/receptions/[id] PATCH actualiza header + items en una transacción.
      // CP-RECEPCIONES-CATALOGO-MAESTRO-001 (fase 3): con newItems la ruta usa
      // save_pending_reception_changes (transacción única server-side que
      // también crea/activa productos con código oficial del Catálogo Maestro).
      const { apiFetch } = await import('@/lib/api-fetch');
      const res = await apiFetch(`/api/inventory/receptions/${receiptId}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });

      setEditingReceiptId(null);
      // Refresco de las dos vistas afectadas (líneas del modal + listado con
      // el total nuevo) — sin esto la UI mostraba datos previos al guardado.
      await queryClient.invalidateQueries({ queryKey: ['receipt-items', receiptId] });
      await queryClient.invalidateQueries({ queryKey: ['receptions'] });
      await queryClient.invalidateQueries({ queryKey: ['reception-product-lines'] });

      // Mensaje con los códigos asignados por el servidor (fase 2/3: el
      // consecutivo oficial del Catálogo Maestro viaja en la respuesta).
      const added = Array.isArray((res as { added?: unknown[] })?.added) ? (res as { added: { name?: string; sku?: string; state?: string }[] }).added : [];
      const addedNew = added.filter(a => a.state !== 'already_present_idempotent');
      if (addedNew.length > 0) {
        const withSku = addedNew.map(a => `${a.name ?? ''} (${a.sku ?? 'sin código'})`).join(', ');
        toast.success(`Recepción actualizada — agregado${addedNew.length > 1 ? 's' : ''}: ${withSku}`, { duration: 7000 });
      } else {
        toast.success('Recepción actualizada');
      }
    } catch (error) {
      logger.error('DATABASE', 'RECEPTION_UPDATE_FAILED', { error });
      toast.error(error instanceof Error ? error.message : 'Error al actualizar la recepción', { duration: 9000 });
    }
  };

  // R2: state para modal de inversión estilado (reemplaza confirm() nativo)
  const [invertConfirmReceipt, setInvertConfirmReceipt] = useState<Receipt | null>(null);

  const handleInvert = async (receipt: Receipt) => {
    if (receipt.status === 'voided') {
      toast.error('Esta recepción ya ha sido anulada.');
      return;
    }
    // CP-AP-ACCOUNTING-INTEGRITY-001 §FASE4: pre-chequeo de pagos vivos — la
    // reversión de una recepción con pagos aplicados exige resolverlos antes.
    if (await checkUnresolvedPayments(receipt)) return;
    // Abrir modal estilado en vez de confirm() nativo
    setInvertConfirmReceipt(receipt);
  };

  const handleInvertConfirm = async () => {
    if (!invertConfirmReceipt) return;
    if (!user?.activeStoreId) { toast.error('No hay tienda activa'); return; }

    try {
      await invertDocumentMutation.mutateAsync({
        type: 'reception',
        id: invertConfirmReceipt.id,
        storeId: user?.activeStoreId || ''
      });
      setInvertConfirmReceipt(null);
    } catch (error) {
      logger.error('DATABASE', 'RECEPTION_INVERT_FAILED', { error });
      // CP-AP-ACCOUNTING-INTEGRITY-AND-SUPPLIER-RECONCILIATION-001: backstop
      // del guard server-side (carrera cliente/servidor tras el pre-chequeo).
      const msg = error instanceof Error ? error.message : String(error);
      const guard = parseUnresolvedPaymentsError(msg);
      setInvertConfirmReceipt(null);
      if (guard) {
        setUnresolvedPayments({
          receipt: invertConfirmReceipt,
          summary: { liveCount: guard.liveCount, liveTotalCup: guard.liveTotalCup, netPaidCup: guard.totalDocumento - guard.saldoActual },
          liveRows: [],
        });
        return;
      }
    }
  };

  // V2.4.4: usa useDuplicateDocumentV2 (carga items en carrito sin pre-fetch)
  const handleDuplicate = (receipt: Receipt) => {
    duplicateDocumentMutation.mutate({
      type: 'reception',
      id: receipt.id,
      storeId: user?.activeStoreId,
    });
  };

  // Export single reception to Excel
  const handleExportCSV = async (receipt: Receipt, items: ReceiptItem[]) => {
    if (items.length === 0) {
      toast.error('No hay items para exportar');
      return;
    }
    try {
      const toastId = toast.loading('Preparando Excel...');
      const XLSX = await import('@e965/xlsx');
      const data = items.map(item => ({
        'Producto': item.products?.name || '',
        'SKU': item.products?.sku || '',
        'Cantidad': item.quantity,
        'Costo Unitario': Number(item.unit_cost.toFixed(2)),
        'Subtotal': Number((item.quantity * item.unit_cost).toFixed(2)),
      }));
      const worksheet = XLSX.utils.json_to_sheet(data);
      worksheet['!cols'] = [{ wch: 35 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 16 }];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Productos');

      // Add receipt metadata sheet
      const meta = [
        { 'Campo': 'ID', 'Valor': receipt.id.split('-')[0] },
        { 'Campo': 'Fecha', 'Valor': receipt.reception_date || receipt.created_at ? new Date(receipt.reception_date || receipt.created_at || '').toLocaleDateString('es-CU') : '' },
        { 'Campo': 'Proveedor', 'Valor': receipt.supplier || 'N/A' },
        { 'Campo': 'Factura', 'Valor': receipt.reference_doc || 'N/A' },
        { 'Campo': 'Estado', 'Valor': receipt.status === 'active' ? 'Confirmada' : receipt.status === 'voided' ? 'Anulada' : receipt.status === 'pending' ? 'Pendiente' : 'Parcial' },
        { 'Campo': 'Total Costo', 'Valor': Number(receipt.total_cost.toFixed(2)) },
      ];
      const metaSheet = XLSX.utils.json_to_sheet(meta);
      metaSheet['!cols'] = [{ wch: 20 }, { wch: 35 }];
      XLSX.utils.book_append_sheet(workbook, metaSheet, 'Info');

      XLSX.writeFile(workbook, `recepcion_${receipt.id.split('-')[0]}.xlsx`);
      toast.success('Recepción exportada a Excel', { id: toastId });
    } catch (error) {
      logger.error('SYSTEM', 'EXCEL_EXPORT_FAILED', { error });
      toast.error('Error al exportar a Excel');
    }
  };

  // MISIÓN RESOLUCIÓN 11 (2026-10-29): exportar la recepción como modelo
  // oficial SC-2-04 «Informe de Recepción» (Res. 11/2007 MFP). Solo lectura:
  // la función lee los datos bajo RLS y genera el PDF — no muta ningún
  // registro, inventario ni estado de la recepción.
  // CP-RECEP-001 §1: el usuario decide si el PDF lleva los valores económicos
  // (checkbox en el modal de detalle; default marcado = comportamiento vigente).
  const [isExportingSc204, setIsExportingSc204] = useState(false);
  const [includeSc204Values, setIncludeSc204Values] = useState(true);
  const handleExportSc204 = async () => {
    if (!selectedReceipt) return;
    setIsExportingSc204(true);
    const toastId = toast.loading('Generando SC-2-04 (PDF)...');
    try {
      await exportSc204ForReceipt(selectedReceipt, user?.activeStoreId, {
        incluirValoresEconomicos: includeSc204Values,
      });
      toast.success(
        includeSc204Values ? 'Informe SC-2-04 generado' : 'Informe SC-2-04 generado sin valores económicos',
        { id: toastId },
      );
    } catch (error) {
      logger.error('SYSTEM', 'SC204_EXPORT_FAILED', { error });
      toast.error('No se pudo generar el SC-2-04: ' + (error instanceof Error ? error.message : String(error)), { id: toastId, duration: 8000 });
    } finally {
      setIsExportingSc204(false);
    }
  };

  // ══ ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001 ══
  // Previsualizar y Exportar PDF desde el LISTADO (sin abrir el detalle).
  // · La vista previa abre el modal con el panel COMPARTIDO PdfPreviewPanel
  //   (la misma experiencia de Reporte Entrega → Vista previa) sobre el blob
  //   del MISMO builder SC-2-04 que la descarga (doc.output('bloburl')).
  // · Ambas acciones son SOLO LECTURA: no mutan la recepción, su tasa de
  //   cambio, el inventario, el kardex ni la contabilidad.
  // · Ciclo del blob idéntico al patrón del Reporte Entrega (§4): cache por
  //   firma (recepción + configuración de valores), revocación al regenerar,
  //   cerrar o desmontar; guard de concurrencia del builder.
  const [previewReceipt, setPreviewReceipt] = useState<Receipt | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewSigRef = useRef<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const buildingPreviewRef = useRef(false);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);

  const revokeReceptionPreview = useCallback(() => {
    if (previewUrlRef.current) {
      try { URL.revokeObjectURL(String(previewUrlRef.current)); } catch {}
      previewUrlRef.current = null;
    }
    previewSigRef.current = null;
  }, []);

  useEffect(() => () => {
    // Libera el blob al desmontar la vista (mismo patrón del Reporte Entrega)
    if (previewUrlRef.current) { try { URL.revokeObjectURL(String(previewUrlRef.current)); } catch {} }
  }, []);

  const buildReceptionPreview = useCallback(async (receipt: Receipt, force = false) => {
    const signature = `${receipt.id}|${includeSc204Values}`;
    if (!force && previewUrlRef.current && previewSigRef.current === signature) return; // cache vigente
    if (buildingPreviewRef.current) return;
    buildingPreviewRef.current = true;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const source = await fetchSc204SourceData(receipt, user?.activeStoreId);
      const model = buildSc204ModelData(
        { ...source, receipt, emissionDate: new Date() },
        { incluirValoresEconomicos: includeSc204Values },
      );
      const doc = await renderSc204Pdf(model);
      const url = doc.output('bloburl');
      const old = previewUrlRef.current;
      previewUrlRef.current = String(url);
      previewSigRef.current = signature;
      setPreviewUrl(String(url));
      if (old) { try { URL.revokeObjectURL(String(old)); } catch {} }
    } catch (error) {
      logger.error('SYSTEM', 'RECEPTION_PREVIEW_FAILED', { error, receiptId: receipt.id });
      setPreviewError('No se pudo generar la vista previa: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      buildingPreviewRef.current = false;
      setPreviewLoading(false);
    }
  }, [includeSc204Values, user?.activeStoreId]);

  const handlePreviewReceipt = useCallback((receipt: Receipt) => {
    setPreviewReceipt(receipt);
    setPreviewUrl(null);
    setPreviewError(null);
    previewSigRef.current = null;
    void buildReceptionPreview(receipt, true);
  }, [buildReceptionPreview]);

  const handleRegeneratePreview = useCallback(() => {
    if (previewReceipt) void buildReceptionPreview(previewReceipt, true);
  }, [buildReceptionPreview, previewReceipt]);

  const handleClosePreview = useCallback(() => {
    // Cerrar devuelve al listado EN SU ESTADO: filtros, paginación y scroll
    // viven en este hook y no se tocan — solo se libera el blob del modal.
    setPreviewReceipt(null);
    setPreviewUrl(null);
    setPreviewError(null);
    revokeReceptionPreview();
  }, [revokeReceptionPreview]);

  const handleExportReceiptPdf = useCallback(async (receipt: Receipt) => {
    if (exportingPdfId) return;
    setExportingPdfId(receipt.id);
    const toastId = toast.loading('Generando PDF de la recepción...');
    try {
      await exportSc204ForReceipt(receipt, user?.activeStoreId, {
        incluirValoresEconomicos: includeSc204Values,
      });
      toast.success(`PDF generado: ${sc204FileName(receipt.id)}`, { id: toastId });
    } catch (error) {
      logger.error('SYSTEM', 'RECEPTION_PDF_EXPORT_FAILED', { error, receiptId: receipt.id });
      toast.error('No se pudo generar el PDF: ' + (error instanceof Error ? error.message : String(error)), { id: toastId, duration: 8000 });
    } finally {
      setExportingPdfId(null);
    }
  }, [exportingPdfId, includeSc204Values, user?.activeStoreId]);

  // Export full receptions list to Excel
  const handleExportAllExcel = useCallback(async () => {
    if (receptions.length === 0) {
      toast.error('No hay recepciones para exportar');
      return;
    }
    try {
      const toastId = toast.loading('Preparando Excel de recepciones...');
      const XLSX = await import('@e965/xlsx');
      const data = receptions.map((r: any) => ({
        'ID': r.id.split('-')[0],
        'Fecha': r.reception_date || r.created_at ? new Date(r.reception_date || r.created_at || '').toLocaleDateString('es-CU') : '',
        'Proveedor': r.supplier || '',
        'Factura': r.reference_doc || '',
        'Estado': r.status === 'active' ? 'Confirmada' : r.status === 'voided' ? 'Anulada' : r.status === 'pending' ? 'Pendiente' : 'Parcial',
        'Total Costo': Number(r.total_cost.toFixed(2)),
      }));
      const worksheet = XLSX.utils.json_to_sheet(data);
      worksheet['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 25 }, { wch: 18 }, { wch: 14 }, { wch: 16 }];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Recepciones');
      XLSX.writeFile(workbook, `recepciones-${Date.now()}.xlsx`);
      toast.success('Recepciones exportadas a Excel', { id: toastId });
    } catch (error) {
      logger.error('SYSTEM', 'EXCEL_EXPORT_FAILED', { error });
      toast.error('Error al exportar a Excel');
    }
  }, [receptions]);

  return {
    // State
    searchTerm,
    setSearchTerm,
    selectedStatus,
    setSelectedStatus,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,

    // F3-B3: distinción empty real vs empty filtrado + limpieza de filtros
    hasActiveFilters: !!(searchTerm || selectedStatus || dateFrom || dateTo),
    handleClearFilters: () => {
      setSearchTerm('');
      setSelectedStatus('');
      setDateFrom('');
      setDateTo('');
    },

    // Data
    receptions: filteredReceipts,
    isLoading,
    receptionsError: receptionsError ?? null,
    refetchReceptions,

    // Modal State & Data
    selectedReceipt,
    receiptItems: items,
    loadingDetails,
    isDetailsModalOpen: !!selectedReceiptId,
    handleViewDetails,
    handleViewDetailsById,
    handleCloseDetails,

    // FM-06
    editingReceiptId,
    isEditMode: !!editingReceiptId,
    voidConfirmInput,
    setVoidConfirmInput,
    handleEdit,
    handleVoidRequest,
    handleVoidConfirm,
    handleUpdateSubmit,
    isUpdating: updateReceptionMutation.isPending,
    isVoiding: voidReceptionMutation.isPending,

    // Reception-Flow-Fix: confirmar pendiente
    confirmingReceiptId,
    isConfirmingPending: confirmPendingMutation.isPending,
    handleConfirmPendingRequest,
    handleConfirmPendingExecute,
    handleConfirmPendingCancel,

    // MISIÓN RECEPCIONES: eliminar borrador (pending)
    deletingReceipt,
    isDeletingDraft: deletePendingMutation.isPending,
    handleDeleteDraftRequest,
    handleDeleteDraftConfirm,
    handleDeleteDraftCancel,

    // Actions
    handleInvert,
    handleDuplicate,
    handleExportCSV,
    handleExportAllExcel,
    // MISIÓN RESOLUCIÓN 11: exportación SC-2-04
    handleExportSc204,
    isExportingSc204,
    // CP-RECEP-001 §1: opción de valores económicos del PDF
    includeSc204Values,
    setIncludeSc204Values,
    // ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001: Previsualizar | Exportar PDF
    // desde el propio listado (mismo motor documental SC-2-04).
    previewReceipt,
    previewUrl,
    previewLoading,
    previewError,
    handlePreviewReceipt,
    handleRegeneratePreview,
    handleClosePreview,
    handleExportReceiptPdf,
    exportingPdfId,
    isInverting: invertDocumentMutation.isPending,

    // R2: modal de inversión estilado
    invertConfirmReceipt,
    handleInvertConfirm,
    setInvertConfirmReceipt,

    // CP-AP-ACCOUNTING-INTEGRITY-AND-SUPPLIER-RECONCILIATION-001: guard de
    // pagos vivos (diálogo informativo + acceso al historial de pagos).
    unresolvedPayments,
    clearUnresolvedPayments: () => setUnresolvedPayments(null),
    openReceiptPayments: (receiptId: string) => {
      setUnresolvedPayments(null);
      setSelectedReceiptId(receiptId);
      setEditingReceiptId(null);
    },
    checkUnresolvedPayments,
  };
}
