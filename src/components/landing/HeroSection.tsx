'use client';

/**
 * HeroSection — HERO EDITORIAL ADNegocio
 * ============================================================================
 * MISIÓN ADN-BRAND-HERO-REFINEMENT-002 (2026-11-18) — rediseño creativo del
 * hero sobre el PR #1651 (ADN-BRAND-REBUILD-001 sigue en la misma rama).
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
 * SIMPLIFICACIÓN DE LA PRIMERA PRESENTACIÓN (ADN-ENHANCED-AMBIENT-001 · PARTE 1):
 *   El primer pantallazo se concentra en: identidad (wordmark), NÚCLEO ADN 3D
 *   como protagonista y DOS acciones (Iniciar / Conocer). La pieza editorial
 *   N.01–N.04 («los cuatro malabares») vive en ProblemSection — escena 01 de
 *   la segunda presentación (FINAL-POLISH-004); el selector «¿Qué quieres
 *   hacer?» (3 caminos) vive en PathsAccessSection — escena 05, en el
 *   capítulo de acceso. Contenido, rutas y funcionalidades intactos.
 * ============================================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { motion, useReducedMotion, type MotionValue } from 'framer-motion';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { entrarACostpro } from '@/lib/auth-recovery';
import { BrandWordmark } from '@/components/landing/BrandWordmark';
// ADN-UX-3D-INTEGRATION-001: el NÚCLEO ADN como firma de fondo del hero —
// una sola experiencia de entrada (sin valla COMENZAR), recesión al scroll.
import AdnHeroScene from '@/components/landing/AdnHeroScene';

/* ── Firma de marca del hero — PRESENCIA CONTINUA ──
   MISIÓN ADN-LANDING-MOTION-REFINEMENT-003 (§2.1 — diagnóstico de la entrada
   duplicada): el nombre ADNegocio se presenta UNA SOLA VEZ por carga — la
   revelación vive en el splash de entrada (CostProLoader, línea → logo →
   fundido), y al disolverse el splash el hero ya contiene la firma EN REPOSO.
   Aquí NO hay segunda animación: ni rise, ni re-reveal por hidratación,
   remontaje o retorno de sección. La curva profesional de la entrada es la
   del splash; la vida cinematográfica del hero la aportan el NÚCLEO ADN
   (fade-in de AdnHeroScene) y las dos acciones (Iniciar/Conocer).
   Reduced-motion: la secuencia del splash ya se desactiva sola
   (CostProLoader) y esta firma es estática por construcción. */
