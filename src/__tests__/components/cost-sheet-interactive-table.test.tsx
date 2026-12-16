/**
 * Tests — ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-ASISTIDA-TABLE-PILOT-001
 * CostSheetInteractiveTable (tabla de la Vista Asistida, panel contextual).
 *
 * Valida, sin tocar lógica de negocio/ediciones:
 *   1. Resolución LOCAL de secciones objetivo (defecto medido en BEFORE:
 *      el panel contextual no pasa `groupedSections` y usaba ids como
 *      'group-1-5' inexistentes → la tabla renderizaba 0 secciones en
 *      9/9 viewports). El fallback de rango 'group-<a>-<b>' restaura el
 *      contenido; `groupedSections` explícito y el id directo conservan
 *      el comportamiento original; un id no resoluble nunca deja la tabla
 *      vacía (línea defensiva).
 *   2. Paridad táctil de las 5 acciones de fila (Mover arriba/Mover abajo/
 *      Aplicar fórmula/Añadir fila hija/Eliminar): disparador ⋮ siempre
 *      visible sin hover, hit-area ≥44×44 px, menú con los MISMOS handlers
 *      (store/editor mocks) y el MISMO diálogo de confirmación.
 *   3. Acciones de escritorio: 5 aria-labels originales, revelado por hover
 *      Y por foco (focus-within; antes el foco de teclado era invisible con
 *      opacity-0 puro), columna restringida a dispositivos con hover.
 *   4. Sin overflow real (jsdom) NO se renderizan indicadores de
 *      desplazamiento ni leyenda — sin pistas falsas.
 *   5. El resumen sticky (Precio de Venta) sigue presente con secciones de
 *      precio y la cabecera conserva las 6 columnas y su orden.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, within, cleanup } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Referencias ESTABLES: los handlers de fila deben recibir EXACTAMENTE las
// mismas llamadas que la implementación anterior (cero cambios de lógica).
const storeFns = {
  updateValue: vi.fn(),
  addMainRow: vi.fn(),
  removeMainRow: vi.fn(),
  reorderMainRow: vi.fn(),
  removeMainSection: vi.fn(),
  addMainSection: vi.fn(),
  setSheet: vi.fn(),
};
const editorFns = { setField: vi.fn(), saveVH: vi.fn(), saveTotal: vi.fn(), applySuggested: vi.fn() };

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), warning: vi.fn() } }));
vi.mock('@/store/cost-sheet-store', () => ({
  useCostSheetStore: Object.assign(
    (sel: any) =>
      sel({
        updateValue: storeFns.updateValue,
        addMainRow: storeFns.addMainRow,
        removeMainRow: storeFns.removeMainRow,
        reorderMainRow: storeFns.reorderMainRow,
        removeMainSection: storeFns.removeMainSection,
        addMainSection: storeFns.addMainSection,
      }),
    { getState: () => ({ setSheet: storeFns.setSheet }) }
  ),
}));
vi.mock('@/hooks/logic/useCellEditor', () => ({
  useCellEditor: () => ({ setField: editorFns.setField, saveVH: editorFns.saveVH, saveTotal: editorFns.saveTotal, applySuggested: editorFns.applySuggested }),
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
// LazyRender depende de IntersectionObserver (asincrónico): renderizar directo
// para determinismo en jsdom (infraestructura de test, no lógica).
vi.mock('@/components/ui/LazyRender', () => ({
  LazyRender: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import CostSheetInteractiveTable from '@/components/views/terminal/views/cost_sheet/CostSheetInteractiveTable';

const ROW_1_1 = { id: '1.1', label: 'GASTO MATERIAL', um: 'Pesos', valorHistorico: 0, children: [] };
const ROW_1_2 = { id: '1.2', label: 'Dieta de trabajadores', um: 'Pesos', valorHistorico: 0, children: [] };
const SECTIONS: any[] = [
  { id: 's1', label: 'SECCIÓN 1: GASTO MATERIAL', rows: [ROW_1_1, ROW_1_2] },
  { id: 's2', label: 'SECCIÓN 2: MANO DE OBRA', rows: [{ id: '2.1', label: 'Salario directo', um: 'Pesos', valorHistorico: 0, children: [] }] },
  { id: 's3', label: 'SECCIÓN 3: OTROS GASTOS DIRECTOS', rows: [{ id: '3.1', label: 'Herramientas', um: 'Pesos', valorHistorico: 0, children: [] }] },
  { id: 's14', label: 'SECCIÓN 14: PRECIO DE VENTA', rows: [{ id: '14.1', label: 'Precio de venta', um: 'Pesos', valorHistorico: 0, children: [] }] },
];

const BASE_PROPS = {
  sections: SECTIONS,
  calculatedValues: {},
  annexes: [],
};

function renderTable(props: Partial<React.ComponentProps<typeof CostSheetInteractiveTable>> = {}) {
  return render(
    <CostSheetInteractiveTable
      {...BASE_PROPS}
      activeSubSectionId="group-1-3"
      setActiveSubSectionId={() => {}}
      {...props}
    />,
    { wrapper: Wrapper }
  );
}

describe('Asistida-table-pilot-001 — resolución de secciones objetivo', () => {
  beforeAll(() => {
    if (typeof (Element.prototype as any).scrollIntoView !== 'function') {
      (Element.prototype as any).scrollIntoView = vi.fn();
    }
  });
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('fallback de rango: "group-1-3" sin groupedSections renderiza s1..s3 y NO s14', async () => {
    const { container } = renderTable();
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('input[aria-label^="Nombre de la sección"]')).map(i => i.getAttribute('aria-label'));
      expect(labels.some(l => l?.includes('SECCIÓN 1'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 2'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 3'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 14'))).toBe(false);
      expect(screen.getByLabelText('Editar nombre del concepto: GASTO MATERIAL')).toBeTruthy();
    });
  });

  it('rango "group-11-16" resuelve la sección de precio y el resumen sticky aparece', async () => {
    const { container } = renderTable({ activeSubSectionId: 'group-11-16' });
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('input[aria-label^="Nombre de la sección"]')).map(i => i.getAttribute('aria-label'));
      expect(labels.some(l => l?.includes('SECCIÓN 14'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 1: GASTO'))).toBe(false);
      const sticky = container.querySelector('div.sticky');
      expect(sticky?.textContent).toContain('Precio de Venta');
    });
  });

  it('groupedSections explícito conserva el comportamiento original', async () => {
    const { container } = renderTable({
      groupedSections: [{ id: 'g-a', label: 'A', sectionIds: ['s1', 's3'] }],
      activeSubSectionId: 'g-a',
    });
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('input[aria-label^="Nombre de la sección"]')).map(i => i.getAttribute('aria-label'));
      expect(labels.some(l => l?.includes('SECCIÓN 1'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 3'))).toBe(true);
      expect(labels.some(l => l?.includes('SECCIÓN 2'))).toBe(false);
    });
  });

  it('id de sección directo ("s2") renderiza solo esa sección', async () => {
    const { container } = renderTable({ activeSubSectionId: 's2' });
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('input[aria-label^="Nombre de la sección"]')).map(i => i.getAttribute('aria-label'));
      expect(labels).toHaveLength(1);
      expect(labels[0]).toContain('SECCIÓN 2');
    });
  });

  it('id no resoluble: la línea defensiva nunca deja la tabla vacía', async () => {
    const { container } = renderTable({ activeSubSectionId: 'id-desconocido' });
    await vi.waitFor(() => {
      const labels = Array.from(container.querySelectorAll('input[aria-label^="Nombre de la sección"]'));
      expect(labels.length).toBe(SECTIONS.length);
    });
  });

  it('la cabecera conserva las 6 columnas y su orden; Acciones solo en dispositivos con hover', async () => {
    const { container } = renderTable();
    await vi.waitFor(() => {
      // Solo el PRIMER thead (las secciones siguientes llevan encabezado oculto)
      const firstThead = container.querySelector('thead') as HTMLElement;
      const ths = Array.from(firstThead.querySelectorAll('th')).map(th => (th.textContent || '').trim());
      expect(ths).toEqual(['No.', 'Concepto', 'UM', 'Valor Histórico', 'Total', 'Acciones']);
      const accionTh = Array.from(firstThead.querySelectorAll('th')).find(th => (th.textContent || '').trim() === 'Acciones') as HTMLElement;
      expect(accionTh?.className).toContain('hidden sm:[@media(hover:hover)]:table-cell');
    });
  });

  it('sin overflow real (jsdom) NO hay indicadores de desplazamiento ni leyenda', async () => {
    const { container } = renderTable();
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="fc-assist-scroll-legend"]')).toBeNull();
      expect(container.querySelector('[data-testid="fc-assist-scroll-right"]')).toBeNull();
      expect(container.querySelector('[data-testid="fc-assist-scroll-left"]')).toBeNull();
    });
  });
});

describe('Asistida-table-pilot-001 — acciones de fila táctiles y de escritorio', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  const PATH = ['sections', 0, 'rows', 0];

  function setup() {
    return renderTable();
  }

  async function openMenu(): Promise<{ trigger: HTMLElement; menu: HTMLElement }> {
    setup();
    // El contenido aparece tras un frame (framer-motion/rAF en jsdom):
    // findBy* reintenta; el getByLabelText inmediato es no-determinista.
    const trigger = await screen.findByLabelText('Acciones de fila: GASTO MATERIAL');
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    return { trigger, menu: screen.getByRole('menu') };
  }

  it('el disparador ⋮ existe por fila, es siempre visible (sin hover) y hit-area ≥44×44px', async () => {
    setup();
    await vi.waitFor(() => {
      const trigger = screen.getByLabelText('Acciones de fila: GASTO MATERIAL') as HTMLElement;
      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.className).not.toContain('opacity-0');
      expect(trigger.className).toContain('sm:[@media(hover:hover)]:hidden');
      expect(trigger.style.width).toBe('28px');
      expect(trigger.style.height).toBe('28px');
      expect(trigger.className).toContain('before:-inset-[9px]');
    });
  });

  it('el overlay de escritorio conserva las 5 acciones y revela por foco (focus-within)', async () => {
    const { container } = setup();
    await vi.waitFor(() => {
      const desktopCell = Array.from(container.querySelectorAll('td')).find(td => (td.className || '').includes('hidden sm:[@media(hover:hover)]:table-cell')) as HTMLElement;
      const overlay = desktopCell.querySelector('.opacity-0') as HTMLElement;
      const labels = Array.from(overlay.querySelectorAll('button')).map(b => b.getAttribute('aria-label'));
      expect(labels).toEqual([
        'Mover GASTO MATERIAL hacia arriba',
        'Mover GASTO MATERIAL hacia abajo',
        'Aplicar fórmula sugerida a GASTO MATERIAL',
        'Añadir fila hija a GASTO MATERIAL',
        'Eliminar concepto GASTO MATERIAL',
      ]);
      // El foco de teclado ya no es invisible: focus-within revela el overlay
      expect(overlay.className).toContain('focus-within:opacity-100');
      expect(overlay.className).toContain('group-hover:opacity-100');
    });
  });

  it('el menú táctil expone las 5 acciones con objetivos ≥44px', async () => {
    const { menu } = await openMenu();
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]')) as HTMLElement[];
    expect(items.map(i => i.getAttribute('aria-label'))).toEqual([
      'Mover GASTO MATERIAL hacia arriba',
      'Mover GASTO MATERIAL hacia abajo',
      'Aplicar fórmula sugerida a GASTO MATERIAL',
      'Añadir fila hija a GASTO MATERIAL',
      'Eliminar concepto GASTO MATERIAL',
    ]);
    expect(items.every(i => i.className.includes('min-h-[44px]'))).toBe(true);
  });

  it('Subir/Bajar invocan reorderMainRow con la MISMA firma (path, dirección)', async () => {
    const om = await openMenu();
    fireEvent.click(within(om.menu).getByLabelText('Mover GASTO MATERIAL hacia arriba'));
    expect(storeFns.reorderMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.reorderMainRow).toHaveBeenCalledWith(PATH, 'up');

    fireEvent.pointerDown(om.trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const menu2 = screen.getByRole('menu');
    fireEvent.click(within(menu2).getByLabelText('Mover GASTO MATERIAL hacia abajo'));
    expect(storeFns.reorderMainRow).toHaveBeenCalledTimes(2);
    expect(storeFns.reorderMainRow).toHaveBeenLastCalledWith(PATH, 'down');
  });

  it('Aplicar fórmula invoca applySuggested(rowId, path) sin modificar la lógica', async () => {
    const { menu } = await openMenu();
    fireEvent.click(within(menu).getByLabelText('Aplicar fórmula sugerida a GASTO MATERIAL'));
    expect(editorFns.applySuggested).toHaveBeenCalledTimes(1);
    expect(editorFns.applySuggested).toHaveBeenCalledWith('1.1', PATH);
  });

  it('Añadir fila hija invoca addMainRow([...path, children]) — operación idéntica a la original', async () => {
    const { menu } = await openMenu();
    fireEvent.click(within(menu).getByLabelText('Añadir fila hija a GASTO MATERIAL'));
    expect(storeFns.addMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.addMainRow).toHaveBeenCalledWith([...PATH, 'children']);
  });

  it('Eliminar pasa por el MISMO diálogo de confirmación y ejecuta removeMainRow(path)', async () => {
    const { menu } = await openMenu();
    fireEvent.click(within(menu).getByLabelText('Eliminar concepto GASTO MATERIAL'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('¿Eliminar este concepto?');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(storeFns.removeMainRow).toHaveBeenCalledTimes(1);
    expect(storeFns.removeMainRow).toHaveBeenCalledWith(PATH);
  });

  it('teclado: Enter abre el menú, el foco entra al menú y Escape lo cierra', async () => {
    setup();
    const trigger = screen.getByLabelText('Acciones de fila: GASTO MATERIAL');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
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
