'use client';

/**
 * FloatingElements — elementos flotantes de ASISTENCIA (misión §3.4)
 * ============================================================================
 * MISIÓN LANDING-EXPERIENCE-FINAL-POLISH-004: el hero y el recorrido llevan
 * la MENOR cantidad posible de elementos adicionales — solo lo que cumple una
 * función real de navegación o asistencia:
 *   · Volver arriba (con anillo de progreso REAL — §6: el indicador refleja
 *     el progreso verdadero del landing).
 *   · WhatsApp (contacto real wa.me — SECUNDARIO: tamaño reducido, sin
 *     competir con la navegación).
 *   · Volver a Funcionalidades (solo en flujo, cuando se pasó de largo).
 *   · Atajos de teclado (?).
 * RETIRADOS en esta misión: el FAB «+» de acciones rápidas (duplicaba CTAs
 * comerciales — Plan Free / Ver Demo / Contactar — que ya viven en su escena)
 * y el widget de chat simulado (código muerto: ningún control lo abría y sus
 * respuestas eran placeholders — mandato «sin promesas sin soporte real»).
 * ============================================================================
 */

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import {
  ArrowUp, Zap, Keyboard,
} from 'lucide-react';
import { ConfettiBurst } from './animations';

export interface FloatingElementsProps {
  showScrollTop: boolean;
  scrollProgress: number;
  showBackToFeatures: boolean;
  showConfetti: boolean;
  mounted: boolean;
  smoothScrollToTop: () => void;
  setShowShortcutsModal: (v: boolean) => void;
  scrollToSection: (idx: number) => void;
  featuresRef: React.RefObject<HTMLDivElement | null>;
  /* ADN-LANDING-LOCK-002 (§5): navegación canónica — el FAB «Volver a
     Funciones» delega en el orquestador (gotoChapter en cine / scrollIntoView
     por id en flujo). El scrollIntoView directo es no-op sobre el escenario
     pineado del modo cine. */
  onNavigate?: (sectionIdx: number) => void;
}

export default function FloatingElements({
  showScrollTop,
  scrollProgress,
  showBackToFeatures,
  showConfetti,
  mounted,
  smoothScrollToTop,
  setShowShortcutsModal,
  scrollToSection,
  featuresRef,
  onNavigate,
}: FloatingElementsProps) {
  return (
    <>
      {/* ─── Floating Back to Top button with Progress Ring & Percentage ─── */}
      <ConfettiBurst active={showConfetti} />
      <AnimatePresence>
        {showScrollTop && (
          <motion.button
            initial={{ opacity: 0, scale: 0.6, y: 20 }}
            animate={{ opacity: 1, scale: [0.6, 1.15, 1], y: 0 }}
            exit={{ opacity: 0, scale: 0.6, y: 20 }}
            transition={{ duration: 0.5, ease: 'easeOut', times: [0, 0.5, 1] }}
            onClick={() => {
              smoothScrollToTop();
              if (scrollProgress > 90) {
                setTimeout(() => { toast.success('¡Bienvenido de nuevo!'); }, 500);
              }
            }}
            className="fixed bottom-6 right-6 z-[60] w-12 h-12 rounded-full bg-primary/90 text-white shadow-lg shadow-primary/20 hover:bg-primary hover:shadow-xl hover:shadow-primary/30 transition-all duration-300 flex flex-col items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring group"
            aria-label={`Volver arriba - ${Math.round(scrollProgress)}%`}
          >
            <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 48 48">
              <circle cx="24" cy="24" r="21" fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="2.5" />
              <circle
                cx="24" cy="24" r="21" fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="2.5" strokeLinecap="round"
                strokeDasharray={`${2 * Math.PI * 21}`}
                strokeDashoffset={`${2 * Math.PI * 21 * (1 - scrollProgress / 100)}`}
                className="transition-[stroke-dashoffset] duration-150 ease-out"
              />
            </svg>
            <ArrowUp className="w-4 h-4 relative z-10 mb-px" strokeWidth={2.5} />
            <span className="relative z-10 text-[9px] font-bold leading-none tabular-nums">{Math.round(scrollProgress)}%</span>
            {/* Enhanced Tooltip */}
            <span className="absolute bottom-full right-0 mb-3 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111827] text-foreground text-[11px] font-medium shadow-xl border border-border whitespace-nowrap opacity-0 group-hover:opacity-100 transition-all duration-200 pointer-events-none flex items-center gap-1.5">
              <ArrowUp className="w-3 h-3 text-[#22c55e]" />
              <span>Volver arriba</span>
              <span className="absolute top-full right-4 w-0 h-0 border-l-4 border-r-4 border-t-4 border-l-transparent border-r-transparent border-t-white dark:border-t-[#111827]" />
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* ─── WhatsApp directo — contacto REAL secundario (misión §3.4):
          tamaño reducido (w-10), posición discreta, sin pulso comercial.
          F5 histórico: abre wa.me/5353183215, no un modal. ─── */}
      <motion.a
        href="https://wa.me/5353183215"
        target="_blank"
        rel="noopener noreferrer"
        className="fixed bottom-[4.6rem] right-6 z-[60] w-10 h-10 rounded-full bg-[#16a34a] text-white/95 shadow-md shadow-[#16a34a]/20 hover:bg-[#22c55e] hover:shadow-lg hover:shadow-[#22c55e]/30 transition-all duration-300 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring group"
        aria-label="Chatear por WhatsApp +53 53183215"
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
      >
        {/* WhatsApp SVG icon */}
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
        </svg>
        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-[#05070A]" aria-hidden="true" />
        {/* Tooltip — la función real del acceso */}
        <span className="absolute bottom-full right-0 mb-3 px-2.5 py-1 rounded-lg bg-[#111827]/95 backdrop-blur-xl border border-white/15 text-[10px] font-medium text-white/80 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none shadow-xl">
          Escríbenos por WhatsApp
          <span className="absolute top-full right-3 w-2 h-2 rotate-45 bg-[#111827]/95 border-r border-b border-white/15" />
        </span>
      </motion.a>

      {/* ─── Back to Features FAB ─── */}
      <AnimatePresence>
        {showBackToFeatures && (
          <motion.button
            initial={{ opacity: 0, x: -20, scale: 0.8 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -20, scale: 0.8 }}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            onClick={() => { if (onNavigate) onNavigate(2); else featuresRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
            className="fixed bottom-6 left-6 z-40 w-11 h-11 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/[0.12] text-[#22c55e] shadow-lg shadow-black/20 hover:bg-[#22c55e]/15 hover:border-[#22c55e]/30 hover:shadow-xl hover:shadow-[#22c55e]/10 transition-all duration-300 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]/40 group"
            aria-label="Volver a Funciones"
          >
            <Zap className="w-4.5 h-4.5" />
            {/* Tooltip */}
            <span className="absolute left-full ml-3 px-2.5 py-1 rounded-lg bg-[#111827]/95 backdrop-blur-xl border border-white/15 text-[10px] font-medium text-white/80 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none shadow-xl">
              Funciones
              <span className="absolute right-full top-1/2 -translate-y-1/2 w-2 h-2 rotate-45 bg-[#111827]/95 border-r border-b border-white/15" />
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* ─── Keyboard Shortcut Hint ─── */}
      {mounted && (
        <button
          onClick={() => setShowShortcutsModal(true)}
          className="fixed bottom-6 left-6 z-40 hidden lg:flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted/60 border border-border/50 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-all group"
          aria-label="Mostrar atajos de teclado"
        >
          <Keyboard className="w-3 h-3" />
          <kbd className="font-mono">?</kbd>
        </button>
      )}
    </>
  );
}
