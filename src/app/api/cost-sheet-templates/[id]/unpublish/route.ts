import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { costSheetTemplatesCtx, unpublishTemplate } from '@/server/cost-sheet-templates/service';
import { unpublishTemplateSchema, CostSheetTemplatesError } from '@/server/cost-sheet-templates/contracts';

/**
 * POST /api/cost-sheet-templates/[id]/unpublish
 *
 * PILOT-010 (Línea B) — unpublishTemplate por la puerta: public→private
 * (mismo registro, conservando id/created_by/data). Gate isAdminLevel;
 * RLS como barrera final. Body: {}.
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/cost-sheet-templates\/([^/]+)\/unpublish/);
  return match?.[1] || null;
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido', code: 'ERR_VALIDATION' }, { status: 400 });

  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Cuerpo de solicitud inválido', code: 'ERR_VALIDATION' },
      { status: 400 },
    );
  }
  const parsed = unpublishTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  try {
    await unpublishTemplate(costSheetTemplatesCtx(session), id);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof CostSheetTemplatesError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    return NextResponse.json({ error: 'Error del servidor', code: 'ERR_UNKNOWN' }, { status: 500 });
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'cost-sheet-templates:unpublish',
    maxRequests: 20,
  })) as any,
  'POST /api/cost-sheet-templates/[id]/unpublish',
);
