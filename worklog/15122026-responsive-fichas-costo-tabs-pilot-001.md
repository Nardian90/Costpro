# Worklog — 15/12/2026 — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-TABS-PILOT-001

**Misión:** quinto piloto del programa Responsive & UX — mejora responsive de las **tabs internas del Tablero Principal de Fichas de Costo** (`CostSheetMainTabs.tsx`): las cuatro secciones (Plantillas, Datos Generales, Estructura de Costos, Anexos) legibles, accesibles y navegables en móvil, tablet y escritorio. Ciclo completo: preflight → diagnóstico BEFORE → implementación → medición AFTER → pruebas → PR funcional → merge commit → PR documental → merge commit → verificación de main → limpieza.

**Resultado: CERRADA** — PR funcional **#1852** fusionado por merge commit `c6005e5514d9c35e6d4ff58296bd0c5e6564f943` (8/8 checks SUCCESS sobre el head `bb0562074bc2e605184fc6269f183fa2f5d27f2f`, incluido E2E Aislado SUCCESS en attempt 2 tras re-run con diagnóstico de 429 transitorio); `main` verificada tras el merge (`origin/main = c6005e551…` con el componente fusionado); este worklog se publica mediante PR documental independiente con merge commit tras checks verdes (patrón #1842/#1847/#1850).

---

