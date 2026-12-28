/**
 * Tests de la clase DISABLED del auditor SEC-003
 * (scripts/audit-route-auth.cjs) — ADNEGOCIO-CI-R38-CLOSEOUT-001.
 *
 * Contexto: la recuperación de GitHub Actions (R-38) expuso que la ruta
 * /api/billing/webhook — stub fail-closed 503 PERMANENTE por decisión del
 * propietario (2026-12-25, Stripe future-only, commit 60abc24b9) — quedó
 * "SIN CLASE" para el auditor cuando la retirada del SDK eliminó los
 * patrones de firma que la clasificaban como WEBHOOK. CI llevaba caída
 * desde 2026-12-20 23:59Z (R-38), por lo que la regresión de clasificación
 * nunca se observó hasta el re-run de verificación del 2026-12-27.
 *
 * La corrección añade la clase DISABLED con DOBLE condición fail-closed:
 * firma estructural EN EL ARCHIVO (503 incondicional + marcador de decisión
 * + sin lectura de cuerpo + sin BD/red) Y entrada documentada en
 * ROUTE_AUTH_DISABLED_ALLOWLIST. Estos tests verifican que la clase NO
 * puede ser burlada: cualquier desviación estructural o documental bloquea.
 *
 * Metodología: fixtures en tmp (repo ficticio), copiando el auditor real a
 * <tmp>/scripts/audit-route-auth.cjs (resuelve src/app/api relativo a su
 * propia ubicación) — nunca toca el árbol real salvo el smoke T0.
 *
 * Casos:
 *   T0  · Smoke del repo REAL: el auditor pasa (PASS, exit 0).
 *   T1  · Stub estructural + entrada documentada → PASS con clase DISABLED.
 *   T2  · Stub estructural SIN entrada en la allowlist → FAIL (SIN CLASE).
 *   T3  · Entrada documentada pero archivo NO es stub (handler plano) →
 *         FAIL (entrada obsoleta / no cumple la firma estructural).
 *   T4  · Stub 503 con marcador que LEE el cuerpo (req.json) → FAIL.
 *   T5  · Stub 503 con marcador con operación de BD/red (.from/fetch/
 *         .execute) → FAIL.
 *   T9  · Stub 503 con llamada RPC de Supabase (P2 Codex #1915: un stub que
 *         ejecuta trabajo de BD antes del 503 NO es un stub) → FAIL.
 *   T6  · Stub 503 SIN marcador "FAIL-CLOSED PERMANENTE" → FAIL.
 *   T7  · Entrada obsoleta: ruta reactivada con wrapper canónico → FAIL
 *         (la entrada exige stub y debe limpiarse).
 *   T8  · Regresión: ruta con wrapper y sin entradas DISABLED → PASS
 *         (la clase WRAPPER sigue funcionando intacta).
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REAL_SCRIPT = resolve(process.cwd(), 'scripts/audit-route-auth.cjs');
const REAL_ROUTE = resolve(process.cwd(), 'src/app/api/billing/webhook/route.ts');

// Stub canónico del repo (copiado del árbol real): 503 incondicional,
// marcador de decisión del propietario, sin cuerpo ni BD/red.
const STUB_OK = readFileSync(REAL_ROUTE, 'utf8');

function makeTree(): string {
  const tmp = mkdtempSync(join(tmpdir(), 'sec003-disabled-'));
  mkdirSync(join(tmp, 'scripts'), { recursive: true });
  mkdirSync(join(tmp, 'src/app/api/billing/webhook'), { recursive: true });
  return tmp;
}

function runAuditor(tmp: string, scriptName = 'audit-route-auth.cjs'): { code: number; out: string } {
  try {
    const out = execFileSync('node', [join(tmp, 'scripts', scriptName)], { encoding: 'utf8' });
    return { code: 0, out };
  } catch (e: unknown) {
    const err = e as { status?: number; stdout?: string };
    return { code: err.status ?? 1, out: err.stdout ?? '' };
  }
}

/** Copia el auditor real a <tmp>/scripts/; con stripEntry=true vacía la
 *  allowlist DISABLED (para el caso T2: stub sin entrada documentada). */
function installAuditor(tmp: string, stripEntry = false): void {
  let text = readFileSync(REAL_SCRIPT, 'utf8');
  if (stripEntry) {
    text = text.replace(
      /const ROUTE_AUTH_DISABLED_ALLOWLIST = \[[\s\S]*?\];/,
      'const ROUTE_AUTH_DISABLED_ALLOWLIST = [];',
    );
    if (/ROUTE_AUTH_DISABLED_ALLOWLIST = \[\];/.test(text) === false) {
      throw new Error('fixture: no se pudo vaciar la allowlist DISABLED del auditor copiado');
    }
  }
  writeFileSync(join(tmp, 'scripts/audit-route-auth.cjs'), text);
}

