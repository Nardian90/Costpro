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
 * Rutas de la puerta de datos de Reportes — PILOT-010 (Línea D).
 * ============================================================================
 * Las 4 escrituras directas del navegador a `report_definitions` /
 * `report_runs` (report-service.ts: saveDefinition/deleteDefinition/
 * logRun/saveScheduleConfig) pasan por aquí:
 *
 *   POST   /api/reports/definitions         → saveDefinition (upsert)
 *   DELETE /api/reports/definitions?id=...   → deleteDefinition
 *   PATCH  /api/reports/definitions/schedule → saveScheduleConfig (layout)
 *   POST   /api/reports/runs                 → logRun (historial visible)
 *
 * Reglas de la puerta (encargo §6):
 *  · created_by/executed_by SIEMPRE de la sesión del servidor — el body
 *    nunca puede fijar la identidad (campo forjado → se sobreescribe;
 *    contrato .strict() lo rechaza).
 *  · store_id se acepta del body (necesario para el historial visible) PERO
 *    se valida membresía/canViewStore en servidor — el usuario no puede
 *    escribir historial en tiendas ajenas.
 *  · El propietario solo puede modificar/eliminar definiciones DENTRO de
 *    su ámbito: la política RLS «Reports unified» (FOR ALL: owner OR
 *    miembro de tienda) aplica como segunda barrera con el JWT del usuario.
 *  · logRun: la fila de historial con store_id se preserva EXACTAMENTE
 *    (mismo comportamiento vigente — /api/reports/generate sigue intacto).
 *  · Los errores del motor NO generan éxito falso en UI: 42501/ errores
 *    → 500 con message; contrato visible.
 *
 * Hallazgo D2 (documentado): el diagnóstico original afirmaba «sin
 * política FOR DELETE → 42501 siempre». VERIFICACIÓN contra la BD viva
 * (producción y E2E): la tabla tiene la política FOR ALL «Reports unified»
 * (owner OR miembro de tienda) que CUBRE DELETE — probe empírica E2E:
 * DELETE de propietario → 204. La migración de política DELETE adicional
 * resulta INNECESARIA (no se crea: cero DDL especulativo).
 */

// ─── Contratos (Zod .strict(): campos ajenos → 400) ──────────────────────

// Tipo del dominio: string no vacío (los tipos de reporte son extensibles —
// formato libre vigente en la tabla y el generador).
const reportTypeSchema = z.string().min(1).max(60);

const dateRangeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const saveReportDefinitionSchema = z.object({
  id: uuidLoose.optional(), // upsert por id (update de plantilla)
  name: z.string().min(1).max(120),
  type: reportTypeSchema,
  filters: z.record(z.string(), z.unknown()).default({}),
  date_range: dateRangeSchema.default({ from: '', to: '' }),
  columns: z.array(z.string()).default([]),
  format: z.enum(['a4', 'letter', 'legal']).optional(),
  layout: z.record(z.string(), z.unknown()).default({}),
  store_id: uuidLoose,
}).strict();

export const deleteReportDefinitionSchema = z.object({
  id: uuidLoose,
}).strict();

export const saveReportScheduleSchema = z.object({
  definition_id: uuidLoose,
  schedule: z.object({
    enabled: z.boolean(),
    frequency: z.enum(['daily', 'weekly', 'monthly']),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    active: z.boolean(),
  }).strict(),
}).strict();

export const logReportRunSchema = z.object({
  store_id: uuidLoose,
  parameters_snapshot: z.record(z.string(), z.unknown()).default({}),
  status: z.enum(['completed', 'failed']),
  file_url: z.string().nullable().optional(),
  error_message: z.string().nullable().optional(),
}).strict();

// ─── Helpers ──────────────────────────────────────────────────────────

const jsonErr = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status });

async function guard(req: NextRequest, session: AuthenticatedSession, bucket: string) {
  if (!validateOrigin(req)) {
    return { res: jsonErr(403, { error: 'Origen no permitido', code: 'INVALID_ORIGIN' }) };
  }
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip') || 'unknown';
  const { allowed } = await rateLimit(`reports:${bucket}:${session.user.id}:${clientIp}`, {
    windowMs: 60_000, maxRequests: 30,
  });
  if (!allowed) {
    return { res: jsonErr(429, { error: 'Demasiadas solicitudes', code: 'RATE_LIMITED' }) };
  }
  return { res: null };
}

