/**
 * MISIÓN ADN-LANDING-CONSISTENCIA-005 — sistema de CTA único + header
 * presente desde la primera pantalla.
 *
 * 1. LandingCta: variantes (primary/secondary), tamaños (sm/md/lg), estados
 *    (disabled), semántica correcta (button vs Link interno vs <a> externo)
 *    y a11y (aria-labelledby precede a aria-label).
 * 2. LandingHeader: navegación SIEMPRE visible (sin clases de ocultamiento)
 *    y su CTA «Iniciar» con el sistema compartido.
 * 3. Contrato de composición del hero: botones del hero usan LandingCta y
 *    conservan sus testids (contrato E2E intacto).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import LandingCta from '@/components/landing/LandingCta';
import LandingHeader from '@/components/landing/LandingHeader';
import HeroSection from '@/components/landing/HeroSection';
import InteractiveDemoModal from '@/components/landing/InteractiveDemoModal';
import { SceneFeatures } from '@/components/landing/cinema/SceneContent';
import { enterFichaDeCosto } from '@/lib/fcEntry';

vi.mock('@/lib/auth-recovery', () => ({
  entrarACostpro: vi.fn(async ({ openLogin }: { openLogin: () => void }) => {
    openLogin();
  }),
}));

vi.mock('@/lib/fcEntry', () => ({
  enterFichaDeCosto: vi.fn(async (openLogin: () => void) => {
    openLogin();
    return true;
  }),
}));

vi.mock('@/components/landing/demo/InteractiveDemo', () => ({
  default: () => <div data-testid="demo-stub" />,
}));

const noopRef = { current: null } as React.RefObject<never>;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CONSISTENCIA-005 · LandingCta — sistema único de botones', () => {
  it('primary: button esmeralda con sombra contenida, sin translate de hover', () => {
    render(<LandingCta onClick={() => {}}>Iniciar</LandingCta>);
    const btn = screen.getByRole('button', { name: 'Iniciar' });
    expect(btn.className).toContain('bg-[#22c55e]');
    expect(btn.className).toContain('rounded-full');
    expect(btn.className).not.toContain('translate-y'); // sin salto en hover (§1)
    expect(btn.className).not.toContain('36px'); // sin glows pesados del hero antiguo
  });

  it('secondary: contorno blanco (jerarquía clara primario/secundario)', () => {
    render(<LandingCta variant="secondary" onClick={() => {}}>Conocer</LandingCta>);
    const btn = screen.getByRole('button', { name: 'Conocer' });
    expect(btn.className).toContain('border-white/[0.14]');
    expect(btn.className).not.toContain('bg-[#22c55e]');
  });

  it('tamaños definidos: sm 38 / md 46 / lg 48 (proporciones §1)', () => {
    render(
      <>
        <LandingCta size="sm" testId="cta-sm">a</LandingCta>
        <LandingCta size="md" testId="cta-md">b</LandingCta>
        <LandingCta size="lg" testId="cta-lg">c</LandingCta>
      </>
    );
    expect(screen.getByTestId('cta-sm').className).toContain('min-h-[38px]');
    expect(screen.getByTestId('cta-md').className).toContain('min-h-[46px]');
    expect(screen.getByTestId('cta-lg').className).toContain('min-h-[48px]');
  });

  it('disabled: inerte, con opacidad y sin sombra', () => {
    const onClick = vi.fn();
    render(<LandingCta disabled onClick={onClick}>Bloqueado</LandingCta>);
    const btn = screen.getByRole('button', { name: 'Bloqueado' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.className).toContain('disabled:opacity-40');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('href interno → next/link (navegación client-side conservada)', () => {
    render(<LandingCta href="/gaceta">Novedades</LandingCta>);
    const a = screen.getByRole('link', { name: 'Novedades' });
    expect(a.getAttribute('href')).toBe('/gaceta');
  });

  it('href externo → <a> plano con target/rel', () => {
    render(
      <LandingCta href="https://wa.me/5353183215" target="_blank" rel="noopener noreferrer">
        WhatsApp
      </LandingCta>
    );
    const a = screen.getByRole('link', { name: 'WhatsApp' });
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('a11y: aria-labelledby/describedby preceden a aria-label cuando existen', () => {
    const { rerender } = render(
      <LandingCta href="/gaceta" labelledBy="t" describedBy="d" ariaLabel="respaldo">
        CTA
      </LandingCta>
    );
    const withRefs = screen.getByRole('link');
    expect(withRefs.getAttribute('aria-labelledby')).toBe('t');
    expect(withRefs.getAttribute('aria-describedby')).toBe('d');
    expect(withRefs.getAttribute('aria-label')).toBeNull();

    rerender(<LandingCta href="/gaceta" ariaLabel="respaldo">CTA</LandingCta>);
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe('respaldo');
  });
});

describe('CONSISTENCIA-005 · LandingHeader — mismo menú desde la primera pantalla', () => {
  function renderHeader() {
    return render(
      <LandingHeader
        showMobileNav={false}
        setShowMobileNav={vi.fn()}
        setShowLoginModal={vi.fn()}
        setLoginDefaultTab={vi.fn()}
        onNavigate={vi.fn()}
      />
    );
  }

  it('el menú superior se renderiza SIEMPRE visible (sin ocultamiento LOCK-002)', () => {
    const { container } = renderHeader();
    const nav = container.querySelector('nav[aria-label="Navegación principal"]');
    expect(nav).not.toBeNull();
    // sin las clases de ocultamiento que lo escondían en la primera pantalla
    expect(nav!.className).not.toContain('opacity-0');
    expect(nav!.className).not.toContain('-translate-y-full');
    expect(nav!.className).not.toContain('pointer-events-none');
  });

  it('mismo sistema de navegación: ruta real de Novedades + 3 capítulos + Iniciar', () => {
    renderHeader();
    expect(screen.getByTestId('nav-novedades')).toBeInTheDocument();
    expect(screen.getByTestId('nav-features')).toBeInTheDocument();
    expect(screen.getByTestId('nav-como-funciona')).toBeInTheDocument();
    expect(screen.getByTestId('nav-faq')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Iniciar en ADNegocio' })).toBeInTheDocument();
  });

  it('Iniciar abre el flujo de autenticación existente (sin recarga)', () => {
    const setShowLoginModal = vi.fn();
    const setLoginDefaultTab = vi.fn();
    render(
      <LandingHeader
        showMobileNav={false}
        setShowMobileNav={vi.fn()}
        setShowLoginModal={setShowLoginModal}
        setLoginDefaultTab={setLoginDefaultTab}
        onNavigate={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar en ADNegocio' }));
    expect(setShowLoginModal).toHaveBeenCalledWith(true);
    expect(setLoginDefaultTab).toHaveBeenCalledWith('login');
  });
});

describe('CONSISTENCIA-005 · Hero — CTAs con el sistema compartido (contratos intactos)', () => {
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

  it('los dos CTAs del hero conservan sus testids y usan LandingCta (misma pastilla)', () => {
    renderHero();
    const iniciar = screen.getByTestId('hero-iniciar');
    const conocer = screen.getByTestId('hero-conocer');
    // mismo lenguaje visual del sistema compartido
    expect(iniciar.className).toContain('rounded-full');
    expect(iniciar.className).toContain('bg-[#22c55e]');
    expect(iniciar.className).toContain('min-h-[48px]'); // lg — antes 54px
    expect(conocer.className).toContain('border-white/[0.14]');
    expect(conocer.className).toContain('min-h-[48px]');
  });

  it('Iniciar (hero) abre el login real; Conocer delega en el orquestador', () => {
    const setShowLoginModal = vi.fn();
    const onConocer = vi.fn();
    renderHero({ setShowLoginModal, onConocer });
    fireEvent.click(screen.getByTestId('hero-iniciar'));
    expect(setShowLoginModal).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByTestId('hero-conocer'));
    expect(onConocer).toHaveBeenCalledTimes(1);
  });

  it('la firma central mantiene la marca (identidad) sin textos comerciales', () => {
    renderHero();
    expect(screen.getByText(/ADN/)).toBeInTheDocument(); // wordmark
    // kicker descriptivo (posicionamiento del producto, mismo texto del <title>)
    expect(screen.getByText(/Plataforma empresarial integral/i)).toBeInTheDocument();
    // PROHIBIDO en el primer viewport (misión §3.1 — intacto)
    expect(screen.queryByText(/Menos malabares/i)).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull(); // el header vive en LandingPage, no en el hero
  });
});

/* CIERRE 2026-12-05 — unificación de los CTAs que quedaron fuera del sistema
   tras la misión principal (expediente §2-cierre): SceneFeatures, la fila de
   FeaturesSection, la pareja teal de ServicesStorySection y el pie del
   InteractiveDemoModal entran TODOS a LandingCta. */
