import { useQuery } from '@tanstack/react-query';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — hook migrado a la puerta de datos del
// dominio Inventario: el submayor por lotes (saldo inicial §10, movimientos
// del período §31, Σ total de conciliación) vive en
// /api/inventory/stock/product-ledger (JWT del usuario + RLS). La doctrina
// pura de saldos (kardexPeriod) permanece en la UI — es un módulo puro.
// Este archivo ya NO importa supabaseClient ni construye consultas.
import { apiFetch } from '@/lib/api-fetch';
import { getCleanStoreId } from './base';
import {
  calcularResumenPeriodo,
  derivarSaldosCronologicos,
  ordenarCronologico,
  type KardexMovementLike,
  type ResumenPeriodo,
} from '@/lib/inventory/kardexPeriod';

export interface ProductKardexResult {
  /** Existencia acumulada antes del primer movimiento del período (§10):
   *  Σ quantity_change de los movimientos previos al período. */
  saldoInicial: number;
  /** Movimientos del período en orden cronológico ascendente, cada uno con
   *  su saldo corrido derivado (`saldo`). */
  movimientos: Array<KardexMovementLike & { saldo: number }>;
  /** Resumen del período: entradas, salidas, saldo final, conteo. */
  resumen: ResumenPeriodo;
  /** true si se alcanzó el techo MAX_MOVEMENTS (período demasiado amplio). */
  isTruncated: boolean;
  /** Σ quantity_change de TODOS los movimientos del producto+tienda (sin
   *  filtro de período) para conciliar con la existencia autoritativa.
   *  null si el techo impidió computarla exactamente. */
  sumaTotal: number | null;
}

export function useProductKardex(
  productId: string | null | undefined,
  storeId?: string | null,
  dateFrom?: string,
  dateTo?: string
) {
  const cleanStoreId = getCleanStoreId(storeId);

  return useQuery({
    queryKey: ['product-kardex', productId, cleanStoreId, dateFrom ?? null, dateTo ?? null],
    queryFn: async (): Promise<ProductKardexResult> => {
      if (!productId) {
        return {
          saldoInicial: 0,
          movimientos: [],
          resumen: calcularResumenPeriodo([], 0),
          isTruncated: false,
          sumaTotal: null,
        };
      }

      // PUERTA DE INVENTARIO: el servidor ejecuta el flujo por lotes con los
      // mismos topes de seguridad (§31) y devuelve el submayor crudo.
      const params = new URLSearchParams({ productId });
      if (cleanStoreId) params.set('storeId', cleanStoreId);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await apiFetch<{
        saldoInicial: number;
        movimientos: KardexMovementLike[];
        isTruncated: boolean;
        sumaTotal: number | null;
      }>(`/api/inventory/stock/product-ledger?${params.toString()}`);

      // Orden cronológico ascendente determinista (§21/§22) + saldo corrido
      // DERIVADO desde el origen (§34-bis): saldo de cada fila = saldo
      // anterior + entrada − salida en el orden canónico — independiente
      // del orden de inserción del `balance_after` almacenado.
      const ordenados = ordenarCronologico(res.movimientos || []);
      const conSaldo = derivarSaldosCronologicos(ordenados, res.saldoInicial ?? 0);
      const resumen = calcularResumenPeriodo(ordenados, res.saldoInicial ?? 0);

      return {
        saldoInicial: res.saldoInicial ?? 0,
        movimientos: conSaldo,
        resumen,
        isTruncated: !!res.isTruncated,
        sumaTotal: res.sumaTotal ?? null,
      };
    },
    enabled: !!productId,
    staleTime: 15 * 1000,
  });
}
