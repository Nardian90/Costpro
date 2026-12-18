# Worklog — 18/12/2026 — ADNEGOCIO-RESPONSIVE-UX: PURCHASE-ORDER-CREATE-MODAL-MOBILE-LEGIBILITY-PILOT-001

**Misión:** corregir los problemas demostrados de legibilidad y adaptación móvil del modal **«Nueva Orden de Compra»** del módulo Órdenes de Compra (`src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx`): desbordamiento horizontal interno (56 px @320 / 16 px @360), 6/10 campos editables con `font-size` <16 px y botón «Agregar Item» de ~34 px — hallazgos del barrido FORMS & DIALOGS PILOT 001 (`audit-evidence/forms-dialogs-pilot-001-20261217/diagnostico/sweep-forms-dialogs.jsonl`, flujo `dialog:po-new`). Piloto focalizado de presentación, medido antes y después; no es una reforma del módulo de compras.

**Resultado: CERRADA** — PR funcional integrado por **merge commit** tras checks verdes (preautorización del propietario; SHA de merge en la descripción del PR y en el informe de cierre). Este worklog se publica dentro del mismo PR enfocado (código + tests + evidencia).

**Principio rector:** medir antes de modificar — ningún cambio sin defecto demostrado por medición reproducible en navegador real con contextos táctiles.

---

## 1. SHA base y preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`913bf6ce75188e23f1e2ab8b321c58d8dabffb83`** (merge PR #1878, cierre catalog-modals). El SHA de referencia de la misión coincide exactamente con la punta real de `main` al comenzar.
- PRs abiertos al preflight: **1** (#1879 `arch/gw-f6b-catalog-20261219`, otra misión) — sin intervención; verificada su no interferencia (no toca Órdenes de Compra). Si `main` avanza durante el ciclo, sincronización por merge commit según convención.
- El checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio heredado) **permaneció intacto** — cero comandos de escritura sobre él (solo lecturas de su `.git` para fetch/worktree).
- Worktree propio: **`/home/z/my-project/worktrees/po-create-modal-pilot-001`** + rama **`fix/responsive-po-create-modal-20261218`** desde `origin/main` real (base registrada arriba).
- Obligatorio leído desde `origin/main`: `worklog/12122026-responsive-diagnostic-001.md`, `worklog/17122026-responsive-forms-dialogs-pilot-001.md`, `worklog/18122026-responsive-catalog-product-modals-pilot-001.md`, `.github/PULL_REQUEST_TEST_POLICY.md`, plantilla vigente de PR y el expediente `audit-evidence/forms-dialogs-pilot-001-20261217/` (hallazgo heredado del modal «Nueva OC»).
- Política aplicada: `src/components/**` responsive → **MEDIUM** (sin lógica de negocio, datos ni seguridad; `FULL E2E required: NO` — justificado en el PR).
- Entorno: `bun install --frozen-lockfile` (1.261 paquetes, bun 1.3.14 EXACTO); servidor de misión propio (PM2, worktree propio, puerto 3000) con `.env` **exclusivamente contra el proyecto aislado `CostproE2E`** (`check-e2e-config.mjs --target project` OK; `verify-remote-e2e.mjs` → «Base aislada PREPARADA», centinela `e2e_is_isolated_db()=true`). Run `PO-MODAL-20261218-A1` provisionado con la maquinaria oficial (`provisionRunEnv`) **tras crear el state-file** (convención: creado ANTES de provisionar).

## 2. Diagnóstico BEFORE [MEDIDO, reproducible]

