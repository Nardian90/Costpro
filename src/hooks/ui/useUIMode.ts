'use client';

/**
 * ADN-UX-3D-INTEGRATION-001 — lectura REACTIVA del modo de visualización.
 *
 * El modo del proyecto (Performance / Enhanced) NO es un estado de React: la
 * fuente de verdad es la clase `mode-enhanced` | `mode-performance` en <html>,
 * aplicada por IntelligentThemeHandler (toggle de la barra superior + re-sync
 * defensivo en visibilitychange/focus) y persistida en localStorage
 * («costpro-mode»). Los componentes que necesitan reaccionar AL VUELO al
 * cambio de modo usan ESTE hook: un MutationObserver sobre el atributo class
 * de <html> notifica cualquier mutación — venga del toggle, del re-sync o de
 * cualquier otra superficie.
 *
 * No crea ni persiste preferencias nuevas: solo lee la existente (misión:
 * «no crees nuevos estados o preferencias si ya existen»). El valor por
 * defecto en SSR/hidratación es 'performance' — el default del sistema
 * (CAMBIO 6), lo que garantiza que las capas visuales pesadas (3D) JAMÁS se
 * monten por un valor provisional.
 */

import { useEffect, useState } from 'react';
import type { UIMode } from '@/components/IntelligentThemeHandler';

export function useUIMode(): UIMode {
  const [mode, setMode] = useState<UIMode>(() => {
    if (typeof window === 'undefined') return 'performance';
    return document.documentElement.classList.contains('mode-enhanced')
      ? 'enhanced'
      : 'performance';
  });

  useEffect(() => {
    const html = document.documentElement;
    const sync = () => {
      setMode(html.classList.contains('mode-enhanced') ? 'enhanced' : 'performance');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(html, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return mode;
}
