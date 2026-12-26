import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { hasRole } from '@/lib/roles';
import { UserRole, UserStoreMembership } from '@/types';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
// FIX UM-C1: import tracking para que TODAS las rutas autenticadas se trackeen
import { usage, maybeFlush } from '@/lib/usage-tracker';
// FIX R2: waitUntil de @vercel/functions mantiene la instancia viva hasta que el flush termine
import { waitUntil } from '@vercel/functions';

export type AuthenticatedSession = {
  user: {
    id: string;
    email?: string;
    role: UserRole;
    roles?: UserRole[];
    memberships?: UserStoreMembership[];
  };
  token: string;
};

type AuthHandler = (
  req: NextRequest,
  session: AuthenticatedSession
) => Promise<Response | NextResponse> | Response | NextResponse;

/**
 * FIX UM-C1: Wraps any handler with automatic usage tracking.
 * Captures endpoint, latency, and error status. Calls maybeFlush() after.
 *
 * Invoked by withAuth/withRole/withStoreAccess so EVERY authenticated
 * API route is tracked automatically without manual wrapping.
 */
function withAutoTracking(handler: AuthHandler): AuthHandler {
  return async (req, session) => {
    const start = Date.now();
    const endpoint = req.nextUrl?.pathname || req.url || 'unknown';
    try {
      const response = await handler(req, session);
      const latency = Date.now() - start;
      const status = (response as Response).status ?? 200;
      const isError = status >= 500;
      usage.apiRequest(endpoint, latency, isError);
      // FIX R2: pasar waitUntil para que el flush sobreviva al fin de la request
      maybeFlush(waitUntil);
      return response;
    } catch (error) {
      const latency = Date.now() - start;
      usage.apiRequest(endpoint, latency, true);
      maybeFlush(waitUntil);
      throw error;
    }
  };
}

/**
 * Helper to get Supabase Admin client (delegates to centralized module)
 */
const getSupabaseAdmin = getSupabaseAdminSafe;

/**
 * Check if the session is a dev-bypass session (token = 'dev-token-bypass')
 */
function isDevBypassSession(session: { token: string }): boolean {
  return session.token === 'dev-token-bypass';
}

/**
 * Get dev-bypass memberships for all active stores (admin role on every store).
 * This allows dev-bypass users to access any store without needing a DB profile.
 */
async function getDevBypassMemberships(): Promise<UserStoreMembership[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];

  try {
    const { data } = await admin
      .from('stores')
      .select('id')
      .eq('is_active', true);
    return (data || []).map(s => ({
      user_id: 'dev-admin-001',
      store_id: s.id,
      role: 'admin' as UserRole,
      status: 'active',
    }));
  } catch {
    return [];
  }
}

/**
 * Wraps a route handler requiring a valid session.
 * Enriches the session with database profile data (roles/memberships).
 * Returns 401 if no session exists.
 *
 * FIX UM-C1: wraps handler with withAutoTracking for automatic usage tracking.
 */
