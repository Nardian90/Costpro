import { supabase } from '@/lib/supabaseClient';
import { logger } from '@/lib/logger';
import { Profile, UserRole } from '@/types';
import { profileSchema } from '@/validation/schemas';
import { validateResponse } from '@/lib/rpc-validator';
import { isAdminLevel } from '@/lib/roles';

// ADNEGOCIO-DATA-PERF-002 (O4): dedup SOLO de llamadas EN VUELO del fetch de
// perfil. El arranque puede invocar getUserProfile dos veces en paralelo para
// el MISMO usuario (el listener SIGNED_IN del GlobalSessionManager dispara
// checkSession y el propio LoginForm consulta el perfil tras
// signInWithPassword) — dos cadenas de 3 solicitudes idénticas que duplicaban
// RTTs en la fase crítica de auth. Se comparte la MISMA promesa mientras dure
// el vuelo: sin caché resultante (una llamada posterior tras resolver vuelve
// a consultar — cero staleness, cero cambio de semántica).
const inFlightProfileFetches = new Map<string, Promise<Profile | null>>();

export const userService = {
  async setActiveStore(userId: string, storeId: string) {
    logger.info('DATABASE', 'SET_ACTIVE_STORE', { userId, storeId });

    // CP-ORG-001 ciclo 4: admin/superadmin son transversales por diseño (el
    // SuperAdmin de plataforma NO lleva membresías — §6 de la migración
    // 20260826120000). El nivel administrativo se resuelve desde el perfil
    // vía RLS (lectura propia), no desde el cliente.
    const { data: selfProfile, error: selfError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .limit(1);
    const callerRole: UserRole | undefined | null = selfProfile?.[0]?.role as UserRole | undefined;
    const skipMembershipCheck = isAdminLevel(callerRole);
    if (selfError) {
      logger.warn('DATABASE', 'SET_ACTIVE_STORE_ROLE_READ_FAILED', { userId, storeId, error: selfError });
      // Sin lectura de rol no podemos elevar: se mantiene la validación de membresía.
    }

    // FIX CRITICAL-001: Validate membership before setting active store
    // (excepto nivel administrativo transversal, ver arriba)
    if (!skipMembershipCheck) {
      const { data: membership, error: membershipError } = await supabase
        .from('user_store_memberships')
        .select('id, status, store:stores(id, is_active)')
        .eq('user_id', userId)
        .eq('store_id', storeId)
        .limit(1);

      if (membershipError) {
        logger.error('DATABASE', 'SET_ACTIVE_STORE_MEMBERSHIP_CHECK_FAILED', { userId, storeId, error: membershipError });
        throw new Error('Error al verificar membresía de tienda');
      }

      const membershipRecord = membership?.[0];
      if (!membershipRecord) {
        logger.warn('DATABASE', 'SET_ACTIVE_STORE_NO_MEMBERSHIP', { userId, storeId });
        throw new Error('No tienes acceso a esta tienda. Membresía no encontrada.');
      }

      if (membershipRecord.status !== 'active') {
        logger.warn('DATABASE', 'SET_ACTIVE_STORE_MEMBERSHIP_REVOKED', { userId, storeId });
        throw new Error('Tu membresía a esta tienda ha sido revocada.');
      }

      const storeData = (membershipRecord.store as unknown as Array<{ id: string; is_active: boolean }> | null)?.[0];
      if (storeData && storeData.is_active === false) {
        logger.warn('DATABASE', 'SET_ACTIVE_STORE_INACTIVE', { userId, storeId });
        throw new Error('Esta tienda está desactivada. No se puede seleccionar.');
      }
    } else {
      // CP-ORG-001 ciclo 4: para nivel administrativo solo validar que la
      // tienda exista y esté activa (la lectura pasa por RLS).
      const { data: storeRow, error: storeError } = await supabase
        .from('stores')
        .select('id, is_active')
        .eq('id', storeId)
        .limit(1);
      if (storeError) {
        logger.error('DATABASE', 'SET_ACTIVE_STORE_STORE_CHECK_FAILED', { userId, storeId, error: storeError });
        throw new Error('Error al verificar la tienda');
      }
      if (!storeRow || storeRow.length === 0) {
        logger.warn('DATABASE', 'SET_ACTIVE_STORE_STORE_NOT_FOUND', { userId, storeId });
        throw new Error('Tienda no encontrada.');
      }
      if ((storeRow[0] as { is_active?: boolean }).is_active === false) {
        logger.warn('DATABASE', 'SET_ACTIVE_STORE_INACTIVE', { userId, storeId });
        throw new Error('Esta tienda está desactivada. No se puede seleccionar.');
      }
    }

    const { data, error } = await supabase
      .from('profiles')
      .update({ active_store_id: storeId })
      .eq('id', userId);

    if (error) {
      logger.error('DATABASE', 'SET_ACTIVE_STORE_FAILED', { userId, storeId, error });
      throw error;
    }

    return data;
  },

  async logout() {
    logger.info('DATABASE', 'LOGOUT');
    const { error } = await supabase.auth.signOut();
    if (error) {
      logger.error('DATABASE', 'LOGOUT_FAILED', { error });
      throw error;
    }
  },

  async updateAISettings(currentUserId: string, userId: string, provider: string, apiKey: string) {
    if (userId !== currentUserId) {
      throw new Error('No puedes modificar la configuración de otro usuario');
    }
    logger.info('DATABASE', 'UPDATE_AI_SETTINGS', { userId, provider });

    const updates: { ai_provider: string; ai_api_key?: string } = { ai_provider: provider };
    if (apiKey && apiKey.trim().length > 0) {
      updates.ai_api_key = apiKey;
    }

    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId);

    if (error) {
      logger.error('DATABASE', 'UPDATE_AI_SETTINGS_FAILED', { userId, error });
      throw error;
    }
  },
  /**
   * Obtiene el perfil completo del usuario, resuelve el store activo
   * y determina los roles efectivos basados en la membresía.
   * (Implementación: fetchUserProfileOnce; dedup en vuelo — ver arriba.)
   */
  async getUserProfile(userId: string): Promise<Profile | null> {
    const pending = inFlightProfileFetches.get(userId);
    if (pending) return pending;
    const promise = fetchUserProfileOnce(userId).finally(() => {
      inFlightProfileFetches.delete(userId);
    });
    inFlightProfileFetches.set(userId, promise);
    return promise;
  },
};

