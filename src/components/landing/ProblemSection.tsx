'use client';

/**
 * ProblemSection — ESCENA 01 · «DE LA DISPERSIÓN AL CONTROL»
 * ============================================================================
 * MISIÓN LANDING-EXPERIENCE-FINAL-POLISH-004 (§4): la segunda presentación
 * deja de parecer otro hero. Esta escena abre el relato comercial con un
 * identificador editorial (`01 / DE LA DISPERSIÓN AL CONTROL`), el mensaje
 * «Menos malabares, más negocio» y UNA composición asimétrica que muestra la
 * transformación: a la izquierda las operaciones dispersas (los cuatro
 * malabares N.01–N.04, pieza editorial estática aprobada en
 * ADN-LANDING-FINAL-POLISH-003 §5), a la derecha la operación integrada
 * (las mismas cuatro operaciones como filas de UN solo sistema) y entre
 * ambas un hilo ADN que converge — el elemento que conecta los dos mundos.
 *
 * LOS TRES CAMINOS DE ENTRADA NO VIVEN AQUÍ (cambio conceptual de esta
 * misión): «¿Qué quieres hacer?» con sus tres tarjetas grandes hacía que esta
 * presentación pareciese una segunda portada. Los caminos (Ficha de Costo ·
 * Entrar a ADNegocio · Ver demostración) se presentan más adelante, como
 * escena 05 (PathsAccessSection), después de explicar qué hace ADNegocio.
 *
 * TRANSFORMACIÓN PERCIBIBLE (misión §4.2): en MODO FLUJO el hilo convergente
 * se dibuja con el scroll (pathLength scrub) y las rotaciones de los cuatro
 * fragmentos se asientan hacia 0° — el desorden pasa a ser sistema durante el
 * propio gesto. En MODO CINE la coreografía de entrada la aporta el
 * escenario (transición sweep) y la pieza entra ya asentada; el hilo se
 * muestra completo como promesa de la transformación.
 *
 * prefers-reduced-motion: todo estático y visible (sin scrub ni animación).
 * ============================================================================
 */

import React from 'react';
import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from 'framer-motion';
import { SceneParallax } from './scene-flow';

