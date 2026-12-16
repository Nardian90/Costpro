# ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 — Worklog / Informe de entrega

**Misión:** ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 (CINEMATIC CONTINUITY, VISUAL REFINEMENT & POST-MERGE HYGIENE)
**Fecha:** 2026-12-16 · **Base:** main `9831b53` (merge del PR #1848) · **Rama:** `feat/cinematic-polish-003-20261216`
**PR:** (se abre con esta entrega) · **Concepto:** «UNA SOLA PELÍCULA»
**Dirección de arte:** `ART_DIRECTION.md` (mismo directorio) · **Evidencias:** `evidencias/antes|despues/`

---

## 1. Higiene post-merge (FASE 2) — commit `6a4969053`

Retiradas las dos herramientas auxiliares temporales de la misión 002 (confirmadas presentes en
main, sin referencias en scripts/workflows/contratos; solo citadas en el worklog histórico):

- `e2e/scripts/cleanup-cinematic-preexisting-residues.ts`
- `e2e/scripts/list-cinematic-residues.ts`

Motivo: el script de limpieza ejecutaba eliminaciones físicas con `SUPABASE_SERVICE_ROLE_KEY` sin
verificar autónomamente que el proyecto configurado fuese la BD E2E aislada. El worklog 002 recibió
la sección §9 de cierre post-merge. **No se ejecutó ningún script de limpieza, no se tocó
`hard-cleanup.ts` ni `protected-resources.ts`, no se borraron tiendas ni usuarios, no se cambió de
proyecto Supabase, no se modificó ningún recurso productivo.** La evidencia histórica quedó intacta.

## 2. Concepto artístico aplicado (FASES 3-7)

Diagnóstico con 7 hallazgos (H1-H7, ver ART_DIRECTION.md §2) sobre capturas base de los 5
viewports + lectura integral de los componentes. Tres áreas:

**A. Continuidad física splash → hero → cine (FASE 4, prioridad principal)**

- **Puente de energía independiente** (`HeroSplashHandoff` en `HeroSection.tsx`, capa 2.6 sobre el
  canvas): escucha única de `adn-splash-done` (evento existente de AdnSplash, ahora exportado como
  constante compartida); en el instante del barrido, la línea de horizonte se enciende (+60 ms), el
  suelo recibe un bloom (pico ~0.8 s) y el núcleo un halo transitorio (+160 ms). Tres keyframes CSS
  de una pasada que terminan en opacity 0; la capa se desmonta a los 2.6 s (coste residual cero).
  Solo existe si el splash sonó de verdad (una vez por sesión). **No se toca `.cinema-sweepline` ni
  el timeline maestro de GSAP** (contrato pager-contract): la sincronización directa con el
  sweepline del escenario era inviable sin acoplar motores — el puente es el «puente visual
  independiente» que la misión prevé para ese caso.
- **Cascada del hero alineada al barrido** (solo primera visita con splash): los beats originales
  (CTAs 1.32 s, scroll-cue 2.1 s) sucedían DETRÁS del splash — el visitante veía «conteo → escena ya
  montada». Ahora los CTAs entran a +0.55 s del evento y el scroll-cue a +1.15 s (cuando el barrido
  revela y la energía aterriza); sin splash pendiente se conservan los beats originales; failsafe de
  8 s. La firma de marca permanece estática (MOTION-REFINEMENT-003 §2.1 intacto).

**B. Refinamiento de profundidad e iluminación (FASE 5)**

- Contraluz del núcleo (H3): halo radial en el plano profundo de `AdnHeroStage`, DETRÁS de la moneda
  3D — separa su silueta del negro **sin tocar `AdnCoreIdentity`** (compartido con dashboard y
  screensaver).
- El glow del horizonte de escritorio respira (H4): `adn-cine-glow-soft` (0.8→1.0, 9 s, contenida) —
  misma vida que ya tenía el móvil.
- Parallax con carácter (H5): inercia diferenciada por plano (lerp 0.04 en arcos profundos, 0.07 en
  rocas de primer plano) y profundidades más separadas (arcos −8, rocas +16/+21) — los planos
  responden con personalidad propia, sin desplazamientos excesivos.

**C. Microinteracciones y móvil (FASES 6-7)**

- Eco del primario: la flecha del CTA secundario desciende 2 px en hover (el primario desplaza la
  suya a la derecha). Sin cursores personalizados, sin rebotes, sin glows pesados (contrato
  CONSISTENCIA-005 intacto).
- Scroll-cue táctil ≥ 44 px de altura clicable.
- Móvil (H6): N de cristal al 64 % (antes 58 %) con halo reforzado (0.18) y drop-shadow más vivo
  (0.38); arcos más legibles (150 % de ancho, 0.55 — antes 170 %, 0.50); pedestal sin cambios de
  posición. Composición completa 2D conservada; sin giroscopio ni sensores.

## 3. Archivos modificados

| Archivo | Cambio |
|---|---|
| `src/components/landing/AdnSplash.tsx` | Exporta `ADN_SPLASH_SESSION_KEY` y `ADN_SPLASH_DONE_EVENT` (compartidos, sin literales duplicados). Lógica intacta. |
| `src/components/landing/HeroSection.tsx` | Puente `HeroSplashHandoff` (capa 2.6); cascada CTAs/scroll-cue alineada al barrido con failsafe; `adn-cine-glow-soft` en Layer 2.2; flecha del secundario; scroll-cue táctil. |
| `src/components/landing/AdnHeroStage.tsx` | Contraluz del núcleo; parallax con inercia por plano (escritorio y móvil); profundidades 16/21; N móvil 64 % + halo reforzado; arcos móviles 150 %/0.55. |
| `src/styles/landing-cinematic.css` | Keyframes del puente (line/bloom/halo, una pasada, forwards); `adn-cine-glow-soft`; reduced-motion ampliado a las clases nuevas. |
| `scripts/landing-cinematic-validate-003.mjs` | NUEVO: validador de la misión (batería 001/002 + continuidad del puente con bandera DOM inmune al desmontaje + capturas de salida + hover de CTA + táctil + probes de rendimiento). |
| `scripts/_perf-ab-probe.mjs` | NUEVO: probe de rendimiento A/B (misma receta antes/después). |
| `docs/audits/adnegocio-landing-cinematic-experience-002/WORKLOG.md` | §9 de cierre post-merge. |
| `docs/audits/adnegocio-landing-cinematic-polish-003/` | Este worklog + ART_DIRECTION.md + evidencias. |
| `e2e/scripts/cleanup-cinematic-preexisting-residues.ts`, `list-cinematic-residues.ts` | ELIMINADOS (higiene). |

Sin dependencias nuevas · sin cambios en `CinemaStage`, `AdnCoreIdentity`, `LandingCta`, auth, BD,
contratos API ni reglas de negocio (**CP-BRA-001: sin reglas afectadas**) · testids intactos
(`hero-iniciar`, `hero-conocer`, `hero-scroll-cue`, `hero-3d-fallback`, `adn-hero-scene`,
`adn-hero-stage`, `adn-splash`).

## 4. Pruebas y verificaciones (FASE 9)

| Verificación | Resultado |
|---|---|
| `bunx tsc --noEmit` | **0 errores** |
| `bun run lint` (repo completo) | **0 errores** (warnings preexistentes; sin warnings nuevos) |
| Vitest: 4 suites de contrato del landing | **64/64 ✓** (idéntico al baseline de main) |
| Vitest: `landing-cinematic-splash.test.tsx` | **4/4 ✓** |
| E2E `landing-first-view.spec.ts` (proyecto core) | **11/11 ✓** (6.4 m; splash 1ª visita, omitido en recarga, reduced-motion, sin overflow, CTAs interactivos) |
| E2E `landing-pager.spec.ts` (subconjunto estable) | **14/16 ✓** — los 2 fallos (test 5 «teclado» y test 11 «rueda nativa») son **PREEXISTENTES**: verificados contra main `9831b53` en idénticas condiciones → mismos 2 errores exactos (§5). Los documentados 3.1/4 no se ejecutaron aquí (deuda conocida). |
| Validación estructural 5 viewports (`validate-003`) | **APROBADO** — splash 1ª visita, salida con puente presente, splash omitido en recarga de sesión, handoff retirado a ~2.6 s, CTAs visibles, sin overflow horizontal, scroll al final, hover de CTA, tap «Conocer» (390) desplaza, reduced-motion OK, salto por teclado OK |
| Errores de consola | **0** (filtro grave, mismo criterio 001/002) |
| Build de producción completo | En contenedor local: ver §5 (limitación OOM preexistente, validada por CI en el PR) |

## 5. Problemas detectados (preexistentes / infraestructura — NO regresiones)

1. **Fallos preexistentes verificados en main (timing, dev+SwiftShader):** pager test 5 y test 11.
   Se ejecutó el mismo subconjunto sobre `9831b53` en condiciones idénticas → mismos 2 fallos con
   los mismos errores (`toBeGreaterThan` / «la rueda sigue desplazando el documento»). Se suman a la
   familia documentada en 001 (3.1 y 4): aserciones de asentamiento de scroll bajo la carga de este
   contenedor (WebGL por software a 1440 rinde ~1-2 fps en dev). Sin cambios en main ni en la rama
   que los afecte; corrección propuesta (presupuesto de asentamiento mayor / sonda de fps) en §7.
2. **OOM del build completo en contenedores locales (2 vCPU / ~4 GB):** reproducido y documentado en
   la misión 002 §2.3 (exit 137 idéntico en main y rama; `docs/audits/COSTPRO-PERFORMANCE-AUDIT.md`
   §4.2). **El build completo del PR quedó VALIDADO EN CI:** el check «TypeCheck + Lint + Unit Tests
   + Build» terminó en **success** (run 49627297816, re-run tras corregir la declaración CP-BRA-001
   del cuerpo del PR — la puerta exige la sección canónica `## Reglas de negocio afectadas
   (CP-BRA-001)`, que quedó añadida). Validación local equivalente: `tsc --noEmit` 0 errores +
   ESLint 0 errores + el CSS cinematográfico compila on-demand sin errores en el servidor dev
   (evidencia: todas las capturas).
3. **Nota sobre la puerta CP-BRA-001 en CI:** el primer intento del check falló NO por reglas de
   negocio sino por FORMATO de declaración (la sección canónica del cuerpo del PR era requerida por
   la puerta; se añadió con «NINGUNA» y el re-run fue verde — sin debilitar ningún control).
4. **Deriva de esquema en la BD E2E aislada:** el teardown de los runs E2E reporta RPC
   `e2e_hard_delete_store` / `e2e_hard_delete_user` HTTP 404 (PGRST202, «no matches in the schema
   cache») — la BD aislada no tiene esas funciones RPC que `e2e/fixtures/hard-cleanup.ts` espera.
   Además quedaron **4 usuarios huérfanos** (`e2e-e2e20261215901893-{adm,usr,wh,enc}@costpro.test`,
   creados 2026-12-15T18:27 UTC, sufijo ajeno a los runs de esta sesión) — los runs de esta misión
   cerraron net zero para SUS entidades (teardown «stores del run HARD-deleted, usuarios del run
   eliminados»). **Los huérfanos NO se eliminaron: las reglas absolutas de esta misión prohíben
   borrar usuarios/tiendas y ejecutar limpiezas de BD.** Pendiente de decisión del propietario en
   misión de infraestructura E2E (recrear las funciones RPC + limpiar huérfanos vía `hard-cleanup.ts`
   con guardas).
5. **Jank de SwiftShader a 1440 en dev** (~1-2 fps durante init WebGL): preexistente y medido
   idéntico antes/después (§6). Afecta solo a pruebas locales de timing; CI/Vercel no usan
   software-GL para estas suites.

## 6. Mediciones de rendimiento (FASE 8) — [MEDIDO] dev local, 3ª carga estable

Probe idéntico ANTES (main `9831b53`) / DESPUÉS (rama misión), mismo servidor, 0 screenshots
compitiendo (`scripts/_perf-ab-probe.mjs`, JSON en `/tmp/perf-{antes,despues}.json`):

| Caso | Métrica | ANTES | DESPUÉS |
|---|---|---|---|
| 390 (móvil, sin WebGL) | fps en conteo del splash | 61 | 61 |
| 390 | frames largos >50 ms en conteo | 0 | 0 |
| 390 | fps en reposo del hero | 60 | 60 |
| 1440 (SwiftShader) | fps conteo / reposo | 1 / 1 | 1 / 1 |

**Conclusión: regresión de rendimiento = 0.** En 390 (escenario realista de la capa añandida) el
margen es total: 60-61 fps sin un solo frame largo. El jank de 1440 es WebGL por software (preexistente,
idéntico en main). El puente añadido es CSS de una pasada que se desmonta; la cascada alineada no añade
rAF; el contraluz es un gradiente estático. Pausas existentes intactas (IntersectionObserver + pestaña
oculta en parallax y polvo; splash con failsafe; cleanup de listeners verificado en revisión).

## 7. Mejoras futuras (fuera de alcance de esta misión)

1. Presupuesto de asentamiento mayor (o sondeo de fps disponible) en los tests de timing del pager
   (3.1/4/5/11) — fallo en contenedores con software-GL, verde en CI.
2. Recrear las funciones RPC de limpieza en la BD E2E aislada (`e2e_hard_delete_store/user`) y
   limpiar los huérfanos documentados en §5.3 vía `hard-cleanup.ts` (misión de infraestructura).
3. Visibility/contraste de la N del núcleo 3D de escritorio dentro de `AdnCoreIdentity` (compartido
   con dashboard/screensaver — requiere decisión del propietario sobre sus modos).
4. Parallax por giroscopio en móvil (requiere permiso explícito del propietario).
5. Precarga `fetchPriority` de las capas del hero tras medir LCP en producción.

## 8. Estado de la entrega

- PR abierto desde el HEAD actual de main, sin conflictos con misiones paralelas (PR #1854:
  docs/ledger — sin solapamiento de archivos).
- Sin cambios en reglas de negocio, BD, autenticación, permisos ni recursos productivos.
- Sin despliegues productivos; sin merge — a espera de revisión y aceptación del propietario.
- Evidencias visuales: `evidencias/antes/` y `evidencias/despues/` (5 viewports × splash/salida/
  hero/mid/end/recarga/hover + reduced-motion + JSON estructural de cada pasada).

## 9. RECUPERACIÓN E INTEGRACIÓN — «ADNEGOCIO-SEQUENTIAL-INTEGRATION-AND-PORTAL-001 · Parte A» (2026-12-16)

El PR quedó bloqueado cuando **#1858 (COIN-TRANSITION-001) se fusionó antes** (merge `a01ac1c3d`):
`mergeable_state: dirty`, 3 archivos en conflicto que ambos cambios tocaron desde la misma base
(`da617074d`). Diagnóstico y reparación (misión Parte A, FASES A1–A5):

### 9.1 Diagnóstico del conflicto (FASE A2)

| Archivo | #1857 (POLISH-003) | #1858 (COIN, en main) | Resolución |
|---|---|---|---|
| `AdnHeroStage.tsx` | lerp por plano, profundidades 16/21, contraluz del núcleo, composición móvil N/podio reforzada | reescritura mayor (−140): paralaje diferencial f(scroll) cine/flujo + `AdnHeroStageMobile` como atmósfera estática (la moneda vive en `AdnHeroScene`) | base main + re-aplicar lerp 0.04/0.07, profundidades, contraluz y halo móvil reforzado; DESCARTADA la composición N/podio (obsoleta: sustituida por la moneda única en todos los viewports) |
| `HeroSection.tsx` | puente splash (HeroSplashHandoff) + cascada CTAs/cue alineada + eco de flecha + cue táctil | marca EN LA CARA (retira `HeroBrandSignOff`), retirada temprana del contenido f(scroll), `AdnPuff` variante flujo | base main + re-aplicar puente (halo centrado en la cara de `AdnCoin`, ~42%), cascada con failsafe 8 s, eco de flecha y `py-2.5` táctil |
| `landing-cinematic.css` | `adn-cine-glow-soft` (suelo que respira) + estilos `adn-cine-handoff-*` | bloque `.adn-coin-*` (float/sheen/halo/brand) | unión de ambos bloques; media query reduced-motion con la lista completa (coin + glow-soft + handoff con `opacity:0`) |

Conflictos semánticos evaluados (no textuales): la arquitectura COIN no invalida FASE 4/5/6 — el
puente conserva sentido (halo re-anclado a la cara de la moneda), el lerp por capa convive con el
paralaje de scroll (nodos separados: rAF interior / MotionValues exteriores), y la marca sigue sin
animación propia. Descartes justificados: sólo los tweaks de la composición móvil retirada (N 64 %,
arcos 150 %, lerps móviles). Los `e2e/scripts` temporales de la misión 002 quedaron retirados por el
merge (higiene ya incluida en esta rama).

### 9.2 Validación local (FASE A4) — sandbox con límites de memoria documentados

- ESLint repo: **0 errores** (warnings preexistidos).
- Suites de contrato del landing: **42/42** (pager-contract 25 · first-view 12 · adn-hero-scene 5)
  + splash/brand **15/15**.
- `tsc` grafo de la misión (`tsconfig.mision-coin-transition.json`): **0 errores nuevos**; 1 error
  preexistente del entorno (`ParticleBackground.tsx:292`, tipos styled-jsx del grafo) **reproducido
  idéntico en main pristino** (`a01ac1c3d`) en worktree separado — demostrado preexistente, no
  regresión. CI ejecuta el tsc completo.
- Suite completa local y build: **OOM del contenedor** (limitación preexistente, §4.2 de la misión
  COIN) → la evidencia completa (unit/integration/build/E2E) la aporta CI sobre este HEAD.

### 9.3 Integración (FASE A5) — autorización explícita del propietario

- Merge de main en la rama (commit `5391c19b1`, sin rebase ni force-push), resolución semántica
  hunk a hunk — sin ours/theirs ni descartes de archivos.
- Merge del PR con **merge commit** y `expected_head_sha` del HEAD validado (protección anti-HEAD
  distinto). Relación temporal: **#1858 primero (coin), #1857 después (polish 003)** — main queda
  con moneda erguida + puente splash→moneda + paralaje de carácter + microinteracciones.
- CI: Security CI Gate verde al push; CI / Test Coverage / E2E Aislado validados sobre el HEAD
  definitivo antes del merge (se registran en el PR).
