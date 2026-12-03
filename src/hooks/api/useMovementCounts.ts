/**
 * useMovementCounts — Contadores exactos por grupo de tipo de movimiento
 * (§13 RESUMEN DE MOVIMIENTOS y §24 de Trazabilidad Global).
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — hook migrado a la puerta de datos del
 * dominio Inventario (/api/inventory/stock/movement-counts): la puerta
 * ejecuta una consulta head/count EXACTA por grupo con los mismos filtros
 * activos (almacén + período + producto), con el JWT del usuario desde el
 * servidor. Los contadores NUNCA ignoran los filtros activos (§24).
 *
 * No inventa tipos: los grupos provienen de `GRUPOS_FILTRO_MOVIMIENTO`,
 * que solo contiene valores reales del enum `movement_type` en BD.
 * Este archivo ya NO importa supabaseClient ni construye consultas.
 */

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-fetch';
import { getCleanStoreId } from './base';
import { GRUPOS_FILTRO_MOVIMIENTO } from '@/lib/inventory/movementPresentation';

export interface MovementCountsResult {
  /** Conteo por id de grupo; 'todos' = suma de todos los grupos. */
  porGrupo: Record<string, number>;
  /** true si alguna consulta falló (la UI informa sin ocultar). */
  hasError: boolean;
}

export function useMovementCounts(
  storeId?: string | null,
  dateFrom?: string,
  dateTo?: string,
  productId?: string | null
) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useQuery({
    queryKey: ['movement-counts', cleanStoreId, dateFrom ?? null, dateTo ?? null, productId ?? null],
    queryFn: async (): Promise<MovementCountsResult> => {
      const params = new URLSearchParams({
        // La UI declara SUS grupos (ids de presentación + tipos internos
        // reales); la puerta cuenta con el mismo filtro fuente por grupo.
        groups: JSON.stringify(
          GRUPOS_FILTRO_MOVIMIENTO
            .filter((g) => g.tipos.length > 0)
            .map((g) => ({ id: g.id, types: [...g.tipos] }))
        ),
      });
      if (cleanStoreId) params.set('storeId', cleanStoreId);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (productId) params.set('productId', productId);

      return await apiFetch<MovementCountsResult>(
        `/api/inventory/stock/movement-counts?${params.toString()}`
      );
    },
    enabled: !!storeId,
    staleTime: 15 * 1000,
  });
}
