/**
 * ADNEGOCIO-DASH · REVERT #1749 + RE-EJECUCIÓN DE LA MISIÓN (2026-11-29)
 * — IndicatorsSummary («Resumen de Indicadores»)
 *
 * Contrato tras el revert:
 *  · El Resumen conserva ÚNICAMENTE los tres indicadores operativos
 *    (Transacciones · Ticket promedio · Unidades vendidas) en tres columnas
 *    equilibradas (escritorio) y apiladas a ancho completo en móvil.
 *  · La héroe de ventas netas, la nota de referencia USD y la tarjeta del
 *    dólar informal NO viven en esta sección (la cambiaria se renderiza
 *    desde DashboardView, a la derecha de «Acciones recientes», con su
 *    diseño original — ver informal-usd-rate-card.test.tsx).
 *  · Badge de variación con el formato RESTAURADO (idéntico al previo al
 *    revert): % con dirección + diferencia con formatCurrency + «CUP».
 *  · Sin base de comparación (anterior = 0): SIN porcentaje, SIN división
 *    entre cero — badge «Sin base» + diferencia absoluta real.
 *  · Unidades vendidas: sin variación inventada (el RPC no expone unidades
 *    del período anterior).
 *  · Contexto: fechas de ambos períodos y momento de actualización.
 *  · Estados honestos: carga, error con reintento.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// ─── MOCK: hook comparativo (el componente consume el mismo hook que la vista) ──
let mockState: any = { data: undefined, isLoading: false, isError: false, error: null, refetch: vi.fn(async () => {}) };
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

describe('IndicatorsSummary — tres indicadores operativos en tres columnas (ADNEGOCIO-DASH revert #1749)', () => {
  it('muestra Transacciones, Ticket promedio y Unidades con su comparación del período anterior', () => {
    mockState.data = fixtureData();
    render(<IndicatorsSummary />);
    // Los tres indicadores operativos presentes con sus valores
    expect(screen.getByTestId('kpi-ops').textContent).toContain('3');
    expect(screen.getByTestId('kpi-avg-ticket').textContent).toContain(formatCurrency(500000));
    expect(screen.getByTestId('kpi-units').textContent).toContain('20');
    // Variaciones: transacciones 3 vs 2 (+50.0%); ticket 500k vs 550k (−9.1%)
    const opsBadge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(opsBadge?.textContent).toContain('+50.0%');
    // Formato RESTAURADO del badge: diferencia con formatCurrency + «CUP»
    const opsDiff = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-diff"]');
    expect(opsDiff?.textContent).toContain(formatCurrency(1));
    expect(opsDiff?.textContent).toContain('CUP');
    const ticketBadge = screen.getByTestId('kpi-avg-ticket').querySelector('[data-testid="kpi-variation-badge"]');
    expect(ticketBadge?.textContent).toContain('-9.1%');
    // Unidades: sin variación inventada (el RPC no expone unidades anteriores)
    expect(screen.getByTestId('kpi-units').textContent).toMatch(/sin variación inventada/i);
    expect(screen.getByTestId('kpi-units').querySelector('[data-testid="kpi-variation-badge"]')).toBeNull();
    // Contexto: ambos períodos visibles + hora de actualización (conservados)
    expect(screen.getByTestId('kpi-periods').textContent).toContain('2026-11-01');
    expect(screen.getByTestId('kpi-periods').textContent).toContain('2026-10-01');
    expect(screen.getByTestId('kpi-updated')).toBeInTheDocument();
  });

  it('ADNEGOCIO-DASH (revert #1749): la héroe de ventas, la nota USD y el dólar informal ya NO viven en el Resumen', () => {
    mockState.data = fixtureData();
    render(<IndicatorsSummary />);
    // La héroe de ventas netas se retiró de la sección (misión §1:
    // «únicamente los tres indicadores operativos»)
    expect(screen.queryByTestId('kpi-sales-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-sales-value')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-usd-note')).not.toBeInTheDocument();
    // La tarjeta cambiaria vive junto a «Acciones recientes» (DashboardView),
    // NO dentro del Resumen — su diseño original intacto (revert del rediseño)
    expect(screen.queryByTestId('fx-card')).not.toBeInTheDocument();
  });

  it('sin base de comparación (transacciones anteriores = 0): badge honesto, sin % ni división entre cero', () => {
    mockState.data = fixtureData({ opsPrev: 0 });
    render(<IndicatorsSummary />);
    const opsBadge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(opsBadge?.textContent).toContain('Sin base');
    // La diferencia absoluta real sigue visible (3 − 0 = +3), formato CUP
    const opsDiff = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-diff"]');
    expect(opsDiff?.textContent).toContain(formatCurrency(3));
  });

  it('descenso real en transacciones: variación negativa con dirección correcta', () => {
    mockState.data = fixtureData({ ops: 1, opsPrev: 4 });
    render(<IndicatorsSummary />);
    const badge = screen.getByTestId('kpi-ops').querySelector('[data-testid="kpi-variation-badge"]');
    expect(badge?.textContent).toContain('-75.0%');
    expect(badge?.className).toContain('text-destructive');
  });

  it('descenso real en ticket promedio: variación negativa con dirección correcta', () => {
    mockState.data = fixtureData({ ticket: 500000, ticketPrev: 1000000 });
    render(<IndicatorsSummary />);
    const badge = screen.getByTestId('kpi-avg-ticket').querySelector('[data-testid="kpi-variation-badge"]');
    expect(badge?.textContent).toContain('-50.0%');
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
