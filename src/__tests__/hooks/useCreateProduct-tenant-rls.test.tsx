/**
 * Test de regresión — CP-CAT-004 (productos) · ACTUALIZADO PILOT-007.
 *
 * Defecto histórico (2026-10-22): useCreateProduct insertaba en `products`
 * SIN `tenant_id` → la policy products_tenant_insert (42501) rechazaba el
 * INSERT. El fix original resolvía tenant_id DESDE EL CLIENTE leyendo stores.
 *
 * PILOT-007 (Catalog Write Gateway): la resolución de tenant vive AHORA en la
 * puerta POST /api/catalog/products (server-side, stores + RLS). Este test
 * valida el CONTRATO del cliente migrado:
 *  · POST a la puerta con el payload validado (store_id obligatorio).
 *  · SIN acceso Supabase directo desde el hook (cero resolución de tenant
 *    en el navegador — la responsabilidad es de la puerta, cubierta por
 *    src/__tests__/server/productos-catalog-write-gateway.test.ts).
 *  · Fail-closed sin tienda activa ANTES de llamar a la puerta.
 *  · Los errores de la puerta (42501/409/…) se propagan (no se tragan).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';

// ── Mocks hoisted ───────────────────────────────────────────────────────────
const h = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
}));

vi.mock('@/lib/api-fetch', () => ({
  apiFetch: h.apiFetchMock,
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { useCreateProduct, useBulkUpdateProducts } from '@/hooks/api/useProducts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ── Fixtures ────────────────────────────────────────────────────────────────
const STORE_ENERVIDA = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const baseProductInput = {
  name: 'Producto Prueba Misión',
  sku: 'PPM-001',
  price: 350,
  cost_price: 200,
  store_id: STORE_ENERVIDA,
  unit_of_measure: 'unidad',
  is_service: false,
};

// ── Tests ───────────────────────────────────────────────────────────────────
describe('useCreateProduct — PILOT-007: creación por la puerta del catálogo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.apiFetchMock.mockResolvedValue({ product: { id: 'prod-new-1' } });
  });

  it('1 · POST /api/catalog/products con el payload validado y SIN tenant del cliente', async () => {
    const { result } = renderHook(() => useCreateProduct(), { wrapper: makeWrapper() });
    await result.current.mutateAsync(baseProductInput as never);

    expect(h.apiFetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe('/api/catalog/products');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.store_id).toBe(STORE_ENERVIDA);
    expect(body.sku).toBe('PPM-001');
    expect(body.name).toBe('Producto Prueba Misión');
    // El cliente YA NO resuelve/incluye tenant_id — la puerta lo resuelve
    // del SERVIDOR (stores + RLS). El schema Zod lo strippea si se envía.
    expect(body.tenant_id).toBeUndefined();
    // Devuelve el id creado por la puerta (para FC auto-generate).
    const created = await result.current.mutateAsync(baseProductInput as never);
    expect(created).toEqual({ id: 'prod-new-1' });
  });

  it('2 · tenant_id inyectado por el cliente NO viaja (stripped por el schema)', async () => {
    const { result } = renderHook(() => useCreateProduct(), { wrapper: makeWrapper() });
    await result.current.mutateAsync({ ...baseProductInput, tenant_id: '99999999-9999-9999-9999-999999999999' } as never);

    const body = JSON.parse(h.apiFetchMock.mock.calls[0][1].body);
    expect(body.tenant_id).toBeUndefined();
  });

  it('3 · la puerta rechaza (p.ej. RLS 42501) → el error se propaga al formulario', async () => {
    h.apiFetchMock.mockRejectedValueOnce(
      new Error('new row violates row-level security policy for table "products"'),
    );
    const { result } = renderHook(() => useCreateProduct(), { wrapper: makeWrapper() });
    await expect(result.current.mutateAsync(baseProductInput as never)).rejects.toThrow(/row-level security/);
  });

  it('4 · fail-closed: sin tienda activa → error inmediato, SIN llamar a la puerta', async () => {
    const { result } = renderHook(() => useCreateProduct(), { wrapper: makeWrapper() });
    await expect(
      result.current.mutateAsync({ ...baseProductInput, store_id: undefined } as never),
    ).rejects.toThrow(/No hay una tienda activa seleccionada/i);
    expect(h.apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('useBulkUpdateProducts — PILOT-007: upsert por la puerta', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.apiFetchMock.mockResolvedValue({ updated_count: 2, inserted_count: 0 });
  });

  it('5 · POST /api/catalog/products/bulk con el lote (tenant resuelto server-side)', async () => {
    const { result } = renderHook(() => useBulkUpdateProducts(), { wrapper: makeWrapper() });
    await result.current.mutateAsync({
      storeId: STORE_ENERVIDA,
      products: [
        { store_id: STORE_ENERVIDA, sku: 'A-1', name: 'Producto A', cost_price: 10, price: 20 },
        { store_id: STORE_ENERVIDA, sku: 'B-2', name: 'Producto B', cost_price: 5, price: 8 },
      ],
    } as never);

    expect(h.apiFetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = h.apiFetchMock.mock.calls[0];
    expect(url).toBe('/api/catalog/products/bulk');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.products).toHaveLength(2);
    expect(body.storeId).toBe(STORE_ENERVIDA);
  });

  it('6 · error de la puerta (conflicto SKU) se propaga', async () => {
    h.apiFetchMock.mockRejectedValueOnce(new Error('conflict key'));
    const { result } = renderHook(() => useBulkUpdateProducts(), { wrapper: makeWrapper() });
    await expect(
      result.current.mutateAsync({
        storeId: STORE_ENERVIDA,
        products: [{ store_id: STORE_ENERVIDA, sku: 'A-1', name: 'Producto A', cost_price: 10, price: 20 }],
      } as never),
    ).rejects.toThrow(/conflict key/);
  });
});