- Barrido Playwright propio (herramienta NO versionada, convención de misión: `scripts/e2e/run/sweep-po-modal.mts`): **9 viewports (320/360/390/430/768/1024/1366/1920 + 740×360 paisaje)**, contextos táctiles reales (`hasTouch`/`isMobile`, DPR) y de escritorio, login real por sesión del run + banner de cookies descartado (convención `session.fixture`). Métricas por registro: rect del diálogo, `scrollWidth`/`clientWidth` del contenido, desbordamiento con **bounding boxes y cadena de contenedores** de la fila responsable, `font-size` computado de los **10 campos** (id/tipo/etiqueta/rect), dimensiones de botones táctiles, alcanzabilidad de cada campo por scroll real (rueda + scrollIntoView con verificación de contención), footer sticky, 1 vs 3 artículos, estado de carga de la sugerencia, cancelación. JSONL + capturas en `audit-evidence/purchase-order-create-modal-mobile-legibility-pilot-001-20261218/`.
- Acceso al modal por **ruta legítima de usuario**: botón «Nueva OC» del header de la vista → diálogo «Nueva Orden de Compra». **Los 9 viewports quedaron medidos** (768 tablet incluido expresamente).
- **DEFECTO REPRODUCIDO (desbordamiento):** contenido del diálogo `scrollWidth` 342 vs `clientWidth` 286 @320 → **56 px recortados por `overflow-x-hidden` del BaseModal sin scroll de usuario**; 16 px @360; 0 px desde 390 (incl. 740×360). **Causa probada con geometría:** solo sobresalen el grupo de acción de la tarjeta «Sugerir OC Inteligente» (`flex items-center gap-2 shrink-0`, 300 px) y su botón Sugerir (118 px): píldora de presupuesto (input `w-32`) + Sugerir ≈ 300 px sobre una línea de ~206 px disponible @320; `shrink-0` impide encoger y el `flex-wrap` del contenedor no rompe un grupo atómico. Con 3 artículos el desborde es idéntico (los items apilan en `grid-cols-1` móvil).
- **DEFECTO REPRODUCIDO (legibilidad):** 6/10 campos con `font-size` 14 px en **todos** los viewports — Presupuesto (`w-32 text-sm`) + Nombre/SKU/Cantidad/Costo/UM de artículo (`neu-input w-full text-sm`); los 4 campos superiores ya tienen 16 px heredado (`neu-input`).
- **DEFECTO REPRODUCIDO (táctil):** «Agregar Item» 34 px de alto (único control del modal <40 px junto al par del footer, cuya forma no se altera por exigencia de la misión).
- Sin defecto adicional: 10/10 campos alcanzables por scroll real (contenedor vertical funciona: rueda Δ400 px @320), footer sticky siempre visible, «Cancelar» cierra en los 9 viewports. La sugerencia inteligente es **sincrónica** (sin estado de carga sostenido medible — verificado por muestreo a 40 ms).
- Capturas BEFORE de los 9 viewports + 3 capturas dedicadas de la fila Presupuesto/Sugerir (320/360/740×360) obtenidas con `git stash` temporal del fix — misma herramienta, mismo worktree.

## 3. Causa raíz [MEDIDA en DOM real]

1. Grupo de acción de la tarjeta de sugerencia: píldora de presupuesto (`px-3` + icono + input `w-32` ≈ 174 px) + gap + botón «Sugerir» (118 px) con `shrink-0` → ancho atómico 300 px.
2. La línea disponible a 320 px es ~206 px (diálogo 288 − `p-6` del contenido − `p-4` de la tarjeta): el grupo desborda 98 px a nivel de tarjeta y **56 px a nivel del contenedor de contenido** (los 42 px restantes quedan bajo el borde interno del bloque título que ya ocupa la línea).
3. El contenedor de contenido del BaseModal (`overflow-x-hidden`) recorta **sin scroll**: botón Sugerir fuera del área visible y píldora cortada @320–360.

## 4. Implementación (1 archivo, solo clases)

**`src/components/views/terminal/views/purchase_orders/PurchaseOrdersView.tsx`** (10 líneas, ninguna de lógica):
1. Grupo Presupuesto+Sugerir: `flex items-center gap-2 shrink-0` → **`flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:shrink-0`** — apila en móvil (píldora y botón a ancho completo, targets ≥44 px) y conserva la fila compacta idéntica desde ≥640.
2. Píldora de presupuesto: **`w-full sm:w-auto`**; input de presupuesto: `w-32 text-sm` → **`w-full min-w-0 text-base lg:text-sm sm:w-32`**.
3. Los 5 campos de artículo (Nombre/SKU/Cantidad/Costo/UM): `text-sm` → **`text-base lg:text-sm`** — ≥16 CSS px en todos los contextos móviles/táctiles de la matriz (<1024 px); diseño de escritorio ≥1024 intacto (14 px restaurado en `lg`). Criterio del breakpoint: la banda táctil de la app (teléfonos, tablet 768, paisaje 740×360) es <1024; 1024/1366/1920 son portátil/escritorio.
4. «Agregar Item»: **`min-h-[40px]` local** (34→40 px, alineado con el Close del diálogo) sin tocar `SecondaryButton` compartido ni el diseño del footer.

