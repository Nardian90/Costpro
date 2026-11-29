'use client';

/**
 * ADN-3D-TRIMODE-001 (misión §2) — PRIMERA EXPERIENCIA DE ADNegocio.
 *
 * Wrapper de transición del intro de marca: muestra el NÚCLEO ADN · IDENTIDAD
 * en su modo `landing` a pantalla completa (el componente 3D real — misma
 * escena, sin las restricciones de altura del dashboard) y, al pulsar
 * COMENZAR, ejecuta un fade-out elegante antes de ceder el control a la
 * experiencia habitual de la aplicación:
 *   - autenticado  → dashboard (TerminalShell)
 *   - no autenticado → landing existente con su modal de acceso (?login=1)
 * No modifica rutas, permisos ni mecanismos de autenticación (misión §2).
 *
 * El componente se monta SOLO cuando el loading inicial ya se desvaneció
 * (`costpro:skip-splash`) — nunca se ve el núcleo incompleto ni hay destello:
 * el fade de entrada lo da este wrapper y el canvas propio del componente.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { cn } from '@/lib/utils';

// Chunk lazy compartido con el dashboard y el screensaver — three.js fuera del
// first-load JS (misión §6). Skeleton opaco del mismo fondo — sin destello.
const AdnCoreIdentity = dynamic(
  () => import('@/components/views/terminal/views/dashboard/AdnCoreIdentity').then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        data-testid="adn-intro-loading"
        className="h-full w-full animate-pulse"
        style={{ background: 'radial-gradient(ellipse at 50% 45%, #0d0d0d 0%, #050505 70%)' }}
      />
    ),
  }
);

export default function AdnBrandIntro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const handleStart = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setLeaving(true); // fade-out de 300 ms; luego cede el control
    window.setTimeout(onDone, 360);
  }, [onDone]);

  // Foco inicial al CTA — la presentación es operable por teclado desde el
  // primer momento (Enter/Espacio nativos del botón).
  useEffect(() => {
    const t = window.setTimeout(() => {
      rootRef.current
        ?.querySelector<HTMLButtonElement>('[data-testid="adn-core-start"]')
        ?.focus({ preventScroll: true });
    }, 400);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div
      ref={rootRef}
      data-testid="adn-brand-intro"
      className={cn(
        'fixed inset-0 z-[60] bg-[#050505] transition-opacity duration-300 ease-out',
        leaving ? 'opacity-0' : 'opacity-100'
      )}
      aria-label="Presentación de marca de ADNegocio"
    >
      <div className="absolute inset-0">
        <AdnCoreIdentity mode="landing" onStart={handleStart} className="h-full w-full" />
      </div>
    </div>
  );
}
