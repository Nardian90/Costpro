# Expediente — ADNEGOCIO-RESPONSIVE-UX: CATALOG PRODUCT MODALS PILOT 001

**Misión:** corregir la adaptación móvil de `CreateProductModal` y `EditProductModal` (módulo **Catálogo — alta y edición de productos**). Hallazgo heredado y ya medido por FORMS & DIALOGS PILOT 001 (hallazgo #1 fuera de alcance): la fila Precio + moneda no se adapta a anchuras pequeñas.

**Ciclo completo:** preflight → diagnóstico BEFORE reproducible → implementación mínima → matriz AFTER de 9 viewports × 2 modales → pruebas funcionales + E2E focalizada → CI → merge commit → verificación post-merge.

**SHA base:** `653b61ed029856129fe6d9edae9d8ac796d16f16` (origin/main verificado por fetch + GitHub API al inicio; PRs abiertos: 0).
**PR:** #1874 — **integrado por merge commit `0721eaf46b94c367507540f852cd6ac1be141593`** tras 8/8 checks SUCCESS del PR (sincronizado con main en vuelo mediante merge commits `c6ce31c8` y `503f1469`, patrón establecido del repositorio). CI post-merge en main (CI + Test Coverage + Security CI Gate): **3/3 SUCCESS**. Limpieza: servidor PM2 de misión y worktree eliminados; la BD aislada queda en net-zero.

## Defecto reproducido (BEFORE, medido en los 9 viewports)

| Viewport | Create: recorte horizontal | Create: moneda fuera | Edit: recorte | Edit: moneda recortada |
|---|---|---|---|---|
| 320×640 | **205 px** | SÍ (totalmente fuera) | **87 px** | SÍ (parcial) |
| 360×800 | **185 px** | SÍ | **47 px** | SÍ |
| 390×844 | **170 px** | SÍ | **17 px** | SÍ |
| 430×932 | **150 px** | SÍ | 0 | No |
| 768×1024 | **93 px** | SÍ | 0 | No |
| 1024×768 | **93 px** | SÍ | 0 | No |
| 1366×768 | **93 px** | SÍ | 0 | No |
| 1920×1080 | **93 px** | SÍ | 0 | No |
| 740×360 | **93 px** | SÍ | 0 | No |

En Create el input de precio también quedaba recortado (117/97/82/62/5 px) y el selector de moneda **totalmente fuera del área visible en TODOS los viewports** (incluso 1920 px): la fila era inutilizable para fijar moneda.

## Causa raíz (verificada en DOM real)

- El `<input type="number">` con `flex-1` es un flex-item con `min-width: auto` → su min-content (~252 px con el padding de `neu-input`) impide que la fila se encoja.
- En Create la fila vive además dentro de `grid grid-cols-2` (Costo | Precio): a 320 px la columna mide ~111 px y el min-content de la fila (input + gap + select) lo excede con creces.
- El desborde sube hasta el contenedor de contenido del BaseModal (`overflow-x-hidden`) que **recorta sin scroll**: moneda invisible, sin camino de acceso.

## Solución (mínima, solo clases — 2 archivos)

1. `CreateProductModal.tsx`: `grid grid-cols-2` → **`grid grid-cols-1 sm:grid-cols-2`** (Costo/Precio apilan en móvil estrecho, lado a lado desde ≥640 px como antes); input de precio `min-w-0`; select de moneda `w-20 shrink-0`.
2. `EditProductModal.tsx` (filas Precio Minorista y Precio Empresa): input `min-w-0`; select `w-24 shrink-0`.

**Intacto:** handlers, validaciones, payload (price, price_currency, precio_empresa_currency, conversión), estados de carga/error, guardado/cancelación/cierre, permisos, advertencias multicurrency, BaseModal, ui/dialog, tokens y CSS global, otros módulos. Sin `!important`, sin dependencias nuevas, sin diálogos nativos.

## Resultado AFTER (criterios: clip=0, moneda usable, input usable)

**18/18 registros (9 viewports × 2 modales) cumplen.** Detalle por registro en `resumen-por-viewport.json` y `diagnostico/mediciones-despues.jsonl`. Sin regresión: Edit ≥430 px y 740×360 quedan IDÉNTICOS a BEFORE (0 px); desktop sin cambios visibles.

## Contenido

| Archivo | Qué es |
|---|---|
| `state-file.json` | Recursos planificados del run (creado ANTES de provisionar) |
| `cleanup-report.json` | Teardowns oficiales de los 3 runs del ciclo + guard net-zero final: **PASS — net delta = 0** (stores=0, users=0) |
| `diagnostico/mediciones-antes.jsonl` / `mediciones-despues.jsonl` | Barrido 9 viewports × 2 modales (Playwright, contextos táctiles reales `hasTouch`/`isMobile`, login real por UI, banner de cookies descartado) |
| `resumen-antes.json` / `resumen-por-viewport.json` | Consolidados BEFORE y BEFORE↔AFTER |
| `capturas/antes-*` / `capturas/despues-*` | Capturas por modal y viewport; `*-precio-320.png` (fila precio con scroll, en ambos estados) |

## Herramienta de barrido (NO versionada — convención del programa)

`scripts/e2e/run/sweep-catalog-modals.mjs` + probes (`probe-capture-price-row.mjs`, `probe-variants-create.mjs`, `provision-catalog-modals.mts`) — Playwright contra el servidor de misión, login real por UI, contextos táctiles reales. Métricas: rect del diálogo, scrollWidth/clientWidth del contenido, rects de input/select de moneda con recorte contra el contenedor, solapes, footer, fuentes (<16 px). La captura de la fila precio en estado BEFORE se obtuvo con `git stash` temporal del fix (mismo worktree, misma herramienta).

## Causa compartida evaluada y DESCARTADA fuera de alcance

Las filas de VARIANTES del Create (`grid-cols-4`) midieron clip=0 con inputs dentro del panel (el «clip 8 px» es el badge flotante de eliminar por diseño, con 12 px de padding del panel — sin recorte real). No se tocaron.

## Pruebas

- **Vitest (nueva suite):** `src/__tests__/components/catalog-product-modals-responsive.test.tsx` — **16/16 PASS** (estructura responsive de ambas filas de ambos modales, apertura/cierre, valores iniciales de Edit, edición de precio/moneda preservando el formulario, advertencia de cambio de moneda, payload con price/price_currency/store_id, validaciones, estados de carga).
- **Vecinas sin regresión:** `edit-product-item-type`, `catalog-governance-wiring`, `catalog-master-gestion-actions`, `catalog-stale-search-regression` — **34/34 PASS**.
- **E2E focalizada (BD aislada, servidor de misión):** nueva `e2e/catalog-product-modals.spec.ts` — **2/2 PASS** (320×640 touch y 1280×800: crear por UI con precio+moneda → persistencia exacta en BD → editar por UI con valores iniciales conservados → persistencia → net-zero del recurso). Suites vecinas del módulo: `catalog-write-gateway`, `catalog-clerk-price-lock` — PASS.
- **Lint:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck (local):** **PASS** (`tsc --noEmit`, exit 0, heap 2800 MB).
- **Build (local):** **SIGKILL/OOM documentado** (limitación conocida del sandbox de 4 GB, idéntica a los pilotos POS/Costeo/Estructura/Fichas) — cubierto por el job CI `quality` (TypeCheck + Lint + Unit + Build), obligatorio verde antes de fusionar.

## Seguridad, entorno y cleanup

- **Cero escrituras en producción:** servidor de misión (PM2 `costpro-catalogmodals`) con `.env` apuntando exclusivamente al proyecto aislado `CostproE2E` (`check-e2e-config.mjs --target project` OK; `verify-remote-e2e.mjs` → «Base aislada PREPARADA», centinela `e2e_is_isolated_db()=true`).
- Runs: `CATALOG-MODALS-20261218-A1` (barrido/probes, provisionado con `provisionRunEnv` oficial tras el state-file) y efímeros `E1/E2` (E2E Playwright, provisionados y **eliminados por la teardown oficial** al terminar cada corrida — «stores del run HARD-deleted, usuarios del run eliminados de Auth (net zero)»).
- Al cierre de la misión el run A1 se elimina con la **teardown oficial** y se verifica net-zero (0 stores / 0 usuarios del run).
- **Sanitización:** escaneo automático de patrones de secretos (PAT de GitHub, claves de servicio Supabase, JWT, contraseñas de BD), correos y UUIDs → 0 coincidencias (ver `sanitizacion.txt`).

## Hallazgos fuera del alcance (medidos, para próximos ciclos)

1. **Fuente <16 px y objetivos táctiles** en los modales del catálogo (5/14 y 12/19 botones <40 px) — ya documentados por el diagnóstico global y FORMS-DIALOGS-001.
2. **Tabla de inventario @768** y «Nueva OC» (fuentes <16 px, overflow de fila de items) — ciclos propios ya registrados.
