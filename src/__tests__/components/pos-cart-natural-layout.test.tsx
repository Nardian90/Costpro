/**
 * pos-cart-natural-layout.test.tsx — MISIÓN CARRITO-DISTRIBUCIÓN-NATURAL
 * (2026-12-04) — pruebas específicas de la PARTE 2 de la misión.
 *
 * FALLO REPORTADO: «el botón Cobrar queda fuera de la vista / demasiado abajo;
 * con un solo producto queda un espacio vacío considerable».
 *
 * CONTRATO ESTRUCTURAL NUEVO (PARTE 2):
 *  · UN SOLO contenedor con scroll para tabs + líneas + resumen + CTA.
 *  · El CTA Cobrar es el ÚLTIMO elemento del flujo, DESPUÉS del contenido real:
 *      [toggle] [cliente] [tabs sticky] [items] [panel pago] [CTA Cobrar]
 *  · PROHIBIDO: CTA en footer fijo (shrink-0 fuera del scroll), position
 *    fixed/sticky para el botón, justify-between que lo empuje al fondo.
 *  · safe-area-inset-bottom en el CTA (no cortado en móvil con barra de gestos).
 *  · Al cambiar de tab, el scroll del cuerpo vuelve arriba (el contenido
 *    sustituto arranca desde su inicio).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

vi.mock('framer-motion', () => {
  // Componente ESTABLE (no un arrow nuevo por acceso): motion.div debe ser el
  // mismo tipo entre renders o React desmonta y remonta TODO el subárbol en
  // cada re-render (artefacto de arnés que rompe la identidad del DOM).
  const MotionTag = (props: any) => <div {...props} />;
  return {
    motion: new Proxy({}, { get: () => MotionTag }),
    AnimatePresence: ({ children }: any) => <>{children}</>,
    useReducedMotion: () => true,
  };
});
vi.mock('@/hooks/ui/useMobile', () => ({
  useIsMobile: () => false,
}));
vi.mock('@/components/views/terminal/views/pos/POSCartItem', () => ({
  POSCartItem: ({ item }: { item: { product: { name: string } } }) => (
    <div data-testid="cart-item">{item.product.name}</div>
  ),
}));
vi.mock('@/components/views/terminal/views/pos/POSCartSuccessView', () => ({
  POSCartSuccessView: () => <div data-testid="cart-success" />,
}));
vi.mock('@/components/views/terminal/views/pos/usePOSCartExports', () => ({
  usePOSCartExports: () => ({ generatePDF: vi.fn(), shareWhatsApp: vi.fn(), exportAsImage: vi.fn(), printReceipt: vi.fn() }),
}));
vi.mock('@/components/views/terminal/views/pos/CustomerSelector', () => ({
  CustomerSelector: () => <div data-testid="customer-selector" />,
}));
vi.mock('@/components/views/terminal/views/pos/POSCartCheckoutPanel', () => ({
  POSCartCheckoutPanel: () => <div data-testid="checkout-panel">panel de pago</div>,
}));
vi.mock('@/components/views/terminal/views/pos/ValeSalidaPanel', () => ({
  ValeSalidaPanel: () => <div data-testid="vale-panel" />,
}));

import { POSCart } from '@/components/views/terminal/views/pos/POSCart';
import { useCartStore } from '@/store/cart';

const STORE = '9635e633-387f-411d-bc15-7d2b6179aae4';

function product(id: string, name: string, price = 100) {
  return { id, name, price, stock_current: 50, store_id: STORE, cost_price: 50 };
}

function buildCart(n: number) {
  useCartStore.setState({
    items: [],
    discount: null,
    appliedTaxes: [],
    storeId: STORE,
    globalRates: {},
    saleCurrency: 'CUP',
    saleExchangeRate: 1.0,
    selectedPayment: 'cash',
    operationType: 'sale',
    customerId: null,
    customerName: null,
    lastUpdated: Date.now(),
  });
  for (let i = 0; i < n; i++) {
    useCartStore.getState().addItem(product(`prod-${i}`, `Producto ${i + 1}`));
  }
}

function renderCart() {
  const st = useCartStore.getState();
  return render(
    <POSCart
      items={st.items}
      onRemoveItem={vi.fn()}
      onUpdateQuantity={vi.fn()}
      onClearCart={vi.fn()}
      getSubtotal={st.getSubtotal}
      getDiscountAmount={st.getDiscountAmount}
      getTotal={st.getTotal}
      discount={null}
      setDiscount={vi.fn()}
      isMobile={false}
      isProcessing={false}
      onCheckout={vi.fn()}
      onClose={vi.fn()}
      lastSale={null}
      onClearLastSale={vi.fn()}
      updateItemDiscount={vi.fn()}
      updateItemPayment={vi.fn()}
      prorateGlobalPayment={vi.fn()}
      getTaxAmount={() => 0}
    />,
  );
}

function itemsZone(): HTMLElement {
  return document.getElementById('pos-cart-items-zone')!;
}
function checkoutZone(): HTMLElement {
  return document.getElementById('pos-cart-checkout-zone')!;
}
function ctaContainer(): HTMLElement {
  // Contenedor del CTA: el hermano posterior de la zona de checkout.
  return checkoutZone().nextElementSibling as HTMLElement;
}
function cobrarButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /Cobrar \d+ productos? por/ }) as HTMLButtonElement;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MISIÓN CARRITO-DISTRIBUCIÓN-NATURAL · CTA Cobrar tras el contenido real', () => {
  it('ESCENARIO A (1 producto): el CTA es el ÚLTIMO elemento del MISMO contenedor de scroll que las líneas (sin footer fijo fuera del flujo)', () => {
    buildCart(1);
    renderCart();

    // Orden del flujo: items → panel pago (oculto por tab) → CTA, como
    // HERMANOS del mismo contenedor con scroll.
    expect(itemsZone().nextElementSibling).toBe(checkoutZone());
    expect(checkoutZone().nextElementSibling).toBe(ctaContainer());
    expect(ctaContainer().contains(cobrarButton())).toBe(true);

    // El contenedor común es el cuerpo ÚNICO con scroll (flex-1 overflow-y-auto).
    const body = itemsZone().parentElement as HTMLElement;
    expect(ctaContainer().parentElement).toBe(body);
    expect(body.className).toContain('overflow-y-auto');

    // Sin footer fijo: el contenedor del CTA NO lleva shrink-0 (patrón del
    // footer fijado de siempre abajo, revertido por la misión).
    expect(ctaContainer().className).not.toContain('shrink-0');
  });

  it('ESCENARIO B (muchos productos): el CTA sigue siendo el último del flujo — se alcanza con el scroll normal del cuerpo', () => {
    buildCart(8);
    renderCart();
    expect(screen.getAllByTestId('cart-item').length).toBe(8);
    expect(itemsZone().nextElementSibling).toBe(checkoutZone());
    expect(checkoutZone().nextElementSibling).toBe(ctaContainer());
    expect(ctaContainer().parentElement).toBe(itemsZone().parentElement);
    // El CTA es el último hijo del cuerpo de scroll (nada después de él).
    const body = itemsZone().parentElement as HTMLElement;
    expect(body.lastElementChild).toBe(ctaContainer());
  });

  it('ESCENARIO C (pantallas pequeñas): el CTA respeta la safe-area inferior y el Anular permanece junto a Cobrar', () => {
    buildCart(2);
    renderCart();
    expect(ctaContainer().className).toContain('pb-[calc(0.75rem+env(safe-area-inset-bottom))]');
    // El botón Anular sigue operable al lado del Cobrar (funcionalidad intacta)
    expect(screen.getByRole('button', { name: 'Anular carrito completo' })).toBeTruthy();
  });

  it('al cambiar al tab Pago, el CTA continúa después del panel (mismo contenedor) y el scroll vuelve arriba', () => {
    buildCart(3);
    renderCart();
    const body = itemsZone().parentElement as HTMLElement;
    const scrollSpy = vi.fn();
    (body as unknown as { scrollTo: unknown }).scrollTo = scrollSpy;

    act(() => { fireEvent.click(screen.getByRole('tab', { name: /Pago/ })); });
    // Panel visible y CTA detrás de él, en el mismo contenedor
    expect(checkoutZone().className).not.toContain('hidden');
    expect(ctaContainer().parentElement).toBe(body);
    // Reset de scroll al cambiar de tab (el contenido sustituto arranca arriba)
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0 });

    // Y de vuelta a Items
    act(() => { fireEvent.click(screen.getByRole('tab', { name: /Items/ })); });
    expect(itemsZone().className).not.toContain('hidden');
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });

  it('los tabs permanecen accesibles durante el scroll (sticky top) — navegación sin posicionar el CTA', () => {
    buildCart(1);
    renderCart();
    // El contenedor del tablist ES el div sticky (role=tablist sobre él).
    const tablist = screen.getByRole('tablist') as HTMLElement;
    expect(tablist.className).toContain('sticky top-0');
    // El CTA no es sticky ni fixed (misión: nada de posicionamiento artificial)
    expect(ctaContainer().className).not.toContain('sticky');
    expect(ctaContainer().className).not.toContain('fixed');
    expect(cobrarButton().className).not.toContain('fixed');
    expect(cobrarButton().className).not.toContain('sticky');
  });
});
