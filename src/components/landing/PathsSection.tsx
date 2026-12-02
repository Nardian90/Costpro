'use client';

/**
 * PathsSection — SEGUNDA PRESENTACIÓN del landing (ADN-ENHANCED-AMBIENT-001 · PARTE 1)
 * ============================================================================
 * MISIÓN (PARTE 1 §2/§3): la primera presentación del hero se concentra en la
 * identidad, el mensaje y el NÚCLEO ADN 3D. Los segmentos editoriales
 * N.01–N.04 («los cuatro malabares») y el selector de caminos «¿Qué quieres
 * hacer?» se TRASLADAN aquí — sin perder contenido, rutas ni funcionalidades:
 *
 *   · N.01 ventas en cuadernos · N.02 inventario en papel · N.03 costos a ojo
 *     · N.04 deudas en chats — la pieza editorial ESTÁTICA de la misión
 *     ADN-LANDING-FINAL-POLISH-003 §5 (sin bucles, sin flotación) que vivía
 *     en el hero. En esta ubicación la coreografía de salida del Acto 1 deja
 *     de tener sentido — la pieza es una escena propia, no la despedida del
 *     hero — y se presenta en su estado estático aprobado: rotaciones fijas,
 *     sin framer-motion.
 *   · Los TRES CAMINOS (FIX-ENTRY 2026-09-20): Ficha de Costo (PRIMARIA) ·
 *     Entrar a ADNegocio (SECUNDARIA) · Ver demostración (EXPLORATORIA) —
 *     mismos data-testid, mismos href/handlers, mismos aria-label que en el
 *     hero; ahora como filas editoriales agrupadas temáticamente con los
 *     fragmentos: el problema (lo disperso) a la izquierda, la salida (los
 *     caminos) a la derecha.
 *
 * DOS MONTAJES, UNA COMPOSICIÓN (misión §3):
 *   · variant="flow"  — modo flujo (móvil/tablet/reduced-motion): bloque
 *     natural tras el hero dentro del Acto 1 (id="hero"), transición continua
 *     por scroll, SIN pin ni pasillos.
 *   · variant="scene" — modo cine (ADN-006): escena del capítulo 0
 *     (INICIO) del escenario persistente, tras la escena del hero. Contenido
 *     compacto que cabe en 100svh (sonda de ajuste de CinemaStage).
 *
 * ANIMACIONES DISCRETAS (misión §3): entrada única whileInView (opacity/translate),
 * sin bucles; prefers-reduced-motion → visible sin animar.
 * ============================================================================
 */

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  Calculator,
  ChevronDown,
  LayoutGrid,
  PlayCircle,
} from 'lucide-react';
import { enterFichaDeCosto } from '@/lib/fcEntry';
import { entrarACostpro } from '@/lib/auth-recovery';
// MISIÓN ADN-LANDING-MOTION-REFINEMENT-003 — parallax de capas del modo flujo.
import { SceneParallax } from './scene-flow';

