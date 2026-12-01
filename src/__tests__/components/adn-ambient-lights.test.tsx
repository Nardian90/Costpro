/**
 * ADN-ENHANCED-AMBIENT-001 (PARTE 2) — tests del sistema GLOBAL de
 * iluminación ambiental del modo Enhanced (dos halos estáticos).
 *
 * CONDICIÓN (con los valores REALES del proyecto — next-themes resolvedTheme
 * y clase .mode-enhanced en <html> vía useUIMode):
 *
 *   Tema  | Modo Enhanced | Luces
 *   ------+---------------+------------------
 *   Dark  | Activado      | MONTADAS (2 halos)
 *   Dark  | Desactivado   | NO se montan
 *   Light | Activado      | NO se montan (no se filtran al modo Light)
 *   Light | Desactivado   | NO se montan
 *
 * Además: al romperse la condición en vuelo (toggle real de modo/tema) el
 * componente DESMONTA — cero nodos, cero render oculto. El contenedor es
 * aria-hidden + pointer-events-none y SIN animación (estático por diseño).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import React from 'react';

// ── matchMedia controlable (jsdom no implementa media queries reales) ──
// useUIMode solo observa <html> (MutationObserver, disponible en jsdom);
// el stub evita crash si algún código consulta matchMedia.
beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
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

import AdnAmbientLights from '@/components/views/terminal/AdnAmbientLights';

function setMode(mode: 'enhanced' | 'performance' | null) {
  const html = document.documentElement;
  html.classList.remove('mode-enhanced', 'mode-performance');
  if (mode) html.classList.add(`mode-${mode}`);
}

describe('AdnAmbientLights — condición global dark+enhanced (misión PARTE 2)', () => {
  it('Dark + Enhanced → MONTA exactamente DOS luces estáticas (sup-izq + inf-der)', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    render(<AdnAmbientLights />);
    const layer = await waitFor(() => screen.getByTestId('adn-ambient-lights'));
    expect(layer).toBeInTheDocument();
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.className).toContain('absolute');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    const lights = layer.querySelectorAll('.adn-ambient-light');
    expect(lights.length).toBe(2);
    // Posiciones canónicas de la misión: superior izquierda + inferior derecha
    expect(layer.querySelector('.adn-ambient-light--tl')).not.toBeNull();
    expect(layer.querySelector('.adn-ambient-light--br')).not.toBeNull();
  });

  it('Dark + Performance → NO se monta (cero nodos)', async () => {
    mockResolvedTheme = 'dark';
    setMode('performance');
    render(<AdnAmbientLights />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument();
  });

  it('Light + Enhanced → NO se monta (la iluminación no se filtra al modo Light)', async () => {
    mockResolvedTheme = 'light';
    setMode('enhanced');
    render(<AdnAmbientLights />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument();
  });

  it('Light + Performance → NO se monta', async () => {
    mockResolvedTheme = 'light';
    setMode('performance');
    render(<AdnAmbientLights />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument();
  });

  it('tema sin resolver aún → NO se monta (sin valor provisional)', async () => {
    mockResolvedTheme = undefined;
    setMode('enhanced');
    render(<AdnAmbientLights />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument();
  });

  it('al romperse la condición en vuelo (toggle de modo) las luces DESMONTAN — cero render oculto', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    const { unmount } = render(<AdnAmbientLights />);
    await waitFor(() => expect(screen.getByTestId('adn-ambient-lights')).toBeInTheDocument());

    // El usuario cambia a Performance desde la barra superior (mutación real
    // del atributo class — misma vía que IntelligentThemeHandler).
    act(() => {
      setMode('performance');
    });
    await waitFor(() =>
      expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument()
    );
    unmount();
  });

  it('cambio de tema en vuelo (dark → light) también desmonta las luces', async () => {
    mockResolvedTheme = 'dark';
    setMode('enhanced');
    render(<AdnAmbientLights />);
    await waitFor(() => expect(screen.getByTestId('adn-ambient-lights')).toBeInTheDocument());

    act(() => {
      mockResolvedTheme = 'light';
    });
    cleanup();
    render(<AdnAmbientLights />);
    await act(async () => {});
    expect(screen.queryByTestId('adn-ambient-lights')).not.toBeInTheDocument();
  });

  it('contrato de fuente: las luces son ESTÁTICAS — sin keyframes ni transiciones en su CSS', async () => {
    // Misión §2.2 (obligatorio): posición, tamaño, difusión, color y opacidad
    // constantes. El CSS de las luces no declara animation ni transition.
    const fs = await import('node:fs');
    const resolve = await import('node:path');
    const css = fs.readFileSync(
      resolve.resolve(process.cwd(), 'src/styles/modes.css'),
      'utf8'
    );
    const start = css.indexOf('ADN-ENHANCED-AMBIENT-001');
    expect(start).toBeGreaterThan(-1);
    const section = css.slice(start, css.indexOf('html.mode-enhanced:not(:has(#landing-root)).dark .adn-surface-translucent'));
    expect(section).toContain('.adn-ambient-light--tl');
    expect(section).toContain('.adn-ambient-light--br');
    expect(section).not.toContain('@keyframes');
    expect(section).not.toContain('animation:');
    expect(section).not.toContain('transition:');
  });
});
