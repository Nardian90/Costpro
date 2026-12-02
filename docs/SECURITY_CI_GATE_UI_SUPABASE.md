# Security CI Gate — Acceso directo a Supabase desde UI

**Misión:** CP-ARCH-DATA-GATE-CI-001 · **Hardening R1** (vías de elusión cerradas antes de fusión) · **Referencia:** informe CP-ARCH-DATA-GATE-000
**Fecha:** 2026-12-02 · **Detector:** v1.1.0
**Estado:** Implementado (cerco activo en `security-gate.yml`, job `ui-supabase-direct-access`)

---

## 1. Objetivo

Impedir introducir **nueva** deuda de acceso directo a Supabase desde la capa de UI
(población protegida: `src/components/**` y `src/hooks/**`) sin romper la deuda
existente y sin exigir una migración masiva.

Regla progresiva:

- El código legado puede seguir funcionando (línea base versionada).
- Ninguna llamada nueva pasa el gate, **ni siquiera dentro de un archivo ya autorizado**.
- Cada migración futura puede **reducir** la allowlist (comando `--prune`).
- La allowlist no puede crecer en silencio: **gobernanza automática en CI** — se compara
  contra la versión de la rama base del PR y se rechazan nuevos archivos, nuevas huellas,
  incrementos de conteo y cambios silenciosos de justificación (R1).
- La creación/extensión inicial de la línea base es una operación de **bootstrap**
  excepcional que exige la marca `bootstrap` (mission/reason) en el JSON y solo es
  válida cuando la rama base aún no contiene el archivo (R1).
- El análisis cubre también los **módulos locales UI-alcanzables** (helpers de
  `src/lib`, `src/services`, … que terminan ejecutándose desde la presentación):
  mover el `.from()` fuera del componente NO elude el gate (R1).

---

## 2. Línea base medida (HEAD verificado)

Medida con el propio detector sobre el HEAD real de trabajo (no se asumen cifras de
informes previos). Comando reproducible: `node scripts/ci-gate-ui-supabase.js --write-baseline`.

| Métrica | Población protegida | UI-alcanzable (R1) | Total R1 |
| --- | --- | --- | --- |
| Archivos | **118** | **25** | **143** |
| Huellas únicas (puntos de acceso) | **345** | **93** | **438** |
| Ocurrencias totales (multiconjunto) | **447** | **166** | **613** |

Unidades (misma medida para todos los totales):
- **Huella única** = par (archivo, punto de acceso normalizado sin nº de línea).
- **Ocurrencia** = cada aparición real de esa huella (multiconjunto; una huella con
  `count: 3` son 3 llamadas idénticas).
- **Archivo** = archivo con al menos un punto. Un archivo puede tener N huellas y
  M ≥ N ocurrencias.

Desglose de **huellas** por tipo (total 438): `call` 275 · `import-static` 133 ·
`import-dynamic` 12 · `factory-call` 2 · `call-unclassified` 16.
Desglose de **ocurrencias** por tipo (total 613): `call` 417 · `import-static` 133 ·
`import-dynamic` 14 · `factory-call` 18 · `call-unclassified` 31.

Comprobación aritmética: 275+133+12+2+16 = 438 huellas; 417+133+14+18+31 = 613
ocurrencias; 345+93 = 438 y 447+166 = 613.

**Reconciliación de cifras anteriores (corregido en R1):** la descripción de la PR
original mezclaba unidades — citaba "call 323 (from 198 · rpc 79 · auth 31 · storage 9 ·
channel 6)" como desglose de ocurrencias, lo que NO cierra contra 345 huellas ni contra
447 ocurrencias. El desglose correcto de la población (medido y verificable) es el de
la tabla: `call` 223 huellas / 323 ocurrencias (de ahí el 323: ocurrencias de llamadas,
no huellas totales), `import-static` 109/109, `import-dynamic` 12/12, `factory-call` 1/1.
Los import-static y factory-call no tienen multiplicador (1 ocurrencia por huella en
esta base), por eso huellas 345 = 223+109+12+1 y ocurrencias 447 = 323+109+12+1 +
2 ocurrencias extra de `import-dynamic` (12 huellas → 14 ocurrencias). No se modificó
ninguna línea base sin nueva medición reproducible.

