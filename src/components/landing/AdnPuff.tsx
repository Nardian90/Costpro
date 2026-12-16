'use client';

/**
 * AdnPuff — EL MOMENTO DEL IMPACTO (COIN-TRANSITION-001 → PORTAL-EXPERIENCE-003)
 * ============================================================================
 * El PUSH/PUFF del cruce: cuando la cámara alcanza el medallón, una expansión
 * BREVE de energía cubre la sustitución de la escena. PORTAL-EXPERIENCE-003
 * lo convierte en TRAVESÍA DE PORTAL: destello verde-neón, núcleo que se
 * expande, barrido verde (la línea ADN), constelación de partículas de
 * direcciones fijas y líneas de velocidad — breve, elegante, memorable.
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

/* Constelación de partículas del portal — DIRECCIONES Y DISTANCIAS FIJAS
   (constantes del módulo, sin Math.random en render: hidratación estable y
   reversibilidad exacta al rebobinar el scroll). 14 puntos de energía. */
const BURST_ANGLES = [15, 40, 68, 95, 117, 142, 168, 195, 221, 248, 275, 301, 328, 352];
const BURST_RADII = [46, 60, 38, 72, 52, 66, 42, 58, 70, 44, 62, 50, 68, 40];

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

  /* ── THE PORTAL (ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003) — el cruce se
     convierte en TRAVESÍA DE PORTAL. Cuatro capas nuevas, todas f(progreso),
     solo transform/opacity/filter, reversibles al subir:
     · NÚCLEO que se expande — el corazón del medallón pasa al overlay y crece
       hasta fundirse con el destello (la pieza «se abre», no se corta).
     · BARRIDO VERDE — la línea ADN (vocabulario del splash y de ADN-006)
       atraviesa el centro en el pico: continuidad del lenguaje visual.
     · CONSTELACIÓN DE PARTÍCULAS — 14 puntos de energía con direcciones y
       distancias FIJAS (constantes deterministas, sin Math.random: hidratación
       estable); la constelación entera escala y se apaga como una sola capa.
     · LÍNEAS DE VELOCIDAD — trazos horizontales que se estiran en el pico:
       sensación de aceleración de la cámara (blur direccional barato). */
  const coreScale = useTransform(mv, cine ? [0.26, 0.46] : [0.42, 0.68], [0.3, 3.4]);
  const coreOpacity = useTransform(mv, cine ? [0.26, 0.34, 0.5] : [0.42, 0.52, 0.7], [0, 1, 0]);
  const sweepScaleX = useTransform(mv, cine ? [0.28, 0.42, 0.54] : [0.44, 0.58, 0.72], [0.05, 1, 1.7]);
  const sweepOpacity = useTransform(mv, cine ? [0.28, 0.36, 0.5] : [0.44, 0.54, 0.7], [0, 0.85, 0]);
  const burstScale = useTransform(mv, cine ? [0.27, 0.52] : [0.43, 0.74], [0.35, 2.9]);
  const burstOpacity = useTransform(mv, cine ? [0.27, 0.36, 0.52] : [0.43, 0.54, 0.74], [0, 0.7, 0]);
  const speedScaleX = useTransform(mv, cine ? [0.28, 0.46] : [0.44, 0.68], [0.3, 1.8]);
  const speedOpacity = useTransform(mv, cine ? [0.28, 0.36, 0.5] : [0.44, 0.54, 0.7], [0, 0.5, 0]);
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

      {/* NÚCLEO DEL PORTAL que se expande — el corazón del medallón pasa al
          overlay y crece hasta fundirse con el destello (PORTAL-003). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          data-testid="adn-puff-core"
          className="aspect-square w-[34vmin] rounded-full"
          style={{
            scale: coreScale,
            opacity: coreOpacity,
            background:
              'radial-gradient(circle, rgba(232,255,242,0.9) 0%, rgba(0,255,102,0.55) 30%, rgba(0,210,110,0.22) 55%, transparent 74%)',
            mixBlendMode: 'screen',
          }}
        />
      </div>

      {/* BARRIDO VERDE — la línea ADN atraviesa el centro en el pico
          (vocabulario del splash y de las transiciones ADN-006). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          data-testid="adn-puff-sweep"
          className="h-[2px] w-[92vw] origin-center"
          style={{
            scaleX: sweepScaleX,
            opacity: sweepOpacity,
            background:
              'linear-gradient(90deg, transparent 0%, rgba(0,255,102,0.75) 22%, #d6ffe8 50%, rgba(0,255,102,0.75) 78%, transparent 100%)',
            boxShadow: '0 0 18px rgba(0,255,102,0.55), 0 0 44px rgba(0,255,102,0.25)',
          }}
        />
      </div>

      {/* CONSTELACIÓN DE PARTÍCULAS — direcciones fijas; la capa entera escala
          y se apaga (una sola capa = un solo motor escribiendo transform). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          data-testid="adn-puff-burst"
          className="relative h-0 w-0"
          style={{ scale: burstScale, opacity: burstOpacity }}
        >
          {BURST_ANGLES.map((deg, i) => (
            <span
              key={deg}
              className="absolute left-0 top-0 h-[3px] w-[3px] rounded-full"
              style={{
                transform: `rotate(${deg}deg) translateX(${BURST_RADII[i] / 10}rem)`,
                background: 'rgba(190,255,220,0.95)',
                boxShadow: '0 0 10px rgba(0,255,102,0.85)',
              }}
              aria-hidden="true"
            />
          ))}
        </motion.div>
      </div>

      {/* LÍNEAS DE VELOCIDAD — la aceleración de la cámara comprime la escena
          (blur direccional barato: trazos horizontales que se estiran). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div className="relative h-0 w-0" style={{ scaleX: speedScaleX, opacity: speedOpacity }}>
          {[-9, 0, 9].map((dy) => (
            <div
              key={dy}
              className="absolute left-1/2 top-0 h-px w-[64vw] -translate-x-1/2"
              style={{
                transform: `translate(-50%, ${dy * 4}px)`,
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(140,255,190,0.5) 30%, rgba(224,255,238,0.75) 50%, rgba(140,255,190,0.5) 70%, transparent 100%)',
              }}
              aria-hidden="true"
            />
          ))}
        </motion.div>
      </div>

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
