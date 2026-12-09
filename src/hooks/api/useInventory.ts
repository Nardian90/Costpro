import { useMutation, useQueryClient, useInfiniteQuery, useSuspenseInfiniteQuery } from '@tanstack/react-query';
import { PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabaseClient';
import { uuidRegex as isUuidRegex } from '@/validation/schemas';
import { validateRPCArrayResponse, validateRPCResponse } from '@/lib/rpc-validator';
import {
  paginatedProductSchema,
  registerReceptionParamsSchema,
  performInventoryAdjustmentParamsSchema,
  adjustStockInputSchema,
  inventoryAdjustmentResponseSchema
} from '@/validation/schemas';
import { withLogging, getCleanStoreId } from './base';
import { z } from 'zod';
import { useSyncContext } from '@/components/providers/SyncProvider';
// PILOT-008: los eventos de auditoría del dominio corren server-side
// (src/server/audit + puertas de dominio) — el módulo de cliente fue retirado.
// F-21: validar tasa_cambio_recepcion antes de llamar a register_reception
import { validateReceiptItemsTasa } from '@/lib/receipt-items-validation';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — las LECTURAS de existencias migran a la
// puerta de datos del dominio (/api/inventory/stock/products). Las mutaciones
// (register_reception / perform_inventory_adjustment) permanecen en su tubería
// actual y migran en los incrementos de Recepciones/Ajustes de la misión.
import { apiFetch } from '@/lib/api-fetch';
// PILOT-010 (Línea A): cabeceras autenticadas para la puerta de recepciones.
import { authHeaders } from '@/services/store-api-client';

export function useSuspenseInventory(storeId?: string | null, searchTerm = '', category = '', limit = 20) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useSuspenseInfiniteQuery({
    queryKey: ['inventory', cleanStoreId, searchTerm, category, limit],
    queryFn: async ({ pageParam = 0 }) => {
      if (cleanStoreId && !isUuidRegex.test(cleanStoreId)) return { products: [], total: 0, nextOffset: null };
      if (!cleanStoreId) return { products: [], total: 0, nextOffset: null };

      // PUERTA DE INVENTARIO: misma RPC canónica, misma validación Zod de
      // defensa en profundidad — solo cambia la tubería (apiFetch → ruta API
      // → puerta → JWT del usuario + RLS).
      const res = await apiFetch<{ products: unknown[]; total: number }>(
        `/api/inventory/stock/products?storeId=${encodeURIComponent(cleanStoreId)}` +
        `&searchTerm=${encodeURIComponent(searchTerm)}` +
        `&category=${encodeURIComponent(category)}` +
        `&limit=${limit}&offset=${pageParam as number}`
      );

      const products = (await validateRPCArrayResponse(res.products, paginatedProductSchema, 'get_paginated_products')) || [];
      const total = res.total ?? 0;
      const nextOffset = (pageParam as number + products.length) < total ? pageParam as number + products.length : null;

      return { products, total, nextOffset };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset,
  });
}

export function useInventory(storeId?: string | null, searchTerm = '', category = '', limit = 20) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useInfiniteQuery({
    queryKey: ['inventory', cleanStoreId, searchTerm, category, limit],
    queryFn: async ({ pageParam = 0 }) => {
      if (cleanStoreId && !isUuidRegex.test(cleanStoreId)) return { products: [], total: 0, nextOffset: null };
      if (!cleanStoreId) return { products: [], total: 0, nextOffset: null };

      // PUERTA DE INVENTARIO (ADNEGOCIO-ARCH-INVENTORY-PILOT-001).
      const res = await apiFetch<{ products: unknown[]; total: number }>(
        `/api/inventory/stock/products?storeId=${encodeURIComponent(cleanStoreId)}` +
        `&searchTerm=${encodeURIComponent(searchTerm)}` +
        `&category=${encodeURIComponent(category)}` +
        `&limit=${limit}&offset=${pageParam as number}`
      );

      const products = (await validateRPCArrayResponse(res.products, paginatedProductSchema, 'get_paginated_products')) || [];
      const total = res.total ?? 0;
      const nextOffset = (pageParam as number + products.length) < total ? pageParam as number + products.length : null;

      return { products, total, nextOffset };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset,
    enabled: storeId !== undefined,
  });
}

export function useRegisterReception() {
  const queryClient = useQueryClient();
  const { addToQueue } = useSyncContext();

  return useMutation({
    mutationFn: async (rawParams: z.input<typeof registerReceptionParamsSchema>) => {
      const params = registerReceptionParamsSchema.parse(rawParams);

      // F-21: validar tasa_cambio_recepcion antes de encolar o llamar a la RPC.
      // El backend (/api/inventory/receptions, /api/sync/batch y la BD CHECK
      // constraint) también valida, pero este fail-fast da feedback inmediato
      // al usuario y evita enviar un payload inválido.
      const tasaValidation = validateReceiptItemsTasa(params.p_items);
      if (!tasaValidation.valid) {
        throw new Error(`F-21: ${tasaValidation.error} — ${tasaValidation.details}`);
      }

      if (!navigator.onLine) {
        return await addToQueue('reception', 'CREATE', params);
      }

      // PILOT-010 (Línea A): la vía ONLINE pasa por la PUERTA del dominio
      // (POST /api/inventory/receptions — misma ruta que usa la cola offline
      // del SyncEngine; antes era supabase.rpc directa del navegador). La
      // RPC register_reception corre server-side con el actor de la sesión
      // (p_user_id = session.user.id en servidor) y aplica el FIX-04
      // (items con update_price → products.price) DENTRO de su transacción.
      // El middleware withStoreAccess exige store_id raíz además del
      // p_store_id del contrato Zod (lo strippa la ruta; mismo convenio que
      // el SyncEngine y los specs E2E).
      const rpcName = 'register_reception';
      const result = await withLogging<string>(rpcName, params, async () => {
        const res = await fetch('/api/inventory/receptions', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ ...params, store_id: params.p_store_id }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as
            | { error?: unknown; message?: unknown; code?: unknown }
            | null;
          // `message` lleva el texto del motor (ERR_INVOICE_DUPLICATE,
          // ERR_BACKDATED_DOCUMENT, ERR_SKU_EXISTS, …) que la UI clasifica
          // para ofrecer mensajes accionables; `error` es el título genérico
          // de la ruta. Se conserva el código estable entre paréntesis.
          const msg =
            (body && typeof body.message === 'string' && body.message) ||
            (body && typeof body.error === 'string' && body.error) ||
            `HTTP ${res.status}`;
          const codePart = body && typeof body.code === 'string' && body.code ? ` (${body.code})` : '';
          const message = `${msg}${codePart}`;
          return {
            data: null,
            error: new PostgrestError({ message, details: '', hint: '', code: '' }),
          };
        }
        const body = (await res.json().catch(() => null)) as { id?: unknown } | null;
        const id = body && typeof body.id === 'string' ? body.id : '';
        return { data: id, error: null };
      });
      return await validateRPCResponse(result, z.string().regex(isUuidRegex), rpcName);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
    },
  });
}

