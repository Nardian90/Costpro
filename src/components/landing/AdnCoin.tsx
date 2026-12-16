'use client';

/**
 * AdnCoin — LA MONEDA DE IDENTIDAD (ADNEGOCIO-LANDING-COIN-TRANSITION-001)
 * ============================================================================
 * Concepto: la identidad de ADNegocio como OBJETO físico. Una moneda ERGUIDA,
 * monumental, metálica, con la marca grabada en su cara — sustituye a la firma
 * horizontal previa (plataforma + aros en el suelo) que leía como un disco
 * apoyado sobre una mesa.
 *
 * GEOMETRÍA (CSS 3D puro — sin WebGL, sin chunk, sin dependencias nuevas):
 *   · `perspective` fija en el contenedor; la moneda vive en un tilt estático
 *     (rotateY -16° · rotateX 6°) con preserve-3d → el CANTO (grosor real,
 *     pila de discos a translateZ negativos) es apreciable de inmediato.
 *   · Durante la aproximación el tilt SE RELAJA hacia 0°: la cara queda de
 *     frente al visitante justo en el momento del cruce (misión §1).
 *
 * CARA: aro metálico (conic-gradient con capturas especulares), bisel
 * interior, placa oscura con textura cepillada, arcos orbitales grabados,
 * hélice ADN sutil y la marca en el slot `children` (<BrandWordmark> que
 * aporta HeroSection) envuelta en un halo neón #00ff66 — la versión
 * energética del verde de marca, misma familia (landing-cinematic.css).
 *
 * MOVIMIENTO (solo transform/opacity/filter):
 *   · Idle: flotación lenta + barrido especular muy lento (sheen). Sin giros
 *     gratuitos — el metal respira, no gira.
 *   · Scroll (`progress` = exitProgress en cine / useScroll del hero en
 *     flujo): aproximación de cámara — la moneda crece con aceleración
 *     (dolly), el tilt se relaja, el halo se enciende y la pieza SE DISUELVE
 *     en la luz del cruce (el destello lo pone AdnPuff). La función es pura
 *     del progreso: reversible al subir, sin repetición espuria (misión §5).
 *   · variant 'flow' (móvil/tablet/reduced/fallback): misma secuencia
 *     estirada al recorrido completo del hero + contra-traslación para que
 *     la moneda permanezca centrada mientras el hero sale de pantalla.
 *   · reduced-motion: composición estática COMPLETA y visible (tilt incluido).
 * ============================================================================
 */

import React, { type ReactNode } from 'react';
import { motion, useMotionValue, useTransform, type MotionValue } from 'framer-motion';

export interface AdnCoinProps {
  /** Progreso real del scroll 0→1 (cine: exitProgress · flujo: useScroll). */
  progress?: MotionValue<number> | null;
  /** reduced-motion: composición estática, sin mapas de scroll. */
  reduceMotion?: boolean;
  /** cine: mapa comprimido al segmento del escenario · flow: recorrido completo. */
  variant?: 'cine' | 'flow';
  /** La marca en la cara (slot — HeroSection aporta <BrandWordmark>). */
  children?: ReactNode;
}

/* Grosor del canto: 7 discos × 6px = 42px de metal. */
const EDGE_LAYERS = 7;
const EDGE_STEP = 6;

/** Gradiente del canto por capa: el más profundo, más oscuro (oclusión). */
function edgeStyle(i: number): React.CSSProperties {
  const depth = i / EDGE_LAYERS; // 0 = más cercano a la cara
  const light = Math.round(24 - depth * 14);
  return {
    transform: `translateZ(${-(i + 1) * EDGE_STEP}px)`,
    background: `radial-gradient(circle at 38% 30%, rgb(${light + 12} ${light + 34} ${light + 22}) 0%, rgb(${Math.max(5, light - 4)} ${Math.max(10, light + 8)} ${Math.max(8, light + 12)}) 62%, #04070a 100%)`,
    boxShadow: 'inset 0 0 0 1px rgba(150, 235, 180, 0.09)',
  };
}

