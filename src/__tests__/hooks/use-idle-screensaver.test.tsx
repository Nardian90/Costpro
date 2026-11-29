/**
 * ADN-3D-TRIMODE-001 (misión §3/§7) — tests del detector de inactividad del
 * protector de pantalla (useIdleScreensaver).
 *
 * Cobertura con fake timers (patrón useSessionManager-auth-outage):
 *   - Activación EXACTA a los 5 minutos completos sin interacción.
 *   - Cada interacción reinicia el contador (pointermove/teclado/touch/scroll).
 *   - Pestaña oculta: el tiempo oculto NO cuenta (contador suspendido).
 *   - No interrumpe formularios: foco editable → activación POSPUESTA.
 *   - Activo: pointermove NO sale; pointerdown/keydown (Escape) SÍ salen.
 *   - Al salir, el contador se reinicia (5 min nuevos hasta reactivarse).
 *   - Limpieza: tras desmontar, nada activa el protector (sin listeners zombies).
 *   - Override de QA (sessionStorage adn-screensaver-ms) acota el umbral.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useIdleScreensaver, getIdleScreensaverMs } from '@/hooks/ui/useIdleScreensaver';
import { useScreensaverStore } from '@/store/screensaver-store';

const MIN = 60 * 1000;

function activity(type: string): void {
  window.dispatchEvent(new Event(type));
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useIdleScreensaver (ADN-3D-TRIMODE-001)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useScreensaverStore.setState({ active: false });
    try { sessionStorage.removeItem('adn-screensaver-ms'); } catch { /* noop */ }
  });

  afterEach(() => {
    vi.useRealTimers();
    setHidden(false);
    vi.restoreAllMocks();
  });

  it('umbral por defecto: exactamente 5 minutos (misión §3)', () => {
    expect(getIdleScreensaverMs()).toBe(5 * MIN);
  });

  it('activa a los 5 minutos completos sin interacción', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    act(() => { vi.advanceTimersByTime(4 * MIN + 59 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(false);
    act(() => { vi.advanceTimersByTime(2 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(true);
    unmount();
  });

  it('cada interacción reinicia el contador (pointermove / keydown / scroll / touchstart)', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    activity('pointermove');
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    expect(useScreensaverStore.getState().active).toBe(false);
    activity('keydown');
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    expect(useScreensaverStore.getState().active).toBe(false);
    activity('scroll');
    activity('touchstart');
    act(() => { vi.advanceTimersByTime(5 * MIN + 2 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(true);
    unmount();
  });

  it('pestaña oculta: el tiempo oculto NO cuenta (contador suspendido)', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    act(() => { setHidden(true); });
    act(() => { vi.advanceTimersByTime(10 * MIN); });
    expect(useScreensaverStore.getState().active).toBe(false);
    act(() => { setHidden(false); });
    // Al volver: 4 min contados — falta 1 minuto exacto.
    act(() => { vi.advanceTimersByTime(1 * MIN - 1000); });
    expect(useScreensaverStore.getState().active).toBe(false);
    act(() => { vi.advanceTimersByTime(2 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(true);
    unmount();
  });

  it('no interrumpe formularios: foco editable pospone la activación', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    const input = document.createElement('input');
    document.body.appendChild(input);
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    input.focus();
    act(() => { vi.advanceTimersByTime(6 * MIN); });
    // Con el foco en el campo, aunque el plazo esté vencido, NO se activa.
    expect(useScreensaverStore.getState().active).toBe(false);
    input.blur();
    act(() => { vi.advanceTimersByTime(2 * 1000); });
    // Sin foco editable y plazo vencido → se activa.
    expect(useScreensaverStore.getState().active).toBe(true);
    input.remove();
    unmount();
  });

  it('activo: pointermove NO sale; pointerdown y keydown (Escape) SÍ salen', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    act(() => { vi.advanceTimersByTime(5 * MIN + 2 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(true);

    activity('pointermove');
    expect(useScreensaverStore.getState().active).toBe(true);

    activity('pointerdown');
    expect(useScreensaverStore.getState().active).toBe(false);

    // El contador se reinicia al salir: 5 minutos nuevos.
    act(() => { vi.advanceTimersByTime(5 * MIN + 2 * 1000); });
    expect(useScreensaverStore.getState().active).toBe(true);

    activity('keydown'); // Escape u otra tecla = interacción explícita
    expect(useScreensaverStore.getState().active).toBe(false);
    unmount();
  });

  it('limpieza total: tras desmontar nada activa el protector', () => {
    const { unmount } = renderHook(() => useIdleScreensaver());
    unmount();
    act(() => { vi.advanceTimersByTime(30 * MIN); });
    activity('pointermove');
    expect(useScreensaverStore.getState().active).toBe(false);
  });

  it('override de QA: sessionStorage acota el umbral (demo/verificación)', () => {
    sessionStorage.setItem('adn-screensaver-ms', '8000');
    expect(getIdleScreensaverMs()).toBe(8000);
    const { unmount } = renderHook(() => useIdleScreensaver());
    act(() => { vi.advanceTimersByTime(7000); });
    expect(useScreensaverStore.getState().active).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(useScreensaverStore.getState().active).toBe(true);
    unmount();
    sessionStorage.removeItem('adn-screensaver-ms');
  });
});
