/**
 * PUERTA DE DATOS POR DOMINIO — Inventario (ADNEGOCIO-ARCH-INVENTORY-PILOT-001)
 * ============================================================================
 * Contratos de entrada/salida de la puerta del dominio Inventario.
 *
 * La UI NO construye consultas Supabase: consume estas operaciones a través
 * de las rutas API oficiales (`/api/inventory/stock/**`), adaptadores delgados
 * sobre `service.ts`.
 *
 * Decisiones de diseño (siguen las convenciones del piloto Recepciones,
 * PR #1777 — sin copiar mecánicamente su implementación):
 *  - Nombres en inglés camelCase (convención del repo: hooks useInventory,
 *    useStockMovements, RPC get_paginated_products).
 *  - Esquemas Zod reutilizados/derivados de @/validation (sin segunda
 *    biblioteca paralela).
 *  - El contexto de tienda lo determina el SERVIDOR: todo storeId que llega
 *    del navegador se verifica contra la sesión (canViewStore /
 *    withStoreAccess) antes de usarse. RLS sigue activa como barrera final.
 *  - Incremento 1 de la misión: SOLO consultas y lectura de existencias
 *    (diagnóstico §7). Las escrituras (ajustes, vales, solicitudes,
 *    transferencias) se agregan en incrementos posteriores.
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas de entrada (validación estandarizada — se reutilizan en rutas y servicio)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Productos paginados con existencias — espeja el contrato histórico de la
 * RPC `get_paginated_products` usada por useInventory (límites idénticos a
 * los de la UI: 20/página scroll, hasta 500/página exportación).
 */
