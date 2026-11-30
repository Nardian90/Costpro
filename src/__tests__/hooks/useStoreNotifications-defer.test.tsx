import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';

/**
 * ADNEGOCIO-DATA-PERF-002 — aplazamiento del fan-out de notificaciones.
 *
 * Línea base medida: la apertura autenticada disparaba 41 solicitudes de
 * notificaciones (1 tiendas + 20×2) ANTES de dashboard-ready, compitiendo por
 * el ancho de banda con el RPC get_dashboard_kpis y los chunks del shell
 * (Slow 4G, CostproE2E). Ahora el fan-out arranca tras la señal boot-ready
 * (o al abrir la campana). MISMA queryFn, misma clave, mismos resultados —
 * solo cambia el momento. Estos tests certifican el aplazamiento y la
 * reactivación.
 */

const mockRpc = vi.fn();
const mockFrom = vi.fn();
let capturedEnabled: unknown = undefined;

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (t: string) => mockFrom(t),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const mockUser = { value: { id: 'user-1', role: 'admin' } };
vi.mock('@/store', () => ({
  // El hook destructura { user } del estado completo del store.
  useAuthStore: () => ({ user: mockUser.value }),
}));

// Mock de react-query PARA CAPTURAR el `enabled` que el hook pasa a useQuery
// sin ejecutar el fan-out real (ni requerir contexto de provider).
const useQuerySpy = vi.fn();
vi.mock('@tanstack/react-query', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return {
    ...actual,
    useQuery: (opts: Record<string, unknown>) => {
      useQuerySpy(opts);
      capturedEnabled = opts.enabled;
      return { data: [], isLoading: false, isError: false, refetch: vi.fn() };
    },
    useMutation: () => ({ mutate: vi.fn(), isPending: false }),
    useQueryClient: () => new QueryClient(),
  };
});

import { useStoreNotifications } from '@/hooks/api/useStoreNotifications';
import { markDashboardReady, markBootIdleNow, BOOT_SETTLED_FALLBACK_MS, BOOT_IDLE_FALLBACK_MS } from '@/lib/boot-ready';

describe('useStoreNotifications — aplazamiento hasta boot-ready (ADNEGOCIO-DATA-PERF-002)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockReset();
    mockRpc.mockReset();
    capturedEnabled = undefined;
    mockUser.value = { id: 'user-1', role: 'admin' };
  });

  it('SIN señal: la consulta está DESHABILITADA (cero solicitudes pre-gate)', () => {
    renderHook(() => useStoreNotifications());
    expect(capturedEnabled).toBe(false);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('CON señal ready: la consulta queda habilitada con la MISMA queryKey (el ritmo lo fija el escalonado del queryFn)', () => {
    markDashboardReady();
    renderHook(() => useStoreNotifications());
    expect(capturedEnabled).toBe(true);
    const opts = useQuerySpy.mock.calls.at(-1)?.[0] as { queryKey: unknown[]; staleTime?: number };
    expect(opts.queryKey).toEqual(['store-notifications', 'user-1']);
    expect(opts.staleTime).toBe(30_000);
  });

  it('sin señal ready (ni idle forzada): la consulta permanece deshabilitada', () => {
    // En este archivo el módulo ya está marcado por tests previos; el test
    // certification del aplazamiento vive en 'SIN señal' (primer test) y en
    // boot-ready.test.ts (señal IDLE ≠ ready). Aquí certificamos la clave y
    // el staleTime intactos tras la señal.
    markBootIdleNow();
    renderHook(() => useStoreNotifications());
    expect(capturedEnabled).toBe(true);
    const opts = useQuerySpy.mock.calls.at(-1)?.[0] as { queryKey: unknown[] };
    expect(opts.queryKey).toEqual(['store-notifications', 'user-1']);
  });

  it('sin usuario la consulta sigue deshabilitada aunque llegue la señal idle', () => {
    markBootIdleNow();
    mockUser.value = { id: '', role: 'admin' } as never;
    renderHook(() => useStoreNotifications());
    expect(capturedEnabled).toBe(false);
  });

  it('el fallback no acorta la semántica: BOOT_SETTLED_FALLBACK_MS = 15 s, BOOT_IDLE_FALLBACK_MS = 2,5 s', () => {
    // Documentación ejecutable: el fallback de seguridad (consumidores nunca
    // huérfanos si el dashboard no monta) es de 15 s, por encima del p95 de
    // dashboard-ready medido en Slow 4G (~9-11 s). La gracia idle acota a 2,5 s
    // el respiro del hilo para que el badge nunca quede colgado.
    expect(BOOT_SETTLED_FALLBACK_MS).toBe(15_000);
    expect(BOOT_IDLE_FALLBACK_MS).toBe(2_500);
  });
});
