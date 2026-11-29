import { create } from 'zustand';

/**
 * ADN-3D-TRIMODE-001 (misión §3/§4) — estado del protector de pantalla.
 *
 * Un solo booleano global: el NÚCLEO ADN a pantalla completa (modo
 * `screensaver`) se activa por inactividad de 5 minutos (hook
 * `useIdleScreensaver`, montado SOLO dentro del shell autenticado) o por el
 * botón manual del encabezado «Resumen de Indicadores».
 *
 * Contratos de la misión:
 *  - NO es un mecanismo de cierre de sesión: nunca toca `useAuthStore`.
 *  - Sin `persist`: tras un refresh el protector nunca arranca activo.
 *  - El dashboard NO se desmonta al activarse: el overlay lo cubre con fondo
 *    opaco, de modo que vista, filtros y scroll quedan intactos al salir.
 */
interface ScreensaverState {
  /** Protector visible en pantalla completa. */
  active: boolean;
  /** Activa de inmediato (inactividad cumplida o botón manual). */
  activate: () => void;
  /** Desactiva y devuelve el control al dashboard (Escape / interacción). */
  deactivate: () => void;
}

export const useScreensaverStore = create<ScreensaverState>((set) => ({
  active: false,
  activate: () => set({ active: true }),
  deactivate: () => set({ active: false }),
}));
