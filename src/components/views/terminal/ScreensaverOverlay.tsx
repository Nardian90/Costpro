'use client';

/**
 * MISIÓN ADN-ENTRADA-BLOQUEO-001 (§4/§5/§6/§7) — Pantalla de bloqueo de
 * ADNegocio (evolución del protector de pantalla ADN-3D-TRIMODE-001).
 *
 * UN SOLO MECANISMO, DOS ACTIVACIONES (misión §8): el bloqueo automático por
 * inactividad (5 min) y el botón manual «Bloquear» llegan AQUÍ y comparten el
 * MISMO desbloqueo.
 *
 * Cuando `useScreensaverStore.active`:
 *  - Capa OPACA instantánea (#050505): el contenido operativo desaparece en un
 *    frame — nada de datos sensibles tras una pantalla semitransparente
 *    (misión §9). La composición (NÚCLEO ADN + formulario) se desvanece dentro
 *    de esa capa opaca: elegante para el usuario, cerrada para la sesión.
 *  - El NÚCLEO ADN (WebGL existente, modo `screensaver`) es el salvapantallas:
 *    protagonista visual, composición centrada, sin elementos dispersos. NO
 *    interfiere con el formulario (capas separadas, pointer-events-none).
 *  - Identificación del usuario activo + formulario de contraseña.
 *  - DESBLOQUEO (misión §6): `supabase.auth.signInWithPassword` — el mecanismo
 *    de autenticación REAL existente. Sin validación artificial en el
 *    frontend, sin almacenar contraseñas en el navegador. Correcta → el
 *    contexto (vista, filtros, scroll) reaparece intacto. Incorrecta → la
 *    pantalla permanece, mensaje discreto, reintentos con enfriamiento.
 *  - CAMBIO DE USUARIO (misión §7): «Cerrar sesión y cambiar de usuario»
 *    ejecuta el signOut oficial (Supabase + store + caché) y regresa al
 *    landing con el modal de inicio de sesión abierto. Nunca se conserva la
 *    sesión anterior cambiando solo el nombre de usuario.
 *  - La interacción (clic/tap/Escape) ya NO desactiva: solo la contraseña
 *    correcta o el cierre de sesión. El shell debajo queda `inert`
 *    (TerminalShell) — ni foco ni clics ni lectores de pantalla lo alcanzan.
 *  - Al desbloquear, el overlay SE DESMONTA → el effect del componente 3D
 *    libera su GPU/canvas (cero consumo oculto).
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { Eye, EyeOff, LockKeyhole, LogOut } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabaseClient';
import { useAuthStore } from '@/store';
import { useScreensaverStore, LOCK_STORAGE_KEY } from '@/store/screensaver-store';
import { userService } from '@/services/user-service';
// ADN-UX-3D-INTEGRATION-001: loader compartido — un solo chunk de three.js
// para bloqueo y firma del hero del landing.
import { loadAdnCoreIdentity } from './views/dashboard/lazy';

import { logger } from '@/lib/logger';

const AdnCoreIdentity = dynamic(
  () => loadAdnCoreIdentity().then((m) => m.default),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        data-testid="screensaver-loading"
        className="h-full w-full animate-pulse"
        style={{ background: 'radial-gradient(ellipse at 50% 45%, #0d0d0d 0%, #050505 70%)' }}
      />
    ),
  }
);

/** Enfriamiento tras intentos fallidos (espejo del modal de login: 3 → 30 s). */
const MAX_FAILED_ATTEMPTS = 3;
const COOLDOWN_MS = 30_000;

/** Puente hacia el landing: abrir el modal de login tras «Cambiar de usuario». */
const PENDING_LOGIN_MODAL_KEY = 'adn-pending-login-modal';

/**
 * ¿Supabase Auth disponible? Se lee EN EL MOMENTO de validar (no al importar):
 * en pruebas el entorno se configura con vi.stubEnv DESPUÉS de cargar el
 * módulo, y en runtime la lectura diferida es equivalente.
 */
