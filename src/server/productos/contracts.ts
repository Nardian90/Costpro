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

/* ═══════════════════════════════════════════════════════════════════════════
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — GATEWAY DE ESCRITURA DEL CATÁLOGO
 * ============================================================================
 * Contratos de las operaciones de ESCRITURA de producto LOCAL y de las
 * operaciones del CATÁLOGO MAESTRO (lecturas y escrituras gobernadas).
 *
 * Doctrina: la puerta NO reimplementa semántica — reutiliza los schemas Zod
 * del cliente (@/validation/schemas) para validación DOBLE idéntica, invoca
 * las MISMAS RPC certificadas del maestro con el JWT del usuario y ejecuta
 * los writes locales con las mismas tablas/RLS que usaba el navegador.
 * El cliente NO puede enviar nombres de RPC ni columnas arbitrarias.
 * ═══════════════════════════════════════════════════════════════════════════ */

import {
  createProductInputSchema,
  updateProductInputSchema,
  bulkUpdateProductsInputSchema,
  createProductVariantInputSchema,
} from '@/validation/schemas';

/** Tope del lote de upsert masivo (coherente con el uso histórico del hook). */
export const CATALOG_BULK_MAX = 500;
/** Tope de imágenes: 5 MB (mismo límite que catalogService.uploadProductImage). */
export const CATALOG_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// ── Producto LOCAL ───────────────────────────────────────────────────────────

/** Crear producto local — mismo contrato que useCreateProduct (store_id OBLIGATORIO aquí). */
export const createProductGatewaySchema = createProductInputSchema.refine(
  (d) => !!d.store_id,
  { message: 'No hay una tienda activa seleccionada para crear el producto.', path: ['store_id'] },
);
export type CreateProductGatewayInput = z.input<typeof createProductGatewaySchema>;

/** Actualizar producto local — mismo contrato parcial del hook. */
export const updateProductGatewaySchema = updateProductInputSchema;
export type UpdateProductGatewayInput = z.input<typeof updateProductGatewaySchema>;

/** Toggle activo/inactivo. */
export const toggleProductActiveSchema = z.object({
  isActive: z.boolean(),
});
export type ToggleProductActiveInput = z.input<typeof toggleProductActiveSchema>;

/** Upsert masivo (importación) — mismo contrato del hook. */
export const bulkUpsertProductsGatewaySchema = bulkUpdateProductsInputSchema;
export type BulkUpsertProductsInput = z.input<typeof bulkUpsertProductsGatewaySchema>;

/** Precio masivo — misma validación que bulkPriceUpdateParamsSchema del hook. */
export const bulkPriceUpdateGatewaySchema = z.object({
  productIds: z.array(z.string().regex(uuidRegex)).min(1, 'Selecciona al menos un producto').max(CATALOG_BULK_MAX),
  variantIds: z.array(z.string().regex(uuidRegex)).max(CATALOG_BULK_MAX).optional(),
  storeId: z.string().regex(uuidRegex),
  field: z.enum(['price', 'precio_empresa', 'both']),
  method: z.enum(['markup', 'fixed_increment']),
  value: z.number().min(-100).max(1000),
  /** Metadatos del operador para el historial (scope/categoría) — mismos que logEntry. */
  logParams: z.record(z.string(), z.unknown()).optional(),
});
export type BulkPriceUpdateInput = z.input<typeof bulkPriceUpdateGatewaySchema>;

/** Asignación masiva de categoría (CM-4.6 de CatalogView). */
export const bulkAssignCategorySchema = z.object({
  storeId: z.string().regex(uuidRegex),
  productIds: z.array(z.string().regex(uuidRegex)).min(1, 'Se requiere al menos un producto').max(500, 'Máximo 500 productos por lote'),
  category: z.string().min(1, 'La categoría es obligatoria').max(100),
});
export type BulkAssignCategoryInput = z.input<typeof bulkAssignCategorySchema>;

/** Añadir variante — mismo contrato que useAddVariant. */
export const createVariantGatewaySchema = createProductVariantInputSchema;
export type CreateVariantGatewayInput = z.input<typeof createVariantGatewaySchema>;

