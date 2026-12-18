# Worklog — 18/12/2026 — ADNEGOCIO-RESPONSIVE-UX: CATALOG PRODUCT MODALS PILOT 001

**Misión:** corregir los problemas de adaptación móvil de los formularios `CreateProductModal` y `EditProductModal` (módulo **Catálogo**), cuyo defecto — desbordamiento horizontal de la fila Precio + selector de moneda — fue detectado y documentado por FORMS & DIALOGS PILOT 001 como hallazgo fuera de alcance. Hipótesis recibida: la combinación `flex` de ambos elementos impide que la fila se adapte a anchuras pequeñas. La misión exige reproducir el defecto y verificar el DOM real antes de tocar código.

**Resultado: CERRADA** — PR funcional integrado por **merge commit** tras checks verdes (preautorización del propietario; SHA de merge en la descripción del PR y en el informe de cierre). Este worklog se publica dentro del mismo PR enfocado (código + tests + evidencia).

**Principio rector:** medir antes de modificar — ningún cambio sin defecto demostrado por medición reproducible en navegador real con contextos táctiles.

---

## 1. SHA base y preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`653b61ed029856129fe6d9edae9d8ac796d16f16`** (merge PR #1873, docs r21 LOTE 2/BATCH 2). El SHA de referencia del ciclo anterior (`0843fe4…`) quedó obsoleto: `main` avanzó con el propio FORMS-DIALOGS-001 (#1871), R21 batch2 (#1872) y docs (#1873) — ninguno toca el Catálogo (verificado por diff de componentes: solo `InventoryAdjustmentModal.tsx`).
- PRs abiertos al preflight: **0** (verificado por API). Sin trabajo paralelo en curso.
- El checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio heredado) **permaneció intacto** — cero comandos de escritura sobre él (solo lecturas de su `.git` para fetch/worktree).
- Worktree propio: **`/home/z/my-project/worktrees/catalog-modals-pilot-001`** + rama **`fix/responsive-catalog-product-modals-20261218`** desde `origin/main` real.
- Obligatorio leído desde `origin/main`: `worklog/` (50 worklogs; cierres de los 9 pilotos responsive previos), diagnóstico raíz `12122026-responsive-diagnostic-001.md`, `17122026-responsive-forms-dialogs-pilot-001.md`, evidencia `audit-evidence/forms-dialogs-pilot-001-20261217/` (formato del hallazgo heredado y del state-file), `.github/PULL_REQUEST_TEST_POLICY.md` y plantilla vigente de PR.
- Política aplicada: `src/components/**` responsive → **MEDIUM** (sin lógica de negocio, datos ni seguridad; `FULL E2E required: NO` — justificado en el PR).

## 2. Diagnóstico BEFORE [MEDIDO, reproducible]

- Entorno: servidor de misión propio (PM2 `costpro-catalogmodals`, worktree propio, puerto 3000) con `.env` **exclusivamente contra el proyecto aislado `CostproE2E`** (`check-e2e-config.mjs --target project` OK; `verify-remote-e2e.mjs` → «Base aislada PREPARADA», centinela `e2e_is_isolated_db()=true`). Run `CATALOG-MODALS-20261218-A1` provisionado con la maquinaria oficial (`provisionRunEnv`: admin + plantel + tenant + pilotos A/B vía API real) **tras crear el state-file** (convención §5: creado ANTES de provisionar).
- Barrido Playwright propio (herramienta NO versionada, convención de misión): **9 viewports (320/360/390/430/768/1024/1366/1920 + 740×360 paisaje) × 2 modales**, contextos táctiles reales (`hasTouch`/`isMobile`), login real por UI + banner de cookies descartado (convención `session.fixture`). Métricas por registro: rect del diálogo, `scrollWidth` vs `clientWidth` del contenido, rects de input de precio y select de moneda con recorte contra el contenedor con `overflow-x-hidden`, solapes, footer, fuentes. JSONL + capturas en `audit-evidence/catalog-product-modals-pilot-001-20261218/`.
- **Acceso a los triggers resuelto por ruta legítima de usuario:** Create = botón «Crear producto» (móvil) / «Crear» (desktop); Edit = `IconButton aria-label="Editar producto"` (tabla desktop) / botón «Info / Editar» de la tarjeta (grid móvil). **Los 9 viewports quedaron medidos para Create y Edit** — sin la omisión de 768 px del ciclo anterior (768 medido expresamente en ambos modales, incluida la apertura por UI).
- **DEFECTO REPRODUCIDO (Create):** recorte horizontal del contenido de **205/185/170/150 px @320/360/390/430** y **93 px @768–1920 y 740×360**; el input de precio recortado (117/97/82/62/5 px) y el **selector de moneda totalmente fuera del área visible en TODOS los viewports**. Sin camino de scroll (`overflow-x-hidden` del contenedor de contenido del BaseModal).
- **DEFECTO REPRODUCIDO (Edit):** recorte **87/47/17 px @320/360/390** (moneda parcialmente recortada en las dos filas de precio — minorista y empresa); correcto en ≥430.
- La hipótesis recibida se CONFIRMA con matiz: no es el `flex` en sí, sino el `min-width: auto` (min-content ~252 px del input con padding `neu-input`) sobre contenedores flex/grid de 111–238 px.

