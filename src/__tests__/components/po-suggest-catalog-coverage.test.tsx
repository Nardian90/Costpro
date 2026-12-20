/**
 * po-suggest-catalog-coverage.test.tsx — PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001
 * (2026-12-20).
 *
 * Suite focalizada del defecto P2 de PR #1889 (revisión de Codex):
 * «Load beyond the first catalog page for suggestions».
 *
 * DEFECTO REPRODUCIDO (determinista, §2 de la misión): el modal carga el
 * catálogo inicial con `useProducts(tienda)` — UNA sola página de la puerta
 * `GET /api/pos/products` (RPC `get_products_for_pos`, límite por página
 * POS_PAGE_MAX = 500, ORDER BY name). `catalogById` se construye SOLO con esa
 * primera página y las sugerencias se verifican contra ese mapa: una
 * sugerencia con `product_id` PERFECTAMENTE VÁLIDO cuyo producto está más
 * allá de la posición 500 del catálogo se trata como «no verificable» y PIERDE
 * su vínculo, obligando a re-seleccionarlo a mano.
 *
 * Casos obligatorios de la misión (§4):
 *  1.  Producto sugerido dentro de los primeros 500: vínculo conservado.
 *  2.  Producto sugerido situado después de los primeros 500: vínculo
 *      conservado (ejercita la búsqueda dirigida por SKU de la puerta real).
 *  2b. Variante sin SKU ni nombre en la sugerencia (identidad solo por id):
 *      vínculo conservado (ejercita la paginación real limit/offset).
 *  3.  Producto de otra tienda: vínculo rechazado (la puerta solo devuelve la
 *      tienda activa — el id jamás aparece y no se inventa).
 *  4.  Producto inexistente: no se inventa ni conserva un ID.
 *  5.  Datos descriptivos antiguos: sincronización desde el catálogo actual.
 *  6.  Sugerencias duplicadas: una sola línea por producto (dedupe por
 *      product_id).
 *  7.  Cantidad y coste recomendados: permanecen intactos.
 *  8.  Consulta fallida: NO se clasifica falsamente el producto como
 *      inexistente (fail-closed + aviso de verificación incompleta).
 *  9.  Selector manual: sigue funcionando.
 *  10. Búsqueda por nombre y SKU: sigue funcionando.
 *  11. Cambio y limpieza de selección: no conservan IDs antiguos.
 *  12. Envío de la OC: sigue bloqueado cuando falta una selección válida.
 *
 * El mock de la puerta (`fetchPosProductsPage`) reproduce las SEMÁNTICAS
 * REALES de `GET /api/pos/products` → RPC `get_products_for_pos`:
 * filtrado por tienda activa, ILIKE por nombre/SKU, ORDER BY name,
 * limit/offset por página (POS_PAGE_MAX = 500). La resolución real contra la
 * BD aislada se prueba en `e2e/purchase-order-suggest-resolution.spec.ts`.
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
    /** Catálogo COMPLETO de la tienda activa visible por la puerta (más allá
     *  de la primera página). Semántica de la RPC: solo la tienda activa. */
    fullCatalog: [] as any[],
    /** Registro de llamadas a la puerta (para verificar la estrategia real). */
    doorCalls: [] as Array<{ opts?: { searchTerm?: string; limit?: number; offset?: number } }>,
    /** true = la puerta falla (error de red): fail-closed, no «inexistente». */
    doorError: false,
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

