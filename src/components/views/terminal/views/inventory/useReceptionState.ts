import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import type { DragEvent, ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useReceptionShortcuts } from './useReceptionShortcuts';
import { useDebounce } from '@/hooks/ui/useDebounce';
import { useAuthStore, useUIStore } from '@/store';
import { useRegisterReception } from '@/hooks/api/useInventory';
// CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§2.1): búsqueda del modal
// manual sobre la RPC de recepción (get_products_for_reception) — incluye los
// maestros de la organización para tiendas conectadas al Catálogo Maestro.
import { useReceptionCatalogSearch } from '@/hooks/api/useReceptionCatalogSearch';
// Reception-Flow-Fix: hooks para guardar/confirmar recepciones pendientes.
import { useSavePendingReception, useConfirmPendingReception } from '@/hooks/api/useReceptions';
// CP-BRA-R06: gate de creación de recepciones (encargado con membresía activa o superadmin).
import { canCreateReceptionInStore } from '@/lib/roles';
// CP-CAT-MAESTRO-003: verificación de identidad compartida (Catálogo Maestro)
import { findMasterBySku } from '@/hooks/api/useMasterCatalog';
// Política de secuencia global (forward-only locking)
import { useGlobalOperationDate, validateOperationDate } from '@/hooks/api/useGlobalOperationDate';
// MISIÓN POLÍTICA TEMPORAL (2026-10-18): día de negocio canónico (America/Havana)
// para el default y el tope del selector — el slice UTC adelantaba el día a
// partir de las 20:00 Habana y dejaba registrar recepciones fechadas "mañana".
import { todayBusinessDay } from '@/lib/cash-report/period-attribution';
// CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001: autoridad del nombre del maestro
import { effectiveImportName } from '@/lib/receptions/name-authority';
// PILOT-010 (Línea A): resolución del importador por la puerta del dominio
// (antes: RPC resolve_reception_import_rows directa del navegador ×3 aquí y
// ×1 en ReceptionExpressMode — la RPC ESCRIBE altas/activaciones).
import { resolveImportRowsViaGateway } from '@/lib/receptions/import-resolve-client';
// MISIÓN FECHAS DE TRABAJO (2026-10-18): default = preferencia de trabajo
// del usuario para recepciones (válida contra los límites vivos) o HOY.
import { useApplyWorkDateDefault } from '@/hooks/ui/useWorkDateDefault';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { logger } from '@/lib/logger';
// PILOT-008: la auditoría de la recepción la escribe la RPC register_reception
// (acción REGISTER_RECEPTION con auth.uid() + snapshot server-side) — el
// insert del navegador (reception_created) estaba DUPLICADO. El módulo
// audit-service de cliente fue retirado por la consolidación server-side.
import type { Product } from '@/types';
// CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§3): liquidación al
// confirmar — el MISMO editor unificado de pagos que Servicios Recibidos
// (CP-FIN-003): medio × moneda × importe × tasa × referencia, multipago.
import {
  newPaymentRow, rowsToPayload, rowsAreValid, rowsCupTotal, payRowsFingerprint,
  type PaymentEditorRow,
} from '@/components/payments/PaymentRowsEditor';
import { useStoreRates } from '@/hooks/useStoreRates';
import { formatOperationDateForRPC } from '@/components/ui/OperationDatePicker';

// ────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────

export interface ReceptionItem {
  product_id: string | null;
  sku: string;
  name: string;
  quantity: number;
  unit_cost: number;
  unit_of_measure: string;
  sale_price: number | null;
  is_new: boolean;
  update_price: boolean;
  // REC-1 QW-R1: ID local único para evitar stale index en delete confirmation.
  local_id: string;
  // REC-2 MM-R4: Soporte de variantes (ej. peso, talla, color).
  // null = unidad base del producto.
  variant_id: string | null;
  variant_name: string | null;
  conversion_factor: number | null;
  // FIX-GAP2: Moneda y tasa de cambio por item para costeo dinámico
  moneda_recepcion: string;
  tasa_cambio_recepcion: number;
  // FIX-MULTI-MONEDA: Moneda del precio de venta (puede diferir de la moneda de compra)
  price_currency: string;
}

export type ImportWizardStep = 'upload' | 'preview' | 'confirm';

/**
 * CP-LOG-RECEPTION-MASTER-CATALOG-INTEGRITY-001 (§5): estados funcionales del
 * motor de clasificación del importador. Los estados legacy ('new' /
 * 'existing' / 'price_changed') se conservan como equivalente visual de
 * new_local/identified para tiendas NO conectadas y compatibilidad interna.
 */
export type ImportRowStatus =
  | 'identified'        // A · existe en el maestro, activo y vinculado (se usa el existente)
  | 'activate_local'    // B · existe en el maestro; se activará en esta tienda
  | 'reactivate_master' // C · existe pero inactivo GLOBALMENTE (requiere reactivación explícita)
  | 'new_master'        // D · verdaderamente nuevo: se creará PRIMERO en el Catálogo Maestro
  | 'new_local'         // (tienda no conectada) alta local histórica
  | 'review'            // E · ambiguo/conflictivo: no se crea ni activa nada
  | 'error'             // validación de datos de la fila
  // legacy (equivalentes visuales):
  | 'new' | 'existing' | 'price_changed';

export interface ImportSummaryCounts {
  total: number;
  identified: number;
  activate_local: number;
  reactivate_master: number;
  new_master: number;
  new_master_blocked: number;
  new_local: number;
  review: number;
  error: number;
  valid_lines: number;
  valid_lines_with_reactivation: number;
  catalog_connected?: boolean;
}

export interface ClassifiedRow {
  sku: string;
  name: string;
  quantity: number;
  unitCost: number;
  unitOfMeasure: string;
  salePrice: number | null;
  status: ImportRowStatus;
  existingProduct: Product | null;
  errors: string[];
  // FIX-P1.2: moneda y tasa leídas del Excel (o fallback al global)
  moneda?: string;
  tasa?: number;
  // CP-LOG-RECEPTION-...-001: datos del motor backend
  productId?: string | null;
  masterProductId?: string | null;
  masterName?: string | null;
  // CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 §4/§6: nombre que SE UTILIZARÁ
  // (autoridad del Catálogo Maestro para productos existentes; nombre inicial
  // del Excel SOLO para verdaderamente nuevos). 'name' conserva la fidelidad
  // del Excel para la trazabilidad de la previsualización.
  effectiveName?: string | null;
  orphanLocal?: boolean;
  canCreateMaster?: boolean;
  reasons?: string[];
  /** confirmación explícita de reactivación global (clase C) */
  reactivationConfirmed?: boolean;
}

// REC-2 MM-R10: Unidades de medida estructuradas (en vez de string libre).
export const UNIT_OF_MEASURE_OPTIONS = [
  'unidad', 'kg', 'g', 'L', 'ml', 'caja', 'paquete', 'saco',
  'docena', 'metro', 'metro²', 'rollo',
] as const;

// Estructura compatible con ExtractedItem del InvoiceOCRModal.
interface OCRImportItem {
  name: string;
  sku: string | null;
  quantity: number;
  unit_cost: number;
  unit_of_measure: string;
  sale_price: number | null;
}

interface SuccessData {
  open: boolean;
  receiptId: string | null;
  supplier: string;
  invoiceNumber: string;
  itemCount: number;
  // PR-2 C2: totalCost puede ser null si algún item tenía tasa inválida
  // (aunque handleSubmit valida antes de enviar, dejamos null como posibilidad)
  totalCost: number | null;
  receptionDate: string;
  newProductsCount: number;
  // CP-CAT-MAESTRO-003: cuántos productos nuevos quedaron vinculados al
  // Catálogo Maestro (null = sin dato / tienda no conectada).
  newProductsMasterLinkedCount: number | null;
  priceUpdatedCount: number;
}

// ────────────────────────────────────────────────────────────
// Hook
// ────────────────────────────────────────────────────────────

// CP-RECEP-001 (2026-11-25): el generador AUTO-* del cliente fue ELIMINADO.
// Historial: era un fallback `AUTO-${Date.now()36}-${seq36}` para altas sin
// SKU — colisionaba en el mismo milisegundo (FIX FLAKY) y, sobre todo,
// producía códigos FUERA del consecutivo del Catálogo Maestro (17 maestros
// AUTO-* verificados en producción con la recepción 47380573 de ENERVIDA).
// Ahora el servidor asigna el siguiente código oficial vía RPC
// next_master_catalog_sku (advisory lock por tenant) — el frontend nunca
// inventa códigos.

interface UseReceptionStateOptions {
  preselectedProduct?: Product | null;
  onCancel?: () => void;
}

