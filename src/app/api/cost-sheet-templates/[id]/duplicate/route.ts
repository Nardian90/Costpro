import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { costSheetTemplatesCtx, duplicateTemplate } from '@/server/cost-sheet-templates/service';
import { duplicateTemplateSchema, CostSheetTemplatesError } from '@/server/cost-sheet-templates/contracts';

/**
 * POST /api/cost-sheet-templates/[id]/duplicate
 *
 * PILOT-010 (Línea B) — duplicateTemplate por la puerta: copia «Nombre
 * (Copia)» desde la fuente leída EN SERVIDOR con el JWT del usuario (la RLS
 * de SELECT decide qué fuentes son visibles; la copia hereda type/store_id
 * y created_by = sesión — la política INSERT vigente decide el resto, igual
 * que el flujo histórico). Body: {}.
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/cost-sheet-templates\/([^/]+)\/duplicate/);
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
  const parsed = duplicateTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  try {
    await duplicateTemplate(costSheetTemplatesCtx(session), id);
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
    rateLimitKey: 'cost-sheet-templates:duplicate',
    maxRequests: 20,
  })) as any,
  'POST /api/cost-sheet-templates/[id]/duplicate',
);