## 1. Preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`57e93c77429a88aa8881d816ad8eb8440e0b1fff`** (merge PR #1850, cierre documental de Fichas de Costo) — coincide con el SHA de referencia de la misión; usado como base real.
- PRs abiertos en el momento del preflight: **solo #1848** (landing cinematográfica, misión independiente) — **no tocado** en todo el ciclo. #1849/#1850 confirmados MERGED vía API y presentes en la punta de main.
- Checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio ajeno): **intacto durante toda la misión** (no se ejecutó ningún comando de escritura sobre él). Rama de arquitectura y su trabajo: sin intervención.
- Worktree propio: **`/home/z/my-project/costpro-tabs-wt`** + rama **`fix/responsive-fichas-costo-tabs-pilot-20261215`** creados desde `origin/main` real (`57e93c774`).
- Worklogs de continuidad leídos: `12122026-responsive-diagnostic-001.md` (diagnóstico inicial), `14122026-responsive-costeo-pilot-001.md` + closure-002 (piloto #1841), `14122026-responsive-estructura-costo-pilot-001.md` (piloto #1846) y `14122026-responsive-fichas-costo-pilot-001.md` (piloto #1849) — este último documentó los defectos de este componente como deuda (Anexos clipeada @768 por `overflow-hidden`, tab activa fuera de vista en móvil) y lo recomendó explícitamente como siguiente piloto con la solución «compacción + indicador + scrollIntoView + revisión del corte de la variante desktop».
- Política vigente leída: `.github/PULL_REQUEST_TEST_POLICY.md` (clasificación por rutas: `src/components/**` → MEDIUM; matriz §4.2), inventario E2E real (`e2e/`), plantilla de PR (`.github/pull_request_template.md` con sección CP-BRA-001).
- CI/E2E en curso al preflight: ninguno (últimos runs: cierre #1850, todos SUCCESS). Procesos: sandbox sin procesos de otras misiones; PM2 sin instancias previas.

## 2. Diagnóstico BEFORE [MEDIDO, reproducible]

Barrido Playwright propio (`scripts/tabs-sweep.mts`, no commiteado — patrón de la misión anterior): **8 viewports (360/390/430/768/1024/1366/1920 + paisaje 740×360) × 4 tabs activas = 32 mediciones**, contextos frescos por viewport (sin contaminación de estado Zustand), login real por UI con usuario del run aislado, navegación determinista `/?view=cost-sheets&tab=main`, activación por click JS nativo (no `locator.click()` que auto-desplazaría el rail y falsearía la medición), verificación `aria-selected` antes de cada medición, JSONL raw por fase + capturas fullPage y clips.

Datos: proyecto aislado **CostproE2E** (`lguovmvrozxgssupkwpf`, guard fail-closed), run **FCST-TABS-20261215-47GCWS** (1 usuario admin + tenant propio + 1 tienda vía API real, state-file registrado). El editor Experto usa el **reinicioTemplate LOCAL** (Zustand, 5 anexos → badge `annexCount=5` natural) — **cero escrituras en `cost_sheets`**. Anchura del contenedor medida directamente (`clientWidth` del tablist visible), no sustituida por el viewport.

**A. Móvil (variante móvil, <640):** rail con contenido mínimo **705 px** (Plantillas 139 + Datos Generales 189 + Estructura 240 + Anexos 137) en contenedores útiles de 326/364/404 px @360/390/430 → **ocultos 379/341/301 px**. Scrollbar oculto por CSS (`scrollbarWidth: none`) y **ningún indicador** de más contenido. Tab activa **sin revelado automático**:
- Al entrar al editor («Estructura de Costos» activa): **242/204/164 px ocultos**.
- Al activar «Anexos» (peor caso): **379/341/301 px — la tab activa queda totalmente fuera de vista** (captura `before/clips/structure-360.png` y `before/annexes-360.png`).
- Touch targets 44 px correctos; el problema es de descubribilidad/revelado, no de tamaño.

**B. Tablet/desktop (variante desktop, ≥640):** contenedor con `overflow-hidden`:
- **@768: contenedor útil real 462 px** (sidebar de escritorio presente) vs min-content 601 px → **139 px CLIPEADOS — la tab «Anexos» es inaccesible** (sin scroll posible; contenido inalcanzable, no solo oculto). Con «Anexos» activa, **la tab activa no aparece en la barra** (captura `before/clips/annexes-768.png`).
- @1024/740×360: cabe exacto (686/690 px); @1366/1920: completo.
- `pageOverflowX=0` en las 32 mediciones (el defecto vive en contenedores internos).

**Sticky (verificación dedicada, `sticky-behavior-check.json`):** el `sticky top-0` del rail era **ya inerte en main** — el bloque contenedor (`w-full max-w-6xl` con solo FichaIdBar+tabs) termina antes que el contenido: el rail se desplaza linealmente con el scroll interno en ambas versiones (BEFORE 610→−2519 px; AFTER idéntico). Sin regresión del piloto; corregirlo exigiría tocar el contenedor padre en `CostSheetView.tsx` (prohibido) → deuda técnica.

## 3. Piloto seleccionado (único foco, ya designado por la misión)

`CostSheetMainTabs.tsx` — 1 archivo funcional. Justificación (coincide con el criterio de la misión anterior): gravedad real (tab activa invisible/clipeada), frecuencia (toda sesión de edición en Experto pasa por las 4 tabs), acoplamiento bajo (1 archivo, cero lógica de negocio), riesgo de regresión bajo (clases de presentación + 1 efecto + estado local de indicadores), verificación objetiva (mismo barrido BEFORE/AFTER). Los otros focos del módulo (tabla del Experto, Vista Asistida) siguen documentados como deuda en el worklog de #1849.

## 4. Implementación (1 archivo, solo presentación)

`src/components/views/terminal/views/cost_sheet/CostSheetMainTabs.tsx` (+129/−41):

1. **Escritorio (≥640): `flex-wrap`** en el tablist (conserva `overflow-hidden` solo para las esquinas). En la banda 640–1023 los tabs envuelven a una segunda fila en vez de clipearse; @768: fila 1 con 3 tabs + fila 2 con «Anexos» (captura `after/clips/annexes-768.png`). A ≥1024 y 740×360 sigue una fila (min-content 601 ≤ 690 px). Labels completos, iconos, badge y jerarquía intactos.
2. **Móvil (<640): revelado automático** de la tab activa al cambiar `activeTab` — `scrollIntoView({ block: 'nearest', inline: 'nearest' })` desplaza **solo el rail horizontal** (block:'nearest' no altera el scroll vertical de la página; verificado `scrollYDelta=0` en las 32 mediciones AFTER). Guard opcional (`typeof === 'function'`) para jsdom/SSR sin tocar tests.
3. **Móvil (<640): indicadores de desplazamiento condicionados a overflow real** — chevron + gradiente (`pointer-events-none`, `aria-hidden`, `data-testid`), medidos directamente (`scrollWidth`/`clientWidth`/`scrollLeft`, sin ResizeObserver): aparecen solo en cada dirección con contenido realmente fuera del scrollport y desaparecen al llegar al extremo. El `sticky top-0 z-10` se traslada al contenedor externo para que los indicadores lo acompañen (misma geometría).

**Intacto:** IDs/orden de las 4 tabs, labels, iconos, badge/`annexCount`, `onTabChange` y argumentos, `role="tablist"`/`role="tab"`/`aria-selected`, `aria-label`, orden DOM desktop-primero (patrón de los tests existentes). Sin dependencias, sin `!important`, sin CSS global, sin segunda navegación. `CostSheetView.tsx`, `CostSheetModuleNav.tsx` y las tablas: sin tocar.

## 5. Archivos modificados

- **Funcional:** `src/components/views/terminal/views/cost_sheet/CostSheetMainTabs.tsx`.
- **Tests:** `src/__tests__/components/c-cost-module.test.tsx` — 2 tests nuevos (indicadores ausentes sin overflow en jsdom; revelado con `scrollIntoView` nearest al cambiar `activeTab`). Tests existentes sin modificar.
- **Evidencia:** `audit-evidence/responsive-fichas-costo-tabs-pilot-001-20261215/` — 64 capturas (32+32 BEFORE/AFTER: fullPage de estados clave + clips de la franja), `before|after/raw-*.jsonl` (32 filas por fase), `before|after/normalizado.jsonl`, `resumen-por-viewport.json`, `state-file.json` (contraseña redactada; usuario eliminado), `cleanup-report.json`, `sticky-behavior-check.json`.
- Commits funcionales: `72e854a749d923b1eef074ebeecea542531e26bd` (piloto) + `bb0562074bc2e605184fc6269f183fa2f5d27f2f` (fix TS2578 — directiva `@ts-expect-error` sin usar detectada por el TypeCheck de CI).

## 6. Métricas BEFORE → AFTER (mismo barrido, mismo protocolo, 4 tabs activas por viewport)

| Viewport | Antes (rail móvil / clip desktop) | Después | «Anexos» activa | «Estructura» activa (entrada) |
|---|---|---|---|---|
| 360 | 379 px ocultos, sin indicador | indicadores + revelado | 379 px oculta → **0 px, visible** | 242 → **0 px** |
| 390 | 341 px ocultos | ídem | 341 → **0 px** | 204 → **0 px** |
| 430 | 301 px ocultos | ídem | 301 → **0 px** | 164 → **0 px** |
| 768 | **139 px clipeados (inaccesibles)** | **0 px (wrap 2 filas)** | invisible → **visible** | visible |
| 1024 | 0 | 0 | visible | visible |
| 1366/1920 | 0 | 0 | visible | visible |
| 740×360 | 0 | 0 | visible | visible |

Checks transversales AFTER: `pageOverflowX=0` (32/32); targets ≥44 px (44 móvil, 46–58 desktop); `aria-selected` correcto 4×8; `scrollYDelta=0` (32/32 — el revelado no altera el scroll vertical); indicadores solo con overflow real (izq+der al entrar @360; solo izq con «Anexos» al final; **ninguno** @768+). El overflow del rail móvil persiste (379/341/301 px) por diseño: el contenido sigue desplazable con indicadores visibles y revelado automático — la misión no exige eliminar el scroll sino hacerlo comprensible y garantizar la visibilidad de la activa.

## 7. Pruebas ejecutadas y resultados

Clasificación `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` + responsive/navegación → **MEDIUM**.

- **Vitest afectados (local):** `c-cost-module` + `g2-cost-functional` — **19/19 PASS** (17 existentes + 2 nuevos).
- **Lint (local):** exit 0 — **0 errores / 1717 warnings = baseline exacta de main** (sin incremento).
- **TypeCheck (local):** **NO superado localmente** — OOM reproducible del sandbox (`FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`; exit 137 con timeout, exit 134 con `NODE_OPTIONS=--max-old-space-size=2800` y servidor detenido). No presentado como superado; **cubierto por el check CI obligatorio** (SUCCESS en el head final).
- **Build (local):** mismo OOM del sandbox (exit 137; limitación documentada desde los pilotos POS/Costeo/Estructura/Fichas). **Cubierto por el check CI obligatorio** (SUCCESS en el head final).
- **E2E oficiales (local, servidor de misión con el swap oficial a :3000, .env siempre en el proyecto aislado, maquinaria global-setup/teardown oficial):** `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` + `fc-accessibility.spec.ts` **23/23 PASS** (3.8 min); `fc-template-picker.spec.ts` + `cost-sheet-flow.spec.ts` **11/11 PASS** (3.0 min) con **«Guardrail PASS — net delta = 0»**. `cost-sheet-flow` cubre la superficie API del módulo (AI chat/export), no las tabs — verificación de tabs por unit + barrido interactivo + specs UI fc-*.
- **Barrido interactivo AFTER:** 32 mediciones + revisión visual de capturas críticas (entrada @360, Anexos @360, Anexos @768, paisaje 740×360).
- **CI del PR #1852 (head `bb0562074`):** 8/8 SUCCESS — Vercel Preview Comments, E2E Aislado (project), UI Supabase Direct Access Gate, Allowlist Review, TypeScript Security Checks, TypeCheck + Lint + Unit Tests + Build, Unit & Integration Tests, Security Audit, Test Coverage. (Incidencia en el primer head: `TS2578 Unused '@ts-expect-error' directive` → corregida en `bb0562074`, re-run verde.)

## 8. Seguridad y aislamiento

- Checkout principal de arquitectura (`audit/architecture-global-001-20261209`): **intacto** (sin escrituras). PR ajeno #1848 (landing): sin intervención; verificado abierto durante todo el ciclo y no incluido en mi diff.
- Producción (`wthkddeleylijmonclxg`): **nunca conectada ni escrita**. `.env` de la misión creado desde cero apuntando exclusivamente al proyecto aislado (guard fail-closed en todos los scripts: abortan si la URL ≠ `lguovmvrozxgssupkwpf`). Swap oficial de puerto (:3001→:3000) solo para la fase E2E, restaurado después; `.env`, `.env.mission-backup` nunca commiteados (`git check-ignore` verificado).
- BD aislada CostproE2E: aprovisionamiento registrado con state-file (run **FCST-TABS-20261215-47GCWS**: 1 admin + tenant + 1 tienda vía API real; sin productos; sin fichas — template local). **Incidencia y corrección:** el primer intento de provision falló (respuesta REST sin cuerpo en el insert de tenant) y dejó un usuario huérfano sin state-file; identificado por patrón+timestamp (`e2e-…-errmvk-adm`, 13:31:14), asumido como recurso de esta misión y eliminado junto al run en el cleanup.
- Cleanup con mecanismos oficiales (`hardDeleteTestStore` + `hardDeleteRunUser` ×2 + `deleteRunTenantIfEmpty`) → **net-zero verificado por consulta directa: 0 usuarios / 0 tiendas / 0 tenants propios** (`cleanup-report.json`). Los recursos del run E2E oficial (teardown del propio workflow) quedaron en «net delta = 0». Recursos preexistentes de otros runs: sin tocar.
- Escaneo de secretos del diff staged: **0 coincidencias** (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`, contraseñas de BD, password del run). `state-file.json` commiteado con la contraseña redactada (usuario ya eliminado; IDs conservados para auditoría).
- Scripts de misión (`scripts/tabs-*.mts`) NO commiteados (convención de la misión anterior); barrido/normalización reproducibles desde las descripciones de este worklog y la evidencia JSONL.

## 9. Incidencias y resolución

1. **Contaminación de fase en el primer barrido:** tras implementar el fix, un re-lanzamiento del barrido «BEFORE» midió código ya corregido. Detección por comparación anómala (BEFORE mostrando métricas de AFTER); resolución: restaurar el componente original desde `git show origin/main:…`, re-ejecutar BEFORE real, restaurar el fix y re-ejecutar AFTER. Las fases publicadas corresponden exactamente a `origin/main` y al head final.
2. **Instrumento subpixel:** la métrica por-botón usaba `offsetWidth` (entero) y reportaba recortes fantasma de 1 px @1024/740×360; corregido a rect fraccional + tolerancia <1 px (coherente con `scrollWidth==clientWidth` = cero clip real del navegador) y re-medición de ambas fases con el instrumento final.
3. **Click automatizado en «Anexos» fallaba** porque el badge concatena texto («Anexos5»): matching por `includes()`; la activación se valida siempre con `aria-selected`.
4. **Provision REST:** primer insert de tenant retornó 2xx sin cuerpo → `Prefer: return=representation` + fallback por consulta; el huérfano del intento fallido se limpió en el net-zero (§8).
5. **TS2578 en CI** (directiva `@ts-expect-error` sin usar en el test nuevo): único fallo de los primeros checks del PR; corregido en `bb0562074` con re-run completo verde. Los pasos TypeCheck/Build locales siguen en OOM documentado (§7) — cubiertos por CI.
6. **Sticky inerte preexistente** (§2): no es regresión del piloto y su corrección excede el alcance (tocaría `CostSheetView.tsx`) → deuda técnica.

## 10. Integración

- PR funcional: **#1852** — «ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-TABS-PILOT-001 — Navegación responsive de tabs internas» — https://github.com/Nardian90/Costpro/pull/1852 — plantilla vigente, sección `## Reglas de negocio afectadas (CP-BRA-001)` con declaración **NINGUNA** justificada (diff exclusivamente de presentación), declaración de no modificación de datos productivos.
- Head final: `bb0562074bc2e605184fc6269f183fa2f5d27f2f` — **8/8 checks SUCCESS** + E2E Aislado SUCCESS sobre ese head; `mergeable_state=clean` al fusionar; SHA de HEAD verificado antes del merge; `main` sin avance durante la verificación (sin necesidad de sincronización).
- **Merge commit funcional: ``c6005e5514d9c35e6d4ff58296bd0c5e6564f943``** (API `PUT /pulls/1852/merge`, `merge_method=merge`, sha esperado como protección de carrera). Sin squash, sin rebase, sin force-push, sin bypass.
- `origin/main` tras el merge: ``c6005e551…`` — commit de integración contenido en `main` (verificado con `git branch -r --contains` / API).

## 11. Cierre documental

- Worklog: `worklog/15122026-responsive-fichas-costo-tabs-pilot-001.md` (este documento) publicado mediante **PR documental independiente** (rama `docs/responsive-fichas-costo-tabs-closure-20261215` desde `origin/main` `c6005e551`), plantilla vigente, verificación de CI/Coverage y **merge commit tras checks verdes**, con las mismas reglas de protección y autorización que el PR funcional.
- El merge commit documental y el funcional (`c6005e551`) quedan contenidos en `origin/main` (verificado tras cada merge). Sin PRs propios abiertos al cierre (los únicos abiertos, #1848/#1851, pertenecen a misiones ajenas).

## 12. Deuda técnica restante (fuera del alcance, medida y documentada)

1. **Sticky inerte del rail móvil** — el `sticky top-0` nunca se activa porque el bloque contenedor (`w-full max-w-6xl` en `CostSheetView.tsx`) es más corto que el contenido; corregirlo exige tocar la vista (prohibido en este piloto). Evidencia: `sticky-behavior-check.json`.
2. **Tabla editable del Experto (`CostSheetFlatTable.tsx`)** y **Vista Asistida (`CostSheetInteractiveTable.tsx`)** — métricas intactas de la misión anterior; requieren misión dedicada.
3. El overflow horizontal del rail móvil (379/341/301 px) es inherente al patrón scroll + indicadores; una alternativa (grid 2×2 también en móvil) fue descartada para no fragmentar el rail sticky ni duplicar decisiones de layout sin evidencia de uso real.

## 13. Continuidad del programa Responsive & UX

- Piloto POS: #1834 ✓ · Costeo Dinámico: #1841 ✓ · Estructura de Costo: #1846 ✓ · Fichas de Costo (nav principal): #1849 ✓ · **Fichas de Costo (tabs internas): #1852 ✓**.
- **Siguientes candidatos medidos:** tabla del Experto (`CostSheetFlatTable.tsx`, misión dedicada por colgroup/resize/selección/teclado), tabla de Vista Asistida (`CostSheetInteractiveTable.tsx`) y las pantallas pendientes del diagnóstico original (IPV, recibos, configuración, finanzas con datos contables).
