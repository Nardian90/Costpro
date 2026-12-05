# DIAGNÓSTICO — ADN-LANDING-CONSISTENCIA-005

**Misión:** «Rediseño y corrección integral del landing page de ADNegocio» (2026-12-05)
**Repo:** Nardian90/Costpro · Rama: `feat/landing-consistencia-005-20261205` · Base INICIAL: `main` @ `ed4147eeb` · **Base ACTUAL integrada: `main` @ `39b6930ea`** (merge de cierre `55fdd1252`)
**Producto:** ADNegocio · Landing público (escritorio cine 17 escenas / móvil flujo nativo)
**CIERRE TÉCNICO (2ª pasada):** ver §2-cierre, §4-cierre y §6-certificación

---

## 1. Problemas de la misión → causa raíz (medida, no supuesta)

| # | Síntoma del propietario | Causa raíz en el código |
|---|---|---|
| P1 | «Los botones y ADNegocio centrales no me convencen» (captura adjunta) | 6+ implementaciones independientes del mismo CTA: hero 54px con glow pesado (`0_10px_36px` + translate en hover + flecha rebotando en loop), header 38px con otra sombra, FinalCTA 48px con `shadow-lg shadow-green-500/25`, escenas de cine 46-50px, un botón **teal `#004d40` fuera de paleta** con radio `rounded-xl`, radios mezclados full/xl. Composición central asimétrica (hairline a la izquierda del wordmark) sin contexto de producto. |
| P2 | «La primera pantalla no tiene el mismo menú superior que las demás» | `LandingPage` gateaba el header por `showChrome = scrollY > 0.55·vh` (herencia de LOCK-002 §3.1 «primera presentación minimalista»): en la primera pantalla el menú estaba **oculto por diseño** (`opacity-0 -translate-y-full pointer-events-none`). Decisión del propietario de esta misión la revierte. |
| P3 | «Elementos que generan ruido visual» | Rótulo flotante «NN%» (top-right, z-50) duplicando la info de progreso que ya dan la barra superior, el hilo del ActPager y su contador «01/05». Colisionaba visualmente con el header al volver siempre visible. |

## 2. Solución implementada (archivos y decisiones)

**NUEVO `src/components/landing/LandingCta.tsx`** — sistema ÚNICO de CTAs del landing:
- Variantes: `primary` (esmeralda sólido `#22c55e`, acción principal) / `secondary` (contorno `white/14`, secundaria).
- Tamaños: `sm` 38px (header/fichas) · `md` 46px (secciones y escenas) · `lg` 48px (hero, antes 54px).
- Estados completos: hover (tono + sombra), active (prensado), focus-visible (ring con offset), disabled (opacidad 40 + inerte + sin sombra).
- Sobriedad §1: **sin translate en hover, sin glows pesados** (una sombra contenida `0_2px_14px rgba(34,197,94,.20)`), flecha del primario como único micro-movimiento.
- Semántica correcta: `<button>` por defecto; `href` interno → `next/link` (client-side, igual que antes); href externo → `<a>` con target/rel. A11y: `aria-labelledby/describedby` preceden a `aria-label`.
- `motion-reduce` sin transform; área táctil ≥38px (hamburger y drawer mantienen sus 44px).

**Aplicado en (testids, handlers, hrefs y destinos INTACTOS):**
- `HeroSection.tsx`: Iniciar/Conocer → `LandingCta` lg (testids `hero-iniciar`/`hero-conocer`; entrarACostpro/onConocer intactos). Composición central: **kicker mono «Plataforma empresarial integral»** (mismo posicionamiento del `<title>`) + wordmark centrado; se retira la hairline asimétrica. Flecha de «Conocer» estática (fin del bounce infinito).
- `LandingHeader.tsx`: «Iniciar» → `LandingCta` sm. **Header SIEMPRE visible** (repara P2): se elimina la prop `visible` y el ocultamiento; identidad conservada (transparente sobre el hero → blur al scroll).
- `LandingPage.tsx`: `visible={showChrome}` eliminado (header fuera del gate; `showChrome` queda SOLO para el promo banner); **rótulo «NN%» retirado** (P3).
- `FinalCTASection.tsx`: par de CTA → `LandingCta` md (fuera los overrides ad-hoc del `Button` shadcn; WhatsApp ghost conserva `Button`).
- `cinema/SceneContent.tsx`: botón **teal `#004d40` → esmeralda del sistema** (P3 «uso inadecuado de colores») + `rounded-xl` → pastillas del sistema; chip «Crear ficha gratis» con sombra/ring unificados; par del cierre → `LandingCta` md.
- `NovedadesCard.tsx`: CTA `/gaceta` → `LandingCta` md vía `next/link` (navegación client-side y aria-labelledby/describedby intactos).

