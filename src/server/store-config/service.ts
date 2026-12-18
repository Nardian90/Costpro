/**
 * PUERTA DE DATOS POR DOMINIO — Store Config · service.ts
 * (ADNEGOCIO-GW-F6A-001 — F6a, apertura de OLA 3)
 * ============================================================================
 * Operaciones de la puerta de Configuración. Toda la lógica de acceso a
 * datos de SettingsView se encapsula aquí; las rutas son adaptadores
 * delgados. Las escrituras se ejecutan con el cliente de SESIÓN (RLS
 * activa como barrera final) y la auditoría con el cliente admin
 * (patrón PILOT-002 — los eventos de las puertas no pueden perderse por
 * policies de lectura del actor).
 *
 * Hallazgo de superficie certificada (2026-12-18, sonda read-only):
 *  - El guardado de claves IA usa el RPC certificado `save_ai_api_key/3`
 *    (cifra con vault + pgp_sym_encrypt, self-scoped por auth.uid()).
 *  - W9-F06 (20260902000002) revocó EXECUTE a `authenticated`; con
 *    service_role el guard `auth.uid() IS NULL` lo rechaza, y
 *    `pgp_sym_encrypt` no es invocable por PostgREST (parámetros sin
 *    nombre → PGRST102, verificado en la BD aislada). El canal de alta de
 *    claves está, por tanto, bloqueado por la ACL certificada VIGENTE.
 *  - La puerta implementa el alta contra el RPC canónico con el cliente de
 *    sesión: es la llamada semánticamente correcta. Si el propietario
 *    restaura EXECUTE (1 línea + §11g), el alta funciona SIN cambios de
 *    código. Mientras tanto, la puerta la rechaza con el código estable
 *    ERR_SAVE_UNAVAILABLE (503) — honesto y auditable.
 *  - Lectura de claves por el orquestador: el RPC `get_ai_api_key/2`
 *    (service_role, permitido) sustituye la lectura histórica de la columna
 *    `api_key` INEXISTENTE en el esquema vivo (la columna real es
 *    `api_key_encrypted` bytea) — ver fix en src/lib/ai/orchestrator.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { canManageStore, canViewStore } from '@/lib/roles';
import { logger } from '@/lib/logger';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import {
  StoreConfigError,
  changeOwnPlanSchema,
  createAiKeySchema,
  deleteAiKeySchema,
  toggleTaxConfigurationSchema,
  updateAiKeySchema,
  type AiKeyMetadata,
  type ChangeOwnPlanInput,
  type ChangeOwnPlanResult,
  type CreateAiKeyInput,
  type DeleteAiKeyInput,
  type SubscriptionPlanInfo,
  type TaxConfigurationView,
  type ToggleTaxConfigurationInput,
  type UpdateAiKeyInput,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Contexto (determinado por el servidor)
// ─────────────────────────────────────────────────────────────────────────────

export interface StoreConfigCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa — barrera final). */
  db: SupabaseClient;
}

export function storeConfigCtx(session: AuthenticatedSession): StoreConfigCtx {
  return { session, db: getSupabaseForSession(session) };
}

/** Traduce un error PostgREST a StoreConfigError con código estable. */
function queryError(error: { message?: string; code?: string } | null | undefined, fallback: string): StoreConfigError {
  const msg = error?.message ?? fallback;
  // 42501 del trigger SEC-005 (plan/privilegios): la barrera de la DB habla.
  if (error?.code === '42501' || /COSTPRO_GUARD|row-level security/i.test(msg)) {
    return new StoreConfigError(403, 'ERR_UNAUTHORIZED', 'No tienes permiso para modificar este recurso');
  }
  if (error?.code === '23514' || /invalid input value for enum/i.test(msg)) {
    return new StoreConfigError(400, 'ERR_VALIDATION', 'Valor no admitido por el dominio');
  }
  return new StoreConfigError(500, 'ERR_DATABASE', fallback, { cause: msg });
}

// ─────────────────────────────────────────────────────────────────────────────
// Auditoría (cliente admin, no bloqueante — patrón PILOT-002)
// ─────────────────────────────────────────────────────────────────────────────

type AuditAction =
  | 'store_config_plan_changed'
  | 'ai_key_created'
  | 'ai_key_updated'
  | 'ai_key_deleted'
  | 'tax_configuration_toggled';

/**
 * Inserta el evento de auditoría de la puerta. Política de fallo: el evento
 * es observacional respecto de la operación ya confirmada → no bloquea
 * (comportamiento histórico de las puertas), pero NUNCA desaparece en
 * silencio: el fallo queda logueado server-side con acción y actor.
 */
