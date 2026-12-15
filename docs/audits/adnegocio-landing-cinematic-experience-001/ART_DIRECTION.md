# ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 — Dirección de arte del landing

**Misión:** ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 · **Fecha:** 2026-12-15
**Alcance:** introducción cinematográfica (splash numérico) + hero parallax multicapa + integración con la narrativa de scroll existente (ADN-006 modo cine), con aspiración Awwwards.
**Referencias de entrada:** HTML cinematográfico de Claude (Landing v3), 7 imágenes generadas de referencia, identidad ADNegocio vigente (ADN-LANDING-LOCK-002, CONSISTENCIA-005, FINAL-POLISH-004).

---

## 1. Concepto creativo seleccionado — «EL NÚCLEO EN SU ESCENA»

El hero de ADNegocio ya tiene un protagonista (el NÚCLEO ADN 3D, misión ADN-UX-3D-INTEGRATION-001) pero se mueve sobre un escenario vacío. Esta misión le construye **la escena completa**: el núcleo flota dentro de una composición con profundidad real — arcos orbitales barriendo el fondo, polvo de luz en suspensión, obsidiana con rim-light verde enmarcando el primer plano — y una **secuencia de arranque numérica** que abre la experiencia como lo que ADNegocio es: un sistema que se enciende.

La narrativa visual: **un sistema que arranca (splash 000→100) → una escena que respira (parallax de cursor + flotación) → una cámara que entra (push-in por scroll / recesión en cine)**. El visitante percibe un producto tecnológico con identidad propia desde el primer frame, sin una sola palabra de contenido comercial en la primera presentación (contrato LOCK-002 intacto).

## 2. Referencias y efectos aprovechados

### 2.1 Del HTML de Claude (analizado íntegramente: 330 líneas, GSAP 3.12.5 + ScrollTrigger + Lenis por CDN)

| Técnica original | Aprovechada en ADNegocio como |
|---|---|
| Preloader `<b id="n">000</b>` con contador 000→100, `tabular-nums`, glow neón y salida `yPercent:-100 expo.inOut` | **Splash numérico `AdnSplash`**: contador con ecos fantasma (profundidad), hairline de progreso, salida por barrido con línea neón en el borde. Adaptado: 1 vez por sesión, `pointer-events-none` (navegación disponible desde el primer momento), sin bloqueo de scroll, saltable con tecla/clic, sincronizado con el `costpro:skip-splash` existente |
| Escenario en capas `.l-logo/.l-pod/.l-rock` con `data-d` (profundidad) y parallax de cursor por `gsap.quickTo` | **`AdnHeroStage`**: capas con profundidad (arcos −8, rocas +14/+18, podio +8, N +14, órbitas −6) y parallax de cursor con rAF + lerp (mismo principio, sin dependencias nuevas) |
| Canvas `#dust` — 80 partículas con repulsión de cursor | **Polvo de luz** en `AdnHeroStage`: partículas reducidas (54 escritorio / 32 móvil), pausadas fuera de pantalla y con pestaña oculta, un solo frame estático en reduced-motion |
| Cámara que entra en la escena al scroll (`pin 230%`, escalas 2.6/1.9, palabra a palabra) | **Push-in por scroll**: en modo flujo `useScroll` escala arcos (1→1.16) y rocas (1→1.22) mientras el contenido sale; en modo cine el mismo mapa se gobierna por `exitProgress` (puente existente del corredor del Acto 1). El "entrar en la escena" profundo YA lo ejecuta CinemaStage (17 escenas pineadas) — no se duplica |
| Titular partido por caracteres con máscara (`.ch em`) | Integrado en el splash (dígito protagonista). La firma del hero permanece estática por contrato de presencia continua (MOTION-REFINEMENT-003 §2.1) — no se re-introduce segunda animación de marca |
| Flotación idle (`yPercent:-2.6 yoyo 4.6s`) | Flotación del conjunto N+podio en móvil y "respiración" del glow del suelo (CSS keyframes, reduced-motion desactivado) |

### 2.2 De las imágenes de referencia (zip del usuario)

Las 7 imágenes se inspeccionaron; el montaje final de referencia (02_orbitas_neon.png / Landing futurista) define la composición: **N de cristal sobre pedestal neón, anillos elípticos, rocas de obsidiana con rim-light, polvo**. Se extraían capas con alpha por keying (franja de fondo superior + luminancia para rocas, dominancia de canal verde para anillos) y se integraron a la estética oscura:

| Capa extraída (`public/landing/hero/`) | Origen | Uso |
|---|---|---|
| `arco-fondo.webp` | Gemini .jpeg (escena oscura) | Plano profundo escritorio+móvil: arcos elípticos barriendo detrás del núcleo (`mix-blend-mode: screen`) |
| `rocas-izq.webp` / `rocas-der.webp` | Gemini (3).png | Primer plano en las dos esquinas inferiores (todas las pantallas); en el parallax son el plano MÁS cercano |
| `podio-nucleo.webp` | Gemini (1).png | Móvil (<768px, sin WebGL): pedestal del núcleo 2D |
| `nucleo-n.webp` | Gemini .png | Móvil: N de cristal flotando sobre el pedestal |
| `orbitas-n.webp` | Gemini .png | Móvil: sistema orbital pintado alrededor del N |

