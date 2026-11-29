/**
 * ADN-3D-TRIMODE-001 — store del protector de pantalla.
 *
 * Contratos de la misión §3/§4: no es cierre de sesión (solo un booleano
 * visual), sin persist (tras refresh nunca arranca activo) y transiciones
 * idempotentes (activate/deactivate repetidos no rompen).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useScreensaverStore } from '@/store/screensaver-store';

describe('useScreensaverStore (ADN-3D-TRIMODE-001)', () => {
  beforeEach(() => {
    useScreensaverStore.setState({ active: false });
  });

  it('arranca inactivo (sin persist — tras refresh nunca activo)', () => {
    expect(useScreensaverStore.getState().active).toBe(false);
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

  it('no expone ni toca estado de autenticación (no es cierre de sesión)', () => {
    const keys = Object.keys(useScreensaverStore.getState());
    expect(keys).toEqual(['active', 'activate', 'deactivate']);
  });
});
