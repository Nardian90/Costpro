/**
 * FORMS & DIALOGS PILOT 001 — InventoryAdjustmentModal (móvil drawer)
 * ============================================================================
 * Contrato responsive verificado (medición BEFORE/AFTER con Playwright real):
 *
 *   D1. En móvil el contenido del drawer (vaul, max-h-80vh) DEBE quedar
 *       restringido en altura (flex-1 + min-h-0) para que su overflow-y-auto
 *       se active y TODO el formulario (motivo, textarea, fecha, vista
 *       previa) sea alcanzable por scroll de usuario. Antes del fix el bloque
 *       no restringía su altura → el ancestro `overflow-hidden h-full`
 *       recortaba 650–875px sin camino de scroll (rueda no movía nada).
 *   D2. En escritorio el modal no restringe su altura (el scroll lo resuelve
 *       el overlay exterior): la rama desktop NO debe llevar flex-1/min-h-0.
 *   F1. Funcional intacto: campos preexistentes (unidades, costo, motivo con
 *       chips, textarea, fecha), footer con Cancelar/Confirmar y sus
 *       aria-labels; Cancelar llama onClose; Confirmar valida y llama
 *       onConfirm con el payload preexistente.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

// ── Mocks (misma autoridad que las suites vecinas; sin red) ──
const useIsMobileMock = vi.fn(() => true);
vi.mock('@/hooks/ui/useMobile', () => ({ useIsMobile: () => useIsMobileMock() }));

vi.mock('@/store', () => ({
  useAuthStore: () => ({ user: { id: 'u1', activeStoreId: 'store-1' } }),
}));

vi.mock('@/hooks/api/useBusinessDate', () => ({
  useBusinessDate: () => ({
    data: { businessDate: '2026-12-17', timezone: 'America/Havana', serverInstant: new Date().toISOString(), rulesVersion: 't', nextTransitionUtc: null, source: 'server-rules' },
    businessDate: '2026-12-17', isLoading: false, isUnavailable: false, error: null, refetch: () => {},
  }),
}));

vi.mock('@/hooks/api/useGlobalOperationDate', async (importOriginal) => {
  // conservar el validador REAL (síncrono); solo se mockea el hook de red
  const actual = await importOriginal<typeof import('@/hooks/api/useGlobalOperationDate')>();
  return {
    ...actual,
    useGlobalOperationDate: () => ({
      data: { minAllowedDate: null, maxDateFormatted: '17/12/2026' },
      isLoading: false,
    }),
  };
});

vi.mock('@/hooks/ui/useWorkDateDefault', () => ({
  useWorkDateDefault: () => undefined,
  useApplyWorkDateDefault: () => {},
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { toast } from 'sonner';
import InventoryAdjustmentModal from '@/components/views/terminal/views/inventory/InventoryAdjustmentModal';

// ── Polyfills jsdom ──
beforeAll(() => {
  if (!(globalThis as any).IntersectionObserver) {
    (globalThis as any).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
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

const product = {
  id: 'p1', name: 'Producto Piloto', sku: 'E2E-PA-001', category: 'E2E',
  stock_current: 100, min_stock: 1, price: 100, cost_price: 60, cost_average: 60,
  price_currency: 'CUP', store_id: 's1', unit_of_measure: 'unidad',
} as any;

type ConfirmPayload = {
  quantityDelta: number;
  unitCostAdjustment: number | null;
  reason: string;
  operationDate?: string;
};
type ConfirmFn = (adjustmentData: ConfirmPayload) => Promise<void>;
/** Mock con firma exacta del modal y acceso tipado a .mock (vitest 4) */
type ConfirmMock = ConfirmFn & { mock: { calls: ConfirmPayload[][] } };

function openModal(overrides: Partial<{ onConfirm: ConfirmMock; onClose: () => void }> = {}) {
  const onConfirm: ConfirmMock = overrides.onConfirm
    ?? (vi.fn(async () => undefined) as unknown as ConfirmMock);
  const onClose: () => void = overrides.onClose ?? (vi.fn() as unknown as () => void);
  render(
    <InventoryAdjustmentModal product={product} isOpen onClose={onClose} onConfirm={onConfirm} />,
  );
  return { onConfirm, onClose };
}

