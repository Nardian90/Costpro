import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

/**
 * ADNEGOCIO-OPEN-PR-BLOCKERS-RESOLUTION-001 (2026-12-24) — P2 Codex sobre la
 * sonda R-27 de `scripts/quality/risk-scan.mjs`:
 *   «Verify that cron authorization is actually enforced» — comprobar que
 *   aparece `verifyCronAuthorization` NO demuestra que el resultado se
 *   respete; una ruta que llame al helper y siga de largo pasaría la sonda de
 *   presencia y R-27 quedaría «cerrado» con autorización muerta.
 *
 * ADNEGOCIO-FINAL-SECURITY-STRIPE-RELEASE-001 (2026-12-25) — ronda 5 de Codex
 * sobre el PR #1904:
 *   P2-A «Ignore quoted text when detecting an auth rejection»: una cadena
 *   como console.warn('return { status: 401 }') NO es una denegación — el
 *   texto citado (cadenas/comentarios) jamás puede satisfacer un chequeo
 *   estructural (la sonda ahora usa un léxico mínimo inert/readable).
 *   P2-B «Treat explicit-false conditions as disabled realtime branches»:
 *   if (flag === false) e if (flag !== true) son ramas DESHABILITADAS — el
 *   attach de Socket.IO dentro de ellas debe reportarse como inseguro.
 *
 * Este test reproduce los defectos señalados y verifica la sonda CORREGIDA de
 * forma adversaria: ejecuta el risk-scan REAL (mismo código de producción,
 * sin mocks) contra árboles de fixtures controlados mediante RISK_SCAN_REPO:
 *
 *   Caso 0 (real):    el repo real pasa la sonda (autorización efectiva viva).
 *   Caso A (fixture): rutas correctas (sintéticas) → sonda VERDE.
 *   Caso B (defecto Codex): helper llamado, resultado IGNORADO → ROJA.
 *   Caso C:           guarda presente pero sin rechazo 401/403 → ROJA.
 *   Caso D:           rechazo DESPUÉS de la operación protegida → ROJA.
 *   Caso E:           guarda solo en un COMENTARIO → ROJA (los comentarios
 *                     no son código).
 *   Caso G/H/I/I2/I3/J/K (rondas 2-4): 401 en rama ajena, bandera sin gatear,
 *                     derivación en comentario, attach fuera de la rama
 *                     habilitada, attach incondicional, 401 anidado, política
 *                     invertida → todas ROJA.
 *   Caso L/M/M2/L2 (ronda 5 P2-A): «return { status: 401 }» CITADO en un
 *                     console.warn, «disabled» citado en un log y comentario
 *                     con return → ROJA; la denegación REAL con cadenas
 *                     decorativas ruidosas → VERDE (control positivo).
 *   Caso N/N2/N3/N4/N5 (ronda 5 P2-B): if (flag === false) { attach } e
 *                     if (flag !== true) { attach } → ROJA (rama deshabilitada
 *                     explícita); if (flag === false) {log} else {attach} e
 *                     if (flag === true) { attach } → VERDE (legítimas);
 *                     bandera mencionada SOLO en una cadena + attach
 *                     incondicional → ROJA.
 *
 * La cobertura es del MECANISMO de la sonda, no del texto actual del repo.
 */

const REPO = path.resolve(__dirname, '..', '..', '..');
const SCANNER = path.join(REPO, 'scripts', 'quality', 'risk-scan.mjs');

/** Ejecuta el risk-scan REAL contra `repoRoot` (o el repo real si es null). */
function runProbe(repoRoot: string | null): { r27: { ok: boolean; risk_still_open?: boolean; note: string } } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (repoRoot) env.RISK_SCAN_REPO = repoRoot;
  else delete env.RISK_SCAN_REPO;
  const out = execFileSync('node', [SCANNER, '--probe', 'R-27'], {
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });
  const report = JSON.parse(out);
  const r27 = report.checks.find((c: { id: string }) => c.id === 'R-27');
  if (!r27) throw new Error('la sonda R-27 no aparece en el informe del escáner');
  return { r27 };
}

// ─── Rutas sintéticas ────────────────────────────────────────────────────────

/** Ruta correcta: llamada + guarda 401 ANTES de cualquier operación protegida. */
const ROUTE_OK = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!${flagName}) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso B — el defecto EXACTO señalado por Codex: invoca el helper y sigue. */
const ROUTE_IGNORED = `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { FLAG_X } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!FLAG_X) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true, authorized: auth.authorized });
}
`;

