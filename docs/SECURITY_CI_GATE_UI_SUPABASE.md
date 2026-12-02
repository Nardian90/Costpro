# Security CI Gate — Acceso directo a Supabase desde UI

**Misión:** CP-ARCH-DATA-GATE-CI-001 · **Referencia:** informe CP-ARCH-DATA-GATE-000
**Fecha:** 2026-12-02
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
- La allowlist no puede crecer en silencio: crecer exige modificarla en una PR con
  revisión explícita.

---

## 2. Línea base medida (HEAD verificado)

Medida con el propio detector sobre el HEAD real de trabajo (no se asumen cifras de
informes previos):

| Métrica | Valor en `4972eb74` |
| --- | --- |
| Archivos con puntos de acceso | **118** |
| — con llamadas efectivas (`call`) | 109 |
| — con `factory-call` | 1 (`InventoryView.tsx` → `getSupabaseAdminSafe`) |
| — SOLO import sin uso | 9 |
| Huellas (pares archivo+punto) | **345** |
| Ocurrencias totales (multiconjunto) | **447** |

Desglose por tipo: `call` 223 · `import-static` 109 · `import-dynamic` 12 · `factory-call` 1.
Desglose de llamadas por método: `from` 198 · `rpc` 79 · `auth.*` 29 · `storage.from` 9 ·
`channel`/`removeChannel` 6.

**Reconciliación con el pre-flight:** el informe CP-ARCH-DATA-GATE-000 citaba
"141 archivos con llamadas efectivas" y "188 `.from()` + 23 `.rpc()`" medidos por
texto en un commit anterior. La cifra AST reproducible en este HEAD es la de la
tabla (el método de conteo del pre-flight mezclaba coincidencias de texto como
`Array.from` y subestimaba `.rpc()`: 79 reales vs 23 reportados). Comando para
reproducir: `node scripts/ci-gate-ui-supabase.js`.

Los 9 archivos "solo import" son los candidatos más baratos para las primeras
reducciones de deuda (retirar el import retira la entrada completa).

---

## 3. Cómo funciona

- **AST, no texto.** El detector (`scripts/ci-gate-ui-supabase.js`, CommonJS, sin
  dependencias nuevas) usa la API del compilador TypeScript (devDependency
  existente, v5). Comentarios, cadenas y JSX nunca se interpretan como llamadas.
- **Población fija:** solo escanea `src/components/**` y `src/hooks/**`
  (850 archivos: 207 `.ts` + 643 `.tsx`). El código server-side (API, `src/lib`,
  servicios) queda fuera por diseño: ahí el acceso a Supabase es legítimo.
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

## 5. Qué NO detecta / limitaciones conocidas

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

# Tests del detector (fixtures controlados, ~31 aserciones):
node scripts/ci-gate-ui-supabase.test.cjs

# Regenerar línea base (SOLO en PR dedicada y revisada):
node scripts/ci-gate-ui-supabase.js --write-baseline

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

La allowlist no puede crecer en silencio. Si una excepción se considera
imprescindible: modificar `ci-gate-allowlist-ui-supabase.json` en la misma PR,
justificarla en la descripción y dejar constancia en `reason`/`added_by`.
El diff de la allowlist es la pista de auditoría.

## 8. Integración en CI

- Workflow: `.github/workflows/security-gate.yml`, job nuevo
  `ui-supabase-direct-access` (checkout → node 22 → bun 1.3.14 →
  `bun install --frozen-lockfile` → tests del detector → gate). Los jobs
  existentes (`ts-security-checks`, `allowlist-review`) quedan intactos.
- Triggers añadidos a `pull_request`/`push` (además de los existentes):
  `src/components/**`, `src/hooks/**`, `ci-gate-allowlist-ui-supabase.json`,
  `scripts/ci-gate-*.cjs`. Consecuencia: los dos jobs existentes (baratos, sin
  install) también corren en PRs de UI — cobertura extra, ningún control
  debilitado.
- Los tests del detector viven en `scripts/ci-gate-ui-supabase.test.cjs`
  (autocontenidos, fixtures en tmpdir: no contaminan `tsc`, `eslint` ni
  vitest) y corren en el mismo job ANTES del gate.

## 9. Relación con el roadmap arquitectónico

Este cerco es el **paso previo** al piloto de Recepciones
(`CP-ARCH-DATA-GATE-001 — Kit mínimo y piloto de Recepciones`): garantiza que
mientras se construye la puerta de datos, la deuda UI no siga creciendo y que
cada migración (empezando por `useReceptions`, `useReceptionState` y
`ReceptionDetailsModal`) reduzca la allowlist de forma medible.
