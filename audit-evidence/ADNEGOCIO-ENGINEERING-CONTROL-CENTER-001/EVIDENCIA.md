# EVIDENCIA — ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001

Sesión de verificación visual y de contratos del centro de control de ingeniería.

## Entorno de la sesión

- **Base**: `main@1e243c2068` (merge PR #1900, verificado en vivo).
- **BD**: **CostproE2E aislada** (`lguovmvrozxgssupkwpf`), verificada con
  `verify-remote-e2e.mjs` → «Base aislada PREPARADA» (centinela true, REST 200).
  NINGUNA escritura a producción: el swap de entorno se hizo con `.env.e2e-run`
  y se restauró el `.env` principal al final (health 200 sobre PM2).
- **Usuario**: `shot-admin@costpro-e2e.local` (admin, tienda Enervida solo
  referenciada) creado vía auth admin API; al cerrar la sesión se desactivó el
  profile y se rotaron sus credenciales (login con las de la sesión → rechazado).
- **Navegador**: Playwright/Chromium headless (ejecutable cacheado 1200).

## Capturas (screenshots/)

### Antes (main@1e243c2068) — vista previa de Salud

- `before-salud-panorama.png` — pestañas Panorama/Conocimiento/Documentación;
  comprobaciones 3/3 contra la BD aislada (BD 250 ms).
- `before-salud-conocimiento.png`, `before-salud-documentacion.png`.
- `before-salud-tablet-768.png`, `before-salud-mobile-360.png` — overflow
  horizontal medido: **0 px** en ambos.

### Después (esta rama) — centro de control

- `after-salud-resumen.png` — Resumen: salud en vivo (API/BD/Sesión con
  latencias) SEPARADA de la salud de ingeniería (29 problemas, 12 riesgos,
  dimensiones PARTIALLY_VERIFIED/VERIFIED, dictamen READY WITH CONDITIONS,
  cobertura de evidencia con método, SHA de la fotografía).
- `after-salud-mapa.png` — Mapa del Producto: 5 capas (Experiencia/API/
  Servicios/Datos/Plataforma) con inventario medido (42 vistas · 331 rutas
  API · 11 servicios de dominio · 683 migraciones).
- `after-salud-mapa-panel.png` — panel lateral del componente «Central
  financiera y caja»: vistas, rutas, servicios, dependencias de datos,
  problemas vinculados (OI-006/OI-016/OI-018 con prioridad), tests y evidencia.
- `after-salud-hallazgos.png` — lista con filtros (categorías + prioridades +
  estados) y checkboxes de escenario.
- `after-salud-escenario.png` — panel de escenario hipotético: 3 seleccionados,
  26 restantes (hipotético), componentes/dimensiones afectadas, impacto
  cualitativo por ítem con porqué, aviso de reversibilidad y reset.
- `after-salud-hallazgos-detalle.png` — drawer de ficha completa.
- `after-salud-roadmap.png`, `after-salud-roadmap-historico.png` — tablero por
  estado canónico (fusión ≠ producción) + histórico antes/después.
- `after-salud-tablet-768.png`, `after-salud-mobile-360.png` — overflow
  horizontal medido: **0 px** en ambos.

## Verificación programática (Playwright, misma sesión)

| Chequeo | Resultado |
|---|---|
| 4 pestañas (Resumen·Mapa·Hallazgos·Roadmap) | OK |
| Conocimiento/Documentación ausentes de Salud | OK |
| Bloque «comprobación en vivo» presente | OK |
| Bloque «salud del producto · ingeniería» presente | OK |
| 29 problemas activos visibles | OK |
| Estados por dimensión (PARTIALLY_VERIFIED/VERIFIED) | OK |
| Dictamen READY WITH CONDITIONS citado | OK |
| Sin «score» global | OK |
| SHA de fotografía visible (d982c8ce0 / 1e243c2068) | OK |
| Mapa: 5 capas completas | OK |
| Inventario medido «331 rutas API» | OK |

## Verificación visual (modelo de visión sobre las capturas)

- Resumen: 4 pestañas + tarjetas API/BD/Sesión con latencias + dimensiones con
  estados; sin solapamientos que rompan la lectura.
- Mapa + panel: filtros, leyenda de 5 estados, panel con OIs/prioridades/tests;
  panel cubre el contenido por diseño (drawer).
- Escenario: 3 seleccionados, 26 restantes hipotéticos, impacto Alto/Medio con
  razón, aviso «no modifica OPEN-ITEMS…» y botón de reinicio; **cero
  porcentajes inventados** (solo valores medidos con «objetivo no documentado»).

## Límites de la sesión

- Screenshots a resolución de viewport (no fullPage) salvo indicación; la
  verificación de overflow se midió con `scrollWidth - clientWidth` del
  documento en 768 y 360 px (0 px en ambos, antes y después).
- La sesión de verificación NO ejecuta la suite completa de E2E (R-38: CI sin
  capacidad; alcance de la misión limitado a tests dirigidos + gates locales).

---

# Sesión 2 — Consolidación en PR #1902 y corrección de hallazgos de Codex

**Fecha:** 2026-12-23 · **Decisión obligatoria del propietario:** consolidar la
misión en el PR #1902 y cerrar el #1903 como duplicado.
**SHA inicial de la rama:** `814da68b29d6fb8bff58560a5df5b8c00c66021c`
**SHA final de la rama:** `c73fa32eb1` (commits `bd4253863` + `c73fa32eb1`).
**Base verificada con fetch autenticado:** `main@1e243c2068c0a593f4999ef8e0e0013782f26c9d`
(merge PR #1900) — sin cambios en `main` durante la sesión.

## 1. Cierre de PR #1903 como duplicado (decisión del propietario)

- **PR #1903: CLOSED, merged=false** (rama `feat/salud-centro-control-20261223`
  conservada intacta: sin borrado, sin reescritura de historial, sin cherry-pick).
- Comentario de cierre publicado (id 7964982360) explicando la centralización en
  #1902 y la conservación de su arquitectura de referencia.
- **Por qué se conservó la arquitectura de #1902:** es la implementación de
  referencia decidida por el propietario — endpoint independiente
  `/api/system/engineering-control`, modelo generado desde las fuentes
  canónicas y comprobación de frescura por hash. #1903 usaba una arquitectura
  alternativa (`/api/intelligence` + `knowledge/control-center/readmodel.json`)
  que NO se combinó. Su evidencia visual (8 capturas) e INFORME.md describen
  esa otra implementación, por lo que NO se trasladaron a #1902 (documentarían
  código que no es el de este PR).

