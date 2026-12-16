'use client';

/**
 * AdnSplash — SECUENCIA DE ARRANQUE NUMÉRICA del landing (Fase 3 de la misión).
 * ============================================================================
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001.
 *
 * Concepto y reglas (ART_DIRECTION.md §2.1/§6):
 *   · Contador 000→100 protagonista (Space Grotesk, tabular-nums, gradiente
 *     neón, ecos fantasma = profundidad) + hairline de progreso sincronizado.
 *   · Duración contenida: ~1.35 s de conteo + ~0.62 s de barrido de salida
 *     (con línea neón en el borde, como el sweepline del escenario de cine).
 *   · NUNCA bloquea: pointer-events:none siempre (header y pager clicables
 *     desde el primer frame), sin bloqueo de scroll, saltable con tecla/clic.
 *   · UNA VEZ POR SESIÓN (sessionStorage) — sin animaciones repetitivas.
 *   · prefers-reduced-motion: no se muestra (composición estática del hero).
 *   · Sincronizado con el flujo existente: espera a que CostProLoader levante
 *     (evento 'costpro:skip-splash' o ausencia del overlay) — una sola
 *     película, sin dos intro superpuestas. Failsafe 6 s por si la cadena de
 *     auth tarda.
 *   · Al comenzar la salida emite 'adn-splash-done' (coordinación futura sin
 *     acoplar HeroSection).
 *
 * Motor: rAF propio (0 dependencias nuevas; el gsap del repo queda reservado
 * a CinemaStage por contrato del pager-contract).
 * ============================================================================
 */

import { useEffect, useRef, useState } from 'react';

const SESSION_KEY = 'adn-cine-splash-1';
const DONE_EVENT = 'adn-splash-done';

/* Constantes compartidas (ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 · FASE 4):
   el puente visual de AdnHeroStage y la cascada de HeroSection escuchan el
   mismo evento y consultan la misma marca de sesión — importan estas
   constantes en lugar de duplicar literales. */
export const ADN_SPLASH_SESSION_KEY = SESSION_KEY;
export const ADN_SPLASH_DONE_EVENT = DONE_EVENT;
/** Duración del conteo (power2.inOut, como el preloader de referencia). */
const COUNT_MS = 1350;
/** Pausa con el 100 en pantalla antes del barrido. */
const HOLD_MS = 140;
/** Barrido de salida (debe coincidir con la transición CSS del overlay). */
const EXIT_MS = 620;
/** Si la cadena de auth/splash de marca tarda más que esto, arranca igual. */
const FALLBACK_WAIT_MS = 6000;

type Phase = 'idle' | 'waiting' | 'counting' | 'exiting';

const easePower2InOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function safeSessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSessionSet(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* modo privado: simplemente se reproduce una vez por carga */
  }
}

