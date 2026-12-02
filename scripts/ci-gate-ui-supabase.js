#!/usr/bin/env node
/**
 * CI Gate — Acceso directo a Supabase desde UI (componentes y hooks)
 * Misión: CP-ARCH-DATA-GATE-CI-001 (hardening R1) · Referencia: informe CP-ARCH-DATA-GATE-000
 *
 * OBJETIVO
 *   Impedir INTRODUCIR nuevos accesos directos a Supabase desde la población
 *   protegida (`src/components/**` y `src/hooks/**`) y desde los módulos locales
 *   UI-alcanzables (helpers de src/lib, src/services, … que terminan ejecutándose
 *   desde la capa de presentación), sin romper la deuda técnica ya existente
 *   (línea base en `ci-gate-allowlist-ui-supabase.json`).
 *
 * MODELO DE DETECCIÓN (AST — TypeScript Compiler API, sin regex sobre texto)
 *   Cada punto de acceso es individual y se compara como MULTIConjunto contra
 *   la allowlist (una segunda llamada idéntica a una autorizada FALLA, porque
 *   el contador de ocurrencias sube). Las huellas NO dependen del número de
 *   línea: mover código no invalida la línea base.
 *
 *   Tipos de punto de acceso:
 *     - import-static   : import estático de un símbolo cliente/factoría
 *     - import-dynamic  : import() dinámico (await o .then) de cliente/factoría
 *     - require         : require() de cliente/factoría
 *     - reexport        : reexportación de un cliente/factoría desde el ámbito vigilado
 *     - factory-call    : invocación de una factoría de clientes
 *                         (getSupabaseAdminSafe, createClient, …)
 *     - call            : llamada sobre un cliente rastreado
 *                         (from, rpc, storage.from, auth.getUser, channel, …)
 *     - call-unclassified: llamada de datos (o acceso dinámico a método) sobre una
 *                         expresión cuya procedencia no puede clasificarse de
 *                         forma segura (fail-closed)
 *     - method-extract  : extracción de un método/subobjeto de un cliente Supabase
 *                         (destructuring, alias, acceso por corchetes, .bind()) que
 *                         oculta el punto de llamada original (R1)
 *     - method-extract-unclassified: extracción con método dinámico
 *                         (supabase[variable]) — fail-closed (R1)
 *     - http-supabase   : llamada HTTP directa (fetch/axios/XHR) o constante de URL
 *                         que apunta a superficies PostgREST/Auth/Storage/Functions
 *                         de Supabase (R1)
 *
 *   Procedencia de clientes (por archivo, con scopes):
 *     - imports estáticos/dinámicos/require (incluidos alias y destructuring)
 *     - .then(({ simbolo }) => …) sobre import()
 *     - resultado de factorías (incluido createClient inline)
 *     - alias locales (const sb = supabase)
 *     - extracción de métodos (const { from } = supabase; const f = supabase.from;
 *       const f = supabase['rpc']; const f = supabase.from.bind(supabase)) — R1:
 *       el binding resultante se rastrea como `client-method` y TODA llamada sobre
 *       él se registra como punto de acceso con el origen real del cliente.
 *   Los módulos exportadores de clientes se clasifican ESTRUCTURALMENTE
 *   (qué devuelven / qué inicializan), no por nombre: `getSupabaseUrl` (string)
 *   NO es cliente; un módulo nuevo que exporte un cliente SÍ se detecta. R1:
 *   también se clasifican las exportaciones que re-exponen métodos extraídos
 *   (`export const from = supabase.from` / `const { from } = supabase; export { from }`).
 *
 *   Módulos UI-alcanzables (R1): se recorre el grafo de dependencias locales
 *   (imports estáticos, re-exports, import() y require) desde la población
 *   protegida y se escanea todo módulo alcanzable. Las fronteras reales de
 *   servidor (`import 'server-only'` y directiva `'use server'`) podan el
 *   recorrido: esos módulos NO se tratan como código de navegador. Los módulos
 *   que DEFINEN clientes (llaman a createClient o a una factoría) se escanean
 *   solo por llamadas/consultas, no por adquisiciones (la creación del cliente
 *   es la tubería legítima).
 *
 *   Gobernanza de la allowlist (R1): en contexto de PR se compara la versión
 *   actual del JSON contra la versión de la rama base. Permitido: eliminar
 *   archivos, eliminar huellas, reducir ocurrencias. Rechazado: nuevos archivos
 *   autorizados, nuevas huellas, incrementos de conteo y cambios silenciosos de
 *   la justificación. La creación inicial (o redefinición del gate) es una
 *   operación de BOOTSTRAP excepcional que exige la marca `bootstrap` en el JSON.
 *
 *   Falsos positivos evitados: Array.from y otros globales conocidos, imports
 *   de tipo (`import type`), comentarios y cadenas (el AST no los interpreta),
 *   código server-side fuera de la población o tras fronteras server-only,
 *   módulos resueltos cuyos símbolos no son clientes (p.ej. fetchAllRows de
 *   supabase-fetch-all), objetos literales locales sin referencia a clientes
 *   que exponen métodos homónimos (`{ from: … }` propio).
 *
 * MODO DE EMPLEO
 *   node scripts/ci-gate-ui-supabase.js                 → comparar contra la
 *        allowlist (modo CI): falla si hay puntos NUEVOS o la allowlist está
 *        mal formada (fail-closed). En contexto de PR también aplica la
 *        gobernanza (la allowlist solo puede encoger). Exit 0 = deuda ≤ línea base.
 *   node scripts/ci-gate-ui-supabase.js --write-baseline → regenerar la
 *        allowlist a partir del scan actual (SOLO en una PR con revisión
 *        explícita; nunca automático en CI).
 *   node scripts/ci-gate-ui-supabase.js --prune [--write] → listar (o
 *        retirar) entradas huérfanas de la allowlist: la lista SOLO puede
 *        encoger. Las migraciones futuras reducen deuda con este comando.
 *   --allowlist-governance-base <ref>  → fuerza la gobernanza contra <ref>
 *        (por defecto: pull_request → origin/$GITHUB_BASE_REF; push → HEAD~1).
 *
 * LIMITACIONES (ver docs/SECURITY_CI_GATE_UI_SUPABASE.md)
 *   - Un paquete externo no resoluble que exportara un cliente Supabase y NO
 *     tuviera "supabase" en el nombre del módulo se asumiría no-cliente; las
 *     llamadas .from()/.rpc() sobre sus símbolos SÍ quedan cubiertas por el
 *     tipo call-unclassified (fail-closed).
 *   - Clients obtenidos por parámetros de función o por retornos de funciones
 *     locales ajenas a factorías conocidas se marcan call-unclassified.
 *   - URL de Supabase construida 100% dinámicamente (p.ej. ['rest','v1'].join('/'))
 *     no produce marcador textual: el gate lo declara como límite, no como
 *     protección completa contra todos los canales de acceso.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────────────────────
// Configuración
// ─────────────────────────────────────────────────────────────────────────────

const DETECTOR_VERSION = '1.1.0';
const ALLOWLIST_FILENAME = 'ci-gate-allowlist-ui-supabase.json';
const POPULATION_DIRS = ['src/components', 'src/hooks'];
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const SUPABASE_JS_PACKAGE = '@supabase/supabase-js';
const SUPABASE_NAME_RE = /supabase/i;
const MAX_REEXPORT_DEPTH = 5;
const MAX_REACHABLE_FILES = 5000;
const DYNAMIC_METHOD = '<dinámico>';

/** Tipos de punto considerados "adquisición": en módulos alcanzables que
 *  DEFINEN clientes (llaman a createClient/factoría) se suprimen, porque la
 *  creación del cliente es la tubería legítima, no deuda de la capa UI. */
const ACQUISITION_TYPES = new Set(['import-static', 'import-dynamic', 'require', 'reexport', 'factory-call']);

/** Marcadores de superficie HTTP directa de Supabase. El marcador /rpc/ usa
 *  lookbehind negativo para NO marcar rutas propias de la API Next.js
 *  (/api/rpc/...) — solo rutas tipo <host>/rpc/ o /rest/v1/rpc/. */
