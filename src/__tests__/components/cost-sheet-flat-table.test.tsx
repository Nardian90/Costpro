/**
 * Tests — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PILOT-001 (#1855)
 * Tests — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-EXPERTO-TABLE-PARITY-REMEDIATION-001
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
 *
 * PARITY-REMEDIATION-001 (adición): paridad táctil de las 5 acciones de fila
 * (Subir/Bajar/Restablecer fórmula/Agregar fila/Eliminar):
 *   6. Overlay de escritorio SOLO en dispositivos con hover (≥sm) — sin
 *      regresión de escritorio.
 *   7. Disparador ⋮ siempre visible sin hover (táctil/ventanas <sm), hit-area
 *      ≥44×44 px, aria-haspopup/aria-expanded, menú con los MISMOS handlers
 *      (no duplica lógica de negocio) y objetivos ≥44px en los ítems.
 *   8. Operación efectiva de las 5 acciones vía menú en jsdom (store mocks)
 *      y por teclado (Enter abre, foco entra al menú, Escape cierra).
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, within, cleanup } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Referencias ESTABLES para verificar que los handlers de fila reciben
// EXACTAMENTE las mismas llamadas que antes de la remediación.
const storeFns = {
  updateValue: vi.fn(),
  addMainRow: vi.fn(),
  removeMainRow: vi.fn(),
  reorderMainRow: vi.fn(),
  removeMainSection: vi.fn(),
};
const editorFns = { setField: vi.fn(), saveVH: vi.fn(), saveTotal: vi.fn(), setFields: vi.fn(), applySuggested: vi.fn() };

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
      updateValue: storeFns.updateValue,
      addMainRow: storeFns.addMainRow,
      removeMainRow: storeFns.removeMainRow,
      reorderMainRow: storeFns.reorderMainRow,
      removeMainSection: storeFns.removeMainSection,
    }),
}));
vi.mock('@/hooks/logic/useCellEditor', () => ({
  useCellEditor: () => ({
    setField: editorFns.setField,
    saveVH: editorFns.saveVH,
    saveTotal: editorFns.saveTotal,
    setFields: editorFns.setFields,
    applySuggested: editorFns.applySuggested,
  }),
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

  it('las celdas CONCEPTO llevan max-width y el overlay de escritorio no ocupa flujo', async () => {
    const { container } = render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
    await vi.waitFor(() => {
      const labelCell = container.querySelector('[data-cell$=":1"]') as HTMLElement;
      expect(labelCell).toBeDefined();
      expect(Number(labelCell.style.maxWidth.replace('px', ''))).toBeGreaterThanOrEqual(180);
      // Overlay de escritorio (hover): flotante (absolute), fuera del flujo y
      // limitado a dispositivos CON hover ≥sm (PARITY-REMEDIATION-001)
      const overlay = labelCell.querySelector('.opacity-0') as HTMLElement | null;
      expect(overlay?.className).toContain('hidden');
      expect(overlay?.className).toContain('sm:[@media(hover:hover)]:flex');
      expect(overlay?.className).toContain('absolute');
      expect(overlay?.className).toContain('group-hover:opacity-100');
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

describe('Parity-remediation-001 — acciones de fila táctiles (CostSheetFlatTable)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  const PATH = ['sections', 0, 'rows', 0];

  function setup() {
    return render(
      <CostSheetFlatTable sections={SECTIONS} calculatedValues={{}} annexes={[]} />,
      { wrapper: Wrapper }
    );
  }

  function setupAndOpen() {
    setup();
    return openMenu();
  }

  function openMenu(): { trigger: HTMLElement; menu: HTMLElement } {
    const trigger = screen.getByLabelText('Acciones de fila: GASTO MATERIAL');
    // Radix DropdownMenuTrigger abre en pointerdown (button 0, sin ctrl)
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    return { trigger, menu: screen.getByRole('menu') };
  }

  it('el disparador ⋮ existe por fila, es siempre visible (sin hover) y tiene hit-area ≥44×44px', async () => {
    setup();
    await vi.waitFor(() => {
      const trigger = screen.getByLabelText('Acciones de fila: GASTO MATERIAL') as HTMLElement;
      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      // Sin dependencia de hover: sin opacity-0 ni group-hover en el disparador
      expect(trigger.className).not.toContain('opacity-0');
      expect(trigger.className).not.toContain('group-hover');
      // Oculto SOLO en desktop con hover ≥sm (ahí manda el overlay)
      expect(trigger.className).toContain('sm:[@media(hover:hover)]:hidden');
      // Objetivo táctil: visual 28px (estilo inline — anula size-11 del
      // variant icon sin !important) + hit-area ::before −inset-[9px] = 44×44
      // (26px padding-box del botón + 2×9px)
      expect(trigger.style.width).toBe('28px');
      expect(trigger.style.height).toBe('28px');
      expect(trigger.className).toContain('before:-inset-[9px]');
    });
  });

  it('el overlay de escritorio conserva las 5 acciones con sus aria-labels originales', async () => {
    const { container } = setup();
    await vi.waitFor(() => {
      const labelCell = container.querySelector('[data-cell$=":1"]') as HTMLElement;
      const overlay = labelCell.querySelector('.opacity-0') as HTMLElement;
      const labels = Array.from(overlay.querySelectorAll('button')).map(b => b.getAttribute('aria-label'));
      expect(labels).toEqual([
        'Subir GASTO MATERIAL',
        'Bajar GASTO MATERIAL',
        'Restablecer fórmula de GASTO MATERIAL',
        'Agregar fila a GASTO MATERIAL',
        'Eliminar GASTO MATERIAL',
      ]);
    });
  });

  it('el menú táctil expone las 5 acciones con objetivos ≥44px y los mismos nombres', async () => {
    const { menu } = setupAndOpen();
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]')) as HTMLElement[];
    expect(items.map(i => i.getAttribute('aria-label'))).toEqual([
      'Subir GASTO MATERIAL',
      'Bajar GASTO MATERIAL',
      'Restablecer fórmula de GASTO MATERIAL',
      'Agregar fila a GASTO MATERIAL',
      'Eliminar GASTO MATERIAL',
    ]);
    // objetivo táctil ≥44px declarado en los 5 ítems
    expect(items.every(i => i.className.includes('min-h-[44px]'))).toBe(true);
  });

  it('Subir/Bajar invocan reorderMainRow con la MISMA firma (path, dirección)', async () => {
    const om = setupAndOpen();
    fireEvent.click(within(om.menu).getByLabelText('Subir GASTO MATERIAL'));
    expect(storeFns.reorderMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.reorderMainRow).toHaveBeenCalledWith(PATH, 'up');

    // Radix cierra el menú tras cada onSelect → reabrir con el MISMO trigger
    fireEvent.pointerDown(om.trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const menu2 = screen.getByRole('menu');
    fireEvent.click(within(menu2).getByLabelText('Bajar GASTO MATERIAL'));
    expect(storeFns.reorderMainRow).toHaveBeenCalledTimes(2);
    expect(storeFns.reorderMainRow).toHaveBeenLastCalledWith(PATH, 'down');
  });

  it('Restablecer fórmula invoca applySuggested(rowId, path) sin modificar la lógica', async () => {
    const { menu } = setupAndOpen();
    fireEvent.click(within(menu).getByLabelText('Restablecer fórmula de GASTO MATERIAL'));
    expect(editorFns.applySuggested).toHaveBeenCalledTimes(1);
    expect(editorFns.applySuggested).toHaveBeenCalledWith('1.1', PATH);
  });

  it('Agregar fila invoca addMainRow([...path, children]) — operación idéntica al overlay', async () => {
    const { menu } = setupAndOpen();
    fireEvent.click(within(menu).getByLabelText('Agregar fila a GASTO MATERIAL'));
    expect(storeFns.addMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.addMainRow).toHaveBeenCalledWith([...PATH, 'children']);
  });

  it('Eliminar pasa por el MISMO diálogo de confirmación y ejecuta removeMainRow(path)', async () => {
    const { menu } = setupAndOpen();
    fireEvent.click(within(menu).getByLabelText('Eliminar GASTO MATERIAL'));
    // El diálogo de confirmación existente aparece (no se duplica lógica)
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('¿Eliminar este concepto?');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(storeFns.removeMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.removeMainRow).toHaveBeenCalledWith(PATH);
  });

  it('guard de click fantasma: tras una acción del menú, el click en celda no selecciona (y sí tras la ventana)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    try {
      setupAndOpen();
      fireEvent.click(within(screen.getByRole('menu')).getByLabelText('Subir GASTO MATERIAL'));
      // el fantasma: click sobre una celda justo tras la acción → suprimido
      const labelCell = document.body.querySelector('[data-cell="1.1:1"]') as HTMLElement;
      fireEvent.click(labelCell);
      let active = Array.from(document.body.querySelectorAll('[data-cell]')).find(c => /ring-2/.test(c.className));
      expect(active).toBeUndefined();
      // fuera de la ventana de supresión: la selección por clic funciona igual que antes
      vi.setSystemTime(new Date('2026-12-16T12:00:01Z'));
      fireEvent.click(labelCell);
      active = Array.from(document.body.querySelectorAll('[data-cell]')).find(c => /ring-2/.test(c.className));
      expect(active?.getAttribute('data-cell')).toBe('1.1:1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('teclado: Enter abre el menú, el foco entra al menú y Escape lo cierra', async () => {
    setup();
    const trigger = screen.getByLabelText('Acciones de fila: GASTO MATERIAL');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    // Radix mueve el foco al primer ítem del menú (navegación accesible)
    await vi.waitFor(() => {
      const active = document.activeElement as HTMLElement | null;
      expect(active?.closest('[role="menu"]')).not.toBeNull();
    });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await vi.waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
  });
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
