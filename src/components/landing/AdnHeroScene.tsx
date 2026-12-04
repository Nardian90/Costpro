'use client';

/**
 * ADN-UX-3D-INTEGRATION-001 — Firma 3D del hero del landing (capa profunda).
 *
 * DECISIÓN DE DISEÑO (misión FASE 2): la bienvenida 3D deja de ser una valla
 * a pantalla completa con botón COMENZAR (AdnBrandIntro, retirado) y pasa a
 * ser LA CAPA DE FONDO del propio hero del landing — una sola experiencia:
 * el visitante llega directamente al contenido real y el NÚCLEO ADN le da
 * identidad y profundidad desde el primer frame.
 *
 * TRANSICIÓN POR SCROLL (misión §2.A — sin bloqueos ni saltos):
 *   · Modo cine (escritorio, ActStage fijado): la recesión la gobierna
 *     `exitProgress` (MotionValue 0→1 del corredor del Acto 1 que ya existe
 *     en la coreografía GSAP) — el núcleo asciende, se reduce y se apaga
 *     sincronizado con el resto de la escena.
 *   · Modo flujo (móvil/tablet/reduced-motion/fallo): `useScroll` sobre el
 *     propio hero — mismo mapa de valores ligado al gesto nativo.
 *   · Ambos casos: SOLO transform/opacity (GPU), sin bloquear el scroll ni
 *     capturar rueda — el usuario puede salir del hero con un gesto normal.
 *
 * GATE DE RENDIMIENTO MÓVIL (misión §4): el canvas 3D SOLO se monta en
 * viewports ≥768px (matchMedia reactivo). En móvil la alternativa ligera
 * son las capas ya existentes del hero (retícula, halos, partículas) — el
 * chunk de three.js ni siquiera se descarga. Sin WebGL, AdnCoreIdentity en
 * modo `ambient` degrada a NADA (sin emblema que compita con el contenido).
 *
 * `prefers-reduced-motion`: sin animación de recesión (presencia estática;
 * el scroll natural la retira) y la escena dibuja un solo frame.
 */

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';
// Loader compartido (lazy.ts) — un solo chunk de three.js para landing,
// dashboard y screensaver (lección ADNEGOCIO-DATA-PERF-002).
import { loadAdnCoreIdentity } from '@/components/views/terminal/views/dashboard/lazy';

const AdnCoreIdentity = dynamic(() => loadAdnCoreIdentity().then((m) => m.default), {
  ssr: false,
  loading: () => null,
});

/** Umbral de viewport para montar el 3D (móvil → alternativa ligera). */
const DESKTOP_QUERY = '(min-width: 768px)';

/**
 * Composición de la firma dentro del hero.
 * ADN-LANDING-LOCK-002 (§3.1): con la primera presentación MINIMALISTA (solo
 * marca + Iniciar + Conocer), el NÚCLEO ADN es el PROTAGONISTA visual: centrado
 * y a escala completa (antes se contenía a 0.8 y se desplazaba a la derecha
 * para dejar sitio a la columna editorial, que ya no existe en esta vista).
 * Porcentajes → responsive en todo el rango ≥768px.
 */
const HERO_PLACEMENT = 'translate3d(0%, 0%, 0) scale(1)';

interface AdnHeroSceneProps {
  /** Modo cine: progreso de salida del Acto 1 (0→1). Ausente en modo flujo. */
  exitProgress?: MotionValue<number> | null;
}

export default function AdnHeroScene({ exitProgress }: AdnHeroSceneProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);

  // Gates de dispositivo (reactivos): viewport y preferencia de movimiento.
  // Entornos sin matchMedia (jsdom): no hay signal → el 3D no se monta
  // (alternativa ligera — comportamiento seguro por defecto).
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mqDesktop = window.matchMedia(DESKTOP_QUERY);
    const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      setEnabled(mqDesktop.matches);
      setReduceMotion(mqReduce.matches);
    };
    update();
    mqDesktop.addEventListener('change', update);
    mqReduce.addEventListener('change', update);
    return () => {
      mqDesktop.removeEventListener('change', update);
      mqReduce.removeEventListener('change', update);
    };
  }, []);

  // Regla de hooks: useScroll SIEMPRE se llama; en modo cine su valor queda
  // sustituido por exitProgress (misma interfaz MotionValue<number>).
  const flowProgress = useScroll({
    target: wrapperRef,
    offset: ['start start', 'end start'],
  });
  const progress: MotionValue<number> = exitProgress ?? flowProgress.scrollYProgress;

  // Recesión elegante: asciende, se reduce y se apaga (solo transform/opacity).
  const opacity = useTransform(progress, [0, 0.85], [1, 0]);
  const translateY = useTransform(progress, [0, 1], ['0%', '-32%']);
  const scale = useTransform(progress, [0, 1], [1, 0.8]);

  return (
    <div
      ref={wrapperRef}
      data-testid="adn-hero-scene"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      {enabled && (
        /* MISIÓN ADN-ENTRADA-BLOQUEO-001 §1/§2 — entrada de identidad: UN fade-in
           único y discreto del wrapper (0→1, 0.9s); la INTENSIDAD BASE (0.45) y
           la máscara viven en el div interior, sin pelear con el MotionValue.
           El hero no remonta entre secciones: la entrada no se repite al navegar.
           Reduced-motion: presencia estática inmediata (sin animación). */
        <motion.div
          className="absolute inset-0"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.05, duration: 0.9, ease: 'easeOut' }}
        >
          <div
            className="absolute inset-0"
            style={{
              // ADN-LANDING-LOCK-002 (§3.1): intensidad de PROTAGONISTA — el
              // núcleo es la primera impresión (antes 0.45, subordinado al
              // texto editorial que ya no vive en esta vista).
              opacity: 0.85,
              maskImage:
                'radial-gradient(ellipse 95% 88% at 50% 50%, black 60%, transparent 100%)',
              WebkitMaskImage:
                'radial-gradient(ellipse 95% 88% at 50% 50%, black 60%, transparent 100%)',
            }}
          >
            {reduceMotion ? (
              /* Reduced-motion: presencia estática — el scroll natural la retira
                 de la vista sin coreografía añadida. */
              <div className="h-full w-full" style={{ transform: HERO_PLACEMENT }}>
                <AdnCoreIdentity mode="ambient" stage className="h-full w-full" />
              </div>
            ) : (
              <motion.div
                data-testid="adn-hero-scene-motion"
                style={{ opacity, y: translateY, scale }}
                className="h-full w-full"
              >
                <div className="h-full w-full" style={{ transform: HERO_PLACEMENT }}>
                  {/* MISIÓN FINAL-POLISH-004 (§3.1): el núcleo se apoya en su
                      plataforma metálica con aros esmeralda — integración
                      modelo↔escenario, no pieza aislada flotando. */}
                  <AdnCoreIdentity mode="ambient" stage className="h-full w-full" />
                </div>
              </motion.div>
            )}
          </div>
        </motion.div>
      )}
    </div>
  );
}
