import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';
import { supabase } from '@/lib/supabaseClient';
import { Transfer, Store, TransferItem, TransferStatus } from '@/types';
import { validateRPCResponse, validateRPCArrayResponse } from '@/lib/rpc-validator';
import { authHeaders } from '@/services/store-api-client';
import {
  transferWithDetailsSchema,
  storeSchema,
  getTransferableStoresParamsSchema
} from '@/validation/schemas';

/**
 * PILOT-009 (Línea A — 2026-12-08): las ESCRITURAS (crear/confirmar/cancelar)
 * ya NO llaman RPC de Supabase desde el navegador: usan las puertas
 * server-side /api/transfers/** (withAuth + CSRF + rate limit + contratos
 * Zod + actor SIEMPRE de la sesión). Las LECTURAS (RLS) permanecen directas.
 * La cola offline (useSyncContext → /api/sync/batch) no cambia.
 */

/** Lanza el error del servidor con el mensaje que lleva el código ERR_* (la
 * UI detecta ERR_BACKDATED_DOCUMENT y otros para ofrecer mensajes accionables). */
async function throwApiError(res: Response, fallback: string): Promise<never> {
  const body = await res.json().catch(() => null);
  const message = (body && (body.error || body.message)) || fallback;
  throw new Error(typeof message === 'string' ? message : fallback);
}

export interface TransfersPage {
  transfers: Transfer[];
  total: number;
}

export const transferService = {
  async getIncomingTransfers(
    storeId: string,
    options?: { page?: number; pageSize?: number; status?: TransferStatus }
  ): Promise<TransfersPage> {
    let query = supabase
      .from('transfers')
      .select(
        '*, origin_store:stores!transfers_origin_store_id_fkey(*), creator:profiles!transfers_created_by_profiles_fkey(full_name)',
        { count: 'exact' }
      )
      .eq('destination_store_id', storeId);

    if (options?.status) {
      query = query.eq('status', options.status);
    }

    const page = options?.page ?? 1;
    const pageSize = options?.pageSize ?? 20;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw error;
    const validated = await validateRPCArrayResponse(data, transferWithDetailsSchema, 'getIncomingTransfers');
    return { transfers: validated as unknown as Transfer[], total: count ?? 0 };
  },

  async getOutgoingTransfers(
    storeId: string,
    options?: { page?: number; pageSize?: number; status?: TransferStatus }
  ): Promise<TransfersPage> {
    let query = supabase
      .from('transfers')
      .select(
        '*, destination_store:stores!transfers_destination_store_id_fkey(*), creator:profiles!transfers_created_by_profiles_fkey(full_name)',
        { count: 'exact' }
      )
      .eq('origin_store_id', storeId);

    if (options?.status) {
      query = query.eq('status', options.status);
    }

    const page = options?.page ?? 1;
    const pageSize = options?.pageSize ?? 20;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw error;
    const validated = await validateRPCArrayResponse(data, transferWithDetailsSchema, 'getOutgoingTransfers');
    return { transfers: validated as unknown as Transfer[], total: count ?? 0 };
  },

  async getTransferDetails(transferId: string): Promise<Transfer> {
    const { data, error } = await supabase
      .from('transfers')
      .select(`
        *,
        origin_store:stores!transfers_origin_store_id_fkey(*),
        destination_store:stores!transfers_destination_store_id_fkey(*),
        creator:profiles!transfers_created_by_profiles_fkey(full_name),
        items:transfer_items(
          *,
          product:products(*)
        )
      `)
      .eq('id', transferId)
      .single();
    if (error) throw error;
    return await validateRPCResponse(data, transferWithDetailsSchema, 'getTransferDetails') as unknown as Transfer;
  },

  async getTransferableStores(userId: string, currentStoreId: string): Promise<Store[]> {
    const params = getTransferableStoresParamsSchema.parse({
      p_user_id: userId,
      p_current_store_id: currentStoreId
    });
    const { data, error } = await supabase.rpc('get_transferable_stores', params);
    if (error) throw error;
    return await validateRPCArrayResponse(data, storeSchema, 'getTransferableStores');
  },

  async createTransfer(rawParams: {
    origin_store_id: string;
    destination_store_id: string;
    items: Partial<TransferItem>[];
    notes?: string;
    operationDate?: string;
  }) {
    // PILOT-009: puerta única POST /api/transfers — contrato validado en
    // servidor (Zod), autorización canViewStore (espejo de has_store_access_as),
    // defensa temporal + gate BD validate_operation_date dentro de la RPC.
    // El actor lo aporta la sesión (Authorization Bearer), no el body.
    const res = await fetch('/api/transfers', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        origin_store_id: rawParams.origin_store_id,
        destination_store_id: rawParams.destination_store_id,
        items: rawParams.items.map(i => ({
          product_id: i.product_id as string,
          quantity: Number(i.quantity ?? 0),
          unit_cost: Number(i.unit_cost ?? 0),
        })),
        notes: rawParams.notes || undefined,
        operation_date: rawParams.operationDate || undefined,
      }),
    });
    if (!res.ok) await throwApiError(res, 'Error al crear la transferencia');
    return await res.json();
  },

  async confirmTransfer(transferId: string, _legacyUserId?: string, operationDate?: string) {
    // PILOT-009: puerta única POST /api/transfers/{id}/confirm. El parámetro
    // histórico userId se IGNORA (actor = sesión); se conserva en la firma por
    // compatibilidad con los consumidores existentes.
    const res = await fetch(`/api/transfers/${transferId}/confirm`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(operationDate ? { operation_date: operationDate } : {}),
    });
    if (!res.ok) await throwApiError(res, 'Error al confirmar la transferencia');
    const data = await res.json();
    if (data?.status === 'error') {
      throw new Error(data.message || 'Error al confirmar la transferencia');
    }
    return data;
  },

  // CP-INV-008 (2026-10-21): cancelTransfer implementado contra la RPC
  // cancel_transfer. PILOT-009: ahora por la puerta server-side — el actor
  // es la sesión y el motivo es opcional (la RPC audita transfer_cancelled).

  async cancelTransfer(transferId: string, _legacyUserId?: string, reason?: string) {
    // PILOT-009: puerta única POST /api/transfers/{id}/cancel. El parámetro
    // histórico userId se IGNORA (actor = sesión).
    const res = await fetch(`/api/transfers/${transferId}/cancel`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(reason ? { reason } : {}),
    });
    if (!res.ok) await throwApiError(res, 'Error al cancelar la transferencia');
    const data = await res.json();
    if (data?.status === 'error') throw new Error(data.message || 'Error al cancelar');
    return data;
  },
};
