/**
 * ADN-UX-3D-INTEGRATION-001 — tests de la firma 3D del hero del landing.
 *
 * Contratos de la misión:
 *   · GATE MÓVIL: el canvas 3D SOLO se monta en viewports ≥768px — por
 *     debajo, la alternativa ligera son las capas existentes del hero y el
 *     chunk de three.js ni siquiera se descarga (stub no montado).
 *   · La capa es aria-hidden + pointer-events-none: el contenido y los CTAs
 *     del hero reciben SIEMPRE la interacción.
 *   · Reduced-motion: la capa sigue presente (estática) — no desaparece.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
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

// ── Núcleo sustituto: verifica QUE se monta, no la escena WebGL ──
vi.mock('@/components/views/terminal/views/dashboard/lazy', () => ({
  loadAdnCoreIdentity: async () => ({
    default: () => <div data-testid="adn-hero-core-stub" />,
  }),
}));

import AdnHeroScene from '@/components/landing/AdnHeroScene';

describe('AdnHeroScene — firma 3D del hero (ADN-UX-3D-INTEGRATION-001)', () => {
  it('viewport móvil (<768px): NO monta el núcleo — alternativa ligera, chunk 3D sin descargar', async () => {
    setViewport(false);
    render(<AdnHeroScene />);
    await act(async () => {});
    // La capa existe (posicionamiento del wrapper) pero sin contenido 3D.
    const layer = screen.getByTestId('adn-hero-scene');
    expect(layer.className).toContain('pointer-events-none');
    expect(screen.queryByTestId('adn-hero-core-stub')).not.toBeInTheDocument();
  });

  it('viewport escritorio (≥768px): monta el núcleo como fondo del hero', async () => {
    setViewport(true);
    render(<AdnHeroScene />);
    expect(screen.getByTestId('adn-hero-scene').getAttribute('aria-hidden')).toBe('true');
    await waitFor(() => expect(screen.getByTestId('adn-hero-core-stub')).toBeInTheDocument());
  });

  it('transición de viewport en vuelo: al reducirse <768px el núcleo SE DESMONTA', async () => {
    setViewport(true);
    render(<AdnHeroScene />);
    await waitFor(() => expect(screen.getByTestId('adn-hero-core-stub')).toBeInTheDocument());

    act(() => {
      setViewport(false);
    });
    expect(screen.queryByTestId('adn-hero-core-stub')).not.toBeInTheDocument();
  });

  it('la capa jamás intercepta interacción (pointer-events-none + aria-hidden)', () => {
    setViewport(true);
    render(<AdnHeroScene />);
    const layer = screen.getByTestId('adn-hero-scene');
    expect(layer.className).toContain('pointer-events-none');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
  });
});
