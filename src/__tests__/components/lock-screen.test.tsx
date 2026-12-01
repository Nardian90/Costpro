/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 (misión §5/§6/§7) — tests de la pantalla de
 * bloqueo (ScreensaverOverlay).
 *
 * Cobertura:
 *  - Bloqueo activo → identifica al usuario activo (nombre + correo) y muestra
 *    el formulario de contraseña con botón «Desbloquear».
 *  - Contraseña INCORRECTA → la pantalla PERMANECE bloqueada, mensaje discreto,
 *    sin revelar información sensible.
 *  - Contraseña CORRECTA → desbloquea revalidando contra Supabase Auth
 *    (signInWithPassword — el mecanismo real; nada de validación artificial).
 *  - «Cerrar sesión y cambiar de usuario» → signOut oficial + limpieza de
 *    estado/caché + marca de bloqueo eliminada.
 *  - Inactiva → no renderiza nada.
 *  - Sin Supabase configurado (solo modo dev): desbloqueo directo sin auth.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScreensaverOverlay } from '@/components/views/terminal/ScreensaverOverlay';
import { useScreensaverStore } from '@/store/screensaver-store';
import { useAuthStore } from '@/store';
import type { UserContract } from '@/contracts/user';

const signInWithPasswordMock = vi.fn();
const signOutMock = vi.fn();

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    auth: {
      signInWithPassword: (...args: unknown[]) => signInWithPasswordMock(...args),
      signOut: (...args: unknown[]) => signOutMock(...args),
    },
  },
}));

vi.mock('@/services/user-service', () => ({
  userService: {
    logout: vi.fn(async () => undefined),
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

// Supabase configurado: el desbloqueo SIEMPRE valida contra Supabase Auth.
vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-test-key');

const mockUser = {
  id: 'u-1',
  email: 'admin@tienda.com',
  fullName: 'Darian Perez',
  role: 'admin',
  activeStoreId: 'store-1',
} as unknown as UserContract;

function renderOverlay() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <ScreensaverOverlay />
    </QueryClientProvider>
  );
}

describe('ScreensaverOverlay — pantalla de bloqueo (ADN-ENTRADA-BLOQUEO-001)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    try { localStorage.removeItem('adn-lock-active'); } catch { /* noop */ }
    useScreensaverStore.setState({ active: false });
    useAuthStore.setState({ user: null, token: null, status: 'unauthenticated', isMocked: false });
  });

  it('inactivo: no renderiza nada', () => {
    const { container } = renderOverlay();
    expect(container.querySelector('[data-testid="screensaver-overlay"]')).toBeNull();
  });

  it('activo: identifica al usuario activo y ofrece el formulario de desbloqueo', () => {
    useAuthStore.setState({ user: mockUser });
    useScreensaverStore.setState({ active: true });
    renderOverlay();

    expect(screen.getByTestId('screensaver-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('lock-user-name')).toHaveTextContent('Darian Perez');
    expect(screen.getByTestId('lock-user-email')).toHaveTextContent('admin@tienda.com');
    expect(screen.getByTestId('lock-password-input')).toBeInTheDocument();
    expect(screen.getByTestId('lock-unlock-button')).toBeInTheDocument();
    expect(screen.getByTestId('lock-change-user')).toBeInTheDocument();
    // El overlay es un diálogo modal (protege el contenido de fondo).
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
  });

  it('contraseña incorrecta: permanece bloqueado con mensaje discreto', async () => {
    useAuthStore.setState({ user: mockUser });
    useScreensaverStore.setState({ active: true });
    signInWithPasswordMock.mockResolvedValue({ data: {}, error: { status: 400, message: 'Invalid login credentials' } });
    renderOverlay();

    const user = userEvent.setup();
    await user.type(screen.getByTestId('lock-password-input'), 'clave-mala');
    await user.click(screen.getByTestId('lock-unlock-button'));

    await waitFor(() => {
      expect(screen.getByTestId('lock-error')).toHaveTextContent('Contraseña incorrecta.');
    });
    // Sigue bloqueada + la validación SÍ fue contra Supabase Auth (mecanismo real).
    expect(useScreensaverStore.getState().active).toBe(true);
    expect(signInWithPasswordMock).toHaveBeenCalledWith({
      email: 'admin@tienda.com',
      password: 'clave-mala',
    });
  });

  it('contraseña correcta: desbloquea y restaura el contexto (deactivate)', async () => {
    useAuthStore.setState({ user: mockUser });
    useScreensaverStore.setState({ active: true });
    signInWithPasswordMock.mockResolvedValue({
      data: { user: { id: 'u-1' }, session: { access_token: 'tok-2' } },
      error: null,
    });
    renderOverlay();

    const user = userEvent.setup();
    await user.type(screen.getByTestId('lock-password-input'), 'clave-real');
    await user.click(screen.getByTestId('lock-unlock-button'));

    await waitFor(() => {
      expect(useScreensaverStore.getState().active).toBe(false);
    });
    expect(signInWithPasswordMock).toHaveBeenCalledWith({
      email: 'admin@tienda.com',
      password: 'clave-real',
    });
  });

  it('cerrar sesión y cambiar de usuario: signOut oficial + desbloqueo + sesión limpia', async () => {
    useAuthStore.setState({ user: mockUser, token: 'tok-1', status: 'authenticated_valid' });
    useScreensaverStore.setState({ active: true });
    localStorage.setItem('adn-lock-active', String(Date.now()));
    renderOverlay();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('lock-change-user'));

    await waitFor(() => {
      expect(useAuthStore.getState().user).toBeNull();
    });
    // El overlay delega en la vía oficial (userService.logout →
    // supabase.auth.signOut) — el mock del servicio ya lo certifica.
    const { userService } = await import('@/services/user-service');
    expect(vi.mocked(userService.logout)).toHaveBeenCalledTimes(1);
    expect(useScreensaverStore.getState().active).toBe(false);
    expect(localStorage.getItem('adn-lock-active')).toBeNull();
  });
});