const HTTP_SUPABASE_MARKERS = [
  { marker: '/rest/v1/', surface: 'rest' },
  { marker: '/rpc/', surface: 'rpc', test: (s) => /(?<!\/api)\/rpc\//.test(s) },
  { marker: '/auth/v1/', surface: 'auth' },
  { marker: '/storage/v1/', surface: 'storage' },
  { marker: '/functions/v1/', surface: 'functions' },
];

/** Globales con .from()/métodos de colección que NO son clientes Supabase. */
const KNOWN_SAFE_GLOBAL_HEADS = new Set([
  'Array', 'Buffer', 'Uint8Array', 'Uint8ClampedArray', 'Int8Array', 'Uint16Array',
  'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array',
  'BigInt64Array', 'BigUint64Array', 'Object', 'String', 'Number', 'Boolean',
  'Promise', 'Set', 'Map', 'WeakMap', 'WeakSet', 'Reflect', 'Math', 'JSON',
  'Date', 'RegExp', 'Error', 'Symbol', 'Intl',
]);

/**
 * Métodos raíz del cliente Supabase que constituyen uso directo. Toda llamada
 * miembro sobre un cliente rastreado se registra con su ruta completa
 * (p.ej. `storage.from`, `auth.getUser`); este conjunto documenta la superficie
 * vigilada y sirve de filtro defensivo para el tipo `call`.
 */
const CLIENT_API_ROOTS = new Set([
  'from', 'rpc', 'channel', 'removeChannel', 'removeAllChannels', 'getChannels',
  'storage', 'functions', 'auth', 'stream', 'realtime',
]);

let ts = null;
function getTS() {
  if (!ts) {
    try {
      ts = require('typescript');
    } catch (e) {
      console.error('❌ Este gate requiere el paquete "typescript" (devDependency del repo).');
      console.error('   En CI, security-gate.yml lo instala con `bun install --frozen-lockfile`.');
      console.error('   Localmente: bun install --frozen-lockfile');
      throw e;
    }
  }
  return ts;
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilidades de rutas y módulos
// ─────────────────────────────────────────────────────────────────────────────

function toRepoRelative(rootDir, absPath) {
  return path.relative(rootDir, absPath).split(path.sep).join('/');
}

function scriptKindFor(filePath) {
  const tsApi = getTS();
  switch (path.extname(filePath)) {
    case '.tsx': return tsApi.ScriptKind.TSX;
    case '.jsx': return tsApi.ScriptKind.JSX;
    case '.js': return tsApi.ScriptKind.JS;
    case '.mjs': return tsApi.ScriptKind.JS;
    case '.cjs': return tsApi.ScriptKind.JS;
    default: return tsApi.ScriptKind.TS;
  }
}

function parseSourceFile(absPath) {
  const tsApi = getTS();
  const text = fs.readFileSync(absPath, 'utf-8');
  return tsApi.createSourceFile(absPath, text, tsApi.ScriptTarget.Latest, true, scriptKindFor(absPath));
}

/** Resuelve un specifier de módulo contra el repo. Devuelve { kind, absPath } con
 *  kind: 'repo-file' | 'external' (bare/absurdo) — o null si es dinámico sin literal. */
function resolveModule(specifier, fromFile, rootDir) {
  if (!specifier) return { kind: 'external', spec: specifier || '<dinámico>' };
  let baseDir;
  if (specifier.startsWith('@/')) {
    baseDir = path.join(rootDir, 'src', specifier.slice(2));
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    baseDir = path.resolve(path.dirname(fromFile), specifier);
  } else if (specifier.startsWith('#')) {
    return { kind: 'external', spec: specifier };
  } else {
    return { kind: 'external', spec: specifier };
  }
  // Probamos extensiones y luego index.*
  for (const ext of RESOLVE_EXTENSIONS) {
    const candidate = baseDir.endsWith(ext) ? baseDir : baseDir + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { kind: 'repo-file', absPath: candidate };
    }
  }
  if (fs.existsSync(baseDir) && fs.statSync(baseDir).isDirectory()) {
    for (const ext of RESOLVE_EXTENSIONS) {
      const candidate = path.join(baseDir, 'index' + ext);
      if (fs.existsSync(candidate)) return { kind: 'repo-file', absPath: candidate };
    }
  }
  // Existe con otra extensión exacta (p.ej. .json) pero no TS/JS → no analizable
  return { kind: 'external', spec: specifier };
}

// ─────────────────────────────────────────────────────────────────────────────
// Análisis de módulos (fuera de la población): ¿exporta clientes o factorías?
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Clasificación de un símbolo exportado por un módulo:
 *   { kind: 'instance' | 'factory' | 'client-method' | 'other', origin, methodPath? }
 * or { kind: 'unknown-client', origin: 'UNRESOLVED:<spec>#<símbolo>' }
 */
const moduleAnalysisCache = new Map(); // absPath → { exports: Map<name, classification>, default, createsClient }

function analyzeModule(absPath, rootDir, depth) {
  const cacheKey = absPath;
  if (moduleAnalysisCache.has(cacheKey)) return moduleAnalysisCache.get(cacheKey);
  const result = { exports: new Map(), default: null, createsClient: false };
  if (depth > MAX_REEXPORT_DEPTH) return result;
  moduleAnalysisCache.set(cacheKey, result); // guard contra ciclos antes de recursión

  let sf;
  try {
    sf = parseSourceFile(absPath);
  } catch (e) {
    return result;
  }
  const repoRel = toRepoRelative(rootDir, absPath);

  // Tabla local de bindings de módulo: nombre → { kind: instance|factory|client-method, origin, methodPath? }
  const localBindings = new Map();
  // Nombres locales de createClient (importado de @supabase/supabase-js en este módulo)
  const createClientNames = new Set();
  const dynamicCreateClientNames = new Set();

  const originOf = (name) => `${repoRel}#${name}`;

  /** ¿La expresión obtiene un cliente? (llamada a createClient / factoría / referencia a instancia) */
  function classifyExpression(expr) {
    if (!expr) return null;
    if (ts.isCallExpression(expr)) {
      if (ts.isIdentifier(expr.expression)) {
        const name = expr.expression.text;
        if (createClientNames.has(name) || dynamicCreateClientNames.has(name)) {
          return { kind: 'instance', origin: `${SUPABASE_JS_PACKAGE}#createClient`, via: 'createClient' };
        }
        const b = localBindings.get(name);
        if (b && b.kind === 'factory') return { kind: 'instance', origin: b.origin, via: 'factory' };
      } else if (ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.expression)) {
        const ns = localBindings.get(expr.expression.expression.text);
        if (ns && ns.kind === 'namespace-module') {
          // m.someFactory() — namespace de un módulo cliente
          return null; // los namespaces locales se manejan abajo con resolvedExports
        }
      }
      return null;
    }
    if (ts.isIdentifier(expr)) {
      const b = localBindings.get(expr.text);
      if (b && (b.kind === 'instance' || b.kind === 'factory')) {
        return { kind: b.kind, origin: b.origin, via: 'alias' };
      }
      return null;
    }
    return null;
  }

  /**
   * R1: clasifica cadenas de acceso SIN llamada que terminan en un cliente local.
   * `supabase.from` → { kind: 'client-method', origin, methodPath: 'from' }
   * `supabase`      → { kind: 'client', origin, methodPath: null }
   * `supabase.storage.from` → { kind: 'client-method', origin, methodPath: 'storage.from' }
   * `supabase[variable]`    → { kind: 'client-method', origin, methodPath: DYNAMIC_METHOD }
   * `getSupabaseAdminSafe`  → { kind: 'factory', origin }
   */
  function classifySurface(expr) {
    let current = expr;
    const segs = [];
    let dynamic = false;
    for (;;) {
      while (current && (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)
          || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current) || ts.isAwaitExpression(current))) {
        current = current.expression;
      }
      if (!current) return null;
      if (ts.isPropertyAccessExpression(current)) { segs.unshift(current.name.text); current = current.expression; continue; }
      if (ts.isElementAccessExpression(current)) {
        if (current.argumentExpression && ts.isStringLiteral(current.argumentExpression)) {
          segs.unshift(current.argumentExpression.text);
        } else { dynamic = true; segs.unshift(DYNAMIC_METHOD); }
        current = current.expression; continue;
      }
      break;
    }
    if (current && ts.isIdentifier(current)) {
      const b = localBindings.get(current.text);
      if (b && b.kind === 'instance') {
        return { kind: 'client', origin: b.origin, methodPath: segs.length ? segs.join('.') : null, dynamic };
      }
      if (b && b.kind === 'client-method') {
        const mp = [b.methodPath, ...segs].filter((s) => s !== DYNAMIC_METHOD).join('.');
        return { kind: 'client-method', origin: b.origin, methodPath: mp || null, dynamic: dynamic || b.methodPath === DYNAMIC_METHOD };
      }
      if (b && b.kind === 'factory' && segs.length === 0) {
        return { kind: 'factory', origin: b.origin };
      }
    }
    return null;
  }

  /** Detecta si una función devuelve clientes (factoría). Cubre:
   *  return createClient(...) · return factoría() · return instancia importada
   *  · const c = createClient(...); return c (variable local cliente). */
  function functionReturnsClient(fnNode) {
    // 1. Nombres locales que se inicializan como clientes dentro del cuerpo
    const localClientNames = new Set();
    const scanLocals = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const cls = classifyExpression(node.initializer);
        if (cls && cls.kind === 'instance') localClientNames.add(node.name.text);
      }
      node.forEachChild(scanLocals);
    };
    scanLocals(fnNode.body || fnNode);
    // 2. Return statements que devuelven un cliente
    let found = false;
    const visit = (node) => {
      if (found) return;
      if (ts.isReturnStatement(node) && node.expression) {
        const cls = classifyExpression(node.expression);
        if (cls && (cls.kind === 'instance' || cls.via === 'createClient' || cls.via === 'factory' || cls.via === 'alias')) {
          found = true;
          return;
        }
        if (ts.isIdentifier(node.expression) && localClientNames.has(node.expression.text)) {
          found = true;
          return;
        }
      }
      node.forEachChild(visit);
    };
    visit(fnNode.body || fnNode);
    return found;
  }

  /** ¿Contiene una llamada directa a createClient (incl. vía import dinámico interno)?
   *  R1: SOLO createClient cuenta como "crear clientes". Llamar a factorías de la
   *  app (getSupabaseAdminSafe, …) NO convierte al módulo en tubería: al contrario,
   *  es exactamente la superficie de bypass que el gate vigila en helpers. */
  function deepContainsCreateClientCall(node) {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (ts.isCallExpression(n)
          && ts.isIdentifier(n.expression)
          && (createClientNames.has(n.expression.text) || dynamicCreateClientNames.has(n.expression.text))) {
        found = true; return;
      }
      // const { createClient } = await import('@supabase/supabase-js') dentro del cuerpo
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer)
          && n.initializer.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const mod = n.initializer.arguments[0];
        if (mod && ts.isStringLiteral(mod) && mod.text === SUPABASE_JS_PACKAGE
            && n.name && ts.isObjectBindingPattern(n.name)) {
          for (const el of n.name.elements) {
            if (ts.isBindingElement(el) && ts.isIdentifier(el.name)
                && ((el.propertyName && ts.isIdentifier(el.propertyName) && el.propertyName.text === 'createClient')
                    || (!el.propertyName && el.name.text === 'createClient'))) {
              dynamicCreateClientNames.add(el.name.text);
            }
          }
        }
      }
      n.forEachChild(visit);
    };
    visit(node);
    return found;
  }

  // Recorrido de declaraciones top-level del módulo
  for (const stmt of sf.statements) {
    // imports de @supabase/supabase-js y de módulos exportadores (para cadenas)
    if (ts.isImportDeclaration(stmt) && stmt.importClause && !stmt.importClause.isTypeOnly) {
      const modSpec = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
        ? stmt.moduleSpecifier.text : null;
      const resolved = modSpec ? resolveModule(modSpec, absPath, rootDir) : null;
      const clause = stmt.importClause;
      // registrar createClient local (con alias)
      if (resolved && resolved.kind === 'external' && modSpec === SUPABASE_JS_PACKAGE) {
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const spec of clause.namedBindings.elements) {
            if (spec.isTypeOnly) continue;
            const importedName = (spec.propertyName && ts.isIdentifier(spec.propertyName)) ? spec.propertyName.text : spec.name.text;
            if (importedName === 'createClient') createClientNames.add(spec.name.text);
          }
        }
      }
      // registrar instancias/factorías importadas (cadenas: módulo que importa cliente de otro)
      if (resolved && resolved.kind === 'repo-file') {
        const target = analyzeModule(resolved.absPath, rootDir, depth + 1);
        const bind = (localName, exportedName) => {
          let cls = target.exports.get(exportedName);
          if (cls && cls.kind === 'reexport') cls = resolveReexport(cls, rootDir, depth + 1);
          if (cls && (cls.kind === 'instance' || cls.kind === 'factory' || cls.kind === 'client-method')) {
            localBindings.set(localName, { kind: cls.kind, origin: cls.origin, methodPath: cls.methodPath });
          }
        };
        if (clause.name) bind(clause.name.text, 'default');
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const spec of clause.namedBindings.elements) {
            if (spec.isTypeOnly) continue;
            bind(spec.name.text, (spec.propertyName && ts.isIdentifier(spec.propertyName)) ? spec.propertyName.text : spec.name.text);
          }
        }
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          localBindings.set(clause.namedBindings.name.text, { kind: 'namespace-module', spec: modSpec });
        }
      }
      continue;
    }

    // export const X = <expr>  /  const X = <expr> (tabla local)
    if (ts.isVariableStatement(stmt)) {
      const isExport = (ts.getModifiers(stmt) || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const name = decl.name.text;
          let cls = classifyExpression(decl.initializer);
          if (!cls && decl.initializer) {
            const surf = classifySurface(decl.initializer);
            if (surf && surf.kind === 'client') {
              cls = surf.methodPath && !surf.dynamic
                ? { kind: 'client-method', origin: originOf(name), methodPath: surf.methodPath, clientOrigin: surf.origin }
                : { kind: 'instance', origin: originOf(name) };
            } else if (surf && surf.kind === 'client-method') {
              cls = surf.methodPath && !surf.dynamic
                ? { kind: 'client-method', origin: originOf(name), methodPath: surf.methodPath, clientOrigin: surf.origin }
                : { kind: 'instance', origin: originOf(name) };
            } else if (surf && surf.kind === 'factory') {
              cls = { kind: 'factory', origin: surf.origin };
            }
          }
          if (cls) localBindings.set(name, { kind: cls.kind, origin: cls.origin || originOf(name), methodPath: cls.methodPath, clientOrigin: cls.clientOrigin });
          if (isExport) {
            result.exports.set(name, cls
              ? { kind: cls.kind, origin: originOf(name), methodPath: cls.methodPath, clientOrigin: cls.clientOrigin }
              : { kind: 'other', origin: originOf(name) });
          }
        } else if (ts.isObjectBindingPattern(decl.name) && decl.initializer) {
          // R1: const { from } = supabase  /  const { from: f } = supabase.storage
          const surf = classifySurface(decl.initializer);
          if (surf && (surf.kind === 'client' || surf.kind === 'client-method')) {
            for (const el of decl.name.elements) {
              if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) continue;
              const exportedName = (el.propertyName && ts.isIdentifier(el.propertyName)) ? el.propertyName.text : el.name.text;
              const base = surf.kind === 'client-method' ? surf.methodPath : surf.methodPath;
              const mp = surf.dynamic || !base
                ? DYNAMIC_METHOD
                : (surf.methodPath ? `${surf.methodPath}.${exportedName}` : exportedName);
              const cls = mp === DYNAMIC_METHOD
                ? { kind: 'client-method', origin: surf.origin, methodPath: DYNAMIC_METHOD }
                : { kind: 'client-method', origin: surf.origin, methodPath: mp };
              localBindings.set(el.name.text, cls);
              if (isExport) result.exports.set(el.name.text, cls);
            }
          }
        }
      }
      continue;
    }

    // function X(...) { ... return createClient/factoría } → factoría
    if ((ts.isFunctionDeclaration(stmt)) && stmt.name) {
      const isExport = (ts.getModifiers(stmt) || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      const name = stmt.name.text;
      const isFactory = functionReturnsClient(stmt);
      if (isFactory) localBindings.set(name, { kind: 'factory', origin: originOf(name) });
      if (isExport) {
        result.exports.set(name, isFactory
          ? { kind: 'factory', origin: originOf(name) }
          : { kind: 'other', origin: originOf(name) });
      }
      continue;
    }

    // export { X } from 'M' | export { Y as X } from 'M' | export * from 'M'
    if (ts.isExportDeclaration(stmt)) {
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        const isTypeOnly = stmt.exportClause.isTypeOnly;
        const modSpec = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
          ? stmt.moduleSpecifier.text : null;
        if (isTypeOnly) continue;
        for (const spec of stmt.exportClause.elements) {
          if (spec.isTypeOnly) continue;
          const exportedName = spec.name.text;
          if (!modSpec) {
            // export { X } → buscar en la tabla local del módulo
            const originalName = (spec.propertyName && ts.isIdentifier(spec.propertyName)) ? spec.propertyName.text : exportedName;
            const b = localBindings.get(originalName);
            result.exports.set(exportedName, b
              ? { kind: b.kind, origin: b.origin, methodPath: b.methodPath, clientOrigin: b.clientOrigin }
              : { kind: 'other', origin: originOf(exportedName) });
          } else {
            const originalName = (spec.propertyName && ts.isIdentifier(spec.propertyName)) ? spec.propertyName.text : exportedName;
            const resolved = resolveModule(modSpec, absPath, rootDir);
            if (resolved.kind === 'repo-file') {
              result.exports.set(exportedName, { kind: 'reexport', module: resolved.absPath, symbol: originalName });
            } else {
              result.exports.set(exportedName, { kind: 'external-reexport', spec: modSpec, symbol: originalName });
            }
          }
        }
      } else if (stmt.exportClause && ts.isNamespaceExport(stmt.exportClause)) {
        // export * as ns from 'M' — namespace reexport: se registra como other
        // (los usos concretos m.ns.cliente se cubren en la población)
        const exportedName = stmt.exportClause.name.text;
        result.exports.set(exportedName, { kind: 'other', origin: originOf(exportedName) });
      } else if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        // export * from 'M'
        const resolved = resolveModule(stmt.moduleSpecifier.text, absPath, rootDir);
        if (resolved.kind === 'repo-file') {
          const target = analyzeModule(resolved.absPath, rootDir, depth + 1);
          for (const [name, cls] of target.exports) {
            if (!result.exports.has(name)) result.exports.set(name, cls);
          }
        }
        // external export * → no analizable: no se registran símbolos
      }
      continue;
    }

    // export default <expr>
    if (ts.isExportAssignment(stmt)) {
      const cls = classifyExpression(stmt.expression)
        || (ts.isIdentifier(stmt.expression)
          ? { kind: 'other', origin: originOf(stmt.expression.text) }
          : { kind: 'other', origin: `${repoRel}#default` });
      result.default = cls.kind === 'reexport' ? resolveReexport(cls, rootDir, depth + 1) : cls;
      continue;
    }
  }

  // R1: ¿este módulo CREA clientes? (createClient o factoría local) — usado para
  // suprimir adquisiciones al escanear módulos UI-alcanzables (tubería legítima).
  result.createsClient = deepContainsCreateClientCall(sf);
  return result;
}

