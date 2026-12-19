/**
 * E2E: Messaging Gateway (ADNEGOCIO-GW-F6C-001 — F6c, paquete Mensajería) —
 * STRICT ASSERTIONS sobre las puertas del dominio Mensajería:
 *   - GET/PATCH /api/whatsapp/conversations
 *   - GET/PATCH /api/telegram/conversations
 *   - GET/PUT   /api/whatsapp/config
 *
 * Cobertura (nivel contrato, sin UI):
 *   - 401 sin sesión en TODAS las operaciones (lectura y escritura).
 *   - 400 payloads inválidos (store_id/contact_id ausentes o no-UUID;
 *     PUT config sin campos editables).
 *   - 403 clerk (membresía sin rol de gestión) — espejo del nivel RLS write.
 *   - 404 contacto de otra tienda (scoping de recurso; el mensaje ajeno
 *     queda intacto — fin del éxito silencioso del update directo).
 *   - Round-trip REAL de read_receipt en ambos canales: siembra determinista
 *     (contacto + 2 mensajes entrantes: 1 leído, 1 no leído) → PATCH →
 *     exactamente 1 actualizado → verificación persistida → restauración
 *     exacta (net delta 0).
 *   - Round-trip REAL de whatsapp_configs: la respuesta del GET NUNCA
 *     contiene session_data (secreto de sesión del bot); el PUT actualiza
 *     solo los campos del contrato y NO toca session_data persistido.
 *
 * Entorno: BD aislada CostproE2E (guard fail-closed) + tiendas piloto del run.
 */
import { test, expect } from '@playwright/test';
import {
  signIn, sb, BASE_URL,
  ADMIN_EMAIL, ADMIN_PASS, CLERK_EMAIL, CLERK_PASS,
} from './fixtures/session.fixture';
import { readRunContext } from './fixtures/run-env';

const WA_CONV = '/api/whatsapp/conversations';
const TG_CONV = '/api/telegram/conversations';
const WA_CFG = '/api/whatsapp/config';

let adminToken = '';
let clerkToken = '';
let storeA = '';
let storeB = '';

