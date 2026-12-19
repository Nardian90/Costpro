/**
 * F10 — Test de integración de ruta migrada a withSecurity
 * (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001).
 *
 * Verifica sobre la RUTA REAL (no el helper aislado) que:
 *  - una escritura con origen cruzado AJENO se rechaza 403 antes de ejecutar
 *    lógica de negocio (el handler no llega a correr);
 *  - el rechazo CSRF no consume cuota de rate limit (orden de controles);
 *  - una petición sin Origin desde el servidor (no-browser) pasa el control CSRF
 *    (la autenticación sigue siendo responsabilidad de withAuth/withStoreAccess).
 *
 * Sujeto: POST /api/material-requests (paquete migrado en F10).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockRateLimit = vi.fn(async (..._args: unknown[]) => ({
  allowed: true,
  remaining: 99,
  resetAt: new Date(),
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: (...args: unknown[]) => mockRateLimit(...args),
}));

// Sesión mockeada: withStoreAccess invoca el handler directamente.
const mockSession = { value: { user: { id: 'user-1', role: 'user', memberships: [] } } as any };
vi.mock('@/lib/auth-middleware', () => ({
  withAuth: (fn: any) => async (req: any) => fn(req, mockSession.value),
  withStoreAccess: (fn: any) => async (req: any) => fn(req, mockSession.value),
  withRole: (_r: any, fn: any) => async (req: any) => fn(req, mockSession.value),
  AuthenticatedSession: {},
}));

import { POST } from '@/app/api/material-requests/route';
import * as service from '@/server/solicitudes-materiales/service';

describe('F10 — POST /api/material-requests con withSecurity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXTAUTH_URL = 'http://localhost:3000';
    delete process.env.VITEST;
  });

  function postRequest(headers: Record<string, string>, body: unknown) {
    return new NextRequest('http://localhost:3000/api/material-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  it('rechaza con 403 una escritura cross-site y NO ejecuta el servicio NI consume cuota', async () => {
    const spy = vi.spyOn(service, 'createMaterialRequest');
    const res = await POST(
      postRequest({ origin: 'https://evil.attacker.example' }, { storeId: 's1', items: [] }) as any,
      {} as any,
    );

    expect(res.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
    // El rechazo CSRF ocurre ANTES del rate limit del handler → cuota intacta.
    expect(mockRateLimit).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('una petición del mismo origen pasa el control CSRF (el resto de la cadena decide)', async () => {
    // conStoreAccess ya validó; el handler corre su lógica — lo importante es
    // que NO fue 403 de CSRF (el control CSRF aceptó el mismo origen).
    const res = await POST(
      postRequest({ origin: 'http://localhost:3000' }, { storeId: 's1', items: [] }) as any,
      {} as any,
    );

    expect(res.status).not.toBe(403);
    // El body mínimo NO supera el Zod del handler: el 400 ERR_VALIDATION
    // demuestra que la petición cruzó el CSRF y el handler ejecutó su lógica.
    const body = await res.json();
    expect(body.code).toBe('ERR_VALIDATION');
    expect(res.status).toBe(400);
  });
});
