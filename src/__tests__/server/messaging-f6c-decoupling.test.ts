/**
 * ADNEGOCIO-GW-F6C-001 — Mensajería · invariantes de desacoplamiento de la
 * interfaz y verificación del mapa de consumidores de las 12 vistas espejo.
 *
 * La misión F6c retira las 3 escrituras directas UI→tabla del dominio
 * Mensajería (DATA-ACCESS-MAP §2):
 *   - WhatsAppConversationsView.tsx (read_receipt → whatsapp_messages)
 *   - TelegramConversationsView.tsx (read_receipt → telegram_messages)
 *   - WhatsAppConfigView.tsx (upsert → whatsapp_configs)
 *
 * Todas migran a las puertas existentes del dominio (misma puerta, sin
 * canales nuevos): GET/PATCH /api/{whatsapp,telegram}/conversations y
 * GET/PUT /api/whatsapp/config.
 */

import { describe, it, expect } from 'vitest';

const WA_CONV = 'src/components/views/terminal/views/whatsapp/WhatsAppConversationsView.tsx';
const TG_CONV = 'src/components/views/terminal/views/telegram/TelegramConversationsView.tsx';
const WA_CONFIG = 'src/components/views/terminal/views/whatsapp/WhatsAppConfigView.tsx';
const WA_DASHBOARD = 'src/components/views/terminal/views/whatsapp/WhatsAppDashboardView.tsx';
const WA_GROUP = 'src/components/views/terminal/views/whatsapp/WhatsAppGroupView.tsx';
const WA_INVITATIONS = 'src/components/views/terminal/views/whatsapp/WhatsAppInvitationsView.tsx';