export function useReceptionState({ preselectedProduct, onCancel }: UseReceptionStateOptions) {
  const { user } = useAuthStore();
  const { setCurrentView } = useUIStore();
  // Política de secuencia global per-store: fecha MAX para validación forward-only
  const { data: globalDateInfo } = useGlobalOperationDate(user?.activeStoreId);

  // EM-R1: Modo Recepción Express.
  // Si viene del botón Express del historial, activar automáticamente.
  const [expressMode, setExpressMode] = useState(() => {
    try {
      const auto = sessionStorage.getItem('reception-express-auto');
      if (auto === 'true') {
        sessionStorage.removeItem('reception-express-auto');
        return true;
      }
    } catch { /* ignore */ }
    return false;
  });

  // EM-R4: OCR de factura
  const [showOCR, setShowOCR] = useState(false);

  // ── Form ──────────────────────────────────────────────────
  const [supplier, setSupplier] = useState('');
  // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot de identificación del
  // proveedor entregado por SupplierSelector (clasificador). Se congela en
  // receipts.supplier_code/address/phone/tax_id al registrar la recepción.
  const [supplierMeta, setSupplierMeta] = useState<{
    code?: string | null;
    tax_id?: string | null;
    phone?: string | null;
    address?: string | null;
    source?: 'master' | 'local' | 'manual';
  } | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<ReceptionItem[]>([]);
  // REC-1 QW-R4: Fecha de recepción editable (default hoy).
  // MISIÓN POLÍTICA TEMPORAL: hoy = día de NEGOCIO Habana (no slice UTC del
  // navegador). Sirve de default del input, de su atributo max (la vista lo
  // consume como s.todayStr) y de tope de la validación pre-envío.
  const todayStr = todayBusinessDay(); // YYYY-MM-DD (Habana)
  const [receptionDate, setReceptionDate] = useState(todayStr);
  // MISIÓN FECHAS DE TRABAJO: aplicar la preferencia de trabajo del usuario
  // como default (una vez, si no hubo borrador restaurado ni edición manual).
  const [receptionDateTouched, setReceptionDateTouched] = useState(false);
  useApplyWorkDateDefault('reception', !receptionDateTouched && receptionDate === todayStr, setReceptionDate, user?.activeStoreId);
  // Política forward-only: min attribute para el input type="date".
  // Convierte el ISO timestamp del RPC a formato YYYY-MM-DD.
  const globalMinDate = globalDateInfo?.minAllowedDate
    ? new Date(globalDateInfo.minAllowedDate).toISOString().slice(0, 10)
    : undefined;

  // ── Inline edit ───────────────────────────────────────────
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editQuantity, setEditQuantity] = useState(1);
  const [editCost, setEditCost] = useState(0);
  // FIX-MULTI-MONEDA: estados de edición para moneda, tasa, precio de venta y moneda de venta
  const [editMoneda, setEditMoneda] = useState('CUP');
  const [editTasa, setEditTasa] = useState(1.0);
  const [editSalePrice, setEditSalePrice] = useState<number | null>(null);
  const [editPriceCurrency, setEditPriceCurrency] = useState('CUP');

  // ── Delete confirmation ───────────────────────────────────
  // REC-1 QW-R1: pendingDelete ahora guarda el local_id (string) en vez del index.
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // REC-1 QW-R5: ref del timer de auto-focus (limpieza en unmount — evita
  // que el callback toque `document` tras el desmontaje/teardown).
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // FIX-06: Submit confirmation dialog
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // RLS-FIX: guard anti re-entrada de executeSubmit (protección ante doble
  // invocación del diálogo de confirmación que isSubmitting podría no cubrir
  // dentro del mismo tick de render). Sincronizado con el guard existente
  // de handleSubmit.
  const submitInProgressRef = useRef(false);

  // REC-2 MM-R12: Modal de comprobante post-registro
  const [successData, setSuccessData] = useState<SuccessData>({
    open: false, receiptId: null, supplier: '', invoiceNumber: '',
    itemCount: 0, totalCost: 0, receptionDate: '', newProductsCount: 0,
    newProductsMasterLinkedCount: null, priceUpdatedCount: 0,
  });

  // ── Add Product Modal ─────────────────────────────────────
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [addItemSearch, setAddItemSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [newQuantity, setNewQuantity] = useState(1);
  const [newUnitCost, setNewUnitCost] = useState(0);
  // REC-2 MM-R4: Variante seleccionada (null = unidad base)
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  // FIX-02: Manual add for products not in catalog
  const [manualName, setManualName] = useState('');
  const [manualSku, setManualSku] = useState('');
  const [manualUnitOfMeasure, setManualUnitOfMeasure] = useState<string>('unidad');
  // MISIÓN RECEPCIONES (2026-10-27): verificación de SKU contra el catálogo
  // durante el alta manual (defecto D-A — bloquear altas de SKU existentes).
  const [isCheckingSku, setIsCheckingSku] = useState(false);
  // REC-2 MM-R9: Precio de venta editable en modal
  const [newSalePrice, setNewSalePrice] = useState<number | null>(null);
  // FIX-GAP2: Moneda y tasa de cambio para el formulario de nuevo item
  const [newMoneda, setNewMoneda] = useState<string>('CUP');
  const [newTasa, setNewTasa] = useState<number>(1.0);
  // FIX-MULTI-MONEDA: moneda del precio de venta (puede diferir de la compra)
  const [newPriceCurrency, setNewPriceCurrency] = useState<string>('CUP');
  // MISIÓN RECEPCIONES (2026-10-27): confirmación de descarte del borrador
  // local (defecto D-C — el borrador se restauraba sin opción de eliminarlo).
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  // ─────────────────────────────────────────────────────────────
  // MISIÓN UI/UX RECEPCIONES (2026-10-22): búsqueda en SERVIDOR.
  //
  // Defecto previo (FIX-07): useInventory(storeId, '', '', searchLimit) pedía
  // los PRIMEROS 20 productos (término vacío) y `filteredFormProducts` filtraba
  // client-side sobre esa ventana → cualquier producto en posición >20 era
  // imposible de encontrar sin pulsar «Cargar más» repetidamente (p. ej.
  // «tornillo» → «Sin resultados» con 6 coincidencias en posiciones #83–#169).
  //
  // Ahora: el término debounced viaja al RPC `get_paginated_products`
  // (FTS 'spanish' sobre search_vector + ILIKE name/sku/barcode, ORDER BY name)
  // que busca en TODO el catálogo de la tienda. La paginación es transparente
  // (infinite query: scroll o «Ver más resultados»), sin límites artificiales.
  // ─────────────────────────────────────────────────────────────
  const RECEPTION_SEARCH_PAGE_SIZE = 60;
  const debouncedSearch = useDebounce(addItemSearch.trim(), 250);

  // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§2.1): la búsqueda del
  // modal manual cambia de get_paginated_products (compartida por 9 módulos,
// solo filas locales) a get_products_for_reception — la MISMA RPC del Express.
  // Una tienda conectada al Catálogo Maestro sin filas locales (FERROCARRIL,
  // SHADDAI: 0 products) ahora ve el catálogo de la organización: filas
  // locales ∪ maestros activos sin fila local (source='master'). La forma de
  // retorno es idéntica a useInventory (pages[].products / pages[].total).
  const {
    data: inventoryData,
    isLoading: inventoryLoading,
    isFetching: inventoryFetching,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error: inventoryError,
    refetch: refetchInventory,
  } = useReceptionCatalogSearch(
    user?.activeStoreId || '', debouncedSearch, RECEPTION_SEARCH_PAGE_SIZE
  );
  const products = useMemo(
    () => (inventoryData?.pages || []).flatMap(p => p.products || []),
    [inventoryData]
  );
  // Total de coincidencias según el SERVIDOR para el término actual
  // (no confundir con products.length = resultados ya cargados).
  const searchTotal = inventoryData?.pages?.[0]?.total ?? 0;
  const hasMoreProducts = products.length < searchTotal;
  const loadMoreProducts = useCallback(() => {
    if (!fetchNextPage || !hasNextPage || isFetchingNextPage) return;
    fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  // ── Selección de producto (combobox accesible) ─────────────
  // Índice resaltado por teclado (ArrowUp/ArrowDown); -1 = sin resaltado.
  const [highlightIndex, setHighlightIndex] = useState(-1);

  // ── Import Wizard (FIX-01) ───────────────────────────────
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importStep, setImportStep] = useState<ImportWizardStep>('upload');
  const [classifiedRows, setClassifiedRows] = useState<ClassifiedRow[]>([]);
  // CP-LOG-RECEPTION-...-001 §8: resumen calculado por el BACKEND (classify RPC)
  const [importSummary, setImportSummary] = useState<ImportSummaryCounts | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  // UX-02: Drag-and-drop state
  const [isDragOver, setIsDragOver] = useState(false);
  const dragCounterRef = useRef(0);

  const registerReception = useRegisterReception();
  // Reception-Flow-Fix: hooks para guardar pendiente y confirmar pendiente.
  const savePendingReception = useSavePendingReception();
  const confirmPendingReception = useConfirmPendingReception();

  // ── Pre-fill with preselectedProduct ──────────────────────
  // REC-1 QW-R3: preselectedProduct siempre se agrega (no solo si items.length === 0).
  useEffect(() => {
    if (!preselectedProduct) return;
    const alreadyExists = items.some(i => i.product_id === preselectedProduct.id);
    if (alreadyExists) return;

    setItems(prev => [...prev, {
      product_id: preselectedProduct.id,
      sku: preselectedProduct.sku || '',
      name: preselectedProduct.name,
      quantity: 1,
      unit_cost: preselectedProduct.cost_price || 0,
      unit_of_measure: preselectedProduct.unit_of_measure || 'unidad',
      sale_price: preselectedProduct.price || null,
      is_new: false,
      update_price: false,
      local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      variant_id: null,
      variant_name: null,
      conversion_factor: null,
      moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
      tasa_cambio_recepcion: newTasa,
    }]);
    toast.info(`"${preselectedProduct.name}" agregado desde alerta de stock`);
  }, [preselectedProduct]);

  // REC-1 QW-R10: Persistencia de borrador en localStorage.
  const draftKey = `reception-draft-${user?.activeStoreId ?? 'default'}`;

  // Restaurar borrador al montar
  useEffect(() => {
    try {
      const saved = localStorage.getItem(draftKey);
      if (!saved) return;
      const draft = JSON.parse(saved);
      if (draft.supplier) setSupplier(draft.supplier);
      if (draft.invoiceNumber) setInvoiceNumber(draft.invoiceNumber);
      if (draft.notes) setNotes(draft.notes);
      if (draft.receptionDate) { setReceptionDate(draft.receptionDate); setReceptionDateTouched(true); }
      if (Array.isArray(draft.items) && draft.items.length > 0) {
        const itemsWithLocalId = draft.items.map((it: any, idx: number) => ({
          ...it,
          local_id: it.local_id || `item-restored-${Date.now()}-${idx}`,
        }));
        setItems(itemsWithLocalId);
        toast.info(`Borrador restaurado: ${itemsWithLocalId.length} producto(s)`);
      }
    } catch { /* ignore parse errors */ }
  }, [draftKey]);

  // Guardar borrador en cada cambio
  useEffect(() => {
    try {
      if (supplier || invoiceNumber || notes || items.length > 0) {
        localStorage.setItem(draftKey, JSON.stringify({
          supplier, invoiceNumber, notes, receptionDate, items,
        }));
      } else {
        localStorage.removeItem(draftKey);
      }
    } catch { /* ignore quota errors */ }
  }, [supplier, invoiceNumber, notes, receptionDate, items, draftKey]);

  // MISIÓN RECEPCIONES (2026-10-27) — Defecto D-C: "Eliminar borrador".
  // El borrador localStorage se restaura en cada montaje sin que existiera
  // acción para descartarlo; el usuario veía "Borrador restaurado"
  // indefinidamente tras un intento fallido. handleDiscardDraft limpia el
  // almacenamiento y resetea el formulario COMPLETO (la acción es local: un
  // borrador nunca tocó el servidor — las recepciones pending del servidor se
  // eliminan desde el historial con delete_pending_reception).
  const hasDraftContent = !!(supplier || invoiceNumber || notes || items.length > 0);

  const handleDiscardDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch { /* ignore */ }
    setSupplier('');
    setSupplierMeta(null); // MISIÓN CLASIFICADOR MAESTRO: limpiar snapshot
    setInvoiceNumber('');
    setNotes('');
    setItems([]);
    setPendingDelete(null);
    setEditingIndex(null);
    setReceptionDateTouched(false);
    setReceptionDate(todayStr);
    setShowDiscardConfirm(false);
    toast.success('Borrador eliminado. Puedes comenzar una recepción nueva.');
  };

  // FIX-10: Cleanup delete timer on unmount (+ focus timer REC-1 QW-R5)
  useEffect(() => {
    return () => {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    };
  }, []);

  // FIX-08: Auto-complete cost with cost_price when selecting product
  // REC-2 MM-R9: también autocompleta sale_price
  // REC-2 MM-R4: resetea variante al cambiar producto
  useEffect(() => {
    if (selectedProductId) {
      const p = products.find(pr => pr.id === selectedProductId);
      if (p) {
        setNewUnitCost(p.cost_price || 0);
        setNewSalePrice(p.price || null);
        setSelectedVariantId(null);
      }
    }
  }, [selectedProductId, products]);

  // REC-2 MM-R4: Cuando se selecciona variante, ajustar costo según conversion_factor
  useEffect(() => {
    if (!selectedProductId || !selectedVariantId) return;
    const p = products.find(pr => pr.id === selectedProductId) as Product | undefined;
    if (!p?.product_variants) return;
    const variant = p.product_variants.find(v => v.id === selectedVariantId);
    if (variant) {
      const baseCost = p.cost_price || 0;
      const factor = variant.conversion_factor || 1;
      setNewUnitCost(Number((baseCost * factor).toFixed(2)));
      if (variant.price) setNewSalePrice(variant.price);
    }
  }, [selectedVariantId, selectedProductId, products]);

  // ── Computed ──────────────────────────────────────────────
  // PR-2 C2: calcular totalCost en CUP usando la tasa real de cada item.
  // Si algún item en moneda extranjera no tiene tasa válida (> 1.5),
  // retornar null = "no calculable" para que la UI muestre el estado
  // de error en lugar de un valor incorrecto.
  // No usar || 1 (silent fallback) — la DB es la autoridad, la UI es preview.
  const totalCost = useMemo<number | null>(() => {
    let total = 0;
    for (const i of items) {
      const moneda = (i.moneda_recepcion || 'CUP').toUpperCase();
      if (moneda === 'CUP') {
        // CUP: sin conversión (tasa efectiva = 1)
        total += i.quantity * i.unit_cost;
      } else if (i.tasa_cambio_recepcion && i.tasa_cambio_recepcion > 1.5) {
        // Moneda extranjera con tasa válida: convertir a CUP
        total += i.quantity * i.unit_cost * i.tasa_cambio_recepcion;
      } else {
        // Moneda extranjera sin tasa válida — no calculable
        return null;
      }
    }
    return total;
  }, [items]);

  // MISIÓN UI/UX RECEPCIONES: los resultados YA vienen filtrados por el
  // servidor (todo el catálogo). Aquí solo se aplica ORDEN DE RELEVANCIA
  // client-side sobre la página cargada: 1) código/barcode exacto,
  // 2) código por prefijo, 3) nombre por prefijo, 4) código parcial,
  // 5) nombre parcial, 6) coincidencia FTS (descripción/sinónimos).
  // No se descarta ningún resultado del servidor — solo se reordena.
  const filteredFormProducts = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return products;
    const score = (p: Product): number => {
      const sku = (p.sku || '').toLowerCase();
      const barcode = (p.barcode || '').toLowerCase();
      const name = p.name.toLowerCase();
      if (sku === q || (barcode !== '' && barcode === q)) return 0;
      if (sku.startsWith(q)) return 1;
      if (name.startsWith(q)) return 2;
      if (sku.includes(q)) return 3;
      if (name.includes(q)) return 4;
      return 5;
    };
    return [...products].sort((a, b) =>
      score(a) - score(b) || a.name.localeCompare(b.name)
    );
  }, [products, debouncedSearch]);

  // Import classification counts
  // CP-LOG-RECEPTION-...-001: derivado del resumen BACKEND cuando existe
  // (tienda conectada al Catálogo Maestro); equivalente local para legacy.
  const importCounts = useMemo(() => {
    const c: Record<string, number> = {
      new: 0, existing: 0, price_changed: 0, error: 0,
      identified: 0, activate_local: 0, reactivate_master: 0,
      new_master: 0, new_master_blocked: 0, new_local: 0, review: 0,
    };
    for (const r of classifiedRows) {
      if (c[r.status] !== undefined) c[r.status]++;
    }
    return c;
  }, [classifiedRows]);

  // Derived: variante seleccionada
  const selectedVariant = useMemo(() => {
    if (!selectedProductId || !selectedVariantId) return null;
    const p = products.find(pr => pr.id === selectedProductId) as Product | undefined;
    return p?.product_variants?.find(v => v.id === selectedVariantId) || null;
  }, [selectedProductId, selectedVariantId, products]);

  // ──────────────────────────────────────────────────────────
  // MISIÓN UI/UX RECEPCIONES: selección inequívoca
  // ──────────────────────────────────────────────────────────

  // Producto seleccionado (objeto completo para el bloque de confirmación).
  // Busca en `products` (página cargada); si el producto seleccionado no está
  // en la página actual (p. ej. tras nueva búsqueda), cae a undefined sin error.
  const selectedProduct = useMemo(
    () => (selectedProductId
      ? products.find(p => p.id === selectedProductId) as Product | undefined
      : undefined),
    [products, selectedProductId]
  );

  // Reset del resaltado de teclado cuando cambian los resultados o el término.
  useEffect(() => { setHighlightIndex(-1); }, [debouncedSearch, products.length]);

  // Seleccionar producto: sustitución coherente de la selección anterior.
  // Los efectos FIX-08 / REC-2 MM-R4 recargan costo, venta y variante desde el
  // producto; aquí solo se marca la selección y se lleva el foco a Cantidad
  // (el usuario siempre sabe qué completar a continuación).
  const handleSelectProduct = useCallback((productId: string) => {
    setSelectedProductId(productId);
    setHighlightIndex(-1);
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(() => {
      document.getElementById('item-qty')?.focus();
    }, 80);
  }, []);

  // Volver al estado "sin selección" (modo búsqueda / alta manual).
  // No conserva costo/venta de la selección anterior (evita arrastrar datos
  // de un producto a otro); la cantidad se conserva porque es agnóstica.
  const clearProductSelection = useCallback(() => {
    setSelectedProductId(null);
    setSelectedVariantId(null);
    setNewUnitCost(0);
    setNewSalePrice(null);
  }, []);

  // Navegación por teclado del combobox de búsqueda.
  // ArrowDown/ArrowUp mueven el resaltado; Enter con resaltado activo
  // selecciona el producto resaltado (configuración de recepción); Enter sin
  // resaltado mantiene el flujo de escáner REC-2 MM-R2 (submit del form);
  // Escape limpia el término.
  const handleSearchKeyDown = useCallback((e: ReactKeyboardEvent<HTMLInputElement>) => {
    const count = filteredFormProducts.length;
    const scrollHighlighted = () => {
      if (highlightIndex < 0) return;
      document.getElementById(`rec-option-${highlightIndex}`)?.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown' && count > 0) {
      e.preventDefault();
      setHighlightIndex(prev => (prev + 1) % count);
      setTimeout(scrollHighlighted, 0);
    } else if (e.key === 'ArrowUp' && count > 0) {
      e.preventDefault();
      setHighlightIndex(prev => (prev <= 0 ? count - 1 : prev - 1));
      setTimeout(scrollHighlighted, 0);
    } else if (e.key === 'Enter' && highlightIndex >= 0 && highlightIndex < count) {
      e.preventDefault();
      const p = filteredFormProducts[highlightIndex];
      if (p) handleSelectProduct(p.id);
    } else if (e.key === 'Escape' && addItemSearch) {
      e.preventDefault();
      setAddItemSearch('');
    }
  }, [filteredFormProducts, highlightIndex, addItemSearch, handleSelectProduct]);

  // Resumen de unidades: solo con sentido si TODAS las líneas comparten la
  // misma unidad de medida (la misión prohíbe sumar kg + unidad + caja).
  const unitsSummary = useMemo(() => {
    if (items.length === 0) return null;
    const firstUm = items[0].unit_of_measure;
    if (!items.every(i => i.unit_of_measure === firstUm)) return null;
    return {
      unit: firstUm,
      total: items.reduce((acc, i) => acc + i.quantity, 0),
    };
  }, [items]);

  // ──────────────────────────────────────────────────────────
  // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§3): LIQUIDACIÓN AL
  // CONFIRMAR — paridad operacional con Servicios Recibidos (ADN-008).
  // Mismo editor unificado (PaymentRowsEditor), mismas validaciones, mismo
  // canal atómico (/api/payments → register_supplier_payment_batch) y misma
  // idempotencia estable por fingerprint (ADN-009 §8). La obligación nace en
  // register_reception; la liquidación se registra SOLO tras el éxito del
  // registro — si el pago falla, la recepción queda registrada con su saldo
  // pendiente y el usuario puede liquidarla desde el detalle (sin estados
  // inconsistentes, §3.1).
  // ──────────────────────────────────────────────────────────
  const { rates: liquidarStoreRates } = useStoreRates();
  const authToken = useAuthStore((s) => s.token);
  const [liquidarAhora, setLiquidarAhora] = useState(false);
  const [liquidarRows, setLiquidarRows] = useState<PaymentEditorRow[]>([newPaymentRow({})]);
  // Prefill (paridad Servicios): al activar «Liquidar al confirmar», el lote
  // por defecto es Efectivo + CUP + total exacto de la obligación. El usuario
  // puede cambiar medio/moneda/importe, añadir componentes (pago combinado) o
  // pagar parcial — el saldo pendiente lo mantiene el trigger de pagos.
  useEffect(() => {
    if (liquidarAhora && totalCost !== null && totalCost > 0) {
      setLiquidarRows(prev => {
        const virgen = prev.length === 1 && prev[0].method === 'cash'
          && prev[0].currency === 'CUP' && !(prev[0].amount > 0.005);
        if (virgen) return [{ ...prev[0], amount: Math.round(totalCost * 100) / 100 }];
        return prev;
      });
    }
  }, [liquidarAhora, totalCost]);
  // Idempotencia estable (helper COMPARTIDA payRowsFingerprint): la clave solo
  // cambia cuando cambia el contenido del lote → reintento = replay.
  const liquidarFingerprint = useMemo(() => payRowsFingerprint(liquidarRows), [liquidarRows]);
  const liquidarKeyRef = useRef<string>('');
  useEffect(() => {
    liquidarKeyRef.current = crypto.randomUUID();
  }, [liquidarFingerprint, liquidarAhora]);
  // Validación del lote para la UI (bloquea Registrar si está activado e inválido)
  const liquidarValido = !liquidarAhora
    || (totalCost !== null
        && rowsAreValid(liquidarRows)
        && rowsCupTotal(liquidarRows) > 0.005
        && rowsCupTotal(liquidarRows) <= (totalCost ?? 0) + 0.005);
  const liquidarError = liquidarAhora && totalCost === null
    ? 'Total no calculable (tasa inválida) — no se puede liquidar ahora'
    : liquidarAhora && !liquidarValido
      ? `El pago (${rowsCupTotal(liquidarRows).toFixed(2)} CUP) debe ser > 0 y no exceder el total (${totalCost !== null ? totalCost.toFixed(2) : '?'} CUP)`
      : null;

  // ──────────────────────────────────────────────────────────
  // Add Product Modal
  // ──────────────────────────────────────────────────────────

  const handleOpenForm = () => {
    if (!user?.activeStoreId) { toast.error('No hay una tienda activa seleccionada'); return; }
    setIsFormOpen(true);
    // REC-1 QW-R5: auto-focus al search input al abrir el modal.
    // El timer se registra y limpia en unmount: sin callback huérfano que
    // sobreviva al desmontaje (documento ya no disponible → error).
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(() => {
      document.getElementById('rec-add-item-search')?.focus();
    }, 100);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setAddItemSearch('');
    setSelectedProductId(null);
    setNewQuantity(1);
    setNewUnitCost(0);
    setSelectedVariantId(null);
    setManualName('');
    setManualSku('');
    setManualUnitOfMeasure('unidad');
    setNewMoneda('CUP');
    setNewTasa(1.0);
    setNewPriceCurrency('CUP');
    setNewSalePrice(null);
  };

  // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§2.1): activación de un
  // producto SOLO-MAESTRO (tienda conectada al Catálogo Maestro, sin fila
  // local). Se ejecuta AL AGREGAR (no al seleccionar: navegar/preview no debe
  // crear filas) por el MISMO camino del importador Excel —
  // resolve_reception_import_rows con una fila — que crea/activa la fila local
  // vinculada al maestro con la identidad canónica del maestro y los datos
  // comerciales introducidos en el modal. Mantiene la autoridad del nombre y
  // los mismos permisos que el importador (has_store_access_as).
  const [resolvingMaster, setResolvingMaster] = useState(false);
  const activateMasterForReception = useCallback(async (
    selected: Product,
    unitCost: number,
    salePrice: number | null,
  ): Promise<string | null> => {
    const storeId = useAuthStore.getState().user?.activeStoreId;
    if (!storeId) {
      toast.error('No hay tienda activa para activar el producto del catálogo');
      return null;
    }
    setResolvingMaster(true);
    try {
      // PILOT-010: misma operación del escritor canónico, ahora por la puerta
      // /api/inventory/receptions/import-resolve (JWT de la sesión server-side).
      const data = await resolveImportRowsViaGateway({
        storeId,
        rows: [{
          name: selected.name,
          sku: selected.sku || '',
          barcode: selected.barcode || '',
          unit_of_measure: selected.unit_of_measure || '',
          // El clasificador exige cantidad >= 1 (ERR_INVALID_QUANTITY): la
          // activación es de la IDENTIDAD; la cantidad real la registra la
          // recepción con su costo real.
          quantity: 1,
          ...(unitCost > 0 ? { unit_cost: unitCost } : {}),
          ...(salePrice && salePrice > 0 ? { sale_price: salePrice } : {}),
        }],
        confirmReactivation: [],
      });
      const results = (data?.results || []) as Array<{
        status: string; product_id?: string | null; reasons?: string[];
      }>;
      const first = results[0];
      if (!first || !first.product_id) {
        const reasons = (first?.reasons || []).join(' · ') || 'sin detalle';
        toast.error(
          `No se pudo activar "${selected.name}" del catálogo maestro (${first?.status || 'error'}): ${reasons}`,
          { duration: 9000 },
        );
        return null;
      }
      return first.product_id;
    } catch (e: any) {
      console.error('[reception] activación de maestro falló:', e);
      toast.error(`Error al activar "${selected.name}": ${e?.message || 'desconocido'}`);
      return null;
    } finally {
      setResolvingMaster(false);
    }
  }, []);

  const handleAddItem = async () => {
    if (!selectedProductId) { toast.error('Selecciona un producto'); return; }
    if (resolvingMaster) return;
    const selected = products.find(p => p.id === selectedProductId);
    if (!selected) return;
    // CP-LOG-UNIFICATION-001: fila solo-maestro → activar ANTES de agregar.
    // La fila resultante ya tiene la identidad canónica (nombre del maestro)
    // y los datos comerciales del modal; register_reception opera después
    // sobre un product_id LOCAL real.
    let productId: string = selected.id;
    if (selected.source === 'master') {
      const localId = await activateMasterForReception(selected, newUnitCost, newSalePrice);
      if (!localId) return; // el toast de error ya explicó la causa
      productId = localId;
    }

    // REC-2 MM-R4: validación de duplicados considera variante
    const existingIdx = items.findIndex(item =>
      item.product_id && item.product_id === productId &&
      item.variant_id === (selectedVariantId || null)
    );
    if (existingIdx >= 0) {
      toast.error(`"${selected.name}"${selectedVariant ? ` (${selectedVariant.name})` : ''} ya esta en la recepcion. Editalo directamente.`);
      return;
    }

    // REC-2 MM-R9: Si el usuario cambió el precio de venta, marcar update_price
    const shouldUpdatePrice = newSalePrice !== null && newSalePrice !== (selected.price || null) && newSalePrice > 0;

    setItems(prev => [...prev, {
      product_id: productId,
      sku: selected.sku || '',
      name: selected.name,
      quantity: newQuantity,
      unit_cost: newUnitCost,
      unit_of_measure: selected.unit_of_measure || 'unidad',
      sale_price: newSalePrice,
      is_new: false,
      update_price: shouldUpdatePrice,
      local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      variant_id: selectedVariant?.id || null,
      variant_name: selectedVariant?.name || null,
      conversion_factor: selectedVariant?.conversion_factor || null,
      moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
      tasa_cambio_recepcion: newTasa,
    }]);
    handleCloseForm();
    toast.success(`"${selected.name}"${selected.source === 'master' ? ' (activado del catálogo maestro)' : ''}${selectedVariant ? ` (${selectedVariant.name})` : ''} agregado a la recepcion`);
  };

  // FIX-02: Manual add for products not in catalog
  const handleAddManualProduct = async () => {
    const name = manualName.trim();
    if (!name) { toast.error('El nombre del producto es obligatorio'); return; }

    // CP-RECEP-001: SKU OPCIONAL. Si el usuario no lo teclea, el producto se
    // crea al registrar con el siguiente código del consecutivo OFICIAL del
    // Catálogo Maestro (asignación server-side transaccional). El generador
    // AUTO-* del cliente fue eliminado: producía códigos fuera del consecutivo
    // (17 maestros AUTO-* detectados en producción, recepción 47380573).
    const sku = manualSku.trim();

    if (sku && items.some(i => i.sku.toLowerCase() === sku.toLowerCase())) {
      toast.error(`Ya existe un producto con SKU "${sku}" en esta recepcion`);
      return;
    }
    if (!sku && items.some(i => !i.sku && i.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error(`Ya existe un producto sin SKU llamado "${name}" en esta recepcion`);
      return;
    }

    // MISIÓN RECEPCIONES (2026-10-27) — Defecto D-A: el alta manual NO
    // comprobaba el catálogo de la tienda; el usuario podía agregar un SKU
    // existente como "nuevo" y el fallo (23505 products_sku_store_unique)
    // solo aparecía al registrar, con un mensaje genérico. Ahora se verifica
    // contra el catálogo REAL (RLS con el JWT del usuario) ANTES de agregar:
    // si el SKU existe, se bloquea el alta y se guía a seleccionar el
    // existente (misión §4.1 — modalidades inequívocas).
    if (user?.activeStoreId && manualSku.trim()) {
      setIsCheckingSku(true);
      try {
        const { data: candidates, error: skuErr } = await supabase
          .from('products')
          .select('id, sku, name, cost_price, price, unit_of_measure')
          .eq('store_id', user.activeStoreId)
          .ilike('sku', manualSku.trim())
          .limit(5);
        if (skuErr) throw skuErr;
        // ILIKE sin comodines es exacto salvo %/_ en el SKU: confirmar
        // igualdad case-insensitive para no bloquear por falso positivo.
        const found = (candidates || []).find(
          p => (p.sku || '').toLowerCase() === manualSku.trim().toLowerCase()
        );
        if (found) {
          // Guía activa hacia el producto existente: pre-seleccionarlo y
          // disparar la búsqueda para que el panel de confirmación cargue
          // sus datos reales (identidad, no texto libre).
          setManualSku('');
          setManualName('');
          setAddItemSearch(found.sku || found.name);
          setSelectedProductId(found.id);
          toast.info(
            `El SKU "${found.sku}" ya existe en el catálogo de esta tienda: "${found.name}". ` +
            'Ya quedó seleccionado como producto existente — completa cantidad y costo debajo.',
            { duration: 9000 }
          );
          return;
        }
      } catch (e) {
        // Solo registrar: si la verificación falla por red, la RPC revalida
        // la unicidad en el servidor (fail-safe autoritativo).
        console.error('Error verificando SKU contra el catálogo:', e);
      } finally {
        setIsCheckingSku(false);
      }

      // CP-CAT-MAESTRO-003: aviso informativo si el SKU ya existe en el
      // Catálogo Maestro de la organización (aún sin fila local). El registro
      // lo vinculará automáticamente (register_reception sincroniza el maestro
      // en su transacción); sin pasos manuales extra. Fail-open: cualquier
      // error (p.ej. tienda no conectada) mantiene el flujo normal.
      // Fire-and-forget deliberado: el aviso NO debe retrasar ni bloquear el
      // alta del item (la verificación viaja en segundo plano).
      void findMasterBySku(user?.activeStoreId, manualSku.trim())
        .then(master => {
          if (master) {
            toast.info(
              `El SKU "${master.sku}" ya existe en el Catálogo Maestro de la organización como "${master.name}". ` +
              'Al registrar la recepción quedará vinculado automáticamente.',
              { duration: 9000 }
            );
          }
        })
        .catch(() => { /* fail-open: el alta manual continúa */ });
    }

    setItems(prev => [...prev, {
      product_id: null,
      sku,
      name,
      quantity: newQuantity,
      unit_cost: newUnitCost,
      unit_of_measure: manualUnitOfMeasure,
      sale_price: newSalePrice,
      is_new: true,
      update_price: false,
      local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      variant_id: null,
      variant_name: null,
      conversion_factor: null,
      moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
      tasa_cambio_recepcion: newTasa,
    }]);
    handleCloseForm();
    toast.success(`"${name}" agregado como producto nuevo (se creara al registrar)`);
  };

  // ──────────────────────────────────────────────────────────
  // Item CRUD
  // ──────────────────────────────────────────────────────────

  const handleRequestRemove = (localId: string) => {
    setPendingDelete(localId);
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    deleteTimerRef.current = setTimeout(() => setPendingDelete(null), 8000);
  };

  const handleConfirmRemove = () => {
    if (pendingDelete === null) return;
    const item = items.find(i => i.local_id === pendingDelete);
    if (!item) {
      setPendingDelete(null);
      return;
    }
    setItems(prev => prev.filter(i => i.local_id !== pendingDelete));
    setPendingDelete(null);
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    toast.success(`"${item.name}" eliminado de la recepcion`);
  };

  const handleCancelRemove = () => {
    setPendingDelete(null);
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
  };

  const handleStartEdit = (index: number) => {
    const item = items[index];
    setEditingIndex(index);
    setEditQuantity(item.quantity);
    setEditCost(item.unit_cost);
    // FIX-MULTI-MONEDA: cargar todos los campos editables
    setEditMoneda(item.moneda_recepcion || 'CUP');
    setEditTasa(item.tasa_cambio_recepcion || 1.0);
    setEditSalePrice(item.sale_price);
    setEditPriceCurrency(item.price_currency || 'CUP');
  };

  const handleSaveEdit = () => {
    if (editingIndex === null) return;
    if (editQuantity < 1) { toast.error('La cantidad debe ser al menos 1'); return; }
    if (editCost < 0) { toast.error('El costo no puede ser negativo'); return; }
    setItems(prev => prev.map((item, i) =>
      i === editingIndex
        ? {
            ...item,
            quantity: editQuantity,
            unit_cost: Number(editCost.toFixed(2)),
            // FIX-MULTI-MONEDA: guardar todos los campos editables
            moneda_recepcion: editMoneda,
            price_currency: editPriceCurrency,
            tasa_cambio_recepcion: editTasa,
            sale_price: editSalePrice,
            update_price: editSalePrice !== null && editSalePrice !== item.sale_price,
          }
        : item
    ));
    setEditingIndex(null);
    toast.success('Producto actualizado');
  };

  // ──────────────────────────────────────────────────────────
  // REC-2 MM-R2: Scanner integrado en search input
  // ──────────────────────────────────────────────────────────
  const handleSearchSubmit = useCallback(() => {
    const q = addItemSearch.trim().toLowerCase();
    if (!q) return;

    // 1. Match exacto por SKU
    const skuMatch = products.find(p => p.sku?.toLowerCase() === q);
    if (skuMatch) {
      setItems(prev => {
        const exists = prev.find(it => it.product_id === skuMatch.id);
        if (exists) {
          return prev.map(it =>
            it.local_id === exists.local_id
              ? { ...it, quantity: it.quantity + 1 }
              : it
          );
        }
        return [...prev, {
          product_id: skuMatch.id,
          sku: skuMatch.sku || '',
          name: skuMatch.name,
          quantity: 1,
          unit_cost: skuMatch.cost_price || 0,
          unit_of_measure: skuMatch.unit_of_measure || 'unidad',
          sale_price: skuMatch.price || null,
          is_new: false,
          update_price: false,
          local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          variant_id: null,
          variant_name: null,
          conversion_factor: null,
          moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
          tasa_cambio_recepcion: newTasa,
        }];
      });
      setAddItemSearch('');
      toast.success(`"${skuMatch.name}" agregado`);
      return;
    }

    // 2. Match exacto por barcode
    const barcodeMatch = products.find(p => p.barcode?.toLowerCase() === q);
    if (barcodeMatch) {
      setItems(prev => {
        const exists = prev.find(it => it.product_id === barcodeMatch.id);
        if (exists) {
          return prev.map(it =>
            it.local_id === exists.local_id
              ? { ...it, quantity: it.quantity + 1 }
              : it
          );
        }
        return [...prev, {
          product_id: barcodeMatch.id,
          sku: barcodeMatch.sku || '',
          name: barcodeMatch.name,
          quantity: 1,
          unit_cost: barcodeMatch.cost_price || 0,
          unit_of_measure: barcodeMatch.unit_of_measure || 'unidad',
          sale_price: barcodeMatch.price || null,
          is_new: false,
          update_price: false,
          local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          variant_id: null,
          variant_name: null,
          conversion_factor: null,
          moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
          tasa_cambio_recepcion: newTasa,
        }];
      });
      setAddItemSearch('');
      toast.success(`"${barcodeMatch.name}" agregado (barcode)`);
      return;
    }

    // 3. Sin match exacto: si solo hay 1 resultado fuzzy, agregarlo
    const fuzzy = products.filter(p =>
      p.name.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q)
    );

    if (fuzzy.length === 1) {
      setSelectedProductId(fuzzy[0].id);
      toast.info(`"${fuzzy[0].name}" seleccionado — confirma cantidad y costo`);
      return;
    }

    if (fuzzy.length === 0) {
      toast.error(`No se encontró producto con "${addItemSearch}"`);
    }
  }, [addItemSearch, products]);

  // ──────────────────────────────────────────────────────────
  // FIX-01 + FIX-04: Excel Import Wizard (3 steps)
  // ──────────────────────────────────────────────────────────

  const resetImportWizard = () => {
    setIsImportOpen(false);
    setImportStep('upload');
    setClassifiedRows([]);
    setImportSummary(null);
    setIsImporting(false);
  };

  const handleOpenImport = () => {
    setIsImportOpen(true);
    setImportStep('upload');
    setClassifiedRows([]);
    setImportSummary(null);
  };

  // CP-LOG-RECEPTION-...-001 §5.C: confirmación EXPLÍCITA e individual de la
  // reactivación global de un maestro archivado (alcance: todas las tiendas
  // conectadas de la organización). Sin esta marca la fila queda bloqueada.
  const toggleReactivationConfirm = (sku: string) => {
    setClassifiedRows(prev => prev.map(r =>
      r.sku === sku && r.status === 'reactivate_master'
        ? { ...r, reactivationConfirmed: !r.reactivationConfirmed }
        : r,
    ));
  };

  const handleImportFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.match(/\.(xlsx?|csv)$/i)) {
      toast.error('Solo se permiten archivos Excel (.xlsx, .xls) o CSV (.csv)');
      e.target.value = '';
      return;
    }
    e.target.value = '';

    setIsImporting(true);
    try {
      const XLSX = await import('@e965/xlsx');
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });

      // Read supplier/invoice from Info sheet
      if (workbook.SheetNames.includes('Info')) {
        const metaData = XLSX.utils.sheet_to_json<(string | number)[][]>({ sheet: 'Info', header: 1 });
        if (metaData.length > 0) {
          const supplierVal = metaData[0]?.[1];
          if (supplierVal && !supplier) setSupplier(String(supplierVal));
          const invoiceVal = metaData[1]?.[1];
          if (invoiceVal && !invoiceNumber) setInvoiceNumber(String(invoiceVal));
        }
      }

      const sheetName = workbook.SheetNames.includes('Productos') ? 'Productos' : workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet);

      if (rows.length === 0) {
        toast.error('El archivo Excel no contiene datos');
        setIsImporting(false);
        return;
      }

      // ────────────────────────────────────────────────────────────
      // CP-LOG-RECEPTION-MASTER-CATALOG-INTEGRITY-001 (§4/§5/§8):
      // clasificación BACKEND-AUTORITATIVA. El motor del servidor consulta el
      // Catálogo Maestro SIN excluir productos por estado (maestros archivados
      // y filas locales inactivas incluidas) y devuelve el resumen calculado.
      // CAUSA RAÍZ corregida: antes se consultaba SOLO products de la tienda
      // con is_active=true → los productos del maestro sin fila local o con
      // fila inactiva se anunciaban como "nuevos" (duplicaciones).
      // ────────────────────────────────────────────────────────────
      const storeId = user?.activeStoreId;
      if (!storeId) {
        toast.error('No hay una tienda activa seleccionada');
        setIsImporting(false);
        return;
      }

      // Parseo literal de las filas (fidelidad: el SKU NO se reformatea aquí;
      // la normalización para comparar vive en el backend).
      const parsedRows: {
        sku: string; name: string; quantity: number; unit_cost: number;
        unit_of_measure: string; sale_price: number | null;
        moneda?: string; tasa?: number;
      }[] = [];
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx];
        const sku = String(row['SKU'] || row['sku'] || row['Codigo'] || row['codigo'] || '').trim();
        const name = String(row['Nombre'] || row['nombre'] || row['Producto'] || row['producto'] || row['Name'] || '').trim();
        if (!name && !sku) continue; // skip empty rows
        const quantity = Number(row['Cantidad'] || row['cantidad'] || row['Qty'] || 0);
        const unitCost = Number(row['Costo Unitario'] || row['costo_unitario'] || row['Costo'] || row['costo'] || 0);
        const unitOfMeasure = String(row['Unidad de Medida'] || row['unidad'] || row['UM'] || 'unidad').trim();
        const salePriceRaw = row['Precio Venta'] || row['precio_venta'] || row['Precio'] || row['precio'] || null;
        const salePrice = salePriceRaw !== null ? Number(salePriceRaw) : null;
        const rowMoneda = String(row['Moneda'] || row['moneda'] || row['Currency'] || '').trim().toUpperCase() || undefined;
        const rowTasa = Number(row['Tasa'] || row['tasa'] || row['Tasa de Cambio'] || row['exchange_rate'] || 0) || undefined;
        parsedRows.push({
          sku, name, quantity, unit_cost: unitCost,
          unit_of_measure: unitOfMeasure, sale_price: salePrice,
          ...(rowMoneda ? { moneda: rowMoneda } : {}),
          ...(rowTasa ? { tasa: rowTasa } : {}),
        });
      }

      if (parsedRows.length === 0) {
        toast.error('No se encontraron productos validos en el archivo');
        setIsImporting(false);
        return;
      }

      // Clasificación canónica (backend). Fail-closed: si el motor no responde
      // NO se clasifica en el cliente (evita el anuncio erróneo de "nuevos").
      const { data: classifyRes, error: classifyErr } = await supabase.rpc(
        'classify_reception_import_rows',
        { p_store_id: storeId, p_rows: parsedRows },
      );
      if (classifyErr || !classifyRes) {
        console.error('Error clasificando contra el Catálogo Maestro:', classifyErr);
        toast.error(
          classifyErr?.message?.includes('ERR_')
            ? `No se pudo clasificar la importación: ${classifyErr.message}`
            : 'No se pudo clasificar la importación contra el Catálogo Maestro. Verifica tu conexión e inténtalo de nuevo.',
          { duration: 8000 },
        );
        setIsImporting(false);
        return;
      }

      // Precios actuales de la tienda SOLO para detectar cambios de precio de
      // venta en productos identificados (visual + update_price).
      const { data: allStoreProducts } = await supabase
        .from('products')
        .select('id, sku, name, cost_price, price, unit_of_measure')
        .eq('store_id', storeId)
        .eq('is_active', true);
      const priceBySku = new Map<string, number>();
      for (const p of (allStoreProducts ?? [])) {
        if (p.sku) priceBySku.set(p.sku.toLowerCase(), p.price ?? 0);
      }

      const backendRows = ((classifyRes as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[];
      const classified: ClassifiedRow[] = parsedRows.map((parsed, idx) => {
        const b = backendRows[idx] ?? {};
        const bStatus = String(b.status ?? 'error') as ImportRowStatus;
        const bReasons = Array.isArray(b.reasons) ? (b.reasons as string[]) : [];
        const reasons = bReasons.map(r => String(r));
        const productId = (b.product_id as string | null) ?? null;

        // Mapeo visual de estados del backend → estados de fila.
        let status: ImportRowStatus = bStatus;
        if (bStatus === 'identified' && productId
            && parsed.sale_price !== null && parsed.sale_price > 0
            && priceBySku.get(parsed.sku.toLowerCase()) !== parsed.sale_price) {
          status = 'price_changed'; // variante de A: se usa el existente Y se ofrece actualizar precio
        }
        if (bStatus === 'new_local') status = 'new';              // equivalente visual legacy
        if (bStatus === 'identified') {
          // 'existing' como equivalente visual para identified sin cambio de precio
          if (status === 'identified') status = 'existing';
        }
        // new_master sin autorización → cuenta como revisión (bloqueada)
        if (bStatus === 'new_master' && b.can_create_master === false) {
          // mantiene status new_master; la UI lo muestra bloqueado con razón
        }

        return {
          sku: parsed.sku || String(b.sku ?? ''),
          name: parsed.name || String(b.name ?? ''),
          quantity: Math.max(0.0001, Number(parsed.quantity.toFixed(4))),
          unitCost: parsed.unit_cost,
          unitOfMeasure: parsed.unit_of_measure || 'unidad',
          salePrice: parsed.sale_price,
          status,
          // CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 §6: el producto
          // existente se muestra con su nombre CANÓNICO (effective_name del
          // motor = maestro), no con el nombre del Excel.
          existingProduct: productId ? ({ id: productId, sku: parsed.sku, name: String(b.effective_name ?? b.name ?? parsed.name), price: priceBySku.get(parsed.sku.toLowerCase()) ?? 0 } as unknown as Product) : null,
          errors: bStatus === 'error' ? (reasons.length ? reasons : ['Fila inválida']) : [],
          moneda: parsed.moneda,
          tasa: parsed.tasa,
          productId,
          masterProductId: (b.master_product_id as string | null) ?? null,
          masterName: (b.master_name as string | null) ?? null,
          effectiveName: (b.effective_name as string | null) ?? null,
          orphanLocal: b.orphan_local === true,
          canCreateMaster: b.can_create_master !== false,
          reasons,
        };
      });

      if (classified.length === 0) {
        toast.error('No se encontraron productos validos en el archivo');
        setIsImporting(false);
        return;
      }

      // Resumen del BACKEND (misión §8: cifras reales, no contadores del FE).
      const bSummary = ((classifyRes as { summary?: Record<string, unknown> }).summary ?? {}) as Record<string, unknown>;
      setImportSummary({
        total: Number(bSummary.total ?? classified.length),
        identified: Number(bSummary.identified ?? 0),
        activate_local: Number(bSummary.activate_local ?? 0),
        reactivate_master: Number(bSummary.reactivate_master ?? 0),
        new_master: Number(bSummary.new_master ?? 0),
        new_master_blocked: Number(bSummary.new_master_blocked ?? 0),
        new_local: Number(bSummary.new_local ?? 0),
        review: Number(bSummary.review ?? 0),
        error: Number(bSummary.error ?? 0),
        valid_lines: Number(bSummary.valid_lines ?? 0),
        valid_lines_with_reactivation: Number(bSummary.valid_lines_with_reactivation ?? 0),
        catalog_connected: (classifyRes as { catalog_connected?: boolean }).catalog_connected,
      });

      setClassifiedRows(classified);
      setImportStep('preview');
    } catch (err) {
      console.error('Error importing Excel:', err);
      toast.error('Error al procesar el archivo Excel');
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportBack = () => {
    if (importStep === 'confirm') setImportStep('preview');
    else if (importStep === 'preview') { setImportStep('upload'); setClassifiedRows([]); }
  };

  // UX-04 + CP-LOG-RECEPTION-...-001 §5/§6/§8: ejecución de la importación.
  // Clases B/C/D se RESUELVEN con el escritor canónico ANTES de agregar las
  // líneas (activación local / reactivación global confirmada / creación de
  // maestro), y el resumen informa las CIFRAS REALES del backend.
  const handleImportToReception = async () => {
    const storeId = user?.activeStoreId;
    if (!storeId) {
      toast.error('No hay una tienda activa seleccionada');
      return;
    }

    // Filas accionables: se agregan a la recepción (identificadas, con cambio
    // de precio y new_local legacy). Clases B/C/D se resuelven primero.
    // Review/error (y reactivación no confirmada o sin autorización): NO se
    // agregan NADA (misión §5.E: "No se creará ni activará ningún producto
    // hasta resolver la identificación").
    const actionable = classifiedRows.filter(r =>
      ['existing', 'price_changed', 'new', 'activate_local', 'reactivate_master', 'new_master'].includes(r.status),
    );

    // Clase C sin confirmación explícita → bloqueada con explicación.
    const reactivationRows = classifiedRows.filter(r => r.status === 'reactivate_master');
    const unconfirmedReactivation = reactivationRows.filter(r => !r.reactivationConfirmed);
    // Clase D sin autorización → bloqueada con explicación.
    const unauthorizedNewMaster = classifiedRows.filter(r => r.status === 'new_master' && r.canCreateMaster === false);

    const needsResolve = classifiedRows.filter(r =>
      ['activate_local', 'reactivate_master', 'new_master'].includes(r.status)
      && !(r.status === 'reactivate_master' && !r.reactivationConfirmed)
      && !(r.status === 'new_master' && r.canCreateMaster === false),
    );

    const blockedRows = [
      ...unconfirmedReactivation.map(r => ({ sku: r.sku, reason: 'Reactivación global NO confirmada: marca la confirmación explícita o quita la fila.' })),
      ...unauthorizedNewMaster.map(r => ({ sku: r.sku, reason: 'Sin permiso para crear productos en el Catálogo Maestro (requiere rol admin/manager/encargado).' })),
    ];

    // ── Resolución canónica (escritor backend) para B/C/D ──
    let resolvedByIndex = new Map<number, { product_id: string | null; sku?: string; blocked?: string[] }>();
    if (needsResolve.length > 0) {
      setIsImporting(true);
      try {
        const resolvePayload = needsResolve.map(r => ({
          // CP-RECEP-001: sku '' → null (el servidor la trata como fila sin
          // código y le asignará el siguiente del consecutivo oficial).
          sku: r.sku || null,
          name: r.name,
          quantity: r.quantity,
          unit_cost: r.unitCost,
          unit_of_measure: r.unitOfMeasure || 'unidad',
          sale_price: r.salePrice,
          price_currency: newPriceCurrency,
        }));
        const confirmReactivation = reactivationRows
          .filter(r => r.reactivationConfirmed)
          .map(r => r.sku);
        // PILOT-010: resolución por la puerta del dominio (misma respuesta de
        // la RPC — el mapeo posicional por índice se conserva intacto).
        let resolveRes: { results?: Record<string, unknown>[] } | null = null;
        try {
          resolveRes = (await resolveImportRowsViaGateway({
            storeId,
            rows: resolvePayload,
            confirmReactivation,
          })) as { results?: Record<string, unknown>[] } | null;
        } catch (resolveErr) {
          console.error('Error resolviendo productos del importador:', resolveErr);
          toast.error(
            `No se pudo preparar la importación: ${resolveErr instanceof Error ? resolveErr.message : 'error del servidor'}. No se creó ni activó nada.`,
            { duration: 9000 },
          );
          setIsImporting(false);
          return;
        }
        const results = (resolveRes?.results ?? []) as Record<string, unknown>[];
        results.forEach((res, i) => {
          const idx = Number(res.index ?? (i + 1)) - 1;
          const action = String(res.action ?? '');
          if (action === 'blocked') {
            const reasons = Array.isArray(res.reasons) ? (res.reasons as string[]).map(String) : ['Bloqueada por el servidor'];
            resolvedByIndex.set(idx, { product_id: null, blocked: reasons });
            blockedRows.push({ sku: String(res.sku ?? ''), reason: reasons.join(' · ') });
          } else {
            // CP-RECEP-001: el código puede haber sido asignado por el servidor
            // (fila nueva sin SKU) — viaja en res.sku y adopta la línea.
            resolvedByIndex.set(idx, {
              product_id: (res.product_id as string | null) ?? null,
              sku: String(res.sku ?? '') || undefined,
            });
          }
        });
      } finally {
        setIsImporting(false);
      }
    }

    // ── Construcción de líneas de recepción ──
    let resolveCursor = -1; // índice secuencial dentro de needsResolve
    const newItems: ReceptionItem[] = [];
    for (const r of classifiedRows) {
      const isActionableClass = actionable.includes(r);
      if (!isActionableClass) continue;

      let productId: string | null = r.productId ?? r.existingProduct?.id ?? null;
      let isNew = r.status === 'new'; // legacy: tienda no conectada

      if (['activate_local', 'reactivate_master', 'new_master'].includes(r.status)) {
        const skip = (r.status === 'reactivate_master' && !r.reactivationConfirmed)
          || (r.status === 'new_master' && r.canCreateMaster === false);
        if (skip) continue;
        resolveCursor += 1;
        const resolved = resolvedByIndex.get(resolveCursor);
        if (!resolved || !resolved.product_id) continue; // bloqueada por el servidor
        productId = resolved.product_id;
        isNew = false; // ya existe (creado/activado por el escritor canónico)
        // CP-RECEP-001: la fila adopta el código oficial si el servidor lo asignó.
        if (resolved.sku) (r as { sku?: string }).sku = resolved.sku;
      }

      newItems.push({
        product_id: productId,
        sku: r.sku,
        // CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 §7: la línea de recepción
        // muestra el nombre oficial del Catálogo Maestro (effective_name del
        // motor: maestro canónico para existentes; nombre inicial del Excel
        // SOLO para verdaderamente nuevos). El nombre del Excel queda en la
        // previsualización como referencia, no en la línea.
        name: effectiveImportName(r),
        quantity: r.quantity,
        unit_cost: r.unitCost,
        unit_of_measure: r.unitOfMeasure || 'unidad',
        sale_price: r.salePrice,
        is_new: isNew,
        update_price: r.status === 'price_changed',
        local_id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${r.sku}`,
        variant_id: null,
        variant_name: null,
        conversion_factor: null,
        // FIX-P1.2: usar moneda/tasa del Excel si existe, sino fallback al global
        moneda_recepcion: r.moneda || newMoneda,
        price_currency: newPriceCurrency,
        tasa_cambio_recepcion: r.tasa || newTasa,
      });
    }

    // Merge with existing items (avoid duplicates by SKU)
    const existingSkus = new Set(items.map(i => i.sku.toLowerCase()));
    const toAdd = newItems.filter(ni => !existingSkus.has(ni.sku.toLowerCase()));

    if (toAdd.length === 0 && blockedRows.length === 0) {
      toast.warning('Todos los productos del archivo ya estan en la recepcion');
      resetImportWizard();
      return;
    }

    setItems(prev => [...prev, ...toAdd]);

    // ── Resumen con CIFRAS REALES (resultado del escritor canónico + filas) ──
    const parts: string[] = ['Importacion completada'];
    const identifiedCount = toAdd.filter(i => !i.is_new && i.product_id && !i.update_price).length;
    const resolvedOk = (r: ClassifiedRow) => {
      const idx = needsResolve.indexOf(r);
      return idx >= 0 && !!resolvedByIndex.get(idx)?.product_id;
    };
    const activatedCount = classifiedRows.filter(r => r.status === 'activate_local' && resolvedOk(r)).length;
    const reactivatedCount = classifiedRows.filter(r => r.status === 'reactivate_master' && r.reactivationConfirmed && resolvedOk(r)).length;
    const mastersCreatedCount = classifiedRows.filter(r => r.status === 'new_master' && r.canCreateMaster !== false && resolvedOk(r)).length;
    const priceChangeCount = toAdd.filter(i => i.update_price).length;
    const reviewCount = classifiedRows.filter(r => r.status === 'review').length
      + unconfirmedReactivation.length + unauthorizedNewMaster.length
      + (blockedRows.length - unconfirmedReactivation.length - unauthorizedNewMaster.length);
    const errorCount = classifiedRows.filter(r => r.status === 'error').length;

    parts.push(`Productos identificados: ${identifiedCount}.`);
    if (activatedCount > 0) parts.push(`Productos activados en esta tienda: ${activatedCount}.`);
    if (mastersCreatedCount > 0) parts.push(`Nuevos productos creados en el Catálogo Maestro: ${mastersCreatedCount}.`);
    if (reactivatedCount > 0) parts.push(`Maestros reactivados globalmente: ${reactivatedCount}.`);
    if (priceChangeCount > 0) parts.push(`${priceChangeCount} con cambio de precio.`);
    if (reviewCount > 0) parts.push(`Productos que requieren revisión: ${reviewCount}.`);
    if (errorCount > 0) parts.push(`Errores: ${errorCount}.`);
    parts.push(`Líneas de recepción importadas: ${toAdd.length}.`);

    toast.success(parts.join(' '), { duration: 8000 });
    if (blockedRows.length > 0) {
      toast.warning(
        `Filas bloqueadas (NO se crearon ni activaron):\n${blockedRows.slice(0, 6).map(b => `· ${b.sku || '(sin SKU)'}: ${b.reason}`).join('\n')}${blockedRows.length > 6 ? `\n… y ${blockedRows.length - 6} más` : ''}`,
        { duration: 12000 },
      );
    }
    resetImportWizard();
  };

  // UX-02: Drag-and-drop handlers
  const handleDragEnter = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current++;
    if (dragCounterRef.current === 1) setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) setIsDragOver(false);
  }, []);

  const handleDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDropProcessFile = useCallback(async (file: File) => {
    if (!file.name.match(/\.(xlsx?|csv)$/i)) {
      toast.error('Solo se permiten archivos Excel (.xlsx, .xls) o CSV (.csv)');
      return;
    }
    setIsImportOpen(true);
    setImportStep('upload');
    setClassifiedRows([]);
    const fakeEvent = { target: { files: [file], value: '' } } as unknown as ChangeEvent<HTMLInputElement>;
    await handleImportFileSelect(fakeEvent);
  }, [handleImportFileSelect]);

  const handleDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleDropProcessFile(file);
  }, [handleDropProcessFile]);

  // ──────────────────────────────────────────────────────────
  // FIX-04: Excel Export (template + current items)
  // ──────────────────────────────────────────────────────────

  const handleExportExcel = async () => {
    try {
      const toastId = toast.loading('Preparando Excel...');
      const XLSX = await import('@e965/xlsx');
      const workbook = XLSX.utils.book_new();

      if (items.length === 0) {
        // R1: plantilla con columnas Moneda y Tasa (multi-moneda).
        // El parser en handleImportFileSelect (lineas 677-678) ya acepta estas
        // columnas; la plantilla oficial debe exponerlas para que el usuario
        // pueda importar recepciones en USD/EUR/MLC sin perder la moneda
        // original. El Costo Unitario se expresa en la moneda indicada en
        // Moneda; la conversion a CUP la hace el sistema al confirmar.
        const exampleData = [
          { 'SKU': 'PROD-001', 'Nombre': 'Arroz Integral 5kg', 'Cantidad': 50, 'Costo Unitario': 12.50, 'Unidad de Medida': 'unidad', 'Precio Venta': 20.00, 'Moneda': 'CUP', 'Tasa': 1 },
          { 'SKU': 'PROD-002', 'Nombre': 'Aceite de Oliva 1L (ejemplo USD)', 'Cantidad': 30, 'Costo Unitario': 8.75, 'Unidad de Medida': 'unidad', 'Precio Venta': '', 'Moneda': 'USD', 'Tasa': 500 },
          { 'SKU': 'PROD-003', 'Nombre': 'Clavos 1kg', 'Cantidad': 100, 'Costo Unitario': 3.20, 'Unidad de Medida': 'kg', 'Precio Venta': '', 'Moneda': '', 'Tasa': '' },
        ];
        const ws = XLSX.utils.json_to_sheet(exampleData);
        ws['!cols'] = [{ wch: 20 }, { wch: 35 }, { wch: 12 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 10 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(workbook, ws, 'Productos');

        const metaRows = [
          ['INSTRUCCIONES'],
          [],
          ['1. Reemplaza los datos de ejemplo con los tuyos.'],
          ['2. SKU y Nombre son obligatorios (al menos uno).'],
          ['3. "Unidad de Medida" y "Precio Venta" son OPCIONALES.'],
          ['   - Si el producto NO existe: se creara con los datos proporcionados.'],
          ['   - Si el producto existe y "Precio Venta" difiere: se preguntara antes de actualizar.'],
          ['4. Las filas sin nombre ni SKU se omitiran automaticamente.'],
          [],
          ['5. MONEDA Y TASA (multi-moneda):'],
          ['   - "Costo Unitario" se expresa en la moneda indicada en "Moneda".'],
          ['   - Para USD u otra moneda extranjera, "Tasa" representa la tasa'],
          ['     de conversion a CUP utilizada por la recepcion.'],
          ['   - Si "Moneda" esta vacia, se asume CUP con tasa 1.'],
          ['   - Tasa = CUP por unidad de moneda extranjera (ej: 500 para USD).'],
          ['     El valor 500 es SOLO un ejemplo; usa la tasa real de la compra.'],
          ['   - El sistema calcula el costo en CUP al confirmar:'],
          ['     costo_cup = unit_cost * tasa.'],
          [],
          ['Proveedor', supplier || ''],
          ['N Factura', invoiceNumber || ''],
        ];
        const infoSheet = XLSX.utils.aoa_to_sheet(metaRows);
        infoSheet['!cols'] = [{ wch: 20 }, { wch: 55 }];
        XLSX.utils.book_append_sheet(workbook, infoSheet, 'Info');

        XLSX.writeFile(workbook, `plantilla-recepcion-${Date.now()}.xlsx`);
        toast.success('Plantilla descargada. Completa los datos e importa.', { id: toastId });
      } else {
        // R1: incluir Moneda y Tasa al exportar items existentes (round-trip).
        // El parser las lee al reimportar, preservando la moneda original.
        const exportData = items.map(item => ({
          'SKU': item.sku || '',
          'Nombre': item.name,
          'Cantidad': item.quantity,
          'Costo Unitario': Number(item.unit_cost.toFixed(2)),
          'Unidad de Medida': item.unit_of_measure,
          'Precio Venta': item.sale_price ? Number(item.sale_price.toFixed(2)) : '',
          'Moneda': item.moneda_recepcion || 'CUP',
          'Tasa': item.tasa_cambio_recepcion || 1,
        }));
        const ws = XLSX.utils.json_to_sheet(exportData);
        ws['!cols'] = [{ wch: 20 }, { wch: 35 }, { wch: 12 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 10 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(workbook, ws, 'Productos');

        const metaRows = [
          ['Proveedor', supplier || ''],
          ['N Factura', invoiceNumber || ''],
          ['Notas', notes || ''],
          ['Fecha', new Date().toLocaleDateString()],
        ];
        const infoSheet = XLSX.utils.aoa_to_sheet(metaRows);
        infoSheet['!cols'] = [{ wch: 15 }, { wch: 50 }];
        XLSX.utils.book_append_sheet(workbook, infoSheet, 'Info');

        XLSX.writeFile(workbook, `recepcion-${invoiceNumber || 'nueva'}-${Date.now()}.xlsx`);
        toast.success('Excel exportado correctamente', { id: toastId });
      }
    } catch (error) {
      console.error('Error exporting Excel:', error);
      toast.error('Error al exportar a Excel');
    }
  };

  // ──────────────────────────────────────────────────────────
  // FIX-02 + FIX-05 + FIX-06: Submit with auto-create + audit
  // ──────────────────────────────────────────────────────────

  const handleSubmit = async () => {
    if (!user?.activeStoreId || !user?.id) { toast.error('No hay una tienda activa o sesión válida'); return; }
    // CP-BRA-R06 (§0.1): solo un encargado con membresía activa en esta tienda
    // (o el superadministrador) puede crear recepciones. La BD impone el mismo
    // gate en register_reception; esto evita el envío y explica el motivo.
    if (!canCreateReceptionInStore(user, user?.activeStoreId)) {
      toast.error('La creación de recepciones requiere rol encargado con membresía activa en esta tienda (o superadministrador de plataforma).', { duration: 8000 });
      return;
    }
    if (!supplier.trim()) { toast.error('El nombre del proveedor es obligatorio'); return; }
    if (!invoiceNumber.trim()) { toast.error('El numero de factura es obligatorio'); return; }
    if (items.length === 0) { toast.error('Agrega al menos un producto'); return; }
    // CP-LOG-UNIFICATION-001 (§3.1 paso 1-2): si se liquidará al confirmar,
    // el lote de pago debe ser válido ANTES de abrir la confirmación.
    if (liquidarAhora && !liquidarValido) {
      toast.error(liquidarError || 'Revisa la liquidación: importes > 0, tasa > 1 para divisa y sin exceder el total.');
      return;
    }
    if (isSubmitting) return;

    // Show confirmation dialog (FIX-06)
    setShowSubmitConfirm(true);
  };

  const executeSubmit = async () => {
    if (submitInProgressRef.current) return; // anti doble-click / re-entrada
    submitInProgressRef.current = true;
    setShowSubmitConfirm(false);
    setIsSubmitting(true);

    try {
      // MISIÓN RECEPCIONES (2026-10-27): la creación de productos nuevos ahora
      // es TRANSACCIONAL en el servidor. Antes el cliente insertaba en
      // `products` y luego llamaba a register_reception: un fallo intermedio
      // dejaba huérfanos (o un 23505 crudo cuando el SKU ya existía en el
      // catálogo — defecto D-A/D-B del diagnóstico). Ahora cada item nuevo
      // viaja con su objeto new_product DENTRO de p_items y la RPC crea el
      // producto y la recepción en la MISMA transacción: o se registra todo,
      // o no se registra nada.
      //
      // CP-LOG-RECEPTION-MASTER-CATALOG-INTEGRITY-001 (§5/§6, 2026-11-16):
      // en tienda CONECTADA al Catálogo Maestro, los items nuevos (alta manual,
      // OCR o reintentos) se RESUELVEN PRIMERO con el escritor canónico
      // (resolve_reception_import_rows): activación local / creación autorizada
      // de maestro + fila local vinculada. Así la previsualización y el alta
      // manual siguen el MISMO motor que el importador Excel y register_
      // reception recibe product_ids ya resueltos. En tienda NO conectada el
      // resolve devuelve new_local (sin escribir) y se conserva el flujo
      // histórico (new_product dentro de p_items).
      let finalItems = [...items];
      const pendingNewItems = finalItems.filter(i => i.is_new && !i.product_id);
      if (pendingNewItems.length > 0 && user?.activeStoreId) {
        const resolvePayload = pendingNewItems.map(i => ({
          // CP-RECEP-001: sku '' → null (el servidor la trata como fila sin
          // código y le asignará el siguiente del consecutivo oficial).
          sku: i.sku || null,
          name: i.name,
          quantity: i.quantity,
          unit_cost: i.unit_cost,
          unit_of_measure: i.unit_of_measure || 'unidad',
          sale_price: i.sale_price,
          price_currency: i.price_currency || 'CUP',
        }));
        // PILOT-010: resolución por la puerta del dominio (misma respuesta de
        // la RPC; el mapeo por local_id con índice denso se conserva intacto).
        let resolveRes: { results?: Record<string, unknown>[] } | null = null;
        try {
          resolveRes = (await resolveImportRowsViaGateway({
            storeId: user.activeStoreId,
            rows: resolvePayload,
            confirmReactivation: [],
          })) as { results?: Record<string, unknown>[] } | null;
        } catch (resolveErr) {
          console.error('Error resolviendo productos nuevos de la recepción:', resolveErr);
          toast.error(
            `No se pudo preparar la recepción: ${resolveErr instanceof Error ? resolveErr.message : 'error del servidor'}. No se creó ni activó nada.`,
            { duration: 9000 },
          );
          setIsSubmitting(false);
          return;
        }
        const results = (resolveRes?.results ?? []) as Record<string, unknown>[];
        // CP-RECEP-001: el mapeo es POR ÍNDICE (results[i].index === i+1 sobre
        // p_rows, denso) y no por SKU: varias filas pueden llegar sin código
        // ('' antes) y el escritor les asigna el código oficial del servidor.
        const resolvedByLocalId = new Map<string, { product_id: string; sku: string }>();
        const blockedSkus: string[] = [];
        results.forEach((res, i) => {
          const idx = Number(res.index ?? (i + 1)) - 1;
          const source = pendingNewItems[idx];
          const action = String(res.action ?? '');
          const displaySku = String(res.sku ?? '') || source?.sku || '(sin código)';
          if (action === 'blocked') {
            const reasons = Array.isArray(res.reasons) ? (res.reasons as string[]).map(String) : [];
            blockedSkus.push(`${displaySku}: ${reasons[0] ?? 'requiere revisión'}`);
          } else if (res.product_id && source) {
            // Identificada/activada/creada por el escritor canónico. El SKU
            // asignado por el servidor (fila nueva sin código) viaja en res.sku.
            resolvedByLocalId.set(source.local_id, {
              product_id: String(res.product_id),
              sku: String(res.sku ?? ''),
            });
          }
          // new_local (tienda no conectada): sin product_id — el flujo legacy
          // new_product de register_reception se conserva (también asigna
          // código oficial cuando la fila llega sin SKU).
        });
        // Fail-closed: conflicto fatal ⇒ la recepción NO se procesa en
        // silencio (misión §10). Se informa y se detiene.
        if (blockedSkus.length > 0) {
          toast.error(
            `No se registró la recepción. ${blockedSkus.length} producto(s) requieren revisión (no se creó ni activó nada):\n` +
            blockedSkus.slice(0, 6).map(s => `· ${s}`).join('\n') +
            (blockedSkus.length > 6 ? `\n… y ${blockedSkus.length - 6} más` : ''),
            { duration: 12000 },
          );
          setIsSubmitting(false);
          return;
        }
        // Items resueltos → referencian su product_id y adoptan el código
        // oficial asignado por el servidor (sin new_product).
        finalItems = finalItems.map(i => {
          const r = i.is_new && !i.product_id ? resolvedByLocalId.get(i.local_id) : undefined;
          if (r) {
            return { ...i, product_id: r.product_id, sku: r.sku || i.sku, is_new: false };
          }
          return i;
        });
      }
      const autoCreatedSkus = finalItems.filter(i => i.is_new && !i.product_id).map(i => i.sku);

      // Call register_reception RPC
      // MISIÓN POLÍTICA TEMPORAL: convención de envío unificada al MEDIODÍA
      // local (misma de Vender/Catálogo). La convención anterior T23:59:59
      // local desplazaba el día de negocio para navegadores al oeste de
      // Habana (23:59 PST = madrugada del día siguiente en la zona de negocio).
      const receptionDateIso = receptionDate === todayStr
        ? new Date().toISOString()
        : new Date(`${receptionDate}T12:00:00`).toISOString();

      // Política de secuencia global: validar forward-only antes del envío.
      // MISIÓN POLÍTICA TEMPORAL: además del mínimo per-store se aplica el
      // TOPE HOY (Habana) en el cliente — el backend revalida (ruta 422 + RPC).
      const dateValidation = validateOperationDate(receptionDateIso, globalDateInfo?.minAllowedDate || null, todayStr);
      if (!dateValidation.valid) {
        toast.error(dateValidation.error || 'La fecha de recepción es anterior a la fecha mínima permitida.', { duration: 8000 });
        setIsSubmitting(false);
        return;
      }

      const receiptId = await registerReception.mutateAsync({
        p_store_id: user!.activeStoreId,
        p_supplier: supplier.trim(),
        // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot de identificación del
        // proveedor (congelado en receipts; históricos no consultan el maestro).
        ...(supplierMeta ? {
          p_supplier_code: supplierMeta.code || null,
          p_supplier_tax_id: supplierMeta.tax_id || null,
          p_supplier_phone: supplierMeta.phone || null,
          p_supplier_address: supplierMeta.address || null,
        } : {}),
        p_reception_date: receptionDateIso,
        p_invoice_number: invoiceNumber.trim(),
        p_items: finalItems.map(item => ({
          product_id: item.product_id,
          sku: item.sku || null,
          quantity: item.quantity,
          unit_cost: item.unit_cost,
          unit_of_measure: item.unit_of_measure,
          sale_price: item.sale_price ?? undefined,
          variant_id: item.variant_id,
          moneda_recepcion: item.moneda_recepcion || 'CUP',
          price_currency: item.price_currency || 'CUP',
          tasa_cambio_recepcion: item.tasa_cambio_recepcion || 1.0,
          // PILOT-010 (FIX-04 transaccional): el precio confirmado se aplica
          // DENTRO de la transacción de register_reception (UPDATE
          // products.price con guard de tienda + auditoría server-side) —
          // mismo criterio del bucle histórico del navegador
          // (update_price && product_id && sale_price > 0).
          ...(item.update_price && item.product_id && item.sale_price && item.sale_price > 0
            ? { update_price: true }
            : {}),
          // MISIÓN RECEPCIONES: alta transaccional server-side. El producto
          // nuevo se declara en el item; la RPC lo crea (validando unicidad
          // real de SKU contra el catálogo) dentro de su transacción.
          ...(item.is_new && !item.product_id
            ? {
                new_product: {
                  sku: item.sku,
                  name: item.name,
                  cost_price: item.unit_cost,
                  price: item.sale_price || 0,
                  unit_of_measure: item.unit_of_measure || 'unidad',
                  is_complete: !!item.sale_price,
                },
              }
            : {}),
        })),
        // PR-2 C6: enviar los 7 args explícitos a la firma C (register_reception 7-param TIMESTAMPTZ).
        // p_user_id se envía explícitamente (no dependemos de la resolución implícita
        // de PostgreSQL entre overloads). p_po_id=null porque este flujo no viene de OC.
        p_user_id: user!.id,
        p_po_id: null,
      }).catch((err: unknown) => {
        // Política forward-only: detectar error de backdated y mostrar mensaje claro
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('ERR_BACKDATED_DOCUMENT')) {
          toast.error('No se puede retroceder en el tiempo operativo. Revisa la "Fecha de Operación" en el dashboard MULTI-TIENDA.', { duration: 8000 });
        }
        throw err;
      });

      // PILOT-010 (Línea A): la actualización FIX-04 de precios ya NO se
      // hace desde el navegador (bucle de UPDATE products eliminado). La
      // RPC register_reception la aplica DENTRO de su transacción para los
      // items con update_price — si la recepción se registra, TODOS los
      // precios quedaron aplicados (atomicidad: sin estados parciales).
      // El conteo para el mensaje de éxito se computa de los mismos flags
      // (misma condición del guard de la RPC).
      const priceUpdatedSkus: string[] = finalItems
        .filter(i => i.update_price && i.product_id && i.sale_price && i.sale_price > 0)
        .map(i => i.sku);

      // FIX-05 / PILOT-008: el registro de auditoría lo emite la RPC
      // register_reception dentro de su transacción (REGISTER_RECEPTION,
      // actor auth.uid()). PILOT-010 recupera además los metadatos FIX-04:
      // cada precio actualizado audita RECEPTION_FIX04_PRICE_UPDATED con
      // old/new price y el evento de registro lleva price_updated_products.

      const msgs: string[] = ['Recepcion registrada con exito'];
      if (autoCreatedSkus.length > 0) msgs.push(`${autoCreatedSkus.length} producto(s) creado(s) automaticamente`);
      if (priceUpdatedSkus.length > 0) msgs.push(`${priceUpdatedSkus.length} precio(s) actualizado(s)`);
      // CP-CAT-MAESTRO-003: estado real de la sincronía con el Catálogo Maestro.
      // register_reception sincroniza en su transacción; aquí se verifica el
      // resultado persistido (master_product_id) para informarlo al usuario.
      // Fail-open: cualquier error de verificación deja null (sin dato).
      let masterLinkedCount: number | null = null;
      if (autoCreatedSkus.length > 0) {
        try {
          const { data: newProducts, error: linkedErr } = await supabase
            .from('products')
            .select('id, sku, master_product_id')
            .eq('store_id', user!.activeStoreId)
            .in('sku', autoCreatedSkus);
          if (!linkedErr && newProducts) {
            masterLinkedCount = newProducts.filter(p => p.master_product_id).length;
            if (masterLinkedCount > 0) {
              msgs.push(`${masterLinkedCount} vinculado(s) al Catalogo Maestro de la organizacion`);
            } else {
              msgs.push('sin vinculo al Catalogo Maestro (tienda no conectada o producto local)');
            }
          }
        } catch (linkedCheckErr) {
          console.warn('[executeSubmit] no se pudo verificar la sincronía con el Catálogo Maestro:', linkedCheckErr);
        }
      }

      // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§3.1 paso 10):
      // registrar la LIQUIDACIÓN solo tras el éxito del registro de la
      // recepción. Canal atómico batch (ref_type='receipt'), idempotencia
      // estable por fingerprint, fecha del pago = HOY (el dinero sale hoy;
      // la recepción ya fue validada con su propia fecha). Si el pago falla,
      // la recepción NO se revierte: queda registrada con su obligación
      // pendiente y el usuario la liquida desde el detalle — sin estados
      // inconsistentes (§3.1) y sin duplicar la obligación (nace UNA vez en
      // register_reception; el trigger trg_update_payment_status mantiene
      // paid_amount/payment_status).
      let liquidadaAlRegistrar = false;
      if (liquidarAhora && liquidarValido && totalCost !== null) {
        const payloadRows = rowsToPayload(liquidarRows);
        if (payloadRows.length > 0) {
          try {
            const payRes = await fetch('/api/payments', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify({
                ref_type: 'receipt',
                ref_id: receiptId,
                payments: payloadRows,
                payment_date: formatOperationDateForRPC(todayBusinessDay()),
                idempotency_key: liquidarKeyRef.current,
              }),
            });
            if (payRes.ok) {
              liquidadaAlRegistrar = true;
              msgs.push('obligacion liquidada al confirmar');
            } else {
              const payErr = await payRes.json().catch(() => ({}));
              console.error('[executeSubmit] liquidación falló:', payErr);
              toast.error(
                `La recepción quedó registrada pero la liquidación falló: ${payErr?.error || payErr?.message || 'error desconocido'}. ` +
                'Puedes liquidarla desde el detalle de la recepción (pestaña Pagos).',
                { duration: 9000 },
              );
            }
          } catch (payEx: any) {
            console.error('[executeSubmit] liquidación falló (red):', payEx);
            toast.error(
              'La recepción quedó registrada pero la liquidación no se pudo confirmar (error de red). ' +
              'Verifica el estado del pago en el detalle de la recepción antes de reintentar.',
              { duration: 9000 },
            );
          }
        }
      }

      toast.success(msgs.join('. '));

      // REC-2 MM-R12: Mostrar modal de comprobante antes de navegar al historial.
      setSuccessData({
        open: true,
        receiptId: receiptId as string,
        supplier: supplier.trim(),
        invoiceNumber: invoiceNumber.trim(),
        itemCount: finalItems.length,
        totalCost,
        receptionDate: receptionDateIso,
        newProductsCount: autoCreatedSkus.length,
        newProductsMasterLinkedCount: masterLinkedCount,
        priceUpdatedCount: priceUpdatedSkus.length,
      });

      // REC-1 QW-R2: limpiar borrador (ya registrado)
      try {
        localStorage.removeItem(`reception-draft-${user?.activeStoreId}`);
      } catch { /* ignore */ }
      // Reset form state (el modal de success sigue visible hasta que el usuario cierre)
      setSupplier('');
      setSupplierMeta(null); // MISIÓN CLASIFICADOR MAESTRO: limpiar snapshot
      setInvoiceNumber('');
      setNotes('');
      setItems([]);
      // CP-LOG-UNIFICATION-001: reset de la liquidación (el próximo documento
      // es una operación nueva con su propia obligación).
      setLiquidarAhora(false);
      setLiquidarRows([newPaymentRow({})]);
    } catch (err: any) {
      console.error('Submit error:', err);
      // MISIÓN RECEPCIONES (2026-10-27): ya no hay rollback client-side de
      // productos — la creación es transaccional en el servidor (register_reception
      // con new_product): si algo falla, la RPC revierte producto + recepción +
      // líneas + stock de forma atómica. No quedan huérfanos que limpiar.
      //
      // RLS-FIX (observabilidad): clasificar el error para dar feedback
      // accionable sin exponer detalles internos de PostgreSQL (códigos,
      // SQLSTATE ni mensajes del motor). Solo se registran en console.error
      // (sin JWT/cookies/secretos); al usuario llega el mensaje clasificado.
      const rawMsg: string = typeof err?.message === 'string' ? err.message : String(err ?? '');
      let userMessage = rawMsg || 'Error al registrar la recepcion';
      if (rawMsg.includes('ERR_INVOICE_DUPLICATE')) {
        // D1: factura duplicada (idx_receipts_store_reference_doc) — antes se
        // reportaba erróneamente como "SKU ya existe" (defecto D-B).
        userMessage =
          `El número de factura "${invoiceNumber.trim()}" ya existe en esta tienda. ` +
          'Cada recepción necesita un número de factura distinto.';
      } else if (rawMsg.includes('ERR_SKU_EXISTS')) {
        // D2: el SKU ya está en el catálogo — guiar a seleccionar el existente.
        const skuMatch = rawMsg.match(/ERR_SKU_EXISTS: el SKU "([^"]+)"/);
        const skuTxt = skuMatch ? `"${skuMatch[1]}" ` : '';
        userMessage =
          `El SKU ${skuTxt}ya existe en el catálogo de esta tienda. ` +
          'Elimínalo de la recepción y selecciónalo desde el buscador como producto existente.';
      } else if (rawMsg.includes('ERR_SKU_DUPLICATE_PAYLOAD')) {
        userMessage =
          'Hay dos productos nuevos con el mismo SKU en esta recepción. ' +
          'Corrige los items marcados como nuevos e inténtalo de nuevo.';
      } else if (rawMsg.includes('ERR_AMBIGUOUS_ITEM')) {
        userMessage = 'Datos inconsistentes en uno de los items (producto existente y nuevo a la vez). Vuelve a agregar el producto.';
      } else if (err?.code === '42501' || /row-level security|violates row-level|42501/i.test(rawMsg)) {
        userMessage =
          'Permisos insuficientes para registrar la recepción en esta tienda. ' +
          'Verifica tu sesión y tu membresía activa en la tienda, e inténtalo de nuevo.';
      } else if (err?.code === '23505' || /duplicate key|unique constraint/i.test(rawMsg)) {
        // Residual (carrera real de unicidad): identificar el constraint para
        // no repetir el defecto D-B de culpar siempre al SKU.
        if (/idx_receipts_store_reference_doc|reference_doc/i.test(rawMsg)) {
          userMessage =
            `El número de factura "${invoiceNumber.trim()}" ya existe en esta tienda. ` +
            'Cada recepción necesita un número de factura distinto.';
        } else {
          userMessage =
            'Uno de los SKU ya existe en el catálogo de esta tienda. ' +
            'Revisa los items marcados como nuevos — si el producto ya existe, selecciónalo desde el buscador.';
        }
      } else if (/failed to fetch|networkerror|err_network|load failed/i.test(rawMsg)) {
        userMessage =
          'Problema de conexión con el servidor. ' +
          'Revisa tu red e inténtalo de nuevo; no se registró la recepción.';
      }
      toast.error(userMessage, { duration: 8000 });
    } finally {
      setIsSubmitting(false);
      submitInProgressRef.current = false;
    }
  };

  // ──────────────────────────────────────────────────────────
  // Reception-Flow-Fix: Guardar recepción como PENDIENTE.
  //
  // A diferencia de executeSubmit (que confirma y aplica stock), esta función
  // guarda la recepción en la BD con status='pending' SIN afectar el inventario.
  // El usuario puede volver después, verla en el historial con badge amarillo
  // "Pendiente", y confirmarla/editarla/anularla cuando quiera.
  //
  // Casos de uso:
  //  - Falta confirmar el proveedor
  //  - Falta completar la factura
  //  - El usuario está esperando info adicional
  //  - Quiere empezar otra recepción sin perder el progreso
  // ──────────────────────────────────────────────────────────
  const handleSavePending = async () => {
    if (!user?.activeStoreId || !user?.id) {
      toast.error('No hay una tienda activa o sesión válida');
      return;
    }
    // CP-BRA-R06 (§0.1): guardar un borrador es CREAR una recepción pendiente
    // → mismo permiso (encargado activo o superadmin).
    if (!canCreateReceptionInStore(user, user?.activeStoreId)) {
      toast.error('La creación de recepciones requiere rol encargado con membresía activa en esta tienda (o superadministrador de plataforma).', { duration: 8000 });
      return;
    }
    if (items.length === 0) {
      toast.error('Agrega al menos un producto para guardar como pendiente');
      return;
    }
    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      // MISIÓN POLÍTICA TEMPORAL: misma convención mediodía que el envío normal.
      const receptionDateIso = receptionDate === todayStr
        ? new Date().toISOString()
        : new Date(`${receptionDate}T12:00:00`).toISOString();

      await savePendingReception.mutateAsync({
        storeId: user.activeStoreId,
        userId: user.id,
        supplier: supplier.trim(),
        invoiceNumber: invoiceNumber.trim(),
        receptionDate: receptionDateIso,
        items: items.map(item => ({
          product_id: item.product_id || '',
          sku: item.sku,
          // CP-CAT-MAESTRO-003: el nombre real del item viaja al borrador para
          // que el producto nuevo (local/maestro) nazca con identidad correcta
          // (antes se descartaba y el producto nacía con name=SKU).
          name: item.name,
          quantity: item.quantity,
          unit_cost: item.unit_cost,
          unit_of_measure: item.unit_of_measure,
          sale_price: item.sale_price ?? null,
          variant_id: item.variant_id,
          is_new: item.is_new,
          update_price: item.update_price,
          // FIX-G7: incluir moneda, tasa y price_currency en recepciones pendientes
          moneda_recepcion: item.moneda_recepcion || 'CUP',
          tasa_cambio_recepcion: item.tasa_cambio_recepcion || 1.0,
          price_currency: item.price_currency || 'CUP',
        })),
        notes,
      });

      toast.success('Recepción guardada como pendiente. Puedes confirmarla luego desde el historial.');

      // Limpiar borrador local
      try {
        localStorage.removeItem(`reception-draft-${user.activeStoreId}`);
      } catch { /* ignore */ }

      // Reset form
      setSupplier('');
      setSupplierMeta(null); // MISIÓN CLASIFICADOR MAESTRO: limpiar snapshot
      setInvoiceNumber('');
      setNotes('');
      setItems([]);

      // Navegar al historial para que el usuario vea la recepción pendiente
      setCurrentView('reception_list');
      onCancel?.();
      setCurrentView('reception_list');
    } catch (err: any) {
      toast.error(err?.message || 'Error al guardar la recepción pendiente');
    } finally {
      setIsSubmitting(false);
    }
  };

  // ──────────────────────────────────────────────────────────
  // REC-2 MM-R1: Atajos de teclado para Recepción
  // ──────────────────────────────────────────────────────────
  const focusSearch = useCallback(() => {
    if (isFormOpen) {
      document.getElementById('rec-add-item-search')?.focus();
    } else {
      handleOpenForm();
    }
  }, [isFormOpen]);

  const incrementLastItem = useCallback(() => {
    if (items.length === 0) return;
    const last = items[items.length - 1];
    setItems(prev => prev.map(it =>
      it.local_id === last.local_id
        ? { ...it, quantity: it.quantity + 1 }
        : it
    ));
  }, [items]);

  const decrementLastItem = useCallback(() => {
    if (items.length === 0) return;
    const last = items[items.length - 1];
    setItems(prev => prev.map(it => {
      if (it.local_id !== last.local_id) return it;
      const newQty = it.quantity - 1;
      if (newQty < 0.01) {
        return it;
      }
      return { ...it, quantity: newQty };
    }));
  }, [items]);

  useReceptionShortcuts({
    onSubmit: () => {
      if (items.length > 0 && !isSubmitting) {
        handleSubmit();
      }
    },
    onEscape: () => {
      if (isFormOpen) {
        handleCloseForm();
      } else if (isImportOpen) {
        resetImportWizard();
      } else if (showSubmitConfirm) {
        setShowSubmitConfirm(false);
      } else {
        onCancel?.();
      }
    },
    onFocusSearch: focusSearch,
    onIncrementLast: incrementLastItem,
    onDecrementLast: decrementLastItem,
  });

  // ──────────────────────────────────────────────────────────
  // Success modal handlers
  // ──────────────────────────────────────────────────────────
  // Audit-Fix #1: el botón "Ver Historial" del modal de éxito debe llevar a
  // reception_list (historial de recepciones), NO a inventory (vista de producto).
  // Antes: setCurrentView('reception_list') se ejecutaba primero, pero luego
  // onCancel?.() lo sobrescribía con setCurrentView('inventory') (definido en
  // InventoryView.tsx:429). Ahora: llamamos onCancel PRIMERO (que resetea
  // preselectedProduct y va a 'inventory'), luego setCurrentView('reception_list')
  // al final para que sea la última navegación que prevalezca.
  const handleSuccessClose = () => {
    setSuccessData(prev => ({ ...prev, open: false }));
    onCancel?.();
    setCurrentView('reception_list');
  };

  const handleSuccessNewReception = () => {
    setSuccessData(prev => ({ ...prev, open: false }));
  };

  // ──────────────────────────────────────────────────────────
  // EM-R4: OCR import — convertir items del OCR al formato ReceptionItem
  // ──────────────────────────────────────────────────────────
  const handleOCRImportItems = (
    ocrItems: OCRImportItem[],
    ocrSupplier?: string | null,
    ocrInvoice?: string | null,
  ) => {
    // CP-RECEPCIONES-CATALOGO-MAESTRO-001 (fase 2): eliminado el generador
    // client-side `OCR-${Date.now()}-${idx}`. Ese placeholder viajaba como
    // SKU LITERAL hasta el escritor canónico y creaba maestros OCR-* fuera
    // del consecutivo oficial (mismo defecto clase que los AUTO-*). Sin SKU
    // detectado por el OCR, la fila llega sin código y el servidor asigna el
    // siguiente código OFICIAL del Catálogo Maestro (auto_sku), igual que el
    // alta manual y el importador Excel.
    const newItems: ReceptionItem[] = ocrItems.map((item, idx) => ({
      product_id: null,
      sku: item.sku || '',
      name: item.name,
      quantity: item.quantity || 1,
      unit_cost: item.unit_cost || 0,
      unit_of_measure: item.unit_of_measure || 'unidad',
      sale_price: item.sale_price,
      is_new: true,
      update_price: false,
      local_id: `item-ocr-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      variant_id: null,
      variant_name: null,
      conversion_factor: null,
      // FIX-P1.2: heredar moneda/tasa global del formulario de recepción
      moneda_recepcion: newMoneda,
      price_currency: newPriceCurrency,
      tasa_cambio_recepcion: newTasa,
    }));

    // Evitar duplicados: por SKU cuando existe y por nombre para filas sin
    // código (mismo criterio anti-duplicados del alta manual).
    const existingSkus = new Set(items.map(i => i.sku.toLowerCase()).filter(Boolean));
    const existingNames = new Set(items.map(i => (i.name || '').trim().toLowerCase()));
    const toAdd = newItems.filter(ni => {
      const niSku = (ni.sku || '').toLowerCase();
      if (niSku && existingSkus.has(niSku)) return false;
      if (!niSku && existingNames.has((ni.name || '').trim().toLowerCase())) return false;
      return true;
    });

    if (toAdd.length === 0) {
      toast.warning('Todos los items del OCR ya están en la recepción');
      return;
    }

    setItems(prev => [...prev, ...toAdd]);

    // Autocompletar proveedor y factura si el OCR los detectó
    if (ocrSupplier && !supplier) setSupplier(ocrSupplier);
    if (ocrInvoice && !invoiceNumber) setInvoiceNumber(ocrInvoice);

    toast.success(`${toAdd.length} items importados desde factura (${newItems.length - toAdd.length} duplicados omitidos)`);
  };

  return {
    // ── State ──────────────────────────────────────────────
    expressMode,
    setExpressMode,
    showOCR,
    setShowOCR,
    supplier,
    setSupplier,
    supplierMeta,
    setSupplierMeta,
    invoiceNumber,
    setInvoiceNumber,
    notes,
    setNotes,
    items,
    todayStr,
    receptionDate,
    setReceptionDate,
    // MISIÓN FECHAS DE TRABAJO: marcar edición manual (evita que la
    // preferencia pise una fecha ya elegida por el usuario o su borrador).
    markReceptionDateTouched: () => setReceptionDateTouched(true),
    // Política forward-only locking: min attribute para el date input
    globalMinDate,
    editingIndex,
    setEditingIndex,
    editQuantity,
    setEditQuantity,
    editCost,
    setEditCost,
    // FIX-MULTI-MONEDA: exportar nuevos estados de edición
    editMoneda,
    setEditMoneda,
    editTasa,
    setEditTasa,
    editSalePrice,
    setEditSalePrice,
    editPriceCurrency,
    setEditPriceCurrency,
    pendingDelete,
    showSubmitConfirm,
    setShowSubmitConfirm,
    isSubmitting,
    // MISIÓN RECEPCIONES (2026-10-27): eliminar borrador local (defecto D-C)
    hasDraftContent,
    showDiscardConfirm,
    setShowDiscardConfirm,
    handleDiscardDraft,
    // MISIÓN RECEPCIONES (2026-10-27): verificación de SKU en alta manual
    isCheckingSku,
    successData,
    setSuccessData,
    isFormOpen,
    addItemSearch,
    setAddItemSearch,
    selectedProductId,
    setSelectedProductId,
    handleSelectProduct,
    clearProductSelection,
    newQuantity,
    setNewQuantity,
    newUnitCost,
    setNewUnitCost,
    selectedVariantId,
    setSelectedVariantId,
    manualName,
    setManualName,
    manualSku,
    setManualSku,
    manualUnitOfMeasure,
    setManualUnitOfMeasure,
    newSalePrice,
    setNewSalePrice,
    newMoneda,
    setNewMoneda,
    newTasa,
    setNewTasa,
    // FIX-MULTI-MONEDA: exportar estado de moneda de venta
    newPriceCurrency,
    setNewPriceCurrency,
    isImportOpen,
    importStep,
    importSummary,
    toggleReactivationConfirm,
    setImportStep,
    classifiedRows,
    isImporting,
    isDragOver,
    inventoryLoading,
    // MISIÓN UI/UX RECEPCIONES: estado de búsqueda server-side + selección
    inventoryFetching,
    isFetchingNextPage,
    inventoryError,
    refetchInventory,
    loadMoreProducts,
    searchTotal,
    highlightIndex,
    handleSearchKeyDown,
    unitsSummary,

    // ── Computed ───────────────────────────────────────────
    products,
    hasMoreProducts,
    filteredFormProducts,
    totalCost,
    importCounts,
    selectedProduct,
    registerReceptionIsPending: registerReception.isPending,

    // CP-LOG-UNIFICATION-001 (§3): liquidación al confirmar (estado + helpers
    // para la UI; el registro del pago ocurre en executeSubmit tras el éxito).
    liquidarAhora,
    setLiquidarAhora,
    liquidarRows,
    setLiquidarRows,
    liquidarStoreRates,
    liquidarValido,
    liquidarError,

    // ── Handlers ───────────────────────────────────────────
    handleOpenForm,
    handleCloseForm,
    handleAddItem,
    // CP-LOG-UNIFICATION-001: estado de la activación de un producto
    // solo-maestro (deshabilita el botón Agregar mientras se crea la fila local)
    resolvingMaster,
    handleAddManualProduct,
    handleRequestRemove,
    handleConfirmRemove,
    handleCancelRemove,
    handleStartEdit,
    handleSaveEdit,
    handleSearchSubmit,
    resetImportWizard,
    handleOpenImport,
    handleImportFileSelect,
    handleImportBack,
    handleImportToReception,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleExportExcel,
    handleSubmit,
    executeSubmit,
    // Reception-Flow-Fix: handler para guardar como pendiente.
    handleSavePending,
    handleSuccessClose,
    handleSuccessNewReception,
    handleOCRImportItems,
  };
}