Los 9 archivos "solo import" son los candidatos más baratos para las primeras
reducciones de deuda (retirar el import retira la entrada completa).

---

## 3. Cómo funciona

- **AST, no texto.** El detector (`scripts/ci-gate-ui-supabase.js`, CommonJS, sin
  dependencias nuevas) usa la API del compilador TypeScript (devDependency
  existente, v5). Comentarios, cadenas y JSX nunca se interpretan como llamadas.
- **Población fija + módulos UI-alcanzables (R1):** escanea `src/components/**` y
  `src/hooks/**` y, además, TODO módulo local alcanzable desde ellos por el grafo
  de dependencias (imports estáticos, re-exports, `import()`, `require()`). Las
  fronteras reales de servidor (`import 'server-only'`, directiva `'use server'`)
  podan el recorrido: esos módulos NO se tratan como código de navegador. Los
  módulos que DEFINEN clientes (llaman a `createClient`) solo se vigilan por
  llamadas/consultas/HTTP — su creación de clientes es la tubería legítima. No se
  escanea el repositorio entero: el BFS es dirigido desde la población.
- **Clasificación estructural de clientes.** Los módulos exportadores de clientes
  se descubren por lo que **hacen** (inicializan `createClient`, devuelven
  clientes, reexportan cadenas), no por su nombre:
  - `src/lib/supabaseClient.ts` → instancia `supabase` + factorías.
  - `src/lib/supabase-admin.ts` → factorías privilegiadas (service_role).
  - `src/lib/supabase-session.ts` → `getSupabaseForSession`.
  - `getSupabaseUrl` (devuelve un string) y `supabase-fetch-all` (paginación de
    builders) **no** son clientes y no generan puntos.
  - Un módulo NUEVO que exporte un cliente se detecta automáticamente.
- **Proveniencia con scopes, por archivo:** imports estáticos (con alias),
  `import()` dinámicos (con destructuring y alias), `require()`,
  `import('M').then(({ x }) => …)`, resultados de factorías (incluido
  `createClient` inline), alias locales y miembros de namespaces.
- **Puntos de acceso individuales.** Cada punto genera una huella normalizada
  **sin número de línea** (mover código no invalida la línea base):

  | Tipo | Huella (formato) |
  | --- | --- |
  | `import-static` | `import-static:<módulo>#<símbolo>:as:<nombre local>` |
  | `import-dynamic` | `import-dynamic:<módulo>#<símbolo>:as:<nombre local>` |
  | `require` | `require:<módulo>#<símbolo>:as:<nombre local>` |
  | `reexport` | `reexport:<módulo>#<símbolo>:as:<alias exportado>` |
  | `factory-call` | `factory-call:<módulo>#<factoría>` |
  | `call` | `call:<método>:<origen del cliente>:<recurso>` (p. ej. `call:from:src/lib/supabaseClient.ts#supabase:products`, `call:storage.from:…:<bucket>`, `call:auth.getUser:…:<sin-recurso>`) |
  | `call-unclassified` | `.from()`/`.rpc()` cuya procedencia no puede clasificarse — se registra igual (fail-closed) |
  | `method-extract` (R1) | `method-extract:<método>:<origen del cliente>` — extracción que oculta el punto de llamada |
  | `method-extract-unclassified` (R1) | `method-extract-unclassified:<origen>` — extracción con método dinámico `supabase[var]` (fail-closed) |
  | `http-supabase` (R1) | `http-supabase:<callee o const>:<superficie>` — HTTP directo a `/rest/v1/`, `/rpc/`, `/auth/v1/`, `/storage/v1/`, `/functions/v1/` |

- **Multiconjunto.** La comparación es por pares (huella → ocurrencias). Si la
  allowlist autoriza 2 llamadas idénticas y el árbol tiene 3, la tercera falla.
  Si tiene 1, la entrada es retirable (deuda reducida, no infracción).
- **Solo los métodos de ENTRADA cuentan.** En una cadena
  `supabase.from('x').select().eq()` solo se registra `from` (con recurso `x`);
  los eslabones posteriores no generan huellas nuevas, de modo que refinar una
  query legada (añadir `.eq()`, cambiar `.single()`) no es una infracción.

