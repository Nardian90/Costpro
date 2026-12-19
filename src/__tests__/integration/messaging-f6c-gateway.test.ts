/**
 * ADNEGOCIO-GW-F6C-001 — Mensajería · tests de integración de las puertas
 * del dominio tras la consolidación F6c:
 *
 *   - PATCH /api/whatsapp/conversations — marcar leídos (read_receipt) del
 *     canal WhatsApp: valida autorización (canManageStore), scoping de
 *     recurso (contacto pertenece a la tienda → 404 si ajeno) y el update
 *     exacto (store_id + contact_id + direction incoming + read_receipt
 *     false). Reemplaza el update directo UI→tabla `whatsapp_messages`.
 *   - PATCH /api/telegram/conversations — contrato espejo exacto del canal
 *     Telegram sobre `telegram_messages`.
 *   - GET /api/whatsapp/conversations?contact_id — mensajes del chat con
 *     columnas de UI (sin `raw` JSONB) y 404 para contacto ajeno.
 *   - GET/PUT /api/whatsapp/config — `session_data` (secreto de sesión del
 *     bot) excluido de la respuesta; el PUT audita server-side.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks (mismo patrón que whatsapp-module.test.ts) ─────────────────────

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: vi.fn(() => null),
}));

vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (handler: any) => handler,
  withRole: (_role: any, handler: any) => handler,
  AuthenticatedSession: {},
}));

vi.mock('@/lib/observability', () => ({
  withTracing: (handler: any) => handler,
}));

vi.mock('@/lib/csrf', () => ({ validateOrigin: () => true }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/api-errors', () => ({
  createApiError: (code: string) => ({ error: code }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// ── Test data ─────────────────────────────────────────────────────────────

const STORE_A = 'a1111111-1111-4111-8111-111111111111';
const STORE_B = 'b2222222-2222-4222-9222-222222222222';
const CONTACT_A = 'c3333333-3333-4333-8333-333333333333';

function makeSession(role: string = 'admin', memberships: any[] = []) {
  return {
    user: { id: 'test-user-001', email: 'test@costpro.test', role, memberships },
    token: 'fake-jwt',
  } as any;
}

function makeRequest(path: string, method = 'GET', body?: Record<string, unknown>) {
  const req = {
    method,
    url: `http://localhost:3000${path}`,
    headers: new Map([
      ['x-forwarded-for', '127.0.0.1'],
      ['content-type', 'application/json'],
      ['origin', 'http://localhost:3000'],
    ]),
    json: async () => body || {},
    text: async () => JSON.stringify(body || {}),
    formData: async () => new FormData(),
  };
  return req as any;
}

/**
 * Builder fluido del cliente admin con espías. El handler de las puertas
 * encadena from(table)[.select().eq()...maybeSingle()] para el scoping del
 * contacto y from(table).update().eq()...select(count) para el update.
 * `tableOverrides` permite afinar la resolución por tabla en el momento de
 * crear la cadena (beforeEach del test concreto).
 */
function makeAdmin(tableOverrides: Record<string, (chain: any) => void> = {}) {
  const calls: Array<{ table: string; chain: any }> = [];

  const from = vi.fn((table: string) => {
    const chain: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      upsert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      insert: vi.fn().mockResolvedValue({ error: null }),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    calls.push({ table, chain });
    const override = tableOverrides[table];
    if (override) override(chain);
    return chain;
  });

  return { from, calls };
}

import { GET as waConversationsGET, PATCH as waConversationsPATCH } from '@/app/api/whatsapp/conversations/route';
import { GET as tgConversationsGET, PATCH as tgConversationsPATCH } from '@/app/api/telegram/conversations/route';
import { GET as waConfigGET, PUT as waConfigPUT } from '@/app/api/whatsapp/config/route';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';

const managerA = [{ store_id: STORE_A, role: 'manager', status: 'active' }];
const managerB = [{ store_id: STORE_B, role: 'manager', status: 'active' }];

beforeEach(() => {
  vi.clearAllMocks();
});

// ── PATCH /api/whatsapp/conversations ────────────────────────────────────

