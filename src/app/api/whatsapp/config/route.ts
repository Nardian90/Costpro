import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { canManageStore } from '@/lib/roles';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import { z } from 'zod';

import { uuidLoose } from '@/validation/api-schemas';
const configSchema = z.object({
  store_id: uuidLoose,
  phone_number: z.string().optional(),
  group_jid: z.string().optional(),
  group_name: z.string().optional(),
  welcome_enabled: z.boolean().optional(),
  welcome_message: z.string().optional(),
  system_prompt: z.string().optional(),
  model_name: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().min(256).max(4096).optional(),
  context_window: z.number().min(1).max(50).optional(),
  is_active: z.boolean().optional(),
  trigger_mode: z.enum(['mention', 'always', 'keyword']).optional(),
  trigger_keywords: z.string().optional(),
  // ── Auto-publish (Phase 2 — parity with Telegram) ──
  auto_publish_enabled: z.boolean().optional(),
  auto_publish_interval_minutes: z.number().int().min(5).max(10080).optional(),
  // ── Publication content (Phase 2 — Vitrina fidelity) ──
  show_price: z.enum(['according_to_storefront', 'show', 'hide']).optional(),
  show_physical_units: z.boolean().optional(),
});

/**
 * Inserta el evento de auditoría de la puerta de configuración de Mensajería
 * (patrón auditSafe de la puerta F6a /api/store-config/*). Política de
 * fallo: el evento es observacional respecto de la operación ya confirmada
 * → no la bloquea, pero NUNCA desaparece en silencio: el fallo queda logueado
 * server-side con acción y actor. F6c (ADNEGOCIO-GW-F6C-001) — antes de esta
 * misión el upsert de `whatsapp_configs` desde la UI no dejaba rastro.
 */
async function auditSafe(
  userId: string | null,
  action: 'whatsapp_config_updated',
  recordId: string | null,
  storeId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    const admin = getSupabaseAdminSafe();
    if (!admin) {
      logger.error('AUDIT', 'WA_CONFIG_AUDIT_SKIPPED', { action, reason: 'SUPABASE_SERVICE_ROLE_KEY no configurada' });
      return;
    }
    const { error } = await admin.from('audit_logs').insert({
      user_id: userId,
      store_id: storeId,
      action,
      table_name: 'whatsapp_configs',
      record_id: recordId,
      metadata,
    });
    if (error) throw error;
  } catch (e) {
    logger.error('AUDIT', 'WA_CONFIG_AUDIT_WRITE_FAILED', {
      action,
      recordId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
    if (!validateOrigin(req)) { return NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403 }); }
  const url = new URL(req.url);
  const storeId = url.searchParams.get('store_id');
  if (!storeId) return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
  if (!canManageStore(session.user, storeId)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  // F6c: `session_data` contiene las credenciales de sesión de WhatsApp
  // (Baileys) del bot de la tienda. Es un secreto de servidor: la respuesta
  // usa un select EXPLÍCITO de todas las columnas EXCEPTO session_data (la
  // sintaxis de exclusión `*,-col` no está soportada por el PostgREST del
  // proyecto — verificado contra la BD aislada). Ningún consumidor de la
  // puerta usa esa columna (el formulario y la sección de auto-publicación
  // editan el resto de los campos).
  const CONFIG_PUBLIC_COLUMNS =
    'id, store_id, phone_number, group_jid, group_name, bot_is_admin, welcome_enabled, ' +
    'welcome_message, system_prompt, model_name, temperature, max_tokens, context_window, ' +
    'is_active, trigger_mode, trigger_keywords, connection_status, last_connected_at, ' +
    'created_at, updated_at, auto_publish_enabled, auto_publish_interval_minutes, ' +
    'last_publish_at, last_product_id, last_publish_status, last_publish_error, ' +
    'show_price, show_physical_units';
  const { data, error } = await admin
    .from('whatsapp_configs')
    .select(CONFIG_PUBLIC_COLUMNS)
    .eq('store_id', storeId)
    .single();
  if (error && error.code !== 'PGRST116') {
    return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });
  }

  return NextResponse.json({ data: data || null });
}

async function putHandler(req: NextRequest, session: AuthenticatedSession) {
    if (!validateOrigin(req)) { return NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403 }); }
  const { allowed } = await rateLimit(`wa:config:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

  const body = await req.json();
  const validated = configSchema.safeParse(body);
  if (!validated.success) {
    return NextResponse.json({ ...createApiError('INVALID_DATA'), details: validated.error.format() }, { status: 400 });
  }

  const { store_id, ...updates } = validated.data;
  if (!canManageStore(session.user, store_id)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }

  // Fail-fast explícito: un PUT sin campos editables no tiene efecto y antes
  // terminaba en un error 500 de PostgREST (SET vacío). 400 con contrato claro.
  if (Object.keys(updates).length === 0) {
    return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  // Upsert: si no existe, crear; si existe, actualizar. El payload solo
  // contiene los campos del contrato Zod — la puerta JAMÁS escribe
  // `session_data`/`connection_status`/`phone_number`/`last_connected_at`
  // (estado del bot gestionado por el servidor). El upsert directo que hacía
  // la UI reescribía la fila completa y podía pisar la sesión del bot con
  // datos obsoletos leídos en el momento de cargar la vista.
  const { data, error } = await admin
    .from('whatsapp_configs')
    .upsert({ store_id, ...updates }, { onConflict: 'store_id' })
    .select('id')
    .single();

  if (error) {
    return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });
  }

  // Auditoría server-side con actor de sesión — solo nombres de campo (los
  // valores de system_prompt/welcome_message son contenido del negocio).
  await auditSafe(session.user.id, 'whatsapp_config_updated', data?.id ?? null, store_id, {
    fields: Object.keys(updates).sort(),
  });

  return NextResponse.json({ data });
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/whatsapp/config');
export const PUT = withTracing(withAuth(putHandler) as any, 'PUT /api/whatsapp/config');
