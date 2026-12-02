/**
 * MISIÓN ADN-LANDING-LOCK-002 (§7.3/§8) — Contenedor único de portales de la
 * aplicación autenticada.
 *
 * CAUSA RAÍZ DEL BLOQUEO PARCIAL (ADN-ENTRADA-BLOQUEO-001 / PR #1773): el
 * `inert` de #1773 cubría el div raíz del shell (TerminalShell), pero TODO lo
 * que se portaliza a `document.body` escapaba de la protección: el FAB de
 * Vender (SpeedDial → Portal z-[110]), la CommandPalette (z-[100]),
 * POSPortalModal (z-[10000]) y cualquier DropdownMenu/Popover/Dialog/Select de
 * Radix abierto al momento de bloquear seguían operables por encima del
 * overlay (z-[80]).
 *
 * SOLUCIÓN (UN SOLO MECANISMO, sin segundo sistema de bloqueo): los portales
 * de la app montan DENTRO de `#adn-portal-host`, que vive como ÚLTIMO hijo del
 * div raíz del shell YA inertizado. Consecuencias, sin tocar los call-sites:
 *  1. Durante el bloqueo, todo portal montado ahí hereda `inert` del shell →
 *     ni foco, ni clic, ni AT (misión §8.3/§8.5).
 *  2. El shell tiene `isolate` (contexto de apilamiento propio) y el overlay
 *     de bloqueo es hermano posterior con z dominante → NINGÚN portal queda
 *     visible por encima del bloqueo (misión §8, cierre).
 *  3. Fuera del shell (landing, modales públicos) el host no existe →
 *     `portalContainer()` devuelve undefined y Radix/react-dom usan
 *     `document.body` por defecto: comportamiento idéntico al actual.
 */
export const LOCK_PORTAL_HOST_ID = 'adn-portal-host';

/** Elemento host si existe (solo dentro del shell autenticado montado). */
export function portalContainer(): HTMLElement | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.getElementById(LOCK_PORTAL_HOST_ID) ?? undefined;
}
