# Worklog — 15/12/2026 — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PILOT-001

**Misión:** sexto piloto del programa Responsive & UX — mejora responsive de la **tabla del modo Experto de Fichas de Costo** (`CostSheetFlatTable.tsx`, herramienta de trabajo tipo hoja de cálculo): las cinco columnas consultables en móvil, tablet y escritorio, TOTAL siempre alcanzable, sin perder selección, edición, teclado, copiar/pegar ni redimensionamiento de columnas. Ciclo completo: preflight → diagnóstico BEFORE → selección de solución → implementación → AFTER → pruebas → PR funcional → merge commit → PR documental → merge commit → verificación de main → limpieza.

**Resultado: CERRADA** — PR funcional **#1855** fusionado por merge commit **`d3662bd4425343bc81742837e151ae0e4ba65783`** (8/8 checks SUCCESS sobre el head `7bef3827e07d3946e0128099cdc4a76dafec91e3`, incluido E2E Aislado SUCCESS tras re-run del intento 1 por fallo transitorio en un spec ajeno al diff — acreditado contra baseline); `main` verificada tras el merge; este worklog se publica mediante PR documental independiente con merge commit tras checks verdes (patrón #1842/#1847/#1850/#1853).

**Principio rector aplicado:** la tabla es una herramienta tipo Excel — primero se preservó su capacidad de selección, edición, teclado y cálculo; después se hizo verdaderamente utilizable en pantallas pequeñas.

---

