/**
 * ADN-UX-3D-INTEGRATION-001 — tests del hook `useUIMode`.
 *
 * Contrato: lectura REACTIVA del modo de visualización REAL del proyecto
 * (clase `mode-enhanced` | `mode-performance` en <html>, gestionada por
 * IntelligentThemeHandler). No crea preferencias nuevas — solo observa.
 * Casos:
 *   · Valor inicial correcto (clase presente / ausente).
 *   · Cambio EN VUELO del toggle (mutación del atributo class) re-sincroniza
 *     — es lo que permite que la capa ambiental se desmonte al instante.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, render, screen, cleanup, act } from '@testing-library/react';
import React from 'react';
import { useUIMode } from '@/hooks/ui/useUIMode';

function Probe() {
  const mode = useUIMode();
  return (
    <span>
      modo=<span data-testid="ui-mode-value">{mode}</span>
    </span>
  );
}

afterEach(() => {
  document.documentElement.classList.remove('mode-enhanced', 'mode-performance');
  cleanup();
});

describe('useUIMode — lectura reactiva del modo de visualización', () => {
  it('sin clase en <html> el default es performance (CAMBIO 6)', () => {
    render(<Probe />);
    expect(screen.getByTestId('ui-mode-value').textContent).toBe('performance');
  });

  it('con mode-enhanced presente el valor es enhanced', () => {
    document.documentElement.classList.add('mode-enhanced');
    render(<Probe />);
    expect(screen.getByTestId('ui-mode-value').textContent).toBe('enhanced');
  });

  it('mutación en vuelo de la clase re-sincroniza el hook (toggle del modo)', async () => {
    render(<Probe />);
    expect(screen.getByTestId('ui-mode-value').textContent).toBe('performance');
    await act(async () => {
      document.documentElement.classList.add('mode-enhanced');
    });
    expect(screen.getByTestId('ui-mode-value').textContent).toBe('enhanced');
    await act(async () => {
      document.documentElement.classList.remove('mode-enhanced');
      document.documentElement.classList.add('mode-performance');
    });
    expect(screen.getByTestId('ui-mode-value').textContent).toBe('performance');
  });

  it('renderHook: devuelve el valor y reacciona a la mutación', async () => {
    const { result } = renderHook(() => useUIMode());
    expect(result.current).toBe('performance');
    await act(async () => {
      document.documentElement.classList.add('mode-enhanced');
    });
    expect(result.current).toBe('enhanced');
  });
});
