import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { costSheetTemplatesCtx, updateTemplate, deleteTemplate } from '@/server/cost-sheet-templates/service';
import { updateTemplateSchema, CostSheetTemplatesError } from '@/server/cost-sheet-templates/contracts';

/**
 * PATCH /api/cost-sheet-templates/[id] · DELETE /api/cost-sheet-templates/[id]
 *
 * PILOT-010 (Línea B) — edición y eliminación por la puerta del dominio
 * (unifica updatePrivateTemplate/updatePublicTemplate y
 * deletePrivateTemplate/deletePublicTemplate del servicio histórico).
 *
 *  · PATCH: { name?, description?, category?, data? } — JAMÁS type/created_by/
 *    store_id (columnas protegidas por el WITH CHECK; solo mutan por las
 *    acciones explícitas publish/unpublish/store).
 *  · DELETE: sin body.
 *
 * Autorización en servidor (espejo de la RLS 20261110120000; la RLS queda
 * como segunda barrera): plantilla no-privada (public/system) exige
 * isAdminLevel; la privada ajena es INVISIBLE para la lectura del usuario
 * (404) y la RLS re-valida al propietario.
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/cost-sheet-templates\/([^/]+)(?!\/)/);
  return match?.[1] || null;
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido', code: 'ERR_VALIDATION' }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Cuerpo de solicitud inválido', code: 'ERR_VALIDATION' },
      { status: 400 },
    );
  }
  const parsed = updateTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  try {
    await updateTemplate(costSheetTemplatesCtx(session), id, parsed.data);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof CostSheetTemplatesError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    return NextResponse.json({ error: 'Error del servidor', code: 'ERR_UNKNOWN' }, { status: 500 });
  }
}

async function deleteHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido', code: 'ERR_VALIDATION' }, { status: 400 });
  try {
    await deleteTemplate(costSheetTemplatesCtx(session), id);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof CostSheetTemplatesError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    return NextResponse.json({ error: 'Error del servidor', code: 'ERR_UNKNOWN' }, { status: 500 });
  }
}

export const PATCH = withTracing(
  withAuth(withSecurity(patchHandler, {
    rateLimitKey: 'cost-sheet-templates:update',
    maxRequests: 30,
  })) as any,
  'PATCH /api/cost-sheet-templates/[id]',
);

export const DELETE = withTracing(
  withAuth(withSecurity(deleteHandler, {
    rateLimitKey: 'cost-sheet-templates:delete',
    maxRequests: 20,
  })) as any,
  'DELETE /api/cost-sheet-templates/[id]',
);
