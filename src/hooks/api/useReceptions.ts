/**
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — Hooks del dominio Recepciones.
 * ============================================================================
 * MIGRADOS A LA PUERTA DE DATOS DEL DOMINIO: este archivo ya NO importa
 * supabaseClient ni construye consultas. Cada operación consume el contrato
 * oficial de la puerta vía rutas API (`/api/inventory/receptions/**`):
 *
 *   UI → hooks (React Query) → apiFetch → ruta API → puerta (src/server/
 *   recepciones) → JWT del usuario + RLS → Supabase.
 *
 * Se conservan intactos: nombres de hooks, queryKeys (caché e invalidaciones
 * de la UI), validación de respuestas con los mismos esquemas Zod (defensa
 * en profundidad — el servidor ya validó) y patrones de invalidación.
 *
 * Lo que desaparece del cliente: consultas .from()/.rpc(), filtros manuales
 * de tienda (los resuelve el servidor con la sesión), comprobaciones de
 * permisos, escrituras de auditoría (ahora server-side) y el flujo
 * multi-paso del borrador (ahora transaccional en servidor).
 */
import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-fetch';
import { validateRPCArrayResponse } from '@/lib/rpc-validator';
import { receiptSchema, receiptItemSchema } from '@/validation/schemas';
import { getCleanStoreId } from './base';
import { toast } from 'sonner';
// MISIÓN RECEPCIONES (2026-10-28): vista por productos
import {
  receptionProductLineSchema,
  type ReceptionProductLine,
} from '@/lib/receptions/product-lines';
import type { Receipt, ReceiptItem } from '@/types';
// CP-AP-ACCOUNTING-INTEGRITY: backstop del guard de pagos vivos (parseo de
// mensajes del servidor, sin lógica de datos local).
import { parseUnresolvedPaymentsError } from '@/lib/payments/live-payments';

export { parseUnresolvedPaymentsError };

/** Fila de borrador del flujo de guardado (contrato de la puerta /draft). */
export interface PendingReceptionItem {
  product_id: string;
  sku?: string | null;
  name?: string | null;
  quantity: number;
  unit_cost: number;
  unit_of_measure?: string | null;
  sale_price?: number | null;
  variant_id?: string | null;
  is_new?: boolean;
  update_price?: boolean;
  moneda_recepcion?: string;
  tasa_cambio_recepcion?: number;
  price_currency?: string;
}

// ════════════════════════════════════════════════════════════════════════
// CONSULTAS (listado · detalle · vista por productos)
// ════════════════════════════════════════════════════════════════════════

export function useReceptions(storeId?: string | null, isAdmin = false) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useQuery({
    queryKey: ['receptions', cleanStoreId, isAdmin],
    queryFn: async () => {
      const res = await apiFetch<{ receipts: unknown[] }>(
        `/api/inventory/receptions?storeId=${encodeURIComponent(cleanStoreId ?? '')}`,
      );
      return await validateRPCArrayResponse(res.receipts, receiptSchema, 'receipts') as any;
    },
    enabled: !!cleanStoreId,
    staleTime: 30 * 1000,
  });
}

export async function prefetchReceptions(queryClient: QueryClient, storeId: string, isAdmin = false) {
  const cleanStoreId = getCleanStoreId(storeId);
  if (!cleanStoreId) return;

  return queryClient.prefetchQuery({
    queryKey: ['receptions', cleanStoreId, isAdmin],
    queryFn: async () => {
      const res = await apiFetch<{ receipts: unknown[] }>(
        `/api/inventory/receptions?storeId=${encodeURIComponent(cleanStoreId)}`,
      );
      return await validateRPCArrayResponse(res.receipts, receiptSchema, 'receipts') as any;
    },
    staleTime: 30 * 1000,
  });
}

export function useReceptionDetails(receiptId?: string) {
  return useQuery({
    queryKey: ['receipt-items', receiptId],
    queryFn: async () => {
      if (!receiptId) return [];
      const res = await apiFetch<{ items: unknown[] }>(
        `/api/inventory/receptions/${receiptId}`,
      );
      return await validateRPCArrayResponse(res.items, receiptItemSchema, 'receipt_items');
    },
    enabled: !!receiptId,
  });
}

