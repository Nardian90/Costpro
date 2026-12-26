/**
 * R-32 (SEC-005) — withAuth fail-closed ante cliente admin ausente.
 *
 * Defecto original (auth-middleware.ts:137): si SUPABASE_SERVICE_ROLE_KEY
 * no está configurada, withAuth solo emitía un console.warn y continuaba con
 * la sesión degradada (role tomado del JWT sin verificación server-side,
 * memberships vacías). Los wrappers hermanos withRole y withStoreAccess ya
 * devolvían 500 «Servicio de autenticación no disponible» en el mismo
 * escenario — withAuth era el único punto de degradación silenciosa.
 *
 * Fix: misma postura fail-closed que withRole/withStoreAccess — 500
 * «Error de configuración» y el handler NUNCA se ejecuta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  sessionHolder: { current: null as any },
  adminClient: null as any,
  handler: vi.fn(async (_req: unknown, _session: any) => new Response('ok', { status: 200 })),
}));

vi.mock('@/lib/auth', () => ({
  getServerSession: async () => h.sessionHolder.current,
}));

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => h.adminClient,
  getSupabaseAdminClient: async () => h.adminClient,
}));

vi.mock('@/lib/usage-tracker', () => ({
  usage: { apiRequest: vi.fn() },
  maybeFlush: vi.fn(),
}));

vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn(),
}));

vi.mock('@/lib/rls-middleware', () => ({
  activateTenantRLS: vi.fn(async () => {}),
}));

import { withAuth } from '@/lib/auth-middleware';

function makeReq(): NextRequest {
  return new NextRequest('http://localhost:3000/api/r32-probe');
}

function regularSession() {
  return {
    user: { id: 'user-1', email: 'user@demo.com', role: 'clerk' },
    token: 'jwt-token-x',
  };
}

function devBypassSession() {
  return {
    user: { id: 'dev-admin-001', email: 'dev@demo.com', role: 'admin' },
    token: 'dev-token-bypass',
  };
}

describe('R-32 — withAuth fail-closed sin cliente admin', () => {
  beforeEach(() => {
    h.handler.mockClear();
    h.handler.mockImplementation(async () => new Response('ok', { status: 200 }));
    h.adminClient = null;
    h.sessionHolder.current = null;
  });

  it('T1: admin null → 500 «Error de configuración» y el handler NO se ejecuta', async () => {
    h.sessionHolder.current = regularSession();
    const wrapped = withAuth(h.handler);
    const res = await wrapped(makeReq());

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('Error de configuración');
    expect(body.message).toBe('Servicio de autenticación no disponible');
    expect(h.handler).not.toHaveBeenCalled();
  });

  it('T2: admin null + sesión dev-bypass → el bypass NO se ve afectado (handler ejecutado)', async () => {
    h.sessionHolder.current = devBypassSession();
    const wrapped = withAuth(h.handler);
    const res = await wrapped(makeReq());

    expect(res.status).toBe(200);
    expect(h.handler).toHaveBeenCalledTimes(1);
  });

  it('T3: admin presente → camino normal intacto (handler ejecutado con usuario enriquecido desde BD)', async () => {
    h.adminClient = {
      from(table: string) {
        const chain: any = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { role: 'admin', roles: ['admin'] },
            error: null,
          }),
        };
        return chain;
      },
    };
    // Sesión SIN rol en el JWT → fuerza la ruta de consulta completa a
    // profiles (el rol del JWT reutiliza la ruta de deduplicación T4a y no
    // consulta la BD — comportamiento cubierto por otras suites).
    h.sessionHolder.current = {
      user: { id: 'user-1', email: 'user@demo.com' },
      token: 'jwt-token-x',
    };
    const wrapped = withAuth(h.handler);
    const res = await wrapped(makeReq());

    expect(res.status).toBe(200);
    expect(h.handler).toHaveBeenCalledTimes(1);
    const session = h.handler.mock.calls[0][1];
    expect(session.user.role).toBe('admin');
    expect(session.user.roles).toEqual(['admin']);
  });
});