/** Membresía/canViewStore en servidor: el usuario solo escribe en su ámbito. */
async function hasStoreAccess(db: ReturnType<typeof getSupabaseForSession>, userId: string, storeId: string): Promise<boolean> {
  const { data } = await db
    .from('user_store_memberships')
    .select('store_id')
    .eq('user_id', userId)
    .eq('store_id', storeId)
    .eq('status', 'active')
    .maybeSingle();
  if (data) return true;
  // Admin global (sin membresía): los admins pueden operar cualquier tienda.
  const { data: profile } = await db.from('profiles').select('role').eq('id', userId).maybeSingle();
  return profile?.role === 'admin' || profile?.role === 'superadmin';
}

// ─── POST /api/reports/definitions (saveDefinition) ────────────────────

async function postDefinitionHandler(req: NextRequest, session: AuthenticatedSession) {
  const g = await guard(req, session, 'defs:post');
  if (g.res) return g.res;

  let body: unknown;
  try { body = await req.json(); } catch {
    return jsonErr(400, { error: 'JSON inválido', code: 'ERR_VALIDATION' });
  }
  const parsed = saveReportDefinitionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonErr(400, { error: 'Datos inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues });
  }
  const p = parsed.data;

  const db = getSupabaseForSession(session);
  if (!(await hasStoreAccess(db, session.user.id, p.store_id))) {
    return jsonErr(403, { error: 'No tienes acceso a esta tienda', code: 'ERR_STORE_ACCESS' });
  }

  // created_by SIEMPRE de la sesión (nunca del body — el contrato .strict()
  // ya lo rechaza si viene; el valor se fija del servidor).
  const payload = {
    ...(p.id ? { id: p.id } : {}),
    name: p.name,
    type: p.type,
    filters: p.filters,
    date_range: p.date_range,
    columns: p.columns,
    ...(p.format ? { format: p.format } : {}),
    layout: p.layout,
    created_by: session.user.id,
    store_id: p.store_id,
  };

  const { data, error } = await db
    .from('report_definitions')
    .upsert(payload)
    .select()
    .single();

  if (error) {
    logger.error('DATABASE', 'REPORT_DEFINITION_SAVE_FAILED', {
      storeId: p.store_id, userId: session.user.id, error: error.message,
    });
    return jsonErr(500, { error: 'Error al guardar la definición', code: 'ERR_DATABASE', message: error.message });
  }
  return NextResponse.json({ definition: data }, { status: 201 });
}

// ─── DELETE /api/reports/definitions?id= (deleteDefinition) ─────────────

async function deleteDefinitionHandler(req: NextRequest, session: AuthenticatedSession) {
  const g = await guard(req, session, 'defs:delete');
  if (g.res) return g.res;

  const id = new URL(req.url).searchParams.get('id');
  const parsed = deleteReportDefinitionSchema.safeParse({ id: id ?? '' });
  if (!parsed.success) {
    return jsonErr(400, { error: 'id requerido (uuid)', code: 'ERR_VALIDATION' });
  }

  const db = getSupabaseForSession(session);
  // Propietario/ámbito: se lee la fila con el JWT del usuario (RLS ya filtra
  // visibilidad) y se verifica store_id ANTES de borrar.
  const { data: row } = await db
    .from('report_definitions')
    .select('id, store_id, created_by')
    .eq('id', parsed.data.id)
    .maybeSingle();
  if (!row) {
    return jsonErr(404, { error: 'Definición no encontrada', code: 'ERR_NOT_FOUND' });
  }
  if (!(await hasStoreAccess(db, session.user.id, row.store_id))) {
    return jsonErr(403, { error: 'No tienes acceso a esta tienda', code: 'ERR_STORE_ACCESS' });
  }

  const { error } = await db.from('report_definitions').delete().eq('id', parsed.data.id);
  if (error) {
    logger.error('DATABASE', 'REPORT_DEFINITION_DELETE_FAILED', {
      id: parsed.data.id, userId: session.user.id, error: error.message,
    });
    return jsonErr(500, { error: 'Error al eliminar la definición', code: 'ERR_DATABASE', message: error.message });
  }
  return NextResponse.json({ success: true, deletedId: parsed.data.id }, { status: 200 });
}

export const POST = withTracing(withAuth(postDefinitionHandler), 'POST /api/reports/definitions');
export const DELETE = withTracing(withAuth(deleteDefinitionHandler), 'DELETE /api/reports/definitions');
