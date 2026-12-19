# Worklog — 20/12/2026 — ADNEGOCIO: PURCHASE ORDER SUGGESTION CATALOG COVERAGE & EVIDENCE RECONCILIATION 001

**Misión:** (1) corregir el defecto P2 detectado en la revisión de PR #1889 («Load beyond
the first catalog page for suggestions»): las sugerencias de OC perdían el `product_id` de
productos válidos de la tienda activa situados después de los primeros 500 registros del
catálogo (la puerta `GET /api/pos/products` → RPC `get_products_for_pos` pagina a 500 filas
por ORDER BY name; `catalogById` solo cubría la primera página). (2) Reconciliar la
trazabilidad documental A3/A4 de la misión anterior sin inventar ni modificar hechos
históricos. PR #1889 NO se reconstruye: su funcionalidad principal ya está integrada.

**Resultado: CERRADA** — PR enfocado con el fix + pruebas deterministas + E2E real de la
resolución fuera de la primera página + reconciliación A3/A4 versionada.

**Principio rector:** el defecto se reprodujo con una prueba determinista ANTES de tocar
código (FAIL literal documentado); la prueba decisiva es la resolución REAL del producto
REAL fuera de los primeros 500 por la PUERTA oficial — no mocks de 501 productos sin
ejercitar puerta/paginación/búsqueda reales.

---

## 1. SHA base y preflight

