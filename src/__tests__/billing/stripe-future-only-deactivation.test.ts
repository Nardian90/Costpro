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
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, copyFileSync, mkdtempSync } from 'node:fs';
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
    // la exención condicional exige marcador inerte Y ausencia de procesamiento
    expect(gate).toMatch(/AUTH_EXEMPT\.has\(relOf\(file\)\) && INERT_STUB\.test\(content\) && !WEBHOOK_PROCESSING\.test\(content\)/);
  });
});
