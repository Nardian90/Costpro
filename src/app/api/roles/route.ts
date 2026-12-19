import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — puerta de datos de Administración de Roles
import { rolesCtx, listRoles, createRole } from '@/server/roles/service';
import { createRoleSchema } from '@/server/roles/contracts';
import { rolesErrorResponse } from '@/server/roles/http';

/**
 * GET /api/roles
 *
 * Listado de roles (misma consulta histórica de useRoles:
 * select * order by name). La lectura la permite la policy RLS
 * «Roles select» a cualquier usuario autenticado — comportamiento
 * existente preservado (la VISTA de administración sigue siendo solo
 * para admin/superadmin en la navegación).
 */
async function getHandler(_request: NextRequest, session: AuthenticatedSession) {
  try {
    const roles = await listRoles(rolesCtx(session));
    return NextResponse.json({ data: roles });
  } catch (e) {
    return rolesErrorResponse(e);
  }
}

/**
 * POST /api/roles
 * Body: { name, permissions: { views[], all }, is_default }
 *
 * Creación de rol por la puerta server-side: autorización
 * assertCanManageRoles (espejo EXACTO de is_admin() — la misma policy RLS
 * «Roles manage»), contrato Zod estricto (campos/vistas del RoleForm,
 * sin campos internos) y ejecución con el JWT del usuario → RLS como
 * segunda barrera + auditoría por trigger tr_audit_role_changes
 * (user_audit_log con auth.uid()).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`roles:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Parámetros inválidos',
          code: 'ERR_VALIDATION',
          details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        { status: 400 },
      );
    }

    const role = await createRole(rolesCtx(session), parsed.data);
    return NextResponse.json(role, { status: 201 });
  } catch (e) {
    return rolesErrorResponse(e);
  }
}

export const GET = withTracing(
  withAuth(getHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'GET /api/roles',
);

export const POST = withTracing(
  withAuth(withSecurity(postHandler) as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/roles',
);
