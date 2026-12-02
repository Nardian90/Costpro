'use client';

import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useScreensaverStore } from '@/store/screensaver-store';
import { portalContainer } from '@/lib/portal-container';

interface PortalProps {
  children: React.ReactNode;
}

const emptySubscribe = () => () => {};

export const Portal: React.FC<PortalProps> = ({ children }) => {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  // MISIÓN ADN-LANDING-LOCK-002 (§8.3): con la sesión bloqueada, los portales
  // que usan este componente SE DESMONTAN (el FAB de Vender y sus opciones
  // desaparecen del DOM, no solo se ocultan; carrito móvil y escáner ídem).
  const lockActive = useScreensaverStore((s) => s.active);

  if (!mounted || lockActive) return null;

  // MISIÓN ADN-LANDING-LOCK-002 (§8): los portales de la app montan en el host
  // del shell (hereda `inert` durante el bloqueo y queda bajo el overlay por
  // el `isolate` del shell). Fuera del shell → document.body (comportamiento
  // previo, idéntico).
  return createPortal(children, portalContainer() ?? document.body);
};
