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

// ═══════════════════════════════════════════════════════════════════════════
// Análisis estructural de inercia del stub de webhook — ADNEGOCIO ronda 9
// (P2 Codex sobre #1913 «Bind the exemption to the exact inert route shape»).
// La exención de billing/webhook (Checks 5/6/7) SOLO procede si la ruta es
// ESTRUCTURALMENTE inerte: sin NINGUNA llamada ejecutable fuera de una lista
// cerrada de operaciones inocuas, sin referencias de VALOR a símbolos
// importados (helpers importados: delegación) y sin consultas a process.env.
// Comentarios, cadenas y cabeceras de declaración de funciones quedan
// EXCLUIDOS del análisis: texto citado NO es código ejecutable — pero una
// llamada REAL a un helper importado SÍ rompe la inercia aunque el marcador
// STRIPE_WEBHOOK_DISABLED siga presente (fail-closed, AGENTS.md).
// La exención está VINCULADA al stub ESTRUCTURALMENTE inerte (ronda 8 Codex
// sobre #1913 «Bind the auth exemption to the inert webhook stub» + ronda 9
// «Bind the exemption to the exact inert route shape» + ronda 10 «Reject
// computed calls before granting the webhook exemption»): SOLO aplica si la
// ruta ES el webhook DESACTIVADO (marcador STRIPE_WEBHOOK_DISABLED y sin
// NINGUNA llamada ejecutable fuera de una lista cerrada de operaciones
// inocuas — INCLUIDAS las llamadas COMPUTADAS obj[expr](…): solo se aceptan
// cuando la raíz ∈ lista cerrada de raíces inocuas Y la clave es un LITERAL
// de cadena, equivalente exacto de la llamada dot permitida; cualquier otro
// destino computado NO es demostrable ⇒ exención rechazada). Si un cambio
// futuro reintroduce procesamiento — helper importado, alias, llamada
// indirecta o computada, o referencia de valor a un símbolo importado
// (delegación) — sin retirar la exención, el gate VUELVE A EXIGIR auth: la
// ruta reactivada debe protegerse de nuevo (fail-closed, AGENTS.md:
// autorizaciones).
const INERT_STUB = /STRIPE_WEBHOOK_DISABLED/;
const WEBHOOK_PROCESSING = /verifyWebhookSignature|constructEvent|getSupabaseAdmin|createClient|\.from\(|managed_update_tenant_plan/;

// ── Análisis estructural de inercia (ronda 9) ──
// maskInertText devuelve una vista de la MISMA longitud del fuente donde el
// CONTENIDO de comentarios, cadenas y plantillas queda neutralizado
// (espacios) — las expresiones ${…} de las plantillas SÍ se conservan porque
// son código ejecutable. Sobre esa vista se detectan llamadas ejecutables y
// referencias de valor: un marcador o una «llamada» que vive SOLO en texto
// citado (comentario/cadena) NO es código, pero una llamada REAL a un helper
// importado SÍ rompe la inercia aunque el marcador siga presente.
function maskInertText(src) {
    const out = src.split('');
    const n = src.length;
    let i = 0;
    let state = 'code'; // code | line | block | squote | dquote | template | templateExpr
    let braceDepth = 0;
    while (i < n) {
      const ch = src[i];
      const nx = i + 1 < n ? src[i + 1] : '';
      if (state === 'code') {
        if (ch === '/' && nx === '/') { state = 'line'; out[i] = out[i + 1] = ' '; i += 2; continue; }
        if (ch === '/' && nx === '*') { state = 'block'; out[i] = out[i + 1] = ' '; i += 2; continue; }
        if (ch === "'") { state = 'squote'; i += 1; continue; }
        if (ch === '"') { state = 'dquote'; i += 1; continue; }
        if (ch === '`') { state = 'template'; i += 1; continue; }
        i += 1; continue;
      }
      if (state === 'line') {
        if (ch === '\n' || ch === '\r') { state = 'code'; i += 1; continue; }
        out[i] = ' '; i += 1; continue;
      }
      if (state === 'block') {
        if (ch === '*' && nx === '/') { state = 'code'; i += 2; continue; }
        out[i] = ' '; i += 1; continue;
      }
      if (state === 'squote' || state === 'dquote') {
        if (ch === '\\') { out[i] = out[i + 1] = ' '; i += 2; continue; }
        if ((state === 'squote' && ch === "'") || (state === 'dquote' && ch === '"')) { state = 'code'; i += 1; continue; }
        if (ch === '\n') { state = 'code'; i += 1; continue; }
        out[i] = ' '; i += 1; continue;
      }
      if (state === 'template') {
        if (ch === '\\') { out[i] = out[i + 1] = ' '; i += 2; continue; }
        if (ch === '`') { state = 'code'; i += 1; continue; }
        if (ch === '$' && nx === '{') { state = 'templateExpr'; braceDepth = 1; out[i] = out[i + 1] = ' '; i += 2; continue; }
        out[i] = ' '; i += 1; continue;
      }
      // templateExpr: expresión ${…} — código EJECUTABLE, se conserva tal cual
      if (ch === '{') { braceDepth += 1; i += 1; continue; }
      if (ch === '}') {
        braceDepth -= 1;
        if (braceDepth === 0) { state = 'template'; out[i] = ' '; i += 1; continue; }
        i += 1; continue;
      }
      i += 1; continue;
    }
    return out.join('');
}

// Declaraciones de función/método y palabras clave de control NO son
// llamadas ejecutables. `import` se EXCLUYE de la lista a propósito:
// import('…') es carga dinámica = ejecución.
const NON_CALL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return',
    'function', 'typeof', 'await', 'new', 'delete', 'void', 'do', 'else', 'try', 'finally',
    'class', 'extends', 'super', 'this', 'yield', 'in', 'of', 'instanceof', 'export',
    'default', 'async', 'const', 'let', 'var', 'as', 'satisfies', 'keyof', 'readonly',
    'declare', 'namespace', 'type', 'enum', 'implements', 'asserts', 'infer', 'is']);

