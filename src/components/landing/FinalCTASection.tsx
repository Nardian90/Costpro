"use client";

import { motion } from "framer-motion";
import { useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { MessageCircle } from "lucide-react";
import { BrandWordmark } from "./BrandWordmark";
// ADN-LANDING-CONSISTENCIA-005: CTA principal/secundario del cierre con el
// sistema compartido del landing (el WhatsApp fantasma conserva Button ghost).
import LandingCta from "./LandingCta";

/**
 * FinalCTASection (ADN-BRAND-REBUILD-001 → FINAL-POLISH-004) — cierre del
 * landing (ESCENA 06 · SIEMPRE EN CONTROL):
 *   «Empieza a gestionar tu negocio con ADNegocio.»
 *   Botón para iniciar — única denominación de acceso (Iniciar).
 */

interface FinalCTASectionProps {
  onOpenDemo?: () => void;
  /** Acceso a la plataforma (abre el modal de acceso con pestaña de registro). */
  onSignup?: () => void;
  /** ADN-005: dentro de la escena del Acto 5 el cierre comprime su paso
     vertical (mismo contenido, menos aire) para convivir con el FAQ en un
     viewport sin recortes. */
  compact?: boolean;
}

export default function FinalCTASection({ onOpenDemo, onSignup, compact = false }: FinalCTASectionProps) {
  const prefersReduced = useReducedMotion();
  const noAnim = prefersReduced;

  return (
    <section className={`${compact ? 'py-12 sm:py-14' : 'py-28'} px-4`}>
      <div className={`max-w-2xl mx-auto text-center ${compact ? 'space-y-3' : ''}`}>
        {/* Cierre — llamada a la acción aprobada (misión §5 escena 06) */}
        <motion.p
          initial={noAnim ? false : { opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.05 }}
          className="flex items-center justify-center gap-3 font-mono text-[10px] uppercase tracking-[0.32em] text-white/45 sm:text-[11px]"
        >
          <span className="inline-block h-px w-8 bg-gradient-to-r from-transparent to-[#22c55e]" aria-hidden="true" />
          <span className="text-[#22c55e]">06</span>
          <span>/</span>
          <span>Siempre en control</span>
          <span className="inline-block h-px w-8 bg-gradient-to-l from-transparent to-[#22c55e]" aria-hidden="true" />
        </motion.p>
        <motion.h2
          initial={noAnim ? false : { opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.1 }}
          className={`text-3xl md:text-5xl font-black tracking-tight ${compact ? 'mb-4' : 'mb-6'} leading-[1.08] text-white font-[family-name:var(--font-space-grotesk)]`}
        >
          Empieza a gestionar
          <br />
          tu negocio con
        </motion.h2>

        {/* Marca */}
        <motion.div
          initial={noAnim ? false : { opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.2 }}
          className={`${compact ? 'mb-6' : 'mb-10'}`}
        >
          <BrandWordmark className="text-2xl sm:text-3xl font-bold tracking-tight font-[family-name:var(--font-space-grotesk)]" />
        </motion.div>

        {/* Acceso a la plataforma */}
        <motion.div
          initial={noAnim ? false : { opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.3 }}
          className="flex flex-col sm:flex-row gap-4 justify-center"
        >
          {/* Acceso principal — denominación ÚNICA (Iniciar, misión §4.4).
              CONSISTENCIA-005: sistema LandingCta compartido (md = 46px,
              sombra contenida, sin overrides ad-hoc). */}
          <LandingCta
            variant="primary"
            size="md"
            onClick={onSignup}
            className="w-full sm:w-auto"
          >
            Iniciar
          </LandingCta>

          {/* Secundario — conocer el producto sin registro */}
          <LandingCta
            variant="secondary"
            size="md"
            onClick={onOpenDemo}
            className="w-full sm:w-auto"
          >
            <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            Ver la demostración
          </LandingCta>
        </motion.div>

        {/* WhatsApp fallback */}
        <motion.div
          initial={noAnim ? false : { opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.5 }}
          className="mt-8 flex flex-col items-center gap-2"
        >
          <p className="text-xs text-white/30">
            ¿Prefieres hablar antes de registrarte?
          </p>
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="text-white/40 hover:text-white/70 hover:bg-white/[0.04]"
          >
            <a
              href="https://wa.me/5353183215"
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageCircle className="w-4 h-4 mr-2" />
              Escribir por WhatsApp
            </a>
          </Button>
          <p className="text-xs text-white/20 mt-2">
            Respondemos en menos de 24h · Lunes a sábado
          </p>
        </motion.div>
      </div>
    </section>
  );
}
