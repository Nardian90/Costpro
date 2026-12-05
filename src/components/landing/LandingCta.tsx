'use client';

/**
 * LandingCta — ADN-LANDING-CONSISTENCIA-005 (§1/§4)
 * ============================================================================
 * Sistema ÚNICO de botones de acción del landing público.
 *
 * ¿Por qué existe? La auditoría de la misión encontró 6+ implementaciones
 * independientes del mismo CTA (hero 54px con glow pesado, header 38px,
 * FinalCTA 48px con shadow-lg, escenas de cine 46-50px, un botón teal
 * #004d40 fuera de paleta y radios mezclados full/xl). Cada uno con sus
 * propias sombras, hovers y radios → ruido visual y aspecto de plantilla.
 *
 * Decisiones de diseño (misión §1):
 *  · Minimalista y corporativo: pastilla limpia, SIN translate en hover,
 *    SIN glows pesados — una sola sombra esmeralda contenida en el primario.
 *  · Jerarquía clara: `primary` (acción principal: Iniciar / crear cuenta)
 *    sólido esmeralda; `secondary` (acción secundaria: Conocer / demo)
 *    contorno blanco sutil.
 *  · Tres tamaños coherentes: sm 38px (header y fichas compactas),
 *    md 46px (CTAs de sección/escenas), lg 48px (CTAs del hero).
 *  · Estados completos: hover (color + sombra), active (prensado, tono más
 *    profundo), focus-visible (ring esmeralda/blanco con offset), disabled
 *    (opacidad 40 + sin sombra + inerte).
 *  · Accesibilidad: área táctil ≥ 38px (los controles de navegación móvil
 *    mantienen sus 44px propios), contraste AA sobre #05070A, focus ring
 *    siempre visible, motion-reduce sin transform.
 *  · Elemento correcto: <button> por defecto; <a> con `href` (los enlaces
 *    reales — /gaceta, /fc/ con interceptación — conservan su semántica,
 *    handlers y crawlers).
 * ============================================================================
 */

import React from 'react';
import Link from 'next/link';

export type LandingCtaVariant = 'primary' | 'secondary';
export type LandingCtaSize = 'sm' | 'md' | 'lg';

const BASE = [
  'group inline-flex select-none items-center justify-center gap-2',
  'rounded-full tracking-tight whitespace-nowrap',
  'transition-all duration-200 motion-reduce:transform-none',
  'outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05070A]',
  'disabled:pointer-events-none disabled:opacity-40 disabled:shadow-none',
].join(' ');

const VARIANT: Record<LandingCtaVariant, string> = {
  primary: [
    'bg-[#22c55e] font-bold text-[#05070A]',
    'shadow-[0_2px_14px_rgba(34,197,94,0.20)]',
    'hover:bg-[#4ade80] hover:shadow-[0_4px_20px_rgba(34,197,94,0.28)]',
    'active:bg-[#16a34a] active:shadow-[0_1px_8px_rgba(34,197,94,0.16)]',
    'focus-visible:ring-[#22c55e]/70',
  ].join(' '),
  secondary: [
    'border border-white/[0.14] bg-transparent font-semibold text-white/85',
    'hover:border-white/[0.26] hover:bg-white/[0.05] hover:text-white',
    'active:bg-white/[0.08]',
    'focus-visible:ring-white/50',
  ].join(' '),
};

const SIZE: Record<LandingCtaSize, string> = {
  sm: 'min-h-[38px] px-5 text-[13px]',
  md: 'min-h-[46px] px-7 text-sm',
  lg: 'min-h-[48px] px-8 text-sm',
};

export interface LandingCtaProps {
  /** `primary` = acción principal (sólido esmeralda) · `secondary` = contorno. */
  variant?: LandingCtaVariant;
  /** sm 38px (header) · md 46px (secciones/escenas) · lg 48px (hero). */
  size?: LandingCtaSize;
  /** Si se define, renderiza <a> (semántica de enlace real conservada). */
  href?: string;
  target?: string;
  rel?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  testId?: string;
  ariaLabel?: string;
  /** Accesibilidad: referencia externa a título/descripción (precede a ariaLabel). */
  labelledBy?: string;
  describedBy?: string;
  title?: string;
  onClick?: (e: React.MouseEvent<HTMLElement>) => void;
  children: React.ReactNode;
}

/* href interno (p. ej. /gaceta, /fc/) → next/link (navegación client-side
   idéntica a la que tenían estos CTAs); el resto → <a> plano. */
function isInternal(href: string): boolean {
  return href.startsWith('/');
}

export default function LandingCta({
  variant = 'primary',
  size = 'md',
  href,
  target,
  rel,
  type = 'button',
  disabled,
  className,
  testId,
  ariaLabel,
  labelledBy,
  describedBy,
  title,
  onClick,
  children,
}: LandingCtaProps) {
  const classes = [BASE, VARIANT[variant], SIZE[size], className].filter(Boolean).join(' ');
  /* aria-labelledby/describedby tienen precedencia sobre aria-label cuando
     existen (patrón del CTA de NovedadesCard: título + descripción de la tarjeta). */
  const aria = labelledBy ? { 'aria-labelledby': labelledBy } : ariaLabel ? { 'aria-label': ariaLabel } : {};
  const ariaDesc = describedBy ? { 'aria-describedby': describedBy } : {};

  if (href) {
    if (isInternal(href)) {
      return (
        <Link
          href={href}
          onClick={onClick}
          className={classes}
          data-testid={testId}
          {...aria}
          {...ariaDesc}
          title={title}
        >
          {children}
        </Link>
      );
    }
    return (
      <a
        href={href}
        target={target}
        rel={rel}
        onClick={onClick}
        className={classes}
        data-testid={testId}
        {...aria}
        {...ariaDesc}
        title={title}
      >
        {children}
      </a>
    );
  }

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={classes}
      data-testid={testId}
      {...aria}
      {...ariaDesc}
      title={title}
    >
      {children}
    </button>
  );
}
