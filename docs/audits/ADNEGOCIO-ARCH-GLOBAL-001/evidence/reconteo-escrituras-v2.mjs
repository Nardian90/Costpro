#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-GLOBAL-001 — AJUSTE FINAL: reconteo v2 (definitivo).
 *
 * CORRECCIÓN METODOLÓGICA frente al informe B-1 §3: la ventana fija de 700 chars
 * usada por B-1 puede absorber el `method: 'POST'` de la LLAMADA SIGUIENTE (una
 * lectura cuenta como escritura por sangrado de ventana). B-1 declaró 133
 * escrituras apiFetch pese a existir solo 134 llamadas apiFetch en el ámbito —
 * aritméticamente imposible. Esta versión acota la ventana de cada llamada por
 * el inicio de la siguiente llamada (apiFetch|fetch) y por 700 chars, lo que
 * elimina el sangrado. Clasificación de destinos: literal /api/*, plantilla
 * ${API_BASE} (resuelta a /api/stores), variable config.endpoint (resuelta a
 * los 4 literales /api/* del mismo archivo), externa http(s), dinámica.
 *
 * Ámbito B-1 (sin cambio): src/components, src/hooks, src/services, src/store.
 * Exclusiones documentadas: src/__tests__ (tests), src/lib (definición de
 * apiFetch; su única llamada es lectura GET /api/payments — verificado).
 * Solo lectura del árbol; sin modificación de código.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// F6e (2026-12-19): ROOT repo-relativo — antes estaba hardcodeado al sandbox
// del dueño, lo que hacía el reconteo irreproducible desde otro checkout
// (ejecutado en F6e para medir la retirada de las 19 escrituras de pick3).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DIRS = ['src/components', 'src/hooks', 'src/services', 'src/store'];
const WRITE_RE = /method\s*:\s*['"`](POST|PUT|PATCH|DELETE)['"`]/;
const FROM_WRITE_RE = /\.from\(\s*(['"`][\w.]+['"`]|[A-Za-z_$][\w$]*)\s*\)\s*\.\s*(insert|update|upsert|delete)\s*\(/g;
const CALL_RE = /(apiFetch|\bfetch)\s*\(/g;
const MAXWIN = 700;

const files = [];
function walk(d) {
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
}
DIRS.forEach(walk);

const out = {
  generado: new Date().toISOString(),
  metodo: 'Ventana por llamada acotada por el inicio de la siguiente llamada apiFetch/fetch (máx 700 chars); method POST/PUT/PATCH/DELETE dentro de la ventana propia. .from(t).{insert|update|upsert|delete} por regex. RPC de escritura por literal o variable conocida. Storage upload por regex multi-línea (bucket literal o identificador).',
  ambito: DIRS,
  archivos: files.length,
  http: { apiFetch: { total: 0, escrituras: 0, hacia_api: 0, externas: [], dinamicas: [], por_metodo: {} }, fetch: { total: 0, escrituras: 0, hacia_api: 0, externas: [], dinamicas: [], por_metodo: {} } },
  from_writes: [],
  rpc_writes: [],
  storage_uploads: [],
};

for (const f of files) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');

  // --- HTTP: collect call start indices ---
  const starts = [];
  CALL_RE.lastIndex = 0;
  let m;
  while ((m = CALL_RE.exec(src))) {
    const before = src.slice(Math.max(0, m.index - 20), m.index);
    if (/function\s+$/.test(before) || /const\s+$/.test(before)) continue; // definiciones
    starts.push({ idx: m.index, kind: m[1] === 'apiFetch' ? 'apiFetch' : 'fetch' });
  }
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    const nextIdx = i + 1 < starts.length ? starts[i + 1].idx : src.length;
    const win = src.slice(s.idx, Math.min(nextIdx, s.idx + MAXWIN));
    const kind = out.http[s.kind];
    kind.total++;
    const wM = win.match(WRITE_RE);
    if (!wM) continue;
    const metodo = wM[1];
    kind.escrituras++;
    kind.por_metodo[metodo] = (kind.por_metodo[metodo] || 0) + 1;
    const line = src.slice(0, s.idx).split('\n').length;
    const urlM = win.match(/\(\s*(['"`][^'"`]*['"`]|`[^`]*`)\s*,/);
    let url = urlM ? urlM[1] : '(dinámica)';
    let destino = 'dinamica';
    if (/^['"`]\/api/.test(url)) destino = 'api';
    else if (/^`\/api/.test(url)) destino = 'api';
    else if (url.includes('${API_BASE}')) destino = 'api'; // API_BASE = '/api/stores' (store-api-client.ts:4)
    else if (url === '(dinámica)') destino = 'dinamica';
    else if (/^['"`]https?:\/\//.test(url) || /^`https?:\/\//.test(url)) destino = 'externa';
    if (destino === 'api') kind.hacia_api++;
    else if (destino === 'externa') kind.externas.push({ file: f, line, url: url.slice(0, 80) });
    else kind.dinamicas.push({ file: f, line, url: url.slice(0, 80), nota: f.includes('useDuplicateDocumentV2') ? 'config.endpoint ∈ {/api/transfers,/api/devolutions,/api/production-orders,/api/inventory/adjustments/duplicate} — verificado en el mismo archivo' : 'url no literal' });
  }

  // --- .from() writes ---
  FROM_WRITE_RE.lastIndex = 0;
  while ((m = FROM_WRITE_RE.exec(src))) {
    const line = src.slice(0, m.index).split('\n').length;
    const tabla = m[1].replace(/['"`]/g, '');
    out.from_writes.push({ file: f, line, tabla, metodo: m[2] });
  }

  // --- RPC de escritura (literal o variable conocida) ---
  if (/\.rpc\(\s*['"`]increment_user_usage['"`]/.test(src)) out.rpc_writes.push({ file: f, rpc: 'increment_user_usage', via: 'literal' });
  if (/rpcName\s*=\s*['"`]manage_user_memberships['"`]/.test(src) && /\.rpc\(\s*rpcName/.test(src)) out.rpc_writes.push({ file: f, rpc: 'manage_user_memberships', via: 'const rpcName (useUsers.ts:284)' });

  // --- Storage uploads (bucket literal O identificador, multi-línea) ---
  const stRe = /\.storage\s*\.\s*from\(\s*(['"`][^'"`]+['"`]|[A-Za-z_$][\w$]*)\s*\)\s*\.\s*upload\s*\(/g;
  let s2;
  while ((s2 = stRe.exec(src))) {
    const line = src.slice(0, s2.index).split('\n').length;
    out.storage_uploads.push({ file: f, line });
  }
}

const api = out.http.apiFetch, raw = out.http.fetch;
const fromComp = out.from_writes.filter(w => w.file.startsWith('src/components'));
const fromSvc = out.from_writes.filter(w => w.file.startsWith('src/services'));
const pick3 = out.from_writes.filter(w => w.file.includes('/pick3/'));

out.resumen = {
  escrituras_http: api.escrituras + raw.escrituras,
  apiFetch: { llamadas: api.total, escrituras: api.escrituras, hacia_api: api.hacia_api, dinamicas: api.dinamicas.length, por_metodo: api.por_metodo },
  fetch_crudo: { llamadas: raw.total, escrituras: raw.escrituras, hacia_api: raw.hacia_api, dinamicas: raw.dinamicas.length, por_metodo: raw.por_metodo },
  escrituras_from: { total: out.from_writes.length, componentes: fromComp.length, servicios: fromSvc.length, pick3: pick3.length, servicios_negocio: fromSvc.length - pick3.length },
  rpc_escritura_directas: out.rpc_writes.length,
  storage_uploads: out.storage_uploads.length,
};
out.resumen.total_operaciones_escritura_frontend =
  api.escrituras + raw.escrituras + out.from_writes.length + out.rpc_writes.length + out.storage_uploads.length;
out.resumen.http_hacia_gateways = api.hacia_api + raw.hacia_api; // dinámicas resueltas a /api aparte
out.resumen.http_dinamicas = api.dinamicas.length + raw.dinamicas.length;

fs.writeFileSync('/home/z/my-project/download/arch-global-001/reconteo-escrituras-v2.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.resumen, null, 2));
console.log('\n--- dinámicas apiFetch:'); api.dinamicas.forEach(d => console.log(' ', d.file, d.line, d.url, '|', d.nota));
console.log('--- dinámicas fetch:'); raw.dinamicas.forEach(d => console.log(' ', d.file, d.line, d.url, '|', d.nota));
console.log('--- externas:'); [...api.externas, ...raw.externas].forEach(e => console.log(' ', e.file, e.line, e.url));
console.log('\n--- pick3 itemizado:'); pick3.forEach(w => console.log(`  ${w.file}:${w.line} ${w.metodo} ${w.tabla}`));
console.log('--- servicios negocio itemizado:'); fromSvc.filter(w => !w.file.includes('/pick3/')).forEach(w => console.log(`  ${w.file}:${w.line} ${w.metodo} ${w.tabla}`));
