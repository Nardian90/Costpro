import React from 'react';
import { cn } from '@/lib/utils';
import type { EvidenceGates } from '@/lib/control-center/schema';
import { gateViews, type SignalTone } from '@/lib/control-center/scenario';

/**
 * CENTRO DE CONTROL — Señales visuales compartidas.
 *
 * Los colores provienen de los tokens `--signal-*` de tokens.css (SSoT del
 * design system): puntos, bordes y fondos tenues. El texto usa los colores
 * semánticos del tema para garantizar contraste en light+dark.
 */

const TONE_DOT: Record<SignalTone, string> = {
  ok: 'bg-[var(--signal-ok)]',
  warn: 'bg-[var(--signal-warn)]',
  danger: 'bg-[var(--signal-danger)]',
  idle: 'bg-[var(--signal-idle)]',
  info: 'bg-blue-500',
};

const TONE_CHIP: Record<SignalTone, string> = {
  ok: 'bg-[var(--signal-ok-bg)] border-[var(--signal-ok-border)] text-emerald-600 dark:text-emerald-400',
  warn: 'bg-[var(--signal-warn-bg)] border-[var(--signal-warn-border)] text-amber-600 dark:text-amber-400',
  danger: 'bg-[var(--signal-danger-bg)] border-[var(--signal-danger-border)] text-destructive',
  idle: 'bg-[var(--signal-idle-bg)] border-[var(--signal-idle-border)] text-muted-foreground',
  info: 'bg-blue-500/10 border-blue-500/20 text-blue-600 dark:text-blue-400',
};

/** Punto de señal (indicador de estado, sin texto). */
export function SignalDot({ tone, className }: { tone: SignalTone; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block w-2 h-2 rounded-full shrink-0', TONE_DOT[tone], className)}
    />
  );
}

/** Chip de señal: fondo tenue + borde del token + texto semántico legible. */
export function SignalChip({
  tone,
  children,
  title,
  className,
}: {
  tone: SignalTone;
  children: React.ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[9px] font-black uppercase tracking-widest leading-relaxed',
        TONE_CHIP[tone],
        className
      )}
    >
      <SignalDot tone={tone} />
      {children}
    </span>
  );
}

/**
 * Las 4 puertas de evidencia de una misión, en píldoras compactas.
 * Nada colapsa en un «listo»: cada puerta declara su estado por separado.
 */
export function GatePills({ gates, compact = false }: { gates: EvidenceGates; compact?: boolean }) {
  const views = gateViews(gates);
  const toneClass: Record<string, string> = {
    ok: 'text-emerald-600 dark:text-emerald-400',
    danger: 'text-destructive',
    idle: 'text-muted-foreground',
  };
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', compact && 'gap-x-2')}>
      {views.map((g) => (
        <span
          key={g.key}
          title={`${g.label}: ${g.text}`}
          className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest"
        >
          <SignalDot tone={g.tone} />
          <span className={cn('text-muted-foreground', toneClass[g.tone])}>
            {g.label}: <span className="font-black">{g.text}</span>
          </span>
        </span>
      ))}
    </div>
  );
}

/** Tarjeta «No disponible» honesta para los bloques documentales sin read model. */
export function ReadModelUnavailable({ status }: { status: 'ok' | 'missing' | 'invalid' }) {
  const isInvalid = status === 'invalid';
  return (
    <div role="alert" className="rounded-2xl border border-border/50 bg-card p-5">
      <div className="flex items-start gap-3">
        <SignalDot tone="warn" className="mt-1.5" />
        <div className="text-[11px] font-semibold text-muted-foreground leading-relaxed">
          <span className="font-black uppercase tracking-widest text-foreground">Read model no disponible</span>
          <p className="mt-1">
            {!isInvalid
              ? 'La instantánea documental del centro de control (knowledge/control-center/readmodel.json) no está presente en este despliegue. Las comprobaciones en vivo siguen operativas; las pestañas Mapa, Hallazgos y Roadmap requieren el artefacto.'
              : 'La instantánea documental existe pero no superó la validación del contrato (Zod). No se muestran datos parciales: regenere el artefacto con scripts/quality/generate-control-center-readmodel.mjs.'}
          </p>
        </div>
      </div>
    </div>
  );
}
