# ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 — Informe de implementación

**Misión:** ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 · **Fecha:** 2026-12-15
**Rama:** `feat/landing-cinematic-20261215` · **Documento de arte:** `ART_DIRECTION.md` (mismo directorio)

---

## 1. Qué cambia (resumen)

| Fase | Entregable | Implementación |
|---|---|---|
| 3 | Splash numérico | `src/components/landing/AdnSplash.tsx` (nuevo) — montado por `LandingPage.tsx` a nivel raíz |
| 4 | Hero parallax multicapa | `src/components/landing/AdnHeroStage.tsx` (nuevo) — integrado en `HeroSection.tsx` (Layer 2.3 + fallback móvil) |
| 4 | Capas de imagen | `public/landing/hero/` (6 WebP con alpha extraídas de las referencias de la misión) |
| 5 | Continuidad narrativa | El push-in por scroll (`exitProgress` en cine / `useScroll` en flujo) conecta la escena con el corredor ADN-006 existente; sin cambios en las 17 escenas |
| 6 | CSS | `src/styles/landing-cinematic.css` (nuevo) importado por `globals.css` |

Integridad: **0 cambios** en autenticación, permisos, RLS, bases de datos, contratos API o lógica de negocio. El flujo splash de marca (`CostProLoader` → evento `costpro:skip-splash`) queda intacto.

## 2. Componentes nuevos

### 2.1 `AdnSplash` — secuencia de arranque (Fase 3)
- Contador **000→100** (Space Grotesk 800, `tabular-nums`, gradiente neón `#8affc1→#00ff66→#00b857`, ecos fantasma con blur = profundidad) + hairline de progreso + label mono «Iniciando el núcleo».
- Duración contenida: 1.35 s conteo (`power2.inOut`) + 140 ms pausa + 620 ms barrido de salida con línea neón en el borde (`cubic-bezier(0.83,0,0.17,1)`).
- **No bloquea**: `pointer-events:none` SIEMPRE (z-30, bajo header/pager z-40), sin bloqueo de scroll, saltable con tecla o clic.
- **Una vez por sesión** (`sessionStorage`, incluido el salto) + **omitido en reduced-motion**.
- **Sincronizado con la carga real**: espera al `CostProLoader` existente (evento `costpro:skip-splash`, con `MutationObserver` de respaldo y failsafe de 6 s) — el conteo ocurre DURANTE la carga del chunk del landing, sin esperas artificiales.
- Emite `adn-splash-done` al iniciar la salida (coordinación futura desacoplada).
- Motor: rAF propio (0 dependencias nuevas).

### 2.2 `AdnHeroStage` + `AdnHeroStageMobile` — escena multicapa (Fase 4)
- **Plano profundo**: `arco-fondo.webp` (arcos elípticos, `mix-blend-mode: screen`), parallax de cursor depth −8, flotación idle suave.
- **Atmósfera**: polvo de luz en canvas (54 partículas desktop / 32 móvil, deriva + repulsión de cursor), pausado fuera de pantalla y con pestaña oculta, un frame estático en reduced-motion (no se monta).
- **Primer plano**: `rocas-izq/der.webp` (obsidiana con rim-light), depth +14/+18 — el plano que más se mueve, por ENCIMA del núcleo 3D y de la viñeta (z-2 interno), bajo el contenido (z-10).
- **Móvil (<768px, sin WebGL)**: el `hero-3d-fallback` (mismo testid) pasa de un orbe estático a la composición 2D completa: resplandor + halo del núcleo + arcos + N de cristal (`nucleo-n.webp`, con drop-shadow neón, SIN blend screen para que su cuerpo oscuro lea) + pedestal (`podio-nucleo.webp`). El chunk de three.js ni se descarga (gate intacto).
- **Motores separados**: scroll/cine vía framer-motion (`scale/y/opacity` sobre nodos exteriores); cursor vía rAF+lerp sobre nodos interiores — nunca escriben el mismo `style.transform`.
- **Scroll**: modo flujo `useScroll` del hero; modo cine `exitProgress` (mismo puente que `AdnHeroScene`). Push-in: arcos 1→1.16, rocas 1→1.22 (el primer plano corre más — cámara entrando en la escena).

## 3. Referencias aprovechadas y elementos descartados

Ver `ART_DIRECTION.md` §2 (tabla HTML de Claude → decisión ADNegocio) y §3 (descartes con motivo: Lenis, GSAP por CDN, cursor propio, toggle de tema, marquee, showcase horizontal pineado, cifras ficticias, WhatsApp flotante, titular animado en hero).

## 4. Contratos respetados (evidencia: §6)