**Intacto:** handlers, `cleanItems` y payload, validaciones («Indica el proveedor», «Agrega al menos un item», qty>0/cost>0), sugerencia inteligente (criterios, presupuesto, toasts), estados de carga/error, prevención de doble envío, cancelación/cierre, permisos, store, BaseModal, `ui/dialog.tsx`, `atomic/index.tsx`, `components.css`, tokens, CSS global, tabla/listado de OC, modal de detalle, recepciones/inventario/otros módulos. Sin `!important`, sin dependencias nuevas, sin scroll horizontal añadido.

## 5. Resultados AFTER → criterios (misma herramienta y viewports)

| Viewport | Desborde 1/3 items A→D | Campos <16 px A→D | «Agregar Item» A→D | Alcanzables |
|---|---|---|---|---|
| 320×640 | 56 → **0** (1 y 3 items) | 6 → **0/10** | 34 → **40 px** | 10/10 → 10/10 |
| 360×800 | 16 → **0** | 6 → **0/10** | 34 → **40 px** | 10/10 |
| 390×844 | 0 → 0 | 6 → **0/10** | 34 → **40 px** | 10/10 |
| 430×932 | 0 → 0 | 6 → **0/10** | 34 → **40 px** | 10/10 |
| 768×1024 (tablet) | 0 → 0 | 6 → **0/10** | 34 → **40 px** | 10/10 |
| 1024×768 | 0 → 0 | 6/10 (escritorio preservado) | 34 → **40 px** | 10/10 |
| 1366×768 | 0 → 0 | 6/10 (escritorio preservado) | 34 → **40 px** | 10/10 |
| 1920×1080 | 0 → 0 | 6/10 (escritorio preservado) | 34 → **40 px** | 10/10 |
| 740×360 paisaje | 0 → 0 | 6 → **0/10** | 34 → **40 px** | 10/10 |

Grupo Presupuesto/Sugerir en escritorio (≥768): 300 px, idéntico a BEFORE. Input de presupuesto @320: 157 px a 16 px (antes 128 px recortado en grupo desbordado). Capturas AFTER comparables en los 9 viewports + fila Presupuesto/Sugerir antes/después. Criterios de aceptación: **todos true** (`resumen-por-viewport.json → aceptacion`).

## 6. Pruebas ejecutadas y resultados

Clasificación `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` + responsive → **MEDIUM** (sin lógica de negocio, datos ni seguridad; `FULL E2E required: NO` — justificado en el PR).

- **Vitest (nueva suite):** `src/__tests__/components/po-create-modal-responsive.test.tsx` — **18/18 PASS**: estructura responsive (grupo/píldora/presupuesto/textos de artículo/Agregar Item/grid sm:grid-cols-12 intacto), apertura por flujo real con los 10 campos, proveedor texto libre + datalist (supplier_id null/`sup-1`), N° OC/fecha/notas/presupuesto editables, agregar/eliminar artículos con reindexado, total Σ qty×costo, **payload exacto** del borrador, guards (proveedor, items), cancelación y cierre con X sin mutación, estado de carga («Guardando...» + disabled), sugerencia sin analítica (botón deshabilitado — guard de UI) y con analítica mínima (reemplaza items — comportamiento preexistente). Mocks con la misma autoridad que las suites vecinas; `@/lib/legal/sc201` mockeado para no cargar el grafo PDF en el denominador de cobertura.
- **Vecinas sin regresión:** `accounts-payable-navegacion` (7), `accounts-cxc-cxp-estados` (9), `clientes-proveedores-view` (6), `reception-details-modal-rate-lock` (5), `reception-details-modal-currency` (8), `reception-preview-modal` (5), `useSuppliers-proveedores-001` (15) — **55/55 PASS** (73/73 con la nueva).
- **E2E focalizada del módulo (BD aislada, servidor de misión, maquinaria oficial):** nueva `e2e/purchase-order-create.spec.ts` — **4/4 PASS**: (1) 320×640: sin desborde (overflow interno **0 px** verificado en DOM), 2 artículos completados, **estado de carga real** (POST interceptado → «Guardando...» + disabled, sin filas antes del release), contrato actual de creación documentado (ver hallazgo preexistente), cancelación en 320 y 1280 sin filas, y **contraste de contrato de API**: creación con `product_id` → 201 + persistencia exacta (`purchase_orders.status=draft`, `total_amount=33`, 2 ítems con qty/costo/UM exactos) + net-zero por id exacto; (2–4) cancelación y escritorio sin regresión. Runs efímeros E1–E4 provisionados y **eliminados por la teardown oficial** («stores del run HARD-deleted, usuarios del run eliminados de Auth — net zero»).
- **Hallazgo preexistente (fuera de alcance, con evidencia):** la creación de borrador por UI está **rota en `origin/main` ANTES de este piloto** — `POST /api/purchase-orders` exige `product_id` por ítem (v2.24.0 `fffdfd952` / contratos Zod `a4682b20b`) y el payload del modal (`cleanItems`) nunca lo envía (sin selector de producto) → 400 «Item inválido: product_id requerido». Reproducido por sonda directa contra la BD aislada (`sonda-api-contrato.json`): payload del modal → **400**; mismo payload con `product_id` → **201** + borrador persistido. Corregirlo exige tocar payload/validaciones/contrato de datos — **excluido por la misión**; registrado para misión futura. No atribuible a este PR (diff solo de clases; verificado por git log de ambos archivos).
- **accessibility.spec.ts** (requisito de la fila `src/components/**` de la política): **3/3 PASS** (run E4).
- **Lint:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck (local):** **PASS** (`tsc --noEmit`, exit 0, heap 2800 MB).
- **Build (local):** cubierto por el job CI `quality` (TypeCheck + Lint + Unit + Build) — la limitación de OOM del sandbox para builds locales está documentada desde los pilotos POS/Costeo/Estructura/Fichas/FormDialogs/CatalogModals; la verificación obligatoria se completa en CI.