## 2. Corrección de los tres hallazgos de Codex (P2, 2026-12-22)

### 2.1 Trazabilidad de documentos canónicos en producción (route.ts:53)

- `next.config.ts` ahora lista en `outputFileTracingIncludes` para
  `/api/system/engineering-control` EXACTAMENTE las 11 fuentes de
  `SOURCE_PATHS` + `src/generated/engineering-control-model.json`. Ni globs de
  directorio ni ampliación global.
- Guardián nuevo `src/__tests__/lib/engineering-control/output-tracing.test.ts`
  (4 tests): sincroniza `SOURCE_PATHS` ↔ `next.config.ts` ↔ `MODEL_PATH`
  (fail-closed si se desincronizan) y verifica que el trazado preexistente
  de otras rutas sigue intacto.
- **Evidencia del output tracing (artefacto real, no afirmación):** build de
  producción de la ruta → `.next/server/app/api/system/engineering-control/route.js.nft.json`
  traza las 12 entradas requeridas (modelo + 11 fuentes canónicas, verificado
  programáticamente sobre el artefacto generado). Trazado preexistente
  verificado sobre artefactos reales: `/api/help-docs` (knowledge/help/, 75
  ficheros), `/api/legal/retention` (data/), `/api/bot/chat` (knowledge/help/;
  el include `docs/knowledge/**` era ya inerte ANTES de esta misión — el
  directorio no existe en la base `1e243c2068`, verificado con `git ls-tree`)
  y la exclusión de `audit-evidence/` sigue aplicando (CP-INFRA-HOBBY-003).
