#!/usr/bin/env node
/**
 * CI Gate — Acceso directo a Supabase desde UI (componentes y hooks)
 * Misión: CP-ARCH-DATA-GATE-CI-001 · Referencia: informe CP-ARCH-DATA-GATE-000
 *
 * OBJETIVO
 *   Impedir INTRODUCIR nuevos accesos directos a Supabase desde la población
 *   protegida (`src/components/**` y `src/hooks/**`) sin romper la deuda técnica
 *   ya existente (línea base en `ci-gate-allowlist-ui-supabase.json`).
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
 *     - reexport        : reexportación de un cliente/factoría desde la población
 *     - factory-call    : invocación de una factoría de clientes
 *                         (getSupabaseAdminSafe, createClient, …)
 *     - call            : llamada sobre un cliente rastreado
 *                         (from, rpc, storage.from, auth.getUser, channel, …)
 *     - call-unclassified: .from()/.rpc() sobre una expresión cuya procedencia
 *                         no puede clasificarse de forma segura (fail-closed)
 *
 *   Procedencia de clientes (por archivo, con scopes):
 *     - imports estáticos/dinámicos/require (incluidos alias y destructuring)
 *     - .then(({ simbolo }) => …) sobre import()
 *     - resultado de factorías (incluido createClient inline)
 *     - alias locales (const sb = supabase)
 *   Los módulos exportadores de clientes se clasifican ESTRUCTURALMENTE
 *   (qué devuelven / qué inicializan), no por nombre: `getSupabaseUrl` (string)
 *   NO es cliente; un módulo nuevo que exporte un cliente SÍ se detecta.
 *
 *   Falsos positivos evitados: Array.from y otros globales conocidos, imports
 *   de tipo (`import type`), comentarios y cadenas (el AST no los interpreta),
 *   código server-side fuera de la población, módulos resueltos cuyos símbolos
 *   no son clientes (p.ej. fetchAllRows de supabase-fetch-all).
 *
 * MODO DE EMPLEO
 *   node scripts/ci-gate-ui-supabase.js                 → comparar contra la
 *        allowlist (modo CI): falla si hay puntos NUEVOS o la allowlist está
 *        mal formada (fail-closed). Exit 0 = deuda ≤ línea base.
 *   node scripts/ci-gate-ui-supabase.js --write-baseline → regenerar la
 *        allowlist a partir del scan actual (SOLO en una PR con revisión
 *        explícita; nunca automático en CI).
 *   node scripts/ci-gate-ui-supabase.js --prune [--write] → listar (o
 *        retirar) entradas huérfanas de la allowlist: la lista SOLO puede
 *        encoger. Las migraciones futuras reducen deuda con este comando.
 *
 * LIMITACIONES (ver docs/ci/ui-supabase-direct-access-gate.md)
 *   - Un paquete externo no resoluble que exportara un cliente Supabase y NO
 *     tuviera "supabase" en el nombre del módulo se asumiría no-cliente; las
 *     llamadas .from()/.rpc() sobre sus símbolos SÍ quedan cubiertas por el
 *     tipo call-unclassified (fail-closed).
 *   - Clients obtenidos por parámetros de función o por retornos de funciones
 *     locales ajenas a factorías conocidas se marcan call-unclassified.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────────────────────
// Configuración
// ─────────────────────────────────────────────────────────────────────────────

const DETECTOR_VERSION = '1.0.0';
const ALLOWLIST_FILENAME = 'ci-gate-allowlist-ui-supabase.json';
const POPULATION_DIRS = ['src/components', 'src/hooks'];
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const SUPABASE_JS_PACKAGE = '@supabase/supabase-js';
const SUPABASE_NAME_RE = /supabase/i;
const MAX_REEXPORT_DEPTH = 5;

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
 *   { kind: 'instance' | 'factory' | 'other', origin: '<repo-rel>#<símbolo>' }
 * or { kind: 'unknown-client', origin: 'UNRESOLVED:<spec>#<símbolo>' }
 */
const moduleAnalysisCache = new Map(); // absPath → { exports: Map<name, classification>, default }

