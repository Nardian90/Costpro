# WORKLOG 05122026 — Landing · Consistencia visual integral (ADN-LANDING-CONSISTENCIA-005)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. Convención de nombres: `DDMMAAAA-<tema>.md` (este es el segundo del día
> — sufijo `-002`; el primero fue `05122026-landing-ci-pr1790.md`).

## Estado de la misión: IMPLEMENTADA · CI 8/8 VERDES EN `d9aee613c` · CIERRE TÉCNICO EJECUTADO (expediente §4-cierre)

> CIERRE (2026-12-05, segunda pasada): el estado «CI pendiente de verdes» de la
> primera pasada quedó superado — los 8 checks se certificaron verdes sobre
> `d9aee613c`, `main` fue INTEGRADO a la rama (merge `55fdd1252`, base actual
> `39b6930ea`) y el CTA de SceneFeatures fue unificado al sistema junto al
> resto de CTAs comerciales pendientes (detalle en el expediente §2-cierre y
> §4-cierre). El head de código del cierre es `e76e0fcf8`.

| Campo | Valor |
|---|---|
| Misión | «Rediseño y corrección integral del landing page de ADNegocio» — botones centrales (§1), menú superior en la primera pantalla (§2), auditoría integral (§3-4) |
| Base INICIAL | `main` @ `ed4147eeb` (post PR #1790 fusionado + PILOT-005 PR A) |
| Base ACTUAL (integrada al cierre) | `main` @ `39b6930ea` — 10 commits de PILOT-005 PR B (#1793, POS Products Read Gateway) + cierre #1794 incorporados vía merge `55fdd1252` SIN conflictos y SIN sobrescribir trabajo |
| Rama | `feat/landing-consistencia-005-20261205` |
| Expediente | `docs/audits/adn-landing-consistencia-005/DIAGNOSTICO.md` (causas raíz, archivos, validación, cierre) |
| Evidencia visual | `audit-evidence/landing-consistencia-005/{antes,despues,cierre}/` (escritorio 1366×768 y móvil 393×852) |
| PR | **#1795** — https://github.com/Nardian90/Costpro/pull/1795 (cuerpo con marcador CP-BRA-001 EXACTO, lección del PR #1790) |
| CI del head certificado | **8/8 success** en `d9aee613c` (TypeCheck+Lint+Unit+Build · E2E Aislado · Security Audit · TS Security · Unit&Integration · Vercel Preview · UI Supabase Gate · Allowlist) — certificación previa al cierre |
| CI del cierre | **8/8 success** en `e76e0fcf8` · en el head documental `d10f36c83` primera corrida 7/8 (E2E Aislado FAIL por flake POS ajeno al landing, 116/117) → re-run del job → **8/8 SUCCESS** · Preview READY para `d10f36c83` |

## Causas raíz (resumen — detalle en el DIAGNOSTICO.md)

1. **§1 botones**: 6+ implementaciones sueltas de CTA (hero 54px con glow pesado + flecha
   rebotando, header 38px, FinalCTA 48px, escenas 46-50px, botón teal `#004d40` fuera de
   paleta, radios full/xl mezclados). Composición central asimétrica (hairline izquierdo).
2. **§2 menú**: `showChrome = scrollY > 0.55·vh` gateaba el header (LOCK-002 §3.1) → oculto
   en la primera pantalla **por diseño**. El propietario lo revierte en esta misión.
3. **§3 ruido**: rótulo flotante «NN%» duplicando la info de progreso (barra + ActPager).

## Solución (archivos)

- **NUEVO `src/components/landing/LandingCta.tsx`** — sistema único: variantes primary/
  secondary, tamaños sm 38 / md 46 / lg 48, estados hover/active/focus-visible/disabled
  completos, sin translate ni glows pesados, `<button>`/`next/link`/`<a>` según href,
  aria-labelledby precede a aria-label, motion-reduce seguro.
- Aplicado en: `HeroSection` (lg + kicker «Plataforma empresarial integral» + wordmark
  centrado, hairline asimétrica retirada), `LandingHeader` (sm + **siempre visible** —
  prop `visible` eliminada), `LandingPage` (header fuera del gate `showChrome`; rótulo
  «NN%» retirado), `FinalCTASection` (md), `cinema/SceneContent` (teal→esmeralda del
  sistema; chip y cierre al sistema), `NovedadesCard` (md vía Link).
- **CIERRE (2ª pasada)**: aplicado también en `cinema/SceneContent` · SceneFeatures
  («Crear ficha gratis» → sm), `FeaturesSection` (flujo móvil → md),
  `ServicesStorySection` (pareja teal `#004d40` → md primary/secondary) e
  `InteractiveDemoModal` (pie del modal teal → pareja sm). Detalle y decisión sobre los
  controles NO comerciales en el expediente §2-cierre.
- **Testids, handlers, hrefs y destinos intactos** (`hero-iniciar/conocer`,
  `novedades-card-cta`, enterFichaDeCosto/entrarACostpro/onSignup/onOpenDemo/onConocer,
  `/gaceta`, `/fc/` con preventDefault).

## Tests y hallazgos (importante para la próxima sesión)

1. Unit: vitest landing 4 módulos **61/61** (nuevo `landing-consistencia-005.test.tsx` con
   16 aserciones del sistema CTA + header siempre visible). `landing-brand-enhanced`
   actualizado: el testid del hero va por prop `testId` (DOM mantiene data-testid).
   **CIERRE: 64/64** (+3 aserciones: SceneFeatures sm con `/fc/` + interceptación,
   InteractiveDemoModal pareja sm sin teal con handlers intactos).
2. TSC scoped (tsconfig.mision-landing-consistencia-005.json) **0 errores** · ESLint **0
   errors** en los 9 archivos tocados.
3. E2E `landing-first-view`: **11/11** con el NUEVO test 0 (menú en la primera pantalla y
   navegación desde ella sin scroll previo, sin duplicación).
4. **La suite `landing-pager.spec.ts` estaba MUERTA desde FINAL-POLISH-004**: el helper
   esperaba el heading «Menos malabares» (hoy en la escena 01 oculta del cine) → todos los
   tests de escritorio morían en el helper. No está en el smoke de CI → nadie lo vio.
   **Reparado** (espera por `hero-iniciar`). Al revivir afloraron latentes, TODOS
   verificados en `main` con el mismo parche (stash): test 7 buscaba la máscara del
   wordmark antiguo (`span.overflow-hidden` — hoy 0 en el DOM; reparado a la firma real),
   test 13 afirmaba 15 escenas (el registro tiene 17 desde 004; reparado a 17), y los
   tests 3.1/5/10/14/15@1024 son **carreras tween/snap de gotoChapter** que fallan IGUAL
   en main (aterrizajes erráticos bajo tracing; sondas manuales en 2 navegadores muestran
   el aterrizaje real correcto y estable). **No son regresiones de esta misión** — misión
   propia recomendada para el motor del corredor (no se tocó: experiencia aprobada).
5. E2E `landing-page`: 6/6. Corrida completa en background (30 tests): verde salvo la
   familia latente ya clasificada (4/5/10/3.1 intermitentes también en main).

## Verificaciones de la misión (§6)

- Menú superior presente desde la primera pantalla y funcional: E2E test 0 + capturas.
- Botones y acciones: E2E 3 (Iniciar→login real), 4/9 (Conocer→2ª presentación exacta),
  11 (teclado), 12 (móvil), 13 (reduced-motion), 14 (sin bloqueo por 3D) — todas verdes.
- Escritorio/tablet/móvil: E2E 15×{360,390,768,1440,1920} sin overflow horizontal.
- Capturas antes/después en el expediente (misma resolución y arnés: WebGL off).
- Sin errores de consola nuevos (sonda: solo warnings de next/image pre-existentes).

## Pendientes (no bloquean el PR)

- Carreras tween/snap del corredor (ver §Tests.4) — misión propia recomendada. En el
  cierre la familia se amplió a 8 tests (3.1/4/5/9/10/11/14/15@1024) y los 3 nuevos
  (4/9/11) se verificaron **fallando igual en `main` @ `39b6930ea`** (evidencia en
  `audit-evidence/landing-consistencia-005/cierre/`); re-run dirigido en la rama
  recuperó 1/3 → intermitentes, no regresiones.
- `landing-page` test 54 («simplified first presentation»): la aserción LOCK-002 sobre
  `body` sin «Menos malabares» convive con el texto de la escena oculta del cine en el
  DOM; falla IGUAL en `main` @ `39b6930ea` en este entorno (evidencia guardada) —
  sensible al timing de hidratación, deuda preexistente clasificada.
- Test 10 de `landing-first-view` intermitente en dev local (deuda de 004).
- Verificación GPU real del hero 3D (capturas headless sin WebGL por diseño del arnés).
- TypeCheck completo del repo: el sandbox local (3 GB RAM) no cabe el grafo completo
  (OOM de tsc con heap ≥2.6 GB) — verificado LOCALMENTE el TSC scoped de la misión
  (0 errores, incluye los 3 archivos nuevos del cierre) y DELEGADO al check CI
  «TypeCheck + Lint + Unit Tests + Build» (verde en `d9aee613c`; resultado del cierre
  registrado al final de la bitácora).
