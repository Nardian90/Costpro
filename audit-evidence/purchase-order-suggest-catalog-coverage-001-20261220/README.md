# Expediente — PURCHASE ORDER SUGGESTATION CATALOG COVERAGE 001 (2026-12-20)

**Misión:** corregir el defecto P2 detectado en la revisión de PR #1889 («Load beyond the
first catalog page for suggestions»): las sugerencias inteligentes de OC perdían el
`product_id` de productos PERFECTAMENTE VÁLIDOS de la tienda activa que no estaban en la
primera página del catálogo (la puerta `GET /api/pos/products` / RPC `get_products_for_pos`
devuelve como máximo 500 filas por página, ORDER BY name; `catalogById` solo se construía
con esa primera página). Segundo entregable: reconciliación documental de las evidencias
A3/A4 de la misión PURCHASE-ORDER-PRODUCT-LINKAGE-001 (ver
`../purchase-order-product-linkage-001-20261219/reconciliacion-a3-a4.md`).

**Regla rectora:** el defecto se reprodujo con una prueba determinista ANTES de tocar
código; la prueba decisiva de la corrección es la resolución REAL de un producto REAL
situado después de los primeros 500 registros del catálogo de la tienda, por la puerta
oficial — no mocks de 501 productos que no ejerzan la puerta, la paginación ni la búsqueda
utilizada realmente.

## Contenido

| Ruta | Contenido |
|---|---|
| `state-file.json` | Declaración de recursos planificados, creada **ANTES** de provisionar (convención) |
| `diagnostico/defecto-p2-reproduccion.md` | Reproducción determinista del defecto P2 sobre el HEAD real `13b2e75f…` (prueba que FALLA antes del fix: la sugerencia del producto válido fuera de la primera página pierde el vínculo y NO se envía POST) + cadena causal verificada en el código |
| `e2e/evidencia-resolucion-fuera-de-pagina.json` | Prueba decisiva (run PO-SUGCOV-20261220-A5): premisa del defecto verificada contra la puerta REAL (primera página de 500 filas SIN el objetivo; el objetivo aparece en offset=500), resolución por búsqueda dirigida por SKU con identidad exacta por product_id (descriptivos vigentes), resolución por paginación real, producto de OTRA tienda rechazado, producto inexistente no inventado |
| `e2e/evidencia-vinculo-sugerencia-fuera-de-pagina.json` | Flujo 100 % real de UI (run A5): botón «Sugerir» del modal → resolutor → puerta → POST real → **OC borrador con el product_id EXACTO del producto situado fuera de la primera página** (qty 30 @10, recibido 0). Nota: el único dato controlado es la ENTRADA de analítica (interceptada porque el run aislado no siembra ventas); catálogo, puerta, resolutor, POST y persistencia son reales |
| `cleanup-report.json` | Runs W1 (warm-up sin escrituras de negocio) + A1–A5 con sus resultados, incidentes (compilación en frío, 401 por sesión en localStorage, contención con corredor concurrente, fallo de provisioning A4 y su remediación por id exacto) y net-zero final PASS |

## Causa raíz (medida en HEAD real `13b2e75f…`)

1. `PurchaseOrdersView.tsx` carga el catálogo inicial con `useProducts(activeStoreId)` —
   UNA página (RPC `get_products_for_pos`, `p_limit` por defecto 500, ORDER BY name).
2. `catalogById` se construía SOLO con esa primera página.
3. `handleSuggest` verificaba cada sugerencia con `catalogById.get(s.product_id)`: un
   `product_id` válido situado más allá de la posición 500 quedaba «no verificable» →
   la línea perdía el vínculo y el usuario tenía que re-seleccionar el producto a mano.

## Solución (borde UI de la misma puerta oficial — cero cambios server-side)

**`src/lib/purchase-orders/suggested-product-resolution.ts`** (módulo nuevo, puro y sin
dependencias): resolutor exacto por capas — (1) primera página ya cargada; (2) búsqueda
dirigida por SKU (y si no, por nombre) por la MISMA puerta, comprobando la identidad por
`product_id` EXACTO (nunca por coincidencia de nombre); (3) paginación real de respaldo
(`limit`/`offset`, 500 por página, tope 20 páginas, parada temprana) solo cuando la
búsqueda dirigida no resolvió. Consulta fallida → `incomplete` (NUNCA «inexistente»).
Filas `source='master'` no vinculables.