export function withAuth(handler: AuthHandler) {
  return async (req: NextRequest): Promise<Response> => {
    const session = await getServerSession(req);

    if (!session) {
      return NextResponse.json(
        { error: 'No autorizado', message: 'Se requiere sesión activa' },
        { status: 401 }
      );
    }

    // Dev-bypass: use admin role with memberships from all active stores
    if (isDevBypassSession(session)) {
      const devMemberships = await getDevBypassMemberships();
      return withAutoTracking(handler)(req, {
        ...session,
        user: {
          id: session.user.id,
          email: session.user.email,
          role: 'admin',
          roles: ['admin'],
          memberships: devMemberships,
        },
      });
    }

    // RBAC Enrichment: Fetch app-level profile data (profiles.role / roles array)
    const admin = getSupabaseAdmin();
    let enrichedUser: AuthenticatedSession['user'] = {
      id: session.user.id,
      email: session.user.email,
      role: (session.user as { role?: string }).role as UserRole ?? 'clerk',
      memberships: [],
    };

    if (!admin) {
      // R-32 (SEC-005) fail-closed: sin cliente admin NO hay enriquecimiento RBAC
      // fiable (role/memberships verificados server-side). Continuar con la sesión
      // degradada solo dejaría una advertencia en consola mientras el `role` del JWT
      // pasa sin verificación. Misma postura que withRole y withStoreAccess:
      // 500 «Servicio de autenticación no disponible».
      console.error('[withAuth] SUPABASE_SERVICE_ROLE_KEY not configured — refusing authentication without RBAC enrichment (fail-closed).');
      return NextResponse.json(
        { error: 'Error de configuración', message: 'Servicio de autenticación no disponible' },
        { status: 500 }
      );
    }

    if (admin) {
      try {
        // LIMITES-SUPABASE T4a — deduplicación de la consulta a profiles:
        // getServerSession ya consultó la fila de profiles del usuario en
        // ESTA misma request (con timeout de 3s y fail-closed). Si el role
        // llegó, se reutiliza tal cual y aquí solo se consultan las
        // membresías (1 consulta menos por request de API en el caso común).
        // Si NO llegó (timeout del profile o usuario sin profile), se ejecuta
        // la consulta completa como antes — mismo comportamiento fail-closed.
        const sessionRole = (session.user as { role?: string }).role;
        const sessionRoles = (session.user as { roles?: string[] }).roles;
        const hasSessionProfile = typeof sessionRole === 'string' && sessionRole.length > 0;

        if (hasSessionProfile) {
          const membershipsResult = await admin
            .from('user_store_memberships')
            .select('user_id,store_id,role,status')
            .eq('user_id', session.user.id)
            .eq('status', 'active');
          enrichedUser.role = sessionRole as UserRole;
          enrichedUser.roles = (sessionRoles?.length ? sessionRoles : [sessionRole]) as UserRole[];
          enrichedUser.memberships = membershipsResult.data || [];
        } else {
        // Use separate queries instead of embed (embed fails when multiple FK
        // relationships exist between profiles and user_store_memberships)
        const [profileResult, membershipsResult] = await Promise.all([
          admin.from('profiles').select('role, roles').eq('id', session.user.id).single(),
          admin.from('user_store_memberships').select('user_id,store_id,role,status').eq('user_id', session.user.id).eq('status', 'active'),
        ]);

        if (profileResult.error || !profileResult.data) {
          // Fallback: use user's JWT token when admin client fails
          console.warn('[withAuth] Admin client query failed, falling back to user-token query:', profileResult.error?.message);
          try {
            const { getSupabaseAuthClient } = await import('@/lib/supabaseClient');
            const userClient = getSupabaseAuthClient(session.token);
            const [fbProfile, fbMemberships] = await Promise.all([
              userClient.from('profiles').select('role, roles').eq('id', session.user.id).single(),
              userClient.from('user_store_memberships').select('user_id,store_id,role,status').eq('user_id', session.user.id).eq('status', 'active'),
            ]);
            if (fbProfile.data) {
              enrichedUser.role = fbProfile.data.role;
              enrichedUser.roles = fbProfile.data.roles;
              enrichedUser.memberships = fbMemberships.data || [];
            }
          } catch (fbErr) {
            console.error('[withAuth] Fallback query also failed:', fbErr);
          }
        } else {
          enrichedUser.role = profileResult.data.role;
          enrichedUser.roles = profileResult.data.roles;
          enrichedUser.memberships = membershipsResult.data || [];
        }
        }
      } catch (err) {
        console.error('[withAuth] RBAC Enrichment Error:', err);
      }
    }

    // Iteración RLS (v2.21.0): Activar feature flag app.use_tenant_rls si está configurado.
    // Best-effort — si falla, las policies viejas siguen funcionando.
    try {
      const { activateTenantRLS } = await import('@/lib/rls-middleware');
      const activeStoreId = (enrichedUser as { activeStoreId?: string }).activeStoreId
        || (enrichedUser.memberships?.[0]?.store_id)
        || undefined;
      await activateTenantRLS(session.user.id, activeStoreId ?? undefined);
    } catch {
      // best-effort — no bloquear el request
    }

    return withAutoTracking(handler)(req, { ...session, user: enrichedUser });
  };
}

type RoleCheck = UserRole | { role: UserRole; storeId?: string };

/**
 * Wraps a route handler requiring a valid session AND a specific role.
 * Accepts either a plain UserRole or an object { role, storeId? }.
 * When storeId is provided, the user passes if their global role matches
 * OR they hold the required role in the specific store membership.
 * Returns 401 if no session, 403 if insufficient role.
 */
