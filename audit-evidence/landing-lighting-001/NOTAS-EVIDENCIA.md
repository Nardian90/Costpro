# EVIDENCIA — CINEMATIC SCROLL & LIGHTING REFINEMENT 001

Misión: ADNEGOCIO — PREMIUM LANDING EXPERIENCE · refinamiento de iluminación del cruce
de la moneda ADN (`fix/landing-cine-lighting-001-20261224`, base `main` @ `35d433c46`).

## Contenido

| Archivo | Qué demuestra |
|---|---|
| `arnes-captura.mts` | Arnés Playwright de captura: pasos regulares de scroll por la unidad hero→problema, IDA y VUELTA, cine (1366×768) + flujo (390×844) + reduced-motion; firma el banner de cookies y salta el splash numérico. |
| `comparativa-cine-cruce.png` | Filas y=250..450px: IZQUIERDA estado anterior (main), DERECHA resultado corregido. En y=400 el anterior inunda la escena con el fogonazo verde-blanco; el corregido mantiene la escena legible en todos los pasos. |
| `comparativa-flujo-cruce.png` | Lo mismo en la variante de flujo móvil (y=400..550px). |
| `luminancia-cruce-curvas.png` | Curva de luminancia media de la REGIÓN CENTRAL del viewport por px de scroll. ANTES: pico 122 (cine) / 65 (flujo) — ×3,3 sobre la línea base. DESPUÉS: pico 40 (cine) / línea base 42 con cruce a 19,5 (el cruce atenúa, no sobreexpone). |
| `luminancia/luminancia-antes.csv` · `luminancia-despues.csv` | Datos completos (media global, media central, fracción de px>200 y px>240 por frame, 172 frames por corrida). |
| `manifest/manifest-antes.json` · `manifest-despues.json` | Parámetros de cada corrida + errores de consola. 0 errores en cine y flujo en AMBAS corridas. |
| `frames/` | Frames individuales clave (pico anterior, pico corregido, reposo posterior al cruce, reduced-motion). |

## Sesión 2026-12-25 — verificación tras el fix P1 (tokens)

| Archivo | Qué demuestra |
|---|---|
| `luminancia/luminancia-despues-token.csv` · `luminancia-despues-token-run2.csv` | Dos corridas completas del arnés tras consumir tokens (`--lp-*` vía color-mix). Pico centro cine 39.5/43.0 — muy por debajo del ANTES (120.2) y dentro de la varianza de captura del propio arnés (frame y325 varió −25.1 entre dos corridas idénticas: settle del scrub GSAP durante el swap de escenas). Flujo pico 46.3/46.5 = base 46.4. |
| `comparativa-token-p1.png` | Composite: fogonazo ANTES vs frames de la versión con tokens (y225/y275/y325, dos corridas) — sin destello, luz ambiental esmeralda de marca. |
| reduced-motion | `reducedPuffPresent=false` en ambas corridas (contrato intacto); único PAGEERROR = el preexistente documentado más abajo. |

## Cifras clave (región central del viewport, cine 1366×768)

- Entrada del cruce: 37,3 → pico ANTES **122,3** en y=400 (px>200: 0,70 %) → pico DESPUÉS **39,7** en y=350 (px>200: 0 %).
- Simetría ida vs vuelta (rebobinado exacto): delta máximo de luminancia media 2,9 (antes) / 3,7 (después) — pure f(progress) en ambos.
- Flujo móvil: pico central ANTES 65,2 en y=500 → DESPUÉS 19,5 en el cruce (viñeta suave; el máximo de la corrida queda en la propia primera pantalla, y=0).
- Reduced-motion: `[data-testid="adn-puff"]` NO se monta en ninguna corrida (antes y después) — contrato intacto.

## Hallazgo preexistente (NO introducido por esta misión, fuera de alcance)

`reduced-motion` en modo flujo registra 1 PAGEERROR de framer-motion
("Target ref is defined but not hydrated") DURANTE la hidratación, idéntico en
`main` y en la rama (misma corrida previa a cualquier cambio). Es una carrera de
hidratación preexistente del modo flujo; no afecta a la experiencia visual ni a
esta misión — se deja documentado para una misión propia del motor.
