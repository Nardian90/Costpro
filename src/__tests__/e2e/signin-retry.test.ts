/**
 * PILOT-007 · Línea C — Tests del clasificador de fallos de sign-in E2E
 * (e2e/fixtures/signin-retry.ts). Lógica PURA: qué se reintenta y qué no.
 *
 * Reglas de la misión §6.1:
 *  · TRANSITORIOS (reintentar): 5xx, red, 400 invalid_credentials (PR #1738).
 *  · PERMANENTES (NO reintentar): usuario inexistente/baneado, email sin
 *    confirmar, validación, 401 invalid_grant, 429.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifySignInFailure, signInWithRetry } from '../../../e2e/fixtures/signin-retry';

const URL_OK = 'https://e2e.supabase.co/auth/v1/token?grant_type=password';

function res(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('classifySignInFailure — clasificación', () => {
  it('HTTP 5xx → transitorio (infraestructura)', () => {
    expect(classifySignInFailure(500, '{"error":"Internal"}').kind).toBe('transient');
    expect(classifySignInFailure(502, '{"error":"Bad Gateway"}').kind).toBe('transient');
    expect(classifySignInFailure(503, 'upstream').kind).toBe('transient');
  });

  it('400 invalid_credentials → transitorio (flake PR #1738: propagación del usuario)', () => {
    const f = classifySignInFailure(400, '{"error":"invalid_credentials","msg":"Invalid credentials"}');
    expect(f.kind).toBe('transient');
    expect(f.code).toBe('invalid_credentials');
  });

  it('400 user_not_found / user_banned / email_not_confirmed → PERMANENTE (no reintentar)', () => {
    expect(classifySignInFailure(400, '{"error":"user_not_found"}').kind).toBe('permanent');
    expect(classifySignInFailure(400, '{"error":"user_banned"}').kind).toBe('permanent');
    expect(classifySignInFailure(400, '{"error":"email_not_confirmed"}').kind).toBe('permanent');
    expect(classifySignInFailure(400, '{"error":"validation_failed"}').kind).toBe('permanent');
  });

  it('401 invalid_grant y 429 → PERMANENTE (reintentar 429 solo agrava el rate limit)', () => {
    expect(classifySignInFailure(401, '{"error":"invalid_grant"}').kind).toBe('permanent');
    expect(classifySignInFailure(429, '{"error":"over_request_rate_limit"}').kind).toBe('permanent');
  });

  it('cuerpo no JSON no rompe la clasificación', () => {
    const f = classifySignInFailure(400, '<html>Bad Request</html>');
    expect(f.kind).toBe('permanent');
    expect(f.message).toContain('Bad Request');
  });
});

describe('signInWithRetry — reintentos acotados', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('éxito inmediato → 1 intento, sin backoff', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      res(200, { access_token: 'tok', refresh_token: 'ref', user: { id: 'u1' } }),
    );
    const result = await signInWithRetry({
      supabaseUrl: 'https://e2e.supabase.co', anonKey: 'anon', email: 'a@b.c', password: 'x',
      context: 'test', fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(1);
    expect(result.session?.access_token).toBe('tok');
    expect(result.session?.refresh_token).toBe('ref');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('invalid_credentials TRANSITORIO → reintenta y ÉXITO en el 2.º intento', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(res(400, { error: 'invalid_credentials' }))
      .mockResolvedValueOnce(res(200, { access_token: 'tok', user: { id: 'u1' } }));
    const result = await signInWithRetry({
      supabaseUrl: 'https://e2e.supabase.co', anonKey: 'anon', email: 'a@b.c', password: 'x',
      context: 'test', fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(2);
  });

  it('PERMANENTE (user_not_found) → falla INMEDIATO sin reintentos', async () => {
    const fetchMock = vi.fn().mockResolvedValue(res(400, { error: 'user_not_found' }));
    const result = await signInWithRetry({
      supabaseUrl: 'https://e2e.supabase.co', anonKey: 'anon', email: 'a@b.c', password: 'x',
      context: 'test', fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(1);
    expect(result.failure?.kind).toBe('permanent');
    expect(result.failure?.code).toBe('user_not_found');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('transitorio AGOTADO → falla tras exactamente 3 intentos con diagnóstico', async () => {
    const fetchMock = vi.fn().mockResolvedValue(res(500, { error: 'Internal' }));
    const result = await signInWithRetry({
      supabaseUrl: 'https://e2e.supabase.co', anonKey: 'anon', email: 'a@b.c', password: 'x',
      context: 'test', fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(3);
    expect(result.failure?.kind).toBe('transient');
    expect(result.failure?.message).toContain('HTTP 500');
  });

  it('error de RED (fetch lanza) → transitorio con reintento', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(res(200, { access_token: 'tok', user: { id: 'u1' } }));
    const result = await signInWithRetry({
      supabaseUrl: 'https://e2e.supabase.co', anonKey: 'anon', email: 'a@b.c', password: 'x',
      context: 'test', fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(2);
  });
});
