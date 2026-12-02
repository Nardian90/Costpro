/**
 * MISIÓN ADN-LANDING-LOCK-002 (§8.9) — atajos de teclado bajo el bloqueo.
 *
 * Con la sesión bloqueada, NINGÚN atajo global dispara acciones de negocio:
 * F9 (checkout POS), F2, Alt/Ctrl+S, Alt+1..9, Ctrl+K (paleta). Mismo guard
 * central (useScreensaverStore.getState().active) que useKeyboardShortcuts
 * ya aplicaba desde el PR #1773 — aquí se garantiza en los tres hooks/rutas
 * que aún no lo tenían.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePOSShortcuts } from '@/components/views/terminal/views/pos/usePOSShortcuts';
import { useExpertModeKeyboard } from '@/hooks/ui/useExpertModeKeyboard';
import { useScreensaverStore } from '@/store/screensaver-store';

function pressKey(key: string, init: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

beforeEach(() => {
  useScreensaverStore.setState({ active: false });
});

describe('ADN-LANDING-LOCK-002 — guards de atajos con sesión bloqueada', () => {
  it('usePOSShortcuts: F9 (checkout) NO dispara con el bloqueo activo', () => {
    const onCheckout = vi.fn();
    const onFocusSearch = vi.fn();
    renderHook(() => usePOSShortcuts({ onCheckout, onFocusSearch, onEscape: vi.fn() }, true));
    useScreensaverStore.setState({ active: true });
    pressKey('F9');
    pressKey('F2');
    expect(onCheckout).not.toHaveBeenCalled();
    expect(onFocusSearch).not.toHaveBeenCalled();
  });

  it('usePOSShortcuts: sin bloqueo, F9 sigue disparando (regresión cero en POS)', () => {
    const onCheckout = vi.fn();
    renderHook(() => usePOSShortcuts({ onCheckout, onEscape: vi.fn(), onFocusSearch: vi.fn() }, true));
    pressKey('F9');
    expect(onCheckout).toHaveBeenCalledTimes(1);
  });

  it('useExpertModeKeyboard: Ctrl+S y Alt+1 no actúan con el bloqueo activo', () => {
    const save = vi.fn();
    const expandSection = vi.fn();
    renderHook(() => useExpertModeKeyboard({
      toggleAllSections: vi.fn(), toggleHelp: vi.fn(), toggleProblems: vi.fn(),
      toggleComparison: vi.fn(), expandSection, save, closePanels: vi.fn(), showShortcuts: vi.fn(),
    }, true));
    useScreensaverStore.setState({ active: true });
    pressKey('s', { ctrlKey: true });
    pressKey('1', { altKey: true });
    expect(save).not.toHaveBeenCalled();
    expect(expandSection).not.toHaveBeenCalled();
  });

  it('contrato estático: los tres puntos de escucha llevan el guard central', () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
    const guard = 'useScreensaverStore.getState().active';
    expect(read('src/components/views/terminal/views/pos/usePOSShortcuts.ts')).toContain(guard);
    expect(read('src/hooks/ui/useExpertModeKeyboard.ts')).toContain(guard);
    const palette = read('src/components/ui/CommandPalette.tsx');
    expect(palette).toContain(guard);
    // y el patrón original (PR #1773) sigue en su sitio
    expect(read('src/hooks/ui/useKeyboardShortcuts.ts')).toContain('getState().active');
  });
});

// import diferido para no alargar la cabecera
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
