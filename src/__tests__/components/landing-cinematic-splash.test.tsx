import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

/**
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 — contrato del splash numérico.
 * ============================================================================
 * Alcance (lógica pura, sin rAF/contadores — jsdom no tiene ciclo de frames):
 *   1. Una vez por sesión: con la marca de sesión puesta NO se renderiza nada.
 *   2. prefers-reduced-motion: NO se renderiza nada (composición estática).
 *   3. Primera visita de la sesión: el overlay existe (dígito 000, aria status).
 *   4. Salto por teclado durante la espera: overlay cerrado + evento
 *      'adn-splash-done' emitido (coordinación con la escena del hero).
 * ============================================================================
 */
import AdnSplash from '@/components/landing/AdnSplash';

const SESSION_KEY = 'adn-cine-splash-1';
const DONE_EVENT = 'adn-splash-done';

describe('AdnSplash — ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001', () => {
  beforeEach(() => {
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('1. una vez por sesión: con la marca de sesión no renderiza nada', () => {
    window.sessionStorage.setItem(SESSION_KEY, '1');
    const { container } = render(<AdnSplash />);
    expect(container.querySelector('[data-testid="adn-splash"]')).toBeNull();
  });

  it('2. prefers-reduced-motion: no renderiza nada', () => {
    // jsdom no define matchMedia en este entorno: stub directo con restauración.
    const original = (window as unknown as { matchMedia?: typeof window.matchMedia }).matchMedia;
    (window as unknown as { matchMedia: typeof window.matchMedia }).matchMedia = ((q: string) => ({
      matches: q === '(prefers-reduced-motion: reduce)',
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(<AdnSplash />);
      expect(container.querySelector('[data-testid="adn-splash"]')).toBeNull();
    } finally {
      (window as unknown as { matchMedia?: typeof window.matchMedia }).matchMedia = original;
    }
  });

  it('3. primera visita de la sesión: overlay con dígito 000 y role status', async () => {
    render(<AdnSplash />);
    // La fase 'waiting' (espera al CostProLoader) ya pinta el overlay con 000.
    await waitFor(() => expect(screen.getByTestId('adn-splash')).toBeTruthy(), { timeout: 2000 });
    const status = screen.getByRole('status', { name: 'Cargando ADNegocio' });
    expect(status).toBeTruthy();
    expect(status.textContent).toContain('000');
    expect(status.textContent).toContain('Iniciando el núcleo');
  });

  it('4. salto por teclado en espera: overlay cerrado y evento adn-splash-done', async () => {
    const doneListener = vi.fn();
    window.addEventListener(DONE_EVENT, doneListener);
    try {
      render(<AdnSplash />);
      await waitFor(() => expect(screen.getByTestId('adn-splash')).toBeTruthy(), { timeout: 2000 });
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(
        () => expect(screen.queryByTestId('adn-splash')).toBeNull(),
        { timeout: 2000 },
      );
      expect(doneListener).toHaveBeenCalledTimes(1);
      // y la marca de sesión queda (no se vuelve a reproducir en la sesión)
      expect(window.sessionStorage.getItem(SESSION_KEY)).toBe('1');
    } finally {
      window.removeEventListener(DONE_EVENT, doneListener);
    }
  });
});
