# ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 — Dirección de arte

**Misión:** ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003 · **Fecha:** 2026-12-16
**Estado base:** main `7e9a8e23` (PR #1857 recuperado y fusionado sobre #1858 — COIN-TRANSITION-001 + CINEMATIC-POLISH-003 conviven)
**Concepto:** «EL PORTAL» — el medallón erguido deja de ser una pieza que la cámara
observa y pasa a ser una PUERTA por la que la cámara atraviesa.
**Narrativa:** EL MEDALLÓN → LA APROXIMACIÓN → LA INMERSIÓN → EL PORTAL → LA SIGUIENTE ESCENA.

---

## 1. Diagnóstico de la experiencia anterior (evidencia: `evidencias/antes/`)

Con #1858 (moneda erguida + cruce PUSH/PUFF) y #1857 (continuidad splash→escena)
integrados, la experiencia es sólida pero el viaje aún no llega a «portal»:

| # | Hallazgo | Evidencia |
|---|---|---|
| H1 | **El metal lee verde-glassy, no negro-cromo.** El aro conic-gradient domina en verdes; la pieza parece cristal esmeralda pulido, no un medallón monumental de metal negro con reflejos. | `antes-hero-1440` |
| H2 | **La cara es plana.** Sin relieves legibles: el ADN de la cara es apenas perceptible (opacidad 0.2) y no hay anillos de acuño — la pieza no invita a la INMERSIÓN porque no hay detalle que descubrir al acercarse. | `antes-hero-1440`, zoom |
| H3 | **La inmersión no recompensa.** El dolly crece (1→3.55) pero el metal no «despierta»: sin detalles que afloren, sin motion blur de aceleración, sin apertura previa al cruce — un zoom de imagen, no un viaje espacial. | `antes-inmersion` (fallback) |
| H4 | **El cruce no tiene memoria.** El destello + anillo son correctos pero se olvidan: falta el núcleo expandiéndose, la línea ADN atravesando el centro y la constelación de energía que convierten el PUFF en un MOMENTO. | `antes-puff-1440` |

## 2. Diseño del medallón (AdnCoin) — «negro y cromo, ADN protagonista»

Sobre la geometría DOM/CSS-3D existente (cero dependencias nuevas, cero WebGL):

- **Metal negro y cromo (H1):** cara y bisel pasan a grafito frío (`#0a0f0c`,
  `#2e3a33`, `#4a5c51`, `#63756a`…); el canto (7 discos) oscurece a negro
  cromado. El esmeralda `#00FF66` queda como REFLEJO de bordes: crecientes de
  luz, hairlines del bisel y halo (`rgba(0,255,102,…)`) — la identidad verde se
  conserva, deja de teñir la masa.
- **Relieves grabados (H2):** anillos concéntricos sombra+luz (r 178/177, 163/162,
  96/95 sobre viewBox 400), 12 muescas de acuño radiales y resplandor radial
  tras la marca — el núcleo ADN lee como FUENTE de luz del medallón.
- **Hélice ADN protagonista (H2):** opacidad 0.2→0.4, trazos reforzados
  (1.6/1.1), travesaños legibles — el concepto que da nombre a la marca es
  reconocible en reposo y monumenta la inmersión.
- **IRIS DEL PORTAL (H3):** anillo interior (`data-testid=adn-coin-iris`,
  entre bisel y placa) que DESPIERTA con la aproximación (opacity 0.22→0.95)
  y se EXPANDE hacia el visitante en la fase final (scale 0.985→1.6) fundiéndose
  con el destello — el medallón «se abre». f(progreso), reversible.
- **Blur direccional contenido (H3):** filter blur 0→2.4px→0 en la banda de
  aceleración (cine 0.24→0.34→0.46 · flujo 0.40→0.52→0.64) — la cámara gana
  velocidad; motion blur barato (una capa, banda breve).
- La marca permanece EN LA CARA como slot (`<BrandWordmark>`), sin animación
  propia, con tamaño fluido svh — denominación oficial intacta.

## 3. Arquitectura de cámara y secuencia (misma fuente de verdad)

Todo sigue siendo f(progreso real del scroll) — MotionValues de framer, sin
timers ni estados: subir el scroll rebobina el viaje exactamente (verificado
con captura de scroll inverso). La cámara:

- **A. Establecimiento:** medallón completo vertical en entorno oscuro (polvo
  de luz canvas, arcos orbitales, obsidiana) — intacto de las misiones previas.
- **B. Aproximación:** dolly con aceleración (1→1.16→2.7→3.55), tilt que se
  relaja a 0°, halo que despierta, capas a velocidades diferenciales (arcos
  ×1.58, rocas que se ABREN ±34%) + lerps de cursor por plano (0.04/0.07).
- **C. Inmersión:** la pieza ocupa la pantalla; los relieves y el ADN gigante
  llenan el encuadre; el IRIS se abre; el blur direccional marca la aceleración.
- **D. EL PORTAL (PUFF):** el cruce de COIN-TRANSITION-001 gana cuatro capas
  (todas f(progreso), transform/opacity/filter, reversibles):
  1. **Núcleo que se expande** — el corazón del medallón pasa al overlay y
     crece (0.3→3.4) hasta fundirse con el destello.
  2. **Barrido verde** — la línea ADN atraviesa el centro en el pico (el mismo
     vocabulario del splash y de ADN-006: «una sola película»).
  3. **Constelación de partículas** — 14 puntos de energía con direcciones y
     distancias FIJAS (constantes del módulo, deterministas, sin Math.random);
     la constelación entera escala y se apaga como una sola capa (un solo
     motor escribe transform).
  4. **Líneas de velocidad** — tres trazos horizontales que se estiran (blur
     direccional barato) durante el pico.
  El destello, los anillos, los rayos y la viñeta original se conservan.
- **E. Siguiente presentación:** emerge como consecuencia del viaje (overlay
  cine a nivel de LandingPage, alimentado por `heroExitMv` — el timeline GSAP
  NO se toca; en flujo, el Puff vive en el hero con el mismo MotionValue).

## 4. Móvil, reduced-motion y rendimiento

- **Móvil (§4 del brief):** la misma pieza DOM en todos los viewports
  (tamaño/posición por CSS `svh`); partículas y capas del cruce heredan las
  cuentas reducidas del polvo; sin permisos de sensores; sin overflow
  horizontal (validado en 360/390/768); navegación nunca bloqueada.
- **Reduced-motion:** el Puff de flujo NO se monta (contrato ya documentado en
  el componente, ahora aplicado: `!cine && !reduceMotion`); la composición
  estática del medallón queda completa y visible (relieves, ADN, cromo); el
  iris es estático; el splash no existe → no hay puente ni cascada diferida.
- **Rendimiento [MEDIDO] (`fps-portal.json`, dev local + headless):**
  - 390×844 reposo: **60 fps, 0 frames >50 ms** (peor 33 ms) — paridad exacta
    con la misión CINEMATIC-POLISH-003 §6 (60 fps).
  - 1440×900 reposo: 34 fps, 0 frames largos (el 1 fps de las escenas WebGL
    por software ya no aplica: la pieza es DOM).
  - En gesto, la medición del harness está contaminada por los roundtrips de
    Playwright (bloquean rAF) — se reporta como referencia, no veredicto.
  - Coste añadido en reposo ≈ 0: los elementos nuevos son opacity 0 fuera de
    su banda y el iris es transform-only; el blur solo vive en su banda breve.
- **Reglas heredadas:** solo transform/opacity/clip-path/filter; GSAP
  exclusivo de CinemaStage; pausas fuera de viewport; sin dependencias nuevas;
  sin tocar `AdnCoreIdentity` (compartido), contratos de testids ni reglas de
  negocio (CP-BRA-001: sin reglas afectadas).

## 5. Higiene heredada (FASE B3)

Los artefactos temporales de la misión CINEMATIC-EXPERIENCE-002
(`e2e/scripts/cleanup-cinematic-preexisting-residues.ts` y
`e2e/scripts/list-cinematic-residues.ts`) fueron retirados por el merge de
#1857 (commit `6a4969053` de esa rama, integrado en main `7e9a8e23`) — la
limpieza pedida por esta misión quedó satisfecha por la Parte A, sin ejecutar
los scripts ni tocar `hard-cleanup.ts` / `protected-resources.ts` / recursos
Supabase.
