'use client';

/**
 * AdnHeroStage — ESCENA PARALLAX MULTICAPA del hero (Fase 4 de la misión).
 * ============================================================================
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001.
 *
 * CONCEPTO — «EL NÚCLEO EN SU ESCENA» (docs/audits/
 * adnegocio-landing-cinematic-experience-001/ART_DIRECTION.md):
 * el NÚCLEO ADN (AdnHeroScene, intacto) flota dentro de una composición con
 * profundidad real construida con las imágenes de referencia de la misión:
 *
 *   PLANO PROFUNDO   · arcos orbitales barriendo el fondo (arco-fondo.webp,
 *                      blend screen) — el "sistema" que envuelve al núcleo.
 *   ATMÓSFERA        · polvo de luz en canvas (deriva lenta + repulsión de
 *                      cursor, como el #dust del HTML de referencia).
 *   PRIMER PLANO     · obsidiana con rim-light verde en las dos esquinas
 *                      inferiores (rocas-izq/der.webp) — el plano MÁS
 *                      cercano, el que más se mueve.
 *
 * MÓVIL (<768px, sin WebGL): la alternativa ligera deja de ser un orbe
 * estático y pasa a ser la COMPOSICIÓN COMPLETA en 2D dentro del contenedor
 * hero-3d-fallback de HeroSection (podio + N de cristal + órbitas pintadas).
 * El chunk de three.js ni siquiera se descarga (gate existente intacto).
 *
 * MOTOR DE PARALLAX:
 *   · Cursor (solo hover:hover + pointer:fine y sin reduced-motion): rAF con
 *     lerp (equivalente a gsap.quickTo del HTML de referencia, sin GSAP aquí),
 *     capas con data-depth; pausado cuando el hero no está en pantalla.
 *   · Scroll: en modo flujo, useScroll del propio hero (push-in de cámara:
 *     arcos escala 1→1.16 y rocas 1→1.22 mientras el contenido sale). En modo
 *     cine, el MISMO mapa lo gobierna exitProgress (MotionValue del corredor
 *     del Acto 1 — mismo puente que AdnHeroScene). Solo transform/opacity.
 *
 * RENDIMIENTO Y A11Y:
 *   · Todo decorativo: aria-hidden, alt vacío, sin captura de rueda ni
 *     bloqueo de scroll; sin Math.random en render (hidratación estable).
 *   · prefers-reduced-motion: composición estática y VISIBLE (sin flotación,
 *     sin parallax de cursor, sin canvas de polvo); el scroll nativo retira
 *     la escena. Las imágenes siguen presentes (no dependen del movimiento).
 *   · will-change acotado a transform en las capas animadas.
 * ============================================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';

interface AdnHeroStageProps {
  /** Modo cine: progreso de salida del Acto 1 (0→1). Ausente en modo flujo. */
  exitProgress?: MotionValue<number> | null;
}

/** Profundidades del parallax de cursor (px máx. por unidad normalizada).
 *  003 · FASE 5: primera plano más separado del profundo (arcos −8 fijos;
 *  rocas +16/+21) — sandwich más legible sin desplazamientos excesivos. */
const DEPTH_ARC = -8;
const DEPTH_ROCK_L = 16;
const DEPTH_ROCK_R = 21;

