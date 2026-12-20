# Worklog — 21/12/2026 — ADNEGOCIO: PURCHASE ORDER SUGGESTION RESOLVER EDGE CASE HARDENING 001

**Misión:** corregir el defecto P2 pendiente en PR #1892 (revisión de Codex,
[`discussion_r4989188586`](https://github.com/Nardian90/Costpro/pull/1892#discussion_r4989188586)
— «Continue resolving after a rejected SKU search») y endurecer la resolución de
productos sugeridos contra falsos negativos por búsquedas rechazadas o paginación
incompleta. Corrección ACOTADA sobre el resolutor existente (`suggested-product-
resolution.ts`): NO se reconstruye el selector ni las órdenes de compra; la
funcionalidad principal de #1892 ya está integrada.

**Resultado:** PR enfocado #1896 con (1) búsquedas dirigidas SKU/nombre INDEPENDIENTES,
(2) términos de búsqueda siempre dentro del contrato de la puerta (prefijo ≤ 100
para descriptivos largos), (3) semántica honesta del límite de paginación de
respaldo (`incomplete=true` al agotar el recorrido con pendientes), (4) 19 tests
unitarios deterministas nuevos + caso UI + E2E real con SKU de 133 caracteres.
**MERGE: BLOCKED** por el OOM sistémico R-37 del TypeCheck de CI (7/7 corridas del
día repo-wide, incluidas ramas docs-only; corrección en el PR abierto #1895 —
secuencia recomendada documentada al final de §4). Todo lo demás: verificado y
verde.

**Principio rector:** reproducir el defecto ANTES de tocar código (8 FAIL
deterministas documentados contra el HEAD real) y demostrar la corrección con la
PUERTA REAL en la BD aislada — sin debilitar seguridad, autorización ni contratos.

---

## 1. Preflight (verificado, no asumido)