function writeRoute(tmp: string, content: string, route = 'billing/webhook'): void {
  const dir = join(tmp, 'src/app/api', route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'route.ts'), content);
}

describe('SEC-003 · clase DISABLED del auditor de rutas (fail-closed doble condición)', () => {
  it('T0 · smoke del árbol REAL: el auditor pasa con cobertura completa', () => {
    let out = '';
    let code = 0;
    try {
      out = execFileSync('node', [REAL_SCRIPT], { encoding: 'utf8' });
    } catch (e: unknown) {
      const err = e as { status?: number; stdout?: string };
      code = err.status ?? 1;
      out = err.stdout ?? '';
    }
    expect(code).toBe(0);
    expect(out).toContain('SEC-003 AUDIT: PASS');
    expect(out).toContain('DISABLED 1');
    expect(out).toContain('/api/billing/webhook');
  });

  it('T1 · stub estructural + entrada documentada → PASS con clase DISABLED', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(tmp, STUB_OK);
      const r = runAuditor(tmp);
      expect(r.code).toBe(0);
      expect(r.out).toContain('SEC-003 AUDIT: PASS');
      expect(r.out).toContain('DISABLED 1');
      expect(r.out).not.toContain('HALLAZGOS BLOQUEANTES');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T2 · stub estructural SIN entrada en la allowlist DISABLED → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp, true);
      writeRoute(tmp, STUB_OK);
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('sin entrada en la allowlist DISABLED documentada');
      expect(r.out).toContain('NINGUNA  1');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T3 · entrada documentada pero archivo NO es stub (handler plano) → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(
        tmp,
        `import { NextResponse } from 'next/server';
export async function POST() {
  return NextResponse.json({ ok: true });
}
`,
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('la allowlist documenta este endpoint como stub fail-closed permanente');
      expect(r.out).toContain('NO cumple esa firma estructural');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T4 · stub 503 con marcador que LEE el cuerpo (req.json) → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(
        tmp,
        STUB_OK.replace(
          'async function postHandler(req: NextRequest) {',
          'async function postHandler(req: NextRequest) {\n  const payload = await req.json(); // lectura prohibida en un stub',
        ),
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      // La lectura de cuerpo rompe la firma → SIN CLASE (no DISABLED).
      expect(r.out).toContain('SIN CLASE');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T5 · stub 503 con operación de BD/red (.from/fetch/.execute/.rpc) → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(
        tmp,
        STUB_OK.replace(
          '  logger.info(\'BILLING\', \'STRIPE_WEBHOOK_DISABLED\', {',
          '  await fetch("https://api.example.invalid/ping"); // operación de red prohibida\n  logger.info(\'BILLING\', \'STRIPE_WEBHOOK_DISABLED\', {',
        ),
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('SIN CLASE');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T9 · stub 503 con llamada RPC de Supabase (P2 Codex #1915) → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      // Un stub que primero ejecuta un RPC de BD y luego responde 503 NO es un
      // stub: el handler puede realizar trabajo de base de datos antes del
      // rechazo — la firma estructural debe romperse con .rpc(.
      writeRoute(
        tmp,
        STUB_OK.replace(
          '  logger.info(\'BILLING\', \'STRIPE_WEBHOOK_DISABLED\', {',
          '  await admin.rpc(\'process_event\', { payload: \'x\' }); // RPC de BD prohibido\n  logger.info(\'BILLING\', \'STRIPE_WEBHOOK_DISABLED\', {',
        ),
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('SIN CLASE');
      expect(r.out).toContain('NINGUNA  1');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T6 · stub 503 SIN marcador de decisión "FAIL-CLOSED PERMANENTE" → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(tmp, STUB_OK.replace('FAIL-CLOSED PERMANENTE', 'DESHABILITADO TEMPORAL'));
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('SIN CLASE');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T7 · entrada obsoleta: ruta reactivada con wrapper canónico → FAIL', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp);
      writeRoute(
        tmp,
        `import { withAuth } from '@/lib/auth-middleware';
export const POST = withAuth(async () => Response.json({ ok: true }), { roles: ['admin'] });
`,
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(1);
      expect(r.out).toContain('SEC-003 AUDIT: FAIL');
      expect(r.out).toContain('NO cumple esa firma estructural');
      expect(r.out).toContain('WRAPPER  1');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('T8 · regresión: ruta con wrapper y sin entradas DISABLED → PASS', () => {
    const tmp = makeTree();
    try {
      installAuditor(tmp, true); // allowlist DISABLED vacía: la entrada no debe afectar a rutas normales
      writeRoute(
        tmp,
        `import { withAuth } from '@/lib/auth-middleware';
export const POST = withAuth(async () => Response.json({ ok: true }), { roles: ['admin'] });
`,
      );
      const r = runAuditor(tmp);
      expect(r.code).toBe(0);
      expect(r.out).toContain('SEC-003 AUDIT: PASS');
      expect(r.out).toContain('WRAPPER  1');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