function HeroBrandSignOff() {
  return (
    <div className="mt-[clamp(12px,2.2svh,32px)] flex items-center gap-5 [@media(max-height:950px)]:mt-[clamp(6px,1.2svh,18px)] [@media(max-height:760px)]:mt-1!">
      <span className="h-px w-9 sm:w-14 bg-[#22c55e]/55 shrink-0" aria-hidden="true" />
      <span className="block pb-[0.3em] -mb-[0.22em]">
        <BrandWordmark
          className="inline-block font-[family-name:var(--font-space-grotesk)] font-bold tracking-[-0.03em] leading-[1.04] text-[clamp(2.7rem,5vw,4.9rem)] [@media(max-height:920px)]:text-[clamp(2.5rem,4.6vw,4.5rem)] select-none"
        />
      </span>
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

  /* ADN-LANDING-LOCK-002 (§3.1) — PRIMERA PRESENTACIÓN MINIMALISTA.
     La primera vista contiene ÚNICAMENTE: el NÚCLEO ADN como protagonista
     visual, la firma de marca y DOS acciones («Iniciar» abre el login real
     existente; «Conocer» lleva a la segunda presentación). El mensaje
     «Menos malabares, más negocio» y la navegación viven A PARTIR de la
     segunda presentación (ProblemSection y LandingHeader con aparición por
     scroll) — misión §3.1/§5. */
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
             fondo vacío. Estático, solo gradiente. ── */}
        <div className="absolute inset-x-0 bottom-0 h-[38vh] pointer-events-none overflow-hidden" aria-hidden="true">
          <div
            className="absolute bottom-[-30%] left-1/2 -translate-x-1/2 w-[110vw] h-[46vh] rounded-full"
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

        {/* ── Layer 2.4: viñeta cinematográfica — foco en el protagonista,
             bordes que respiran hacia el negro (sin sombras que oculten
             detalles del modelo: el centro queda intacto). ── */}
        <div
          className="absolute inset-0 pointer-events-none"
          aria-hidden="true"
          style={{
            background: 'radial-gradient(ellipse 92% 86% at 50% 46%, transparent 58%, rgba(5,7,10,0.55) 88%, rgba(5,7,10,0.82) 100%)',
          }}
        />

        {/* ── Layer 2.5: NÚCLEO ADN — PROTAGONISTA de la primera presentación.
             Composición centrada y protagonista (ver AdnHeroScene). Sin WebGL
             o <768px: la alternativa ligera es el orbe estático de abajo —
             la composición minimalista NO se rompe y la navegación no se
             bloquea mientras carga (misión §6). */}
        <AdnHeroScene exitProgress={exitProgress} />
        <div
          aria-hidden="true"
          data-testid="hero-3d-fallback"
          className="md:hidden absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 62% 46% at 50% 42%, rgba(34,197,94,0.14) 0%, rgba(34,197,94,0.05) 45%, transparent 72%)',
          }}
        />

        {/* ── Content layer: marca + DOS acciones. Sin textos comerciales. ── */}
        <div className="relative z-10 flex flex-col min-h-[100svh]">
          <div ref={heroRef} className="flex-1 flex flex-col items-center justify-center px-6 sm:px-10">
            {/* Firma de marca (wordmark ADNegocio) — identidad, no contenido comercial */}
            <div className="flex justify-center [&>div]:mt-0">
              <HeroBrandSignOff />
            </div>

            {/* Dos acciones — Iniciar (login real) · Conocer (2ª presentación).
                MISIÓN §3.3: jerarquía clara, sin aspecto de plantilla —
                Iniciar: pastilla esmeralda con flecha; Conocer: acción
                secundaria con indicador de descenso. */}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 1.32, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="mt-[clamp(26px,4.5svh,44px)] flex flex-col sm:flex-row sm:items-center gap-4"
            >
              <button
                type="button"
                data-testid="hero-iniciar"
                onClick={() => {
                  void entrarACostpro({
                    openLogin: () => {
                      if (setLoginDefaultTab) setLoginDefaultTab('login');
                      setShowLoginModal(true);
                    },
                    setLoginDefaultTab,
                  });
                }}
                className="group inline-flex items-center justify-center gap-2.5 min-h-[54px] px-10 rounded-full bg-[#22c55e] text-[#05070A] text-sm font-bold tracking-tight transition-all hover:bg-[#4ade80] hover:-translate-y-0.5 motion-reduce:transform-none active:translate-y-0 active:bg-[#16a34a] shadow-[0_10px_36px_rgba(34,197,94,0.25)] hover:shadow-[0_14px_44px_rgba(34,197,94,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070A]"
              >
                Iniciar
                <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="hero-conocer"
                onClick={onConocer}
                className="group inline-flex items-center justify-center gap-2.5 min-h-[54px] px-10 rounded-full border border-white/[0.14] text-white/85 text-sm font-semibold tracking-tight transition-all hover:bg-white/[0.05] hover:border-white/25 hover:text-white motion-reduce:transform-none active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070A]"
              >
                Conocer
                <motion.span
                  aria-hidden="true"
                  animate={reduceMotion ? undefined : { y: [0, 4, 0] }}
                  transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                  className="inline-flex motion-reduce:hidden"
                >
                  <ArrowDown className="w-4 h-4 text-[#22c55e] transition-colors group-hover:text-[#4ade80]" />
                </motion.span>
              </button>
            </motion.div>
          </div>
        </div>

        {/* ── Indicador de scroll — la invitación al recorrido (misión §6/§8:
             la navegación debe invitar a seguir descubriendo). Un solo
             elemento, discreto, que comparte destino con «Conocer». ── */}
        {onConocer && (
          <motion.button
            type="button"
            onClick={onConocer}
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 2.1, duration: 0.9 }}
            className="absolute bottom-[clamp(14px,3svh,34px)] left-1/2 -translate-x-1/2 z-10 group flex flex-col items-center gap-1.5 rounded-md px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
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
