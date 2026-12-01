/**
 * MISIÓN FICHAS DE COSTO 2026-12-01 — §2 (auditoría independiente del PR #1768):
 * identificación PERMANENTE de la ficha activa dentro del espacio Experto.
 *
 * Valida CostSheetFichaIdBar:
 *   1. Muestra el nombre de la ficha (data-testid="ficha-activa-nombre") + código.
 *   2. «Guardada en la nube» cuando existe persistedDocId (persistencia real).
 *   3. «Sin guardar en la nube» cuando no hay persistedDocId.
 *   4. Fallback honesto «Ficha sin nombre» cuando no hay header.name.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const storeState: Record<string, unknown> = {
  data: null,
  persistedDocId: null,
};

vi.mock('@/store/cost-sheet-store', () => ({
  useCostSheetStore: (sel: (s: unknown) => unknown) => sel(storeState),
}));

// El componente no usa next-intl, pero el árbol de iconos (lucide) es estático.
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('MISIÓN FICHAS DE COSTO §2 — CostSheetFichaIdBar (ficha activa permanente)', () => {
  beforeEach(() => {
    storeState.data = null;
    storeState.persistedDocId = null;
  });

  it('muestra el nombre de la ficha y su código', async () => {
    storeState.data = { header: { name: 'VITALLCONS', code: 'FC-014' } };
    storeState.persistedDocId = 'uuid-doc-1';
    const { CostSheetFichaIdBar } = await import(
      '@/components/views/terminal/views/cost_sheet/CostSheetFichaIdBar'
    );
    render(<CostSheetFichaIdBar />);
    expect(screen.getByTestId('ficha-activa-nombre').textContent).toBe('VITALLCONS');
    expect(screen.getByText('#FC-014')).toBeTruthy();
  });

  it('muestra «Guardada en la nube» cuando la ficha está persistida', async () => {
    storeState.data = { header: { name: 'Ficha A', code: 'FC-001' } };
    storeState.persistedDocId = 'uuid-doc-1';
    const { CostSheetFichaIdBar } = await import(
      '@/components/views/terminal/views/cost_sheet/CostSheetFichaIdBar'
    );
    render(<CostSheetFichaIdBar />);
    expect(screen.getByText(/Guardada en la nube/i)).toBeTruthy();
    expect(screen.queryByText(/Sin guardar en la nube/i)).toBeNull();
  });

  it('muestra «Sin guardar en la nube» cuando NO está persistida (honesto vs autosave local)', async () => {
    storeState.data = { header: { name: 'Ficha B', code: null } };
    storeState.persistedDocId = null;
    const { CostSheetFichaIdBar } = await import(
      '@/components/views/terminal/views/cost_sheet/CostSheetFichaIdBar'
    );
    render(<CostSheetFichaIdBar />);
    expect(screen.getByText(/Sin guardar en la nube/i)).toBeTruthy();
    expect(screen.queryByText(/Guardada en la nube/i)).toBeNull();
  });

  it('cae a «Ficha sin nombre» cuando no hay header (fallback honesto)', async () => {
    storeState.data = null;
    const { CostSheetFichaIdBar } = await import(
      '@/components/views/terminal/views/cost_sheet/CostSheetFichaIdBar'
    );
    render(<CostSheetFichaIdBar />);
    expect(screen.getByTestId('ficha-activa-nombre').textContent).toBe('Ficha sin nombre');
  });
});
