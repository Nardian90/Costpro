'use client';

/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 (§9) — integridad del estado de bloqueo.
 *
 * Responsabilidades (montado SOLO dentro del shell autenticado, junto a
 * `useIdleScreensaver`):
 *
 *  1. RESTAURACIÓN TRAS RECARGA: si la marca `adn-lock-active` sobrevive en
 *     localStorage (el usuario bloqueó y recargó con F5, o el navegador se
 *     reabrió con la sesión vigente), el bloqueo se restaura al montar el
 *     shell. Recargar JAMÁS es una vía para saltarse el bloqueo.
 *  2. SINCRONÍA MULTI-PESTAÑA: el evento `storage` replica el estado — bloquear
 *     en una pestaña bloquea las demás (misma sesión); desbloquear con la
 *     contraseña en una pestaña libera todas (misma identidad validada).
 *  3. GUARDIA DE AUTENTICACIÓN: si la sesión desaparece por detrás (caducidad
 *     del token invalidada desde el servidor, SIGNED_OUT desde otra pestaña),
 *     el bloqueo se desactiva y limpia: la pantalla de bloqueo solo protege una
 *     sesión VIVA; sin sesión, HomePageClient reacciona al auth store y
 *     desmonta el shell mostrando el landing.
 *
 * Cero polling: un listener `storage` + una suscripción Zustand. Limpieza total
 * al desmontar (Strict Mode seguro).
 */

import { useEffect } from 'react';
import { useAuthStore } from '@/store';
import { useScreensaverStore, LOCK_STORAGE_KEY } from '@/store/screensaver-store';

export function useLockSession(): void {
  useEffect(() => {
    const store = useScreensaverStore;

    // 1. Restauración al montar (recarga / reapertura con sesión vigente).
    // Solo restaura si hay sesión real: una marca huérfana (sesión caducada
    // mientras cerrado) se limpia en el punto 3 del mismo montaje.
    if (useAuthStore.getState().user) {
      store.getState().restoreIfPersisted();
    }

    // 2. Sincronía entre pestañas del mismo navegador.
    // IMPORTANTE: aquí se usa setState directamente, NO activate()/deactivate()
    // — re-escribir localStorage desde el handler dispararía un ping-pong de
    // eventos storage entre pestañas. El tab ORIGEN es el único que escribe.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LOCK_STORAGE_KEY) return;
      if (e.newValue !== null) {
        // Otra pestaña bloqueó → este tab también queda bloqueado.
        store.setState({ active: true });
      } else {
        // Otra pestaña desbloqueó (contraseña validada) o cerró sesión →
        // liberar aquí también.
        store.setState({ active: false });
      }
    };
    window.addEventListener('storage', onStorage);

    // 3. Guardia de autenticación: sin usuario, el bloqueo no tiene sentido.
    const unsub = useAuthStore.subscribe((state) => {
      if (!state.user && store.getState().active) {
        // Cierre de sesión desde cualquier origen → limpiar la marca persistente.
        try {
          window.localStorage.removeItem(LOCK_STORAGE_KEY);
        } catch {
          /* noop */
        }
        store.setState({ active: false });
      }
    });

    return () => {
      window.removeEventListener('storage', onStorage);
      unsub();
    };
  }, []);
}