interface PathsSectionProps {
  /** 'flow' = bloque nativo tras el hero · 'scene' = escena del capítulo 0 (cine). */
  variant?: 'flow' | 'scene';
  setShowLoginModal: (v: boolean) => void;
  setLoginDefaultTab?: (tab: 'login' | 'register') => void;
  onOpenDemo?: () => void;
  /** ADN-LANDING-LOCK-002 (§5): navegación canónica hacia «Funcionalidades».
      Obligatorio recibirlo del orquestador (gotoChapter en cine / scrollIntoView
      por id en flujo) — el scrollIntoView directo era la causa del CTA muerto
      sobre el escenario pineado del modo cine. */
  onExploreFeatures?: () => void;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LOS CUATRO MALABARES — pieza editorial ESTÁTICA (decorativa, aria-hidden;
   la lectura accesible del problema vive en el sr-only del bloque padre)
   ─────────────────────────────────────────────────────────────────────────
   ADN-LANDING-FINAL-POLISH-003 §5 — trasladada del hero sin movimiento:
   - Sin ciclo vertical, sin bucles, sin framer-motion: ESTÁTICA.
   - Composición asimétrica tipo mesa de edición; cada problema con identidad:
       N.01 ventas en cuadernos   → papel pautado con margen de cuaderno
       N.02 inventario en papel   → retícula de hoja de control (celdas)
       N.03 costos a ojo          → anotación serif con subrayado manual
       N.04 deudas en chats       → fragmento de conversación (burbuja)
   - Rotaciones ligeras FIJAS (±1.5°): transmiten el desorden sin animar nada.
   - Posiciones en % sobre un contenedor con aspect-ratio: escala sin solapes.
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

function ProblemsEditorialScene({ className = '' }: { className?: string }) {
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
      <div className="absolute left-[0%] top-[1%] w-[52%] rotate-[-1.5deg]">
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
      </div>

      {/* N.02 — inventario en papel: hoja de control con celdas */}
      <div className="absolute right-[1%] top-[28%] w-[45%] rotate-[1.25deg]">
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
      </div>

      {/* N.03 — costos a ojo: anotación serif con subrayado manual (SVG fijo) */}
      <div className="absolute left-[7%] top-[58%] w-[46%] rotate-[-0.75deg]">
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
      </div>

      {/* N.04 — deudas en chats: fragmento de conversación (puntos estáticos) */}
      <div className="absolute bottom-[8%] right-[2%] w-[52%] rotate-[1deg]">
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
      </div>

      {/* Pie editorial — el mensaje aprobado, en la base de la mesa */}
      <span className="absolute bottom-0 left-[7%] font-mono text-[10px] uppercase tracking-[0.26em] text-white/40">
        Lo disperso — <span className="text-[#22c55e]">un solo sistema</span>
      </span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SELECTOR DE TRES CAMINOS (FIX-ENTRY 2026-09-20) — trasladado del hero
   ─────────────────────────────────────────────────────────────────────────
   Una decisión, tres intenciones — NO tres botones iguales. Jerarquía
   derivada del usuario, no arbitraria:
     1. Ficha de Costo (PRIMARIA)      → la única promesa «gratis» real.
     2. Entrar a ADNegocio (SECUNDARIA) → plataforma completa, requiere cuenta.
     3. Ver demostración (EXPLORATORIA) → conocer el producto, sin registro.
   ======================================================================== */

interface PathData {
  testid: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  eyebrow: string;
  title: string;
  desc: string;
  cta: string;
  ariaLabel: string;
  badge?: string;
  accentIcon: string;
  accentCta: string;
}

const PATHS: ReadonlyArray<PathData> = [
  {
    testid: 'path-ficha-costo',
    icon: Calculator,
    eyebrow: '01 — Ficha de Costo · Res. 148/2023',
    title: 'Ficha de Costo gratis',
    desc: 'Crea y calcula fichas conforme a la Res. 148/2023. Con tu cuenta de Google o como invitado — sin instalar nada.',
    cta: 'Crear ficha gratis',
    ariaLabel: 'Ficha de Costo gratis, módulo de ADNegocio. Crea y calcula fichas conforme a la Resolución 148 de 2023, con tu cuenta de Google o como invitado.',
    badge: 'Gratis',
    accentIcon: 'text-[#22c55e]',
    accentCta: 'text-[#22c55e]',
  },
  {
    testid: 'path-costpro',
    icon: LayoutGrid,
    eyebrow: '02 — Plataforma completa',
    title: 'Entrar a ADNegocio',
    desc: 'Gestiona todas tus tiendas: inventario, punto de venta, reportes y vitrina digital en un solo lugar.',
    cta: 'Entrar',
    ariaLabel: 'Entrar a ADNegocio, la plataforma completa: tiendas, inventario, punto de venta y vitrina digital. Requiere cuenta.',
    accentIcon: 'text-white/65',
    accentCta: 'text-[#22c55e]',
  },
  {
    testid: 'path-demo',
    icon: PlayCircle,
    eyebrow: '03 — Sin registro',
    title: 'Ver demostración',
    desc: 'Recorre la plataforma en 2 minutos y descubre cómo automatiza tus fichas de costo.',
    cta: 'Ver demo',
    ariaLabel: 'Ver demostración de ADNegocio: recorre la plataforma en dos minutos, sin registro.',
    accentIcon: 'text-white/65',
    accentCta: 'text-white/85',
  },
];

/** Acción de cada camino — mismos handlers y recuperaciones reales del hero. */
function usePathActions(setShowLoginModal: (v: boolean) => void, setLoginDefaultTab?: (tab: 'login' | 'register') => void, onOpenDemo?: () => void) {
  const openLogin = () => {
    if (setLoginDefaultTab) setLoginDefaultTab('login');
    setShowLoginModal(true);
  };
  return {
    ficha: () => void enterFichaDeCosto(openLogin),
    plataforma: () => void entrarACostpro({ openLogin, setLoginDefaultTab }),
    demo: () => onOpenDemo?.(),
  };
}

export default function PathsSection({
  variant = 'flow',
  setShowLoginModal,
  setLoginDefaultTab,
  onOpenDemo,
  onExploreFeatures,
}: PathsSectionProps) {
  const reduceMotion = useReducedMotion();
  const actions = usePathActions(setShowLoginModal, setLoginDefaultTab, onOpenDemo);
  const isScene = variant === 'scene';

  /* Animación de entrada única y discreta (misión §3): opacity/translate,
     sin bucles; reduced-motion → sin animación (visible de inmediato).
     En modo CINE la entrada la aporta la transición del escenario (GSAP,
     inKind 'sweep') y las escenas están fuera de turno (visibility:hidden)
     hasta su turno — sin whileInView propio: la pieza entra ya asentada. */
  const rise = (delay: number) =>
    isScene
      ? {}
      : {
          initial: reduceMotion ? false : ({ opacity: 0, y: 14 } as const),
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, margin: '-80px' as const },
          transition: { delay, duration: 0.55, ease: [0.16, 1, 0.3, 1] as const },
        };

  return (
    <section
      aria-label="Lo disperso y los caminos de entrada a ADNegocio"
      data-testid="paths-section"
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
        {/* ══ ADN-LANDING-LOCK-002 (§3.3/§4) — APERTURA DE LA SEGUNDA
            PRESENTACIÓN ══ La frase «Menos malabares, más negocio» sale del
            hero (que queda minimalista: solo NÚCLEO ADN + Iniciar + Conocer)
            y ABRE aquí el relato comercial, seguida de la propuesta de valor.
            El «Conocer» del hero aterriza EXACTAMENTE en esta cabecera
            (id="segunda-presentacion" en flujo; escena índice 1 del cine). */}
        <div id={isScene ? undefined : 'segunda-presentacion'} data-testid="second-presentation-opening">
          <motion.div {...rise(0)} className="scroll-mt-[96px]">
            <p className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.32em] text-white/45">
              Presentación de ADNegocio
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

        {/* Cabecera del capítulo — continuidad editorial con el hero */}
        <motion.div {...rise(0.06)} className="mt-[clamp(20px,3.2svh,40px)] flex items-center gap-4 sm:gap-5">
          <h2
            className="text-base sm:text-lg font-semibold text-white/85 tracking-tight whitespace-nowrap"
            id="paths-title"
          >
            ¿Qué quieres hacer?
          </h2>
          <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
          <span className="hidden sm:block font-mono text-[10px] uppercase tracking-[0.3em] text-white/35">
            Lo disperso — un solo sistema
          </span>
        </motion.div>

        {/* Lectura accesible del problema (la pieza visual es aria-hidden) */}
        <p className="sr-only">
          Hoy muchas operaciones viven dispersas: ventas en cuadernos, inventario en papel,
          costos calculados a ojo y deudas registradas en chats. ADNegocio reúne todo eso en
          un solo sistema y ofrece tres caminos de entrada: la Ficha de Costo gratis, la
          plataforma completa y la demostración sin registro.
        </p>

        {/* Problema a la izquierda · caminos a la derecha (mesa de edición) */}
        <div className="mt-[clamp(18px,3.4svh,44px)] grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12 items-center">
          <motion.div {...rise(0.08)} className="lg:col-span-5 flex justify-center lg:justify-start">
            {/* MOTION-REFINEMENT-003 (§4.3): en flujo la pieza flotA con
                parallax propio (capa profunda de la escena); en cine la
                coreografía la aporta el escenario — la pieza entra asentada. */}
            {isScene ? (
              <ProblemsEditorialScene className="max-w-[400px] [@media(max-height:700px)]:max-w-[340px]!" />
            ) : (
              <SceneParallax rate={26} className="w-full flex justify-center lg:justify-start">
                <ProblemsEditorialScene />
              </SceneParallax>
            )}
          </motion.div>

          <div className="lg:col-span-7 min-w-0">
            <div className="flex flex-col gap-3 sm:gap-3.5">
              {PATHS.map((p, i) => {
                const Icon = p.icon;
                /* Handlers originales del hero (FIX-ENTRY 2026-09-20):
                   ficha → enterFichaDeCosto · plataforma → entrarACostpro ·
                   demo → modal de demostración. Mismas recuperaciones reales. */
                const handlePath = () => {
                  if (p.testid === 'path-ficha-costo') {
                    actions.ficha();
                  } else if (p.testid === 'path-costpro') {
                    // CP-AUTH-RESILIENCE-003 (2026-11-08): el CTA «Entrar a
                    // ADNegocio» JAMÁS recarga ni navega con
                    // `window.location.assign('/')`. Antes confiaba en la
                    // PRESENCIA de `sb-*-auth-token` (no prueba de
                    // autenticación): con un token residual/vencido, la
                    // verificación del shell expulsaba al landing de nuevo y
                    // el usuario quedaba atrapado en recargas sin ver el
                    // modal. Ahora: recuperación real vía Supabase Auth
                    // (src/lib/auth-recovery.ts) — sesión válida → shell
                    // reactivo; irrecuperable → limpieza controlada + modal;
                    // auth caída → modal con reconexión. El modal queda
                    // SIEMPRE disponible.
                    actions.plataforma();
                  } else {
                    actions.demo();
                  }
                };

                const inner = (
                  <>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                      <Icon className={`w-[18px] h-[18px] ${p.accentIcon}`} strokeWidth={1.5} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2.5">
                        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/40" aria-hidden="true">
                          {p.eyebrow}
                        </span>
                        {p.badge && (
                          <span className="px-2 py-0.5 rounded-full border border-[#22c55e]/40 text-[9px] font-bold uppercase tracking-widest text-[#22c55e]">
                            {p.badge}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-base sm:text-lg font-bold text-white tracking-tight">
                        {p.title}
                      </span>
                      <span className="mt-0.5 hidden sm:block text-[13px] leading-relaxed text-white/55">
                        {p.desc}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 inline-flex items-center gap-2 text-sm font-bold ${p.accentCta}`}
                      aria-hidden="true"
                    >
                      <span className="hidden md:inline">{p.cta}</span>
                      <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transform-none" />
                    </span>
                  </>
                );

                const shell =
                  'group relative flex items-center gap-4 sm:gap-5 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-4 py-4 sm:px-5 sm:py-4 transition-all duration-300 hover:border-[#22c55e]/45 hover:bg-white/[0.045] hover:-translate-y-0.5 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070A]';

                /* El camino exploratorio es un BOTÓN (sin href, como en el
                   hero); los otros dos son anclas con href real + preventDefault
                   (la acción real la ejecuta la recuperación de sesión). */
                return p.testid === 'path-demo' ? (
                  <motion.button
                    key={p.testid}
                    type="button"
                    {...rise(0.14 + i * 0.08)}
                    data-testid={p.testid}
                    aria-label={p.ariaLabel}
                    onClick={handlePath}
                    className={`${shell} text-left cursor-pointer`}
                  >
                    {inner}
                  </motion.button>
                ) : (
                  <motion.a
                    key={p.testid}
                    {...rise(0.14 + i * 0.08)}
                    href={p.testid === 'path-ficha-costo' ? '/fc/' : '/'}
                    data-testid={p.testid}
                    aria-label={p.ariaLabel}
                    onClick={(e) => {
                      e.preventDefault();
                      handlePath();
                    }}
                    className={shell}
                  >
                    {inner}
                  </motion.a>
                );
              })}
            </div>
          </div>
        </div>

        {/* Puente hacia el recorrido — «Explorar» conserva su destino (#features)
            vía navegación canónica (ADN-LANDING-LOCK-002 §5): sin handler el
            botón no se renderiza (no hay CTA muerto sobre el stage pineado). */}
        {onExploreFeatures && (
          <motion.div {...rise(0.42)} className="mt-[clamp(16px,3svh,36px)] flex justify-end">
            <button
              type="button"
              onClick={onExploreFeatures}
              className="group inline-flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              aria-label="Explorar funcionalidades"
              data-testid="explore-features-cta"
            >
              <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-white/40 group-hover:text-white/70 transition-colors">
                Explorar funcionalidades
              </span>
              <motion.span
                animate={reduceMotion ? undefined : { y: [0, 5, 0] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                className="inline-flex"
              >
                <ChevronDown className="w-4 h-4 text-white/40 group-hover:text-white/70 transition-colors" />
              </motion.span>
            </button>
          </motion.div>
        )}
      </div>
    </section>
  );
}