- `origin/main` real tras fetch: **`783c0aaf090d82e257f145f28e0a4620f9476932`** —
  IGUAL al último SHA conocido de la misión (merge de PR #1893, cierre F10). El PR
  #1892 está mergeado con merge commit `90d446b9e3544bae3fe12c21bf0ae84498ca3fe5`.
- PRs abiertos: **#1895** (R-37/OPS-003, memoria TypeCheck de CI) y **#1894**
  (registro de riesgos docs). Ninguno tocado ni interferido; sin conflictos con
  sus ramas (`fix/risk-37-20261220`, `docs/risk-reconcile-20261220`).
- Comentario P2 r4989188586: **pendiente, sin resolver** (único review comment de
  #1892, sin respuestas — verificado por API).
- Leídos: `.github/PULL_REQUEST_TEST_POLICY.md`, plantilla de PR, worklogs de las
  misiones anteriores (19122026-po-product-linkage-001.md, 20122026-po-suggest-
  catalog-coverage-001.md — la reconciliación A3/A4 permanece INTACTA), resolutor,
  `useProducts.ts`, `PurchaseOrdersView.tsx`, `productos/contracts.ts` +
  `service.ts`, `/api/pos/products/route.ts`, suites del resolutor y sugerencias,
  spec E2E de #1892, `playwright.config.ts` (`CREATION_SPECS`).
- Inspección del HEAD real: `POS_SEARCH_MAX=100` (contracts.ts:31, aplicado por Zod
  a `searchTerm`), `POS_PAGE_MAX=500`, offset máx 100 000; esquema de producto
  admite `sku`/`name` sin tope (`z.string().min(1)`); el defecto del `try/catch`
  conjunto y el gate `!incomplete` del respaldo estaban presentes tal cual el P2.
- Checkout del propietario (`/home/z/my-project/Costpro`, rama de misión anterior,
  working tree sucio heredado): **intacto**. Worktree nuevo
  `worktrees/po-resolver-edge-20261221`, rama `fix/po-resolver-edge-20261221`
  desde `783c0aaf0`.
- Entorno: bun 1.3.14 EXACTO, `bun install --frozen-lockfile`, pm2 reinstalado
  (sandbox reciclado), Chromium de Playwright v1255 (instalado para 1.65.1),
  servidor PM2 propio del worktree (puerto 3000), `.env` EXACTO del propietario
  (§4 del prompt) + variables E2E lógicas (§6), swap oficial `.env.e2e-run` para el
  E2E y restauración al cierre.

## 2. Reproducción exacta del defecto (pre-fix, §2 de la misión)

**Cadena en el código de `783c0aaf0`:** SKU de 133 caracteres (válido por el
esquema) → `fetchPage({searchTerm: sku-completo})` → Zod de la puerta rechaza
(`max(POS_SEARCH_MAX)`) → la llamada HTTP falla → el ÚNICO `try` que envolvía ambas
búsquedas dirigidas capturaba el error → `incomplete=true` sin ejecutar la búsqueda
por nombre → el respaldo exigía `!incomplete` → NO corría → `unresolvedRefs` →
línea sin `product_id` → re-selección manual forzada de un producto VÁLIDO.

**Defecto adicional (§4 de la misión) confirmado:** al agotar `MAX_FALLBACK_PAGES=20`
con pendientes, el bucle terminaba sin `incomplete=true` — el catálogo no se agotó,
solo el recorrido — y la búsqueda truncada se presentaba como inexistencia.

**Repro determinista** (suite nueva `po-resolver-edge-hardening.test.ts`, puerta
FIEL al contrato real con rechazo de términos >100): **8 FAIL / 11 PASS** — lista
literal en `audit-evidence/purchase-order-resolver-edge-hardening-001-20261221/
diagnostico/` (prefail-fail-list.txt, prefail-resolver-edge.txt,
prefail-vitest-report.json). Los 8 FAIL cubren: SKU largo (2), nombre largo (3),
SKU rechazado → nombre no intentado (4), error SKU → respaldo bloqueado (7), error
nombre → respaldo bloqueado (8), rechazo + catálogo agotado mal clasificado (11b),
límite de páginas mal clasificado (12), término >100 enviado a la puerta (18).

## 3. Estrategia aplicada (§3 y §4 de la misión)

Todo en `src/lib/purchase-orders/suggested-product-resolution.ts` (módulo puro) +
aviso de la View. **Cero cambios server-side**: la puerta, sus contratos
anti-abuso (`POS_SEARCH_MAX=100`, `POS_PAGE_MAX=500`, offset ≤ 100 000), RPC,
migraciones, RLS, auth y permisos INTACTOS.

1. **Búsquedas independientes:** cada intento (SKU, luego nombre) con su PROPIO
   `try/catch`. Un rechazo/fallo del SKU no impide el intento por nombre; un fallo
   de cualquiera no impide la paginación de respaldo (se eliminó el gate
   `!incomplete`). Un id solo se acepta con coincidencia EXACTA de `product_id` en
   filas devueltas por la puerta de la tienda activa (aislamiento intacto); nunca
   por coincidencia de nombre/SKU.
2. **SKU y nombres largos (compatibles con el límite vigente):** nuevo
   `searchTermForGate()` — recorta al PREFIJO más largo permitido (≤100). El ILIKE
   «contains» de la RPC matchea el descriptor completo contra su propio prefijo
   (garantía de cobertura); si el prefijo satura (más de 500 coincidencias) o el
   descriptor cambió, la paginación de respaldo resuelve por identidad exacta.
   Segmentos intermedios se evaluaron y descartaron (menor longitud útil por
   consulta, más consultas, misma garantía). NO se amplió el límite global ni se
   debilitó el control anti-abuso: la puerta sigue rechazando >100 y el resolutor
   jamás envía un término que la puerta rechace (probado por tests).
3. **Límite de paginación (§4):** el respaldo corre SIEMPRE que queden pendientes,
   con parada temprana al resolver todo. Distinción explícita: página vacía o
   corta = fin REAL del catálogo → inexistencia PROBADA (`incomplete=false`);
   agotar `MAX_FALLBACK_PAGES` con pendientes → `incomplete=true` (recorrido
   TRUNCADO ≠ inexistencia). Se mantuvo el tope de 20 páginas (10 000 filas): no
   se amplió indiscriminadamente; `POS_PAGE_MAX` y offset ≤ 100 000 respetados.
   La parada temprana se conserva.
4. **Semántica de `incomplete` (§5):** solo fallo de consulta del respaldo o límite
   de recorrido con pendientes. Una referencia resuelta por cualquier estrategia
   exitosa no produce `incomplete` (su verificación concluyó por la puerta oficial).
   Fallo ≠ inexistencia; truncamiento ≠ inexistencia; catálogo recorrido completo
   sin encontrar = no encontrado probado (incluso con búsquedas rechazadas —
   caso 11b). Fail-closed: jamás un `product_id` sin verificar.
5. **UI (§5.7):** aviso actualizado a «No se pudo completar la verificación del
   catálogo (error de consulta o límite de recorrido). Reintenta o selecciona
   manualmente los productos marcados.» — distingue verificación incompleta de
   producto no encontrado; el reintento puede resolver los pendientes. Líneas no
   verificadas siguen exigiendo selección manual (fail-closed).

**Intacto (verificado por diff y suites):** endpoint OC, `create_purchase_order`,
migraciones, RLS, auth, `fetchPosProductsPage`, selector manual, sugerencias,
validación de creación, responsive #1881, vínculo #1889, cobertura #1892. El
esquema de producto (`sku`/`name` sin tope) NO se modifica.

## 4. Tests y resultados reales (PASS/FAIL/SKIP/BLOCKED literal)

- **Pre-fix (repro):** 8 FAIL / 11 PASS — §2. Evidencia versionada.
- **Post-fix, unidades del resolutor:** `po-resolver-edge-hardening` (NUEVA,
  19/19 PASS — casos 1-18 de la misión §6 incl. 11b y 18) + `po-suggest-catalog-
  resolution` (previa de #1892: 12/12 PASS; **test 10 actualizado a la semántica
  corregida** — codificaba el defecto del límite de paginación: catálogo de 12 000
  filas con pendientes tras 20 páginas → ahora exige `incomplete=true`; se
  conservaron sus aserciones de tope de páginas y no-invención de ids, y los casos
  «catálogo agotado → incomplete=false» quedan cubiertos por 11/11b de la suite
  nueva).
- **Componentes:** `po-suggest-catalog-coverage` (14/14 PASS — 13 previos intactos
  + caso 13 NUEVO: SKU de 140 chars por la UI real, puerta fiel que rechaza >100,
  vínculo exacto conservado, ningún término >100, sin falso aviso de incompleto)
  + `po-create-modal-product-linkage` + `po-create-modal-responsive` (intactos).
- **Batería completa de archivos afectados (22):** **243/243 PASS** (incluye
  catalog/stale-search, vales, dashboard, POS header, hooks de productos).
- **Tipo y lint:** `bunx tsc --noEmit` (heap 3500) → **exit 0**; ESLint sobre los
  5 archivos tocados → **0 errores**, 6 warnings V2.12.25 del View **idénticos al
  baseline de main** (verificado linting la versión de `origin/main` del mismo
  archivo — cero warnings nuevos).
- **CI (autoridad):** corrida del PR #1896 — saga completa documentada y
  ACREDITADA (política §12, nada etiquetado a ciegas):
  - **TypeCheck OOM sistémico (R-37/OPS-003):** TODAS las corridas CI del día
    fallan en el paso `bunx tsc --noEmit` con heap OOM del runner —
    **7/7 corridas del 20/12** (2884-2890), incluidas 3 de la rama de SOLO DOCS
    `docs/risk-reconcile-20261220` (cambios markdown NO pueden causar OOM de
    tipo) y la propia rama de #1895 → límite de memoria del runner cruzado a
    nivel de repo, NO por este diff. Mi rama: 3 corridas (2 commits + 1
    re-run) con la misma firma (`Ineffective mark-compacts…` / `Reached heap
    limit`, exit 134). La corrección ES el PR ABIERTO #1895
    (R-37/OPS-003, heap explícito 4096MB, +5/-1 en `ci.yml` — NO tocado ni
    interferido): en su propio run 2887 el TypeCheck con 4096MB PASÓ (el job
    falló después por un error transitorio ajeno del gate CP-BRA-001).
    Re-ejecuciones solicitadas (HTTP 201 ×2) — el OOM es determinista sin el
    fix. Evidencia local: `bunx tsc --noEmit` exit 0 (heap 3500).
  - **Test Coverage (unit-tests):** SUCCESS en CI (mi rama).
  - **Security CI Gate:** SUCCESS.
  - **E2E Aislado (CostproE2E, core 279 tests):** attempt 1 FAIL (20
    `invalid_credentials` transitorios — throttling GoTrue del IP compartido
    del runner durante la contención con las corridas E2E LOCALES de esta
    misión, clase PR #1738), attempt 2 FAIL (los MISMOS 20 con run id nuevo),
    **attempt 3: 279/279 PASS, 0 flaky, net delta = 0** — confirma causa
    transitoria, no del diff (el SHA previo `7b4dd99b5` pasó 100 % con cero
    cambios de código auth entre medias).
  - **Build:** local SIGKILL por el límite de 4 GB del sandbox (limitación
    preexistente documentada); CI lo ejecuta tras el fix de R-37 (el paso
    nunca se alcanza hoy).
- **DECISIÓN DE MERGE: BLOCKED** (§10: «merge autorizado únicamente si … los
  checks requeridos están verdes»). El job `quality` de CI es
  imposibilitado por el OOM sistémico R-37 en TODOS los PRs del día — su
  corrección (#1895) está abierta y es del propietario. PR #1896 queda
  LISTO con el diff completo, pruebas obligatorias (las ejecutables) verdes
  y secuencia recomendada: **(1) merge #1895 → (2) `git merge main` en la
  rama #1896 (o rebase) → (3) re-run CI (TypeCheck con 4096MB) → (4) merge
  commit de #1896 con checks verdes.** No se fusionó nada fuera de esta
  autorización; main sin cambios de este PR (HEAD 783c0aaf intacto).
- Nota honesta: el workflow «E2E Aislado» de CI usa `--project=core` que
  EXCLUYE `purchase-order-suggest-resolution.spec.ts` (`CREATION_SPECS`) → el
  E2E de creación real lo ejecutó el agente en la BD aislada (A1 abajo), como
  en #1892.

## 5. E2E real (BD aislada `lguovmvrozxgssupkwpf`, maquinaria oficial)

- Validaciones previas OK: `check-e2e-config --target project`,
  `build-migrations-replay --check` MATCH `1275481537b87b7d`, `verify-remote-e2e`
  → «Base aislada PREPARADA» (ref verificado, centinela true). State-file ANTES de
  provisionar (`audit-evidence/…/state-file.json`). Swap oficial `.env.e2e-run`
  (técnica de alias del CI) + `pm2 restart` + health 200 + warm-up de rutas.
- **A1 — spec `purchase-order-suggest-resolution.spec.ts` (3 tests, proyecto
  `creation`, `--retries=0`): 3 passed (4.0m).**
  - Test 1 y 2 (previos de #1892, intactos): puerta real + resolutor real y flujo
    UI real con OC persistida — PASS (regresión cubierta).
  - Test 3 NUEVO (EDGE-HARDENING): producto REAL de la tienda activa con SKU de
    **133 caracteres** (> POS_SEARCH_MAX=100) situado fuera de la primera página
    (premisa verificada contra la puerta real: página 1 de 500 filas sin el
    objetivo; presente en offset 500). El RESOLUTOR REAL sobre la PUERTA REAL
    verifica el id exacto con la búsqueda por prefijo compatible (verificado=true,
    incompleto=false). Flujo REAL del botón «Sugerir»: la línea conserva el
    vínculo con SKU completo de 133 chars y descriptivos vigentes; creación REAL
    de la OC por UI → **borrador persistido con el product_id EXACTO** (qty 30 @
    10, UM caja, total 300, `quantity_received=0`); **cero recepción e impacto de
    inventario** (0 filas inventory antes/después, stock_current intacto). La
    única pieza controlada es el DATO DE ENTRADA de la analítica (patrón de
    #1892); catálogo, resolutor, puerta, POST y persistencia 100 % reales.
    Evidencia: `e2e/evidencia-sku-largo-fuera-de-pagina.json` (run
    `E2E-20261220-E4E179`).
- **A2 — regresión del módulo OC (`e2e/flows/purchase-orders-flow.spec.ts`,
  proyecto `core`, run aislado propio `E2E-20261220-7255BC`): 4 passed (1.5m)**
  (E2E-PO-001..004).
- **S1 — suite smoke oficial del prompt** (mismo filtro que
  `.github/workflows/e2e-isolated.yml`, proyecto `core`): resultado en
  `test-results/report-smoke.json` + `smoke-run.txt` del expediente (91 tests): **91 passed (6.4m)** — cero FAIL/skip; teardown del run + guardrail PASS — net delta = 0 (evidencia: `smoke-report.json` + `smoke-run.txt` del expediente).
- **Limpieza y net-zero:** cada test limpia SUS recursos por ids EXACTOS en
  finally (501 productos por chunks + OC/items por id, con verificación de 0
  remanentes); teardown oficial del run + `data-hygiene-guard` →
  **«PASS — net delta = 0»** (stores=0, users=0, 5 tiendas protegidas intactas),
  re-confirmado tras A2. **Cero escrituras en producción**; cero recursos de
  corredores concurrentes tocados. `.env.main` restaurado al cierre + health 200.
- **Certificación definitiva post-CI:** tras terminar TODAS las corridas locales
  y de CI sobre la BD aislada (incl. el E2E Aislado disparado por el último push:
  **279/279 SUCCESS**), guard **PASS — stores=0, users=0** apuntando
  EXPLÍCITAMENTE a la aislada. Nota de ejecución documentada: el guard CUENTA con
  `NEXT_PUBLIC_SUPABASE_URL` mientras `assertIsolatedDb` prefiere
  `E2E_SUPABASE_URL` — con el `.env` principal restaurado, dos conteos
  post-restauración apuntaron a PRODUCCIÓN (solo lectura; el guard no escribe) y
  mostraron `users=20`: perfiles `e2e-e2e20261215*` **PREEXISTENTES en producción**
  (runs del 15/12, anteriores a esta misión — NO tocados ni limpiados aquí,
  producción prohibida). Hallazgo registrado como deuda §8.

## 6. Semántica de `incomplete` — resumen normativo (§5 de la misión)

| Situación | `incomplete` | Clasificación |
|---|---|---|
| Todas las consultas OK, id hallado (1.ª página, búsqueda SKU, búsqueda nombre o respaldo) | false | resuelto (identidad exacta) |
| Búsqueda SKU rechazada/fallida, nombre resuelve | false | resuelto (el rechazo del SKU no impide concluir por otra estrategia) |
| Búsquedas sin resultados / rechazadas, respaldo alcanza el FIN REAL sin el id | false | no encontrado PROBADO (recorrido completo) |
| Página del respaldo falla | true | verificación inconclusa (fallo de consulta) |
| Respaldo agota `MAX_FALLBACK_PAGES` con pendientes | true | verificación TRUNCADA (límite de recorrido) |
| Producto de otra tienda / inexistente / fila `master` | false | rechazado / no encontrado / no vinculable (sin inventar id) |

## 7. Archivos del PR

1. `src/lib/purchase-orders/suggested-product-resolution.ts` — búsquedas
   independientes + `searchTermForGate` + semántica del límite de paginación.
2. `src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx` —
   aviso honesto actualizado + comentarios de misión (solo strings/comentarios).
3. `src/__tests__/lib/po-resolver-edge-hardening.test.ts` — suite NUEVA (19).
4. `src/__tests__/lib/po-suggest-catalog-resolution.test.ts` — test 10 actualizado
   a la semántica corregida (con comentario de trazabilidad).
5. `src/__tests__/components/po-suggest-catalog-coverage.test.tsx` — mock de la
   puerta fiel (>100 rechaza) + caso 13 NUEVO.
6. `e2e/purchase-order-suggest-resolution.spec.ts` — test 3 NUEVO (SKU 133);
   `seedCatalog` parametrizado. Ya cubierto por `CREATION_SPECS` (entrada
   existente del patrón `**/purchase-order-suggest-resolution.spec.ts` — sin
   cambio de config).
7. `audit-evidence/purchase-order-resolver-edge-hardening-001-20261221/` —
   expediente nuevo (state-file, diagnóstico del repro, evidencias E2E,
   cleanup-report).
8. `worklog/21122026-po-resolver-edge-hardening-001.md` — este worklog.

## 8. Limitaciones residuales / deuda técnica

- **Merge de #1896 BLOCKED por R-37/OPS-003** (OOM del TypeCheck de CI, 7/7
corridas del día repo-wide — incluye ramas docs-only): corrección en el PR
ABIERTO #1895 del propietario (heap explícito 4096MB; su propio run 2887
demuestra que el TypeCheck pasa con 4096MB). Secuencia recomendada para el
propietario: merge #1895 → `git merge main` en `fix/po-resolver-edge-20261221`
→ re-run CI → merge commit de #1896 con checks verdes. Este PR NO toca
ci.yml (interferencia prohibida por la misión §1.3).

- **Higiene de producción + asimetría de URLs del guard (NUEVO hallazgo, SIN
  acción aquí):** 20 perfiles `e2e-e2e20261215*` (4 usuarios × 5 runs del
  15/12) PREEXISTENTES en producción, detectados por el conteo del guard al
  ejecutarse con el `.env` principal (lectura pura). Candidato a misión propia:
  (a) higiene de producción (limpieza por ids exactos con autorización
  explícita del propietario); (b) unificar la selección de destino del
  `data-hygiene-guard` para que el conteo use el MISMO certificado del guard de
  aislamiento (`E2E_SUPABASE_URL`) y no `NEXT_PUBLIC_SUPABASE_URL`.

- **Catálogos > 10 500 filas** con pendientes tras búsquedas insuficientes: el
  recorrido del respaldo se trunca honestamente en `incomplete=true` (aviso UI +
  selección manual). Una búsqueda exacta por ID en la puerta requeriría AMPLIAR
  los contratos oficiales (p. ej. resolución por id en `GET /api/pos/products`):
  **detenida antes de ejecutarla** conforme a §4 de la misión — documentada como
  necesidad para una misión futura; en esta misión cero cambios de contrato.
- El tope de 20 páginas es deliberado (anti-barrido); el offset máximo del
  contrato (100 000) permitiría más páginas si una misión futura lo justifica.
- `tsc` del sandbox requiere heap ampliado (OOM con el heap por defecto,
  preexistente); CI es la autoridad.
- Los warnings V2.12.25 del View son preexistentes (refactor incremental
  recomendado, fuera de alcance).
- El reporte JSON completo del run A1 fue sobreescrito por el lanzamiento de la
  suite smoke (Playwright limpia `test-results/` al arrancar); las TRES evidencias
  por attachment fueron extraídas y validadas ANTES (los datos decisivos — ids,
  estados, items, run — quedan versionados en `audit-evidence/…/e2e/`).
