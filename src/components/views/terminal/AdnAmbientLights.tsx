'use client';

/**
 * ADN-ENHANCED-AMBIENT-001 (PARTE 2) — Sistema GLOBAL de iluminación
 * ambiental del modo Enhanced: DOS halos radiales estáticos.
 *
 *   · LUZ 1 — esquina SUPERIOR IZQUIERDA: halo verde de marca, difusión
 *     amplia, degradado suave y progresivo, opacidad controlada, sin bordes.
 *   · LUZ 2 — esquina INFERIOR DERECHA: contrapeso neutro (blanco/plateado),
 *     misma difusión e intensidad equilibrada, sin bordes visibles.
 *
 * ESTÁTICAS POR DECISIÓN DE DISEÑO (misión §2.2 — obligatorio):
 *   NO se desplazan, NO flotan, NO rotan, NO pulsan, NO respiran, NO cambian
 *   de tamaño ni de intensidad, NO tienen keyframes, NO reaccionan al scroll
 *   NI al cursor. Su CSS no declara animation, transition ni transform
 *   animable: posición, tamaño, difusión, color y opacidad CONSTANTES.
 *   Se montan una sola vez en la raíz del shell autenticado (TerminalShell)
 *   y persisten entre vistas: cambiar de página NO las reinicia ni mueve.
 *
 * ALCANCE GLOBAL (misión §2.3): UNA sola implementación para toda la app —
 * se monta aquí, no por módulo. Viven DETRÁS del contenido (capa z-0 bajo
 * sidebar y main), con pointer-events-none + aria-hidden: jamás interceptan
 * clics, selección de texto, navegación ni herramientas. El landing NO las
 * monta (superficie visualmente independiente con atmósfera propia — mismo
 * criterio del sistema de modos: html:not(:has(#landing-root))).
 *
 * CONDICIÓN DE ACTIVACIÓN (misión §2.4 — con los estados REALES del proyecto):
 *   · modo  : useUIMode() === 'enhanced' (clase .mode-enhanced en <html>,
 *             IntelligentThemeHandler; hook reactivo por MutationObserver).
 *   · tema  : resolvedTheme === 'dark' (next-themes). El diseño Enhanced de
 *             la app es oscuro; en Light las luces NO se filtran.
 * Cuando la condición se rompe, el componente DESMONTA: cero nodos, cero
 * render oculto. (Desde ADN-ENTRADA-BLOQUEO-001 la capa 3D ambiental del
 * Panel de Control se retiró: estas luces son el ÚNICO ambiente del shell —
 * el 3D vive en el hero del landing y en la pantalla de bloqueo.)
 *
 * RENDIMIENTO (misión §5): CSS puro (radial-gradient sin blur/filter), dos
 * divs, sin JavaScript animando nada. Coste de pintura ~nulo y sin consumo
 * continuo de CPU/GPU. prefers-reduced-motion: nada que reducir (son
 * estáticas por definición).
 */

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { useUIMode } from '@/hooks/ui/useUIMode';

export default function AdnAmbientLights() {
  const uiMode = useUIMode();
  const { resolvedTheme } = useTheme();
  // Gate de hidratación: next-themes y el modo se resuelven en cliente; sin
  // este flag el primer render podría pintar la capa con valor provisional.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Condición EXACTA: dark + enhanced. En cualquier otro estado → sin nodos.
  const enabled = mounted && uiMode === 'enhanced' && resolvedTheme === 'dark';
  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="adn-ambient-lights"
      className="adn-ambient-lights pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      {/* LUZ 1 — esquina superior izquierda (halo verde de marca) */}
      <div className="adn-ambient-light adn-ambient-light--tl" />
      {/* LUZ 2 — esquina inferior derecha (contrapeso neutro) */}
      <div className="adn-ambient-light adn-ambient-light--br" />
    </div>
  );
}