**Escritorio (≥768px):** el NÚCLEO 3D sigue siendo el protagonista (AdnHeroScene intacto, con su podio metálico de FINAL-POLISH-004); las capas 2D añaden los planos que el canvas no tiene (arcos de fondo + rocas de primer plano + polvo). **Móvil:** sin WebGL, la alternativa ligera deja de ser un orbe estático y pasa a ser la COMPOSICIÓN COMPLETA en 2D (podio + N + órbitas + rocas) — el móvil recibe dirección de arte, no un placeholder.

## 3. Elementos descartados y motivos

| Elemento del HTML de Claude | Motivo del descarte |
|---|---|
| **Lenis** (smooth scroll) | Dependencia nueva sin decisión del propietario (AGENTS.md §6); el scroll nativo + `scrub` de ScrollTrigger ya da la sensación continua; CinemaStage navega con ScrollToPlugin |
| **GSAP por CDN** | El repo ya tiene gsap 3.15.1 empaquetado; CDN = latencia + riesgo CSP. El splash usa rAF propio (0 dependencias) |
| **Cursor propio** (dot + ring, `cursor:none`) | Oculta el cursor del sistema en TODO el landing (incl. modales de login reales); conflicto de UX con la app; riesgo a11y. Se conservan las microinteracciones hover existentes |
| **Toggle tema claro/oscuro** | Decisión vigente: el landing es SIEMPRE dark (FIX 2026-07-18); landing-shield.css fija los tokens |
| **Marquee tipográfico** ligado a velocidad | Ya existe narrativa de módulos en escenas de cine (SceneStory/SceneFeatures); un marquee duplicaría la información y rompe la primera presentación minimalista |
| **Showcase horizontal pineado** de módulos | CinemaStage YA sustituye escenas con 5 transiciones coreografiadas; un segundo motor pineado competiría con el timeline maestro (contrato pager-contract) |
| **Sección de cifras contadores** (8 módulos / 1 panel / 148) | Los contadores del HTML son datos de maqueta; la misión prohíbe datos ficticios (AGENTS.md: «Nunca introduzcas datos ficticios»). statsData está deprecated en el repo |
| **Botón WhatsApp flotante** | FloatingElements ya gestiona los flotantes del landing |
| **Titular con texto hueco/stroke animado** en hero | El titular «Menos malabares, más negocio» vive PROHIBIDO en el hero (LOCK-002); su escenario narrativo (ProblemSection) tiene contrato de fuente cerrado |

## 4. Identidad mantenida

- **Negro dominante:** `#05070A` (escudo del landing) — las capas nuevas se gradúan hacia él (viñeta y fade inferior intactos).
- **Verde neón:** el sistema de marca usa `#22c55e` (tokens --primary/--lp-accent, exigido por tests de contrato en CTAs). El acento neón de la nueva capa cinematográfica usa la escala del acento: `#00FF66→#22c55e` en glows/splash (variables `--adn-neon`). No se introduce una segunda identidad de color: el neón es la versión energética del mismo verde.
- **Tipografía:** Space Grotesk (voz del landing, splash incluido), Geist Mono (labels), sin fuentes nuevas.
- **Jerarquía y espacio:** la primera presentación sigue conteniendo SOLO marca + núcleo + 2 CTAs; las capas añaden atmósfera, no contenido.

## 5. Reglas de ejecución

- Solo `transform/opacity/clip-path/filter` animados (GPU); partículas y parallax pausados fuera de pantalla (IntersectionObserver) y con pestaña oculta.
- `prefers-reduced-motion`: splash omitido, composición estática completa y VISIBLE, sin flotación ni parallax de cursor; el scroll natural retira la escena.
- Sin bloqueo de scroll ni captura de rueda en ningún momento; el splash es `pointer-events-none` y saltable; el header y el pager son clicables desde el primer frame.
- Hidratación estable: sin `Math.random` en render (partículas y offsets se generan en efecto cliente); el splash solo se monta tras `mounted` (cliente).
- Imágenes decorativas con `alt=""` + `aria-hidden`, formatos WebP con alpha, `sizes` para variantes responsive; sin LCP adicional (el LCP sigue siendo la firma tipográfica).

## 6. Conexión splash → hero (coreografía)

1. `CostProLoader` (marca, ≤650 ms) levanta — flujo existente intacto.
2. `AdnSplash` (1 vez por sesión): dígito 000→100 (~1.35 s, ease `power2.inOut`), ecos fantasma respiran, hairline de progreso.
3. Barrido de salida (~0.62 s, `cubic-bezier(0.83,0,0.17,1)`) con línea neón en el borde → evento `adn-splash-done`.
4. La escena queda revelada a mitad de cascada: arcos ya presentes, polvo en movimiento, CTAs entran en su beat existente (1.32 s), scroll-cue (2.1 s) — los tiempos existentes del hero YA escriben la entrada; el splash se alinea con ellos en lugar de duplicarlos.

Resultado: la introducción, la escena y la narrativa de scroll (cine) leen como UNA sola película.
