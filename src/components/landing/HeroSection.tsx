'use client';

/**
 * HeroSection — HERO DE IDENTIDAD ADNegocio — LA MONEDA ADN
 * ============================================================================
 * MISIÓN ADNEGOCIO-LANDING-COIN-TRANSITION-001 (2026-12-16) — la moneda de
 * identidad erguida y el viaje de cámara; evolución del hero de
 * ADN-BRAND-HERO-REFINEMENT-002 (la pieza editorial «Del caos al orden» vive
 * en ProblemSection — escena 01 de la segunda presentación).
 *
 * CONCEPTO CREATIVO — «DEL CAOS AL ORDEN»
 *   MENOS MALABARES.  → «MALABARES.» en hueco (stroke): el caos se desvanece;
 *                        sus letras entran dispersas y SE ASENTAN en la línea.
 *   MÁS negocio.      → sans monumental sólida + «negocio.» en serif italic
 *                        verde: lo que permanece, la voz editorial de acento.
 *   La animación tipográfica ES la narrativa: las operaciones dejan de estar
 *   dispersas (letras dispersas → ordenadas; chips de caos → un solo sistema).
 *
 * DIRECCIÓN DE ARTE (referencias Awwwards verificadas — ver expediente
 * docs/audits/adnegocio-brand-hero-refinement-002/ART_DIRECTION.md):
 *   Grids/Obys (SOTD) → retícula estructural visible (.hero-grid-bg).
 *   Cyera · Greenlock → contraste sans black + serif de acento en B2B.
 *   Anduril · North   → dark tech monumental, tracking negativo, labels mono.
 *   Frontier/Planhat  → cinta editorial (marquee) con los módulos reales.
 *   Bridgement        → microinteracciones sobrias (hover, flechas, pausas).
 *
 * CORRECCIÓN DE IDENTIDAD (ADN-LANDING-FINAL-POLISH-003 §3):
 *   - El encabezado del landing usa el MISMO tratamiento que el menú lateral
 *     autenticado (src/components/views/terminal/Sidebar.tsx): wordmark
 *     tipográfico «ADNegocio» con «ADN» verde + «egocio» blanco, en una sola
 *     línea, sin repetición ni versiones tipográficas contradictorias.
 *   - El hero YA NO repite la marca junto al titular: ni isotipo «ADN» ni
 *     lockup duplicado.
 *   - El símbolo ADN queda reservado a favicon/PWA/rail (AdnMonograma).
 *
 * ACCESIBILIDAD Y RENDIMIENTO:
 *   - h1 con texto sr-only completo; la capa visual es aria-hidden.
 *   - prefers-reduced-motion: sin dispersión de letras, sin ticker en
 *     movimiento, sin flotación (useReducedMotion + media queries CSS).
 *   - Animaciones solo transform/opacity (GPU); partículas solo en
 *     mode-enhanced y pausadas fuera de pantalla (IntersectionObserver).
 *   - Offsets deterministas (arrays fijos): hidratación estable, sin Math.random.
 *
 * JERARQUÍA DE LA PRIMERA PRESENTACIÓN (misión COIN-TRANSITION-001 §3):
 *   1. La MONEDA ADN erguida como protagonista (AdnHeroScene → AdnCoin,
 *      DOM/CSS-3D en TODOS los viewports — sin WebGL ni chunk 3D).
 *   2. La identidad ADN grabada en la cara (BrandWordmark como slot).
 *   3. Kicker mono + DOS acciones (Iniciar / Conocer) BAJO la moneda, sin
 *      atravesarla visualmente; se retiran temprano con la aproximación.
 *   4. Fondo oscuro con profundidad espacial y detalles verdes.
 *
 * SECUENCIA DE SCROLL (misión §2 — «una sola película»):
 *   A. Aproximación: la cámara avanza, las capas responden con velocidades
 *      distintas (AdnHeroStage: arcos lentos, rocas que se ABREN, polvo).
 *   B. Profundidad: la moneda crece (dolly), el halo despierta, la viñeta
 *      cierra el túnel — penetrar en la escena, no ampliar una imagen.
 *   C. El cruce: PUSH/PUFF — luz ambiental + anillos contenidos (AdnPuff,
 *      CINEMATIC-LIGHTING-001: sin destello), acompaña la sustitución de
 *      escena con continuidad.
 *   D. La segunda presentación aparece como consecuencia natural del viaje;
 *      el scroll continúa con normalidad. Todo f(progreso real del scroll):
 *      reversible al subir, sin bloqueos, sin cortes.
 * ============================================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform, type MotionStyle, type MotionValue } from 'framer-motion';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { entrarACostpro } from '@/lib/auth-recovery';
import { BrandWordmark } from '@/components/landing/BrandWordmark';
// ADN-LANDING-CONSISTENCIA-005: sistema ÚNICO de CTA — mismo lenguaje que el
// header, FinalCTA y las escenas de cine (fin de las 6+ implementaciones sueltas).
import LandingCta from '@/components/landing/LandingCta';
// ADN-UX-3D-INTEGRATION-001 → COIN-TRANSITION-001: la MONEDA ADN erguida —
// una sola experiencia de entrada, aproximación cinematográfica al scroll.
// La marca EN LA CARA se compone aquí como slot (BrandWordmark canónico).
import AdnHeroScene from '@/components/landing/AdnHeroScene';
// CINEMATIC-EXPERIENCE-001 → COIN-TRANSITION-001: escena multicapa (arcos,
// polvo, obsidiana con paralaje diferencial) + atmósfera del fallback móvil.
import AdnHeroStage, { AdnHeroStageMobile } from '@/components/landing/AdnHeroStage';
// COIN-TRANSITION-001: el PUSH/PUFF del cruce (variante flujo — el overlay
// del modo cine vive a nivel de LandingPage, alimentado por heroExitMv).
import AdnPuff from '@/components/landing/AdnPuff';
// ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 (FASE 4): la cascada de entrada del
// hero se alinea al barrido del splash («una sola película») y la energía del
// barrido aterriza en el escenario (puente visual). Constantes compartidas
// con AdnSplash — sin literales duplicados.
import { ADN_SPLASH_DONE_EVENT, ADN_SPLASH_SESSION_KEY } from '@/components/landing/AdnSplash';

/* ── La marca vive EN LA MONEDA (COIN-TRANSITION-001 §3) ──
   El wordmark gigante flotante se retira: competía con el logotipo grabado en
   la cara de la moneda (misión: «Evitar que el texto, los botones o los
   efectos luminosos compitan con el logotipo»). La jerarquía de la primera
   pantalla queda: 1. moneda erguida · 2. identidad ADN en su cara · 3. kicker
   mono + CTAs equilibrados BAJO la moneda · 4. fondo oscuro con profundidad. */