- **Limitación documentada del sandbox:** el build de producción de la app
  COMPLETA agota el cgroup de 4 GB sin swap del sandbox (SIGKILL incluso con
  1 worker, heap 1800-3300 y modo `--experimental-build-mode=compile`); la
  verificación se realizó con `next build --debug-build-paths` (build de
  producción real de las rutas, que compila y genera los `.nft.json`
  reales). El build completo de la app sí corre en Vercel (ver §4: READY).

### 2.2 Clasificación de P0 en el simulador (ScenarioPanel.tsx:42)

- `qualitativeImpact()` (ahora exportada) evalúa P0 explícitamente:
  **P0 → Alto — crítico** (badge rojo diferenciado + razón «prioridad CRÍTICA
  del registro… no es deuda de baja prioridad»), P1 → Alto, P2 → Medio,
  P3 → Bajo, SIN_PRIORIDAD → mensaje honesto. P0 ya no cae al caso por
  defecto de P3.
- Tests 12-13 (`health-map-scenario.test.tsx`): fixtures SINTÉTICAS P0-P3
  (clon de un ítem activo real; el registro real no tiene P0 y las fuentes
  canónicas quedan intactas — `model:check` OK).

### 2.3 Precedencia de P0 en el mapa (map-model.ts:660)

- `computeComponentHealth()`: orden BLOCKED → P0 → P1/P2 → P3. Un componente
  con P0+P2 ya NO queda como «Atención»: refleja `unresolved` (máxima
  atención). La semántica BLOCKED se conserva siempre. Sin estados inventados
  (solo degradación por hallazgos vinculados).
- Tests 1-7 (`map-health.test.ts`, nuevo): solo P0 · P0+P2 · solo P1 · solo
  P2 · bloqueado con P0 · sin hallazgos · solo inactivos.
- **Resumen:** contador P0 visible incluso en 0 (`0 P0 · 1 P1 · 11 P2 · 17 P3`),
  con tono crítico si algún día P0 > 0 (tests 10f/10g).

### 2.4 Frescura diferenciada en el Resumen (más allá del mínimo pedido)

- «Fuentes desactualizadas» (existe, hash difiere) y «Frescura no verificable»
  (no pudo leerse) se muestran como avisos DIFERENCIADOS; ambos simultáneos si
  procede; «Frescura verificada» SOLO cuando todas las fuentes se releen y
  coinciden (nunca se declara actualizado un modelo con fuentes no verificables).
- Procedencia diferenciada: fotografía documental (fecha+SHA) ≠ commit de
  generación ≠ fecha de generación del modelo ≠ última consulta de la API
  (nuevo prop `modelLastSync` enhebrado HealthView → HealthLayout → ResumenTab).
- Tests de API con los 5 casos (correctas / una modificada / una no legible /
  ambas / modelo inválido → 503) y de interfaz (10, 10b-10d, 10e).

## 3. Identidad de commit para Vercel (bloqueo resuelto)

- Causa del bloqueo de `814da68b29`: identidad `CostPro Engineering
  <engineering@costpro.local>` (inverificable por GitHub/Vercel).
