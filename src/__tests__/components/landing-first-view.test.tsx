/**
 * MISIÓN ADN-LANDING-LOCK-002 (§3/§4) + FINAL-POLISH-004 — primera
 * presentación MINIMALISTA y segunda presentación REORGANIZADA.
 *
 * ACTUALIZADO (ADNEGOCIO-LANDING-COIN-TRANSITION-001): el primer viewport
 * contiene ÚNICAMENTE la MONEDA ADN erguida con la firma en su cara
 * (BrandWordmark), el kicker descriptivo y DOS acciones — Iniciar (login real
 * existente vía entrarACostpro) y Conocer (navegación canónica a la segunda
 * presentación). PROHIBIDO en esta vista: la frase comercial, subtítulos,
 * buscador, cinta, navegación o cualquier bloque que compita con la moneda.
 * La frase «Menos malabares, más negocio» ABRE la segunda presentación
 * (ProblemSection — escena 01) y «Conocer» aterriza exactamente en ella.
 * Los TRES CAMINOS viven en PathsAccessSection (escena 05, capítulo acceso).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HeroSection from '@/components/landing/HeroSection';
import ProblemSection from '@/components/landing/ProblemSection';
import PathsAccessSection from '@/components/landing/PathsAccessSection';

// ── Polyfill jsdom (patrón vales-salida-view.test.tsx): whileInView usa IO ──
beforeAll(() => {
  if (!(globalThis as unknown as Record<string, unknown>).IntersectionObserver) {
    (globalThis as unknown as Record<string, unknown>).IntersectionObserver = class {
      observe() {} unobserve() {} disconnect() {}
    };
  }
});

const noopRef = { current: null } as React.RefObject<never>;

vi.mock('@/lib/auth-recovery', () => ({
  entrarACostpro: vi.fn(async ({ openLogin }: { openLogin: () => void }) => {
    // sin sesión activa en el entorno de prueba → abre el login real existente
    openLogin();
  }),
}));

vi.mock('@/lib/fcEntry', () => ({
  enterFichaDeCosto: vi.fn((openLogin: () => void) => {
    openLogin();
  }),
}));

vi.mock('@/components/landing/AdnHeroScene', () => ({
  // COIN-TRANSITION-001: la moneda real (DOM/CSS-3D) se prueba íntegra en
  // adn-hero-scene.test.tsx (sin WebGL, jsdom-safe). Aquí el wrapper mock
  // PASA LOS CHILDREN — la marca en la cara — para verificar la composición
  // de la primera presentación sin duplicar esos contratos.
  default: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="adn-hero-scene" aria-hidden="true">
      {children}
    </div>
  ),
}));

function renderHero(overrides: Partial<Parameters<typeof HeroSection>[0]> = {}) {
  return render(
    <HeroSection
      heroInView={true}
      showMobileNav={false}
      leftPanelRef={noopRef as never}
      heroRef={noopRef as never}
      setShowLoginModal={vi.fn()}
      setShowMobileNav={vi.fn()}
      setLoginDefaultTab={vi.fn()}
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ADN-LANDING-LOCK-002 — primera presentación del landing', () => {
  it('contiene SOLO marca + modelo + Iniciar + Conocer (sin textos comerciales)', () => {
    renderHero();
    expect(screen.getByTestId('hero-iniciar')).toBeInTheDocument();
    expect(screen.getByTestId('hero-conocer')).toBeInTheDocument();
    expect(screen.getByTestId('adn-hero-scene')).toBeInTheDocument();
    // firma de marca visible (identidad, no contenido comercial)
    expect(screen.getByText(/ADN/)).toBeInTheDocument();
    // PROHIBIDO en el primer viewport (misión §3.1)
    expect(screen.queryByText(/Menos malabares/i)).toBeNull();
    expect(screen.queryByText(/Plataforma de gestión empresarial/i)).toBeNull();
    expect(screen.queryByTestId('hero-search')).toBeNull();
    expect(screen.queryByText(/Las operaciones de tu empresa/i)).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('Iniciar abre el flujo de autenticación EXISTENTE (entrarACostpro → login real)', () => {
    const setShowLoginModal = vi.fn();
    const setLoginDefaultTab = vi.fn();
    renderHero({ setShowLoginModal, setLoginDefaultTab });
    fireEvent.click(screen.getByTestId('hero-iniciar'));
    expect(setShowLoginModal).toHaveBeenCalledWith(true);
    expect(setLoginDefaultTab).toHaveBeenCalledWith('login');
  });

  it('Conocer navega a la segunda presentación vía el mecanismo canónico (sin página nueva ni modal)', () => {
    const onConocer = vi.fn();
    const setShowLoginModal = vi.fn();
    renderHero({ onConocer, setShowLoginModal });
    fireEvent.click(screen.getByTestId('hero-conocer'));
    expect(onConocer).toHaveBeenCalledTimes(1);
    expect(setShowLoginModal).not.toHaveBeenCalled();
  });

  it('fallback ligero en móvil (sin WebGL): la composición no se rompe ni bloquea la navegación', () => {
    renderHero();
    // orbe estático aria-hidden para <768px — sin canvas, sin carga bloqueante
    expect(document.querySelector('[data-testid="hero-3d-fallback"]')).not.toBeNull();
  });
});

describe('ADN-LANDING-LOCK-002 — segunda presentación (escena 01 · el problema)', () => {
  const renderProblem = (overrides: Partial<Parameters<typeof ProblemSection>[0]> = {}) =>
    render(
      <ProblemSection
        variant="flow"
        {...overrides}
      />
    );

  it('ABRE con «Menos malabares, más negocio» y la propuesta de valor', () => {
    renderProblem();
    expect(screen.getByTestId('second-presentation-opening')).toBeInTheDocument();
    expect(screen.getByText(/Menos malabares,/i)).toBeInTheDocument();
    expect(screen.getByText(/más negocio/i)).toBeInTheDocument();
    expect(screen.getByText(/Las operaciones de tu empresa/i)).toBeInTheDocument();
  });

  it('el ancla id="segunda-presentacion" existe SOLO en flujo (en cine el destino es la escena índice 1)', () => {
    const { unmount } = renderProblem();
    expect(document.getElementById('segunda-presentacion')).not.toBeNull();
    unmount();
    // en variante scene (cine) NO duplica el id — contrato de ids no duplicados
    render(
      <ProblemSection
        variant="scene"
      />
    );
    expect(document.getElementById('segunda-presentacion')).toBeNull();
  });

  it('«Siguiente · Todo conectado» navega por el mecanismo canónico (sin scrollIntoView directo)', () => {
    const onContinue = vi.fn();
    renderProblem({ onContinue });
    const cta = screen.queryByTestId('problem-continue-cta');
    expect(cta).not.toBeNull();
    fireEvent.click(cta!);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('sin handler canónico, el CTA de continuación no se renderiza (nunca un CTA muerto sobre el stage pineado)', () => {
    renderProblem();
    expect(screen.queryByTestId('problem-continue-cta')).toBeNull();
  });
});

describe('FINAL-POLISH-004 — escena 05: los tres caminos (PathsAccessSection)', () => {
  const renderAccess = (overrides: Partial<Parameters<typeof PathsAccessSection>[0]> = {}) =>
    render(
      <PathsAccessSection
        variant="flow"
        setShowLoginModal={vi.fn()}
        setLoginDefaultTab={vi.fn()}
        {...overrides}
      />
    );

  it('presenta los tres caminos con jerarquía editorial (sin segunda portada)', () => {
    renderAccess();
    expect(screen.getByTestId('path-ficha-costo')).toBeInTheDocument();
    expect(screen.getByTestId('path-costpro')).toBeInTheDocument();
    expect(screen.getByTestId('path-demo')).toBeInTheDocument();
    // NO repite el mensaje del hero ni una segunda marca de bienvenida
    expect(screen.queryByText(/Menos malabares/i)).toBeNull();
    // identificador editorial de la escena 05
    expect(screen.getByText(/Empieza a explorar/i)).toBeInTheDocument();
  });

  it('la Ficha de Costo abre la entrada real (enterFichaDeCosto → login si no hay sesión)', () => {
    const setShowLoginModal = vi.fn();
    const setLoginDefaultTab = vi.fn();
    renderAccess({ setShowLoginModal, setLoginDefaultTab });
    fireEvent.click(screen.getByTestId('path-ficha-costo'));
    expect(setShowLoginModal).toHaveBeenCalledWith(true);
    expect(setLoginDefaultTab).toHaveBeenCalledWith('login');
  });

  it('«Entrar a ADNegocio» usa la recuperación real de sesión (sin recarga del landing)', () => {
    const setShowLoginModal = vi.fn();
    const setLoginDefaultTab = vi.fn();
    renderAccess({ setShowLoginModal, setLoginDefaultTab });
    fireEvent.click(screen.getByTestId('path-costpro'));
    expect(setShowLoginModal).toHaveBeenCalledWith(true);
  });

  it('la demostración delega en el handler del orquestador (modal, sin registro)', () => {
    const onOpenDemo = vi.fn();
    renderAccess({ onOpenDemo });
    fireEvent.click(screen.getByTestId('path-demo'));
    expect(onOpenDemo).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('explore-features-cta')).toBeNull();
  });
});