export default function AdnHeroStage({ exitProgress }: AdnHeroStageProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const arcRef = useRef<HTMLDivElement>(null);
  const rockLRef = useRef<HTMLDivElement>(null);
  const rockRRef = useRef<HTMLDivElement>(null);
  const dustCanvasRef = useRef<HTMLCanvasElement>(null);

  const [reduceMotion, setReduceMotion] = useState(false);
  const [finePointer, setFinePointer] = useState(false);

  // Gates reactivos de dispositivo (mismo patrón que AdnHeroScene).
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mqFine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => {
      setReduceMotion(mqReduce.matches);
      setFinePointer(mqFine.matches);
    };
    update();
    mqReduce.addEventListener('change', update);
    mqFine.addEventListener('change', update);
    return () => {
      mqReduce.removeEventListener('change', update);
      mqFine.removeEventListener('change', update);
    };
  }, []);

  // Regla de hooks: useScroll SIEMPRE se llama; en modo cine su valor queda
  // sustituido por exitProgress (misma interfaz MotionValue<number>).
  const flowProgress = useScroll({
    target: wrapperRef,
    offset: ['start start', 'end start'],
  });
  const progress: MotionValue<number> = exitProgress ?? flowProgress.scrollYProgress;

  /* ── Push-in de cámara por scroll/cine (solo transform) ──
     Los planos PROFUNDOS crecen despacio; el PRIMER PLANO corre más (como en
     el HTML de referencia: escala 2.6 en el logo, 1.9 en la roca cercana). */
  const arcScale = useTransform(progress, [0, 1], [1, 1.16]);
  const arcY = useTransform(progress, [0, 1], ['0%', '-8%']);
  const arcOpacity = useTransform(progress, [0, 0.9], [1, 0.25]);
  const rockScale = useTransform(progress, [0, 1], [1, 1.22]);
  const rockY = useTransform(progress, [0, 1], ['0%', '7%']);
  const dustOpacity = useTransform(progress, [0, 0.75], [1, 0]);
  const dustY = useTransform(progress, [0, 1], ['0%', '-10%']);

  /* ── Parallax de cursor: rAF + lerp POR CAPA (data-depth) ──
     003 · FASE 5: inercia diferenciada — los planos profundos responden
     perezosos (lerp 0.04), el primer plano responde vivo (0.07). La
     diferencia de CARÁCTER (no solo de magnitud) hace la profundidad
     orgánica: «no todas las capas se mueven de la misma forma». */
  useEffect(() => {
    if (reduceMotion || !finePointer) return;
    const candidates: Array<{ el: HTMLElement | null; depth: number; lerp: number }> = [
      { el: arcRef.current, depth: DEPTH_ARC, lerp: 0.04 },
      { el: rockLRef.current, depth: DEPTH_ROCK_L, lerp: 0.07 },
      { el: rockRRef.current, depth: DEPTH_ROCK_R, lerp: 0.07 },
    ];
    const layers = candidates
      .filter((l): l is { el: HTMLElement; depth: number; lerp: number } => !!l.el)
      .map((l) => ({ ...l, cur: { x: 0, y: 0 } }));
    if (layers.length === 0) return;

    let raf = 0;
    let running = true;
    let tx = 0; // objetivo normalizado -0.5..0.5
    let ty = 0;

    const onMove = (e: PointerEvent) => {
      tx = e.clientX / window.innerWidth - 0.5;
      ty = e.clientY / window.innerHeight - 0.5;
    };
    const tick = () => {
      if (!running) return;
      for (const l of layers) {
        l.cur.x += (tx - l.cur.x) * l.lerp;
        l.cur.y += (ty - l.cur.y) * l.lerp;
        // los planos cercanos se desplazan CON el cursor y en sentido opuesto
        // los profundos (profundidad negativa) — sandwich de profundidad
        l.el.style.transform = `translate3d(${(l.cur.x * l.depth * 2).toFixed(2)}px, ${(l.cur.y * l.depth).toFixed(2)}px, 0)`;
      }
      raf = requestAnimationFrame(tick);
    };

    // Pausa fuera de pantalla (el hero remonta poco, pero el coste es cero).
    let inView = true;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((en) => en.isIntersecting);
        if (visible && !inView) {
          inView = true;
          raf = requestAnimationFrame(tick);
        } else if (!visible && inView) {
          inView = false;
          cancelAnimationFrame(raf);
        }
      },
      { threshold: 0.02 },
    );
    if (wrapperRef.current) io.observe(wrapperRef.current);

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    function onVis() {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (inView) {
        running = true;
        raf = requestAnimationFrame(tick);
      }
    }
    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVis);
      io.disconnect();
    };
  }, [reduceMotion, finePointer]);

  /* ── Polvo de luz: canvas rAF, pausado fuera de pantalla / pestaña oculta ── */
  useEffect(() => {
    if (reduceMotion) return; // reduced-motion: sin polvo (composición estática)
    const canvas = dustCanvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isMobile = window.matchMedia('(max-width: 767px)').matches;
    const COUNT = isMobile ? 32 : 54;
    // Seed determinista (sin Math.random en render — se genera aquí, en efecto)
    let seed = 20261215;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };

    let W = 0;
    let H = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    type P = { x: number; y: number; r: number; s: number; a: number; vx: number; vy: number; drift: number };
    const parts: P[] = Array.from({ length: COUNT }, () => ({
      x: rand(),
      y: rand(),
      r: rand() * 1.6 + 0.5,
      s: rand() * 0.00042 + 0.00009,
      a: rand() * 0.5 + 0.16,
      vx: 0,
      vy: 0,
      drift: rand() * 0.00014 + 0.00003,
    }));

    let mx = -9999;
    let my = -9999;
    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      mx = e.clientX - rect.left;
      my = e.clientY - rect.top;
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    let raf = 0;
    let inView = true;
    let running = true;
    const tick = () => {
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.y -= p.s;
        p.x += p.drift * (Math.sin(p.y * 24) * 0.9 + 0.4);
        if (p.y < -0.02) {
          p.y = 1.02;
          p.x = rand();
        }
        const px = p.x * W;
        const py = p.y * H;
        // repulsión suave del cursor (detalle del HTML de referencia)
        const dx = px - mx;
        const dy = py - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < 20000) {
          const f = (1 - d2 / 20000) * 0.012;
          p.vx += dx * f * 0.01;
          p.vy += dy * f * 0.01;
        }
        p.x += (p.vx * 60) / Math.max(W, 1);
        p.y += (p.vy * 60) / Math.max(H, 1);
        p.vx *= 0.93;
        p.vy *= 0.93;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(120, 255, 175, ${p.a.toFixed(3)})`;
        ctx.shadowColor = 'rgba(0, 255, 102, 0.9)';
        ctx.shadowBlur = 9;
        ctx.fill();
      }
      if (running && inView) raf = requestAnimationFrame(tick);
    };

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((en) => en.isIntersecting);
        if (visible && !inView) {
          inView = true;
          if (running && !document.hidden) raf = requestAnimationFrame(tick);
        } else if (!visible && inView) {
          inView = false;
          cancelAnimationFrame(raf);
        }
      },
      { threshold: 0.02 },
    );
    io.observe(wrapper);

    const onVis = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else if (inView) {
        raf = requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVis);
      io.disconnect();
    };
  }, [reduceMotion]);

  /* Ofertas de imagen compartidas (decorativas, aria-hidden, alt vacío). */
  const imgCommon = useMemo(
    () => ({ draggable: false, unoptimized: false, loading: 'eager' as const, alt: '' }),
    [],
  );

  return (
    <div
      ref={wrapperRef}
      data-testid="adn-hero-stage"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* ── PLANO PROFUNDO: arcos orbitales barriendo el fondo ──
          Doble nodo: framer-motion anima el scroll (scale/y/opacity) sobre el
          nodo exterior; el parallax de cursor (rAF + lerp) escribe transform
          en el nodo INTERIOR — los dos motores nunca pisan el mismo style. */}
      <motion.div
        className="absolute inset-0"
        style={reduceMotion ? undefined : { scale: arcScale, y: arcY, opacity: arcOpacity }}
      >
        {/* 003 · FASE 5 (H3) — contraluz del núcleo: resplandor propio del
            escenario DETRÁS de la moneda 3D. La silueta del disco gana un
            borde luminoso que la separa del negro sin tocar AdnCoreIdentity
            (compartido con dashboard/screensaver). Luz ambiental lejana:
            estática, sin parallax propio. */}
        <div
          className="absolute left-1/2 top-[20%] h-[52%] w-[58%] -translate-x-1/2"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(0,255,102,0.11) 0%, rgba(34,197,94,0.045) 46%, transparent 72%)',
            filter: 'blur(44px)',
          }}
        />
        <div ref={arcRef} data-depth={DEPTH_ARC} className="absolute inset-0 will-change-transform">
          <div className="absolute left-1/2 top-[16%] w-[142%] max-w-none -translate-x-1/2 opacity-[0.45] [@media(max-width:767px)]:top-[18%] [@media(max-width:767px)]:w-[170%] [@media(max-width:767px)]:opacity-[0.5]">
            <div className="adn-cine-float-soft">
              <Image
                {...imgCommon}
                src="/landing/hero/arco-fondo.webp"
                width={1200}
                height={675}
                sizes="140vw"
                className="h-auto w-full"
                style={{ mixBlendMode: 'screen' }}
              />
            </div>
          </div>
        </div>
      </motion.div>

      {/* ── PRIMER PLANO + ATMÓSFERA (z-2: por ENCIMA del núcleo 3D (z-0) y de
          la viñeta (auto) — el sandwich de profundidad completa) ── */}
      <div className="absolute inset-0 z-[2]">
        {/* Polvo de luz (canvas) */}
        <motion.div
          className="absolute inset-0"
          style={reduceMotion ? undefined : { opacity: dustOpacity, y: dustY }}
        >
          <canvas ref={dustCanvasRef} className="adn-cine-dust" />
        </motion.div>

        {/* Obsidiana con rim-light (esquinas inferiores) — el plano MÁS cercano */}
        <motion.div
          className="absolute bottom-0 left-0"
          style={reduceMotion ? undefined : { scale: rockScale, y: rockY }}
        >
          <div
            ref={rockLRef}
            data-depth={DEPTH_ROCK_L}
            className="w-[46vw] max-w-[680px] will-change-transform [@media(max-width:767px)]:w-[62vw]"
          >
            <Image
              {...imgCommon}
              src="/landing/hero/rocas-izq.webp"
              width={752}
              height={756}
              sizes="(max-width: 767px) 62vw, 46vw"
              className="h-auto w-full opacity-[0.92]"
            />
          </div>
        </motion.div>
        <motion.div
          className="absolute bottom-0 right-0"
          style={reduceMotion ? undefined : { scale: rockScale, y: rockY }}
        >
          <div
            ref={rockRRef}
            data-depth={DEPTH_ROCK_R}
            className="w-[44vw] max-w-[660px] will-change-transform [@media(max-width:767px)]:w-[58vw]"
          >
            <Image
              {...imgCommon}
              src="/landing/hero/rocas-der.webp"
              width={807}
              height={756}
              sizes="(max-width: 767px) 58vw, 44vw"
              className="h-auto w-full opacity-[0.92]"
            />
          </div>
        </motion.div>
      </div>
    </div>
  );
}

/**
 * AdnHeroStageMobile — COMPOSICIÓN 2D COMPLETA para <768px (sin WebGL).
 * Vive DENTRO del contenedor data-testid="hero-3d-fallback" de HeroSection
 * (el contrato del fallback se mantiene: mismo testid, md:hidden).
 * Podio + N de cristal + arcos orbitales + resplandor, con flotación idle y
 * depth para el sandwich de profundidad junto a las rocas de AdnHeroStage.
 */
const MOBILE_DEPTH_PODIUM = 8;
const MOBILE_DEPTH_N = 14;
const MOBILE_DEPTH_ARC = -6;

/* 003 · FASE 5: inercia por plano — el mismo carácter diferenciado que
   escritorio (profundo perezoso, cercano vivo). */
const MOBILE_LERP_ARC = 0.04;
const MOBILE_LERP_PODIUM = 0.06;
const MOBILE_LERP_N = 0.08;

export function AdnHeroStageMobile() {
  const rootRef = useRef<HTMLDivElement>(null);
  const podiumRef = useRef<HTMLDivElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const arcMobileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const mobileCandidates: Array<{ el: HTMLElement | null; depth: number; lerp: number }> = [
      { el: podiumRef.current, depth: MOBILE_DEPTH_PODIUM, lerp: MOBILE_LERP_PODIUM },
      { el: coreRef.current, depth: MOBILE_DEPTH_N, lerp: MOBILE_LERP_N },
      { el: arcMobileRef.current, depth: MOBILE_DEPTH_ARC, lerp: MOBILE_LERP_ARC },
    ];
    const layers = mobileCandidates
      .filter((l): l is { el: HTMLElement; depth: number; lerp: number } => !!l.el)
      .map((l) => ({ ...l, cur: { x: 0, y: 0 } }));
    if (layers.length === 0) return;

    let raf = 0;
    let tx = 0;
    let ty = 0;
    const onMove = (e: PointerEvent) => {
      tx = e.clientX / window.innerWidth - 0.5;
      ty = e.clientY / window.innerHeight - 0.5;
    };
    const tick = () => {
      for (const l of layers) {
        l.cur.x += (tx - l.cur.x) * l.lerp;
        l.cur.y += (ty - l.cur.y) * l.lerp;
        l.el.style.transform = `translate3d(${(l.cur.x * l.depth * 2).toFixed(2)}px, ${(l.cur.y * l.depth).toFixed(2)}px, 0)`;
      }
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
    };
  }, []);

  return (
    <div ref={rootRef} className="absolute inset-0" aria-hidden="true">
      {/* Resplandor base (el suelo del escenario) */}
      <div
        className="adn-cine-glow-breathe absolute inset-x-0 bottom-[-6%] mx-auto h-[42%] w-[120%]"
        style={{
          background: 'radial-gradient(ellipse at center, rgba(0,255,102,0.13) 0%, rgba(34,197,94,0.05) 45%, transparent 72%)',
          filter: 'blur(46px)',
        }}
      />

      {/* Halo propio del núcleo — lo ancla al escenario y separa el N del fondo.
          003 · FASE 7: presencia reforzada (el N debe dominar su tercio). */}
      <div
        className="absolute left-1/2 top-[20%] h-[40%] w-[90%] -translate-x-1/2"
        style={{
          background: 'radial-gradient(ellipse at center, rgba(0,255,102,0.18) 0%, rgba(34,197,94,0.08) 48%, transparent 72%)',
          filter: 'blur(36px)',
        }}
      />

      {/* Arcos orbitales (mismo plano profundo que escritorio — coherencia).
          003 · FASE 7: algo más contenidos en ancho y algo más presentes —
          leen sin saturar la composición. */}
      <div ref={arcMobileRef} className="absolute left-1/2 top-[18%] w-[150%] max-w-none -translate-x-1/2 will-change-transform">
        <div className="opacity-[0.55]">
        <Image
          src="/landing/hero/arco-fondo.webp"
          alt=""
          aria-hidden="true"
          draggable={false}
          width={1200}
          height={675}
          sizes="170vw"
          loading="eager"
          className="h-auto w-full"
          style={{ mixBlendMode: 'screen' }}
        />
        </div>
      </div>

      {/* N de cristal flotando — SIN blend screen: su cuerpo oscuro debe
          leerse sobre el fondo (screen anulaba los píxeles oscuros).
          003 · FASE 7: presencia reforzada (64 % + drop-shadow más vivo) —
          el protagonista de la composición móvil no compite con el aire. */}
      <div ref={coreRef} className="absolute left-1/2 top-[30%] w-[64%] max-w-[330px] -translate-x-1/2 will-change-transform">
        <div className="adn-cine-float">
          <Image
            src="/landing/hero/nucleo-n.webp"
            alt=""
            aria-hidden="true"
            draggable={false}
            width={900}
            height={506}
            sizes="64vw"
            loading="eager"
            className="h-auto w-full"
            style={{ filter: 'drop-shadow(0 16px 44px rgba(0,255,102,0.38)) drop-shadow(0 3px 16px rgba(0,0,0,0.65))' }}
          />
        </div>
      </div>

      {/* Pedestal neón bajo el núcleo */}
      <div ref={podiumRef} className="absolute bottom-[9%] left-1/2 w-[74%] max-w-[400px] -translate-x-1/2 will-change-transform">
        <Image
          src="/landing/hero/podio-nucleo.webp"
          alt=""
          aria-hidden="true"
          draggable={false}
          width={1100}
          height={618}
          sizes="74vw"
          loading="eager"
          className="h-auto w-full opacity-[0.94]"
        />
      </div>
    </div>
  );
}
