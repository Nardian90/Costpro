/**
 * GLOBAL SETUP E2E — CostPro
 * ============================================================================
 * Propósito (FASE E2E-80):
 *   Muchos tests existentes hacían `test.skip()` silenciosamente porque las
 *   variables E2E_TEST_ADMIN_TOKEN / E2E_TEST_USER_TOKEN / *_ID / *_STORE_ID
 *   nunca se configuraban (ver auditoría: ~150 tests saltados = cobertura real
 *   ~20%). Este global-setup autentica usuarios REALES contra Supabase y
 *   exporta las variables ANTES de que Playwright lance los workers, de modo
 *   que `getAuthHeaders()` / los guards de skip encuentren tokens válidos.
 *
 *   Los workers de Playwright heredan el environment del proceso padre tras
 *   completar el globalSetup, por lo que los process.env definidos aquí
 *   llegan a todos los specs.
 *
 * E2E-RUNNER-ISOLATION (chore/e2e-runner-isolation):
 *   MODO AISLADO (default): provisiona una identidad de ejecución DEDICADA —
 *   usuarios propios + tenant propio + pilotos A/B propios + productos
 *   propios (ver e2e/fixtures/run-env.ts). Dos runners simultáneos (local +
 *   CI) ya no comparten usuario/active_store/cuota/sesión/datos.
 *
 *   MODO LEGACY (E2E_ISOLATION=0): comportamiento compartido original —
 *   usuarios demo fijos + pilotos persistentes por nombre exacto
 *   ('E2E PILOT A/B CostPro', provisionados con
 *   e2e/scripts/provision-pilot-env.cjs).
 *
 * Requisitos:
 *   - Servidor corriendo en localhost:3000 (pm2)
 *   - .env con NEXT_PUBLIC_SUPABASE_URL / ANON_KEY / SERVICE_ROLE_KEY
 *   - Modo legacy: usuarios reales admin@costpro.com / cajero@demo.com y
 *     entorno piloto provisionado. Modo aislado: auto-provisionado.
 *
 * Tokens Supabase duran 1h — la suite completa debe ejecutarse dentro de esa
 * ventana, o relanzar por módulos (los specs nuevos firman sesión propia).
 * ============================================================================
 */
import { config as loadEnv } from 'dotenv';
import { getPilotEnv } from './fixtures/pilot-env';
import { isIsolatedRun, provisionRunEnv } from './fixtures/run-env';
import { assertIsolatedDb } from './fixtures/assert-isolated-db';
import { signInWithRetry } from './fixtures/signin-retry';

loadEnv({ path: './.env' });

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || process.env.ADMIN_EMAIL || 'admin@costpro.com';
const ADMIN_PASS = process.env.E2E_ADMIN_PASS || process.env.ADMIN_PASS || 'costpro123';
const USER_EMAIL = process.env.E2E_USER_EMAIL || 'cajero@demo.com';
const USER_PASS = process.env.E2E_USER_PASS || 'demo123';

// SEC-TS-08: NO hay fallback a tiendas reales. El entorno piloto se resuelve
// por nombre exacto ('E2E PILOT A/B CostPro') y es FAIL-CLOSED (pilot-env.ts).
// Puerto Padre / Tienda Central / Enervida quedan FUERA del banco de pruebas.

export interface SupabaseSession {
  token: string;
  userId: string;
  email: string;
}

async function supabaseSignIn(email: string, password: string): Promise<SupabaseSession> {
  // PILOT-007 · Línea C — reintentos acotados con clasificación (deuda de
  // PILOT-006; mismo tratamiento que session.fixture/auth.fixture/run-env).
  const result = await signInWithRetry({
    supabaseUrl: SUPABASE_URL,
    anonKey: ANON_KEY,
    email,
    password,
    context: 'global-setup.supabaseSignIn',
  });
  if (!result.ok || !result.session) {
    throw new Error(
      `[global-setup] Login falló para ${email} tras ${result.attempts} intento(s) ` +
      `[${result.failure?.kind ?? '?'} · ${result.failure?.code ?? ''}]: ${result.failure?.message ?? ''}`,
    );
  }
  return { token: result.session.access_token, userId: result.session.user_id, email };
}

export default async function globalSetup(): Promise<void> {
  // CP-INFRA-011: NINGUNA operación E2E (sesiones, provisioning, escrituras)
  // antes de que el guard centralizado valide el destino aislado. Fail-closed.
  await assertIsolatedDb();
  console.log('[global-setup] destino validado por el guard de aislamiento (CP-INFRA-011)');

  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    throw new Error('[global-setup] Faltan NEXT_PUBLIC_SUPABASE_URL / ANON_KEY / SERVICE_ROLE_KEY en .env');
  }

  // ── MODO AISLADO (default) — E2E-RUNNER-ISOLATION ──────────────────────
  // Identidad dedicada por ejecución: usuarios + tenant + pilotos + productos
  // propios. provisionRunEnv() exporta TODO el E2E_* env que los workers
  // heredan (mismo contrato de exportación que el modo legacy).
  if (isIsolatedRun()) {
    await provisionRunEnv();
    return;
  }

  // ── MODO LEGACY (E2E_ISOLATION=0) — compartido, comportamiento original ─

  // 1. Sesiones reales (admin + usuario regular)
  const admin = await supabaseSignIn(ADMIN_EMAIL, ADMIN_PASS);
  const user = await supabaseSignIn(USER_EMAIL, USER_PASS);

  process.env.E2E_TEST_ADMIN_TOKEN = admin.token;
  process.env.E2E_TEST_ADMIN_ID = admin.userId;
  process.env.E2E_TEST_USER_TOKEN = user.token;
  process.env.E2E_TEST_USER_ID = user.userId;

  // 2. ENTORNO PILOTO MULTI-TIENDA (SEC-TS-08) — fail-closed:
  //    E2E_TEST_STORE_ID apunta a PILOT STORE A (dedicada), NUNCA al
  //    active_store real del admin (Puerto Padre) ni a Tienda Central.
  const pilot = await getPilotEnv();
  process.env.E2E_TEST_STORE_ID = pilot.storeA.id;
  process.env.E2E_PILOT_STORE_A = pilot.storeA.id;
  process.env.E2E_PILOT_STORE_B = pilot.storeB.id;

  // 3. Producto de referencia DEDICADO dentro de la tienda piloto A (seed
  //    determinista, nunca un producto real de una tienda operativa)
  process.env.E2E_TEST_PRODUCT_ID = pilot.productA;
  // Producto de la tienda piloto B (cross-store: POS-007 y specs de aislamiento)
  process.env.E2E_TEST_FOREIGN_PRODUCT_ID = pilot.productB;

  console.log(
    `[global-setup] (legacy) Sesiones listas — admin=${ADMIN_EMAIL} (${admin.userId.slice(0, 8)}…) ` +
    `user=${USER_EMAIL} (${user.userId.slice(0, 8)}…) store=PILOT A (${pilot.storeA.id.slice(0, 8)}…) ` +
    `pilotB=(${pilot.storeB.id.slice(0, 8)}…) product=${pilot.productA.slice(0, 8)}…`,
  );
}
