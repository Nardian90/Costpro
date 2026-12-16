/**
 * ADNEGOCIO-LANDING-COIN-TRANSITION-001 — tests de la moneda de identidad del hero.
 *
 * CONTRATO ACTUALIZADO (antes: ADN-UX-3D-INTEGRATION-001, firma 3D three.js):
 * La firma central del hero ya NO es el canvas WebGL con gate de viewport —
 * es la MONEDA ADN erguida (AdnCoin, composición DOM/CSS-3D) que existe en
 * TODOS los viewports (misión §5 Responsive: la misma identidad en escritorio
 * y móvil, con tamaño/perspectiva adaptados por CSS). El chunk de three.js ya
 * no se descarga para el landing (el loader compartido sigue disponible para
 * dashboard/screensaver).
 *
 * Contratos de la misión:
 *   · La moneda se monta en MÓVIL (<768px) y en ESCRITORIO — una sola
 *     instancia (no hay duplicado fallback/3D).
 *   · La capa es aria-hidden + pointer-events-none: el contenido y los CTAs
 *     del hero reciben SIEMPRE la interacción.
 *   · Reduced-motion: la capa sigue presente (estática) — no desaparece.
 *   · El chunk 3D no forma parte del hero (sin stub de AdnCoreIdentity).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import React from 'react';

// ── matchMedia controlable (jsdom no implementa media queries) ──
type MQ = { matches: boolean; listeners: Array<(e: { matches: boolean }) => void> };
const mediaQueries = new Map<string, MQ>();

const KNOWN_QUERIES = ['(min-width: 768px)', '(prefers-reduced-motion: reduce)'];

function ensureQueries() {
  for (const q of KNOWN_QUERIES) {
    if (!mediaQueries.has(q)) mediaQueries.set(q, { matches: false, listeners: [] });
  }
}

function setViewport(desktop: boolean) {
  ensureQueries();
  const mq = mediaQueries.get('(min-width: 768px)')!;
  mq.matches = desktop;
  mq.listeners.forEach((fn) => fn({ matches: desktop }));
}

function setReduced(reduced: boolean) {
  ensureQueries();
  const mq = mediaQueries.get('(prefers-reduced-motion: reduce)')!;
  mq.matches = reduced;
  mq.listeners.forEach((fn) => fn({ matches: reduced }));
}

beforeEach(() => {
  mediaQueries.clear();
  ensureQueries();
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => {
      ensureQueries();
      const mq = mediaQueries.get(query)!;
      return {
        get matches() {
          return mq.matches;
        },
        media: query,
        addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => mq.listeners.push(fn),
        removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) => {
          const i = mq.listeners.indexOf(fn);
          if (i >= 0) mq.listeners.splice(i, 1);
        },
        addListener: (fn: (e: { matches: boolean }) => void) => mq.listeners.push(fn),
        removeListener: (fn: (e: { matches: boolean }) => void) => {
          const i = mq.listeners.indexOf(fn);
          if (i >= 0) mq.listeners.splice(i, 1);
        },
        onchange: null,
        dispatchEvent: () => false,
      };
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

import AdnHeroScene from '@/components/landing/AdnHeroScene';

describe('AdnHeroScene — la moneda de identidad del hero (COIN-TRANSITION-001)', () => {
  it('viewport móvil (<768px): la moneda DOM está presente — la identidad NO se recorta en móvil', async () => {
    setViewport(false);
    render(<AdnHeroScene />);
    await act(async () => {});
    const layer = screen.getByTestId('adn-hero-scene');
    expect(layer.className).toContain('pointer-events-none');
    expect(screen.getByTestId('adn-coin')).toBeInTheDocument();
    // El chunk 3D ya no forma parte del hero: sin stub de AdnCoreIdentity.
    expect(screen.queryByTestId('adn-hero-core-stub')).not.toBeInTheDocument();
  });

  it('viewport escritorio (≥768px): la moneda se monta como protagonista del hero', async () => {
    setViewport(true);
    render(<AdnHeroScene />);
    expect(screen.getByTestId('adn-hero-scene').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('adn-coin')).toBeInTheDocument();
  });

  it('transición de viewport en vuelo: UNA sola moneda (sin duplicados fallback/3D)', async () => {
    setViewport(true);
    render(<AdnHeroScene />);
    expect(screen.getAllByTestId('adn-coin')).toHaveLength(1);

    act(() => {
      setViewport(false);
    });
    // La pieza es DOM: persiste en el cambio de viewport (misma identidad).
    expect(screen.getAllByTestId('adn-coin')).toHaveLength(1);
  });

  it('la capa jamás intercepta interacción (pointer-events-none + aria-hidden)', () => {
    setViewport(true);
    render(<AdnHeroScene />);
    const layer = screen.getByTestId('adn-hero-scene');
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    const coin = screen.getByTestId('adn-coin');
    expect(coin.className).toContain('pointer-events-none');
  });

  it('reduced-motion: la moneda permanece presente y estática (composición visible)', async () => {
    setReduced(true);
    render(<AdnHeroScene />);
    await act(async () => {});
    expect(screen.getByTestId('adn-coin')).toBeInTheDocument();
    expect(screen.getByTestId('adn-hero-scene').getAttribute('aria-hidden')).toBe('true');
  });
});