/* ── FASE 4 · HeroSplashHandoff — el barrido deposita su energía («UNA SOLA
   PELÍCULA», ADNEGOCIO-LANDING-CINEMATIC-POLISH-003) ───────────────────
   Escucha ÚNICA de 'adn-splash-done' (evento existente de AdnSplash, emitido
   al abrirse el barrido de salida). En ese instante monta una capa dedicada
   con tres keyframes CSS de una sola pasada:
     · línea de horizonte que se enciende (+60 ms — la línea del splash pasa
       por el suelo primero: la revelación es de abajo hacia arriba),
     · bloom del suelo que crece y se calma (+60 ms → pico ~0.8 s),
     · halo transitorio de la MONEDA (+160 ms — la pieza «recibe» la energía;
       el halo se centra en la cara de AdnCoin, top 19%+23% ≈ 42%).
   Todos terminan en opacity 0 (forwards) y la capa se desmonta a los 2.6 s:
   coste residual cero y ningún estado permanente en la escena.

   Por qué un puente y no el sweepline de ADN-006: `.cinema-sweepline` es
   propiedad del timeline maestro de GSAP (contrato pager-contract) y solo
   actúa en las transiciones mask/sweep/typo del corredor — acoplar el splash
   a él rompería la exclusividad del motor y duplicaría un efecto existente.
   Este puente es un nodo decorativo propio: no escribe transforms de
   GSAP/framer, no añade motores, no duplica efectos, y SOLO existe si el
   splash sonó de verdad (una vez por sesión). Reduced-motion: el splash no
   se muestra → no hay evento → no hay puente (defensa CSS adicional). */
function HeroSplashHandoff() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let timer = 0;
    const onSplashDone = () => {
      setActive(true);
      timer = window.setTimeout(() => setActive(false), 2600);
    };
    window.addEventListener(ADN_SPLASH_DONE_EVENT, onSplashDone, { once: true });
    return () => {
      window.removeEventListener(ADN_SPLASH_DONE_EVENT, onSplashDone);
      window.clearTimeout(timer);
    };
  }, []);
  if (!active) return null;
  return (
    <div
      data-adn-handoff="1"
      aria-hidden="true"
      className="absolute inset-0 pointer-events-none overflow-hidden"
    >
      <span className="adn-cine-handoff-bloom" />
      <span className="adn-cine-handoff-halo" />
      <span className="adn-cine-handoff-line" />
    </div>
  );
}

