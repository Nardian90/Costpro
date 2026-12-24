# WORKLOG 24122026 — Landing · Refinamiento cinematográfico de iluminación del cruce (ADNEGOCIO — CINEMATIC-LIGHTING-001)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. Convención de nombres: `DDMMAAAA-<tema>.md`.

## Estado de la misión: IMPLEMENTADA · EVIDENCIA COMPLETA · PR ABIERTO (sin fusionar)

| Campo | Valor |
|---|---|
| Misión | «ADNEGOCIO — PREMIUM LANDING EXPERIENCE / CINEMATIC SCROLL & LIGHTING REFINEMENT 001» — eliminar el destello brusco en el acercamiento a la moneda ADN |
| Base | `main` @ `35d433c46` (merge #1907) |
| Rama | `fix/landing-cine-lighting-001-20261224` |
| PR | link en la descripción del commit / expediente (abierto por API, SIN fusionar) |
| Expediente de evidencia | `audit-evidence/landing-lighting-001/` (comparativas, curvas de luminancia, CSVs, manifest, arnés) |

## Causa raíz (investigada antes de tocar nada)

El destello no era un único elemento sino una ráfaga simultánea de **7 capas** en
`AdnPuff` (amplificadas en PORTAL-EXPERIENCE-003, commit `13b24bc8`):

1. `flashOpacity` 0→**1,0** en Δp=0,09 — núcleo casi blanco `rgba(224,255,238,0.95)` con `mixBlendMode:'screen'` (el fogonazo principal).
2. `coreOpacity` 0→**1,0** en Δp=0,08 — segunda capa casi blanca `rgba(232,255,242,0.9)` + screen.
3. `sweepOpacity` 0→0,85 en Δp=0,08 con centro `#d6ffe8` (blanco verdoso) — lectura de láser.
4. `burstOpacity` 0→0,7 · `speedOpacity` 0→0,5 · rayos radiales (`streakOpacity`, lens flare) 0→0,45 · `ringOpacity` 0→0,9 — todas con rampas ≤0,10.

La banda del cruce (cine) recorre ~230 px de scroll y el pico entra/sale en 1-2
muescas de rueda → «destello repentino». Además, la moneda se disolvía EN el pico
del destello (muerte por sobreexposición, no retirada progresiva).

**El motor GSAP no necesita el destello**: las transiciones del corredor garantizan
solape por construcción (segmentos contiguos) — el cruce ya es un dip-to-dark; el
fogonazo enmascaraba algo que no existía.

## Solución (archivos)

- **`AdnPuff.tsx`** — ELIMINADOS: destello blanco, rayos de luz (lens flare) y líneas de velocidad. Núcleo → luminancia ambiental esmeralda pico 0,30 con bandas anchas simétricas; línea ADN 0,85→0,34 sin blanco puro; anillos 0,9/0,55→0,42/0,24 (escala 4,4/3,8→3,2/2,6); partículas 0,7→0,26; viñeta 0,65→0,42.
- **`AdnCoin.tsx`** — dolly CONTINUO con 5 paradas y aceleración monotónica (mismo encuadre final 3,55/3,7); disolución progresiva cine [0.26,0.52] / flujo [0.42,0.64]; iris pico 0,95→0,8. `blur(2.4px)` e iris intactos (contrato PORTAL-003).
- **`AdnHeroScene.tsx` / `HeroSection.tsx` / `LandingPage.tsx`** — solo comentarios sincronizados (montaje y puentes idénticos: `<AdnPuff variant="cine" progress={heroExitMv} />` y `!cine && !reduceMotion`).
- **`landing-portal-contract.test.tsx`** — contrato actualizado: anti-regresión del destello (`not.toContain flashOpacity/streakScale/speedScaleX` + literales blancos) y picos contenidos.
- **`tsconfig.mision-landing-lighting-001.json`** — typecheck scoped de la misión.

## Verificación (§5 de la misión)

- **Cine 1366×768** (38 frames ida + 38 vuelta): luminancia central 37,3→pico **122,3** (ANTES) vs 37,3→**39,7** (DESPUÉS); px>200 en el pico: 0,70 %→**0 %**.
- **Flujo móvil 390×844** (29+29): pico central 65,2→19,5 (el cruce atenúa, no sobreexpone).
- **Rebobinado**: delta máx ida-vs-vuelta 2,9 (antes) / 3,7 (después) — f(progress) pura, sin re-disparos al invertir ni repetir el cruce.
- **Reduced-motion**: `[data-testid="adn-puff"]` NO se monta en ninguna corrida (contrato intacto).
- **Recarga**: el efecto es 100 % f(progreso) — sin timers ni estados; nada que re-dispare.
- **Unit**: contrato landing 41/41 · **TSC scoped**: 0 errores · **ESLint**: 0 errors (3 warnings baseline, líneas ajenas).
- 0 errores de consola en cine y flujo (ambas corridas).

## Pendientes / clasificados (no bloquean)

- **Preexistente, fuera de alcance**: PAGEERROR de framer-motion "Target ref is defined but not hydrated" SOLO en reduced-motion durante hidratación — idéntico en main y rama (1 en cada corrida). Misión propia recomendada del motor de flujo.
- CI (TypeCheck+Lint+Unit+Build, Security, etc.) corre solo en el PR; E2E Aislado es manual (workflow_dispatch) — la misión no lo requiere (sin cambios de datos/contratos).

## Lecciones

1. Cuando un overlay «cubre» una transición, verificar primero si la transición necesita cobertura: el corredor GSAP ya garantiza solape; el destello era artificio puro.
2. Los guards anti-regresión en tests de contrato (literales de color blanco prohibidos) evitan que una futura misión «amplificadora» reincida.