interface ProblemSectionProps {
  /** 'flow' = bloque nativo tras el hero · 'scene' = escena del capítulo 0 (cine). */
  variant?: 'flow' | 'scene';
  /** Puerta de salida de la escena (cine): continúa el recorrido. */
  onContinue?: () => void;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LOS CUATRO MALABARES — pieza editorial (decorativa, aria-hidden; la lectura
   accesible vive en el sr-only del bloque padre). Misma identidad aprobada:
   N.01 cuaderno · N.02 hoja de control · N.03 estimación · N.04 chats.
   Las rotaciones ahora las gobierna `rotateStyle` (scrub de flujo → se
   asientan; cine/reduced → valor fijo).
   ======================================================================== */
const SHEET_CELLS: ReadonlyArray<'tick' | 'cross' | 'blank'> = [
  'tick', 'blank', 'blank', 'cross',
  'blank', 'tick', 'blank', 'blank',
  'cross', 'blank', 'blank', 'tick',
  'blank', 'cross', 'blank', 'blank',
];

function SceneLabel({ n, context, className = '' }: { n: string; context: string; className?: string }) {
  return (
    <span
      className={`absolute -top-[9px] bg-[#05070A] px-2 font-mono text-[9px] uppercase tracking-[0.28em] text-white/35 ${className}`}
    >
      {n} — {context}
    </span>
  );
}

interface FragmentProps {
  /** Rotación actual: MotionValue (scrub de flujo) o grados fijos. */
  rotate: number | MotionValue<number>;
  children: React.ReactNode;
  className?: string;
}

/** Envoltorio de fragmento: posición absoluta + rotación gobernada por scroll. */
function Fragment({ rotate, children, className = '' }: FragmentProps) {
  return (
    <div className={`absolute ${className}`}>
      <motion.div
        style={typeof rotate === 'number' ? { transform: `rotate(${rotate}deg)` } : { rotate }}
      >
        {children}
      </motion.div>
    </div>
  );
}

/* ── La operación integrada — el mismo contenido, como sistema ──
   Filas esquemáticas del UNICO sistema (capacidades reales de ADNegocio:
   ventas/POS, inventario, fichas de costo Res. 148/2023, cobros documentados).
   Es la contraparte visual del caos: mismas cuatro operaciones, ahora
   coordinadas. aria-hidden: la lectura accesible vive en el sr-only. */
const SYSTEM_ROWS: ReadonlyArray<{ label: string; meta: string }> = [
  { label: 'Ventas', meta: 'POS · registro' },
  { label: 'Inventario', meta: 'stock · trazabilidad' },
  { label: 'Costos', meta: 'ficha · Res. 148/2023' },
  { label: 'Cobros y deudas', meta: 'terceros · documentos' },
];

function IntegratedSystemPanel({ compact = false }: { compact?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="relative rounded-2xl border border-[#22c55e]/25 bg-[#22c55e]/[0.045] px-5 py-4 shadow-[0_24px_70px_-30px_rgba(34,197,94,0.35)]"
    >
      <span className="absolute -top-[9px] left-4 bg-[#05070A] px-2 font-mono text-[9px] uppercase tracking-[0.28em] text-[#22c55e]">
        ADNegocio — un solo sistema
      </span>
      <div className={compact ? 'space-y-2' : 'space-y-3'}>
        {SYSTEM_ROWS.map((row) => (
          <div key={row.label} className="flex items-center gap-3 border-b border-white/[0.05] pb-2 last:border-b-0 last:pb-0">
            <span className="relative flex h-1.5 w-1.5 shrink-0">
              <span className="absolute inline-flex h-full w-full rounded-full bg-[#22c55e] opacity-50 motion-safe:animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#22c55e]" />
            </span>
            <span className="min-w-0 flex-1 text-sm font-semibold text-white/90">{row.label}</span>
            <span className="truncate font-mono text-[10px] uppercase tracking-[0.18em] text-white/40">{row.meta}</span>
          </div>
        ))}
      </div>
      <p className={compact ? 'mt-2.5 text-[11px] text-white/45' : 'mt-3.5 text-xs text-white/45'}>
        Una operación coordinada — no cuatro sistemas separados.
      </p>
    </div>
  );
}

export default function ProblemSection({ variant = 'flow', onContinue }: ProblemSectionProps) {
  const reduceMotion = useReducedMotion();
  const isScene = variant === 'scene';

  /* Progreso de la sección (solo flujo): el hilo se dibuja y las rotaciones
     se asientan mientras la escena cruza el viewport. Cine: sin hook propio —
     la entrada la aporta el escenario. */
  const sectionRef = React.useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'center center'],
  });
  const threadDraw = useTransform(scrollYProgress, [0.05, 0.9], [0, 1]);
  const threadOpacity = useTransform(scrollYProgress, [0, 0.12, 0.9], [0, 1, 1]);
  /* Rotaciones fijas de la pieza aprobada (±1.5°) → 0° al converger.
     · flujo + movimiento: MotionValue (scrub con el scroll).
     · flujo + reduced-motion: asentadas en 0 (estático).
     · cine: rotaciones FIJAS — el desorden lo resuelve la transición del
       escenario y la convergencia la comunica el hilo + panel derecho. */
  const rot1 = useTransform(scrollYProgress, [0.1, 0.85], [-1.5, 0]);
  const rot2 = useTransform(scrollYProgress, [0.1, 0.85], [1.25, 0]);
  const rot3 = useTransform(scrollYProgress, [0.1, 0.85], [-0.75, 0]);
  const rot4 = useTransform(scrollYProgress, [0.1, 0.85], [1, 0]);
  const settled = isScene || reduceMotion;
  const r1: number | MotionValue<number> = isScene ? -1.5 : reduceMotion ? 0 : rot1;
  const r2: number | MotionValue<number> = isScene ? 1.25 : reduceMotion ? 0 : rot2;
  const r3: number | MotionValue<number> = isScene ? -0.75 : reduceMotion ? 0 : rot3;
  const r4: number | MotionValue<number> = isScene ? 1 : reduceMotion ? 0 : rot4;
  void settled;

  return (
    <section
      ref={sectionRef}
      aria-label="De la dispersión al control — el problema que resuelve ADNegocio"
      data-testid="problem-section"
      className={[
        'relative bg-[#05070A]',
        isScene ? 'w-full' : 'overflow-hidden',
      ].join(' ')}
    >
      {/* Retícula estructural — la misma identidad del hero, más contenida */}
      <div
        className="hero-grid-bg absolute inset-0 pointer-events-none opacity-60"
        aria-hidden="true"
      />
      {/* Halo suave que enlaza con la atmósfera del hero (estático) */}
      <div
        className="absolute inset-0 pointer-events-none overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute top-[-24%] left-[-14%] w-[46vw] h-[58vh] rounded-full"
          style={{
            background: 'radial-gradient(ellipse at center, rgba(34,197,94,0.07) 0%, transparent 68%)',
            filter: 'blur(64px)',
          }}
        />
      </div>

      <div
        className={[
          'relative z-10 mx-auto w-full max-w-[1360px] px-6 sm:px-10 lg:px-16 xl:px-20',
          isScene ? 'py-0' : 'py-[clamp(56px,10svh,120px)]',
        ].join(' ')}
      >
        {/* ══ APERTURA DE LA SEGUNDA PRESENTACIÓN ══
            El «Conocer» del hero aterriza EXACTAMENTE en esta cabecera
            (id="segunda-presentacion" en flujo; escena índice 1 del cine). */}
        <div id={isScene ? undefined : 'segunda-presentacion'} data-testid="second-presentation-opening">
          <motion.div
            {...(isScene
              ? {}
              : {
                  initial: reduceMotion ? false : ({ opacity: 0, y: 14 } as const),
                  whileInView: { opacity: 1, y: 0 },
                  viewport: { once: true, margin: '-80px' as const },
                  transition: { duration: 0.55, ease: [0.16, 1, 0.3, 1] as const },
                })}
            className="scroll-mt-[96px]"
          >
            {/* Identificador editorial de la escena — el capítulo de la historia */}
            <p className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.32em] text-white/45 sm:text-[11px]">
              <span className="inline-block h-px w-8 bg-gradient-to-r from-[#22c55e] to-transparent" aria-hidden="true" />
              <span className="text-[#22c55e]">01</span>
              <span>/</span>
              <span>De la dispersión al control</span>
            </p>
            <h2 className="mt-[clamp(10px,1.6svh,22px)] font-bold leading-[1.02] tracking-[-0.02em] text-white text-[clamp(2.1rem,5.4vw,4.6rem)] [@media(max-height:760px)]:text-[clamp(1.8rem,4.2vw,3.2rem)]">
              Menos malabares,{' '}
              <span className="text-[#22c55e]">más negocio</span>
              <span className="text-white/35">.</span>
            </h2>
            <p className="mt-[clamp(12px,2svh,26px)] max-w-2xl text-base sm:text-lg text-white/60 leading-relaxed [@media(max-height:760px)]:text-sm">
              Las operaciones de tu empresa dejan de estar dispersas —inventario,
              ventas, costos, documentos— y empiezan a funcionar como{' '}
              <span className="text-white/90 font-medium">un solo sistema</span>.
            </p>
          </motion.div>
        </div>

        {/* Lectura accesible del problema y su transformación */}
        <p className="sr-only">
          Hoy muchas operaciones viven dispersas: ventas en cuadernos, inventario en papel,
          costos calculados a ojo y deudas registradas en chats. ADNegocio reúne todo eso en
          un solo sistema: ventas, inventario, costos y cobros coordinados en una misma plataforma.
        </p>

        {/* ── Composición asimétrica: lo disperso → hilo ADN → la operación integrada ── */}
        <div className="mt-[clamp(18px,3.4svh,44px)] grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12 items-center">
          {/* Izquierda: los cuatro malabares (mesa de edición) */}
          <motion.div
            {...(isScene
              ? {}
              : {
                  initial: reduceMotion ? false : ({ opacity: 0, y: 14 } as const),
                  whileInView: { opacity: 1, y: 0 },
                  viewport: { once: true, margin: '-80px' as const },
                  transition: { delay: 0.08, duration: 0.55, ease: [0.16, 1, 0.3, 1] as const },
                })}
            className="lg:col-span-5 flex justify-center lg:justify-start"
          >
            {isScene ? (
              <div className="w-full max-w-[400px] [@media(max-height:700px)]:max-w-[340px]!">
                <ProblemsEditorialScene rotate={{ 1: r1, 2: r2, 3: r3, 4: r4 }} />
              </div>
            ) : (
              <SceneParallax rate={26} className="w-full flex justify-center lg:justify-start">
                <ProblemsEditorialScene rotate={{ 1: r1, 2: r2, 3: r3, 4: r4 }} />
              </SceneParallax>
            )}
          </motion.div>

          {/* Centro: el hilo ADN que conecta ambos mundos (solo ≥lg) */}
          <motion.div
            aria-hidden="true"
            {...(isScene
              ? {}
              : {
                  initial: reduceMotion ? false : ({ opacity: 0 } as const),
                  whileInView: { opacity: 1 },
                  viewport: { once: true, margin: '-80px' as const },
                  transition: { delay: 0.2, duration: 0.6 },
                })}
            className="hidden lg:block lg:col-span-1 self-stretch"
          >
            <div className="relative h-full min-h-[180px]">
            <svg viewBox="0 0 40 220" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
              {/* Hilo converge: trazos que salen del caos y entran al nodo.
                  En flujo se dibujan con el scroll (pathLength scrub); en
                  cine/reduced se muestran completos (la transformación ya
                  la aporta la transición del escenario). */}
              {[14, 26, 34].map((x, i) =>
                isScene || reduceMotion ? (
                  <path
                    key={x}
                    d={`M ${x} ${30 + i * 55} C ${20} ${60 + i * 45}, 20 ${120 + i * 20}, 20 190`}
                    fill="none"
                    stroke="#22c55e"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                    opacity={0.5 - i * 0.12}
                  />
                ) : (
                  <motion.path
                    key={x}
                    d={`M ${x} ${30 + i * 55} C ${20} ${60 + i * 45}, 20 ${120 + i * 20}, 20 190`}
                    fill="none"
                    stroke="#22c55e"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                    style={{ pathLength: threadDraw, opacity: threadOpacity }}
                  />
                ),
              )}
            </svg>
              {/* Nodo de convergencia — la promesa: un solo sistema */}
              <span className="absolute bottom-0 left-1/2 flex h-4 w-4 -translate-x-1/2 items-center justify-center">
                <span className="absolute h-4 w-4 rounded-full border border-[#22c55e]/50 motion-safe:animate-ping motion-reduce:hidden" />
                <span className="relative h-2 w-2 rounded-full bg-[#22c55e] shadow-[0_0_12px_rgba(34,197,94,0.7)]" />
              </span>
            </div>
          </motion.div>

          {/* Derecha: la transformación — la misma operación, coordinada */}
          <motion.div
            {...(isScene
              ? {}
              : {
                  initial: reduceMotion ? false : ({ opacity: 0, y: 14 } as const),
                  whileInView: { opacity: 1, y: 0 },
                  viewport: { once: true, margin: '-80px' as const },
                  transition: { delay: 0.16, duration: 0.55, ease: [0.16, 1, 0.3, 1] as const },
                })}
            className="lg:col-span-6 min-w-0 max-w-[560px]"
          >
            <IntegratedSystemPanel compact={isScene} />
          </motion.div>
        </div>

        {/* Puente editorial al siguiente capítulo — continuidad de la historia */}
        {onContinue && (
          <motion.div
            {...(isScene
              ? {}
              : {
                  initial: reduceMotion ? false : ({ opacity: 0 } as const),
                  whileInView: { opacity: 1 },
                  viewport: { once: true, margin: '-80px' as const },
                  transition: { delay: 0.3, duration: 0.5 },
                })}
            className="mt-[clamp(16px,3svh,36px)] flex justify-end"
          >
            <button
              type="button"
              onClick={onContinue}
              className="group inline-flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              aria-label="Continuar: todo conectado"
              data-testid="problem-continue-cta"
            >
              <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-white/40 group-hover:text-white/70 transition-colors">
                Siguiente · Todo conectado
              </span>
              <span aria-hidden="true" className="text-white/40 group-hover:text-white/70 transition-colors">→</span>
            </button>
          </motion.div>
        )}
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ProblemsEditorialScene — la mesa de edición (pieza aprobada, aria-hidden).
   `rotate` permite al modo flujo asentar las rotaciones con el scroll; sin
   scrub (cine) conserva las rotaciones fijas ±1.5° que comunican el desorden.
   ======================================================================== */
