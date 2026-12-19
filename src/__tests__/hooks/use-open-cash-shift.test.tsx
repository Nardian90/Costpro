/**
 * MISIÓN CP-CASH-OPENING-001 + F6d (ADNEGOCIO-GW-F6D-001) — useOpenCashShift
 * (apertura autoritativa; el fallback legado vive AHORA en la puerta).
 *
 * Contrato F6d:
 *   1. 200 del RPC → via='rpc'; ningún acceso Supabase desde el cliente.
 *   2. 200 con via:'legacy' (la ruta ejecutó el INSERT legado SERVER-SIDE
 *      porque el RPC no existe en el esquema) → via='legacy'. El cliente
 *      NUNCA inserta directo: cashService ya no expone createClosure.
 *   3. Error de negocio (409 ERR_SHIFT_ALREADY_OPEN) → Error con mensaje
 *      accionable.
 *   4. Respuesta no-ok → error propagado (sin degradación silenciosa).
 *   5. El payload viaja SIN legacy_insert (retirado del contrato) — solo
 *      los valores declarados + idempotencia.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { useOpenCashShift } from '@/hooks/api/useCashClosures';

const fetchMock = vi.fn();

function jsonRes(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as unknown as Response;
}

function renderHookOpen() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: qc }, children);
  return renderHook(() => useOpenCashShift(), { wrapper });
}

const PAYLOAD = {
  store_id: '11111111-1111-1111-1111-111111111111',
  counted_cup: 3000,
  counted_usd: 0,
  opening_note: 'Turno de la mañana',
  difference_note: 'Faltan billetes por entrega no registrada',
  idempotency_key: 'open-x',
};

beforeEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CP-CASH-OPENING-001 + F6d · useOpenCashShift — apertura 100% por la puerta', () => {
  it('200 del RPC → via=rpc', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, { status: 'success', closure_id: 'c-1' }));
    const { result } = renderHookOpen();
    result.current.mutate(PAYLOAD);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({ via: 'rpc', data: { status: 'success' } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      store_id: PAYLOAD.store_id,
      counted_cup: 3000,
      idempotency_key: 'open-x',
    });
  });

  it('200 con via:legacy (fallback server-side) → via=legacy, SIN acceso Supabase del cliente', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, { success: true, via: 'legacy', data: { id: 'c-legacy' } }));
    const { result } = renderHookOpen();
    result.current.mutate(PAYLOAD);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // data = cuerpo íntegro de la puerta (contrato del camino rpc, igual que antes).
    expect(result.current.data).toMatchObject({
      via: 'legacy',
      data: { success: true, via: 'legacy', data: { id: 'c-legacy' } },
    });
    // F6d: el cliente no degrada — una sola llamada a la puerta, y jamás
    // al cliente Supabase (el mock de supabaseClient explotaría si se usara).
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('409 ERR_SHIFT_ALREADY_OPEN → Error con el mensaje de negocio', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(409, { error: 'Ya existe un turno pendiente para esta tienda.' }));
    const { result } = renderHookOpen();
    result.current.mutate(PAYLOAD);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toContain('Ya existe un turno pendiente');
  });

  it('500 de la puerta → error propagado, sin degradación silenciosa', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(500, { error: 'Server config error' }));
    const { result } = renderHookOpen();
    result.current.mutate(PAYLOAD);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toContain('Server config error');
    // Ningún reintento oculto ni escritura paralela: solo la llamada única.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('el payload viaja SIN legacy_insert (contrato retirado en F6d)', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, { status: 'success' }));
    const { result } = renderHookOpen();
    result.current.mutate(PAYLOAD);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.legacy_insert).toBeUndefined();
    expect(Object.keys(body).sort()).toEqual(
      ['counted_cup', 'counted_usd', 'difference_note', 'idempotency_key', 'opening_note', 'store_id'],
    );
  });
});
