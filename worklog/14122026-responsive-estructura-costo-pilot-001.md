# Worklog — 14/12/2026 — ADNEGOCIO-RESPONSIVE-ESTRUCTURA-COSTO-PILOT-001

**Misión:** tercer piloto del programa Responsive & UX: mejora responsive de la pantalla **Estructura de Costo** (`/?view=estructura-costo`, `EstructuraCostoView.tsx`) — implementación, medición before/after propia, pruebas, PR funcional independiente y merge commit autorizado, con verificación posterior.

**Resultado: CERRADA** — PR #1846 fusionado por merge commit `4c4170f98cb427fb54b46e69bf9936de8598c3a2`; `main` verificada tras el merge; worklog de cierre fusionado mediante PR documental independiente (patrón #1842).

---

## 1. Preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`026a7c92137da68e819c5a4f424bdf30ae67ade7`** (merge PR #1844, R-21 LOTE 1 — seguridad RPC; `git diff e2564b24..origin/main -- src/components/views/terminal/views/costeo_dinamico/` vacío → cero cambios de interfaz paralelos que afecten a Costeo).
- PRs #1841 (Costeo Dinámico) y #1842 (cierre documental) confirmados **MERGED** vía API; 0 PRs abiertos al inicio de la misión. No se creó ningún PR adicional para ese trabajo.
- Worklogs leídos: `12122026-responsive-diagnostic-001.md` (diagnóstico #1831), `14122026-responsive-costeo-pilot-001.md` (piloto #1841) y `14122026-responsive-costeo-closure-002.md` (cierre #1842) — que señalaban Estructura de Costo como siguiente pantalla pendiente.
- Worktrees: checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio ajeno) **no tocado**; `wt-pos-pilot` pertenece al repo raíz del sandbox, no a Costpro. Trabajo exclusivamente en worktree propio **`/home/z/my-project/wt-estructura-costo`** + rama **`fix/responsive-estructura-costo-pilot-001-20261214`** creada desde `origin/main` actualizado.
- Servidor de la misión: instancia PM2 propia (`costpro-ectr`, puerto 3001) desde el worktree; el proceso del propietario (3000) no se tocó ni existía en este entorno.

## 2. Diagnóstico reproducible (BD aislada, run ECTR-O4D6R2)

Datos sembrados con los mecanismos oficiales del repo (patrón fail-closed con state-file previo a la creación, semilla Diagnóstico del RSPD): 12 productos + 2 recepciones USD@420 + tasa BCC seg3 435 — mismos datos que el barrido del piloto Costeo para comparabilidad. Login real por UI. **Cero conexión con producción (`wthkddeleylijmonclxg`).**

Barrido Playwright propio (`scripts/ectr-sweep.mts`), 8 mediciones × fase (360/390/430/768/1024/1366/1920 + paisaje 740×360), distinguiendo desborde de página vs scroll interno:

| Ancho | Contenedor | Tabla | Oculto tras scroll | Cols visibles | Nombres recortados | Overflow filtros |
|---|---:|---:|---:|---:|---:|---:|
| 360 | 326 | 1218 | **926** | 2/11 | 3/12 | **64px** |
| 390 | 364 | 1218 | **888** | 2/11 | 3/12 | **26px** |
| 430 | 404 | 1218 | **848** | 3/11 | 3/12 | 0 |
| 768 | 462 | 1218 | **790** | 4/11 | 3/12 | 0 |
| 1024 | 686 | 1218 | **566** | 6/11 | 3/12 | 0 |
| 1366 | 1028 | 1218 | **224** | 9/11 | 3/12 | 0 |
| 1920 | 1280 | 1246 | 0 | 11/11 | **3/12** | 0 |

Las 4 cifras citadas por la misión como «diagnóstico anterior» (926/790/566/224) se **reprodujeron exactamente** con medición propia — la línea base es replicable. Hallazgos nuevos de esta misión: overflow interno del cuadro de filtros @360/@390 (fechas fijas 144px) y 3 nombres truncados incluso @1920 (`max-w-[180px]`).

## 3. Decisión de diseño (distinta a Costeo Dinámico, justificada por esta pantalla)