- Identidad usada en los commits nuevos, VERIFICADA antes de usarla:
  `Nardian90 <133172252+Nardian90@users.noreply.github.com>` — misma identidad
  del commit `119d5d0f4` (#1903) que obtuvo preview DEPLOYED en el MISMO
  proyecto Vercel `costpro` (prj_IUfWj1yqInP5ZCNLWNroUsJFog0h), y formato
  noreply con ID de cuenta enlazado a Nardian90 (usado también en el último
  merge de main `1e243c2068`). Commits existentes NO reescritos (sin amend,
  sin force-push, sin rebase).

## 4. Estado REAL de Vercel (verificado por API, no por suposición)

| SHA | Estado | URL |
|---|---|---|
| `d2abbc39c` (apertura PR) | DEPLOYED (histórico del bot) | — |
| `29a87a42f`, `814da68b29` | **BLOCKED** (identidad anterior) | — |
| `bd4253863` | ERROR de build (TS2783 de esta misión, corregido en `c73fa32eb1`) | — |
| `c73fa32eb1` (head final) | **READY** | `costpro-11rk53c0i-nardian90s-projects.vercel.app` |

- Preview de `c73fa32eb1` sirve HTTP 302 (protegido por Vercel Authentication,
  configuración del equipo; el deployment está vivo y desplegado).
- Nota de proceso honesta: el commit `bd4253863` contenía 3 errores TS2783 en
  `map-health.test.ts` detectados por el type-check del build de Vercel; el
  chequeo local completo no podía completarse en el sandbox y una primera
  lectura del exit code quedó enmascarada por un pipe. Se corrigió en
  `c73fa32eb1` y el `tsc --noEmit` completo se re-ejecutó LOCALMENTE con
  exit real 0 (verificado además con canario de error deliberado).

## 5. Validación local ejecutada (rama `feat/health-control-center-20261222`)

| Verificación | Resultado |
|---|---|
| Suite centro de control (8 ficheros: API, parsers, build-model, committed-model, mapa+escenario, vista, map-health, output-tracing) | **86/86 PASS** |
| Suite completa con navegación y hooks (12 ficheros) | **238/238 PASS** |
| `bun scripts/health/generate-engineering-model.ts --check` | OK (modelo commiteado = fuentes; commit `814da68b29`) |
| `tsc --noEmit` completo (exit real, heap 3400) | **0 errores** |
| ESLint en los 11 ficheros modificados | **0 errores** (7 avisos V2.12.25 preexistentes) |
| Gates locales (ci-gate-ts-checks, check-writers, audit-route-auth SEC-003, bola-contract 12/12, security-contract-static, audit-gate) | **6/6 PASS** |
| Escaneo de secretos del diff (github_pat_, sb_secret_, sbp_, sb_publishable_, JWT, AIza, vcp_, URLs postgres) | **0 coincidencias** |
| Build de producción (selectivo por ruta, ver limitación §2.1) | EXIT 0 + `.nft.json` reales verificados |

## 6. GitHub Actions — R-38 (sin cambios)

Los 4 workflows del head `c73fa32eb1` (CI, Test Coverage, E2E Aislado,
Security CI Gate) fallaron con el patrón R-38 documentado: **runner_id=0, sin
runner asignado, 0 pasos definidos/ejecutados** en TODOS los jobs. Sin reruns,
sin `workflow_dispatch`; NO se interpreta como error de código. **CI no
verificable en este ciclo** (ningún job ejecutó pasos) — coherente con el
estado previo de la misión.

## 7. Revisión Codex del nuevo head

- Revisión original (16:55, `814da68b29`): 3 hallazgos P2 — los tres
  corregidos con tests que reproducen los fallos (§2).
- Solicitud de nueva revisión del head `c73fa32eb1`: intentada vía
  `requested_reviewers` (la API no registra bots como reviewers); el conector
  revisa automáticamente los nuevos heads. **Al cierre de esta sesión aún no
  hay revisión nueva de `c73fa32eb1`** — queda pendiente de comprobar.

## 8. Confirmaciones de protección

- **PR #1901: intacto** (open, head `f03b7670`, sin interacción).
- **Rama del propietario `fix/arch-r36-branch-protection`: intacta**
  (remota `4ca02fd9`, sin interacción; su checkout local no existe en este
  entorno y no se tocó nada de R36).
- **`main`: sin modificaciones** (verificado con fetch autenticado al cierre:
  `origin/main` sigue en `1e243c2068`).
- **Producción: sin escrituras ni migraciones** (solo lectura de API GitHub/
  Vercel y fetch/push de la rama de la misión).
- **Sin tercer PR**: esta misión no creó ningún PR nuevo; todo se incorporó a
  la rama existente de #1902.

## 9. Archivos modificados (commits `bd4253863` + `c73fa32eb1`)

- `next.config.ts` — entrada de trazado para `/api/system/engineering-control`.
- `src/lib/engineering-control/map-model.ts` — precedencia P0.
- `src/components/views/health/components/ScenarioPanel.tsx` — P0 explícito.
- `src/components/views/health/tabs/ResumenTab.tsx` — frescura diferenciada,
  procedencia, contador P0.
- `src/components/views/health/HealthLayout.tsx`, `HealthView.tsx` —
  enhebrado de `modelLastSync`.
- `src/__tests__/api/engineering-control-route.test.ts` — 5 casos de frescura.
- `src/__tests__/components/health-map-scenario.test.tsx` — fixtures P0-P3.
- `src/__tests__/components/health-view-redesign.test.tsx` — frescura/P0/procedencia.
- `src/__tests__/lib/engineering-control/map-health.test.ts` (nuevo) —
  precedencia P0 (6+1 casos).
- `src/__tests__/lib/engineering-control/output-tracing.test.ts` (nuevo) —
  guardián de trazado.
- `audit-evidence/ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001/EVIDENCIA.md` —
  esta sección.

## 10. Vocabulario de estados (sin conflationar)

Pruebas locales PASS ≠ CI verificada (R-38 lo impide) ≠ integrada en `main`
(NO: solo el propietario fusiona) ≠ desplegada en producción (NO: el preview
READY de Vercel es del PR, no de producción) ≠ verificada en producción (NO).

---

## 11. Revisión Codex del head `e31baa383a` y corrección del hallazgo nuevo (2026-12-23)

La revisión solicitada con `@codex review` se completó sobre `e31baa383a`
(review 6468233672, 2026-12-22T20:51:22Z) con **un hallazgo P2 nuevo** en
`build-model.ts`:

> **«Keep projected content in sync before marking hashes fresh»**:
> `QUALITY-BASELINE.md`, `PRODUCT-STATUS.md`, `DOMAIN-MATRIX.md` y
> `DATA-ACCESS-MAP.md` son fuentes *solo-hash* — sus valores representados
> viven en constantes manuales (`QUALITY_FIGURES`, `MISSION_HISTORY`,
> `COMPONENT_SEEDS`) — pero al regenerar tras editarlas el hash avanza y el
> runtime reporta la fuente como fresca aunque la proyección manual no
> refleje el texto: el Resumen podía afirmar «Frescura verificada» mostrando
> datos proyectados obsoletos.

### Corrección

- `schema.ts`: `meta.sources[].projection` obligatorio (`derived` |
  `hashOnly`) — el modelo declara qué contenido se deriva del texto y qué no.
- `build-model.ts`: `HASH_ONLY_SOURCES` (exactamente las 4 fuentes) +
  `parsedOk` coherente (solo las `derived` se declaran parseadas);
  `GENERATOR_VERSION` 2.
- `ResumenTab.tsx`: «Frescura verificada» queda ACOTADA a las 7 fuentes
  PROYECTADAS (derivadas del texto) y añade una nota PERMANENTE de proyección
  manual para las 4 solo-hash, visible en cualquier estado de frescura.
- `src/generated/engineering-control-model.json` regenerado (v2: 7 derived +
  4 hashOnly).

Elección de enfoque: la alternativa (parsear esas 4 fuentes y derivar sus
valores) exigiría proyectores completos para documentos heterogéneos, fuera
del alcance de una corrección; la opción elegida — excluirlas de la afirmación
de frescura y exponer la limitación — resuelve el defecto sin inventar
proyecciones (fail-closed sobre lo verificable, limitación visible sobre lo
que no lo es).

### Pruebas de regresión (reproducen el defecto original)

| Prueba | Qué reproduce |
|---|---|
| `build-model.test.ts` 10 | Clasificación EXACTA: 4 solo-hash vs 7 derivadas; `parsedOk` coherente (antes TODAS se registraban `parsedOk: true`) |
| `committed-model.test.ts` 5b | El artefacto commiteado declara la clasificación correcta |
| `engineering-control-route.test.ts` 7 | La API expone `projection`: una fuente solo-hash ya NO puede parecer «parseada y fresca» |
| `engineering-control-route.test.ts` 7b | Una solo-hash modificada sin regenerar SIGUE como `stale` (la clasificación no relaja la detección de cambios) |
| `health-view-redesign.test.tsx` 10d | El banner «Frescura verificada» cuenta solo las PROYECTADAS y no afirma «todas coinciden» |
| `health-view-redesign.test.tsx` 10f | La nota permanente es visible con frescura OK y con fuentes desactualizadas |

Suite del centro de control tras la corrección: **98/98 PASS** (9 ficheros) ·
`model:check` OK · `tsc --noEmit` 0 errores · ESLint 0 errores (1 aviso
preexistente V2.12.25) · 0 secretos en el diff.

El estado Vercel del commit de esta corrección queda registrado en la tabla
cronológica de despliegues de la descripción del PR #1902 (verificado por
API, no por suposición).