/** Caso C: guarda sobre el resultado pero SIN rechazo 401/403 (loguea y sigue). */
const ROUTE_NO_REJECT = `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { FLAG_X } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    console.warn('unauthorized attempt');
  }
  if (!FLAG_X) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso D: rechaza 401 pero DESPUÉS de operar contra la base multi-tienda. */
const ROUTE_LATE_AUTH = `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { FLAG_X } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  if (!FLAG_X) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
`;

/** Caso E: la guarda SOLO existe en un comentario (el código la ignora). */
const ROUTE_COMMENT_ONLY = `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { FLAG_X } from '@/lib/messaging-flags';

// if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); }
export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!FLAG_X) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true, authorized: auth.authorized });
}
`;

/** Caso G (ronda 2 Codex: «bind the rejection check to the unauthorized branch»):
 * la guarda loguea y SIGUE; el único 401/403 vive en una rama AJENA posterior. */
const ROUTE_401_ELSEWHERE = `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { FLAG_X } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    console.warn('unauthorized attempt — continuing');
  }
  if (!FLAG_X) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  if (configs.length > 999) {
    return NextResponse.json({ error: 'too many' }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
`;

/** Caso H (ronda 2 Codex: «verify that the auto-publish flag gates protected work»):
 * la bandera se MENCIONA para logging pero NUNCA gatea el flujo. */
const ROUTE_FLAG_UNGATED = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.log('flag value:', ${flagName});
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true, status: 'disabled-checked' });
}
`;

/** Caso J (ronda 4 Codex: «require the auth branch to reject every unauthorized
 * request»): el 401 está ANIDADO bajo otra condición — el resto de caminos no
 * autorizados continúan hasta operar. */
const ROUTE_NESTED_401 = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    if (req.headers.get('x-probe') === '1') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }
  if (!${flagName}) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso L (ronda 5 Codex P2-A: «Ignore quoted text when detecting an auth
 * rejection»): la ÚNICA «evidencia» del rechazo vive DENTRO de una cadena de
 * log — console.warn('return { status: 401 }') NO es una denegación: la
 * ejecución continúa y alcanza createClient(). La sonda debe aceptar texto
 * citado como código JAMÁS. */
const ROUTE_STRING_401 = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    console.warn('return { status: 401 }');
  }
  if (!${flagName}) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso M (ronda 5 Codex P2-A, variante bandera): el «disabled» citado vive
 * en una cadena de log dentro de la rama de la bandera — sin return real la
 * bandera NO gatea nada y el trabajo protegido sigue alcanzable. */