export function withRole(requiredRoleOrCheck: RoleCheck, handler: AuthHandler) {
  return async (req: NextRequest): Promise<Response> => {
    const session = await getServerSession(req);
    if (!session) {
      return NextResponse.json(
        { error: 'No autorizado', message: 'Se requiere sesión activa' },
        { status: 401 }
      );
    }

    // Dev-bypass: admin has all roles
    if (isDevBypassSession(session)) {
      const devMemberships = await getDevBypassMemberships();
      return withAutoTracking(handler)(req, {
        ...session,
        user: {
          ...session.user,
          role: 'admin',
          roles: ['admin'],
          memberships: devMemberships,
        },
      });
    }

    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        { error: 'Error de configuración', message: 'Servicio de autenticación no disponible' },
        { status: 500 }
      );
    }

    // Use separate queries instead of embed (embed fails when multiple FK
    // relationships exist between profiles and user_store_memberships)
    const [profileResult, membershipsResult] = await Promise.all([
      admin.from('profiles').select('role, roles').eq('id', session.user.id).single(),
      admin.from('user_store_memberships').select('user_id,store_id,role,status').eq('user_id', session.user.id).eq('status', 'active'),
    ]);

    const profile = profileResult.data as { role: UserRole; roles?: UserRole[] } | null;
    const memberships = (membershipsResult.data || []) as UserStoreMembership[];

    if (!profile) {
      return NextResponse.json(
        { error: 'Prohibido', message: 'Perfil de usuario no encontrado' },
        { status: 403 }
      );
    }

    const requiredRole = typeof requiredRoleOrCheck === 'string'
      ? requiredRoleOrCheck
      : requiredRoleOrCheck.role;
    const storeId = typeof requiredRoleOrCheck === 'object'
      ? requiredRoleOrCheck.storeId
      : undefined;

    // Check global role
    const hasGlobalRole = hasRole({ ...profile!, memberships }, requiredRole);

    // If store-specific check is requested, also check membership role
    let hasStoreRole = false;
    if (storeId) {
      const storeMembership = memberships.find(
        m => m.store_id === storeId && m.status === 'active'
      );
      if (storeMembership) {
        hasStoreRole = hasRole({ ...profile!, role: storeMembership.role }, requiredRole);
      }
    }

    if (!hasGlobalRole && !hasStoreRole) {
      return NextResponse.json(
        { error: 'Prohibido', message: `Se requiere rol: ${requiredRole}` },
        { status: 403 }
      );
    }

    const enrichedSession: AuthenticatedSession = {
      ...session,
      user: {
        ...session.user,
        role: profile!.role,
        roles: profile!.roles,
        memberships: memberships
      }
    };

    return withAutoTracking(handler)(req, enrichedSession);
  };
}

/**
 * Wraps a route handler requiring the user to have access to a specific store.
 * Extracts storeId from query params (?storeId=) or request body ({ store_id }).
 * Admins bypass this check — they have access to all stores.
 * Returns 401 if no session, 403 if no store access, 400 if no storeId provided.
 */