/** Sigue cadenas de reexportación hasta una clasificación final. */
function resolveReexport(cls, rootDir, depth) {
  let current = cls;
  let d = depth;
  while (current && current.kind === 'reexport' && d <= MAX_REEXPORT_DEPTH) {
    const target = analyzeModule(current.module, rootDir, d + 1);
    const next = target.exports.get(current.symbol);
    current = next || { kind: 'other', origin: `${toRepoRelative(rootDir, current.module)}#${current.symbol}` };
    d += 1;
  }
  if (current && current.kind === 'external-reexport') {
    return SUPABASE_NAME_RE.test(current.spec || '')
      ? { kind: 'unknown-client', origin: `UNRESOLVED:${current.spec}#${current.symbol}` }
      : { kind: 'other', origin: `EXTERNAL:${current.spec}#${current.symbol}` };
  }
  return current || { kind: 'other', origin: '<desconocido>' };
}

/**
 * Clasifica el símbolo importado por la población. Devuelve clasificación
 * final (siguiendo reexports) o null si no es cliente/factoría/método extraído.
 */
function classifyImportedSymbol(specifier, resolved, exportedName, rootDir) {
  if (resolved.kind === 'repo-file') {
    const analysis = analyzeModule(resolved.absPath, rootDir, 0);
    let cls = exportedName === 'default' ? analysis.default : analysis.exports.get(exportedName);
    if (cls && cls.kind === 'reexport') cls = resolveReexport(cls, rootDir, 1);
    if (cls && (cls.kind === 'instance' || cls.kind === 'factory' || cls.kind === 'unknown-client' || cls.kind === 'client-method')) return cls;
    return null;
  }
  // externo
  if (specifier === SUPABASE_JS_PACKAGE) {
    return exportedName === 'createClient'
      ? { kind: 'factory', origin: `${SUPABASE_JS_PACKAGE}#createClient` }
      : null;
  }
  if (SUPABASE_NAME_RE.test(specifier)) {
    // módulo con "supabase" en el nombre que no se puede resolver → fail-closed
    return { kind: 'unknown-client', origin: `UNRESOLVED:${specifier}#${exportedName}` };
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scope simple (para sombreado de identificadores)
// ─────────────────────────────────────────────────────────────────────────────

class Scope {
  constructor(parent) {
    this.parent = parent;
    this.bindings = new Map();
  }
  declare(name, info) { this.bindings.set(name, info); }
  resolve(name) {
    for (let s = this; s; s = s.parent) {
      if (s.bindings.has(name)) return s.bindings.get(name);
    }
    return undefined;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Escáner de archivos (población protegida o módulo UI-alcanzable)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Escanea un archivo y devuelve sus puntos de acceso:
 *   { file, points: [ { type, origin, method, resource, fingerprint } ] }
 * options.layer: 'population' | 'ui-reachable' (documental, entra en la allowlist)
 * options.suppressAcquisitions: módulo que DEFINE clientes → no registrar
 *   adquisiciones (import/factory-call); sí registrar llamadas/extracciones/HTTP.
 */
function scanFile(absPath, rootDir, options) {
  const opts = options || {};
  const layer = opts.layer || 'population';
  const suppressAcquisitions = !!opts.suppressAcquisitions;
  const tsApi = getTS();
  const sf = parseSourceFile(absPath);
  const rel = toRepoRelative(rootDir, absPath);
  const points = [];

  const addPoint = (type, origin, method, resource) => {
    if (suppressAcquisitions && ACQUISITION_TYPES.has(type)) return;
    const fp = buildFingerprint(type, origin, method, resource);
    if (fp) points.push({ type, origin, method: method || null, resource: resource || null, fingerprint: fp });
  };

  function buildFingerprint(type, origin, method, resource) {
    switch (type) {
      case 'import-static':
      case 'import-dynamic':
      case 'require':
      case 'reexport':
        return `${type}:${origin}:as:${method}`; // method = nombre local/alias
      case 'factory-call':
        return `factory-call:${origin}`;
      case 'call':
        return `call:${method}:${origin}:${resource || '<sin-recurso>'}`;
      case 'call-unclassified':
        return `call-unclassified:${method}:${origin}:${resource || '<sin-recurso>'}`;
      case 'method-extract':
        return `method-extract:${method}:${origin}`;
      case 'method-extract-unclassified':
        return `method-extract-unclassified:${origin}`;
      case 'http-supabase':
        return `http-supabase:${origin}:${method}`;
      default:
        return null;
    }
  }

  /** Desenvuelve paréntesis, non-null, casts (`as`/`<T>`) y await. */
  function unwrapCast(expr) {
    let current = expr;
    while (current && (tsApi.isParenthesizedExpression(current) || tsApi.isNonNullExpression(current)
        || tsApi.isAsExpression(current) || tsApi.isTypeAssertionExpression(current)
        || tsApi.isAwaitExpression(current))) {
      current = current.expression;
    }
    return current;
  }

  /** Registra adquisición de símbolo cliente/factoría/método y declara binding. */
  function bindImportedSymbol(scope, localName, specifier, resolved, exportedName, accessType) {
    const cls = classifyImportedSymbol(specifier, resolved, exportedName, rootDir);
    if (!cls) {
      scope.declare(localName, { kind: 'untracked' });
      return null;
    }
    if (cls.kind === 'unknown-client') {
      addPoint(accessType, cls.origin, localName);
      scope.declare(localName, { kind: 'untracked' });
      return cls;
    }
    if (cls.kind === 'client-method') {
      addPoint(accessType, `${cls.origin}#${cls.methodPath}`, localName);
      scope.declare(localName, { kind: 'client-method', origin: cls.origin, methodPath: cls.methodPath || DYNAMIC_METHOD, moduleSpec: specifier });
      return cls;
    }
    addPoint(accessType, cls.origin, localName);
    // kind normalizado del binding: 'client' (instancia) | 'factory'
    scope.declare(localName, { kind: cls.kind === 'instance' ? 'client' : 'factory', origin: cls.origin, moduleSpec: specifier });
    return cls;
  }

  /** Destructuring { a, b: c } = <expr de módulo> para imports dinámicos y require. */
  function bindDestructuredModule(scope, pattern, moduleSpec, resolved, accessType) {
    for (const el of pattern.elements) {
      if (!tsApi.isBindingElement(el)) continue;
      if (el.dotDotDotToken) continue;
      const exportedName = (el.propertyName && tsApi.isIdentifier(el.propertyName))
        ? el.propertyName.text
        : (tsApi.isIdentifier(el.name) ? el.name.text : null);
      if (!exportedName || !tsApi.isIdentifier(el.name)) continue;
      bindImportedSymbol(scope, el.name.text, moduleSpec, resolved, exportedName, accessType);
    }
  }

  /** Extrae la llamada a import()/require() envuelta en await/paréntesis o null. */
  function unwrapAwaitOrParen(expr) {
    let current = expr;
    while (current) {
      if (tsApi.isAwaitExpression(current)) { current = current.expression; continue; }
      if (tsApi.isParenthesizedExpression(current)) { current = current.expression; continue; }
      break;
    }
    return current;
  }

  /** ¿Es una CallExpression de import('<literal>')? → devuelve spec resuelto. */
  function asDynamicImportCall(expr) {
    const unwrapped = unwrapAwaitOrParen(expr);
    if (unwrapped && tsApi.isCallExpression(unwrapped)
        && unwrapped.expression.kind === tsApi.SyntaxKind.ImportKeyword
        && unwrapped.arguments.length === 1 && tsApi.isStringLiteral(unwrapped.arguments[0])) {
      return unwrapped;
    }
    return null;
  }

  /** ¿Es require('<literal>')? */
  function asRequireCall(expr) {
    const unwrapped = unwrapAwaitOrParen(expr);
    if (unwrapped && tsApi.isCallExpression(unwrapped)
        && tsApi.isIdentifier(unwrapped.expression) && unwrapped.expression.text === 'require'
        && unwrapped.arguments.length === 1 && tsApi.isStringLiteral(unwrapped.arguments[0])) {
      return unwrapped;
    }
    return null;
  }

  /** Obtiene el resolved + spec de una llamada import()/require(). */
  function resolvedImportCall(callExpr) {
    const spec = callExpr.arguments[0].text;
    return { spec, resolved: resolveModule(spec, absPath, rootDir) };
  }

  /**
   * R1: resuelve una expresión SIN llamada hasta la superficie de cliente que la
   * produce. Devuelve una de:
   *   { kind: 'client', origin, methodPath: string|null, dynamic }
   *   { kind: 'client-method', origin, methodPath, dynamic }
   *   { kind: 'namespace', spec, resolved }
   *   { kind: 'factory', origin }
   * o null si la procedencia no es un cliente rastreado.
   */
  function resolveClientSurface(expr, scope) {
    let current = unwrapCast(expr);
    const segments = [];
    let dynamic = false;
    for (;;) {
      current = unwrapCast(current);
      if (!current) return null;
      if (tsApi.isPropertyAccessExpression(current)) { segments.unshift(current.name.text); current = current.expression; continue; }
      if (tsApi.isElementAccessExpression(current)) {
        if (current.argumentExpression && tsApi.isStringLiteral(current.argumentExpression)) {
          segments.unshift(current.argumentExpression.text);
        } else { dynamic = true; segments.unshift(DYNAMIC_METHOD); }
        current = current.expression; continue;
      }
      break;
    }
    if (!current || !tsApi.isIdentifier(current)) return null;
    const b = scope.resolve(current.text);
    if (!b) return null;
    if (b.kind === 'client') {
      return { kind: 'client', origin: b.origin, methodPath: segments.length ? segments.join('.') : null, dynamic };
    }
    if (b.kind === 'client-method') {
      const mp = [b.methodPath, ...segments].filter((s) => s !== DYNAMIC_METHOD).join('.');
      return { kind: 'client-method', origin: b.origin, methodPath: mp || null, dynamic: dynamic || b.methodPath === DYNAMIC_METHOD };
    }
    if (b.kind === 'namespace-import') {
      if (segments.length === 0) return { kind: 'namespace', spec: b.spec, resolved: b.resolved };
      const member = segments[0];
      if (member === DYNAMIC_METHOD) return null;
      const cls = classifyImportedSymbol(b.spec, b.resolved, member, rootDir);
      if (cls && cls.kind === 'instance') {
        return { kind: 'client', origin: cls.origin, methodPath: segments.length > 1 ? segments.slice(1).join('.') : null, dynamic };
      }
      if (cls && cls.kind === 'client-method') {
        const mp = [cls.methodPath, ...segments.slice(1)].filter((s) => s !== DYNAMIC_METHOD).join('.');
        return { kind: 'client-method', origin: cls.origin, methodPath: mp || null, dynamic: dynamic || cls.methodPath === DYNAMIC_METHOD };
      }
      return null;
    }
    if (b.kind === 'factory' && segments.length === 0 && !dynamic) {
      return { kind: 'factory', origin: b.origin };
    }
    return null;
  }

  /** R1: registra la extracción de un método de cliente y declara el binding. */
  function declareExtractedMethod(scope, localName, origin, methodPath) {
    addPoint('method-extract', origin, methodPath);
    scope.declare(localName, { kind: 'client-method', origin, methodPath });
  }

  /** R1: destructuring de métodos desde una superficie de cliente
   *  (const { from } = supabase · const { from: f } = supabase.storage). */
  function destructureClientSurface(scope, pattern, surf) {
    const origin = surf.origin;
    for (const el of pattern.elements) {
      if (!tsApi.isBindingElement(el)) continue;
      if (el.dotDotDotToken) continue;
      if (!tsApi.isIdentifier(el.name)) continue;
      const exportedName = (el.propertyName && tsApi.isIdentifier(el.propertyName))
        ? el.propertyName.text : el.name.text;
      if (surf.dynamic) {
        addPoint('method-extract-unclassified', origin);
        scope.declare(el.name.text, { kind: 'client-method', origin, methodPath: DYNAMIC_METHOD });
        continue;
      }
      const mp = surf.methodPath ? `${surf.methodPath}.${exportedName}` : exportedName;
      declareExtractedMethod(scope, el.name.text, origin, mp);
    }
  }

  /** Analiza la expresión de una VariableDeclaration para registrar
   *  adquisiciones y devolver la clasificación del binding. */
  function classifyVarInitializer(scope, initializer) {
    const unwrapped = unwrapAwaitOrParen(initializer);
    // llamada a factoría: const c = getSupabaseAdminSafe() / await getSupabaseAdminSafe()
    if (unwrapped && tsApi.isCallExpression(unwrapped) && tsApi.isIdentifier(unwrapped.expression)) {
      const b = scope.resolve(unwrapped.expression.text);
      if (b && b.kind === 'factory') {
        addPoint('factory-call', b.origin);
        return { kind: 'client', origin: `factory:${b.origin}` };
      }
      // R1: llamada a una función local sin clientes → resultado local no-cliente
      if (b && b.kind === 'local-value') return { kind: 'local-value' };
      // createClient inline (identificador no declarado localmente)
      if (unwrapped.expression.text === 'createClient' && !scope.resolve('createClient')) {
        addPoint('factory-call', `${SUPABASE_JS_PACKAGE}#createClient`);
        return { kind: 'client', origin: `factory:${SUPABASE_JS_PACKAGE}#createClient` };
      }
    }
    // R1: método vinculado con .bind() — const f = supabase.from.bind(supabase)
    if (unwrapped && tsApi.isCallExpression(unwrapped)) {
      const bindSurf = resolveClientSurface(unwrapped.expression, scope);
      if (bindSurf && (bindSurf.kind === 'client' || bindSurf.kind === 'client-method')
          && bindSurf.methodPath && bindSurf.methodPath.endsWith('.bind') && !bindSurf.dynamic) {
        return { kind: 'client-method-surface', origin: bindSurf.origin, methodPath: bindSurf.methodPath };
      }
    }
    // R1: alias/extracción desde una superficie de cliente (incl. namespace)
    if (unwrapped) {
      const surf = resolveClientSurface(unwrapped, scope);
      if (surf && surf.kind === 'client' && !surf.dynamic) {
        if (surf.methodPath) return { kind: 'client-method-surface', origin: surf.origin, methodPath: surf.methodPath };
        return { kind: 'client', origin: surf.origin };
      }
      if (surf && surf.kind === 'client-method' && !surf.dynamic && surf.methodPath) {
        return { kind: 'client-method-surface', origin: surf.origin, methodPath: surf.methodPath };
      }
      // miembro de namespace: const c = m.supabase (cubierto arriba por resolveClientSurface)
    }
    return null;
  }

  /** Adquisición a nivel de módulo cuando un import dinámico/require carga un
   *  módulo exportador de clientes sin destructuring (huella `#*`). */
  function recordModuleLevelAcquisition(spec, resolved, accessType) {
    if (resolved.kind !== 'repo-file') {
      if (SUPABASE_NAME_RE.test(spec)) {
        addPoint(accessType, `UNRESOLVED:${spec}#*`, '*');
      }
      return;
    }
    const analysis = analyzeModule(resolved.absPath, rootDir, 0);
    const hasClientSurface = analysis.default && analysis.default.kind === 'instance'
      || [...analysis.exports.values()].some((c) => c.kind === 'instance' || c.kind === 'factory'
        || c.kind === 'client-method'
        || (c.kind === 'reexport' && reexportChainIsClient(c, rootDir)));
    if (hasClientSurface) {
      addPoint(accessType, `${toRepoRelative(rootDir, resolved.absPath)}#*`, '*');
    }
  }

  function reexportChainIsClient(cls, rootDir) {
    const resolved = resolveReexport(cls, rootDir, 1);
    return resolved && (resolved.kind === 'instance' || resolved.kind === 'factory'
      || resolved.kind === 'unknown-client' || resolved.kind === 'client-method');
  }

  /** Ruta de propiedades + raíz de una cadena de acceso (incluye corchetes). */
  function memberChain(expr) {
    const segments = [];
    let dynamic = false;
    let current = expr;
    for (;;) {
      current = unwrapCast(current);
      if (!current) break;
      if (tsApi.isPropertyAccessExpression(current)) { segments.unshift(current.name.text); current = current.expression; continue; }
      if (tsApi.isElementAccessExpression(current)) {
        if (current.argumentExpression && tsApi.isStringLiteral(current.argumentExpression)) {
          segments.unshift(current.argumentExpression.text);
        } else { dynamic = true; segments.unshift(DYNAMIC_METHOD); }
        current = current.expression; continue;
      }
      break;
    }
    return { segments, root: current, dynamic };
  }

  /** R1: regla de recurso — solo from/rpc/storage.from llevan recurso. */
  function resourceFor(methodPath, args) {
    const terminal = methodPath.split('.').pop();
    const arg0 = args && args.length > 0 && tsApi.isStringLiteral(args[0]) ? args[0].text : DYNAMIC_METHOD;
    if (terminal === 'from' || terminal === 'rpc' || methodPath === 'storage.from') return arg0;
    return null;
  }

  /** R1: registra una llamada sobre un binding client-method (método extraído). */
  function recordCallOnClientMethod(binding, args, extraSegments) {
    const base = binding.methodPath;
    if (base === DYNAMIC_METHOD) {
      const resourceArg = args && args.length > 0 && tsApi.isStringLiteral(args[0]) ? args[0].text : DYNAMIC_METHOD;
      addPoint('call-unclassified', binding.origin, DYNAMIC_METHOD, resourceArg);
      return;
    }
    const full = extraSegments && extraSegments.length ? [base, ...extraSegments].join('.') : base;
    addPoint('call', binding.origin, full, resourceFor(full, args));
  }

  /** Registra una llamada miembro (call / factory-call / call-unclassified). */
  function recordMemberCall(callExpr, scope) {
    const { segments, root, dynamic } = memberChain(callExpr.expression);
    const resourceArg = callExpr.arguments.length > 0 && tsApi.isStringLiteral(callExpr.arguments[0])
      ? callExpr.arguments[0].text : DYNAMIC_METHOD;
    if (segments.length === 0) {
      // R1: llamada directa de un método previamente vinculado con .bind()
      //     (supabase.from.bind(supabase))('products')
      if (tsApi.isCallExpression(root)) {
        const surf = resolveClientSurface(root.expression, scope);
        if (surf && (surf.kind === 'client' || surf.kind === 'client-method') && surf.methodPath
            && surf.methodPath.endsWith('.bind') && !surf.dynamic) {
          const mp = surf.methodPath.slice(0, -'.bind'.length);
          if (mp) { addPoint('call', surf.origin, mp, resourceFor(mp, callExpr.arguments)); return; }
        }
      }
      return;
    }
    const methodPath = segments.join('.');
    const terminal = segments[segments.length - 1];

    // raíz identificador
    if (tsApi.isIdentifier(root)) {
      const b = scope.resolve(root.text);
      if (b && b.kind === 'local-value') return; // objeto local visible, no-cliente (R1 anti-FP)
      if (b && b.kind === 'client') {
        if (dynamic) { addPoint('call-unclassified', b.origin, methodPath, resourceArg); return; }
        if (terminal === 'bind') return; // .bind() no es acceso a datos: la extracción/llamada real se registra aparte
        addPoint('call', b.origin, methodPath, resourceFor(methodPath, callExpr.arguments));
        return;
      }
      if (b && b.kind === 'client-method') {
        if (dynamic || b.methodPath === DYNAMIC_METHOD) {
          addPoint('call-unclassified', b.origin, methodPath, resourceArg);
          return;
        }
        if (terminal === 'bind') return; // .bind() no es acceso a datos
        recordCallOnClientMethod(b, callExpr.arguments, segments);
        return;
      }
      if (b && b.kind === 'namespace-import') {
        // m.supabase.from(...) / m.getSupabaseAdminSafe() / m['supabase'].from(...)
        const member = segments[0];
        if (member === DYNAMIC_METHOD) {
          recordUnclassifiedIfDataMethod(scope, root.text, methodPath, terminal, resourceArg);
          return;
        }
        const cls = classifyImportedSymbol(b.spec, b.resolved, member, rootDir);
        if (cls && cls.kind === 'instance') {
          const restPath = segments.slice(1).join('.');
          if (restPath) addPoint('call', cls.origin, restPath, resourceFor(restPath, callExpr.arguments));
          return;
        }
        if (cls && cls.kind === 'client-method') {
          const rest = segments.slice(1);
          recordCallOnClientMethod({ origin: cls.origin, methodPath: cls.methodPath || DYNAMIC_METHOD }, callExpr.arguments, rest);
          return;
        }
        if (cls && cls.kind === 'factory' && segments.length === 1) {
          addPoint('factory-call', cls.origin);
          return;
        }
        // símbolo no cliente del módulo → tratar como no rastreado
        recordUnclassifiedIfDataMethod(scope, root.text, methodPath, terminal, resourceArg);
        return;
      }
      if (b && b.kind === 'factory') {
        // llamada a factoría vía propiedad (inusual) → unclassified si from/rpc
        recordUnclassifiedIfDataMethod(scope, root.text, methodPath, terminal, resourceArg);
        return;
      }
      // no rastreado: ¿global seguro?
      if (!b && KNOWN_SAFE_GLOBAL_HEADS.has(root.text)) return; // Array.from y similares
      recordUnclassifiedIfDataMethod(scope, root.text, methodPath, terminal, resourceArg);
      return;
    }

    // raíz es otra llamada: getSupabaseForSession(session).from('x')
    if (tsApi.isCallExpression(root)) {
      const factoryOrigin = factoryCallOrigin(root, scope);
      if (factoryOrigin) {
        addPoint('call', factoryOrigin, methodPath, resourceFor(methodPath, callExpr.arguments));
        return;
      }
      recordUnclassifiedIfDataMethod(scope, '<expr>', methodPath, terminal, resourceArg);
      return;
    }

    recordUnclassifiedIfDataMethod(scope, '<expr>', methodPath, terminal, resourceArg);
  }

  function recordUnclassifiedIfDataMethod(scope, headName, methodPath, terminal, resourceArg) {
    if (terminal === 'from' || terminal === 'rpc') {
      addPoint('call-unclassified', headName, methodPath, resourceArg);
    }
  }

  /** ¿La llamada es a una factoría (identificador o createClient)? → origen. */
  function factoryCallOrigin(callExpr, scope) {
    if (!tsApi.isIdentifier(callExpr.expression)) return null;
    const b = scope.resolve(callExpr.expression.text);
    if (b && b.kind === 'factory') return `factory:${b.origin}`;
    if (callExpr.expression.text === 'createClient' && !scope.resolve('createClient')) {
      return `factory:${SUPABASE_JS_PACKAGE}#createClient`;
    }
    return null;
  }

  // ── R1: HTTP directo a superficies Supabase ────────────────────────────────

  function matchSupabaseSurface(fragments) {
    for (const m of HTTP_SUPABASE_MARKERS) {
      const hit = fragments.some((f) => typeof f === 'string' && (m.test ? m.test(f) : f.includes(m.marker)));
      if (hit) return m.surface;
    }
    return null;
  }

  /** Recoge fragmentos de texto de una expresión de URL (literales, plantillas,
   *  concatenaciones, constantes url-const conocidas, refs a env de Supabase). */
  function collectStringFragments(expr, scope, out, depth) {
    if (!expr || depth > 10) return;
    if (tsApi.isStringLiteral(expr) || tsApi.isNoSubstitutionTemplateLiteral(expr)) {
      out.push(expr.text);
      return;
    }
    if (tsApi.isTemplateExpression(expr)) {
      if (expr.head) out.push(expr.head.text);
      for (const span of expr.templateSpans) {
        collectStringFragments(span.expression, scope, out, depth + 1);
        if (span.literal && typeof span.literal.text === 'string') out.push(span.literal.text);
      }
      return;
    }
    if (tsApi.isBinaryExpression(expr) && expr.operatorToken.kind === tsApi.SyntaxKind.PlusToken) {
      collectStringFragments(expr.left, scope, out, depth + 1);
      collectStringFragments(expr.right, scope, out, depth + 1);
      return;
    }
    if (tsApi.isConditionalExpression(expr)) {
      collectStringFragments(expr.whenTrue, scope, out, depth + 1);
      collectStringFragments(expr.whenFalse, scope, out, depth + 1);
      return;
    }
    const unwrapped = unwrapCast(expr);
    if (unwrapped !== expr) {
      collectStringFragments(unwrapped, scope, out, depth + 1);
      return;
    }
    if (tsApi.isIdentifier(expr)) {
      const b = scope.resolve(expr.text);
      if (b && b.kind === 'url-const' && Array.isArray(b.strings)) out.push(...b.strings);
      return;
    }
    if (tsApi.isPropertyAccessExpression(expr) || tsApi.isElementAccessExpression(expr)) {
      const { segments } = memberChain(expr);
      // referencia al env de Supabase: no es marcador por sí sola, se anota para el informe
      if (segments.some((s) => s === 'NEXT_PUBLIC_SUPABASE_URL' || s === 'SUPABASE_URL' || s === 'SUPABASE_SERVICE_ROLE_KEY')) {
        out.push('<env:supabase>');
      }
      return;
    }
  }

  /** ¿La llamada es fetch/axios/XHR? → cabeza del callee o null. */
  function httpCalleeHead(callExpr) {
    if (tsApi.isIdentifier(callExpr.expression)) {
      const n = callExpr.expression.text;
      if (n === 'fetch' || n === 'axios') return n;
      return null;
    }
    if (tsApi.isPropertyAccessExpression(callExpr.expression)) {
      const { segments, root } = memberChain(callExpr.expression);
      const head = root && tsApi.isIdentifier(root) ? root.text : null;
      const last = segments[segments.length - 1];
      if (last === 'fetch' && (head === 'window' || head === 'globalThis' || head === 'self' || segments.length === 1)) return 'fetch';
      if (head === 'axios' && ['get', 'post', 'put', 'patch', 'delete', 'request', 'head'].includes(last)) return `axios.${last}`;
      if (last === 'open' && head === 'XMLHttpRequest') return 'xhr.open';
      return null;
    }
    return null;
  }

  function checkHttpCall(callExpr, scope) {
    const head = httpCalleeHead(callExpr);
    if (!head) return;
    for (const arg of [callExpr.arguments[0], callExpr.arguments[1]]) {
      if (!arg) continue;
      const fragments = [];
      collectStringFragments(arg, scope, fragments, 0);
      const surface = matchSupabaseSurface(fragments);
      if (surface) {
        addPoint('http-supabase', head, surface);
        return; // una huella por llamada (primera superficie encontrada)
      }
    }
  }

  /** ¿Inicializador puramente local (literal/función) sin referencias a clientes? */
  function containsClientReference(node, scope, depth) {
    if (!node || (depth || 0) > 12) return false;
    if (tsApi.isIdentifier(node)) {
      const b = scope.resolve(node.text);
      if (b && (b.kind === 'client' || b.kind === 'client-method' || b.kind === 'factory' || b.kind === 'namespace-import')) return true;
      return false;
    }
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (tsApi.isIdentifier(n)) {
        const b = scope.resolve(n.text);
        if (b && (b.kind === 'client' || b.kind === 'client-method' || b.kind === 'factory' || b.kind === 'namespace-import')) { found = true; return; }
        return;
      }
      if (tsApi.isCallExpression(n)) {
        if (factoryCallOrigin(n, scope)) { found = true; return; }
        if (tsApi.isIdentifier(n.expression) && n.expression.text === 'createClient' && !scope.resolve('createClient')) { found = true; return; }
      }
      n.forEachChild(visit);
    };
    visit(node);
    return found;
  }

  function isLocalNonClientValue(init) {
    return tsApi.isObjectLiteralExpression(init) || tsApi.isArrayLiteralExpression(init)
      || tsApi.isStringLiteral(init) || tsApi.isNumericLiteral(init)
      || init.kind === tsApi.SyntaxKind.TrueKeyword || init.kind === tsApi.SyntaxKind.FalseKeyword
      || init.kind === tsApi.SyntaxKind.NullKeyword
      || tsApi.isNoSubstitutionTemplateLiteral(init) || tsApi.isTemplateExpression(init)
      || tsApi.isArrowFunction(init) || tsApi.isFunctionExpression(init)
      || init.kind === tsApi.SyntaxKind.RegularExpressionLiteral;
  }

  /** Procesa una VariableDeclaration con semántica de root-consumido:
   *  la expresión raíz ya clasificada (import/require/factoría/alias) NO se
   *  vuelve a caminar, para no registrar dos veces el mismo punto. */
  function walkVariableDeclaration(decl, scope) {
    const init = decl.initializer;
    // destructuring de módulo: const { a, b: c } = (await) import('M') / require('M')
    if (init && tsApi.isObjectBindingPattern(decl.name)) {
      const dynImport = asDynamicImportCall(init);
      const requireCall = asRequireCall(init);
      if (dynImport || requireCall) {
        const call = dynImport || requireCall;
        const { spec, resolved } = resolvedImportCall(call);
        bindDestructuredModule(scope, decl.name, spec, resolved, dynImport ? 'import-dynamic' : 'require');
        return; // el initializer solo es la llamada al módulo: nada más que caminar
      }
      // R1: destructuring de métodos/subobjetos desde una superficie de cliente
      const surf = resolveClientSurface(init, scope);
      if (surf && (surf.kind === 'client' || surf.kind === 'client-method')) {
        destructureClientSurface(scope, decl.name, surf);
        return;
      }
      if (surf && surf.kind === 'namespace') {
        // const { supabase, from } = namespace-importado → clasificación por símbolo
        for (const el of decl.name.elements) {
          if (!tsApi.isBindingElement(el) || el.dotDotDotToken || !tsApi.isIdentifier(el.name)) continue;
          const exportedName = (el.propertyName && tsApi.isIdentifier(el.propertyName)) ? el.propertyName.text : el.name.text;
          const cls = classifyImportedSymbol(surf.spec, surf.resolved, exportedName, rootDir);
          if (!cls) { scope.declare(el.name.text, { kind: 'untracked' }); continue; }
          if (cls.kind === 'unknown-client') { addPoint('import-dynamic', cls.origin, el.name.text); scope.declare(el.name.text, { kind: 'untracked' }); continue; }
          if (cls.kind === 'client-method') { declareExtractedMethod(scope, el.name.text, cls.origin, cls.methodPath || DYNAMIC_METHOD); continue; }
          addPoint('import-dynamic', cls.origin, el.name.text);
          scope.declare(el.name.text, { kind: cls.kind === 'instance' ? 'client' : 'factory', origin: cls.origin });
        }
        return;
      }
      // destructuring de otra cosa (p.ej. de un builder) → caminar hijos
      decl.forEachChild((c) => walkNode(c, scope));
      return;
    }
    if (init && tsApi.isIdentifier(decl.name)) {
      const name = decl.name.text;
      const unwrapped = unwrapAwaitOrParen(init);
      // namespace de módulo: const m = (await) import('M') / require('M')
      const dynImport = asDynamicImportCall(init);
      const requireCall = asRequireCall(init);
      if (dynImport || requireCall) {
        const { spec, resolved } = resolvedImportCall(dynImport || requireCall);
        recordModuleLevelAcquisition(spec, resolved, dynImport ? 'import-dynamic' : 'require');
        scope.declare(name, { kind: 'namespace-import', spec, resolved });
        return;
      }
      // factoría llamada / alias de cliente / miembro de namespace
      const cls = classifyVarInitializer(scope, init);
      if (cls && cls.kind === 'client') {
        scope.declare(name, { kind: 'client', origin: cls.origin });
        // el root consumido: si es una llamada (factoría), caminar SOLO sus argumentos
        if (unwrapped && tsApi.isCallExpression(unwrapped)) {
          for (const arg of unwrapped.arguments) walkNode(arg, scope);
        }
        return;
      }
      if (cls && cls.kind === 'client-method-surface') {
        // R1: alias/extracción de método — const from = supabase.from,
        //     const f = supabase.from.bind(supabase), const s = supabase.storage
        let mp = cls.methodPath;
        if (mp.endsWith('.bind')) mp = mp.slice(0, -'.bind'.length);
        if (mp) {
          declareExtractedMethod(scope, name, cls.origin, mp);
        } else {
          scope.declare(name, { kind: 'client', origin: cls.origin });
        }
        return;
      }
      if (cls && cls.kind === 'local-value') {
        // R1: resultado de una función local sin clientes → proveniencia visible
        scope.declare(name, { kind: 'local-value' });
      }
      // R1: extracción dinámica — const m = supabase[variable] (fail-closed)
      const dynSurf = resolveClientSurface(unwrapped, scope);
      if (dynSurf && (dynSurf.kind === 'client' || dynSurf.kind === 'client-method') && dynSurf.dynamic) {
        addPoint('method-extract-unclassified', dynSurf.origin);
        scope.declare(name, { kind: 'client-method', origin: dynSurf.origin, methodPath: DYNAMIC_METHOD });
        return;
      }
      // R1: constantes de URL hacia superficies Supabase (http-supabase)
      const fragments = [];
      collectStringFragments(init, scope, fragments, 0);
      const urlSurface = matchSupabaseSurface(fragments);
      if (urlSurface) {
        addPoint('http-supabase', `const:${name}`, urlSurface);
        scope.declare(name, { kind: 'url-const', strings: fragments });
      } else if (isLocalNonClientValue(init) && !containsClientReference(init, scope, 0)) {
        // objeto/literal/función local sin clientes: proveniencia establecida → no flag
        scope.declare(name, { kind: 'local-value' });
      }
    }
    // resto: caminar hijos genéricamente (la inicialización no fue consumida)
    decl.forEachChild((c) => walkNode(c, scope));
  }

  /** Procesa importaciones estáticas y reexports de clientes en este archivo. */
  function processImportDeclaration(stmt, scope) {
    if (!stmt.importClause) return;
    const spec = stmt.moduleSpecifier && tsApi.isStringLiteral(stmt.moduleSpecifier)
      ? stmt.moduleSpecifier.text : null;
    if (!spec) return;
    const resolved = resolveModule(spec, absPath, rootDir);
    const clause = stmt.importClause;
    if (clause.isTypeOnly) return; // import type → no es adquisición
    if (clause.name) {
      bindImportedSymbol(scope, clause.name.text, spec, resolved, 'default', 'import-static');
    }
    if (clause.namedBindings && tsApi.isNamedImports(clause.namedBindings)) {
      for (const imp of clause.namedBindings.elements) {
        if (imp.isTypeOnly) continue;
        const exportedName = (imp.propertyName && tsApi.isIdentifier(imp.propertyName))
          ? imp.propertyName.text : imp.name.text;
        bindImportedSymbol(scope, imp.name.text, spec, resolved, exportedName, 'import-static');
      }
    }
    if (clause.namedBindings && tsApi.isNamespaceImport(clause.namedBindings)) {
      const localName = clause.namedBindings.name.text;
      const analysis = resolved.kind === 'repo-file'
        ? analyzeModule(resolved.absPath, rootDir, 0)
        : { exports: new Map(), default: null };
      const hasClientSurface = analysis.default && analysis.default.kind === 'instance'
        || [...analysis.exports.values()].some((c) => c.kind === 'instance' || c.kind === 'factory'
          || c.kind === 'client-method'
          || (c.kind === 'reexport' && reexportChainIsClient(c, rootDir)))
        || (resolved.kind === 'external' && SUPABASE_NAME_RE.test(spec));
      if (hasClientSurface) {
        addPoint('import-static', resolved.kind === 'repo-file'
          ? `${toRepoRelative(rootDir, resolved.absPath)}#*` : `UNRESOLVED:${spec}#*`, localName);
        scope.declare(localName, { kind: 'namespace-import', spec, resolved });
      } else {
        scope.declare(localName, { kind: 'untracked' });
      }
    }
  }

  function processExportDeclaration(stmt) {
    const modSpec = stmt.moduleSpecifier && tsApi.isStringLiteral(stmt.moduleSpecifier)
      ? stmt.moduleSpecifier.text : null;
    if (!stmt.exportClause || !tsApi.isNamedExports(stmt.exportClause)) return;
    if (stmt.exportClause.isTypeOnly) return;
    for (const spec of stmt.exportClause.elements) {
      if (spec.isTypeOnly) continue;
      const exportedName = spec.name.text;
      const originalName = (spec.propertyName && tsApi.isIdentifier(spec.propertyName))
        ? spec.propertyName.text : exportedName;
      if (!modSpec) continue; // export { X } local: la adquisición ya se registró en el import
      const resolved = resolveModule(modSpec, absPath, rootDir);
      const cls = classifyImportedSymbol(modSpec, resolved, originalName, rootDir);
      if (cls && (cls.kind === 'instance' || cls.kind === 'factory' || cls.kind === 'unknown-client' || cls.kind === 'client-method')) {
        addPoint('reexport', cls.kind === 'client-method' ? `${cls.origin}#${cls.methodPath}` : cls.origin, exportedName);
      }
    }
  }

  /** import() .then(callback) — enlaza los parámetros del callback al módulo.
   *  Las adquisiciones per-símbolo las registra bindDestructuredModule; NO se
   *  registra además la huella a nivel de módulo (#*) para no duplicar. */
  function processThenOnDynamicImport(callExpr, scope) {
    const receiver = callExpr.expression.expression;
    const importCall = asDynamicImportCall(receiver);
    if (!importCall) return false;
    const callback = callExpr.arguments[0];
    if (!callback || !(tsApi.isArrowFunction(callback) || tsApi.isFunctionExpression(callback))) return false;
    const { spec, resolved } = resolvedImportCall(importCall);
    const fnScope = new Scope(scope);
    for (const param of callback.parameters) {
      if (tsApi.isObjectBindingPattern(param.name)) {
        bindDestructuredModule(fnScope, param.name, spec, resolved, 'import-dynamic');
      } else if (tsApi.isIdentifier(param.name)) {
        fnScope.declare(param.name.text, { kind: 'namespace-import', spec, resolved });
      }
    }
    walkNode(callback.body, fnScope);
    return true;
  }

  // ── Recorrido principal ──────────────────────────────────────────────────
  function walkNode(node, scope) {
    if (!node) return; // forEachChild puede invocar el callback con slots opcionales vacíos
    if (tsApi.isImportDeclaration(node)) {
      processImportDeclaration(node, scope);
      return;
    }
    if (tsApi.isImportEqualsDeclaration(node)) {
      // import x = require('M')
      if (node.expression && tsApi.isExternalModuleReference(node.expression)
          && node.expression.expression && tsApi.isStringLiteral(node.expression.expression)) {
        const spec = node.expression.expression.text;
        const resolved = resolveModule(spec, absPath, rootDir);
        bindImportedSymbol(scope, node.name.text, spec, resolved, 'default', 'require');
      }
      return;
    }
    if (tsApi.isExportDeclaration(node)) {
      processExportDeclaration(node);
      return;
    }
    if (tsApi.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        walkVariableDeclaration(decl, scope);
      }
      return;
    }
    if (tsApi.isCallExpression(node)) {
      // R1: HTTP directo a superficies Supabase
      checkHttpCall(node, scope);
      // import('M').then(cb)
      if (tsApi.isPropertyAccessExpression(node.expression)
          && node.expression.name.text === 'then') {
        if (processThenOnDynamicImport(node, scope)) return;
      }
      // import() suelto (side-effect)
      if (node.expression.kind === tsApi.SyntaxKind.ImportKeyword
          && node.arguments.length === 1 && tsApi.isStringLiteral(node.arguments[0])) {
        const { spec, resolved } = resolvedImportCall(node);
        recordModuleLevelAcquisition(spec, resolved, 'import-dynamic');
        return;
      }
      // require('M') suelto
      if (tsApi.isIdentifier(node.expression) && node.expression.text === 'require'
          && node.arguments.length === 1 && tsApi.isStringLiteral(node.arguments[0])) {
        const { spec, resolved } = resolvedImportCall(node);
        recordModuleLevelAcquisition(spec, resolved, 'require');
        return;
      }
      // llamada a factoría por identificador
      if (tsApi.isIdentifier(node.expression)) {
        const origin = factoryCallOrigin(node, scope);
        if (origin) {
          addPoint('factory-call', origin.startsWith('factory:') ? origin.slice('factory:'.length) : origin);
        } else {
          // R1: llamada de un método extraído — from('products'), execute('rpc'), from?.('x')
          const b = scope.resolve(node.expression.text);
          if (b && b.kind === 'client-method') {
            recordCallOnClientMethod(b, node.arguments, null);
          }
        }
      }
      // llamada miembro (acceso por propiedad O por corchetes — R1)
      if (tsApi.isPropertyAccessExpression(node.expression) || tsApi.isElementAccessExpression(node.expression)) {
        recordMemberCall(node, scope);
      }
      // R1: llamada inline de un método vinculado — (supabase.from.bind(supabase))('x')
      {
        const castCallee = unwrapCast(node.expression);
        if (tsApi.isCallExpression(castCallee)) {
          const surf = resolveClientSurface(castCallee.expression, scope);
          if (surf && (surf.kind === 'client' || surf.kind === 'client-method')
              && surf.methodPath && surf.methodPath.endsWith('.bind') && !surf.dynamic) {
            const mp = surf.methodPath.slice(0, -'.bind'.length);
            if (mp) addPoint('call', surf.origin, mp, resourceFor(mp, node.arguments));
          }
        }
      }
      node.forEachChild((c) => walkNode(c, scope));
      return;
    }
    // scopes de función
    if (tsApi.isArrowFunction(node) || tsApi.isFunctionExpression(node) || tsApi.isFunctionDeclaration(node)
        || tsApi.isMethodDeclaration(node) || tsApi.isConstructorDeclaration(node)) {
      // R1: una función local cuyo cuerpo NO toca clientes es proveniencia visible
      // → se declara 'local-value' para no marcar en falso sus usos (makeApi().from).
      // Si el cuerpo SÍ toca clientes, NO se declara y el uso queda fail-closed.
      if (tsApi.isFunctionDeclaration(node) && node.name) {
        if (!containsClientReference(node.body, scope, 0)) scope.declare(node.name.text, { kind: 'local-value' });
      }
      const fnScope = new Scope(scope);
      for (const param of node.parameters || []) {
        if (tsApi.isIdentifier(param.name)) fnScope.declare(param.name.text, { kind: 'param' });
        else if (tsApi.isObjectBindingPattern(param.name) || tsApi.isArrayBindingPattern(param.name)) {
          for (const el of param.name.elements) {
            if (tsApi.isBindingElement(el) && tsApi.isIdentifier(el.name)) fnScope.declare(el.name.text, { kind: 'param' });
          }
        }
      }
      walkNode(node.body, fnScope);
      return;
    }
    if (tsApi.isBlock(node) || tsApi.isSourceFile(node) || tsApi.isModuleDeclaration(node)
        || tsApi.isForStatement(node) || tsApi.isForOfStatement(node) || tsApi.isForInStatement(node)) {
      const childScope = node === sf ? new Scope(null) : new Scope(scope);
      node.forEachChild((c) => walkNode(c, childScope));
      return;
    }
    node.forEachChild((c) => walkNode(c, scope));
  }

  walkNode(sf, new Scope(null));

  return { file: rel, points, layer };
}

// ─────────────────────────────────────────────────────────────────────────────
// Escaneo de la población + módulos UI-alcanzables (R1)
// ─────────────────────────────────────────────────────────────────────────────

function listPopulationFiles(rootDir) {
  const files = [];
  for (const dir of POPULATION_DIRS) {
    const absDir = path.join(rootDir, dir);
    if (!fs.existsSync(absDir)) continue;
    const stack = [absDir];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(abs);
        else if (SOURCE_EXTENSIONS.includes(path.extname(entry.name))) files.push(abs);
      }
    }
  }
  return files.sort();
}