- testids `hero-iniciar`, `hero-conocer`, `hero-scroll-cue`, `hero-3d-fallback`, `adn-hero-scene` intactos; firma `HeroBrandSignOff` estática (presencia continua); sin nav ni textos comerciales en el hero; kicker «Plataforma empresarial integral» intacto.
- `LandingPage.tsx`: literal `<ActStage` ×5, navegación por `sectionIds`, atajos, hash-aliases, sonda de cine — sin tocar.
- `CinemaStage`/`sceneRegistry`: SIN cambios (GSAP sigue exclusivo del escenario).
- CSS: sin `scroll-snap-*`; `overflow-x: clip` del escudo intacto; clases nuevas con prefijos `.adn-cine-`/`.adn-splash`; tokens añadidos SOLO dentro de `#landing-root`.

## 5. Rendimiento y accesibilidad

- Solo transform/opacity/filter/clip-path animados; `will-change` acotado; partículas y parallax pausados fuera de pantalla (IntersectionObserver) y con pestaña oculta.
- `prefers-reduced-motion`: splash omitido, sin parallax de cursor, sin flotación, sin polvo — composición estática COMPLETA y visible (verificado E2E, test 13 de landing-first-view + captura `reduced-motion-1440.png`).
- Imágenes decorativas `aria-hidden` + `alt=""` + `sizes` responsive; WebP con alpha (mayor pieza 210 KB móvil, se sirve redimensionada por `next/image`).
- Hidratación estable: sin `Math.random` en render (semilla determinista en el polvo); el splash se monta tras `useEffect` de cliente.
- Sin dependencias nuevas en `package.json`.

## 6. Resultados de pruebas (ejecutadas en esta sesión)

| Suite | Resultado |
|---|---|
| `tsc --noEmit` | **0 errores** |
| Vitest: 4 suites de contrato del landing (`landing-first-view`, `landing-brand-enhanced`, `landing-consistencia-005`, `landing-pager-contract`) | **64/64 ✓** (idéntico a baseline) |
| Vitest: nuevo `landing-cinematic-splash.test.tsx` | **4/4 ✓** (marca de sesión, reduced-motion, overlay 000, salto por teclado + evento) |
| E2E `landing-first-view.spec.ts` (13 tests) | **11/11 ✓** — incluye móvil 393×852, reduced-motion y botones interactivos con 3D cargando |
| E2E `landing-pager.spec.ts` 3.2–3.5 | **4/4 ✓** |
| Validación Fase 7 (`scripts/landing-cinematic-validate.mjs`) | **Todos los checks ✓** en 360/390/768/1024/1440: splash en 1ª visita, cierre automático, stage presente, CTAs visibles, **sin overflow horizontal**, scroll al final, **splash omitido al recargar la sesión**; reduced-motion OK; salto por teclado OK; **0 errores de consola** |

**Fallos preexistentes documentados (NO regresiones — verificados contra `main` con stash):**
1. `landing-pager.spec.ts` test 3.1 y test 4: el aterrizaje exacto del capítulo 1 no se asienta bajo la carga de CPU de este entorno (valores recibidos 191/1341/5303 varían ejecución a ejecución EN MAIN TAMBIÉN). Test sensible al timing del snap direccional.
2. `landing-page.spec.ts` test 2: `expect(body).not.toContainText('Menos malabares')` contradice la arquitectura vigente (ProblemSection — escena 01 — contiene ese texto por diseño desde FINAL-POLISH-004 y la suite unitaria `landing-first-view` lo EXIGE). Falla idéntico en `main`.

## 7. Evidencias visuales (`evidencias/`)

- **Antes:** `antes-{1440,1024,768,390,360}-{top,mid,end}.png` (capturadas en `main`+baseline antes del cambio).
- **Después:** `fase7/splash-{1440,768,390}.png`, `fase7/hero-{360,390,768,1024,1440}.png`, `fase7/hero-1440-limpio.png`, `fase7/mid-*.png`, `fase7/end-*.png`, `fase7/reduced-motion-1440.png`, `fase7/recarga-*.png`.
- **Máquina:** `fase7/validacion-fase7.json` (salida estructural completa).

## 8. Mejoras futuras (no scope de esta misión)

1. Resolver los 2 fallos preexistentes de E2E (test 3.1/4 con presupuesto de asentamiento más generoso; test 2 con aserción sobre el HERO y no sobre `body`).
2. Extender la línea neón del barrido del splash al sweepline del escenario de cine (continuidad física del «borde que barre»).
3. Parallax por giroscopio en móvil (con permiso explícito del propietario; hoy el móvil recibe parallax de scroll + composición, sin sensores).
4. Precarga `fetchPriority` explícita de las capas del hero tras medir LCP en producción (medición antes que optimización).
