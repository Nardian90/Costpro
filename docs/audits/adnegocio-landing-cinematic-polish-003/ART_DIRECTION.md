# ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 — Dirección de arte

**Misión:** ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 · **Fecha:** 2026-12-16
**Estado base:** main `9831b53` (PR #1848 fusionado — splash numérico + hero multicapa de las misiones 001/002)
**Concepto:** «UNA SOLA PELÍCULA» — el splash, el hero y la transición al escenario cinematográfico leen como una misma secuencia.

---

## 1. Diagnóstico del estado post-merge (evidencia: `evidencias/antes/`)

Análisis sobre las capturas base (360/390/768/1024/1440 + reduced-motion) y la lectura integral
de los componentes. Lo que FUNCIONA y se conserva intacto:

- El splash numérico (gradiente neón, ecos fantasma, hairline, label mono) es una apertura con
  identidad propia y no bloquea la navegación (verificado E2E).
- El sandwich de profundidad (arcos detrás del núcleo 3D, polvo de luz, obsidiana en primer plano)
  existe y su base técnica (dos motores nunca escribiendo el mismo `transform`) es correcta.
- La composición móvil 2D completa (podio + N + órbitas) sustituyó con éxito al orbe estático.
- La batería de validación estructural pasa: sin overflow horizontal, splash 1 vez por sesión,
  reduced-motion estático completo, 0 errores de consola.

## 2. Hallazgos (lo que rompe la sensación de «una sola película»)

| # | Hallazgo | Evidencia | Área |
|---|---|---|---|
| H1 | **La cascada de entrada del hero es invisible en la primera visita.** Los beats existentes (CTAs a 1.32 s, scroll-cue a 2.1 s) suceden DETRÁS del splash: cuando el barrido termina (~2.8 s), el hero ya está asentado. El visitante ve «pantalla de conteo → escena ya montada», no una secuencia continua. | `HeroSection.tsx` (delays fijos) vs cronología de `AdnSplash.tsx` | A |
| H2 | **La energía del barrido muere en el borde.** La línea neón del splash barre hacia arriba y desaparece; ni el suelo ni los arcos ni el núcleo la recogen. El evento `adn-splash-done` se emite pero nadie lo escucha (el comentario del código dice «coordinación futura»). | `AdnSplash.tsx` (evento), capturas `splash-exit-*` | A |
| H3 | **El núcleo no se separa del fondo.** La moneda 3D (AdnCoreIdentity, compartida con dashboard/screensaver) lee como un disco oscuro sin contraluz propio; su silueta se funde con el negro. La firma HTML (wordmark) carga la marca, pero el «protagonista» declarado por LOCK-002 no alcanza protagonismo visual. | capturas `hero-1440` (idénticas a la evidencia de 002) | B |
| H4 | **El suelo estático no respira con la escena.** El glow del horizonte (Layer 2.2) es un gradiente congelado mientras el resto de la escena flota; en móvil sí respira (`adn-cine-glow-breathe`). Escritorio y móvil no comparten la misma vida. | `HeroSection.tsx` vs `AdnHeroStageMobile` | B |
| H5 | **El parallax de todas las capas comparte inercia.** Arcos y rocas usan el mismo lerp (0.055): responden con la misma «personalidad» y la diferencia solo está en la magnitud, no en el carácter del movimiento. | `AdnHeroStage.tsx` (tick único) | B |
| H6 | **Móvil: el N flota lejos de su pedestal y con poca presencia.** La N (58 % ancho, halo suave) queda en el tercio superior sin relación visual con el pedestal en la base; los arcos casi no leen; el hueco superior de la composición pesa más que el protagonista. | capturas `hero-390`, `hero-360` | C |
| H7 | **Microinteracciones correctas pero mínimas.** El CTA secundario no tiene micro-movimiento propio (el primario desplaza su flecha); el scroll-cue queda por debajo de los 44 px de altura táctil en su parte clicable. | `LandingCta.tsx`, `HeroSection.tsx` | C |

## 3. Propuesta — tres áreas priorizadas

### A. Continuidad física splash → hero → cine (FASE 4, prioridad principal)

**Principio:** la línea neón del splash no desaparece — **deposita su energía en el escenario**.

1. **Puente visual independiente** (`AdnHeroStage` + CSS, elemento dedicado `data-adn-handoff`):
   escucha única de `adn-splash-done`; en el instante del barrido, el suelo del hero se enciende
   (flash de la línea de horizonte + bloom del suelo) y el núcleo recibe un halo transitorio.
   Coreografía: ignición a +60 ms (la línea pasa por el suelo) → pico a ~500 ms (la línea sale
   por arriba) → calma a ~1.8 s. Los elementos terminan en opacity 0 y se desmontan a los 2.6 s:
   coste residual cero.
   - No se toca el sweepline de ADN-006 ni el timeline maestro de GSAP (contrato pager-contract):
     la sincronización directa con `.cinema-sweepline` es imposible sin acoplar el splash al
     motor del escenario — por eso el puente es INDEPENDIENTE, como prevé la misión.
   - reduced-motion: el splash no existe → no hay evento → no hay puente (doble defensa: media
     query CSS).
   - Recarga de sesión / salto: el puente solo existe si el splash sonó de verdad (una sola vez).
2. **La cascada del hero se alinea al barrido** (solo primera visita con splash): los CTAs entran
   a +0.55 s del evento (cuando la línea termina de barrer) y el scroll-cue a +1.15 s. En visitas
   sin splash se conservan los beats originales (1.32 s / 2.1 s). La firma de marca permanece
   estática (MOTION-REFINEMENT-003 §2.1 intacto).
3. **ADN-006 ya recoge la identidad** (transiciones mask/sweep/typo usan la línea ADN): sin
   duplicar nada, el corredor continúa el vocabulario que el splash inauguró.

### B. Refinamiento de profundidad e iluminación (FASE 5)

- **Separación del núcleo (H3):** halo de contraluz landing-owned detrás de la moneda 3D (plano
  profundo de `AdnHeroStage`, detrás del canvas) — la silueta del disco gana un borde luminoso
  que la separa del negro, SIN tocar `AdnCoreIdentity` (compartido con dashboard/screensaver).
- **El suelo respira (H4):** variación suave del glow de horizonte en escritorio (keyframe
  contenido, 0.8→1.0), misma vida que ya tiene el móvil.
- **Parallax con carácter (H5):** inercia diferenciada por plano (lerp 0.04 en arcos, 0.07 en
  rocas) y profundidades ligeramente más separadas (arcos −8, rocas +16/+21) — los planos
  profundos responden perezosos, el primer plano responde vivo. Desplazamientos máximos
  contenidos (≤ 21 px) para evitar excesos.
- **Composición:** el núcleo sigue siendo el protagonista; rocas enmarcan (sin cambios de
  tamaño); arcos mantienen presencia contenida.

### C. Microinteracciones y móvil (FASES 6 y 7)

- **CTA secundario con eco:** la flecha «↓» de «Conocer» desciende 3 px en hover (espejo del
  desplazamiento «→» del primario) — mismo lenguaje, direcciones propias.
- **Scroll-cue táctil:** altura clicable ≥ 44 px (padding vertical), hover ya existente se
  conserva.
- **Móvil (H6):** N al 64 % con halo + drop-shadow reforzados y anclada al eje del pedestal;
  arcos al 150 % con opacidad 0.55 (leen sin saturar); pedestal sin cambios de posición
  (la relación N↔pedestal mejora por presencia, no por reordenar la composición).
- Sin giroscopio, sin dependencias nuevas, sin cursores personalizados, sin rebotes.

## 4. Identidad inalterable

Negro `#05070A` dominante · verde neón `#00FF66` como versión energética del verde de marca
`#22c55e` (variables `--adn-neon`, sin segunda identidad) · Space Grotesk + Geist Mono ·
primera presentación = marca + núcleo + 2 CTAs (LOCK-002) · splash 1 vez por sesión, saltable,
no bloqueante, omitido en reduced-motion · loader de marca intacto.

## 5. Reglas de ejecución (heredadas de 001/002)

Solo `transform/opacity/clip-path/filter`; pausas fuera de viewport y con pestaña oculta;
hidratación estable (sin `Math.random` en render); imágenes decorativas `aria-hidden`;
prefijos `.adn-cine-`/`.adn-splash` acotados a `#landing-root`; GSAP exclusivo de CinemaStage;
sin dependencias nuevas; sin tocar `AdnCoreIdentity` (compartido), `CinemaStage`, contratos de
testids ni reglas de negocio (CP-BRA-001: sin reglas afectadas).
