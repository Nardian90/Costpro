# ADNEGOCIO-LANDING-COIN-TRANSITION-001 — Informe de implementación

**Misión:** ADNEGOCIO-LANDING-COIN-TRANSITION-001 · **Fecha:** 2026-12-16
**Rama:** `feat/landing-coin-transition-20261216` · **Base:** `main` @ `da617074d` (incluye #1848 merged)
**Dir. de arte:** este documento (§1-§2) · **Evidencia:** `evidencias/` (mismo directorio)

---

## 1. Qué cambia (resumen)

| # | Entregable | Implementación |
|---|---|---|
| 1 | **La moneda erguida** — el elemento central deja de leer como plataforma/disco horizontal | `src/components/landing/AdnCoin.tsx` (nuevo): moneda vertical de frente al visitante, CSS 3D puro (perspectiva + tilt `rotateY(-19°)/rotateX(7°)` + pila de 7 discos a `translateZ` = canto real de 42px), aro metálico conic-gradient con crecientes de luz dirigidas, placa oscura cepillada, arcos orbitales grabados, hélice ADN y la marca en la cara |
| 2 | **La marca EN la moneda** | `<BrandWordmark>` canónico (ADN verde + «egocio» blanco) como slot que HeroSection compone dentro de la cara; el wordmark flotante gigante (`HeroBrandSignOff`) se RETIRA — competía con el logotipo (misión §3: jerarquía moneda → identidad → CTAs) |
| 3 | **Secuencia scroll FASE A-D** | Mapas f(progreso real del scroll) en `AdnCoin` (dolly 1→3.55 con aceleración + tilt que se relaja a 0° + disolución), `AdnHeroStage` (paralaje diferencial: arcos ×1.58, rocas que se ABREN ±34% y pasan junto a la cámara, polvo acelerado) y retirada temprana de kicker/CTAs/cue |
| 4 | **PUSH/PUFF del cruce** | `src/components/landing/AdnPuff.tsx` (nuevo): viñeta que cierra el túnel, destello radial blanco-verde, 6 rayos, anillo de energía + onda secundaria. Cine: overlay FIJO a nivel de `LandingPage` (fuera del panel, brillante durante la sustitución) alimentado por `heroExitMv` — el timeline GSAP NO se toca. Flujo: overlay dentro del hero con el MISMO MotionValue del hero |
| 5 | **Moneda en TODOS los viewports** | `AdnHeroScene` ya no requiere WebGL: la moneda es DOM — el chunk de three.js deja de descargarse en el landing (el loader compartido queda para dashboard/screensaver); el fallback móvil (`hero-3d-fallback`) aporta atmósfera (resplandores) detrás de la pieza |
| 6 | **CSS** | `landing-cinematic.css`: `.adn-coin-float` (flotación idle), `.adn-coin-sheen` (barrido especular 34s), `.adn-coin-halo`; guardas reduced-motion ampliadas |

Integridad: **0 cambios** en autenticación, permisos, RLS, BD, contratos API o reglas de negocio (**CP-BRA-001: sin reglas afectadas**). Splash, navegación, paginador, atajos y hashes intactos.

## 2. Decisiones técnicas (qué · por qué · alternativas descartadas)

1. **Moneda DOM/CSS-3D en vez de modificar el modelo three.js.** `AdnCoreIdentity` es un componente COMPARTIDO (dashboard + screensaver, chunk único por ADNEGOCIO-DATA-PERF-002): remodelarlo habría tocado superficies ajenas a la misión. La moneda DOM da tipografía real y nítida para «ADNegocio» (misión: no deformar el logotipo), cero chunk en el landing y paridad total escritorio/móvil (misión §5). Descartado: 3D propio (nueva dependencia/precio), seguir con el podio horizontal (es exactamente el problema que la misión corrige).
2. **El cruce vive FUERA del panel del hero en cine.** La coreografía del escenario (sweep, GSAP) desvanece el panel saliente durante el primer ~40% del segmento: un destello dentro del panel moriría con él. El overlay fijo de `LandingPage`, alimentado por el puente `heroExitMv` que YA existía, brilla a intensidad plena y cubre la sustitución de escena. Sin tocar `CinemaStage` ni su timeline (contrato: GSAP exclusivo del escenario).
3. **Todo el efecto es f(progreso real del scroll).** Sin timers ni disparadores: subir el scroll rebobina la secuencia exactamente (misión §5: sin repetición incorrecta al subir/bajar; sin quedar atrapado). El snap direccional del escenario quedó intacto — verificado con gesto continuo (la sonda `coin-probe-cruce.mjs` midió flash 0→0.96→0 dentro del gesto).
4. **En flujo, el destello se ancla al BORDE inferior del hero** (la línea que el visitante atraviesa) y su pico coincide con ese borde cruzando el centro del viewport (p≈0.52). Primera implementación (centrado al 43% del hero) quedaba fuera de cuadro al salir el hero — corregido y verificado (flash 0.92 medido).
5. **Fuente única de progreso por modo.** Cine: `heroExitMv` (escenario → hero → puff). Flujo: el MotionValue del propio `HeroSection` compartido con el puff. Hallazgo durante la verificación: el `useScroll(target)` interno de AdnPuff permanecía a 0 en flujo pese al patrón idéntico al de AdnHeroStage/Scene (causa raíz no determinada dentro del presupuesto de la misión) — compartir el MotionValue probado del hero elimina la duplicación y garantiza una sola verdad.

## 3. Contratos actualizados (tests)

| Suite | Cambio |
|---|---|
| `adn-hero-scene.test.tsx` | Nuevo contrato: moneda DOM presente en móvil Y escritorio (una sola instancia, sin gate de viewport — antes: núcleo three.js solo ≥768px), aria-hidden/pointer-events-none, reduced-motion estática, sin stub 3D |
| `landing-first-view.test.tsx` | El mock de AdnHeroScene pasa los children (la marca en la cara) — la composición de la 1ª presentación se verifica con el lockup real |
| `landing-pager-contract.test.tsx` | 4 contratos re-anclados: marca EN LA CARA (sin `HeroBrandSignOff` flotante), marca sin animación propia, puente `exitProgress` + `<AdnPuff variant="flow">` en hero y `<AdnPuff variant="cine" progress={heroExitMv}>` en LandingPage |

Ningún test debilitado: las aserciones protegen el MISMO interés (identidad única, sin animación de marca, puente del escenario) sobre la nueva arquitectura.

## 4. Resultados de verificación (esta sesión)

| Control | Resultado |
|---|---|
| `tsc` grafo de la misión (`tsconfig.mision-coin-transition.json`) | **0 errores** — el tsc completo OOM intermitente del contenedor (documentado: auditoría de rendimiento §4.2 y misión 002 §2.3); pasó 2× a inicio de sesión antes de la presión de memoria; el grafo cubre todos los archivos tocados y CI ejecuta el completo |
| ESLint repo | **0 errores**; warnings de LandingPage = los 3 preexistidos documentados (misión 002 §6), solo desplazados de línea |
| Vitest componentes | **148 archivos / 1401 tests ✓** (5 skipped preexistentes) — incluye las 6 suites de contrato del landing |
| E2E `landing-first-view` | **10-11/11** — el único fallo intermitente (test 10, deep-link por hash) **reproducido idéntico en main** (sonda de secuencia: main falla además '#plataforma', que en esta rama aterriza visible) → preexistente, no regresión |
| E2E `landing-pager` | **23/24** — test 14 (snap al reposo) falla **idéntico en main** (verificado por swap de servidor en esta sesión) → coincide con lo documentado en 001/002 (sensible al timing del snap) |
| Validador 5 viewports (360/390/768/1024/1440) + reduced + splash | **APROBADO** — moneda presente en todos, CTAs visibles, sin overflow horizontal, recorrido hasta la 2ª presentación y retorno funcional del scroll, moneda estática con marca en reduced-motion, splash 1ª visita/omitido en recarga, **0 errores de consola graves** (`validacion-coin-transition.json`) |
| Cruce PUSH/PUFF cine (medido con gesto real) | flash 0→**0.96**→0 en y=0.40-0.63vh; moneda disuelta EN el pico (`coin-probe-cruce.mjs`) |
| Cruce PUSH/PUFF flujo (medido) | flash **0.92** en p≈0.53, viñeta de tensión 0→0.63→0 |
| Build completo | OOM local (limitación preexistente del contenedor, 002 §2.3) — `tsc` grafo 0 errores y CI valida el build completo |
| Errores de consola | **0 graves** (los warnings preexistentes de `sizes` en imágenes de las escenas de cine se excluyen como en 001/002) |

## 5. Evidencias visuales (`evidencias/`)

- **Antes** (`antes/`, capturadas sobre main `da617074d`): splash, hero 1440 (el disco/plataforma horizontal con el wordmark encima y los CTAs atravesándolo), aproximación, transición, problema — 1440 y 390 + reduced.
- **Después** (`despues/`, esta rama): hero con la moneda erguida (1440/390), aproximación al 33% (dolly), **cruce-puff** (destello + anillo cubriendo la sustitución), transición 66%, problema, cruce móvil 390, reduced-motion, splash.
- **Máquina:** `validacion-coin-transition.json` (veredicto APROBADO) + sondas `coin-probe-{splash,console,cruce}.mjs`.

## 6. Problemas encontrados (fuera de alcance — sin cambios)

1. **Deep-link por hash (test 10, first-view) intermitente en contenedor** — preexistente en main (comparación por sonda, §4). No tocado (misión: no reparar preexistidos fuera de alcance).
2. **Test 14 del pager (snap al reposo)** — preexistente en main (verificado hoy por swap de servidor; documentado además en 001 §6 / 002 §6).
3. **Warnings `sizes` de next/image** en `StoryVisual` (escenas de cine) — preexistentes; no regresan al landing visible.
4. **OOM local de `tsc`/build completo** — limitación del contenedor (auditoría §4.2); mitigado con `tsconfig.mision-coin-transition.json` (precedente de misiones anteriores).
5. **CI rojo por un test AJENO al landing: `transfers-gateway-routes.test.ts` «operation_date válida (hoy)»** — esperaba 200 y recibió 422 (la puerta BD rechaza la fecha como futura/retroactiva). **Reproducido IDÉNTICO en main pristino (`da617074d`, sin cambios de esta rama) con TZ=UTC a la 02:55-03:00 UTC del 2026-12-16** — la CI de main corrió verde en horas anteriores (ventana 00:00-05:00 UTC = día UTC ≠ día local de La Habana UTC-5; el test envía «hoy 12:00 UTC» y la puerta lo clasifica fuera del día). Flake de frontera horaria, sin ninguna intersección de código con el landing (transfers/API/fechas vs hero/scroll). No se toca (misión: fallos preexistidos fuera de alcance); se auto-restaura al cerrar la ventana horaria — rerun de CI después de ~05:00 UTC.

## 7. Mejoras futuras (no scope de esta misión)

1. Reescribir la firma 3D del dashboard/screensaver como pieza erguida compartible si el propietario quiere la misma identidad dentro de la app.
2. Investigar el freeze intermitente de `useScroll(target)` en overlays absolute (§2.5) si se añaden más capas dependientes de scroll.
3. Presupuesto de asentamiento más generoso en los E2E 10/14 (fallan en main también).
4. Precarga `fetchPriority` de las capas del hero tras medir LCP en producción.