En Costeo Dinámico (#1841) se aplicó divulgación progresiva porque las columnas de decisión (Costo Real/Precio/Margen/FPR/Riesgo) eran el núcleo y el desglose era auxiliar. En Estructura de Costo **las 11 columnas SON el contenido** (cascada aritmética Subtotal → +Comisiones → +Otros → ±Variación → Total): ocultar rompería el modelo mental de composición del costo, y la misión exige conservarlas. Por eso la estrategia elegida (sin ocultar ninguna columna, sin duplicar la tabla en dos implementaciones):

1. **Columna Producto sticky** (th/td y celda TOTALES del tfoot) — identificación permanente durante el desplazamiento; fondo opaco (`bg-background`/`bg-muted`), `z-20/z-30`, separador `after:` de 1px, hover uniforme vía `group`. Requirió `border-separate border-spacing-0` + bordes de fila a nivel de celda (variantes `[&_tbody_td]`/`[&_tfoot_td]`): con el `border-collapse: collapse` del preflight, Chromium ignora `position: sticky` en celdas (verificado en navegador).
2. **Compacción proporcional**: `px-1.5` <lg y `px-2` ≥lg (idéntico al desktop actual a partir de lg); encabezados `text-xs` con salto de línea <2xl y una línea ≥2xl → contenido de la tabla 1218 → 865-905px (móvil/tablet) y 994px @1366.
3. **Importes `whitespace-nowrap`** — ningún importe se parte a mitad de número.
4. **Filtros adaptados** (evidencia-driven): fechas `flex-1 min-w-[100px] max-w-[144px]` + grupo `min-w-[250px]` — overflow 64px @360 → 0; fechas completas verificadas en captura.
5. **Indicadores de desplazamiento**: gradiente lateral derecho (`from-background`, `xl:hidden`) + leyenda «↔ Desliza la tabla…» (`xl:hidden`) — visibles solo donde hay scroll real (corte xl=1280 calculado con las anchuras medidas: sin overflow desde ~1225px con margen), ocultos @1366/@1920 donde la tabla ya no desborda.
6. **Legibilidad del nombre**: `title` nativo con el nombre completo + cap `2xl:max-w-[210px]` — recortes de nombre 3→0 @1920.

Conservado intacto: identidad negro+verde neón, los 11 th ordenables, totales/subtotales, búsqueda, toggle de existencia, fechas, exportación CSV (11 columnas, 2 decimales), estados de carga/error/vacío. Cero lógica, cero servicios/APIs/RPC/migraciones, sin dependencias nuevas, sin `!important`, sin CSS global.

## 4. Archivos modificados

- `src/components/views/terminal/views/costeo_dinamico/EstructuraCostoView.tsx` — **único archivo funcional** (+20/−12 líneas, solo clases/atributos de presentación).
- `audit-evidence/responsive-estructura-costo-pilot-001-20261214/{before,after}/` — 18 archivos de evidencia (8 capturas + JSONL por fase).
- Commit: `847b196a3dab8c59db5b46ef5453c5cffde4bfcf`.

## 5. Métricas AFTER (mismo barrido, mismos datos)

| Ancho | Oculto antes → después | Mejora | Cols visibles sin scroll | Sticky | Filtros oF | Otros |
|---|---|---:|---|---|---:|---|
| 360 | 926 → **573** | −38% | 2 → 3 | sí | 64 → 0 | pageOverflowX=0 |
| 390 | 888 → **535** | −40% | 2 → 3 | sí | 26 → 0 | |
| 430 | 848 → **495** | −42% | 3 → 4 | sí | 0 | |
| 768 | 790 → **437** | −45% | 4 → 5 | sí | 0 | |
| 1024 | 566 → **253** | −55% | 6 → 8 | sí | 0 | |
| 1366 | 224 → **0** | −100% | 9 → **11/11** | sí | 0 | tabla completa sin scroll |
| 1920 | 0 → 0 | = | 11/11 | sí | 0 | nombres 3 → **0** recortes |

Residual honesto @360–768: el scroll interno permanece (11 columnas financieras no caben en 326–462px) — ahora con producto/TOTALES sticky, +3 columnas visibles de inicio, importes íntegros e indicador explícito. `pageOverflowX=0` en las 8 mediciones en ambas fases; el problema real era el contenido oculto del contenedor interno, no el desborde de página.

Capturas: `audit-evidence/responsive-estructura-costo-pilot-001-20261214/before/` y `/after/` (fullPage; @1366 before muestra «Costo y G…» cortado y Costo/Unidad invisible; after muestra las 11 columnas + TOTALES 25.146,2 completos).

## 6. Pruebas ejecutadas y resultados

Clasificación según `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` → **MEDIUM**.

- **Interactiva funcional (propia, 20/20 PASS)**: 12 filas y 11 columnas intactas; ordenamiento Costo/Unidad asc/desc; búsqueda filtra (Martillo → 1); toggle «Ver todos» responde; **exportación CSV real** (13 líneas × 11 columnas, 2 decimales); sticky de producto y TOTALES verificado durante scroll (td.left ≈ wrapper.left tras scrollLeft=437); indicador visible @768/@1024 y ausente @1920; estado vacío intacto.
- **Unit afectadas (local)**: gate1-navigation, gate1-url-sync, arch-sec-f1-bola-cross-store, arch-sec-f1-store-filter-and-writes — **161/161 PASS** (incluye 21 tests del endpoint `/api/inventory/estructura-costo`, untouched).
- **Lint (local)**: 0 errores / 1717 warnings = **baseline exacta de main** (sin incremento).
- **TypeCheck (local)**: `bunx tsc --noEmit` — **PASS** (sin OOM en esta sesión).
- **Build (local)**: **NO completado — OOM reproducible del sandbox** (`error: script "build" was terminated by signal SIGKILL`) — registrado como limitación, no presentado como superado; cubierto por el check CI obligatorio.
- **E2E oficiales (local, :3001, BD aislada)**: `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` — **17/17 PASS** con la maquinaria oficial completa (global-setup aislado E2E-20261215-544E2B, teardown net-zero de sus propios recursos).
- **Suite Vitest completa y cobertura**: check CI obligatorio (`Unit & Integration Tests` / `Test Coverage`).
- **CI del PR #1846 (head `847b196a3`)**: 7/7 SUCCESS — `TypeCheck + Lint + Unit Tests + Build`, `Unit & Integration Tests`, `Security Audit`, `TypeScript Security Checks`, `UI Supabase Direct Access Gate`, `Allowlist Review`, `Vercel Preview Comments`.
- **E2E Aislado (workflow_dispatch sobre el head final)**: run 49459235671 — **SUCCESS, 252 passed / 0 failed / 0 flaky / 0 skipped, «Guardrail PASS — net delta = 0»**.

## 7. Incidencias y resolución

1. **Borrado del primer aprovisionamiento por actor externo (~03:03–03:05 UTC)**: los recursos del run `ECTR-O4D6R2` (usuario/tienda/recepciones) desaparecieron minutos después de crearse; el barrido externo eliminó además los restos de CI del 14/12 y la tienda del diagnóstico RSPD (todo lo creado tras el 01/12), sin workflows de GitHub en vuelo → limpieza amplia de otro agente local. Resolución: monitoreo con sentinels (132 tiendas / 65 usuarios estables 20 min), re-aprovisionamiento idempotente del MISMO run (state-file), barrido inmediato y **cleanup net-zero propio antes del push (residuos 0/0)** para no contaminar el guardrail del CI. Sin limpiezas globales jamás; recursos ajenos intactos.
2. **Medición obsoleta por carrera HMR + acumulación del JSONL**: los barridos `after` intermedios apendaban al mismo JSONL y una lectura con `.find()` tomaba registros antiguos (26px de fechas de una versión intermedia), mientras las capturas y probes mostraban el render correcto. Resolución: waits de estabilidad de layout en el sweep, normalización del JSONL a la corrida definitiva (última de cada fase) y verificación visual por recorte de captura (fechas completas «09/16/2026 → 12/15/2026» @360; el flag `dateInputCut` es falso positivo del shadow DOM del input nativo).
3. **Sticky no anclaba**: `border-collapse: collapse` (preflight Tailwind) desactiva sticky de celdas en Chromium → `border-separate border-spacing-0` + bordes a nivel de celda; re-verificado interactivamente.
4. **Regresión auto-infligida de filtros corregida con evidencia**: la primera adaptación (grupo `flex-1` sin mínimo) comprimió las fechas a ~20px @360; corregida con mínimos duros (`min-w-[100px]`, grupo `min-w-[250px]`) y re-medida (106–144px, captura incluida).
5. **Merge 409 por SHA de head inventado**: el primer PUT se envió con un SHA completado a mano → 409; reintento con el SHA real (`git rev-parse HEAD`) → merge OK. Sin bypass ni force.
6. **Corte del indicador recalibrado**: el gradiente/leyenda inicialmente con corte `min-[1440px]` habría mostrado indicador falso @1366 (donde la compacción dejó 0 ocultos) → recalibrado a `xl` (1280) con las anchuras medidas.

## 8. Seguridad y aislamiento

- Checkout principal de arquitectura y `wt-pos-pilot`: intactos (verificado post-merge). Sin toques a `ROADMAP.md`, `METRICS.json`, `RISK-REGISTER.md`, `risk-register.json`, infraestructura ni manifiestos.
- Producción (`wthkddeleylijmonclxg`): **nunca conectada ni escrita**; guard fail-closed en todos los scripts (abortan si la URL no es `lguovmvrozxgssupkwpf`).
- BD aislada CostproE2E: aprovisionamiento fail-closed registrado (run `ECTR-O4D6R2`), sin competir con la ejecución E2E de la misión `ledger-hash-rectification` (mi run CI arrancó tras el suyo), **cleanup net-zero verificado: residuos 0/0 (stores/users)** antes del push.
- Escaneo de secretos del diff y evidencias: **0 coincidencias** (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`). Sin `.env` ni credenciales en el repo.
- Servidor del propietario (3000) no tocado; instancia propia `costpro-ectr` (3001) en un worktree ajeno al checkout principal.

## 9. Integración

- PR: **#1846** — «ADNEGOCIO-RESPONSIVE-ESTRUCTURA-COSTO-PILOT-001 — Mejora responsive de Estructura de Costo» — https://github.com/Nardian90/Costpro/pull/1846
- Head verificado: `847b196a3dab8c59db5b46ef5453c5cffde4bfcf` (checks 7/7 SUCCESS + E2E Aislado 252/0 net-zero).
- **Merge commit: `4c4170f98cb427fb54b46e69bf9936de8598c3a2`** (merge_method=merge; sin squash/rebase/force-push; sin bypass; `main` sin avance durante la verificación).
- `origin/main` tras el merge = `4c4170f98…` — el commit de integración está contenido en `main` (verificado con `git branch -r --contains`).

## 10. Verificación posterior

- PR #1846 en estado **MERGED** (merged_at 2026-12-15T04:18:05Z, merge_commit_sha `4c4170f98…`).
- Archivo funcional fusionado presente en `origin/main` (3 anclas sticky verificadas por `git show`).
- Post-merge en `main`: checks de seguridad ya en SUCCESS; `TypeCheck + Lint + Unit Tests + Build` y `Unit & Integration Tests` en curso al redactar este cierre y monitoreados hasta verde.
- Sin PRs abiertos de esta misión (el único abierto del repo, #1845, pertenece a la misión `ledger-hash-rectification`).
- BD aislada limpia (0/0); worktrees y procesos ajenos intactos.

## 11. Continuidad del programa Responsive & UX

- Piloto POS: #1834 ✓ · Piloto Costeo Dinámico: #1841 ✓ · **Piloto Estructura de Costo: #1846 ✓** — el área Costeo queda servida en sus dos pantallas de tabla (Costeo Dinámico y Estructura de Costo); queda el área **Fichas de costo** (`/?view=cost-sheets`, editor experto ~22k líneas, misión dedicada por alto acoplamiento) y los hallazgos del diagnóstico en IPV/recibos/configuración/finanzas.
- **Siguiente pantalla recomendada: Fichas de costo**, acotando el alcance a la navegación de tabs y la tabla de ficha medidas en el diagnóstico (nav «ARENA…» recortada, tabla de ficha 234px ocultos @360), en una misión propia por su acoplamiento a 60+ componentes.
