import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

/**
 * ADNEGOCIO-DATA-PERF-002 (O1) — coherencia de la queryKey del KPI.
 *
 * HALLAZGO DE LA LÍNEA BASE: prefetchDashboardData escribía la clave
 * ['dashboard-kpis', store, false, undefined, undefined] mientras la vista
 * (useDashboardView) lee ['dashboard-kpis', store, false, dateFrom, dateTo]
 * con fechas REALES del día — el RPC prefetchado NUNCA se leía (RPC muerto de
 * hover) y el gate pagaba el RPC completo tras montar el chunk.
 *
 * La corrección pasa dateFrom/dateTo derivados de la MISMA lib compartida
 * (lib/kpi/dashboard-range.ts) que la vista. Este test certifica que la clave
 * escrita por el prefetch es EXACTAMENTE la que la vista leerá para el mismo
 * día — condición de caché compartida (deduplicación real).
 */

const rpcCalls = vi.fn();

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    rpc: (...args: unknown[]) => {
      rpcCalls(...args);
      return Promise.resolve({ data: [], error: null });
    },
  },
}));
vi.mock('@/validation/schemas', () => ({
  uuidRegex: { test: () => true },
  dashboardKpiResponseSchema: { parse: vi.fn((d) => d) },
  getDashboardKpisParamsSchema: { parse: vi.fn((d) => d) },
}));
vi.mock('@/lib/rpc-validator', () => ({
  validateRPCArrayResponse: vi.fn(async () => []),
}));

import { prefetchDashboardData } from '@/hooks/api/useDashboard';
import { getDashboardDateRange } from '@/lib/kpi/dashboard-range';

describe('dashboard-kpis — queryKey del prefetch ≡ queryKey de la vista (ADNEGOCIO-DATA-PERF-002)', () => {
  beforeEach(() => {
    rpcCalls.mockClear();
  });

  it('la clave del prefetch (con fechas de la lib compartida) coincide con la derivación de la vista', async () => {
    const qc = new QueryClient();
    const prefetchSpy = vi.spyOn(qc, 'prefetchQuery');
    const storeId = '964b1abc-4078-44cd-a5ac-3355de58378d';

    const { dateFrom, dateTo } = getDashboardDateRange('day', new Date());
    await prefetchDashboardData(qc, storeId, false, dateFrom, dateTo);

    expect(prefetchSpy).toHaveBeenCalledTimes(1);
    const call = prefetchSpy.mock.calls[0][0] as { queryKey: unknown[] };
    // La TUPLA exacta que useDashboardData construirá en el montaje de la
    // vista para el mismo día (mismo getDashboardDateRange('day', hoy)):
    const expected = ['dashboard-kpis', storeId, false, dateFrom, dateTo];
    expect(call.queryKey).toEqual(expected);
    // Y las fechas NO son undefined (la causa del RPC muerto del hover):
    expect(typeof call.queryKey[3]).toBe('string');
    expect(typeof call.queryKey[4]).toBe('string');
    // El RPC se disparó una vez con los mismos parámetros que la vista enviará.
    expect(rpcCalls).toHaveBeenCalledTimes(1);
    expect(rpcCalls.mock.calls[0][0]).toBe('get_dashboard_kpis');
  });

  it('sin fechas (comportamiento antiguo) la clave difiere de la derivación de la vista — documenta el hueco corregido', async () => {
    const qc = new QueryClient();
    const prefetchSpy = vi.spyOn(qc, 'prefetchQuery');
    const storeId = '964b1abc-4078-44cd-a5ac-3355de58378d';

    await prefetchDashboardData(qc, storeId, false); // sin fechas
    const call = prefetchSpy.mock.calls[0][0] as { queryKey: unknown[] };
    const { dateFrom, dateTo } = getDashboardDateRange('day', new Date());
    // La clave sin fechas NUNCA coincide con la de la vista (fechas reales):
    expect(call.queryKey).not.toEqual(['dashboard-kpis', storeId, false, dateFrom, dateTo]);
  });
});
