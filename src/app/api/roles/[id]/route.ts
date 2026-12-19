import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
import { uuidLoose } from '@/validation/api-schemas';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — puerta de datos de Administración de Roles
import { rolesCtx, updateRole, deleteRole } from '@/server/roles/service';
import { updateRoleSchema } from '@/server/roles/contracts';
import { rolesErrorResponse } from '@/server/roles/http';

/**
 * PATCH /api/roles/[id]
 * Body (parcial): { name?, permissions?: { views[], all }, is_default? }
 *
 * Actualización por la puerta: al menos un campo del contrato, autorización
 * admin/superadmin server-side, RLS como segunda barrera y auditoría por
 * trigger (UPDATE_ROLE_DEFINITION). Un id inexistente → 404 estable.
 */
async function patchHandler(request: NextRequest, session: AuthenticatedSession, id: string) {
  try {
    const parsedId = uuidLoose.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: 'id de rol inválido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const clientId = session.user.id;
    const { allowed } = await rateLimit(`roles:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = updateRoleSchema.safeParse(body);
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

    const role = await updateRole(rolesCtx(session), id, parsed.data);
    return NextResponse.json(role);
  } catch (e) {
    return rolesErrorResponse(e);
  }
}

/**
 * DELETE /api/roles/[id]
 *
 * Eliminación con el guard de uso TRASLADADO AL SERVIDOR
 * (FIX-BUG-LOG-015): comprobación de perfiles asignados
 * (profiles.role_id) con manejo explícito de error de consulta, rol
 * inexistente (404), rol en uso (409) y FK de concurrencia (409). El
 * resultado es un contrato explícito { success, deletedId } — jamás una
 * respuesta ambigua de éxito sin eliminación.
 */
async function deleteHandler(request: NextRequest, session: AuthenticatedSession, id: string) {
  try {
    const parsedId = uuidLoose.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: 'id de rol inválido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const clientId = session.user.id;
    const { allowed } = await rateLimit(`roles:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const result = await deleteRole(rolesCtx(session), id);
    return NextResponse.json(result);
  } catch (e) {
    return rolesErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => patchHandler(r, s, id) as any) as any),
    'PATCH /api/roles/[id]',
  )(req);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => deleteHandler(r, s, id) as any) as any),
    'DELETE /api/roles/[id]',
  )(req);
}
