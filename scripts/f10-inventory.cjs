#!/usr/bin/env node
/**
 * F10 — Inventario CSRF + Rate Limiting (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001)
 * Mide el estado REAL de cada route.ts bajo src/app/api:
 *  - métodos exportados (GET/POST/PUT/PATCH/DELETE/OPTIONS...)
 *  - si usa withSecurity (CSRF+RL) / withSecurityNoAuth
 *  - si usa validateOrigin directamente
 *  - si llama rateLimit(...) o usa otro mecanismo declarado
 *  - si usa withAuth / withRole / withStoreAccess / cron secret / webhook firma
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const API_DIR = path.join(ROOT, 'src/app/api');

function listRoutes(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listRoutes(full, base + '/' + entry.name));
    else if (entry.name === 'route.ts') out.push(full);
  }
  return out;
}

const routes = listRoutes(API_DIR).sort();
const rows = [];

for (const file of routes) {
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  // exported methods
  const methods = [];
  for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) {
    const re = new RegExp(`export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\s*=`);
    if (re.test(src)) methods.push(m);
  }
  const usesWithSecurity = /withSecurity(NoAuth)?\s*\(/.test(src);
  const usesValidateOrigin = /validateOrigin\s*\(/.test(src);
  const usesRateLimit = /\brateLimit\s*\(/.test(src) || /rateLimitKey\s*:/.test(src);
  const usesWithAuth = /withAuth\s*\(/.test(src);
  const usesWithRole = /withRole\s*\(/.test(src);
  const usesWithStoreAccess = /withStoreAccess\s*\(/.test(src);
  const cronAuth = /CRON_SECRET/i.test(src);
  const getServerSession = /getServerSession/.test(src);
  const isWebhook = /\/webhook|stripe|webhook/i.test(rel) || /Stripe|signature/.test(src);
  rows.push({
    rel,
    methods,
    withSecurity: usesWithSecurity,
    validateOrigin: usesValidateOrigin,
    rateLimit: usesRateLimit,
    withAuth: usesWithAuth,
    withRole: usesWithRole,
    withStoreAccess: usesWithStoreAccess,
    cronAuth,
    getServerSession,
    isWebhook,
    lines: src.split('\n').length,
  });
}

// Clasificación de write routes (POST/PUT/PATCH/DELETE) sin CSRF y sin RL
const writeRoutes = rows.filter(r => r.methods.some(m => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(m)));
const noCsrf = writeRoutes.filter(r => !r.withSecurity && !r.validateOrigin);
const noRl = writeRoutes.filter(r => !r.withSecurity && !r.rateLimit);
const bothMissing = writeRoutes.filter(r => !r.withSecurity && !r.validateOrigin && !r.rateLimit);

console.log('=== RESUMEN ===');
console.log(`Archivos route.ts: ${rows.length}`);
console.log(`Con método de escritura (POST/PUT/PATCH/DELETE): ${writeRoutes.length}`);
console.log(`Write routes SIN withSecurity NI validateOrigin (sin CSRF): ${noCsrf.length}`);
console.log(`Write routes SIN withSecurity NI rateLimit (sin RL): ${noRl.length}`);
console.log(`Write routes SIN AMBOS: ${bothMissing.length}`);
console.log(`Write routes con withSecurity: ${writeRoutes.filter(r => r.withSecurity).length}`);
console.log(`Write routes con validateOrigin directo: ${writeRoutes.filter(r => r.validateOrigin && !r.withSecurity).length}`);
console.log(`Write routes con rateLimit propio: ${writeRoutes.filter(r => r.rateLimit && !r.withSecurity).length}`);
console.log(`Write routes con withAuth: ${writeRoutes.filter(r => r.withAuth).length}`);

console.log('\n=== WRITE ROUTES SIN CSRF (detalle) ===');
for (const r of noCsrf) {
  const rl = r.rateLimit ? '[+RL propio]' : '';
  const auth = r.withAuth ? 'withAuth' : (r.withStoreAccess ? 'withStoreAccess' : (r.withRole ? 'withRole' : (r.getServerSession ? 'getServerSession' : (r.cronAuth ? 'CRON' : '??'))));
  console.log(`${r.rel} [${r.methods.join(',')}] ${auth} ${rl}`);
}
console.log('\n=== WRITE ROUTES SIN RL (detalle) ===');
for (const r of noRl) {
  const csrf = r.validateOrigin ? '[+CSRF directo]' : '';
  console.log(`${r.rel} [${r.methods.join(',')}] ${csrf}`);
}

// JSON dump para análisis posterior
fs.writeFileSync(path.join(__dirname, 'f10-inventory.json'), JSON.stringify(rows, null, 2));
console.log('\nJSON dump: scripts/f10-inventory.json');
