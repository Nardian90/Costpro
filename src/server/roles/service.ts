/**
 * PUERTA DE DATOS POR DOMINIO — Administración de Roles · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-008)
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para el dominio de
 * administración de roles.
 *
 * Reglas innegociables (misión §2/§3):
 *  · AUTORIZACIÓN SERVER-SIDE con la MISMA política efectiva histórica: la
 *    policy RLS «Roles manage» (cmd ALL, authenticated) exige `is_admin()`
 *    = profiles.role IN ('admin','superadmin') — rol GLOBAL, no membership.
 *    La puerta aplica `isAdminLevel(session.user.role)` (espejo EXACTO de
 *    public.is_admin(), ver src/lib/roles.ts) ANTES de tocar la tabla.
 *    NO se usa withRole('admin') porque su hasRole() acepta también
 *    membership admin de tienda — eso AMPLIARÍA la población autorizada.
 *  · RLS como SEGUNDA barrera idéntica: toda escritura corre con el cliente
 *    de la SESIÓN del usuario (getSupabaseForSession — JWT), NUNCA con
 *    service_role. Si la puerta y RLS divergen algún día, RLS sigue
 *    mandando (la operación falla cerrada).
 *  · AUDITORÍA por trigger DB: `tr_audit_role_changes` (SECURITY DEFINER)
 *    registra CREATE_ROLE / UPDATE_ROLE_DEFINITION / DELETE_ROLE en
 *    user_audit_log con el actor REAL auth.uid() — la puerta no la duplica
 *    ni la reinventa.
 *  · GUARD DE ELIMINACIÓN SERVER-SIDE: un rol con perfiles asignados
 *    (profiles.role_id) NO se elimina. La comprobación de uso maneja
 *    EXPRESAMENTE: error de consulta (fallo controlado, nunca procede),
 *    rol inexistente (404), rol en uso (409), FK de concurrencia (409) y
 *    eliminación correcta (success explícito). Un count=null jamás se
 *    interpreta como «sin usuarios» (FIX-BUG-LOG-015 preservado y
 *    trasladado al servidor).
 *  · El actor y los privilegios SIEMPRE del servidor: el navegador no envía
 *    user_id, identidad, tenant ni campos internos (contracts .strict()).
 *
 * QUÉ NO ES
 *  - No redefine el modelo de roles (ITERATION_9: rol global vs membership).
 *  - No sincroniza `profiles.role` manualmente: el trigger
 *    trg_sync_profile_role sigue siendo el mecanismo (renombrar un rol
 *    afecta futuras derivaciones — riesgo documentado en el diagnóstico).
 *  - No toca `user_store_memberships` ni la política de anulación B-8.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { isAdminLevel } from '@/lib/roles';
import {
  RolesError,
  createRoleSchema,
  updateRoleSchema,
  type CreateRoleInput,
  type UpdateRoleInput,
  type RoleRow,
  type DeleteRoleResult,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto de ejecución
// ─────────────────────────────────────────────────────────────────────────────

export interface RolesCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function rolesCtx(session: AuthenticatedSession): RolesCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización — espejo EXACTO de la policy RLS «Roles manage» (is_admin())
// ─────────────────────────────────────────────────────────────────────────────

function assertCanManageRoles(ctx: RolesCtx): void {
  if (isAdminLevel(ctx.session.user.role)) return;
  throw new RolesError(
    403,
    'ERR_UNAUTHORIZED',
    'Solo un administrador global (admin/superadmin) puede administrar roles',
  );
}

/** Traduce errores PostgREST a RolesError con código estable. */
function postgrestError(error: { message?: string; code?: string; details?: string | null }, fallback: string): RolesError {
  const code = error.code || '';
  // 23505 unique_violation (roles.name UNIQUE)
  if (code === '23505') {
    return new RolesError(409, 'ERR_ROLE_NAME_EXISTS', 'Ya existe un rol con ese nombre');
  }
  // 23503 foreign_key_violation (profiles.role_id → roles.id): asignación
  // concurrente entre el count y el DELETE — mismo contrato que «en uso».
  if (code === '23503') {
    return new RolesError(409, 'ERR_ROLE_IN_USE', 'No se puede eliminar un rol que está siendo utilizado por usuarios.');
  }
  // 42501 RLS violation — la puerta y RLS divergieron o el rol cambió a mitad
  // de sesión: falla cerrada con 403.
  if (code === '42501') {
    return new RolesError(403, 'ERR_UNAUTHORIZED', 'No autorizado para administrar roles');
  }
  return new RolesError(500, 'ERR_QUERY', error.message || fallback);
}

