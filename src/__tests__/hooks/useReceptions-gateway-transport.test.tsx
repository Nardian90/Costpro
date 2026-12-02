/**
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — Consumo del contrato de la puerta
 * por los hooks del dominio Recepciones.
 *
 * Verifica que la capa de presentación ya NO tiene canales de acceso a
 * Supabase y que cada operación viaja por el contrato oficial:
 *   useReceptions            → GET  /api/inventory/receptions?storeId=
 *   useReceptionDetails      → GET  /api/inventory/receptions/[id]
 *   useReceptionProductLines → GET  /api/inventory/receptions/product-lines
 *   useSavePendingReception  → POST /api/inventory/receptions/draft
 *   useConfirmPendingReception → POST /api/inventory/receptions/[id]/confirm
 *   useVoidReception         → POST /api/inventory/receptions/[id]/void
 *   useDeletePendingReception → DELETE /api/inventory/receptions/[id]
 *   useUpdateReception       → PATCH /api/inventory/receptions/[id]
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
}));

vi.mock('@/lib/api-fetch', () => ({
  apiFetch: h.apiFetchMock,
}));

// El validador de respuestas es passthrough en test (la validación de
// esquemas tiene sus propios tests de contrato).
vi.mock('@/lib/rpc-validator', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/rpc-validator')>();
  return {
    ...orig,
    validateRPCArrayResponse: async (data: any) => data ?? [],
  };
});

import {
  useReceptions,
  useReceptionDetails,
  useReceptionProductLines,
  useSavePendingReception,
  useConfirmPendingReception,
  useVoidReception,
  useDeletePendingReception,
  useUpdateReception,
} from '@/hooks/api/useReceptions';

const STORE = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const RECEIPT = '33333333-3333-4333-8333-333333333333';

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.apiFetchMock.mockReset();
});

describe('hooks de Recepciones — transporte por el contrato de la puerta', () => {
  it('1 · useReceptions consulta GET /api/inventory/receptions con storeId', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ receipts: [] });
    const { result } = renderHook(() => useReceptions(STORE), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(h.apiFetchMock).toHaveBeenCalledWith(
      `/api/inventory/receptions?storeId=${STORE}`,
    );
    expect(result.current.data).toEqual([]);
  });

  it('2 · useReceptionDetails consulta GET /[id] y devuelve items', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ receipt: { id: RECEIPT }, items: [{ id: 'i1' }] });
    const { result } = renderHook(() => useReceptionDetails(RECEIPT), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(h.apiFetchMock).toHaveBeenCalledWith(`/api/inventory/receptions/${RECEIPT}`);
    expect(result.current.data).toEqual([{ id: 'i1' }]);
  });

  it('3 · useReceptionProductLines consulta GET /product-lines y ordena por fecha desc', async () => {
    const lines = [
      {
        id: 'a', product_id: 'p1', quantity: 1, unit_cost: 2, moneda_recepcion: 'CUP',
        tasa_cambio_recepcion: 1, created_at: '2026-01-01',
        products: { name: 'X', sku: 'X' },
        receipts: { id: 'r1', reference_doc: 'F1', supplier: 'S', reception_date: '2026-01-01', status: 'pending', store_id: STORE, created_at: '2026-01-01' },
      },
      {
        id: 'b', product_id: 'p2', quantity: 1, unit_cost: 2, moneda_recepcion: 'CUP',
        tasa_cambio_recepcion: 1, created_at: '2026-02-01',
        products: { name: 'Y', sku: 'Y' },
        receipts: { id: 'r2', reference_doc: 'F2', supplier: 'S', reception_date: '2026-02-01', status: 'active', store_id: STORE, created_at: '2026-02-01' },
      },
    ];
    h.apiFetchMock.mockResolvedValueOnce({ lines });
    const { result } = renderHook(() => useReceptionProductLines(STORE), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(h.apiFetchMock).toHaveBeenCalledWith(
      `/api/inventory/receptions/product-lines?storeId=${STORE}`,
    );
    // Reordenamiento estable: documento más reciente primero.
    expect(result.current.data?.[0].id).toBe('b');
    expect(result.current.data?.[1].id).toBe('a');
  });

  it('4 · useSavePendingReception envía el lote al POST /draft y devuelve el id', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ id: 'nuevo-borrador' });
    const { result } = renderHook(() => useSavePendingReception(), { wrapper });

    let out: string | undefined;
    await act(async () => {
      out = await result.current.mutateAsync({
        storeId: STORE,
        userId: 'u1',
        supplier: 'Prov',
        invoiceNumber: 'FAC-9',
        receptionDate: '2026-12-01T10:00:00.000Z',
        items: [
          { product_id: 'p1', quantity: 2, unit_cost: 3, moneda_recepcion: 'CUP', tasa_cambio_recepcion: 1 },
        ],
      });
    });

    expect(out).toBe('nuevo-borrador');
    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe('/api/inventory/receptions/draft');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.storeId).toBe(STORE);
    expect(body.items).toHaveLength(1);
  });

  it('5 · useConfirmPendingReception llama POST /[id]/confirm con storeId', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useConfirmPendingReception(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ receiptId: RECEIPT, storeId: STORE, userId: 'u1' });
    });

    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe(`/api/inventory/receptions/${RECEIPT}/confirm`);
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body).storeId).toBe(STORE);
  });

  it('6 · useVoidReception llama POST /[id]/void y propaga el mensaje del guard de pagos', async () => {
    h.apiFetchMock.mockRejectedValueOnce(
      new Error('ERR_RECEIPT_HAS_UNRESOLVED_PAYMENTS: pagos_vivos=2 importe_vivo=50 — anule primero los pagos'),
    );
    const { result } = renderHook(() => useVoidReception(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync({ receiptId: RECEIPT, storeId: STORE });
      }),
    ).rejects.toThrow(/ERR_RECEIPT_HAS_UNRESOLVED_PAYMENTS/);

    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe(`/api/inventory/receptions/${RECEIPT}/void`);
    expect(opts.method).toBe('POST');
  });

  it('7 · useDeletePendingReception llama DELETE /[id]', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useDeletePendingReception(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ receiptId: RECEIPT });
    });

    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe(`/api/inventory/receptions/${RECEIPT}`);
    expect(opts.method).toBe('DELETE');
  });

  it('8 · useUpdateReception llama PATCH /[id] con el cuerpo del contrato', async () => {
    h.apiFetchMock.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useUpdateReception(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ receiptId: RECEIPT, notes: 'nueva nota' });
    });

    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe(`/api/inventory/receptions/${RECEIPT}`);
    expect(opts.method).toBe('PATCH');
    expect(JSON.parse(opts.body).notes).toBe('nueva nota');
  });

  it('9 · NINGÚN hook importa el cliente Supabase (sin canales paralelos)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/hooks/api/useReceptions.ts', 'utf-8');
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).not.toMatch(/\.from\(['"]/);
    expect(src).not.toMatch(/\.rpc\(['"]/);
  });
});