/** R1: ¿el módulo declara frontera de servidor? ('use server' / 'server-only').
 *  Esos módulos NO se tratan como código de navegador: se podan del recorrido. */
function hasServerBoundary(sf) {
  const tsApi = getTS();
  for (const stmt of sf.statements) {
    if (tsApi.isExpressionStatement(stmt) && tsApi.isStringLiteral(stmt.expression)
        && stmt.expression.text === 'use server') return true;
    if (tsApi.isImportDeclaration(stmt) && stmt.moduleSpecifier && tsApi.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      if (spec === 'server-only' || spec === 'server-only/index' || spec.endsWith('/server-only')) return true;
    }
  }
  return false;
}

/** R1: recoge todos los specifiers de módulo locales de un archivo (imports
 *  estáticos, re-exports, import() dinámico y require). */
function collectModuleSpecifiers(sf) {
  const tsApi = getTS();
  const specs = [];
  const visit = (node) => {
    if (tsApi.isImportDeclaration(node) && !node.importClause?.isTypeOnly
        && node.moduleSpecifier && tsApi.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (tsApi.isExportDeclaration(node) && !node.exportClause?.isTypeOnly
        && node.moduleSpecifier && tsApi.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (tsApi.isImportEqualsDeclaration(node) && node.expression
        && tsApi.isExternalModuleReference(node.expression)
        && node.expression.expression && tsApi.isStringLiteral(node.expression.expression)) {
      specs.push(node.expression.expression.text);
    } else if (tsApi.isCallExpression(node)) {
      if (node.expression.kind === tsApi.SyntaxKind.ImportKeyword
          && node.arguments.length === 1 && tsApi.isStringLiteral(node.arguments[0])) {
        specs.push(node.arguments[0].text);
      } else if (tsApi.isIdentifier(node.expression) && node.expression.text === 'require'
          && node.arguments.length === 1 && tsApi.isStringLiteral(node.arguments[0])) {
        specs.push(node.arguments[0].text);
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return specs;
}

/**
 * R1: BFS del grafo de dependencias locales alcanzable desde la población
 * protegida. Devuelve la lista de archivos alcanzables (ordenada, sin la
 * población). Las fronteras 'use server'/'server-only' podan el recorrido.
 */
function computeReachableModules(rootDir, populationAbs) {
  const populationSet = new Set(populationAbs.map((p) => path.resolve(p)));
  const seen = new Set(populationSet);
  const queue = [...populationAbs];
  const out = [];
  while (queue.length > 0 && out.length < MAX_REACHABLE_FILES) {
    const abs = queue.shift();
    const keySelf = path.resolve(abs);
    let sf;
    try {
      sf = parseSourceFile(abs);
    } catch (e) {
      continue; // los errores de parseo de población los surface scanFile (fail-closed)
    }
    if (!populationSet.has(keySelf) && hasServerBoundary(sf)) {
      continue; // frontera de servidor: no escanear NI atravesar (podada también al descubrirse)
    }
    if (!populationSet.has(keySelf)) out.push(abs);
    for (const spec of collectModuleSpecifiers(sf)) {
      const resolved = resolveModule(spec, abs, rootDir);
      if (resolved.kind !== 'repo-file') continue;
      const key = path.resolve(resolved.absPath);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(resolved.absPath);
    }
  }
  return out.sort();
}

/**
 * Escanea la población completa + los módulos locales UI-alcanzables. Devuelve:
 * { files: Map<relPath, Map<fingerprint, { point, count }>>,
 *   meta: Map<relPath, { layer }>, totals }
 */
function scanPopulation(rootDir) {
  const filesMap = new Map();
  const metaMap = new Map();
  const totals = {
    files: 0, points: 0, occurrences: 0, byType: {},
    population: { files: 0, points: 0, occurrences: 0 },
    uiReachable: { files: 0, points: 0, occurrences: 0 },
  };
  const processOne = (absPath, layer, suppressAcquisitions) => {
    let result;
    try {
      result = scanFile(absPath, rootDir, { layer, suppressAcquisitions });
    } catch (e) {
      // fail-closed: un archivo que no se puede analizar rompe el gate
      throw new Error(`No se pudo analizar ${toRepoRelative(rootDir, absPath)}: ${e.message}`);
    }
    if (result.points.length === 0) return;
    const grouped = new Map();
    for (const p of result.points) {
      const existing = grouped.get(p.fingerprint);
      if (existing) existing.count += 1;
      else grouped.set(p.fingerprint, { point: p, count: 1 });
    }
    filesMap.set(result.file, grouped);
    metaMap.set(result.file, { layer });
    const layerTotals = layer === 'population' ? totals.population : totals.uiReachable;
    totals.files += 1;
    layerTotals.files += 1;
    for (const { point, count } of grouped.values()) {
      totals.points += 1;
      totals.occurrences += count;
      layerTotals.points += 1;
      layerTotals.occurrences += count;
      totals.byType[point.type] = (totals.byType[point.type] || 0) + 1;
    }
  };

  const populationAbs = listPopulationFiles(rootDir);
  for (const absPath of populationAbs) processOne(absPath, 'population', false);
  const reachable = computeReachableModules(rootDir, populationAbs);
  for (const absPath of reachable) {
    let createsClient = false;
    try {
      createsClient = !!(analyzeModule(absPath, rootDir, 0) || {}).createsClient;
    } catch (e) { createsClient = false; }
    processOne(absPath, 'ui-reachable', createsClient);
  }
  return { files: filesMap, meta: metaMap, totals };
}

// ─────────────────────────────────────────────────────────────────────────────
// Allowlist: construcción, validación, comparación (multiconjunto) y gobernanza
// ─────────────────────────────────────────────────────────────────────────────

function buildAllowlistFromScan(scan, meta) {
  const files = {};
  for (const [file, grouped] of scan.files) {
    const layer = (scan.meta && scan.meta.get(file) && scan.meta.get(file).layer) || 'population';
    files[file] = {
      layer,
      reason: meta.reason,
      added_by: meta.added_by,
      points: [...grouped.values()].map(({ point, count }) => ({
        type: point.type,
        origin: point.origin,
        method: point.method || undefined,
        resource: point.resource || undefined,
        fingerprint: point.fingerprint,
        count,
      })).sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
    };
  }
  const out = {
    version: 1,
    description: 'Línea base del gate de acceso directo a Supabase desde UI y módulos UI-alcanzables (CP-ARCH-DATA-GATE-CI-001, hardening R1). ' +
      'Regla: la lista solo puede ENCOGERSE (gobernanza automática en CI contra la rama base del PR). ' +
      'Cada punto de acceso es individual (multiconjunto): una segunda llamada idéntica a una autorizada falla. ' +
      'Ampliar la línea base exige el procedimiento de bootstrap/excepción explícita, nunca una edición silenciosa.',
    baseline: {
      generated_from_head: meta.head || 'desconocido',
      generated_at: new Date().toISOString(),
      detector_version: DETECTOR_VERSION,
      totals: scan.totals,
    },
    files,
  };
  if (meta.bootstrap) out.bootstrap = meta.bootstrap;
  return out;
}

function validateAllowlist(allowlist) {
  const problems = [];
  if (!allowlist || typeof allowlist !== 'object') return ['allowlist inexistente o malformada'];
  if (allowlist.version !== 1) problems.push(`versión no soportada: ${allowlist.version} (esperada 1)`);
  if (allowlist.bootstrap !== undefined) {
    const b = allowlist.bootstrap;
    if (!b || typeof b !== 'object' || typeof b.mission !== 'string' || !b.mission.trim()
        || typeof b.reason !== 'string' || !b.reason.trim()) {
      problems.push('bootstrap presente pero sin mission/reason válidos (bootstrap exige justificación explícita)');
    }
  }
  if (!allowlist.files || typeof allowlist.files !== 'object') {
    problems.push('falta el objeto "files"');
    return problems;
  }
  for (const [file, entry] of Object.entries(allowlist.files)) {
    if (!entry || typeof entry !== 'object' || !Array.isArray(entry.points)) {
      problems.push(`${file}: entrada sin "points"`);
      continue;
    }
    if (!entry.reason || !entry.added_by) problems.push(`${file}: falta reason o added_by`);
    for (const p of entry.points) {
      if (!p.fingerprint || typeof p.count !== 'number' || p.count < 1) {
        problems.push(`${file}: punto sin fingerprint o count inválido`);
      }
      if (!p.type || !p.origin) problems.push(`${file}: punto sin type u origin`);
    }
  }
  return problems;
}

/**
 * Compara scan contra allowlist. Devuelve { issues, removable, summary }.
 *  - issues: accesos NUEVOS (scan > allowlist por huella) → CI falla
 *  - removable: entradas retirables (deuda reducida) → informativo + prune
 */
function compareScanWithAllowlist(scan, allowlist) {
  const issues = [];
  const removable = [];
  const allowFiles = (allowlist && allowlist.files) || {};

  for (const [file, grouped] of scan.files) {
    const allowedEntry = allowFiles[file];
    const allowedCounts = new Map();
    if (allowedEntry && Array.isArray(allowedEntry.points)) {
      for (const p of allowedEntry.points) {
        allowedCounts.set(p.fingerprint, (allowedCounts.get(p.fingerprint) || 0) + p.count);
      }
    }
    for (const [fingerprint, { point, count }] of grouped) {
      const allowedCount = allowedCounts.get(fingerprint) || 0;
      if (count > allowedCount) {
        issues.push({
          file,
          fingerprint,
          type: point.type,
          origin: point.origin,
          method: point.method,
          resource: point.resource,
          detected: count,
          authorized: allowedCount,
          newOnes: count - allowedCount,
        });
      } else if (allowedCount > count) {
        removable.push({ file, fingerprint, authorized: allowedCount, detected: count, surplus: allowedCount - count });
      }
    }
  }
  // entradas huérfanas (archivo sin accesos ya, o con menos huellas)
  for (const [file, entry] of Object.entries(allowFiles)) {
    if (!scan.files.has(file) || scan.files.get(file).size === 0) {
      const total = (entry.points || []).reduce((acc, p) => acc + (p.count || 0), 0);
      if (total > 0) removable.push({ file, fingerprint: '<archivo completo>', authorized: total, detected: 0, surplus: total });
      continue;
    }
    const grouped = scan.files.get(file);
    for (const p of entry.points || []) {
      if (!grouped.has(p.fingerprint)) {
        removable.push({ file, fingerprint: p.fingerprint, authorized: p.count, detected: 0, surplus: p.count });
      }
    }
  }

  const summary = {
    scannedFiles: scan.files.size,
    scannedPoints: scan.totals.points,
    byType: scan.totals.byType,
    newAccessPoints: issues.reduce((acc, i) => acc + i.newOnes, 0),
    removableEntries: removable.length,
  };
  return { issues, removable, summary };
}

/**
 * R1 — GOBERNANZA: compara la allowlist ACTUAL contra la versión BASE del PR.
 * Permitido: eliminar archivos/huellas, reducir conteos.
 * Rechazado: nuevos archivos, nuevas huellas, conteos aumentados, cambios de
 * justificación. Devuelve una lista de violaciones (vacía = OK).
 */
function governanceDiff(current, base) {
  const violations = [];
  const baseFiles = (base && base.files) || {};
  const curFiles = (current && current.files) || {};
  for (const file of Object.keys(curFiles).sort()) {
    const cur = curFiles[file];
    const b = baseFiles[file];
    if (!b) {
      violations.push({ rule: 'allowlist:nuevo-archivo', file, detail: 'archivo autorizado que NO existe en la versión base' });
      continue;
    }
    const baseFp = new Map((b.points || []).map((p) => [p.fingerprint, p.count || 0]));
    for (const p of cur.points || []) {
      const bc = baseFp.get(p.fingerprint);
      if (bc === undefined) {
        violations.push({ rule: 'allowlist:nueva-huella', file, fingerprint: p.fingerprint, detail: 'huella que no existe en la versión base' });
      } else if ((p.count || 0) > bc) {
        violations.push({ rule: 'allowlist:conteo-aumentado', file, fingerprint: p.fingerprint, base: bc, actual: p.count, detail: `count ${bc} → ${p.count}` });
      }
    }
    if (cur.reason !== b.reason) {
      violations.push({ rule: 'allowlist:justificacion-cambiada', file, detail: 'reason modificada silenciosamente' });
    }
    if (cur.added_by !== b.added_by) {
      violations.push({ rule: 'allowlist:justificacion-cambiada', file, detail: 'added_by modificada silenciosamente' });
    }
  }
  return violations;
}

/** Lee la versión de la allowlist en una ref git ('origin/main', 'HEAD~1', …). */
function readAllowlistAtRef(rootDir, ref) {
  const { execSync } = require('child_process');
  try {
    return execSync(`git show ${ref}:${ALLOWLIST_FILENAME}`, { cwd: rootDir, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    return null;
  }
}

/** Determina la ref base para la gobernanza (null = no aplica / local). */
function resolveGovernanceBaseRef(rootDir, args) {
  const { execSync } = require('child_process');
  const idx = args.indexOf('--allowlist-governance-base');
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  if (eventName === 'pull_request' && process.env.GITHUB_BASE_REF) {
    const branch = process.env.GITHUB_BASE_REF;
    const ref = `origin/${branch}`;
    try {
      execSync(`git rev-parse --verify --quiet ${ref}`, { cwd: rootDir, stdio: 'ignore' });
    } catch (e) {
      try {
        execSync(`git fetch --depth=1 origin ${branch}`, { cwd: rootDir, stdio: 'ignore' });
      } catch (e2) {
        throw new Error(`no se pudo obtener la versión base (${branch}) para la gobernanza de la allowlist (fail-closed)`);
      }
    }
    return ref;
  }
  if (eventName === 'push') return 'HEAD~1';
  return null;
}

/** Reduce la allowlist eliminando lo retirable (nunca añade). */
function pruneAllowlist(scan, allowlist) {
  const pruned = JSON.parse(JSON.stringify(allowlist));
  for (const [file, entry] of Object.entries(pruned.files || {})) {
    const grouped = scan.files.get(file);
    if (!grouped || grouped.size === 0) {
      delete pruned.files[file];
      continue;
    }
    entry.points = entry.points.filter((p) => grouped.has(p.fingerprint))
      .map((p) => {
        const detected = grouped.get(p.fingerprint).count;
        return detected < p.count ? { ...p, count: detected } : p;
      });
    if (entry.points.length === 0) delete pruned.files[file];
  }
  return pruned;
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI
// ─────────────────────────────────────────────────────────────────────────────

function currentHead(rootDir) {
  try {
    const { execSync } = require('child_process');
    return execSync('git rev-parse HEAD', { cwd: rootDir, encoding: 'utf-8' }).trim();
  } catch (e) {
    return 'desconocido (git no disponible)';
  }
}

function countPoints(allowlist) {
  let total = 0;
  for (const entry of Object.values(allowlist.files || {})) {
    for (const p of entry.points || []) total += p.count || 0;
  }
  return total;
}

function printIssues(issues) {
  console.log('');
  console.log(`❌ ${issues.length} huella(s) con puntos de acceso NUEVOS no autorizados:`);
  console.log('');
  let byFile = new Map();
  for (const i of issues) {
    if (!byFile.has(i.file)) byFile.set(i.file, []);
    byFile.get(i.file).push(i);
  }
  for (const [file, fileIssues] of byFile) {
    console.log(`  📄 ${file}`);
    for (const i of fileIssues) {
      const detail = [
        `tipo=${i.type}`,
        `origen=${i.origin}`,
        i.method ? `método=${i.method}` : null,
        i.resource ? `recurso=${i.resource}` : null,
      ].filter(Boolean).join(' · ');
      if (i.authorized === 0) {
        console.log(`     ✋ NUEVO (${detail}) — huella: ${i.fingerprint}`);
      } else {
        console.log(`     ✋ REINCIDENCIA: ${i.newOnes} ocurrencia(s) nueva(s) sobre ${i.authorized} autorizada(s) (${detail}) — huella: ${i.fingerprint}`);
      }
    }
  }
  console.log('');
  console.log('  Regla incumplida: el cerco de CI prohíbe introducir nuevos accesos directos a');
  console.log('  Supabase desde src/components, src/hooks o los módulos locales UI-alcanzables');
  console.log('  (helpers), incluso en archivos legados ya autorizados (multiconjunto: cada');
  console.log('  llamada cuenta; los métodos extraídos/brackets/helpers también se detectan).');
  console.log('');
  console.log('  Cómo proceder:');
  console.log('   1. Si el acceso es un error: migra la llamada a la capa API/ruta server-side.');
  console.log('   2. Si es imprescindible ampliar la línea base: modifica');
  console.log(`      ${ALLOWLIST_FILENAME} en esta MISMA PR y justifica la excepción en la`);
  console.log('      descripción (la lista solo puede encoger; crecer exige revisión explícita).');
}

function printRemovable(removable) {
  if (removable.length === 0) return;
  console.log('');
  console.log(`ℹ️  ${removable.length} entrada(s) de la allowlist ya retirables (deuda reducida):`);
  for (const r of removable.slice(0, 20)) {
    console.log(`   • ${r.file} — ${r.fingerprint} (autorizadas: ${r.authorized}, detectadas: ${r.detected})`);
  }
  if (removable.length > 20) console.log(`   … y ${removable.length - 20} más`);
  console.log('');
  console.log('   Para retirarlas (recomendado en cada migración):');
  console.log(`     node scripts/ci-gate-ui-supabase.js --prune --write`);
}

function printGovernanceViolations(violations) {
  console.log('');
  console.log(`❌ GOBERNANZA DE LA ALLOWLIST: ${violations.length} violación(es) — la lista solo puede ENCOGERSE:`);
  console.log('');
  for (const v of violations) {
    const extra = [
      v.fingerprint ? `huella=${v.fingerprint}` : null,
      v.base !== undefined ? `base=${v.base}` : null,
      v.actual !== undefined ? `actual=${v.actual}` : null,
      v.detail,
    ].filter(Boolean).join(' · ');
    console.log(`   ✋ [${v.rule}] ${v.file}${extra ? ` — ${extra}` : ''}`);
  }
  console.log('');
  console.log('  Regla incumplida: la allowlist no puede crecer durante las migraciones');
  console.log('  ordinarias. Permitido: eliminar archivos, eliminar huellas, reducir');
  console.log('  ocurrencias. Rechazado: nuevos archivos autorizados, nuevas huellas,');
  console.log('  incrementos de conteo y cambios silenciosos de la justificación.');
  console.log('');
  console.log('  La creación/extensión inicial de la línea base es una operación de');
  console.log('  BOOTSTRAP excepcional (exige la marca "bootstrap" en el JSON y solo es');
  console.log('  válida cuando la rama base aún no contiene el archivo). Toda excepción');
  console.log('  genuina futura requiere el procedimiento explícito de autorización.');
}

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  const args = process.argv.slice(2);
  const modeWriteBaseline = args.includes('--write-baseline');
  const modePrune = args.includes('--prune');
  const modeWrite = args.includes('--write');
  if (modeWrite && !modePrune) {
    console.error('❌ --write solo es válido junto a --prune (la allowlist solo puede encoger).');
    console.error('   Para generar la línea base: --write-baseline.');
    process.exit(2);
  }

  const allowlistPath = path.join(rootDir, ALLOWLIST_FILENAME);
  const head = currentHead(rootDir);

  console.log('🔒 UI Supabase Direct Access Gate (CP-ARCH-DATA-GATE-CI-001, hardening R1)');
  console.log(`   HEAD: ${head}`);
  console.log(`   Población protegida: ${POPULATION_DIRS.join(' + ')} + módulos UI-alcanzables`);
  console.log('');

  const scan = scanPopulation(rootDir);
  console.log(`   Línea base medida en este árbol: ${scan.totals.points} punto(s) de acceso en ${scan.totals.files} archivo(s)`);
  console.log(`     · población protegida:  ${scan.totals.population.points} punto(s) en ${scan.totals.population.files} archivo(s)`);
  console.log(`     · UI-alcanzable (R1):   ${scan.totals.uiReachable.points} punto(s) en ${scan.totals.uiReachable.files} archivo(s)`);
  for (const [type, n] of Object.entries(scan.totals.byType).sort()) {
    console.log(`     · ${type}: ${n}`);
  }

  if (modeWriteBaseline) {
    const allowlist = buildAllowlistFromScan(scan, {
      head,
      reason: 'Deuda técnica preexistente — línea base CP-ARCH-DATA-GATE-CI-001 (hardening R1: población UI-alcanzable + métodos extraídos + HTTP directo)',
      added_by: 'cp-arch-data-gate-ci-001',
      bootstrap: {
        mission: 'CP-ARCH-DATA-GATE-CI-001-R1 (creación/extensión de la línea base del gate)',
        reason: 'Bootstrap excepcional: la rama base no contiene esta allowlist. Las PR ordinarias NO pueden ampliarla (gobernanza automática); solo pueden reducirla.',
        head,
      },
    });
    fs.writeFileSync(allowlistPath, JSON.stringify(allowlist, null, 2) + '\n', 'utf-8');
    console.log('');
    console.log(`✅ Allowlist (línea base) escrita: ${ALLOWLIST_FILENAME}`);
    console.log('   Recuerda: este archivo SOLO se modifica en una PR revisada; el CI nunca');
    console.log('   la actualiza automáticamente.');
    process.exit(0);
  }

  // Modo comparación (CI) y prune
  if (!fs.existsSync(allowlistPath)) {
    console.log('');
    console.log(`❌ No existe ${ALLOWLIST_FILENAME} — el gate es fail-closed.`);
    console.log('   Genera la línea base en una PR dedicada:');
    console.log('     node scripts/ci-gate-ui-supabase.js --write-baseline');
    process.exit(1);
  }

  let allowlist;
  try {
    allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf-8'));
  } catch (e) {
    console.log(`❌ ${ALLOWLIST_FILENAME} no es JSON válido: ${e.message}`);
    process.exit(1);
  }
  const problems = validateAllowlist(allowlist);
  if (problems.length > 0) {
    console.log(`❌ ${ALLOWLIST_FILENAME} malformada (fail-closed):`);
    for (const p of problems) console.log(`   • ${p}`);
    process.exit(1);
  }

  const { issues, removable } = compareScanWithAllowlist(scan, allowlist);

  if (modePrune) {
    const pruned = pruneAllowlist(scan, allowlist);
    const before = countPoints(allowlist);
    const after = countPoints(pruned);
    console.log('');
    console.log(`✂️  Prune: ${before} → ${after} punto(s) de acceso autorizados (${before - after} retirados)`);
    if (modeWrite) {
      fs.writeFileSync(allowlistPath, JSON.stringify(pruned, null, 2) + '\n', 'utf-8');
      console.log(`✅ Allowlist reducida escrita: ${ALLOWLIST_FILENAME} (commitéala en la PR de tu migración)`);
    } else {
      console.log('   (modo dry-run; añade --write para aplicar)');
    }
    if (issues.length > 0) {
      printIssues(issues);
      process.exit(1);
    }
    process.exit(0);
  }

  // ── R1: gobernanza — la allowlist solo puede encoger contra la rama base ──
  let governanceBase = null;
  try {
    governanceBase = resolveGovernanceBaseRef(rootDir, args);
  } catch (e) {
    console.log('');
    console.log(`❌ Gobernanza de la allowlist no evaluable (fail-closed): ${e.message}`);
    process.exit(1);
  }
  let governanceViolations = [];
  if (governanceBase) {
    const baseRaw = readAllowlistAtRef(rootDir, governanceBase);
    if (baseRaw === null) {
      // La rama base NO tiene el archivo → PR de bootstrap (creación del gate).
      if (!allowlist.bootstrap || !allowlist.bootstrap.mission || !allowlist.bootstrap.reason) {
        governanceViolations.push({
          rule: 'allowlist:bootstrap-sin-marca',
          file: ALLOWLIST_FILENAME,
          detail: `la base (${governanceBase}) no contiene la allowlist y el JSON no declara la marca "bootstrap" (mission/reason) exigida para la creación inicial`,
        });
      } else {
        console.log('');
        console.log(`   ⚑ BOOTSTRAP: la base (${governanceBase}) no contiene ${ALLOWLIST_FILENAME}.`);
        console.log('     Creación/extensión excepcional declarada:');
        console.log(`       mission: ${allowlist.bootstrap.mission}`);
        console.log(`       reason:  ${allowlist.bootstrap.reason}`);
      }
    } else {
      let baseAllowlist;
      try {
        baseAllowlist = JSON.parse(baseRaw);
      } catch (e) {
        governanceViolations.push({ rule: 'allowlist:base-ilegible', file: ALLOWLIST_FILENAME, detail: `la versión base (${governanceBase}) no es JSON válido: ${e.message}` });
        baseAllowlist = null;
      }
      if (baseAllowlist) {
        const baseProblems = validateAllowlist(baseAllowlist);
        if (baseProblems.length > 0) {
          governanceViolations.push({ rule: 'allowlist:base-ilegible', file: ALLOWLIST_FILENAME, detail: `la versión base (${governanceBase}) está malformada: ${baseProblems[0]}` });
        } else {
          governanceViolations = governanceDiff(allowlist, baseAllowlist);
          if (governanceViolations.length === 0) {
            const before = countPoints(baseAllowlist);
            const after = countPoints(allowlist);
            console.log('');
            console.log(`   ⚖  Gobernanza OK contra ${governanceBase}: ${before} → ${after} punto(s) autorizados${after < before ? ' (deuda reducida ✓)' : ' (sin cambios)'}`);
          }
        }
      }
    }
  } else {
    console.log('');
    console.log('   ℹ️  Gobernanza de la allowlist: omitida (contexto local, sin PR).');
  }

  printRemovable(removable);

  if (issues.length > 0) {
    printIssues(issues);
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`❌ UI Supabase Direct Access Gate FAILED — ${issues.reduce((a, i) => a + i.newOnes, 0)} punto(s) nuevo(s)`);
    process.exit(1);
  }

  if (governanceViolations.length > 0) {
    printGovernanceViolations(governanceViolations);
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('❌ UI Supabase Direct Access Gate FAILED — gobernanza de la allowlist');
    process.exit(1);
  }

  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✅ UI Supabase Direct Access Gate PASSED — deuda ≤ línea base (sin nuevos accesos)');
  process.exit(0);
}

if (require.main === module) {
  main();
} else {
  // API para tests del detector
  module.exports = {
    DETECTOR_VERSION,
    POPULATION_DIRS,
    ALLOWLIST_FILENAME,
    HTTP_SUPABASE_MARKERS,
    scanFile,
    scanPopulation,
    listPopulationFiles,
    computeReachableModules,
    hasServerBoundary,
    collectModuleSpecifiers,
    compareScanWithAllowlist,
    buildAllowlistFromScan,
    pruneAllowlist,
    validateAllowlist,
    governanceDiff,
    resolveModule,
    analyzeModule,
    classifyImportedSymbol,
    toRepoRelative,
    // Limpieza de caché entre escenarios de test (no usar en CI)
    __resetCaches: () => moduleAnalysisCache.clear(),
  };
}
