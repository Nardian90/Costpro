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
 * PATCH /api/reports/definitions/schedule — PILOT-010 (Línea D).
 * saveScheduleConfig del navegador (UPDATE layout = {schedule}) pasa por
 * esta puerta: el layout de la definición se actualiza solo dentro del
 * ámbito autorizado (membresía + RLS «Reports unified» como segunda
 * barrera). El contrato .strict() rechaza identity/created_by forjados.
 */
const scheduleSchema = z.object({
  definition_id: uuidLoose,
  schedule: z.object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly', 'monthly']),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    active: z.boolean(),
  }).strict(),
}).strict();

async function patchScheduleHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Origen no permitido', code: 'INVALID_ORIGIN' }, { status: 403 });
  }
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip') || 'unknown';
  const { allowed } = await rateLimit(`reports:sched:${session.user.id}:${clientIp}`, {
    windowMs: 60_000, maxRequests: 30,
  });
  if (!allowed) {
    return NextResponse.json({ error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }, { status: 429 });
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'JSON inválido', code: 'ERR_VALIDATION' }, { status: 400 });
  }
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Datos inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }
  const p = parsed.data;

  const db = getSupabaseForSession(session);
  // La fila debe ser visible al usuario (RLS) y su tienda debe estar en su
  // ámbito — se lee ANTES de escribir.
  const { data: row } = await db
    .from('report_definitions')
    .select('id, store_id, layout')
    .eq('id', p.definition_id)
    .maybeSingle();
  if (!row) {
    return NextResponse.json({ error: 'Definición no encontrada', code: 'ERR_NOT_FOUND' }, { status: 404 });
  }

  const { data: membership } = await db
    .from('user_store_memberships')
    .select('store_id')
    .eq('user_id', session.user.id)
    .eq('store_id', row.store_id)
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

  // MISMO efecto que el write histórico: layout = { schedule } (el layout
  // completo se reemplaza por el objeto con la programación — comportamiento
  // vigente de saveScheduleConfig preservado).
  const { error } = await db
    .from('report_definitions')
    .update({ layout: { schedule: p.schedule } })
    .eq('id', p.definition_id);

  if (error) {
    logger.error('DATABASE', 'REPORT_SCHEDULE_SAVE_FAILED', {
      definitionId: p.definition_id, userId: session.user.id, error: error.message,
    });
    return NextResponse.json(
      { error: 'Error al guardar la programación', code: 'ERR_DATABASE', message: error.message },
      { status: 500 },
    );
  }
  return NextResponse.json({ success: true }, { status: 200 });
}

export const PATCH = withTracing(withAuth(patchScheduleHandler), 'PATCH /api/reports/definitions/schedule');
