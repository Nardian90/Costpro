/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-005 (Parte B) — Tests de la puerta de datos
 * Productos (POS).
 * ============================================================================
 * Unit tests del POS Products Read Gateway:
 *  - Contratos Zod (storeId obligatorio UUID; topes de búsqueda y página).
 *  - Autorización fail-closed: un storeId del navegador NUNCA es prueba —
 *    403 ERR_UNAUTHORIZED sin membresía (manipulación de storeId).
 *  - Ejecución: la RPC CANÓNICA `get_products_for_pos` es la fuente de datos
 *    (misma semántica: búsqueda nombre/SKU/código, imagen master-first del
 *    Catálogo Maestro, stock por tienda, variantes) — la puerta NO reimplementa
 *    lógica y NO usa clientes privilegiados (solo el cliente del usuario).
 *  - Contrato de respuesta: getProductsForPosResponseSchema (ERR_CONTRACT si
 *    la RPC devuelve filas fuera de contrato).
 *  - http.ts: traducción ProductosError/ZodError a códigos ERR_* estables.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  session: {
    user: {
      id: '22222222-2222-2222-2222-222222222222',
      role: 'encargado',
      memberships: [
        { store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38', role: 'encargado', status: 'active' },
      ],
    },
    token: 'test-token',
  },
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({ from: h.fromMock, rpc: h.rpcMock }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { productosCtx, listPosProducts } from '@/server/productos/service';
import { ProductosError, listPosProductsSchema, POS_PAGE_MAX } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const STORE_B = '9d8ce231-8b9b-49c2-9ef7-9fa3e4023f9f';

/** Fila canónica mínima que pasa getProductsForPosResponseSchema. */
const VALID_ROW = {
  id: 'f3818a3d-7bc2-4c11-9a3e-1d0f9ea1b6a1',
  name: 'Producto POS',
  description: null,
  sku: 'SKU-001',
  price: 100,
  cost_price: 60,
  image_url: null,
  category: null,
  unit_of_measure: null,
  supplier: null,
  created_at: '2026-12-04T12:00:00Z',
  updated_at: '2026-12-04T12:00:00Z',
  stock_current: 10,
  cost_average: 60,
  min_stock: 0,
  store_id: STORE_A,
  is_active: true,
  has_movements: false,
  product_variants: [],
  price_currency: 'CUP',
  barcode: null,
  barcode_type: null,
  visible_en_tienda: true,
  precio_empresa: null,
  precio_empresa_currency: null,
  on_promotion: false,
  is_service: false,
};

describe('productos-gateway — contratos (PILOT-005 Parte B)', () => {
  beforeEach(() => {
    h.rpcMock.mockReset();
    h.fromMock.mockReset();
  });

  it('storeId es obligatorio y debe ser UUID', () => {
    expect(() => listPosProductsSchema.parse({ storeId: '' })).toThrow();
    expect(() => listPosProductsSchema.parse({ storeId: 'no-es-uuid' })).toThrow();
    expect(listPosProductsSchema.parse({ storeId: STORE_A }).storeId).toBe(STORE_A);
  });

  it('searchTerm/category tienen tope de tamaño; limit se acota a POS_PAGE_MAX', () => {
    expect(() => listPosProductsSchema.parse({ storeId: STORE_A, searchTerm: 'x'.repeat(POS_PAGE_MAX + 1) })).toThrow();
    expect(() => listPosProductsSchema.parse({ storeId: STORE_A, limit: 9999 })).toThrow();
    expect(listPosProductsSchema.parse({ storeId: STORE_A, limit: 500 }).limit).toBe(500);
    // Nota de tipos (zod v3): .nullable() conserva null en el OUTPUT aunque
    // haya .default() — el acceso usa ?. y el expect sigue siendo estricto
    // (null daría undefined ≠ 100 y fallaría).
    expect(listPosProductsSchema.parse({ storeId: STORE_A, searchTerm: 'x'.repeat(100) }).searchTerm?.length).toBe(100);
  });

  it('403 ERR_UNAUTHORIZED: usuario sin membresía en la tienda consultada (storeId manipulado)', async () => {
    await expect(
      listPosProducts(productosCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    // La RPC jamás se invoca sin autorización previa.
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('ejecuta la RPC canónica con el JWT del usuario y los parámetros exactos', async () => {
    h.rpcMock.mockResolvedValue({ data: [VALID_ROW], error: null });
    const result = await listPosProducts(productosCtx(h.session as any), {
      storeId: STORE_A,
      searchTerm: 'cuba libre',
      category: 'Bebidas',
    });
    expect(h.rpcMock).toHaveBeenCalledTimes(1);
    const [rpcName, params] = h.rpcMock.mock.calls[0];
    expect(rpcName).toBe('get_products_for_pos'); // fuente canónica preservada
    expect(params).toEqual({
      p_store_id: STORE_A,
      p_search_term: 'cuba libre',
      p_category: 'Bebidas',
    });
    expect(result.products).toHaveLength(1);
    expect(result.products[0].id).toBe(VALID_ROW.id);
  });

  it('término/categoría vacíos se envían como null (misma semántica de la RPC)', async () => {
    h.rpcMock.mockResolvedValue({ data: [VALID_ROW], error: null });
    await listPosProducts(productosCtx(h.session as any), { storeId: STORE_A });
    const params = h.rpcMock.mock.calls[0][1];
    expect(params.p_search_term).toBeNull();
    expect(params.p_category).toBeNull();
  });

  it('limit/offset se propagan cuando llegan (paginación real, sin N+1)', async () => {
    h.rpcMock.mockResolvedValue({ data: [VALID_ROW], error: null });
    await listPosProducts(productosCtx(h.session as any), { storeId: STORE_A, limit: 50, offset: 100 });
    const params = h.rpcMock.mock.calls[0][1];
    expect(params.p_limit).toBe(50);
    expect(params.p_offset).toBe(100);
  });

  it('ERR_QUERY con mensaje estable si la RPC falla', async () => {
    h.rpcMock.mockResolvedValue({ data: null, error: { message: 'boom de la RPC' } });
    await expect(
      listPosProducts(productosCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });

  it('ERR_CONTRACT si la respuesta no cumple el contrato del catálogo', async () => {
    h.rpcMock.mockResolvedValue({ data: [{ id: 'no-uuid' }], error: null });
    await expect(
      listPosProducts(productosCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_CONTRACT' });
  });

  it('la puerta NO reimplementa la semántica: no consulta tablas directamente ni usa cliente admin', async () => {
    h.rpcMock.mockResolvedValue({ data: [VALID_ROW], error: null });
    await listPosProducts(productosCtx(h.session as any), { storeId: STORE_A });
    expect(h.fromMock).not.toHaveBeenCalled(); // sin SELECT directos que cambien resultados
  });

  it('dos tiendas del mismo maestro reciben identidad compartida vía la RPC, con stock/precio propios por fila', async () => {
    // La RPC devuelve filas POR TIENDA (reglas de Catálogo Maestro intactas):
    // misma imagen/identidad del maestro, existencias y precios de cada tienda.
    const rowA = { ...VALID_ROW, store_id: STORE_A, stock_current: 10, price: 100, source: 'local', master_product_id: 'ab901234-5678-4abc-9def-0123456789ab' };
    const rowB = { ...VALID_ROW, id: 'f3818a3d-7bc2-4c11-9a3e-1d0f9ea1b6a2', store_id: STORE_B, stock_current: 3, price: 150, source: 'local', master_product_id: 'ab901234-5678-4abc-9def-0123456789ab' };
    const memberships = [
      { store_id: STORE_A, role: 'encargado', status: 'active' },
      { store_id: STORE_B, role: 'encargado', status: 'active' },
    ];
    const sessionBoth = { ...h.session, user: { ...h.session.user, memberships } };
    h.rpcMock
      .mockResolvedValueOnce({ data: [rowA], error: null })
      .mockResolvedValueOnce({ data: [rowB], error: null });
    const a = await listPosProducts(productosCtx(sessionBoth as any), { storeId: STORE_A });
    const b = await listPosProducts(productosCtx(sessionBoth as any), { storeId: STORE_B });
    expect(a.products[0].master_product_id).toBe(b.products[0].master_product_id); // identidad compartida
    expect(a.products[0].stock_current).toBe(10);
    expect(b.products[0].stock_current).toBe(3);
    expect(a.products[0].price).toBe(100);
    expect(b.products[0].price).toBe(150); // precios independientes por tienda
    expect(a.products[0].store_id).toBe(STORE_A);
    expect(b.products[0].store_id).toBe(STORE_B);
  });
});

describe('productos-gateway — http.ts (códigos estables)', () => {
  it('ProductosError → status + code', async () => {
    const { NextResponse } = await import('next/server');
    const e = new ProductosError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda');
    const res = productosErrorResponse(e);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_UNAUTHORIZED');
    expect(typeof NextResponse).toBe('function');
  });

  it('ZodError → 400 ERR_VALIDATION con detalles', async () => {
    const parsed = listPosProductsSchema.safeParse({ storeId: 'x' });
    expect(parsed.success).toBe(false);
    const res = productosErrorResponse(parsed.success ? undefined : parsed.error);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('ERR_VALIDATION');
    expect(Array.isArray(body.details)).toBe(true);
  });

  it('error desconocido → 500 ERR_INTERNAL', async () => {
    const res = productosErrorResponse(new Error('inesperado'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_INTERNAL');
  });
});
