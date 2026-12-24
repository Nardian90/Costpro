'use client';

/**
 * AdnHeroScene — LA MONEDA DE IDENTIDAD del hero (capa protagonista).
 * ============================================================================
 * ADNEGOCIO-LANDING-COIN-TRANSITION-001 — evolución de ADN-UX-3D-INTEGRATION-001.
 *
 * DECISIÓN DE DISEÑO (misión §1): la identidad central deja de ser la firma 3D
 * horizontal (plataforma metálica con aros — leía como un disco/plataforma
 * apoyada en el suelo) y pasa a ser UNA MONEDA ERGUIDA: pieza metálica
 * vertical, de frente al visitante, con la marca grabada en la cara (ADN en
 * verde + «egocio» en blanco vía <BrandWordmark>) — el objeto que CONTIENE y
 * representa la identidad de la plataforma.
 *
 * IMPLEMENTACIÓN: la moneda es composición DOM/CSS-3D (AdnCoin) — cero WebGL,
 * cero chunk de three.js para el landing (el loader compartido sigue
 * disponible para dashboard/screensaver), y la pieza existe igual en móvil:
 * misma identidad en todos los viewports, con tamaño/perspectiva/posición
 * adaptados por CSS (misión §5 Responsive). La MARCA llega como slot
 * `children` desde HeroSection (<BrandWordmark> canónico): el hero compone
 * su propia firma y el lockup sigue siendo el ÚNICO tratamiento de marca
 * (contrato ADN-BRAND-REBUILD-001 intacto).
 *
 * TRANSICIÓN POR SCROLL (misión §2 — sin bloqueos ni saltos):
 *   · Modo cine (escritorio, ActStage fijado): la aproximación la gobierna
 *     `exitProgress` (MotionValue 0→1 del corredor del Acto 1 que ya existe
 *     en la coreografía GSAP) — la moneda CRECE (dolly de cámara), gira su
 *     cara hacia el visitante y se disuelve en la luz ambiental del cruce
 *     (AdnPuff — CINEMATIC-LIGHTING-001: luminancia discreta, sin destello).
 *   · Modo flujo (móvil/tablet/reduced-motion/fallo): `useScroll` sobre el
 *     propio hero — la misma secuencia ligada al gesto nativo.
 *   · Ambos casos: SOLO transform/opacity (GPU), sin bloquear el scroll ni
 *     capturar rueda — el usuario puede salir del hero con un gesto normal.
 *
 * `prefers-reduced-motion`: sin aproximación (presencia estática; el scroll
 * natural la retira) — composición completa y visible, sin flash de cruce.
 * ============================================================================
 */

import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useScroll, type MotionValue } from 'framer-motion';
// ADNEGOCIO-LANDING-COIN-TRANSITION-001: la moneda erguida (DOM/CSS-3D).
import AdnCoin from '@/components/landing/AdnCoin';

interface AdnHeroSceneProps {
  /** Modo cine: progreso de salida del Acto 1 (0→1). Ausente en modo flujo. */
  exitProgress?: MotionValue<number> | null;
  /** La marca en la cara de la moneda (slot — HeroSection aporta BrandWordmark). */
  children?: ReactNode;
}

export default function AdnHeroScene({ exitProgress, children }: AdnHeroSceneProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [reduceMotion, setReduceMotion] = useState(false);

  // Gate de preferencia de movimiento (reactivo). Sin gate de viewport: la
  // moneda es DOM — existe en TODOS los viewports (misión §5 Responsive).
  // Entornos sin matchMedia (jsdom): composición estática por defecto.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduceMotion(mqReduce.matches);
    update();
    mqReduce.addEventListener('change', update);
    return () => mqReduce.removeEventListener('change', update);
  }, []);

  // Regla de hooks: useScroll SIEMPRE se llama; en modo cine su valor queda
  // sustituido por exitProgress (misma interfaz MotionValue<number>).
  const flowProgress = useScroll({
    target: wrapperRef,
    offset: ['start start', 'end start'],
  });
  const progress: MotionValue<number> = exitProgress ?? flowProgress.scrollYProgress;

  return (
    <div
      ref={wrapperRef}
      data-testid="adn-hero-scene"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      {/* MISIÓN ADN-ENTRADA-BLOQUEO-001 §1/§2 — entrada de identidad: UN fade-in
          único y discreto del wrapper (0→1, 0.9s). Reduced-motion: presencia
          estática inmediata (sin animación). */}
      <motion.div
        data-testid="adn-hero-scene-motion"
        className="absolute inset-0"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.05, duration: 0.9, ease: 'easeOut' }}
      >
        <AdnCoin
          progress={reduceMotion ? null : progress}
          reduceMotion={reduceMotion}
          variant={exitProgress ? 'cine' : 'flow'}
        >
          {/* LA MARCA EN LA CARA — slot de HeroSection (lockup canónico). */}
          {children}
        </AdnCoin>
      </motion.div>
    </div>
  );
}