**`src/hooks/api/useProducts.ts`**: exporta `fetchPosProductsPage(storeId, {searchTerm,
limit, offset})` — acceso imperativo de UNA página por la MISMA puerta oficial (reutiliza
`fetchPosProducts` y su doble validación del contrato; sin segunda vía ni acceso directo
a Supabase; sin tocar el snapshot offline).

**`PurchaseOrdersView.tsx`**: `handleSuggest` resuelve las sugerencias con el resolutor
(la primera página del modal es el camino rápido); las líneas verificadas conservan el
`product_id` exacto con descriptivos VIGENTES del catálogo; las no verificadas quedan sin
vínculo (fail-closed); con `incomplete` se avisa «error de consulta» sin afirmar
inexistencia. Dedupe por `product_id`, cantidades/costes recomendados intactos.

**Intacto (verificado por diff y suites):** endpoint de OC, RPC `create_purchase_order`,
migraciones, RLS, auth, permisos, contratos de datos, PR #1881 y PR #1889 (selector
manual, `FormItem.product_id`, sincronización de descriptivos, invalidación por texto,
limpieza, validación de envío, responsive).

## Resultado (pruebas — ver worklog `20122026-po-suggest-catalog-coverage-001.md`)

- Reproducción del defecto: **FAIL determinista antes del fix** (vínculo perdido) → PASS
  después.
- Componentes (vitest): suite nueva `po-suggest-catalog-coverage` **13/13** (los 12 casos
  obligatorios de la misión + variante de paginación) + suites conservadas
  `po-create-modal-product-linkage` 12/12 y `po-create-modal-responsive` 19/19.
- Unidad del resolutor: `po-suggest-catalog-resolution` **12/12** (semántica fiel de la
  puerta: ILIKE nombre/SKU, ORDER BY name, limit/offset, aislamiento, dedupe, fallo de
  consulta, tope de páginas).
- Vecinas: r12-po-transition-coverage, rem-inv-2-dynamic-reachability,
  data-integrity-remediation-001 → **37/37**.
- **E2E real (BD aislada, proyecto `creation`, run PO-SUGCOV-20261220-A5): 2/2 PASS** —
  resolución real del producto fuera de la primera página (premisa del defecto verificada
  contra la puerta real) + flujo completo de UI con persistencia exacta del `product_id`.
- `bunx tsc --noEmit` → exit 0 (OOM documentado del primer intento con heap por defecto);
  ESLint → 0 errors (7 warnings V2.12.25 preexistentes).
- **Net-zero PASS** (`data-hygiene-guard`): stores=0, users=0, 5 protegidos intactos.

## Aislamiento

Cero escrituras en producción (`wthkddeleylijmonclxg`): servidor de misión propio (worktree
propio, PM2) con `.env` exclusivamente contra el proyecto aislado `CostproE2E` (swap
oficial de alias `.env.e2e-run`, `.env.main` restaurado al cierre con health 200).
Validaciones previas OK (`check-e2e-config --target project`, `build-migrations-replay
--check` MATCH `1275481537b87b7d`, `verify-remote-e2e` → «Base aislada PREPARADA»,
centinela `e2e_is_isolated_db=true`). State-file ANTES de provisionar; provisioning y
teardown SOLO con la maquinaria oficial (`provisionRunEnv`/`teardownRunEnv`); limpieza del
spec por ids EXACTOS (501 productos sembrados + OC de prueba); guard de higiene final
**PASS — net delta = 0**.

**Nota de infra (honestidad):** durante la sesión se detectó un corredor CONCURRENTE en la
BD aislada (runs con slug ajeno `e2e202612190b186e`/`e2e202612190c7395` — permitido por
el diseño de aislamiento por-run, tolerancia del guard ≤12): causó el fallo de
provisioning del run A4 (createStore HTTP error por contención) y contaminaciones
transitorias del guard con usuarios ajenos; los residuos PROPIOS fueron remediados por id
exacto y verificados a cero; los ajenos NO se tocaron (regla de la misión).
