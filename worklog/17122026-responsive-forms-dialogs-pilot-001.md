# Worklog — 17/12/2026 — ADNEGOCIO-RESPONSIVE-UX-TRANSVERSAL: FORMS & DIALOGS PILOT 001

**Misión:** continuar el programa responsive de ADNegocio **abandonando el área de Fichas de Costo** (sus flujos principales ya tienen pilotos específicos): identificar y corregir **un cuello de botella real de experiencia móvil en formularios, diálogos o flujos de edición** en un dominio funcional no cubierto, con diagnóstico, selección fundamentada, implementación, pruebas, evidencia, PR, integración por merge commit y verificación posterior.

**Resultado: CERRADA** — PR funcional integrado por **merge commit** tras checks verdes (preautorización del propietario; SHA de merge en el informe de cierre y en el registro del PR). Este worklog se publica dentro del mismo PR enfocado (código + tests + evidencia).

**Principio rector:** medir antes de modificar — ningún cambio sin defecto demostrado por medición reproducible en navegador real con contextos táctiles.

---

## 1. SHA base y preflight

- `git fetch origin`; `origin/main` verificado por fetch + GitHub API: **`0843fe489c4c4099c6e4c26a5271ff68a0df7b87`** (merge PR #1870, docs/risk-reconcile-20261217).
- PRs abiertos al preflight: **0** (verificado por API). Trabajos paralelos sin intervención: el checkout principal del propietario (`/home/z/my-project/Costpro`, rama `audit/architecture-global-001-20261209`, working tree sucio heredado) **permaneció intacto** — cero comandos de escritura sobre él (solo lecturas de su `.git` para fetch/worktree). Landing (`/1860`, `/1857`, `/1858`): sin solapamiento.
- Worktree propio: **`/home/z/my-project/worktrees/forms-dialogs-pilot-001`** + rama **`fix/responsive-forms-dialogs-pilot-20261217`** desde `origin/main` real.
- Política vigente leída desde `origin/main`: `.github/PULL_REQUEST_TEST_POLICY.md` (§4.2: `src/components/**` responsive → **MEDIUM**; FULL E2E required: NO), plantilla de PR, worklogs de continuidad de los 8 pilotos anteriores (POS tablet/closure, Costeo, Estructura, Fichas nav/tabs/expert/paridad/Vista Asistida) y el diagnóstico raíz `12122026-responsive-diagnostic-001.md`.
- Entorno: `bun install --frozen-lockfile` (1.261 paquetes, bun 1.3.14 EXACTO); `.env` de misión exclusivamente contra el proyecto aislado `CostproE2E` con verificación fail-closed (`check-e2e-config.mjs --target project` OK; `verify-remote-e2e.mjs` → «Base aislada PREPARADA», centinela `e2e_is_isolated_db()=true`).
- Servidor de misión propio (PM2 `costpro-formsdlg` en worktree propio; ningún proceso/servidor ajeno existía en el sandbox — procesos no persisten entre sesiones); run **FORMS-DLG-20261217-A1** provisionado con la maquinaria oficial (`provisionRunEnv`: admin + plantel demo + tenant + 2 tiendas piloto vía API real) tras crear el **state-file** (convención §6: creado ANTES de provisionar).

## 2. Diagnóstico y selección del objetivo [MEDIDO, reproducible]

Barrido propio Playwright (no versionado — convención de misión): **9 viewports (320/360/390/430/768/1024/1366/1920 + 740×360 paisaje) × 7 vistas de módulos NO cubiertos** (catalog, inventory, purchase-orders, recepcion, reception_list, accounts_receivable, finanzas) con métricas de página (overflow X, contenedores de scroll, objetivos táctiles, inputs <16 px) + **24 diálogos/formularios medidos con geometría completa** (rect, scroll interno, alcanzabilidad del footer tras scroll, grids 2-col, fuentes) + login real por UI + banner de cookies descartado (convención `session.fixture`); contextos táctiles reales (`hasTouch`/`isMobile`) y login por UI; JSONL + capturas en `audit-evidence/forms-dialogs-pilot-001-20261217/diagnostico/`.

Ningún desborde horizontal de página en ninguna vista (0 px en las 63 mediciones de página). Los defectos encontrados se clasificaron según §4 de la misión:

| Hallazgo (medido) | Clasificación | Decisión |
|---|---|---|
| **D1 — `InventoryAdjustmentModal` (Inventario, variante móvil Drawer): contenido recortado SIN scroll de usuario.** Wrapper `overflow-hidden h-full` + altura del contenido no restringida ⇒ 875/782/716/650/702 px ocultos @320/360/390/430/740×360; la rueda real no movió nada (`scrollTop` 0); campos de **Motivo (chips), textarea, Fecha de Operación y Vista Previa del Resultado** inalcanzables; @320 incluso el primer campo del formulario quedaba fuera del área visible, y el footer fijo permitía Confirmar sin ver el formulario | **DEFECTO** (gravedad alta: flujo núcleo diario de almacén; frecuencia alta; aislamiento total — grep: único archivo de la app con ese patrón) | **PILOTO SELECCIONADO** |
| `CreateProductModal` (Catálogo): fila Precio (input `flex-1` + select moneda `w-20`) con `min-width` intrínseco ⇒ overflow interno 16–205 px recortado por `overflow-x-hidden` sin scroll; el selector de moneda queda totalmente fuera del área visible @320–390 (y 93 px de recorte residual en 768–1920). Mismo patrón en `EditProductModal` (filas de precio con `w-24`) | Defecto real medido | **Documentado para próximo ciclo** (§2 exige UN solo objetivo; no ampliar alcance) |
| Modal «Nueva OC»: 6/10 inputs con fuente <16 px (auto-zoom iOS); overflow interno 56 px @320 / 16 px @360 | Mejora necesaria pero menor | Documentado |
| Diálogos de catálogo: 5/14 y 12/19 botones táctiles <40 px | Mejora necesaria pero menor | Documentado |
| @768 el kebab de la tabla de inventario no es alcanzable sin scroll horizontal (`min-w-[920px]`) | Limitación preexistente (hallazgo #2 del diagnóstico 001, ya documentado) | No modificado (fuera de alcance) |

**Justificación de la selección de D1 contra los criterios de §2:** impacto real (mitad del formulario inutilizable en la operación diaria de ajuste de stock), gravedad máxima en móvil (sin camino de scroll — no es un problema estético), frecuencia alta (módulo Inventario, explícitamente requerido por la misión y sin cobertura previa), aislamiento perfecto (patrón único en la app; un solo archivo), cero solapamiento con PRs/paralelos, y sin reglas de negocio afectadas (solo clases de presentación en la rama móvil).

## 3. Causa técnica [MEDIDA]

En móvil el modal renderiza un Drawer vaul (`max-h` del drawer ⇒ altura usada 512–746 px). El wrapper interno `overflow-hidden h-full` recorta; el bloque de contenido declara `overflow-y-auto` pero su altura es **auto** (no restringida) ⇒ `scrollHeight == clientHeight` ⇒ el scroll interno nunca se activa. Además, `h-full` del nodo raíz **no resuelve** contra un flex-item encogido (la altura tratada como auto deja el raíz a 1362 px) — verificado con probe de DOM en vivo (`probe-debug-scroll.mjs`): rueda real ⇒ `scrollTop` 0 en el contenedor recortado; scroll programático sí funciona (contenedor `overflow-hidden` es scrollable solo por JS — invisible para el usuario).

## 4. Decisión de diseño e implementación (1 archivo, mínimo)

**`InventoryAdjustmentModal.tsx`** (único archivo funcional del diff):
1. Wrapper del drawer: `overflow-hidden h-full` → **`overflow-y-auto no-scrollbar h-full`** — el wrapper se convierte en el área de scroll REAL del formulario (mecanismo robusto: no depende de resolución porcentual). `no-scrollbar` conserva la estética ADNegocio (sin scrollbar visible, negro + verde neón intacto).
2. Bloque de contenido (rama móvil): `p-6 pb-32` → **`p-6 pb-32 flex-1 min-h-0`** — doble mecanismo defensivo: si el motor resolviera la altura del raíz, el `overflow-y-auto` del contenido se activa con restricción de altura. Sin efecto colateral si no resuelve.
3. **Rama escritorio sin cambios** (overlay exterior ya resuelve el scroll — medido idéntico antes/después en 1024/1366/1920).

**Intacto:** handlers, validaciones, `calcularAjusteInventario`, `onConfirm`/payload, fechas de operación (política Habana), permisos, store, DrawerContent compartido (`ui/drawer.tsx`), otros modales, componentes globales, CSS global, arquitectura y landing. Sin `!important`, sin dependencias nuevas, sin confirmaciones nativas del navegador.

## 5. Resultados AFTER → criterios (misma herramienta y viewports)

| Viewport | Antes | Después | Rueda (user) | Campos alcanzables |
|---|---|---|---|---|
| 320 | CLIP 875 px, sin scroll | scroller activo (scMax 875) | None → **875 (máx)** | 0/6 → **6/6** |
| 360 | CLIP 782 px | scroller 782 | None → **782 (máx)** | 1/6 → **6/6** |
| 390 | CLIP 716 px | scroller 716 | None → **716 (máx)** | 1/6 → **6/6** |
| 430 | CLIP 650 px | scroller 650 | None → **650 (máx)** | 2/6 → **6/6** |
| 1024/1366/1920 | overlay-desktop | overlay-desktop (idéntico) | igual | 6/6 → 6/6 |
| 740×360 | CLIP 702–724 px | scroller 702 | None → **702 (máx)** | 0/6 → **6/6** |

«Alcanzable» = en alguna posición de scroll de usuario el campo está íntegramente dentro del drawer Y sin oclusión por el footer fijo (5 posiciones de scroll por campo, con detección de solape). Capturas antes/después + `inv-adjust-despues-abajo-*` (estado scrolleado al fondo: motivo, fecha y vista previa visibles). Interacciones funcionales verificadas por suite unitaria: cancelar, confirmar con payload preexistente, guard de motivo, campos y aria-labels intactos.

## 6. Pruebas ejecutadas y resultados

Clasificación `.github/PULL_REQUEST_TEST_POLICY.md`: `src/components/**` + responsive → **MEDIUM** (sin lógica de negocio, datos ni seguridad; `FULL E2E required: NO` — justificado en el PR).

- **Vitest (nueva suite):** `src/__tests__/components/inventory-adjustment-modal-responsive.test.tsx` — **6/6 PASS** (wrapper del drawer como scroller real, `flex-1/min-h-0` en rama móvil, rama escritorio sin cambios, campos/acciones preexistentes, onClose, onConfirm con payload, guard de motivo). Mocks con la misma autoridad que las suites vecinas; validador real de fechas conservado (`importOriginal`).
- **Vecinas sin regresión:** `inventory-row-actions` 4/4, `inventory-mobile-row`, `inventory-display-mode`, `adjustments-toggle-tabla`, `POSOperationDateSection`, `ValeSalidaCreateModal-fecha` — **30/30 PASS** (junto con la nueva).
- **E2E focalizada del módulo (local, servidor de misión, maquinaria oficial):** `e2e/inventory.spec.ts` + `e2e/inventory-display-mode.spec.ts` → **19/21 PASS**; los 2 fallos (`inventory-display-mode` §CP-… y §10 móvil, timeout de login por UI) **reproducidos idénticos contra `origin/main` SIN el cambio del piloto** (stash + re-run) ⇒ **preexistentes, no atribuibles a este PR** (evidencia en el PR).
- **Lint:** exit 0 — **0 errores / 1717 warnings = baseline exacta de main**.
- **TypeCheck (local):** **PASS** (`tsc --noEmit`, exit 0, heap 2800 MB).
- **Build (local):** cubierto por el job CI `quality` (TypeCheck + Lint + Unit + Build) — la limitación de OOM del sandbox para builds locales está documentada desde los pilotos POS/Costeo/Estructura/Fichas; la verificación obligatoria se completa en CI.

## 7. Seguridad, entorno y cleanup

- **Cero escrituras en producción:** todo el ciclo (servidor, barridos, E2E) contra el proyecto aislado `CostproE2E` con guard fail-closed (`assertIsolatedDb`); run provisionado vía `provisionRunEnv` oficial con guard de protegidos.
- **Cleanup net-zero:** el run FORMS-DLG-20261217-A1 (y el run efímero E2E-20261217-… de las suites) fueron eliminados por la **teardown oficial** de Playwright (borrado duro por id del context — sin patrones globales): «net delta = 0» PASS; `inventory-display-mode` de baseline también cerró con teardown PASS. Reporte en `cleanup-report.json` del expediente. Sin intervenciones sobre tiendas/usuarios protegidos ni recursos de otros.
- **Expediente saneado:** `audit-evidence/forms-dialogs-pilot-001-20261217/` — escaneo automático de patrones de secretos (PAT de GitHub, claves de servicio de Supabase, JWT, contraseñas de BD), correos y UUIDs → **0 coincidencias**; capturas ≥768 recortadas en el bloque de usuario del sidebar (convención del programa); `state-file.json` versionado contiene solo tipos/cantidades/estados; el context operativo con credenciales permanece local (`​.e2e-run-contexts/`, no versionado).
- **Herramientas de barrido NO versionadas** (convención de misión): `scripts/e2e/run/*.mjs` permanecen sin trackear.

## 8. Riesgos residuales demostrados

1. **Hallazgos documentados no corregidos en este ciclo** (CreateProductModal/EditProductModal moneda recortada; fuentes <16 px en Nueva OC; objetivos táctiles en catálogo; tabla de inventario @768) — medidos y con fix candidato; requieren sus propios pilotos por la regla de UN objetivo.
2. **El drawer sigue limitado a ~80 vh de altura** (vaul): en 320×640 el área visible del formulario es de ~488 px y exige scroll para todo el formulario — ahora con scroll de usuario real y verificado; no se introdujeron indicadores falsos ni scroll innecesario en escritorio.
3. **Los 2 fallos preexistentes de `inventory-display-mode` (login por UI)** siguen abiertos en main — fuera del alcance de esta misión; atribuidos a baseline con evidencia.

## 9. PR

- PR enfocado con componente + tests + evidencia + este worklog: rama `fix/responsive-forms-dialogs-pilot-20261217`; base `0843fe489c4c4099c6e4c26a5271ff68a0df7b87`; SHA de merge en la descripción del PR y en el informe de cierre.
- Integración: **merge commit** tras checks obligatorios verdes (preautorización del propietario). Sin squash, sin rebase, sin force-push, sin bypass.