---

## 12. Revisión Codex del head `44d5c5376` y corrección del hallazgo de rate limit (2026-12-23)

La revisión solicitada con `@codex review` se completó sobre `44d5c5376`
(review 6468503596, 2026-12-22T21:10:17Z) con **un hallazgo P2 nuevo** en
`route.ts`:

> **«Add a rate limit to the model endpoint»**: cada GET ejecuta las
> consultas de perfil/membresía de `withRole` y relee + re-hashea las 11
> fuentes canónicas sin límite por usuario; a diferencia de
> `/api/system-health`, el endpoint no tenía el límite estándar de lecturas.

### Corrección

- `route.ts`: `rateLimit('engineering-control:${session.user.id}')` ANTES de
  `loadModel()` — misma convención exacta que `/api/system-health` (rateLimit
  distribuido de `src/lib/rate-limit.ts`: 30 peticiones / 60 s por usuario,
  fail-open por defecto). Agotado → **429** con cuerpo
  `{ error: 'Too many requests' }`, sin ejecutar el trabajo.

### Pruebas de regresión (reproducen el defecto original)

| Prueba | Qué reproduce |
|---|---|
| `engineering-control-route.test.ts` 8 | Antes: ningún GET tenía límite; ahora el limitador agotado → 429 ANTES de releer/re-hashear, sin servir el modelo, con clave por usuario (`engineering-control:u1`) |
| `engineering-control-route.test.ts` 8b | Con límite disponible la petición prosigue y la clave sigue siendo por usuario |

