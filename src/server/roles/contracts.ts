/**
 * PUERTA DE DATOS POR DOMINIO — Administración de Roles · contracts.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * Contratos Zod de las operaciones del dominio de administración de roles
 * (tabla `public.roles` — fuente normalizada del rol global vía
 * `profiles.role_id` → trigger `trg_sync_profile_role`).
 *
 * Modelo preservado (NO se redefine en PILOT-008 — ver
 * docs/audits/ITERATION_9_AUTH_MODEL_AUDIT.md):
 *  · `roles.name` alimenta `role_name_to_enum()` → `profiles.role` (enum).
 *  · `roles.permissions` (JSONB {views[], all}) es INFORMATIVO de la vista
 *    de administración; la autorización real de navegación vive en
 *    navigation-definition + la seguridad real en RLS/RPC.
 *  · `roles.is_default` es el fallback del trigger de auto-registro
 *    `on_auth_user_created`.
 *  · La auditoría de CADA cambio la hace el trigger DB `tr_audit_role_changes`
 *    (→ user_audit_log con auth.uid()) — la puerta NO la duplica.
 *
 * La UI NO construye consultas Supabase: consume `/api/roles` y
 * `/api/roles/[id]`. El navegador jamás decide la identidad del actor ni
 * privilegios: el servidor deriva el actor de la sesión (JWT) y RLS
 * («Roles manage» = is_admin()) es la segunda barrera idéntica.
 */
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

/** Error estable del dominio (traducido a HTTP por http.ts). */
export class RolesError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RolesError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Constantes del dominio (espejo del contrato histórico de la UI — no se
// inventan límites nuevos: RoleForm.tsx)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Vistas permitidas en `permissions.views` — espejo EXACTO del
 * AVAILABLE_VIEWS de RoleForm.tsx. El servidor valida que el navegador no
 * inyecte vistas arbitrarias en el JSONB.
 */
export const ROLE_AVAILABLE_VIEWS = [
  'Dashboard',
  'Inventory',
  'POS',
  'Reports',
  'Users',
  'Costs',
  'Settings',
] as const;

export type RoleView = (typeof ROLE_AVAILABLE_VIEWS)[number];

/** Límites del nombre (RoleForm: min 2; defensa server: max 80). */
export const ROLE_NAME_MIN = 2;
export const ROLE_NAME_MAX = 80;
/** Tope defensivo de vistas por rol (el set real son 7). */
export const ROLE_VIEWS_MAX = ROLE_AVAILABLE_VIEWS.length;

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas de entrada
// ─────────────────────────────────────────────────────────────────────────────

/** Permisos del rol — contrato estricto del JSONB histórico. */
export const rolePermissionsSchema = z.object({
  views: z.array(z.enum(ROLE_AVAILABLE_VIEWS)).max(ROLE_VIEWS_MAX),
  all: z.boolean(),
});

/** Creación de rol (mismos campos que enviaba RoleForm). */
export const createRoleSchema = z.object({
  name: z.string().trim().min(ROLE_NAME_MIN, 'El nombre debe tener al menos 2 caracteres').max(ROLE_NAME_MAX),
  permissions: rolePermissionsSchema,
  is_default: z.boolean(),
}).strict();

/**
 * Actualización de rol — al menos un campo editable; `id` viene del path.
 * El navegador NO puede tocar `created_at`/`updated_at` (los actualiza el
 * trigger DB) ni inyectar campos desconocidos (.strict()).
 */
export const updateRoleSchema = z.object({
  name: z.string().trim().min(ROLE_NAME_MIN, 'El nombre debe tener al menos 2 caracteres').max(ROLE_NAME_MAX).optional(),
  permissions: rolePermissionsSchema.optional(),
  is_default: z.boolean().optional(),
}).strict().refine(v => v.name !== undefined || v.permissions !== undefined || v.is_default !== undefined, {
  message: 'Debe proporcionar al menos un campo a actualizar (name, permissions, is_default)',
});

/** Identificador del recurso (path param). */
export const roleIdParamSchema = z.object({ id: uuidLoose });

// ─────────────────────────────────────────────────────────────────────────────
// Tipos de entrada/salida
// ─────────────────────────────────────────────────────────────────────────────

export type CreateRoleInput = z.input<typeof createRoleSchema>;
export type UpdateRoleInput = z.input<typeof updateRoleSchema>;

/** Fila de `roles` tal como la consumía la UI histórica (select *). */
export interface RoleRow {
  id: string;
  name: string;
  permissions: {
    views: string[];
    all: boolean;
  };
  is_default: boolean;
  created_at?: string;
  updated_at?: string;
}

/** Resultado de eliminación (contrato explícito — sin ambigüedad). */
export interface DeleteRoleResult {
  success: true;
  deletedId: string;
}
