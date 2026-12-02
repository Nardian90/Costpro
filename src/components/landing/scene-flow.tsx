'use client';

/**
 * scene-flow — MISIÓN ADN-LANDING-MOTION-REFINEMENT-003 (§4)
 * ============================================================================
 * Primitivas de SCROLLYTELLING para el MODO FLUJO (móvil / tablet /
 * reduced-motion / desborde / fallback): convierte los cinco capítulos de
 * ActStage en presentaciones visuales diferenciadas — identidad de fondo por
 * escena (crossfade ligado al progreso), capas con parallax controlado y
 * continuidad entre escenas (la línea ADN que en modo cine barre el
 * escenario, aquí dibuja los divisores).
 *
 * REGLAS (misión §7/§9):
 *   · Un solo motor: framer-motion (ya presente en el landing). Nada de
 *     GSAP aquí — el escenario cinematográfico es el ÚNICO dueño de GSAP.
 *   · Solo transform/opacity (GPU) — sin propiedades que disparan layout.
 *   · `prefers-reduced-motion`: los elementos son estáticos y VISIBLES —
 *     el contenido nunca se oculta ni se degrada (misión §8).
 *   · Scroll nativo intacto: nada captura la rueda ni fija el scroll.
 *   · Sin dependencias nuevas y sin estados globales: cada primitiva mide
 *     su propio bloque con useScroll (target ref) y se limpia sola.
 * ============================================================================
 */

import { useRef, type ReactNode } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';

/* ── Identidad visual por capítulo (§4.2 — cada escena reconocible) ──
   Variaciones SOBERBIAS de la paleta del sistema (verde de acción + blancos):
   la acentuación fuerte es del contenido; el fondo solo sugiere el capítulo.
   alpha ≤ 0.08 — atmósfera, nunca decoración ruidosa (misión §9). */
const SCENE_TINTS: Record<number, { core: string; edge: string; position: string }> = {
  // 2 · PLATAFORMA — teal profundo a la derecha (el ecosistema conectado)
  2: {
    core: 'radial-gradient(ellipse 55% 45% at 78% 30%, rgba(45,212,191,0.075) 0%, transparent 65%)',
    edge: 'radial-gradient(ellipse 40% 30% at 15% 80%, rgba(45,212,191,0.05) 0%, transparent 70%)',
    position: 'inset-0',
  },
  // 3 · FUNCIONALIDADES — esmeralda alineado a la izquierda (el universo de áreas)
  3: {
    core: 'radial-gradient(ellipse 50% 42% at 22% 35%, rgba(34,197,94,0.07) 0%, transparent 66%)',
    edge: 'radial-gradient(ellipse 42% 32% at 85% 85%, rgba(34,197,94,0.045) 0%, transparent 70%)',
    position: 'inset-0',
  },
  // 4 · PRECIOS — menta central y limpia (claridad de decisión)
  4: {
    core: 'radial-gradient(ellipse 60% 40% at 50% 22%, rgba(52,211,153,0.06) 0%, transparent 68%)',
    edge: 'radial-gradient(ellipse 38% 28% at 82% 78%, rgba(52,211,153,0.04) 0%, transparent 70%)',
    position: 'inset-0',
  },
  // 5 · AYUDA + CIERRE — azul-gris cálido y calmado (asistencia, cierre sereno)
  5: {
    core: 'radial-gradient(ellipse 55% 40% at 50% 80%, rgba(148,163,184,0.055) 0%, transparent 66%)',
    edge: 'radial-gradient(ellipse 36% 26% at 18% 20%, rgba(148,163,184,0.04) 0%, transparent 70%)',
    position: 'inset-0',
  },
};

/**
 * SceneBackdrop — atmósfera de la escena, crossfade ligado al progreso del
 * capítulo dentro del viewport (entra 0→0.25, viva en el centro, se retira
 * 0.8→1). Se renderiza como PRIMERA capa del acto (absolute inset-0 z-0) —
 * el contenido del acto vive en un wrapper z-10 (ver ActStage).
 */
export function SceneBackdrop({ act }: { act: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });
  const opacity = useTransform(scrollYProgress, [0, 0.25, 0.8, 1], [0, 1, 1, 0.15]);
  const tint = SCENE_TINTS[act];
  if (!tint || reduceMotion) return null;

  return (
    <div ref={ref} className="absolute inset-0 z-0 overflow-hidden pointer-events-none" aria-hidden="true">
      <motion.div className="absolute inset-0" style={{ opacity }}>
        <div className={`absolute ${tint.position}`} style={{ background: tint.core }} />
        <div className={`absolute ${tint.position}`} style={{ background: tint.edge }} />
      </motion.div>
    </div>
  );
}

/**
 * SceneParallax — capa que se desplaza a un ritmo propio del gesto (escrub):
 * `rate` en px de recorrido total (mitad hacia abajo al entrar, mitad hacia
 * arriba al salir). Solo transform — el layout no participa. Reduced-motion:
 * la capa es estática en su posición de reposo (progreso 0.5).
 */
export function SceneParallax({
  rate = 40,
  className = '',
  children,
}: {
  /** Desplazamiento total en px a lo largo del cruce del viewport (±rate/2). */
  rate?: number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });
  const y = useTransform(scrollYProgress, [0, 1], [rate / 2, -rate / 2]);

  if (reduceMotion) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }
  return (
    <motion.div ref={ref} style={{ y }} className={className}>
      {children}
    </motion.div>
  );
}