// ─────────────────────────────────────────────────────────────────────────────
// Operaciones
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Listado completo de roles (misma consulta histórica del hook:
 * select * order by name). La policy «Roles select» (true para
 * authenticated) permite la lectura a cualquier usuario con sesión —
 * comportamiento existente preservado (RolesManagementView y demás
 * consumidores solo la consumen con permisos admin, pero la lectura
 * histórica era igualmente accesible).
 */
export async function listRoles(ctx: RolesCtx): Promise<RoleRow[]> {
  const { data, error } = await ctx.db.from('roles').select('*').order('name');
  if (error) throw postgrestError(error, 'No se pudo consultar la lista de roles');
  return (data || []) as RoleRow[];
}

/**
 * Creación de rol. El insert corre con el JWT del usuario → RLS «Roles
 * manage» (is_admin()) + trigger de auditoría con auth.uid().
 */
export async function createRole(ctx: RolesCtx, input: CreateRoleInput): Promise<RoleRow> {
  assertCanManageRoles(ctx);
  const parsed = createRoleSchema.parse(input);

  const { data, error } = await ctx.db
    .from('roles')
    .insert({
      name: parsed.name,
      permissions: parsed.permissions,
      is_default: parsed.is_default,
    })
    .select()
    .single();

  if (error) throw postgrestError(error, 'No se pudo crear el rol');
  return data as RoleRow;
}

/**
 * Actualización de rol (PATCH parcial). Solo campos del contrato; el
 * trigger DB actualiza updated_at y audita UPDATE_ROLE_DEFINITION.
 * Un id inexistente (o no visible) produce 404 — jamás un «éxito» vacío.
 */
export async function updateRole(ctx: RolesCtx, id: string, input: UpdateRoleInput): Promise<RoleRow> {
  assertCanManageRoles(ctx);
  const parsed = updateRoleSchema.parse(input);

  const { data, error } = await ctx.db
    .from('roles')
    .update(parsed)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    // PGRST116: la fila no existe (o RLS la oculta) → 404 estable.
    if ((error as { code?: string }).code === 'PGRST116') {
      throw new RolesError(404, 'ERR_ROLE_NOT_FOUND', 'El rol no existe');
    }
    throw postgrestError(error, 'No se pudo actualizar el rol');
  }
  return data as RoleRow;
}

/**
 * Eliminación de rol con el guard de uso TRASLADADO AL SERVIDOR
 * (FIX-BUG-LOG-015 preservado). Secuencia fail-closed:
 *   1. SELECT del rol → 404 si no existe (contrato explícito).
 *   2. COUNT de profiles.role_id → error de consulta = FALLO CONTROLADO
 *      (500, jamás se procede); count > 0 = 409 ERR_ROLE_IN_USE.
 *   3. DELETE → la FK (23503) cubre la carrera entre 2 y 3 (asignación
 *      concurrente) con el MISMO contrato 409.
 *   4. Éxito → resultado explícito { success, deletedId } — el cliente no
 *      puede interpretar un vacío como eliminación.
 */
export async function deleteRole(ctx: RolesCtx, id: string): Promise<DeleteRoleResult> {
  assertCanManageRoles(ctx);

  // 1. Existencia (con RLS: un rol no visible es inexistente para el actor).
  const { data: existing, error: selectError } = await ctx.db
    .from('roles')
    .select('id, name')
    .eq('id', id)
    .maybeSingle();
  if (selectError) throw postgrestError(selectError, 'No se pudo consultar el rol');
  if (!existing) {
    throw new RolesError(404, 'ERR_ROLE_NOT_FOUND', 'El rol no existe');
  }

  // 2. Guard de uso — el error de consulta NUNCA se ignora (fail-closed).
  const { count, error: countError } = await ctx.db
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role_id', id);
  if (countError) {
    throw new RolesError(
      500,
      'ERR_USAGE_CHECK_FAILED',
      'Error al verificar si el rol está en uso. Inténtalo de nuevo.',
    );
  }
  if (count !== null && count > 0) {
    throw new RolesError(
      409,
      'ERR_ROLE_IN_USE',
      'No se puede eliminar un rol que está siendo utilizado por usuarios.',
    );
  }

  // 3. Eliminación (la FK cubre la condición de concurrencia).
  const { error: deleteError } = await ctx.db.from('roles').delete().eq('id', id);
  if (deleteError) throw postgrestError(deleteError, 'No se pudo eliminar el rol');

  return { success: true, deletedId: id };
}
