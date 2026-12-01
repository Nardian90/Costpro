/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 — store del bloqueo de sesión.
 *
 * Contratos de la misión §8/§9:
 *  - UN SOLO mecanismo para el bloqueo automático (inactividad) y el manual
 *    (botón «Bloquear»): mismas acciones activate/deactivate.
 *  - No es cierre de sesión: no expone ni toca estado de autenticación.
 *  - Persistencia anti-burla: activate() escribe la marca `adn-lock-active` en
 *    localStorage (una recarga NO se salta el bloqueo; useLockSession la
 *    restaura); deactivate() la limpia (desbloquear libera todas las pestañas).
 *  - restoreIfPersisted() restaura el estado desde la marca SIN re-escribirla.
 *  - Transiciones idempotentes (activate/deactivate repetidos no rompen).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useScreensaverStore, LOCK_STORAGE_KEY } from '@/store/screensaver-store';

describe('useScreensaverStore (ADN-ENTRADA-BLOQUEO-001)', () => {
  beforeEach(() => {
    try { localStorage.removeItem(LOCK_STORAGE_KEY); } catch { /* noop */ }
    useScreensaverStore.setState({ active: false });
  });

  it('arranca inactivo (sin marca persistente previa)', () => {
    expect(useScreensaverStore.getState().active).toBe(false);
    expect(localStorage.getItem(LOCK_STORAGE_KEY)).toBeNull();
  });

  it('activate/deactivate cambian el estado de forma idempotente', () => {
    useScreensaverStore.getState().activate();
    expect(useScreensaverStore.getState().active).toBe(true);
    useScreensaverStore.getState().activate();
    expect(useScreensaverStore.getState().active).toBe(true);

    useScreensaverStore.getState().deactivate();
    expect(useScreensaverStore.getState().active).toBe(false);
    useScreensaverStore.getState().deactivate();
    expect(useScreensaverStore.getState().active).toBe(false);
  });

  it('activate() persiste la marca anti-burla (recarga/multi-pestaña)', () => {
    useScreensaverStore.getState().activate();
    expect(localStorage.getItem(LOCK_STORAGE_KEY)).not.toBeNull();
    useScreensaverStore.getState().deactivate();
    expect(localStorage.getItem(LOCK_STORAGE_KEY)).toBeNull();
  });

  it('restoreIfPersisted() restaura el bloqueo desde la marca SIN re-escribirla', () => {
    // Marca presente (como tras una recarga con la sesión bloqueada).
    localStorage.setItem(LOCK_STORAGE_KEY, String(Date.now()));
    useScreensaverStore.getState().restoreIfPersisted();
    expect(useScreensaverStore.getState().active).toBe(true);

    // Sin marca: no restaura.
    useScreensaverStore.setState({ active: false });
    localStorage.removeItem(LOCK_STORAGE_KEY);
    useScreensaverStore.getState().restoreIfPersisted();
    expect(useScreensaverStore.getState().active).toBe(false);
  });

  it('no expone ni toca estado de autenticación (no es cierre de sesión)', () => {
    const keys = Object.keys(useScreensaverStore.getState());
    expect(keys).toEqual(['active', 'activate', 'deactivate', 'restoreIfPersisted']);
  });
});
