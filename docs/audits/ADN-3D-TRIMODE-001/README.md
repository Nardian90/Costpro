# ADN-3D-TRIMODE-001 — Un componente, tres modos (landing · dashboard · screensaver)

**Fecha:** 2026-11-30 · **Base:** PR #1757 (rama `feat/adn-nucleo-dashboard-20261130`, HEAD b23f7c88)
**Rama de esta misión:** `feat/adn-3d-trimode-20261130`

## Alcance
Evolución del componente «NÚCLEO ADN · IDENTIDAD» (`AdnCoreIdentity.tsx`, ya
integrado y certificado en ADN-DASHBOARD-INTEGRATION-001) hacia tres modos
compartiendo LA MISMA escena 3D (geometrías, materiales, texturas, luces y
limpieza intactos — port del demo, sin reconstrucciones):

| Modo | Ubicación | Constante |
|---|---|---|
| `dashboard` | Inicio → Panel de Control → Resumen de Indicadores, slot `media` del grid de `IndicatorsSummary` | Altura estricta: top = fila Transacciones·Ticket·Unidades; bottom = borde inferior de «Dólar informal · USD» |
| `landing` | Tras el loading inicial (`costpro:skip-splash`) — presentación de marca + COMENZAR | Pantalla completa, dolly-in 1.6 s, fade de chrome |
| `screensaver` | 5 min exactos sin interacción (solo shell autenticado) o icono manual del encabezado | Overlay `fixed` opaco — el dashboard queda MONTADO (estado/scroll intactos) |

## Verificación real (app ejecutada, no solo compila)
`scripts/adn-trimode-verificacion-ui.mjs` (SECTION=dashboard|screensaver|landing)
— **35/35 PASS** (resultados.json), contra el servidor dev con login real:

- §1 DASHBOARD (20): alineación EXACTA (diff 0.0px top y bottom) en 1440×900;
  sin solapes ni scroll horizontal en 1440/768/390; canvas WebGL vivo (fotogramas
  distintos) en los 3 viewports; tarjetas financieras intactas; cero errores de
  consola.
- §3 SCREENSAVER (9): activación manual (icono) y automática real (override
  sessionStorage 15 s — mismo camino de código); Escape y clic salen; scroll del
  dashboard preservado EXACTO (600→600); sesión intacta (no es logout).
- §2 LANDING (6): intro tras el loading (sin destello — splash se retira antes
  de montar el intro); COMENZAR sin sesión → landing habitual con modal de
  acceso (?login=1, mecanismo existente); COMENZAR con sesión → dashboard; móvil
  390 sin overflow.

Capturas: `evidencia/` (12 imágenes: dashboard ×3 viewports, screensaver
automático/manual/post-escape, intro escritorio anónimo/autenticado, destino
tras COMENZAR, móvil).

## Calidad
- `bunx tsc --noEmit` completo: **0 errores** · eslint archivos tocados: **0 errores**.
- Tests: 35/35 (9 componente+modos · 8 hook inactividad fake-timers · 3 store ·
  15 existentes de IndicatorsSummary/InformalUsdRateCard/Dashboard).
- Gates CI locales: SEC-TS PASS · CP-INFRA-020 PASS · CP-BRA-001 manifiesto
  PASS · check-writers OK (script de verificación read-only).

## Rendimiento (misión §6)
- `import('three')` dinámico + next/dynamic ssr:false → three.js fuera del
  first-load JS (chunk compartido por los 3 modos; precarga del destino durante
  el intro).
- Nuevo: cap de FPS (≈45 escritorio / ≈30 móvil) con compensación `k` (misma
  velocidad angular por segundo que el demo) y pausa por `IntersectionObserver`
  (el bucle se detiene cuando el núcleo sale del viewport, además de la pausa
  por `visibilitychange` ya existente).
- Desmontaje: rAF, observers, listeners, PMREM/envMap, texturas, geometrías,
  materiales, renderer y canvas — sin fugas (Strict Mode seguro).

## Limitaciones
- Render de laboratorio por software (SwiftShader): la fluidez real depende de
  GPU; con cap de FPS el consumo se acota.
- El umbral de 5 min se verifica E2E con override `sessionStorage
  ('adn-screensaver-ms')` (mismo camino de código; sin la clave son 5 min
  exactos). Los timings finos están cubiertos por tests con fake timers.
