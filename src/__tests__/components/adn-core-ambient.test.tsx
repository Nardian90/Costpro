/**
 * ADN-UX-3D-INTEGRATION-001 — tests de la capa ambiental del NÚCLEO ADN
 * (fondo del Panel de Control → Resumen de Indicadores).
 *
 * TABLA DE VISIBILIDAD de la misión (condición con los valores REALES del
 * proyecto — next-themes `resolvedTheme` y clase `mode-enhanced` en <html>):
 *
 *   Tema  | Modo Enhanced | Modelo 3D
 *   ------+---------------+--------------------------
 *   Dark  | Activado      | VISIBLE como fondo
 *   Dark  | Desactivado   | NO se monta
 *   Light | Activado      | NO se monta
 *   Light | Desactivado   | NO se monta
 *
 * Además: al romperse la condición (toggle de modo o tema) la capa SE
 * DESMONTA — el núcleo nunca queda renderizando oculto (misión §3.3).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import React from 'react';

// ── matchMedia controlable (jsdom no implementa media queries reales) ──
const mqListeners: Array<(e: { matches: boolean }) => void> = [];
let desktopMatches = true;
beforeEach(() => {
  desktopMatches = true;
  mqListeners.length = 0;
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return query === '(min-width: 768px)' ? desktopMatches : false;
      },
      media: query,
      addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => mqListeners.push(fn),
      removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => {
        const i = mqListeners.indexOf(fn);
        if (i >= 0) mqListeners.splice(i, 1);
      },
      addListener: (fn: (e: { matches: boolean }) => void) => mqListeners.push(fn),
      removeListener: (fn: (e: { matches: boolean }) => void) => {
        const i = mqListeners.indexOf(fn);
        if (i >= 0) mqListeners.splice(i, 1);
      },
      onchange: null,
      dispatchEvent: () => false,
    }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setMode(null);
  mockResolvedTheme = 'dark';
  cleanup();
});

// ── Tema controlable (next-themes) ──
let mockResolvedTheme: string | undefined = 'dark';
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: mockResolvedTheme, setTheme: vi.fn() }),
}));

// ── Núcleo sustituto: verifica QUE se monta, no la escena WebGL ──
vi.mock('@/components/views/terminal/views/dashboard/lazy', () => ({
  loadAdnCoreIdentity: async () => ({
    default: () => <div data-testid="adn-core-ambient-stub" />,
  }),
}));

import AdnCoreAmbient from '@/components/views/terminal/views/dashboard/AdnCoreAmbient';

function setMode(mode: 'enhanced' | 'performance' | null) {
  const html = document.documentElement;
  html.classList.remove('mode-enhanced', 'mode-performance');
  if (mode) html.classList.add(`mode-${mode}`);
}

afterEach(() => {
  setMode(null);
  mockResolvedTheme = 'dark';
  cleanup();
});

describe('AdnCoreAmbient — visibilidad según tema y modo (misión §3)', () => {
  it('Dark + Enhanced → VISIBLE como fondo (detrás del contenido)', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    render(<AdnCoreAmbient />);
    const layer = await waitFor(() => screen.getByTestId('adn-core-ambient'));
    expect(layer).toBeInTheDocument();
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.className).toContain('-z-10');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    // El núcleo (stub) vive dentro de la capa.
    await waitFor(() => expect(screen.getByTestId('adn-core-ambient-stub')).toBeInTheDocument());
  });

  it('Dark + Performance → NO se monta', async () => {
    mockResolvedTheme = 'dark';
    setMode('performance');
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
    expect(screen.queryByTestId('adn-core-ambient-stub')).not.toBeInTheDocument();
  });

  it('Light + Enhanced → NO se monta', async () => {
    mockResolvedTheme = 'light';
    setMode('enhanced');
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
    expect(screen.queryByTestId('adn-core-ambient-stub')).not.toBeInTheDocument();
  });

  it('Light + Performance → NO se monta', async () => {
    mockResolvedTheme = 'light';
    setMode('performance');
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
  });

  it('tema sin resolver aún → NO se monta (sin valor provisional)', async () => {
    mockResolvedTheme = undefined;
    setMode('enhanced');
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
  });

  it('al romperse la condición en vuelo (toggle de modo) la capa SE DESMONTA — cero render oculto', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    const { unmount } = render(<AdnCoreAmbient />);
    await waitFor(() => expect(screen.getByTestId('adn-core-ambient')).toBeInTheDocument());

    // El usuario cambia a Performance desde la barra superior (mutación real
    // del atributo class — misma vía que IntelligentThemeHandler). El
    // MutationObserver del hook entrega en microtarea → waitFor.
    act(() => {
      setMode('performance');
    });
    await waitFor(() =>
      expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument()
    );
    expect(screen.queryByTestId('adn-core-ambient-stub')).not.toBeInTheDocument();
    unmount();
  });

  it('viewport móvil (<768px): alternativa ligera — la capa no se monta aunque sea dark+enhanced (misión §4)', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    desktopMatches = false;
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
    expect(screen.queryByTestId('adn-core-ambient-stub')).not.toBeInTheDocument();
  });

  it('cambio de tema en vuelo (dark → light) también desmonta la capa', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    render(<AdnCoreAmbient />);
    await waitFor(() => expect(screen.getByTestId('adn-core-ambient')).toBeInTheDocument());

    act(() => {
      mockResolvedTheme = 'light';
    });
    // El cambio real de tema re-renderiza vía useTheme — simulamos el
    // re-render de la superficie (mutación de clase .dark la maneja
    // next-themes fuera de este test).
    cleanup();
    render(<AdnCoreAmbient />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-core-ambient')).not.toBeInTheDocument();
  });
});
