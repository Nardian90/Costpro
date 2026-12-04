/**
 * PUERTA DE DATOS POR DOMINIO — Productos (POS) · contracts.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-005 · Parte B — POS Products Read Gateway)
 * ============================================================================
 * Contratos Zod de las operaciones de LECTURA del catálogo utilizadas por POS.
 * Dominio PROPIO (`src/server/productos/`) — NO dentro de `src/server/inventario/`:
 * el catálogo/POS es un dominio distinto del inventario (misma doctrina que la
 * puerta Recepciones), con sus propias reglas de Catálogo Maestro.
 *
 * La RPC canónica `get_products_for_pos` (SECURITY DEFINER con guard
 * has_store_access + imagen master-first + stock por tienda) sigue siendo la
 * FUENTE DE DATOS — la puerta NO reimplementa su semántica en TypeScript.
 */
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

/** Error estable del dominio Productos (traducido a HTTP por http.ts). */
export class ProductosError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ProductosError';
  }
}

/** Límite de tamaño del término de búsqueda (anti-abuso; la RPC busca con ILIKE). */
export const POS_SEARCH_MAX = 100;
/** Tope de página — la RPC ya acota internamente a 5000; la puerta es más estricta. */
export const POS_PAGE_MAX = 500;

export const listPosProductsSchema = z.object({
  /** Tienda cuyo catálogo POS se consulta (obligatoria — sin consultas globales). */
  storeId: z.string().regex(uuidRegex, 'storeId debe ser un UUID válido'),
  /** Búsqueda por nombre/SKU/código de barras (misma semántica de la RPC). */
  searchTerm: z.string().max(POS_SEARCH_MAX).nullable().optional().default(''),
  /** Filtro de categoría (misma semántica de la RPC). */
  category: z.string().max(POS_SEARCH_MAX).nullable().optional().default(''),
  /** Límite de página (default de la RPC: 500). */
  limit: z.coerce.number().int().min(1).max(POS_PAGE_MAX).optional(),
  /** Offset para paginación futura sin cambiar el contrato. */
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export type ListPosProductsInput = z.input<typeof listPosProductsSchema>;

/** Fila tal como la devuelve la RPC canónica (schema compartido de validación). */
export type PosProductRow = Record<string, unknown>;
