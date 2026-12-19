import { isAdminLevel } from '@/lib/roles';
import { getSupabaseAdminSafe as getSupabaseAdmin } from '@/lib/supabase-admin';
import { NextRequest, NextResponse } from 'next/server';
import { withRole } from '@/lib/auth-middleware';
import { rateLimit } from '@/lib/rate-limit';
import { managedCreateUserSchema, zodError } from '@/validation/api-schemas';
import { validateOrigin } from '@/lib/csrf'; // FIX-SEC-023
import { withTracing } from '@/lib/observability';
import { logger } from '@/lib/logger';
import crypto from 'crypto';

const handler = withRole('admin', async (req, session) => {
  // FIX-SEC-023: CSRF origin validation
  if (!validateOrigin(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const clientId = session.user.id;
  const { allowed } = await rateLimit(`users-managed-create:${clientId}`);
  if (!allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  try {
    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: 'Error de configuración del servidor' }, { status: 500 });
    }

    // 2. Fetch requester role
    const { data: requesterProfile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('*, roles(name)')
      .eq('id', session.user.id)
      .single();

    if (profileError || !requesterProfile) {
      return NextResponse.json({ error: 'Perfil no encontrado' }, { status: 403 });
    }

    // Robust role check
    const rawRoles = requesterProfile.roles;
    const roleNames: string[] = [];
    if (Array.isArray(rawRoles)) {
      rawRoles.forEach(r => { if (r.name) roleNames.push(r.name.toLowerCase()); });
    } else if (rawRoles && typeof rawRoles === 'object' && (rawRoles as any).name) {
      roleNames.push((rawRoles as any).name.toLowerCase());
    }
    if (requesterProfile.role) {
      roleNames.push(requesterProfile.role.toLowerCase());
    }

    // CP-ORG-001 ciclo 5: superadmin comparte el NIVEL administrativo
    // (espejo de is_admin()); sin esto la plataforma no podía crear usuarios.
    const requesterRole = (roleNames.includes('admin') || roleNames.includes('superadmin')) ? 'admin' : (roleNames.includes('encargado') || roleNames.includes('manager') ? 'encargado' : 'other');

    const rawBody = await req.json();
    const parsed = managedCreateUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(zodError(parsed.error), { status: 400 });
    }
    const {
      p_email,
      p_full_name,
      p_role,
      p_store_id,
      p_memberships,
      p_max_stores,
      p_max_users,
      p_password
    } = parsed.data;

    const targetRole = (p_role || '').toLowerCase();

    // 3. Validate Hierarchy
    if (requesterRole !== 'admin') {
      if (requesterRole === 'encargado') {
        if (targetRole === 'admin') {
          return NextResponse.json({ error: 'No tienes permisos para crear administradores' }, { status: 403 });
        }
      } else {
        return NextResponse.json({ error: 'No tienes permisos para crear usuarios' }, { status: 403 });
      }
    }

    // 4. Create Auth User
    const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: p_email,
      password: p_password || crypto.randomBytes(12).toString('hex'),
      email_confirm: true,
      user_metadata: {
        full_name: p_full_name,
        role: p_role
      }
    });

    if (authError) {
      // v2_16_1: mapear el error de GoTrue a un mensaje claro en español
      // (correo ya registrado) — el administrador ve LA causa real, un solo
      // toast rojo, sin mensajes técnicos en inglés.
      const authMsg = authError.message || '';
      if (/already.*registered|already exists/i.test(authMsg)) {
        return NextResponse.json({ error: 'Ya existe un usuario con ese correo electrónico' }, { status: 409 });
      }
      return NextResponse.json({ error: authMsg }, { status: 400 });
    }

    const userId = authUser.user.id;

    // 5. Iteración 12 (Q3): Call managed_create_user_v2 RPC (con plan + audit atómico)
    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('managed_create_user_v2', {
      p_email,
      p_full_name,
      p_role,
      p_plan: (rawBody as { p_plan?: string })?.p_plan || 'free',
      p_store_id,
      p_memberships,
      p_max_stores,
      p_max_users,
      p_target_user_id: userId,
      p_creator_id: session.user.id
    });

    if (rpcError) {
      // Iteración 9: NO fallback path. Si el RPC falla, rollback completo.
      // El RPC managed_create_user es transaccional — si falla, profile y memberships
      // NO se crearon. Solo auth.users existe, que eliminamos para cleanup.
      logger.error('DATABASE', 'MANAGED_CREATE_USER_RPC_FAILED', {
        error: rpcError.message,
        userId,
        // Do NOT log email or PII
      });

      // Rollback: eliminar auth.users creado.
      // v2_16_0 (fix/usuarios-en-desarrollo-admin): el resultado del rollback se
      // verifica — antes un fallo silencioso dejaba un usuario a medio crear
      // (auth user + perfil del trigger) mientras el cliente veía un error
      // genérico, sin rastro del estado real.
      let { error: rollbackError } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (rollbackError) {
        // FIX TS18047 (CI): capturar el PRIMER error ya estrechado a no-null
        // antes de reasignar rollbackError (retry.error es AuthError | null y
        // la reasignación invalidaba el narrowing). Además corrige la semántica
        // del log: first_error debe ser el error ORIGINAL del primer intento.
        const firstRollbackError = rollbackError;
        // GoTrue devuelve 500 mientras exista la fila profiles (FK
        // profiles_id_fkey). Para usuarios REALES la política de la app es
        // soft-delete (trigger prevent_hard_delete_profile): marcamos el perfil
        // como eliminado y reintentamos el borrado del auth user. Si aún así
        // falla, el usuario queda clasificado para el panel de huérfanos
        // (OrphanUsersPanel) — el mecanismo existente de recuperación.
        const { error: softDeleteError } = await supabaseAdmin
          .from('profiles')
          .update({ deleted_at: new Date().toISOString(), deletion_reason: 'managed-create rollback' })
          .eq('id', userId);
        const retry = await supabaseAdmin.auth.admin.deleteUser(userId);
        rollbackError = retry.error;
        logger.error('DATABASE', 'MANAGED_CREATE_USER_ROLLBACK_PARTIAL', {
          userId,
          first_error: firstRollbackError.message,
          soft_delete_error: softDeleteError?.message || null,
          retry_deleted: !retry.error,
        });
      }

      // Mapear errores del RPC a respuestas HTTP con mensajes claros (sin
      // prefijos técnicos dobles — el cliente muestra un único toast rojo).
      const errMsg = rpcError.message || '';
      if (errMsg.includes('ERR_UNAUTHORIZED')) {
        return NextResponse.json({ error: 'No tienes permisos para crear este usuario' }, { status: 403 });
      }
      if (errMsg.includes('ERR_EMAIL_ALREADY_EXISTS')) {
        return NextResponse.json({ error: 'Ya existe un usuario con ese correo electrónico' }, { status: 409 });
      }
      if (errMsg.includes('ERR_INVALID_ACTIVE_STORE') || errMsg.includes('ERR_STORE_REQUIRED')) {
        return NextResponse.json({ error: 'Tienda inválida o no especificada' }, { status: 400 });
      }

      return NextResponse.json({ error: errMsg || 'Error al crear el usuario' }, { status: 400 });
    }

    // 6. If no password provided, generate recovery link
    if (!p_password) {
      await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: p_email,
      });
    }

    return NextResponse.json({
      success: true,
      user_id: userId,
      message: p_password ? 'Usuario creado correctamente.' : 'Usuario creado y correo de recuperación enviado.'
    });

  } catch (error: unknown) {
    return NextResponse.json({ error: (process.env.NODE_ENV !== 'production' || !!process.env.VITEST) ? (error instanceof Error ? error.message : String(error)) : 'Error interno del servidor' }, { status: 500 });
  }
});

async function postHandler(req: NextRequest) {
  return handler(req);
}

export const POST = withTracing(postHandler, 'POST /api/users/managed-create');
