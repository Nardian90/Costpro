'use client';

/**
 * AdnCoin — LA MONEDA DE IDENTIDAD (ADNEGOCIO-LANDING-COIN-TRANSITION-001 →
 * ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003)
 * ============================================================================
 * Concepto: la identidad de ADNegocio como OBJETO físico. Una moneda ERGUIDA,
 * monumental — el MEDALLÓN del portal (metal negro y cromo, marca grabada en
 * la cara). PORTAL-EXPERIENCE-003 refina la pieza: metal negro y cromo con
 * reflejos esmeralda #00FF66 en bordes, relieves grabados (anillos
 * concéntricos + muescas de acuño), hélice ADN protagonista y el IRIS — el
 * anillo interior que despierta con la aproximación y se abre como un portal
 * en el cruce (f(progreso), reversible).
 *
 * Sustituye a la firma horizontal previa (plataforma + aros en el suelo) que
 * leía como un disco apoyado sobre una mesa.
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
 *     flujo): aproximación de cámara — dolly CONTINUO (aceleración
 *     monotónica, sin saltos de ritmo), el tilt se relaja, el halo se
 *     enciende y la pieza se disuelve GRADUALMENTE en la luz ambiental del
 *     cruce (la luminancia discreta la pone AdnPuff — CINEMATIC-LIGHTING-001:
 *     sin destello ni fogonazos). La función es pura del progreso:
 *     reversible al subir, sin repetición espuria (misión §5).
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

/** Gradiente del canto por capa: el más profundo, más oscuro (oclusión).
    PORTAL: canto de CROMO negro — grafito frío con reflejo esmeralda solo
    en el borde de luz (la identidad verde vive en los bordes, no en la masa). */