/** Actualizar variante — parcial del mismo contrato. */
export const updateVariantGatewaySchema = createProductVariantInputSchema.partial();
export type UpdateVariantGatewayInput = z.input<typeof updateVariantGatewaySchema>;

// ── Catálogo MAESTRO ─────────────────────────────────────────────────────────

/** Cambios de identidad compartida (SKU excluido por tipo — inmutable). */
export const masterChangesSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  image_path: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  barcode_type: z.string().nullable().optional(),
  unit_of_measure: z.string().optional(),
  is_service: z.boolean().optional(),
});
export type MasterChangesInput = z.input<typeof masterChangesSchema>;

/** GET /api/catalog/master — búsqueda de maestros para una tienda. */
export const searchMasterProductsSchema = z.object({
  storeId: z.string().regex(uuidRegex),
  search: z.string().max(POS_SEARCH_MAX).default(''),
  onlyAvailable: z.coerce.boolean().default(false),
});
export type SearchMasterProductsInput = z.input<typeof searchMasterProductsSchema>;

/** GET /api/catalog/master/by-sku — verificación anti-duplicado. */
export const masterBySkuSchema = z.object({
  storeId: z.string().regex(uuidRegex),
  sku: z.string().min(1).max(100),
});

/** POST /api/catalog/master — crear maestro + fila local (misma RPC que useCreateMasterProduct). */
export const createMasterProductGatewaySchema = z.object({
  storeId: z.string().regex(uuidRegex),
  sku: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  barcode_type: z.string().nullable().optional(),
  unit_of_measure: z.string().optional(),
  is_service: z.boolean().optional(),
  operational_class: z.string().nullable().optional(),
  local: z
    .object({
      price: z.number().nullable().optional(),
      price_currency: z.string().optional(),
      cost_price: z.number().nullable().optional(),
      min_stock: z.number().nullable().optional(),
      category: z.string().optional(),
      supplier: z.string().optional(),
    })
    .optional(),
});
export type CreateMasterProductInput = z.input<typeof createMasterProductGatewaySchema>;

/** POST /api/catalog/master/[masterId]/activate. */
export const activateMasterSchema = z.object({
  storeId: z.string().regex(uuidRegex),
  operational_class: z.string().nullable().optional(),
});

/** PATCH /api/catalog/master/[masterId] — gobernador. */
export const updateMasterSchema = z.object({
  originStoreId: z.string().regex(uuidRegex).nullable().optional(),
  changes: masterChangesSchema,
});

/** POST /api/catalog/master/[masterId]/propose — miembro tienda conectada. */
export const proposeMasterSchema = z.object({
  originStoreId: z.string().regex(uuidRegex),
  changes: masterChangesSchema,
});

/** POST /api/catalog/master/proposals/[proposalId]/review — gobernador. */
export const reviewMasterProposalSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(500).optional(),
});

/** POST /api/catalog/store-link — connect/disconnect (gobernador). */
export const storeLinkActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('connect'),
    storeId: z.string().regex(uuidRegex),
  }),
  z.object({
    action: z.literal('disconnect'),
    storeId: z.string().regex(uuidRegex),
    reason: z.string().max(500).optional(),
  }),
]);
export type StoreLinkActionInput = z.input<typeof storeLinkActionSchema>;

/** Lecturas del maestro (query params). */
export const masterReadsSchemas = {
  storeLink: z.object({ storeId: z.string().regex(uuidRegex) }),
  masterIdentity: z.object({ masterId: z.string().regex(uuidRegex) }),
  orgLinks: z.object({ tenantId: z.string().regex(uuidRegex) }),
  masterProductsOrg: z.object({
    tenantId: z.string().regex(uuidRegex),
    search: z.string().max(POS_SEARCH_MAX).default(''),
  }),
  masterProposals: z.object({ tenantId: z.string().regex(uuidRegex) }),
  isGovernor: z.object({ tenantId: z.string().regex(uuidRegex) }),
  linkedImages: z.object({ masterId: z.string().regex(uuidRegex) }),
};
