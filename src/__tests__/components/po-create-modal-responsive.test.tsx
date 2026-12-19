/**
 * po-create-modal-responsive.test.tsx — PURCHASE-ORDER-CREATE-MODAL-MOBILE-LEGIBILITY-PILOT-001 (2026-12-18)
 * actualizada por PURCHASE-ORDER-PRODUCT-LINKAGE-001 (2026-12-19).
 *
 * Estructura responsive + contratos funcionales del modal «Nueva Orden de Compra»
 * (PurchaseOrdersView.tsx). El fix del piloto es exclusivamente de clases:
 *   1. Fila Presupuesto + Sugerir: grupo `flex-col items-stretch sm:flex-row sm:items-center
 *      sm:shrink-0` (apila en móvil; fila compacta idéntica en ≥sm); píldora w-full sm:w-auto;
 *      input de presupuesto w-full min-w-0 text-base lg:text-sm sm:w-32.
 *   2. Legibilidad móvil: los 5 campos de artículo pasan a `text-base lg:text-sm`
 *      (≥16 CSS px en contextos <1024; diseño de escritorio ≥1024 intacto).
 *   3. Área táctil local del botón «Agregar Item»: min-h-[40px] sin tocar SecondaryButton.
 *
 * Actualización PURCHASE-ORDER-PRODUCT-LINKAGE-001 (contrato NUEVO de la misión):
 * el campo de producto de cada línea es un SELECTOR del catálogo oficial
 * (useProducts → GET /api/pos/products) y el payload exige `product_id` real.
 * Las aserciones de la estructura responsive del piloto se conservan íntegras;
 * los tests de payload/selección se actualizan al contrato con product_id.
 * Cobertura específica del vínculo producto↔línea: po-create-modal-product-linkage.test.tsx.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

const createMutateAsync = vi.fn().mockResolvedValue({});
const { mockState } = vi.hoisted(() => ({
  mockState: {
    createPending: false,
    analyticsData: null as any,
    catalogProducts: [] as any[],
  },
}));

vi.mock('@/store', () => ({
  useAuthStore: () => ({ user: { id: 'u1', activeStoreId: 'store-1' } }),
}));

vi.mock('@/hooks/api/usePurchaseOrders', () => ({
  usePurchaseOrders: () => ({ data: [], isLoading: false }),
  usePurchaseOrderDetails: () => ({ data: null, isLoading: false }),
  useCreatePurchaseOrder: () => ({ isPending: mockState.createPending, mutateAsync: createMutateAsync }),
  useUpdatePOStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/api/useSuppliers', () => ({
  useSuppliers: () => ({
    data: [
      { id: 'sup-1', name: 'Distribuidora Central', is_active: true },
      { id: 'sup-2', name: 'Importadora del Caribe', is_active: true },
    ],
  }),
}));

vi.mock('@/hooks/api/useStoreAnalytics', () => ({
  useStoreAnalytics: () => ({ data: mockState.analyticsData }),
}));

// PURCHASE-ORDER-PRODUCT-LINKAGE-001: mock del gateway oficial del catálogo
// (misma autoridad que las suites vecinas). Filtra por nombre/SKU como la RPC
// get_products_for_pos; devuelve filas con source local/master según el dato.
vi.mock('@/hooks/api/useProducts', () => ({
  useProducts: (storeId?: string | null, searchTerm = '') => {
    const term = (searchTerm || '').trim().toLowerCase();
    const list = term
      ? mockState.catalogProducts.filter(
          (p) => p.name.toLowerCase().includes(term) || (p.sku || '').toLowerCase().includes(term),
        )
      : mockState.catalogProducts;
    return { data: list, isLoading: false, error: null, refetch: vi.fn() };
  },
}));

// Evita cargar el grafo de generación de PDF en el denominador de cobertura.
// El retardo del debounce no es contrato de esta suite: identidad directa.
vi.mock('@/hooks/ui/useDebounce', () => ({
  useDebounce: <T,>(value: T, _delay?: number): T => value,
}));

vi.mock('@/lib/legal/sc201', () => ({
  exportSc201ForOrder: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import PurchaseOrdersView from '@/components/views/terminal/views/purchase_orders/PurchaseOrdersView';
import { toast } from 'sonner';

const UM_OPTIONS = [
  'unidad', 'kg', 'g', 'L', 'ml', 'caja', 'paquete', 'saco',
  'docena', 'metro', 'metro²', 'rollo',
];

const DEFAULT_CATALOG = [
  { id: 'prod-1', name: 'Arroz Piloto 1kg', sku: 'AR-1', unit_of_measure: 'kg', is_active: true, source: 'local', store_id: 'store-1', stock_current: 10, cost_price: 10 },
  { id: 'prod-2', name: 'Fideo Piloto 500g', sku: 'FI-2', unit_of_measure: 'unidad', is_active: true, source: 'local', store_id: 'store-1', stock_current: 5, cost_price: 4 },
];

beforeAll(() => {
  if (!(globalThis as any).IntersectionObserver) {
    (globalThis as any).IntersectionObserver = class {
      observe() {} unobserve() {} disconnect() {}
    };
  }
  if (!(window as any).PointerEvent) {
    (window as any).PointerEvent = class PointerEvent extends MouseEvent {
      pointerId = 1; pointerType = 'mouse'; isPrimary = true;
    };
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  createMutateAsync.mockResolvedValue({});
  cleanup();
  mockState.createPending = false;
  mockState.analyticsData = null;
  mockState.catalogProducts = DEFAULT_CATALOG.map((p) => ({ ...p }));
});

async function openModal(user: ReturnType<typeof userEvent.setup>) {
  render(<PurchaseOrdersView />);
  await user.click(screen.getByRole('button', { name: 'Nueva OC' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByText('Nueva Orden de Compra')).toBeTruthy();
}

/** PURCHASE-ORDER-PRODUCT-LINKAGE-001: selecciona un producto del catálogo vía
 *  el selector visual (flujo real: foco → listbox → click en la opción). */
