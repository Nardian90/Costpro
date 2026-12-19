/**
 * po-create-modal-product-linkage.test.tsx — PURCHASE-ORDER-PRODUCT-LINKAGE-001 (2026-12-19).
 *
 * Suite focalizada del vínculo producto↔línea↔payload del modal «Nueva Orden de
 * Compra» (PurchaseOrdersView.tsx). Cubre los casos obligatorios de la misión
 * (§6.A) en la capa de interfaz, con comportamiento (no aserciones de nombres de
 * clase) y contra el gateway oficial del catálogo (useProducts → /api/pos/products):
 *
 *   1. Línea nueva sin producto seleccionado.
 *   2. Seleccionar conserva id, nombre, SKU y unidad.
 *   3. Cambiar de producto reemplaza el id anterior.
 *   4. Limpiar la selección elimina el id.
 *   5. Cantidad y coste sobreviven al cambio de producto.
 *   6. El envío se bloquea cuando una línea no tiene product_id (mensaje integrado, sin alert).
 *   7. El envío incluye el id correcto de cada línea.
 *   8. Las sugerencias conservan product_id cuando el catálogo lo verifica.
 *   9. Sugerencia con producto inexistente/inválido no conserva vínculo obsoleto.
 *  10. Validación del endpoint ante product_id ausente/incorrecto — cubierta a
 *      nivel de CONTRATO REAL en e2e/purchase-order-create.spec.ts (rechazo 400
 *      sin product_id y con producto de otra tienda); aquí se cubre la garantía
 *      del cliente: ningún payload sale con líneas sin product_id.
 *
 * Reglas de aislamiento verificadas en interfaz:
 *  · Filas 'master' del Catálogo Maestro nunca se ofrecen ni seleccionan
 *    (create_purchase_order las rechazaría — ERR_PRODUCT_NOT_IN_STORE).
 *  · El catálogo proviene SOLO de la puerta oficial de la tienda activa.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

const createMutateAsync = vi.fn().mockResolvedValue({});
const { mockState } = vi.hoisted(() => ({
  mockState: {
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
  useCreatePurchaseOrder: () => ({ isPending: false, mutateAsync: createMutateAsync }),
  useUpdatePOStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/api/useSuppliers', () => ({
  useSuppliers: () => ({ data: [{ id: 'sup-1', name: 'Distribuidora Central', is_active: true }] }),
}));

vi.mock('@/hooks/api/useStoreAnalytics', () => ({
  useStoreAnalytics: () => ({ data: mockState.analyticsData }),
}));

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
  // PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001: la resolución de sugerencias
  // usa el acceso imperativo a la MISMA puerta — el mock reproduce su
  // semántica (searchTerm ILIKE nombre/SKU + limit/offset).
  fetchPosProductsPage: async (
    _storeId: string | null | undefined,
    opts: { searchTerm?: string; limit?: number; offset?: number } = {},
  ) => {
    const term = (opts.searchTerm || '').trim().toLowerCase();
    let list = term
      ? mockState.catalogProducts.filter(
          (p) => p.name.toLowerCase().includes(term) || (p.sku || '').toLowerCase().includes(term),
        )
      : mockState.catalogProducts;
    const offset = opts.offset ?? 0;
    const limit = opts.limit ?? 500;
    return list.slice(offset, offset + limit);
  },
}));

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

const CATALOG = [
  { id: 'prod-1', name: 'Arroz Piloto 1kg', sku: 'AR-1', unit_of_measure: 'kg', is_active: true, source: 'local', store_id: 'store-1', stock_current: 10, cost_price: 10 },
  { id: 'prod-2', name: 'Fideo Piloto 500g', sku: 'FI-2', unit_of_measure: 'unidad', is_active: true, source: 'local', store_id: 'store-1', stock_current: 5, cost_price: 4 },
  // Fila del Catálogo Maestro de la organización (sin fila local en la tienda):
  { id: 'master-99', name: 'Producto Maestro Organización', sku: 'MAESTRO-99', unit_of_measure: 'caja', is_active: true, source: 'master', store_id: 'store-1', stock_current: 0, cost_price: 0 },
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
  mockState.analyticsData = null;
  mockState.catalogProducts = CATALOG.map((p) => ({ ...p }));
});

async function openModal(user: ReturnType<typeof userEvent.setup>) {
  render(<PurchaseOrdersView />);
  await user.click(screen.getByRole('button', { name: 'Nueva OC' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
}

async function selectProductForLine(
  user: ReturnType<typeof userEvent.setup>,
  lineIdx: number,
  productName: string,
) {
  const input = screen.getByLabelText(`Producto del item ${lineIdx + 1}`);
  await user.click(input);
  const listbox = screen.getByRole('listbox', { name: `Resultados de productos para el item ${lineIdx + 1}` });
  await user.click(within(listbox).getByRole('option', { name: new RegExp(productName) }));
}

describe('PURCHASE-ORDER-PRODUCT-LINKAGE-001 — vínculo producto↔línea', () => {
  it('1 · línea nueva comienza sin producto seleccionado (sin product_id y sin banner)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const input = screen.getByLabelText('Producto del item 1') as HTMLInputElement;
    expect(input.value).toBe('');
    // Sin texto y sin vínculo: NO hay banner (la línea vacía no se pretende incluir)
    expect(screen.queryByTestId('po-line-validation')).toBeNull();
    // La opción de limpieza solo existe con producto seleccionado
    expect(screen.queryByLabelText('Limpiar producto del item 1')).toBeNull();
  });

  it('2 · seleccionar un producto conserva su id, nombre, SKU y unidad sincronizados', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Arroz Piloto 1kg');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('AR-1');
    expect((screen.getByLabelText('Unidad de medida del item 1') as HTMLSelectElement).value).toBe('kg');
    expect(screen.getByLabelText('Limpiar producto del item 1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-1');
  });

  it('3 · cambiar de producto sustituye el id anterior por el nuevo (nunca el id viejo con nombre nuevo)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    // Volver a escribir texto de búsqueda invalida el vínculo anterior
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'Fideo' } });
    await selectProductForLine(user, 0, 'Fideo Piloto 500g');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('FI-2');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0]).toMatchObject({ product_id: 'prod-2', product_name: 'Fideo Piloto 500g' });
    const ids = payload.items.map((i: { product_id: string }) => i.product_id);
    expect(ids).not.toContain('prod-1');
  });

  it('4 · limpiar la selección (X) elimina el id y exige volver a elegir', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    await user.click(screen.getByLabelText('Limpiar producto del item 1'));
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('');
    // Sin producto: banner integrado + envío bloqueado
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'Arroz a mano' } });
    const banner = screen.getByTestId('po-line-validation');
    expect(banner.textContent).toContain('La línea 1');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it('5 · cantidad y coste sobreviven al cambio de producto', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    fireEvent.change(screen.getByLabelText('Cantidad del item 1'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Costo unitario del item 1'), { target: { value: '3.5' } });
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    // Cambiar a otro producto
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'Fideo' } });
    await selectProductForLine(user, 0, 'Fideo Piloto 500g');
    expect((screen.getByLabelText('Cantidad del item 1') as HTMLInputElement).value).toBe('7');
    expect((screen.getByLabelText('Costo unitario del item 1') as HTMLInputElement).value).toBe('3.5');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0]).toMatchObject({
      product_id: 'prod-2',
      quantity_ordered: 7,
      unit_cost: 3.5,
    });
  });

  it('6 · el envío se bloquea cuando una línea no tiene product_id: mensaje integrado, sin alert y sin POST', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    // Nombre escrito a mano SIN seleccionar producto
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'Producto Inventado' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    const banner = screen.getByTestId('po-line-validation');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('no tiene un producto del catálogo seleccionado');
    // Sin toast de error (el mensaje es integrado al formulario)
    expect(vi.mocked(toast.error).mock.calls.length).toBe(0);
  });

  it('7 · el envío incluye el product_id correcto de cada línea (2 líneas, 2 productos distintos)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    fireEvent.change(screen.getByLabelText('Cantidad del item 1'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Costo unitario del item 1'), { target: { value: '10.5' } });
    await user.click(screen.getByRole('button', { name: 'Agregar Item' }));
    await selectProductForLine(user, 1, 'Fideo Piloto 500g');
    fireEvent.change(screen.getByLabelText('Cantidad del item 2'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Costo unitario del item 2'), { target: { value: '4' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).toHaveBeenCalledTimes(1);
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items).toEqual([
      { product_id: 'prod-1', product_name: 'Arroz Piloto 1kg', sku: 'AR-1', quantity_ordered: 2, unit_cost: 10.5, unit_of_measure: 'kg' },
      { product_id: 'prod-2', product_name: 'Fideo Piloto 500g', sku: 'FI-2', quantity_ordered: 3, unit_cost: 4, unit_of_measure: 'unidad' },
    ]);
  });

  it('8 · sugerencias: conservan product_id verificado contra el catálogo y sincronizan descriptivos vigentes', async () => {
    mockState.analyticsData = {
      period_days: 30,
      top_products_revenue: [
        { product_id: 'prod-1', name: 'Arroz', sku: 'SKU-VIEJO', quantity: 30, cost: 300 },
        { product_id: 'prod-2', name: 'Fideo', sku: 'FI-2', quantity: 60, cost: 240 },
      ],
      low_stock: [
        { product_id: 'prod-1', stock_current: 5 },
        { product_id: 'prod-2', stock_current: 0 },
      ],
      slow_movers: [],
      overstock: [],
    };
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    const byProduct = Object.fromEntries(payload.items.map((i: any) => [i.product_id, i]));
    expect(byProduct['prod-1'].product_name).toBe('Arroz Piloto 1kg');
    expect(byProduct['prod-1'].sku).toBe('AR-1');
    expect(byProduct['prod-1'].unit_of_measure).toBe('kg');
    expect(byProduct['prod-2'].product_id).toBe('prod-2');
  });

  it('9 · sugerencia con producto ya no vigente en el catálogo: línea SIN vínculo obsoleto y envío exigido de nuevo', async () => {
    mockState.analyticsData = {
      period_days: 30,
      top_products_revenue: [
        { product_id: 'prod-eliminado', name: 'Producto Retirado', sku: 'RETIRO-1', quantity: 30, cost: 300 },
      ],
      low_stock: [{ product_id: 'prod-eliminado', stock_current: 0 }],
      slow_movers: [],
      overstock: [],
    };
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    // La línea queda con el nombre descriptivo pero SIN product_id
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Producto Retirado');
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('po-line-validation')).toBeTruthy();
  });

  it('9b · sugerencias no duplican líneas del mismo producto (dedupe por product_id)', async () => {
    mockState.analyticsData = {
      period_days: 30,
      top_products_revenue: [
        { product_id: 'prod-1', name: 'Arroz', sku: 'AR-1', quantity: 30, cost: 300 },
      ],
      low_stock: [{ product_id: 'prod-1', stock_current: 5 }],
      slow_movers: [{ product_id: 'prod-1', stock_current: 5 }],
      overstock: [],
    };
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    expect(screen.getByText('Items (1)')).toBeTruthy();
  });

  it('10a · filas del Catálogo Maestro (source=master) nunca se ofrecen en el selector', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Producto del item 1'));
    const listbox = screen.getByRole('listbox', { name: 'Resultados de productos para el item 1' });
    const textos = within(listbox).getAllByRole('option').map((o) => o.textContent);
    expect(textos.some((t) => t?.includes('Producto Maestro Organización'))).toBe(false);
    // La búsqueda por su SKU tampoco la ofrece
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'MAESTRO-99' } });
    expect(within(listbox).getByText('Sin resultados para «MAESTRO-99» en el catálogo de tu tienda.')).toBeTruthy();
  });

  it('10b · garantía del cliente: ningún payload sale con líneas sin product_id (el endpoint mantiene su validación)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    await user.click(screen.getByRole('button', { name: 'Agregar Item' }));
    // Línea 2 con nombre pero sin producto → bloquea TODAS las líneas
    fireEvent.change(screen.getByLabelText('Producto del item 2'), { target: { value: 'Pendiente de elegir' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('po-line-validation').textContent).toContain('La línea 2 no tiene un producto');
  });
});