**E2E (`e2e/landing-first-view.spec.ts`):** nuevo test 0 — el menú superior está en la primera pantalla y **navega desde ella** sin scroll previo (y sin duplicación del menú).

## 2-cierre. Unificación COMPLETA del sistema CTA (segunda pasada, 2026-12-05)

La búsqueda global pedida en el cierre encontró 4 CTAs comerciales que la primera pasada
dejó con estilos independientes (dos de ellos **teal `#004d40` fuera de paleta**, la misma
causa raíz P1). Todos entran ahora al sistema; el expediente y el código quedan alineados:

| CTA | Antes | Ahora |
|---|---|---|
| `cinema/SceneContent` · `SceneFeatures` «Crear ficha gratis» | `<a>` con clases Tailwind propias (38px) | **`LandingCta` sm** — `href="/fc/"`, `preventDefault` + `enterFichaDeCosto`, `aria-label="Crear una ficha de costo gratis"`, `shrink-0` y proporción compacta 38px intactos |
| `FeaturesSection` (fila Ficha de Costo, flujo móvil/tablet) | `<a>` propio 44px | **`LandingCta` md** (46px del sistema) — misma interceptación y aria-label |
| `ServicesStorySection` (pareja de cierre de historia) | `<a>` **teal `#004d40`** + `<button>` contorno `rounded-xl` | **`LandingCta` md primary + secondary** — `open-demo` y `enterFichaDeCosto` intactos |
| `InteractiveDemoModal` (pie «¿Quieres probarlo con tus datos?») | `<button>` **teal `#004d40`** + `<button>` contorno | **`LandingCta` sm primary + secondary** — handlers `setShowDemoModal(false)` + flujos intactos |

**Decisiones — qué NO se convierte (controles que no son CTA comercial):**
- `PathsAccessSection` (tarjetas «camino» con wrappers `motion.a/motion.button` y animaciones `rise` — LandingCta no soporta props de motion; reestructurarlas arriesgaría la experiencia aprobada).
- `ProblemSection` «Siguiente · Todo conectado» (enlace mono de navegación de capítulo).
- `Modals.tsx` (controles internos de diálogos: atajos/contacto/novedades — otra superficie y tema).
- Hamburger/drawer, ActPager dots, feedback FAQ, CommandPalette, FloatingElements (controles de navegación/utilidad).
- `FinalCTASection` WhatsApp ghost (Button shadcn — decisión de la 1ª pasada).

Resultado de la auditoría: `rg '004d40|00695c' src/components/landing/` → **0 usos en código** (solo comentarios de la eliminación); los 4 `href="/fc/"` del landing viven dentro de `LandingCta`.

**Tests del cierre:** +3 aserciones en `landing-consistencia-005.test.tsx` (SceneFeatures sm con destino `/fc/` — el DOM muestra `/fc` por normalización de next/link; la navegación real la intercepta `enterFichaDeCosto` — e InteractiveDemoModal pareja sm sin teal con handlers intactos).

## 3. Tests: reparaciones de fallos LATENTES pre-existentes (verificados con stash sobre main)

La suite E2E del landing (`landing-pager.spec.ts`) estaba **muerta desde FINAL-POLISH-004**: el helper `openLanding` esperaba el heading «Menos malabares» tras el splash, que desde la reorganización narrativa vive en la escena 01 del cine (`visibility:hidden` en reposo) → TODOS los tests de escritorio fallaban en el helper. Al no estar estos specs en el smoke de CI (el filtro E2E Aislado no incluye landing), nadie lo había visto. Reparaciones intent-preserving:

1. **Helper `openLanding`** → espera por `hero-iniciar` (testid canónico, válido en cine y flujo). Con esto la suite volvió a correr por primera vez y afloraron más latentes, todos **verificados en main sin nuestros cambios** (stash + mismo parche de helper):
   - Test 7 (firma del hero): buscaba `span.overflow-hidden` (máscara del wordmark ANTIGUO, retirada en BRAND-REBUILD-001; hoy: 0 elementos en el DOM) → **reparado** al buscar la firma real (span «ADNegocio» ≥40px en viewport; la del header queda excluida por tamaño).
   - Test 13: afirmaba **15 escenas** cuando el registro tiene **17** desde FINAL-POLISH-004 (documentado en sceneRegistry) → **reparado** a 17.
   - Tests 3.1, 5, 10, 14, 15@1024: **carreras tween/snap del gotoChapter** (aterrizajes erráticos 153/207/922/5763 px bajo el runner) — fallan IGUAL en main parcheado (3.1: 2/2; 5: 1/1; 10: 1/1; 14: 1/1) → **NO son regresiones de esta misión**; dos sondas manuales independientes (chromium 1200 y headless-shell 159) muestran el aterrizaje REAL correcto y estable (scrollY=72 permanente en <2s). Deuda documentada (§5).