export default function AdnCoin({
  progress,
  reduceMotion = false,
  variant = 'cine',
  children,
}: AdnCoinProps) {
  const fallbackMv = useMotionValue(0);
  const mv: MotionValue<number> = progress ?? fallbackMv;

  /* ── Mapas de aproximación (función pura del progreso del scroll) ──
     cine: la transición hero→problema vive en 0→0.75 del segmento del
     escenario; el cruce (flash de AdnPuff) en 0.26→0.55. La moneda crece con
     arranque lento y aceleración de dolly, y se disuelve dentro del destello.
     flow: el hero sale por scroll nativo en 0→1 — secuencia completa. */
  const cine = variant === 'cine';
  const scale = useTransform(
    mv,
    cine ? [0, 0.16, 0.34, 0.46] : [0, 0.28, 0.5, 0.62],
    cine ? [1, 1.16, 2.7, 3.55] : [1, 1.2, 2.8, 3.7],
  );
  /* Contra-traslación: en flujo el hero sube — la moneda compensa para
     permanecer frente al visitante (cámara que sigue al objeto) hasta su
     disolución en la línea de cruce. */
  const y = useTransform(mv, cine ? [0, 0.42] : [0, 0.55], cine ? ['0%', '-5%'] : ['0%', '48%']);
  /* Relajación del tilt: la cara gira hacia el visitante al acercarse. */
  const relaxY = useTransform(mv, cine ? [0, 0.34] : [0, 0.5], [0, 19]);
  const relaxX = useTransform(mv, cine ? [0, 0.34] : [0, 0.5], [0, -7]);
  /* Disolución en la luz del cruce — la moneda muere EN el pico del destello
     (cine: flash ~1.0 en 0.45-0.5 del segmento · flujo: borde del hero
     cruzando el centro del viewport ~p 0.52). */
  const dissolve = useTransform(mv, cine ? [0.3, 0.46] : [0.45, 0.62], [1, 0]);
  /* El halo se enciende con la aproximación (la luz del metal despierta). */
  const haloScale = useTransform(mv, cine ? [0, 0.3] : [0, 0.5], [1, 1.45]);
  const haloOpacity = useTransform(mv, cine ? [0, 0.3] : [0, 0.5], [0.85, 1]);

  const animated = !!mv && !reduceMotion;

  return (
    <div
      data-testid="adn-coin"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* ── Posicionador: moneda centrada, ligeramente sobre el eje óptico ── */}
      <div className="absolute left-1/2 top-[42%] aspect-square h-[clamp(300px,52svh,560px)] -translate-x-1/2 -translate-y-1/2 [@media(max-width:767px)]:top-[38%] [@media(max-width:767px)]:h-[clamp(250px,44svh,340px)]">
        {/* Halo trasero — separa la moneda del fondo (luz propia del metal) */}
        <motion.div
          aria-hidden="true"
          className="adn-coin-halo absolute -inset-[18%] rounded-full"
          style={
            animated
              ? { scale: haloScale, opacity: haloOpacity }
              : undefined
          }
        />
        {/* Resplandor del suelo — la moneda flota en su escena (sin pedestal) */}
        <div
          aria-hidden="true"
          className="absolute -bottom-[14%] left-1/2 h-[16%] w-[132%] -translate-x-1/2 rounded-full"
          style={{
            background: 'radial-gradient(ellipse at center, rgba(0,255,102,0.13) 0%, rgba(0,255,102,0.04) 48%, transparent 72%)',
            filter: 'blur(30px)',
          }}
        />

        <motion.div
          className="h-full w-full"
          style={animated ? { scale, y, opacity: dissolve } : undefined}
        >
          {/* Flotación idle (el metal respira — sin giros) */}
          <div className={reduceMotion ? 'h-full w-full' : 'adn-coin-float h-full w-full'}>
            {/* Perspectiva fija: el volumen existe sin WebGL */}
            <div className="h-full w-full [perspective:950px]">
              {/* Relajación de tilt por scroll (el gesto del motor de scroll) */}
              <motion.div
                className="h-full w-full [transform-style:preserve-3d]"
                style={animated ? { rotateY: relaxY, rotateX: relaxX } : undefined}
              >
                {/* Tilt estático: erguida con leve giro apreciable de canto */}
                <div
                  className="relative h-full w-full [transform-style:preserve-3d]"
                  style={{ transform: 'rotateY(-19deg) rotateX(7deg)' }}
                >
                  {/* ── CANTO: pila de discos (grosor metálico real) ── */}
                  {Array.from({ length: EDGE_LAYERS }, (_, k) => (
                    <div key={k} className="absolute inset-0 rounded-full" style={edgeStyle(k)} aria-hidden="true" />
                  ))}

                  {/* ── CARA FRONTAL ── */}
                  <div
                    className="absolute inset-0 overflow-hidden rounded-full"
                    style={{
                      background: 'conic-gradient(from 208deg, #101815 0deg, #2a5c3e 32deg, #14231b 72deg, #3f9a63 112deg, #101815 152deg, #56c07f 192deg, #0f1713 232deg, #1f4630 272deg, #35825a 312deg, #101815 360deg)',
                      boxShadow:
                        'inset 0 2px 6px rgba(255,255,255,0.18), inset 0 -4px 10px rgba(0,0,0,0.72), 0 0 52px rgba(0,255,102,0.2), 0 30px 70px rgba(0,0,0,0.62)',
                    }}
                  >
                    {/* Bisel interior (el escalón del aro) */}
                    <div
                      className="absolute inset-[4.5%] rounded-full"
                      style={{
                        background: 'conic-gradient(from 30deg, #14201a 0deg, #275540 55deg, #0e1712 128deg, #2a6b47 200deg, #111a14 268deg, #14201a 360deg)',
                        boxShadow: 'inset 0 1px 4px rgba(255,255,255,0.14), inset 0 -2px 6px rgba(0,0,0,0.6), 0 0 0 1px rgba(0,255,102,0.12)',
                      }}
                      aria-hidden="true"
                    />
                    {/* Placa de la cara: metal oscuro cepillado */}
                    <div
                      className="absolute inset-[8.5%] rounded-full"
                      style={{
                        background:
                          'radial-gradient(130% 110% at 30% 20%, #14231a 0%, #0c1510 36%, #060b08 68%, #030705 100%)',
                        boxShadow: 'inset 0 10px 30px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(0,255,102,0.12)',
                      }}
                      aria-hidden="true"
                    >
                      {/* Textura cepillada (líneas finas, estáticas) */}
                      <div
                        className="absolute inset-0 rounded-full"
                        style={{
                          background:
                            'repeating-linear-gradient(112deg, rgba(255,255,255,0.02) 0 2px, transparent 2px 6px)',
                        }}
                        aria-hidden="true"
                      />
                      {/* Captura especular superior-izquierda */}
                      <div
                        className="absolute inset-0 rounded-full"
                        style={{
                          background:
                            'radial-gradient(46% 34% at 30% 16%, rgba(150,255,190,0.13) 0%, transparent 70%)',
                        }}
                        aria-hidden="true"
                      />

                      {/* Arcos orbitales grabados + hélice ADN (identidad) */}
                      <svg
                        viewBox="0 0 400 400"
                        className="absolute inset-0 h-full w-full"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="adn-coin-arc" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stopColor="#00ff66" stopOpacity="0.05" />
                            <stop offset="50%" stopColor="#00ff66" stopOpacity="0.5" />
                            <stop offset="100%" stopColor="#00ff66" stopOpacity="0.06" />
                          </linearGradient>
                        </defs>
                        <g transform="rotate(-18 200 200)">
                          <ellipse cx="200" cy="200" rx="168" ry="56" fill="none" stroke="url(#adn-coin-arc)" strokeWidth="1.8" />
                          <circle cx="362" cy="164" r="2.6" fill="#00ff66" opacity="0.75" />
                        </g>
                        <g transform="rotate(24 200 200)">
                          <ellipse cx="200" cy="200" rx="146" ry="40" fill="none" stroke="#00ff66" strokeWidth="1" opacity="0.2" />
                          <circle cx="52" cy="246" r="2" fill="#8affc1" opacity="0.5" />
                        </g>
                        {/* Hélice ADN — el concepto que da nombre a la marca */}
                        <g opacity="0.2">
                          <path d="M200 74 C 244 122, 156 156, 200 204 C 244 252, 156 286, 200 334" fill="none" stroke="#00ff66" strokeWidth="1.4" />
                          <path d="M200 74 C 156 122, 244 156, 200 204 C 156 252, 244 286, 200 334" fill="none" stroke="#8affc1" strokeWidth="1" opacity="0.6" />
                          <g stroke="#00ff66" strokeWidth="1" opacity="0.5">
                            <line x1="216" y1="98" x2="184" y2="98" />
                            <line x1="188" y1="136" x2="212" y2="136" />
                            <line x1="212" y1="178" x2="188" y2="178" />
                            <line x1="188" y1="248" x2="212" y2="248" />
                            <line x1="214" y1="292" x2="186" y2="292" />
                          </g>
                        </g>
                      </svg>

                      {/* LA MARCA — slot de HeroSection (<BrandWordmark> canónico) */}
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div
                          className="adn-coin-brand translate-y-[6%]"
                          style={{
                            filter:
                              'drop-shadow(0 0 18px rgba(0,255,102,0.6)) drop-shadow(0 0 52px rgba(0,255,102,0.26))',
                          }}
                        >
                          {children}
                        </div>
                      </div>
                    </div>

                    {/* Crecientes de luz dirigidas — el metal responde a una luz
                        clave (arriba-izquierda) y a una contra verde (abajo-derecha) */}
                    <div
                      className="absolute inset-0 rounded-full"
                      style={{
                        background:
                          'conic-gradient(from 318deg, rgba(225,255,238,0.30) 0deg, rgba(170,255,210,0.10) 46deg, transparent 96deg, transparent 262deg, rgba(0,255,102,0.16) 300deg, transparent 346deg)',
                        WebkitMaskImage: 'radial-gradient(circle, transparent 60%, black 64%, black 70%, transparent 74%)',
                        maskImage: 'radial-gradient(circle, transparent 60%, black 64%, black 70%, transparent 74%)',
                      }}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Barrido especular — la luz recorre el metal (muy lento) */}
                  {!reduceMotion && <div className="adn-coin-sheen absolute inset-0 rounded-full" aria-hidden="true" />}
                </div>
              </motion.div>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
