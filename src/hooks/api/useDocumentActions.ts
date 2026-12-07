'use client';
import { logger } from '@/lib/logger';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { apiFetch } from '@/lib/api-fetch';
import { toast } from 'sonner';
import { withTableLogging } from './base';

interface DocumentActionProps {
  type: 'sale' | 'reception';
  id: string;
  items?: any[];
  storeId?: string;
  /** Política forward-only locking: fecha de operación efectiva (ISO). Si se
   *  omite, usa NOW(). (No usada por la rama sale: /api/pos/undo fija la fecha
   *  efectiva server-side — B-8.) */
  operationDate?: string;
}

export function useInvertDocument() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (props: DocumentActionProps) => {
      const { type, id, items: providedItems } = props;

      logger.info('DATABASE', `[Invert] Starting inversion for ${type} ${id}`);

      // 0. Fetch document to verify existence + status (errores tempranos amigables;
      //    el pipeline server-side re-valida todo). REM-V2-1 P-3 / B-8: el
      //    storeId y la fecha del cliente NO participan en la autorización —
      //    /api/pos/undo y /api/reverse resuelven tienda, propietario y edad
      //    del documento server-side (boundaries can_pos_undo_transaction /
      //    can_reverse_document).
      const docTable = type === 'sale' ? 'transactions' : 'receipts';
      const { data: docData, error: docError } = await supabase
        .from(docTable)
        .select('store_id, status')
        .eq('id', id)
        .single();

      if (docError || !docData) {
        throw new Error(`No se pudo encontrar el documento ${id}: ${docError?.message || 'No encontrado'}`);
      }

      if (docData.status === 'voided') {
        throw new Error('Este documento ya ha sido anulado.');
      }

      // 1. Fetch items if not provided
      let items = providedItems;
      if (!items || items.length === 0) {
        logger.info('DATABASE', `[Invert] No items provided, fetching for ${type} ${id}`);
        const table = type === 'sale' ? 'transaction_items' : 'receipt_items';
        const foreignKey = type === 'sale' ? 'transaction_id' : 'receipt_id';

        const data = await withTableLogging('select', table, () =>
          supabase.from(table).select('*').eq(foreignKey, id)
        );
        items = data as any[];
      }

      if (!items || items.length === 0) {
        throw new Error('No se encontraron items para invertir en este documento.');
      }

      logger.info('DATABASE', `[Invert] Inverting ${items.length} items`);

      // FIX F2-06 + ADNEGOCIO-SEC-B8-VOID-POLICY-C: para ventas, la anulación
      // POS Undo (venta propia, ventana 300 s) va por la puerta server-side
      // /api/pos/undo (withAuth + CSRF + rate-limit + boundary
      // can_pos_undo_transaction + ejecución service_role con actor de la
      // sesión). La vía RPC directa del navegador quedó CERRADA (migración
      // 20261207120100). El stock se restaura y la operación se audita
      // (VOID_SALE / POS_UNDO) íntegramente server-side.
      if (type === 'sale') {
        const reason = `Anulación de venta ${id.split('-')[0]}`;
        logger.info('DATABASE', `[Invert] Dispatching POS undo for sale ${id} to /api/pos/undo`);

        const result = await apiFetch('/api/pos/undo', {
          method: 'POST',
          body: JSON.stringify({ transactionId: id, reason }),
        });

        logger.info('DATABASE', `[Invert] POS undo result: ${JSON.stringify(result)}`);
        return { success: true, result };
      }

      // REM-V2-1 P-3: la inversión de recepciones migra al pipeline canónico
      // /api/reverse (boundary de autorización can_reverse_document B-10 + RPC
      // reverse server-side atómica con kardex y auditoría). Elimina el composite
      // cliente no atómico (perform_inventory_adjustment por item + UPDATE directo
      // de status). La selección V1/V2 del RPC la resuelve el API (RPC_MAP_V1/V2 —
      // neutralización pendiente en P-4 + flag P-1).
      const reason = `INVERSION - Anulación Recepción ${id.split('-')[0]}`;

      logger.info('DATABASE', `[Invert] Dispatching receipt ${id} to /api/reverse`);

      const result = await apiFetch('/api/reverse', {
        method: 'POST',
        body: JSON.stringify({ type: 'receipt', id, reason }),
      });

      return { success: true, result };
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['receptions'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      toast.success('Documento invertido y existencias actualizadas correctamente.');

      // PILOT-008: la anulación YA queda auditada por las capas server-side
      // — void_transaction escribe VOID_SALE con auth.uid() y
      // /api/reverse escribe REVERSE_TRANSACTION_V2 — el insert del
      // navegador (sale_voided) estaba DUPLICADO (dos entradas por
      // anulación en Auditoría). La presentación de VOID_SALE se añadió a
      // eventPresentation para preservar el botón «Ver documento».
    },
    onError: (error: unknown) => {
      console.error('Error inverting document:', error);
      const message = error instanceof Error ? error.message : 'Error desconocido';
      if (message.includes('ERR_BACKDATED_DOCUMENT')) {
        toast.error('No se puede retroceder en el tiempo operativo. Revisa la "Fecha de Operación" en el dashboard MULTI-TIENDA.', { duration: 8000 });
      } else {
        toast.error(`Error al invertir documento: ${message}`);
      }
    }
  });
}

// V2.4.4: useDuplicateDocument legacy ELIMINADO.
// Reemplazado por useDuplicateDocumentV2 en /hooks/api/useDuplicateDocumentV2.ts
// que soporta 6 tipos de documento y usa DuplicateDocumentModal para confirmación.

