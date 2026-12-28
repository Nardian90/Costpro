#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-GW-F8 — Inventario H-06 reproducible (reconciliación histórica ↔ código actual).
 *
 * Unidad de conteo = 1 archivo route.ts (1 «ruta»; un archivo con GET+POST cuenta UNA vez,
 * aunque use varias funciones privilegiadas). Recorre src/app/api con fs (no rg: la regla
 * .gitignore `download/` oculta reports/download/[runId]/route.ts a ripgrep — nota B-2).
 *
 * Método:
 *  1. Se eliminan comentarios de bloque y de línea completa antes de buscar patrones
 *     (evita falsos positivos por documentación, p. ej. el comentario residual de
 *     cash-report/adjustments).
 *  2. Orígenes privilegiados detectados:
 *       FACTORY   — getSupabaseAdminClient|getAdminClient|getSupabaseAdminSafe|getSupabaseAdmin()
 *       INLINE    — createClient() importado de @supabase/supabase-js en la propia ruta
 *       ENVKEY    — referencia directa a SUPABASE_SERVICE_ROLE_KEY
 *       HELPER    — la ruta importa un módulo local (profundidad ≤ 3, excluida la
 *                   infraestructura de auth/rate-limit/rls/logger) que a su vez obtiene
 *                   cliente admin (fábrica o createClient) → privilegio ENCAPSULADO.
 *  3. Escrituras directas = .insert(|.update(|.upsert(|.delete( en el cuerpo de la ruta
 *     (sin RPC ni servicio intermedio).
 *
 * Uso: node docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/evidence/inventario-h06-f8.mjs [--json out.json] [--md out.md]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', '..');
const API_DIR = path.join(ROOT, 'src/app/api');
const SRC = path.join(ROOT, 'src');

const INFRA_EXCLUDED = new Set([
  'lib/auth-middleware', 'lib/auth', 'lib/rate-limit', 'lib/rate-limit/tenant-limiter',
  'lib/rls-middleware', 'lib/logger', 'lib/csrf', 'lib/supabase-admin', 'lib/supabase-session',
  'lib/observability/health-alerts', 'lib/observability', 'lib/auth-recovery',
]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name === 'route.ts') out.push(p);
  }
  return out;
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
}

const ADMIN_FACTORY_RE = /\b(getSupabaseAdminClient|getAdminClient|getSupabaseAdminSafe|getSupabaseAdmin)\s*\(/;
// Receptor + mutación. Se excluyen receptores no-DB (Map/Set/cache.delete, createHash().update)
// detectados en la verificación manual (costeo-dinamico, engineering-control).
const WRITE_RE = /([A-Za-z_$][\w$]*(?:\([^)]*\))?)?\.(insert|update|upsert|delete)\s*\(/g;
const NON_DB_RECEIVERS = new Set(['cache', 'map', 'set', 'weakmap', 'weakset']);
const RPC_RE = /\.rpc\s*\(\s*['"`]([A-Za-z0-9_]+)/g;
const SESSION_RE = /\b(getSupabaseForSession|getSupabaseAuthClient|supabaseForSession)\s*[(<]/;
const ANON_SINGLETON_RE = /\b(supabase|createServerClient)\b/;
const AUDIT_TABLES = new Set(['audit_logs', 'user_audit_log', 'service_audit_log']);

/** Tabla del último .from('x') anterior a la posición pos (misma sentencia, ventana 400 chars). */
function tableBefore(code, pos) {
  const win = code.slice(Math.max(0, pos - 400), pos);
  const ms = [...win.matchAll(/\.from\(\s*['"`]([A-Za-z0-9_]+)['"`]\s*\)/g)];
  return ms.length ? ms[ms.length - 1][1] : null;
}

function findWrites(code) {
  const out = [];
  for (const m of code.matchAll(WRITE_RE)) {
    const receiver = (m[1] || '').trim();
    if (receiver && (NON_DB_RECEIVERS.has(receiver.toLowerCase()) || receiver.startsWith('createHash'))) continue;
    // Cadena from('tabla').insert(...) → el receptor ES el from; la tabla sale de él.
    const chained = receiver.match(/^from\(\s*['"`]([A-Za-z0-9_]+)['"`]\s*\)$/);
    const table = chained ? chained[1] : tableBefore(code, m.index);
    out.push({ op: m[2], table, line: m[0].trim() });
  }
  return out;
}

function rel(p) { return path.relative(ROOT, p).split(path.sep).join('/'); }

/** resolve '@/x/y' → src/x/y.ts */
function resolveAlias(spec) {
  if (!spec.startsWith('@/')) return null;
  const base = path.join(SRC, spec.slice(2));
  for (const c of [base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/** La ruta NO es helper de sí misma: solo se inspectan sus imports locales. */
function helperViaImports(file) {
  const code = stripComments(fs.readFileSync(file, 'utf8'));
  for (const m of code.matchAll(/from\s+['"](@\/[^'"]+)['"]/g)) {
    const spec = m[1].slice(2);
    if (INFRA_EXCLUDED.has(spec)) continue;
    const r = resolveAlias(m[1]);
    if (!r) continue;
    const hit = moduleUsesAdmin(r, 1, new Set());
    if (hit) return hit;
  }
  return null;
}

function moduleUsesAdmin(file, depth = 0, seen = new Set()) {
  if (seen.has(file) || depth > 3) return null;
  seen.add(file);
  const raw = fs.readFileSync(file, 'utf8');
  const code = stripComments(raw);
  const importsAdminFactory = /from\s+['"]@\/lib\/supabase-admin['"]/.test(raw);
  const inlineWithKey = /createClient\s*\(/.test(code) && /SUPABASE_SERVICE_ROLE_KEY/.test(code);
  if (importsAdminFactory || inlineWithKey) return rel(file);
  for (const m of code.matchAll(/from\s+['"](@\/[^'"]+)['"]/g)) {
    const spec = m[1].slice(2);
    if (INFRA_EXCLUDED.has(spec)) continue;
    const r = resolveAlias(spec);
    if (!r) continue;
    const hit = moduleUsesAdmin(r, depth + 1, seen);
    if (hit) return hit;
  }
  return null;
}

const routes = walk(API_DIR).sort();
const rows = [];
for (const file of routes) {
  const raw = fs.readFileSync(file, 'utf8');
  const code = stripComments(raw);
  const apiPath = '/' + rel(file).replace('src/app/api/', '').replace(/\/route\.ts$/, '');

  const methods = [...code.matchAll(/export\s+(?:const|async\s+function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => m[1]);
  const imports = [...raw.matchAll(/from\s+['"](@\/[^'"]+|[^'"]*supabase-js[^'"]*)['"]/g)].map((m) => m[1]);

  const factory = ADMIN_FACTORY_RE.test(code);
  const inlineCreate = /\bcreateClient\s*\(/.test(code) && imports.some((i) => i.includes('supabase-js'));
  const envKey = /SUPABASE_SERVICE_ROLE_KEY/.test(code);
  const helper = helperViaImports(file);
  const session = SESSION_RE.test(code);
  const anonImport = /import\s*\{[^}]*\b(supabase|createServerClient)\b[^}]*\}\s*from\s+['"]@\/lib\/supabaseClient['"]/.test(raw);
  const anonUsed = anonImport && ANON_SINGLETON_RE.test(code.replace(/import[^;]*;/g, ''));
  const writes = findWrites(code);
  const writeLines = writes.map((w) => `${w.op}:${w.table || '?'}`);
  const tables = [...new Set(writes.map((w) => w.table).filter(Boolean))];
  const auditOnly = writes.length > 0 && tables.length > 0 && tables.every((t) => AUDIT_TABLES.has(t));
  const rpcs = [...code.matchAll(RPC_RE)].map((m) => m[1]);
  const gatewayImport = imports.filter((i) => i.startsWith('@/server/'));
  const libServiceImport = imports.filter((i) => i.startsWith('@/services/') || /^@\/lib\/.*service/.test(i));
  const auth = {
    withAuth: /\bwithAuth\b/.test(code), withStoreAccess: /\bwithStoreAccess\b/.test(code),
    withRole: /\bwithRole\b/.test(code), withSecurity: /\bwithSecurity\b/.test(code),
    canManageStore: /\bcanManageStore\b/.test(code), canViewStore: /\bcanViewStore\b/.test(code),
    cronSecret: /CRON_SECRET/.test(code), getServerSession: /\bgetServerSession\b/.test(code),
  };
  // ¿la escritura ocurre en un módulo de servicio (helper) y no en la ruta?
  const writesInService = writes.length === 0 && helper && /\/(services|server)\//.test(helper);

  const privileged = factory || inlineCreate || envKey || Boolean(helper);
  const origin = [
    factory && 'FACTORY', inlineCreate && 'INLINE', envKey && 'ENVKEY', helper && `HELPER:${helper}`,
  ].filter(Boolean).join('+') || 'NONE';
  const client = privileged ? 'service_role' : session ? 'sesion' : anonUsed ? 'anon' : 'ninguno-directo';

  let cls;
  if (writes.length > 0 && privileged) cls = auditOnly ? 'AUDITORIA_DIRECTA+service_role' : 'ESCRITURA_DIRECTA+service_role';
  else if (writes.length > 0 && session) cls = auditOnly ? 'AUDITORIA_DIRECTA+sesion' : 'ESCRITURA_DIRECTA+sesion';
  else if (writes.length > 0 && anonUsed) cls = 'ESCRITURA_DIRECTA+anon';
  else if (writes.length > 0) cls = 'ESCRITURA_DIRECTA+otro';
  else if (gatewayImport.length) cls = 'PUERTA_DE_DOMINIO';
  else if (rpcs.length && privileged) cls = 'RPC+service_role';
  else if (rpcs.length && session) cls = 'RPC_AUTORIZADO';
  else if (rpcs.length) cls = 'RPC';
  else if (privileged) cls = 'LECTURA_PRIVILEGIADA';
  else if (session) cls = 'LECTURA_SESION';
  else if (anonUsed) cls = 'LECTURA_ANON';
  else cls = 'SIN_ACCESO_DIRECTO';
  // «artesanal» = privilegio obtenido EN la propia ruta (fábrica/inline/env), no encapsulado en helper
  const artisanal = factory || inlineCreate || envKey;

  rows.push({
    ruta: apiPath, archivo: rel(file), dominio: apiPath.split('/')[1], metodos: methods,
    operacion: writes.length ? (methods.some((m) => m === 'GET') ? 'lectura+escritura' : 'escritura') : 'lectura',
    clase: cls, acceso: client, origen_privilegiado: privileged ? origin : '-',
    factory, inlineCreate, envKey, helper, session, anonUsed,
    escrituras: writes.length, tablas: tables, auditOnly, artisanal, writeLines,
    rpcs: [...new Set(rpcs)], gateway: gatewayImport, libService: libServiceImport,
    lineas: raw.split('\n').length, auth, writeLines,
  });
}

// ---------- Resumen ----------
const count = (f) => rows.filter(f).length;
const directWrite = rows.filter((r) => r.clase.startsWith('ESCRITURA_DIRECTA'));
const auditOnly = rows.filter((r) => r.clase.startsWith('AUDITORIA_DIRECTA'));
const srvRole = (r) => r.factory || r.inlineCreate || r.envKey || r.helper;
const summary = {
  rutas: rows.length,
  handlers: rows.reduce((a, r) => a + r.metodos.length, 0),
  escritura_directa_datos: directWrite.length,
  escritura_directa_datos_service_role: count((r) => r.clase === 'ESCRITURA_DIRECTA+service_role'),
  escritura_directa_datos_sesion: count((r) => r.clase === 'ESCRITURA_DIRECTA+sesion'),
  escritura_directa_datos_anon: count((r) => r.clase === 'ESCRITURA_DIRECTA+anon'),
  escritura_directa_datos_otro: count((r) => r.clase === 'ESCRITURA_DIRECTA+otro'),
  escritura_solo_auditoria: auditOnly.length,
  escritura_solo_auditoria_service_role: count((r) => r.clase === 'AUDITORIA_DIRECTA+service_role'),
  escritura_solo_auditoria_sesion: count((r) => r.clase === 'AUDITORIA_DIRECTA+sesion'),
  escritura_directa_total_hist: directWrite.length + auditOnly.length,
  escritura_directa_total_hist_service_role: directWrite.concat(auditOnly).filter((r) => r.clase.endsWith('+service_role')).length,
  rutas_service_role_cualquier_via: count(srvRole),
  service_role_artesanal_en_ruta: count((r) => r.artisanal),
  service_role_fabrica: count((r) => r.factory),
  createClient_inline: count((r) => r.inlineCreate),
  service_role_env_key_directo: count((r) => r.envKey),
  service_role_encapsulado_en_helper: count((r) => !r.artisanal && r.helper),
  singleton_anon_en_server: count((r) => r.anonUsed),
  puerta_de_dominio: count((r) => r.clase === 'PUERTA_DE_DOMINIO'),
  puerta_de_dominio_con_privilegio_en_gateway: count((r) => r.clase === 'PUERTA_DE_DOMINIO' && r.helper),
  rpc_con_sesion: count((r) => r.clase === 'RPC_AUTORIZADO'),
  rpc_con_service_role: count((r) => r.clase === 'RPC+service_role'),
  rpc_sin_cliente_identificado: count((r) => r.clase === 'RPC'),
  lectura_privilegiada: count((r) => r.clase === 'LECTURA_PRIVILEGIADA'),
  lectura_sesion: count((r) => r.clase === 'LECTURA_SESION'),
  lectura_anon: count((r) => r.clase === 'LECTURA_ANON'),
  sin_acceso_directo: count((r) => r.clase === 'SIN_ACCESO_DIRECTO'),
  por_dominio: {},
};
for (const r of rows) {
  const d = (summary.por_dominio[r.dominio] ||= { rutas: 0, escritura_directa: 0, solo_auditoria: 0, service_role_artesanal: 0, privileged_via_helper: 0, anon: 0, puerta: 0 });
  d.rutas++;
  if (r.clase.startsWith('ESCRITURA_DIRECTA')) d.escritura_directa++;
  if (r.clase.startsWith('AUDITORIA_DIRECTA')) d.solo_auditoria++;
  if (r.artisanal) d.service_role_artesanal++;
  else if (r.helper) d.privileged_via_helper++;
  if (r.anonUsed) d.anon++;
  if (r.clase === 'PUERTA_DE_DOMINIO') d.puerta++;
}

const outJson = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const outMd = process.argv.includes('--md') ? process.argv[process.argv.indexOf('--md') + 1] : null;
if (outJson) fs.writeFileSync(outJson, JSON.stringify({ summary, rows }, null, 2) + '\n');
if (outMd) {
  const L = ['# Inventario H-06 reconciliado (F8) — generado por inventario-h06-f8.mjs', '',
    `Rutas: ${summary.total_rutas} · handlers: ${summary.total_handlers}`, '',
    '| Ruta | Dominio | Métodos | Operación | Acceso | Origen privilegiado | Tablas escritas | RPC | Puerta | Auth | Líneas | Clase |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) L.push(`| ${r.ruta} | ${r.dominio} | ${r.metodos.join(',')} | ${r.operacion} | ${r.acceso} | ${r.origen_privilegiado} | ${r.tablas.join(',') || '-'} | ${r.rpcs.join(',') || '-'} | ${r.gateway.join(',') || '-'} | ${Object.entries(r.auth).filter(([, v]) => v).map(([k]) => k).join(',') || '-'} | ${r.lineas} | ${r.clase} |`);
  fs.writeFileSync(outMd, L.join('\n') + '\n');
}
console.log(JSON.stringify(summary, null, 2));
