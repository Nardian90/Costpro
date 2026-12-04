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

// ═══════════════════════════════════════════════════════════════════════════
// INCREMENTO 3 (ADNEGOCIO-ARCH-INVENTORY-PILOT-003) — ajustes de inventario:
// escrituras server-side atómicas + lecturas de la vista de ajustes.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Enum canónico de la columna `reason` (tipo DB `inventory_adjustment_reason`,
 * migración 20240801). La vista mapea el texto libre del usuario a este enum
 * (mapReasonToEnum) — el contrato solo acepta los 4 valores válidos.
 */
export const adjustmentReasonSchema = z.enum([
  'STOCKTAKE_SHRINKAGE',
  'STOCKTAKE_SURPLUS',
  'DAMAGED_GOODS',
  'OTHER',
]);

/**
 * Listado de ajustes documentales de la tienda — espejo del queryFn de
 * InventoryAdjustmentsView (100 recientes, mismo orden descendente).
 */
export const listAdjustmentsSchema = z.object({
  storeId: uuidLoose,
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

/** Línea de un borrador de ajuste — cantidades ENTERAS (columnas INT de la tabla). */
export const adjustmentItemInputSchema = z.object({
  product_id: uuidLoose,
  expected_quantity: z
    .number()
    .int('La cantidad esperada debe ser un número entero')
    .min(0)
    .max(1_000_000),
  counted_quantity: z
    .number()
    .int('La cantidad contada debe ser un número entero')
    .min(0)
    .max(1_000_000),
});

/**
 * Creación de un borrador de ajuste — UNA unidad funcional (cabecera + N
 * líneas). El gateway la ejecuta como UNA sola escritura transaccional
 * (insert anidado PostgREST: cabecera y líneas en un statement, o no se crea
 * nada). Los productos se verifican en el servidor (pertenencia a la tienda)
 * y las cantidades no se aceptan fraccionarias (columnas INT).
 */
export const createAdjustmentDraftSchema = z
  .object({
    storeId: uuidLoose,
    reason: adjustmentReasonSchema,
    notes: z.string().trim().min(1, 'La descripción del ajuste es obligatoria').max(1000),
    items: z
      .array(adjustmentItemInputSchema)
      .min(1, 'Añade al menos 1 producto')
      .max(200, 'Máximo 200 productos por ajuste'),
  })
  .refine(
    (p) => new Set(p.items.map((i) => i.product_id)).size === p.items.length,
    { message: 'Cada producto solo puede aparecer una vez en el ajuste' },
  );

/**
 * Confirmación de un ajuste — {adjustmentId, storeId}. El storeId sirve para
 * la pre-autorización del gateway; la barrera FINAL es la RPC
 * confirm_inventory_adjustment (rol de gestión INV-005 + estado pending +
 * auditoría transaccional dentro de su propia transacción).
 */
export const confirmAdjustmentSchema = z.object({
  adjustmentId: uuidLoose,
  storeId: uuidLoose,
});

/** Anulación de un ajuste pendiente (sin efecto en stock) — mismo patrón. */
export const voidAdjustmentSchema = confirmAdjustmentSchema;

/**
 * Ajuste rápido de UN producto — espeja EXACTAMENTE el contrato que la cola
 * offline envía a /api/sync/batch (performInventoryAdjustmentParamsSchema):
 * delta con signo, costo unitario opcional de re-valuación y fecha de
 * operación forward-only. Paridad estricta con el flujo vigente.
 */
export const quickAdjustStockSchema = z.object({
  storeId: uuidLoose,
  productId: uuidLoose,
  quantityDelta: z.number().min(-1_000_000).max(1_000_000),
  unitCostAdjustment: z.number().nullable().default(null),
  reason: z.string().trim().min(1, 'El motivo es obligatorio').max(500),
  operationDate: z.string().datetime().optional(),
});

/**
 * Búsqueda de productos para el modal de ajuste — mismo propósito y columnas
 * que la búsqueda inline del navegador (limit histórico 5). El término se
 * sanea en el servidor: nunca se interpola crudo dentro del filtro `or()`.
 */
export const searchAdjustmentProductsSchema = z.object({
  storeId: uuidLoose,
  searchTerm: z.string().trim().min(1, 'El término de búsqueda es obligatorio').max(120),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

// ═══════════════════════════════════════════════════════════════════════════
// INCREMENTO 4 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004) — Vales de Salida:
// listado documental + confirmación/anulación server-side + lecturas de los
// modales (stock de líneas, OTs activas y sus items).
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Estados documentales reales de issue_slips (CHECK 20261031120100:44,
 * máquina de estados con 'pending' — verificado en migraciones, no en la
 * descripción histórica de documentos).
 */
export const valeStatusSchema = z.enum(['pending', 'completed', 'voided', 'reversed']);

/**
 * Listado de vales de salida — espejo del queryFn de ValesSalidaView:
 * tienda + filtro opcional de estado, orden cronológico descendente y
 * paginación real por rango (página de 50, misma que la vista).
 */
export const listValeSalidasSchema = z.object({
  storeId: uuidLoose,
  status: valeStatusSchema.optional().nullable(),
  from: z.coerce.number().int().min(0).default(0),
  to: z.coerce.number().int().min(0).default(49),
});

/**
 * Confirmación de un vale «En Revisión» — {slipId, storeId}. El storeId sirve
 * para la pre-autorización y coherencia de la puerta; la barrera FINAL es la
 * RPC confirm_vale_salida (lock FOR UPDATE + guard de acceso de la tienda del
 * documento + costo re-leído + auditoría transaccional CONFIRM_VALE_SALIDA).
 */
export const confirmValeSalidaSchema = z.object({
  slipId: uuidLoose,
  storeId: uuidLoose,
});

/**
 * Anulación de un vale «En Revisión» — exige motivo (la RPC lo rechaza con
 * ERR_REASON_REQUIRED; fail-fast 400 en la puerta para un error limpio).
 * Un vale pending jamás movió stock: la anulación no toca inventario.
 */
export const voidValeSalidaSchema = z.object({
  slipId: uuidLoose,
  storeId: uuidLoose,
  reason: z.string().trim().min(1, 'El motivo de la anulación es obligatorio').max(500),
});

/** Movimientos de inventario del vale (trazabilidad del detalle). */
export const listValeMovementsSchema = z.object({
  slipId: uuidLoose,
  storeId: uuidLoose,
});

/** OTs activas de la tienda — espejo del flujo histórico (approved/in_progress/paused). */
export const listValeProductionOrdersSchema = z.object({
  storeId: uuidLoose,
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

/** Items de la OT seleccionada — espejo de la consulta del modal/panel. */
export const listValeProductionOrderItemsSchema = z.object({
  orderId: uuidLoose,
  storeId: uuidLoose,
});

/** Stock vigente de un lote de productos (hidratación de líneas en modo edición). */
export const getValeStockSchema = z.object({
  storeId: uuidLoose,
  productIds: z.array(uuidLoose).min(1, 'Se requiere al menos un producto').max(500, 'Máximo 500 productos por lote'),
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
export type ListAdjustmentsInput = z.infer<typeof listAdjustmentsSchema>;
export type CreateAdjustmentDraftInput = z.infer<typeof createAdjustmentDraftSchema>;
export type ConfirmAdjustmentInput = z.infer<typeof confirmAdjustmentSchema>;
export type VoidAdjustmentInput = z.infer<typeof voidAdjustmentSchema>;
export type QuickAdjustStockInput = z.infer<typeof quickAdjustStockSchema>;
export type SearchAdjustmentProductsInput = z.infer<typeof searchAdjustmentProductsSchema>;
export type ListValeSalidasInput = z.infer<typeof listValeSalidasSchema>;
export type ConfirmValeSalidaInput = z.infer<typeof confirmValeSalidaSchema>;
export type VoidValeSalidaInput = z.infer<typeof voidValeSalidaSchema>;
export type ListValeMovementsInput = z.infer<typeof listValeMovementsSchema>;
export type ListValeProductionOrdersInput = z.infer<typeof listValeProductionOrdersSchema>;
export type ListValeProductionOrderItemsInput = z.infer<typeof listValeProductionOrderItemsSchema>;
export type GetValeStockInput = z.infer<typeof getValeStockSchema>;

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
