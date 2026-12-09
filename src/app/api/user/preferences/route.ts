import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { logger } from '@/lib/logger';
import { z } from 'zod';

export const runtime = 'nodejs';

/**
 * PUT /api/user/preferences
 *
 * PILOT-010 (ADNEGOCIO-ARCH-INVENTORY-PILOT-010) — Línea C: puerta de datos
 * de preferencias de usuario. Los DOS upserts directos del navegador a
 * `user_preferences` (migración transparente + update() del hook
 * useUserPreferences) pasan por aquí; la tabla queda escrita solo desde el
 * servidor.
 *
 * Contrato:
 *  · user_id NUNCA del body — SIEMPRE de la sesión del servidor.
 *  · Zod .strict(): { key, value } — campos ajenos (incluido user_id
 *    forjado) → 400.
 *  · El upsert corre con el JWT del usuario → RLS «Users can write own
 *    preferences» (user_id = auth.uid()) aplica como segunda barrera.
 *  · Preserva upsert parcial por (user_id, preference_key): PK — el
 *    UPDATE no toca columnas omitidas.
 *
 * El hook conserva lectura directa + Realtime + fallback localStorage
 * (lecturas legítimas, RLS-scoped) — SOLO la escritura se centraliza.
 */

// Whitelist estricta de value: tipos JSONB válidos para preferencias.
// NOT NULL en la tabla (20260703000005): null se rechaza en el borde —
// el upsert histórico del navegador tampoco podía persistirlo (23502).
const preferenceValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
]);

const putPreferencesSchema = z.object({
  key: z.string().min(1).max(200),
  value: preferenceValueSchema,
}).strict();

async function putHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });
  }

  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip') || 'unknown';
  const { allowed } = await rateLimit(`user-prefs:put:${session.user.id}:${clientIp}`, {
    windowMs: 60_000, maxRequests: 60,
  });
  if (!allowed) {
    return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ...createApiError('INVALID_DATA'), code: 'ERR_VALIDATION' }, { status: 400 });
  }

  const parsed = putPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ...createApiError('INVALID_DATA'), code: 'ERR_VALIDATION', details: parsed.error.issues },
      { status: 400 },
    );
  }

  // user_id SIEMPRE de la sesión (nunca del body). El upsert corre con el
  // JWT del usuario → RLS «Users can write own preferences» aplica como
  // segunda barrera fila a fila.
  const db = getSupabaseForSession(session);

  // user_id SIEMPRE de la sesión (nunca del body). RLS re-valida fila a fila.
  const { error } = await db
    .from('user_preferences')
    .upsert({
      user_id: session.user.id,
      preference_key: parsed.data.key,
      preference_value: parsed.data.value as Record<string, unknown> | string | number | boolean | null,
    });

  if (error) {
    logger.error('DATABASE', 'USER_PREFERENCES_PUT_FAILED', {
      key: parsed.data.key,
      userId: session.user.id,
      error: error.message,
    });
    return NextResponse.json(
      { error: 'Database Error', code: 'ERR_DATABASE', message: error.message },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true }, { status: 200 });
}

export const PUT = withTracing(withAuth(putHandler), 'PUT /api/user/preferences');
