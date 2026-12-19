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
 * GET /api/whatsapp/conversations?store_id=UUID[&contact_id=UUID]
 * Devuelve la lista de conversaciones (contacto + último mensaje + no leídos)
 * o, con contact_id, los mensajes del chat de ese contacto.
 *
 * F6c (ADNEGOCIO-GW-F6C-001): el acceso a datos pasa por el cliente admin del
 * servidor con autorización server-side explícita (canManageStore + scoping
 * store_id/contact_id en el origen). Antes usaba el cliente anónimo del
 * servidor, que bajo RLS (auth.uid() NULL) devolvía 0 filas — la ruta estaba
 * ROTA en producción (H-08 del DATA-ACCESS-MAP) y la vista leía directo desde
 * el navegador. RLS queda como última barrera; la autorización de esta puerta
 * es la defensa primaria (mismo patrón que la ruta espejo de Telegram).
 */
const MESSAGES_COLUMNS = 'id, direction, content, created_at, tokens_used';

/** 404 de recurso inexistente o ajeno (contrato de la puerta F6b). */
function notFound(): NextResponse {
  return NextResponse.json(
    { error: 'Conversación no encontrada o sin acceso', code: 'ERR_NOT_FOUND' },
    { status: 404 },
  );
}

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const { allowed } = await rateLimit(`wa:conv:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
  if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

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
    // GET mensajes de un contacto específico. El contacto debe pertenecer a la
    // tienda del request (scoping de recurso, no solo de consulta).
    const { data: contact } = await admin
      .from('whatsapp_contacts')
      .select('id')
      .eq('id', contactId)
      .eq('store_id', storeId)
      .maybeSingle();
    if (!contact) return notFound();

    // F6c: columnas explícitas de UI — el `raw` JSONB (payload completo del
    // webhook) nunca viaja al cliente.
    const { data, error } = await admin
      .from('whatsapp_messages')
      .select(MESSAGES_COLUMNS)
      .eq('store_id', storeId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: true })
      .limit(200);

    if (error) return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });
    return NextResponse.json({ data: data || [] });
  }

  // GET lista de contactos con último mensaje (lista de conversaciones)
  const { data: contacts, error } = await admin
    .from('whatsapp_contacts')
    .select('id, phone_number, name, push_name, last_contact, is_banned, is_group')
    .eq('store_id', storeId)
    .order('last_contact', { ascending: false, nullsFirst: false })
    .limit(100);

  if (error) return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });

  // Para cada contacto, obtener último mensaje y count no leídos
  const conversations = await Promise.all(
    (contacts || []).map(async (c) => {
      const { data: lastMsg } = await admin
        .from('whatsapp_messages')
        .select('content, direction, created_at')
        .eq('contact_id', c.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { count: unreadCount } = await admin
        .from('whatsapp_messages')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', c.id)
        .eq('direction', 'incoming')
        .eq('read_receipt', false);

      return {
        ...c,
        last_message: lastMsg?.content || '',
        last_message_direction: lastMsg?.direction || 'incoming',
        last_message_at: lastMsg?.created_at || c.last_contact,
        unread_count: unreadCount || 0,
      };
    })
  );

  return NextResponse.json({ data: conversations });
}

/**
 * F6c (ADNEGOCIO-GW-F6C-001) — PATCH /api/whatsapp/conversations
 * Marca como leídos los mensajes entrantes no leídos de un contacto de la
 * tienda (read_receipt: true). Es la única escritura permitida de este campo
 * y reemplaza el update directo UI→tabla `whatsapp_messages` que hacía
 * WhatsAppConversationsView (última escritura paralela del dominio en UI).
 *
 * Contrato: { store_id: uuid, contact_id: uuid } → { data: { updated: N } }
 * Autorización server-side: canManageStore (mismo nivel que el resto de la
 * puerta) + verificación de que el contacto pertenece a la tienda (404 si es
 * ajeno o no existe — fin del éxito silencioso del update directo, que RLS
 * filtraba sin avisar). No se audita: operación de baja criticidad y alta
 * frecuencia (1 por apertura de chat); la auditoría del dominio vive en las
 * operaciones de configuración (ver /api/whatsapp/config PUT).
 */
const markReadSchema = z.object({
  store_id: uuidLoose,
  contact_id: uuidLoose,
});

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'INVALID_ORIGIN' }, { status: 403 });
  }
  const { allowed } = await rateLimit(`wa:conv:patch:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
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

  // Scoping de recurso: el contacto debe existir Y pertenecer a la tienda del
  // request. Un contact_id de otra tienda se reporta como 404 (no 403) para no
  // revelar su existencia — mismo criterio que la puerta de visibilidad F6b.
  const { data: contact } = await admin
    .from('whatsapp_contacts')
    .select('id')
    .eq('id', contactId)
    .eq('store_id', storeId)
    .maybeSingle();
  if (!contact) return notFound();

  // Recuento de filas actualizadas: este PostgREST no reporta count en
  // updates (Content-Range ausente), así que se cuentan las filas que
  // devuelve el propio update (mismo filtro del WHERE — coincidencia exacta).
  const { data: updated, error } = await admin
    .from('whatsapp_messages')
    .update({ read_receipt: true })
    .eq('store_id', storeId)
    .eq('contact_id', contactId)
    .eq('direction', 'incoming')
    .eq('read_receipt', false)
    .select('id');

  if (error) return NextResponse.json(createApiError('UNKNOWN_ERROR'), { status: 500 });

  return NextResponse.json({ data: { updated: updated?.length ?? 0 } });
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/whatsapp/conversations');
export const PATCH = withTracing(withAuth(patchHandler) as any, 'PATCH /api/whatsapp/conversations');
