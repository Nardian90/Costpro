'use client';

/**
 * ADN-3D-TRIMODE-001 (misión §3) — overlay del protector de pantalla.
 *
 * Cuando `useScreensaverStore.active`:
 *  - Cubre TODA la pantalla con fondo opaco (el contenido del dashboard queda
 *    visualmente oculto pero MONTADO — vista, filtros y scroll intactos).
 *  - Muestra el NÚCLEO ADN en su modo `screensaver` (presentación completa,
 *    identidad visual cuidada — nunca una pantalla vacía).
 *  - Sale con Escape o interacción explícita: el pointerdown del propio
 *    overlay desactiva, y el keydown lo captura `useIdleScreensaver` (Escape
 *    incluido). Al desactivar, el overlay SE DESMONTA → el effect del
 *    componente 3D libera su GPU/canvas (cero consumo oculto).
 *  - NO recarga la aplicación ni ejecuta el loading general: transición de
 *    opacidad de 400 ms, sin navegación.
 */

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { cn } from '@/lib/utils';
import { useScreensaverStore } from '@/store/screensaver-store';

// Chunk lazy: three.js y la escena solo se descargan la PRIMERA vez que el
// protector se activa (o en el intro del landing, que comparte el chunk del
// propio componente). Skeleton opaco del mismo fondo — sin destello.
const AdnCoreIdentity = dynamic(
  () => import('./views/dashboard/AdnCoreIdentity').then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        data-testid="screensaver-loading"
        className="h-full w-full animate-pulse"
        style={{ background: 'radial-gradient(ellipse at 50% 45%, #0d0d0d 0%, #050505 70%)' }}
      />
    ),
  }
);

export function ScreensaverOverlay() {
  const active = useScreensaverStore((s) => s.active);
  // Fade de entrada: montado → siguiente frame → opacity 1 (transición CSS).
  const [visible, setVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    const raf = requestAnimationFrame(() => setVisible(true));
    // Foco al overlay: navegación por teclado y lector de pantalla anclados al
    // protector mientras dura (el dashboard debajo queda inerte visualmente).
    containerRef.current?.focus({ preventScroll: true });
    return () => cancelAnimationFrame(raf);
  }, [active]);

  if (!active) return null;

  return (
    <div
      ref={containerRef}
      data-testid="screensaver-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Protector de pantalla de ADNegocio — pulsa Escape o toca la pantalla para volver"
      tabIndex={-1}
      className={cn(
        'fixed inset-0 z-[80] outline-none bg-[#050505]',
        'transition-opacity duration-500 ease-out',
        visible ? 'opacity-100' : 'opacity-0'
      )}
      onPointerDown={() => useScreensaverStore.getState().deactivate()}
    >
      <div className="absolute inset-0 p-2 sm:p-4">
        <AdnCoreIdentity mode="screensaver" className="h-full w-full" />
      </div>
    </div>
  );
}