export function withStoreAccess(handler: AuthHandler) {
  return async (req: NextRequest): Promise<Response> => {
    const session = await getServerSession(req);

    if (!session) {
      return NextResponse.json(
        { error: 'No autorizado', message: 'Se requiere sesión activa' },
        { status: 401 }
      );
    }

    // Dev-bypass: admin has access to all stores
    if (isDevBypassSession(session)) {
      const devMemberships = await getDevBypassMemberships();
      return withAutoTracking(handler)(req, {
        ...session,
        user: {
          ...session.user,
          role: 'admin',
          memberships: devMemberships,
        },
      });
    }

    // Extract storeId from query params or request body
    const url = new URL(req.url);
    let storeId = url.searchParams.get('storeId') || url.searchParams.get('store_id');

    if (!storeId && req.method !== 'GET') {
      try {
        const body = await req.clone().json();
        storeId = body?.store_id || body?.storeId;
      } catch {
        // Body may not be JSON or may be empty
      }
    }

    if (!storeId) {
      return NextResponse.json(
        { error: 'Solicitud inválida', message: 'Se requiere storeId' },
        { status: 400 }
      );
    }

    // RBAC Enrichment & Store Access Check
    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        { error: 'Error de configuración', message: 'Servicio de autenticación no disponible' },
        { status: 500 }
      );
    }

    // Use separate queries instead of embed (embed fails when multiple FK
    // relationships exist between profiles and user_store_memberships)
    let userRole: string | undefined;
    let activeMemberships: Array<{ store_id: string; role: string; status: string }> = [];

    try {
      const [profileResult, membershipsResult] = await Promise.all([
        admin.from('profiles').select('role').eq('id', session.user.id).single(),
        admin.from('user_store_memberships').select('store_id,role,status').eq('user_id', session.user.id).eq('status', 'active'),
      ]);

      if (profileResult.data) {
        userRole = profileResult.data.role;
      }
      if (membershipsResult.data) {
        activeMemberships = membershipsResult.data as Array<{ store_id: string; role: string; status: string }>;
      }
    } catch (err) {
      console.warn('[withStoreAccess] Admin client query failed, falling back to user-token query:', err);
      try {
        const { getSupabaseAuthClient } = await import('@/lib/supabaseClient');
        const userClient = getSupabaseAuthClient(session.token);
        const [fbProfile, fbMemberships] = await Promise.all([
          userClient.from('profiles').select('role').eq('id', session.user.id).single(),
          userClient.from('user_store_memberships').select('store_id,role,status').eq('user_id', session.user.id).eq('status', 'active'),
        ]);
        if (fbProfile.data) userRole = fbProfile.data.role;
        if (fbMemberships.data) activeMemberships = fbMemberships.data as Array<{ store_id: string; role: string; status: string }>;
      } catch (fbErr) {
        console.error('[withStoreAccess] Fallback query also failed:', fbErr);
      }
    }

    // Nivel administrativo (admin|superadmin) — bypass del chequeo de membresía.
    // FIX RLS (v2.21.0): Cuando USE_TENANT_RLS=true, el admin ORDINARIO solo
    // puede acceder stores de su propio tenant. El bypass total solo aplica
    // si el flag está desactivado (comportamiento legacy).
    //
    // MISIÓN PI-SUPERADMIN (2026-10-26): la igualdad estricta `=== 'admin'`
    // dejaba al SuperAdmin de plataforma (que por diseño NO lleva membresías
    // de tienda — §6 de la migración 20260826120000) FUERA de TODAS las rutas
    // withStoreAccess → 403 «No tienes acceso a esta tienda» en
    // /api/physical-inventory y demás (reproducido en vivo). El rol
    // 'superadmin' es de PLATAFORMA y transversal a tiendas y tenants
    // (doctrina CP-ORG-001 §16/§17): la RLS ya lo refleja — is_admin() incluye
    // 'superadmin' (20261026120000 §2) y stores_tenant_select añadió el bypass
    // is_superadmin() incluso con USE_TENANT_RLS=true (20261026160000 §2).
    // El límite de tenant de abajo se conserva ÍNTEGRO para el admin ordinario.
    const useTenantRls = process.env.USE_TENANT_RLS === 'true';
    if (userRole === 'superadmin' || userRole === 'admin') {
      if (userRole === 'admin' && useTenantRls) {
        // Verificar que la store pertenece al tenant del admin
        const { data: storeData } = await admin
          .from('stores')
          .select('tenant_id')
          .eq('id', storeId)
          .single();

        const { data: profileData } = await admin
          .from('profiles')
          .select('tenant_id')
          .eq('id', session.user.id)
          .single();

        const storeTenantId = storeData?.tenant_id;
        const adminTenantId = profileData?.tenant_id;

        if (storeTenantId && adminTenantId && storeTenantId !== adminTenantId) {
          return NextResponse.json(
            { error: 'Prohibido', message: 'No tienes acceso a tiendas de otro tenant' },
            { status: 403 }
          );
        }
      }

      const enrichedSession: AuthenticatedSession = {
        ...session,
        user: {
          ...session.user,
          role: userRole as UserRole,
          memberships: activeMemberships as UserStoreMembership[]
        }
      };
      return withAutoTracking(handler)(req, enrichedSession);
    }
    const hasAccess = activeMemberships.some(m => m.store_id === storeId);

    if (!hasAccess) {
      return NextResponse.json(
        { error: 'Prohibido', message: 'No tienes acceso a esta tienda' },
        { status: 403 }
      );
    }

    const enrichedSession: AuthenticatedSession = {
      ...session,
      user: {
        ...session.user,
        role: userRole as UserRole,
        memberships: activeMemberships as UserStoreMembership[]
      }
    };

    return withAutoTracking(handler)(req, enrichedSession);
  };
}