test.beforeAll(async () => {
  const ctx = readRunContext();
  test.skip(!ctx, 'Requiere modo aislado (E2E_ISOLATION=1 con run provisionado)');
  if (!ctx) return;
  storeA = ctx.pilotStoreA.id;
  storeB = ctx.pilotStoreB.id;

  const admin = await signIn(ADMIN_EMAIL, ADMIN_PASS);
  adminToken = admin.token;
  const clerk = await signIn(CLERK_EMAIL, CLERK_PASS);
  clerkToken = clerk.token;
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

// ── 401 sin sesión ─────────────────────────────────────────────────────────

test.describe('Messaging Gateway — sin sesión → 401', () => {
  const ENDPOINTS: Array<[string, string, unknown]> = [
    ['GET', `${WA_CONV}?store_id=00000000-0000-0000-0000-000000000002`, undefined],
    ['PATCH', WA_CONV, { store_id: '00000000-0000-0000-0000-000000000002', contact_id: '00000000-0000-0000-0000-000000000003' }],
    ['GET', `${TG_CONV}?store_id=00000000-0000-0000-0000-000000000002`, undefined],
    ['PATCH', TG_CONV, { store_id: '00000000-0000-0000-0000-000000000002', contact_id: '00000000-0000-0000-0000-000000000003' }],
    ['GET', `${WA_CFG}?store_id=00000000-0000-0000-0000-000000000002`, undefined],
    ['PUT', WA_CFG, { store_id: '00000000-0000-0000-0000-000000000002', group_name: 'X' }],
  ];

  for (const [method, url, data] of ENDPOINTS) {
    test(`${method} ${url.replace(/^\/api/, '')} sin sesión → 401`, async ({ request }) => {
      const response = await request.fetch(url, { method, data: data as never });
      expect(response.status()).toBe(401);
    });
  }
});

// ── 400 validación de entrada ──────────────────────────────────────────────

test.describe('Messaging Gateway — validación fail-fast → 400', () => {
  test('PATCH conversations sin contact_id → 400', async ({ request }) => {
    const res = await request.patch(WA_CONV, {
      headers: auth(adminToken),
      data: { store_id: storeA },
    });
    expect(res.status()).toBe(400);
  });

  test('PATCH conversations con contact_id no-UUID → 400', async ({ request }) => {
    const res = await request.patch(WA_CONV, {
      headers: auth(adminToken),
      data: { store_id: storeA, contact_id: 'no-es-un-uuid' },
    });
    expect(res.status()).toBe(400);
  });

  test('PUT config sin campos editables → 400 (fail-fast explícito)', async ({ request }) => {
    const res = await request.put(WA_CFG, {
      headers: auth(adminToken),
      data: { store_id: storeA },
    });
    expect(res.status()).toBe(400);
  });
});

// ── 403 autorización (espejo del nivel RLS write) ─────────────────────────

test.describe('Messaging Gateway — autorización → 403', () => {
  test('PATCH conversations siendo clerk (sin rol de gestión) → 403', async ({ request }) => {
    const res = await request.patch(WA_CONV, {
      headers: auth(clerkToken),
      data: { store_id: storeA, contact_id: '00000000-0000-0000-0000-000000000004' },
    });
    expect(res.status()).toBe(403);
  });

  test('PATCH telegram conversations siendo clerk → 403 (contrato espejo)', async ({ request }) => {
    const res = await request.patch(TG_CONV, {
      headers: auth(clerkToken),
      data: { store_id: storeA, contact_id: '00000000-0000-0000-0000-000000000004' },
    });
    expect(res.status()).toBe(403);
  });

  test('PUT config siendo clerk → 403', async ({ request }) => {
    const res = await request.put(WA_CFG, {
      headers: auth(clerkToken),
      data: { store_id: storeA, group_name: 'Clerk no puede' },
    });
    expect(res.status()).toBe(403);
  });
});

// ── 404 scoping de recurso (contacto ajeno) ────────────────────────────────

test.describe('Messaging Gateway — contacto de otra tienda → 404 sin éxito silencioso', () => {
  test('PATCH con contacto de la tienda B y store_id=A → 404 y el mensaje ajeno queda intacto', async ({ request }) => {
    const [foreignContact] = await sb.insert('whatsapp_contacts', [{
      store_id: storeB,
      phone_number: '53999999999',
      name: 'E2E F6C ajeno',
    }]);
    const [foreignMsg] = await sb.insert('whatsapp_messages', [{
      store_id: storeB,
      contact_id: foreignContact.id,
      direction: 'incoming',
      content: 'mensaje ajeno no leído',
      read_receipt: false,
    }]);

    try {
      const res = await request.patch(WA_CONV, {
        headers: auth(adminToken),
        data: { store_id: storeA, contact_id: foreignContact.id },
      });
      expect(res.status()).toBe(404);
      expect((await res.json()).code).toBe('ERR_NOT_FOUND');

      // El mensaje de la tienda B NO fue marcado como leído.
      const [row] = await sb.select('whatsapp_messages', `id=eq.${foreignMsg.id}&select=read_receipt`);
      expect(row.read_receipt).toBe(false);
    } finally {
      await sb.delete('whatsapp_messages', `id=eq.${foreignMsg.id}`);
      await sb.delete('whatsapp_contacts', `id=eq.${foreignContact.id}`);
    }
  });
});

// ── Round-trip REAL read_receipt (WhatsApp) ────────────────────────────────

test.describe('Messaging Gateway — round-trip read_receipt', () => {
  test('PATCH WhatsApp marca EXACTAMENTE los entrantes no leídos del contacto', async ({ request }) => {
    const [contact] = await sb.insert('whatsapp_contacts', [{
      store_id: storeA,
      phone_number: '5311122233',
      name: 'E2E F6C round-trip WA',
    }]);
    await sb.insert('whatsapp_messages', [
      { store_id: storeA, contact_id: contact.id, direction: 'incoming', content: 'ya leído', read_receipt: true },
      { store_id: storeA, contact_id: contact.id, direction: 'incoming', content: 'pendiente', read_receipt: false },
      { store_id: storeA, contact_id: contact.id, direction: 'outgoing', content: 'saliente no se marca', read_receipt: false },
    ]);

    try {
      // Los mensajes del chat se leen por la puerta (columnas de UI, sin raw).
      const chat = await request.get(`${WA_CONV}?store_id=${storeA}&contact_id=${contact.id}`, {
        headers: auth(adminToken),
      });
      expect(chat.status()).toBe(200);
      const chatBody = await chat.json();
      expect(chatBody.data).toHaveLength(3);
      for (const m of chatBody.data) {
        expect(m).not.toHaveProperty('raw');
        expect(m).not.toHaveProperty('session_data');
      }

      // PATCH: exactamente 1 (el entrante no leído).
      const res = await request.patch(WA_CONV, {
        headers: auth(adminToken),
        data: { store_id: storeA, contact_id: contact.id },
      });
      expect(res.status()).toBe(200);
      expect((await res.json()).data.updated).toBe(1);

      // Verificación persistida: 2 leídos (el sembrado + el marcado), el
      // saliente permanece no leído.
      const rows = await sb.select('whatsapp_messages', `contact_id=eq.${contact.id}&select=direction,read_receipt,content`);
      const byContent = Object.fromEntries(rows.map((r: any) => [r.content, r.read_receipt]));
      expect(byContent['ya leído']).toBe(true);
      expect(byContent['pendiente']).toBe(true);
      expect(byContent['saliente no se marca']).toBe(false);
    } finally {
      await sb.delete('whatsapp_messages', `contact_id=eq.${contact.id}`);
      await sb.delete('whatsapp_contacts', `id=eq.${contact.id}`);
    }
  });

  test('PATCH Telegram — contrato espejo exacto sobre telegram_messages', async ({ request }) => {
    const [contact] = await sb.insert('telegram_contacts', [{
      store_id: storeA,
      telegram_user_id: 987654321,
      first_name: 'E2E F6C TG',
    }]);
    const seeded = await sb.insert('telegram_messages', [
      { store_id: storeA, contact_id: contact.id, direction: 'incoming', content: 'tg pendiente', read_receipt: false },
      { store_id: storeA, contact_id: contact.id, direction: 'outgoing', content: 'tg saliente', read_receipt: false },
    ]);

    try {
      // GET mensajes por la puerta (con campos multimedia del contrato Fase T9).
      const chat = await request.get(`${TG_CONV}?store_id=${storeA}&contact_id=${contact.id}`, {
        headers: auth(adminToken),
      });
      expect(chat.status()).toBe(200);
      const chatBody = await chat.json();
      expect(chatBody.data).toHaveLength(2);
      expect(chatBody.data[0]).toHaveProperty('media_type');

      const res = await request.patch(TG_CONV, {
        headers: auth(adminToken),
        data: { store_id: storeA, contact_id: contact.id },
      });
      expect(res.status()).toBe(200);
      expect((await res.json()).data.updated).toBe(1);

      const rows = await sb.select('telegram_messages', `contact_id=eq.${contact.id}&select=direction,read_receipt,content`);
      const byContent = Object.fromEntries(rows.map((r: any) => [r.content, r.read_receipt]));
      expect(byContent['tg pendiente']).toBe(true);
      expect(byContent['tg saliente']).toBe(false);
    } finally {
      await sb.delete('telegram_messages', `contact_id=eq.${contact.id}`);
      await sb.delete('telegram_contacts', `id=eq.${contact.id}`);
    }
  });
});

// ── Round-trip REAL whatsapp_configs (secreto + contrato) ─────────────────

test.describe('Messaging Gateway — whatsapp_configs: secreto fuera del cliente y contrato del PUT', () => {
  test('GET nunca expone session_data; PUT actualiza solo campos del contrato sin tocar el secreto', async ({ request }) => {
    // Estado inicial de la tienda piloto A (restauración exacta).
    const initial = await sb.select('whatsapp_configs', `store_id=eq.${storeA}&select=*`);
    const hadRow = initial.length > 0;

    // Siembra determinista: fila CON session_data (secreto del bot).
    if (!hadRow) {
      await sb.insert('whatsapp_configs', [{
        store_id: storeA,
        group_name: 'E2E F6C original',
        session_data: { creds: 'E2E-SECRET-SESSION' },
        connection_status: 'connected',
      }]);
    }

    try {
      // 1. El GET de la puerta NUNCA devuelve session_data.
      const get1 = await request.get(`${WA_CFG}?store_id=${storeA}`, { headers: auth(adminToken) });
      expect(get1.status()).toBe(200);
      const body1 = await get1.json();
      expect(body1.data).toBeTruthy();
      expect(body1.data).not.toHaveProperty('session_data');
      const originalGroupName: string = body1.data.group_name ?? null;

      // 2. PUT por la puerta con SOLO campos del contrato.
      const put = await request.put(WA_CFG, {
        headers: auth(adminToken),
        data: { store_id: storeA, group_name: 'E2E F6C modificado', is_active: false },
      });
      expect(put.status()).toBe(200);

      // 3. El cambio persistió y el secreto quedó INTACTO en el servidor.
      const [row] = await sb.select('whatsapp_configs', `store_id=eq.${storeA}&select=group_name,is_active,session_data`);
      expect(row.group_name).toBe('E2E F6C modificado');
      expect(row.is_active).toBe(false);
      expect(row.session_data).toBeTruthy();

      // 4. Restauración exacta: el estado inicial de la tienda piloto.
      if (hadRow) {
        const restore: Record<string, unknown> = { store_id: storeA };
        for (const field of ['group_jid', 'group_name', 'welcome_enabled', 'welcome_message', 'system_prompt', 'model_name', 'temperature', 'context_window', 'is_active', 'trigger_mode', 'trigger_keywords', 'max_tokens', 'phone_number']) {
          if (initial[0][field] !== undefined && initial[0][field] !== null) restore[field] = initial[0][field];
        }
        const back = await request.put(WA_CFG, { headers: auth(adminToken), data: restore });
        expect(back.status()).toBe(200);
      } else {
        await sb.delete('whatsapp_configs', `store_id=eq.${storeA}`);
      }
    } finally {
      // Seguridad adicional de restauración si el test falló a mitad.
      if (!hadRow) {
        await sb.delete('whatsapp_configs', `store_id=eq.${storeA}`);
      }
    }
  });

  test('GET conversations de la tienda devuelve solo contactos de esa tienda', async ({ request }) => {
    const [ownContact] = await sb.insert('whatsapp_contacts', [{
      store_id: storeA,
      phone_number: '5344455566',
      name: 'E2E F6C propio',
    }]);
    const [foreignContact] = await sb.insert('whatsapp_contacts', [{
      store_id: storeB,
      phone_number: '5377788899',
      name: 'E2E F6C foráneo',
    }]);

    try {
      const res = await request.get(`${WA_CONV}?store_id=${storeA}`, { headers: auth(adminToken) });
      expect(res.status()).toBe(200);
      const body = await res.json();
      const ids = body.data.map((c: any) => c.id);
      expect(ids).toContain(ownContact.id);
      expect(ids).not.toContain(foreignContact.id);
    } finally {
      await sb.delete('whatsapp_contacts', `id=eq.${ownContact.id}`);
      await sb.delete('whatsapp_contacts', `id=eq.${foreignContact.id}`);
    }
  });
});
