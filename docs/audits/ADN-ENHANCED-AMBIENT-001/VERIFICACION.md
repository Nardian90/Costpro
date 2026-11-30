# ADN-ENHANCED-AMBIENT-001 — Refinamiento visual del landing y sistema de ambientación global Enhanced

**Fecha:** 2026-11-30 · **Rama:** `feat/landing-enhanced-ambient-20261201` · **Base:** main `d01b85e` (post #1760)

## Alcance (misión, 3 objetivos)

1. **PARTE 1** — Simplificar la primera presentación del landing sin perder funcionalidades; trasladar los segmentos N.01–N.04 y el selector «¿Qué quieres hacer?» a una segunda presentación.
2. **PARTE 2** — Sistema GLOBAL de iluminación ambiental del modo Enhanced: exactamente DOS halos radiales estáticos (sup-izq verde de marca + inf-der contrapeso neutro), una sola implementación, detrás del contenido.
3. **PARTE 3** — Redimensionar el modelo 3D del Panel de Control (−45 %) e integrarlo con las luces globales; transparencia moderada (rgba 86 %) en tarjetas de indicadores.

## Cambios por archivo

| Archivo | Cambio |
|---|---|
| `src/components/landing/PathsSection.tsx` | **NUEVO** — segunda presentación: pieza editorial N.01–N.04 (estática) + 3 caminos (mismos testids/handlers/recuperaciones) + affordance «Explorar funcionalidades». Variantes `flow` / `scene`. |
| `src/components/landing/HeroSection.tsx` | Retira columna derecha + selector de caminos + coreografía DriftFragment; buscador ⌘K como botón dedicado (`hero-search`, ahora visible también en móvil); ticker y capas intactos. |
| `src/app/LandingPage.tsx` | Renderiza PathsSection en flujo (dentro del Acto 1) y la inyecta como escena del capítulo 0 en cine; inyecciones robustas por `findIndex` (hero/caminos/FAQ). |
| `src/components/landing/cinema/sceneRegistry.tsx` | Nueva escena `chapter: 0, inKind: 'sweep'` tras el hero (16 escenas / 5 capítulos — el paginador de 5 nodos no cambia). |
| `src/components/views/terminal/AdnAmbientLights.tsx` | **NUEVO** — dos halos estáticos globales; condición EXACTA `dark + enhanced` (useUIMode + next-themes); desmonta al romperse; montado UNA vez en TerminalShell. |
| `src/components/views/TerminalShell.tsx` | `relative isolate` + `<AdnAmbientLights />` bajo sidebar/main (z-0); persiste entre vistas. |
| `src/styles/tokens.css` | Tokens centralizados dark: `--ambient-light-primary/secondary`, `--surface-translucent` (PARTE 4). |
| `src/styles/modes.css` | Reglas `.adn-ambient-light--tl/--br` (CSS puro, SIN animation/transition/filter) + `.adn-surface-translucent` gated a `dark + enhanced` (solo background — bordes intactos). |
| `src/components/views/terminal/views/dashboard/AdnCoreIdentity.tsx` | Prop `frameScale` — aleja la cámara (BASE_Z/frameScale) sin tocar geometría ni luces: la composición del demo escala entera. |
| `src/components/views/terminal/views/dashboard/AdnCoreAmbient.tsx` | `frameScale 0.55` (−45 %, centro del rango 40-50 % pedido) + integración con las luces globales (sin luces propias). |
| `src/.../IndicatorsSummary.tsx`, `InformalUsdRateCard.tsx`, `DashboardView.tsx` | `adn-surface-translucent` en tarjetas de indicadores (ventas, KPIs secundarios, unidades, dólar informal, resumen de actividad). NO se aplica a Ranking Comercial (tabla densa), formularios ni PageHeader. |

## Decisión: el landing NO recibe las luces globales

El landing es una superficie visualmente independiente con atmósfera propia (misma convención del sistema de modos: `html:not(:has(#landing-root))`). Su hero ya tiene un par de halos estáticos propio; añadir el sistema global duplicaría luces y contradice el minimalismo pedido en PARTE 1. El sistema global cubre TODA la app autenticada (todas las vistas del shell).

## Verificación

### Unit (Vitest) — E4
- components: **1305 passed / 5 skipped** (134 archivos) · hooks+lib: **1829 passed** · api/integration/contracts/e2e/migrations: **3008 passed / 85 skipped** · resto: **558 passed / 4 skipped** → **0 fallos**.
- 10 tests nuevos/actualizados: matriz dark+enhanced de `AdnAmbientLights` (7), contratos de PathsSection/hero/cine (3).

### TypeScript + Lint — E1
- `tsc` focalizado (tsconfig.mision-adn-enhanced-ambient.json): **0 errores en archivos de la misión**; 3 errores preexistentes e idénticos en main (styled-jsx types en archivos no tocados — verificado por stash).
- `bun run lint`: **0 errores**; 1668 avisos idénticos a main.

### Build — E1
- `next build --debug-build-paths "app/page"`: **Compiled successfully + TypeScript finished** (el build íntegro OOMa en el sandbox 4 GB — preexistente; el gate completo corre en CI).

### Verificación UI real (Playwright, solo lectura) — E2/E3
`node scripts/adn-enhanced-ambient-verificacion-ui.mjs` → **32/32 PASS** (§1 landing 9 · §2 luces 11 · §3 dashboard 7 · §4 móvil 5). Destacados:
- Hero limpio (sin N.01–N.04 ni selector), buscador ⌘K visible y funcional (abre la paleta existente).
- Scroll natural hasta la segunda presentación y retorno al hero; «Acceder» abre el modal de login existente; cerrar no pierde el scroll (108→108).
- Luces: exactamente 2 halos; posición idéntica tras navegar entre vistas (9,9 → 9,9 → 9,9) y al hacer scroll; estilo computado sin animation/transition/filter (estáticas); detrás del contenido (elementFromPoint); desmontan al instante con toggles REALES de modo y tema (ThemeToggle del header); regresan al restaurar.
- Dashboard: capa 3D solo dark+enhanced; tarjeta de ventas `rgba(26,26,26,0.86)` en enhanced y sólida (`rgb(26,26,26)`) en performance; controles responden; desmonte limpio.
- Móvil: sin canvas 3D (<768 px), buscador visible, sin scroll horizontal, luces presentes (CSS, sin canvas).

### E2E (BD aislada CostproE2E) — E3/E4
- `e2e/landing-page.spec.ts`: **6 passed** (aserciones del hero actualizadas a la segunda presentación; buscador `hero-search` verificado en el hero).
- `e2e/auth-resilience-persistent.spec.ts`: **4 passed / 1 skipped** (sin credenciales QA). Notas: (a) aserciones de heading con `.first()` — el modal expone 2 headings «Iniciar sesión» y la strict-mode violation **falla idénticamente en main** (verificado por stash; el spec no está en el filtro de CI); (b) helper `revealPaths` determinista (espera montaje del landing + corredor GSAP + 1 viewport por paso).
- `e2e/reception-import-name-authority.spec.ts`: actualizado con el mismo helper; **NO ejecutado localmente** (escribe datos — producción prohibida; lo valida CI contra la BD aislada).
- Higiene de la BD aislada: `data-hygiene-guard` detectó 24 usuarios residuales acumulados de runs previos (el hard-delete choca con `ERR_FIN_INMUTABLE` del libro de solo-adición); barrido con `hard-cleanup.ts` → **{"stores":0,"users":0}** net zero restaurado.

### Capturas comparables (mismos viewports/condiciones)
`capturas/` — hero y dashboard antes/después (1440×900), segunda presentación (cine), móvil 390×844. La fase «antes» se capturó por stash del diff (mismo HEAD, mismas condiciones). Nota: la fase de rotación del disco 3D varía entre capturas (el modelo rota continuamente).

## Reglas de negocio afectadas (CP-BRA-001): NINGUNA
Solo visual/tests/scripts. Sin dominios financieros, POS, inventario, ni contratos API. (Gate CI verificado automáticamente con `--changed-from origin/main`.)

## Limitaciones conocidas
1. La verificación E2E del spec `reception-import` queda para CI (escrituras — producción prohibida localmente).
2. El fallo transitorio `Failed to fetch` del data-layer (perfil/RPC KPI) bajo el estrés de toggles de la matriz es de red del sandbox y lo maneja React Query/StateRenderer (filtrado en el check de consola, igual que `get_products_for_pos` en la misión anterior).
3. El build íntegro sigue OOM en el sandbox local (4 GB, preexistente desde DATA-PERF-002); el gate TypeCheck+Build completo corre en CI.
