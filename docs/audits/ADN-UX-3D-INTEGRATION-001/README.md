# ADN-UX-3D-INTEGRATION-001 — Integración del modelo 3D: Landing y Panel de Control

Fecha: 2026-11-30 · Rama: `feat/adn-ux3d-integration-20261130` · Base: `main` (`5e43321b1`, post-merge #1759)

## 1. Diagnóstico (estado previo, PR #1758)

**Landing.** El «NÚCLEO ADN · IDENTIDAD» se presentaba como una **valla a pantalla
completa** (`AdnBrandIntro`, overlay `fixed inset-0 z-[60]`) entre el loading y la
experiencia real: un botón aislado «COMENZAR» decidía el paso a la app (autenticado →
dashboard) o al landing con el modal abierto por URL (`?login=1`, anónimo). Consecuencias:

- El contenido del landing (hero editorial, capítulos, CTAs) quedaba oculto tras el
  overlay: la experiencia 3D y el producto se percibían como dos piezas separadas.
- El usuario anónimo que pulsaba COMENZAR aterrizaba en el landing CON el modal ya
  abierto — la decisión de acceso le venía impuesta por la valla.
- El `sessionStorage['adn-intro-hecho']` y los params de URL solo servían para saltarse
  la valla (código de mitigación de un problema de diseño, no una feature).

**Dashboard (Inicio → Panel de Control → Resumen de Indicadores).** El mismo núcleo 3D
viajaba como **slot `media` dentro del grid de indicadores** (`adn-core-media-slot`,
áreas compartidas `kpis_media`/`dolar_media`): ocupaba una celda protagónica al lado de
Ventas netas, Transacciones, Ticket promedio y la tarjeta del dólar informal, en los
CUATRO estados de tema/modo — competía con la información del negocio y sin criterio de
activación.

**Screensaver** (por inactividad + botón manual): funcionamiento correcto, se conserva
intacto.

## 2. Decisiones de diseño (y por qué son superiores)

1. **Una sola experiencia de entrada (landing).** La valla se elimina: el núcleo ADN es
   la **firma de fondo del propio hero** (`AdnHeroScene`, capa `pointer-events-none`
   tras la retícula/halos, delante de nada). El visitante llega DIRECTAMENTE al
   contenido real; la entrada memorable la da el 3D, la conversión la dan los CTAs
   existentes («Entrar a la plataforma», «Acceder» del header, ⌘K). Desaparece el botón
   artificial «COMENZAR» y con él el estado `adn-intro-hecho`, la fase bloqueante y la
   redirección `?login=1` impuesta.
2. **Transición por scroll sin bloqueos.** La recesión del núcleo está ligada al
   PROGRESO de salida del Acto 1: en modo cine usa el `exitProgress` que ya publicaba la
   coreografía GSAP; en modo flujo usa `useScroll` sobre el propio hero. Solo
   `transform`/`opacity` (GPU), sin capturar rueda ni fijar scroll — el usuario sale del
   hero con un gesto normal. Medido: opacidad 1→0 con el scroll, `scrollY` avanza libre.
3. **El modal de login es el existente.** «Acceder» del header (y los CTAs del hero)
   abren el mismo `LoginModal` (Radix) dentro de la página: al cerrarlo no se desmonta el
   landing, no se reinicia el canvas ni se pierde la posición de scroll (verificado:
   scroll pre/post idéntico, canvas vivo tras el cierre).
4. **Capa ambiental en el Panel de Control.** El núcleo pasa de celda del grid a **fondo
   ambiental de toda la sección** (`AdnCoreAmbient` dentro de `DashboardViewImpl`,
   `-z-10` en contexto `isolate`, opacidad 0.18, máscara radial): los indicadores
   recuperan todo el ancho en lg+ y nada compite con las cifras.
5. **Condición EXACTA con los valores reales del proyecto.** `resolvedTheme === 'dark'`
   (next-themes) **y** modo `enhanced` (clase `mode-enhanced` en `<html>`, observada
   reactivamente con el nuevo hook `useUIMode` — MutationObserver; NO se crean
   preferencias nuevas). Al romperse la condición (toggles REALES de la barra superior)
   la capa SE DESMONTA y el effect del núcleo libera renderer/geometrías/materiales/
   listeners: cero render oculto, cero fugas.
6. **Rendimiento móvil — alternativa ligera (misión §4).** El canvas 3D solo monta en
   viewports ≥768px (matchMedia reactivo): en móvil, el hero conserva sus capas
   ligeras (retícula/halos/partículas) y el Panel de Control queda sin capa; el chunk de
   three.js ni siquiera se descarga. Sin WebGL el modo ambiental degrada a NADA (sin
   emblema que compita). `prefers-reduced-motion`: escena estática y sin coreografía de
   recesión.
7. **Un solo chunk de three.js.** Todos los consumidores (screensaver, capa ambiental,
   firma del hero) pasan por el loader compartido `loadAdnCoreIdentity` en `lazy.ts` —
   lección ADNEGOCIO-DATA-PERF-002 (Turbopack chunking por contexto de importador).

## 3. Archivos modificados

**Nuevos**
- `src/components/landing/AdnHeroScene.tsx` — firma 3D del hero + recesión por scroll.
- `src/components/views/terminal/views/dashboard/AdnCoreAmbient.tsx` — capa ambiental dark+enhanced.
- `src/hooks/ui/useUIMode.ts` — lectura reactiva del modo (MutationObserver sobre `<html>`).
- `scripts/adn-ux3d-verificacion-ui.mjs` — verificación UI real por secciones (38 checks).
- `src/__tests__/components/adn-core-ambient.test.tsx` (9), `adn-hero-scene.test.tsx` (4),
  `src/__tests__/hooks/use-ui-mode.test.tsx` (4).

**Modificados**
- `src/components/views/terminal/views/dashboard/AdnCoreIdentity.tsx` — nuevo modo
  `ambient` (transparente, sin chrome, sin fallback visible); modo `landing`+COMENZAR
  retirado; intro dolly reservado a screensaver.
- `src/app/HomePageClient.tsx` — valla del intro eliminada (flujo directo splash→landing/shell).
- `src/components/landing/HeroSection.tsx` — monta `AdnHeroScene` como Layer 2.5.
- `src/components/views/terminal/views/dashboard/DashboardView.tsx` — slot `media`
  retirado; raíz `relative isolate` + `<AdnCoreAmbient />`.
- `src/components/views/terminal/views/dashboard/IndicatorsSummary.tsx` — composición de
  indicadores pura (sin slot de medios ni áreas de grid para el núcleo).
- `src/components/views/terminal/views/dashboard/AICommandCenterView.tsx` — deja de
  pasar `media`; comentarios actualizados.
- `src/components/views/terminal/ScreensaverOverlay.tsx` + `dashboard/lazy.ts` — loader
  compartido del núcleo.
- E2E (`cpfin-reconciliation-tab`, `inventory-integrity`, `pos-checkout`) — retiren el
  seeding de `adn-intro-hecho` (mecanismo eliminado).
- Test `adn-core-identity.test.tsx` — actualizado a la unión de modos vigente.

**Eliminados**
- `src/components/landing/AdnBrandIntro.tsx` (la valla) y
  `scripts/adn-trimode-verificacion-ui.mjs` (verificaba el comportamiento retirado).

## 4. Evidencia (verificación UI real, Chromium headless, app local)

`scripts/adn-ux3d-verificacion-ui.mjs` → **38/38 PASS** (`resultados.json`, capturas en
`evidencia/`). Destacados:

- `dash-dark-enhanced-visible` / `dash-ambient-canvas-vivo` — capa con canvas animando
  (frames distintos por elementos).
- `dash-toggle-performance-desmonta` / `dash-toggle-light-desmonta` / restauraciones —
  matriz completa de la misión con los toggles REALES (barra superior).
- `dash-ambient-no-interfiere` (pointer-events:none, z=-10, aria-hidden) y
  `dash-ambient-baja-intensidad` (opacity 0.18 ≤ 0.3).
- `landing-sin-valla`, `landing-hero-directo`, `landing-firma-3d-presente`,
  `landing-firma-canvas-vivo`, `landing-scroll-libre` (scrollY 1208), `landing-firma-recede`
  (opacity 1→0), `landing-header-acceder`, `landing-modal-cierra`,
  `landing-modal-sin-salto`, `landing-auth-directo`.
- Móvil 390×844: sin canvas 3D (hero y dashboard), sin scroll horizontal, drawer e
  indicadores intactos.

## 5. Pruebas automatizadas

- **Unitarios (Vitest, chunks por directorio): 6.911 PASS · 0 FAIL** · 95 skip
  (components 1296, hooks/store/services 508, lib 1541, api/e2e/integration/contracts/
  migrations 3008, resto 558). Nuevos: 17 tests (ambient 9, hero 4, hook 4) + ajuste del
  test de modos del núcleo.
- **TypeScript**: `tsc --noEmit` focalizado sobre los archivos tocados → **0 errores en
  archivos de la misión** (4 errores preexistentes en archivos NO tocados, idénticos en
  `main` verificado por stash).
- **ESLint (repo completo): 0 errores** (1667 warnings vs 1668 en `main` — uno menos).
- **Build**: build selectivo de producción (`next build --debug-build-paths
  "app/page.tsx"`) → **«Compiled successfully»**; el paso de TypeScript global del build
  agota la RAM del sandbox (limitación preexistente documentada — 4 GB; el gate completo
  TypeCheck+Build corre en CI).

## 6. Nota de alcance / limitaciones

- El doble-Escape del modal de login con foco en el input es comportamiento PREVIO de la
  superficie de autenticación (Radix) — no se tocó (fuera de alcance; el cierre funciona
  y devuelve a la experiencia con scroll intacto).
- La regla de consola «limpia» excluye el evento `get_products_for_pos` (data-layer,
  preexistente en `main`, ajeno al 3D).
- La matriz de tema/modo rige la CONDICIÓN de la capa; el umbral de viewport (≥768px)
  rige la CAPACIDAD del dispositivo (alternativa ligera exigida por §4 de la misión).
- CP-BRA-001: sin reglas de negocio afectadas (ver sección del PR; diff sin dominios
  críticos — solo componentes visuales, tests y scripts).
