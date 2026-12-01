import { create } from 'zustand';

/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 (§4/§5/§8/§9) — estado del bloqueo de sesión.
 *
 * UN SOLO MECANISMO con DOS formas de activación (misión §8):
 *  - Bloqueo automático por inactividad (hook `useIdleScreensaver`, 5 min,
 *    montado SOLO dentro del shell autenticado).
 *  - Bloqueo manual inmediato (botón «Bloquear» junto a «Salir»).
 *
 * Ambos conducen a la MISMA pantalla de bloqueo (overlay `ScreensaverOverlay`
 * con el NÚCLEO ADN como salvapantallas) y al MISMO procedimiento seguro de
 * desbloqueo: revalidar la contraseña del usuario activo contra Supabase Auth.
 * La salida por interacción (clic/Escape) ya NO existe: sin contraseña correcta
 * o cierre de sesión explícito, la pantalla permanece.
 *
 * Contratos de la misión:
 *  - NO es un mecanismo de cierre de sesión: nunca toca `useAuthStore` por sí
 *    mismo. Desbloquear revalida credenciales; «Cambiar de usuario» firma la
 *    salida explícita desde el propio overlay.
 *  - PERSISTENCIA ANTI-BURLA (misión §9): la activación escribe la marca
 *    `adn-lock-active` en localStorage. Una recarga (F5) o una pestaña nueva
 *    RESTAURAN el bloqueo en lugar de saltárselo; `useLockSession` ejecuta esa
 *    restauración al montar el shell y sincroniza pestañas vía evento `storage`.
 *    Desbloquear o cerrar sesión limpian la marca.
 *  - El dashboard NO se desmonta al bloquearse: el overlay lo cubre con fondo
 *    opaco y el shell queda `inert` (TerminalShell), de modo que vista,
 *    filtros y scroll quedan intactos tras desbloquear.
 *  - Sin datos de sesión propios: identidad del usuario activo se lee del
 *    `useAuthStore` en el overlay; este store es solo el interruptor.
 */

/** Marca de bloqueo persistente (recarga y pestañas sincronizadas). */
export const LOCK_STORAGE_KEY = 'adn-lock-active';

function persistLock(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCK_STORAGE_KEY, String(Date.now()));
    }
  } catch {
    /* localStorage indisponible (modo privado) — el bloqueo vive solo en memoria */
  }
}

function clearPersistedLock(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(LOCK_STORAGE_KEY);
    }
  } catch {
    /* idem */
  }
}

interface ScreensaverState {
  /** Pantalla de bloqueo visible a pantalla completa. */
  active: boolean;
  /** Activa de inmediato (inactividad cumplida o botón «Bloquear»). */
  activate: () => void;
  /**
   * Desactiva SOLO tras desbloqueo validado o cierre de sesión explícito.
   * Limpia la marca persistente (el desbloqueo en una pestaña libera las demás
   * vía evento `storage`).
   */
  deactivate: () => void;
  /** Restaura la marca persistente SIN re-escribirla (montaje tras recarga). */
  restoreIfPersisted: () => void;
}

export const useScreensaverStore = create<ScreensaverState>((set) => ({
  active: false,
  activate: () => {
    persistLock();
    set({ active: true });
  },
  deactivate: () => {
    clearPersistedLock();
    set({ active: false });
  },
  restoreIfPersisted: () => {
    if (typeof window === 'undefined') return;
    let persisted = false;
    try {
      persisted = window.localStorage.getItem(LOCK_STORAGE_KEY) !== null;
    } catch {
      persisted = false;
    }
    if (persisted) {
      set({ active: true });
    }
  },
}));
