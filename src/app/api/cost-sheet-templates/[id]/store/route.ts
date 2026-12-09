import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { costSheetTemplatesCtx, changeTemplateStore } from '@/server/cost-sheet-templates/service';
import { changeTemplateStoreSchema, CostSheetTemplatesError } from '@/server/cost-sheet-templates/contracts';

/**
 * PATCH /api/cost-sheet-templates/[id]/store
 *
 * PILOT-010 (Línea B) — changePublicTemplateStore por la puerta: cambia el
 * ámbito de tienda de una plantilla pública (admin). Gate isAdminLevel;
 * RLS como barrera final.
 *
 * Body: { storeId: string|null } (null = global).
 */
function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/cost-sheet-templates\/([^/]+)\/store/);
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
  const parsed = changeTemplateStoreSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  try {
    await changeTemplateStore(costSheetTemplatesCtx(session), id, parsed.data);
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
    rateLimitKey: 'cost-sheet-templates:store',
    maxRequests: 20,
  })) as any,
  'PATCH /api/cost-sheet-templates/[id]/store',
);
