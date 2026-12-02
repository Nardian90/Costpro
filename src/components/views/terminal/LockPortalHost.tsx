'use client';

import { LOCK_PORTAL_HOST_ID } from '@/lib/portal-container';

/**
 * MISIÓN ADN-LANDING-LOCK-002 (§8) — Host de portales del shell autenticado.
 *
 * Debe montarse como ÚLTIMO hijo del div raíz de TerminalShell (el que recibe
 * `inert` durante el bloqueo). Todo lo que la app portaliza (SpeedDial/FAB,
 * CommandPalette, POSPortalModal, Radix DropdownMenu/Popover/Dialog/Select/
 * Sheet/Drawer/Tooltip…) cae aquí dentro, por lo que hereda el `inert` del
 * shell y queda, además, bajo el overlay de bloqueo gracias al `isolate` del
 * shell + el z dominante del overlay.
 */
export function LockPortalHost() {
  // Sin aria-hidden permanente: fuera del bloqueo los portales que montan aquí
  // (dialogs, dropdowns…) deben seguir accesibles para lectores de pantalla.
  // Durante el bloqueo, el `inert` del shell heredado ya los excluye.
  return <div id={LOCK_PORTAL_HOST_ID} data-testid="lock-portal-host" />;
}
