/**
 * ADNEGOCIO-RECEPCIONES-PREVIEW-PDF-001 §4 — congelación de la tasa de cambio
 * en recepciones confirmadas (tab «Tasa de Cambio» y líneas del detalle).
 *
 * Contrato:
 *  - Recepción NO pendiente (active/voided/reversed): sus controles de
 *    moneda/tasa NO se ofrecen (lectura pura); el tab muestra candado + banner
 *    de bloqueo y la tasa utilizada al confirmar queda VISIBLE para consulta
 *    (tabla por línea). Sin formulario de asignación global.
 *  - Recepción pendiente (borrador): se conserva el flujo editable vigente
 *    (asignación global + controles por línea).
 *  - La barrera REAL es el backend (409 ERR_NOT_EDITABLE en la ruta PATCH +
 *    RPC update_receipt_item_tasa); la UI es su espejo visual y nunca depende
 *    solo de deshabilitar controles.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithDialogs } from '../helpers/render-with-dialogs';

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      const chain: any = {};
      for (const m of ['select', 'eq', 'order', 'single', 'insert', 'update', 'delete']) {
        chain[m] = vi.fn().mockReturnThis();
      }
      chain.then = (ok: any) => Promise.resolve({ data: [], error: null }).then(ok);
      return chain;
    },
  },
}));
vi.mock('@/lib/api-fetch', () => ({
  apiFetch: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('@/components/ui/OperationDatePicker', () => ({
  OperationDatePicker: () => null,
  useOperationDateValidation: () => ({ selectedDate: null, setDate: vi.fn(), error: null }),
  formatOperationDateForRPC: () => '',
}));

import { ReceptionDetailsModal } from '@/components/views/terminal/views/receptions/ReceptionDetailsModal';

const RECEIPT = {
  id: 'fd9d6c88-5db8-49ea-b185-8bc96cc93e63',
  store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
  user_id: 'a1111111-1111-1111-1111-111111111111',
  supplier: 'Vitallcons',
  reception_date: '2026-07-01',
  reference_doc: 'FAC-VITALLCONS-001',
  total_cost: 136500,
  status: 'active',
  created_at: '2026-08-11T22:49:18.423872+00:00',
  payment_status: 'unpaid',
  paid_amount: 0,
} as any;

const ITEMS = [
  {
    id: 'item-cup-1', receipt_id: RECEIPT.id, product_id: 'p-cup',
    quantity: 2, unit_cost: 250, moneda_recepcion: 'CUP', tasa_cambio_recepcion: 1,
    created_at: '2026-08-11T22:49:18Z', updated_at: '2026-08-11T22:49:18Z', variant_id: null,
    products: { name: 'Tornillo con arandela', sku: '106', image_url: null, public_image_url: null },
  },
  {
    id: 'item-usd-1', receipt_id: RECEIPT.id, product_id: 'p-usd',
    quantity: 2, unit_cost: 100, moneda_recepcion: 'USD', tasa_cambio_recepcion: 680,
    created_at: '2026-08-11T22:49:18Z', updated_at: '2026-08-11T22:49:18Z', variant_id: null,
    products: { name: 'Yee MC4', sku: '119', image_url: null, public_image_url: null },
  },
] as any;

function setup(items = ITEMS, receipt = RECEIPT) {
  return renderWithDialogs(
    <ReceptionDetailsModal
      receipt={receipt}
      isOpen
      onClose={() => {}}
      items={items}
      isLoading={false}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ReceptionDetailsModal — tasa congelada en recepciones confirmadas', () => {
  it('recepción confirmada: el tab muestra candado y el banner de bloqueo (sin formulario)', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('reception-tab-tasa'));
    expect(screen.getByTestId('reception-tasa-frozen')).toBeDefined();
    expect(screen.getByText('Recepción confirmada — tasa de cambio bloqueada')).toBeDefined();
    // El formulario de asignación global NO se ofrece
    expect(screen.queryByText('Asignación global de tasa')).toBeNull();
    expect(screen.queryByRole('button', { name: /Aplicar a /i })).toBeNull();
  });

  it('recepción confirmada: la tasa utilizada al confirmar queda VISIBLE (tabla por línea)', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('reception-tab-tasa'));
    expect(screen.getByTestId('reception-tasa-frozen-lines')).toBeDefined();
    expect(screen.getByText('Yee MC4')).toBeDefined();
    expect(screen.getByText('Tasa congelada (CUP)')).toBeDefined();
  });

  it('recepción confirmada: líneas sin inputs de moneda/tasa (lectura pura)', () => {
    setup();
    // El Dialog renderiza en portal (document.body): se consulta el documento
    expect(document.querySelector('input[data-field="tasa_cambio_recepcion"]')).toBeNull();
    expect(document.querySelector('select[data-field="moneda_recepcion"]')).toBeNull();
    // Los valores históricos se muestran como texto (una celda por línea)
    expect(screen.getAllByTitle('Tasa congelada al confirmar (inmutable)').length).toBe(2);
    expect(screen.getAllByTitle('Moneda congelada al confirmar').length).toBe(2);
  });

  it('recepción anulada: mismo bloqueo con etiqueta de estado', async () => {
    const user = userEvent.setup();
    setup(ITEMS, { ...RECEIPT, status: 'voided' } as any);
    await user.click(screen.getByTestId('reception-tab-tasa'));
    expect(screen.getByTestId('reception-tasa-frozen')).toBeDefined();
    expect(screen.getByText('Recepción anulada — tasa histórica inmutable')).toBeDefined();
  });

  it('borrador (pending): conserva el flujo editable vigente (asignación global + controles por línea)', async () => {
    const user = userEvent.setup();
    setup(ITEMS, { ...RECEIPT, status: 'pending' } as any);
    expect(screen.queryByTestId('reception-tasa-frozen')).toBeNull();
    // Tab Productos (default): controles de moneda/tasa por línea disponibles
    expect(document.querySelectorAll('select[data-field="moneda_recepcion"]').length).toBe(2);
    expect(document.querySelectorAll('input[data-field="tasa_cambio_recepcion"]').length).toBe(2);
    // Tab Tasa de Cambio: formulario de asignación global vigente
    await user.click(screen.getByTestId('reception-tab-tasa'));
    expect(screen.getByText('Asignación global de tasa')).toBeDefined();
    expect(screen.queryByTestId('reception-tasa-frozen')).toBeNull();
  });
});
