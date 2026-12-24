'use client';

/**
 * AdnPuff — LA LUZ AMBIENTAL DEL CRUCE (COIN-TRANSITION-001 → PORTAL-EXPERIENCE-003
 * → CINEMATIC-LIGHTING-001)
 * ============================================================================
 * El cruce: cuando la cámara alcanza el medallón, una LUMINANCIA AMBIENTAL
 * DISCRETA acompaña la sustitución de la escena. CINEMATIC-LIGHTING-001
 * corrige el destello brusco de PORTAL-003 (núcleo casi blanco al 95% y
 * rampas de Δp≈0.08 que saturaban la pantalla: siete capas subían de 0 a su
 * pico en una banda estrecha, con mezcla screen — un fogonazo).
 *
 * Qué cambió (misión CINEMATIC-LIGHTING-001):
 *   · ELIMINADO el destello central (capa blanca con mix-blend screen).
 *   · ELIMINADOS los rayos de luz (lens flare) y las líneas de velocidad.
 *   · EL NÚCLEO es ahora luz ambiental esmeralda: pico 0.30 (antes 1.0),
 *     bandas de entrada/salida anchas y simétricas (Δp≈0.18→0.38) — el
 *     cambio de exposición es gradual, sin saltos perceptibles.
 *   · Se conservan, atenuados: la línea ADN (barrido, sin blanco puro), los
 *     anillos de expansión, la constelación de partículas y la viñeta.
 *   · La sustitución de escenas la cubre el dip-to-dark del propio corredor
 *     GSAP (solape garantizado por construcción) + esta luz tenue — sin
 *     cortes ni fogonazos que los enmascaren.
 *   · TODOS los colores de las capas derivan de los tokens del landing
 *     (--lp-accent, --lp-gradient-start/end, --lp-bg) vía color-mix con la
 *     transparencia como alpha independiente (revisión P1): si la paleta
 *     central cambia, el cruce la acompaña. El blanco de color-mix es medio
 *     neutro de luminosidad, no un color corporativo duplicado.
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
     CINEMATIC-LIGHTING-001: todas las rampas son ANCHAS y SIMÉTRICAS
     (entrada lenta, salida lenta) y los picos están contenidos — el cambio
     de exposición es gradual, reversible y sin saltos perceptibles en
     ningún sentido del scroll.
     cine: la sustitución del escenario corre en 0→0.75 — la luz acompaña su
     cruce (pico ~0.42) y se retira antes del reposo de la nueva escena.
     flow: el hero sale por scroll nativo — el cruce visible es el BORDE
     inferior del hero cruzando el centro del viewport (~p 0.5): ancla la
     luz en esa línea y centra la banda ahí. */
  /* La viñeta se CIERRA suavemente antes del cruce (tensión discreta) y se
     libera con la luz — picos contenidos (0.42), sin túnel brusco. */
  const vignetteOpacity = useTransform(
    mv,
    cine ? [0.14, 0.3, 0.46, 0.62] : [0.3, 0.46, 0.58, 0.74],
    [0, 0.32, 0.42, 0],
  );

  /* ── LA LUZ AMBIENTAL DEL CRUCE (CINEMATIC-LIGHTING-001) ──
     Tres capas f(progreso), solo transform/opacity/filter, reversibles al
     subir, todas con rampas anchas y picos contenidos:
     · NÚCLEO/LUMINANCIA — el corazón del medallón pasa al overlay como un
       resplandor esmeralda (SIN blanco) que crece y se calma: la pieza «se
       abre», no explota. Pico 0.30 — presencia, no fogonazo.
     · BARRIDO VERDE — la línea ADN atraviesa el centro en el pico (marca,
       no láser): a media intensidad y sin núcleo blanco.
     · CONSTELACIÓN DE PARTÍCULAS — 14 puntos de energía con direcciones y
       distancias FIJAS (constantes deterministas, sin Math.random:
       hidratación estable); atenuada (0.26) — textura, no show.
     ELIMINADOS en esta misión: destello blanco (fogonazo), rayos de luz
     (lens flare) y líneas de velocidad (artificio mecánico). */
  const coreScale = useTransform(mv, cine ? [0.26, 0.5] : [0.42, 0.72], [0.3, 2.6]);
  const coreOpacity = useTransform(mv, cine ? [0.22, 0.42, 0.6] : [0.38, 0.56, 0.74], [0, 0.3, 0]);
  const sweepScaleX = useTransform(mv, cine ? [0.28, 0.42, 0.54] : [0.44, 0.58, 0.72], [0.05, 1, 1.7]);
  const sweepOpacity = useTransform(mv, cine ? [0.26, 0.4, 0.56] : [0.44, 0.58, 0.74], [0, 0.34, 0]);
  const burstScale = useTransform(mv, cine ? [0.27, 0.56] : [0.43, 0.78], [0.35, 2.4]);
  const burstOpacity = useTransform(mv, cine ? [0.25, 0.42, 0.58] : [0.43, 0.58, 0.76], [0, 0.26, 0]);
  /* Anillos de expansión — la onda discreta del portal (antes 0.9/0.55 con
     escala 4.4/3.8: lectura de shockwave; ahora 0.42/0.24 y 3.2/2.6). */
  const ringScale = useTransform(mv, cine ? [0.26, 0.58] : [0.42, 0.8], [0.35, 3.2]);
  const ringOpacity = useTransform(mv, cine ? [0.26, 0.4, 0.58] : [0.42, 0.52, 0.8], [0, 0.42, 0]);
  const ring2Scale = useTransform(mv, cine ? [0.32, 0.66] : [0.48, 0.88], [0.3, 2.6]);
  const ring2Opacity = useTransform(mv, cine ? [0.32, 0.46, 0.66] : [0.48, 0.62, 0.88], [0, 0.24, 0]);
  /* Centro del efecto: cine — el corazón de la moneda en pantalla; flujo — el
     borde inferior del hero (la línea que el visitante atraviesa). */
  const centerY = cine ? '43%' : '100%';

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
      {/* Viñeta de tensión — el túnel se cierra antes del cruce (color
          derivado de --lp-bg con un soplo de acento y alpha independiente). */}
      <motion.div
        className="absolute inset-0"
        style={{
          opacity: vignetteOpacity,
          background:
            'radial-gradient(ellipse 62% 56% at 50% 44%, transparent 40%, color-mix(in srgb, color-mix(in srgb, var(--lp-bg) 96%, var(--lp-accent)) 94%, transparent) 100%)',
        }}
      />

      {/* NÚCLEO DEL PORTAL — luz ambiental esmeralda que crece y se calma
          (CINEMATIC-LIGHTING-001: sin blanco, pico 0.30 — el medallón «se
          abre», no explota). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          data-testid="adn-puff-core"
          className="aspect-square w-[34vmin] rounded-full"
          style={{
            scale: coreScale,
            opacity: coreOpacity,
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--lp-accent) 34%, transparent) 0%, color-mix(in srgb, var(--lp-accent) 17%, transparent) 32%, color-mix(in srgb, var(--lp-gradient-start) 8%, transparent) 56%, transparent 76%)',
            mixBlendMode: 'screen',
          }}
        />
      </div>

      {/* BARRIDO VERDE — la línea ADN atraviesa el centro en el pico (la
          firma de marca, no un láser: media intensidad, sin blanco puro). */}
      <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: centerY }}>
        <motion.div
          data-testid="adn-puff-sweep"
          className="h-[2px] w-[92vw] origin-center"
          style={{
            scaleX: sweepScaleX,
            opacity: sweepOpacity,
            background:
              'linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--lp-accent) 50%, transparent) 22%, color-mix(in srgb, color-mix(in srgb, var(--lp-gradient-end) 62%, white) 78%, transparent) 50%, color-mix(in srgb, var(--lp-accent) 50%, transparent) 78%, transparent 100%)',
            boxShadow:
              '0 0 12px color-mix(in srgb, var(--lp-accent) 32%, transparent), 0 0 30px color-mix(in srgb, var(--lp-accent) 14%, transparent)',
          }}
        />
      </div>

      {/* CONSTELACIÓN DE PARTÍCULAS — direcciones fijas; la capa entera escala
          y se apaga (una sola capa = un solo motor escribiendo transform).
          Atenuada: textura del portal, no un show de partículas. */}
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
                background:
                  'color-mix(in srgb, color-mix(in srgb, var(--lp-gradient-end) 45%, white) 90%, transparent)',
                boxShadow: '0 0 8px color-mix(in srgb, var(--lp-accent) 50%, transparent)',
              }}
              aria-hidden="true"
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
            border: '1.5px solid color-mix(in srgb, var(--lp-accent) 62%, transparent)',
            boxShadow:
              '0 0 22px color-mix(in srgb, var(--lp-accent) 30%, transparent), inset 0 0 18px color-mix(in srgb, var(--lp-accent) 16%, transparent)',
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
            border: '5px solid color-mix(in srgb, var(--lp-accent) 34%, transparent)',
            filter: 'blur(6px)',
          }}
        />
      </div>
    </div>
  );
}