// Semántica FIEL de la puerta oficial: primera página (limit 500, offset 0)
// para el hook; fetch imperativo por página con búsqueda ILIKE nombre/SKU,
// ORDER BY name, limit/offset — la MISMA puerta, no una segunda vía.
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
  fetchPosProductsPage: async (
    _storeId: string | null | undefined,
    opts: { searchTerm?: string; limit?: number; offset?: number } = {},
  ) => {
    mockState.doorCalls.push({ opts });
    if (mockState.doorError) throw new Error('ERR_QUERY: puerta de catálogo caída');
    const term = (opts.searchTerm || '').trim().toLowerCase();
    // Semántica FIEL del contrato de la puerta: POS_SEARCH_MAX = 100 (Zod
    // rechaza términos mayores → la llamada falla). Los tests previos usan
    // términos cortos; el caso 13 ejercita el recorte del resolutor.
    if ((opts.searchTerm || '').trim().length > 100) {
      throw new Error('ERR_VALIDATION: searchTerm excede 100 caracteres');
    }
    let rows = [...mockState.fullCatalog];
    if (term) {
      rows = rows.filter(
        (p) => p.name.toLowerCase().includes(term) || (p.sku || '').toLowerCase().includes(term),
      );
    }
    // ORDER BY name (como la RPC) + paginación limit/offset (POS_PAGE_MAX=500).
    rows.sort((a: any, b: any) => `${a.name}`.localeCompare(`${b.name}`));
    const limit = opts.limit ?? 500;
    const offset = opts.offset ?? 0;
    return rows.slice(offset, offset + limit);
  },
}));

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
import { waitFor } from '@testing-library/react';

/** Llamadas registradas contra la puerta (evidencia de la estrategia real). */
function doorCalls() {
  return mockState.doorCalls;
}

/** Espera a que el flujo asíncrono de sugerencias termine (isSuggesting=false). */
async function waitForSuggestionSettled() {
  await waitFor(
    () => {
      const btn = screen.getByLabelText('Generar sugerencia inteligente de OC') as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
    },
    { timeout: 4000 },
  );
}

/** Primera página del catálogo (la que carga el modal con useProducts). */
const CATALOG = [
  { id: 'prod-1', name: 'Arroz Piloto 1kg', sku: 'AR-1', unit_of_measure: 'kg', is_active: true, source: 'local', store_id: 'store-1', stock_current: 10, cost_price: 10 },
  { id: 'prod-2', name: 'Fideo Piloto 500g', sku: 'FI-2', unit_of_measure: 'unidad', is_active: true, source: 'local', store_id: 'store-1', stock_current: 5, cost_price: 4 },
  // Fila del Catálogo Maestro (sin fila local en la tienda — la RPC de
  // creación de OC la rechazaría): no es vinculable.
  { id: 'master-99', name: 'Producto Maestro Organización', sku: 'MAESTRO-99', unit_of_measure: 'caja', is_active: true, source: 'master', store_id: 'store-1', stock_current: 0, cost_price: 0 },
];

/** Producto válido de la tienda activa FUERA de la primera página (posición
 *  > 500 en un catálogo grande): reproduce el defecto P2 de PR #1889. */
const OUT_OF_PAGE = {
  id: 'prod-501', name: 'Z9 Producto lejano del catálogo', sku: 'Z9-501',
  unit_of_measure: 'caja', is_active: true, source: 'local',
  store_id: 'store-1', stock_current: 3, cost_price: 7,
};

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
  mockState.fullCatalog = [...CATALOG, OUT_OF_PAGE].map((p) => ({ ...p }));
  mockState.doorCalls = [];
  mockState.doorError = false;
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

/** Analítica de prueba: UNA sugerencia con reposición recomendada > 0. */
function suggestionAnalytics(product: { product_id: string; name: string; sku: string | null }) {
  return {
    period_days: 30,
    top_products_revenue: [
      { product_id: product.product_id, name: product.name, sku: product.sku, quantity: 30, cost: 300 },
    ],
    low_stock: [{ product_id: product.product_id, stock_current: 5 }],
    slow_movers: [],
    overstock: [],
  };
}

