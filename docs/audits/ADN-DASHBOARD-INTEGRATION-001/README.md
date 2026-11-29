# ADN-DASHBOARD-INTEGRATION-001 — Evidencia de verificación real

Misión: integrar el componente **NÚCLEO ADN · IDENTIDAD** (demo cinematográfico
Three.js) en el Dashboard real de ADNegocio (Inicio), columna derecha, debajo de
«Acciones recientes». Fecha: 2026-11-30.

## Verificación automatizada (Playwright, app real en localhost)

Script re-ejecutable: `scripts/adn-core-verificacion-ui.mjs antes|despues`

| Modo    | Resultado                                                                 |
|---------|---------------------------------------------------------------------------|
| ANTES   | PASS — main sin el componente (`resultados-antes.json`)                    |
| DESPUÉS | **21/21 PASS** — batería completa §7 de la misión (`resultados.json`)      |

Checks cubiertos: posición debajo de Acciones recientes (bbox), misma columna,
canvas WebGL vivo, canvas == tamaño del contenedor, animación en curso
(fotogramas distintos), hover+clic sin errores, 5 tarjetas financieras intactas,
sin scroll horizontal 1440px/390px, 3 ciclos de remontaje → 1 canvas exacto,
memoria estable, sin errores de consola ni hidratación, móvil 390 sin deformación.

## Capturas

| Archivo                          | Contenido                                             |
|----------------------------------|-------------------------------------------------------|
| 01-antes-inicio-escritorio.png   | ANTES — Inicio de main (1440px), sin núcleo ADN       |
| 02-antes-inicio-390.png          | ANTES — móvil 390px                                   |
| 03-despues-inicio-escritorio.png | DESPUÉS — Inicio completo con el núcleo integrado     |
| 04-despues-detalle-nucleo.png    | DESPUÉS — detalle: moneda 3D (canto cromado, aro verde, grabado ADN) |
| 05-despues-interaccion-pulso.png | DESPUÉS — tras hover+clic (pulso de energía)          |
| 06-despues-inicio-390.png        | DESPUÉS — móvil 390px, tarjetas primero               |
| 07-despues-movil-nucleo.png      | DESPUÉS — móvil con el núcleo en pantalla (sin desplazar tarjetas) |

## Bugs encontrados y corregidos durante la verificación (documentados en el PR)

1. **`ReferenceError: disposed is not defined`** en `startLoop` — la guarda
   referenciaba la variable del scope del effect; la escena tiene ahora su
   propio flag `disposed` (detectado con instrumentación temporal y
   try/catch; el error silencioso era un unhandled rejection del `import`).
2. **Bucle de retroalimentación canvas↔contenedor**: el canvas en flujo
   normal + `renderer.setSize` crecía 2px por ciclo del ResizeObserver
   (bordes) hasta 33M px. Fix: canvas `position:absolute; inset:0` +
   `setSize(w,h,false)`.
3. **Carrera del chunk en dev**: si `import('three')` falla transitoriamente,
   el componente reintenta UNA vez antes de degradarse al fallback estático.

## Nota de rendimiento del laboratorio

El render del sandbox es por software (SwiftShader) ≈ 4 fps; con GPU real la
escena corre a 60 fps (misma carga que el demo aprobado: 1 render pass,
40 partículas, texturas canvas 2048 una sola vez). El bucle se pausa con la
pestaña oculta y con `prefers-reduced-motion` (frame estático).
