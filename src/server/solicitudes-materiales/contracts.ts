/**
 * PUERTA DE DATOS POR DOMINIO — Solicitudes de Materiales · contracts.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-006)
 * ============================================================================
 * Contratos Zod de las operaciones del dominio Solicitudes de Materiales
 * (Modelo SC-2-07 «Solicitud de Entrega», Res. 11/2007 MFP).
 *
 * Dominio PROPIO (`src/server/solicitudes-materiales/`) — NO dentro de
 * `src/server/inventario/`: la solicitud de materiales es un documento
 * logístico de PEDIDO (consumo de la unidad solicitante), no una operación
 * de stock. Misma doctrina de dominios separados que `src/server/productos/`
 * (PILOT-005) y `src/server/recepciones/`.
 *
 * La UI NO construye consultas Supabase ni invoca RPC por su nombre: consume
 * estas operaciones a través de las rutas oficiales `/api/material-requests/**`
 * (mapa EXPLÍCITO de operaciones — nada dinámico). Las 6 RPC SECURITY DEFINER
 * existentes (migración 20261031120000) siguen siendo la barrera transaccional:
 * la puerta las invoca con el JWT del usuario (actor `auth.uid()`).
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

/** Error estable del dominio (traducido a HTTP por http.ts). */
export class MaterialRequestsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MaterialRequestsError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Constantes del dominio (espejo de la UI histórica — no se inventan límites)
// ─────────────────────────────────────────────────────────────────────────────

/** Tamaño de página del listado (MaterialRequestsView.PAGE_SIZE histórico). */
export const MATERIAL_REQUESTS_PAGE_SIZE = 50;
/** Tope de la página (defensa de la puerta; la UI usa 50). */
export const MATERIAL_REQUESTS_PAGE_MAX = 200;
/** Límite de la búsqueda de productos del formulario (histórico: 6). */
export const FORM_PRODUCT_SEARCH_LIMIT = 6;
/** Límite de OTs activas cargadas por el formulario (histórico: 50). */
export const FORM_PRODUCTION_ORDERS_LIMIT = 50;
/** Máximo de líneas por solicitud (defensa de la puerta; la RPC valida el resto). */
export const MATERIAL_REQUEST_ITEMS_MAX = 200;

/** Estados reales del CHECK de la BD. */
export const MATERIAL_REQUEST_STATUSES = ['draft', 'in_review', 'confirmed', 'voided'] as const;
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number];

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas de entrada
// ─────────────────────────────────────────────────────────────────────────────

/** Listado paginado (misma consulta histórica de la vista: embeds + orden). */
export const listMaterialRequestsSchema = z.object({
  storeId: uuidLoose,
  from: z.coerce.number().int().min(0).default(0),
  to: z.coerce.number().int().min(0).default(MATERIAL_REQUESTS_PAGE_SIZE - 1),
})
  .refine(v => v.to >= v.from, { message: 'to debe ser >= from' })
  .refine(v => v.to - v.from + 1 <= MATERIAL_REQUESTS_PAGE_MAX, {
    message: `La página no puede exceder ${MATERIAL_REQUESTS_PAGE_MAX} registros`,
  });

/** Catálogos del formulario: almacenes activos + OTs activas de la tienda. */
export const getFormDataSchema = z.object({
  storeId: uuidLoose,
});

/** Búsqueda de productos del formulario (dato 5 del modelo). */
export const searchFormProductsSchema = z.object({
  storeId: uuidLoose,
  term: z.string().trim().min(1, 'El término de búsqueda es obligatorio').max(120),
});

/** Línea de la solicitud — el cliente SOLO envía id y cantidad (trust boundary). */
export const materialRequestItemInputSchema = z.object({
  productId: uuidLoose,
  quantity: z.coerce.number().positive('La cantidad debe ser mayor que cero').max(1_000_000),
});