/** Localiza el bloque de contenido scrolleable que envuelve 'Stock Actual' */
function contentBlock(): HTMLElement {
  const anchor = screen.getByText('Stock Actual');
  let el: HTMLElement | null = anchor;
  while (el && !el.className.includes('overflow-y-auto')) el = el.parentElement;
  expect(el, 'bloque content con overflow-y-auto').toBeTruthy();
  return el as HTMLElement;
}

beforeEach(() => {
  cleanup();
  useIsMobileMock.mockReturnValue(true);
});

describe('FORMS-DIALOGS-PILOT-001 — InventoryAdjustmentModal responsive', () => {
  it('1 · móvil: el wrapper del drawer es el área de scroll real (overflow-y-auto h-full) y el content restringe su altura (flex-1 min-h-0)', () => {
    openModal();
    // wrapper del drawer (mecanismo primario: scroll de usuario sobre el drawer)
    const anchor2 = screen.getByText('Stock Actual');
    let wrap: HTMLElement | null = anchor2;
    while (wrap && !(wrap.className.includes('h-full') && wrap.className.includes('overflow-y-auto'))) wrap = wrap.parentElement;
    expect(wrap, 'wrapper del drawer con overflow-y-auto h-full').toBeTruthy();
    expect(wrap?.className).toContain('no-scrollbar');
    // content: doble mecanismo (si el navegador resuelve h-full del root, el
    // overflow-y-auto del content se activa con flex-1/min-h-0)
    const block = contentBlock();
    expect(block.className).toContain('flex-1');
    expect(block.className).toContain('min-h-0');
    expect(block.className).toContain('overflow-y-auto');
    expect(block.className).toContain('pb-32'); // espacio reservado al footer fijo
  });

  it('2 · escritorio: la rama desktop no cambia (sin flex-1/min-h-0; overlay exterior resuelve el scroll)', () => {
    useIsMobileMock.mockReturnValue(false);
    openModal();
    const block = contentBlock();
    expect(block.className).not.toContain('flex-1');
    expect(block.className).not.toContain('min-h-0');
    expect(block.className).not.toContain('pb-32');
  });

  it('3 · funcional: todos los campos y acciones preexistentes siguen presentes', () => {
    openModal();
    expect(screen.getByLabelText('Ajuste de unidades')).toBeTruthy();
    expect(screen.getByLabelText('Costo unitario del ajuste')).toBeTruthy();
    for (const chip of ['Merma', 'Error Conteo', 'Venta Omitida', 'Ajuste Manual']) {
      expect(screen.getByLabelText(`Motivo: ${chip}`)).toBeTruthy();
    }
    expect(screen.getByLabelText('Motivo del ajuste')).toBeTruthy();
    expect(screen.getByText('Vista Previa del Resultado')).toBeTruthy();
    expect(screen.getByLabelText('Cancelar ajuste de inventario')).toBeTruthy();
    expect(screen.getByLabelText('Confirmar ajuste de inventario')).toBeTruthy();
  });

  it('4 · funcional: Cancelar ejecuta onClose preexistente', async () => {
    const { onClose } = openModal();
    await userEvent.click(screen.getByLabelText('Cancelar ajuste de inventario'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('5 · funcional: Confirmar con motivo y delta llama onConfirm con el payload preexistente', async () => {
    const { onConfirm } = openModal();
    await userEvent.type(screen.getByLabelText('Ajuste de unidades'), '5');
    await userEvent.click(screen.getByLabelText('Motivo: Error Conteo'));
    const confirmBtn = screen.getByLabelText('Confirmar ajuste de inventario') as HTMLButtonElement;
    await waitFor(() => expect(confirmBtn.disabled).toBe(false));
    await userEvent.click(confirmBtn);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const payload = onConfirm.mock.calls[0][0];
    expect(payload.quantityDelta).toBe(5);
    expect(payload.reason).toBe('Error Conteo');
    expect(typeof payload.operationDate).toBe('string');
  });

  it('6 · móvil: sin motivo no confirma (guard preexistente intacto)', async () => {
    const { onConfirm } = openModal();
    await userEvent.type(screen.getByLabelText('Ajuste de unidades'), '3');
    const confirmBtn = screen.getByLabelText('Confirmar ajuste de inventario') as HTMLButtonElement;
    await waitFor(() => expect(confirmBtn.disabled).toBe(false));
    await userEvent.click(confirmBtn);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