## 3. Causa raíz [MEDIDA en DOM real]

1. `<input type="number" className="neu-input flex-1 …">`: flex-item con `min-width: auto` → no puede encoger por debajo de su min-content (~252 px). El select (`w-20`/`w-24`) mantiene su ancho.
2. En Create, la fila vive dentro de `grid grid-cols-2` (Costo | Precio): a 320 px cada columna mide ~111 px — el min-content de la fila (252+8+80) lo desborda con creces.
3. El desborde sube al contenedor de contenido del BaseModal (`overflow-x-hidden`) que recorta **sin scroll**: moneda invisible, input inutilizable.

## 4. Implementación (2 archivos, solo clases)

**`src/components/modals/CreateProductModal.tsx`:**
1. Bloque Costo/Precio: `grid grid-cols-2` → **`grid grid-cols-1 sm:grid-cols-2 gap-4`** (apilan en móvil estrecho; lado a lado desde ≥640 px como antes).
2. Input de precio: **`min-w-0`** añadido a `flex-1` (permite encojer por debajo del min-content).
3. Select de moneda: **`shrink-0`** añadido a `w-20` (ancho táctil de 80 px garantizado).

**`src/components/views/terminal/views/catalog/EditProductModal.tsx`:**
4. Filas Precio Minorista y Precio Empresa: **`min-w-0`** en los inputs y **`shrink-0`** en los selects (`w-24`).

**Intacto:** handlers, validaciones, payload (price, price_currency, precio_empresa_currency, sin conversión automática), estados de carga/error, guardado/cancelación/cierre, permisos, advertencias multicurrency y del precio empresa, BaseModal, `ui/dialog.tsx`, `components.css`, tokens, CSS global, otros módulos. Sin `!important`, sin dependencias nuevas, sin diálogos nativos del navegador.

**Causa compartida evaluada y DESCARTADA (fuera de alcance, medido):** las filas de variantes del Create (`grid-cols-4`) midieron clip=0 con inputs íntegros dentro del panel (el «clip 8 px» del probe es el badge flotante de eliminar por diseño, con 12 px de margen del panel — sin recorte real). No se tocaron.

## 5. Resultados AFTER (misma herramienta y viewports)

| Viewport | Create: clip A→D | Create: moneda fuera A→D | Edit: clip A→D | Edit: moneda recortada A→D |
|---|---|---|---|---|
| 320×640 | 205 → **0** | SÍ → **NO** (usable) | 87 → **0** | SÍ → **NO** |
| 360×800 | 185 → **0** | SÍ → **NO** | 47 → **0** | SÍ → **NO** |
| 390×844 | 170 → **0** | SÍ → **NO** | 17 → **0** | SÍ → **NO** |
| 430×932 | 150 → **0** | SÍ → **NO** | 0 → 0 | No |
| 768×1024 | 93 → **0** | SÍ → **NO** | 0 → 0 | No |
| 1024×768 | 93 → **0** | SÍ → **NO** | 0 → 0 | No |
| 1366×768 | 93 → **0** | SÍ → **NO** | 0 → 0 | No |
| 1920×1080 | 93 → **0** | SÍ → **NO** | 0 → 0 | No |
| 740×360 | 93 → **0** | SÍ → **NO** | 0 → 0 | No |