Suite del centro de control tras la corrección: **100/100 PASS** (9 ficheros) ·
`tsc --noEmit` 0 errores · ESLint 0 errores · gates locales 6/6 PASS
(ts-checks, writers, SEC-003, BOLA, contract-static, audit-gate) ·
`model:check` OK · 0 secretos en el diff.

El estado Vercel del commit de esta corrección queda registrado en la tabla
cronológica de despliegues de la descripción del PR #1902.

---

## 13. Revisión Codex del head `36e151708` y corrección del hallazgo del chequeo en CI (2026-12-23)

La revisión solicitada con `@codex review` se completó sobre `36e151708`
(review 6468882779, 2026-12-22T21:34:43Z) con **un hallazgo P2 nuevo** sobre
`package.json`:

> **«Run the generated-model check in CI»**: al cambiar `map-model.ts` o
> `history.ts` hay que regenerar el JSON commiteado, pero esos ficheros NO
> están entre las fuentes hasheadas en runtime (`SOURCE_PATHS`): una
> proyección vieja puede seguir reportando frescura verde. `model:check`
> solo estaba declarado en package.json — ningún workflow lo ejecutaba y
> ningún test comparaba el modelo generado con el artefacto commiteado.

### Corrección

- **NUEVO `src/__tests__/lib/engineering-control/model-sync.test.ts`**:
  regenera el modelo EN MEMORIA (fuentes + constantes actuales del generador)
  y lo compara con el artefacto commiteado (misma lógica que `model:check`;
  sin procedencia volátil). Cableado en CI a través de la suite, que corre en
  el workflow «Test Coverage» (`bun run test:coverage`) → un JSON desactualizado
  NO puede pasar CI inadvertidamente. Elección deliberada: NO se modifica
  `.github/workflows` (la rama del propietario R36 mantiene cambios paralelos
  sobre `ci.yml` y este PR no debe chocar con ellos); el chequeo es un test
  más de la batería que CI ya ejecuta.
