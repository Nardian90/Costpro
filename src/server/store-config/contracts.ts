/**
 * PUERTA DE DATOS POR DOMINIO — Store Config (ADNEGOCIO-GW-F6A-001)
 * ============================================================================
 * Contratos de entrada/salida de la puerta del dominio Configuración
 * (F6a — paquete Config/Usuarios del objetivo F6 «retirar las 39 escrituras
 * directas UI→tabla»). Migra los accesos directos de SettingsView:
 *
 *   - Suscripción (profiles.plan)          → /api/store-config/subscription-plan
 *   - Claves API de IA (ai_api_keys CRUD)   → /api/store-config/ai-keys
 *   - Impuestos por tienda (tax_configurations) → /api/store-config/tax-configurations
 *
 * La UI NO construye consultas Supabase: consume estas operaciones a través
 * de las rutas API oficiales, adaptadores delgados sobre `service.ts`
 * (mismo patrón que los pilotos PILOT-001/002 de Inventario y Recepciones).
 *
 * Decisiones de diseño (convenciones del repo):
 *  - Esquemas Zod derivados de @/validation (sin segunda biblioteca).
 *  - El contexto de tienda lo determina el SERVIDOR: todo storeId del
 *    navegador se verifica contra la sesión (canViewStore / canManageStore /
 *    withStoreAccess) antes de usarse. RLS sigue activa como barrera final.
 *  - La enumeración `plan` espeja el tipo vivo `plan_t` de producción
 *    ({free, pro, enterprise}) — el contrato corrige la divergencia histórica
 *    de la UI (basico/profesional), que jamás coincidió con el enum real.
 *  - La puerta NUNCA devuelve material de clave (api_key_encrypted queda
 *    en el servidor; el listado solo expone metadatos).
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Errores del dominio (contrato estable ERR_*)
// ─────────────────────────────────────────────────────────────────────────────

/** Error de la puerta con código estable y estado HTTP (patrón Inventario). */
export class StoreConfigError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'StoreConfigError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Suscripción (profiles.plan)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Enumeración viva `plan_t` en producción (verificada por sonda read-only
 * 2026-12-18: free · pro · enterprise). La UI histórica usaba
 * basico/profesional y sus escrituras fallaban contra el enum real.
 */
export const PLAN_VALUES = ['free', 'pro', 'enterprise'] as const;
export type PlanValue = (typeof PLAN_VALUES)[number];

/** Cambio del plan PROPIO de la sesión (la puerta no acepta user_id del body). */
export const changeOwnPlanSchema = z.object({
  plan: z.enum(PLAN_VALUES),
}).strict();

export type ChangeOwnPlanInput = z.infer<typeof changeOwnPlanSchema>;

/** Respuesta del estado de suscripción de la sesión. */
export interface SubscriptionPlanInfo {
  plan: PlanValue | null;
  /** Membresías activas (status='active') del usuario — columna viva, no is_active. */
  store_count: number;
  /** Límite por perfil (profiles.max_stores_limit); null si no está definido. */
  max_stores_limit: number | null;
}

export interface ChangeOwnPlanResult {
  plan: PlanValue;
  updated: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Claves API de IA (ai_api_keys)
// ─────────────────────────────────────────────────────────────────────────────

/** Proveedores admitidos por la UI de Darian (PROVIDER_LABELS de SettingsView). */
export const AI_KEY_PROVIDERS = ['glm', 'gemini', 'gpt', 'qwen', 'deepseek', 'kimi'] as const;
export type AiKeyProvider = (typeof AI_KEY_PROVIDERS)[number];

/**
 * Metadatos de una clave — SIN material de clave. `api_key_encrypted`
 * jamás cruza la frontera de la puerta.
 */
export interface AiKeyMetadata {
  id: string;
  provider: string;
  label: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** Alta de clave: el cifrado (vault + pgcrypto) ocurre íntegramente en el servidor. */
export const createAiKeySchema = z.object({
  provider: z.enum(AI_KEY_PROVIDERS),
  label: z.string().trim().min(1).max(80).optional(),
  api_key: z.string().trim().min(8).max(500),
}).strict();

export type CreateAiKeyInput = z.infer<typeof createAiKeySchema>;

/** Actualización de metadatos de UNA clave propia (id + campos a cambiar). */
export const updateAiKeySchema = z.object({
  id: uuidLoose,
  label: z.string().trim().min(1).max(80).optional(),
  is_active: z.boolean().optional(),
})
  .strict()
  .refine((v) => v.label !== undefined || v.is_active !== undefined, {
    message: 'Debe indicar al menos un campo a actualizar (label o is_active)',
  });

export type UpdateAiKeyInput = z.infer<typeof updateAiKeySchema>;

/** Borrado de UNA clave propia. */
export const deleteAiKeySchema = z.object({
  id: uuidLoose,
}).strict();

export type DeleteAiKeyInput = z.infer<typeof deleteAiKeySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Impuestos por tienda (tax_configurations)
// ─────────────────────────────────────────────────────────────────────────────

/** Toggle del impuesto — espejo EXACTO del único write histórico de la UI. */
export const toggleTaxConfigurationSchema = z.object({
  id: uuidLoose,
  storeId: uuidLoose,
  is_active: z.boolean(),
}).strict();

export type ToggleTaxConfigurationInput = z.infer<typeof toggleTaxConfigurationSchema>;

/** Impuesto visible para la UI (columnas históricas de la vista). */
export interface TaxConfigurationView {
  id: string;
  name: string;
  type: string;
  value: number;
  min_exempt: number | null;
  is_active: boolean;
}