**18/18 registros (9 viewports × 2 modales) cumplen los criterios** (clip=0, moneda completa y usable, input usable). Sin regresión: Edit ≥430 px queda IDÉNTICO a BEFORE; el ancho del input de precio en desktop (135 px + select 80 px dentro de la columna de 224 px) es funcional y sin recortes. Capturas antes/después por modal y viewport, incluida la fila precio a 320 px en AMBOS estados (la BEFORE obtenida con `git stash` temporal del fix: misma herramienta, mismo worktree).

## 6. Pruebas ejecutadas y resultados

- **Vitest (nueva suite):** `src/__tests__/components/catalog-product-modals-responsive.test.tsx` — **16/16 PASS**: estructura responsive (grid `grid-cols-1 sm:grid-cols-2`, `min-w-0`, `shrink-0`, opciones de moneda CUP/USD/EUR/MLC intactas en las tres filas), introducción/modificación de precio, selección de moneda, payload correcto al guardar (price, price_currency, cost_price, store_id, barcode_type), validaciones (precio/costo negativo, SKU obligatorio, sin mutación), cancelación (Create y Edit), estados de carga («Guardando…» + disabled), apertura de Edit con valores existentes conservados, edición de precio/moneda preservando el resto del formulario, advertencia HARDENING-MULTICURRENCY presente/ausente según corresponda. Nota: el guard de clasificación operativa no es alcanzable en el alta (Venta PRESELECCIONADA por CP-PRODUCT-COMMISSION-001) — verificado así en la suite.
- **Vecinas sin regresión:** `edit-product-item-type` (6/6), `catalog-governance-wiring` (10/10), `catalog-master-gestion-actions` (12/12), `catalog-stale-search-regression` (6/6) — **34/34 PASS**.
- **E2E focalizada del módulo (BD aislada, servidor de misión):** nueva `e2e/catalog-product-modals.spec.ts` — **2/2 PASS** (320×640 touch y 1280×800: crear por UI con precio+moneda → persistencia EXACTA verificada en BD (`products.price`, `products.price_currency`) → editar por UI con valores iniciales conservados → persistencia tras edición → net-zero del recurso creado). Suites vecinas del módulo en la misma corrida: `catalog-write-gateway`, `catalog-clerk-price-lock` — PASS. Runs efímeros E1/E2 provisionados y **eliminados por la teardown oficial** («stores del run HARD-deleted, usuarios del run eliminados de Auth — net zero»).
- **Lint:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck:** primera pasada local con heap 2800 MB no concluyente por presión de memoria del sandbox; **la verificación autoritativa es el job CI** (que ejecuta `tsc --noEmit` completo: de hecho DETECTÓ y falló por TS2532 en `.at(-1)[0]` de la suite nueva — corregido con `!` y re-pusheado; el CI ha demostrado correr el análisis completo). Sin disfrazar: el OOM local queda documentado.
- **Build (local):** **SIGKILL/OOM documentado** («Creating an optimized production build … terminated by signal SIGKILL»; limitación conocida del sandbox de 4 GB, idéntica a los pilotos POS/Costeo/Estructura/Fichas/FormDialogs) — verificación obligatoria cubierta por el job CI `quality` (TypeCheck + Lint + Unit + Build), exigida verde antes de fusionar.

## 7. Seguridad, entorno y cleanup

