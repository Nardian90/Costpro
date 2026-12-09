/**
 * PUERTA DE DATOS POR DOMINIO — Plantillas de Fichas de Costo (PILOT-010
 * Línea B, ADNEGOCIO-ARCH-INVENTORY-PILOT-010) · contracts.ts
 * ============================================================================
 * Contratos de entrada de la puerta `/api/cost-sheet-templates**`.
 *
 * La UI NO construye consultas Supabase para ESCRIBIR plantillas: consume
 * estas operaciones a través de las rutas oficiales, que son adaptadores
 * delgados sobre service.ts (misma doctrina que Recepciones PILOT-001/010).
 *
 * Reglas de la misión:
 *  - Zod `.strict()`: campos ajenos (p. ej. identidad forjada) → 400.
 *  - La identidad (created_by) NUNCA viene del body: la fija el servidor
 *    desde la sesión.
 *  - `data` es la estructura CostSheetData (JSON arbitrario del editor):
 *    se valida como registro no-vacío y el tamaño lo acota el rate limit.
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

const templateName = z.string().trim().min(1, 'El nombre es obligatorio').max(200);
const templateDescription = z.string().trim().max(1000).nullable().optional();
const templateCategory = z.string().trim().min(1).max(120);
const templateData = z.record(z.string(), z.any()).refine(
  (v) => Object.keys(v ?? {}).length > 0,
  { message: 'La plantilla requiere datos (data)' },
);

/** POST /api/cost-sheet-templates — alta privada (propietario) o pública (admin). */
export const createTemplateSchema = z
  .object({
    /** Espejo de las dos operaciones del servicio histórico: createPrivateTemplate
     *  (cualquier autenticado; RLS fuerza privada propia) y createPublicTemplate
     *  (gate isAdminLevel en la puerta + RLS admin). */
    intent: z.enum(['private', 'public']),
    name: templateName,
    description: templateDescription,
    category: templateCategory.optional(),
    data: templateData,
    /** Solo tiene efecto con intent='public' (ámbito de tienda de la pública). */
    storeId: uuidLoose.nullable().optional(),
  })
  .strict();

/** PATCH /api/cost-sheet-templates/[id] — edición (privada propia / pública admin).
 *  NUNCA acepta type/created_by/store_id: esas columnas están protegidas por
 *  el WITH CHECK de la RLS de propietario y solo mutan por las acciones
 *  explícitas (publish/unpublish/store). */
export const updateTemplateSchema = z
  .object({
    name: templateName.optional(),
    description: templateDescription,
    category: templateCategory.optional(),
    data: templateData.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'El parche exige al menos un campo (name, description, category, data)',
  });

/** POST /api/cost-sheet-templates/[id]/publish — private→public (admin). */
export const publishTemplateSchema = z
  .object({
    /** Ámbito de tienda de la plantilla publicada (null = global). */
    storeId: uuidLoose.nullable().optional(),
  })
  .strict();

/** POST /api/cost-sheet-templates/[id]/unpublish — public→private (admin). */
export const unpublishTemplateSchema = z.object({}).strict();

/** PATCH /api/cost-sheet-templates/[id]/store — cambio de ámbito de tienda (admin). */
export const changeTemplateStoreSchema = z
  .object({
    storeId: uuidLoose.nullable(),
  })
  .strict();

/** POST /api/cost-sheet-templates/[id]/duplicate — copia desde la fuente leída
 *  server-side (RLS decide la visibilidad de la fuente; la copia hereda la
 *  política INSERT vigente: no-admin → privada propia). */
export const duplicateTemplateSchema = z.object({}).strict();

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;
export type PublishTemplateInput = z.infer<typeof publishTemplateSchema>;
export type ChangeTemplateStoreInput = z.infer<typeof changeTemplateStoreSchema>;

/**
 * Error de negocio del dominio. Las rutas lo traducen a HTTP con `code`
 * estable; el servicio del navegador (cost-sheet-template-service) los mapea
 * a TemplateServiceError con los mismos kinds que la UI ya consume.
 */
export class CostSheetTemplatesError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'CostSheetTemplatesError';
    this.status = status;
    this.code = code;
  }
}