export interface HeroSectionProps {
  heroInView: boolean;
  showMobileNav: boolean;
  leftPanelRef: React.RefObject<HTMLDivElement | null>;
  heroRef: React.RefObject<HTMLDivElement | null>;
  animatedStatsRef?: React.RefObject<HTMLDivElement | null>;
  setShowLoginModal: (v: boolean) => void;
  setShowMobileNav: (v: boolean) => void;
  setShowCommandPalette?: (v: boolean) => void;
  setLoginDefaultTab?: (tab: 'login' | 'register') => void;
  /* ADN-005 — progreso de salida del Acto 1 (0→1 durante el pasillo fijado).
     Solo presente en escritorio con movimiento permitido; la firma 3D se
     recede con este valor. La pieza editorial del problema y los caminos
     viven en sus propias escenas (ProblemSection escena 01 y
     PathsAccessSection escena 05 — FINAL-POLISH-004). */
  exitProgress?: MotionValue<number> | null;
  /* ADN-LANDING-LOCK-002 (§3.2/§3.3): «Conocer» — desplazamiento a la segunda
     presentación vía el mecanismo canónico del orquestador (gotoChapter por
     posición de escena en cine / scrollIntoView por id en flujo). */
  onConocer?: () => void;
}

export default function HeroSection({
  heroInView,
  showMobileNav,
  leftPanelRef,
  heroRef,
  setShowLoginModal,
  setLoginDefaultTab,
  exitProgress,
  onConocer,
}: HeroSectionProps) {
  const reduceMotion = useReducedMotion();

  /* ── FASE 4 · UNA SOLA PELÍCULA — la cascada de entrada se alinea al barrido ──
     Los beats originales (CTAs 1.32 s · scroll-cue 2.1 s) sucedían DETRÁS del
     splash en la primera visita: cuando el barrido los revelaba ya estaban
     asentados — dos películas montadas por corte, no una secuencia.

     Alineación (solo cuando el splash va a sonar en esta sesión):
     · CTAs entran a +0.55 s del evento 'adn-splash-done' (el evento abre el
       barrido de 0.62 s: la línea revela los CTAs y crecen justo cuando la
       energía aterriza en el suelo — puente visual de HeroSplashHandoff).
     · Scroll-cue a +1.15 s (el gesto de invitación llega con la calma).
     · Sin splash pendiente (recarga de sesión / skip completado / reduced-motion):
       beats originales intactos — el landing ya no repite la apertura.
     · Failsafe 8 s: si el evento nunca llega (p. ej. pestaña en segundo plano
       durante la espera), la cascada arranca con los beats originales.
     · La marca permanece EN LA CARA de la moneda y SIN animación propia
       (COIN-TRANSITION-001 §3 — MOTION-REFINEMENT-003 §2.1 intacto). */
  const [ctasBeat, setCtasBeat] = useState<{ hold: boolean; delay: number }>({ hold: false, delay: 1.32 });
  const [cueBeat, setCueBeat] = useState<{ hold: boolean; delay: number }>({ hold: false, delay: 2.1 });
  useEffect(() => {
    if (reduceMotion) return;
    let played = false;
    try {
      played = window.sessionStorage.getItem(ADN_SPLASH_SESSION_KEY) !== null;
    } catch {
      played = true; // modo privado: asumir sesión ya iniciada (beats originales)
    }
    if (played) return;
    // Splash pendiente: retener la cascada y soltarla con el barrido.
    setCtasBeat({ hold: true, delay: 1.32 });
    setCueBeat({ hold: true, delay: 2.1 });
    const onSplashDone = () => {
      setCtasBeat({ hold: false, delay: 0.55 });
      setCueBeat({ hold: false, delay: 1.15 });
    };
    const failsafe = window.setTimeout(() => {
      setCtasBeat({ hold: false, delay: 1.32 });
      setCueBeat({ hold: false, delay: 2.1 });
    }, 8000);
    window.addEventListener(ADN_SPLASH_DONE_EVENT, onSplashDone, { once: true });
    return () => {
      window.removeEventListener(ADN_SPLASH_DONE_EVENT, onSplashDone);
      window.clearTimeout(failsafe);
    };
  }, [reduceMotion]);

  /* ── COIN-TRANSITION-001 — progreso real del scroll ──
     En cine lo aporta exitProgress (puente del corredor del Acto 1); en flujo
     se mide sobre el propio hero. Alimenta la RETIRADA del contenido
     (kicker, CTAs y cue): se disuelven temprano para que la aproximación
     pertenezca por completo a la moneda (misión §3 — nada compite con el
     logotipo) y vuelven al rebobinar: f(progress) pura, sin estados. */
  const ownProgress = useScroll({ target: leftPanelRef, offset: ['start start', 'end start'] });
  const progress: MotionValue<number> = exitProgress ?? ownProgress.scrollYProgress;
  const cine = exitProgress != null;
  const contentOpacity = useTransform(progress, cine ? [0, 0.12] : [0, 0.2], [1, 0]);
  const contentY = useTransform(progress, cine ? [0, 0.2] : [0, 0.3], [0, -18]);
  const contentPointer = useTransform(progress, (v) =>
    v > (cine ? 0.13 : 0.21) ? 'none' : 'auto',
  );
  const contentStyle = reduceMotion
    ? undefined
    : ({ opacity: contentOpacity, y: contentY, pointerEvents: contentPointer } as MotionStyle);

  /* ADN-LANDING-LOCK-002 (§3.1) → COIN-TRANSITION-001 — PRIMERA PRESENTACIÓN.
     La primera vista contiene ÚNICAMENTE: la MONEDA ADN como protagonista
     visual con la marca en su cara, el kicker descriptivo y DOS acciones
     («Iniciar» abre el login real existente; «Conocer» lleva a la segunda
     presentación). El mensaje «Menos malabares, más negocio» y la navegación
     viven A PARTIR de la segunda presentación — misión §3.1/§5. */
  return (
    <div ref={leftPanelRef} className="relative w-full min-h-[100svh] bg-[#05070A]">
      <div className="relative w-full min-h-[100svh] overflow-hidden">

        {/* ── Layer 1: retícula estructural muy contenida (identidad oscura) ── */}
        <div className="hero-grid-bg absolute inset-0 pointer-events-none opacity-50" aria-hidden="true" />

        {/* ── Layer 2: un solo glow verde, sutil, sin competir con el 3D ── */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
          <div
            className="absolute top-[-22%] left-1/2 -translate-x-1/2 w-[80vw] h-[70vh] rounded-full"
            style={{
              background: 'radial-gradient(ellipse at center, rgba(34,197,94,0.08) 0%, rgba(34,197,94,0.03) 40%, transparent 68%)',
              filter: 'blur(72px)',
            }}
          />
        </div>

        {/* ── Layer 2.2: PROFUNDIDAD ATMOSFÉRICA (misión §3.1 — referencia de
             acabado): horizonte esmeralda en la base del escenario — el suelo
             del modelo se ancla a un resplandor lejano, no flota sobre un
             fondo vacío. 003 · FASE 5 (H4): el suelo RESPIRA con la escena
             (misma vida que el móvil — keyframe contenido, reduced-motion
             lo detiene). ── */}
        <div className="absolute inset-x-0 bottom-0 h-[38vh] pointer-events-none overflow-hidden" aria-hidden="true">
          <div
            className="adn-cine-glow-soft absolute bottom-[-30%] left-1/2 -translate-x-1/2 w-[110vw] h-[46vh] rounded-full"
            style={{
              background: 'radial-gradient(ellipse at center, rgba(34,197,94,0.10) 0%, rgba(34,197,94,0.035) 42%, transparent 70%)',
              filter: 'blur(80px)',
            }}
          />
          {/* Línea de horizonte — hairline esmeralda que ancla la plataforma */}
          <div
            className="absolute bottom-[26%] left-1/2 -translate-x-1/2 w-[72vw] h-px"
            style={{
              background: 'linear-gradient(to right, transparent 0%, rgba(34,197,94,0.22) 30%, rgba(34,197,94,0.30) 50%, rgba(34,197,94,0.22) 70%, transparent 100%)',
              filter: 'blur(0.5px)',
            }}
          />
        </div>

        {/* ── Layer 2.3: ESCENA MULTICAPA (ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001)
             — planos de profundidad alrededor del núcleo: arcos orbitales de
             fondo (quedan DETRÁS del canvas 3D por orden DOM, ambos a nivel
             auto) y, en un plano z-2 interno, polvo + obsidiana de primer
             plano. Parallax de cursor por capas y push-in por scroll/
             exitProgress. Todo decorativo y aria-hidden. ── */}
        <AdnHeroStage exitProgress={exitProgress} />

        {/* ── Layer 2.4: ATMÓSFERA DEL FALLBACK MÓVIL — DEBAJO de la moneda
             (reordenado COIN-TRANSITION-001: la luz ambiente queda DETRÁS de
             la pieza; antes pintaba por encima y velaba al protagonista).
             Mismo contenedor y testid (contrato de tests intacto). ── */}
        <div
          aria-hidden="true"
          data-testid="hero-3d-fallback"
          className="md:hidden absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 62% 46% at 50% 42%, rgba(34,197,94,0.14) 0%, rgba(34,197,94,0.05) 45%, transparent 72%)',
          }}
        >
          <AdnHeroStageMobile />
        </div>

        {/* ── Layer 2.5: LA MONEDA ADN — PROTAGONISTA de la primera presentación
             (ADNEGOCIO-LANDING-COIN-TRANSITION-001). Erguida, de frente al
             visitante, con la marca grabada en la cara (DOM/CSS-3D — existe
             en TODOS los viewports; sin WebGL ni chunk 3D; misión §5).
             Aproximación por exitProgress/scroll + disolución en el cruce. ── */}
        <AdnHeroScene exitProgress={exitProgress}>
          {/* LA MARCA EN LA CARA — lockup canónico; el halo neón lo aporta la
              moneda. Escala ligada a la pieza (svh → responsive). */}
          <BrandWordmark className="inline-block font-[family-name:var(--font-space-grotesk)] font-bold tracking-[-0.035em] leading-[1.02] text-[clamp(2rem,6.2svh,4.2rem)] select-none" />
        </AdnHeroScene>

        {/* ── Layer 2.55: PUENTE DE ENERGÍA SPLASH → ESCENA (003 · FASE 4).
             Depósito visual de la energía del barrido: la línea de horizonte
             se enciende, el suelo recibe un bloom y la MONEDA un halo — tres
             keyframes CSS de UNA pasada que terminan en opacity 0. Capa propia
             (no escribe transforms de GSAP/framer), montada SOLO durante la
             salida del splash (evento 'adn-splash-done', una vez por sesión).
             Se renderiza tras la moneda para leer por encima de la escena
             completa, y bajo el contenido (z-10). Reduced-motion: sin splash
             → sin evento → sin puente (defensa CSS adicional). ── */}
        <HeroSplashHandoff />

        {/* ── Layer 2.6: viñeta cinematográfica — AHORA sobre la moneda: el
             foco cierra sobre la pieza y los bordes respiran hacia el negro
             (túnel de la aproximación, misión §2.B). ── */}
        <div
          className="absolute inset-0 pointer-events-none"
          aria-hidden="true"
          style={{
            background: 'radial-gradient(ellipse 92% 86% at 50% 42%, transparent 56%, rgba(5,7,10,0.55) 88%, rgba(5,7,10,0.82) 100%)',
          }}
        />

        {/* ── Layer 2.7: PUSH/PUFF del cruce — variante FLUJO (solo flujo: en
             cine el overlay vive a nivel de LandingPage, fuera del panel y
             alimentado por heroExitMv — nunca dos puffs activos a la vez).
             Recibe el MISMO MotionValue del hero (fuente única de progreso).
             PORTAL-003: no se monta en reduced-motion (la composición estática
             ya cuenta el relato — contrato documentado de AdnPuff).
             CINEMATIC-LIGHTING-001: luminancia ambiental, sin fogonazo. ── */}
        {!cine && !reduceMotion && <AdnPuff variant="flow" progress={progress} />}

        {/* ── Content layer: KICKER + DOS acciones BAJO la moneda (misión §3:
             botones equilibrados que NO atraviesan la moneda). El bloque se
             RETIRA temprano con la aproximación (contentStyle: opacity/y/
             pointerEvents como f(progress)) — nada compite con el logotipo
             de la cara durante el viaje de cámara. Sin textos comerciales. ── */}
        <div className="relative z-10 flex flex-col min-h-[100svh]">
          <div
            ref={heroRef}
            className="flex w-full flex-1 flex-col items-center justify-end px-6 pb-[clamp(84px,13svh,150px)] sm:px-10 [@media(max-height:760px)]:pb-[clamp(64px,10svh,110px)]"
          >
            <motion.div style={contentStyle} className="flex flex-col items-center">
              {/* Kicker mono — el posicionamiento real del producto */}
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.32em] text-white/50 select-none sm:text-[11px]">
                Plataforma empresarial integral
              </p>

              {/* Dos acciones — Iniciar (login real) · Conocer (2ª presentación).
                  MISIÓN CONSISTENCIA-005 §1: mismo sistema LandingCta que el resto
                  del landing — proporciones sobrias (48px), jerarquía primaria/
                  secundaria clara, sin efectos pesados; la flecha del primario es
                  el único micro-movimiento (hover). */}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={reduceMotion ? { opacity: 1, y: 0 } : ctasBeat.hold ? { opacity: 0, y: 14 } : { opacity: 1, y: 0 }}
              transition={{ delay: ctasBeat.delay, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="mt-[clamp(26px,4.5svh,44px)] flex flex-col sm:flex-row sm:items-center gap-3.5"
            >
              <LandingCta
                variant="primary"
                size="lg"
                testId="hero-iniciar"
                ariaLabel="Iniciar en ADNegocio"
                onClick={() => {
                  void entrarACostpro({
                    openLogin: () => {
                      if (setLoginDefaultTab) setLoginDefaultTab('login');
                      setShowLoginModal(true);
                    },
                    setLoginDefaultTab,
                  });
                }}
              >
                Iniciar
                <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
              </LandingCta>
              <LandingCta
                variant="secondary"
                size="lg"
                testId="hero-conocer"
                ariaLabel="Bajar a la segunda presentación"
                onClick={onConocer}
              >
                Conocer
                {/* 003 · FASE 6: eco del primario — la flecha desciende 2 px en
                    hover (el primario desplaza la suya a la derecha). Mismo
                    lenguaje, dirección propia; motion-reduce lo detiene. */}
                <ArrowDown className="w-4 h-4 text-[#22c55e] transition-all duration-200 group-hover:text-[#4ade80] group-hover:translate-y-0.5 motion-reduce:transform-none" aria-hidden="true" />
              </LandingCta>
              </motion.div>
            </motion.div>{/* cierre del fade de contenido (contentStyle) */}
          </div>
        </div>

        {/* ── Indicador de scroll — la invitación al recorrido (misión §6/§8:
             la navegación debe invitar a seguir descubriendo). Un solo
             elemento, discreto, que comparte destino con «Conocer». Se
             retira con la aproximación (contentStyle). ── */}
        {onConocer && (
          <motion.div
            style={contentStyle}
            className="absolute inset-x-0 bottom-[clamp(14px,3svh,34px)] z-10 flex justify-center"
          >
            <motion.button
              type="button"
              onClick={onConocer}
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={reduceMotion ? { opacity: 1 } : cueBeat.hold ? { opacity: 0 } : { opacity: 1 }}
              transition={{ delay: cueBeat.delay, duration: 0.9 }}
              className="group flex flex-col items-center gap-1.5 rounded-md px-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              aria-label="Bajar a la segunda presentación"
              data-testid="hero-scroll-cue"
            >
            {/* Silueta de ratón con rueda — el gesto que sigue */}
            <span
              aria-hidden="true"
              className="flex h-[30px] w-[19px] items-start justify-center rounded-full border border-white/25 pt-[6px] transition-colors duration-300 group-hover:border-white/45"
            >
              <motion.span
                animate={reduceMotion ? undefined : { y: [0, 7, 0], opacity: [1, 0.35, 1] }}
                transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
                className="h-[7px] w-[2.5px] rounded-full bg-[#22c55e] motion-reduce:hidden"
              />
            </span>
            <motion.span
              animate={reduceMotion ? undefined : { y: [0, 4, 0] }}
              transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
              className="text-white/35 transition-colors duration-300 group-hover:text-white/60 motion-reduce:hidden"
              aria-hidden="true"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </motion.span>
            </motion.button>
          </motion.div>
        )}

        {/* ── Bottom gradient fade — transición a la segunda presentación ── */}
        <div
          className="absolute bottom-0 left-0 right-0 h-24 z-10 pointer-events-none"
          style={{
            background: 'linear-gradient(to bottom, transparent 0%, rgba(5,7,10,0.5) 55%, #05070A 100%)',
          }}
          aria-hidden="true"
        />
      </div>{/* end hero viewport */}

      {/* ADN-005: las secciones restantes ya no cuelgan del hero — cada una es
          su propio acto (ActStage en LandingPage). La escena del Acto 1 es
          EXACTAMENTE un viewport. */}
    </div>
  );
}