export function useAdjustStock() {
  const queryClient = useQueryClient();
  const { addToQueue } = useSyncContext();

  return useMutation({
    mutationFn: async (rawInput: z.input<typeof adjustStockInputSchema>) => {
      const input = adjustStockInputSchema.parse(rawInput);

      // PILOT-003: misma validación de params p_* (paridad con la cola
      // offline), pero el flujo ONLINE corre por la puerta de datos — la RPC
      // perform_inventory_adjustment la ejecuta el servidor con el actor de
      // la sesión (el p_user_id del navegador ya no viaja).
      const params = performInventoryAdjustmentParamsSchema.parse({
        p_product_id: input.productId,
        p_store_id: input.storeId,
        p_user_id: input.userId,
        p_quantity_delta: input.quantityDelta,
        p_unit_cost_adjustment: input.unitCostAdjustment,
        p_reason: input.reason,
        // Política forward-only locking: pasar fecha si el frontend la provee
        p_operation_date: input.operationDate,
      });

      if (!navigator.onLine) {
        return await addToQueue('adjustment', 'CREATE', params);
      }

      // PUERTA DE INVENTARIO (ADNEGOCIO-ARCH-INVENTORY-PILOT-003): misma RPC
      // canónica server-side (perform_inventory_adjustment — unidad
      // transaccional con FOR UPDATE + validate_operation_date + WAC),
      // mismos parámetros p_*; solo cambia la tubería. withLogging se
      // conserva (SQL preview del inspector + serialización de errores)
      // adaptando la respuesta del gateway a la forma {data, error}.
      const result = await withLogging('perform_inventory_adjustment', params, async () => {
        try {
          const res = await apiFetch<{ success: boolean; new_stock: number; new_cost_average: number }>(
            '/api/inventory/stock/adjustments/quick',
            {
              method: 'POST',
              body: JSON.stringify({
                storeId: input.storeId,
                productId: input.productId,
                quantityDelta: input.quantityDelta,
                unitCostAdjustment: input.unitCostAdjustment,
                reason: input.reason,
                operationDate: input.operationDate,
              }),
            },
          );
          return { data: res, error: null };
        } catch (e) {
          // apiFetch lanza Error con el mensaje/código del gateway — se
          // presenta como error de RPC (misma serialización que el flujo
          // histórico para la UI y los logs).
          const message = e instanceof Error ? e.message : String(e);
          return {
            data: null,
            error: new PostgrestError({ message, details: '', hint: '', code: '' }),
          };
        }
      });
      // Misma validación Zod de defensa en profundidad que el flujo histórico.
      return inventoryAdjustmentResponseSchema.parse(result);
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['stock-movements'] });

      // PILOT-008: el evento stock_adjustment lo registra AHORA la puerta
      // /api/inventory/stock/adjustments/quick (src/server/inventario) con
      // los valores REALES de la RPC (antes este insert desde el navegador
      // escribía placeholders oldStock=0/newStock=0 y podía perderse en
      // silencio ante fallos de red).
    },
  });
}