2. **Unit:** `landing-brand-enhanced.test.tsx` exigía el literal `data-testid="hero-iniciar"` en el fuente; con el sistema compartido el testid va por prop `testId` (el DOM lo mantiene) → aserción actualizada con comentario.

## 4. Resultados de validación (este entorno)

| Verificación | Resultado |
|---|---|
| TSC scoped misión (`tsconfig.mision-landing-consistencia-005.json`) | **0 errores** |
| ESLint (9 archivos tocados) | **0 errors** (6 warnings = baseline V2.12.25 del repo) |
| Vitest landing (4 módulos: consistencia-005 NUEVO + first-view + pager-contract + brand-enhanced) | **61 passed / 0 failed** |
| E2E `landing-first-view` (incl. test 0 nuevo) | **11 passed / 0 failed** |
| E2E `landing-page` (6) | **6 passed** |
| E2E `landing-pager` (24, tras reparaciones) | ver §3: pasan salvo la familia de carreras latentes 3.1/5/10/14/15@1024 (fallan igual en main) |
| Capturas antes/después | `audit-evidence/landing-consistencia-005/{antes,despues}/` (escritorio 1366×768 + móvil 393×852, hero/features/pricing/faq) |
| Secretos en el diff | **0 coincidencias** (github_pat_, sb_secret_, sbp_, sb_publishable_, eyJhbGciOi, contraseñas) |
| Dominios críticos CP-BRA-001 | **NINGUNO tocado** (landing público; sin finanzas/POS/inventario/migraciones/seguridad) |

## 4-cierre. Resultados de validación del CIERRE (este entorno)

