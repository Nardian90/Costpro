'use client';

import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';

/**
 * SectionDivider — MISIÓN ADN-LANDING-MOTION-REFINEMENT-003 (§4.1/§4.3).
 * ============================================================================
 * El divisor entre capítulos del modo flujo recupera la FIRMA del sistema de
 * presentaciones: la línea ADN. En modo cine la línea barre el escenario en
 * las transiciones sweep/mask/typo (CinemaStage); en flujo, ESTA línea se
 * DIBUJA con el progreso real del cruce del divisor por el viewport
 * (scaleX 0→1 al entrar, con pulso de intensidad en el centro) — los
 * capítulos quedan conectados por una narrativa continua y no por
 * separadores estáticos.
 *
 * Rendimiento: solo transform/opacity (§9). `prefers-reduced-motion`: la
 * línea es estática — la separación visual no se pierde (misión §8).
 * ============================================================================
 */

interface SectionDividerProps {
  className?: string;
}

export default function SectionDivider({ className = '' }: SectionDividerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });

  // La línea se dibuja al entrar (0.15→0.55) y permanece; el nodo late en
  // intensidad en el centro del cruce. Todo opacity/transform.
  const lineScale = useTransform(scrollYProgress, [0.15, 0.55, 1], [0, 1, 1]);
  const lineGlow = useTransform(scrollYProgress, [0.15, 0.5, 0.95], [0.35, 1, 0.35]);
  const nodeScale = useTransform(scrollYProgress, [0.3, 0.55, 0.85], [0.6, 1, 0.6]);

  if (reduceMotion) {
    return (
      <div ref={ref} className={`relative flex items-center justify-center py-8 ${className}`}>
        <div className="absolute left-0 right-0 h-px bg-gradient-to-r from-transparent via-border to-transparent" />
        <div className="relative w-8 h-8 rounded-full border border-border bg-background flex items-center justify-center">
          <div className="w-2 h-2 rounded-full bg-[#22c55e]/40" />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={`relative flex items-center justify-center py-8 ${className}`}
      aria-hidden="true"
    >
      {/* Línea ADN que se dibuja con el cruce (el haz se intensifica al centro) */}
      <motion.div
        style={{ scaleX: lineScale, opacity: lineGlow }}
        className="absolute left-0 right-0 h-px origin-center bg-gradient-to-r from-transparent via-[#22c55e]/50 to-transparent"
      />
      {/* Nodo — el pulso del sistema entre capítulos */}
      <motion.div
        style={{ scale: nodeScale, opacity: lineGlow }}
        className="relative w-8 h-8 rounded-full border border-white/[0.08] bg-background flex items-center justify-center"
      >
        <div className="w-2 h-2 rounded-full bg-[#22c55e]/50" />
      </motion.div>
    </div>
  );
}