async function selectProductForLine(
  user: ReturnType<typeof userEvent.setup>,
  lineIdx: number,
  productName: RegExp | string,
) {
  const input = screen.getByLabelText(`Producto del item ${lineIdx + 1}`);
  await user.click(input);
  const listbox = screen.getByRole('listbox', { name: `Resultados de productos para el item ${lineIdx + 1}` });
  const option = within(listbox).getByRole('option', {
    name: typeof productName === 'string' ? new RegExp(productName) : productName,
  });
  await user.click(option);
}

// ── A. Estructura responsive (fix del piloto, intacto) ──

describe('PO-CREATE-MODAL-PILOT-001 — estructura responsive', () => {
  it('1 · se abre por el flujo real de UI con los campos editables presentes (producto ahora es selector)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    for (const label of ['Proveedor', 'Número de orden de compra', 'Fecha esperada de recepción', 'Notas', 'Presupuesto máximo de compra']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    for (const label of ['Producto del item 1', 'SKU del item 1', 'Cantidad del item 1', 'Costo unitario del item 1', 'Unidad de medida del item 1']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
  });

  it('2 · fila Presupuesto+Sugerir apila en móvil (flex-col items-stretch) y conserva fila compacta sm+ (sm:flex-row sm:items-center sm:shrink-0)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const sugerir = screen.getByLabelText('Generar sugerencia inteligente de OC');
    let group: HTMLElement | null = sugerir.parentElement;
    while (group && !group.className.includes('flex-col')) group = group.parentElement;
    expect(group).toBeTruthy();
    expect(group!.className).toContain('items-stretch');
    expect(group!.className).toContain('sm:flex-row');
    expect(group!.className).toContain('sm:items-center');
    expect(group!.className).toContain('sm:shrink-0');
    // Píldora de presupuesto: ancho completo en móvil, ancho propio en sm+
    const pill = group!.firstElementChild as HTMLElement;
    expect(pill.className).toContain('w-full');
    expect(pill.className).toContain('sm:w-auto');
  });

  it('3 · input de presupuesto: w-full min-w-0 (adaptable), sm:w-32 (escritorio) y text-base lg:text-sm (≥16px en táctil)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const input = screen.getByLabelText('Presupuesto máximo de compra') as HTMLInputElement;
    expect(input.className).toContain('w-full');
    expect(input.className).toContain('min-w-0');
    expect(input.className).toContain('sm:w-32');
    expect(input.className).toContain('text-base');
    expect(input.className).toContain('lg:text-sm');
  });

  it('4 · los 5 campos de artículo tienen text-base lg:text-sm; contrato de unidades intacto', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const campos = [
      screen.getByLabelText('Producto del item 1'),
      screen.getByLabelText('SKU del item 1'),
      screen.getByLabelText('Cantidad del item 1'),
      screen.getByLabelText('Costo unitario del item 1'),
      screen.getByLabelText('Unidad de medida del item 1'),
    ];
    for (const c of campos) {
      expect(c.className).toContain('text-base');
      expect(c.className).toContain('lg:text-sm');
      expect(c.className).toContain('neu-input');
    }
    const um = screen.getByLabelText('Unidad de medida del item 1') as HTMLSelectElement;
    expect(Array.from(um.options).map((o) => o.value)).toEqual(UM_OPTIONS);
  });

  it('5 · los 4 campos superiores conservan neu-input (16px heredado, sin cambio) y su label asociado', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const proveedor = screen.getByLabelText('Proveedor') as HTMLInputElement;
    expect(proveedor.className).toContain('neu-input w-full font-bold');
    expect(proveedor.className).not.toContain('text-base');
    expect(document.querySelector('label[for="po-supplier"]')?.textContent).toContain('Proveedor');
    expect((screen.getByLabelText('Número de orden de compra') as HTMLInputElement).className).toContain('neu-input w-full font-bold');
    expect((screen.getByLabelText('Fecha esperada de recepción') as HTMLInputElement).className).toContain('neu-input w-full font-bold');
    expect((screen.getByLabelText('Notas') as HTMLInputElement).className).toContain('neu-input w-full font-bold');
  });

  it('6 · «Agregar Item» con área táctil local min-h-[40px]; SecondaryButton compartido intacto', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const btn = screen.getByRole('button', { name: 'Agregar Item' }) as HTMLButtonElement;
    expect(btn.className).toContain('min-h-[40px]');
    // Clases base del componente compartido (no se tocó atomic/index.tsx):
    expect(btn.className).toContain('py-2');
    expect(btn.className).toContain('rounded-xl');
    expect(btn.className).toContain('border');
    expect(btn.className).toContain('font-medium');
  });

  it('7 · grid de artículos grid-cols-1 sm:grid-cols-12 intacto (distribución preexistente sin cambios)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const nombre = screen.getByLabelText('Producto del item 1');
    let grid: HTMLElement | null = nombre.closest('div[class*="sm:col-span-4"]')?.parentElement ?? null;
    expect(grid).toBeTruthy();
    expect(grid!.className).toContain('grid-cols-1');
    expect(grid!.className).toContain('sm:grid-cols-12');
    // columnas del artículo intactas (Producto ocupa 4 de 12)
    expect(nombre.closest('div[class*="sm:col-span-4"]')).toBeTruthy();
  });

  it('7b · selector de producto: listbox con opciones táctiles (≥44px) y búsqueda por nombre/SKU del catálogo', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const input = screen.getByLabelText('Producto del item 1');
    await user.click(input);
    const listbox = screen.getByRole('listbox', { name: 'Resultados de productos para el item 1' });
    const opciones = within(listbox).getAllByRole('option');
    expect(opciones.length).toBe(2);
    for (const o of opciones) {
      expect(o.className).toContain('min-h-[44px]');
    }
    // La búsqueda del selector filtra por nombre y SKU (puerta oficial)
    fireEvent.change(input, { target: { value: 'FI-2' } });
    const opcionesFiltradas = within(listbox).getAllByRole('option');
    expect(opcionesFiltradas.length).toBe(1);
    expect(opcionesFiltradas[0].textContent).toContain('Fideo Piloto 500g');
  });
});