function supabaseAuthAvailable(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function ScreensaverOverlay() {
  const active = useScreensaverStore((s) => s.active);
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  // Composición interior (3D + tarjeta): se desvanece DENTRO de la capa opaca.
  const [visible, setVisible] = useState(false);
  // Desbloqueo
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Cambio de usuario
  const [signingOut, setSigningOut] = useState(false);
  // Enfriamiento anti fuerza bruta
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const passwordRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  /** ADN-LANDING-LOCK-002 (§8.6/C): TRAP DE FOCO — Tab/Shift+Tab ciclan solo
      entre los controles autorizados del overlay; el shell queda inert y sin
      foco. Enter/Space solo actúan en los controles del overlay (submit y
      cambio de usuario), nunca desbloquean por sí mismos. */
  const handleTrapKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !overlayRef.current) return;
    const nodes = overlayRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    );
    if (nodes.length === 0) return;
    const list = Array.from(nodes).filter((n) => n.offsetParent !== null || n === passwordRef.current);
    if (list.length === 0) return;
    const first = list[0];
    const last = list[list.length - 1];
    const current = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (current === first || !current || !overlayRef.current.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else if (current === last || !current || !overlayRef.current.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  };

  const initials = user?.fullName
    ? user.fullName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase()
    : '?';

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    // Reset limpio en cada bloqueo (la anterior sesión de bloqueo no contamina).
    setPassword('');
    setErrorMsg(null);
    setFailedAttempts(0);
    setCooldownUntil(0);
    setChecking(false);
    setSigningOut(false);
    // ADN-LANDING-LOCK-002 (§8.6): si el foco quedó en un control del shell
    // (p. ej. un Radix FocusScope abierto al bloquear), se suelta ANTES de
    // inertizar — el overlay es el único espacio enfocable.
    if (typeof document !== 'undefined') {
      const el = document.activeElement as HTMLElement | null;
      el?.blur?.();
    }
    const raf = requestAnimationFrame(() => setVisible(true));
    const focusTimer = setTimeout(() => passwordRef.current?.focus({ preventScroll: true }), 350);
    // ADN-LANDING-LOCK-002 (§8.6/C): guardia de foco — cualquier intento de
    // robar el foco hacia el shell inertizado (FocusScope de Radix, historial
    // de pestañas, restore del navegador) regresa al formulario autorizado.
    const refocus = (e: FocusEvent) => {
      const t = e.target as Node | null;
      if (t && overlayRef.current?.contains(t)) return;
      if (document.activeElement === passwordRef.current) return;
      passwordRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', refocus, true);
    // Guardia complementaria (§8.6): si el foco ABANDONA el overlay (Tab en
    // el último control, restore del navegador, script externo), regresa al
    // formulario autorizado. Los navegadores reales respetan el
    // preventDefault del Tab del trap; esta red cubre el resto.
    const focusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && overlayRef.current?.contains(next)) return;
      setTimeout(() => {
        if (!overlayRef.current) return;
        if (!overlayRef.current.contains(document.activeElement)) {
          passwordRef.current?.focus({ preventScroll: true });
        }
      }, 0);
    };
    document.addEventListener('focusout', focusOut, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(focusTimer);
      document.removeEventListener('focusin', refocus, true);
      document.removeEventListener('focusout', focusOut, true);
    };
  }, [active]);

  // Cuenta atrás visible del enfriamiento (solo mientras hay cooldown activo).
  useEffect(() => {
    if (cooldownUntil === 0) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownLeft(left);
      if (left === 0) setCooldownUntil(0);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [cooldownUntil]);

  if (!active) return null;

  const cooldownActive = cooldownLeft > 0;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || checking || cooldownActive) return;

    // Modo desarrollo sin Supabase (o sesión mocked): sin validación real que
    // hacer — el login de este entorno también es bypass. PRODUCCIÓN nunca
    // entra aquí (Supabase configurado + sesión real).
    if (!supabaseAuthAvailable() || useAuthStore.getState().isMocked) {
      useScreensaverStore.getState().deactivate();
      return;
    }

    setChecking(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(user?.email || '').toLowerCase().trim(),
        password,
      });
      if (error) {
        // Mensaje claro y discreto (misión §6): sin detalles internos.
        const invalid = error.status === 400 || /invalid|credentials/i.test(error.message);
        throw new Error(invalid ? 'Contraseña incorrecta.' : 'No se pudo validar la contraseña. Comprueba tu conexión e inténtalo de nuevo.');
      }
      // Contraseña correcta: la sesión queda revalidada/renovada por Supabase
      // (onAuthStateChange ya refresca el token en el store) — restaurar el
      // contexto exacto donde estaba el usuario.
      useScreensaverStore.getState().deactivate();
    } catch (err: unknown) {
      const next = failedAttempts + 1;
      setFailedAttempts(next);
      if (next >= MAX_FAILED_ATTEMPTS) {
        setCooldownUntil(Date.now() + COOLDOWN_MS);
        setErrorMsg('Demasiados intentos. Espera 30 segundos y vuelve a probar.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Contraseña incorrecta.');
      }
      setPassword('');
      passwordRef.current?.focus({ preventScroll: true });
    } finally {
      setChecking(false);
    }
  };

  const handleChangeUser = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // Misma vía oficial que el botón Salir (userService.logout →
      // supabase.auth.signOut) + limpieza de estado y caché. El landing se
      // abre con el modal de inicio de sesión listo para otro usuario.
      try {
        sessionStorage.setItem(PENDING_LOGIN_MODAL_KEY, '1');
      } catch { /* noop */ }
      await userService.logout();
    } catch (error: unknown) {
      logger.warn('AUTH', '[LOCKSCREEN]_LOGOUT_ERROR_(SILENT)', { data: error });
    } finally {
      useScreensaverStore.getState().deactivate();
      useAuthStore.getState().logout();
      queryClient.clear();
      setSigningOut(false);
    }
  };

  return createPortal(
    <div
      ref={overlayRef}
      data-testid="screensaver-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Pantalla de bloqueo de ADNegocio — introduce tu contraseña para continuar"
      onKeyDown={handleTrapKey}
      /* ADN-LANDING-LOCK-002 (§8.7): z DOMINANTE — por encima de cualquier
         portal/z-index de la app (SpeedDial z-110, CommandPalette z-100,
         POSPortalModal z-10000, toasts de sonner z-999999999). Con el `inert`
         del shell + el host de portales, NADA puede flotar ni operar encima. */
      className="fixed inset-0 z-[2147483000] bg-[#050505]"
    >
      {/* Composición interior: se desvanece dentro de la capa YA opaca — la
          sesión queda protegida desde el primer frame (misión §9). */}
      <div
        className={cn(
          'absolute inset-0 transition-opacity duration-400 ease-out',
          visible ? 'opacity-100' : 'opacity-0'
        )}
      >
        {/* ── Salvapantallas: NÚCLEO ADN ──────────────────────────────────
            Protagonista ambiental, centrado y contenido; nunca intercepta
            interacción ni compite con el formulario (capa separada). */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 select-none"
          style={{
            opacity: 0.5,
            maskImage: 'radial-gradient(ellipse 90% 85% at 50% 42%, black 55%, transparent 100%)',
            WebkitMaskImage: 'radial-gradient(ellipse 90% 85% at 50% 42%, black 55%, transparent 100%)',
          }}
        >
          <AdnCoreIdentity mode="screensaver" className="h-full w-full" />
        </div>

        {/* ── Contenido del bloqueo: identificación + desbloqueo ──────── */}
        <div className="absolute inset-0 flex flex-col items-center justify-center px-4 sm:px-6">
          <div
            className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-black/45 px-6 py-7 shadow-2xl backdrop-blur-md sm:px-8"
            data-testid="lock-card"
          >
            {/* Identificación del usuario activo (misión §6) */}
            <div className="flex flex-col items-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#22c55e] text-lg font-black uppercase tracking-tight text-[#05070A] shadow-[0_0_30px_rgba(34,197,94,0.25)]">
                {initials}
              </div>
              <p className="mt-3 text-sm font-bold text-white" data-testid="lock-user-name">
                {user?.fullName || 'Usuario'}
              </p>
              <p className="mt-0.5 text-xs text-white/45" data-testid="lock-user-email">
                {user?.email || 'sin correo'}
              </p>
              <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#22c55e]/25 bg-[#22c55e]/[0.07] px-3 py-1 text-[10px] font-black uppercase tracking-widest text-[#22c55e]">
                <LockKeyhole className="h-3 w-3" aria-hidden="true" />
                Sesión bloqueada
              </p>
            </div>

            {/* Desbloqueo por contraseña — validación REAL en Supabase Auth */}
            <form onSubmit={handleUnlock} className="mt-6 space-y-3" data-testid="lock-form">
              <div className="relative">
                <label htmlFor="lock-password" className="sr-only">
                  Contraseña de {user?.fullName || 'tu cuenta'}
                </label>
                <input
                  ref={passwordRef}
                  id="lock-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={checking || signingOut || cooldownActive}
                  autoComplete="current-password"
                  placeholder="Tu contraseña"
                  aria-invalid={!!errorMsg && !cooldownActive}
                  aria-describedby={errorMsg ? 'lock-error' : undefined}
                  data-testid="lock-password-input"
                  className="h-11 w-full rounded-xl border border-white/[0.12] bg-white/[0.04] pl-4 pr-11 text-sm text-white placeholder:text-white/30 outline-none transition-colors focus:border-[#22c55e]/60 focus:bg-white/[0.06] disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-white/40 transition-colors hover:text-white/70"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {errorMsg && (
                <p
                  id="lock-error"
                  role="alert"
                  data-testid="lock-error"
                  className="text-xs leading-relaxed text-red-400/90"
                >
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={!password || checking || signingOut || cooldownActive}
                data-testid="lock-unlock-button"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#22c55e] text-sm font-bold text-[#05070A] transition-all hover:bg-[#4ade80] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {checking ? (
                  <>
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#05070A]/30 border-t-[#05070A]" aria-hidden="true" />
                    Validando…
                  </>
                ) : cooldownActive ? (
                  `Espera ${cooldownLeft} s`
                ) : (
                  'Desbloquear'
                )}
              </button>
            </form>

            {/* Separador + cambio de usuario (misión §7) */}
            <div className="mt-6 border-t border-white/[0.07] pt-4">
              <button
                type="button"
                onClick={handleChangeUser}
                disabled={checking || signingOut}
                data-testid="lock-change-user"
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.1] text-xs font-semibold text-white/60 transition-colors hover:border-white/25 hover:text-white disabled:opacity-50"
              >
                {signingOut ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/20 border-t-white/70" aria-hidden="true" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Cerrar sesión y cambiar de usuario
              </button>
              <p className="mt-2 text-center text-[10px] leading-relaxed text-white/25">
                Termina esta sesión por completo para entrar con otras credenciales.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>,
    // MISIÓN ADN-LANDING-LOCK-002 (§8): portal a document.body con z DOMINANTE
    // (2147483000) — por encima de portales (SpeedDial/CommandPalette/POSPortal
    // Modal) y de los toasts de sonner (z-999999999, root layout, fuera del
    // shell). El shell queda inert aparte y los portales de la app montan en
    // el host del shell (heredan inert): nada flota ni opera sobre el bloqueo.
    document.body
  );
}

/** Limpieza defensiva: la marca persistente nunca debe sobrevivir al cierre. */
export function clearPersistedLockMark(): void {
  try {
    window.localStorage.removeItem(LOCK_STORAGE_KEY);
  } catch { /* noop */ }
}
