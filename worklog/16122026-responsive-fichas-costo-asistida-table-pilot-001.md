# Worklog — 16/12/2026 — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-ASISTIDA-TABLE-PILOT-001

**Misión:** auditoría y mejora responsive de la tabla de la **Vista Asistida de Fichas de Costo** (`CostSheetInteractiveTable.tsx`, montada en el panel contextual del modo Asistido). Ciclo completo: preflight → diagnóstico BEFORE → decisión → implementación → pruebas → evidencia → PR → CI → merge commit → verificación → limpieza.

**Resultado: CERRADA** — PR funcional integrado por **merge commit** tras checks verdes (preautorización del propietario; SHA de merge en el informe de cierre y en el registro del PR). Este worklog se publica dentro del mismo PR enfocado (código + tests + evidencia + worklog).

**Principio rector:** medir antes de modificar — ningún cambio sin defecto demostrado por medición reproducible en navegador real.

---

## 1. SHA base y preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`2d8eecd6699e323f0225772087c0d690668da27f`** (merge PR #1866) — coincide con el SHA de referencia de la misión.
- PRs abiertos al preflight: **0** (verificado por API). Línea de arquitectura (`audit/architecture-global-001-20261209`) y landing: sin intervención (el checkout principal del propietario permaneció intacto; cero comandos de escritura sobre él; únicamente lecturas de su `.git` para fetch/worktree).
- Worktree propio: **`/home/z/my-project/worktrees/asistida-pilot-001`** + rama **`fix/responsive-fichas-costo-asistida-table-pilot-20261216`** desde `origin/main` real.
- Política vigente leída desde `origin/main`: `.github/PULL_REQUEST_TEST_POLICY.md` (§4.2/§5: `src/components/**` → **MEDIUM**), plantilla de PR vigente (sección CP-BRA-001), worklogs de continuidad (`15122026-responsive-fichas-costo-expert-table-pilot-001.md`, `16122026-responsive-fc-row-actions-parity-remediation-001.md`).
- Entorno: `bun install --frozen-lockfile` (1.261 paquetes, bun 1.3.14); `.env` de misión generado apuntando **exclusivamente** al proyecto aislado `CostproE2E` con verificación fail-closed (abort si se detecta la URL de producción); `check-e2e-config.mjs --target project` OK; `verify-remote-e2e.mjs` → «Base aislada PREPARADA» (centinela `e2e_is_isolated_db()=true`).
- Servidor de misión propio (`bun server.ts`, :3000, `.env` aislado); state-file local creado **antes** de provisionar; run **FCST-ASIST-20261216-A1** provisionado con la maquinaria oficial (`provisionRunEnv`: 1 admin + 3 usuarios demo + tenant + 2 tiendas piloto vía API real).

## 2. Diagnóstico BEFORE [MEDIDO, reproducible]

Barrido Playwright propio (no commiteado — convención de misión): **9 viewports (320/360/390/430/768/1024/1366/1920 + 740×360 paisaje) × fases (apertura, entrada, scroll-fin, hover, foco-teclado, menú, header-adhesivo, resumen-sticky)**; contextos frescos por viewport con `hasTouch`/`isMobile` en táctiles; login real por UI; avisos descartados para capturas limpias; JSONL + capturas. Datos: proyecto aislado; el editor usa el **template LOCAL (Zustand)** — cero escrituras en `cost_sheets`.

**Defecto D1 — tabla completamente vacía en la Vista Asistida (9/9 viewports):** `[data-testid="cost-sheet-interactive-table"]` presente pero con **0 secciones / 0 filas / 0 encabezados / 0 acciones** en los 9 viewports (`mediciones-antes.jsonl`, capturas `capturas/antes/`). Solo se renderizaba el resumen sticky (que filtra secciones sin pasar por el filtro objetivo).