### Reglas de comparación (modo CI, fail-closed)

1. Todo punto del árbol debe estar autorizado con cuenta suficiente → si no: **fallo**.
2. Ningún archivo nuevo puede introducir acceso directo → si lo hace: **fallo**.
3. La allowlist malformada (versión, `reason`/`added_by`, fingerprint/count)
   → **fallo** (fail-closed).
4. Entradas huérfanas o con exceso de ocurrencias → **informativo** (retirable
   con `--prune`), nunca infracción.
5. Salida accionable: archivo, huella, tipo, origen, método, recurso y
   ocurrencias detectadas vs autorizadas, con instrucciones de resolución.

---

## 4. Qué detecta (verificado con fixtures, 31/31 verdes)

1. Nueva `.from()` en componente o hook no autorizado.
2. Nueva `.rpc()` en hook no autorizado.
3. **Nueva llamada dentro de un archivo ya autorizado** (huella nueva).
4. **Segunda llamada idéntica a una autorizada** (multiconjunto, ocurrencias).
5. `import()` dinámico de cliente (con o sin alias en el destructuring).
6. `import('M').then(({ factoría }) => …)` — patrón real de `InventoryView.tsx`
   (fábrica privilegiada service_role desde un componente).
7. `require()` de cliente.
8. Reexportación de un cliente desde un módulo intermedio de la población.
9. Factoría privilegiada (`getSupabaseAdminSafe`, `getSupabaseForSession`, …)
   invocada desde componente/hook.
10. `createClient` inline desde `@supabase/supabase-js` en la población.
11. Módulo nuevo que exporta un cliente + consumidor en la población
    (auto-descubrimiento estructural).
12. `.from()`/`.rpc()` sobre expresiones no clasificables (p. ej. cliente recibido
    por parámetro) → `call-unclassified`, fail-closed.

### 4.1 Patrones R1 (hardening — verificado con fixtures, 78/78 verdes)

**Métodos extraídos** (la llamada se oculta tras un binding local) — todos bloqueados
incluso en un archivo ya autorizado:

1. Destructuring: `const { from } = supabase; from('t')` → `method-extract` + `call`.
2. Destructuring con renombrado: `const { rpc: execute } = supabase; execute('r')`.
3. Alias: `const fromTable = supabase.from; fromTable('t')`.
4. Corchetes con literal: `const execute = supabase['rpc']` / `supabase['from']('t')`
   (esta queda **clasificada** como `call:from:…`, no unclassified).
5. Corchetes dinámicos: `supabase[method]('t')` → `call-unclassified` (fail-closed;
   la procedencia del método no puede establecerse).
6. `.bind()`: `const f = supabase.from.bind(supabase); f('t')` y la forma inline
   `(supabase.from.bind(supabase))('t')`.
7. Optional chaining: `supabase?.from('t')` y `f?.('t')` sobre método extraído.
8. Extracción de subobjetos: `const { storage, auth, functions } = supabase` con
   usos posteriores (`storage.from`, `auth.getUser`, `functions.invoke`).
9. Accesos anidados: `supabase.storage.from('bucket')`, `supabase['storage'].from('b')`.
10. Exportación del método extraído: `export const from = supabase.from` (o
    `const { from } = supabase; export { from }`) + consumo desde otro archivo —
    el consumidor obtiene un binding `client-method` rastreado.

**Helpers UI-alcanzables** (mover el `.from()` a `src/lib` NO elude el gate):

11. Helper con consulta importado por hook o componente (ejemplo exacto de la misión:
    `src/lib/catalog-helper.ts` → el helper es el archivo sancionado).
12. Cadena de dos o más módulos intermedios (hook → A → B → consulta).
13. Helper que importa una factoría privilegiada (import + factory-call + call).
14. Helper que reexporta el cliente (`export { supabase } from …`).

**HTTP directo a superficies Supabase**:

