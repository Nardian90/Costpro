'use client';

/**
 * ADN-UX-3D-INTEGRATION-001 — Capa ambiental del NÚCLEO ADN (fondo del
 * Panel de Control → Resumen de Indicadores).
 *
 * CONDICIÓN EXACTA de la misión — `theme === "dark" && displayMode ===
 * "enhanced"` con los valores REALES del proyecto:
 *   · tema  : `resolvedTheme === 'dark'` (next-themes, clase .dark en <html>)
 *   · modo  : `useUIMode() === 'enhanced'` (clase .mode-enhanced en <html>,
 *             gestionada por IntelligentThemeHandler)
 *
 * Tabla de visibilidad (misión §3):
 *   Dark + Enhanced   → VISIBLE como fondo
 *   Dark + Performance→ NO se monta
 *   Light + Enhanced  → NO se monta
 *   Light + Performance→ NO se monta
 *
 * Cuando la condición se rompe (toggle de modo, cambio de tema) el componente
 * DESMONTA el núcleo: el effect de AdnCoreIdentity libera renderer, geometrías,
 * materiales, texturas y listeners (cero render oculto, cero fugas — misión §4).
 *
 * Integración: se posiciona DETRÁS del contenido del Panel de Control con
 * `pointer-events-none` + `-z-10` dentro de un contenedor aislado
 * (`isolation: isolate`) — jamás intercepta clics, selección de texto ni
 * herramientas; su opacidad baja y la máscara radial mantienen la lectura de
 * cifras y etiquetas intacta. Sin WebGL → el núcleo ambiental degrada a NADA
 * (el contenido ya cubre el hueco).
 *
 * ADN-ENHANCED-AMBIENT-001 (PARTE 3) — REDIMENSIONADO E INTEGRACIÓN:
 *   · El modelo ocupa ~55% de su encuadre original (frameScale 0.55 ≈ −45%,
 *     el centro del rango 40-50% pedido): reconocible, con calidad intacta
 *     (la cámara se aleja — la composición del demo escala entera), detrás
 *     de los indicadores y SIN ocupar toda la sección.
 *   · Se integra con las DOS LUCES GLOBALES del modo Enhanced
 *     (AdnAmbientLights en TerminalShell): NO añade luces propias — la
 *     combinación halos + núcleo es una sola atmósfera.
 *   · Las tarjetas indicadoras llevan `adn-surface-translucent` (fondo rgba
 *     al 86%): una pequeña parte del núcleo se intuye a través de ellas sin
 *     tocar su contenido (sin opacity global).
 *
 * ALTERNATIVA LIGERA EN MÓVIL (misión §4): en viewports <768px la capa no se
 * monta — un canvas WebGL continuo de fondo en pantalla pequeña es justo el
 * coste que la misión ordena evitar; la alternativa ligera es el propio
 * Panel de Control sin capa (las tarjetas ya cubren la sección). La matriz de
 * tema/modo rige la CONDICIÓN; el viewport rige la CAPACIDAD del dispositivo.
 */

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTheme } from 'next-themes';
import { useUIMode } from '@/hooks/ui/useUIMode';
// Loader compartido (lazy.ts) — UN solo chunk de three.js para screensaver,
// fondo del dashboard y hero del landing (lección ADNEGOCIO-DATA-PERF-002:
// Turbopack chunking por contexto de importador).
import { loadAdnCoreIdentity } from './lazy';

const AdnCoreIdentity = dynamic(() => loadAdnCoreIdentity().then((m) => m.default), {
  ssr: false,
  loading: () => null,
});

/** Intensidad ambiental — presencia tecnológica de baja intensidad. */
const AMBIENT_OPACITY = 0.18;
/** ADN-ENHANCED-AMBIENT-001 (PARTE 3): escala lineal del modelo — 0.55 ≈
 *  reducción del 45% (rango pedido 40-50%); reconocible sin ocupar la sección. */
const AMBIENT_FRAME_SCALE = 0.55;
/** Umbral de capacidad: ≥768px monta el canvas; por debajo, alternativa ligera. */
const DESKTOP_QUERY = '(min-width: 768px)';

export default function AdnCoreAmbient() {
  const { resolvedTheme } = useTheme();
  const uiMode = useUIMode();
  // Gate de hidratación: next-themes resuelve el tema en cliente; sin este
  // flag, el primer render de servidor podría pintar (o no) la capa y causar
  // mismatch. El 3D solo monta después de montar el componente.
  const [mounted, setMounted] = useState(false);
  const [desktopViewport, setDesktopViewport] = useState(false);
  useEffect(() => {
    setMounted(true);
    // Entornos sin matchMedia (jsdom en pruebas unitarias): no hay signal de
    // capacidad → la capa ambiental no se monta (comportamiento seguro: el
    // contenido del Panel de Control ya cubre el hueco).
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(DESKTOP_QUERY);
    const sync = () => setDesktopViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Misma condición lógica de la misión con los nombres reales del proyecto.
  const enabled = mounted && desktopViewport && resolvedTheme === 'dark' && uiMode === 'enhanced';

  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="adn-core-ambient"
      className="pointer-events-none absolute inset-0 -z-10 select-none"
      style={{
        opacity: AMBIENT_OPACITY,
        // Desvanecido radial hacia los bordes: el núcleo nunca corta duro
        // contra el layout ni dibuja un rectángulo visible.
        maskImage:
          'radial-gradient(ellipse 75% 70% at 50% 42%, black 55%, transparent 100%)',
        WebkitMaskImage:
          'radial-gradient(ellipse 75% 70% at 50% 42%, black 55%, transparent 100%)',
      }}
    >
      <AdnCoreIdentity mode="ambient" frameScale={AMBIENT_FRAME_SCALE} className="h-full w-full" />
    </div>
  );
}
