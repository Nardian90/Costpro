# Worklog — 16/12/2026 — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PARITY-REMEDIATION-001

**Misión:** cierre de paridad móvil de las acciones de fila de la tabla Experto (`CostSheetFlatTable.tsx`) y saneamiento de evidencias del expediente del piloto #1855. Ciclo completo: preflight → diagnóstico táctil reproducible (BEFORE) → corrección → AFTER → pruebas → PR → CI → merge commit → verificación de main → limpieza net-zero.

**Resultado: CERRADA** — PR único enfocado **#1864** fusionado por merge commit tras CI verde; `main` verificada tras el merge; run propio `FCST-PARITY-20261216-A1` con cleanup net-zero verificado (`data-hygiene-guard.cjs → PASS — net delta = 0`).

---

## 1. Preflight

- `git fetch origin`; `origin/main` real verificado: **`ef32be4c3ba409439bdc24030433f5f2a0297a00`** (merge PR #1861) — las referencias conocidas de la misión (`d3662bd4…`/`da61707…`, merges de #1855/#1856) estaban contenido en la historia pero main había avanzado (merges #1857, #1858, #1859, #1861).
- PRs abiertos al preflight: **#1862** (fix/risk-17 — soft delete guard) y **#1860** (landing portal experience 003) — **sin intervención**; verificación por API de que ninguno de los dos toca `CostSheetFlatTable.tsx`, su test, el expediente de evidencia del piloto ni este worklog (cero solapamiento de archivos).
- Checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio ajeno): **intacto** (cero escrituras; solo lecturas para fetch/worktree).
- Worktree propio: **`/home/z/my-project/wt-parity-remediation-001`** + rama **`fix/responsive-fc-row-actions-parity-20261216`** creados desde `origin/main` real (`ef32be4c3`).
- Documentación leída: `.github/PULL_REQUEST_TEST_POLICY.md` (v1.0: `src/components/**` → MEDIUM; §10 protocolo del agente; §12 flaky/preexisting con evidencia), `.github/pull_request_template.md` (sección CP-BRA-001), worklog del piloto `15122026-responsive-fichas-costo-expert-table-pilot-001.md` (#1855).
- Entorno: `bun install --frozen-lockfile` (1261 paquetes); `.env` de misión generado desde cero apuntando **exclusivamente** al proyecto aislado `CostproE2E` (`lguovmvrozxgssupkwpf`; fail-closed con abort si se detecta la URL de producción); `check-e2e-config.mjs --target project` OK + `verify-remote-e2e.mjs` → «Base aislada PREPARADA».

## 2. Hallazgo inicial (diagnóstico BEFORE, reproducible)

Instrumento propio (`parity-touch-diag.mts`, no commiteado — convención del repo): **contextos táctiles REALES** (`hasTouch:true` + `isMobile:true`) en 360×740, 390×844, 430×932 y 740×360 (paisaje) + control de escritorio 1024×768 (`hasTouch:false`), login real por UI con el usuario del run aislado, navegación determinista `/?view=cost-sheets&tab=main`, clicks/taps nativos, JSONL raw + capturas por fase. Medición de las 5 acciones de fila (`Subir`, `Bajar`, `Restablecer fórmula`, `Agregar fila`, `Eliminar`) por aria-label, con opacidad EFECTIVA (cadena de ancestros) y caja visual (`getClientRects`).

**Resultado BEFORE (raw `before/touch-raw-before.jsonl`; una primera pasada con instrumento sin opacidad efectiva fue sustituida; el protocolo final midió ambas fases con el MISMO instrumento):**

| Contexto | Acciones visibles sin interactuar | Con caja visual | Enfocables por teclado | Tap en la fila las revela |
|---|---|---|---|---|
| 360 táctil | **0/5** | 0/5 (`display:none` del wrapper) | **0/5** | No |
| 390 táctil | **0/5** | 0/5 | **0/5** | No |
| 430 táctil | **0/5** | 0/5 | **0/5** | No |
| 740×360 paisaje táctil | **0/5** (presentes 20×20 pero `effOpacity=0`) | 5/5 sin render visible | 5/5 **con foco invisible** | No |
| 1024 escritorio (control) | 0/5 (hover-only, esperado) | — | 5/5 | — (hover: **Sí**, base correcta) |

`pageOverflowX=0` en los 5 contextos (el defecto no desborda la página). Objetivo táctil de los botones del overlay: 20×20 px (muy por debajo de 44×44) también en escritorio.

## 3. Causa técnica

El piloto #1855 convirtió las acciones de fila en overlay flotante con visibilidad `hidden sm:flex` + revelación por `group-hover`. Consecuencias verificadas (no asumidas):

1. **<640 px (todas las pantallas táctiles objetivo):** `display:none` saca las 5 acciones del árbol visible — ni tap, ni foco, ni teclado. La afirmación del piloto («en táctil <sm ya eran inalcanzables por ser hover-only») era cierta para hover, pero el cambio hizo la pérdida determinista y la dejó sin sustituto.
2. **≥640 px con entrada táctil (paisaje móvil/tablet):** el overlay permanece `opacity-0` dependiente de hover — invisible, no descubrible, con foco de teclado que se recibe sin indicación visible (a11y rota).
3. En táctil, el overlay oculto por hover además **swallowea taps** en su zona (opacity no desactiva hit-testing): hazard preexistente documentado ahora.

## 4. Corrección aplicada (1 archivo funcional + su test)

`src/components/viewport…/cost_sheet/CostSheetFlatTable.tsx` (+ comentario de arquitectura; solo presentación):

1. **Overlay de escritorio intacto en su superficie y handlers**, pero limitado a dispositivos CON hover: `hidden sm:flex` → `hidden sm:[@media(hover:hover)]:flex`. Desktop ≥sm: idéntico (hover reveal verificado en AFTER). Elimina el solape/hazard en táctil ≥sm.
2. **Nueva superficie táctil accesible por fila**: disparador `⋮` (`MoreVertical`, `aria-label="Acciones de fila: {label}"`, `aria-haspopup`/`aria-expanded` de Radix) SIEMPRE visible sin hover (`sm:[@media(hover:hover)]:hidden`; visible en táctil de cualquier ancho y en ventanas <sm de escritorio, restaurando el acceso que el piloto retiró <sm). Visual 28×28 px (estilo inline, anula `size-11` del variant `icon` sin `!important` ni tocar `button.tsx`) + **hit-area 44×44 px exactos** vía `::before` (`before:-inset-[9px]` sobre padding-box 26px; medido 44×44 en navegador).
3. **Menú compacto** (`DropdownMenu` de `ui/dropdown-menu.tsx` — componente existente, sin dependencia nueva; portal → `#adn-portal-host`): 5 `DropdownMenuItem` con `min-h-[44px]` y los **mismos aria-labels** que el overlay (`Subir {label}`, `Bajar {label}`, `Restablecer fórmula de {label}`, `Agregar fila a {label}`, `Eliminar {label}`), **mismos handlers y operaciones exactas**: `reorderMainRow(path,'up'|'down')`, `applySuggested(row.id, path)`, `addMainRow([...path,'children'])`, `setDeleteTarget(true)` (→ el MISMO `AlertDialog` de confirmación existente). Cero lógica de negocio nueva o duplicada.
4. **Guard de click fantasma** (`suppressCellClickUntil`, alcance de módulo): al ejecutarse un ítem del menú, Radix cierra el menú ANTES de que el navegador sintetice el click del tap; ese click cae sobre la celda bajo el ítem y, si ya estaba activa, abría su edición (detectado y reproducido en diagnóstico intermedio). El guard suprime la selección por clic durante 400 ms tras cada acción del menú. No afecta teclado, doble clic ni el overlay de escritorio.

**Intacto:** `FC_COLUMNS` (5 columnas y orden), selección por clic/doble clic/rangos, teclado, Ctrl+C/V TSV, `ColResizeHandle` + persistencia `costpro-fc-col-widths-v1`, `FormulaEditor`, expandir/contraer, anexos, acciones de sección, Precio de Venta Sugerido, header sticky, sin `!important`, sin CSS global, sin dependencias nuevas.

## 5. AFTER — verificación con el mismo instrumento

`after/touch-raw-after.jsonl` + `indicadores.json` (comparativo por contexto) + capturas por fase:

| Contexto | Trigger ⋮ | Menú | Bajar | Subir | Agregar | Restablecer | Eliminar | Teclado | Console |
|---|---|---|---|---|---|---|---|---|---|
| 360 táctil | 28×28 visible, hit **44×44** | 5 ítems ≥44px | 1.1.1→1.1.2 ✓ | restaurado 1.1.1 ✓ | +5 filas ✓ | toast «Fórmulas sugeridas aplicadas» ✓ | diálogo → −30 filas + toast ✓ | Enter abre/foco en menú/Escape cierra ✓ | 0 |
| 390 táctil | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 0 |
| 430 táctil | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 0 |
| 740×360 paisaje | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 0 |
| 1024 escritorio | (oculto por diseño) | — | — | — | — | — | — | — | hover overlay **visible tras hover** ✓, 0 errores |

Resultado determinista e idéntico en los 4 contextos táctiles. `pageOverflowX=0` en todos. Verificación visual de capturas críticas (360 entrada/trigger/menú, diálogo, toast, 740×360, 1024 hover): chips ⋮ discretos alineados a la derecha de CONCEPTO, sin tapar contenido, identidad negro+neón intacta.

**No-regresión interactiva** (`after/noreg-interactivo.jsonl`, **19/19 PASS** @360 táctil y @1024 escritorio): selección por clic (ring), re-clic = edición, edición de Concepto con Enter (store local), ArrowRight mueve el anillo, Ctrl+C copia TSV (`=SUMA(hijos)` verificado en portapapeles), Ctrl+V pega en UM, tras usar el menú la selección por clic sigue funcionando (el guard no bloquea de más), anchos personalizados persisten tras reload (ratio VH 200/120 exacto), `pageOverflowX=0`, sin errores de página.

## 6. Pruebas ejecutadas y resultados

Clasificación de la política: **MEDIUM** (`src/components/**` + responsive; el diff no toca lógica de datos, contratos ni mecanismos de negocio — justificado en el PR).

- **Vitest local:** `cost-sheet-flat-table.test.tsx` — **15/15 PASS** (5 del piloto intactos + 10 de paridad: overlay solo con hover ≥sm, disparador sin hover con hit 44×44, menú 5×44px con nombres idénticos, Subir/Bajar/Restablecer/Agregar/Eliminar con firma EXACTA de handlers verificada contra mocks, eliminación vía el mismo AlertDialog, guard de click fantasma con ventana temporizada, teclado Enter/foco/Escape). Módulo completo: `c-cost-module` (9) + `g2-cost-functional` (10) + `cost-sheet-ficha-id-bar` (4) = **37/37 PASS**.
- **Lint local:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck local:** **OK** (exit 0 con `--max-old-space-size=4096`; el primer intento a 2800MB abortó por OOM del sandbox — registrado).
- **Build local:** **NO superado — OOM duro del sandbox** (SIGKILL con 2800/4096/6144MB; el contenedor tiene 4GB RAM totales). Registrado como limitación, NO presentado como superado; **cubierto por el check obligatorio de CI** (patrón idéntico documentado en los pilotos POS/Costeo/Estructura/Fichas/Tabs/Experto).
- **E2E oficiales del módulo (local, servidor :3000 con `.env` aislado, maquinaria global-setup/teardown oficial):** `accessibility.spec.ts` + `mobile-viewport-audit.spec.ts` + `fc-accessibility.spec.ts` — **23/23 PASS** (3.1 min); `fc-template-picker.spec.ts` + `cost-sheet-flow.spec.ts` — **11/11 PASS** (3.3 min). Teardown oficial: «net delta = 0». (`cost-sheet-flow` cubre la superficie API del módulo, no la tabla — la verificación de la tabla recae en unit + barrido táctil + interactivo, documentado también en el piloto.)
- **CI del PR:** TypeCheck + Lint + Unit + Build (quality), Unit & Integration, E2E Aislado, Security Audit + gates — en verde sobre el head final (ver §8).

## 7. Saneamiento de evidencias (§3 de la misión)

- **Inspección:** `state-file.json` y `cleanup-report.json` del expediente `responsive-fichas-costo-expert-table-pilot-001-20261215/` contenían UUID de admin/tenant/tienda + correo sintético de cuenta de prueba. Búsqueda exhaustiva en todo el expediente (before/after, JSONL, capturas, worklog) y en el repo: **sin duplicados** en otros archivos (verificado por grep de UUIDs/patrones de email/secretos).
- **Corrección:** ambos archivos reescritos conservando trazabilidad técnica no personal: código de misión, `runId` (`FCST-FCTAB-20261215-A1`), fecha/hora (`createdAt`/`cleanedAt`), proyecto (`projectRef` del entorno aislado), **tipos de recurso** (admin/tenant/tienda), **cantidades** (1/1/1), **estado de cada paso del cleanup** (`ok:true`) y resultado net-zero con verificación. **Eliminado:** UUIDs, correo de cuenta de prueba (y cualquier patrón reconstruible), nombre de tienda identificable y contraseña (ya redactada en el original). Campo `sanitizado` con fecha y misión responsable.
- **Expediente de ESTA misión:** `state-file.json`/`cleanup-report.json` nacen saneados (sin credenciales ni UUIDs desde el origen; la copia operativa con credenciales vive fuera del repo y no se versiona).
- **Verificación:** grep final de UUIDs/email de prueba/secretos (`github_pat_`, `sb_secret_`, `sbp_`, `sb_publishable_`, `eyJhbGciOi`, contraseñas) sobre ambos expedientes → **cero coincidencias**.
- **Addendum** en el worklog del piloto #1855 documentando el saneamiento y su trazabilidad.

## 8. Seguridad, aislamiento y cleanup

- Producción (`wthkddeleylijmonclxg`): **nunca conectada ni escrita**. Guardas fail-closed en provision, diagnóstico, interactivo y cleanup (abortan si la URL ≠ `lguovmvrozxgssupkwpf` o contiene la URL de producción).
- Run propio **FCST-PARITY-20261216-A1** (state-file LOCAL no versionado): 1 admin + 1 tenant + 1 tienda vía API real, patrón oficial (`adminCreateUser` sin company_name + tenant por service-role + `POST /api/stores`). La tabla opera sobre **reinicioTemplate LOCAL** — cero escrituras en `cost_sheets`.
- Cleanup con mecanismos oficiales (`hardDeleteTestStore` + `hardDeleteRunUser` + `deleteRunTenantIfEmpty`) → **`data-hygiene-guard.cjs → PASS — net delta = 0`** (stores=0, users=0, 5 tiendas protegidas intactas). Los runs oficiales E2E (dos provisiones efímeras del global-setup) cerraron con su propio «net delta = 0». Recursos de otros runs: sin tocar.
- PRs ajenos #1860/#1862: sin intervención. Checkout de arquitectura: intacto.
- Escaneo de secretos del diff completo: **0 coincidencias**. `.env*` nunca versionados (`git check-ignore` verificado).
- Scripts de misión (provision/diagnóstico/sonda/interactivo/cleanup) NO commiteados (convención del repo); reproducibles desde las descripciones de este worklog + JSONL versionado.

## 9. Incidencias y resolución

1. **Instrumento BEFORE v1 sin opacidad efectiva** (medía opacity del botón, no de la cadena de ancestros): sustituido por medición de opacidad efectiva + `getClientRects`; BEFORE re-ejecutado completo con el instrumento final (ambas fases comparables).
2. **Menú modal Radix previene pointerdown externo**: el primer protocolo AFTER dejaba abierto el menú de medición; el tap del siguiente trigger era consumido por su dismissable layer y el ítem `Bajar` ejecutaba el de la fila equivocada (fila única de su sección → no-op correcto que falseaba el resultado). Resolución: Escape + verificación de cierre antes de cada fase de ejecución.
3. **Click fantasma post-menú** abría edición de una celda bajo el ítem (clic sintetizado tras el cierre): reproducido, causa raíz documentada y corregido con el guard temporizado (con test unitario de ventana).
4. **Bajar/Subir sobre la fila 1.1** son no-ops CORRECTOS (fila única de nivel superior de su sección; guard del store `newIndex` fuera de rango): la verificación de reorden real se hace sobre una fila con hermano (1.1.1 ↔ 1.1.2), idéntica mecánica de handler.
5. **OOM de Build local** (§6): limitación del sandbox, cubierta por CI.
6. **Banner de cookies interceptando taps** en contextos táctiles frescos (localStorage nuevo por contexto): consentimiento pre-inyectado por `addInitScript` en los contextos de medición (comportamiento del banner no relacionado con el defecto ni con el fix).

## 10. Integración

- PR único enfocado: **#1864** — https://github.com/Nardian90/Costpro/pull/1864 — «ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PARITY-REMEDIATION-001 — Paridad táctil de acciones de fila + saneamiento de evidencias» — rama `fix/responsive-fc-row-actions-parity-20261216` desde `origin/main` `ef32be4c3`. Contiene: corrección funcional + pruebas + evidencia BEFORE/AFTER + saneamiento del expediente del piloto + este worklog (2 commits: funcional/evidencia `33ca5dfa8` y cierre documental). Sin mezcla con arquitectura, landing u otros pilotos.
- Plantilla vigente con sección `## Reglas de negocio afectadas (CP-BRA-001)`: **NINGUNA** — el diff es exclusivamente de presentación/accesibilidad en un componente (handlers reutilizados, sin cambios en stores, servicios, cálculos ni contratos; justificado con el diff).
- Declaración de cero escrituras en producción + net-zero del run propio.
- **Merge commit** tras CI verde sobre el head final (verificado por API antes del merge: checks SUCCESS + mergeable clean); sin squash/rebase/force-push/bypass.

## 11. Deuda técnica restante

1. **Objetivos táctiles del overlay de escritorio (20×20 px)**: en desktop con hover el estándar 44px no aplica al cursor, pero si el producto quisiera uniformar, ampliaría el hit-area de los 5 botones del overlay (fuera del alcance de esta remediación para no alterar el comportamiento validado de escritorio).
2. **Focus visible del foco de teclado en táctil ≥sm**: el foco por Tab sobre el disparador muestra el anillo `focus-visible` estándar de Button; el patrón de tabulación dentro de una tabla densa (28px de alto de fila) sigue siendo el comportamiento preexistente del módulo.
3. **Inflación de tabla Chrome** (documentada en #1855 §11.4): sin cambio; el guard y el menú no dependen de ella.
4. Vista Asistida (`CostSheetInteractiveTable.tsx`): sigue como siguiente candidato del programa Responsive & UX (sin regresión por este cambio; no se tocó).

## 12. SHAs y trazabilidad

- Base (origin/main al preflight): `ef32be4c3ba409439bdc24030433f5f2a0297a00`
- Head del PR (final): `33ca5dfa8f8b189c7f16f094356198288d791bfe` (commit funcional/evidencia) + cierre documental de este mismo PR
- Merge commit: registrado en el informe final de la misión (API `PUT /pulls/1864/merge`, método `merge`)
- `main` tras el merge: verificada por fetch + `git branch -r --contains`.