15. `fetch(`${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/products`)`, `/auth/v1/`,
    `/storage/v1/`, `/functions/v1/` y `/rpc/` (con lookbehind que excluye rutas
    propias `/api/rpc/…` de Next.js).
16. Constantes de URL que construyen esas superficies (`const REST = URL + '/rest/v1/'`)
    y su propagación a `fetch`/`axios`/`XMLHttpRequest`.
17. `axios` y clientes equivalentes si se introdujeran (detección por forma de
    llamada `axios.<verbo>(…)`, sin exigir que el paquete esté instalado hoy).

**Fronteras reales** (sin falsos positivos):

18. Helper genuinamente server-only (`import 'server-only'`) o módulo `'use server'`
    con consultas → NO se escanea (código exclusivamente servidor).
19. Helper alcanzable sin relación con Supabase → 0 puntos.
20. Módulo NO importado desde la población → no se escanea (BFS dirigido).
21. Objetos locales con métodos homónimos (`{ from: (t) => … }`) sin referencia a
    clientes → 0 falsos positivos; si el objeto ENVUELVE un cliente
    (`{ db: supabase }`) → `call-unclassified` (no se acepta en silencio).

### 4.2 Gobernanza de la allowlist (R1)

En contexto de PR el gate compara la allowlist actual contra la **versión de la rama
base** (`origin/$GITHUB_BASE_REF` en `pull_request`; `HEAD~1` en `push`):

- **Permitido:** eliminar archivos autorizados, eliminar huellas, reducir ocurrencias
  (los tres casos informan «deuda reducida» y no fallan).
- **Rechazado (fail-closed):** nuevos archivos autorizados (`allowlist:nuevo-archivo`),
  nuevas huellas (`allowlist:nueva-huella`), incrementos de conteo
  (`allowlist:conteo-aumentado`) y cambios silenciosos de la justificación
  (`allowlist:justificacion-cambiada`).
- Si la base no contiene el archivo (PR que introduce/redefine el gate), se exige la
  marca `bootstrap` con `mission`/`reason` en el JSON (`allowlist:bootstrap-sin-marca`).
- La creación inicial de la línea base en la PR del gate es la operación de bootstrap
  excepcional; NO es una autorización general para las siguientes PR.
- El CI nunca actualiza el JSON automáticamente y `--prune` solo puede eliminar.

## 5. Qué NO detecta / limitaciones conocidas

- **URL 100% dinámica** (`['rest','v1'].join('/')`): sin marcador textual no hay
  detección posible; el gate lo declara como límite explícito, nunca como protección
  completa contra todos los canales de acceso.
- **Reasignaciones posteriores a la declaración** (`let c; c = factory();`): el
  binding no se rastrea, pero la llamada `.from()` resultante cae en
  `call-unclassified` (fail-closed: bloqueada como nueva si no está en línea base).
- **Cliente recibido por prop de React o por parámetro de función helper**: igual
  que el anterior, queda cubierto por `call-unclassified` en el uso.
- **Paquete externo sin "supabase" en el nombre que exportara un cliente**: se
  asumiría no-cliente; el uso `.from()`/`.rpc()` de sus símbolos sí queda
  cubierto por `call-unclassified`.
- **`export * as ns from 'M'`**: el namespace se registra como `other`; el uso
  concreto (`ns.cliente.from(...)`) sí se rastrea en el consumidor.
- **Proveniencia inter-procedimental** (helpers locales de la propia población
  que devuelven clientes): no se sigue; el uso cae en `call-unclassified`.
- **Análisis dinámico**: es un gate estático; no valida la corrección de la
  query, solo su existencia como punto de acceso.

## 6. Falsos positivos: casos verificados como NO infracción

- `Array.from(...)` y globales de colección (`Buffer`, `TypedArray`…) — 82 usos
  reales en la población, 0 marcados.
- Comentarios y cadenas que mencionan `.from()`/`.rpc()` — el AST no los ve.
- `import type { PostgrestError } from '@supabase/supabase-js'` — no es adquisición.
- `getSupabaseUrl` (contiene "supabase" pero devuelve string) — clasificación
  estructural, no por nombre.
- `fetchAllRows` de `@/lib/supabase-fetch-all` — helper de builders, no exporta
  clientes.
- Imports dinámicos NO-supabase (`offlineStorage`, `reportService`,
  `@tanstack/react-query`, `React.lazy`) — no generan puntos.
- Código server-side (`src/app/api/**`, `src/lib/**`) — fuera de la población.
- Refinar una query legada (añadir `.eq()`, `.single()` a una cadena existente) —
  no cambia el multiconjunto de huellas de entrada.
- **Reducir deuda nunca es infracción**: eliminar llamadas/imports solo produce
  entradas retirable (probado expresamente en fixtures A2/A4).

## 7. Operación

```bash
# CI (modo comparación; lo que corre security-gate.yml):
node scripts/ci-gate-ui-supabase.js

# Tests del detector (fixtures controlados, ~78 aserciones):
node scripts/ci-gate-ui-supabase.test.cjs

# Regenerar línea base (SOLO en PR dedicada y revisada; añade la marca bootstrap):
node scripts/ci-gate-ui-supabase.js --write-baseline

# Gobernanza forzada contra una ref concreta (por defecto: automática en PR):
node scripts/ci-gate-ui-supabase.js --allowlist-governance-base origin/main

# Reducir la allowlist tras una migración (la lista solo puede encoger):
node scripts/ci-gate-ui-supabase.js --prune          # dry-run informativo
node scripts/ci-gate-ui-supabase.js --prune --write   # aplica y se commitea en la PR
```

### Cómo reducir deuda en una migración (flujo recomendado)

1. Migrar las llamadas del archivo a la capa server-side (API/ruta) en tu rama.
2. `node scripts/ci-gate-ui-supabase.js --prune --write` → la allowlist encoge.
3. Commit de código + allowlist **en la misma PR** → el gate verifica que
   nada nuevo entró y que la lista solo se redujo.
4. La descripción de la PR puede citar `node scripts/ci-gate-ui-supabase.js`
   como evidencia del antes/después.

### Cómo ampliar la línea base (excepcional)

**La allowlist no puede crecer durante las migraciones ordinarias; únicamente puede
reducirse.** El CI lo impone automáticamente (gobernanza §4.2). La creación/extensión
inicial de la línea base es una operación de **bootstrap** excepcional (marca
`bootstrap` en el JSON, válida solo si la rama base no contiene el archivo). Una
excepción genuina futura exige el procedimiento explícito de autorización y revisión
PR por PR; no existe vía normal de ampliación. El CI nunca actualiza el JSON y
`--prune` solo puede eliminar autorizaciones, nunca añadirlas.

## 8. Integración en CI

- Workflow: `.github/workflows/security-gate.yml`, job nuevo
  `ui-supabase-direct-access` (checkout → node 22 → bun 1.3.14 →
  `bun install --frozen-lockfile` → tests del detector → gate). Los jobs
  existentes (`ts-security-checks`, `allowlist-review`) quedan intactos.
- Triggers (`pull_request`/`push`, R1): los filtros `paths` incluyen ahora el
  **propio workflow**, `package.json`, `bun.lock`, `tsconfig*.json` además de los
  existentes (`src/components/**`, `src/hooks/**`, `ci-gate-allowlist*.json`,
  `scripts/ci-gate-*.js`, `scripts/ci-gate-*.cjs`, `src/app/api/**`,
  `supabase/migrations/**`). Regla: si se modifica el detector, sus pruebas, la
  allowlist, el workflow o la configuración que condiciona su análisis, el control
  vuelve a ejecutarse. No se eliminó ningún filtro existente.
- El job usa `fetch-depth: 0` para que la gobernanza pueda leer la versión base
  de la allowlist.
- Los tests del detector viven en `scripts/ci-gate-ui-supabase.test.cjs`
  (autocontenidos, fixtures en tmpdir: no contaminan `tsc`, `eslint` ni
  vitest) y corren en el mismo job ANTES del gate.

## 9. Relación con el roadmap arquitectónico

Este cerco es el **paso previo** al piloto de Recepciones
(`CP-ARCH-DATA-GATE-001 — Kit mínimo y piloto de Recepciones`): garantiza que
mientras se construye la puerta de datos, la deuda UI no siga creciendo y que
cada migración (empezando por `useReceptions`, `useReceptionState` y
`ReceptionDetailsModal`) reduzca la allowlist de forma medible.
