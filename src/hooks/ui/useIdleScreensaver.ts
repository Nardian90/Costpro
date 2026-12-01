'use client';

/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 (§8) — detección de inactividad del bloqueo.
 *
 * REGLA PRINCIPAL (conservada de ADN-3D-TRIMODE-001): después de CINCO MINUTOS
 * COMPLETOS sin interacción del usuario, activa la pantalla de bloqueo (store
 * `useScreensaverStore`) — el MISMO mecanismo y la MISMA pantalla que el botón
 * manual «Bloquear»: dos formas de activar, un solo sistema (misión §8).
 *
 * CAMBIO DE CONTRATO (misión §6): mientras la pantalla está activa, NINGUNA
 * interacción la desactiva. La única salida es la validación de la contraseña
 * del usuario activo (ScreensaverOverlay) o el cierre de sesión explícito
 * («Cambiar de usuario»). Antes, un clic o Escape liberaban la pantalla — eso
 * convertía el salvapantallas en un bloqueo decorativo.
 *
 * Contratos restantes (intactos):
 *  - SOLO usuarios autenticados: este hook se monta únicamente dentro de
 *    `TerminalShell` (la app autenticada). Nunca en el landing ni el intro.
 *  - NO es cierre de sesión: no toca auth, ni sesiones, ni recargas.
 *  - Cada interacción reinicia el contador (mousemove, clic, teclado, touch,
 *    scroll, wheel).
 *  - Pestaña oculta: el contador se SUSPENDE (el tiempo oculto no cuenta;
 *    al volver, la línea base se desplaza — sin activarse en segundo plano).
 *  - No interrumpe formularios: si al cumplirse el plazo el foco está en un
 *    campo editable (input/textarea/select/contenteditable), la activación se
 *    POSPONE hasta que el foco salga del campo (sin reiniciar el plazo).
 *  - Un único juego de listeners y un único intervalo; limpieza total al
 *    desmontar (Strict Mode seguro: montar/desmontar/montar no duplica nada).
 *  - Sobrecarga ~nula: los handlers solo escriben en un ref (sin re-render).
 *
 * Ayuda para QA/demo (misión §11: verificar el bloqueo automático sin esperar
 * 5 reales): `sessionStorage.setItem('adn-screensaver-ms', '8000')` acota el
 * umbral (3 s – 30 min) solo en la pestaña actual. Sin la clave, el umbral es
 * EXACTAMENTE 5 minutos.
 */

import { useEffect } from 'react';
import { useScreensaverStore } from '@/store/screensaver-store';

/** Cinco minutos completos — requisito literal de la misión §8 (conservado). */
const IDLE_MS_DEFAULT = 5 * 60 * 1000;
/** Granularidad del chequeo (1 s → la activación no se demora apreciablemente). */
const CHECK_INTERVAL_MS = 1000;

/** Lee el umbral vigente (5 min, o override de QA/demo si es válido). */
export function getIdleScreensaverMs(): number {
  try {
    const raw = sessionStorage.getItem('adn-screensaver-ms');
    if (raw) {
      const v = Number(raw);
      if (Number.isFinite(v) && v >= 3000 && v <= 30 * 60 * 1000) return v;
    }
  } catch {
    /* sessionStorage indisponible — umbral por defecto */
  }
  return IDLE_MS_DEFAULT;
}

/** ¿El foco está en un campo editable? (no interrumpir formularios) */
function editableFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

export function useIdleScreensaver(): void {
  useEffect(() => {
    const store = useScreensaverStore;
    const idleMs = getIdleScreensaverMs();

    let lastActivity = Date.now();
    let hiddenAt: number | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const isStale = () => Date.now() - lastActivity >= idleMs;

    const maybeActivate = () => {
      if (document.hidden) return; // suspendido en segundo plano
      if (store.getState().active) return;
      if (!isStale()) return;
      // Formulario con foco: se POSPONE (no se reinicia el contador; en cuanto
      // el foco salga del campo, el siguiente chequeo activará si sigue rancio).
      if (editableFocused()) return;
      store.getState().activate();
    };

    // MISIÓN ADN-ENTRADA-BLOQUEO-001 (§9, hallazgo de la verificación
    // multi-pestaña): el desbloqueo — propio, de otra pestaña (evento storage)
    // o el cambio de usuario — ABRE UNA VENTANA NUEVA de inactividad. Mientras
    // la pantalla estuvo activa las interacciones NO reiniciaron el contador
    // (contrato §6): sin este reset, la pestaña que estaba bloqueada desde
    // hace >5 min se RE-BLOQUEARÍA sola justo después de que otra pestaña
    // desbloqueara la sesión.
    const unsubActive = store.subscribe((state) => {
      if (!state.active) {
        lastActivity = Date.now();
      }
    });

    const onUserEvent = (e: Event) => {
      if (store.getState().active) {
        // BLOQUEADO (misión §6): ninguna interacción desactiva la pantalla —
        // ni clic, ni teclado, ni Escape. La salida es la contraseña validada
        // (ScreensaverOverlay) o el cierre de sesión explícito. Los eventos no
        // reinician el contador (irrelevante: la pantalla ya está activa).
        return;
      }
      lastActivity = Date.now(); // cada interacción reinicia el contador
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAt = Date.now(); // el tiempo oculto NO cuenta
      } else if (hiddenAt !== null) {
        lastActivity += Date.now() - hiddenAt; // desplaza la línea base
        hiddenAt = null;
      }
    };

    const activityTypes = ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel'] as const;
    for (const type of activityTypes) {
      window.addEventListener(type, onUserEvent, { passive: true });
    }
    // scroll no burbujea — se captura en window para cubrir cualquier panel.
    window.addEventListener('scroll', onUserEvent, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    timer = setInterval(maybeActivate, CHECK_INTERVAL_MS);

    return () => {
      if (timer) clearInterval(timer);
      timer = null;
      unsubActive();
      for (const type of activityTypes) {
        window.removeEventListener(type, onUserEvent);
      }
      window.removeEventListener('scroll', onUserEvent, { capture: true } as EventListenerOptions);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
}