describe('PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001 — defecto P2 (PR #1889): cobertura del catálogo en sugerencias', () => {
  it('1 · producto sugerido dentro de los primeros 500: vínculo conservado (sin consultas extra)', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-1', name: 'Arroz Piloto 1kg', sku: 'AR-1' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-1');
    expect(payload.items[0].product_name).toBe('Arroz Piloto 1kg');
    // Resuelto por la primera página: la puerta no recibió búsquedas extra.
    expect(doorCalls().length).toBe(0);
  });

  it('2 · producto sugerido DESPUÉS de los primeros 500: vínculo conservado vía búsqueda dirigida por SKU', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-501', name: 'Z9 Producto lejano del catálogo', sku: 'Z9-501' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    // El producto NO está en la primera página cargada por el modal…
    expect(mockState.catalogProducts.some((p: any) => p.id === 'prod-501')).toBe(false);
    // …pero la sugerencia conserva el vínculo exacto con sus datos vigentes.
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Z9 Producto lejano del catálogo');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('Z9-501');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-501');
    expect(payload.items[0].unit_of_measure).toBe('caja');
    // La estrategia real se ejercitó: búsqueda dirigida por SKU contra la puerta.
    expect(doorCalls().some((c: any) => c.opts?.searchTerm === 'Z9-501')).toBe(true);
  });

  it('2b · producto fuera de página SIN SKU ni nombre en la sugerencia: vínculo conservado vía paginación real (limit/offset)', async () => {
    // Catálogo COMPLETO de la tienda con más de 500 filas: 500 rellenos que
    // ordenan antes + el producto objetivo en la posición >500 (semántica
    // REAL de la RPC: ORDER BY name, página de 500).
    const fillers = Array.from({ length: 500 }, (_, i) => ({
      id: `filler-${i}`, name: `AA Relleno ${String(i).padStart(4, '0')}`, sku: `AA-${i}`,
      unit_of_measure: 'unidad', is_active: true, source: 'local', store_id: 'store-1',
      stock_current: 0, cost_price: 1,
    }));
    mockState.fullCatalog = [...fillers, ...CATALOG, { ...OUT_OF_PAGE }];
    // La primera página del modal (useProducts) NO contiene el objetivo.
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-501', name: 'Z9 Producto lejano del catálogo', sku: 'Z9-501' });
    // La sugerencia solo aporta el product_id: ni SKU ni nombre fiables.
    (mockState.analyticsData.top_products_revenue[0] as any).sku = null;
    (mockState.analyticsData.top_products_revenue[0] as any).name = 'Dato antiguo sin valor de búsqueda';
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-501');
    // Descriptivos sincronizados desde el catálogo VIGENTE (no del dato antiguo).
    expect(payload.items[0].product_name).toBe('Z9 Producto lejano del catálogo');
    expect(payload.items[0].sku).toBe('Z9-501');
    // La estrategia real se ejercitó: paginación de la puerta (offset > 0).
    expect(doorCalls().some((c: any) => (c.opts?.offset ?? 0) > 0)).toBe(true);
  });

  it('3 · producto de otra tienda: vínculo rechazado (la puerta nunca lo devuelve → no se inventa)', async () => {
    // La sugerencia trae un id que NO pertenece a la tienda activa: la puerta
    // (RPC con filtro de tienda + has_store_access) jamás lo devuelve.
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-otra-tienda', name: 'Producto Ajeno', sku: 'AJENA-1' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    // Línea SIN vínculo: el envío queda bloqueado hasta re-selección manual.
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Producto Ajeno');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('po-line-validation')).toBeTruthy();
  });

  it('4 · producto inexistente: no se inventa ni conserva un ID', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-fantasma', name: 'Producto Fantasma', sku: 'FANTA-1' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    const line1 = (screen.getByLabelText('Producto del item 1') as HTMLInputElement).value;
    expect(line1).toBe('Producto Fantasma'); // descriptivo como pista, SIN id
    expect(screen.getByTestId('po-line-validation')).toBeTruthy();
  });

  it('5 · datos descriptivos antiguos: sincronización desde el catálogo actual', async () => {
    // La sugerencia trae datos ANTIGUOS (nombre y SKU obsoletos) de un producto
    // que sigue vigente en el catálogo de la tienda activa.
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-1', name: 'Arroz VIEJO', sku: 'SKU-VIEJO' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-1');
    // Descriptivos VIGENTES del catálogo (no los antiguos de la sugerencia).
    expect(payload.items[0].product_name).toBe('Arroz Piloto 1kg');
    expect(payload.items[0].sku).toBe('AR-1');
    expect(payload.items[0].unit_of_measure).toBe('kg');
  });

  it('6 · sugerencias duplicadas: una sola línea por producto (dedupe por product_id)', async () => {
    mockState.analyticsData = {
      period_days: 30,
      // Mismo product_id en dos fuentes de la analítica (top + stock).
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
    await waitForSuggestionSettled();
    expect(screen.getByText('Items (1)')).toBeTruthy();
  });

  it('7 · cantidad y coste recomendados de la sugerencia permanecen intactos', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-501', name: 'Z9 Producto lejano del catálogo', sku: 'Z9-501' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    // qty recomendada = stockNeeded30d - stock = ceil(30/30*30) - 5 = 25
    expect((screen.getByLabelText('Cantidad del item 1') as HTMLInputElement).value).toBe('25');
    // coste unitario aproximado de la analítica = 300/30 = 10
    expect((screen.getByLabelText('Costo unitario del item 1') as HTMLInputElement).value).toBe('10');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0]).toMatchObject({ product_id: 'prod-501', quantity_ordered: 25, unit_cost: 10 });
  });

  it('8 · consulta fallida: NO se clasifica el producto como inexistente (fail-closed + aviso)', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-501', name: 'Z9 Producto lejano del catálogo', sku: 'Z9-501' });
    mockState.doorError = true; // la puerta falla: error de consulta
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    // La línea queda SIN vínculo (nunca un id no verificado)…
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Z9 Producto lejano del catálogo');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    // …pero el aviso deja claro que fue un ERROR DE CONSULTA, no inexistencia.
    const warnings = vi.mocked(toast.warning).mock.calls.map((c) => String(c[0]));
    expect(warnings.some((w) => /no se pudo (completar la )?verificaci/i.test(w))).toBe(true);
    expect(warnings.some((w) => /inexist/i.test(w))).toBe(false);
  });

  it('9 · selector manual: sigue funcionando (selección por listbox)', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('AR-1');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-1');
  });

  it('10 · búsqueda por nombre y SKU: sigue funcionando', async () => {
    const user = userEvent.setup();
    await openModal(user);
    const input = screen.getByLabelText('Producto del item 1');
    await user.click(input);
    fireEvent.change(input, { target: { value: 'fideo' } });
    let listbox = screen.getByRole('listbox', { name: 'Resultados de productos para el item 1' });
    expect(within(listbox).getByText(/Fideo Piloto 500g/)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'AR-1' } });
    listbox = screen.getByRole('listbox', { name: 'Resultados de productos para el item 1' });
    expect(within(listbox).getByText(/Arroz Piloto 1kg/)).toBeTruthy();
  });

  it('11 · cambio y limpieza de selección: no conservan IDs antiguos', async () => {
    const user = userEvent.setup();
    await openModal(user);
    await selectProductForLine(user, 0, 'Arroz Piloto 1kg');
    fireEvent.change(screen.getByLabelText('Producto del item 1'), { target: { value: 'Fideo' } });
    await selectProductForLine(user, 0, 'Fideo Piloto 500g');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('FI-2');
    // Limpieza: sin id residual (antes del envío — el modal se cierra al crear).
    await user.click(screen.getByLabelText('Limpiar producto del item 1'));
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe('');
    // Tras limpiar, re-selección manual y envío con el id definitivo.
    await selectProductForLine(user, 0, 'Fideo Piloto 500g');
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-2');
    expect(payload.items.map((i: any) => i.product_id)).not.toContain('prod-1');
  });

  it('12 · envío de la OC: sigue bloqueado cuando falta una selección válida', async () => {
    mockState.analyticsData = suggestionAnalytics({ product_id: 'prod-otra-tienda', name: 'Producto Ajeno', sku: 'AJENA-1' });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    expect(createMutateAsync).not.toHaveBeenCalled();
    const banner = screen.getByTestId('po-line-validation');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('no tiene un producto del catálogo seleccionado');
  });

  it('13 · EDGE-HARDENING (P2 de PR #1892): SKU de 140 caracteres fuera de la primera página — la sugerencia conserva el vínculo y ningún término supera el límite de la puerta', async () => {
    // Producto REAL de la tienda activa con SKU de 140 caracteres (el esquema
    // lo admite: min(1) sin tope) situado DESPUÉS de los primeros 500.
    // Puerta FIEL: rechaza términos > 100 (POS_SEARCH_MAX). Con el código
    // anterior, la búsqueda por SKU era rechazada, el catch abortaba la
    // búsqueda por nombre, incomplete impedía el respaldo y el vínculo se
    // perdía — reproducido y corregido (búsquedas independientes + prefijo
    // compatible con la puerta).
    const LONG_SKU = `EDGELONG-${'K'.repeat(131)}`; // 140 chars
    const longSkuProduct = {
      id: 'prod-long-sku',
      name: 'Z9 Producto con SKU largo',
      sku: LONG_SKU,
      unit_of_measure: 'caja',
      is_active: true,
      source: 'local',
      store_id: 'store-1',
      stock_current: 0,
      cost_price: 7,
    };
    // Catálogo completo con > 500 filas: el objetivo ordena al final.
    const fillers = Array.from({ length: 500 }, (_, i) => ({
      id: `filler-${i}`, name: `AA Relleno ${String(i).padStart(4, '0')}`, sku: `AA-${i}`,
      unit_of_measure: 'unidad', is_active: true, source: 'local', store_id: 'store-1',
      stock_current: 0, cost_price: 1,
    }));
    mockState.fullCatalog = [...fillers, ...CATALOG, longSkuProduct];
    mockState.analyticsData = suggestionAnalytics({
      product_id: 'prod-long-sku',
      name: 'Z9 Producto con SKU largo',
      sku: LONG_SKU,
    });
    const user = userEvent.setup();
    await openModal(user);
    await user.click(screen.getByLabelText('Generar sugerencia inteligente de OC'));
    await waitForSuggestionSettled();
    // El producto NO está en la primera página cargada por el modal…
    expect(mockState.catalogProducts.some((p: any) => p.id === 'prod-long-sku')).toBe(false);
    // …pero el vínculo EXACTO se conserva con los descriptivos VIGENTES.
    expect((screen.getByLabelText('Producto del item 1') as HTMLInputElement).value).toBe('Z9 Producto con SKU largo');
    expect((screen.getByLabelText('SKU del item 1') as HTMLInputElement).value).toBe(LONG_SKU);
    // Ninguna consulta a la puerta superó el límite anti-abuso (100 chars).
    for (const c of doorCalls()) {
      expect((c.opts?.searchTerm || '').length).toBeLessThanOrEqual(100);
    }
    // La búsqueda dirigida usó el PREFIJO compatible con la puerta.
    expect(doorCalls().some((c: any) => c.opts?.searchTerm === LONG_SKU.slice(0, 100))).toBe(true);
    fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Prov' } });
    await user.click(screen.getByRole('button', { name: 'Crear OC (Borrador)' }));
    const payload = createMutateAsync.mock.calls[0][0];
    expect(payload.items[0].product_id).toBe('prod-long-sku'); // vínculo exacto
    expect(payload.items[0].sku).toBe(LONG_SKU);
    expect(payload.items[0].unit_of_measure).toBe('caja');
    // Sin aviso de verificación incompleta: la verificación CONCLUYÓ.
    expect(vi.mocked(toast.warning)).not.toHaveBeenCalled();
  });
});
