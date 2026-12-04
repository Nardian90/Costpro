'use client';

/**
 * PathsAccessSection — ESCENA 05 · «EMPIEZA A EXPLORAR»
 * ============================================================================
 * MISIÓN LANDING-EXPERIENCE-FINAL-POLISH-004 (§4.4/§5 ESCENA 05): los tres
 * caminos de entrada NO dominan el comienzo de la segunda presentación (como
 * en el bloque anterior) — se presentan AQUÍ, después de que el relato haya
 * explicado el problema (01), la conexión (02), las herramientas (03) y la
 * plataforma (04), como caminos disponibles para el visitante con jerarquía
 * visual inferior a la presentación principal.
 *
 * MISMA FUNCIONALIDAD (FIX-ENTRY 2026-09-20, intacta): mismos data-testid,
 * mismos href/handlers, mismos aria-label que el selector histórico del hero:
 *   · path-ficha-costo → enterFichaDeCosto (PRIMARIA — la única promesa
 *     «gratis» real).
 *   · path-costpro     → entrarACostpro con recuperación real de sesión
 *     (CP-AUTH-RESILIENCE-003) (SECUNDARIA — requiere cuenta).
 *   · path-demo        → modal de demostración (EXPLORATORIA — sin registro).
 *
 * DOS MONTAJES: variant="flow" (móvil/tablet/reduced) y variant="scene"
 * (escena del capítulo PRECIOS/ACCESO en el escenario cinematográfico).
 * ============================================================================
 */

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  Calculator,
  LayoutGrid,
  PlayCircle,
} from 'lucide-react';
import { enterFichaDeCosto } from '@/lib/fcEntry';
import { entrarACostpro } from '@/lib/auth-recovery';

interface PathsAccessSectionProps {
  /** 'flow' = bloque nativo en el capítulo ACCESO · 'scene' = escena del cine. */
  variant?: 'flow' | 'scene';
  setShowLoginModal: (v: boolean) => void;
  setLoginDefaultTab?: (tab: 'login' | 'register') => void;
  onOpenDemo?: () => void;
}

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

export default function PathsAccessSection({
  variant = 'flow',
  setShowLoginModal,
  setLoginDefaultTab,
  onOpenDemo,
}: PathsAccessSectionProps) {
  const reduceMotion = useReducedMotion();
  const actions = usePathActions(setShowLoginModal, setLoginDefaultTab, onOpenDemo);
  const isScene = variant === 'scene';

  /* Entrada única y discreta; en CINE la aporta la transición del escenario
     (las escenas están fuera de turno hasta su turno — sin whileInView). */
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
      aria-label="Caminos para empezar con ADNegocio"
      data-testid="paths-access-section"
      className={[
        'relative bg-[#05070A]',
        isScene ? 'w-full' : 'overflow-hidden',
      ].join(' ')}
    >
      <div
        className="hero-grid-bg absolute inset-0 pointer-events-none opacity-50"
        aria-hidden="true"
      />

      <div
        className={[
          'relative z-10 mx-auto w-full max-w-[1360px] px-6 sm:px-10 lg:px-16 xl:px-20',
          isScene ? 'py-0' : 'py-[clamp(56px,10svh,120px)]',
        ].join(' ')}
      >
        {/* Cabecera editorial de la escena — caminos, no una segunda portada */}
        <motion.div {...rise(0)}>
          <p className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.32em] text-white/45 sm:text-[11px]">
            <span className="inline-block h-px w-8 bg-gradient-to-r from-[#22c55e] to-transparent" aria-hidden="true" />
            <span className="text-[#22c55e]">05</span>
            <span>/</span>
            <span>Empieza a explorar</span>
          </p>
          <div className="mt-[clamp(10px,1.6svh,20px)] flex items-center gap-4 sm:gap-5">
            <h2
              className="text-base sm:text-lg font-semibold text-white/85 tracking-tight whitespace-nowrap"
              id="paths-title"
            >
              Tres caminos para empezar
            </h2>
            <span className="h-px flex-1 bg-white/[0.08]" aria-hidden="true" />
            <span className="hidden sm:block font-mono text-[10px] uppercase tracking-[0.3em] text-white/35">
              Elige el tuyo
            </span>
          </div>
          <p className="mt-[clamp(10px,1.6svh,18px)] max-w-2xl text-sm sm:text-base text-white/55 leading-relaxed [@media(max-height:760px)]:text-[13px]">
            Crea una ficha de costo gratuita, accede a ADNegocio o mira una
            demostración — sin instalar nada.
          </p>
        </motion.div>

        {/* Lectura accesible de los caminos */}
        <p className="sr-only">
          Tres caminos de entrada: la Ficha de Costo gratis, la plataforma completa
          y la demostración sin registro.
        </p>

        {/* Caminos — filas editoriales (jerarquía inferior a la escena principal) */}
        <div className="mt-[clamp(16px,2.6svh,32px)] grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-12 items-start">
          <div className="lg:col-span-8 min-w-0">
            <div className="flex flex-col gap-2.5 sm:gap-3">
              {PATHS.map((p, i) => {
                const Icon = p.icon;
                /* Handlers originales (FIX-ENTRY 2026-09-20): ficha →
                   enterFichaDeCosto · plataforma → entrarACostpro (recuperación
                   real de sesión, CP-AUTH-RESILIENCE-003) · demo → modal. */
                const handlePath = () => {
                  if (p.testid === 'path-ficha-costo') {
                    actions.ficha();
                  } else if (p.testid === 'path-costpro') {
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
                  'group relative flex items-center gap-4 sm:gap-5 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-4 py-3.5 sm:px-5 transition-all duration-300 hover:border-[#22c55e]/45 hover:bg-white/[0.045] hover:-translate-y-0.5 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070A]';

                /* El camino exploratorio es un BOTÓN (sin href); los otros dos
                   son anclas con href real + preventDefault (la acción real la
                   ejecuta la recuperación de sesión). */
                return p.testid === 'path-demo' ? (
                  <motion.button
                    key={p.testid}
                    type="button"
                    {...rise(0.1 + i * 0.07)}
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
                    {...rise(0.1 + i * 0.07)}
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

          {/* Nota lateral — coordinación con los planes de este capítulo */}
          <motion.aside
            {...rise(0.34)}
            aria-hidden="true"
            className="hidden lg:block lg:col-span-4 border-l border-white/[0.08] pl-6"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-white/35">
              ¿Cómo quieres empezar?
            </p>
            <p className="mt-3 text-[13px] leading-relaxed text-white/50">
              El plan gratuito incluye una tienda completa con inventario, POS y
              fichas de costo — sin tarjeta ni fecha de expiración. Los planes
              multi-tienda se detallan justo debajo.
            </p>
          </motion.aside>
        </div>
      </div>
    </section>
  );
}
