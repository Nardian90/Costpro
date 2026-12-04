# DIAGNÓSTICO — ADN-LANDING-CONSISTENCIA-005

**Misión:** «Rediseño y corrección integral del landing page de ADNegocio» (2026-12-05)
**Repo:** Nardian90/Costpro · Rama: `feat/landing-consistencia-005-20261205` · Base: `main` @ `ed4147eeb`
**Producto:** ADNegocio · Landing público (escritorio cine 17 escenas / móvil flujo nativo)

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

## 5. Deuda y pendientes (para la siguiente sesión)

1. **Carreras tween/snap del corredor (gotoChapter)**: los tests 3.1/5/10/14/15@1024 del pager fallan de forma intermitente bajo el runner (y lo hacen también en `main` — no son regresiones de esta misión). Síntoma: `window.scrollY` queda en posiciones no-etiqueta (153/207/922/5763) tras `gotoChapter` con tracing activo. La interacción manual/sondas es correcta. Siguiente paso: investigar la interacción `overwrite:'auto'` ↔ snap `labelsDirectional` bajo carga de tracing (posible doble disparo vía el poll de `activeDotIndex`/`scrollY`), y considerar un lock de navegación. **Misión propia recomendada** — no se tocó el motor para no arriesgar la experiencia aprobada.
2. El test 10 de `landing-first-view` (navegación same-document encadenada) sigue intermitente en dev-server local — deuda ya documentada por FINAL-POLISH-004 (§6 de su expediente).
3. Verificación visual final del hero 3D con GPU real en navegador (las capturas headless usan WebGL deshabilitado, mismo patrón de la suite) — plataforma del podio intacta de FINAL-POLISH-004.
