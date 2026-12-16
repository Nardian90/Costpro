'use client';

/**
 * AdnPuff — EL MOMENTO DEL IMPACTO (ADNEGOCIO-LANDING-COIN-TRANSITION-001)
 * ============================================================================
 * El PUSH/PUFF del cruce: cuando la cámara alcanza la moneda, una expansión
 * BREVE de energía — destello verde-neón, anillos que se abren, rayos de luz
 * y una viñeta que se cierra antes del impacto — cubre la sustitución de la
 * escena. Breve, elegante, sorprendente (misión §2.C): ni explosión de
 * videojuego ni fade genérico.
 *
 * SINCRONIZACIÓN: función PURA del progreso real del scroll (MotionValue).
 *   · cine (escritorio, escenario GSAP): overlay FIJO a nivel de LandingPage,
 *     alimentado por heroExitMv (el MISMO puente que ya consume el hero) —
 *     vive FUERA del panel del hero para brillar a intensidad plena mientras
 *     la coreografía del escenario (sweep) sustituye las escenas. El
 *     timeline de GSAP NO se toca: este overlay es transform/opacity puro.
 *   · flow (móvil/tablet/reduced/fallback): overlay absoluto dentro del hero,
 *     con su propio useScroll — la sección siguiente llega por flujo nativo
 *     y el destello acompaña su entrada.
 *
 * REVERSIBILIDAD: todo el efecto es f(progress) — subir el scroll lo rebobina
 * exactamente (sin re-disparos ni estados pegajosos; misión §5).
 *
 * RENDIMIENTO: solo transform/opacity; elementos inertes (opacity 0) fuera
 * de la banda del cruce; pointer-events none SIEMPRE; aria-hidden.
 * reduced-motion: no se monta (la composición estática ya cuenta el relato).
 * ============================================================================
 */

import React, { useRef } from 'react';
import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';

export interface AdnPuffProps {
  /** Progreso 0→1 (cine: heroExitMv). En flow se auto-mide del hero. */
  progress?: MotionValue<number> | null;
  /** cine: overlay fijo · flow: overlay absoluto con useScroll propio. */
  variant?: 'cine' | 'flow';
}

export default function AdnPuff({ progress, variant = 'cine' }: AdnPuffProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const flow = useScroll({
    target: wrapperRef,
    offset: ['start start', 'end start'],
  });
  const mv: MotionValue<number> = progress ?? flow.scrollYProgress;
  const cine = variant === 'cine';

  /* ── Bandas del cruce (función pura del progreso) ──
     cine: la sustitución del escenario corre en 0→0.75 — el destello cubre
     su cruce (pico ~0.36) y se retira antes del reposo de la nueva escena.
     flow: el hero sale por scroll nativo — el cruce visible es el BORDE
     inferior del hero cruzando el centro del viewport (~p 0.5): ancla el
     destello en esa línea y centra la banda ahí. */
  const flashOpacity = useTransform(
    mv,
    cine ? [0.26, 0.35, 0.45, 0.55] : [0.42, 0.52, 0.62, 0.75],
    [0, 1, 0.72, 0],
  );
  const ringScale = useTransform(mv, cine ? [0.26, 0.56] : [0.42, 0.76], [0.35, 4.4]);
  const ringOpacity = useTransform(mv, cine ? [0.26, 0.35, 0.56] : [0.42, 0.52, 0.76], [0, 0.9, 0]);
  const ring2Scale = useTransform(mv, cine ? [0.32, 0.64] : [0.48, 0.84], [0.3, 3.8]);
  const ring2Opacity = useTransform(mv, cine ? [0.32, 0.44, 0.64] : [0.48, 0.6, 0.84], [0, 0.55, 0]);
  const streakScale = useTransform(mv, cine ? [0.28, 0.5] : [0.44, 0.68], [0.5, 2.4]);
  const streakOpacity = useTransform(mv, cine ? [0.28, 0.36, 0.5] : [0.44, 0.52, 0.68], [0, 0.45, 0]);
  /* La viñeta se CIERRA antes del impacto (tensión) y se libera con la luz. */
  const vignetteOpacity = useTransform(
    mv,
    cine ? [0.14, 0.28, 0.42, 0.58] : [0.3, 0.44, 0.56, 0.72],
    [0, 0.5, 0.65, 0],
  );
  /* Centro del efecto: cine — el corazón de la moneda en pantalla; flujo — el
     borde inferior del hero (la línea que el visitante atraviesa). */
  const centerY = cine ? '43%' : '100%';
  const flashAt = cine ? '50% 43%' : '50% 100%';

  return (
    <div
      ref={wrapperRef}
      data-testid="adn-puff"
      aria-hidden="true"
      className={
        cine
          ? 'pointer-events-none fixed inset-0 z-30 overflow-hidden'
          : 'pointer-events-none absolute inset-0 z-[3] overflow-hidden'
      }
    >
      {/* Viñeta de tensión — el túnel se cierra antes del cruce */}
      <motion.div
        className="absolute inset-0"
        style={{
          opacity: vignetteOpacity,
          background: 'radial-gradient(ellipse 62% 56% at 50% 44%, transparent 40%, rgba(3,6,4,0.94) 100%)',
        }}
      />

      {/* Destello central — la luz de la moneda al ser atravesada */}
      <motion.div
        className="absolute inset-0"
        style={{
          opacity: flashOpacity,
          background: `radial-gradient(circle at ${flashAt}, rgba(224,255,238,0.95) 0%, rgba(0,255,102,0.5) 20%, rgba(0,190,95,0.22) 42%, transparent 68%)`,
          mixBlendMode: 'screen',
        }}
      />

      {/* Rayos de luz — el paso de la cámara (6 haces radiales) */}
      <div className="absolute left-1/2" style={{ top: centerY }}>
        <motion.div
          className="relative h-0 w-0"
          style={{ scale: streakScale, opacity: streakOpacity }}
        >
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <div
              key={deg}
              className="absolute left-0 top-0 h-[38vmin] w-px origin-top"
              style={{
                transform: `rotate(${deg}deg)`,
                background: 'linear-gradient(to bottom, rgba(140,255,190,0.85), rgba(0,255,102,0.25) 55%, transparent 100%)',
              }}
            />
          ))}
        </motion.div>
      </div>

      {/* Anillo de energía — la onda de expansión (centrado en div exterior:
          framer escribe transform — jamás mezclar con el translate de utilidad) */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          className="aspect-square w-[46vmin] rounded-full"
          style={{
            scale: ringScale,
            opacity: ringOpacity,
            border: '2px solid rgba(0,255,102,0.85)',
            boxShadow: '0 0 34px rgba(0,255,102,0.55), inset 0 0 26px rgba(0,255,102,0.3)',
          }}
        />
      </div>
      {/* Onda secundaria — más blanda, más lenta (profundidad del pulso) */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          className="aspect-square w-[52vmin] rounded-full"
          style={{
            scale: ring2Scale,
            opacity: ring2Opacity,
            border: '6px solid rgba(0,255,102,0.5)',
            filter: 'blur(6px)',
          }}
        />
      </div>
    </div>
  );
}