- Fetch + GitHub API: `origin/main` = **`13b2e75fe5627606b3080383dfff4f9328a1b931`**
  (≠ última referencia conocida `0289c7e4…`: main avanzó con PR #1887 y #1890 tras el
  merge de #1889 — verificado, no asumido). 0 PRs abiertos.
- Diff `0289c7e43..13b2e75fe`: NINGUNO de los archivos de OC/productos tocado por los
  merges intermedios (R-34 versiona RLS de 4 tablas + docs) → el diagnóstico se re-verificó
  sobre el código real del HEAD nuevo.
- Checkout del propietario (`/home/z/my-project/Costpro`, rama `audit/…`, working tree
  sucio heredado): **intacto** — cero comandos de escritura sobre él.
- No existe rama/worktree previo de esta misión → worktree nuevo
  `worktrees/po-suggest-coverage-001`, rama `fix/po-suggest-catalog-coverage-20261220`
  desde el HEAD real.
- Leídos: `.github/PULL_REQUEST_TEST_POLICY.md`, plantilla de PR, worklog de la misión
  anterior (19122026-po-product-linkage-001.md), expediente
  `audit-evidence/purchase-order-product-linkage-001-20261219/` COMPLETO (README, 3 JSON,
  cleanup-report, capturas con OCR), comentario P2 de Codex (`discussion_r4988386631`),
  cuerpo/comentarios/reviews del PR #1889 (GitHub API), `useProducts.ts`, puerta
  `/api/pos/products`, `productos/service.ts`/`contracts.ts`, RPC `get_products_for_pos`
  (migraciones 20260803000007 y 20261101130000), spec E2E de la misión anterior.
- Entorno: bun 1.3.14 EXACTO, pm2 7.1.4 (reinstalado — el sandbox reciclado lo había
  perdido), Chromium de Playwright 1255 (reinstalado), `bun install --frozen-lockfile`,
  servidor propio PM2 (worktree, puerto 3000), `.env` EXACTO al del propietario (§4) +
  variables E2E lógicas (§6), swap oficial `.env.e2e-run` durante el E2E y restauración
  al cierre (health 200 verificado).

## 2. Diagnóstico del defecto P2 [REPRODUCIDO en HEAD real]

Cadena verificada en el código (líneas del HEAD): catálogo inicial del modal = UNA página
de la puerta (RPC `p_limit` 500, ORDER BY name) → `catalogById` solo con esa página →
`handleSuggest` verificaba sugerencias contra ese mapa → producto válido fuera de la
página 500 → «no verificable» → **vínculo perdido** (línea sin `product_id`, re-selección
manual forzada).

**Reproducción determinista ANTES del fix** (caso 2 de la suite nueva):
`TypeError: Cannot read properties of undefined (reading '0')` en
`createMutateAsync.mock.calls[0][0]` — la sugerencia del producto válido fuera de página
perdió el vínculo, el envío se bloqueó y NO hubo POST. Ver
`audit-evidence/purchase-order-suggest-catalog-coverage-001-20261220/diagnostico/defecto-p2-reproduccion.md`.

## 3. Implementación (borde UI + módulo puro; cero cambios server-side)

- **`src/lib/purchase-orders/suggested-product-resolution.ts`** (NUEVO, puro, sin
  dependencias — importable desde navegador/tests/E2E): `resolveSuggestedProducts(refs,
  firstPageRows, {fetchPage})` — capas: (1) primera página (0 consultas); (2) búsqueda
  dirigida por SKU y, si no, por nombre, comprobando la identidad por `product_id` EXACTO
  en los resultados (nunca por coincidencia de nombre); (3) paginación real de respaldo
  (limit/offset 500, tope 20 páginas = 10 000 filas, parada temprana al resolver todo,
  fin de catálogo al recibir página vacía/incompleta). Consulta fallida → `incomplete`
  (NUNCA clasifica como inexistente). Filas `source='master'` no vinculables. Dedupe por
  `product_id` (el primer producto gana).
- **`src/hooks/api/useProducts.ts`**: `fetchPosProductsPage(storeId, {searchTerm, limit,
  offset})` — acceso imperativo de UNA página por la MISMA puerta oficial (reutiliza
  `fetchPosProducts` extendido con `limit/offset` en los params URL; misma doble
  validación `getProductsForPosResponseSchema`; fail-closed sin tienda; sin tocar el
  snapshot offline; sin resolver imágenes). La puerta YA aceptaba limit/offset (route →
  `listPosProductsSchema`): **cero cambios de API/servicio/RPC/migraciones**.
- **`PurchaseOrdersView.tsx`**: `handleSuggest` asíncrono resuelve las sugerencias con el
  resolutor (fetchPage = `fetchPosProductsPage` con la tienda activa); líneas verificadas
  → `product_id` exacto + descriptivos VIGENTES del catálogo; no verificadas → sin
  vínculo (fail-closed, envío exigirá re-selección); `incomplete` → aviso «no se pudo
  completar la verificación (error de consulta)» sin afirmar inexistencia. Dedupe,
  cantidades/costes y presupuestos intactos. `catalogById` local eliminado (sustituido por
  el resolutor; el selector y su exclusión master se conservan).
- **`playwright.config.ts`**: `purchase-order-suggest-resolution.spec.ts` añadido a
  `CREATION_SPECS` (siembra 501 productos + crea una OC por UI → proyecto `creation`,
  BD aislada, `E2E_ALLOW_CREATION=1`+`E2E_ISOLATION=1`; nunca en corridas core —
  fail-closed en la CONFIG). Evaluación de no-debilitamiento (política §9): ADD a la
  gating de creación = refuerzo, no exclusión ni relajación.

**Intacto (verificado por diff y suites):** endpoint de OC, RPC `create_purchase_order`,
migraciones, RLS, auth, permisos, contratos, selector manual por línea,
`FormItem.product_id`, sincronización nombre/SKU/UM, invalidación por texto, limpieza de
selección, conservación de qty/coste, validación de envío, aislamiento entre tiendas,
responsive de #1881/#1889.

## 4. Tests (PASS/FAIL/SKIP/BLOCKED literal; CI como autoridad)

- **Reproducción del defecto (pre-fix): FAIL determinista documentado** (§2) → tras el
  fix la misma prueba pasa.
- **Componentes (vitest, local)**: `po-suggest-catalog-coverage` (NUEVA, 13: los 12 casos
  obligatorios de la misión §4 + variante de paginación; el caso «fuera de los primeros
  500» ejercita la búsqueda dirigida por SKU y la variante 2b la paginación real contra
  la puerta mockeada con semántica fiel) + `po-create-modal-product-linkage` (12,
  actualizada al export imperativo de la puerta) + `po-create-modal-responsive` (19,
  intacta).
- **Unidad del resolutor (vitest, local)**: `po-suggest-catalog-resolution` (NUEVA, 12:
  primera página sin consultas; posición 501 por SKU; sin descriptivos por paginación;
  homónimos con identidad por id; otra tienda rechazada; inexistente no inventado;
  descriptivos antiguos sincronizados; dedupe; consulta fallida → incomplete (no
  «inexistente»); filas master no vinculables; parada temprana; tope de páginas).
- **Vecinas (vitest, local)**: r12-po-transition-coverage (10),
  rem-inv-2-dynamic-reachability (4), data-integrity-remediation-001 (23) → bloque final:
  **93/93 PASS** (7 archivos).
- **Regresión**: `bunx tsc --noEmit` → **exit 0** (primer intento OOM del sandbox con heap
  por defecto — literal: `Ineffective mark-compacts near heap limit`; reintentado con
  `--max-old-space-size=3500` → exit 0; documentado, CI es la autoridad). ESLint (7
  archivos tocados) → **0 errors**, 7 warnings V2.12.25 preexistentes en la View (idénticos
  a los del código base).
- **E2E real (BD aislada `CostproE2E`, proyecto `creation`, maquinaria oficial)** —
  corridas de esta misión (ver `audit-evidence/…/cleanup-report.json` para el detalle
  literal de cada una):
  - A1: 2 FAIL por compilación en frío del dev server (~40 s/página vs waitFor 30 s de la
    fixture compartida `signInViaUI`) — sin POST de OC; teardown propio OK.
  - A2: mismo modo + `page.request` con 401 (sesión de la app en localStorage, no
    cookies) — FAIL; residuos propios 0.
  - W1 (warm-up de compilación, spec temporal local NO versionado, eliminado): PASS.
  - A3: test 1 (puerta real + resolutor real) **PASS**; test 2 FAIL por locator del botón
    («Sugerir» regex no matchea el aria-label real «Generar sugerencia inteligente de OC»).
  - A4: **BLOCKED en provisioning** (createStore HTTP error por contención con corredor
    CONCURRENTE ajeno en la BD aislada) → residuo propio (tenant huérfano) remediado por
    id EXACTO y verificado a 0.
  - **A5 (definitiva): 2/2 PASS** — premisa del defecto verificada contra la puerta real
    (página 1 de 500 filas SIN el objetivo; objetivo presente en offset=500), resolución
    por SKU y por paginación con identidad exacta, producto de otra tienda rechazado,
    inexistente no inventado; flujo REAL de UI: botón «Sugerir» → línea con vínculo y
    descriptivos vigentes del producto fuera de página → POST real → **OC borrador
    persistida con el product_id EXACTO** (qty 30 @10 caja, recibido 0, total 300).
    Teardown oficial + `data-hygiene-guard`: **PASS — net delta = 0** (stores=0, users=0,
    5 protegidos intactos; re-confirmación independiente posterior).
  - Nota de honestidad del test 2: la RPC de analítica se intercepta como DATO DE
    ENTRADA (el run aislado no siembra ventas reales; el resto — catálogo, resolutor,
    puerta, POST, persistencia — es 100 % real).
- **CI (autoridad):** pendiente de la corrida del PR; merge solo con checks requeridos
  verdes (preautorización condicionada del propietario).

## 5. Aislamiento y net-zero

- Validaciones previas OK (`check-e2e-config --target project`, `build-migrations-replay
  --check` MATCH `1275481537b87b7d`, `verify-remote-e2e` → «Base aislada PREPARADA»,
  centinela true). State-file ANTES de provisionar. Swap oficial `.env.e2e-run`;
  `.env.main` restaurado al cierre + `pm2 restart` + health 200.
- Provisioning/teardown SOLO con `provisionRunEnv`/`teardownRunEnv` oficiales; limpieza
  del spec por ids EXACTOS (501 productos por chunks de ids + OC por id).
- **Cero escrituras en producción** (`wthkddeleylijmonclxg` prohibido por guard
  fail-closed).
- Net-zero final: **PASS — net delta = 0**. Los conteos `users>0` transitorios del guard
  durante la sesión correspondieron al corredor CONCURRENTE ajeno (slugs
  `e2e202612190b186e`/`e2e202612190c7395`) — NO tocados (regla de la misión); los
  residuos PROPIOS (tenant huérfano del A4) se remediaron por id exacto y se verificó 0.
- Sin recepciones reales ni ajustes de inventario (OC borrador con `quantity_received=0`).

## 6. Reconciliación documental A3/A4 (segundo entregable)

Investigación completa en
`audit-evidence/purchase-order-product-linkage-001-20261219/reconciliacion-a3-a4.md`
(fuentes: historia git del PR, cuerpos/comentarios del PR vía API, OCR de las capturas
versionadas, md5 de las capturas, timestamps de `resumen-ejecucion.json`). Síntesis:

- El expediente original quedó **mixto**: `resumen-ejecucion.json` = run **A3**; los
  `evidencia-vinculo-*.json` y las capturas = run **A4** (la extracción de A4 sobrescribió
  los JSON de A3 en disco antes del commit `5fea55118`).
- Los ids del informe de cierre pegado al propietario (OC `b7379ef0…` UIFOOW @320 /
  `d18c0e06…` UIGS70D @1280; productos `b43133b2…`/`230979c9…`) son REALES y
  corresponden al run **A3** — su única fuente versionada es el cuerpo del PR #1889
  (marcados como «no re-verificables» contra BD: el net-zero de la misión original eliminó
  los recursos). Los ids de los JSON (OC `f96da81a…`/`5c912020…`, productos
  `9ad16312…`/`b1053190…`/`2a473518…`) corresponden al run **A4**.
- Incidente documentado: `320-selector-listbox-abierto.png` ≡ `320-otra-tienda-sin-resultados.png`
  (byte-idénticas, md5 `ef9e3307…`) — la captura de «Sin resultados» NO muestra ese estado
  (defecto de la extracción de attachments de A4); el TEST de aislamiento sí pasó en
  A3/A4 y vuelve a probarse en vivo en la misión actual.
- Correcciones aplicadas (documentales, cero evidencia histórica alterada): README del
  expediente original (tabla con atribución de corrida por archivo + nota del incidente),
  worklog original §4 (precisión A3/A4) y el documento de reconciliación versionado.
- Clasificación honesta de la evidencia de la misión original: unitarios/componentes
  locales (31+37 PASS); E2E de creación A1-A4 ejecutado por el AGENTE en la BD aislada;
  el workflow automático «E2E Aislado» usa `--project=core` que EXCLuye
  `purchase-order-create.spec.ts` (CREATION_SPECS) → **no afirmar que CI ejecutó la
  creación por UI**; CI general/post-merge verdes; net-zero post-merge PASS.

## 7. Archivos del PR

1. `src/lib/purchase-orders/suggested-product-resolution.ts` — resolutor exacto (NUEVO).
2. `src/hooks/api/useProducts.ts` — `fetchPosProductsPage` (puerta oficial imperativa).
3. `src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx` —
   `handleSuggest` con resolución verificada + aviso de consulta fallida.
4. `src/__tests__/components/po-suggest-catalog-coverage.test.tsx` — suite nueva (13).
5. `src/__tests__/components/po-create-modal-product-linkage.test.tsx` — mock de la
   puerta imperativa (contrato actualizado; 12).
6. `src/__tests__/lib/po-suggest-catalog-resolution.test.ts` — suite nueva del resolutor (12).
7. `e2e/purchase-order-suggest-resolution.spec.ts` — E2E real de resolución fuera de
   página + flujo de UI (2 tests; gated a `creation`).
8. `playwright.config.ts` — spec nuevo en `CREATION_SPECS`.
9. `audit-evidence/purchase-order-product-linkage-001-20261219/` — `reconciliacion-a3-a4.md`
   (NUEVO) + `README.md` corregido (atribución de corridas).
10. `worklog/19122026-po-product-linkage-001.md` — precisión A3/A4 (§4).
11. `audit-evidence/purchase-order-suggest-catalog-coverage-001-20261220/` — expediente
    nuevo (README, state-file, diagnóstico del defecto reproducido, evidencias E2E A5,
    cleanup-report).
12. `worklog/20122026-po-suggest-catalog-coverage-001.md` — este worklog.

## 8. Deuda técnica residual / notas

- **Teardown E2E (heredada + ampliada):** el RPC canónico de hard-delete no contempla
  `party_store_links`/`cash_closures` (FK 409, ciclo anterior — solo documentada aquí);
  NUEVA: un provisioning fallido a mitad (contención concurrente) deja tenant huérfano
  porque el run-context se persiste DESPUÉS de crear tiendas. Propuesta de alcance para
  una misión independiente de infra E2E: (a) extender el hard-delete con las FK faltantes;
  (b) persistir el run-context ANTES de crear recursos (o compensación transaccional)
  para que el teardown reconcilie provisionings fallidos; (c) backoff/reintentos ante 429
  en la maquinaria de provisioning. En esta misión: cero limpiezas globales, cero cambios
  del RPC de hard-delete, cero migraciones nuevas, cero remediaciones sobre recursos
  ajenos.
- OOM del sandbox en `tsc` (2 GB) — documentado; sin acción de repo.
- Warm-up de compilación: la compilación en frío del dev server (~40 s/página) puede
  superar esperas de fixtures compartidas; se resolvió con un warm-up local NO versionado
  (eliminado). Si reaparece en CI no aplica (CI compila distinto).
- Los warnings ESLint V2.12.25 de la View son preexistentes (refactor incremental
  recomendado, fuera de alcance).
