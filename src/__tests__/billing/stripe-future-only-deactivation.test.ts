/**
 * ADNEGOCIO-3BR-001 (2026-12-25) — Desactivación Stripe: arquitectura
 * futura, integración NO implementada (corrección de alcance del SDK
 * incorporado por #1905, preservando sus mejoras no dependientes de Stripe).
 *
 * Demuestra, sobre el árbol real:
 *   1. `stripe` YA NO es dependencia directa (package.json) ni está
 *      resuelto en bun.lock.
 *   2. NO existe código de aplicación que cargue el SDK (import/require/
 *      createRequire/import() dinámico).
 *   3. NO existen llamadas de red al proveedor (sin api.stripe.com, sin
 *      cliente SDK).
 *   4. El webhook queda DESHABILITADO incluso con variables de entorno
 *      sintéticas completas (secret key + webhook secret + price ids):
 *      responde 503 de funcionalidad no implementada.
 *   5. NO se producen escrituras en base de datos.
 *   6. NO se modifican planes ni estados de facturación (sin
 *      managed_update_tenant_plan, sin updates de tenants/profiles).
 *   7. Las mejoras de auditoría de #1905 NO dependientes de Stripe siguen
 *      funcionando (health-alerts: writer de auditoría reconciliado — suite
 *      src/__tests__/lib/health-alerts-audit-outcome.test.ts, sin cambios).
 *
 * Los «secrets» son valores sintéticos de prueba: NO hay credenciales reales
 * aquí ni en el diff.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { POST as webhookPOST } from '@/app/api/billing/webhook/route';
import { logger } from '@/lib/logger';

// ─── Helpers: recorrido del árbol src + lecturas de manifiesto ───────────────

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx|mjs|cjs|js)$/.test(name)) acc.push(p);
  }
  return acc;
}

const SRC = join(process.cwd(), 'src');
// Código de APLICACIÓN: se excluyen los propios tests (sus nombres/asserts
// citan los patrones prohibidos, y la misión exige ausencia en el código
// de aplicación, no en las pruebas que lo vigilan).
const srcFiles = walk(SRC).filter(
  f => !f.includes('__tests__') && !/\.(test|spec)\.(ts|tsx|js|mjs)$/.test(f),
);
const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8'));
const lock = readFileSync(join(process.cwd(), 'bun.lock'), 'utf-8');

// ─── 1. El paquete ya no es dependencia ─────────────────────────────────────

describe('Stripe future-only — el SDK NO es dependencia', () => {
  it('package.json: stripe ausente de dependencies/devDependencies/optional', () => {
    expect(pkg.dependencies).not.toHaveProperty('stripe');
    expect(pkg.devDependencies ?? {}).not.toHaveProperty('stripe');
    expect(pkg.optionalDependencies ?? {}).not.toHaveProperty('stripe');
  });

  it('bun.lock: sin resolución del paquete stripe', () => {
    expect(lock).not.toMatch(/"stripe"/);
  });
});

// ─── 2/3. Ninguna carga de SDK ni llamada de red en código de aplicación ─────

describe('Stripe future-only — sin carga de SDK ni llamadas de red', () => {
  it('src/**: sin import/require/import() del SDK (incluye carga CJS con nombre de variable)', () => {
    const offenders: string[] = [];
    for (const f of srcFiles) {
      const src = readFileSync(f, 'utf-8');
      if (
        /from\s+['"]stripe['"]/.test(src) ||
        /\w+\s*\(\s*['"]stripe['"]\s*\)/.test(src) ||
        /import\(\s*['"]stripe['"]\s*\)/.test(src)
      ) {
        offenders.push(f);
      }
    }
    expect(offenders, `archivos que cargarían el SDK: ${offenders.join(', ')}`).toEqual([]);
  });

  it('src/lib/billing/**: sin createRequire (vía CJS de carga de paquetes)', () => {
    const offenders = srcFiles
      .filter(f => f.includes(join('lib', 'billing')))
      .filter(f => /createRequire/.test(readFileSync(f, 'utf-8')));
    expect(offenders).toEqual([]);
  });

  it('src/**: sin llamadas de red al proveedor (api.stripe.com / cliente SDK)', () => {
    const offenders: string[] = [];
    for (const f of srcFiles) {
      const src = readFileSync(f, 'utf-8');
      if (/api\.stripe\.com/.test(src) || /new\s+Stripe\s*\(/.test(src)) {
        offenders.push(f);
      }
    }
    expect(offenders, `archivos con llamadas de red a Stripe: ${offenders.join(', ')}`).toEqual([]);
  });

  it('src/lib/billing/stripe.ts: módulo future-only — todas las operaciones deshabilitadas', () => {
    const src = readFileSync(join(SRC, 'lib', 'billing', 'stripe.ts'), 'utf-8');
    expect(src).toContain('STRIPE_FUTURE_ONLY_DISABLED');
    // Ninguna función puede instanciar el proveedor: no hay cliente.
    expect(src).not.toMatch(/import\(\s*['"]stripe['"]\s*\)/);
    expect(src).not.toMatch(/createRequire/);
    expect(src).not.toMatch(/\w+\s*\(\s*['"]stripe['"]\s*\)/);
  });
});

// ─── 4/5/6. Webhook deshabilitado estructuralmente, sin DB ni planes ─────────

const SYNTHETIC_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_only_synthetic_deactivation_probe',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_only_synthetic_deactivation_probe',
  STRIPE_PRICE_PRO: 'price_test_only_synthetic_pro',
  STRIPE_PRICE_ENTERPRISE: 'price_test_only_synthetic_enterprise',
};

function mkWebhookRequest(payload = '{"id":"evt_deactivation_probe","type":"checkout.session.completed"}') {
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    body: payload,
    headers: { 'stripe-signature': 't=1,v1=synthetic' },
  });
}

describe('POST /api/billing/webhook — fail-closed 503 con env sintéticas', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const [k, v] of Object.entries(SYNTHETIC_ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    vi.spyOn(logger, 'info').mockImplementation(() => {});
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.spyOn(logger, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.restoreAllMocks();
  });

  it('responde 503 de funcionalidad no implementada ANTES de procesar nada', async () => {
    const res = await webhookPOST(mkWebhookRequest() as any);
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ error: expect.stringContaining('not implemented') });
    // Rechazo explícito y auditable, no silencioso.
    expect(logger.info).toHaveBeenCalledWith('BILLING', 'STRIPE_WEBHOOK_DISABLED', expect.anything());
  });

  it('no verifica ni acepta eventos: el mismo resultado con cualquier payload/firma', async () => {
    for (const payload of [
      '{"id":"evt_1","type":"checkout.session.completed"}',
      '{"id":"evt_2","type":"customer.subscription.deleted"}',
      'payload-completamente-invalido',
    ]) {
      const res = await webhookPOST(mkWebhookRequest(payload) as any);
      expect(res.status).toBe(503);
    }
  });

  it('sin escrituras en DB ni cambios de plan: el handler no contiene código de persistencia', () => {
    const routeSrc = readFileSync(join(SRC, 'app', 'api', 'billing', 'webhook', 'route.ts'), 'utf-8');
    // Sin supabase, sin inserts/updates/RPC, sin operaciones de negocio.
    expect(routeSrc).not.toContain('supabase-admin');
    expect(routeSrc).not.toMatch(/\.(insert|update|upsert)\s*\(/);
    expect(routeSrc).not.toContain('managed_update_tenant_plan');
    expect(routeSrc).not.toContain('verifyWebhookSignature');
    expect(routeSrc).not.toMatch(/\.from\(\s*['"](tenants|profiles|audit_logs)['"]/);
    // Sin variables de entorno consultadas: ninguna combinación lo activa.
    expect(routeSrc).not.toMatch(/process\.env/);
  });

  it('checkout y portal: 503 de funcionalidad no implementada antes de cualquier consulta', () => {
    const checkoutSrc = readFileSync(join(SRC, 'app', 'api', 'billing', 'checkout', 'route.ts'), 'utf-8');
    const portalSrc = readFileSync(join(SRC, 'app', 'api', 'billing', 'portal', 'route.ts'), 'utf-8');
    for (const [name, src] of [['checkout', checkoutSrc], ['portal', portalSrc]] as const) {
      expect(src).toContain('503');
      expect(src).not.toMatch(/\.from\(\s*['"](tenants|profiles|audit_logs)['"]/);
      expect(src).not.toContain('managed_update_tenant_plan');
      expect(src).not.toMatch(/new\s+Stripe\s*\(/);
      expect(src, `${name} no debe consultar process.env de Stripe`).not.toMatch(/STRIPE_SECRET_KEY/);
    }
  });
});

// ─── 7. Mejoras de auditoría de #1905 no dependientes de Stripe ──────────────

describe('Stripe future-only — mejoras #1905 preservadas', () => {
  it('health-alerts: la suite de auditoría reconciliada de #1905 sigue intacta', () => {
    // El writer de auditoría de health-alerts (tenants/system_metrics) fue
    // corregido en #1905 SIN depender de Stripe: su suite debe existir y
    // sigue ejecutándose en la misma corrida de Vitest.
    const p = join(SRC, '__tests__', 'lib', 'health-alerts-audit-outcome.test.ts');
    const src = readFileSync(p, 'utf-8');
    expect(src).toContain('audit');
    // El módulo NO fue alterado hacia Stripe: sin SDK.
    expect(readFileSync(join(SRC, 'lib', 'observability', 'health-alerts.ts'), 'utf-8'))
      .not.toMatch(/(from\s+['"]stripe['"]|require\(\s*['"]stripe['"]|import\(\s*['"]stripe['"])/);
  });
});

// ─── Ronda 8 Codex (#1913) «Bind the auth exemption to the inert stub»: la
// exención AUTH_EXEMPT del gate NO es incondicional — si un cambio futuro
// reactiva el procesamiento del webhook sin retirar la exención, el gate
// VUELVE A EXIGIR auth (fail-closed). Verificación REAL: el gate auténtico
// ejecutado contra una copia temporal del árbol con la ruta reactivada. ───
describe('Stripe future-only — exención del gate VINCULADA al stub inerte', () => {
  it('el gate PASA con el stub inerte real (marcador + sin procesamiento)', () => {
    const out = execFileSync('node', [join(process.cwd(), 'scripts', 'ci-gate-ts-checks.js')],
      { encoding: 'utf8', timeout: 120_000 });
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('el gate FALLA si la ruta se reactiva con efectos y sin auth aunque AUTH_EXEMPT siga declarada', () => {
    const base = mkdtempSync(join(tmpdir(), 'gate-neg-'));
    try {
      mkdirSync(join(base, 'scripts'), { recursive: true });
      mkdirSync(join(base, 'src', 'app', 'api', 'billing', 'webhook'), { recursive: true });
      copyFileSync(join(process.cwd(), 'scripts', 'ci-gate-ts-checks.js'), join(base, 'scripts', 'ci-gate-ts-checks.js'));
      // ruta REACTIVADA: procesa eventos (efectos) pero SIN verificación de
      // firma ni auth — el caso exacto del hallazgo
      writeFileSync(join(base, 'src', 'app', 'api', 'billing', 'webhook', 'route.ts'),
        `import { NextResponse } from 'next/server';\n` +
        `export async function POST(req: Request) {\n` +
        `  const supabase = getSupabaseAdmin();\n` +
        `  await supabase.rpc('managed_update_tenant_plan', {});\n` +
        `  return NextResponse.json({ ok: true });\n` +
        `}\n`);
      const out = execFileSync('node', [join(base, 'scripts', 'ci-gate-ts-checks.js')],
        { encoding: 'utf8', timeout: 120_000, cwd: base });
      // si no lanza, el gate debió reportar el fallo del check 5
      expect(out).toContain('missing auth middleware');
    } catch (e) {
      // exit != 0: el gate falla como SE ESPERA ante la ruta reactivada sin auth
      const out = (e as { stdout?: string }).stdout ?? '';
      expect(out).toContain('billing/webhook');
      expect(out).toContain('missing auth middleware');
    }
  });

  it('la exención del gate está VINCULADA en el código fuente (contrato estático)', () => {
    const gate = readFileSync(join(process.cwd(), 'scripts', 'ci-gate-ts-checks.js'), 'utf8');
    expect(gate).toContain('INERT_STUB');
    expect(gate).toContain('WEBHOOK_PROCESSING');
    expect(gate).toContain('isBillingWebhookInert');
    // la exención de AUTH (Check 5) exige el análisis estructural de inercia
    expect(gate).toMatch(/AUTH_EXEMPT\.has\(relOf\(file\)\) && isBillingWebhookInert\(content\)/);
    // las exenciones CSRF/rate-limit (Checks 6-7) quedan VINCULADAS igualmente
    expect(gate).toMatch(/rel !== 'billing\/webhook' \|\| isBillingWebhookInert\(content\)/);
    // el análisis excluye comentarios/cadenas y declaraciones al detectar
    // llamadas ejecutables, y vigila helpers importados (referencias de valor)
    expect(gate).toContain('maskInertText');
    expect(gate).toContain('inertStubReasons');
    expect(gate).toContain('referencia de valor al símbolo importado');
  });
});

// ─── Ronda 9 Codex (#1913) «Bind the exemption to the exact inert route
// shape»: la excepción de webhook SOLO se acepta cuando la ruta es
// ESTRUCTURALMENTE inerte. Conservar el marcador STRIPE_WEBHOOK_DISABLED (en
// un comentario o en una llamada de log) y delegar A LA VEZ el procesamiento
// a un helper importado es un BYPASS que el gate DEBE detectar — además de
// aliases, passthrough e import dinámico. Comentarios, cadenas y
// declaraciones de funciones quedan EXCLUIDOS al detectar llamadas
// ejecutables (texto citado NO es código). El gate ANTERIOR (fe4284d18)
// dejaba pasar estos bypass: la prueba de reproducción está documentada en
// el comentario del commit — con el gate anterior exit=0, con el corregido
// exit=1. ───
describe('Stripe future-only — exención VINCULADA a la inercia ESTRUCTURAL (ronda 9)', () => {
  function runGateOnRoute(routeSource: string): { code: number; out: string } {
    const base = mkdtempSync(join(tmpdir(), 'gate-r9-'));
    try {
      mkdirSync(join(base, 'scripts'), { recursive: true });
      mkdirSync(join(base, 'src', 'app', 'api', 'billing', 'webhook'), { recursive: true });
      copyFileSync(join(process.cwd(), 'scripts', 'ci-gate-ts-checks.js'), join(base, 'scripts', 'ci-gate-ts-checks.js'));
      writeFileSync(join(base, 'src', 'app', 'api', 'billing', 'webhook', 'route.ts'), routeSource);
      try {
        const out = execFileSync('node', [join(base, 'scripts', 'ci-gate-ts-checks.js')],
          { encoding: 'utf8', timeout: 120_000, cwd: base });
        return { code: 0, out };
      } catch (e) {
        return { code: (e as { status?: number }).status ?? 1, out: ((e as { stdout?: string }).stdout ?? '') };
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }

  it('BYPASS (el caso exacto del P2): marcador STRIPE_WEBHOOK_DISABLED en el handler + procesamiento delegado a un helper importado → el gate DETECTA la ruta', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', { reason: 'future-only' });\n` +
      `  await processWebhookEvent(req);\n` +
      `  return NextResponse.json({ received: true });\n` +
      `}\n`);
    // Con el gate ANTERIOR esta ruta salía exit=0 (bypass no detectado);
    // con el corregido DEBE fallar: la ruta ya no es estructuralmente inerte.
    expect(code).not.toBe(0);
    expect(out).toContain('billing/webhook');
    expect(out).toContain('missing auth middleware');
    // y la reactivación también reexpone CSRF y rate limiting
    expect(out).toContain('escritura sin control CSRF');
    expect(out).toContain('sin rate limiting');
  });

  it('marcador SOLO en un comentario + helper importado invocado → el gate DETECTA (el marcador citado no certifica)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `\n` +
      `// STRIPE_WEBHOOK_DISABLED — Stripe es arquitectura futura\n` +
      `export async function POST(req: Request) {\n` +
      `  await processWebhookEvent(req);\n` +
      `  return NextResponse.json({ received: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('ALIAS del helper importado (const handle = processWebhookEvent; handle(req)) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  const handle = processWebhookEvent;\n` +
      `  await handle(req);\n` +
      `  return NextResponse.json({ received: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('LLAMADA INDIRECTA razonable (helper como argumento de Promise.all) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  await Promise.all([processWebhookEvent(req)]);\n` +
      `  return NextResponse.json({ received: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('PASSTHROUGH: export const POST = helper importado (delegación total, sin paréntesis) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      `import { processWebhookHandler } from '@/lib/billing/webhook-processor';\n` +
      `// STRIPE_WEBHOOK_DISABLED — future-only\n` +
      `export const POST = processWebhookHandler;\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('EXCLUSIÓN de comentarios y cadenas: tokens de procesamiento SOLO citados + código inerte → la exención SIGUE (el texto citado no es código ejecutable)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `\n` +
      `// NOTA: la futura implementación usará verifyWebhookSignature/constructEvent.\n` +
      `const NOTA = 'no existe procesamiento: createClient, .from(), managed_update_tenant_plan';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', { nota: NOTA, implemented: false });\n` +
      `  return NextResponse.json(\n` +
      `    { error: 'Stripe webhook not implemented — Stripe is future-only architecture' },\n` +
      `    { status: 503 },\n` +
      `  );\n` +
      `}\n`);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('plantilla \${…}: una llamada REAL dentro de la interpolación de una plantilla es código ejecutable → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  const result = \`processed:\${await processWebhookEvent(req)}\`;\n` +
      `  return NextResponse.json({ result });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('comportamiento AMBIENTAL: marcador + process.env en código ejecutable → el gate DETECTA (la deshabilitación es estructural, no ambiental)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n` +
      `\n` +
      `export async function POST(req: Request) {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  if (process.env.STRIPE_WEBHOOK_ENABLED === 'true') {\n` +
      `    const mod = require('@/lib/billing/webhook-processor');\n` +
      `    await mod.process(req);\n` +
      `  }\n` +
      `  return NextResponse.json({ received: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });
});

// ─── Ronda 10 Codex (#1913) «Reject computed calls before granting the
// webhook exemption»: una llamada EJECUTABLE computada como
// `(globalThis as any)['eval'](…)` no casa con el detector de llamadas
// simples ni con el de dot-member, y el string pasado a eval queda
// enmascarado — el gate aceptaba la ruta como inerte y concedía las
// exenciones de auth/CSRF/rate-limit (Checks 5/6/7) a una ruta que ejecuta
// procesamiento. La corrección detecta ESTRUCTURALMENTE las llamadas
// computadas obj[expr](…) y solo las acepta cuando la raíz ∈ lista cerrada
// de raíces inocuas Y la clave es un LITERAL de cadena (equivalente exacto
// de la llamada dot permitida); ante cualquier destino NO demostrable, la
// exención se RECHAZA (fail-closed). Reproducción antes/después con el
// gate del HEAD anterior (e8da7ac202): el bypass siguiente da exit=0
// (aceptado) en el gate VIEJO y exit=1 (missing auth middleware) en el
// corregido — verificado manualmente en /tmp con copias del gate viejo y
// nuevo antes de codificar estas pruebas. ───
describe('Stripe future-only — llamadas COMPUTADAS: la exención exige destino demostrable (ronda 10)', () => {
  function runGateOnRoute(routeSource: string): { code: number; out: string } {
    const base = mkdtempSync(join(tmpdir(), 'gate-r10-'));
    try {
      mkdirSync(join(base, 'scripts'), { recursive: true });
      mkdirSync(join(base, 'src', 'app', 'api', 'billing', 'webhook'), { recursive: true });
      copyFileSync(join(process.cwd(), 'scripts', 'ci-gate-ts-checks.js'), join(base, 'scripts', 'ci-gate-ts-checks.js'));
      writeFileSync(join(base, 'src', 'app', 'api', 'billing', 'webhook', 'route.ts'), routeSource);
      try {
        const out = execFileSync('node', [join(base, 'scripts', 'ci-gate-ts-checks.js')],
          { encoding: 'utf8', timeout: 120_000, cwd: base });
        return { code: 0, out };
      } catch (e) {
        return { code: (e as { status?: number }).status ?? 1, out: ((e as { stdout?: string }).stdout ?? '') };
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
  // marcador presente en todas las rutas BYPASS: el marcador SOLO no convierte
  // una ruta que delega procesamiento en inerte
  const HEADER = `import { NextResponse } from 'next/server';\n\n/** Webhook de Stripe — deshabilitado (STRIPE_WEBHOOK_DISABLED). */\n`;

  it('1. LLAMADA COMPUTADA DIRECTA: (globalThis as any)[\'eval\'](…) con el marcador presente → el gate DETECTA (el bypass exacto del P2)', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `export async function POST() {\n` +
      `  (globalThis as any)['eval']("processWebhookEvent()");\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('2. ALIAS de globalThis: const g = globalThis; g[\'eval\'](…) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `export async function POST() {\n` +
      `  const g = globalThis;\n` +
      `  g['eval']("processWebhookEvent()");\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('3. eval POR ACCESO CALCULADO directo: globalThis[\'eval\'](…) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `export async function POST() {\n` +
      `  globalThis['eval']("processWebhookEvent()");\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('4. HELPER IMPORTADO con llamada COMPUTADA: const h = { processWebhookEvent }; h[\'processWebhookEvent\'](…) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `export async function POST() {\n` +
      `  const h = { processWebhookEvent };\n` +
      `  h['processWebhookEvent']();\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('5. HELPER llamado mediante ALIAS de identificador: const handle = processWebhookEvent; handle(…) → el gate DETECTA (ronda 9 preservada)', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `import { processWebhookEvent } from '@/lib/billing/webhook-processor';\n` +
      `export async function POST() {\n` +
      `  const handle = processWebhookEvent;\n` +
      `  await handle();\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('6. LLAMADA COMPUTADA DENTRO del handler con interpolación: payload[\'handler\'](req) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `export async function POST(req: Request) {\n` +
      `  const payload: Record<string, unknown> = {};\n` +
      `  (payload['handler'] as (r: Request) => void)(req);\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('7. MARCADOR SOLO EN COMENTARIO + código INERTE (sin llamadas computadas) → la exención SIGUE (el texto citado no es código)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n\n` +
      `/** Webhook deshabilitado — STRIPE_WEBHOOK_DISABLED (fail-closed permanente). */\n` +
      `export async function POST() {\n` +
      `  return NextResponse.json({ error: 'not implemented' }, { status: 503 });\n` +
      `}\n`);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('8. MARCADOR dentro de un LOG + código inerte (el stub real) → la exención SIGUE', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n\n` +
      `export async function POST() {\n` +
      `  logger.info('BILLING', 'STRIPE_WEBHOOK_DISABLED', { implemented: false });\n` +
      `  return NextResponse.json({ error: 'Stripe webhook not implemented' }, { status: 503 });\n` +
      `}\n`);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('9. STUB realmente INERTE (la ruta real del repo) → el gate PASA (sin llamadas computadas ni de otro tipo)', () => {
    const real = readFileSync(
      join(process.cwd(), 'src', 'app', 'api', 'billing', 'webhook', 'route.ts'),
      'utf8',
    );
    const { code, out } = runGateOnRoute(real);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('10. LLAMADA NO EJECUTABLE dentro de STRING: "obj[\'eval\'](x)" citado + código inerte → la exención SIGUE (texto citado ≠ código)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n\n` +
      `/** STRIPE_WEBHOOK_DISABLED */\n` +
      `export async function POST() {\n` +
      `  const note = "no ejecutar: obj['eval'](x) es solo documentación";\n` +
      `  return NextResponse.json({ note }, { status: 503 });\n` +
      `}\n`);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('raíz IMPORTADA usada por acceso computado: logger[\'info\'](…) NO es la forma canónica → el gate DETECTA (regla ronda 9 sobre referencias de valor a símbolos importados, aplicada por el detector de ronda 10)', () => {
    // round 9 ya rechaza cualquier referencia de valor NO canónica a un
    // símbolo importado (delegación/alias); el acceso computado logger[…] es
    // una de ellas — el stub debe usar la forma dot canónica logger.info(…)
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n\n` +
      `/** STRIPE_WEBHOOK_DISABLED */\n` +
      `export async function POST() {\n` +
      `  logger['info']('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  return NextResponse.json({ error: 'not implemented' }, { status: 503 });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('clave COMPUTADA con LITERAL en raíz inocua NO importada: console[\'log\'](…) es el equivalente exacto de la llamada dot permitida → la exención SIGUE (destino demostrable)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n\n` +
      `/** STRIPE_WEBHOOK_DISABLED */\n` +
      `export async function POST() {\n` +
      `  console['log']('STRIPE_WEBHOOK_DISABLED', { implemented: false });\n` +
      `  return NextResponse.json({ error: 'not implemented' }, { status: 503 });\n` +
      `}\n`);
    expect(code).toBe(0);
    expect(out).toContain('All TypeScript security checks PASSED');
  });

  it('clave COMPUTADA NO literal en raíz inocua: logger[nivel](…) → destino NO demostrable → el gate DETECTA (fail-closed)', () => {
    const { code, out } = runGateOnRoute(
      `import { NextResponse } from 'next/server';\n` +
      `import { logger } from '@/lib/logger';\n\n` +
      `/** STRIPE_WEBHOOK_DISABLED */\n` +
      `export async function POST() {\n` +
      `  const nivel = 'info';\n` +
      `  logger[nivel]('BILLING', 'STRIPE_WEBHOOK_DISABLED', {});\n` +
      `  return NextResponse.json({ error: 'not implemented' }, { status: 503 });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });

  it('MÉTODO sobre expresión computada: obj[\'k\'].método(…) → el gate DETECTA', () => {
    const { code, out } = runGateOnRoute(
      HEADER +
      `export async function POST() {\n` +
      `  const obj: Record<string, { run(): void }> = {};\n` +
      `  obj['k'].run();\n` +
      `  return NextResponse.json({ ok: true });\n` +
      `}\n`);
    expect(code).not.toBe(0);
    expect(out).toContain('missing auth middleware');
  });
});