## 7. Seguridad, entorno y cleanup

- **Cero escrituras en producción:** todo el ciclo (servidor, barridos, sondas, E2E) contra el proyecto aislado `CostproE2E` con guard fail-closed (`assertIsolatedDb`); el proyecto de producción nunca conectado.
- **Net-zero:** run A1 eliminado con la **teardown oficial** al cierre del barrido/sonda (id exacto del context file); runs E1–E4 ya eliminados por la teardown oficial de sus corridas; la OC de la sonda y la de contraste del spec se eliminaron por id exacto dentro de cada prueba (verificado por ausencia). Guard de higiene final: **«PASS — net delta = 0»** (stores=0, users=0; 5 tiendas protegidas intactas). Reporte en `cleanup-report.json`.
- **Expediente saneado:** escaneo automático de patrones de secretos (PAT de GitHub, claves de servicio de Supabase, JWT, contraseñas de BD), correos y UUIDs → **0 coincidencias**; capturas del elemento diálogo (sin bloque de usuario del sidebar); `state-file.json` con solo tipos/cantidades; contextos operativos con credenciales en `.e2e-run-contexts/` (local, no versionado).
- **Herramientas de barrido/sonda NO versionadas** (convención de misión): `scripts/e2e/run/*` permanecen sin trackear.

## 8. Limitaciones y hallazgos residuales

1. **Defecto funcional preexistente (fuera de alcance):** creación de borrador por UI rota en main (payload del modal sin `product_id` vs validación de ruta) — ver §6; requiere misión propia (selector de producto en ítems o revisión de la validación con trazabilidad CP-BRA).
2. El build local OOM es limitación de entorno (documentada desde los pilotos anteriores) — la verificación equivalente corre en CI y es condición de integración.
3. Etiquetas de sección en `text-[10px]`/`text-xs` (micro-caps ADNegocio) sin cambio: la misión exige ≥16 px en los **campos editables**; alterar la tipografía de etiquetas sería rediseño, no fix medido.
4. Los botones del footer (36 px) y Close (40 px) no se alteran: la misión fija solo «Agregar Item» como objetivo táctil evaluable y prohíbe alterar el diseño del footer.
5. La prueba E2E de touch real usa contextos `hasTouch`/`isMobile` de Chromium; no se ejecutó en dispositivo físico.

## 9. PR y verificación final

- PR enfocado (1 componente + suite nueva + spec E2E nuevo + expediente + este worklog): rama `fix/responsive-po-create-modal-20261218`; base `913bf6ce75188e23f1e2ab8b321c58d8dabffb83`; SHA de merge documentado en la descripción del PR y en el informe de cierre.
- Integración: **merge commit** tras checks obligatorios verdes (preautorización del propietario). Sin squash, sin rebase, sin force-push, sin bypass.
- Post-merge: `origin/main` contiene el merge commit; CI post-merge verificada; los 9 viewports y la funcionalidad del modal quedan certificados por la evidencia del expediente; recursos propios limpiados (servidor de misión, worktree, rama local).
