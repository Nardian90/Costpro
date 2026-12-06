/**
 * PILOT-007 · Línea C — Sign-in con REINTENTOS ACOTADOS y CLASIFICACIÓN.
 * ============================================================================
 * Causa raíz del flake (documentada en PR #1738 y en la deuda de PILOT-006):
 * el password grant de Supabase Auth puede responder `invalid_credentials`
 * de forma TRANSITORIA para credenciales CORRECTAS (propagación del usuario
 * recién creado; eventual consistency de GoTrue), además de 5xx de red.
 * `signInRunUser` (run-env) YA tiene reintentos; esta extensión cubre los
 * TRES puntos restantes de la deuda: `session.fixture.signIn`,
 * `auth.fixture.freshAuthHeaders` y `global-setup.supabaseSignIn`.
 *
 * Reglas de la misión §6.1 (innegociables):
 *  · Reintentar SOLO lo demostrablemente TRANSITORIO: HTTP >= 500, error de
 *    red, o HTTP 400 `invalid_credentials` (el mismo caso del PR #1738).
 *  · NO reintentar errores PERMANENTES: usuario inexistente/baneado, email
 *    sin confirmar, contraseña incorrecta persistente, validación, 401
 *    invalid_grant, 429 (reintentarlo solo agrava el rate limit) — fallo
 *    inmediato con diagnóstico completo.
 *  · Backoff ACOTADO y creciente (500ms · 1500ms), máximo 3 intentos.
 *  · Registro diagnóstico de cada intento (estado/código/latencia).
 *  · NUNCA se reintentAN los tests completos — solo la operación de sign-in.
 */

export type SignInFailureKind = 'transient' | 'permanent';

export interface SignInFailure {
  kind: SignInFailureKind;
  status?: number;
  code?: string;
  message: string;
}

export interface SignInSuccess {
  access_token: string;
  refresh_token?: string;
  user_id: string;
}

/** Clasifica un fallo del password grant (lógica PURA — testeada en unit). */
export function classifySignInFailure(status: number, body: string): SignInFailure {
  let code = '';
  let msg = '';
  try {
    const parsed = JSON.parse(body) as { error_code?: string; msg?: string; message?: string; error?: string };
    code = (parsed.error_code || parsed.error || '').toString();
    msg = (parsed.msg || parsed.message || parsed.error || '').toString();
  } catch {
    msg = body.slice(0, 200);
  }

  // Infraestructura / gateway → transitorio.
  if (status >= 500) {
    return { kind: 'transient', status, code, message: `HTTP ${status} ${msg}` };
  }
  // PR #1738: invalid_credentials TRANSITORIO tras crear el usuario (las
  // credenciales son correctas; la propagación aún no completó). Un fallo
  // PERSISTENTE con credenciales realmente erróneas consume solo ~2s extra
  // de los 2 reintentos y termina lanzando el error original.
  if (status === 400 && code === 'invalid_credentials') {
    return { kind: 'transient', status, code, message: `HTTP 400 invalid_credentials (transitorio posible — PR #1738): ${msg}` };
  }
  // Permanentes: no existe/baneado/pendiente/validación/grant/429.
  return {
    kind: 'permanent',
    status,
    code: code || `http_${status}`,
    message: `HTTP ${status} ${code || ''} ${msg}`.trim(),
  };
}

const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [500, 1500];

export interface SignInRetryResult {
  ok: boolean;
  session?: SignInSuccess;
  /** Presente cuando ok=false: clasificación + diagnóstico completo. */
  failure?: SignInFailure;
  attempts: number;
}

/**
 * Password grant con reintentos acotados y clasificación.
 * `context` solo identifica el llamador en los logs de diagnóstico.
 */
export async function signInWithRetry(opts: {
  supabaseUrl: string;
  anonKey: string;
  email: string;
  password: string;
  context: string;
  fetchImpl?: typeof fetch;
}): Promise<SignInRetryResult> {
  const doFetch = opts.fetchImpl || fetch;
  let lastFailure: SignInFailure | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    attempts = attempt;
    const started = Date.now();
    try {
      const res = await doFetch(`${opts.supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: opts.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: opts.email, password: opts.password }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          access_token: string;
          refresh_token?: string;
          user: { id: string };
        };
        return {
          ok: true,
          session: {
            access_token: data.access_token,
            refresh_token: data.refresh_token,
            user_id: data.user?.id,
          },
          attempts,
        };
      }
      lastFailure = classifySignInFailure(res.status, await res.text());
    } catch (e) {
      // Error de red (fetch lanzó) → transitorio.
      lastFailure = {
        kind: 'transient',
        code: 'network_error',
        message: (e as Error).message || 'error de red',
      };
    }

    const latency = Date.now() - started;
    console.warn(
      `[signin-retry:${opts.context}] intento ${attempt}/${MAX_ATTEMPTS} falló (${lastFailure.kind}, ${latency}ms): ${lastFailure.message}`,
    );

    if (lastFailure.kind === 'permanent') break; // fallo inmediato, sin reintentar
    if (attempt < MAX_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt - 1] ?? 1500));
    }
  }

  return { ok: false, failure: lastFailure ?? { kind: 'permanent', message: 'sin respuesta' }, attempts };
}
