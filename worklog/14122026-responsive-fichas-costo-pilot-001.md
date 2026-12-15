# Worklog — 14/12/2026 — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-PILOT-001

**Misión:** cuarto piloto del programa Responsive & UX: mejora responsive del módulo **Fichas de Costo** (`/?view=cost-sheets`) — preflight, diagnóstico visual de los tres candidatos (navegación principal / pestañas internas / tabla editable), selección de UN único piloto, implementación acotada, evidencias BEFORE/AFTER propias, pruebas, PR funcional independiente y merge commit autorizado, con verificación posterior y worklog de cierre.

**Resultado: CERRADA** — PR **#1849** fusionado por **merge commit `50232487957e39b76fb0a8a26f88cdc4fbe549de`** (8/8 checks SUCCESS sobre el head `36e0ddd70dc2e92c02fb4d78021ae6ca5571e979`, incluido E2E Aislado); `main` verificada tras el merge; este worklog se publica mediante PR documental independiente (patrón #1842/#1847).

---

## 1. Preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`4915e6e5bbe75e440cc235b47e6b293b0b68b323`** al crear el worktree (la referencia inicial de la misión `bb948aa713e3…` fue superada durante el preflight por el merge del PR #1845, verificado en vivo: cerró y fusionó a las 05:20:54Z — no se usó el SHA antiguo como base).
- PRs #1846 (Estructura de Costo) y #1847 (su cierre) confirmados **MERGED** vía API. PR paralelo #1845 (ledger-hash): **no tocado** (ya fusionado al momento de integrar; el merge de mi PR se ejecutó con `sha` esperado como protección de carrera y `main` seguía en `4915e6e5b`).
- Worklogs de continuidad leídos: `12122026-responsive-diagnostic-001.md` (diagnóstico #1831 — Fichas de Costo listada como pendiente #1), `14122026-responsive-costeo-pilot-001.md` + `14122026-responsive-costeo-closure-002.md` (piloto #1841: medían nav «ARENA…» recortada y tabla de ficha 234px ocultos @360) y `14122026-responsive-estructura-costo-pilot-001.md` (piloto #1846: recomendaba explícitamente Fichas de Costo como siguiente pantalla).
- Worktrees: checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio ajeno) **no tocado**; sin procesos de otras misiones (solo el driver del entorno). Trabajo exclusivamente en worktree propio **`/home/z/my-project/costpro-wt-fichas`** + rama **`fix/responsive-fichas-costo-pilot-001-20261215`** desde `origin/main` real. Al abrir el PR existía otra rama nueva ajena (`feat/landing-cinematic-20261215`, PR #1848) — no intervenida.
- Servidor de la misión: instancia PM2 propia (`costpro-fcst`, puerto 3001) desde el worktree con `.env` propio apuntando SIEMPRE al proyecto aislado; para la fase E2E se aplicó el swap oficial a :3000 (runbook `docs/e2e/EJECUCION_LOCAL_AISLADA.md` §3) y se restauró al terminar. El checkout/proceso del propietario no existía en este entorno y no se creó.

## 2. Diagnóstico de los tres candidatos [MEDIDO, reproducible]

Datos: BD aislada CostproE2E — usuario admin + tienda + 12 productos sembrados con el patrón fail-closed (state-file antes de crear recursos), run **FCST-O9IQX3**. La ficha del editor Experto usa el `reinicioTemplate` LOCAL (Zustand persist) — **cero escrituras en `cost_sheets`**, cero conexión con producción (`wthkddeleylijmonclxg`). Login real por UI. Barrido Playwright propio (`scripts/fcst-sweep.mts`): 360/390/430/768/1024/1366/1920 + paisaje 740×360 × estados Generar / Experto-tabla / Experto-tarjeta / Vista Asistida / Arena FC (34 mediciones normalizadas por fase; JSONL normalizado + raw en evidencias).

**A. Navegación principal (`CostSheetModuleNav.tsx`):**
- Fila de contexto de ficha **[Modo ▼ | Acciones]**: contenedor con scroll horizontal y **scrollbar oculto a propósito** — ocultos **1086 px @360 (1 de 7 controles visible)**, 1048 @390, 1008 @430, 962 @768 (2/7), 738 @1024 (3/7), 396 @1366 (4/7), **272 @1920 (5/7)**. «Guardar Ficha» (acción principal de persistencia) cortado a mitad de botón @360-390. El defecto existe en TODAS las anchuras, no solo móvil.
- Rail de módulo (3 tabs, `flex-1`): min-content 398 px vs 310-388 útiles → **88 px @360 / 50 @390 / 10 @430** ocultos sin indicación; tab «Arena FC [Beta]» fuera del scrollport; **tab activo no garantizado visible** al llegar por deep-link `/?tab=arena-fc` (sin `scrollIntoView`).
- Targets táctiles correctos (44 px) — el problema es de descubribilidad, no de tamaño.

**B. Pestañas internas (`CostSheetMainTabs.tsx`):**
- Variante móvil (<640): 4 tabs min-content ≈ 705 px → **ocultos 379 px @360 / 341 @390 / 301 @430**; la tab activa «Estructura de Costos» queda **fuera de vista** (cut 242 px @360).
- Variante desktop (≥640, `overflow-hidden`): **@768 recorta 139 px — la tab «Anexos» queda CLIPEADA** (no scrollable: contenido inaccesible, no solo oculto). @1024+ cabe.
- Duplicación desktop/móvil confirmada (dos tablists en el DOM); touch targets correctos; teclado OK (botones nativos).

**C. Tabla editable:**
- La tabla real del tab Experto→Estructura es **`CostSheetFlatTable.tsx`** (1232 líneas, `table-fixed` + colgroup con anchuras persistidas en localStorage, selección de celdas, resize por columna, navegación por teclado): TOTAL no visible @360 (234 px ocultos) y @390 (196 px), solo **2/5 columnas @768** (318 px ocultos), 4/5 @1024 (94 px); @1366+ completa.
- `CostSheetInteractiveTable.tsx` (679 líneas, `min-w-[800px]`, 6 columnas + barra sticky de Precio de Venta — el componente citado por la misión) vive en la **Vista Asistida** (`ContextualPanel`), alcanzable tras seleccionar un nodo del mapa — estado de menor frecuencia.
- **La vista tarjeta (`CostSheetCardView`) existe como alternativa móvil funcional** (toggle «Vista de Tarjeta», medido: solo 2-3 recortes menores de texto, `pageOverflowX=0`).

## 3. Selección del piloto (un único foco)

**Seleccionado: A — Navegación principal (`CostSheetModuleNav.tsx`), 1 archivo.** Contra los criterios de la misión:

1. **Gravedad real**: el único defecto que deja acciones CORE (Guardar Ficha / Exportar / Importar) inalcanzables sin una pista — y también en desktop (2/7 ocultos @1920), no solo móvil.
2. **Frecuencia**: la fila aparece en TODA sesión de ficha en Experto; Guardar/Exportar son el cierre del flujo de trabajo.
3. **Impacto funcional**: descubribilidad de las 6 acciones de ficha; sin ellas el usuario móvil no puede persistir ni exportar sin conocer el gesto oculto.
4. **Mejora visual posible**: envolver en vez de esconder — perceptible de inmediato, sin penalizar desktop.
5. **Acoplamiento bajo**: 1 archivo, cero lógica de negocio, cero servicios/APIs/RPC, cero dependencias, sin `!important`, sin CSS global.
6. **Número de archivos**: 1 funcional (+ evidencias).
7. **Riesgo de regresión bajo**: clases de presentación + un efecto de visibilidad del tab activo; los handlers existentes no se tocan.
8. **Verificación objetiva**: métricas BEFORE/AFTER del mismo barrido + capturas.

**Descartes razonados**: B tiene un defecto real (Anexos clipeada @768; tab activa fuera de vista en móvil) pero es un segundo foco — la misión prohíbe corregir los tres problemas a la vez y exige no eliminar la distinción desktop/móvil sin demostrar una solución mejor; queda como deuda documentada. C (las dos tablas) concentra la gravedad operativa mayor, pero la vista tarjeta ya es una alternativa móvil funcional y una intervención honesta (sticky de Concepto / reorden de columnas) cruza componentes de 1232/679 líneas con selección/resize/teclado propios — riesgo de regresión alto para este piloto; documentado como candidata a misión dedicada.

## 4. Solución implementada (1 archivo, solo presentación)

`src/components/views/terminal/views/cost_sheet/CostSheetModuleNav.tsx` (+79/−37):

1. **Fila Modo+Acciones: `flex-wrap`** (sustituye el scroll horizontal oculto): los 7 controles envuelven a filas adicionales y quedan **visibles en todas las anchuras**; `px-2.5 sm:px-3` en «Guardar Ficha» para compactar. Mismos handlers, labels y targets ≥44px.
2. **Rail de módulo compactado <sm**: `px-2 sm:px-4`, `gap-1 sm:gap-1.5`, `tracking-wide sm:tracking-widest`, badge Beta `px-0.5` → min-content 398→346 px.
3. **Indicador de desplazamiento** (gradiente + leyenda «↔ Desliza para ver las secciones») **solo `max-[389px]`** — banda calibrada con medición: overflow residual real @360 (39 px) y 0 desde 390 px (evita falsas pistas).
4. **Tab activo siempre visible**: `useEffect` + `scrollIntoView({block:'nearest', inline:'nearest'})` sobre el tab activo al cambiar la sección — desplaza lo mínimo y solo el rail (nunca la página); corrige los deep-links `/?tab=arena-fc` que llegaban con el tab activo fuera de vista.

Conservado intacto: identidad negro+verde neón, roles ARIA del tablist, 3 tabs con labels completos, el dropdown de modos, las 6 acciones de ficha con sus aria-labels, y TODO el resto del módulo (tabs internas, tablas, editor) sin tocar. Sin `!important`, sin CSS global, sin dependencias nuevas, sin segunda implementación móvil.

## 5. Archivos modificados

- `src/components/views/terminal/views/cost_sheet/CostSheetModuleNav.tsx` — **único archivo funcional**.
- `audit-evidence/responsive-fichas-costo-pilot-001-20261214/{before,after}/` — 58 archivos de evidencia (28+28 capturas fullPage + JSONL normalizado + raw por fase).
- Commit funcional: `36e0ddd70dc2e92c02fb4d78021ae6ca5571e979` (61 archivos: 1 funcional + 60 evidencias).

## 6. Métricas BEFORE → AFTER (mismo barrido, mismos datos)

**Fila Modo+Acciones de la ficha (el hallazgo central del piloto):**

| Ancho | Oculto tras scroll antes | Después | Controles visibles antes → después |
|---:|---:|---:|---|
| 360 | 1086 px | **0 px** | 1/7 → **7/7** |
| 390 | 1048 px | **0 px** | 1/7 → **7/7** |
| 430 | 1008 px | **0 px** | 1/7 → **7/7** |
| 768 | 962 px | **0 px** | 2/7 → **7/7** |
| 1024 | 738 px | **0 px** | 3/7 → **7/7** |
| 1366 | 396 px | **0 px** | 4/7 → **7/7** |
| 1920 | 272 px | **0 px** | 5/7 → **7/7** |
| 740×360 | 734 px | **0 px** | 3/7 → **7/7** |

**Rail de módulo:**

| Ancho | Oculto antes → después | Indicador | Tab activo visible |
|---:|---:|---|---|
| 360 | 88 → **39 px** | gradiente+leyenda (nuevo) | sí (antes no garantizado) |
| 390 | 50 → **1 px** | no (cabe) | sí |
| 430 | 10 → **0 px** | no (sin falsa pista) | sí |
| 768+ | 0 → 0 | — | sí |

`pageOverflowX=0` en las 34 mediciones AFTER (y en las BEFORE): el problema era contenido oculto en contenedores internos, no desborde de página. Sin regresión: tabs internas y tablas quedan con SUS métricas BEFORE intactas (no tocadas en este piloto). Capturas clave: `after/experto-tabla-360.png` (7/7 controles envueltos + leyenda) y `after/experto-tabla-1920.png` (fila en 2 líneas, todo visible).

## 7. Pruebas ejecutadas y resultados

Clasificación según `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` → **MEDIUM**.

- **Unit afectadas (local)**: `g2-cost-functional`, `gate1-navigation`, `gate1-url-sync`, `gate1-viewid-contract`, `mobile-tabbar-parity`, `c-cost-module`, `superadmin-navigation-regression` — **214/214 PASS**.
- **Lint (local)**: 0 errores / 1717 warnings = **baseline exacta de main** (sin incremento).
- **TypeCheck (local)**: **NO completado — OOM reproducible del sandbox** (`FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`, exit 134; reproducido incluso con el servidor detenido y `NODE_OPTIONS=--max-old-space-size=2800`). Registrado como limitación, no presentado como superado; **cubierto por el check CI obligatorio** (SUCCESS, ver abajo).
- **Build (local)**: mismo OOM del sandbox (limitación documentada desde los pilotos POS/Costeo/Estructura) — cubierto por el check CI obligatorio (SUCCESS).
- **E2E oficiales (local, servidor de la misión tras el swap oficial a :3000, BD aislada)**: `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` — **23/23 PASS** (3.8 min) con la maquinaria oficial completa (global-setup aislado `E2E-20261215-FA18D6`, teardown «Guardrail PASS — net delta = 0»).
- **Barrido interactivo propio**: 34 mediciones AFTER + revisión visual de capturas (no solo valores numéricos): 7/7 controles visibles, indicador solo donde hay overflow real, sin cortes de labels, `pageOverflowX=0`.
- **CI del PR #1849 (head `36e0ddd70dc2`)**: **8/8 SUCCESS** — `TypeCheck + Lint + Unit Tests + Build`, `Unit & Integration Tests`, `Test Coverage`, `Security Audit`, `Security CI Gate` (TypeScript Security Checks + Allowlist Review), `UI Supabase Direct Access Gate`, `E2E Aislado (CostproE2E)` (run 49488992357, SUCCESS; el workflow aborta ante cualquier fallo de test o del guardrail de higiene), `Vercel Preview Comments`.

## 8. Seguridad y aislamiento

- Checkout principal de arquitectura (`audit/architecture-global-001-20261209`, working tree sucio ajeno): **intacto** (verificado). Rama/PR ajeno #1848 (landing) y el ya fusionado #1845: sin intervención. Documentos protegidos (`ROADMAP.md`, `METRICS.json`, `RISK-REGISTER.md`, `risk-register.json`, infraestructura): sin toques.
- Producción (`wthkddeleylijmonclxg`): **nunca conectada ni escrita**; guard fail-closed en todos los scripts de la misión (abortan si la URL no es `lguovmvrozxgssupkwpf`).
- BD aislada CostproE2E: aprovisionamiento fail-closed registrado (run `FCST-O9IQX3`: admin + tenant + tienda + 12 productos; **sin fichas** — el editor usa `reinicioTemplate` local, cero escrituras en `cost_sheets`). Cleanup con los mecanismos oficiales (`hardDeleteTestStore`, `hardDeleteRunUser`, `deleteRunTenantIfEmpty`) → **residuos 0/0 verificados**. Los 4 usuarios `e2e-*` PREEXISTENTES de otros runs (rspd-l8c87m y tres de octubre) **no se tocaron** (prohibición de limpieza global). El run E2E oficial `E2E-20261215-FA18D6` cerró con «net delta = 0».
- Escaneo de secretos del diff y de las evidencias: **0 coincidencias** (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`). Sin `.env`, `.env.main` ni `.env.e2e-run` commiteados (verificado con `git check-ignore`); config temporal de Playwright (`playwright.config.fcst.ts`) eliminada antes del commit.
- Servidor del propietario: no existe en este entorno; instancia propia `costpro-fcst` en worktree ajeno al checkout principal, con restauración del `.env` de misión tras el swap E2E.

## 9. Incidencias y resolución

1. **Contaminación de estado persistido en el barrido** (`activeCostSection` sobrevive al reload vía Zustand persist): la primera pasada AFTER midió el estado «Generar» en lugar de «Experto» tras navegar a `tab=gen-easy`. Resolución: URLs deterministas `/?view=cost-sheets&tab=main` para los estados de ficha + JSONL normalizado (última corrida por estado×anchura, raw conservado) — el BEFORE citado corresponde a las corridas válidas de contexto fresco.
2. **OOM del navegador en barridos largos**: el headless Chromium murió a mitad de barridos >8 min (sandbox 4 GB con dev server + compilación on-demand). Resolución: barrido por lotes + reinicio del servidor + re-normalización; capturas críticas verificadas visualmente una a una.
3. **OOM de TypeCheck/Build local** (§7): registrado honestamente; los checks CI obligatorios cubren ambos (SUCCESS).
4. **Dropdown de modo no clicable en la automatización**: el menú usa `role="menuitemradio"` (no `button`); corregido el selector del barrido. La Vista Asistida no muestra la tabla interactiva sin seleccionar un nodo del mapa — documentado; el estado Asistida se midió igualmente en nav/ficha bar (áreas del piloto).
5. **Evidencia landscape asimétrica**: la captura `generar-740x360` de BEFORE no llegó a generarse (timeout del primer barrido); el paisaje queda cubierto por `experto-tabla-740x360` en ambas fases (mismo estado comparado). No se regeneró BEFORE a posteriori porque el código ya estaba modificado — la integridad de la fase importa más que la simetría del set.

## 10. Integración

- PR: **#1849** — «ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-PILOT-001 — Mejora responsive de Fichas de Costo» — https://github.com/Nardian90/Costpro/pull/1849 — plantilla vigente con sección `## Reglas de negocio afectadas (CP-BRA-001)` (declaración NINGUNA justificada: diff exclusivamente de presentación).
- Head verificado: `36e0ddd70dc2e92c02fb4d78021ae6ca5571e979` — **8/8 checks SUCCESS** + E2E Aislado SUCCESS sobre ese head; `mergeable_state=clean` al fusionar.
- **Merge commit: `50232487957e39b76fb0a8a26f88cdc4fbe549de`** (API `PUT /pulls/1849/merge`, `merge_method=merge`, `sha` esperado como protección de carrera; `main` sin avance durante la verificación — 4915e6e5b → 502324879 contiene únicamente este merge). Sin squash, sin rebase, sin force-push, sin bypass.
- `origin/main` tras el merge = `502324879…` — el commit de integración está contenido en `main` (verificado con `git branch -r --contains`).

## 11. Verificación posterior

- PR #1849 en estado **MERGED** (`merged_at 2026-12-15T07:45:43Z`, `merge_commit_sha 502324879…`).
- Archivo funcional fusionado presente en `origin/main` (anclas `flex-wrap` / `max-[389px]` / `scrollIntoView` verificadas por `git show`).
- Sin PRs abiertos de esta misión (el único abierto del repo, #1848, pertenece a la misión landing ajena).
- BD aislada limpia (0/0 residuos propios; preexistentes de otros runs intactos y documentados).
- Worktrees y procesos ajenos intactos; instancia PM2 propia detenida al cierre de la sesión.
- Este worklog se publica mediante PR documental independiente con la plantilla vigente y merge commit tras checks verdes.

## 12. Deuda técnica restante (fuera del alcance de esta misión, medida y documentada)

1. **Tabs internas (`CostSheetMainTabs.tsx`)** — variante móvil: tab activa fuera de vista @360-430 (379/301 px ocultos) y sin indicador de scroll; variante desktop: **«Anexos» CLIPEADA @768 por `overflow-hidden`** (139 px, contenido inalcanzable). Candidato natural al siguiente ciclo (1 archivo, mismo patrón que este piloto).
2. **Tabla editable del Experto (`CostSheetFlatTable.tsx`)** — TOTAL no visible @360-390; solo 2/5 columnas @768; 4/5 @1024 (94 px). Requiere misión dedicada por su complejidad (colgroup persistido, resize, selección, teclado); la vista tarjeta ya cubre el caso móvil puntual.
3. **Vista Asistida (`CostSheetInteractiveTable.tsx`)** — tabla `min-w-[800px]` alcanzable solo tras seleccionar un nodo del mapa; patrón medido en Costeo/Estructura aplicable cuando se aborde.
4. Arena FC requiere fichas guardadas para probarse con datos válidos (aquí se midió su estado real disponible); candidatos IPV/recibos/configuración/finanzas del diagnóstico original siguen pendientes.

## 13. Continuidad del programa Responsive & UX

- Piloto POS: #1834 ✓ · Piloto Costeo Dinámico: #1841 ✓ · Piloto Estructura de Costo: #1846 ✓ · **Piloto Fichas de Costo (nav principal): #1849 ✓** — el módulo Fichas de Costo queda servido en su capa de navegación de segundo nivel; quedan dentro del módulo las tabs internas (B) y las dos tablas (C), medidas en esta misión.
- **Siguiente pantalla recomendada: las tabs internas de Fichas de Costo** (`CostSheetMainTabs.tsx`) — defecto medido de baja complejidad (1 archivo): tab «Anexos» clipeada @768 (desktop `overflow-hidden`) y tab activa fuera de vista en móvil; la solución (compacción + indicador + `scrollIntoView` + revisión del corte de la variante desktop) ya está validada en este piloto y se traslada casi 1:1. Después: tabla del Experto (misión dedicada) y las pantallas pendientes del diagnóstico original.
