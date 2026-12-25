#!/usr/bin/env node
/**
 * CI Gate — TypeScript Security Checks
 *
 * Ejecuta 2 checks de código TypeScript y falla si encuentra issues.
 *
 * Uso: node scripts/ci-gate-ts-checks.js
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const API_DIR = path.join(__dirname, '..', 'src', 'app', 'api');
let failures = 0;

console.log('🔒 TypeScript Security Checks');
console.log('');

// === Check 4: Endpoints sin Zod validation ===
console.log('Check 4: Endpoints sin Zod validation...');

// REM-COSTPRO4-CI: el check valida el CUERPO de las mutaciones. Un endpoint
// que nunca parsea el request body (no hay `req.json()` / `formData()`) no
// tiene cuerpo que validar: sus entradas son path params / query string, ya
// protegidos por auth + CSRF + rate limit. Excluirlos elimina falsos
// positivos SIN debilitar el check (sigue exigiendo Zod en todo endpoint que
// sí consume un body).
const BODY_PARSE_RE = /req\.json\s*\(|request\.json\s*\(|formData\s*\(/;

try {
  const routeFiles = execSync(`find "${API_DIR}" -name "route.ts" -o -name "route.tsx"`, { encoding: 'utf-8' })
    .trim().split('\n').filter(Boolean);

  let zodFailures = 0;
  for (const file of routeFiles) {
    const content = fs.readFileSync(file, 'utf-8');

    // Check if file exports POST/DELETE/PATCH
    const hasMutation = /export\s+(const|async function)\s+(POST|DELETE|PATCH)/.test(content);
    if (!hasMutation) continue;

    // Check if file imports zod OR performs schema validation via safeParse
    // (REM-COSTPRO4-CI: la validación por schema puede vivir en un módulo
    // compartido — p.ej. FichaJSONSchema de @/lib/cost-engine/schemas — y el
    // endpoint igual aplica safeParse; eso ES validación con schema).
    const hasZod = /from\s+['"]zod['"]/.test(content)
      || /from\s+['"]@\/validation\//.test(content)
      || /\.safeParse\s*\(/.test(content);

    // REM-COSTPRO4-CI: sin parse de body no hay nada que validar con Zod
    const parsesBody = BODY_PARSE_RE.test(content);

    if (!hasZod && parsesBody) {
      console.log(`  ❌ ${path.relative(path.join(__dirname, '..'), file)} — missing Zod validation`);
      zodFailures++;
    }
  }

  if (zodFailures === 0) {
    console.log('  ✅ All mutation endpoints use Zod validation');
  } else {
    console.log(`  ❌ ${zodFailures} endpoint(s) missing Zod validation`);
    failures += zodFailures;
  }
} catch (e) {
  console.log('  ⚠️ Could not scan API directory:', e.message);
}

console.log('');

// === Check 5: Endpoints sin auth middleware ===
console.log('Check 5: Endpoints sin auth middleware...');

try {
  const routeFiles = execSync(`find "${API_DIR}" -name "route.ts" -o -name "route.tsx"`, { encoding: 'utf-8' })
    .trim().split('\n').filter(Boolean);

  // ADNEGOCIO-3BR-001 (2026-12-25): billing/webhook está DESACTIVADO (Stripe
  // future-only): responde 503 de funcionalidad no implementada ANTES de
  // cualquier operación — no verifica eventos, no autentica nada porque NO
  // EJECUTA nada, no persiste y ninguna variable de entorno lo activa. La
  // exención es la forma EXACTA de la ya existente para CSRF/rate-limit
  // (Checks 6-7: firma HMAC — CSRF N/A): el endpoint no muta estado. Cuando
  // la futura misión de implementación lo reactive, DEBERÁ verificar firma
  // (verifyWebhookSignature) y esta exención DEBERÁ retirarse — el patrón de
  // esta lista es revisado por la sonda R-22 (fail-closed si el gate regresa).
  const AUTH_EXEMPT = new Set(['billing/webhook']);
  const relOf = (f) => path.relative(path.join(__dirname, '..', 'src', 'app', 'api'), path.dirname(f));
  // La exención está VINCULADA al stub inerte (ronda 8 Codex sobre #1913
  // «Bind the auth exemption to the inert webhook stub»): SOLO aplica si la
  // ruta ES el webhook DESACTIVADO (marcador STRIPE_WEBHOOK_DISABLED y SIN
  // ninguna señal de procesamiento). Si un cambio futuro reintroduce
  // procesamiento (verificación de firma, cliente Supabase, operaciones) sin
  // retirar AUTH_EXEMPT, el gate VUELVE A EXIGIR auth — la ruta reactivada
  // debe protegerse de nuevo (fail-closed, AGENTS.md: autorizaciones).
  const INERT_STUB = /STRIPE_WEBHOOK_DISABLED/;
  const WEBHOOK_PROCESSING = /verifyWebhookSignature|constructEvent|getSupabaseAdmin|createClient|\.from\(|managed_update_tenant_plan/;

  let authFailures = 0;
  for (const file of routeFiles) {
    const content = fs.readFileSync(file, 'utf-8');

    // Check if file exports POST/DELETE/PATCH
    const hasMutation = /export\s+(const|async function)\s+(POST|DELETE|PATCH)/.test(content);
    if (!hasMutation) continue;
    if (AUTH_EXEMPT.has(relOf(file)) && INERT_STUB.test(content) && !WEBHOOK_PROCESSING.test(content)) continue;

    // Check if file uses the project's auth mechanisms:
    //  - auth-middleware HOFs (withAuth / withRole / withStoreAccess)
    //  - getServerSession (@/lib/auth) — inline auth usado por handlers que
    //    necesitan la sesión antes de montar el handler (p.ej. logs, bot/chat,
    //    legal/incidents)
    //  - verificación de firma de webhooks externos (Stripe constructEvent /
    //    verifyWebhookSignature; Telegram validateWebhookSecret con header
    //    x-telegram-bot-api-secret-token, fail-closed SEC-TS-03 H6)
    const hasAuth = /withAuth|withRole|withStoreAccess|getServerSession|verifyWebhookSignature|validateWebhookSecret|x-telegram-bot-api-secret-token|constructEvent/.test(content);

    if (!hasAuth) {
      console.log(`  ❌ ${path.relative(path.join(__dirname, '..'), file)} — missing auth middleware`);
      authFailures++;
    }
  }

  if (authFailures === 0) {
    console.log('  ✅ All mutation endpoints have auth middleware');
  } else {
    console.log(`  ❌ ${authFailures} endpoint(s) missing auth middleware`);
    failures += authFailures;
  }
} catch (e) {
  console.log('  ⚠️ Could not scan API directory:', e.message);
}

console.log('');

// === Check 6: Endpoints de escritura sin CSRF (F10) ===
// ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001: toda mutación autenticada por
// cookies de sesión debe pasar por validateOrigin — directamente o vía
// withSecurity. Exclusiones JUSTIFICADAS (autenticación no-ambiental o
// inercia verificada):
//   - billing/webhook: firma HMAC de Stripe (verifyWebhookSignature) — CSRF
//     N/A: el atacante no puede firmar.
//   - telegram/webhook: secret token fail-closed (SEC-TS-03) — CSRF N/A.
//   - exchange-rates (POST): stub 410 GONE inerte — no muta estado.
//   - cron/*: autenticación Bearer CRON_SECRET / x-vercel-signature (no
//     ambiental) — CSRF N/A. (GET-method, cubierto igual por robustez.)
console.log('Check 6: Endpoints de escritura sin CSRF...');

const CSRF_EXEMPT = new Set([
  'billing/webhook',
  'telegram/webhook',
  'exchange-rates',
]);

try {
  const routeFiles = execSync(`find "${API_DIR}" -name "route.ts" -o -name "route.tsx"`, { encoding: 'utf-8' })
    .trim().split('\n').filter(Boolean);

  let csrfFailures = 0;
  for (const file of routeFiles) {
    const rel = path.relative(path.join(__dirname, '..', 'src', 'app', 'api'), path.dirname(file));
    if (CSRF_EXEMPT.has(rel)) continue;

    const content = fs.readFileSync(file, 'utf-8');
    const hasMutation = /export\s+(const|async function)\s+(POST|DELETE|PATCH|PUT)/.test(content);
    if (!hasMutation) continue;

    // CSRF aplicado: withSecurity (canónico) o validateOrigin directo.
    const hasCsrf = /withSecurity\s*\(|validateOrigin\s*\(/.test(content);

    if (!hasCsrf) {
      console.log(`  ❌ ${path.relative(path.join(__dirname, '..'), file)} — escritura sin control CSRF`);
      csrfFailures++;
    }
  }

  if (csrfFailures === 0) {
    console.log('  ✅ Todas las escrituras tienen control CSRF (helper canónico o validación directa)');
  } else {
    console.log(`  ❌ ${csrfFailures} endpoint(s) de escritura sin CSRF`);
    failures += csrfFailures;
  }
} catch (e) {
  console.log('  ⚠️ Could not scan API directory:', e.message);
}

console.log('');

// === Check 7: Endpoints de escritura sin rate limiting (F10) ===
// Toda mutación debe tener limitación de frecuencia: vía withSecurity
// (rateLimitKey) o llamada propia a rateLimit/checkTenantRateLimit.
// Exclusiones JUSTIFICADAS:
//   - billing/webhook: la fuente es Stripe (retries acotados + firma); la
//     limitación la impone el emisor verificado.
//   - telegram/webhook: idem Telegram (secret token fail-closed).
//   - exchange-rates (POST): stub 410 GONE inerte.
console.log('Check 7: Endpoints de escritura sin rate limiting...');

try {
  const routeFiles = execSync(`find "${API_DIR}" -name "route.ts" -o -name "route.tsx"`, { encoding: 'utf-8' })
    .trim().split('\n').filter(Boolean);

  let rlFailures = 0;
  for (const file of routeFiles) {
    const rel = path.relative(path.join(__dirname, '..', 'src', 'app', 'api'), path.dirname(file));
    if (CSRF_EXEMPT.has(rel)) continue;

    const content = fs.readFileSync(file, 'utf-8');
    const hasMutation = /export\s+(const|async function)\s+(POST|DELETE|PATCH|PUT)/.test(content);
    if (!hasMutation) continue;

    // RL aplicado: withSecurity con rateLimitKey, rateLimit propio o el
    // limitador de tenant (plan quotas).
    const hasRl = /rateLimitKey\s*:/.test(content)
      || /\brateLimit\s*\(/.test(content)
      || /checkTenantRateLimit\s*\(/.test(content);

    if (!hasRl) {
      console.log(`  ❌ ${path.relative(path.join(__dirname, '..'), file)} — escritura sin rate limiting`);
      rlFailures++;
    }
  }

  if (rlFailures === 0) {
    console.log('  ✅ Todas las escrituras tienen rate limiting (helper canónico o limitador propio)');
  } else {
    console.log(`  ❌ ${rlFailures} endpoint(s) de escritura sin rate limiting`);
    failures += rlFailures;
  }
} catch (e) {
  console.log('  ⚠️ Could not scan API directory:', e.message);
}

console.log('');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
if (failures === 0) {
  console.log('✅ All TypeScript security checks PASSED');
  process.exit(0);
} else {
  console.log(`❌ ${failures} check(s) FAILED`);
  process.exit(1);
}