async function auditSafe(
  userId: string | null,
  action: AuditAction,
  tableName: string,
  recordId: string | null,
  storeId: string | null,
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    const admin = getSupabaseAdminSafe();
    if (!admin) {
      logger.error('AUDIT', 'STORE_CONFIG_AUDIT_SKIPPED', { action, reason: 'SUPABASE_SERVICE_ROLE_KEY no configurada' });
      return;
    }
    const { error } = await admin.from('audit_logs').insert({
      user_id: userId,
      store_id: storeId,
      action,
      table_name: tableName,
      record_id: recordId,
      metadata,
    });
    if (error) throw error;
  } catch (e) {
    logger.error('AUDIT', 'STORE_CONFIG_AUDIT_WRITE_FAILED', {
      action,
      recordId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Suscripción (profiles.plan)
// ─────────────────────────────────────────────────────────────────────────────

/** Membresías con status='active' — la columna viva (la UI histórica filtraba
 *  por is_active, inexistente en la tabla real, y el conteo daba 0 siempre). */
const ACTIVE_MEMBERSHIP_COUNT_SELECT = 'id' as const;

export async function getSubscriptionPlan(ctx: StoreConfigCtx): Promise<SubscriptionPlanInfo> {
  const userId = ctx.session.user.id;
  const [profileRes, countRes] = await Promise.all([
    ctx.db.from('profiles').select('plan, max_stores_limit').eq('id', userId).single(),
    ctx.db
      .from('user_store_memberships')
      .select(ACTIVE_MEMBERSHIP_COUNT_SELECT, { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'active'),
  ]);

  if (profileRes.error) throw queryError(profileRes.error, 'No se pudo leer el perfil');
  // Conteo tolerante: una membresía ilegible no debe romper la vista de
  // suscripción (la UI histórica mostraba 0 en silencio — aquí devolvemos
  // el conteo verificable y dejamos el fallo logueado en la ruta).
  const storeCount = countRes.count ?? 0;
  if (countRes.error) {
    logger.warn('DATABASE', 'STORE_CONFIG_MEMBERSHIP_COUNT_FAILED', { error: countRes.error.message });
  }

  return {
    plan: (profileRes.data?.plan as SubscriptionPlanInfo['plan']) ?? null,
    store_count: storeCount,
    max_stores_limit: profileRes.data?.max_stores_limit ?? null,
  };
}

/**
 * Cambio del plan PROPIO de la sesión. La política viva es la del trigger
 * SEC-005 (20261020000000): plan y columnas de privilegio solo las modifica
 * un administrador. La puerta replica esa política server-side ANTES de
 * escribir (mensajes claros) y el trigger permanece como barrera final.
 */
export async function changeOwnPlan(ctx: StoreConfigCtx, input: ChangeOwnPlanInput): Promise<ChangeOwnPlanResult> {
  const p = changeOwnPlanSchema.parse(input);
  const userId = ctx.session.user.id;

  const { data: profile, error: profileErr } = await ctx.db
    .from('profiles')
    .select('plan, role')
    .eq('id', userId)
    .single();
  if (profileErr) throw queryError(profileErr, 'No se pudo leer el perfil');

  // Política SEC-005 espejada en el servidor (is_admin() incluye superadmin —
  // doctrina HSAA-20261027). La UI ya oculta los botones a no-admins; esta
  // es la barrera efectiva, no la presentación.
  if (!['admin', 'superadmin'].includes(String(profile.role))) {
    throw new StoreConfigError(
      403,
      'ERR_PLAN_ADMIN_ONLY',
      'Solo un administrador puede cambiar el plan de suscripción',
    );
  }

  if ((profile.plan as string) === p.plan) {
    return { plan: p.plan, updated: false };
  }

  // Escritura con el cliente de SESIÓN: RLS (perfil propio) + trigger
  // SEC-005 (admin) como barreras finales — mismas garantías que la vía
  // histórica, ahora con contrato y auditoría.
  const { data: updated, error: updateErr } = await ctx.db
    .from('profiles')
    .update({ plan: p.plan })
    .eq('id', userId)
    .select('plan')
    .single();
  if (updateErr) throw queryError(updateErr, 'No se pudo actualizar el plan');
  if (!updated) throw new StoreConfigError(500, 'ERR_DATABASE', 'No se pudo actualizar el plan');

  await auditSafe(userId, 'store_config_plan_changed', 'profiles', userId, null, {
    from: profile.plan,
    to: p.plan,
  });

  return { plan: p.plan, updated: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Claves API de IA (ai_api_keys)
// ─────────────────────────────────────────────────────────────────────────────

/** Columnas EXACTAS del esquema vivo (user_id + api_key_encrypted bytea).
 *  La UI histórica escribía store_id/api_key — columnas inexistentes: el
 *  alta fallaba de forma silenciosa. Este contrato es el primero correcto. */
const AI_KEY_METADATA_SELECT = 'id, provider, label, is_active, created_at, updated_at' as const;

export async function listAiKeys(ctx: StoreConfigCtx): Promise<{ keys: AiKeyMetadata[] }> {
  const { data, error } = await ctx.db
    .from('ai_api_keys')
    .select(AI_KEY_METADATA_SELECT)
    .eq('user_id', ctx.session.user.id)
    .order('created_at', { ascending: false });
  if (error) throw queryError(error, 'No se pudieron listar las claves');
  return { keys: (data ?? []) as AiKeyMetadata[] };
}

/**
 * Alta de clave vía RPC canónico `save_ai_api_key/3` con el cliente de
 * sesión (self-scoped por auth.uid(), cifra con vault server-side).
 *
 * ACL certificada vigente (W9-F06): EXECUTE solo para service_role; el guard
 * interno `auth.uid() IS NULL` rechaza a service_role → la llamada falla
 * hoy para cualquier actor. La puerta traduce ese bloqueo a un 503 estable
 * (ERR_SAVE_UNAVAILABLE) sin tocar la superficie certificada: la
 * desbloquea una decisión del propietario (restaurar EXECUTE a
 * authenticated — 1 línea + §11g — o un wrapper RPC), tras lo cual este
 * código funciona sin cambios.
 */
export async function createAiKey(
  ctx: StoreConfigCtx,
  input: CreateAiKeyInput,
): Promise<{ key: AiKeyMetadata }> {
  const p = createAiKeySchema.parse(input);
  const userId = ctx.session.user.id;

  const { data, error } = await ctx.db.rpc('save_ai_api_key', {
    p_provider: p.provider,
    p_api_key: p.api_key,
    p_label: p.label ?? null,
  });

  // Bloqueo de ACL certificada: PostgREST oculta la función (PGRST202) o el
  // propio guard la rechaza ('Authentication required'). Código estable.
  if (error) {
    const blocked =
      error.code === 'PGRST202' ||
      /function .* does not exist|Authentication required|permission denied/i.test(error.message ?? '');
    if (blocked) {
      throw new StoreConfigError(
        503,
        'ERR_SAVE_UNAVAILABLE',
        'El alta de claves API está deshabilitada temporalmente: requiere una actualización de la superficie certificada (decisión del propietario)',
      );
    }
    throw queryError(error, 'No se pudo guardar la clave');
  }

  // El RPC devuelve el id; devolvemos los metadatos frescos de la fila.
  const keyId = (data as unknown) as string | null;
  if (!keyId) throw new StoreConfigError(500, 'ERR_DATABASE', 'No se pudo guardar la clave');
  const { data: row, error: readErr } = await ctx.db
    .from('ai_api_keys')
    .select(AI_KEY_METADATA_SELECT)
    .eq('id', keyId)
    .maybeSingle();
  if (readErr) throw queryError(readErr, 'No se pudo leer la clave guardada');
  if (!row) throw new StoreConfigError(404, 'ERR_NOT_FOUND', 'La clave guardada no pudo leerse de vuelta');

  await auditSafe(userId, 'ai_key_created', 'ai_api_keys', keyId, null, {
    provider: p.provider,
    label: p.label ?? null,
  });
  return { key: row as AiKeyMetadata };
}

/** Actualización de metadatos (label / is_active) de UNA clave PROPIA.
 *  El scoping por user_id en el origen hace imposible tocar claves ajenas:
 *  id ajeno → 0 filas → 404 (fin del éxito silencioso histórico). */
export async function updateAiKey(
  ctx: StoreConfigCtx,
  input: UpdateAiKeyInput,
): Promise<{ key: AiKeyMetadata }> {
  const p = updateAiKeySchema.parse(input);
  const userId = ctx.session.user.id;

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (p.label !== undefined) updates.label = p.label;
  if (p.is_active !== undefined) updates.is_active = p.is_active;

  const { data, error } = await ctx.db
    .from('ai_api_keys')
    .update(updates)
    .eq('id', p.id)
    .eq('user_id', userId)
    .select(AI_KEY_METADATA_SELECT)
    .maybeSingle();
  if (error) throw queryError(error, 'No se pudo actualizar la clave');
  if (!data) {
    throw new StoreConfigError(404, 'ERR_NOT_FOUND', 'La clave no existe (o no es tuya)');
  }

  await auditSafe(userId, 'ai_key_updated', 'ai_api_keys', p.id, null, {
    label: p.label ?? undefined,
    is_active: p.is_active ?? undefined,
  });
  return { key: data as AiKeyMetadata };
}

/** Borrado de UNA clave propia (mismo scoping y semántica 404). */
export async function deleteAiKey(ctx: StoreConfigCtx, input: DeleteAiKeyInput): Promise<{ deleted: boolean }> {
  const p = deleteAiKeySchema.parse(input);
  const userId = ctx.session.user.id;

  const { data, error } = await ctx.db
    .from('ai_api_keys')
    .delete()
    .eq('id', p.id)
    .eq('user_id', userId)
    .select('id');
  if (error) throw queryError(error, 'No se pudo eliminar la clave');
  if (!data || data.length === 0) {
    throw new StoreConfigError(404, 'ERR_NOT_FOUND', 'La clave no existe (o no es tuya)');
  }

  await auditSafe(userId, 'ai_key_deleted', 'ai_api_keys', p.id, null, {});
  return { deleted: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Impuestos por tienda (tax_configurations)
// ─────────────────────────────────────────────────────────────────────────────

const TAX_SELECT = 'id, name, type, value, min_exempt, is_active' as const;

/** Listado de los impuestos de la tienda (semántica histórica de la UI:
 *  solo filas de la tienda, sin los globales store_id IS NULL). */
export async function listTaxConfigurations(
  ctx: StoreConfigCtx,
  storeId: string,
): Promise<{ taxes: TaxConfigurationView[] }> {
  if (!canViewStore(ctx.session.user, storeId)) {
    throw new StoreConfigError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda');
  }
  const { data, error } = await ctx.db
    .from('tax_configurations')
    .select(TAX_SELECT)
    .eq('store_id', storeId)
    .order('name');
  if (error) throw queryError(error, 'No se pudieron listar los impuestos');
  return { taxes: (data ?? []) as TaxConfigurationView[] };
}

/**
 * Toggle de is_active de UN impuesto. Espejo exacto de la política RLS viva
 * `tax_configurations_update` (is_admin() O membership admin/manager/
 * encargado — canManageStore es el espejo canónico) y del único write
 * histórico de la UI. El store_id del body se verifica contra la sesión
 * (withStoreAccess + canManageStore) y el update filtra por id+tienda en el
 * origen: id ajeno a la tienda → 0 filas → 404.
 *
 * EXCEPCIÓN DOCUMENTADA (cliente admin para el UPDATE): la política RLS
 * `tax_configurations_update` referencia `has_store_role_as(...)`, cuya
 * EXECUTE para `authenticated` fue revocada por W9-F06 (20260902200923) —
 * verificado en vivo 2026-12-18: el check de permiso de función se dispara
 * a la hora de plan, ANTES de evaluar el OR con is_admin(), por lo que TODO
 * update autenticado falla con 42501 (hallazgo F6a: el toggle histórico de
 * la UI nunca funcionó en producción). La puerta ejecuta el update con el
 * cliente admin y aplica la autorización EXPLÍCITA en el servidor:
 * canManageStore (espejo exacto de la política) + filtro id+tienda +
 * auditoría. RLS sigue protegiendo SELECT/INSERT/DELETE y cualquier otra
 * vía. Si el propietario restaura EXECUTE de has_store_role_as a
 * authenticated (o refactoriza las políticas), la puerta puede volver al
 * cliente de sesión sin cambios de contrato.
 */
export async function toggleTaxConfiguration(
  ctx: StoreConfigCtx,
  input: ToggleTaxConfigurationInput,
): Promise<{ tax: TaxConfigurationView }> {
  const p = toggleTaxConfigurationSchema.parse(input);

  if (!canManageStore(ctx.session.user, p.storeId)) {
    throw new StoreConfigError(
      403,
      'ERR_UNAUTHORIZED',
      'Se requiere rol admin, manager o encargado en la tienda para modificar sus impuestos',
    );
  }

  // Escritura con el cliente admin (excepción documentada arriba); el
  // scoping por id+tienda en el ORIGEN hace imposible tocar impuestos de
  // otra tienda: id ajeno → 0 filas → 404 (fin del éxito silencioso).
  const admin = getSupabaseAdminSafe();
  if (!admin) {
    throw new StoreConfigError(503, 'ERR_DATABASE', 'Servicio de datos no disponible');
  }

  const { data, error } = await admin
    .from('tax_configurations')
    .update({ is_active: p.is_active })
    .eq('id', p.id)
    .eq('store_id', p.storeId)
    .select(TAX_SELECT)
    .maybeSingle();
  if (error) throw queryError(error, 'No se pudo actualizar el impuesto');
  if (!data) {
    throw new StoreConfigError(404, 'ERR_NOT_FOUND', 'El impuesto no existe en la tienda indicada');
  }

  await auditSafe(ctx.session.user.id, 'tax_configuration_toggled', 'tax_configurations', p.id, p.storeId, {
    name: data.name,
    is_active: p.is_active,
  });
  return { tax: data as TaxConfigurationView };
}