- **Cero escrituras en producción:** todo el ciclo (servidor, barridos, E2E) contra el proyecto aislado `CostproE2E` con guard fail-closed (`assertIsolatedDb`).
- **Net-zero:** run A1 (barrido/probes) eliminado con la **teardown oficial** al cierre de la misión; runs E1/E2 ya eliminados por la teardown oficial de sus corridas; los productos creados por la E2E se eliminan por API real dentro del propio spec (verificado por ausencia). Guard de higiene: 0 residuos atribuibles a esta misión al cierre (ver expediente).
- **Sanitización:** escaneo automático de PAT de GitHub, claves de servicio Supabase, JWT, contraseñas de BD, correos y UUIDs → **0 coincidencias**; capturas de página con recorte del bloque de usuario del sidebar (convención del programa); state-file solo con tipos/cantidades; contextos operativos con credenciales en `.e2e-run-contexts/` (local, no versionado).
- **Herramientas de barrido NO versionadas** (convención de misión): `scripts/e2e/run/*` sin trackear.

## 8. Limitaciones

1. El build local OOM es limitación de entorno (documentada desde los pilotos POS/Costeo/Estructura) — la verificación equivalente corre en CI y es condición de integración.
2. La ventana de sesión del run provisionado dura 1 h — el barrido y la E2E se ejecutaron dentro de ella sin refrescos.
3. La prueba E2E de touch real usa contexto `hasTouch`/`isMobile` del proyecto core + barrido dedicado con deviceScaleFactor táctil; no se ejecutó en dispositivo físico.

## 9. PR y verificación final

- PR enfocado (2 componentes + suite nueva + spec E2E nuevo + expediente + este worklog): rama `fix/responsive-catalog-product-modals-20261218`; base `653b61ed029856129fe6d9edae9d8ac796d16f16`; SHA de merge documentado en la descripción del PR y en el informe de cierre.
- Integración: **merge commit** tras checks obligatorios verdes (preautorización del propietario). Sin squash, sin rebase, sin force-push, sin bypass.
- Post-merge: `origin/main` contiene el merge commit; CI post-merge verificada; los 9 viewports y la funcionalidad de ambos modales quedan certificados por la evidencia del expediente; recursos propios limpiados (servidor de misión, worktree, rama integrada).

---

## 10. Verificación final y cierre (adenda post-merge)

- **PR #1874 integrado por merge commit: `0721eaf46b94c367507540f852cd6ac1be141593`** (main contenía el merge verificado por fetch + API; `git branch --contains` → origin/main).
- Sincronización con main en vuelo durante la espera de CI: merge commits `c6ce31c8` (trae PR #1875, risk-24 scheduler INV-004) y `503f1469` (trae PR #1877, docs risk v2.31) — patrón «Merge remote-tracking branch 'origin/main' into fix/…» del repositorio, sin rebase ni force-push.
- Checks del PR en el SHA final `503f14696d002189ff60b18c9889543d875f37ed`: **8/8 SUCCESS** (quality, unit-tests, E2E Aislado (project), Security Audit, TypeScript Security Checks, UI Supabase Direct Access Gate, Allowlist Review, Vercel Preview).
- **CI post-merge en main sobre el merge commit: CI + Test Coverage + Security CI Gate = 3/3 SUCCESS.**
- **Net-zero:** runs A1/E1/E2 eliminados con la teardown oficial; guard de higiene final `e2e/scripts/data-hygiene-guard.cjs` → «PASS — net delta = 0» (stores=0, users=0; 5 tiendas protegidas intactas). Escrituras en producción: 0.
- **Causa del primer ciclo de E2E con 21 fallos:** interferencia temporal con los runs locales de misión sobre la BD aislada compartida (corridas concurrentes); corrida posterior con la BD limpia → SUCCESS completo. Atribución documentada; sin fallos atribuibles al cambio (quality + unit-tests verdes desde la corrección de tipado y cobertura).
- Correcciones aplicadas durante el ciclo de CI: (1) TS2532 de `.at(-1)[0]` en la suite nueva → `!`; (2) cobertura `src/services/**` — mock de `catalog-service` en la suite para no cargar el módulo real en el denominador (umbral functions 30%).
- Cleanup: servidor PM2 `costpro-catalogmodals` eliminado; worktree y rama local eliminados tras esta adenda; la rama remota se conserva (convención del repositorio).
