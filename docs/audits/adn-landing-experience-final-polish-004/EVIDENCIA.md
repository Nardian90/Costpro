# MISIÓN LANDING EXPERIENCE FINAL POLISH 004 — Expediente de evidencia visual

**Fecha:** 2026-12-04 · **Rama:** `feat/landing-experience-final-polish-004-20261204`
**Herramienta:** `scripts/landing-mission-evidence.mjs` (Playwright, Chromium headless-shell)

## Cómo se generó

```bash
# Estado ANTES (main @ 8c75ca80, modo cine caído a flujo — hallazgo H1):
node scripts/landing-mission-evidence.mjs --out audit-evidence/landing-final-polish-004/antes
# Estado DESPUÉS (rama de la misión, cine persistente — 17 escenas):
node scripts/landing-mission-evidence.mjs --out audit-evidence/landing-final-polish-004/despues
```

El script fija consentimiento de cookies (ambas claves históricas), espera la
coreografía de entrada del hero (splash + firma + botones) y recorre el corredor
escena por escena (1 viewport por escena + espera de snap), capturando cada
estado estable a 1366×768 y el recorrido completo en vídeo (WebM), más la
composición móvil 393×852 (hero + «Conocer» → segunda presentación).

## Contenido

- `antes/` — 16 capturas por escena + 2 capturas móviles + vídeo del recorrido
  completo (`antes-video-01.webm`) + `summary.json` con métricas de navegación
  (FCP/DCL) y `data-scenes`.
- `despues/` — ídem tras la misión (17 escenas del registro reorganizado).
- **Resolución de comparación:** 1366×768 (mandato §10 de la misión).

## Lecturas clave (antes → después)

| Evidencia | Qué demuestra |
|---|---|
| `*-00-hero-primera-presentacion.png` | Hero: botones Iniciar/Conocer pill, scroll cue, WhatsApp secundario, sin FAB «+» ni textos comerciales (en headless el 3D no se dibuja — la plataforma metálica del modelo requiere WebGL real, verificación pendiente en navegador del propietario) |
| `*-01-problema-segunda-presentacion.png` | La segunda presentación YA NO es un segundo hero: identificador `01 / DE LA DISPERSIÓN AL CONTROL`, mensaje integrado, 4 malabares → un solo sistema, SIN las tres tarjetas |
| `despues-02-conectado-plataforma.png` | Escena 02 «TODO CONECTADO»: red orbital de las 6 áreas reales |
| `despues-11-funcionalidades.png` / `despues-06-story-inventario.png` | Índice de herramientas + fila Ficha de Costo gratis; historias con captura reales bajo el identificador `04 / UNA SOLA PLATAFORMA` |
| `despues-12-acceso.png` | Escena 05 «EMPIEZA A EXPLORAR»: los tres caminos con jerarquía inferior, tras explicar la plataforma |
| `despues-15-cierre.png` | Cierre «Empieza a gestionar tu negocio con ADNegocio» + Iniciar único |
| `*-movil-01-segunda-presentacion.png` | Flujo nativo móvil intacto |
| `*-video-01.webm` | Recorrido completo EN MOVIMIENTO: carga sin parpadeo ni animación duplicada + transiciones entre escenas |

## Limitaciones registradas (honestidad de evidencia)

1. El 3D no aparece en estas capturas: Chromium headless-shell ejecuta la suite
   con `--disable-webgl` (patrón de e2e/landing-first-view.spec.ts — el 3D real
   se cubre con gates unitarios y verificación manual). La plataforma metálica
   del hero y las órbitas del modelo deben validarse en un navegador con GPU.
2. `next build` (producción) no es ejecutable en el sandbox de trabajo
   (SIGKILL/OOM a 4,1 GB) — el gate de build corre en CI.
3. E2E: 9/10 verdes; el test 10 (4ª navegación same-document encadenada) queda
   intermitente en dev — documentado en el PR como deuda abierta.