function edgeStyle(i: number): React.CSSProperties {
  const depth = i / EDGE_LAYERS; // 0 = más cercano a la cara
  const light = Math.round(22 - depth * 13);
  return {
    transform: `translateZ(${-(i + 1) * EDGE_STEP}px)`,
    background: `radial-gradient(circle at 38% 30%, rgb(${light + 16} ${light + 20} ${light + 19}) 0%, rgb(${Math.max(4, light - 3)} ${Math.max(7, light + 3)} ${Math.max(6, light + 3)}) 60%, #030604 100%)`,
    boxShadow: 'inset 0 0 0 1px rgba(120, 235, 170, 0.08)',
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
     escenario; el cruce (luz ambiental de AdnPuff) en 0.22→0.62. La moneda
     crece con dolly CONTINUO (CINEMATIC-LIGHTING-001: cinco paradas con
     aceleración monotónica — el ritmo nunca salta) y se disuelve de forma
     progresiva dentro de la luz ambiental.
     flow: el hero sale por scroll nativo en 0→1 — secuencia completa. */
  const cine = variant === 'cine';
  const scale = useTransform(
    mv,
    cine ? [0, 0.16, 0.28, 0.4, 0.52] : [0, 0.22, 0.4, 0.52, 0.64],
    cine ? [1, 1.08, 1.45, 2.45, 3.55] : [1, 1.06, 1.5, 2.6, 3.7],
  );
  /* Contra-traslación: en flujo el hero sube — la moneda compensa para
     permanecer frente al visitante (cámara que sigue al objeto) hasta su
     disolución en la línea de cruce. */
  const y = useTransform(mv, cine ? [0, 0.42] : [0, 0.55], cine ? ['0%', '-5%'] : ['0%', '48%']);
  /* Relajación del tilt: la cara gira hacia el visitante al acercarse. */
  const relaxY = useTransform(mv, cine ? [0, 0.34] : [0, 0.5], [0, 19]);
  const relaxX = useTransform(mv, cine ? [0, 0.34] : [0, 0.5], [0, -7]);
  /* Disolución en la luz ambiental del cruce — la pieza se retira de forma
     PROGRESIVA y en paralelo al dolly (cine: banda 0.26→0.52, sincronizada
     con el pico suave de la luminancia · flujo: borde del hero cruzando el
     centro del viewport ~p 0.52). Sin cambios bruscos de presencia. */
  const dissolve = useTransform(mv, cine ? [0.26, 0.52] : [0.42, 0.64], [1, 0]);
  /* El halo se enciende con la aproximación (la luz del metal despierta). */
  const haloScale = useTransform(mv, cine ? [0, 0.3] : [0, 0.5], [1, 1.45]);
  const haloOpacity = useTransform(mv, cine ? [0, 0.3] : [0, 0.5], [0.85, 1]);

  /* ── THE PORTAL (ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003) ──
     Tres capas nuevas, todas f(progreso) y solo transform/opacity/filter:
     · IRIS — el anillo interior del medallón DESPIERTA durante la
       aproximación (el «portal» se abre) y se EXPANDE hacia el visitante en
       la última fase, fundiéndose con la luz ambiental del cruce.
     · BLUR DIRECCIONAL — motion blur contenido durante la aceleración de la
       inmersión (0→2.4px→0 en la banda pre-cruce): la cámara «gana
       velocidad», no un zoom de imagen.
     · CHROME — la cara pasa a metal NEGRO y CROMO (el verde queda como
       reflejo esmeralda de los bordes, no como tinte del metal). */
  const irisOpacity = useTransform(
    mv,
    cine ? [0.1, 0.26, 0.38, 0.5] : [0.18, 0.4, 0.56, 0.66],
    [0.22, 0.62, 0.8, 0],
  );
  const irisScale = useTransform(
    mv,
    cine ? [0.1, 0.38, 0.48] : [0.18, 0.56, 0.66],
    [0.985, 1.08, 1.6],
  );
  const motionBlur = useTransform(
    mv,
    cine ? [0.24, 0.34, 0.46] : [0.4, 0.52, 0.64],
    ['blur(0px)', 'blur(2.4px)', 'blur(0px)'],
  );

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
          style={animated ? { scale, y, opacity: dissolve, filter: motionBlur } : undefined}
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

                  {/* ── CARA FRONTAL ── metal NEGRO y CROMO: grafito frío con
                       capturas especulares cromadas; el esmeralda vive en los
                       bordes y reflejos (misión §B2.1). ── */}
                  <div
                    className="absolute inset-0 overflow-hidden rounded-full"
                    style={{
                      background: 'conic-gradient(from 208deg, #0a0f0c 0deg, #2e3a33 32deg, #0d1310 72deg, #4a5c51 112deg, #0a0f0c 152deg, #63756a 192deg, #0a0e0b 232deg, #22302a 272deg, #3d4f45 312deg, #0a0f0c 360deg)',
                      boxShadow:
                        'inset 0 2px 6px rgba(255,255,255,0.16), inset 0 -4px 10px rgba(0,0,0,0.78), 0 0 52px rgba(0,255,102,0.16), 0 30px 70px rgba(0,0,0,0.66)',
                    }}
                  >
                    {/* Bisel interior (el escalón del aro) */}
                    <div
                      className="absolute inset-[4.5%] rounded-full"
                      style={{
                        background: 'conic-gradient(from 30deg, #0d1410 0deg, #2b3a31 55deg, #0a100c 128deg, #31453a 200deg, #0c110e 268deg, #0d1410 360deg)',
                        boxShadow: 'inset 0 1px 4px rgba(255,255,255,0.13), inset 0 -2px 6px rgba(0,0,0,0.65), 0 0 0 1px rgba(0,255,102,0.14)',
                      }}
                      aria-hidden="true"
                    />
                    {/* ── IRIS DEL PORTAL (PORTAL-EXPERIENCE-003) — el anillo
                         interior DESPIERTA con la aproximación y se EXPANDE
                         hacia el visitante al final: el medallón se abre como
                         un portal antes del cruce. f(progreso), reversible. ── */}
                    <motion.div
                      data-testid="adn-coin-iris"
                      className="absolute inset-[4.5%] rounded-full"
                      style={
                        animated
                          ? {
                              scale: irisScale,
                              opacity: irisOpacity,
                              background:
                                'radial-gradient(circle, transparent 52%, rgba(0,255,102,0.34) 62%, rgba(140,255,190,0.55) 68%, rgba(0,255,102,0.30) 74%, transparent 82%)',
                              filter: 'blur(1px)',
                              mixBlendMode: 'screen',
                            }
                          : undefined
                      }
                      aria-hidden="true"
                    />
                    {/* Placa de la cara: metal oscuro cepillado */}
                    <div
                      className="absolute inset-[8.5%] rounded-full"
                      style={{
                        background:
                          'radial-gradient(130% 110% at 30% 20%, #121a15 0%, #0a100c 36%, #050806 68%, #020503 100%)',
                        boxShadow: 'inset 0 10px 30px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(0,255,102,0.13)',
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
                      {/* Captura especular superior-izquierda (cromo) */}
                      <div
                        className="absolute inset-0 rounded-full"
                        style={{
                          background:
                            'radial-gradient(46% 34% at 30% 16%, rgba(210,232,220,0.14) 0%, transparent 70%)',
                        }}
                        aria-hidden="true"
                      />

                      {/* Relieves grabados — anillos concéntricos + muescas de
                          acuño (PORTAL: relieve sofisticado, estático). */}
                      <svg
                        viewBox="0 0 400 400"
                        className="absolute inset-0 h-full w-full"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="adn-coin-arc" x1="0" y1="0" x2="1" y2="1">
                            <stop offset="0%" stopColor="#00ff66" stopOpacity="0.06" />
                            <stop offset="50%" stopColor="#00ff66" stopOpacity="0.55" />
                            <stop offset="100%" stopColor="#00ff66" stopOpacity="0.07" />
                          </linearGradient>
                        </defs>
                        {/* Anillos concéntricos de relieve (sombra + luz) */}
                        <circle cx="200" cy="200" r="178" fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth="2.4" />
                        <circle cx="200" cy="200" r="177" fill="none" stroke="rgba(212,235,222,0.10)" strokeWidth="0.8" />
                        <circle cx="200" cy="200" r="163" fill="none" stroke="rgba(0,0,0,0.4)" strokeWidth="1.6" />
                        <circle cx="200" cy="200" r="162.2" fill="none" stroke="rgba(212,235,222,0.07)" strokeWidth="0.7" />
                        <circle cx="200" cy="200" r="96" fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth="1.4" />
                        <circle cx="200" cy="200" r="95.4" fill="none" stroke="rgba(0,255,102,0.10)" strokeWidth="0.7" />
                        {/* Muescas de acuño (12 marcas radiales contenidas) */}
                        <g opacity="0.5">
                          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => {
                            const rad = (deg * Math.PI) / 180;
                            const x1 = 200 + Math.cos(rad) * 168;
                            const y1 = 200 + Math.sin(rad) * 168;
                            const x2 = 200 + Math.cos(rad) * 174;
                            const y2 = 200 + Math.sin(rad) * 174;
                            return (
                              <line
                                key={deg}
                                x1={x1.toFixed(1)}
                                y1={y1.toFixed(1)}
                                x2={x2.toFixed(1)}
                                y2={y2.toFixed(1)}
                                stroke="rgba(220,240,230,0.14)"
                                strokeWidth="1.6"
                              />
                            );
                          })}
                        </g>

                        {/* Arcos orbitales grabados */}
                        <g transform="rotate(-18 200 200)">
                          <ellipse cx="200" cy="200" rx="168" ry="56" fill="none" stroke="url(#adn-coin-arc)" strokeWidth="1.8" />
                          <circle cx="362" cy="164" r="2.6" fill="#00ff66" opacity="0.8" />
                        </g>
                        <g transform="rotate(24 200 200)">
                          <ellipse cx="200" cy="200" rx="146" ry="40" fill="none" stroke="#00ff66" strokeWidth="1" opacity="0.24" />
                          <circle cx="52" cy="246" r="2" fill="#8affc1" opacity="0.55" />
                        </g>
                      </svg>

                      {/* Resplandor radial tras la marca — el núcleo ADN lee como
                          FUENTE de luz del medallón (protagonismo del ADN). */}
                      <div
                        className="absolute inset-0 rounded-full"
                        style={{
                          background:
                            'radial-gradient(38% 30% at 50% 47%, rgba(0,255,102,0.12) 0%, rgba(0,255,102,0.045) 52%, transparent 74%)',
                        }}
                        aria-hidden="true"
                      />

                      {/* Hélice ADN — el concepto que da nombre a la marca.
                          PORTAL: protagonista (doble hélice con brillo y
                          travesaños legibles; bajo la marca, sin competir). */}
                      <svg
                        viewBox="0 0 400 400"
                        className="absolute inset-0 h-full w-full"
                        aria-hidden="true"
                      >
                        <g opacity="0.4">
                          <path d="M200 74 C 244 122, 156 156, 200 204 C 244 252, 156 286, 200 334" fill="none" stroke="#00ff66" strokeWidth="1.6" />
                          <path d="M200 74 C 156 122, 244 156, 200 204 C 156 252, 244 286, 200 334" fill="none" stroke="#8affc1" strokeWidth="1.1" opacity="0.7" />
                          <g stroke="#00ff66" strokeWidth="1.1" opacity="0.65">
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