/** Cualquier acceso Supabase en el árbol de vistas de mensajería. */
const SUPABASE_IMPORT = /from ['"]@\/lib\/supabaseClient['"]/;
const SUPABASE_WRITE = /\.from\(['"](whatsapp|telegram)_[a-z]+['"]\)[\s\S]{0,300}?\.(insert|update|upsert|delete)\(/;

async function readSource(path: string): Promise<string> {
  const fs = await import('fs');
  return fs.readFileSync(path, 'utf8');
}

describe('ADNEGOCIO-GW-F6C-001 · las 3 escrituras migradas (desacoplamiento)', () => {
  it('ninguna vista de Mensajería importa supabaseClient NI escribe directo (12/12 fuera del acceso directo)', async () => {
    const fs = await import('fs');
    const dirs = [
      'src/components/views/terminal/views/whatsapp',
      'src/components/views/terminal/views/telegram',
    ];
    for (const dir of dirs) {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.tsx') && !f.endsWith('.ts')) continue;
        const src = fs.readFileSync(`${dir}/${f}`, 'utf8');
        expect(`${dir}/${f}`, `${dir}/${f} no debe importar supabaseClient`).not.toMatch(SUPABASE_IMPORT);
        expect(`${dir}/${f}`, `${dir}/${f} no debe escribir directo en tablas de mensajería`).not.toMatch(SUPABASE_WRITE);
      }
    }
  });

  it('WhatsAppConversationsView consume la puerta: GET lista, GET mensajes y PATCH read_receipt con Authorization', async () => {
    const src = await readSource(WA_CONV);
    expect(src).toContain('`/api/whatsapp/conversations?store_id=${storeId}`');
    expect(src).toContain('`/api/whatsapp/conversations?store_id=${storeId}&contact_id=${contactId}`');
    expect(src).toContain("fetch('/api/whatsapp/conversations', {\n        method: 'PATCH'");
    expect(src).toContain("JSON.stringify({ store_id: storeId, contact_id: contactId })");
    // Todas las llamadas autenticadas (antes el send iba sin header → 401).
    expect(src).not.toMatch(/fetch\((`|')\/api\/(whatsapp|telegram)[^)]*?`?\),?\n\s*\);/);
    expect(src).toContain('Authorization: `Bearer ${token}`');
  });

  it('TelegramConversationsView consume la puerta para mensajes y read_receipt (lista ya la usaba)', async () => {
    const src = await readSource(TG_CONV);
    expect(src).toContain('`/api/telegram/conversations?store_id=${storeId}`');
    expect(src).toContain('`/api/telegram/conversations?store_id=${storeId}&contact_id=${contactId}`');
    expect(src).toContain("fetch('/api/telegram/conversations', {\n        method: 'PATCH'");
    expect(src).toContain("JSON.stringify({ store_id: storeId, contact_id: contactId })");
  });

  it('WhatsAppConfigView guarda por la puerta con SOLO los campos del formulario (nunca reescribe la fila completa)', async () => {
    const src = await readSource(WA_CONFIG);
    expect(src).toContain('`/api/whatsapp/config?store_id=${storeId}`');
    expect(src).toContain("fetch('/api/whatsapp/config', {");
    expect(src).toContain("CONFIG_FORM_FIELDS");
    // El payload se construye por allowlist — jamás spread del objeto config.
    expect(src).not.toContain('upsert({ ...config');
    for (const field of ['session_data', 'connection_status', 'phone_number', 'last_connected_at', 'created_at']) {
      expect(src).not.toContain(`payload.${field}`);
    }
  });
});

describe('ADNEGOCIO-GW-F6C-001 · vistas espejo ya centralizadas: Authorization en todas las llamadas', () => {
  it('WhatsAppDashboardView autentica sus 2 llamadas (metrics + test-bot)', async () => {
    const src = await readSource(WA_DASHBOARD);
    const calls = src.match(/fetch\(/g)?.length ?? 0;
    expect(calls).toBe(2);
    expect((src.match(/Authorization: `Bearer \$\{authToken\}`/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('WhatsAppGroupView autentica su llamada al grupo', async () => {
    const src = await readSource(WA_GROUP);
    expect(src).toContain('Authorization: `Bearer ${authToken}`');
  });

  it('WhatsAppInvitationsView autentica sus 4 llamadas (list/add/import/delete)', async () => {
    const src = await readSource(WA_INVITATIONS);
    const calls = src.match(/fetch\(/g)?.length ?? 0;
    expect(calls).toBe(4);
    expect((src.match(/Authorization: `Bearer \$\{authToken\}`/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
});

describe('ADNEGOCIO-GW-F6C-001 · puertas del dominio: el servidor concentra autorización y scoping', () => {
  it('los PATCH de conversaciones viven en las rutas existentes (sin canal nuevo) con canManageStore + scoping id+tienda', async () => {
    const waRoute = await readSource('src/app/api/whatsapp/conversations/route.ts');
    const tgRoute = await readSource('src/app/api/telegram/conversations/route.ts');
    for (const route of [waRoute, tgRoute]) {
      expect(route).toContain('export const PATCH');
      expect(route).toContain("canManageStore(session.user, storeId)");
      expect(route).toContain(".eq('store_id', storeId)");
      expect(route).toContain(".eq('contact_id', contactId)");
      expect(route).toContain(".eq('direction', 'incoming')");
      expect(route).toContain(".eq('read_receipt', false)");
      expect(route).toContain('ERR_NOT_FOUND');
      expect(route).toContain('validateOrigin(req)');
      expect(route).toContain('rateLimit(');
    }
  });

  it('la puerta de config excluye el secreto de sesión y audita los cambios', async () => {
    const src = await readSource('src/app/api/whatsapp/config/route.ts');
    expect(src).toContain('CONFIG_PUBLIC_COLUMNS');
    expect(src).toContain("'whatsapp_config_updated'");
    expect(src).toContain('auditSafe');
    // Select explícito de columnas públicas: la columna secreta jamás se pide.
    expect(src).not.toMatch(/select\([^)]*session_data/);
    // El PUT nunca acepta estado del bot gestionado por el servidor.
    expect(src).not.toMatch(/session_data: z\./);
  });

  it('las vistas espejo Telegram permanecen centralizadas (sin cambios de acceso)', async () => {
    const fs = await import('fs');
    const tgDir = 'src/components/views/terminal/views/telegram';
    const hub = fs.readFileSync('src/components/views/terminal/views/whatsapp/TelegramHubView.tsx', 'utf8');
    expect(hub).not.toMatch(SUPABASE_IMPORT);
    // Las 5 vistas Telegram consumen puertas con Authorization (contraste del
    // espejo: WhatsApp ya también, tras F6c).
    for (const f of ['TelegramConfigView.tsx', 'TelegramDashboardView.tsx', 'TelegramGroupView.tsx', 'TelegramInvitationsView.tsx']) {
      const src = fs.readFileSync(`${tgDir}/${f}`, 'utf8');
      expect(f).not.toMatch(SUPABASE_IMPORT);
      expect(src).toContain('Authorization: `Bearer ${authToken}`');
    }
  });
});
