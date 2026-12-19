/**
 * F10 — Tests unitarios de los controles CSRF y rate limiting
 * (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001).
 *
 * Cobre:
 *  - validateOrigin: origen legítimo / no permitido / ausente / manipulado /
 *    Sec-Fetch-Site cross-site sin Origin / bypass por sufijo space-z.ai exacto
 *    (regresión: includes('space-z.ai') aceptaba evil-space-z.ai.attacker.com).
 *  - withSecurity: orden CSRF→RL (un rechazo CSRF no consume cuota), 403
 *    INVALID_ORIGIN, 429 RATE_LIMITED con Retry-After, aislamiento de cuota
 *    por usuario (usuario de otra tienda no comparte bucket), y que la clave
 *    de limitación NO depende de cabeceras IP controlables por el cliente.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockRateLimit = vi.fn(async (..._args: unknown[]) => ({
  allowed: true,
  remaining: 99,
  resetAt: new Date(),
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: (...args: unknown[]) => mockRateLimit(...args),
}));

import { validateOrigin } from '@/lib/csrf';
import { withSecurity } from '@/lib/with-security';
import type { AuthenticatedSession } from '@/lib/auth-middleware';

// ── Helpers ────────────────────────────────────────────────────────────────
// Copia de seguridad por claves (process.env es de solo-escritura por asignación
// directa en los types del proyecto — restaurar con Object.assign por clave).
const ORIG_ENV: Record<string, string | undefined> = {
  NEXTAUTH_URL: process.env.NEXTAUTH_URL,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  CSRF_ALLOWED_DOMAINS: process.env.CSRF_ALLOWED_DOMAINS,
  NODE_ENV: process.env.NODE_ENV,
};
function restoreEnv() {
  for (const [k, v] of Object.entries(ORIG_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function reqWithHeaders(headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost:3000/api/test', {
    method: 'POST',
    headers,
  });
}

function session(userId: string): AuthenticatedSession {
  return { user: { id: userId, role: 'user' } } as unknown as AuthenticatedSession;
}

// ── validateOrigin ─────────────────────────────────────────────────────────
describe('validateOrigin (CSRF — F10)', () => {
  beforeEach(() => {
    process.env.NEXTAUTH_URL = 'http://localhost:3000';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    process.env.CSRF_ALLOWED_DOMAINS = '.space-z.ai,localhost';
    delete process.env.VITEST; // ejercitar el camino real de producción
    Object.assign(process.env, { NODE_ENV: 'production' });
  });
  afterEach(() => {
    restoreEnv();
  });

  it('acepta el mismo origen que la app', () => {
    expect(validateOrigin(reqWithHeaders({ origin: 'http://localhost:3000' }))).toBe(true);
  });

  it('acepta un dominio configurado explícitamente (sufijo .space-z.ai)', () => {
    expect(validateOrigin(reqWithHeaders({ origin: 'https://app.space-z.ai' }))).toBe(true);
  });

  it('acepta el dominio space-z.ai exacto', () => {
    expect(validateOrigin(reqWithHeaders({ origin: 'https://space-z.ai' }))).toBe(true);
  });

  it('RECHAZA un hostname adversario que CONTIENE la cadena space-z.ai (regresión F10: includes→endsWith)', () => {
    // Antes de F10: hostname.includes('space-z.ai') aceptaba esto.
    expect(validateOrigin(reqWithHeaders({ origin: 'https://evil-space-z.ai.attacker.com' }))).toBe(false);
    expect(validateOrigin(reqWithHeaders({ origin: 'https://space-z.ai.evil.io' }))).toBe(false);
  });

  it('RECHAZA un origen ajeno', () => {
    expect(validateOrigin(reqWithHeaders({ origin: 'https://evil.example.com' }))).toBe(false);
  });

  it('RECHAZA un Origin malformado', () => {
    expect(validateOrigin(reqWithHeaders({ origin: 'http://' }))).toBe(false);
  });

  it('acepta petición sin Origin NI Referer NI Sec-Fetch-Site (cliente no-browser: no porta cookies ambientales)', () => {
    expect(validateOrigin(reqWithHeaders({}))).toBe(true);
  });

  it('acepta petición sin Origin cuyo navegador declara mismo sitio (Sec-Fetch-Site: same-origin)', () => {
    expect(validateOrigin(reqWithHeaders({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(validateOrigin(reqWithHeaders({ 'sec-fetch-site': 'same-site' }))).toBe(true);
    expect(validateOrigin(reqWithHeaders({ 'sec-fetch-site': 'none' }))).toBe(true);
  });

  it('RECHAZA petición sin Origin cuyo navegador declara contexto cross-site (Sec-Fetch-Site)', () => {
    expect(validateOrigin(reqWithHeaders({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
  });

  it('usa Referer como fallback cuando Origin falta', () => {
    expect(validateOrigin(reqWithHeaders({ referer: 'http://localhost:3000/page' }))).toBe(true);
    expect(validateOrigin(reqWithHeaders({ referer: 'https://evil.com/x' }))).toBe(false);
  });
});

// ── withSecurity ───────────────────────────────────────────────────────────
describe('withSecurity (F10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXTAUTH_URL = 'http://localhost:3000';
    delete process.env.VITEST;
    Object.assign(process.env, { NODE_ENV: 'production' });
  });
  afterEach(() => {
    restoreEnv();
  });

  const handler = vi.fn(async (_req: NextRequest, _session: AuthenticatedSession) =>
    NextResponse.json({ ok: true }),
  );

  it('CSRF se evalúa ANTES del rate limit — un rechazo CSRF NO consume cuota', async () => {
    mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
    const wrapped = withSecurity(handler, { rateLimitKey: 'op', maxRequests: 10 });

    const res = await wrapped(
      reqWithHeaders({ origin: 'https://evil.example.com' }),
      session('user-1'),
    );

    expect(res.status).toBe(403);
    expect(mockRateLimit).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('429 con Retry-When al superar el límite — handler no se ejecuta', async () => {
    const reset = new Date(Date.now() + 30_000);
    mockRateLimit.mockResolvedValue({ allowed: false, remaining: 0, resetAt: reset });
    const wrapped = withSecurity(handler, { rateLimitKey: 'op', maxRequests: 10 });

    const res = await wrapped(reqWithHeaders({ origin: 'http://localhost:3000' }), session('user-1'));

    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBeTruthy();
    expect(handler).not.toHaveBeenCalled();
  });

  it('permite pasar bajo el límite y ejecuta el handler', async () => {
    mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
    const wrapped = withSecurity(handler, { rateLimitKey: 'op', maxRequests: 10 });

    const res = await wrapped(reqWithHeaders({ origin: 'http://localhost:3000' }), session('user-1'));

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('la clave de limitación es por USUARIO (sin IP de cabeceras controlables — regresión F10)', async () => {
    mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
    const wrapped = withSecurity(handler, { rateLimitKey: 'op', maxRequests: 10 });

    // El mismo usuario rota X-Forwarded-For en cada petición — la clave NO cambia.
    await wrapped(
      reqWithHeaders({ origin: 'http://localhost:3000', 'x-forwarded-for': '1.1.1.1' }),
      session('user-1'),
    );
    await wrapped(
      reqWithHeaders({ origin: 'http://localhost:3000', 'x-forwarded-for': '2.2.2.2' }),
      session('user-1'),
    );

    const keys = mockRateLimit.mock.calls.map((c) => c[0]);
    expect(keys).toEqual(['op:user-1', 'op:user-1']);
  });

  it('usuarios distintos NO comparten cuota (aislamiento por tienda/usuario)', async () => {
    mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
    const wrapped = withSecurity(handler, { rateLimitKey: 'op', maxRequests: 10 });

    await wrapped(reqWithHeaders({ origin: 'http://localhost:3000' }), session('user-1'));
    await wrapped(reqWithHeaders({ origin: 'http://localhost:3000' }), session('user-2'));

    const keys = mockRateLimit.mock.calls.map((c) => c[0]);
    expect(keys).toEqual(['op:user-1', 'op:user-2']);
  });

  it('sin rateLimitKey aplica SOLO CSRF (el handler conserva su propio RL)', async () => {
    const wrapped = withSecurity(handler);

    const res = await wrapped(reqWithHeaders({ origin: 'http://localhost:3000' }), session('user-1'));

    expect(res.status).toBe(200);
    expect(mockRateLimit).not.toHaveBeenCalled();
  });
});