// Lista CERRADA de operaciones inocuas para un stub inerte: logging,
// construcción de la respuesta HTTP y el wrapper de observabilidad.
const BARE_CALL_ALLOW = new Set(['withTracing', 'NextResponse', 'Response']);
const MEMBER_ROOT_ALLOW = new Set(['logger', 'console', 'NextResponse', 'Response']);
const NEW_ALLOW = new Set(['NextResponse', 'Response']);

function matchingParenEnd(s, openIdx) {
    let depth = 0;
    for (let j = openIdx; j < s.length; j++) {
      if (s[j] === '(') depth += 1;
      else if (s[j] === ')') { depth -= 1; if (depth === 0) return j; }
    }
    return -1;
}

function isDeclarationAt(s, identStart, identEnd, parenIdx) {
    // `function NAME(` / `async function NAME(` — declaración, no llamada
    const before = s.slice(Math.max(0, identStart - 40), identStart);
    if (/\bfunction\s*$/.test(before)) return true;
    // `NAME(args) {` / `NAME(args)\n{` — método/función con cuerpo: declaración
    // (lo mismo vale para parámetros entre paréntesis de una flecha:
    // `NAME(args) =>`).
    const closeIdx = matchingParenEnd(s, parenIdx);
    if (closeIdx < 0) return false;
    const after = s.slice(closeIdx + 1, closeIdx + 12).trim();
    return after.startsWith('{') || after.startsWith('=>');
}

// Símbolos importados (locales, con alias) fuera de las sentencias import.
function importRangesAndSymbols(masked) {
    const ranges = [];
    const symbols = new Set();
    for (const m of masked.matchAll(/import\s[^;]*?\bfrom\b/g)) {
      const semi = masked.indexOf(';', m.index + m[0].length);
      const end = semi >= 0 ? semi + 1 : m.index + m[0].length + 60;
      ranges.push([m.index, end]);
      const spec = m[0].replace(/^\s*import\s+/, '').replace(/\s*from\s*$/, '');
      const named = spec.match(/\{([^}]*)\}/);
      if (named) {
        for (const part of named[1].split(',')) {
          const piece = part.trim();
          if (!piece) continue;
          if (/^type\s+/.test(piece)) continue; // import type: borrado en runtime
          const asMatch = piece.match(/^[\w$]+\s+as\s+([\w$]+)$/);
          symbols.add(asMatch ? asMatch[1] : piece.split(/\s+as\s+/)[0]);
        }
      }
      const rest = spec.replace(/\{[^}]*\}/, '').trim();
      for (const piece of rest.split(',').map((x) => x.trim()).filter(Boolean)) {
        const ns = piece.match(/^\*\s+as\s+([\w$]+)$/);
        symbols.add(ns ? ns[1] : piece);
      }
    }
    return { ranges, symbols };
}