export default function AdnSplash() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [value, setValue] = useState(0);
  const valueRef = useRef(0);
  const rafRef = useRef(0);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  // Ref espejo del phase para los listeners de skip (sin re-suscripciones).
  const phaseRef = useRef<Phase>('idle');
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Una vez por sesión + omitir en reduced-motion (composición estática).
    if (reduced || safeSessionGet(SESSION_KEY) !== null) {
      setPhase('idle');
      return;
    }

    let disposed = false;
    let started = false;
    let observer: MutationObserver | null = null;
    setPhase('waiting');

    const clearAll = () => {
      cancelAnimationFrame(rafRef.current);
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current = [];
      window.removeEventListener('costpro:skip-splash', onBrandSplashDone);
      window.removeEventListener('keydown', onSkip);
      window.removeEventListener('pointerdown', onSkip);
      observer?.disconnect();
    };

    /* Puente al splash de marca: cuando CostProLoader levanta, arranca el conteo. */
    const onBrandSplashDone = () => startCounting();

    /* ── arranque del conteo ── */
    const startCounting = () => {
      if (disposed || started) return;
      started = true;
      safeSessionSet(SESSION_KEY, '1'); // se marca SOLO cuando de verdad suena
      window.removeEventListener('costpro:skip-splash', onBrandSplashDone);
      observer?.disconnect();

      const t0 = performance.now();
      const tick = (now: number) => {
        if (disposed) return;
        const raw = Math.min(1, (now - t0) / COUNT_MS);
        const v = easePower2InOut(raw) * 100;
        valueRef.current = v;
        setValue(v);
        if (raw < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          timersRef.current.push(setTimeout(beginExit, HOLD_MS));
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    /* ── salida: barrido + evento de coordinación ── */
    const beginExit = () => {
      if (disposed) return;
      window.removeEventListener('keydown', onSkip);
      window.removeEventListener('pointerdown', onSkip);
      setPhase('exiting');
      window.dispatchEvent(new CustomEvent(DONE_EVENT));
      timersRef.current.push(setTimeout(() => {
        if (disposed) return;
        setPhase('idle'); // desmonta el overlay
      }, EXIT_MS + 40));
    };

    const onSkip = () => {
      if (disposed) return;
      if (phaseRef.current === 'counting') {
        cancelAnimationFrame(rafRef.current);
        beginExit();
      } else if (phaseRef.current === 'waiting') {
        // salto durante la espera al splash de marca: salida directa. La sesión
        // queda marcada IGUAL (el visitante ya la vio y la saltó — sin
        // repeticiones dentro de la misma sesión).
        safeSessionSet(SESSION_KEY, '1');
        clearAll();
        window.dispatchEvent(new CustomEvent(DONE_EVENT));
        setPhase('idle');
      }
    };

    /* ── espera al splash de marca (CostProLoader) ──
       Si el overlay existe, arranca con su evento; si ya levantó (o nunca
       existió), arranca en el próximo frame. Failsafe de 6 s. */
    const brandOverlay = document.querySelector('[data-testid="splash-loader"]');
    if (brandOverlay) {
      window.addEventListener('costpro:skip-splash', onBrandSplashDone);
      observer = new MutationObserver(() => {
        if (!document.querySelector('[data-testid="splash-loader"]')) {
          startCounting();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      timersRef.current.push(setTimeout(startCounting, 40));
    }
    timersRef.current.push(setTimeout(startCounting, FALLBACK_WAIT_MS));

    window.addEventListener('keydown', onSkip);
    window.addEventListener('pointerdown', onSkip);

    return clearAll;
  }, []);

  if (phase === 'idle') return null;

  const shown = String(Math.round(value)).padStart(3, '0');
  const exiting = phase === 'exiting';

  return (
    <div
      data-testid="adn-splash"
      role="status"
      aria-label="Cargando ADNegocio"
      className="adn-splash"
      style={{
        transform: exiting ? 'translate3d(0, -100%, 0)' : 'translate3d(0, 0, 0)',
        transition: exiting ? `transform ${EXIT_MS}ms cubic-bezier(0.83, 0, 0.17, 1)` : undefined,
      }}
    >
      {/* Línea neón que barre con el borde inferior del panel */}
      <span
        className="adn-splash-sweepline"
        style={{
          opacity: exiting ? 1 : 0,
          transition: exiting ? 'opacity 120ms linear' : undefined,
        }}
        aria-hidden="true"
      />

      <div
        aria-hidden="true"
        className="relative z-[1] flex flex-col items-center gap-[clamp(18px,3.4svh,34px)]"
        style={{
          opacity: exiting ? 0 : 1,
          transform: exiting ? 'scale(1.07)' : 'scale(1)',
          transition: 'opacity 320ms ease, transform 320ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      >
        {/* Dígito protagonista con ecos fantasma (profundidad) */}
        <div className="relative grid place-items-center">
          <div className="adn-splash-echo" style={{ filter: 'blur(10px)', opacity: 0.16, transform: 'scale(1.045)' }}>
            <span className="adn-splash-number">{shown}</span>
          </div>
          <div className="adn-splash-echo" style={{ filter: 'blur(22px)', opacity: 0.09, transform: 'scale(1.1)' }}>
            <span className="adn-splash-number">{shown}</span>
          </div>
          <span className="adn-splash-number relative">{shown}</span>
        </div>

        {/* Hairline de progreso */}
        <div className="adn-splash-hairline">
          <i style={{ transform: `scaleX(${(value / 100).toFixed(4)})` }} />
        </div>

        <p className="adn-splash-label">Iniciando el núcleo</p>
      </div>
    </div>
  );
}