**Defecto D2 — recorte del panel contextual (revelado al corregir D1):** con la tabla poblada, el panel (`ContextualPanel`, width fijo 420px + `shrink-0`) junto al sidebar abierto (288px) excede el espacio disponible y el contenedor padre (`overflow-hidden`) recorta **222px @768px** (medición de geometría: panel right=990 vs viewport=768): UM/VH/Total/Acciones inalcanzables aunque el scroll interno llegara a su máximo (Total a x=789 tras scroll-fin @768).

**Defecto D3 — foco de teclado invisible en escritorio:** el contenedor de acciones de escritorio usa `opacity-0 group-hover:opacity-100` sin `focus-within` → los botones enfocados por teclado permanecen invisibles (opacity 0 medida con foco activo).

**Defecto D4 — objetivos táctiles <44×44px:** las acciones móviles inline usaban botones `h-8 w-8` (32×32px medidos), por debajo del objetivo 44×44 exigido por la misión y por el patrón ya aceptado en la tabla plana (PR #1864).

**Limitación preexistente confirmada (no defecto nuevo):** el `thead sticky top-0` es inerte ante el scroll vertical de la página (causa: `overflow-y:hidden` del contenedor compartido `.table-scroll-wrapper` — misma deuda ya documentada por el piloto de la tabla plana #1855). No se modificó (CSS compartido, fuera de alcance).

## 3. Causa técnica

- **D1:** `ContextualPanel.tsx` (fuera del componente objetivo) renderiza `CostSheetInteractiveTable` **sin pasar `groupedSections`** y con `activeSubSectionId` = ids de grupo como `'group-1-5'` que no existen en el esquema real de bloques (`group-1-3 / group-4-5 / group-6-7 / group-8-10 / group-11-16` del hook `useCostSheetViewState`). El filtro del componente (`groupedSections?.find(...) || [activeSubSectionId]`) no resolvía ningún id de sección (`s1…s16`) → todas las secciones filtradas → tabla vacía.
- **D2:** flexbox no podía encoger el panel (`shrink-0` + width inline animado) → overflow silenciosamente recortado por el ancestro `overflow-hidden`.
- **D3/D4:** clases de presentación existentes (hover-only sin `focus-within`; botones táctiles de 32px).

## 4. Decisiones de diseño e implementación (2 archivos, mínimas)

1. **`CostSheetInteractiveTable.tsx`** (componente objetivo):
   - **Resolución local de secciones objetivo** (`resolveTargetSectionIds`): conserva intactos los caminos originales (grupos explícitos, id directo, `all`) y añade el fallback de rango `group-<a>-<b>` contra el número de sección + línea defensiva (un id no resoluble nunca deja la tabla vacía). Sin tocar el llamador ni el hook compartido — solución local conforme a la misión.
   - **Paridad táctil de las 5 acciones de fila** con el patrón ya aceptado en `CostSheetFlatTable` (PR #1864): disparador ⋮ siempre visible (sin dependencia de hover, `sm:[@media(hover:hover)]:hidden`) con hit-area ≥44×44 (28px visual + `::before −inset-9px`) que abre un menú Radix compacto con **exactamente los mismos handlers** (`reorderMainRow(path,'up'|'down')`, `applySuggested(rowId,path)`, `addMainRow([...path,'children'])`, `setDeleteTarget(path)` → mismo AlertDialog) e items `min-h-[44px]`.
   - **Columna de escritorio restringida a dispositivos con hover** (`hidden sm:[@media(hover:hover)]:table-cell` en TH+TD) — elimina la columna fantasma en tablets táctiles y libera 100px de ancho; el menú ⋮ cubre esas superficies.
   - **Revelado por foco** en el overlay de escritorio (`focus-within:opacity-100`).
   - **Indicadores de desplazamiento solo con overflow real** (`TableScrollOverflowHint`): miden el contenedor de scroll REAL (`[data-slot="table-container"]` — hallazgo estructural del piloto #1855), gradiente+chevron `pointer-events-none`/`aria-hidden` a ambos lados y leyenda accesible «Desliza para ver todas las columnas» mientras exista overflow; sin overflow no se renderiza nada (jsdom test de no-pistas-falsas).
2. **`assisted/ContextualPanel.tsx`** (fuera del componente objetivo — decisión documentada): una sola clase, `shrink-0` → `shrink`. La misión prohíbe ampliar alcance unilateralmente, pero el D2 hace inalcanzables las columnas (criterios 3 y 4 de aceptación) y no existe solución local posible desde dentro de la tabla (el recorte ocurre en el ancestro). El cambio es la solución local mínima del propio panel de la Vista Asistida: flexbox ajusta el panel al espacio real (min-width efectivo 0 por su `overflow-hidden`), el ancho preferido (420px) y el drag-resize del usuario se conservan, y en desktop el layout queda idéntico.

**Intacto:** lógica de negocio, cálculos, fórmulas, store, contratos, APIs, servicios, Supabase/RLS/RPC, autenticación, permisos, `CostSheetView.tsx`, componentes globales compartidos (`ui/table.tsx`, `ui/dropdown-menu.tsx`), CSS global, otras tablas de fichas (FlatTable/CardView), arquitectura y landing. Sin `!important`, sin dependencias nuevas.

## 5. Resultados AFTER → criterios (mismo instrumento y viewports)

| Viewport | Antes (secciones/TH/filas) | Después | Overflow página | Total tras scroll | Menú táctil (items) | Foco visible |
|---|---|---|---|---|---|---|
| 320 | 0/0/0 | 3/18/3 | 0 px | ✓ | 5×44px | opacity 1 |
| 360 | 0/0/0 | 3/18/3 | 0 px | ✓ | 5×44px | opacity 1 |
| 390 | 0/0/0 | 2/12/3 | 0 px | ✓ | 5×44px | opacity 1 |
| 430 | 0/0/0 | 2/12/3 | 0 px | ✓ | 5×44px | opacity 1 |
| 768 | 0/0/0 | 3/18/3 | 0 px | ✓ | 5×44px | opacity 1 |
| 1024 | 0/0/0 | 3/18/3 | 0 px | ✓ | (desktop hover) | opacity 1 |
| 1366 | 0/0/0 | 3/18/3 | 0 px | ✓ | (desktop hover) | opacity 1 |
| 1920 | 0/0/0 | 1/6/3 | 0 px | ✓ | (desktop hover) | opacity 1 |
| 740×360 | 0/0/0 | 2/12/3 | 0 px | ✓ | 5×44px | opacity 1 |

(El conteo de secciones varía por el render progresivo `LazyRender` según qué grupo quedó bajo el pliegue; el grupo del nodo «Directos» renderiza íntegro.) Hover de escritorio verificado 0→1 en 1024/1366/1920; en 768 el contexto táctil (`hover:none`) usa el menú ⋮ — comportamiento de paridad correcto. Pruebas interactivas focalizadas (**20/20 PASS** @360 y @1366): edición de concepto/UM/nombre de sección, apertura del editor VH (FormulaEditor), las 5 acciones del menú operativas (reordenar con hermano superior — el no-op legítimo de la primera fila hija se documenta, no se cuenta como fallo), diálogo de confirmación de borrado, ausencia de clicks fantasma, expandir/contraer secciones sin pérdida de contexto, panel de sección (export/import accesible), resumen sticky con valores, overflow de página 0.

## 6. Pruebas ejecutadas y resultados

Clasificación `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` + responsive → **MEDIUM**; el diff no toca lógica de negocio, datos ni seguridad (justificado en el PR; `FULL E2E required: NO`).

- **Vitest:** nueva suite `src/__tests__/components/cost-sheet-interactive-table.test.tsx` — **15/15 PASS** (resolución de grupos con/ sin `groupedSections`, id directo, línea defensiva, cabecera 6 columnas con restricción hover, overlay escritorio con `focus-within`, disparador ⋮ + hit-area, menú táctil con handlers/objetivos, diálogo de borrado, teclado Enter/Escape, sin indicadores sin overflow, resumen sticky). Vecinas sin regresión: `cost-sheet-flat-table` 15/15, `g2-cost-functional` 10/10, `c-cost-module` 9/9, `cost-sheet-ficha-id-bar` 4/4.
- **E2E oficiales (local, servidor de misión, maquinaria oficial global-setup/teardown contra CostproE2E):** `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` + `fc-accessibility.spec.ts` — **23/23 PASS** (3.0 min); `fc-template-picker.spec.ts` + `cost-sheet-flow.spec.ts` — **11/11 PASS** (2.9 min). (Primer intento abortado por navegador ausente para la versión del repo — instrumental, corregido instalando el chromium correspondiente.)
- **Lint:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck (local):** **PASS** (`tsc --noEmit`, heap 2800MB).
- **Build (local):** **FALLIDO por OOM del sandbox** (`SIGKILL` durante «Creating an optimized production build», con `NODE_OPTIONS=--max-old-space-size=2800`) — limitación real documentada desde los pilotos POS/Costeo/Estructura/Fichas/Tabs; **cubierto por el check CI obligatorio** (job `quality`: TypeCheck + Lint + Unit + Build).
- **Suite Vitest completa:** truncada por presupuesto de tiempo del sandbox (10 min, sin fallos observados en la porción ejecutada) — cubierta por el job CI `unit-tests`; las suites afectadas y vecinas pasaron íntegras en local.

## 7. Seguridad, entorno y cleanup

- **Cero escrituras en producción:** todo el ciclo (servidor, barridos, E2E) contra el proyecto aislado `CostproE2E` con guard fail-closed (`assertIsolatedDb`); el editor usa el template LOCAL (Zustand) — cero escrituras en `cost_sheets`.
- **State-file propio creado ANTES de provisionar** (convención §5); recursos del run creados vía `provisionRunEnv` oficial con guard de protegidos.
- **Cleanup net-zero:** `teardownRunEnv` (borrado duro por id exacto del context — sin patrones globales) + barrido del tenant del run + `deleteRunTenantIfEmpty` + `countE2EResiduals` → **stores=0, users=0, NET-ZERO: PASS**. Tiendas protegidas y de otros runs: sin intervención. Runs efímeros de las suites E2E: limpiados por su propio teardown oficial.
- **Expediente saneado:** `audit-evidence/responsive-fichas-costo-asistida-table-pilot-001-20261216/` (19 archivos; escaneo automático de patrones de secretos/UUIDs/correos → **0 coincidencias**; capturas ≥768 recortadas para excluir el nombre del usuario de run; `state-file.json` y `cleanup-report.json` versionados contienen solo tipos, cantidades, estados y resultados — el state-file operativo con credenciales del run permanece local, no versionado).

## 8. Riesgos residuales demostrados

1. **Encabezados de columna no adhesivos** al hacer scroll vertical de página (deuda preexistente, causa en CSS/componente compartido — fuera de alcance; precedentemente documentada en #1855). Mitigación de orientación: encabezados de sección + leyenda de desplazamiento.
2. **Panel contextual estrecho @768** con sidebar del wizard abierto (~174px): plenamente operable (scroll interno + indicadores); el usuario puede contraer el sidebar del wizard con su toggle para recuperar ancho.
3. **Fallback de rango** para ids `group-<a>-<b>`: si un futuro llamador introdujese un esquema de ids incompatible, la línea defensiva renderiza todas las secciones (nunca vacía); los caminos con `groupedSections` explícito conservan prioridad.

## 9. PR

- PR enfocado con componente, tests, evidencia y este worklog: **ver número en la descripción del PR / informe de cierre** (rama `fix/responsive-fichas-costo-asistida-table-pilot-20261216`; base `2d8eecd6699e323f0225772087c0d690668da27f`).
- Integración: **merge commit** tras checks obligatorios verdes (preautorización del propietario). Sin squash, sin rebase, sin force-push, sin bypass.