/** Cuerpo común de create/update (los datos 1–5 del modelo SC-2-07). */
const formValuesSchema = z.object({
  /** Dato 1 — fecha de emisión (YYYY-MM-DD; la RPC valida rango). */
  fechaEmision: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fechaEmision debe ser YYYY-MM-DD'),
  /** Dato 3 — almacén de la MISMA tienda (la RPC resuelve nombre/código). */
  warehouseId: uuidLoose.nullable().optional().default(null),
  /** Dato 3 (ramal textual) — cuando la tienda no tiene almacenes registrados. */
  almacenNombre: z.string().trim().max(200).nullable().optional().default(null),
  almacenCodigo: z.string().trim().max(80).nullable().optional().default(null),
  /** Dato 2 — código de entidad (opcional; la RPC hace fallback reeup→nit). */
  entidadCodigo: z.string().trim().max(80).nullable().optional().default(null),
  /** Dato 4 — área solicitante (obligatorio) + centro de costo + OP/OT. */
  areaNombre: z.string().trim().min(1, 'El área solicitante es obligatoria (dato 4)').max(200),
  areaCodigo: z.string().trim().max(80).nullable().optional().default(null),
  centroCosto: z.string().trim().max(120).nullable().optional().default(null),
  productionOrderId: uuidLoose.nullable().optional().default(null),
  notes: z.string().trim().max(2000).optional().default(''),
  /** Dato 5 — líneas (id + cantidad; snapshots SIEMPRE servidor). */
  items: z.array(materialRequestItemInputSchema)
    .min(1, 'Añade al menos un producto (dato 5)')
    .max(MATERIAL_REQUEST_ITEMS_MAX),
});

/** Creación en borrador (idempotencia por clave del cliente). */
export const createMaterialRequestSchema = formValuesSchema.extend({
  storeId: uuidLoose,
  /** Clave de idempotencia del formulario (misma semántica que la UI histórica). */
  idempotencyKey: z.string().trim().min(8).max(120).optional().nullable().default(null),
});

/** Edición de borrador (la RPC exige draft con FOR UPDATE). */
export const updateMaterialRequestSchema = formValuesSchema.extend({
  storeId: uuidLoose,
});

/** Transiciones — cuerpo común: tienda declarada (verificada contra el documento). */
const transitionBase = z.object({
  storeId: uuidLoose,
});

export const submitMaterialRequestSchema = transitionBase;
export const confirmMaterialRequestSchema = transitionBase;
export const reopenMaterialRequestSchema = transitionBase.extend({
  reason: z.string().trim().min(1, 'El motivo es obligatorio').max(500),
});
export const voidMaterialRequestSchema = transitionBase.extend({
  reason: z.string().trim().min(1, 'El motivo es obligatorio').max(500),
});

// ─────────────────────────────────────────────────────────────────────────────
// Tipos de entrada/salida
// ─────────────────────────────────────────────────────────────────────────────

export type ListMaterialRequestsInput = z.input<typeof listMaterialRequestsSchema>;
export type GetFormDataInput = z.input<typeof getFormDataSchema>;
export type SearchFormProductsInput = z.input<typeof searchFormProductsSchema>;
export type CreateMaterialRequestInput = z.input<typeof createMaterialRequestSchema>;
export type UpdateMaterialRequestInput = z.input<typeof updateMaterialRequestSchema>;
export type SubmitMaterialRequestInput = z.input<typeof submitMaterialRequestSchema>;
export type ConfirmMaterialRequestInput = z.input<typeof confirmMaterialRequestSchema>;
export type ReopenMaterialRequestInput = z.input<typeof reopenMaterialRequestSchema>;
export type VoidMaterialRequestInput = z.input<typeof voidMaterialRequestSchema>;

/** Fila del listado tal como la devolvía la consulta histórica (embeds intactos). */
export type MaterialRequestRow = Record<string, unknown>;

/** Respuesta jsonb estándar de las RPC del dominio. */
export interface MaterialRequestRpcResult {
  status: string;
  request_id: string;
  request_number: string;
  items_count?: number;
  to?: string;
  authorized_by?: string;
}