/**
 * Cuerpo original de getUserProfile.
 *
 * ADNEGOCIO-DATA-PERF-002 (O5): la consulta de membresías SOLO depende del
 * userId (argumento) — antes esperaba al perfil completo, un RTT serializado
 * sin dependencia real en la fase crítica de auth (getSession → getUser →
 * perfil → membresías → rol de tienda). Ambas consultas vuelan ahora en
 * paralelo; el fallback de columnas (42703) del perfil y el manejo silencioso
 * de fallo de membresías (warn + lista vacía) se conservan con semántica
 * idéntica. La tercera consulta (rol de la tienda activa) sigue DEPENDIENDO
 * del perfil: decide el store activo — no se especula con ella.
 */
async function fetchUserProfileOnce(userId: string): Promise<Profile | null> {
    // Incluimos tanto 'role' como 'role_id' para compatibilidad con diferentes versiones del esquema
    const profileColumns = 'id, full_name, email, role, role_id, roles, active_store_id, logo_url, is_active, store_id, created_at, ai_provider, ai_api_key';
    const storeColumns = 'id, name, address, logo_url, is_active, created_at';

    // FIX-LOG-009: Proper typed interface instead of any[]
    interface UserMembership {
      store_id: string;
      role: string;
      status?: string;
      [key: string]: unknown;
    }

    // ADNEGOCIO-DATA-PERF-002 (O5): perfiles + membresías EN PARALELO. Las
    // membresías arrancan de inmediato en una promesa propia (con el MISMO
    // try/catch que envolvía todo el bloque antes: rechazo o filtro fallido →
    // warn + lista vacía) y solo se ESPERAN después de resolver el perfil.
    // Antes ambas estaban serializadas aunque no hay dependencia de datos
    // (las membresías dependen solo del userId). La cadena de Supabase es
    // thenable, pero no se usa .then() explícito para no acoplar la
    // normalización de rechazo al contrato del builder.
    const membershipsPromise = (async (): Promise<UserMembership[]> => {
      try {
        // FIX MEDIUM-005: Filter memberships by active status AND active stores server-side
        const { data: membershipsData, error: membershipsError } = await supabase
          .from('user_store_memberships')
          .select(`id, user_id, store_id, role, status, created_at, updated_at, store:stores(${storeColumns})`)
          .eq('user_id', userId)
          .eq('status', 'active');

        if (!membershipsError && membershipsData) {
          // Also filter out memberships with inactive stores (defense in depth)
          return membershipsData.filter(
            (m: { store?: Array<{ is_active: boolean }>; [key: string]: unknown }) => !m.store || m.store[0]?.is_active !== false
          );
        }
        return [] as UserMembership[];
      } catch (err) {
        logger.warn('DATABASE', 'GET_USER_PROFILE_MEMBERSHIPS_FAILED_SILENT', { userId, err });
        return [] as UserMembership[];
      }
    })();

    // Fetch profiles and memberships separately to avoid "memberships column not found" cache errors
    // (comentario histórico del bloque original — la separación se conserva; el orden ahora es paralelo)
    let result = await supabase
      .from('profiles')
      .select(profileColumns)
      .eq('id', userId)
      .single();

    // Fallback if full column set fails (e.g. migration not fully applied)
    if (result.error && result.error.code === '42703') {
      logger.warn('DATABASE', 'GET_USER_PROFILE_COLUMN_MISSING_FALLBACK', { userId });
      // Versión ultra-minimalista para asegurar el acceso si hay columnas en transición
      result = await supabase
        .from('profiles')
        .select(`id, full_name, email, is_active, store_id, active_store_id, created_at`)
        .eq('id', userId)
        .single();
    }

    const { data: profileDataRaw, error } = result;

    if (error || !profileDataRaw) {
      logger.error('DATABASE', 'GET_USER_PROFILE_FAILED', { userId, error });
      return null;
    }

    // Las membresías ya resolvieron en paralelo con el perfil (O5).
    const memberships = await membershipsPromise;

    // Correctly typed object including memberships
    const profileData = {
      ...profileDataRaw,
      // FIX-LOG-010: Warn when role is null instead of silently downgrading
      role: profileDataRaw.role || (() => { console.warn('[UserService] User role is null for', userId, '— defaulting to clerk'); return 'clerk'; })(),
      memberships
    } as Profile;

    if (!profileData.is_active) {
      return null;
    }

    let effectiveActiveStoreId = profileData.active_store_id || profileData.store_id;

    // FIX HIGH-006: AUTO-SELECT STORE - Only consider active memberships with active stores
    if (!effectiveActiveStoreId && profileData.memberships && profileData.memberships.length > 0) {
      const validMemberships = profileData.memberships.filter(
        (m) => m.status === 'active' && (!m.store || (m.store as { is_active?: boolean })?.is_active !== false)
      );
      if (validMemberships.length > 0) {
        effectiveActiveStoreId = validMemberships[0].store_id ?? null;
      }
    }

    let activeRoles: UserRole[] = profileData.roles || [profileData.role];
    if (effectiveActiveStoreId) {
      const { data: membershipRows } = await supabase
        .from('user_store_memberships')
        .select('role')
        .eq('user_id', profileData.id)
        .eq('store_id', effectiveActiveStoreId)
        .limit(1);

      const membershipData = membershipRows?.[0];
      if (membershipData?.role) {
        activeRoles = [membershipData.role as UserRole];
      } else if (profileData.role === 'admin') {
        activeRoles = ['admin'];
      }
    }

    const userData = {
      ...profileData,
      roles: activeRoles,
      active_store_id: effectiveActiveStoreId,
      store_id: effectiveActiveStoreId || profileData.store_id,
    };

    return await validateResponse(userData, profileSchema, 'getUserProfile');
}
