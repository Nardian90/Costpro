'use client';

/**
 * lazy.ts — ADNEGOCIO-DATA-PERF-002 (O7): loaders ÚNICOS de la cadena de
 * carga del Inicio (AICommandCenterView → DashboardView → secciones).
 *
 * PROBLEMA MEDIDO: Turbopack genera chunks POR CONTEXTO DE IMPORTADOR — el
 * mismo módulo pedido con `import()` desde HomePageClient (warm-up) y desde
 * el `dynamic()` del runtime produce DOS URLs de chunk distintas: la copia
 * del warm-up no sirve al runtime y este re-descarga su grafo (129 KB medidos
 * en onda tardía 7,0→7,9 s en Slow 4G). Con UNA expresión de import compartida
 * por warm-up y runtime, el cache del módulo/browser sirve el chunk al
 * dynamic() — la cascada de descubrimiento desaparece sin tocar el grafo.
 *
 * Los consumidores usan el loader EXACTAMENTE igual que antes (dynamic() solo
 * cambia su factory por `() => loadX().then(...)`; ssr:false y loading intactos).
 */

export const loadAICommandCenterView = () =>
  import('@/components/views/terminal/views/dashboard/AICommandCenterView');

export const loadDashboardView = () =>
  import('@/components/views/terminal/views/dashboard/DashboardView');

export const loadChatBot = () => import('@/components/ui/ChatBot');

export const loadRecentActivityPanel = () =>
  import('@/components/views/terminal/views/dashboard/RecentActivityPanel');

/**
 * ADN-UX-3D-INTEGRATION-001 — loader ÚNICO del «NÚCLEO ADN · IDENTIDAD».
 *
 * El módulo lo consumen tres superficies con contextos de importador
 * distintos (ScreensaverOverlay, la capa ambiental del Panel de Control y la
 * firma del hero del landing). Turbopack genera chunks POR CONTEXTO: sin una
 * expresión de import compartida, el mismo three.js viajaría en 2-3 URLs
 * distintas. Todos los dynamic() pasan por ESTA función — un solo chunk.
 */
export const loadAdnCoreIdentity = () =>
  import('@/components/views/terminal/views/dashboard/AdnCoreIdentity');

/**
 * Warm-up de la cadena completa del gate del Inicio. Lo invoca
 * HomePageClient cuando hay sesión local (los chunks bajan EN PARALELO con la
 * cadena de auth, cuyo ancho de banda está prácticamente libre) — MISMAS
 * expresiones de import que consumen los dynamic() del runtime.
 */
export function preloadInicioGate(): void {
  void loadDashboardView();
  void loadChatBot();
  void loadRecentActivityPanel();
}