describe('F6c · PATCH /api/whatsapp/conversations (marcar leídos WhatsApp)', () => {
  it('400 — body inválido (sin store_id / contact_id, o uuid no válido)', async () => {
    const res1 = await (waConversationsPATCH as any)(
      makeRequest('/api/whatsapp/conversations', 'PATCH', { store_id: STORE_A }),
      makeSession('manager', managerA),
    );
    expect(res1.status).toBe(400);

    const res2 = await (waConversationsPATCH as any)(
      makeRequest('/api/whatsapp/conversations', 'PATCH', { store_id: 'not-a-uuid', contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res2.status).toBe(400);
  });

  it('403 — sin membresía de gestión sobre la tienda (canManageStore)', async () => {
    const res = await (waConversationsPATCH as any)(
      makeRequest('/api/whatsapp/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]),
    );
    expect(res.status).toBe(403);
  });

  it('404 — el contacto NO pertenece a la tienda del request (scoping de recurso)', async () => {
    const admin = makeAdmin();
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res = await (waConversationsPATCH as any)(
      makeRequest('/api/whatsapp/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(404);
    const notFoundBody = await res.json();
    expect(notFoundBody.code).toBe('ERR_NOT_FOUND');
    // El scoping consulta whatsapp_contacts con id+store_id.
    const contactCall = admin.calls.find(c => c.table === 'whatsapp_contacts');
    expect(contactCall).toBeTruthy();
    expect(contactCall!.chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
  });

  it('200 — update exacto con scoping completo y recuento de filas', async () => {
    const admin = makeAdmin({
      // El scoping del contacto devuelve fila existente.
      whatsapp_contacts: (chain) => {
        chain.maybeSingle = vi.fn().mockResolvedValue({ data: { id: CONTACT_A }, error: null });
      },
      whatsapp_messages: (chain) => {
        // Este PostgREST no reporta count en updates: la puerta cuenta las
        // filas que devuelve el propio update (mismo filtro del WHERE).
        chain.select = vi.fn().mockResolvedValue({ data: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }], error: null });
      },
    });
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res = await (waConversationsPATCH as any)(
      makeRequest('/api/whatsapp/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.updated).toBe(3);

    const msgCall = admin.calls.find(c => c.table === 'whatsapp_messages')!;
    expect(msgCall.chain.update).toHaveBeenCalledWith({ read_receipt: true });
    const eqs = msgCall.chain.eq.mock.calls.map((c: any[]) => c[0]);
    expect(eqs).toEqual(
      expect.arrayContaining(['store_id', 'contact_id', 'direction', 'read_receipt']),
    );
    // Scoping por tienda SIEMPRE presente en el origen del update.
    expect(msgCall.chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
    expect(msgCall.chain.eq).toHaveBeenCalledWith('contact_id', CONTACT_A);
  });
});

// ── PATCH /api/telegram/conversations (contrato espejo) ─────────────────

describe('F6c · PATCH /api/telegram/conversations (contrato espejo exacto)', () => {
  it('400/403 — mismo fail-fast que la puerta WhatsApp', async () => {
    const res400 = await (tgConversationsPATCH as any)(
      makeRequest('/api/telegram/conversations', 'PATCH', { contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res400.status).toBe(400);

    const res403 = await (tgConversationsPATCH as any)(
      makeRequest('/api/telegram/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('manager', managerB),
    );
    expect(res403.status).toBe(403);
  });

  it('404 — contacto ajeno; 200 — update con scoping y recuento', async () => {
    const admin = makeAdmin();
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res404 = await (tgConversationsPATCH as any)(
      makeRequest('/api/telegram/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res404.status).toBe(404);
    const contactCall = admin.calls.find(c => c.table === 'telegram_contacts');
    expect(contactCall!.chain.eq).toHaveBeenCalledWith('store_id', STORE_A);

    const adminOk = makeAdmin({
      telegram_contacts: (chain) => {
        chain.maybeSingle = vi.fn().mockResolvedValue({ data: { id: CONTACT_A }, error: null });
      },
      telegram_messages: (chain) => {
        chain.select = vi.fn().mockResolvedValue({ data: [{ id: 'm1' }], error: null });
      },
    });
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(adminOk as any);

    const res200 = await (tgConversationsPATCH as any)(
      makeRequest('/api/telegram/conversations', 'PATCH', { store_id: STORE_A, contact_id: CONTACT_A }),
      makeSession('manager', managerA),
    );
    expect(res200.status).toBe(200);
    const body = await res200.json();
    expect(body.data.updated).toBe(1);
    const msgCall = adminOk.calls.find(c => c.table === 'telegram_messages')!;
    expect(msgCall.chain.update).toHaveBeenCalledWith({ read_receipt: true });
    expect(msgCall.chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
  });
});

// ── GET /api/whatsapp/conversations?contact_id (mensajes del chat) ───────

describe('F6c · GET /api/whatsapp/conversations?contact_id (mensajes del chat)', () => {
  it('404 — el contacto no pertenece a la tienda', async () => {
    const admin = makeAdmin();
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res = await (waConversationsGET as any)(
      makeRequest(`/api/whatsapp/conversations?store_id=${STORE_A}&contact_id=${CONTACT_A}`),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(404);
  });

  it('200 — columnas de UI sin `raw` y con scoping de tienda', async () => {
    const admin = makeAdmin({
      whatsapp_contacts: (chain) => {
        chain.maybeSingle = vi.fn().mockResolvedValue({ data: { id: CONTACT_A }, error: null });
      },
      whatsapp_messages: (chain) => {
        chain.limit = vi.fn().mockResolvedValue({
          data: [{ id: 'm1', direction: 'incoming', content: 'hola', created_at: '2026-12-19T00:00:00Z', tokens_used: 5 }],
          error: null,
        });
      },
    });
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res = await (waConversationsGET as any)(
      makeRequest(`/api/whatsapp/conversations?store_id=${STORE_A}&contact_id=${CONTACT_A}`),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data[0].content).toBe('hola');

    const msgCall = admin.calls.find(c => c.table === 'whatsapp_messages')!;
    // Columnas explícitas: `raw` (payload completo del webhook) NUNCA se pide.
    const selected = msgCall.chain.select.mock.calls[0][0];
    expect(selected).not.toContain('raw');
    expect(selected).toContain('id');
    expect(selected).toContain('tokens_used');
    // Scoping por tienda en la consulta de mensajes.
    expect(msgCall.chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
  });

  it('403 — clerk sin permisos de gestión sobre la tienda', async () => {
    const res = await (waConversationsGET as any)(
      makeRequest(`/api/whatsapp/conversations?store_id=${STORE_A}`),
      makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]),
    );
    expect(res.status).toBe(403);
  });
});

// ── GET /api/whatsapp/config (secreto de sesión excluido) ────────────────

describe('F6c · GET /api/whatsapp/config — session_data nunca viaja al cliente', () => {
  it('la respuesta nunca incluye session_data (select explícito de columnas públicas)', async () => {
    const admin = makeAdmin({
      whatsapp_configs: (chain) => {
        chain.single = vi.fn().mockResolvedValue({
          data: { id: 'cfg1', store_id: STORE_A, group_name: 'Grupo', welcome_enabled: true },
          error: null,
        });
      },
    });
    vi.mocked(getSupabaseAdminSafe).mockReturnValueOnce(admin as any);

    const res = await (waConfigGET as any)(
      makeRequest(`/api/whatsapp/config?store_id=${STORE_A}`),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).not.toHaveProperty('session_data');
    // Select explícito: la columna secreta JAMÁS se pide (la sintaxis de
    // exclusión `*,-col` no está soportada por el PostgREST del proyecto).
    const selected = admin.calls[0].chain.select.mock.calls[0][0];
    expect(selected).not.toContain('session_data');
    expect(selected).toContain('group_name');
    expect(selected).toContain('auto_publish_enabled');
  });
});

// ── PUT /api/whatsapp/config (auditoría server-side + fail-fast) ─────────

describe('F6c · PUT /api/whatsapp/config — auditoría con actor de sesión', () => {
  it('inserta audit_logs con action whatsapp_config_updated tras el upsert', async () => {
    const insertSpy = vi.fn().mockResolvedValue({ error: null });
    const admin = makeAdmin({
      audit_logs: (chain) => {
        chain.insert = insertSpy;
      },
      whatsapp_configs: (chain) => {
        chain.single = vi.fn().mockResolvedValue({ data: { id: 'cfg-1' }, error: null });
      },
    });
    // El handler consulta el admin client dos veces (upsert y auditoría) —
    // el mock debe persistir, no ser de una sola llamada.
    vi.mocked(getSupabaseAdminSafe).mockReturnValue(admin as any);

    const res = await (waConfigPUT as any)(
      makeRequest('/api/whatsapp/config', 'PUT', {
        store_id: STORE_A,
        group_name: 'Grupo de Ventas',
        is_active: true,
      }),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(200);
    expect(insertSpy).toHaveBeenCalledTimes(1);
    const event = insertSpy.mock.calls[0][0];
    expect(event.action).toBe('whatsapp_config_updated');
    expect(event.user_id).toBe('test-user-001');
    expect(event.store_id).toBe(STORE_A);
    expect(event.table_name).toBe('whatsapp_configs');
    // Solo nombres de campo en metadata (sin valores del negocio).
    expect(event.metadata.fields).toEqual(['group_name', 'is_active']);
  });

  it('400 — PUT sin campos editables (fail-fast explícito)', async () => {
    const res = await (waConfigPUT as any)(
      makeRequest('/api/whatsapp/config', 'PUT', { store_id: STORE_A }),
      makeSession('manager', managerA),
    );
    expect(res.status).toBe(400);
  });

  it('403 — sin membresía de gestión sobre la tienda', async () => {
    const res = await (waConfigPUT as any)(
      makeRequest('/api/whatsapp/config', 'PUT', { store_id: STORE_A, is_active: true }),
      makeSession('clerk', [{ store_id: STORE_A, role: 'clerk', status: 'active' }]),
    );
    expect(res.status).toBe(403);
  });
});
