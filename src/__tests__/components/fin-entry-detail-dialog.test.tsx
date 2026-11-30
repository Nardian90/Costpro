/**
 * CP-FIN-SUBMAYOR-001 — EntryDetailDialog: contrato del detalle de asiento.
 *
 * Escenarios (FASE 3/4/5/10 de la misión):
 *  1. Modo asiento: encabezado completo (documento, evento, tienda, regla
 *     que originó la contabilización, generación) + TODAS las partidas.
 *  2. Comprobación de partida doble: Debe = Haber → EQUILIBRADO.
 *  3. Un asiento DESBALANCEADO jamás se presenta como correcto: muestra
 *     DESEQUILIBRADO en rojo con la advertencia explícita (misión §3).
 *  4. Asientos relacionados del mismo documento: navegables dentro del
 *     diálogo (mismo_documento / reversa_de / reversado_por).
 *  5. «Ver documento» usa el mecanismo real de navegación (VENTA →
 *     saleDetailNavContext con el ID real + vista sales).
 *  6. Modo documento con UN asiento → abre directo; con VARIOS → selector
 *     por evento; con NINGUNO → «Sin contabilización registrada» (NUNCA se
 *     inventa un asiento).
 *  7. Escape cierra (sin confirmaciones improvisadas).
 *  8. Moneda original trazable: nominal USD registrado y «no registrado»
 *     explícito (nunca se reconstruye).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const setCurrentView = vi.fn();
const setSaleDetailNavContext = vi.fn();
const setFinOriginDocNavContext = vi.fn();
const uiState = { setCurrentView, setSaleDetailNavContext, setFinOriginDocNavContext };
vi.mock('@/store', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => sel ? sel({ token: 'tok-123' }) : { token: 'tok-123' },
  useUIStore: Object.assign(
    (sel?: (s: typeof uiState) => unknown) => (sel ? sel(uiState) : uiState),
    { getState: () => uiState },
  ),
}));

const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;

import { EntryDetailDialog } from '@/components/views/terminal/views/financial_statements/submayor/EntryDetailDialog';
import type { EntryDetailData } from '@/components/views/terminal/views/financial_statements/submayor/types';

function detailFixture(over?: Partial<EntryDetailData>): EntryDetailData {
  return {
    asiento: {
      id: '11111111-2222-3333-4444-555555555555',
      store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
      store_name: 'Tienda Habana',
      document_type: 'RECEPCION',
      document_type_name: 'Entradas de almacén',
      document_id: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
      document_number: 'REC-0042',
      event: 'reconocimiento',
      economic_date: '2026-11-20',
      posted_at: '2026-11-20T18:03:11Z',
      status: 'posted',
      description: 'Recepción de mercancía (proveedor)',
      reversal_of: null,
      payment_ref: null,
      created_by: null,
      generacion: { id: 'g-1', code: 'GEN-001' },
      regla: {
        id: 'rv-1', version: 1, status: 'active', effective_from: '2026-11-13',
        notes: 'Reconocimiento al pasar a active. Cada pago posterior cancela deuda.',
        ambito_tienda: false,
      },
      movements_snapshot: [{ id: 'r-inv-d' }],
    },
    partidas: [
      {
        id: 'p1', category_code: 'ACT_INVENTARIO', category_name: 'Inventario de mercancías',
        clase: 'activo', grupo: 'activo_corriente', sense: 'debito', amount: 125550,
        amount_cup: 125550, currency: 'CUP', currency_origin: 'USD', amount_origin: 135,
        exchange_rate: 930, description: 'Recepción de mercancía (proveedor)', traza: { orden: 1 },
      },
      {
        id: 'p2', category_code: 'PAS_CXP_PROV', category_name: 'Cuentas por pagar a proveedores',
        clase: 'pasivo', grupo: 'pasivo_corriente', sense: 'credito', amount: 125550,
        amount_cup: 125550, currency: 'CUP', currency_origin: 'USD', amount_origin: null,
        exchange_rate: 930, description: 'Recepción de mercancía (proveedor)', traza: { orden: 2 },
      },
    ],
    comprobacion: { total_debe: 125550, total_haber: 125550, diferencia: 0, equilibrado: true },
    relacionados: [
      {
        entry_id: '99999999-8888-7777-6666-555555555555', event: 'pago',
        economic_date: '2026-11-22', posted_at: '2026-11-22T14:00:00Z', status: 'posted',
        document_number: 'REC-0042', total_debe: 50000, total_haber: 50000,
        relacion: 'mismo_documento',
      },
    ],
    ...over,
  };
}

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.clearAllMocks();
});

afterEach(() => cleanup());

function urlOf(call: unknown[]): string {
  return String(call[0]);
}

describe('EntryDetailDialog — detalle de asiento (FASE 3)', () => {
  it('1 · encabezado completo + TODAS las partidas con la regla que originó la contabilización', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    render(
      <EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />,
    );

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-encabezado')).toBeTruthy());
    const head = screen.getByTestId('detalle-asiento-encabezado').textContent ?? '';
    expect(head).toContain('REC-0042');
    expect(head).toContain('Entradas de almacén');
    expect(head).toContain('Reconocimiento');
    expect(head).toContain('Tienda Habana');
    expect(head).toContain('CUP');
    expect(head).toContain('Contabilizado');
    expect(head).toContain('Recepción de mercancía (proveedor)');

    // La regla del motor: versión, vigencia y ámbito
    const origen = screen.getByTestId('detalle-asiento-origen').textContent ?? '';
    expect(origen).toContain('v1 (active)');
    expect(origen).toContain('2026-11-13');
    expect(origen).toContain('GEN-001');
    expect(origen).toContain('RECEPCION · Reconocimiento');

    // TODAS las partidas (inventario y contrapartida CxP)
    const partidas = screen.getByTestId('detalle-asiento-partidas');
    expect(partidas.textContent).toContain('ACT_INVENTARIO');
    expect(partidas.textContent).toContain('PAS_CXP_PROV');

    // El detalle consulta por el entry_id REAL
    expect(urlOf(fetchMock.mock.calls[0])).toContain('entry_id=11111111-2222-3333-4444-555555555555');
  });

  it('2 · comprobación de partida doble: asiento equilibrado (Debe = Haber)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    render(<EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />);

    await waitFor(() => expect(screen.getByTestId('estado-equilibrio-asiento').textContent).toBe('EQUILIBRADO'));
    const comp = screen.getByTestId('detalle-asiento-comprobacion').textContent ?? '';
    expect(comp).toContain('125,550');
  });

  it('3 · asiento desequilibrado NUNCA se presenta como correcto', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          detailFixture({
            comprobacion: { total_debe: 100, total_haber: 90, diferencia: 10, equilibrado: false },
          }),
        ),
      ),
    );
    render(<EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />);

    await waitFor(() => expect(screen.getByTestId('estado-equilibrio-asiento').textContent).toBe('DESEQUILIBRADO'));
    const comp = screen.getByTestId('detalle-asiento-comprobacion');
    expect(comp.textContent).toContain('no debe presentarse como una contabilización correcta');
  });

  it('4 · asientos relacionados del mismo documento: etiquetados y navegables', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    render(<EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />);

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-relacionados')).toBeTruthy());
    const rel = screen.getByTestId('relacionado-mismo_documento');
    expect(rel.textContent).toContain('Mismo documento (otro evento)');

    // Navega al relacionado (consulta su detalle por entry_id)
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    fireEvent.click(rel);
    await waitFor(() =>
      expect(urlOf(fetchMock.mock.calls[fetchMock.mock.calls.length - 1])).toContain(
        'entry_id=99999999-8888-7777-6666-555555555555',
      ),
    );
  });

  it('5 · «Ver documento» navega al documento REAL (VENTA → saleDetailNavContext + sales)', async () => {
    const venta = detailFixture();
    venta.asiento.document_type = 'VENTA';
    venta.asiento.document_type_name = 'Ventas';
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(venta)));
    render(<EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />);

    await waitFor(() => expect(screen.getByTestId('ver-documento-origen-asiento')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ver-documento-origen-asiento'));
    expect(setSaleDetailNavContext).toHaveBeenCalledWith({
      transactionId: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
      setAt: expect.any(Number),
    });
    expect(setCurrentView).toHaveBeenCalledWith('sales');
  });

  it('6 · moneda original trazable: nominal USD registrado y «no registrado» explícito', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    render(<EntryDetailDialog open onClose={() => {}} entryId="11111111-2222-3333-4444-555555555555" />);

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-partidas')).toBeTruthy());
    const partidas = screen.getByTestId('detalle-asiento-partidas').textContent ?? '';
    // p1: nominal USD registrado → se muestra etiquetado
    expect(partidas).toContain('135');
    expect(partidas).toContain('USD');
    // p2: deficiencia de trazabilidad explícita — NUNCA se reconstruye
    expect(partidas).toContain('no registrado');
  });

  it('7 · Escape cierra el diálogo (sin confirmaciones improvisadas)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(detailFixture())));
    const onClose = vi.fn();
    render(<EntryDetailDialog open onClose={onClose} entryId="11111111-2222-3333-4444-555555555555" />);
    await waitFor(() => expect(screen.getByTestId('dialog-detalle-asiento')).toBeTruthy());

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('EntryDetailDialog — modo documento (FASE 5)', () => {
  it('8a · documento con UN asiento → abre directo su detalle', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (String(url).includes('/entries-by-document')) {
        return Promise.resolve(
          jsonResponse([
            {
              entry_id: '11111111-2222-3333-4444-555555555555', event: 'reconocimiento',
              economic_date: '2026-11-20', posted_at: '2026-11-20T18:03:11Z', status: 'posted',
              document_number: 'REC-0042', reversal_of: null, total_debe: 125550, total_haber: 125550,
            },
          ]),
        );
      }
      return Promise.resolve(jsonResponse(detailFixture()));
    });
    render(
      <EntryDetailDialog
        open
        onClose={() => {}}
        document={{
          storeId: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
          documentType: 'RECEPCION',
          documentId: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
          label: 'Recepción REC-0042',
        }}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-encabezado')).toBeTruthy());
    expect(urlOf(fetchMock.mock.calls[0])).toContain('/entries-by-document');
    expect(urlOf(fetchMock.mock.calls[1])).toContain('entry_id=11111111-2222-3333-4444-555555555555');
  });

  it('8b · documento con VARIOS asientos → selector por evento y fecha', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (String(url).includes('/entries-by-document')) {
        return Promise.resolve(
          jsonResponse([
            {
              entry_id: '11111111-2222-3333-4444-555555555555', event: 'reconocimiento',
              economic_date: '2026-11-20', posted_at: '2026-11-20T18:03:11Z', status: 'posted',
              document_number: 'REC-0042', reversal_of: null, total_debe: 125550, total_haber: 125550,
            },
            {
              entry_id: '99999999-8888-7777-6666-555555555555', event: 'pago',
              economic_date: '2026-11-22', posted_at: '2026-11-22T14:00:00Z', status: 'posted',
              document_number: 'REC-0042', reversal_of: null, total_debe: 50000, total_haber: 50000,
            },
          ]),
        );
      }
      return Promise.resolve(jsonResponse(detailFixture()));
    });
    render(
      <EntryDetailDialog
        open
        onClose={() => {}}
        document={{
          storeId: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
          documentType: 'RECEPCION',
          documentId: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
        }}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-selector')).toBeTruthy());
    expect(screen.getByTestId('detalle-asiento-selector').textContent).toContain('2 asientos');

    // Elige el asiento de pago → consulta su detalle real
    fireEvent.click(screen.getByTestId('selector-asiento-pago'));
    await waitFor(() =>
      expect(urlOf(fetchMock.mock.calls[fetchMock.mock.calls.length - 1])).toContain(
        'entry_id=99999999-8888-7777-6666-555555555555',
      ),
    );
  });

  it('8c · documento SIN contabilización → estado explícito (nunca se inventa)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse([])));
    render(
      <EntryDetailDialog
        open
        onClose={() => {}}
        document={{
          storeId: '5e6fe821-5465-48b1-b3f1-3aa3182edc38',
          documentType: 'TRANSFERENCIA',
          documentId: 'e2614f36-4c86-4317-b80f-6f2fb5d34648',
        }}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('detalle-asiento-sin-contabilizacion')).toBeTruthy());
    expect(screen.getByTestId('detalle-asiento-sin-contabilizacion').textContent).toContain(
      'Sin contabilización registrada',
    );
  });
});