## 1. Preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`a7b13d04c03fda634fc0bf9222ca53115ad13371`** (merge PR #1851) — coincide con el SHA de referencia de la misión; usado como base real del worktree. (Nota: durante la verificación del PR, main avanzó por los merges #1848 y #1854 → sincronización con merge normal, §9.)
- PRs abiertos al preflight: **solo #1848** (landing cinematográfica, misión independiente) — **no tocado** en todo el ciclo (ya fusionado por terceros antes del cierre). #1849/#1850/#1852/#1853 confirmados MERGED y contenidos en la punta de main.
- Checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio ajeno): **intacto durante toda la misión** (cero comandos de escritura sobre él; una única lectura de su `.git` para worktree list/fetch). Rama de arquitectura y su trabajo: sin intervención.
- Worktree propio: **`/home/z/my-project/costpro-fctable-wt`** + rama **`fix/responsive-fichas-costo-expert-table-pilot-20261215`** creados desde `origin/main` real (`a7b13d04c`).
- Worklogs de continuidad leídos (desde `origin/main`): `12122026-responsive-diagnostic-001.md` (#1831), `14122026-responsive-costeo-pilot-001.md`, `14122026-responsive-estructura-costo-pilot-001.md` (#1846), `14122026-responsive-fichas-costo-pilot-001.md` (#1849 — documentó los defectos de esta tabla como deuda: «TOTAL no visible @360-390; solo 2/5 columnas @768; 4/5 @1024; requiere misión dedicada por colgroup/resize/selección/teclado»), `15122026-responsive-fichas-costo-tabs-pilot-001.md` (#1852). Política vigente leída: `.github/PULL_REQUEST_TEST_POLICY.md` (§4.2 MEDIUM para `src/components/**`), `e2e/SCENARIO-INVENTORY.md` (denominador), `.github/pull_request_template.md` (sección CP-BRA-001).
- CI/E2E en curso al preflight: ninguno (últimos runs de main y #1848: SUCCESS). Procesos: sandbox sin procesos de otras misiones; PM2 sin instancias previas (arrancadas desde cero por esta misión).
- Entorno: `bun install --frozen-lockfile` en el worktree (1.261 paquetes, bun 1.3.14); `.env` de misión generado desde cero apuntando **exclusivamente** al proyecto aislado `CostproE2E` (`lguovmvrozxgssupkwpf`, verificación fail-closed con abort si se detecta la URL de producción); validación oficial `check-e2e-config.mjs --target project` OK + `verify-remote-e2e.mjs` → «Base aislada PREPARADA» (centinela `e2e_is_isolated_db()=true`).

## 2. Diagnóstico BEFORE [MEDIDO, reproducible]

Barrido Playwright propio (`/home/z/my-project/scripts/fctable-sweep.mts`, no commiteado — convención de la misión anterior): **8 viewports (360/390/430/768/1024/1366/1920 + paisaje 740×360) × 7 escenarios = 56 mediciones por fase**, contextos frescos por viewport (sin contaminación de estado persistido), login real por UI con el usuario del run aislado, navegación determinista `/?view=cost-sheets&tab=main` (el modo Experto + `layoutMode='table'` son valores por defecto NO persistidos — entrada determinista a la tabla plana), clicks por JS nativo para no auto-desplazar el scrollport, JSONL raw + normalizado + capturas fullPage/clips. Datos: proyecto aislado CostproE2E, run **FCST-FCTAB-20261215-A1** (1 admin + tenant + tienda vía API real, state-file registrado); el editor Experto usa el **reinicioTemplate LOCAL** (Zustand) — cero escrituras en `cost_sheets`.

**Hallazgo estructural (sonda DOM):** el contenedor de `role="grid"` tiene DOS wrappers de scroll anidados — el `.excel-scroll` del componente (con su CSS de scrollbar de 6px) **nunca scrollea** porque el componente compartido `Table` (`src/components/ui/table.tsx`, endurecido por misiones previas) añade el wrapper real `[data-slot="table-container"]` (clase `.table-scroll-wrapper`, `overflow-x:auto !important`, `padding-right:2rem`) y el CSS compartido `.data-table { width:max-content !important; min-width:100% }` anula el `w-full table-fixed` del componente. Consecuencias: el CSS de scrollbar `.excel-scroll` es código muerto y el modelo de anchos que el componente declara no es el que el navegador aplica.

**Defectos medidos (raw final `before/raw-2026-12-15T17-08-29-799Z.jsonl`; una primera pasada con el instrumento equivocado —medía `.excel-scroll`— fue corregida; ambos raw se conservan como evidencia):**

| Viewport | Overflow real | Columnas visibles (entrada) | TOTAL en la entrada | CONCEPTO | Indicador/scrollbar |
|---|---:|---|---|---|---|
| 360 | 234 px | No.+CONCEPTO(0px)+UM+VH+TOTAL(parcial) | 48 px ocultos | **0 px — invisible** | ninguno |
| 390 | 196 px | ídem | fuera de vista | **0 px — invisible** | ninguno |
| 430 | 156 px | ídem | parcialmente visible | **0 px — invisible** | ninguno |
| 768 | 350 px | **2/5** (No.+CONCEPTO) | 317 px ocultos | 384 px OK | ninguno |
| 1024 | 126 px | 4/5 | 93 px ocultos | 384 px OK | ninguno |
| 1366 | 0 | 5/5 | visible | 600 px | — |
| 1920 | 0 | 5/5 | visible | 724 px | — |
| 740×360 | 122 px | 4/5 | 90 px ocultos | 384 px OK | ninguno |

- **Causa raíz del colapso de CONCEPTO (<640px):** `@media (max-width:639px) .data-table { width:100% !important }` (components.css, compartido) + colgroup con 370px de anchos explícitos > contenedor → en `table-fixed` la columna auto (CONCEPTO) se aplasta a **0px** y el texto queda clipped por el span `truncate`; el `min-w-[180px]` de las celdas es ignorado por el navegador en ese régimen (verificado empíricamente). Captura `before/clips/entry-360.png`: filas sin nombre de concepto.
- **TOTAL fuera de vista en la entrada** @360/390/768/1024/740×360 (medidas exactas arriba) — alcanzable solo con un scroll que nadie puede descubrir (sin scrollbar visible — 0px medidos, scrollbars overlay — y sin indicador).
- `pageOverflowX=0` en 56/56 (el defecto vive en contenedores internos, no desborda la página).
- Mecánica intacta y correcta: `scroll-end` sobre el wrapper real revela TOTAL en 8/8; teclado (`End`/flechas) revela la celda activa en 8/8 (`scrollIntoView` del §3B funciona); rangos Shift+flechas funcionan (observación preexistente: la celda activa deduplica el tinte de rango vía twMerge).
- Anchos personalizados persistidos se aplican correctamente (90/120/200/200 aplicados en 8/8) — el mecanismo `costpro-fc-col-widths-v1` estaba sano.

## 3. Selección de la solución

Opciones evaluadas contra las mediciones:
- **A. Scroll horizontal mejorado** (elegida, con congelación visual descartada): el mínimo realista de las 5 columnas (No.55 + CONCEPTO 180 + UM 65 + VH 120 + TOTAL 130 = 550px + sobrecarga del algoritmo) **excede el ancho disponible @360-768** (290-426px útiles): el scroll es inevitable y se decide hacerlo evidente y controlable. La «congelación visual de CONCEPTO» se descartó: `sticky-column-1` (columna No.) es CSS compartido y congelar CONCEPTO exigiría tocar CSS global (prohibido) o sticky por celda que interferiría con el anillo de selección y el revelado por teclado (`inline:'nearest'` puede ocultar la activa tras la columna congelada).
- **B. Densidad progresiva** (parcial, integrada): VH header con salto de línea (su texto nowrap elevaba la columna a 141px en el régimen `max-content`); acciones de fila en overlay flotante (ocupaban ~100px de flujo y elevaban el piso de min-content de CONCEPTO; en táctil <sm ya eran inalcanzables por ser hover-only). No se comprimen nombres/imports: el piso de CONCEPTO es 180px (el mismo `min-w-[180px]` que ya declaraba el diseño).
- **C. Vista tarjeta**: no se fuerza el cambio de modo del usuario; el mecanismo de selección grid/flat (`CostSheetActionsPanel`/Nav → `layoutMode`) no se toca.

## 4. Implementación (1 archivo funcional, solo presentación)

`src/components/views/terminal/views/cost_sheet/CostSheetFlatTable.tsx` (+122/−14):

1. **CONCEPTO nunca colapsa** — nuevo estado `labelWidth` medido: `max(180, anchoDeContenidoReal − sumaDeColumnasFijas − sobrecarga(24))` (sobrecarga calibrada empíricamente contra el régimen `max-content` de Chrome); el `<col>` de CONCEPTO pasa de sin-ancho a ancho explícito y las celdas (th+td) llevan `max-width` igual al valor — en anchos con espacio la columna llena el resto (desktop idéntico: 0 overflow @1024/1366/1920) y en estrechos mantiene el piso con la tabla desplazable e íntegra. La medición usa un `ResizeObserver` sobre el contenedor con fallback a `window.resize` (guard jsdom) y recalcula con cada cambio de anchos persistidos.
2. **Indicadores de desplazamiento solo con overflow real** — estado `railState {canLeft,canRight}` medido sobre el wrapper REAL (`[data-slot="table-container"]`: scrollLeft/scrollWidth/clientWidth) en montaje, resize, scroll y cambios de anchos; gradiente + chevron `pointer-events-none`/`aria-hidden`/`data-testid="fc-table-scroll-left|right"` posicionados sobre el bloque que contiene al wrapper; **leyenda accesible** «↔ desliza para ver todas las columnas» en la barra de stats solo mientras exista overflow.
3. **Header VH con wrap** (`whitespace-normal`) para que su max-content no expanda la columna.
4. **Acciones de fila en overlay flotante** (absolute + bg-card) en vez de inline: misma revelación por hover, cero ocupación de flujo; `hidden sm:flex` — en táctil <sm ya eran inalcanzables (hover-only), se gana ese espacio para el concepto.
5. **Guard jsdom de `scrollIntoView`** en `focusCellDom` (patrón del piloto de tabs #1852).

**Intacto:** `FC_COLUMNS` (5 columnas y orden), `EDITABLE_FIELDS`, selección por clic/doble clic, rangos Shift+flechas, teclado (flechas/Tab/Home/End/Enter/F2/Escape), Ctrl+C/V TSV y sus guards, `ColResizeHandle` y persistencia `costpro-fc-col-widths-v1` con mínimos/máximos, `FormulaEditor`, expandir/contraer secciones y filas, navegación a anexos, acciones de sección, importación de secciones, Precio de Venta Sugerido sticky, header sticky (inerte como en main, documentado como deuda), `sticky-column-1` compartida, labels/ARIA del grid. Sin `!important`, sin CSS global, sin dependencias nuevas, sin segunda tabla.

## 5. Métricas AFTER → criterios de aceptación (mismo barrido/protocolo)

| Viewport | Antes → Después (overflow real / CONCEPTO / TOTAL en entrada) | Indicadores |
|---|---|---|
| 360 | 234px → **261px** (5 columnas íntegras a sus anchos reales) / **180px legible** (antes 0px invisible) / TOTAL alcanzable con scroll | derecha al entrar; izquierda al final ✓ |
| 390 | 196px → **223px** / **180px** / alcanzable | ídem ✓ |
| 430 | 156px → **183px** / **180px** / alcanzable | ídem ✓ |
| 768 | 350px → **217px** / 210px / alcanzable (scroll 217px con pista visible) | ídem ✓ |
| 1024 | 126px → **0px** / 265px / **TOTAL visible de entrada** | sin indicadores (sin overflow) ✓ |
| 1366 | 0 → 0 / 612px / visible | — ✓ |
| 1920 | 0 → 0 / 737px / visible | — ✓ |
| 740×360 | 122px → **0px** / 269px / **TOTAL visible de entrada** | sin indicadores ✓ |

15/15 criterios de la misión verificados (JSONL normalizado + `indicadores-check.json` + `verificacion-interactiva.json`): cinco columnas consultables en todos los viewports; TOTAL siempre alcanzable e identificable (jerarquía verde intacta); CONCEPTO con ancho suficiente; sin recortes silenciosos (los recortes existentes llevan indicador/leyenda); `pageOverflowX=0` (56/56); scroll vertical sin regresión (`scrollYDelta=0` en las mediciones de teclado); encabezados y filas alineados; selección activa visible al desplazarse (revelado por teclado verificado en 8/8); flechas/Shift funcionan; Ctrl+C/V original (TSV verificado: `Pesos\t0\t=SUMA(hijos)`); edición con handlers originales (concepto/UM/VH/Total); anchos persistidos funcionando (aplicados + sobreviven a recarga, verificado por arrastre real); sin regresión en la alternativa de tarjetas (no se tocó el mecanismo de selección de modo); sin pérdida de datos ni columnas. Revisión visual de capturas críticas realizada (360/768/1024 entrada, 360 scroll-end, BEFORE equivalentes): los nombres de concepto recuperados con truncado elíptico legible, indicadores discretos sin tapar contenido, identidad negro+verde intacta.

## 6. Pruebas ejecutadas y resultados

Clasificación `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` + responsive → **MEDIUM**; el diff no toca lógica de datos ni mecanismos de negocio (justificado en el PR; si el alcance hubiese crecido, se habría escalado el riesgo conforme a política).

- **Vitest (local, sobre el head final `7bef3827e` tras la integración de main):** `cost-sheet-flat-table.test.tsx` (6 nuevos: FC_COLUMNS intacto, colgroup ≥180px, max-width en celdas, acciones overlay sin flujo <sm, sin indicadores/leyenda sin overflow, cabecera con 5 columnas y orden, clic+teclado mueve el anillo y extiende rango) + `c-cost-module` + `g2-cost-functional` = **25/25 PASS**.
- **Lint (local):** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck (local):** **NO superado — OOM reproducible del sandbox** (`FATAL ERROR: Ineffective mark-compacts near heap limit — JavaScript heap out of memory`; exit 137 con servidor activo, exit 134 con servidor detenido y `NODE_OPTIONS=--max-old-space-size=2800`). Registrado como limitación, no presentado como superado; **cubierto por el check CI obligatorio** (TypeCheck + Lint + Unit Tests + Build: SUCCESS en el head final).
- **Build (local):** mismo OOM del sandbox (exit 137; limitación documentada desde los pilotos POS/Costeo/Estructura/Fichas/Tabs) — cubierto por el check CI obligatorio (SUCCESS).
- **E2E oficiales (local, servidor de misión con swap oficial a :3000, `.env` siempre en el proyecto aislado, maquinaria global-setup/teardown oficial):** `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` + `fc-accessibility.spec.ts` — **23/23 PASS** (3.3 min); `fc-template-picker.spec.ts` + `cost-sheet-flow.spec.ts` — **11/11 PASS** (3.1 min). Alcance real de `cost-sheet-flow` inspeccionado: cubre la superficie API del módulo (AI chat/export), no la tabla — la verificación de la tabla recae en unit + barrido interactivo + specs fc-* (documentado en el PR).
- **Pruebas interactivas focalizadas con navegador real** (`fctable-interactive.mts`, 768 y 360): selección por clic, doble clic → edición, edición de concepto con Enter (store local), teclado End/flechas con revelado de la activa, rango Shift+flechas, Ctrl+C (TSV), Ctrl+V (pegado en celdas editables), resize por arrastre con persistencia y **persistence tras recarga**, scroll horizontal con giro de indicadores — **20/20 PASS**. Toda edición sobre el template LOCAL (Zustand) — cero escrituras en BD.
- **Barrido interactivo AFTER:** 56 mediciones + revisión visual de capturas críticas (no solo valores numéricos).
- **CI del PR #1855 (head final `7bef3827e`):** **8/8 SUCCESS** — Vercel Preview Comments, E2E Aislado (project) SUCCESS, UI Supabase Direct Access Gate, Allowlist Review, TypeScript Security Checks, TypeCheck + Lint + Unit Tests + Build, Unit & Integration Tests, Security Audit. (Intento 1 del E2E Aislado sobre el head original `5b19a40d7`: 251/252 con fallo de `cpfin-reconciliation-tab` — módulo de conciliación ajeno al diff, que había pasado 252/252 a las 16:37 en el run E2E del PR #1848 con el mismo workflow; re-run del job fallido → **SUCCESS en attempt 2** — transitorio acreditado con evidencia, no etiquetado flaky sin ella, conforme a §12 de la política.)

## 7. Seguridad y aislamiento

- Checkout principal de arquitectura (`audit/architecture-global-001-20261209`, working tree sucio ajeno): **intacto** (verificado; el estado se restauró íntegro tras un borrado accidental de un archivo commiteado de la misión anterior mediante `git checkout --`, sin efecto neto).
- PR ajeno #1848 (landing): sin intervención durante su fase abierta; su merge (por terceros) se integró a mi rama mediante **merge normal** cuando main avanzó (§9), sin rebase/force-push.
- Producción (`wthkddeleylijmonclxg`): **nunca conectada ni escrita**. `.env` de la misión creado desde cero apuntando exclusivamente al proyecto aislado (guard fail-closed en todos los scripts: provision, sweep, probe, experimento, indicadores, interactivos y cleanup abortan si la URL ≠ `lguovmvrozxgssupkwpf` o contiene la URL de producción).
- BD aislada CostproE2E: aprovisionamiento registrado con state-file (run **FCST-FCTAB-20261215-A1**: 1 admin + tenant + 1 tienda vía API real; **sin fichas** — template local; sin productos). Los runs E2E oficiales (global-setup aislado propio del workflow) cerraron con «Guardrail PASS — net delta = 0».
- **Cleanup con mecanismos oficiales** (`hardDeleteTestStore` + `hardDeleteRunUser` + `deleteRunTenantIfEmpty` → `cleanup-report.json`) y **verificación directa: `data-hygiene-guard.cjs` → «PASS — net delta = 0»** (stores=0, users=0). Recursos de otros runs: sin tocar.
- Escaneo de secretos del diff y de las evidencias: **0 coincidencias** (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`, contraseñas de BD). `state-file.json` commiteado con la contraseña redactada (usuario ya eliminado; IDs conservados para auditoría, formato idéntico al de #1852). `.env`, `.env.e2e-run` nunca commiteados (`git check-ignore` verificado).
- Scripts de misión (`/home/z/my-project/scripts/fctable-*.mts|sh`) NO commiteados (convención de las misiones anteriores); barrido/normalización/cleanup reproducibles desde las descripciones de este worklog y la evidencia JSONL commiteada.
- Autosave: las pruebas interactivas de edición actúan sobre el reinicioTemplate LOCAL del navegador de prueba (el autosave de fichas reales requiere ficha persistida en BD — no existe en este run); cero escrituras en `cost_sheets` verificadas por diseño del run.

## 8. Incidencias y resolución

1. **Instrumento de medición equivocado en la primera pasada BEFORE** (medía el `.excel-scroll` muerto): detectado por la anomalía «overflow=0 con tabla mayor que el contenedor» + sonda DOM que reveló el wrapper compartido real. Resolución: instrumento corregido (rail = `[data-slot="table-container"]`), BEFORE re-ejecutado completo; el raw de la primera pasada se conserva como evidencia de la corrección.
2. **Borrado accidental de un archivo commiteado de la misión anterior** (el `state-file.json` de #1852 en el worktree, al mover mi state-file): detectado por `git status`; restaurado con `git checkout --` sin efecto neto en el árbol.
3. **Palanca CSS insuficiente en ≥640px**: el ancho explícito del `<col>` no bastaba bajo `.data-table { width:max-content !important }` (Chrome ignora el col en ese régimen y usa max-content por celdas). Resolución: experimento DOM aislado (script no commiteado) que identificó `max-width` en las celdas como palanca válida; iteraciones de calibración (allowance 24px, wrap del header VH, overlay de acciones) verificadas con sonda por viewport.
4. **Falso hover en capturas (fila 8.1/7.1.1 con acciones visibles)**: investigado — es el estado :hover del ratón estacionado de Playwright tras el login/scrollIntoView; idéntico en BEFORE y AFTER (comportamiento preexistente, no regresión del diff).
5. **E2E Aislado intento 1 (head `5b19a40d7`) con 1 fallo en `cpfin-reconciliation-tab`** (módulo ajeno; mismo spec 252/252 PASS a las 16:37 en el run del PR #1848): re-run del job fallido → SUCCESS en attempt 2 (§6). Los checks sobre el head final `7bef3827e` (tras integrar main) fueron 8/8 SUCCESS al primer intento.
6. **Main avanzó durante la verificación del PR** (merges #1848 landing + #1854 docs; `mergeable_state=behind`): integración mediante **merge normal** (`7bef3827e`) tras verificar **cero solapamiento de archivos** con mi diff; pruebas locales re-ejecutadas sobre el nuevo head (25/25 Vitest) y CI completo SUCCESS sobre él.
7. **OOM de TypeCheck/Build local** (§6): registrado honestamente; cubierto por CI.
8. **Un clip de captura @360 falló** («Clipped area is either empty or outside») tras el último escenario del barrido AFTER — no afecta a las métricas ni al resto de capturas (17/18 clips generados).

## 9. Integración

- PR funcional: **#1855** — «ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PILOT-001 — Tabla Experto responsive» — https://github.com/Nardian90/Costpro/pull/1855 — plantilla vigente con sección `## Reglas de negocio afectadas (CP-BRA-001)` (declaración **NINGUNA** justificada: diff exclusivamente de presentación) y declaración de cero escrituras productivas.
- Verificación pre-merge: head SHA `7bef3827e07d3946e0128099cdc4a76dafec91e3` confirmado por API; **8/8 checks SUCCESS** sobre ese head (incluido E2E Aislado); `mergeable=True`, `mergeable_state=clean`; main sin avance adicional durante la verificación (base `2b98ca5c0`).
- **Merge commit funcional: `d3662bd4425343bc81742837e151ae0e4ba65783`** (API `PUT /pulls/1855/merge`, `merge_method=merge`, `sha` esperado como protección de carrera). Sin squash, sin rebase, sin force-push, sin bypass.
- `origin/main` tras el merge = `d3662bd4…` — commit de integración contenido en `main` (verificado con `git branch -r --contains`); componente y anclas de la implementación presentes en `origin/main` (5 coincidencias por `git show`).

## 10. Cierre documental

- Worklog: `worklog/15122026-responsive-fichas-costo-expert-table-pilot-001.md` (este documento) publicado mediante **PR documental independiente** (rama `docs/responsive-fichas-costo-expert-table-closure-20261215` desde `origin/main` `d3662bd4`), plantilla vigente, verificación de CI y **merge commit tras checks verdes**, con las mismas reglas de protección y autorización que el PR funcional.
- Al cierre: **0 PRs abiertos** propios (verificado por API tras el merge funcional; el repositorio quedó con 0 PRs abiertos totales).

## 11. Deuda técnica restante (fuera del alcance, medida y documentada)

1. **Wrapper de scroll compartido con jerarquía engañosa**: el componente declara `.excel-scroll` + CSS de scrollbar propio que son código muerto bajo el wrapper real `[data-slot="table-container"]` (`.table-scroll-wrapper`, `overflow-x:auto !important`) y `.data-table { width:max-content !important }` anula `w-full table-fixed`. Corregirlo limpiamente exige tocar `components/ui/table.tsx` o `components.css` (compartidos, prohibidos en este piloto). Este piloto convive con la jerarquía real y calibra contra ella.
2. **Header sticky inerte** (preexistente, ya documentado en #1852): el `sticky top-0` del `TableHeader` no se activa porque el wrapper real tiene `overflow-y:hidden` y el contenedor exterior no crea scroll vertical propio; corregirlo exige tocar la vista o el CSS compartido (prohibido aquí).
3. **Overflow residual @768 (217px)**: inherente a mantener las 5 columnas a sus anchos mínimos legibles en 426px útiles (Chrome aplica además una inflación uniforme ~12% al distribuir la tabla en el régimen `max-content`). Alternativas (comprimir por debajo de los mínimos, congelar CONCEPTO) descartadas por legibilidad/riesgo; quedan como candidatos si el uso real lo pide.
4. **Inflación uniforme de Chrome (~×1.17)** en el régimen `table-fixed` + `width:max-content` con columnas acotadas por `max-width`: comportamiento estable pero no especificado por CSS; si cambia en futuros navegadores, la calibración (`LABEL_DISTRIB_ALLOWANCE`) puede requerir ajuste (el piso de 180px y los indicadores siguen garantizando la usabilidad sin ella).
5. **Quirk preexistente de twMerge** en rangos: la celda activa deduplica el tinte `bg-primary/[0.08]` por `bg-primary/[0.10]` (el rango se percibe en las celdas no activas). Cosmético, no tocado.
6. **Vista Asistida (`CostSheetInteractiveTable.tsx`)** — métricas intactas de #1849; siguiente candidato natural del módulo junto a las pantallas pendientes del diagnóstico original (IPV, recibos, configuración, finanzas con datos contables).

## 12. Continuidad del programa Responsive & UX

- Piloto POS: #1834 ✓ · Costeo Dinámico: #1841 ✓ · Estructura de Costo: #1846 ✓ · Fichas de Costo (nav principal): #1849 ✓ · Fichas de Costo (tabs internas): #1852 ✓ · **Fichas de Costo (tabla Experto): #1855 ✓**.
- El módulo Fichas de Costo queda servido en navegación de primer y segundo nivel y en su herramienta principal de trabajo (tabla Experto). **Siguiente candidato recomendado: la tabla de la Vista Asistida** (`CostSheetInteractiveTable.tsx`, 679 líneas, patrón ya validado dos veces en este módulo), y después las pantallas pendientes del diagnóstico original.

---

## Addendum (2026-12-16) — Saneamiento de evidencias por PARITY-REMEDIATION-001

`ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PARITY-REMEDIATION-001` audité y saneé este expediente (§3 de su misión):

- **`state-file.json`**: eliminados UUID de admin/tenant/tienda y el correo sintético de la cuenta de prueba (la contraseña ya estaba redactada en el original). Conservada la trazabilidad técnica no personal: código de misión, `runId` (FCST-FCTAB-20261215-A1), `createdAt`, `projectRef` del entorno aislado, tipos de recurso provisionados, cantidades y estado del cleanup net-zero.
- **`cleanup-report.json`**: eliminados los UUID de los tres pasos; conservados los nombres de paso (`hardDeleteTestStore`/`hardDeleteRunUser`/`deleteRunTenantIfEmpty`), su resultado `ok:true`, la fecha y el resultado net-zero verificado.
- **Sin duplicados** en el resto del expediente (JSONL de barrido, capturas, indicadores): verificado por búsqueda de UUIDs, correos de prueba y patrones de secretos — cero coincidencias tras el saneamiento.
- La afirmación de este worklog sobre el estado original («state-file.json commiteado con la contraseña redactada; IDs conservados para auditoría») queda así sustituida por el criterio posterior del propietario: los identificadores de recursos y cuentas NO se versionan.
- Detalle completo y verificaciones: `worklog/16122026-responsive-fc-row-actions-parity-remediation-001.md` (§7).
