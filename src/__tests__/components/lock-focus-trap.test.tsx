/**
 * MISIÓN ADN-LANDING-LOCK-002 (§8.6/C) — TRAP DE FOCO y teclado en la
 * pantalla de bloqueo.
 *
 * Solo la pantalla de bloqueo recibe interacción:
 *  - Tab / Shift+Tab ciclan EXCLUSIVAMENTE entre los controles autorizados
 *    del overlay (contraseña, ver contraseña, desbloquear, cambiar usuario).
 *  - Escape NO desbloquea; Enter solo actúa en el formulario autorizado
 *    (submit con validación real — cubierto en lock-screen.test).
 *  - El foco robado hacia fuera del overlay regresa al formulario (guardia
 *    focusin), y el foco previo del shell se suelta al bloquear.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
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
  userService: { logout: vi.fn(async () => undefined) },
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  try { localStorage.removeItem('adn-lock-active'); } catch { /* noop */ }
  useScreensaverStore.setState({ active: false });
  useAuthStore.setState({ user: mockUser, token: 't', status: 'authenticated_valid', isMocked: false });
  useScreensaverStore.getState().activate();
});

describe('ADN-LANDING-LOCK-002 — trap de foco de la pantalla de bloqueo', () => {
  it('Tab cicla solo dentro del overlay (sin escapar al shell)', async () => {
    const user = userEvent.setup();
    renderOverlay();
    await waitFor(() => expect(document.activeElement?.id).toBe('lock-password'));
    // Tab desde la contraseña → el foco permanece DENTRO del overlay (los
    // tabindex=-1 se saltan; jsdom no garantiza el orden exacto — se verifica
    // el invariante) y el ciclo del trap recorre el anillo autorizado.
    const overlay = document.querySelector('[data-testid="screensaver-overlay"]') as HTMLElement;
    await user.tab();
    expect(overlay.contains(document.activeElement)).toBe(true);
    const focusables = Array.from(
      overlay.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')
    ).filter((n) => n.getAttribute('tabindex') !== '-1');
    // Con la contraseña vacía: input + «cambiar de usuario» (el «Desbloquear»
    // está disabled y el ojo lleva tabindex=-1 por diseño)
    expect(focusables.length).toBeGreaterThanOrEqual(2);
    focusables[focusables.length - 1].focus();
    await user.tab();
    expect(overlay.contains(document.activeElement)).toBe(true);
    await user.tab({ shift: true });
    expect(overlay.contains(document.activeElement)).toBe(true);
  });

  it('Escape y clic en la pantalla NO desbloquean; solo la contraseña correcta', async () => {
    const user = userEvent.setup();
    renderOverlay();
    await waitFor(() => expect(document.activeElement?.id).toBe('lock-password'));
    await user.keyboard('{Escape}');
    expect(useScreensaverStore.getState().active).toBe(true);
    // clic en el fondo del overlay (fuera de los controles)
    fireEventClickBackdrop();
    expect(useScreensaverStore.getState().active).toBe(true);
    // Enter sin contraseña → no envía (botón disabled)
    await user.keyboard('{Enter}');
    expect(signInWithPasswordMock).not.toHaveBeenCalled();
    expect(useScreensaverStore.getState().active).toBe(true);
  });

  it('el foco robado hacia fuera del overlay regresa al formulario (guardia focusin)', async () => {
    renderOverlay();
    await waitFor(() => expect(document.activeElement?.id).toBe('lock-password'));
    // simular un robo de foco (p. ej. un FocusScope de Radix que no quedó inert)
    const outside = document.createElement('button');
    outside.id = 'outside-focus-thief';
    document.body.appendChild(outside);
    try {
      outside.focus();
      await waitFor(() => expect(document.activeElement?.id).toBe('lock-password'));
    } finally {
      outside.remove();
    }
  });
});

function fireEventClickBackdrop() {
  const overlay = document.querySelector('[data-testid="screensaver-overlay"]');
  (overlay as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
}
