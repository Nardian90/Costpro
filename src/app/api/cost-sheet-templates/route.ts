import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { costSheetTemplatesCtx, createTemplate } from '@/server/cost-sheet-templates/service';
import { createTemplateSchema, CostSheetTemplatesError } from '@/server/cost-sheet-templates/contracts';

/**
 * POST /api/cost-sheet-templates
 *
 * PILOT-010 (Línea B) — puerta de datos de plantillas de fichas de costo.
 * Antes el navegador escribía `cost_sheet_templates` directo por Supabase
 * (cost-sheet-template-service.ts ×10). Unifica las dos altas históricas:
 *   · intent='private' → createPrivateTemplate (cualquier autenticado; la
 *     política INSERT vigente fuerza privada propia: type/created_by/store_id
 *     los fija el SERVIDOR desde la sesión).
 *   · intent='public'  → createPublicTemplate (gate isAdminLevel + RLS).
 *
 * Body: { intent: 'private'|'public', name, description?, category?, data,
 *         storeId? } · 201: { data: fila creada } (misma forma que leía el
 *         servicio histórico con .select().single()).
 */
async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Cuerpo de solicitud inválido', code: 'ERR_VALIDATION' },
      { status: 400 },
    );
  }
  const parsed = createTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  try {
    const data = await createTemplate(costSheetTemplatesCtx(session), parsed.data);
    return NextResponse.json({ data });
  } catch (e) {
    if (e instanceof CostSheetTemplatesError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    }
    return NextResponse.json(
      { error: 'Error del servidor', code: 'ERR_UNKNOWN' },
      { status: 500 },
    );
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'cost-sheet-templates:create',
    maxRequests: 20,
  })) as any,
  'POST /api/cost-sheet-templates',
);