// ════════════════════════════════════════════════════════════════════════
// MISIÓN RECEPCIONES (2026-10-28) — Pestaña "Productos" de Recepciones.
// Misma perspectiva, ahora por la puerta: el servidor aplica el join
// embebido + filtro de tienda + tope 1000; el cliente solo reordena
// (defense-in-depth estable, ≤1000 filas) como hacía históricamente.
// ════════════════════════════════════════════════════════════════════════

export function useReceptionProductLines(storeId?: string | null) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useQuery({
    queryKey: ['reception-product-lines', cleanStoreId],
    queryFn: async (): Promise<ReceptionProductLine[]> => {
      if (!cleanStoreId) return [];

      const res = await apiFetch<{ lines: unknown[] }>(
        `/api/inventory/receptions/product-lines?storeId=${encodeURIComponent(cleanStoreId)}`,
      );
      const validated = await validateRPCArrayResponse(
        res.lines,
        receptionProductLineSchema,
        'receipt_items+receipts+products',
      );

      // Defense-in-depth: reordenar client-side (estable, ≤1000 filas) para
      // que la UI no dependa del comportamiento del orden server-side.
      return [...(validated as ReceptionProductLine[])].sort((a, b) => {
        const dateA = new Date(a.receipts.reception_date || a.receipts.created_at || 0).getTime();
        const dateB = new Date(b.receipts.reception_date || b.receipts.created_at || 0).getTime();
        if (dateB !== dateA) return dateB - dateA;
        const docA = a.receipts.created_at || '';
        const docB = b.receipts.created_at || '';
        if (docB !== docA) return docB.localeCompare(docA);
        return (a.created_at || '').localeCompare(b.created_at || '');
      });
    },
    enabled: !!cleanStoreId,
    staleTime: 30 * 1000,
  });
}

// ════════════════════════════════════════════════════════════════════════
// COMANDOS (borrador · edición · anulación · confirmación · eliminación)
// ════════════════════════════════════════════════════════════════════════

/**
 * Edita campos de cabecera de una recepción (proveedor, nro. factura, notas)
 * — y líneas vía itemUpdates/newItems cuando el caller los envía. Toda la
 * lógica (guard de estado, transacción, auditoría CP-SEC-004) vive en la
 * puerta; este hook solo transporta la operación y refresca la caché.
 */