export const listPaginatedProductsSchema = z.object({
  storeId: uuidLoose,
  searchTerm: z.string().trim().max(200).optional().nullable(),
  category: z.string().trim().max(120).optional().nullable(),
  limit: z.coerce.number().int().min(1).max(500).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Movimientos de existencias (trazabilidad global) — mismos filtros que
 * useStockMovements: tienda, rango de fechas, tipos de movimiento y modo
 * híbrido por producto. La paginación es por rango [from, to] como la vista.
 */
export const listStockMovementsSchema = z.object({
  storeId: uuidLoose.optional().nullable(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  movementTypes: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  productId: uuidLoose.optional().nullable(),
  from: z.coerce.number().int().min(0).default(0),
  to: z.coerce.number().int().min(0).default(49),
});

/**
 * Kardex paginado de un producto — espeja el contrato de la RPC
 * `get_product_stock_ledger_paginated` usada por useKardex.
 */
export const getProductKardexSchema = z.object({
  productId: uuidLoose,
  storeId: uuidLoose.optional().nullable(),
  limit: z.coerce.number().int().min(1).max(200).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Movimientos de un producto (submayor por producto) — el flujo por lotes
 * de useProductKardex: saldo inicial (Σ pre-período), movimientos del
 * período en orden canónico ascendente y Σ total de conciliación, con los
 * mismos topes de seguridad (§31: lotes de 1000, techo de 10000).
 * Las funciones puras de doctrina (orden/saldos/resumen) permanecen en la
 * UI (kardexPeriod.ts es un módulo puro).
 */
export const getProductKardexLedgerSchema = z.object({
  productId: uuidLoose,
  storeId: uuidLoose.optional().nullable(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * Contadores de movimientos por TIPO real (trazabilidad §13/§24) — la UI
 * agrega por grupo con su diccionario de presentación (misma fuente, mismos
 * filtros: almacén + período + producto). Una sola consulta agrupada
 * reemplaza las N consultas head/count paralelas del hook histórico.
 */
export const countMovementsByTypeSchema = z.object({
  storeId: uuidLoose.optional().nullable(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  productId: uuidLoose.optional().nullable(),
});

/**
 * Búsqueda de productos para la trazabilidad (misma tabla products, fuente
 * única, coincidencia código/nombre/descripción) — contrato de la búsqueda
 * inline de StockHistoryView (límite histórico 15).
 */
export const searchProductsSchema = z.object({
  storeId: uuidLoose.optional().nullable(),
  searchTerm: z.string().trim().min(1, 'El término de búsqueda es obligatorio').max(120),
  limit: z.coerce.number().int().min(1).max(15).default(15),
});

/**
 * Datos de costo para la exportación de stock (regla IPV): hojas de costo
 * de la tienda + plantilla activa, para que la UI resuelva los estados FC
 * de TODOS los productos exportados (incluidos los no cargados en pantalla)
 * con su motor puro de siempre (resolveProductFC). Las páginas de productos
 * las sirve la operación listPaginatedProducts (misma fuente canónica).
 */
export const exportCostDataSchema = z.object({
  storeId: uuidLoose,
});

// ═══════════════════════════════════════════════════════════════════════════
// INCREMENTO 2 (ADNEGOCIO-ARCH-INVENTORY-PILOT-002) — visibilidad de productos
// de InventoryView + lecturas FC complementarias de la vista.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Flags de visibilidad operativa de la fila LOCAL de `products` por tienda.
 * Son datos propios de cada tienda (NO del catálogo maestro): SKU/nombre/
 * imagen compartidos siguen viniendo del maestro; estos toggles solo
 * modifican la fila local. Todos opcionales, pero al menos uno requerido.
 */
const visibilityFlagsSchema = z
  .object({
    visible_en_tienda: z.boolean().optional(),
    price_visible: z.boolean().optional(),
    stock_visible: z.boolean().optional(),
    on_promotion: z.boolean().optional(),
  })
  .strict()
  .refine(
    (flags) =>
      flags.visible_en_tienda !== undefined ||
      flags.price_visible !== undefined ||
      flags.stock_visible !== undefined ||
      flags.on_promotion !== undefined,
    { message: 'Debe indicar al menos un flag de visibilidad' },
  );

/**
 * Toggle de visibilidad de UN producto — espejo del contrato histórico de
 * InventoryView (un flag por interacción). El producto debe pertenecer a la
 * tienda indicada; la puerta filtra por id Y tienda en el origen.
 */
export const setProductVisibilitySchema = z.object({
  productId: uuidLoose,
  storeId: uuidLoose,
  flags: visibilityFlagsSchema,
});

/**
 * Toggle masivo de visibilidad — espejo de handleBulkVisibility /
 * handleBulkField (los targets son los productos filtrados cargados en
 * pantalla). Tope de 500 ids (mismo techo que la exportación de stock).
 */
export const setProductsVisibilityBulkSchema = z.object({
  storeId: uuidLoose,
  productIds: z.array(uuidLoose).min(1, 'Se requiere al menos un producto').max(500, 'Máximo 500 productos por lote'),
  flags: visibilityFlagsSchema,
});

/**
 * Datos FC (fichas de costo) de un lote de productos de la tienda — espejo
 * de las 2 queries de useProductFCStatus (hojas activas por producto +
 * plantilla activa de la tienda). El motor puro de resolución
 * (resolveProductFC) permanece en la UI — la puerta solo centraliza el
 * acceso a datos. Lote máximo 200 (10 páginas × 20); la UI trocea si excede.
 */
export const getProductsFCDataSchema = z.object({
  storeId: uuidLoose,
  productIds: z.array(uuidLoose).min(1, 'Se requiere al menos un producto').max(200, 'Máximo 200 productos por lote'),
});

// ─────────────────────────────────────────────────────────────────────────────
// Tipos inferidos
// ─────────────────────────────────────────────────────────────────────────────

export type ListPaginatedProductsInput = z.infer<typeof listPaginatedProductsSchema>;
export type ListStockMovementsInput = z.infer<typeof listStockMovementsSchema>;
export type GetProductKardexInput = z.infer<typeof getProductKardexSchema>;
export type GetProductKardexLedgerInput = z.infer<typeof getProductKardexLedgerSchema>;
export type CountMovementsByTypeInput = z.infer<typeof countMovementsByTypeSchema>;
export type SearchProductsInput = z.infer<typeof searchProductsSchema>;
export type BuildStockExportInput = z.infer<typeof exportCostDataSchema>;
export type SetProductVisibilityInput = z.infer<typeof setProductVisibilitySchema>;
export type SetProductsVisibilityBulkInput = z.infer<typeof setProductsVisibilityBulkSchema>;
export type GetProductsFCDataInput = z.infer<typeof getProductsFCDataSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Error de dominio — contrato único de fallo para toda la puerta
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error de negocio del dominio Inventario. Las rutas API lo traducen a
 * respuestas HTTP con su `code` estable (ERR_*) — la UI presenta errores ya
 * traducidos, sin conocer PostgREST.
 */
export class InventarioError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'InventarioError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