| Verificación | Resultado |
|---|---|
| Integración de `main` @ `39b6930ea` | merge `55fdd1252` **sin conflictos** (los 10 commits de #1793/#1794 no tocan archivos del landing) — los cambios de la misión verificados sobre la nueva base |
| TSC scoped misión (ampliado con los 3 archivos nuevos del cierre) | **0 errores** |
| TSC completo del repo | **No ejecutable localmente** (sandbox 3 GB RAM: OOM de tsc con heap 2.2–2.6 GB) → delegado al check CI «TypeCheck + Lint + Unit Tests + Build», verde en `d9aee613c` y en el head de código del cierre (ver §6) |
| ESLint (6 archivos tocados en el cierre) | **0 errors** (3 warnings = baseline V2.12.25) |
| Vitest landing (4 módulos) | **64/64 passed** (61 previos + 3 del cierre) |
| E2E `landing-first-view` | **11/11 passed** |
| E2E `landing-page` | **16/17** — el fallo (test 54, LOCK-002 «Menos malabares» sobre `body`) **se reproduce idéntico en `main` @ `39b6930ea`** (evidencia `cierre/e2e-landing-page-test54-MAIN-39b6930ea.log`): el texto vive en la escena oculta del cine dentro del DOM; sensibilidad al timing de hidratación en dev local. **No es regresión** |
| E2E `landing-pager` | **16/24** — fallos: familia de carreras tween/snap 3.1/5/10/14/15@1024 (ya clasificada en main en la 1ª pasada) + 4/9/11, **verificados fallando igual en `main` @ `39b6930ea`** (evidencia `cierre/e2e-pager-4-9-11-MAIN-39b6930ea.log`); re-run dirigido en la rama recuperó 1/3 → intermitentes. **No son regresiones**; aserciones intactas |
| Comprobación visual escritorio 1366×768 | header en la 1ª pantalla, hero del sistema, escena 03 con CTA sm (156×38px) y escena final con pareja md, pie del modal de demo sin teal — capturas `cierre/cierre-escritorio-*.png` |
| Comprobación visual móvil 393×852 | overflow horizontal **0**, header visible, CTA md del sistema en `FeaturesSection` — capturas `cierre/cierre-movil-*.png` |
| Errores de consola | 0 reproducibles (1 recurso 404 transitorio del dev-server en 1ª carga fría, no reproducido en la sonda dirigida) |
| Secretos en el diff/evidencia | **0 coincidencias** (github_pat_, sb_secret_, sbp_, sb_publishable_, eyJhbGciOi, contraseñas) |
| Dominios críticos CP-BRA-001 | **NINGUNO tocado** en el cierre (solo landing público) |
| Entorno E2E | BD aislada CostproE2E (`lguovmvrozxgssupkwpf`, guard fail-closed PASS, net-zero del teardown) — producción sin tocar; `.env` PRINCIPAL restaurado al terminar |

## 5. Deuda y pendientes (para la siguiente sesión)

1. **Carreras tween/snap del corredor (gotoChapter)**: la familia intermitente del pager — 3.1/5/10/14/15@1024 en la 1ª pasada, ampliada a 4/9/11 en la corrida del cierre — falla bajo el runner **y también en `main` @ `39b6930ea`** (verificado con evidencia en `cierre/`). Síntoma: `window.scrollY` queda en posiciones no-etiqueta (153/207/922/5763) tras `gotoChapter` con tracing activo. La interacción manual/sondas es correcta. Siguiente paso: investigar la interacción `overwrite:'auto'` ↔ snap `labelsDirectional` bajo carga de tracing (posible doble disparo vía el poll de `activeDotIndex`/`scrollY`), y considerar un lock de navegación. **Misión propia recomendada** — no se tocó el motor para no arriesgar la experiencia aprobada.
2. **`landing-page` test 54 (LOCK-002 sobre `body`)**: la aserción `not.toContainText('Menos malabares')` convive con el heading de la escena oculta del cine («Menos malabares, más negocio.») presente en el DOM (escenarios con `visibility:hidden` en reposo). Falla igual en `main` @ `39b6930ea` en dev local (timing de hidratación); pasó 6/6 en la corrida de la 1ª pasada. Candidato a re-escribir la aserción al primer viewport visible (p. ej. `hero` scope) — **no se debilitó ninguna aserción en este cierre**.
3. El test 10 de `landing-first-view` (navegación same-document encadenada) sigue intermitente en dev-server local — deuda ya documentada por FINAL-POLISH-004 (§6 de su expediente).
4. Verificación visual final del hero 3D con GPU real en navegador (las capturas headless usan WebGL deshabilitado, mismo patrón de la suite) — plataforma del podio intacta de FINAL-POLISH-004.
5. Mutaciones del dominio Catálogo (CRUD en useProducts) → siguiente puerta de escritura (PILOT-005 deuda heredada, sin relación con el landing).

## 6. CERTIFICACIÓN del cierre (2026-12-05)

| Campo | Valor |
|---|---|
| Integración de main | `main` @ `39b6930ea` → merge `55fdd1252` en la rama (10 commits #1793/#1794, sin conflictos) |
| CTA pendiente | SceneFeatures + FeaturesSection + ServicesStorySection + InteractiveDemoModal → sistema `LandingCta` (commit de código `e76e0fcf8`) |
| Expediente y worklog | este archivo + `worklog/05122026-landing-consistencia-002.md` actualizados al estado real del código (commit documental posterior, sin cambios de código) |
| CI previa al cierre | **8/8 success** en `d9aee613c` |
| CI del head de código del cierre `e76e0fcf8` | **8/8 success** (primera corrida) |
| CI del head documental `d10f36c83` | 7/8 en la primera corrida: **`E2E Aislado (project)` FAIL por flake POS ajeno al landing** (`pos-checkout` — «el producto sembrado debe verse en el catálogo Express», 116/117, código idéntico al verde de `e76e0fcf8`; evidencia `cierre/ci-e2e-aislado-fail-pos-flake-d10f36c83.log`) → **re-run del job fallido → 8/8 SUCCESS** sobre el mismo SHA. Aserciones intactas, sin cambios de código entre ambas corridas |
| Review bot (Codex) | la review automática del head `d9aee613c` **no llegó a completarse por límites de uso del conector** (sin hallazgos de código); re-disparable por el propietario con `@codex review` |
| Preview | **Vercel Preview READY para el head `d10f36c83`** (deployment 12-05 13:37; verificado vía API de Vercel + check «Vercel Preview Comments» success) |
| Commit de asiento posterior | documental + evidencia del flake; su CI se registra en la bitácora del PR #1795 (mismo código) |
| Fusión | **NO fusionado** — el PR #1795 permanece ABIERTO a la espera de la decisión del propietario |
