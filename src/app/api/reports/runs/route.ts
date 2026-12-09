import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';

export const runtime = 'nodejs';

/**
 * POST /api/reports/runs — PILOT-010 (Línea D).
 * logRun del navegador (INSERT del historial de ejecución con store_id
 * visible) pasa por esta puerta:
 *  · executed_by SIEMPRE de la sesión del servidor (nunca del body).
 *  · store_id se acepta (historial visible por tienda) pero se valida
 *    membresía en servidor — no se puede escribir historial en tiendas ajenas.
 *  · report_definition_id se resuelve del snapshot si viene (opcional).
 *  · La fila de historial se preserva EXACTAMENTE (mismo shape que el INSERT
 *    histórico: report_runs con status completed|failed).
 *  · RLS «Users can insert their own report runs» (executed_by = auth.uid())
 *    como segunda barrera.
 */
const logRunSchema = z.object({
  store_id: uuidLoose,
  report_definition_id: uuidLoose.nullable().optional(),
  parameters_snapshot: z.record(z.string(), z.unknown()).default({}),
  status: z.enum(['completed', 'failed']),
  file_url: z.string().nullable().optional(),
  error_message: z.string().nullable().optional(),
}).strict();

async function postRunHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Origen no permitido', code: 'INVALID_ORIGIN' }, { status: 403 });
  }
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip') || 'unknown';
  const { allowed } = await rateLimit(`reports:runs:${session.user.id}:${clientIp}`, {
    windowMs: 60_000, maxRequests: 60,
  });
  if (!allowed) {
    return NextResponse.json({ error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }, { status: 429 });
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'JSON inválido', code: 'ERR_VALIDATION' }, { status: 400 });
  }
  const parsed = logRunSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Datos inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  const p = parsed.data;

  const db = getSupabaseForSession(session);
  // Membresía en la tienda (o admin global): el historial solo se escribe
  // en el ámbito del usuario.
  const { data: membership } = await db
    .from('user_store_memberships')
    .select('store_id')
    .eq('user_id', session.user.id)
    .eq('store_id', p.store_id)
    .eq('status', 'active')
    .maybeSingle();
  let inScope = !!membership;
  if (!inScope) {
    const { data: profile } = await db.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
    inScope = profile?.role === 'admin' || profile?.role === 'superadmin';
  }
  if (!inScope) {
    return NextResponse.json({ error: 'No tienes acceso a esta tienda', code: 'ERR_STORE_ACCESS' }, { status: 403 });
  }

  const { error } = await db.from('report_runs').insert({
    report_definition_id: p.report_definition_id ?? null,
    executed_by: session.user.id, // SIEMPRE de la sesión
    parameters_snapshot: p.parameters_snapshot,
    status: p.status,
    file_url: p.file_url ?? null,
    error_message: p.error_message ?? null,
    store_id: p.store_id,
  });

  if (error) {
    logger.error('DATABASE', 'REPORT_RUN_LOG_FAILED', {
      storeId: p.store_id, userId: session.user.id, error: error.message,
    });
    // Sin éxito falso: el error es observable por el caller.
    return NextResponse.json(
      { error: 'Error al registrar la ejecución', code: 'ERR_DATABASE', message: error.message },
      { status: 500 },
    );
  }
  return NextResponse.json({ success: true }, { status: 201 });
}

export const POST = withTracing(withAuth(postRunHandler), 'POST /api/reports/runs');