export function useUpdateReception() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      receiptId: string;
      supplier?: string;
      referenceDoc?: string;
      notes?: string;
      itemUpdates?: Array<{ id: string; quantity: number; unit_cost: number; deleted: boolean }>;
      newItems?: Array<Record<string, unknown>>;
    }) => {
      return await apiFetch<Record<string, unknown>>(
        `/api/inventory/receptions/${params.receiptId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            supplier: params.supplier,
            referenceDoc: params.referenceDoc,
            notes: params.notes,
            itemUpdates: params.itemUpdates,
            newItems: params.newItems,
          }),
        },
      );
    },
    onSuccess: async (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['receipt-items', variables.receiptId] });
      queryClient.invalidateQueries({ queryKey: ['reception-product-lines'] });
    },
  });
}

/**
 * PR-3: Anula una recepción vía la puerta (voidReceipt).
 *  - 'pending' → void_pending_reception (conserva items, resetea pagos).
 *  - 'active'  → reverse_receipt_v2 (revierte stock + WAC + kardex).
 * Los guards de negocio (pagos vivos, política forward-only) llegan con su
 * mensaje completo desde el servidor — el caller los parsea/presenta igual
 * que en el flujo histórico.
 */
export function useVoidReception() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      receiptId: string;
      storeId: string;
      reason?: string;
      /** Política forward-only locking: fecha efectiva (ISO). Default = NOW(). */
      operationDate?: string;
    }) => {
      await apiFetch(`/api/inventory/receptions/${params.receiptId}/void`, {
        method: 'POST',
        body: JSON.stringify({
          storeId: params.storeId,
          reason: params.reason,
          operationDate: params.operationDate,
        }),
      });
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
    },
  });
}

// ════════════════════════════════════════════════════════════════════════
// Reception-Flow-Fix: Recepciones pendientes vs confirmadas.
//
//   1. useSavePendingReception — guarda el borrador por la puerta
//      (transacción server-side: escritor canónico, F-21, rollback y
//      auditoría de creación — antes un flujo multi-paso del navegador).
//   2. useConfirmPendingReception — confirma vía RPC transaccional.
//   3. Las recepciones pendientes aparecen en el historial con badge
//      amarillo "Pendiente" y botones "Confirmar" / "Editar" / "Anular".
//   4. Las confirmadas (status='active') NO son editables.
// ════════════════════════════════════════════════════════════════════════

/**
 * Guarda una recepción como PENDIENTE por la puerta (createReceiptDraft).
 * Devuelve el id del borrador creado. El servidor resuelve productos
 * nuevos (códigos oficiales del Catálogo Maestro), valida F-21, calcula el
 * total CUP, inserta cabecera+líneas con rollback y audita la creación.
 */
export function useSavePendingReception() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      storeId: string;
      userId: string;
      supplier: string;
      invoiceNumber: string;
      receptionDate: string; // ISO
      items: PendingReceptionItem[];
      notes?: string;
    }) => {
      const res = await apiFetch<{ id: string }>('/api/inventory/receptions/draft', {
        method: 'POST',
        body: JSON.stringify({
          storeId: params.storeId,
          supplier: params.supplier,
          invoiceNumber: params.invoiceNumber,
          receptionDate: params.receptionDate,
          items: params.items,
          notes: params.notes,
        }),
      });
      return res.id;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

/**
 * M1 (Audit-Fix): Confirma una recepción pendiente vía la puerta
 * (confirmReceipt → RPC transaccional: FOR UPDATE, PMP atómico,
 * stock_movement 'reception_confirm', status 'active'). Idempotente por
 * guard de estado del RPC: un reintento sobre una confirmada se rechaza
 * con ERR_ALREADY_CONFIRMED — nunca duplica efectos.
 */
export function useConfirmPendingReception() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      receiptId: string;
      storeId: string;
      userId: string;
    }) => {
      await apiFetch(`/api/inventory/receptions/${params.receiptId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ storeId: params.storeId }),
      });
      return params.receiptId;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['receipt-items', variables.receiptId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
    },
  });
}

/**
 * MISIÓN RECEPCIONES (2026-10-27) — Eliminar borrador de recepción por la
 * puerta (deleteReceiptDraft → RPC delete_pending_reception: guard de
 * estado + autorización + limpieza atómica + auditoría en BD).
 */
export function useDeletePendingReception() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      receiptId: string;
    }) => {
      await apiFetch(`/api/inventory/receptions/${params.receiptId}`, {
        method: 'DELETE',
      });
    },
    onSuccess: (_, variables) => {
      // El borrador desaparece del listado, detalle y consultas dependientes
      // sin recargar la aplicación (misión §5.1).
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['receipt-items', variables.receiptId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

// ════════════════════════════════════════════════════════════════════════
// Utilidades compartidas del dominio (presentación, sin acceso a datos)
// ════════════════════════════════════════════════════════════════════════

/** Traduce errores de eliminación de borrador a mensajes accionables. */
export function explainDeleteDraftError(msg: string): string | null {
  if (msg.includes('ERR_INVALID_STATUS')) {
    return 'Solo se pueden eliminar recepciones en estado Pendiente (borrador). Las confirmadas se revierten y las anuladas se conservan para auditoría.';
  }
  if (msg.includes('ERR_UNAUTHORIZED')) {
    return 'No tienes permisos para eliminar recepciones de esta tienda.';
  }
  if (msg.includes('ERR_RECEIPT_NOT_FOUND')) {
    return 'La recepción no existe (¿ya fue eliminada?). Actualiza la lista.';
  }
  if (msg.includes('ERR_RECEIPT_HAS_MOVEMENTS') || msg.includes('ERR_RECEIPT_HAS_PAYMENTS')) {
    return 'La recepción tiene efectos asociados; usa Revertir o Anular según corresponda.';
  }
  return null;
}

export type { Receipt, ReceiptItem };
