/**
 * LANDING BRAND & ENHANCED FIX (2026-10-12) — regresiones de las tres mejoras:
 *
 * 1. Enhanced: el texto «COSTPRO» del fondo (ParticleBackground Layer 2) debe
 *    mostrarse SOLO durante la carga de la vista. Causa raíz corregida: el
 *    contenedor usaba .enhanced-layer, cuya regla `html.mode-enhanced
 *    .enhanced-layer { animation: enhanced-fade-in (opacity→1) forwards }`
 *    (especificidad 0-2-1) anulaba el fade-out de .loading-branding-hidden
 *    (0-1-0) → texto permanente en dark+enhanced. El contrato estructural que
 *    fija este test: el contenedor de branding JAMÁS vuelve a llevar
 *    .enhanced-layer y siempre lleva dark-only + loading-branding-*.
 * 2. Catálogo: el paso 2 «Organiza tu catálogo» debe referenciar las 4
 *    imágenes demo (demo-products) con nombres/precios/stocks originales.
 * 3. Wordmark: BrandWordmark = «ADN» verde + «egocio» blanco, sin gradiente
 *    (ADN-BRAND-REBUILD-001 — identidad ADNegocio).
 *
 * jsdom no computa la cascada CSS de <style jsx global> ni animaciones:
 * la prohibición de enhanced-layer y del gradiente se blinda a nivel de
 * fuente (patrón source-contract del proyecto) + test estructural de render.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src?: string | { src?: string }; alt: string }) => (
    <img src={typeof src === 'string' ? src : ''} alt={alt} />
  ),
}));

vi.mock('framer-motion', async () => {
  const React = await import('react');
  type Props = { children?: React.ReactNode; className?: string; [k: string]: unknown };
  const passthrough = (tag: string) => (props: Props) =>
    React.createElement(tag, { className: props.className, 'aria-hidden': props['aria-hidden'] }, props.children);
  return {
    motion: new Proxy({}, { get: (_t, tag: string) => passthrough(tag) }),
    useScroll: () => ({ scrollY: { get: () => 0, on: () => {}, unsubscribe: () => {} } }),
    useTransform: () => ({ get: () => 1, on: () => {}, unsubscribe: () => {} }),
    // MISIÓN MOTION-REFINEMENT-003: scene-flow (SceneParallax/SceneBackdrop)
    // consume useReducedMotion/useScroll — el mock los expone en modo estático.
    useReducedMotion: () => false,
    AnimatePresence: ({ children }: Props) => React.createElement(React.Fragment, null, children),
  };
});

import { render, screen } from '@testing-library/react';
import { ParticleBackground } from '@/components/ui/ParticleBackground';
import { MultiStoreVisualSection } from '@/components/landing/MultiStoreVisualSection';
import { BrandWordmark } from '@/components/landing/BrandWordmark';

const read = (p: string) =>
  readFileSync(resolve(process.cwd(), p), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

describe('FIX-ENHANCED-BRANDING-PERSIST — ParticleBackground Layer 2', () => {
  beforeEach(() => {
    document.documentElement.className = '';
  });

  it('el contenedor de branding NO lleva enhanced-layer (causa raíz del texto permanente)', () => {
    const { container } = render(<ParticleBackground viewId="pos" />);
    const brandingSpan = container.querySelector('.bg-costpro-branding');
    expect(brandingSpan).not.toBeNull();
    const brandingLayer = brandingSpan!.parentElement!;
    // La regresión: enhanced-layer inyectaba enhanced-fade-in (opacity→1 forwards)
    expect(brandingLayer.className).not.toContain('enhanced-layer');
    expect(brandingLayer.className).toContain('dark-only');
    expect(brandingLayer.className).toContain('pointer-events-none');
  });

  it('por defecto (sin carga) la capa queda en estado hidden; durante carga, visible', () => {
    const { container, rerender } = render(<ParticleBackground viewId="pos" />);
    let brandingLayer = container.querySelector('.bg-costpro-branding')!.parentElement!;
    expect(brandingLayer.className).toContain('loading-branding-hidden');
    expect(brandingLayer.className).not.toContain('loading-branding-visible');

    rerender(<ParticleBackground viewId="pos" showLoadingBranding />);
    brandingLayer = container.querySelector('.bg-costpro-branding')!.parentElement!;
    expect(brandingLayer.className).toContain('loading-branding-visible');
    expect(brandingLayer.className).not.toContain('loading-branding-hidden');
  });

  it('contrato de fuente: el gate de performance existe y el fade-out no compite con enhanced-fade-in', () => {
    const src = read('src/components/ui/ParticleBackground.tsx');
    // Gate de performance para la capa de branding (después de .dark-only)
    expect(src).toContain('html:not(.mode-enhanced) .loading-branding-hidden');
    expect(src).toContain('html:not(.mode-enhanced) .loading-branding-visible');
    // El contenedor de branding no referencia enhanced-layer en su className
    expect(src).not.toMatch(/overflow-hidden enhanced-layer dark-only/);
    // Reduced motion: canvas estático + fades instantáneos
    expect(src).toContain('prefers-reduced-motion');
    expect(src).toContain('animation-duration: 0.01ms');
  });

  it('el canvas no renderiza con prefers-reduced-motion activo (frame estático, sin bucle rAF)', () => {
    // jsdom: getContext devuelve null sin el paquete canvas → el efecto sale
    // temprano y no hay bucle. El contrato del frame estático se blindó en la
    // fuente (test anterior). Aquí se verifica que el componente monta sin
    // errores con reduced-motion activo.
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('prefers-reduced-motion'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    expect(() => render(<ParticleBackground viewId="pos" />)).not.toThrow();
    vi.unstubAllGlobals();
  });
});

describe('LANDING-CATALOG-IMAGES — «Organiza tu catálogo»', () => {
  it('renderiza las 4 tarjetas con imagen demo, nombre, precio y stock originales', () => {
    render(<MultiStoreVisualSection />);
    const expected = [
      { name: 'Arroz Grano Largo 5kg', price: '$320.00', stock: 'st: 120', img: '/landing/demo-products/arroz.webp' },
      { name: 'Aceite Girasol 1L', price: '$480.00', stock: 'st: 64', img: '/landing/demo-products/aceite.webp' },
      { name: 'Café Tostado 250g', price: '$350.00', stock: 'st: 55', img: '/landing/demo-products/cafe.webp' },
      { name: 'Detergente 900g', price: '$300.00', stock: 'st: 47', img: '/landing/demo-products/detergente.webp' },
    ];
    const alts = [
      'Saco transparente con arroz de grano largo',
      'Botella de aceite de girasol',
      'Paquete de café tostado en grano',
      'Caja de detergente en polvo',
    ];
    for (const p of expected) {
      expect(screen.getByText(p.name)).toBeTruthy();
      expect(screen.getByText(p.price)).toBeTruthy();
      expect(screen.getByText(p.stock)).toBeTruthy();
      // next/image mockeado expone src directo; alt descriptivo por producto
      const img = screen.getByAltText(alts[expected.indexOf(p)]);
      expect((img as HTMLImageElement).src).toContain(p.img);
    }
  });

  it('contrato de fuente: cada producto declara su imagen demo y fallback elegante', () => {
    const src = read('src/components/landing/MultiStoreVisualSection.tsx');
    expect(src).toContain('/landing/demo-products/arroz.webp');
    expect(src).toContain('/landing/demo-products/aceite.webp');
    expect(src).toContain('/landing/demo-products/cafe.webp');
    expect(src).toContain('/landing/demo-products/detergente.webp');
    // Fallback: onError → placeholder Package (nunca imagen rota)
    expect(src).toContain('onError');
    expect(src).toContain('object-contain');
  });
});

describe('ADN-BRAND-REBUILD-001 — BrandWordmark', () => {
  it('renderiza «ADN» verde + «egocio» blanco y sin gradiente', () => {
    render(<BrandWordmark className="text-lg font-bold" />);
    const adn = screen.getByText('ADN');
    const egocio = screen.getByText('egocio');
    expect(adn.className).toContain('text-[#22c55e]');
    expect(adn.className).not.toContain('text-white');
    expect(egocio.className).toContain('text-white');
    expect(egocio.className).not.toContain('bg-clip-text');
    expect(egocio.className).not.toContain('bg-gradient');
  });

  it('contrato de fuente: identidad única — sin «ADN ADNegocio» (ADN-BRAND-HERO-REFINEMENT-002)', () => {
    const hero = read('src/components/landing/HeroSection.tsx');
    expect(hero).not.toContain('bg-clip-text'); // gradiente del hero eliminado
    // ADN-BRAND-HERO-REFINEMENT-002: el hero NO repite la marca junto al
    // titular — ni lockup isotipo+wordmark («ADN ADNegocio»).
    expect(hero).not.toContain('AdnIsotipo');
    // ADN-LANDING-FINAL-POLISH-003 §3: el encabezado del landing usa el MISMO
    // tratamiento que el menú lateral autenticado: BrandWordmark tipográfico
    // («ADN» verde + «egocio» blanco) — reemplaza al SVG AdnWordmark en el hero.
    expect(hero).toContain('BrandWordmark');
    expect(hero).not.toContain('AdnWordmark');
    // El tratamiento debe alinearse con el sidebar autenticado (bold + tight).
    // ADN-005: el encabezado vive en LandingHeader (extraído del hero para que
    // el position:fixed sobreviva a los transforms de la escena fijada); el
    // drawer móvil de LandingPage comparte el mismo tratamiento.
    expect(read('src/components/landing/LandingHeader.tsx')).toContain('font-bold tracking-tight');
    expect(read('src/app/LandingPage.tsx')).toContain('font-bold tracking-tight');
    const sidebar = read('src/components/views/terminal/Sidebar.tsx');
    expect(sidebar).toContain('>ADN</span>egocio'); // referencia del tratamiento
    const footer = read('src/components/landing/FooterSection.tsx');
    expect(footer).toContain('BrandWordmark');
    const landing = read('src/app/LandingPage.tsx');
    expect(landing).toContain('BrandWordmark');
    // El componente compartido fija la jerarquía decidida
    const brand = read('src/components/landing/BrandWordmark.tsx');
    expect(brand).toContain("text-[#22c55e]\">ADN</span>");
    expect(brand).toContain("text-white\">egocio</span>");
  });

  it('contrato ADN-LANDING-FINAL-POLISH-003: pieza de problemas ESTÁTICA y máscara de la «g»', () => {
    // FINAL-POLISH-004 (§4): la pieza editorial N.01–N.04 vive en
    // ProblemSection (escena 01, segunda presentación) — sin DriftFragment y
    // sin exitProgress; en flujo las rotaciones se asientan con el scroll.
    const problem = read('src/components/landing/ProblemSection.tsx');
    expect(problem).toContain('ProblemsEditorialScene');
    expect(problem).not.toContain('DriftFragment');
    expect(problem).not.toContain('exitProgress');
    // Los cuatro problemas reales siguen presentes, cada uno con identidad
    for (const label of ['ventas en', 'inventario', 'a ojo', 'deudas']) {
      expect(problem).toContain(label);
    }
    // ADN-LANDING-LOCK-002: la pieza de problemas y el titular monumental ya
    // NO viven en el hero (primera presentación minimalista).
    const hero = read('src/components/landing/HeroSection.tsx');
    expect(hero).not.toContain('ProblemsEditorialScene');
    expect(hero).not.toContain('y: [0, -6, 0]');
    expect(hero).not.toContain('ChaosToOrderChips');
    expect(hero).not.toContain('function HeroHeadline');
    // La apertura monumental de la segunda presentación (con la descendente
    // de la «g» en «negocio») conserva la máscara de tinta como clase de
    // seguridad tipográfica en ProblemSection.
    expect(problem).toContain('Menos malabares');
    expect(problem).toContain('más negocio');
    // §4 (raíz): el SVG AdnWordmark declara caja de tinta con descendente
    const brand = read('src/components/brand/AdnBrand.tsx');
    expect(brand).toContain('WORDMARK_INK_TOP');
    expect(brand).toContain('WORDMARK_INK_BOTTOM');
  });

  it('contrato de fuente: los caminos viven en PathsAccessSection con los MISMOS testids y handlers', () => {
    // FINAL-POLISH-004 (§4.4): los caminos pasan a la escena 05
    // (PathsAccessSection) con los MISMOS testids, handlers y recuperaciones
    // reales; el hero conserva su CTA principal (entrarACostpro).
    const access = read('src/components/landing/PathsAccessSection.tsx');
    // Los testids viajan en el array de datos PATHS (data-testid={p.testid})
    expect(access).toContain("testid: 'path-ficha-costo'");
    expect(access).toContain("testid: 'path-costpro'");
    expect(access).toContain("testid: 'path-demo'");
    // Los caminos conservan la recuperación real de sesión (sin recargas;
    // entrarACostpro → auth-recovery, ficha → fcEntry — mismos módulos del hero)
    expect(access).toContain('entrarACostpro');
    expect(access).toContain('enterFichaDeCosto');
    expect(access).toContain("from '@/lib/auth-recovery'");
    expect(access).toContain("from '@/lib/fcEntry'");
    // ADN-LANDING-LOCK-002 (§3.1/§3.2): el hero conserva el CTA de entrada
    // real (entrarACostpro → login existente) y NADA más: sin buscador
    // ⌘K en la primera presentación minimalista (moverlo sería reintroducirlo).
    const hero = read('src/components/landing/HeroSection.tsx');
    expect(hero).toContain('entrarACostpro');
    // CONSISTENCIA-005: los CTA del hero usan el sistema compartido
    // LandingCta — el testid va por la prop `testId` (el DOM mantiene
    // data-testid="hero-*"; contrato E2E intacto — ver
    // landing-consistencia-005.test.tsx para la aserción en runtime).
    expect(hero).toContain('testId="hero-iniciar"');
    expect(hero).toContain('testId="hero-conocer"');
    expect(hero).not.toContain('data-testid="hero-search"');
  });

  it('contrato ADN-ENHANCED-AMBIENT-001/FINAL-POLISH-004: escenas registradas en cine y flujo', () => {
    // El registro cinematográfico contiene la escena del problema (cap. 0)
    const registry = read('src/components/landing/cinema/sceneRegistry.tsx');
    expect(registry).toContain('chapter: 0');
    expect(registry).toContain("inKind: 'sweep'");
    // LandingPage inyecta el problema y los caminos con props vivas en AMBOS modos
    const landing = read('src/app/LandingPage.tsx');
    expect(landing).toContain('ProblemSection');
    expect(landing).toContain('PathsAccessSection');
    expect(landing).toContain('variant="scene"');
    expect(landing).toContain('variant="flow"');
  });
});
