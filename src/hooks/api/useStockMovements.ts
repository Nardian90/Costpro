
import { useInfiniteQuery } from '@tanstack/react-query';
import { z } from 'zod';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — hook migrado a la puerta de datos del
// dominio Inventario: la consulta vive en /api/inventory/stock/movements
// (mismos filtros EN LA FUENTE §6/§8/§16, JWT del usuario + RLS).
// Este archivo ya NO importa supabaseClient ni construye consultas.
import { apiFetch } from '@/lib/api-fetch';
import { getCleanStoreId } from './base';
import { validateRPCArrayResponse } from '@/lib/rpc-validator';
import { stockMovementSchema } from '@/validation/schemas';

const PAGE_SIZE = 50;

/**
 * Filtros adicionales de la vista global de Trazabilidad (§6/§8/§16).
 * Se aplican EN LA FUENTE DE DATOS (§9/§23), nunca client-side.
 */
export interface StockMovementsFilters {
  /** Valores internos reales de movement_type; vacío/undefined = sin filtro. */
  movementTypes?: string[];
  /** UUID de producto para el modo híbrido (producto + tipo, §16). */
  productId?: string | null;
}

export function useStockMovements(
  storeId?: string | null,
  isAdmin = false,
  dateFrom?: string,
  dateTo?: string,
  filters?: StockMovementsFilters
) {
  const cleanStoreId = getCleanStoreId(storeId);
  const movementTypes = filters?.movementTypes?.length ? filters.movementTypes : undefined;
  const productId = filters?.productId || undefined;

  return useInfiniteQuery({
    queryKey: ['stock-movements', cleanStoreId, isAdmin, dateFrom, dateTo, movementTypes, productId],
    queryFn: async ({ pageParam = 0 }) => {
      const params = new URLSearchParams();
      if (cleanStoreId) params.set('storeId', cleanStoreId);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (movementTypes) params.set('types', movementTypes.join(','));
      if (productId) params.set('productId', productId);
      params.set('from', String(pageParam as number));
      params.set('to', String((pageParam as number) + PAGE_SIZE - 1));

      const res = await apiFetch<{ items: unknown[]; total: number }>(
        `/api/inventory/stock/movements?${params.toString()}`
      );

      // §12 — unidad del producto incluida en el join: cada cantidad se
      // presenta con la unidad real de SU producto (nunca se elimina).
      const extendedSchema = stockMovementSchema.extend({
        product: z.object({
          id: z.string().nullable().optional(),
          name: z.string().default('Producto desconocido'),
          sku: z.string().nullable().optional(),
          unit_of_measure: z.string().nullable().optional(),
          stock_current: z.number().nullable().optional(),
        }).nullable().optional(),
        created_by: z.string().nullable().optional(),
        balance_after: z.number().nullable().optional(),
      });

      const validated = await validateRPCArrayResponse(res.items, extendedSchema, 'stock_movements');
      const items = validated || [];
      const total = res.total ?? items.length;
      const hasMore = items.length === PAGE_SIZE;

      return { items, total, hasMore, nextOffset: hasMore ? (pageParam as number) + PAGE_SIZE : null };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset,
    enabled: !!storeId,
    staleTime: 15 * 1000,
  });
}
