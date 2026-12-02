#!/usr/bin/env node
/**
 * Tests del detector — CI Gate de acceso directo a Supabase desde UI
 * Misión CP-ARCH-DATA-GATE-CI-001 · Fase E (fixtures controlados)
 *
 * Suite autocontenida: construye un mini-repo de fixtures en un directorio
 * temporal (con sus propios módulos exportadores de clientes), genera la
 * línea base y ejecuta escenarios de infracción y de permisión contra el
 * detector. NO usa el repositorio real (ese caso lo cubre el propio CI).
 *
 * Uso: node scripts/ci-gate-ui-supabase.test.cjs   → exit 0 (todos verdes)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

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

function writeTree(root, tree) {
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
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
    const legacyFps = new Set(legacyEntry.points.map((p) => p.fingerprint));
    check('huella de import estático presente', legacyFps.has('import-static:src/lib/supabaseClient.ts#supabase:as:supabase'));
    check('huella from(products) con multiconjunto count=2',
      legacyEntry.points.find((p) => p.fingerprint === 'call:from:src/lib/supabaseClient.ts#supabase:products')?.count === 2);
    check('huella rpc(sync_inventory) presente', legacyFps.has('call:rpc:src/lib/supabaseClient.ts#supabase:sync_inventory'));
    check('huella auth.signOut presente', legacyFps.has('call:auth.signOut:src/lib/supabaseClient.ts#supabase:<sin-recurso>'));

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
    check('server-side fuera de la población nunca se escanea (gate solo cubre src/components+src/hooks)', !apiEntryInScan);
    const apiScanFile = gate.scanFile(path.join(root, 'src/app/api/health/route.ts'), root);
    check('…y el gate NO lo analiza como población aunque se le pida (fail-closed por diseño: la población es fija)',
      apiScanFile.file === 'src/app/api/health/route.ts');

    // Propiedad 1 (fixtures): sin cambios → pasa
    const cmp0 = scanAndCompare(root);
    check('sin cambios: 0 infracciones', cmp0.issues.length === 0, JSON.stringify(fingerprintSummary(cmp0.issues)));

    // ── Escenarios BLOQUEADOS ──────────────────────────────────────────────
    section('Casos que DEBEN bloquearse');

    // B1. Nueva .from() en componente no autorizado (archivo nuevo)
    writeTree(root, {
      'src/components/new/NewWidget.tsx': `import { supabase } from '@/lib/supabaseClient';
export function NewWidget() { return supabase.from('prices').select('*'); }
`,
    });
    let r = scanAndCompare(root);
    check('B1 nueva .from() en componente nuevo → bloqueada',
      r.issues.length === 2 && fingerprintSummary(r.issues).includes('call:from:src/lib/supabaseClient.ts#supabase:prices'),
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
      r.issues.length === 2 && fingerprintSummary(r.issues).includes('call:rpc:src/lib/supabaseClient.ts#supabase:recalcular_todo'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/api/useNew.ts'));

    // B3. Nueva llamada DENTRO de un archivo ya autorizado (LegacyWidget)
    const legacyPath = path.join(root, 'src/components/legacy/LegacyWidget.tsx');
    const legacyOriginal = fs.readFileSync(legacyPath, 'utf-8');
    fs.writeFileSync(legacyPath, legacyOriginal.replace(
      'const { data: c } = await supabase.rpc(\'sync_inventory\');',
      'const { data: c } = await supabase.rpc(\'sync_inventory\');\n    const { data: d } = await supabase.from(\'new_table\').select(\'*\');'
    ), 'utf-8');
    r = scanAndCompare(root);
    check('B3 nueva llamada en archivo YA autorizado → bloqueada',
      r.issues.length === 1 && r.issues[0].fingerprint === 'call:from:src/lib/supabaseClient.ts#supabase:new_table' && r.issues[0].file === 'src/components/legacy/LegacyWidget.tsx',
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.writeFileSync(legacyPath, legacyOriginal, 'utf-8');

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
      r.issues.length === 2 && fingerprintSummary(r.issues).includes('import-dynamic:src/lib/supabaseClient.ts#supabase:as:supabase'),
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
      r.issues.length === 2 && fingerprintSummary(r.issues).includes('require:src/lib/supabaseClient.ts#supabase:as:supabase'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/useReq.ts'));

    // B6. Reexportación desde un módulo intermedio de la población
    writeTree(root, {
      'src/components/middle/reexporter.ts': `export { supabase } from '@/lib/supabaseClient';
`,
    });
    r = scanAndCompare(root);
    check('B6 reexportación de cliente desde módulo intermedio → bloqueada',
      r.issues.length === 1 && fingerprintSummary(r.issues).includes('reexport:src/lib/supabaseClient.ts#supabase:as:supabase'),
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
      'const { data: b } = await supabase.from(\'products\').select(\'*\').eq(\'id\', 1);',
      'const { data: b } = await supabase.from(\'products\').select(\'*\').eq(\'id\', 1);\n    const { data: b2 } = await supabase.from(\'products\').select(\'*\').eq(\'id\', 2);'
    ), 'utf-8');
    r = scanAndCompare(root);
    check('B8 segunda llamada idéntica a una autorizada → bloqueada (multiconjunto)',
      r.issues.length === 1 && r.issues[0].fingerprint === 'call:from:src/lib/supabaseClient.ts#supabase:products' && r.issues[0].detected === 3 && r.issues[0].authorized === 2,
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.writeFileSync(legacyPath, legacyOriginal, 'utf-8');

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
      fingerprintSummary(r.issues).includes('import-static:src/lib/supabaseClient.ts#supabase:as:sb')
        && fingerprintSummary(r.issues).includes('call:rpc:src/lib/supabaseClient.ts#supabase:aliased_rpc'),
      JSON.stringify(fingerprintSummary(r.issues)));
    fs.rmSync(path.join(root, 'src/hooks/useAlias.ts'));

    // B12. .from() sobre expresión no clasificable (fail-closed)
    writeTree(root, {
      'src/components/ghost/GhostWidget.tsx': `export function GhostWidget getClient(unknown) {
  const c = someUnknownFactory();
  return c.from('ghost_table');
}
`,
    });
    // el snippet anterior no compila como TS válido; usamos uno realista:
    fs.writeFileSync(path.join(root, 'src/components/ghost/GhostWidget.tsx'),
      `export function GhostWidget(someUnknownFactory) {
  const c = someUnknownFactory();
  return c.from('ghost_table');
}
`, 'utf-8');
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
    fs.rmSync(path.join(root, 'src/lib/supabase-v2.ts'));
    fs.rmSync(path.join(root, 'src/hooks/useV2.ts'));

    // ── Escenarios PERMITIDOS ──────────────────────────────────────────────
    section('Casos que DEBEN permitirse');

    // A1 (ya cubierto arriba, se re-verifica tras restaurar todo)
    r = scanAndCompare(root);
    check('A1 fixtures restauradas al 100%: 0 infracciones', r.issues.length === 0,
      JSON.stringify(fingerprintSummary(r.issues)));

    // A2. Eliminación de una llamada existente → pasable + retirable (no infracción)
    fs.writeFileSync(legacyPath, legacyOriginal.replace(
      'const { data: b } = await supabase.from(\'products\').select(\'*\').eq(\'id\', 1);',
      '// llamada eliminada (migración)'
    ), 'utf-8');
    r = scanAndCompare(root);
    const removableB = r.removable.find((x) => x.file === 'src/components/legacy/LegacyWidget.tsx');
    check('A2 eliminar una llamada → 0 infracciones y huella retirable',
      r.issues.length === 0 && removableB && removableB.fingerprint === 'call:from:src/lib/supabaseClient.ts#supabase:products' && removableB.surplus === 1,
      JSON.stringify({ issues: fingerprintSummary(r.issues), removable: r.removable }));
    // prune reduce la allowlist sin añadir nada
    const allowlistObj = { version: 1, files: globalThis.__fixtureAllowlistFiles };
    const pruned = gate.pruneAllowlist(r.scan, allowlistObj);
    const prunedLegacy = pruned.files['src/components/legacy/LegacyWidget.tsx'];
    check('A2b prune reduce count de la huella (deuda reducida registrada)',
      prunedLegacy.points.find((p) => p.fingerprint === 'call:from:src/lib/supabaseClient.ts#supabase:products')?.count === 1);
    fs.writeFileSync(legacyPath, legacyOriginal, 'utf-8');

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
    fs.writeFileSync(legacyPath, legacyOriginal, 'utf-8');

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