// Razones por las que la ruta NO es estructuralmente inerte. Vacío = inerte.
function inertStubReasons(content) {
    const masked = maskInertText(content);
    const reasons = [];
    // (a) tokens de procesamiento SOLO en código ejecutable (los comentarios y
    // las cadenas quedaron neutralizados por maskInertText)
    if (WEBHOOK_PROCESSING.test(masked)) reasons.push('token de procesamiento en código ejecutable');
    // (b) la deshabilitación es ESTRUCTURAL: consultar variables de entorno
    // haría el comportamiento ambiental
    if (/process\.env/.test(masked)) reasons.push('consulta de process.env en código ejecutable');
    // (c) TODA llamada ejecutable debe estar en la lista cerrada
    const { ranges, symbols } = importRangesAndSymbols(masked);
    const inImport = (idx) => ranges.some(([a, b]) => idx >= a && idx < b);
    const prevNonSpace = (idx) => {
      let k = idx - 1;
      while (k >= 0 && /\s/.test(masked[k])) k -= 1;
      return k;
    };
    for (const m of masked.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = m[1];
      const parenIdx = m.index + m[0].length - 1;
      const prev = prevNonSpace(m.index);
      // `obj.name(` → llamada de MIEMBRO (regla propia más abajo)
      if (prev >= 0 && masked[prev] === '.') continue;
      // `new Name(` → instanciación (regla propia más abajo)
      if (prev >= 1 && /\bnew\s*$/.test(masked.slice(Math.max(0, prev - 3), prev + 1))) continue;
      if (NON_CALL_KEYWORDS.has(name)) continue;
      if (isDeclarationAt(masked, m.index, m.index + name.length, parenIdx)) continue;
      if (!BARE_CALL_ALLOW.has(name)) {
        reasons.push(`llamada ejecutable no inocua: ${name}(…)`);
      }
    }
    for (const m of masked.matchAll(/([A-Za-z_$][\w$]*)\s*\??\.\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
      if (!MEMBER_ROOT_ALLOW.has(m[1])) {
        reasons.push(`llamada a método ejecutable: ${m[1]}.${m[2]}(…)`);
      }
    }
    // (c-bis) Ronda 10 (P2 Codex #1913 «Reject computed calls before granting
    // the webhook exemption»): llamadas COMPUTADAS obj[expr](…) no casan ni
    // con el detector de llamadas simples ni con el de dot-member —
    // `(globalThis as any)['eval'](…)` pasaba el gate y dejaba la ruta
    // "inerte" mientras ejecutaba código arbitrario (string de eval
    // enmascarado). Una llamada computada SOLO es demostrablemente segura
    // cuando la RAÍZ pertenece a la lista cerrada de raíces inocuas y la
    // CLAVE es un LITERAL de cadena (equivalente exacto de la llamada dot
    // permitida, p. ej. logger['info']('…')). Cualquier otra expresión de
    // clave/raíz NO es demostrable ⇒ rechazo de la exención (fail-closed).
    for (const m of masked.matchAll(/\]\s*\(/g)) {
      const closeIdx = m.index;
      let depth = 0, openIdx = -1;
      for (let k = closeIdx; k >= 0; k--) {
        const ch = masked[k];
        if (ch === ']') depth += 1;
        else if (ch === '[') { depth -= 1; if (depth === 0) { openIdx = k; break; } }
      }
      // la clave se lee del ORIGINAL (maskInertText conserva la longitud:
      // el literal de cadena quedó neutralizado en la vista enmascarada)
      const keyRaw = openIdx >= 0 ? content.slice(openIdx + 1, closeIdx) : '';
      const isPlainStringKey = /^\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*$/.test(keyRaw);
      const before = openIdx >= 0 ? masked.slice(Math.max(0, openIdx - 60), openIdx) : '';
      const root = (before.match(/([A-Za-z_$][\w$]*)\s*$/) ?? [])[1];
      if (!(openIdx >= 0 && root && MEMBER_ROOT_ALLOW.has(root) && isPlainStringKey)) {
        reasons.push(`llamada computada no demostrablemente segura: ${root ?? '<expresión>'}[…](…) — exención denegada (fail-closed)`);
      }
    }
    // método sobre una expresión computada: obj['k'].foo(…) — ni raíz
    // identificable ni destino demostrable ⇒ rechazo
    if (/\]\s*\.\s*[A-Za-z_$][\w$]*\s*\(/.test(masked)) {
      reasons.push('llamada a método sobre expresión computada: …[…].m(…)');
    }
    for (const m of masked.matchAll(/\bnew\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
      if (!NEW_ALLOW.has(m[1])) reasons.push(`instanciación ejecutable: new ${m[1]}(…)`);
    }
    // plantillas etiquetadas: `` TAG`…` `` es una llamada
    for (const m of masked.matchAll(/([A-Za-z_$][\w$]*)\s*`/g)) {
      if (!NON_CALL_KEYWORDS.has(m[1])) reasons.push(`plantilla etiquetada: ${m[1]}\u0060…\u0060`);
    }
    // llamadas indirectas razonables: IIFE `)( )` y método sobre expresión
    // computada `).foo( )`
    if (/\)\s*\(/.test(masked)) reasons.push('llamada indirecta: )(…)');
    if (/\)\s*\.\s*[A-Za-z_$][\w$]*\s*\(/.test(masked)) reasons.push('llamada a método sobre expresión computada: ).m(…)');
    // (d) helpers importados: una REFERENCIA DE VALOR a un símbolo importado
    // (delegación directa o alias) rompe la inercia aunque no haya paréntesis
    for (const sym of symbols) {
      const re = new RegExp(`\\b${sym}\\b`, 'g');
      let mm;
      while ((mm = re.exec(masked)) !== null) {
        if (inImport(mm.index)) continue;
        const before = masked.slice(Math.max(0, mm.index - 24), mm.index);
        const after = masked.slice(mm.index + sym.length, mm.index + sym.length + 4);
        // contexto de TIPO permitido: anotación, cast o consulta de tipos
        if (/[:<,]\s*$/.test(before) || /\b(?:as|typeof|extends|implements|keyof|readonly)\s*$/.test(before)) continue;
        // callee o raíz de miembro INOCUOS ya cubiertos en (c)
        if (/^\s*\(/.test(after) && BARE_CALL_ALLOW.has(sym)) continue;
        if (/^\s*\??\./.test(after) && MEMBER_ROOT_ALLOW.has(sym)) continue;
        reasons.push(`referencia de valor al símbolo importado ${sym} (delegación/alias)`);
        break;
      }
    }
    return reasons;
}

const isBillingWebhookInert = (content) =>
    INERT_STUB.test(content) && inertStubReasons(content).length === 0;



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
  // exención está VINCULADA al stub ESTRUCTURALMENTE inerte (ronda 9: helper
  // importado/alias/llamada indirecta rompen la inercia). Cuando la futura
  // misión de implementación lo reactive, DEBERÁ verificar firma
  // (verifyWebhookSignature) y esta exención DEBERÁ retirarse — el patrón de
  // esta lista es revisado por la sonda R-22 (fail-closed si el gate regresa).
  const AUTH_EXEMPT = new Set(['billing/webhook']);
  const relOf = (f) => path.relative(path.join(__dirname, '..', 'src', 'app', 'api'), path.dirname(f));
  // (análisis estructural de inercia definido a nivel de módulo — ver isBillingWebhookInert)

  let authFailures = 0;
  for (const file of routeFiles) {
    const content = fs.readFileSync(file, 'utf-8');

    // Check if file exports POST/DELETE/PATCH
    const hasMutation = /export\s+(const|async function)\s+(POST|DELETE|PATCH)/.test(content);
    if (!hasMutation) continue;
    if (AUTH_EXEMPT.has(relOf(file)) && isBillingWebhookInert(content)) continue;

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
//   - billing/webhook: stub DESACTIVADO fail-closed (Stripe future-only) —
//     CSRF N/A porque no muta estado; la exención queda VINCULADA al stub
//     ESTRUCTURALMENTE inerte (ronda 9 #1913): si la ruta se reactiva con
//     procesamiento delegado a un helper, el check de CSRF VUELVE a aplicarse.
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
    const content = fs.readFileSync(file, 'utf-8');
    // billing/webhook: la exención CSRF queda VINCULADA al stub inerte
    // (ronda 9 #1913) — una ruta reactivada debe volver a pasar CSRF.
    const exemptOk = CSRF_EXEMPT.has(rel) && (rel !== 'billing/webhook' || isBillingWebhookInert(content));
    if (exemptOk) continue;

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
//   - billing/webhook: stub DESACTIVADO fail-closed (Stripe future-only) —
//     exención VINCULADA al stub ESTRUCTURALMENTE inerte (ronda 9 #1913):
//     una ruta reactivada debe volver a pasar rate limiting.
//   - telegram/webhook: idem Telegram (secret token fail-closed).
//   - exchange-rates (POST): stub 410 GONE inerte.
console.log('Check 7: Endpoints de escritura sin rate limiting...');

try {
  const routeFiles = execSync(`find "${API_DIR}" -name "route.ts" -o -name "route.tsx"`, { encoding: 'utf-8' })
    .trim().split('\n').filter(Boolean);

  let rlFailures = 0;
  for (const file of routeFiles) {
    const rel = path.relative(path.join(__dirname, '..', 'src', 'app', 'api'), path.dirname(file));
    const content = fs.readFileSync(file, 'utf-8');
    // billing/webhook: exención de rate limiting VINCULADA al stub inerte
    const exemptOk = CSRF_EXEMPT.has(rel) && (rel !== 'billing/webhook' || isBillingWebhookInert(content));
    if (exemptOk) continue;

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