// ── B. Contratos funcionales (handlers/payload/guards; contrato ACTUALIZADO con product_id) ──

describe('PO-CREATE-MODAL-PILOT-001 — funcionalidad intacta (contrato con product_id)', () => {
  it('8 · proveedor por texto libre (sin match → supplier_id null) y por datalist (match → supplier_id)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    // Opciones del datalist desde useSuppliers (contrato)
    const opciones = Array.from(document.querySelectorAll('#po-supplier-list option')).map((o) => (o as HTMLOptionElement).value);
    expect(opciones).toEqual(['Distribuidora Central', 'Importadora del Caribe']);
    // Texto libre (sin match) + selección de producto por el selector visual
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Proveedor Libre X' } });
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.supplier_name).toBe('Proveedor Libre X');
    expect(payload.supplier_id).toBeNull();
    // Match de datalist (reabrir: el cierre tras éxito es el flujo real)
    await user.click(screen.getByRole('button', { name: 'Nueva OC' }));
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Distribuidora Central' } });
    await selectProductForLine(user, 0, 'Fideo Piloto 500g');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload2 = createMutateAsync.mock.calls[1][0];
    expect(payload2.supplier_id).toBe('sup-1');
  });

  it('9 · N° OC, fecha esperada, notas y presupuesto editables y viajan al payload', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    fireEvent.change(screen.getByLabelText('Número de orden de compra'), { target: { value: 'OC-77' } });
    fireEvent.change(screen.getByLabelText('Fecha esperada de recepción'), { target: { value: '2026-12-30' } });
    fireEvent.change(screen.getByLabelText('Notas'), { target: { value: 'Entrega parcial' } });
    await user.type(screen.getByLabelText('Presupuesto máximo de compra'), '500');
    expect((screen.getByLabelText('Presupuesto máximo de compra') as HTMLInputElement).value).toBe('500');
    await selectProductForLine(user, 0, 'Fideo Piloto');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.po_number).toBe('OC-77');
    expect(payload.expected_date).toBe('2026-12-30');
    expect(payload.notes).toBe('Entrega parcial');
    // El presupuesto es estado local del formulario (no viaja al payload del borrador)
    expect('budget' in payload).toBe(false);
  });

  it('10 · agregar/eliminar artículos actualiza el encabezado Items (n) y el botón eliminar solo aparece con n>1', async () => {
    const user = userEvent.setup();
    await openModal(user);
    expect(screen.getByText('Items (1)')).toBeTruthy();
    expect(screen.queryByLabelText('Eliminar item 1')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Agregar Item' }));
    await user.click(screen.getByRole('button', { name: 'Agregar Item' }));
    expect(screen.getByText('Items (3)')).toBeTruthy();
    expect(screen.getByLabelText('Eliminar item 2')).toBeTruthy();
    await user.click(screen.getByLabelText('Eliminar item 2'));
    expect(screen.getByText('Items (2)')).toBeTruthy();
    // Los restantes se reindexan: siguen existiendo botones de eliminar con n>1
    expect(screen.getByLabelText('Eliminar item 1')).toBeTruthy();
    expect(screen.getByLabelText('Eliminar item 2')).toBeTruthy();
  });

  it('11 · cálculo del total (Σ cantidad × costo) en el footer', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Cantidad del item 1'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Costo unitario del item 1'), { target: { value: '10' } });
    const total = screen.getByText(/Total:/i).parentElement as HTMLElement;
    expect(total.textContent).toMatch(/20\.00/);
  });

  it('12 · payload de creación como borrador con forma exacta (product_id real + items limpiados, sku opcional)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Distribuidora Central' } });
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    // Cantidad, costo y UM siguen editables DESPUÉS de la selección (contrato)
    fireEvent.change(screen.getByLabelText('Cantidad del item 1'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Costo unitario del item 1'), { target: { value: '10.5' } });
    fireEvent.change(screen.getByLabelText('Unidad de medida del item 1'), { target: { value: 'saco' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).toHaveBeenCalledTimes(1);
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload).toEqual({
      supplier_name: 'Distribuidora Central',
      supplier_id: 'sup-1',
      po_number: undefined,
      notes: undefined,
      expected_date: undefined,
      items: [
        { product_id: 'prod-1', product_name: 'Arroz Piloto 1kg', sku: 'AR-1', quantity_ordered: 25, unit_cost: 10.5, unit_of_measure: 'saco' },
      ],
    });
    expect(payload.items[0].product_id).toBe('prod-1');
    expect(payload.items[0].unit_of_measure).toBe('saco');
  });

  it('13 · guard: sin proveedor bloquea el guardado («Indica el proveedor»), sin mutación', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'X' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(vi.mocked(toast.error).mock.calls.some((c) => String(c[0]).includes('Indica el proveedor'))).toBe(true);
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it('14 · guard: sin items nombrados bloquea el guardado («Agrega al menos un item»), sin mutación', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(vi.mocked(toast.error).mock.calls.some((c) => String(c[0]).includes('Agrega al menos un item'))).toBe(true);
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it('15 · cancelación y cierre con X emiten onClose sin mutación', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    // Reabrir para el X (onClose desmonta el modal en la vista real)
    cleanup();
    await openModal(user);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it('16 · estado de carga: «Guardando...» deshabilitado (prevención de doble envío intacta)', () => {
    mockState.createPending = true;
    render(<PurchaseOrdersView />);
    // El modal se abre por flujo; con pending el label cambia al renderizar
    fireEvent.click(screen.getByRole('button', { name: 'Nueva OC' }));
    const btn = screen.getByRole('button', { name: 'Guardando...' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    mockState.createPending = false;
  });

  it('17 · sugerencia sin analítica: el botón queda deshabilitado (guard de UI, sin red)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const sugerir = screen.getByLabelText('Generar sugerencia inteligente de OC') as HTMLButtonElement;
    expect(sugerir.disabled).toBe(true);
    expect(vi.mocked(toast.error).mock.calls.length).toBe(0);
    expect(screen.getByText('Items (1)')).toBeTruthy();
  });

  it('18 · sugerencia con analítica mínima agrega items conservando el vínculo validado con el catálogo', async () => {
    mockState.analyticsData = {
      period_days: 30,
      top_products_revenue: [
        { product_id: 'prod-1', name: 'Arroz', sku: 'SKU-ANTIGUO', quantity: 30, cost: 300 },
      ],
      low_stock: [{ product_id: 'prod-1', stock_current: 5 }],
      slow_movers: [],
      overstock: [],
    };
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    expect(vi.mocked(toast.success).mock.calls.some((c) => String(c[0]).includes('productos sugeridos'))).toBe(true);
    // La sugerencia REEMPLAZA los items del formulario (comportamiento preexistente intacto)
    expect(screen.getByText('Items (1)')).toBeTruthy();
    // PURCHASE-ORDER-PRODUCT-LINKAGE-001: el descriptivo se sincroniza desde el
    // catálogo vigente (no del dato antiguo de la sugerencia) y el vínculo se conserva
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Arroz Piloto 1kg');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('AR-1');
    expect((screen.getByLabelText('Unidad de medida del item 1') as HTMLSelectElement).value).toBe('kg');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-1');
    expect(payload.items[0].product_name).toBe('Arroz Piloto 1kg');
  });
});
