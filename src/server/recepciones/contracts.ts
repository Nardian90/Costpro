/**
 * PUERTA DE DATOS POR DOMINIO — Recepciones (ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001)
 * ============================================================================
 * Contratos de entrada/salida de la puerta del dominio Recepciones.
 *
 * La UI NO construye consultas Supabase: consume estas operaciones a través
 * de las rutas API oficiales (`/api/inventory/receptions/**`), que son
 * adaptadores delgados sobre `service.ts`.
 *
 * Decisiones de diseño (misión §3.1, adaptadas a las convenciones reales):
 *  - Nombres en inglés camelCase (convención del repo: hooks useReceptions,
 *    RPC register_reception, rutas /api/inventory/receptions).
 *  - Esquemas Zod reutilizados de @/validation (objetivo 4: estandarizar
 *    validaciones — sin segunda biblioteca paralela).
 *  - El contexto de tienda lo determina el SERVIDOR (objetivo 2): todo
 *    storeId que llega del navegador se verifica contra la sesión
 *    (withStoreAccess / assertStoreAccess) antes de usarse. RLS sigue
 *    activa como barrera final en PostgreSQL (objetivo 6).
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas de entrada (validación estandarizada — se reutilizan en rutas y servicio)
// ─────────────────────────────────────────────────────────────────────────────

export const listReceiptsSchema = z.object({
  storeId: uuidLoose,
});

export const getReceiptSchema = z.object({
  receiptId: uuidLoose,
});

export const listReceiptProductLinesSchema = z.object({
  storeId: uuidLoose,
});

export const searchReceptionProductsSchema = z.object({
  storeId: uuidLoose,
  searchTerm: z.string().trim().min(2, 'El término de búsqueda requiere al menos 2 caracteres'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(8),
});

export const getReceiptDocumentDataSchema = z.object({
  receiptId: uuidLoose,
  /** Tienda activa declarada por la UI; el servidor valida el acceso a la
   *  tienda del documento — este valor solo es un hint de presentación. */
  storeId: uuidLoose.optional().nullable(),
});

/**
 * Línea de borrador — espeja `PendingReceptionItem` del flujo histórico de
 * `useSavePendingReception` (mismos campos, misma semántica).
 */
export const pendingReceptionItemSchema = z.object({
  product_id: z.string().nullable().optional(),
  sku: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  quantity: z.number().positive(),
  unit_cost: z.number().nonnegative(),
  unit_of_measure: z.string().nullable().optional(),
  sale_price: z.number().nullable().optional(),
  variant_id: z.string().nullable().optional(),
  is_new: z.boolean().optional(),
  update_price: z.boolean().optional(),
  moneda_recepcion: z.string().optional(),
  tasa_cambio_recepcion: z.number().optional(),
  price_currency: z.string().optional(),
});

export const createReceiptDraftSchema = z.object({
  storeId: uuidLoose,
  supplier: z.string().default(''),
  invoiceNumber: z.string().default(''),
  receptionDate: z.string().min(1, 'La fecha de recepción es obligatoria'),
  items: z.array(pendingReceptionItemSchema).min(1, 'La recepción requiere al menos una línea'),
  notes: z.string().optional(),
});

export const confirmReceiptSchema = z.object({
  receiptId: uuidLoose,
  storeId: uuidLoose,
});

export const voidReceiptSchema = z.object({
  receiptId: uuidLoose,
  storeId: uuidLoose,
  reason: z.string().optional(),
  /** Política forward-only locking: fecha efectiva (ISO). Default = NOW(). */
  operationDate: z.string().optional(),
});

export const deleteReceiptDraftSchema = z.object({
  receiptId: uuidLoose,
});

export const updateReceiptDraftSchema = z.object({
  supplier: z.string().nullable().optional(),
  referenceDoc: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  itemUpdates: z.unknown().optional(),
  newItems: z.array(z.unknown()).optional(),
}).passthrough();

export const updateReceiptItemTasaSchema = z.object({
  moneda_recepcion: z.string().optional(),
  tasa_cambio_recepcion: z.number().positive().optional(),
  motivo: z.string().optional(),
}).passthrough();

export const backfillTasasSchema = z.object({
  store_id: uuidLoose,
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  moneda: z.enum(['USD', 'EUR', 'MLC']),
  // F-21: la tasa debe ser > 1.5 para monedas no-CUP — el backfill no puede
  // generar líneas inválidas (misma regla que la ruta histórica).
  tasa: z
    .number()
    .positive()
    .refine((v) => v > 1.5, {
      message: 'tasa debe ser mayor a 1.5 CUP por unidad para moneda no-CUP (F-21)',
    }),
  motivo: z.string().optional(),
});

/**
 * PILOT-010 — Resolución de filas del importador de recepciones por la
 * puerta (`resolve_reception_import_rows` server-side). Espeja el payload
 * que el navegador enviaba directo a la RPC: filas del importador Excel /
 * activación manual de productos solo-maestro, con confirmaciones
 * explícitas de reactivación global (SKUs).
 */
export const resolveImportRowsSchema = z
  .object({
    storeId: uuidLoose,
    rows: z
      .array(
        z
          .object({
            sku: z.string().trim().max(120).nullable().optional(),
            name: z.string().trim().min(1, 'La fila exige nombre').max(300),
            barcode: z.string().trim().max(120).nullable().optional(),
            quantity: z.number().positive(),
            unit_cost: z.number().nonnegative().optional(),
            unit_of_measure: z.string().trim().max(50).nullable().optional(),
            sale_price: z.number().nonnegative().nullable().optional(),
            price_currency: z.string().trim().max(10).nullable().optional(),
          })
          .strict(),
      )
      .min(1, 'Se requiere al menos una fila')
      .max(2000, 'Máximo 2000 filas por lote'),
    confirmReactivation: z.array(z.string().trim().min(1).max(120)).max(2000).default([]),
  })
  .strict();

// ─────────────────────────────────────────────────────────────────────────────
// Tipos inferidos
// ─────────────────────────────────────────────────────────────────────────────

export type ListReceiptsInput = z.infer<typeof listReceiptsSchema>;
export type GetReceiptInput = z.infer<typeof getReceiptSchema>;
export type ListReceiptProductLinesInput = z.infer<typeof listReceiptProductLinesSchema>;
export type SearchReceptionProductsInput = z.infer<typeof searchReceptionProductsSchema>;
export type GetReceiptDocumentDataInput = z.infer<typeof getReceiptDocumentDataSchema>;
export type CreateReceiptDraftInput = z.infer<typeof createReceiptDraftSchema>;
export type ConfirmReceiptInput = z.infer<typeof confirmReceiptSchema>;
export type VoidReceiptInput = z.infer<typeof voidReceiptSchema>;
export type DeleteReceiptDraftInput = z.infer<typeof deleteReceiptDraftSchema>;
export type UpdateReceiptDraftInput = z.infer<typeof updateReceiptDraftSchema>;
export type UpdateReceiptItemTasaInput = z.infer<typeof updateReceiptItemTasaSchema>;
export type BackfillTasasInput = z.infer<typeof backfillTasasSchema>;
export type ResolveImportRowsInput = z.infer<typeof resolveImportRowsSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Error de dominio — contrato único de fallo para toda la puerta
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error de negocio del dominio Recepciones. Las rutas API lo traducen a
 * respuestas HTTP con su `code` estable (ERR_*) — la UI presenta errores ya
 * traducidos, sin conocer PostgREST (misión §3.2 «manejo de errores»).
 */
export class RecepcionesError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'RecepcionesError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
