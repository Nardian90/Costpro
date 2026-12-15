/**
 * Tests — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PILOT-001
 * Adaptación responsive de CostSheetFlatTable (tabla del modo Experto).
 *
 * Valida, sin tocar la lógica de selección/edición:
 *   1. El colgroup declara la columna CONCEPTO con ancho explícito ≥180px
 *      (defecto medido: sin él, el CSS compartido .data-table la aplastaba a
 *      0px <640px y los nombres de concepto desaparecían).
 *   2. Las celdas de CONCEPTO llevan max-width del mismo ancho (palanca que
 *      encoge la tabla en el régimen width:max-content !important ≥640px).
 *   3. Sin overflow real (jsdom) NO se renderizan indicadores de desplazamiento
 *      ni la leyenda — sin pistas falsas.
 *   4. El modelo de columnas FC_COLUMNS (5 columnas y su orden) se conserva.
 *   5. La selección y navegación por teclado se conservan (ring en celda activa
 *      tras ArrowRight).
 */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), warning: vi.fn() } }));
vi.mock('@/store', () => ({
  useUIStore: (sel: any) =>
    typeof sel === 'function'
      ? sel({ setActiveCostSection: vi.fn(), setPendingAuditFilter: vi.fn(), activeCostSection: 'main' })
      : { setActiveCostSection: vi.fn(), setPendingAuditFilter: vi.fn(), activeCostSection: 'main' },
}));
vi.mock('@/store/cost-sheet-store', () => ({
  useCostSheetStore: (sel: any) =>
    sel({
      updateValue: vi.fn(), addMainRow: vi.fn(), removeMainRow: vi.fn(),
      reorderMainRow: vi.fn(), removeMainSection: vi.fn(),
    }),
}));
vi.mock('@/hooks/logic/useCellEditor', () => ({
  useCellEditor: () => ({ setField: vi.fn(), saveVH: vi.fn(), saveTotal: vi.fn(), applySuggested: vi.fn() }),
  useFormulaSuggestions: () => [],
  getRowDiagnostics: () => ({
    isRowPercent: false, isResult: false, safeCalculated: { total: 0, calculatedVH: 0, valorHistorico: 0 },
    criticalErrors: [], warningErrors: [], hasEngineWarnings: false,
  }),
}));
vi.mock('@/services/excel-service', () => ({ exportSectionToExcel: vi.fn() }));
vi.mock('./cost-sheet-view-shared', () => ({ handleImportSectionExcel: vi.fn() }));
vi.mock('./FormulaEditor', () => ({
  FormulaEditor: () => React.createElement('div', { 'data-testid': 'formula-editor-stub' }),
}));

import CostSheetFlatTable, { FC_COLUMNS } from '@/components/views/terminal/views/cost_sheet/CostSheetFlatTable';

const SECTIONS: any[] = [{
  id: '1',
  label: 'SECCIÓN 1: GASTO MATERIAL',
  rows: [
    { id: '1.1', label: 'GASTO MATERIAL', um: 'Pesos', valorHistorico: 0, children: [] },
    { id: '1.2', label: 'Dieta de trabajadores', um: 'Pesos', valorHistorico: 0, children: [] },
  ],
}];

describe('Responsive-expert-table-001 — CostSheetFlatTable', () => {
  beforeAll(() => {
    // jsdom no implementa scrollIntoView (el guard del componente ya lo cubre)
    if (typeof (Element.prototype as any).scrollIntoView !== 'function') {
      (Element.prototype as any).scrollIntoView = vi.fn();
    }
  });

  it('el modelo FC_COLUMNS conserva las 5 columnas y su orden', () => {
    expect([...FC_COLUMNS]).toEqual(['no', 'label', 'um', 'vh', 'total']);
  });

  it('el colgroup declara CONCEPTO con ancho explícito ≥180px', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    await vi.waitFor(() => {
      const cols = container.querySelectorAll('colgroup col');
      expect(cols.length).toBe(5);
      // Estado asentado tras el efecto de medición (jsdom: floor 180)
      expect(Number(cols[1].getAttribute('style')?.match(/width:\s*(\d+)/)?.[1] ?? 0)).toBeGreaterThanOrEqual(180);
    });
  });

  it('las celdas CONCEPTO llevan max-width y las acciones hover no ocupan flujo <sm', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    await vi.waitFor(() => {
      const labelCell = container.querySelector('[data-cell$=":1"]') as HTMLElement;
      expect(labelCell).toBeDefined();
      expect(Number(labelCell.style.maxWidth.replace('px', ''))).toBeGreaterThanOrEqual(180);
      // Acciones flotantes: overlay (absolute) oculto <sm — no participan en el ancho
      const actions = labelCell.querySelector('.opacity-0') as HTMLElement | null;
      expect(actions?.className).toContain('hidden');
      expect(actions?.className).toContain('sm:flex');
      expect(actions?.className).toContain('absolute');
    });
  });

  it('sin overflow real no hay indicadores de desplazamiento ni leyenda', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    // jsdom: clientWidth=0 → sin overflow medible → sin indicadores ni leyenda
    expect(container.querySelector('[data-testid="fc-table-scroll-left"]')).toBeNull();
    expect(container.querySelector('[data-testid="fc-table-scroll-right"]')).toBeNull();
    expect(container.textContent).not.toContain('desliza para ver todas las columnas');
  });

  it('la cabecera conserva las 5 columnas con sus títulos y orden', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    const heads = Array.from(container.querySelectorAll('thead th')).map(th => (th.textContent || '').trim());
    expect(heads[0]).toBe('No.');
    expect(heads[1]).toBe('CONCEPTO');
    expect(heads[2]).toBe('UM');
    expect(heads[3]).toContain('VALOR HIST');
    expect(heads[4]).toBe('TOTAL');
  });

  it('selección por clic + ArrowRight mueve el anillo de celda activa (teclado intacto)', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    const grid = container.querySelector('[role="grid"]') as HTMLElement;
    expect(grid).toBeDefined();
    // La columna No. es derivada (sin selección por clic — diseño existente);
    // la selección parte de una celda editable: CONCEPTO (col 1)
    const labelCell = container.querySelector('[data-cell$=":1"]') as HTMLElement;
    fireEvent.click(labelCell);
    let active = Array.from(container.querySelectorAll('[data-cell]'))
      .find(c => /ring-2/.test(c.className)) as HTMLElement | undefined;
    expect(active?.getAttribute('data-cell')).toBe('1.1:1');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    // La celda activa avanza a UM (col 2) con ring
    active = Array.from(container.querySelectorAll('[data-cell]'))
      .find(c => /ring-2/.test(c.className)) as HTMLElement | undefined;
    expect(active?.getAttribute('data-cell')).toBe('1.1:2');
    fireEvent.keyDown(grid, { key: 'ArrowRight', shiftKey: true });
    // Shift+ArrowRight extiende el rango. Nota (preexistente): la celda ACTIVA
    // deduplica bg-primary/[0.08] por bg-primary/[0.10] vía twMerge, por lo
    // que el tinte de rango solo es contable en las celdas no activas.
    const ranged = Array.from(container.querySelectorAll('[data-cell]'))
      .filter(c => c.className.includes('bg-primary/[0.08]'));
    expect(ranged.length).toBeGreaterThanOrEqual(1);
    // El tinte de rango cae en las celdas no activas de la fila del ancla
    expect(ranged.every(c => (c.getAttribute('data-cell') || '').startsWith('1.1:'))).toBe(true);
  });
});
