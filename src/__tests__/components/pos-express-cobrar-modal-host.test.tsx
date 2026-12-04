/**
 * pos-express-cobrar-modal-host.test.tsx — MISIÓN CAJERO-EXPRESS-COBRAR
 * (2026-12-04) — pruebas específicas del fallo reportado por el propietario:
 * «el botón Cobrar de Cajero Express no ejecuta ninguna acción al hacer clic».
 *
 * CAUSA RAÍZ (dos capas, ambas cubiertas aquí):
 *
 *  1. STACKING (causa del clic «muerto»): ADN-LANDING-LOCK-002 movió
 *     POSPortalModal y los wrappers Radix al host #adn-portal-host, DENTRO del
 *     div raíz del shell (relative isolate → contexto de apilamiento propio).
 *     Express portaba su overlay a document.body (z-45 a nivel RAÍZ) → el
 *     overlay pintaba POR ENCIMA de todo el shell y el modal «Confirmar
 *     Venta» abría invisible/inclicable. Evidencia E2 (2026-12-04):
 *     elementFromPoint del centro del diálogo devolvía la grid del catálogo
 *     Express. REGRESIÓN ESTRUCTURAL: overlay y modales de Express DEBEN
 *     montar en el MISMO host canónico.
 *
 *  2. CHECKOUT APLAZADO (pausa silenciosa): startCheckout puede pausar el
 *     cobro (producto sin precio → advertencia; descuadre de tasa >2% →
 *     modal de tasa) y Express no renderizaba NINGUNO de esos modales: la
 *     pausa era invisible tras cerrarse la confirmación. REGRESIÓN:
 *     Express renderiza POSModals y POSRateWarningModal de SU instancia.
 *
 * Arnés: patrón de pos-transfer-identity-express.test.tsx (mocks mínimos,
 * fallback real del store) + host de portales montado en document.body.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, act } from '@testing-library/react';
import React from 'react';

const STORE = '43a4dabc-b8b4-4b66-82b3-0c75335ca5d1';

const P_ESCOBAS = {
  id: '11111111-0000-4000-8000-000000000030', name: 'Escobas', sku: 'PROD-030',
  barcode: '7509251381997', price: 250, cost_price: 150, stock_current: 75, min_stock: 1, store_id: STORE,
  product_variants: [], is_service: false, is_active: true,
};
const PRODUCTS = [P_ESCOBAS];

const { usePOSCheckoutMock } = vi.hoisted(() => ({ usePOSCheckoutMock: vi.fn() }));

vi.mock('@/hooks/api/useActiveShift', () => ({
  useActiveShift: () => ({ data: null, isLoading: false }),
}));
vi.mock('@/hooks/api/useFrequentProducts', () => ({
  useFrequentProducts: () => ({ data: null, isLoading: false }),
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { rpc: vi.fn() },
}));
vi.mock('@/components/views/terminal/views/pos/usePOSCheckout', () => ({
  usePOSCheckout: usePOSCheckoutMock,
}));
vi.mock('@/components/views/terminal/views/pos/POSOperationDateSection', () => ({
  POSOperationDateSection: () => null,
  usePosSaleDate: () => ({ validation: { valid: true, error: null } }),
}));
vi.mock('@/components/views/terminal/views/pos/PaymentMethodSelector', () => ({
  PaymentMethodSelector: () => <div data-testid="payment-selector-mock" />,
  getPaymentLabel: (m: string | null | undefined) => String(m ?? 'Sin especificar'),
}));
vi.mock('@/components/views/terminal/views/pos/POSCartItemEditModal', () => ({
  POSCartItemEditModal: ({ item }: { item: { product?: { name?: string } } }) => (
    <div data-testid="express-item-edit-modal">editando:{item?.product?.name}</div>
  ),
}));
vi.mock('@/components/views/terminal/views/pos/POSCartSuccessView', () => ({
  POSCartSuccessView: ({ lastSale }: { lastSale?: { id: string } | null }) => (
    <div data-testid="express-success-view">venta:{lastSale?.id}</div>
  ),
}));
vi.mock('@/components/views/terminal/views/pos/usePOSCartExports', () => ({
  usePOSCartExports: () => ({
    generatePDF: vi.fn(), shareWhatsApp: vi.fn(), exportAsImage: vi.fn(), printReceipt: vi.fn(),
  }),
}));
vi.mock('@/components/views/terminal/views/pos/PriceSelectorModal', () => ({
  default: () => null,
}));
vi.mock('framer-motion', () => {
  // Componente ESTABLE entre renders (ver nota en pos-cart-natural-layout).
  const MotionTag = (props: Record<string, unknown>) => React.createElement('div', props, props?.children as never);
  return {
    motion: new Proxy({}, { get: (_t, k) => MotionTag }),
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => children,
    useReducedMotion: () => false,
  };
});
vi.mock('@/components/ui/ProductImage', () => ({
  default: ({ name }: { name?: string }) => <div data-testid={`img-${name ?? 'sin-nombre'}`} />,
}));

import { useAuthStore } from '@/store';
import { useCartStore } from '@/store/cart';
import { POSExpressMode } from '@/components/views/terminal/views/pos/POSExpressMode';

let portalHost: HTMLElement | null = null;

function renderExpress() {
  return render(
    <POSExpressMode
      products={PRODUCTS}
      onExit={() => {}}
      onAddToCart={undefined as never}
      onAddItemWithVariant={vi.fn()}
      hideOutOfStock={false}
    />,
  );
}

function addProduct() {
  act(() => {
    useCartStore.getState().addItem(P_ESCOBAS); // 250 CUP, fila cash por defecto
  });
}

function openConfirm() {
  const cartDesktop = document.body.querySelector('[data-testid="express-cart-desktop"]')!;
  const cobrar = within(cartDesktop as HTMLElement).getByRole('button', { name: 'Cobrar venta' }) as HTMLButtonElement;
  expect(cobrar.disabled).toBe(false); // guard del arnés: nunca clicar un render stale
  fireEvent.click(cobrar);
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  // Host canónico de portales del shell (ADN-LANDING-LOCK-002) — el mismo
  // entorno que el shell autenticado crea en producción.
  portalHost = document.createElement('div');
  portalHost.id = 'adn-portal-host';
  document.body.appendChild(portalHost);
  usePOSCheckoutMock.mockReturnValue(
    {
      startCheckout: vi.fn(), confirmUnpricedCheckout: vi.fn(), processCheckout: vi.fn(),
      isProcessingSale: false, showPriceWarning: false, setShowPriceWarning: vi.fn(),
      showRateWarning: false, rateWarningData: null, confirmRateWarning: vi.fn(),
      cancelRateWarning: vi.fn(), updateRateFromModal: vi.fn(), lastSale: null, setLastSale: vi.fn(),
    } as never,
  );
  useAuthStore.setState({
    user: { id: 'u1', email: 'express@test.local', role: 'admin', activeStoreId: STORE } as never,
    status: 'authenticated_valid',
    loading: false,
  });
  useCartStore.setState({ items: [], storeId: STORE, customerName: null, customerCi: null, customerPhone: null, lastUpdated: Date.now() });
});

afterEach(() => {
  portalHost?.remove();
  portalHost = null;
});

describe('MISIÓN CAJERO-EXPRESS-COBRAR · capa 1: overlay Express y sus modales en el MISMO host', () => {
  it('el overlay de Express porta al host canónico (NO a document.body directo)', () => {
    renderExpress();
    addProduct();
    const cartDesktop = document.querySelector('[data-testid="express-cart-desktop"]') as HTMLElement;
    expect(cartDesktop).toBeTruthy();
    // El ancestro portal raíz del overlay (el div fixed inset-0 z-45) debe ser
    // hijo DIRECTO de #adn-portal-host.
    let root: HTMLElement | null = cartDesktop;
    while (root && root.parentElement && root.parentElement !== portalHost) {
      root = root.parentElement;
      expect(root).not.toBe(document.body); // jamás un hijo directo de body
    }
    expect(root?.parentElement).toBe(portalHost);
  });

  it('el modal «Confirmar Venta» abre en el host y es operable: Confirmar invoca startCheckout (mismo mecanismo del carrito)', () => {
    const startCheckout = vi.fn();
    usePOSCheckoutMock.mockReturnValue({
      startCheckout, confirmUnpricedCheckout: vi.fn(), processCheckout: vi.fn(),
      isProcessingSale: false, showPriceWarning: false, setShowPriceWarning: vi.fn(),
      showRateWarning: false, rateWarningData: null, confirmRateWarning: vi.fn(),
      cancelRateWarning: vi.fn(), updateRateFromModal: vi.fn(), lastSale: null, setLastSale: vi.fn(),
    } as never);
    renderExpress();
    addProduct();
    openConfirm();

    const dialog = screen.getByRole('dialog', { name: 'Confirmar Venta' });
    expect(dialog).toBeTruthy();
    // El diálogo comparte host con el overlay → mismo contexto de apilamiento
    // → pinta por encima del overlay (z-10000 > z-45). Con el bug, el diálogo
    // caía en el host PERO el overlay (document.body) lo tapaba a nivel raíz.
    expect(portalHost!.contains(dialog)).toBe(true);

    // Flujo intacto: Confirmar dispara el checkout del hook (create_sale_v2 vía
    // /api/pos/checkout — el MISMO servicio del carrito convencional).
    fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: 'Confirmar' }));
    expect(startCheckout).toHaveBeenCalledTimes(1);
    expect(startCheckout.mock.calls[0][0]).toBe('cash'); // método derivado de la fila por defecto
  });
});

describe('MISIÓN CAJERO-EXPRESS-COBRAR · capa 2: modales del checkout APLAZADO visibles en Express', () => {
  it('producto sin precio → la MISMA advertencia de precio del carrito, con Confirmar Facturación operable', () => {
    const confirmUnpricedCheckout = vi.fn();
    usePOSCheckoutMock.mockReturnValue({
      startCheckout: vi.fn(), confirmUnpricedCheckout, processCheckout: vi.fn(),
      isProcessingSale: false, showPriceWarning: true, setShowPriceWarning: vi.fn(),
      showRateWarning: false, rateWarningData: null, confirmRateWarning: vi.fn(),
      cancelRateWarning: vi.fn(), updateRateFromModal: vi.fn(), lastSale: null, setLastSale: vi.fn(),
    } as never);
    renderExpress();

    // Contenido del POSModals compartido (mismo markup que el Modo Carrito).
    expect(screen.getByText(/Uno o más productos en el carrito no tienen un precio asignado/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Facturación' }));
    expect(confirmUnpricedCheckout).toHaveBeenCalledTimes(1);
  });

  it('descuadre de tasa >2% → el MISMO modal «Descuadre de tasa»: editar tasa, cancelar y confirmar operables', () => {
    const confirmRateWarning = vi.fn();
    const cancelRateWarning = vi.fn();
    const updateRateFromModal = vi.fn();
    usePOSCheckoutMock.mockReturnValue({
      startCheckout: vi.fn(), confirmUnpricedCheckout: vi.fn(), processCheckout: vi.fn(),
      isProcessingSale: false, showPriceWarning: false, setShowPriceWarning: vi.fn(),
      showRateWarning: true,
      rateWarningData: {
        totalCup: 1000, totalPaidCup: 800, diff: 200, pctDiff: 20, usdRate: 400,
        currentRates: { USD: 400 },
      },
      confirmRateWarning, cancelRateWarning, updateRateFromModal, lastSale: null, setLastSale: vi.fn(),
    } as never);
    renderExpress();

    expect(screen.getByText('Descuadre de tasa')).toBeTruthy();
    expect(screen.getByText(/El pago no cuadra con la tasa actual/)).toBeTruthy();

    // Editar tasa → updateRateFromModal (se arrastra al carrito, igual que en POSView)
    const rateInput = screen.getByRole('spinbutton', { name: 'Tasa USD' }) as HTMLInputElement;
    fireEvent.change(rateInput, { target: { value: '450' } });
    expect(updateRateFromModal).toHaveBeenCalledWith('USD', 450);

    // Confirmar → procesa el cobro con la diferencia como incidencia (misma regla)
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
    expect(confirmRateWarning).toHaveBeenCalledTimes(1);

    // Cancelar → aborta la pausa (sin cobro)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(cancelRateWarning).toHaveBeenCalledTimes(1);
  });
});