const ROUTE_STRING_DISABLED = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!${flagName}) {
    console.log("return NextResponse.json({ status: 'disabled' })");
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso M2 (ronda 5 P2-A, comentarios): un COMENTARIO con «return disabled»
 * dentro de la rama de la bandera tampoco satisface la protección. */
const ROUTE_COMMENT_DISABLED = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!${flagName}) {
    // return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

/** Caso L2 (ronda 5 P2-A): la denegación REAL — return 401 EJECUTABLE antes de
 * toda operación protegida — SÍ se reconoce aunque la ruta contenga además
 * cadenas decorativas con texto de rechazo (control positivo del léxico). */
const ROUTE_REAL_401_WITH_NOISY_STRINGS = (flagName: string) => `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { ${flagName} } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  // docs: 'if (!auth.authorized) { return { status: 401 } }' (texto citado — no código)
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!${flagName}) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`;

// ─── Fixture repo ────────────────────────────────────────────────────────────

const REGISTER_JSON = {
  version: '1.0-fixture',
  updated: '2026-12-24',
  vocabulary: {
    status: ['OPEN', 'IN_PROGRESS', 'IN_REVIEW', 'SOLVED', 'VERIFIED', 'ACCEPTED'],
    klass: ['AUTO', 'HUMAN', 'HYBRID'],
    severity: ['CRITICO', 'ALTO', 'MEDIO', 'BAJO'],
    owner: ['agente-diario', 'propietario'],
  },
  risks: [
    {
      id: 'R-27',
      title: 'Split-brain realtime/cron (fixture)',
      rule: 'SYS-003',
      severity: 'MEDIO',
      klass: 'AUTO',
      status: 'VERIFIED',
      priority: 'P4',
      owner: 'agente-diario',
      last_action: '2026-12-24',
      evidence: ['fixture'],
    },
  ],
};

const FLAGS_TS = `function readFlag(name: string): boolean {
  try {
    return process.env[name] === 'true';
  } catch {
    return false;
  }
}
export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');
export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');
`;

function writeFixture(root: string, telegramRoute: string, whatsappRoute: string, opts?: { serverTs?: string }): void {
  const w = (rel: string, content: string) => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  w('vercel.json', JSON.stringify({ crons: [] }));
  w(
    'docs/quality/business-rules/risk-register.json',
    JSON.stringify(REGISTER_JSON, null, 2)
  );
  w(
    'docs/quality/business-rules/RISK-REGISTER.md',
    '# REGISTRO (fixture)\n\nRiesgos: R-27. (1 sondas)\n'
  );
  w('src/lib/messaging-flags.ts', FLAGS_TS);
  w('server.ts', "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n");
  w('src/app/api/cron/telegram-auto-publish/route.ts', telegramRoute);
  w('src/app/api/cron/whatsapp-auto-publish/route.ts', whatsappRoute);
  // ronda 12: el fixture puede sustituir server.ts (T3 — segunda llamada
  // incondicional a attachRealtimeServer)
  if (opts?.serverTs) w('server.ts', opts.serverTs);
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Sonda R-27 — autorización EFECTIVA de los endpoints de auto-publish (P2 Codex 2026-12-23)', () => {
  let root: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'r27-probe-'));
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('0. el REPO REAL pasa la sonda reforzada (autorización viva en ambas rutas)', () => {
    const { r27 } = runProbe(null);
    expect(r27.risk_still_open).toBe(false);
    expect(r27.note).toMatch(/autorización EFECTIVA/);
  });

  it('A. fixture con las dos rutas correctas → sonda VERDE', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('B. el defecto de Codex: helper llamado y resultado IGNORADO → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_IGNORED);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/whatsapp-auto-publish\/route\.ts RESULTADO de verifyCronAuthorization IGNORADO/);
    // La ruta correcta del fixture NO genera problemas.
    expect(r27.note).not.toMatch(/telegram-auto-publish\/route\.ts RESULTADO/);
  });

  it('B2. el defecto en la ruta de Telegram también se detecta (simetría)', () => {
    writeFixture(root, ROUTE_IGNORED, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/telegram-auto-publish\/route\.ts RESULTADO de verifyCronAuthorization IGNORADO/);
  });

  it('C. guarda presente pero SIN rechazo 401/403 → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_NO_REJECT);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente en todos los caminos/);
  });

  it('D. rechazo 401 DESPUÉS de la operación protegida → sonda ROJA (la identidad no autorizada ya operó)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_LATE_AUTH);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/DESPUÉS de una operación protegida/);
  });

  it('E. guarda que SOLO existe en un comentario → sonda ROJA (los comentarios no son código)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_COMMENT_ONLY);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/RESULTADO de verifyCronAuthorization IGNORADO/);
  });

  it('G. ronda 2: guarda que loguea y sigue + 403 en rama AJENA → sonda ROJA (el rechazo debe terminar la rama no autorizada)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_401_ELSEWHERE);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente en todos los caminos/);
  });

  it('H. ronda 2: bandera mencionada para logging pero SIN gatear el flujo → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_FLAG_UNGATED('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/bandera WHATSAPP_AUTOPUBLISH_ENABLED SIN rama deshabilitada DEMOSTRABLE/);
    // La ruta correcta del fixture no genera problemas.
    expect(r27.note).not.toMatch(/bandera TELEGRAM_AUTOPUBLISH_ENABLED SIN rama/);
  });

  it('I. ronda 2: server.ts con flag solo en comentario + attach incondicional → sonda ROJA (control de flujo, no mención)', () => {
    // server.ts con attachRealtimeServer SIN decisión previa sobre la bandera:
    // la mención vive en un comentario — tras el stripping no queda derivación.
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "// MESSAGING_REALTIME_ENABLED controla la conexión\n" +
      "import { attachRealtimeServer } from './realtime';\n" +
      "attachRealtimeServer(httpServer);\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/server\.ts sin derivación default-false de MESSAGING_REALTIME_ENABLED/);
  });

  it('I2. ronda 2: server.ts con derivación y decisión correctas + attach dentro de la rama habilitada → sonda VERDE', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (!messagingRealtimeEnabled) {\n" +
      "  console.log('no adjuntado');\n" +
      "} else {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('I3. ronda 3: server.ts con if de solo-logging y attach INCONDICIONAL después → sonda ROJA (attach fuera de la rama habilitada)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    // El attach aparece DESPUÉS de la decisión pero FUERA de sus ramas:
    // la bandera false NO impide la adjunción.
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (!messagingRealtimeEnabled) {\n" +
      "  console.log('flag false: solo loguea');\n" +
      "}\n" +
      "attachRealtimeServer(httpServer);\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    // sin rama habilitada (else) y attach incondicional → ambas señales son ROJA
    expect(r27.note).toMatch(/no define rama habilitada|FUERA de la rama HABILITADA/);
  });

  it('J. ronda 4: 401 ANIDADO bajo otra condición (no todos los caminos no autorizados rechazan) → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_NESTED_401('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente en todos los caminos/);
  });

  it('K. ronda 4: attach DENTRO de la rama DESHABILITADA (política invertida) → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    // La llamada vive dentro del if (!flag): con la bandera FALSE se adjunta.
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (!messagingRealtimeEnabled) {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "} else {\n" +
      "  console.log('habilitado (sin attach)');\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/FUERA de la rama HABILITADA/);
  });

  // ── Ronda 5 · P2-A: texto citado (cadenas/comentarios) NO es código ──────────

  it('L. ronda 5 P2-A: «return { status: 401 }» CITADO en un console.warn NO es una denegación → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_STRING_401('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente en todos los caminos/);
    expect(r27.note).toMatch(/texto citado en cadenas o comentarios tampoco/);
  });

  it('M. ronda 5 P2-A: «disabled» CITADO en una cadena de log NO gatea la bandera → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_STRING_DISABLED('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/SIN retorno 'disabled' EJECUTABLE/);
  });

  it('M2. ronda 5 P2-A: un COMENTARIO con «return disabled» tampoco satisface la protección → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_COMMENT_DISABLED('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/SIN retorno 'disabled' EJECUTABLE/);
  });

  it('L2. ronda 5 P2-A: la denegación REAL con cadenas decorativas ruidosas SÍ se reconoce → sonda VERDE', () => {
    writeFixture(root, ROUTE_REAL_401_WITH_NOISY_STRINGS('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_REAL_401_WITH_NOISY_STRINGS('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 5 · P2-B: condiciones explícitas === false / !== true ──────────────

  it('N. ronda 5 P2-B: if (flag === false) { attach } — rama DESHABILITADA explícita con attach → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    // Defecto exacto del P2-B: la condición explícita no se reconocía como
    // rama deshabilitada y el attach dentro de ella pasaba como «habilitada».
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (messagingRealtimeEnabled === false) {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "} else {\n" +
      "  console.log('habilitado (sin attach)');\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/FUERA de la rama HABILITADA/);
  });

  it('N2. ronda 5 P2-B: if (flag !== true) { attach } — variante equivalente explícita → sonda ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (messagingRealtimeEnabled !== true) {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "} else {\n" +
      "  console.log('habilitado (sin attach)');\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/FUERA de la rama HABILITADA/);
  });

  it('N3. ronda 5 P2-B: if (flag === false) { log } else { attach } — rama deshabilitada RECONOCIDA, attach en la habilitada → sonda VERDE', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (messagingRealtimeEnabled === false) {\n" +
      "  console.log('no adjuntado (deshabilitado explícito)');\n" +
      "} else {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('N4. ronda 5 P2-B: if (flag === true) { attach } — rama HABILITADA legítima explícita → sonda VERDE', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "if (messagingRealtimeEnabled === true) {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('N5. ronda 5 P2-B: bandera mencionada SOLO en una cadena + attach incondicional → sonda ROJA (el léxico neutraliza la cadena)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "console.log('gated by MESSAGING_REALTIME_ENABLED:', messagingRealtimeEnabled);\n" +
      "attachRealtimeServer(httpServer);\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/no controla NINGÚN flujo/);
  });

  // ── Ronda 6 (18:53Z): alcance del handler, estado HTTP real, readFlag ejecutable, || ──

  it('O1. ronda 6: helper válido PERO SIN LLAMAR no certifica la ruta (análisis delimitado al handler exportado) → ROJA', () => {
    // El defecto: el helper unusedGuard() contiene TODA la evidencia válida
    // (llamada + guarda + 401 + bandera + disabled) pero el GET exportado NO
    // llama a nada de eso — antes la sonda emparejaba el helper con las
    // operaciones protegidas del GET y daba VERDE.
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { WHATSAPP_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

// helper válido pero MUERTO: nadie lo llama
async function unusedGuard(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!WHATSAPP_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/el handler exportado NO llama verifyCronAuthorization/);
  });

  it('O2. ronda 6: «status: 401» CITADO con estado REAL 200 NO es un rechazo → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { WHATSAPP_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'status: 401' }, { status: 200 });
  }
  if (!WHATSAPP_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('O3. ronda 6: readFlag truthy (Boolean(env)) con la igualdad solo en COMENTARIO → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'src/lib/messaging-flags.ts'),
      "function readFlag(name: string): boolean {\n" +
      "  // semántica original: process.env[name] === 'true'\n" +
      "  try {\n" +
      "    return Boolean(process.env[name]);\n" +
      "  } catch {\n" +
      "    return false;\n" +
      "  }\n" +
      "}\n" +
      "export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');\n" +
      "export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/readFlag NO retorna default-false demostrable/);
  });

  it('O4. ronda 6: condición OR sobre la bandera (if (!flag || force)) → NO clasificable → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'server.ts'),
      "const messagingRealtimeEnabled = process.env.MESSAGING_REALTIME_ENABLED === 'true';\n" +
      "const forceRealtime = process.env.FORCE_REALTIME === '1';\n" +
      "if (!messagingRealtimeEnabled || forceRealtime) {\n" +
      "  console.log('rama no clasificable');\n" +
      "} else {\n" +
      "  attachRealtimeServer(httpServer);\n" +
      "}\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/no clasificable/);
  });

  it('O5. ronda 6 (control positivo): helper muerto presente + autorización REAL en el handler → VERDE (el alcance no rompe rutas válidas)', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { WHATSAPP_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

async function unusedGuard(req: NextRequest) {
  return 'no llamado';
}

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!WHATSAPP_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`);
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 7 (ADNEGOCIO-3BR-001): helpers anidados sin invocar, estado HTTP
  // real en las OPCIONES de la respuesta, bypass de bandera y readFlag ──

  it('P1a. ronda 7: helper anidado DENTRO de GET con toda la evidencia pero SIN INVOCAR → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  async function unusedGuard(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/helper anidado unusedGuard que el handler NUNCA invoca/);
  });

  it('P1b. ronda 7 (control positivo): helper anidado INVOCADO antes de operar y con resultado usado → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  async function guard(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
  const rejected = await guard(req);
  if (rejected) return rejected;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('P1c. ronda 7: helper de autorización invocado DESPUÉS de la operación protegida → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  async function guard(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  const rejected = await guard(req);
  if (rejected) return rejected;
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/invocado DESPUÉS de la primera operación protegida/);
  });

  it('P1d. ronda 7: resultado del helper IGNORADO (await desnudo) → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  async function guard(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
  await guard(req);
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/IGNORADO por el handler/);
  });

  it('P1e. ronda 7: resultado del helper capturado pero NUNCA usado → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  async function guard(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
  const rejected = await guard(req);
  logger.info('guard result', rejected);
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/IGNORADO por el handler/);
  });

  it('P2a. ronda 7: «status: 401» EJECUTABLE en el CUERPO JSON con estado real 200 → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized', status: 401 }, { status: 200 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('P2b. ronda 7 (control positivo): HTTP 403 REAL en las opciones de la respuesta → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('P2c. ronda 7: respuesta de UN solo argumento ({ status: 401 } como CUERPO) es un 200 decorativo → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized', status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('P2d. ronda 7: helper que CONSTRUYE el rechazo pero NO lo retorna (rama sin return) → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    const rejected = NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    logger.warn('would reject', rejected);
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('P3a. ronda 7: «if (!FLAG && !forcePublish) return disabled» permite bypass (FLAG=false + force=true) → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const forcePublish = process.env.FORCE_PUBLISH === '1';
  if (!TELEGRAM_AUTOPUBLISH_ENABLED && !forcePublish) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/condición de bandera NO CLASIFICABLE/);
  });

  it('P3b. ronda 7: disyunción sobre la bandera («if (!FLAG || force)») → NO clasificable → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const forcePublish = process.env.FORCE_PUBLISH === '1';
  if (!TELEGRAM_AUTOPUBLISH_ENABLED || forcePublish) {
    console.log('mixed branch');
  } else {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/condición de bandera NO CLASIFICABLE/);
  });

  it('P3c. ronda 7 (control positivo): expresión equivalente «if (FLAG === false)» / «if (FLAG !== true)» → VERDE', () => {
    for (const cond of ['TELEGRAM_AUTOPUBLISH_ENABLED === false', 'TELEGRAM_AUTOPUBLISH_ENABLED !== true']) {
      writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (${cond}) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
      const { r27 } = runProbe(root);
      expect(r27.risk_still_open).toBe(false);
    }
  });

  it('P4a. ronda 7: asignación ejecutable SIN USAR + retorno truthy real (Boolean(env)) → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'src/lib/messaging-flags.ts'),
      "function readFlag(name: string): boolean {\n" +
      "  const original = process.env[name] === 'true';\n" +
      "  try {\n" +
      "    return Boolean(process.env[name]);\n" +
      "  } catch {\n" +
      "    return false;\n" +
      "  }\n" +
      "}\n" +
      "export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');\n" +
      "export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/readFlag NO retorna default-false demostrable/);
  });

  it('P4b. ronda 7: comparación correcta presente pero NO retornada (return de otro valor) → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'src/lib/messaging-flags.ts'),
      "function readFlag(name: string): boolean {\n" +
      "  const expected = process.env[name] === 'true';\n" +
      "  try {\n" +
      "    return process.env[name] !== undefined;\n" +
      "  } catch {\n" +
      "    return false;\n" +
      "  }\n" +
      "}\n" +
      "export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');\n" +
      "export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/readFlag NO retorna default-false demostrable/);
  });

  it('P4c. ronda 7: retorno de un HELPER con semántica distinta (no demostrable) → ROJA', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'src/lib/messaging-flags.ts'),
      "function truthyEnabled(name: string): boolean {\n" +
      "  return Boolean(process.env[name]);\n" +
      "}\n" +
      "function readFlag(name: string): boolean {\n" +
      "  try {\n" +
      "    return truthyEnabled(name);\n" +
      "  } catch {\n" +
      "    return false;\n" +
      "  }\n" +
      "}\n" +
      "export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');\n" +
      "export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/readFlag NO retorna default-false demostrable/);
  });

  it('P4d. ronda 7 (control positivo): alias const de la comparación RETORNADO → VERDE', () => {
    writeFixture(root, ROUTE_OK('TELEGRAM_AUTOPUBLISH_ENABLED'), ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    fs.writeFileSync(path.join(root, 'src/lib/messaging-flags.ts'),
      "function readFlag(name: string): boolean {\n" +
      "  const enabled = process.env[name] === 'true';\n" +
      "  try {\n" +
      "    return enabled;\n" +
      "  } catch {\n" +
      "    return false;\n" +
      "  }\n" +
      "}\n" +
      "export const TELEGRAM_AUTOPUBLISH_ENABLED: boolean = readFlag('TELEGRAM_AUTOPUBLISH_ENABLED');\n" +
      "export const WHATSAPP_AUTOPUBLISH_ENABLED: boolean = readFlag('WHATSAPP_AUTOPUBLISH_ENABLED');\n");
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });


  // ── Ronda 9 (ADNEGOCIO-3BR-001): helpers MÉTODO sin invocar y literales
  // REGEX como pseudo-evidencia ──

  it('M1. ronda 9: helper MÉTODO de objeto (async check()) con toda la evidencia pero SIN invocar → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const guards = {
    async check(r: NextRequest) {
      const auth = await verifyCronAuthorization(r);
      if (!auth.authorized) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return null;
    },
  };
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/el handler exportado NO llama verifyCronAuthorization|helper anidado check que el handler NUNCA invoca/);
  });

  it('M2. ronda 9 (control positivo): helper MÉTODO INVOCADO antes de operar y con resultado usado → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const guards = {
    async check(r: NextRequest) {
      const auth = await verifyCronAuthorization(r);
      if (!auth.authorized) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return null;
    },
  };
  const rejected = await guards.check(req);
  if (rejected) return rejected;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('M3. ronda 9: helper MÉTODO DE CLASE sin invocar → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

class Guard {
  async check(r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  }
}

export async function GET(req: NextRequest) {
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('R1. ronda 9: LITERAL REGEX con el «código» de autorización como pseudo-evidencia → ROJA (el contenido del regex NO es código)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

const pseudoAuth = /await verifyCronAuthorization(req) if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); }/;

export async function GET(req: NextRequest) {
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO llama verifyCronAuthorization|IGNORADO/);
  });

  it('R2. ronda 9 (control positivo): un literal regex INOCUO junto a la autorización REAL → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

const re = /status: 40[13]/;

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 10 (ADNEGOCIO-4BR): condicionales anidados SIN llaves — un return
  // dentro del cuerpo sin llaves de un if anidado NO es un rechazo
  // incondicional (P2 Codex «Track unbraced conditionals when validating gate
  // returns» sobre #1904) ──

  it('N1. ronda 10: 401 SOLO en el cuerpo SIN llaves de un if anidado → ROJA (el resto de no autorizados llega a la operación)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    if (req.headers.get('x-diagnostics'))
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('N2. ronda 10 (defecto en la guarda de BANDERA): return «disabled» SOLO en un if anidado sin llaves → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    if (req.url.includes('probe'))
      return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/SIN retorno 'disabled' EJECUTABLE/);
  });

  it('N3. ronda 10: 401 CONDICIONAL con else sin llaves → ROJA (el else solo cubre una rama)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    if (req.headers.get('x-diagnostics'))
      req.headers.get('x-t');
    else
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('N4. ronda 10 (control positivo): cuerpos sin llaves que NO retornan + returns INCONDICIONALES → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    if (req.headers.get('x-diagnostics'))
      req.headers.get('x-t');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    if (req.url.includes('probe'))
      req.url;
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 11 (ADNEGOCIO-4BR): la EXPRESIÓN de función ANÓNIMA asignada a
  // una variable («const ignored = async function (r) { … }») sin invocar
  // tampoco certifica (P2 Codex «Mask uncalled anonymous function
  // expressions» sobre #1904) ──

  it('A1. ronda 11: expresión de función ANÓNIMA sin invocar → ROJA (declaraciones, flechas y métodos ya estaban cubiertos)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const ignored = async function (r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  };
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/helper anidado ignored que el handler NUNCA invoca/);
  });

  it('A2. ronda 11 (control positivo): expresión de función anónima INVOCADA con resultado usado → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const guard = async function (r: NextRequest) {
    const auth = await verifyCronAuthorization(r);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return null;
  };
  const rejected = await guard(req);
  if (rejected) return rejected;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 12 (ADNEGOCIO-4BR): tres P2 Codex — ternario con 401 NO
  // seleccionado, operación protegida dentro de ${…} antes de la guarda, y
  // segunda llamada incondicional a attachRealtimeServer ──

  it('T1. ronda 12: ternario que devuelve 200 al no autorizado (el 401 está en la alternativa NO seleccionada) → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return auth.authorized ? NextResponse.json({}, { status: 401 }) : NextResponse.json({}, { status: 200 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('T1b. ronda 12 (control positivo): ternario donde TODAS las alternativas rechazan → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return auth.authorized ? NextResponse.json({}, { status: 401 }) : NextResponse.json({}, { status: 403 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('T2. ronda 12: operación protegida DENTRO de una interpolación \${…} ANTES de la guarda → ROJA (la interpolación ejecuta en runtime)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const probe = \`warm:\${await createClient(process.env.URL!, process.env.KEY!).from('configs').select('*')}\`;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/DESPUÉS de una operación protegida/);
  });

  it('T3. ronda 12: SEGUNDA llamada incondicional a attachRealtimeServer fuera de la rama habilitada → ROJA (se comprueba CADA llamada)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'), {
      serverTs: `import { createServer } from 'http';
import { attachRealtimeServer } from './src/lib/realtime';

const MESSAGING_REALTIME_ENABLED = process.env.MESSAGING_REALTIME_ENABLED === 'true';
const io = createServer();

if (MESSAGING_REALTIME_ENABLED) {
  attachRealtimeServer(io);
}

attachRealtimeServer(io);

export { io };
`,
    });
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/attachRealtimeServer FUERA de la rama HABILITADA/);
  });

  // ── Ronda 13 (ADNEGOCIO-4BR): tres P2 Codex — guarda sobre variable ajena,
  // conjunción en la guarda, return no-40x alcanzable y alternativa sin
  // opciones (200 implícito) ──

  it('G1. ronda 13: guarda sobre una variable AJENA al resultado del helper → ROJA (la guarda se VINCULA a la variable asignada)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const other = { authorized: false };
  const session = await verifyCronAuthorization(req);
  if (!other.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/falta guarda sobre la variable del helper/);
  });

  it('G2. ronda 13: guarda con CONJUNCIÓN (!auth.authorized && diag) → ROJA (no cubre a todos los no autorizados)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized && req.headers.get('x-diag')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/CONJUNCIÓN/);
  });

  it('G3. ronda 13: return 200 CONDICIONAL (braced) dentro de la rama no autorizada + 401 incondicional → ROJA (algún no autorizado recibe 200)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    if (req.headers.get('x-legacy')) {
      return NextResponse.json({ legacy: true }, { status: 200 });
    }
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/NO rechaza terminantemente/);
  });

  it('G4. ronda 13: alternativa SIN opciones (200 implícito) en el return ternario → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return req.url.includes('diag') ? NextResponse.json({}, { status: 401 }) : NextResponse.json({ fallback: true });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('G5. ronda 13 (control positivo): variable RENOMBRADA (session) con guarda VINCULADA → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const session = await verifyCronAuthorization(req);
  if (!session.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 15 (ADNEGOCIO-4BR): P2 Codex «Lex nested strings and comments
  // inside template interpolations» — una llave dentro de una CADENA dentro
  // de \${…} no cierra la interpolación, y el contenido citado de la
  // interpolación no es código ──

  it('H1. ronda 15: llave dentro de una cadena en \${…} + operación protegida antes de la guarda → ROJA (la llave citada NO cierra la interpolación)', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const probe = \`x\${'}', await createClient(process.env.URL!, process.env.KEY!).from('configs').select('*')}\`;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/DESPUÉS de una operación protegida/);
  });

  it('H2. ronda 15 (control positivo): interpolación inocua con llave citada y plantilla anidada ANTES de la guarda válida → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const probe = \`x\${'}' + \`inline\${'ok'}\`}\`;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 16 (ADNEGOCIO-4BR): P2 Codex «Lex regex literals before counting
  // interpolation braces» — las llaves de un literal regex dentro de \${…} no
  // cierran la interpolación ──

  it('J1. ronda 16: regex con llave dentro de \${…} + operación protegida antes de la guarda → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const probe = \`x\${/}/.test('x') ? 'ok' : await createClient(process.env.URL!, process.env.KEY!).from('configs').select('*')}\`;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
    expect(r27.note).toMatch(/DESPUÉS de una operación protegida/);
  });

  it('J2. ronda 16 (control positivo): división (no regex) dentro de \${…} antes de la guarda válida → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const probe = \`x\${100 / 4}\`;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 17 (ADNEGOCIO-4BR): P2 Codex «Track regex character classes
  // before treating slash as a terminator» — un '/' dentro de [/.../] no
  // cierra el literal regex (nivel superior e interpolaciones) ──

  it('K1. ronda 17: regex con CLASE [/…/] y pseudo-autorización tras el cierre prematuro → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const fake = /[/] await verifyCronAuthorization(req) if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); } /;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('K2. ronda 17 (control positivo): regex con clase [/…/] + autorización REAL → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const fake = /[/] await verifyCronAuthorization(req) if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); } /;
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 18 (ADNEGOCIO-4BR): P2 Codex «Recognize regex literals after
  // case» — tras una palabra clave que inicia expresión (case/return/…), el
  // '/' abre un regex, no una división ──

  it('L1. ronda 18: regex tras «case» con pseudo-autorización citada y SIN auth real → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  switch (req.url) {
    case /const auth = await verifyCronAuthorization(req); if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); }/:
      break;
    default:
      break;
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('L2. ronda 18 (control positivo): división REAL tras identificador antes de la guarda válida → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rate = 100 / 4;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true, rate });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  // ── Ronda 19 (ADNEGOCIO-4BR): P2 Codex «Skip block comments when
  // detecting regex-start keywords» — «case /* nota */ /…/»: la palabra clave
  // previa al regex se localiza saltando comentarios ──

  it('M1. ronda 19: regex tras «case /* nota */» con pseudo-auth citada y SIN auth real → ROJA', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  switch (req.url) {
    case /* nota */ /const auth = await verifyCronAuthorization(req); if (!auth.authorized) { return NextResponse.json({}, { status: 401 }); }/:
      break;
    default:
      break;
  }
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(true);
  });

  it('M2. ronda 19 (control positivo): división real tras comentario de bloque antes de la guarda válida → VERDE', () => {
    writeFixture(root, `import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronAuthorization } from '@/lib/cron-auth';
import { TELEGRAM_AUTOPUBLISH_ENABLED } from '@/lib/messaging-flags';

export async function GET(req: NextRequest) {
  const auth = await verifyCronAuthorization(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rate = 100 /* constante */ / 4;
  if (!TELEGRAM_AUTOPUBLISH_ENABLED) {
    return NextResponse.json({ status: 'disabled' }, { status: 200 });
  }
  const client = createClient(process.env.URL!, process.env.KEY!);
  const configs = await client.from('configs').select('*');
  return NextResponse.json({ ok: true, rate });
}
`, ROUTE_OK('WHATSAPP_AUTOPUBLISH_ENABLED'));
    const { r27 } = runProbe(root);
    expect(r27.risk_still_open).toBe(false);
  });

  it('F. coherencia del registro: R-27 VERIFIED en JSON y MD del repo real (sin divergencia)', () => {
    const reg = JSON.parse(
      fs.readFileSync(
        path.join(REPO, 'docs/quality/business-rules/risk-register.json'),
        'utf8'
      )
    );
    const r27 = reg.risks.find((r: { id: string }) => r.id === 'R-27');
    expect(r27.status).toBe('VERIFIED');
    const md = fs.readFileSync(
      path.join(REPO, 'docs/quality/business-rules/RISK-REGISTER.md'),
      'utf8'
    );
    // La cabecera de la versión vigente declara R-27 → VERIFIED por reconciliación.
    expect(md).toMatch(/R-27 \(SYS-003\) → VERIFIED/);
  });
});
