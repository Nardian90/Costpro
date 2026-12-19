import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { canManageStore } from '@/lib/roles';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { z } from 'zod';

import { uuidLoose } from '@/validation/api-schemas';

/**
 * GET /api/telegram/conversations?store_id=UUID[&contact_id=UUID]
 * Devuelve lista de contactos con último mensaje + unread count.
 * Con contact_id: los mensajes del chat de ese contacto (espejo exacto del
 * contrato de whatsapp/conversations, F6c ADNEGOCIO-GW-F6C-001).
 */
const MESSAGES_COLUMNS = 'id, direction, content, created_at, tokens_used, media_type, caption';

/** 404 de recurso inexistente o ajeno (contrato de la puerta F6b). */
function notFound(): NextResponse {
  return NextResponse.json(
    { error: 'Conversación no encontrada o sin acceso', code: 'ERR_NOT_FOUND' },
    { status: 404 },
  );
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const url = new URL(req.url);
  const storeId = url.searchParams.get('store_id');
  const contactId = url.searchParams.get('contact_id');
  if (!storeId) return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
  if (!canManageStore(session.user, storeId)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  if (contactId) {
    // F6c: mensajes del chat. Scoping de recurso: el contacto debe pertenecer
    // a la tienda del request (404 si es ajeno o no existe). Columnas
    // explícitas de UI — el `raw` JSONB (Update completo de Telegram) nunca
    // viaja al cliente.
    const { data: contact } = await admin
      .from('telegram_contacts')
      .select('id')
      .eq('id', contactId)
      .eq('store_id', storeId)
      .maybeSingle();
    if (!contact) return notFound();

    const { data: messages, error: msgError } = await admin
      .from('telegram_messages')
      .select(MESSAGES_COLUMNS)
      .eq('store_id', storeId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: true })
      .limit(200);

    if (msgError) return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });
    return NextResponse.json({ data: messages || [] });
  }

  const { data: contacts, error } = await admin
    .from('telegram_contacts')
    .select('id, telegram_user_id, username, first_name, last_name, last_contact, is_banned, tags')
    .eq('store_id', storeId)
    .order('last_contact', { ascending: false, nullsFirst: false })
    .limit(100);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Para cada contacto, obtener último mensaje + unread count
  const conversations = await Promise.all(
    (contacts || []).map(async (c) => {
      const { data: lastMsg } = await admin
        .from('telegram_messages')
        .select('content, direction, created_at')
        .eq('contact_id', c.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { count } = await admin
        .from('telegram_messages')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', c.id)
        .eq('direction', 'incoming')
        .eq('read_receipt', false);

      return {
        ...c,
        last_message: lastMsg?.content || '',
        last_message_direction: lastMsg?.direction || 'incoming',
        last_message_at: lastMsg?.created_at || c.last_contact,
        unread_count: count || 0,
      };
    })
  );

  return NextResponse.json({ data: conversations });
}

/**
 * F6c (ADNEGOCIO-GW-F6C-001) — PATCH /api/telegram/conversations
 * Marca como leídos los mensajes entrantes no leídos de un contacto de la
 * tienda (read_receipt: true). Reemplaza el update directo UI→tabla
 * `telegram_messages` de TelegramConversationsView (última escritura paralela
 * del canal Telegram en UI).
 *
 * Contrato idéntico al PATCH de whatsapp/conversations (mismo dominio,
 * canales espejo): { store_id, contact_id } → { data: { updated: N } }.
 */
const markReadSchema = z.object({
  store_id: uuidLoose,
  contact_id: uuidLoose,
});

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'INVALID_ORIGIN' }, { status: 403 });
  }
  const { allowed } = await rateLimit(`tg:conv:patch:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
  if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
  }
  const validated = markReadSchema.safeParse(body);
  if (!validated.success) {
    return NextResponse.json({ ...createApiError('INVALID_DATA'), details: validated.error.format() }, { status: 400 });
  }
  const { store_id: storeId, contact_id: contactId } = validated.data;

  if (!canManageStore(session.user, storeId)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  // Scoping de recurso: el contacto debe existir Y pertenecer a la tienda.
  const { data: contact } = await admin
    .from('telegram_contacts')
    .select('id')
    .eq('id', contactId)
    .eq('store_id', storeId)
    .maybeSingle();
  if (!contact) return notFound();

  // Recuento de filas actualizadas por las que devuelve el propio update
  // (este PostgREST no reporta count en updates — ver nota en la puerta WA).
  const { data: updated, error } = await admin
    .from('telegram_messages')
    .update({ read_receipt: true })
    .eq('store_id', storeId)
    .eq('contact_id', contactId)
    .eq('direction', 'incoming')
    .eq('read_receipt', false)
    .select('id');

  if (error) return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });

  return NextResponse.json({ data: { updated: updated?.length ?? 0 } });
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/telegram/conversations');
export const PATCH = withTracing(withAuth(patchHandler) as any, 'PATCH /api/telegram/conversations');
