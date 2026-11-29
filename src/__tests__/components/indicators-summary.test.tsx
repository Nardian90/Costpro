/**
 * ADNEGOCIO-DASH (2026-11-29 · §1) — «Resumen de Indicadores» reorganizado.
 *
 * El Resumen conserva ÚNICAMENTE los tres indicadores operativos
 * (Transacciones · Ticket promedio · Unidades vendidas) en tres columnas
 * equilibradas. La tarjeta héroe de ventas netas, la referencia USD y la
 * tarjeta del dólar informal se RETIRAN de esta sección (la cambiaria se
 * reubica junto a «Acciones recientes» — misión §2; ver
 * informal-usd-rate-card.test.tsx).
 *
 * Reglas conservadas del diseño anterior (misión 2026-11-23 §3):
 *  · Valores + variación absoluta y % contra el mismo tramo del mes anterior.
 *  · Sin base de comparación (anterior = 0): SIN porcentaje, sin dividir
 *    entre cero.
 *  · Contexto: fechas de ambos períodos y momento de actualización.
 *  · Estados honestos: carga, error con reintento.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// ─── MOCK: hook comparativo (el componente consume el mismo hook que la vista) ──
let mockState: any = { data: undefined, isLoading: false, isError: false, error: null, refetch: vi.fn(async () => {}) };
const refetchMock = vi.fn(async () => {});
vi.mock('@/hooks/api/useProductComparison', () => ({
  useProductComparison: () => ({ ...mockState, refetch: mockState.refetch }),
  monthToDateWindow: () => ({
    from: new Date('2026-11-01T05:00:00.000Z'),
    to: new Date('2026-11-15T04:59:59.999Z'),
  }),
}));

vi.mock('@/store', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { user: { id: 'u1', role: 'admin', activeStoreId: 'store-1' } };
    return sel ? sel(state) : state;
  },
  useUIStore: (sel?: (s: unknown) => unknown) => {
    const state = { setCurrentView: vi.fn() };
    return sel ? sel(state) : state;
  },
}));

import { IndicatorsSummary } from '@/components/views/terminal/views/dashboard/IndicatorsSummary';
import { formatCurrency } from '@/lib/utils';

function fixtureData(opts?: { ops?: number; opsPrev?: number; ticket?: number; ticketPrev?: number }) {
  return {
    ventana: { from: new Date('2026-11-01T05:00:00.000Z'), to: new Date('2026-11-15T04:59:59.999Z') },
    ventanaAnterior: { from: new Date('2026-10-01T04:00:00.000Z'), to: new Date('2026-10-15T04:59:59.999Z') },
    actual: {
      kpi: {
        ops: opts?.ops ?? 3,
        gross_cup: 1600000, discounts_cup: 0, taxes_cup: 0, net_cup: 1600000,
        devolutions_cup: 0, devolutions_usd: 0,
        collected_usd: 0, collected_cup_equiv: 0,
        avg_ticket_cup: opts?.ticket ?? 500000, units_sold: 20, units_returned: 0,
        prev: {
          ops: opts?.opsPrev ?? 2, gross_cup: 1100000, discounts_cup: 0, net_cup: 1100000,
          devolutions_cup: 0, devolutions_usd: 0, collected_usd: 0,
          avg_ticket_cup: opts?.ticketPrev ?? 550000,
        },
      },
      products: { top_net: [], top_units: [], low_movement: [], total_net_cup: 1600000 },
    },
    anterior: { kpi: { ops: 2, net_cup: 1100000, avg_ticket_cup: 550000 }, products: { top_net: [], top_units: [], low_movement: [], total_net_cup: 1100000 } },
    ventasEnPeriodoActual: new Set<string>(),
    updatedAt: '2026-11-15T12:00:00.000Z',
  };
}

beforeEach(() => {
  mockState = { data: undefined, isLoading: false, isError: false, error: null, refetch: vi.fn(async () => {}) };
});
afterEach(cleanup);

describe('IndicatorsSummary — tres indicadores operativos en tres columnas (ADNEGOCIO-DASH §1)', () => {
  it('muestra Transacciones, Ticket promedio y Unidades con su comparación del período anterior', () => {
    mockState.data = fixtureData();
    render(<IndicatorsSummary />);
    // Los tres indicadores operativos presentes con sus valores
    expect(screen.getByTestId('kpi-ops').textContent).toContain('3');
    expect(screen.getByTestId('kpi-avg-ticket').textContent).toContain(formatCurrency(500000));
    expect(screen.getByTestId('kpi-units').textContent).toContain('20');
    // Variaciones: transacciones 3 vs 2 (+50.0%, +1); ticket 500k vs 550k (−9.1%)
    const opsBadge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(opsBadge?.textContent).toContain('+50.0%');
    const ticketBadge = screen.getByTestId('kpi-avg-ticket').querySelector('[data-testid="kpi-variation-badge"]');
    expect(ticketBadge?.textContent).toContain('-9.1%');
    // Unidades: sin variación inventada (el RPC no expone unidades anteriores)
    expect(screen.getByTestId('kpi-units').textContent).toMatch(/sin variación inventada/i);
    expect(screen.getByTestId('kpi-units').querySelector('[data-testid="kpi-variation-badge"]')).toBeNull();
    // Contexto: ambos períodos visibles + hora de actualización (conservados §1)
    expect(screen.getByTestId('kpi-periods').textContent).toContain('2026-11-01');
    expect(screen.getByTestId('kpi-periods').textContent).toContain('2026-10-01');
    expect(screen.getByTestId('kpi-updated')).toBeInTheDocument();
  });

  it('ADNEGOCIO-DASH §1: la tarjeta héroe de ventas, la nota USD y el dólar informal ya NO viven en el Resumen', () => {
    mockState.data = fixtureData();
    render(<IndicatorsSummary />);
    // Retirados de esta sección (misión §1: «únicamente los tres indicadores»)
    expect(screen.queryByTestId('kpi-sales-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-sales-value')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-usd-note')).not.toBeInTheDocument();
    // El mercado cambiario se reubica junto a «Acciones recientes» (§2)
    expect(screen.queryByTestId('fx-card')).not.toBeInTheDocument();
  });

  it('sin base de comparación (transacciones anteriores = 0): badge honesto, sin % ni división entre cero', () => {
    mockState.data = fixtureData({ opsPrev: 0 });
    render(<IndicatorsSummary />);
    const opsBadge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(opsBadge?.textContent).toContain('Sin base');
    // La diferencia absoluta sigue visible (3 − 0 = +3)
    const opsDiff = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-diff"]');
    expect(opsDiff?.textContent).toContain('+3');
  });

  it('descenso real en transacciones: variación negativa con dirección correcta', () => {
    mockState.data = fixtureData({ ops: 1, opsPrev: 4 });
    render(<IndicatorsSummary />);
    const badge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(badge?.textContent).toContain('-75.0%');
    expect(badge?.className).toContain('text-destructive');
  });

  it('carga: esqueleto honesto; error: aviso con reintento funcional', async () => {
    mockState.isLoading = true;
    const { unmount } = render(<IndicatorsSummary />);
    expect(screen.getByTestId('indicators-summary-loading')).toBeInTheDocument();
    unmount();

    mockState.isLoading = false;
    mockState.isError = true;
    mockState.error = new Error('RPC caído');
    render(<IndicatorsSummary />);
    expect(screen.getByTestId('indicators-summary-error').textContent).toContain('RPC caído');
    fireEvent.click(screen.getByTestId('indicators-summary-retry'));
    await waitFor(() => expect(mockState.refetch).toHaveBeenCalled());
  });
});
