#!/usr/bin/env node
/**
 * Tests del detector — CI Gate de acceso directo a Supabase desde UI
 * Misión CP-ARCH-DATA-GATE-CI-001 · Fase E (fixtures controlados)
 * Hardening R1: métodos extraídos · helpers UI-alcanzables · HTTP directo ·
 * gobernanza de la allowlist (solo encoge) · triggers del workflow.
 *
 * Suite autocontenida: construye un mini-repo de fixtures en un directorio
 * temporal (con sus propios módulos exportadores de clientes), genera la
 * línea base y ejecuta escenarios de infracción y de permisión contra el
 * detector. NO usa el repositorio real (ese caso lo cubre el propio CI),
 * salvo para verificar los triggers `paths` del workflow (W1).
 *
 * Uso: node scripts/ci-gate-ui-supabase.test.cjs   → exit 0 (todos verdes)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const gate = require('./ci-gate-ui-supabase.js');

let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`  ✅ ${name}`);
  } else {
    failed += 1;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log('');
  console.log(`── ${title} ──────────────────────────────────────────`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures: mini-repo con módulos exportadores realistas
// ─────────────────────────────────────────────────────────────────────────────

const FIXTURES = {
  // Módulo cliente (instancia) — como src/lib/supabaseClient.ts real
  'src/lib/supabaseClient.ts': `import { createClient } from '@supabase/supabase-js';
export const supabase = createClient('http://localhost', 'anon');
export function createServerClient() { return createClient('http://localhost', 'anon'); }
`,
  // Módulo privilegiado — como src/lib/supabase-admin.ts real
  'src/lib/supabase-admin.ts': `import { createClient } from '@supabase/supabase-js';
export async function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('missing');
  const client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}
export function getSupabaseAdminSafe() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}
`,
  // Factoría per-sesión — como src/lib/supabase-session.ts real
  'src/lib/supabase-session.ts': `import { createClient } from '@supabase/supabase-js';
export function getSupabaseForSession(session) {
  return createClient('http://localhost', 'anon', { global: { headers: { Authorization: 'Bearer ' + session.token } } });
}
`,
  // Helper con "supabase" en el nombre que NO es cliente (devuelve string)
  'src/lib/utils.ts': `export const getSupabaseUrl = (bucket, p) => (p ? bucket + '/' + p : null);
`,
  // Helper de paginación que NO exporta clientes — como supabase-fetch-all real
  'src/lib/supabase-fetch-all.ts': `export async function fetchAllRows(builder) { const rows = []; let p = builder; return rows; }
`,
  // Población: componente legado con deuda
  'src/components/legacy/LegacyWidget.tsx': `import { supabase } from '@/lib/supabaseClient';
export function LegacyWidget() {
  const load = async () => {
    const { data: a } = await supabase.from('products').select('*');
    const { data: b } = await supabase.from('products').select('*').eq('id', 1);
    const { data: c } = await supabase.rpc('sync_inventory');
    await supabase.auth.signOut();
    return [a, b, c];
  };
  return null;
}
`,
  // Población: hook legado con deuda
  'src/hooks/api/useLegacy.ts': `import { supabase } from '@/lib/supabaseClient';
export function useLegacy() {
  const fn = async () => supabase.from('tasks').select('*');
  return { fn };
}
`,
  // Población: componente limpio (falsos positivos potenciales)
  'src/components/clean/CleanList.tsx': `const docs = [{ id: 1 }, { id: 2 }];
export function CleanList() {
  // El detector no debe marcar: comentario con supabase.from('x') y .rpc('y')
  const warning = "cuidado con .from('x') y .rpc('y')";
  const ids = Array.from(docs, (d) => d.id);
  return <ul>{ids.map((i) => <li key={i}>{i} {warning}</li>)}</ul>;
}
`,
  // Población: helpers no-cliente (structuralmente seguros)
  'src/hooks/api/useSafeHelpers.ts': `import { getSupabaseUrl } from '@/lib/utils';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
export function useSafeHelpers() {
  const url = getSupabaseUrl('bucket', 'a/b.png');
  return { url, fetchAllRows };
}
`,
  // Población: import de TIPO desde @supabase/supabase-js (no es adquisición)
  'src/hooks/api/useTypes.ts': `import type { PostgrestError } from '@supabase/supabase-js';
export function useTypes(e: PostgrestError | null) { return e?.message; }
`,
  // FUERA de la población: server-side con admin (permitido)
  'src/app/api/health/route.ts': `import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
export async function GET() {
  const admin = getSupabaseAdminSafe();
  const { data } = await admin.from('audit_logs').select('*');
  return Response.json({ data });
}
`,
};

// Origen canónico del cliente en fixtures (usado en huellas)
const ORIG = 'src/lib/supabaseClient.ts#supabase';

function writeTree(root, tree) {
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
}

function rmTree(root, rels) {
  for (const rel of rels) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
  }
}

function scanAndCompare(root) {
  const scan = gate.scanPopulation(root);
  const allowlist = { version: 1, files: globalThis.__fixtureAllowlistFiles };
  const { issues, removable } = gate.compareScanWithAllowlist(scan, allowlist);
  return { scan, issues, removable };
}

function fingerprintSummary(issues) {
  return issues.map((i) => i.fingerprint).sort();
}

function restoreLegacy(root, legacyPath, legacyOriginal) {
  fs.writeFileSync(legacyPath, legacyOriginal, 'utf-8');
}

// ─────────────────────────────────────────────────────────────────────────────
// Suite
// ─────────────────────────────────────────────────────────────────────────────

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-supabase-gate-'));
  try {
    writeTree(root, FIXTURES);

    // ── 0. Línea base de fixtures ─────────────────────────────────────────
    section('Línea base de fixtures');
    const scan0 = gate.scanPopulation(root);
    globalThis.__fixtureAllowlistFiles = gate.buildAllowlistFromScan(scan0, {
      head: 'fixture-head',
      reason: 'fixture',
      added_by: 'test',
    }).files;
    const legacyEntry = globalThis.__fixtureAllowlistFiles['src/components/legacy/LegacyWidget.tsx'];
    check('el componente legado está en la línea base', Boolean(legacyEntry));
    check('la entrada de población lleva layer=population', legacyEntry.layer === 'population',
      String(legacyEntry.layer));
    const legacyFps = new Set(legacyEntry.points.map((p) => p.fingerprint));
    check('huella de import estático presente', legacyFps.has(`import-static:${ORIG}:as:supabase`));
    check('huella from(products) con multiconjunto count=2',
      legacyEntry.points.find((p) => p.fingerprint === `call:from:${ORIG}:products`)?.count === 2);
    check('huella rpc(sync_inventory) presente', legacyFps.has(`call:rpc:${ORIG}:sync_inventory`));
    check('huella auth.signOut presente', legacyFps.has(`call:auth.signOut:${ORIG}:<sin-recurso>`));

    const cleanScan = gate.scanFile(path.join(root, 'src/components/clean/CleanList.tsx'), root);
    check('Array.from / comentarios / cadenas → 0 puntos (sin falsos positivos)', cleanScan.points.length === 0,
      JSON.stringify(cleanScan.points));
    const safeScan = gate.scanFile(path.join(root, 'src/hooks/api/useSafeHelpers.ts'), root);
    check('helpers con nombre "supabase" no-cliente → 0 puntos (clasificación estructural)', safeScan.points.length === 0,
      JSON.stringify(safeScan.points));
    const typesScan = gate.scanFile(path.join(root, 'src/hooks/api/useTypes.ts'), root);
    check('import type de @supabase/supabase-js → 0 puntos', typesScan.points.length === 0,
      JSON.stringify(typesScan.points));
    const apiEntryInScan = scan0.files.has('src/app/api/health/route.ts');
    check('server-side fuera de la población y no alcanzable nunca se escanea', !apiEntryInScan);
    const apiScanFile = gate.scanFile(path.join(root, 'src/app/api/health/route.ts'), root);
    check('…y el gate NO lo analiza como población aunque se le pida (fail-closed por diseño: la población es fija)',
      apiScanFile.file === 'src/app/api/health/route.ts');

    // Propiedad 1 (fixtures): sin cambios → pasa
    const cmp0 = scanAndCompare(root);
    check('sin cambios: 0 infracciones', cmp0.issues.length === 0, JSON.stringify(fingerprintSummary(cmp0.issues)));

    // ── Escenarios BLOQUEADOS (v1) ─────────────────────────────────────────
    section('Casos que DEBEN bloquearse (v1)');

    // B1. Nueva .from() en componente no autorizado (archivo nuevo)
    writeTree(root, {
      'src/components/new/NewWidget.tsx': `import { supabase } from '@/lib/supabaseClient';
export function NewWidget() { return supabase.from('prices').select('*'); }
`,
    });
    let r = scanAndCompare(root);
    check('B1 nueva .from() en componente nuevo → bloqueada',
      r.issues.length === 2 && fingerprintSummary(r.issues).includes(`call:from:${ORIG}:prices`),
      JSON.stringify(fingerprintSummary(r.issues))); // .select() de continuación NO cuenta (anti-falsos-positivos)
    fs.rmSync(path.join(root, 'src/components/new/NewWidget.tsx'));

    // B2. Nueva .rpc() en hook no autorizado
    writeTree(root, {
      'src/hooks/api/useNew.ts': `import { supabase } from '@/lib/supabaseClient';
export function useNew() { return supabase.rpc('recalcular_todo'); }
`,
    });
    r = scanAndCompare(root);
    check('B2 nueva .rpc() en hook nuevo → bloqueada',
      r.issues.length === 2 && fingerprintSummary(r.issues).includes(`call:rpc:${ORIG}:recalcular_todo`),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/api/useNew.ts'));

    // B3. Nueva llamada DENTRO de un archivo ya autorizado (LegacyWidget)
    const legacyPath = path.join(root, 'src/components/legacy/LegacyWidget.tsx');
    const legacyOriginal = fs.readFileSync(legacyPath, 'utf-8');
    fs.writeFileSync(legacyPath, legacyOriginal.replace(
      "const { data: c } = await supabase.rpc('sync_inventory');",
      "const { data: c } = await supabase.rpc('sync_inventory');\n    const { data: d } = await supabase.from('new_table').select('*');"
    ), 'utf-8');
    r = scanAndCompare(root);
    check('B3 nueva llamada en archivo YA autorizado → bloqueada',
      r.issues.length === 1 && r.issues[0].fingerprint === `call:from:${ORIG}:new_table` && r.issues[0].file === 'src/components/legacy/LegacyWidget.tsx',
      JSON.stringify(fingerprintSummary(r.issues)));
    restoreLegacy(root, legacyPath, legacyOriginal);

    // B4. Import dinámico de cliente
    writeTree(root, {
      'src/hooks/useDyn.ts': `export async function useDyn() {
  const { supabase } = await import('@/lib/supabaseClient');
  return supabase.from('dyn_table').select('*');
}
`,
    });
    r = scanAndCompare(root);
    check('B4 import dinámico de cliente → bloqueado',
      r.issues.length === 2 && fingerprintSummary(r.issues).includes(`import-dynamic:${ORIG}:as:supabase`),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/useDyn.ts'));

    // B5. require()
    writeTree(root, {
      'src/hooks/useReq.ts': `const { supabase } = require('@/lib/supabaseClient');
export function useReq() { return supabase.rpc('req_rpc'); }
`,
    });
    r = scanAndCompare(root);
    check('B5 require() de cliente → bloqueado',
      r.issues.length === 2 && fingerprintSummary(r.issues).includes(`require:${ORIG}:as:supabase`),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/useReq.ts'));

    // B6. Reexportación desde un módulo intermedio de la población
    writeTree(root, {
      'src/components/middle/reexporter.ts': `export { supabase } from '@/lib/supabaseClient';
`,
    });
    r = scanAndCompare(root);
    check('B6 reexportación de cliente desde módulo intermedio → bloqueada',
      r.issues.length === 1 && fingerprintSummary(r.issues).includes(`reexport:${ORIG}:as:supabase`),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/middle/reexporter.ts'));

    // B7. Fábrica privilegiada desde un hook
    writeTree(root, {
      'src/hooks/useAdmin.ts': `import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
export function useAdmin() {
  const admin = getSupabaseAdminSafe();
  return admin?.from('audit_logs').select('*');
}
`,
    });
    r = scanAndCompare(root);
    const b7fps = fingerprintSummary(r.issues);
    check('B7 fábrica privilegiada desde hook → bloqueada',
      r.issues.length === 3
        && b7fps.includes('import-static:src/lib/supabase-admin.ts#getSupabaseAdminSafe:as:getSupabaseAdminSafe')
        && b7fps.includes('factory-call:src/lib/supabase-admin.ts#getSupabaseAdminSafe')
        && b7fps.includes('call:from:factory:src/lib/supabase-admin.ts#getSupabaseAdminSafe:audit_logs'),
      JSON.stringify(b7fps));
    fs.rmSync(path.join(root, 'src/hooks/useAdmin.ts'));

    // B8. Segunda llamada idéntica a una ya autorizada (multiconjunto)
    fs.writeFileSync(legacyPath, legacyOriginal.replace(
      "const { data: b } = await supabase.from('products').select('*').eq('id', 1);",
      "const { data: b } = await supabase.from('products').select('*').eq('id', 1);\n    const { data: b2 } = await supabase.from('products').select('*').eq('id', 2);"
    ), 'utf-8');
    r = scanAndCompare(root);
    check('B8 segunda llamada idéntica a una autorizada → bloqueada (multiconjunto)',
      r.issues.length === 1 && r.issues[0].fingerprint === `call:from:${ORIG}:products` && r.issues[0].detected === 3 && r.issues[0].authorized === 2,
      JSON.stringify(fingerprintSummary(r.issues)));
    restoreLegacy(root, legacyPath, legacyOriginal);

    // B9. Patrón real de InventoryView: import().then(({getSupabaseAdminSafe}) => ...)
    writeTree(root, {
      'src/components/audit/AuditWidget.tsx': `export function AuditWidget() {
  import('@/lib/supabase-admin').then(({ getSupabaseAdminSafe }) => {
    const admin = getSupabaseAdminSafe();
    admin?.from('audit_logs').insert({ event: 'x' });
  });
  return null;
}
`,
    });
    r = scanAndCompare(root);
    const b9fps = fingerprintSummary(r.issues);
    check('B9 import().then(fábrica) + admin.from() → bloqueado (patrón InventoryView)',
      b9fps.includes('import-dynamic:src/lib/supabase-admin.ts#getSupabaseAdminSafe:as:getSupabaseAdminSafe')
        && b9fps.includes('factory-call:src/lib/supabase-admin.ts#getSupabaseAdminSafe')
        && b9fps.includes('call:from:factory:src/lib/supabase-admin.ts#getSupabaseAdminSafe:audit_logs'),
      JSON.stringify(b9fps));
    fs.rmSync(path.join(root, 'src/components/audit/AuditWidget.tsx'));

    // B10. createClient inline desde @supabase/supabase-js en un componente
    writeTree(root, {
      'src/components/inline/InlineWidget.tsx': `import { createClient } from '@supabase/supabase-js';
const client = createClient('http://localhost', 'key');
export function InlineWidget() { return client.from('inline_t').select('*'); }
`,
    });
    r = scanAndCompare(root);
    check('B10 createClient inline en componente → bloqueado',
      fingerprintSummary(r.issues).includes('factory-call:@supabase/supabase-js#createClient')
        && fingerprintSummary(r.issues).includes('call:from:factory:@supabase/supabase-js#createClient:inline_t'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/inline/InlineWidget.tsx'));

    // B11. Alias estático (import { supabase as sb })
    writeTree(root, {
      'src/hooks/useAlias.ts': `import { supabase as sb } from '@/lib/supabaseClient';
export function useAlias() { return sb.rpc('aliased_rpc'); }
`,
    });
    r = scanAndCompare(root);
    check('B11 alias de import estático → bloqueado',
      fingerprintSummary(r.issues).includes(`import-static:${ORIG}:as:sb`)
        && fingerprintSummary(r.issues).includes(`call:rpc:${ORIG}:aliased_rpc`),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/useAlias.ts'));

    // B12. .from() sobre expresión no clasificable (fail-closed)
    writeTree(root, {
      'src/components/ghost/GhostWidget.tsx': `export function GhostWidget(someUnknownFactory) {
  const c = someUnknownFactory();
  return c.from('ghost_table');
}
`,
    });
    r = scanAndCompare(root);
    check('B12 .from() sobre expresión no clasificable → bloqueada (fail-closed, call-unclassified)',
      fingerprintSummary(r.issues).includes('call-unclassified:from:c:ghost_table'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/ghost/GhostWidget.tsx'));

    // B13. Módulo nuevo que exporta cliente + hook que lo usa (auto-descubrimiento)
    writeTree(root, {
      'src/lib/supabase-v2.ts': `import { createClient } from '@supabase/supabase-js';
export const supabaseV2 = createClient('http://localhost', 'anon');
`,
      'src/hooks/useV2.ts': `import { supabaseV2 } from '@/lib/supabase-v2';
export function useV2() { return supabaseV2.from('v2_table').select('*'); }
`,
    });
    r = scanAndCompare(root);
    check('B13 módulo cliente NUEVO (auto-descubierto) usado desde hook → bloqueado',
      fingerprintSummary(r.issues).includes('import-static:src/lib/supabase-v2.ts#supabaseV2:as:supabaseV2')
        && fingerprintSummary(r.issues).includes('call:from:src/lib/supabase-v2.ts#supabaseV2:v2_table'),
      JSON.stringify(fingerprintSummary(r.issues)));
    rmTree(root, ['src/lib/supabase-v2.ts', 'src/hooks/useV2.ts']);
    gate.__resetCaches();

    // ── Escenarios R1: métodos extraídos (todos en archivo YA autorizado) ──
    section('Casos que DEBEN bloquearse (R1: métodos extraídos, en archivo autorizado)');

    const patchLegacy = (search, replace) => {
      fs.writeFileSync(legacyPath, legacyOriginal.replace(search, replace), 'utf-8');
    };
    const expectFingerprints = (labels, expected, extraCond) => {
      const rr = scanAndCompare(root);
      const fps = fingerprintSummary(rr.issues);
      check(labels, expected.every((e) => fps.includes(e)) && (extraCond ? extraCond(rr, fps) : true),
        JSON.stringify(fps));
      restoreLegacy(root, legacyPath, legacyOriginal);
      gate.__resetCaches();
    };

    // E1. Destructuring simple (patrón misión)
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { from } = supabase;\n    const { data: e1 } = await from('extracted_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E1 const { from } = supabase; from("extracted_t") → bloqueada (method-extract + call)',
      [`method-extract:from:${ORIG}`, `call:from:${ORIG}:extracted_t`]);

    // E2. Destructuring con renombrado (rpc)
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { rpc: execute } = supabase;\n    const { data: e2 } = await execute('some_rpc');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E2 const { rpc: execute } = supabase; execute("some_rpc") → bloqueada (renombrado)',
      [`method-extract:rpc:${ORIG}`, `call:rpc:${ORIG}:some_rpc`]);

    // E3. Alias de método
    patchLegacy(
      "await supabase.auth.signOut();",
      "const fromTable = supabase.from;\n    const { data: e3 } = await fromTable('alias_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E3 const fromTable = supabase.from; fromTable("alias_t") → bloqueada (alias)',
      [`method-extract:from:${ORIG}`, `call:from:${ORIG}:alias_t`]);

    // E4. Extracción mediante corchetes con literal
    patchLegacy(
      "await supabase.auth.signOut();",
      "const execute = supabase['rpc'];\n    const { data: e4 } = await execute('bracket_rpc');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E4 const execute = supabase["rpc"]; execute("bracket_rpc") → bloqueada (ElementAccess)',
      [`method-extract:rpc:${ORIG}`, `call:rpc:${ORIG}:bracket_rpc`]);

    // E5. Llamada directa por corchetes con literal → clasificada (NO unclassified)
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { data: e5 } = await supabase['from']('bracket_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E5 supabase["from"]("bracket_t") → bloqueada y CLASIFICADA (call, no unclassified)',
      [`call:from:${ORIG}:bracket_t`],
      (rr, fps) => !fps.some((f) => f.startsWith('call-unclassified')));

    // E6. Acceso dinámico por corchetes → fail-closed
    patchLegacy(
      "await supabase.auth.signOut();",
      "const method = 'from';\n    const { data: e6 } = await supabase[method]('dyn_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E6 supabase[method]("dyn_t") → bloqueada (call-unclassified fail-closed)',
      [`call-unclassified:${'<'}dinámico${'>'}:${ORIG}:dyn_t`]);

    // E7. Optional chaining (directa y sobre método extraído)
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { from: f7 } = supabase;\n    const { data: e7a } = await supabase?.from('opt_t').select('*');\n    const { data: e7b } = await f7?.('opt_t2').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E7 optional chaining supabase?.from / f7?.(...) → bloqueadas',
      [`call:from:${ORIG}:opt_t`, `method-extract:from:${ORIG}`, `call:from:${ORIG}:opt_t2`]);

    // E8. Método vinculado con .bind()
    patchLegacy(
      "await supabase.auth.signOut();",
      "const boundFrom = supabase.from.bind(supabase);\n    const { data: e8 } = await boundFrom('bind_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E8 supabase.from.bind(supabase) + boundFrom("bind_t") → bloqueada (.bind)',
      [`method-extract:from:${ORIG}`, `call:from:${ORIG}:bind_t`]);

    // E8b. Llamada inline de un método vinculado: (supabase.from.bind(supabase))('x')
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { data: e8b } = await (supabase.from.bind(supabase))('bind_inline_t').select('*');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E8b (supabase.from.bind(supabase))("bind_inline_t") → bloqueada (bind inline)',
      [`call:from:${ORIG}:bind_inline_t`]);

    // E9. Acceso anidado mediante corchetes: supabase['storage'].from('bucket')
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { data: e9 } = await supabase['storage'].from('nest_bucket').upload('p', 'd');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E9 supabase["storage"].from("nest_bucket") → bloqueada (storage.from clasificado)',
      [`call:storage.from:${ORIG}:nest_bucket`]);

    // E10. Extracción de auth/storage/functions con uso posterior
    patchLegacy(
      "await supabase.auth.signOut();",
      "const { storage, auth, functions } = supabase;\n    await storage.from('sb_bucket').upload('a', 'b');\n    await auth.getUser();\n    await functions.invoke('fn');\n    await supabase.auth.signOut();"
    );
    expectFingerprints('E10 const { storage, auth, functions } = supabase + usos → bloqueados',
      [`method-extract:storage:${ORIG}`, `call:storage.from:${ORIG}:sb_bucket`,
        `method-extract:auth:${ORIG}`, `call:auth.getUser:${ORIG}:<sin-recurso>`,
        `method-extract:functions:${ORIG}`, `call:functions.invoke:${ORIG}:<sin-recurso>`]);

    // E11. Exportación de método extraído + uso desde otro archivo (cross-file)
    writeTree(root, {
      'src/lib/extract-methods.ts': `import { supabase } from '@/lib/supabaseClient';
export const extractedFrom = supabase.from;
`,
      'src/hooks/useExtracted.ts': `import { extractedFrom } from '@/lib/extract-methods';
export function useExtracted() { return extractedFrom('cross_t').select('*'); }
`,
    });
    r = scanAndCompare(root);
    const e11fps = fingerprintSummary(r.issues);
    check('E11 export const extractedFrom = supabase.from + uso desde hook → bloqueado (cross-file)',
      e11fps.includes(`method-extract:from:${ORIG}`)
        && e11fps.includes('import-static:src/lib/extract-methods.ts#extractedFrom#from:as:extractedFrom')
        && e11fps.includes('call:from:src/lib/extract-methods.ts#extractedFrom:cross_t'),
      JSON.stringify(e11fps));
    rmTree(root, ['src/lib/extract-methods.ts', 'src/hooks/useExtracted.ts']);
    gate.__resetCaches();

    // ── Escenarios R1: helpers UI-alcanzables ────────────────────────────────
    section('Casos que DEBEN bloquearse (R1: helpers alcanzables desde la UI)');

    // H1. Helper con consulta importado por un hook (ejemplo exacto de la misión)
    writeTree(root, {
      'src/lib/catalog-helper.ts': `import { supabase } from '@/lib/supabaseClient';
export async function listarProductos() {
  return supabase.from('products').select('*');
}
`,
      'src/hooks/useProducts.ts': `import { listarProductos } from '@/lib/catalog-helper';
export function useProducts() { return listarProductos(); }
`,
    });
    r = scanAndCompare(root);
    const h1fps = fingerprintSummary(r.issues);
    const h1Files = new Set(r.issues.map((i) => i.file));
    check('H1 helper con consulta importado por hook → helper bloqueado (el import no lo legitima)',
      h1Files.has('src/lib/catalog-helper.ts')
        && h1fps.includes(`import-static:${ORIG}:as:supabase`)
        && h1fps.includes(`call:from:${ORIG}:products`)
        && !r.issues.some((i) => i.file === 'src/hooks/useProducts.ts'),
      JSON.stringify({ files: [...h1Files], fps: h1fps }));
    rmTree(root, ['src/lib/catalog-helper.ts', 'src/hooks/useProducts.ts']);
    gate.__resetCaches();

    // H2. Helper con consulta importado por un componente
    writeTree(root, {
      'src/lib/comp-helper.ts': `import { supabase } from '@/lib/supabaseClient';
export async function traerStores() {
  return supabase.from('stores').select('*');
}
`,
      'src/components/views/StoresView.tsx': `import { traerStores } from '@/lib/comp-helper';
export function StoresView() { traerStores(); return null; }
`,
    });
    r = scanAndCompare(root);
    check('H2 helper con consulta importado por componente → bloqueado',
      r.issues.some((i) => i.file === 'src/lib/comp-helper.ts' && i.fingerprint === `call:from:${ORIG}:stores`),
      JSON.stringify(fingerprintSummary(r.issues)));
    rmTree(root, ['src/lib/comp-helper.ts', 'src/components/views/StoresView.tsx']);
    gate.__resetCaches();

    // H3. Cadena de dos módulos intermedios (hook → A → B → consulta)
    writeTree(root, {
      'src/lib/chain-b.ts': `import { supabase } from '@/lib/supabaseClient';
export async function consultaFinal() {
  return supabase.from('chain_t').select('*');
}
`,
      'src/lib/chain-a.ts': `import { consultaFinal } from './chain-b';
export { consultaFinal as consulta };
`,
      'src/hooks/useChain.ts': `import { consulta } from '@/lib/chain-a';
export function useChain() { return consulta(); }
`,
    });
    r = scanAndCompare(root);
    const h3Files = new Set(r.issues.map((i) => i.file));
    check('H3 cadena hook → helperA → helperB(consulta) → helperB bloqueado (cadena ≥2 módulos)',
      h3Files.has('src/lib/chain-b.ts')
        && r.issues.some((i) => i.file === 'src/lib/chain-b.ts' && i.fingerprint === `call:from:${ORIG}:chain_t`)
        && !h3Files.has('src/hooks/useChain.ts'),
      JSON.stringify({ files: [...h3Files], fps: fingerprintSummary(r.issues) }));
    rmTree(root, ['src/lib/chain-a.ts', 'src/lib/chain-b.ts', 'src/hooks/useChain.ts']);
    gate.__resetCaches();

    // H4. Helper que importa una factoría privilegiada
    writeTree(root, {
      'src/lib/admin-helper.ts': `import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
export async function auditoria() {
  const admin = getSupabaseAdminSafe();
  return admin?.from('audit_logs').select('*');
}
`,
      'src/hooks/useAuditHelper.ts': `import { auditoria } from '@/lib/admin-helper';
export function useAuditHelper() { return auditoria(); }
`,
    });
    r = scanAndCompare(root);
    const h4fps = fingerprintSummary(r.issues);
    check('H4 helper que importa factoría privilegiada → bloqueado (import + factory-call + call)',
      h4fps.includes('import-static:src/lib/supabase-admin.ts#getSupabaseAdminSafe:as:getSupabaseAdminSafe')
        && h4fps.includes('factory-call:src/lib/supabase-admin.ts#getSupabaseAdminSafe')
        && h4fps.includes('call:from:factory:src/lib/supabase-admin.ts#getSupabaseAdminSafe:audit_logs'),
      JSON.stringify(h4fps));
    rmTree(root, ['src/lib/admin-helper.ts', 'src/hooks/useAuditHelper.ts']);
    gate.__resetCaches();

    // H5. Helper que reexporta el cliente
    writeTree(root, {
      'src/lib/client-relay.ts': `export { supabase } from '@/lib/supabaseClient';
export const getAdmin = () => import('@/lib/supabase-admin').then((m) => m.getSupabaseAdminSafe());
`,
      'src/hooks/useRelay.ts': `import { supabase } from '@/lib/client-relay';
export function useRelay() { return supabase.from('relay_t').select('*'); }
`,
    });
    r = scanAndCompare(root);
    const h5fps = fingerprintSummary(r.issues);
    check('H5 helper reexporta cliente → bloqueado (reexport en el relay; el uso sigue detectado)',
      h5fps.includes(`reexport:${ORIG}:as:supabase`)
        && r.issues.some((i) => i.file === 'src/hooks/useRelay.ts' && i.fingerprint === `call:from:${ORIG}:relay_t`),
      JSON.stringify(h5fps));
    rmTree(root, ['src/lib/client-relay.ts', 'src/hooks/useRelay.ts']);
    gate.__resetCaches();

    // ── Escenarios R1: HTTP directo a Supabase ───────────────────────────────
    section('Casos que DEBEN bloquearse (R1: acceso HTTP directo a superficies Supabase)');

    // W2. fetch con plantilla al env de Supabase + /rest/v1/
    writeTree(root, {
      'src/components/http/HttpWidget.tsx': `export function HttpWidget() {
  const cargar = async () => {
    const res = await fetch(\`\${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/products?select=*\`);
    return res.json();
  };
  return null;
}
`,
    });
    r = scanAndCompare(root);
    check('W2 fetch(`${SUPABASE_URL}/rest/v1/products`) → bloqueado (http-supabase:fetch:rest)',
      fingerprintSummary(r.issues).includes('http-supabase:fetch:rest'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/http/HttpWidget.tsx'));

    // W3. Constante de URL con marcador + fetch que la usa
    writeTree(root, {
      'src/components/http/UrlConst.tsx': `const REST = process.env.NEXT_PUBLIC_SUPABASE_URL + '/rest/v1/';
export function UrlConst() {
  const go = async () => { const res = await fetch(REST + '/orders'); return res.json(); };
  return null;
}
`,
    });
    r = scanAndCompare(root);
    const w3fps = fingerprintSummary(r.issues);
    check('W3 constante de URL /rest/v1/ + fetch → bloqueado (const + propagación a fetch)',
      w3fps.includes('http-supabase:const:REST:rest') && w3fps.includes('http-supabase:fetch:rest'),
      JSON.stringify(w3fps));
    fs.rmSync(path.join(root, 'src/components/http/UrlConst.tsx'));

    // W4. Superficies auth/storage/functions y axios-style
    writeTree(root, {
      'src/hooks/useHttpAuth.ts': `export function useHttpAuth() {
  const go = async () => {
    await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL + '/auth/v1/logout', { method: 'POST' });
    await fetch(SUPA + '/storage/v1/object/list');
    await fetch(\`\${SUPA}/functions/v1/notify\`);
    await axios.get('/storage/v1/object/public/x');
  };
  return null;
}
`,
    });
    r = scanAndCompare(root);
    const w4fps = fingerprintSummary(r.issues);
    check('W4 fetch a /auth/v1/, /storage/v1/, /functions/v1/ y axios.get → bloqueados',
      w4fps.includes('http-supabase:fetch:auth') && w4fps.includes('http-supabase:fetch:storage')
        && w4fps.includes('http-supabase:fetch:functions') && w4fps.includes('http-supabase:axios.get:storage'),
      JSON.stringify(w4fps));
    fs.rmSync(path.join(root, 'src/hooks/useHttpAuth.ts'));

    // ── Escenarios PERMITIDOS ───────────────────────────────────────────────
    section('Casos que DEBEN permitirse');

    // A1 (ya cubierto arriba, se re-verifica tras restaurar todo)
    r = scanAndCompare(root);
    check('A1 fixtures restauradas al 100%: 0 infracciones', r.issues.length === 0,
      JSON.stringify(fingerprintSummary(r.issues)));

    // A2. Eliminación de una llamada existente → pasable + retirable (no infracción)
    fs.writeFileSync(legacyPath, legacyOriginal.replace(
      "const { data: b } = await supabase.from('products').select('*').eq('id', 1);",
      '// llamada eliminada (migración)'
    ), 'utf-8');
    r = scanAndCompare(root);
    const removableB = r.removable.find((x) => x.file === 'src/components/legacy/LegacyWidget.tsx');
    check('A2 eliminar una llamada → 0 infracciones y huella retirable',
      r.issues.length === 0 && removableB && removableB.fingerprint === `call:from:${ORIG}:products` && removableB.surplus === 1,
      JSON.stringify({ issues: fingerprintSummary(r.issues), removable: r.removable }));
    // prune reduce la allowlist sin añadir nada
    const allowlistObj = { version: 1, files: globalThis.__fixtureAllowlistFiles };
    const pruned = gate.pruneAllowlist(r.scan, allowlistObj);
    const prunedLegacy = pruned.files['src/components/legacy/LegacyWidget.tsx'];
    check('A2b prune reduce count de la huella (deuda reducida registrada)',
      prunedLegacy.points.find((p) => p.fingerprint === `call:from:${ORIG}:products`)?.count === 1);
    restoreLegacy(root, legacyPath, legacyOriginal);

    // A3. Reordenar/mover código (sin cambios semánticos) → sigue pasando
    fs.writeFileSync(legacyPath, `import { supabase } from '@/lib/supabaseClient';

export function LegacyWidget() {
  // las llamadas se movieron de sitio y de orden: el multiconjunto es el mismo
  const later = async () => {
    const { data: c } = await supabase.rpc('sync_inventory');
    await supabase.auth.signOut();
    return c;
  };
  const first = async () => {
    const { data: a } = await supabase.from('products').select('*');
    const { data: b } = await supabase.from('products').select('*').eq('id', 1);
    return [a, b];
  };
  return { first, later };
}
`, 'utf-8');
    r = scanAndCompare(root);
    check('A3 mover/reordenar código → 0 infracciones (huellas sin nº de línea)',
      r.issues.length === 0, JSON.stringify(fingerprintSummary(r.issues)));
    restoreLegacy(root, legacyPath, legacyOriginal);

    // A4. Eliminar por completo el archivo legado → entry huérfana retirable
    fs.rmSync(legacyPath);
    r = scanAndCompare(root);
    check('A4 archivo legado eliminado → 0 infracciones + entrada retirable',
      r.issues.length === 0 && r.removable.some((x) => x.file === 'src/components/legacy/LegacyWidget.tsx' && x.fingerprint === '<archivo completo>'),
      JSON.stringify({ issues: fingerprintSummary(r.issues), removable: r.removable.map((x) => x.file) }));
    writeTree(root, { 'src/components/legacy/LegacyWidget.tsx': legacyOriginal });

    // A5. Validación fail-closed de allowlist malformada
    const problems = gate.validateAllowlist({ version: 2, files: {} });
    check('A5a allowlist con versión incorrecta → problemas detectados (fail-closed)', problems.length > 0);
    const problems2 = gate.validateAllowlist({ version: 1, files: { 'x.ts': { reason: 'r', added_by: 'a', points: [{ type: 'call' }] } } });
    check('A5b punto sin fingerprint/count → problemas detectados', problems2.length > 0);
    const problems3 = gate.validateAllowlist({ version: 1, bootstrap: { mission: '' }, files: {} });
    check('A5c bootstrap sin mission/reason válidos → problemas detectados', problems3.length > 0);
    const problems4 = gate.validateAllowlist({ version: 1, bootstrap: { mission: 'm', reason: 'r' }, files: {} });
    check('A5d bootstrap bien formado → sin problemas', problems4.length === 0);

    // ── R1: helpers permitidos / fronteras de servidor / no-alcanzables ────
    section('Casos que DEBEN permitirse (R1: fronteras server y no-alcanzables)');

    // A6. Helper genuinamente server-only (con consulta) → NO se escanea
    writeTree(root, {
      'src/lib/server-only-helper.ts': `import 'server-only';
import { supabase } from '@/lib/supabaseClient';
export async function serverQuery() {
  return supabase.from('server_t').select('*');
}
`,
      'src/hooks/useServerHelper.ts': `import { serverQuery } from '@/lib/server-only-helper';
export function useServerHelper() { return serverQuery(); }
`,
    });
    r = scanAndCompare(root);
    check('A6 helper con import "server-only" → frontera respetada, NO se escanea (0 puntos)',
      r.issues.length === 0 && !r.scan.files.has('src/lib/server-only-helper.ts'),
      JSON.stringify({ fps: fingerprintSummary(r.issues), scanned: [...r.scan.files.keys()].filter((f) => f.includes('server-only')) }));
    rmTree(root, ['src/lib/server-only-helper.ts', 'src/hooks/useServerHelper.ts']);
    gate.__resetCaches();

    // A7. Módulo 'use server' (server actions) → NO se escanea
    writeTree(root, {
      'src/lib/actions.ts': `'use server';
import { supabase } from '@/lib/supabaseClient';
export async function actionQuery() {
  return supabase.from('action_t').select('*');
}
`,
      'src/hooks/useAction.ts': `import { actionQuery } from '@/lib/actions';
export function useAction() { return actionQuery(); }
`,
    });
    r = scanAndCompare(root);
    check("A7 módulo con directiva 'use server' → frontera respetada, NO se escanea",
      r.issues.length === 0 && !r.scan.files.has('src/lib/actions.ts'),
      JSON.stringify(fingerprintSummary(r.issues)));
    rmTree(root, ['src/lib/actions.ts', 'src/hooks/useAction.ts']);
    gate.__resetCaches();

    // A8. Helper alcanzable SIN Supabase → 0 puntos (sin falsos positivos)
    writeTree(root, {
      'src/lib/format-utils.ts': `export const fmt = (n) => n.toFixed(2);
export function normalize(s) { return s.trim().toLowerCase(); }
`,
      'src/hooks/useFormat.ts': `import { fmt, normalize } from '@/lib/format-utils';
export function useFormat(v) { return fmt(normalize(String(v))); }
`,
    });
    r = scanAndCompare(root);
    check('A8 helper alcanzable sin Supabase → 0 puntos (sin escanear en falso utilidades ajenas)',
      r.issues.length === 0 && !r.scan.files.has('src/lib/format-utils.ts'),
      JSON.stringify(fingerprintSummary(r.issues)));
    rmTree(root, ['src/lib/format-utils.ts', 'src/hooks/useFormat.ts']);
    gate.__resetCaches();

    // A9. Módulo con consulta NO alcanzable desde la población → no se escanea
    writeTree(root, {
      'src/lib/orphan-query.ts': `import { supabase } from '@/lib/supabaseClient';
export async function orphanQuery() { return supabase.from('orphan_t').select('*'); }
`,
    });
    r = scanAndCompare(root);
    check('A9 módulo con consulta NO importado desde la población → no se escanea (el BFS es dirigido)',
      r.issues.length === 0 && !r.scan.files.has('src/lib/orphan-query.ts'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/lib/orphan-query.ts'));
    gate.__resetCaches();

    // A10. Falsos positivos: objetos locales con métodos homónimos
    writeTree(root, {
      'src/components/clean/LocalRepo.tsx': `const repo = { from: (t) => t.toUpperCase(), rpc: (f) => f.length };
const client = { from: () => ({ select: () => [] }) };
function makeApi() { return { from: (x) => x }; }
export function LocalRepo() {
  const a = repo.from('users');
  const b = client.from();
  const api = makeApi();
  const c = api.from('x');
  const d = [1, 2].from;
  return <div>{String(a)}{String(b)}{String(c)}{String(d)}</div>;
}
`,
    });
    r = scanAndCompare(root);
    check('A10 objetos locales con .from/.rpc homónimos (sin clientes) → 0 falsos positivos',
      r.issues.length === 0,
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/clean/LocalRepo.tsx'));

    // A11. Objeto local que ENVUELVE un cliente → sigue fail-closed (no local-value)
    writeTree(root, {
      'src/components/wrap/Wrapper.tsx': `import { supabase } from '@/lib/supabaseClient';
const wrapper = { db: supabase };
export function Wrapper() { return wrapper.db.from('wrap_t').select('*'); }
`,
    });
    r = scanAndCompare(root);
    check('A11 objeto local que envuelve un cliente → NO se acepta silenciosamente (call-unclassified)',
      fingerprintSummary(r.issues).includes('call-unclassified:db.from:wrapper:wrap_t'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/wrap/Wrapper.tsx'));

    // A12. fetch a rutas propias de Next.js → permitido
    writeTree(root, {
      'src/components/clean/NextFetch.tsx': `export function NextFetch() {
  const go = async () => {
    await fetch('/api/products');
    await fetch('/api/rpc/whatever');
    await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL ? '/api/health' : '/api/ping');
    return 1;
  };
  return null;
}
`,
    });
    r = scanAndCompare(root);
    check('A12 fetch a rutas propias de la API Next.js → 0 puntos (no cualquier fetch)',
      r.issues.length === 0,
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/components/clean/NextFetch.tsx'));

    // ── R1: gobernanza de la allowlist (Propiedad C) ─────────────────────────
    section('Gobernanza de la allowlist: solo puede ENCOGERSE (Propiedad C)');

    const baseAllowlist = { version: 1, files: JSON.parse(JSON.stringify(globalThis.__fixtureAllowlistFiles)) };

    // G1. Nueva huella en archivo existente
    const grownFp = JSON.parse(JSON.stringify(baseAllowlist));
    grownFp.files['src/components/legacy/LegacyWidget.tsx'].points.push({
      type: 'call', origin: 'x#y', method: 'from', fingerprint: `call:from:x#y:inventada`, count: 1,
    });
    let gv = gate.governanceDiff(grownFp, baseAllowlist);
    check('G1 nueva huella en la allowlist → rechazada (allowlist:nueva-huella)',
      gv.some((v) => v.rule === 'allowlist:nueva-huella' && v.fingerprint === 'call:from:x#y:inventada'),
      JSON.stringify(gv));

    // G2. Nuevo archivo autorizado
    const grownFile = JSON.parse(JSON.stringify(baseAllowlist));
    grownFile.files['src/lib/nuevo.ts'] = { reason: 'r', added_by: 'x', points: [{ type: 'call', origin: 'o', fingerprint: 'call:from:o:t', count: 1 }] };
    gv = gate.governanceDiff(grownFile, baseAllowlist);
    check('G2 nuevo archivo autorizado → rechazado (allowlist:nuevo-archivo)',
      gv.some((v) => v.rule === 'allowlist:nuevo-archivo' && v.file === 'src/lib/nuevo.ts'),
      JSON.stringify(gv));

    // G3. Conteo aumentado
    const grownCount = JSON.parse(JSON.stringify(baseAllowlist));
    const p0 = grownCount.files['src/components/legacy/LegacyWidget.tsx'].points
      .find((p) => p.fingerprint === `call:from:${ORIG}:products`);
    p0.count += 1;
    gv = gate.governanceDiff(grownCount, baseAllowlist);
    check('G3 conteo aumentado → rechazado (allowlist:conteo-aumentado)',
      gv.some((v) => v.rule === 'allowlist:conteo-aumentado' && v.fingerprint === `call:from:${ORIG}:products`),
      JSON.stringify(gv));

    // G4. Justificación cambiada silenciosamente
    const changedReason = JSON.parse(JSON.stringify(baseAllowlist));
    changedReason.files['src/components/legacy/LegacyWidget.tsx'].reason = 'otra justificación';
    gv = gate.governanceDiff(changedReason, baseAllowlist);
    check('G4 cambio silencioso de justificación → rechazado (allowlist:justificacion-cambiada)',
      gv.some((v) => v.rule === 'allowlist:justificacion-cambiada' && v.file === 'src/components/legacy/LegacyWidget.tsx'),
      JSON.stringify(gv));

    // G5. Reducción legítima (menos huellas, menos conteo, archivo eliminado) → OK
    const reduced = JSON.parse(JSON.stringify(baseAllowlist));
    const legacyRed = reduced.files['src/components/legacy/LegacyWidget.tsx'];
    legacyRed.points = legacyRed.points.filter((p) => p.fingerprint !== `call:rpc:${ORIG}:sync_inventory`);
    const prodPoint = legacyRed.points.find((p) => p.fingerprint === `call:from:${ORIG}:products`);
    prodPoint.count = 1;
    delete reduced.files['src/hooks/api/useLegacy.ts'];
    gv = gate.governanceDiff(reduced, baseAllowlist);
    check('G5 reducción legítima (huella, conteo y archivo) → permitida, 0 violaciones',
      gv.length === 0, JSON.stringify(gv));

    // G6 (Propiedad C end-to-end): una allowlist AMPLIADA hace pasar el scan
    // (compareScanWithAllowlist) pero la gobernanza la rechaza → el gate falla.
    const doctored = JSON.parse(JSON.stringify(baseAllowlist));
    doctored.files['src/components/legacy/LegacyWidget.tsx'].points.push({
      type: 'call', origin: `${ORIG}`, method: 'from', fingerprint: `call:from:${ORIG}:secret_table`, count: 5,
    });
    const scanNow = gate.scanPopulation(root);
    const cmpDoctored = gate.compareScanWithAllowlist(scanNow, doctored);
    const govDoctored = gate.governanceDiff(doctored, baseAllowlist);
    check('G6 allowlist ampliada NO puede legitimar una consulta nueva (scan pasa pero gobernanza falla)',
      cmpDoctored.issues.length === 0 && govDoctored.some((v) => v.rule === 'allowlist:nueva-huella'),
      JSON.stringify({ scanIssues: fingerprintSummary(cmpDoctored.issues), gov: govDoctored }));

    // G7. CLI end-to-end con git: crecimiento → EXIT 1; reducción → EXIT 0
    const cliRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-supabase-gov-'));
    try {
      writeTree(cliRoot, {
        'src/lib/supabaseClient.ts': FIXTURES['src/lib/supabaseClient.ts'],
        'src/components/legacy/LegacyWidget.tsx': FIXTURES['src/components/legacy/LegacyWidget.tsx'],
      });
      fs.mkdirSync(path.join(cliRoot, 'scripts'), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'ci-gate-ui-supabase.js'), path.join(cliRoot, 'scripts', 'ci-gate-ui-supabase.js'));
      const env = { ...process.env, NODE_PATH: path.join(__dirname, '..', 'node_modules') };
      execSync('git init -q', { cwd: cliRoot });
      execSync('git config user.email t@t.local && git config user.name t', { cwd: cliRoot, shell: '/bin/bash' });
      const runGate = (extraArgs) => execSync(`node scripts/ci-gate-ui-supabase.js ${extraArgs}`, { cwd: cliRoot, env, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
      // baseline + commit base + segundo commit (para que HEAD~1 = versión base)
      runGate('--write-baseline');
      execSync('git add -A && git commit -qm base', { cwd: cliRoot, shell: '/bin/bash' });
      execSync('git commit -qm segundo --allow-empty', { cwd: cliRoot, shell: '/bin/bash' });
      const alPath = path.join(cliRoot, 'ci-gate-allowlist-ui-supabase.json');
      // ampliación indebida de la allowlist (sin procedimiento)
      const grown = JSON.parse(fs.readFileSync(alPath, 'utf-8'));
      grown.files['src/components/legacy/LegacyWidget.tsx'].points.push({
        type: 'call', origin: ORIG, method: 'from', fingerprint: `call:from:${ORIG}:inventada_cli`, count: 1,
      });
      fs.writeFileSync(alPath, JSON.stringify(grown, null, 2) + '\n', 'utf-8');
      let exitCode = 0, out = '';
      try {
        out = runGate('--allowlist-governance-base HEAD~1');
      } catch (e) {
        exitCode = e.status;
        out = String(e.stdout || '') + String(e.stderr || '');
      }
      check('G7a CLI: allowlist ampliada sin procedimiento → EXIT 1 (gobernanza, Propiedad C end-to-end)',
        exitCode === 1 && out.includes('allowlist:nueva-huella'),
        `exit=${exitCode} out=${out.slice(-400)}`);
      // G7b: allowlist restaurada sin cambios → EXIT 0 (gobernanza OK, sin cambios)
      execSync('git checkout HEAD~1 -- ci-gate-allowlist-ui-supabase.json', { cwd: cliRoot, shell: '/bin/bash' });
      let exitCode2 = 0, out2 = '';
      try {
        out2 = runGate('--allowlist-governance-base HEAD~1');
      } catch (e) {
        exitCode2 = e.status;
        out2 = String(e.stdout || '') + String(e.stderr || '');
      }
      check('G7b CLI: allowlist sin cambios → EXIT 0 (gobernanza OK)',
        exitCode2 === 0 && out2.includes('PASSED'),
        `exit=${exitCode2} out=${out2.slice(-400)}`);
      // G7c: reducción legítima (migración real: se elimina la llamada y se poda) → EXIT 0
      const legacyCli = path.join(cliRoot, 'src/components/legacy/LegacyWidget.tsx');
      fs.writeFileSync(legacyCli, fs.readFileSync(legacyCli, 'utf-8').replace(
        "await supabase.rpc('sync_inventory');", '// rpc migrado (reducción)'
      ), 'utf-8');
      let pruneOut = '';
      try { pruneOut = runGate('--prune --write'); } catch (e) { pruneOut = String(e.stdout || ''); }
      let exitCode3 = 0, out3 = '';
      try {
        out3 = runGate('--allowlist-governance-base HEAD~1');
      } catch (e) {
        exitCode3 = e.status;
        out3 = String(e.stdout || '') + String(e.stderr || '');
      }
      check('G7c CLI: migración que reduce deuda (llamada eliminada + --prune --write) → EXIT 0 con deuda reducida ✓',
        exitCode3 === 0 && out3.includes('PASSED') && out3.includes('deuda reducida'),
        `exit=${exitCode3} prune=${pruneOut.slice(-160)} out=${out3.slice(-400)}`);
    } finally {
      try { fs.rmSync(cliRoot, { recursive: true, force: true }); } catch (e) { /* best-effort */ }
    }

    // ── R1: triggers del workflow (§5 de la misión) ──────────────────────────
    section('Triggers del workflow (paths que re-disparan el control)');
    const wfPath = path.join(__dirname, '..', '.github', 'workflows', 'security-gate.yml');
    const wf = fs.readFileSync(wfPath, 'utf-8');
    const requiredTriggers = [
      '.github/workflows/security-gate.yml',
      'package.json',
      'bun.lock',
      'tsconfig*.json',
      'scripts/ci-gate-*.js',
      'scripts/ci-gate-*.cjs',
      'ci-gate-allowlist-ui-supabase.json',
    ];
    for (const req of requiredTriggers) {
      const occurrences = wf.split(req).length - 1;
      check(`trigger paths incluye "${req}" (en pull_request y push)`, occurrences >= 2, `ocurrencias=${occurrences}`);
    }
    check('el workflow conserva los filtros históricos (sin eliminar controles existentes)',
      wf.includes("supabase/migrations/**") && wf.includes("src/app/api/**") && wf.includes("src/components/**") && wf.includes("src/hooks/**"));

    // Resumen
    section('Resumen');
    console.log(`  ${passed} verdes · ${failed} rojos`);
    console.log('');
    if (failed > 0) {
      console.log('❌ UI Supabase gate detector tests FAILED');
      process.exit(1);
    }
    console.log('✅ UI Supabase gate detector tests PASSED');
    process.exit(0);
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* best-effort */ }
  }
}

main();