function ProblemsEditorialScene({ rotate, className = '' }: { rotate: { [k: number]: number | MotionValue<number> }; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`relative hidden lg:block w-full max-w-[440px] aspect-[440/330] select-none ${className}`}
    >
      {/* Marcas de registro — la mesa de edición */}
      <span className="absolute top-0 left-0 h-3 w-3 border-t border-l border-white/20" />
      <span className="absolute top-0 right-0 h-3 w-3 border-t border-r border-white/20" />
      <span className="absolute bottom-0 left-0 h-3 w-3 border-b border-l border-white/20" />
      <span className="absolute bottom-0 right-0 h-3 w-3 border-b border-r border-white/20" />

      {/* N.01 — ventas en cuadernos: papel pautado con margen verde */}
      <Fragment rotate={rotate[1]} className="left-[0%] top-[1%] w-[52%]">
        <div
          className="relative border border-white/[0.09] bg-white/[0.02] px-4 pb-4 pt-3"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to bottom, transparent 0px, transparent 23px, rgba(255,255,255,0.055) 23px, rgba(255,255,255,0.055) 24px)',
          }}
        >
          <span className="absolute bottom-0 top-0 left-[26px] w-px bg-[#22c55e]/35" />
          <SceneLabel n="N.01" context="cuaderno" className="left-3" />
          <p className="pl-7 pt-[2px] font-[family-name:var(--font-editorial)] italic text-white/85" style={{ fontSize: 'clamp(20px, 2.1vw, 27px)', lineHeight: 1.15 }}>
            ventas en<br />cuadernos
          </p>
        </div>
      </Fragment>

      {/* N.02 — inventario en papel: hoja de control con celdas */}
      <Fragment rotate={rotate[2]} className="right-[1%] top-[28%] w-[45%]">
        <div className="relative border border-white/[0.09] bg-white/[0.02] p-3">
          <SceneLabel n="N.02" context="papel" className="left-3" />
          <p className="mb-2.5 mt-1 font-mono text-[10px] uppercase tracking-[0.22em] text-white/55">
            inventario<br />en papel
          </p>
          <div className="grid grid-cols-4 border border-white/[0.09]">
            {SHEET_CELLS.map((cell, i) => (
              <span
                key={i}
                className="flex h-[22px] items-center justify-center border border-white/[0.07] font-mono text-[10px]"
              >
                {cell === 'tick' && <span className="text-[#22c55e]">✓</span>}
                {cell === 'cross' && <span className="text-white/30">×</span>}
              </span>
            ))}
          </div>
        </div>
      </Fragment>

      {/* N.03 — costos a ojo: anotación serif con subrayado manual (SVG fijo) */}
      <Fragment rotate={rotate[3]} className="left-[7%] top-[58%] w-[46%]">
        <div className="relative pt-1">
          <SceneLabel n="N.03" context="estimación" className="left-2" />
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/55">costos</p>
          <p className="font-[family-name:var(--font-editorial)] italic text-white/85" style={{ fontSize: 'clamp(30px, 3vw, 42px)', lineHeight: 1.05 }}>
            a ojo
          </p>
          <svg viewBox="0 0 120 10" className="mt-0.5 h-[9px] w-[46%]" preserveAspectRatio="none">
            <path d="M2 7 Q 30 2.5 60 6 T 118 4.5" fill="none" stroke="#22c55e" strokeWidth="2.4" strokeLinecap="round" opacity="0.9" />
          </svg>
        </div>
      </Fragment>

      {/* N.04 — deudas en chats: fragmento de conversación (puntos estáticos) */}
      <Fragment rotate={rotate[4]} className="bottom-[8%] right-[2%] w-[52%]">
        <div className="relative rounded-2xl rounded-bl-sm border border-white/[0.11] bg-white/[0.03] px-4 py-3">
          <SceneLabel n="N.04" context="chats" className="right-3" />
          <p className="font-mono text-[11px] leading-relaxed text-white/65">
            deudas <span className="text-white/40">en</span> chats
          </p>
          <span className="mt-2 flex gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
            <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
            <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
          </span>
        </div>
      </Fragment>

      {/* Pie editorial — el mensaje aprobado, en la base de la mesa */}
      <span className="absolute bottom-0 left-[7%] font-mono text-[10px] uppercase tracking-[0.26em] text-white/40">
        Lo disperso — <span className="text-[#22c55e]">un solo sistema</span>
      </span>
    </div>
  );
}