describe('CONSISTENCIA-005 · cierre — CTAs pendientes dentro del sistema', () => {
  const AREAS_MIN = [{ n: '01', title: 'Finanzas', desc: 'Estados financieros, caja, ingresos y egresos' }];

  it('SceneFeatures «Crear ficha gratis»: LandingCta sm (38px) con /fc/ + aria-label intactos', () => {
    render(<SceneFeatures areas={AREAS_MIN} />);
    const cta = screen.getByRole('link', { name: 'Crear una ficha de costo gratis' });
    // next/link normaliza la barra final en el DOM (/fc/ → /fc); la navegación
    // REAL nunca la usa: el click la intercepta (preventDefault) y delega en
    // enterFichaDeCosto, que conserva el destino /fc/ del sistema de entrada.
    expect(cta.getAttribute('href')).toBe('/fc');
    // lenguaje visual del sistema compartido (sm compacto, primario esmeralda)
    expect(cta.className).toContain('min-h-[38px]');
    expect(cta.className).toContain('bg-[#22c55e]');
    expect(cta.className).toContain('rounded-full');
  });

  it('SceneFeatures: el click intercepta y delega en enterFichaDeCosto (sin navegación directa)', () => {
    render(<SceneFeatures areas={AREAS_MIN} />);
    fireEvent.click(screen.getByRole('link', { name: 'Crear una ficha de costo gratis' }));
    const enterMock = vi.mocked(enterFichaDeCosto);
    expect(enterMock).toHaveBeenCalledTimes(1);
    expect(enterMock.mock.calls[0][0]).toBeTypeOf('function'); // openLogin callback
  });

  it('InteractiveDemoModal: el pie ya no usa teal #004d40 — pareja sm del sistema con handlers intactos', () => {
    const setShowDemoModal = vi.fn();
    render(
      <InteractiveDemoModal showDemoModal={true} setShowDemoModal={setShowDemoModal} />
    );
    const crear = screen.getByRole('button', { name: 'Crear ficha gratis' });
    const entrar = screen.getByRole('button', { name: 'Entrar a ADNegocio' });
    expect(crear.className).toContain('bg-[#22c55e]');
    expect(crear.className).toContain('min-h-[38px]');
    expect(crear.className).not.toContain('#004d40');
    expect(entrar.className).toContain('border-white/[0.14]'); // secondary del sistema

    fireEvent.click(crear);
    expect(setShowDemoModal).toHaveBeenCalledWith(false);
    expect(enterFichaDeCosto).toHaveBeenCalledTimes(1);
  });
});
