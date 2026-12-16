# ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — Worklog

**Misión:** ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 («THE PORTAL»)
**Fecha:** 2026-12-16 · **Rama:** `feature/adnegocio-landing-portal-experience-003`
**Base:** main `7e9a8e23` (= merge #1857, que contiene #1858) · **PR:** [#1860](https://github.com/Nardian90/Costpro/pull/1860) — abierto SIN merge, a espera de revisión del propietario.

---

## 1. Contexto de la sesión (Parte B de la misión secuencial)

La sesión completó primero la **Parte A** (recuperación e integración del PR
#1857 — ver `docs/audits/adnegocio-landing-cinematic-polish-003/WORKLOG.md` §9,
merge `7e9a8e23`): la rama quedó fusionada con resolución semántica de los 3
conflictos contra #1858 y CI 8/8 verde. Esta misión Partiendo de ese main
actualizado.

## 2. Preflight (FASE B1)

- Repo actualizado a main `7e9a8e23`; árbol limpio (PDFs tocados por cambios de
  rama restaurados con `git checkout --`).
- Componentes inspeccionados: `AdnSplash`, `AdnHeroStage`, `AdnHeroScene`,
  `HeroSection`, `CinemaStage` (GSAP/ScrollTrigger, 19 refs — exclusividad
  intacta), `AdnCoin`, `AdnPuff`, `landing-cinematic.css` (tokens `--adn-neon`).
- Rama nueva desde main: `feature/adnegocio-landing-portal-experience-003`
  (sin reutilizar ramas anteriores; cero cambios de #1857 mezclados).
- Servidor local PM2 (health 200) + Chromium de Playwright para evidencias.

## 3. Limpieza de la misión anterior (FASE B3)

Verificado en main post-merge: `e2e/scripts/cleanup-cinematic-preexisting-
residues.ts` y `e2e/scripts/list-cinematic-residues.ts` **ya no existen** — el
merge de #1857 (que los retiraba) los eliminó de main. No se ejecutaron los
scripts; no se tocó `hard-cleanup.ts`, `protected-resources.ts` ni recursos
Supabase. Evidencia: `ls e2e/scripts/` (files absent) tras `git pull`.

## 4. Implementación (FASE B2) — «EL PORTAL»

Cambios (evolución, sin reescrituras, cero dependencias nuevas):

| Archivo | Cambio |
|---|---|
| `src/components/landing/AdnCoin.tsx` | Cara/bisel/canto a metal NEGRO y CROMO (esmeralda solo en reflejos); relieves grabados (anillos concéntricos + 12 muescas de acuño); resplandor radial del núcleo; hélice ADN 0.2→0.4 con travesaños legibles; **IRIS del portal** (`adn-coin-iris`, motion ring f(progreso): despierta 0.22→0.95 y se expande 0.985→1.6 al final); **blur direccional** 0→2.4px→0 en la banda de aceleración; docstring actualizado. |
| `src/components/landing/AdnPuff.tsx` | **Núcleo que se expande** (`adn-puff-core`, 0.3→3.4), **barrido verde** (`adn-puff-sweep`, línea ADN en el pico), **constelación de partículas** (`adn-puff-burst`, 14 puntos con ángulos/radios FIJOS — determinista, sin Math.random), **líneas de velocidad** (3 trazos scaleX). Flash/anillos/rayos/viñeta originales intactos. Docstring actualizado. |
| `src/components/landing/HeroSection.tsx` | Gate reduced-motion del Puff de flujo (`!cine && !reduceMotion`) — aplicando el contrato ya documentado del componente («no se monta en reduced»). |
| `src/__tests__/components/landing-portal-contract.test.tsx` | NUEVO: 15 contratos de la misión (iris, cromo, relieves, blur, determinismo, capas del cruce, gate reduced, contratos previos intactos). |
| `scripts/landing-portal-captures.mjs` | NUEVO: capturas del viaje (5 viewports × estados + inverso + reduced + splash). |
| `scripts/landing-portal-validate.mjs` | NUEVO: validador estructural 5 viewports + reduced + splash + recorrido con pico de destello y reversibilidad. |
| `scripts/landing-portal-fps-probe.mjs` | NUEVO: medición fps reposo/gesto (móvil y cine). |

## 5. Validación (FASE B4) — resultados

- **Validador estructural** (`validacion-portal.json`): **APROBADO** — 360 / 390
  / 768 (flujo) · 1024×640 (flujo: el landing decide modo real por sonda de
  ajuste) · 1440×900 (cine) · reduced-motion (medallón estático, **sin Puff
  montado**, sin sheen) · splash 1ª visita/omitido en recarga. Todos con
  medallón+iris presentes, CTAs visibles, sin overflow horizontal, recorrido
  completo con pico de destello medido y reversibilidad al scroll inverso.
- **Contratos de test:** landing-portal-contract 15/15; suites existentes del
  landing (pager-contract 25 · first-view 12 · adn-hero-scene 5 · splash+brand
  15) — **57/57** en la pasada combinada; ninguna aserción debilitada.
- **ESLint repo:** 0 errores (warnings preexistidos). **tsc grafo misión:** 0
  errores (el error de entorno de `ParticleBackground` ya no aparece en este
  árbol; CI ejecuta el tsc completo).
- **Consola:** modo normal = solo warnings preexistidos de next/image `sizes`
  (documentados en 001/002/003). Reduced-motion: 1 pageerror de framer
  «Target ref is defined but not hydrated» — **preexistente, demostrado por
  A/B contra main pristino** (`7e9a8e23`) con el mismo probe en servidor
  dedicado (misma huella idéntica). No tocado (fuera de alcance).
- **Rendimiento** (`fps-portal.json`, [MEDIDO]): reposo móvil 390 = **60 fps,
  0 frames largos** (paridad con la misión 003 §6); reposo cine 1440 = 34 fps,
  0 frames largos (pieza DOM: el 1 fps WebGL por software ya no aplica). La
  medición en gesto está contaminada por el harness (roundtrips de Playwright
  bloquean rAF) — referencia, no veredicto.
- **CI**: se valida sobre el HEAD del PR (CI, Test Coverage, E2E Aislado,
  Security, Vercel) — resultados registrados en el PR.

## 6. Evidencias visuales (`evidencias/antes/` y `evidencias/despues/`)

26 capturas por fase (1440 cine con splash/inverso; 1024 cine; 768/390/360
flujo; reduced): medallón inicial, aproximación 33%, inmersión (detector de
escala del dolly), PUFF en el pico real del destello, siguiente escena en
reposo, scroll inverso al medallón, splash, reduced-motion.
Diferencias clave ANTES→DESPUÉS: cromo negro + relieves + ADN protagonista
(hero); inmersión con blur direccional + iris + escena emergiendo; PUFF con
núcleo, barrido, partículas y líneas de velocidad.

## 7. Limitaciones del sandbox

- Build completo local: OOM del contenedor (limitación documentada en 002 §2.3
  y COIN §4) — el build completo lo valida CI sobre el HEAD del PR.
- Suite completa local: OOM (ídem) — Test Coverage de CI como evidencia.
- 1440 fps en gesto: harness contaminado (ver §5); reposo limpio.

## 8. Estado de la entrega

- PR independiente abierto: [#1860](https://github.com/Nardian90/Costpro/pull/1860) — **sin merge**, sin despliegues productivos, sin
  cambios en reglas de negocio/BD/auth/permisos (CP-BRA-001: sin reglas
  afectadas).
- Rama propia desde main actualizado; cero mezcla con la Parte A.
- Pendientes para el propietario: revisión del PR y decisión de merge.

## 9. Mejoras futuras (fuera de alcance)

1. Variante del medallón para dashboard/screensaver (pieza erguida compartible
   — decisión del propietario, ya anotada en COIN §7).
2. Precarga `fetchPriority` de las capas del hero tras medir LCP en producción.
3. Investigar el pageerror de framer en reduced-motion (preexistente, A/B
   demostrado) en una misión de mantenimiento propia.
4. Sonda de fps no invasiva (PerformanceObserver) para medir el gesto sin
   bloquear rAF.