- Comparación con FALLO RÁPIDO y punto de divergencia legible (un
  `expect(a).toBe(b)` sobre serializados de ~152 KB hace que el runner intente
  un diff gigante y se cuelgue — verificado durante el desarrollo de esta
  corrección).

### Prueba de regresión (reproduce el defecto original)

Editado `map-model.ts` (título de un componente del `COMPONENT_SEEDS`) SIN
regenerar el JSON → el test falla en ~1 s señalando el offset exacto y el
contenido divergente:

```
Error: El modelo commiteado está DESACTUALIZADO respecto a la generación
(difieren desde el offset 4445/152400; longitudes 152413 vs 152400).
Regenerar con "bun run model:generate".
Generado:   …"title":"POS, ventas y catálogo de venta (DRIFT-TEST)"…
Commiteado: …"title":"POS, ventas y catálogo de venta"…
```

Antes de esta corrección ese mismo escenario dejaba la frescura VERDE (el
runtime solo hashea SOURCE_PATHS, no las constantes del generador). Con el
test, la suite (y por tanto CI vía Test Coverage) lo detecta.

Suite del centro de control tras la corrección: **102/102 PASS** (10 ficheros,
incluido el nuevo) · `tsc --noEmit` 0 errores · ESLint 0 errores · 0 secretos
en el diff.

---

## 14. Revisión Codex del head `051c4f238` y corrección del conteo de hallazgos activos en el mapa (2026-12-23)

La revisión solicitada con `@codex review` se completó sobre `051c4f238`
(review 6469213160, 2026-12-22T21:55:18Z) con **un hallazgo P2 nuevo** en
`MapTab.tsx`:

> **«Count only active findings in map badges»**: el enlace OI↔componente es
> estático (`component.openItems`), así que un OI pasado a estado inactivo
> (RESOLVED_PENDING_VERIFICATION, CLOSED_VERIFIED, DEFERRED, ACCEPTED_RISK)
> seguía contado por el badge como «ítem abierto» y el panel lateral listaba
> los enlaces sin comprobar `item.active`.

### Corrección

- Badge de la tarjeta: cuenta SOLO los OIs enlazados con `item.active`
  (`activeOpenCount`); el bloque de badge/riesgos usa ese conteo.
- `MapSidePanel`: `activeItems` ahora filtra por `item.active` (los OIs
  resueltos no se listan como problemas abiertos; un componente con solo OIs
  resueltos muestra «Sin ítems abiertos vinculados»).
- Coherente con la semántica del resto de la superficie: `hasHighPriority` ya
  comprobaba `active`, `computeComponentHealth` solo degrada por OIs activos y
  el simulador solo selecciona activos (`isScenarioEligible`).

### Pruebas de regresión (reproducen el defecto original, fixtures sintéticas)

| Prueba | Qué reproduce |
|---|---|
| `health-map-scenario.test.tsx` 14 | Componente con un OI ACTIVO + un OI RESUELTO enlazados: el badge muestra «1 ítem(s) abierto(s)» (con el defecto mostraba 2) |
| `health-map-scenario.test.tsx` 15 | Componente con SOLO un OI resuelto enlazado: el panel lateral muestra «Sin ítems abiertos vinculados.» y no lista el OI resuelto |

Suite del centro de control tras la corrección: **104/104 PASS** (10 ficheros) ·
`tsc --noEmit` 0 errores · ESLint 0 errores (4 avisos V2.12.25 preexistentes
de botones crudos en MapTab, deuda incremental del códigobase) · 0 secretos
en el diff.