function analyzeModule(absPath, rootDir, depth) {
  const cacheKey = absPath;
  if (moduleAnalysisCache.has(cacheKey)) return moduleAnalysisCache.get(cacheKey);
  const result = { exports: new Map(), default: null };
  if (depth > MAX_REEXPORT_DEPTH) return result;
  moduleAnalysisCache.set(cacheKey, result); // guard contra ciclos antes de recursión

  let sf;
  try {
    sf = parseSourceFile(absPath);
  } catch (e) {
    return result;
  }
  const repoRel = toRepoRelative(rootDir, absPath);

  // Tabla local de bindings de módulo: nombre → { kind: instance|factory, origin }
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

  /** ¿Contiene una llamada a createClient (incl. vía import dinámico interno)? */
  function deepContainsClientFactoryCall(node) {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (ts.isCallExpression(n)) {
        if (ts.isIdentifier(n.expression) && (createClientNames.has(n.expression.text) || dynamicCreateClientNames.has(n.expression.text))) {
          found = true; return;
        }
        const b = ts.isIdentifier(n.expression) ? localBindings.get(n.expression.text) : null;
        if (b && b.kind === 'factory') { found = true; return; }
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
          if (cls && (cls.kind === 'instance' || cls.kind === 'factory')) {
            localBindings.set(localName, { kind: cls.kind, origin: cls.origin });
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
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        const cls = classifyExpression(decl.initializer);
        if (cls) localBindings.set(name, { kind: cls.kind, origin: cls.origin || originOf(name) });
        if (isExport) {
          result.exports.set(name, cls
            ? { kind: cls.kind, origin: originOf(name) }
            : { kind: 'other', origin: originOf(name) });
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
              ? { kind: b.kind, origin: b.origin }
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
 * final (siguiendo reexports) o null si no es cliente/factoría.
 */
function classifyImportedSymbol(specifier, resolved, exportedName, rootDir) {
  if (resolved.kind === 'repo-file') {
    const analysis = analyzeModule(resolved.absPath, rootDir, 0);
    let cls = exportedName === 'default' ? analysis.default : analysis.exports.get(exportedName);
    if (cls && cls.kind === 'reexport') cls = resolveReexport(cls, rootDir, 1);
    if (cls && (cls.kind === 'instance' || cls.kind === 'factory' || cls.kind === 'unknown-client')) return cls;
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
// Escáner de archivos de la población
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Escanea un archivo de la población y devuelve sus puntos de acceso:
 *   { file, points: [ { type, origin, method, resource, fingerprint } ] }
 */
function scanFile(absPath, rootDir) {
  const tsApi = getTS();
  const sf = parseSourceFile(absPath);
  const rel = toRepoRelative(rootDir, absPath);
  const points = [];

  const addPoint = (type, origin, method, resource) => {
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
      default:
        return null;
    }
  }

  /** Registra adquisición de símbolo cliente/factoría y declara binding. */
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
      // createClient inline (identificador no declarado localmente)
      if (unwrapped.expression.text === 'createClient' && !scope.resolve('createClient')) {
        addPoint('factory-call', `${SUPABASE_JS_PACKAGE}#createClient`);
        return { kind: 'client', origin: `factory:${SUPABASE_JS_PACKAGE}#createClient` };
      }
    }
    // alias de cliente: const sb = supabase / (supabase)
    if (unwrapped && tsApi.isIdentifier(unwrapped)) {
      const b = scope.resolve(unwrapped.text);
      if (b && b.kind === 'client') return { kind: 'client', origin: b.origin };
    }
    // miembro de namespace: const c = m.supabase
    if (unwrapped && tsApi.isPropertyAccessExpression(unwrapped) && tsApi.isIdentifier(unwrapped.expression)) {
      const b = scope.resolve(unwrapped.expression.text);
      if (b && b.kind === 'namespace-import') {
        const cls = classifyImportedSymbol(b.spec, b.resolved, unwrapped.name.text, rootDir);
        if (cls && cls.kind === 'instance') return { kind: 'client', origin: cls.origin };
      }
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
        || (c.kind === 'reexport' && reexportChainIsClient(c, rootDir)));
    if (hasClientSurface) {
      addPoint(accessType, `${toRepoRelative(rootDir, resolved.absPath)}#*`, '*');
    }
  }

  function reexportChainIsClient(cls, rootDir) {
    const resolved = resolveReexport(cls, rootDir, 1);
    return resolved && (resolved.kind === 'instance' || resolved.kind === 'factory' || resolved.kind === 'unknown-client');
  }

  /** Ruta de propiedades + raíz de una cadena de acceso. */
  function memberChain(expr) {
    const segments = [];
    let current = expr;
    while (tsApi.isPropertyAccessExpression(current)) {
      segments.unshift(current.name.text);
      current = current.expression;
    }
    return { segments, root: current };
  }

  /** Registra una llamada miembro (call / factory-call / call-unclassified). */
  function recordMemberCall(callExpr, scope) {
    const { segments, root } = memberChain(callExpr.expression);
    if (segments.length === 0) return;
    const methodPath = segments.join('.');
    const terminal = segments[segments.length - 1];

    const resourceArg = callExpr.arguments.length > 0 && tsApi.isStringLiteral(callExpr.arguments[0])
      ? callExpr.arguments[0].text : '<dinámico>';

    // raíz identificador
    if (tsApi.isIdentifier(root)) {
      const b = scope.resolve(root.text);
      if (b && b.kind === 'client') {
        addPoint('call', b.origin, methodPath, terminal === 'from' || terminal === 'rpc' || methodPath === 'storage.from' ? resourceArg : null);
        return;
      }
      if (b && b.kind === 'namespace-import') {
        // m.supabase.from(...) / m.getSupabaseAdminSafe()
        const member = segments[0];
        const cls = classifyImportedSymbol(b.spec, b.resolved, member, rootDir);
        if (cls && cls.kind === 'instance') {
          const restPath = segments.slice(1).join('.');
          if (restPath) addPoint('call', cls.origin, restPath, terminal === 'from' || terminal === 'rpc' || restPath === 'storage.from' ? resourceArg : null);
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
        addPoint('call', factoryOrigin, methodPath, terminal === 'from' || terminal === 'rpc' || methodPath === 'storage.from' ? resourceArg : null);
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
      if (cls) {
        if (cls.kind === 'client') scope.declare(name, { kind: 'client', origin: cls.origin });
        else if (cls.kind === 'namespace-import') scope.declare(name, cls);
        // el root consumido: si es una llamada (factoría), caminar SOLO sus argumentos
        if (unwrapped && tsApi.isCallExpression(unwrapped)) {
          for (const arg of unwrapped.arguments) walkNode(arg, scope);
        }
        return;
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
      if (cls && (cls.kind === 'instance' || cls.kind === 'factory' || cls.kind === 'unknown-client')) {
        addPoint('reexport', cls.origin, exportedName);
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
        }
      }
      // llamada miembro
      if (tsApi.isPropertyAccessExpression(node.expression)) {
        recordMemberCall(node, scope);
      }
      node.forEachChild((c) => walkNode(c, scope));
      return;
    }
    // scopes de función
    if (tsApi.isArrowFunction(node) || tsApi.isFunctionExpression(node) || tsApi.isFunctionDeclaration(node)
        || tsApi.isMethodDeclaration(node) || tsApi.isConstructorDeclaration(node)) {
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
  return { file: rel, points };
}

// ─────────────────────────────────────────────────────────────────────────────
// Escaneo de la población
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

/**
 * Escanea la población completa. Devuelve:
 * { files: Map<relPath, Map<fingerprint, { point, count }>>, totals }
 */
function scanPopulation(rootDir) {
  const filesMap = new Map();
  const totals = { files: 0, points: 0, occurrences: 0, byType: {} };
  for (const absPath of listPopulationFiles(rootDir)) {
    let result;
    try {
      result = scanFile(absPath, rootDir);
    } catch (e) {
      // fail-closed: un archivo que no se puede analizar rompe el gate
      throw new Error(`No se pudo analizar ${toRepoRelative(rootDir, absPath)}: ${e.message}`);
    }
    if (result.points.length === 0) continue;
    const grouped = new Map();
    for (const p of result.points) {
      const existing = grouped.get(p.fingerprint);
      if (existing) existing.count += 1;
      else grouped.set(p.fingerprint, { point: p, count: 1 });
    }
    filesMap.set(result.file, grouped);
    totals.files += 1;
    for (const { point, count } of grouped.values()) {
      totals.points += 1;
      totals.occurrences += count;
      totals.byType[point.type] = (totals.byType[point.type] || 0) + 1;
    }
  }
  return { files: filesMap, totals };
}

// ─────────────────────────────────────────────────────────────────────────────
// Allowlist: construcción, validación y comparación (multiconjunto)
// ─────────────────────────────────────────────────────────────────────────────

function groupScanForAllowlist(scan) {
  const out = {};
  for (const [file, grouped] of scan.files) {
    out[file] = grouped;
  }
  return out;
}
// (se conserva como utilidad de inspección; el CLI no la usa)

function buildAllowlistFromScan(scan, meta) {
  const files = {};
  for (const [file, grouped] of scan.files) {
    files[file] = {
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
  return {
    version: 1,
    description: 'Línea base del gate de acceso directo a Supabase desde UI (CP-ARCH-DATA-GATE-CI-001). ' +
      'Regla: la lista solo puede ENCOGERSE. Cada punto de acceso es individual (multiconjunto): ' +
      'una segunda llamada idéntica a una autorizada falla. Para ampliar la línea base se exige ' +
      'una PR con revisión explícita que modifique este archivo.',
    baseline: {
      generated_from_head: meta.head || 'desconocido',
      generated_at: new Date().toISOString(),
      detector_version: DETECTOR_VERSION,
      totals: scan.totals,
    },
    files,
  };
}

function validateAllowlist(allowlist) {
  const problems = [];
  if (!allowlist || typeof allowlist !== 'object') return ['allowlist inexistente o malformada'];
  if (allowlist.version !== 1) problems.push(`versión no soportada: ${allowlist.version} (esperada 1)`);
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
  console.log('  Supabase desde src/components y src/hooks, incluso en archivos legados ya');
  console.log('  autorizados (multiconjunto: cada llamada cuenta).');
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

function main() {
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

  console.log('🔒 UI Supabase Direct Access Gate (CP-ARCH-DATA-GATE-CI-001)');
  console.log(`   HEAD: ${head}`);
  console.log(`   Población protegida: ${POPULATION_DIRS.join(' + ')}`);
  console.log('');

  const scan = scanPopulation(rootDir);
  console.log(`   Línea base medida en este árbol: ${scan.totals.points} punto(s) de acceso en ${scan.totals.files} archivo(s)`);
  for (const [type, n] of Object.entries(scan.totals.byType).sort()) {
    console.log(`     · ${type}: ${n}`);
  }

  if (modeWriteBaseline) {
    const allowlist = buildAllowlistFromScan(scan, {
      head,
      reason: 'Deuda técnica preexistente — línea base CP-ARCH-DATA-GATE-CI-001',
      added_by: 'cp-arch-data-gate-ci-001',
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

  printRemovable(removable);

  if (issues.length > 0) {
    printIssues(issues);
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`❌ UI Supabase Direct Access Gate FAILED — ${issues.reduce((a, i) => a + i.newOnes, 0)} punto(s) nuevo(s)`);
    process.exit(1);
  }

  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✅ UI Supabase Direct Access Gate PASSED — deuda ≤ línea base (sin nuevos accesos)');
  process.exit(0);
}

function countPoints(allowlist) {
  let total = 0;
  for (const entry of Object.values(allowlist.files || {})) {
    for (const p of entry.points || []) total += p.count || 0;
  }
  return total;
}

if (require.main === module) {
  main();
} else {
  // API para tests del detector
  module.exports = {
    DETECTOR_VERSION,
    POPULATION_DIRS,
    ALLOWLIST_FILENAME,
    scanFile,
    scanPopulation,
    listPopulationFiles,
    compareScanWithAllowlist,
    buildAllowlistFromScan,
    pruneAllowlist,
    validateAllowlist,
    resolveModule,
    analyzeModule,
    classifyImportedSymbol,
    toRepoRelative,
    // Limpieza de caché entre escenarios de test (no usar en CI)
    __resetCaches: () => moduleAnalysisCache.clear(),
  };
}
