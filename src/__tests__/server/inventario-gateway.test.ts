/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — Tests de la puerta de datos Inventario.
 * ============================================================================
 * Unit tests del incremento 1 (consultas y lectura de existencias):
 *  - Contratos Zod (validación de entrada por operación).
 *  - Autorización: un storeId del navegador NUNCA es prueba — la puerta
 *    verifica la membresía de la sesión antes de ejecutar (fail-closed 403).
 *  - Ejecución: mismas columnas/filtros/órdenes/topes que los flujos
 *    históricos de la UI (contrato preservado).
 *  - Contadores por grupo: misma semántica §13/§24 (head/count por grupo,
 *    'todos' = suma, fallo individual → hasError sin ocultar).
 *  - Kardex por lotes: saldo inicial §10, orden canónico, techo §31 y Σ de
 *    conciliación (null si el techo impide una suma exacta).
 *  - http.ts: traducción de InventarioError/ZodError a respuestas ERR_*.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks hoisted ───────────────────────────────────────────────────────────
const h = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  adminFromMock: vi.fn(),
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

// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — la auditoría de visibilidad corre en el
// servidor con el cliente admin (patrón recepciones). Mock aparte para poder
// verificar las filas de auditoría sin tocar la BD.
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdminSafe: () => ({ from: h.adminFromMock }),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  inventarioCtx,
  listPaginatedProducts,
  listStockMovements,
  getProductKardex,
  getProductKardexLedger,
  countMovementsByGroup,
  searchProducts,
  getExportCostData,
  setProductVisibility,
  setProductsVisibilityBulk,
  getProductsCostSheets,
  getStoreCostTemplate,
  listValeSalidas,
  confirmValeSalida,
  voidValeSalida,
  listValeMovements,
  listValeProductionOrders,
  listValeProductionOrderItems,
  getValeStock,
} from '@/server/inventario/service';
import {
  InventarioError,
  listStockMovementsSchema,
  listPaginatedProductsSchema,
  setProductVisibilitySchema,
  setProductsVisibilityBulkSchema,
  getProductsFCDataSchema,
  listValeSalidasSchema,
  confirmValeSalidaSchema,
  voidValeSalidaSchema,
  getValeStockSchema,
} from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

// ── Fixtures ────────────────────────────────────────────────────────────────
const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const STORE_B = '99999999-9999-9999-9999-999999999999'; // tienda ajena
const PRODUCT_1 = 'aaaaaaaa-1111-2222-3333-444444444444';
const PRODUCT_2 = 'bbbbbbbb-1111-2222-3333-444444444444';

type Call = { method: string; args: unknown[] };
type Final = { data?: unknown; error?: unknown; count?: number | null };

/**
 * Query builder mock THENABLE en cada paso (como supabase-js): graba el path
 * de llamadas y resuelve con un final estático o calculado a partir de los
 * filtros acumulados (resolveFn recibe las llamadas de ESTA consulta).
 */
function makeChain(final: Final | ((calls: Call[]) => Final)) {
  const calls: Call[] = [];
  const resolveFinal = (): Final =>
    typeof final === 'function' ? final(calls) : final;
  const builder: any = new Proxy({} as any, {
    get(_t, method: string) {
      if (method === 'then') {
        return (onFulfilled: any, onRejected: any) =>
          Promise.resolve(resolveFinal()).then(onFulfilled, onRejected);
      }
      if (method === 'catch') {
        return (onRejected: any) => Promise.resolve(resolveFinal()).catch(onRejected);
      }
      return (...args: unknown[]) => {
        calls.push({ method, args });
        if (method === 'maybeSingle' || method === 'single') {
          // Comportamiento real de supabase-js: promesa terminal.
          return Promise.resolve(resolveFinal());
        }
        // .range() y el resto de la cadena devuelven el builder (encadenable
        // y awaitable) — igual que PostgrestBuilder real.
        return builder;
      };
    },
  });
  return { builder, calls };
}

/** Instala un mock por tabla; registra el último chain para inspección. */
const installed: Record<string, { builder: any; calls: Call[] }> = {};

function installFrom(table: string, final: Final | ((calls: Call[]) => Final)) {
  const c = makeChain(final);
  installed[table] = c;
  return c.builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.fromMock.mockReset();
  h.rpcMock.mockReset();
  h.adminFromMock.mockReset();
});

// ── Contratos ───────────────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · contratos Zod', () => {
  it('listPaginatedProductsSchema aplica defaults y topes (máx 500 por página)', () => {
    const p = listPaginatedProductsSchema.parse({ storeId: STORE_A });
    expect(p.limit).toBe(20);
    expect(p.offset).toBe(0);
    expect(() => listPaginatedProductsSchema.parse({ storeId: STORE_A, limit: 501 })).toThrow();
    expect(() => listPaginatedProductsSchema.parse({ storeId: 'no-uuid' })).toThrow();
  });

  it('listStockMovementsSchema valida fechas ISO y rango de paginación', () => {
    const p = listStockMovementsSchema.parse({
      storeId: STORE_A,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-02',
      movementTypes: ['sale', 'purchase'],
      from: 0,
      to: 49,
    });
    expect(p.movementTypes).toEqual(['sale', 'purchase']);
    expect(() => listStockMovementsSchema.parse({ dateFrom: '2026/12/01' })).toThrow();
    expect(() => listStockMovementsSchema.parse({ storeId: STORE_A, movementTypes: ['x'.repeat(50)] })).toThrow();
  });
});

// ── Autorización ────────────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · autorización por tienda', () => {
  it('rechaza con ERR_UNAUTHORIZED (403) una tienda SIN membresía activa', async () => {
    await expect(
      listPaginatedProducts(inventarioCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    // La RPC jamás se invoca (fail-closed antes de ejecutar).
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('getExportCostData es fail-closed con tienda ajena', async () => {
    await expect(
      getExportCostData(inventarioCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('listStockMovements sin storeId NO exige membresía (modo global RLS, mismo contrato histórico)', async () => {
    installFrom('stock_movements', { data: [], error: null, count: 0 });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    const res = await listStockMovements(inventarioCtx(h.session as any), { from: 0, to: 49 });
    expect(res).toEqual({ items: [], total: 0 });
    expect(h.fromMock).toHaveBeenCalledWith('stock_movements');
  });
});

// ── Productos paginados ─────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · listPaginatedProducts', () => {
  it('invoca la MISMA RPC canónica con los parámetros del contrato histórico', async () => {
    h.rpcMock.mockResolvedValueOnce({
      data: [
        { id: PRODUCT_1, name: 'Producto 1', total_count: 137 },
        { id: PRODUCT_2, name: 'Producto 2', total_count: 137 },
      ],
      error: null,
    });
    const res = await listPaginatedProducts(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      searchTerm: 'azúcar',
      category: 'Bebidas',
      limit: 500,
      offset: 0,
    });
    expect(h.rpcMock).toHaveBeenCalledWith('get_paginated_products', {
      p_limit: 500,
      p_offset: 0,
      p_store_id: STORE_A,
      p_search_term: 'azúcar',
      p_category: 'Bebidas',
    });
    expect(res.total).toBe(137);
    expect(res.products).toHaveLength(2);
  });

  it('lee `total` (producción) o `total_count` (versiones antiguas) — compatibilidad histórica', async () => {
    h.rpcMock.mockResolvedValueOnce({
      data: [{ id: PRODUCT_1, total: 42 }],
      error: null,
    });
    const res = await listPaginatedProducts(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res.total).toBe(42);
  });

  it('traduce errores de la RPC a ERR_QUERY', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(
      listPaginatedProducts(inventarioCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });
});

// ── Movimientos (trazabilidad) ──────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · listStockMovements', () => {
  it('aplica los filtros EN LA FUENTE (tienda, fechas con borde de día, tipos, producto)', async () => {
    installFrom('stock_movements', { data: [{ id: 'm1' }], error: null, count: 1 });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await listStockMovements(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-02',
      movementTypes: ['sale'],
      productId: PRODUCT_1,
      from: 0,
      to: 49,
    });
    expect(res.total).toBe(1);

    const callMap = installed['stock_movements'].calls;
    const methods = callMap.map((c2) => c2.method);
    expect(methods).toEqual(expect.arrayContaining(['eq', 'gte', 'lte', 'in', 'order', 'range']));
    const eqFields = callMap.filter((c2) => c2.method === 'eq').map((c2) => c2.args[0]);
    expect(eqFields).toEqual(expect.arrayContaining(['store_id', 'product_id']));
    const lte = callMap.find((c2) => c2.method === 'lte');
    // Borde histórico del día final completo.
    expect(lte?.args[1]).toBe('2026-12-02T23:59:59.999');
    const inCall = callMap.find((c2) => c2.method === 'in');
    expect(inCall?.args).toEqual(['movement_type', ['sale']]);
  });
});

// ── Kardex ──────────────────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · getProductKardex / getProductKardexLedger', () => {
  it('getProductKardex invoca la RPC paginada canónica y extrae total_count', async () => {
    h.rpcMock.mockResolvedValueOnce({
      data: [{ movement_id: 'm1', total_count: 77, balance_after: 5 }],
      error: null,
    });
    const res = await getProductKardex(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      limit: 25,
      offset: 25,
    });
    expect(h.rpcMock).toHaveBeenCalledWith('get_product_stock_ledger_paginated', {
      p_product_id: PRODUCT_1,
      p_store_id: STORE_A,
      p_limit: 25,
      p_offset: 25,
    });
    expect(res.total).toBe(77);
  });

  it('getProductKardexLedger: saldo inicial = Σ pre-período (§10) + movimientos del período + Σ total', async () => {
    // Cada consulta nueva crea un chain fresco; el final se decide por los
    // filtros acumulados de ESA consulta (lt = pre-período, gte = período,
    // ninguno = Σ total de conciliación).
    h.fromMock.mockImplementation((table: string) => {
      if (table !== 'stock_movements') return makeChain({ data: null, error: null }).builder;
      return makeChain((calls) => {
        const hasLt = calls.some((c) => c.method === 'lt');
        const hasGte = calls.some((c) => c.method === 'gte');
        if (hasLt) {
          return { data: [{ quantity_change: 5 }, { quantity_change: -2 }], error: null };
        }
        if (hasGte) {
          return {
            data: [
              { id: 'm2', created_at: '2026-12-01T10:00:00Z', movement_type: 'purchase', quantity_change: 4, balance_after: 7, reference_doc: null, created_by: null },
              { id: 'm3', created_at: '2026-12-01T11:00:00Z', movement_type: 'sale', quantity_change: -1, balance_after: 6, reference_doc: 'V-1', created_by: null },
            ],
            error: null,
          };
        }
        return {
          data: [{ quantity_change: 5 }, { quantity_change: -2 }, { quantity_change: 10 }],
          error: null,
        };
      }).builder;
    });

    const res = await getProductKardexLedger(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      dateFrom: '2026-12-01',
    });

    expect(res.saldoInicial).toBe(3); // §10: Σ pre-período
    expect(res.sumaTotal).toBe(13); // conciliación
    expect(res.isTruncated).toBe(false);
    expect(res.movimientos).toHaveLength(2);
    // FIX 42703: reference_type normalizado a null (la columna no existe).
    expect((res.movimientos[0] as Record<string, unknown>).reference_type).toBeNull();
    // Orden canónico ascendente preservado.
    expect((res.movimientos[0] as Record<string, unknown>).id).toBe('m2');
    expect((res.movimientos[1] as Record<string, unknown>).id).toBe('m3');
  });

  it('getProductKardexLedger SIN dateFrom no consulta el pre-período (saldo 0)', async () => {
    let queries = 0;
    h.fromMock.mockImplementation((table: string) => {
      if (table !== 'stock_movements') return makeChain({ data: null, error: null }).builder;
      queries++;
      return makeChain((calls) => {
        if (calls.some((c) => c.method === 'gte')) {
          return {
            data: [{ id: 'm1', created_at: '2026-12-01T10:00:00Z', movement_type: 'purchase', quantity_change: 4, balance_after: 4 }],
            error: null,
          };
        }
        return { data: [{ quantity_change: 4 }], error: null };
      }).builder;
    });

    const res = await getProductKardexLedger(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
    });
    // 2 consultas: período + Σ total (SIN la de pre-período).
    expect(queries).toBe(2);
    expect(res.saldoInicial).toBe(0);
    expect(res.sumaTotal).toBe(4);
  });
});

// ── Contadores por grupo ────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · countMovementsByGroup', () => {
  it('cuenta por grupo con los filtros fuente y sintetiza «todos» (§24)', async () => {
    h.fromMock.mockImplementation((table: string) => {
      if (table !== 'stock_movements') return makeChain({ data: null, error: null }).builder;
      return makeChain((calls) => {
        const inCall = calls.find((c) => c.method === 'in');
        const tipos = (inCall?.args[1] as string[]) || [];
        return { data: null, error: null, count: tipos.length * 10 };
      }).builder;
    });

    const res = await countMovementsByGroup(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      groups: [
        { id: 'ventas', types: ['sale'] },
        { id: 'entradas', types: ['purchase', 'initial'] },
      ],
    });

    expect(res.hasError).toBe(false);
    expect(res.porGrupo['ventas']).toBe(10);
    expect(res.porGrupo['entradas']).toBe(20);
    expect(res.porGrupo['todos']).toBe(30);
  });

  it('un fallo individual marca hasError SIN ocultar el problema (contrato del hook histórico)', async () => {
    h.fromMock.mockImplementation(() =>
      makeChain({ data: null, error: { message: 'db down' }, count: null }).builder,
    );

    const res = await countMovementsByGroup(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      groups: [{ id: 'ventas', types: ['sale'] }],
    });
    expect(res.hasError).toBe(true);
    expect(res.porGrupo['ventas']).toBe(0);
  });

  it('rechaza groups malformados (fail-closed de validación)', async () => {
    await expect(
      countMovementsByGroup(inventarioCtx(h.session as any), {
        storeId: STORE_A,
        groups: 'no-lista' as unknown as Array<{ id: string; types: string[] }>,
      }),
    ).rejects.toMatchObject({ code: 'ERR_VALIDATION' });
  });
});

// ── Búsqueda de productos ───────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · searchProducts', () => {
  it('busca con el predicado ilike histórico (sku/name/description) y límite 15', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'Azúcar' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await searchProducts(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      searchTerm: 'azucar',
    });
    expect(res.matches).toHaveLength(1);

    const orCall = installed['products'].calls.find((c) => c.method === 'or');
    expect(String(orCall?.args[0])).toContain('sku.ilike.%azucar%');
    expect(String(orCall?.args[0])).toContain('name.ilike.%azucar%');
    expect(String(orCall?.args[0])).toContain('description.ilike.%azucar%');
    const limitCall = installed['products'].calls.find((c) => c.method === 'limit');
    expect(limitCall?.args[0]).toBe(15);
  });
});

// ── Exportación (datos de costo) ────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · getExportCostData', () => {
  it('trae hojas activas (deleted_at IS NULL) y plantilla de la tienda', async () => {
    const sheets = makeChain({ data: [{ id: 'cs1', product_id: PRODUCT_1 }], error: null });
    const tpl = makeChain({ data: { template_id: 't1', is_active: true }, error: null });
    h.fromMock.mockImplementation((table: string) => {
      if (table === 'product_cost_sheets') return sheets.builder;
      if (table === 'store_cost_templates') return tpl.builder;
      return makeChain({ data: null, error: null }).builder;
    });

    const res = await getExportCostData(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res.costSheets).toHaveLength(1);
    expect((res.costTemplate as Record<string, unknown>)?.template_id).toBe('t1');

    expect(sheets.calls.map((c) => c.method)).toEqual(
      expect.arrayContaining(['select', 'eq', 'is']),
    );
    const isCall = sheets.calls.find((c) => c.method === 'is');
    expect(isCall?.args).toEqual(['deleted_at', null]);
  });

  it('un error de hojas de costo se traduce a ERR_QUERY (fail-closed)', async () => {
    h.fromMock.mockImplementation((table: string) => {
      if (table === 'product_cost_sheets') {
        return makeChain({ data: null, error: { message: 'sheets down' } }).builder;
      }
      return makeChain({ data: null, error: null }).builder;
    });
    await expect(
      getExportCostData(inventarioCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });
});

// ── http.ts ─────────────────────────────────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · inventarioErrorResponse', () => {
  it('traduce InventarioError a { error, code } con su status', async () => {
    const res = inventarioErrorResponse(
      new InventarioError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda'),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_UNAUTHORIZED');
    expect(body.error).toBe('No tienes acceso a esta tienda');
  });

  it('errores desconocidos → ERR_INTERNAL 500 (nunca texto crudo del motor)', async () => {
    const res = inventarioErrorResponse(new Error('secret sql detail'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_INTERNAL');
    expect(body.error).toBe('Error interno del servidor');
  });
});

// ── Invariante estructural de la misión ─────────────────────────────────────

describe('ADNEGOCIO-ARCH-INVENTORY-PILOT-001 · invariante de desacoplamiento', () => {
  it('la puerta NO importa el cliente del navegador (supabaseClient) — solo sesión + RLS', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/server/inventario/service.ts', 'utf8');
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).toContain('getSupabaseForSession');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — visibilidad de InventoryView
// ═══════════════════════════════════════════════════════════════════════════

// ── Contratos PILOT-002 ─────────────────────────────────────────────────────

describe('PILOT-002 · contratos Zod de visibilidad', () => {
  it('setProductVisibilitySchema acepta un flag booleano y uuids estrictos', () => {
    const p = setProductVisibilitySchema.parse({
      productId: PRODUCT_1,
      storeId: STORE_A,
      flags: { visible_en_tienda: true },
    });
    expect(p.flags.visible_en_tienda).toBe(true);
  });

  it('setProductVisibilitySchema rechaza flags vacíos, no-booleanos, extra y uuids inválidos', () => {
    expect(() =>
      setProductVisibilitySchema.parse({ productId: PRODUCT_1, storeId: STORE_A, flags: {} }),
    ).toThrow();
    // Nota: Zod parse acepta unknown — el rechazo del flag no-booleano es
    // RUNTIME (safeParse/parse → issues), no de tipos.
    expect(() =>
      setProductVisibilitySchema.parse({ productId: PRODUCT_1, storeId: STORE_A, flags: { visible_en_tienda: 'yes' } }),
    ).toThrow();
    expect(() =>
      setProductVisibilitySchema.parse({ productId: PRODUCT_1, storeId: STORE_A, flags: { otro_flag: true } }),
    ).toThrow();
    expect(() =>
      setProductVisibilitySchema.parse({ productId: 'no-uuid', storeId: STORE_A, flags: { on_promotion: false } }),
    ).toThrow();
  });

  it('setProductsVisibilityBulkSchema aplica tope 500 y mínimo 1', () => {
    const many = Array.from({ length: 501 }, (_, i) => `aaaaaaaa-0000-0000-0000-${String(i).padStart(12, '0')}`);
    expect(() =>
      setProductsVisibilityBulkSchema.parse({ storeId: STORE_A, productIds: many, flags: { price_visible: true } }),
    ).toThrow();
    expect(() =>
      setProductsVisibilityBulkSchema.parse({ storeId: STORE_A, productIds: [], flags: { price_visible: true } }),
    ).toThrow();
    const ok = setProductsVisibilityBulkSchema.parse({
      storeId: STORE_A,
      productIds: [PRODUCT_1, PRODUCT_2],
      flags: { stock_visible: false },
    });
    expect(ok.productIds).toHaveLength(2);
  });

  it('getProductsFCDataSchema aplica tope 200 y mínimo 1', () => {
    const many = Array.from({ length: 201 }, (_, i) => `aaaaaaaa-0000-0000-0000-${String(i).padStart(12, '0')}`);
    expect(() => getProductsFCDataSchema.parse({ storeId: STORE_A, productIds: many })).toThrow();
    expect(() => getProductsFCDataSchema.parse({ storeId: STORE_A, productIds: [] })).toThrow();
    expect(() => getProductsFCDataSchema.parse({ storeId: STORE_A, productIds: [PRODUCT_1] })).toBeTruthy();
  });
});

// ── Autorización PILOT-002 (fail-closed antes de ejecutar) ─────────────────

describe('PILOT-002 · autorización por tienda (visibilidad)', () => {
  it('setProductVisibility rechaza con 403 una tienda SIN membresía y no ejecuta update', async () => {
    await expect(
      setProductVisibility(inventarioCtx(h.session as any), {
        productId: PRODUCT_1,
        storeId: STORE_B,
        flags: { visible_en_tienda: true },
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('setProductsVisibilityBulk es fail-closed con tienda ajena', async () => {
    await expect(
      setProductsVisibilityBulk(inventarioCtx(h.session as any), {
        storeId: STORE_B,
        productIds: [PRODUCT_1],
        flags: { visible_en_tienda: false },
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('getProductsCostSheets y getStoreCostTemplate son fail-closed con tienda ajena', async () => {
    await expect(
      getProductsCostSheets(inventarioCtx(h.session as any), { storeId: STORE_B, productIds: [PRODUCT_1] }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    await expect(
      getStoreCostTemplate(inventarioCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });
});

// ── setProductVisibility (toggle single) ────────────────────────────────────

describe('PILOT-002 · setProductVisibility (single)', () => {
  it('actualiza con filtro DOBLE id+store_id en el origen y devuelve updatedCount', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'Azúcar' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await setProductVisibility(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      flags: { price_visible: true },
    });
    expect(res).toEqual({ updatedCount: 1 });

    const calls = installed['products'].calls;
    expect(calls[0]).toMatchObject({ method: 'update', args: [{ price_visible: true }] });
    const eqFields = calls.filter((c) => c.method === 'eq').map((c) => c.args[0]);
    expect(eqFields).toEqual(expect.arrayContaining(['id', 'store_id']));
    expect(calls.some((c) => c.method === 'select')).toBe(true);
  });

  it('0 filas afectadas (id ajeno/inexistente) → 404 ERR_NOT_FOUND (fin del éxito silencioso histórico)', async () => {
    installFrom('products', { data: [], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await expect(
      setProductVisibility(inventarioCtx(h.session as any), {
        productId: PRODUCT_2,
        storeId: STORE_A,
        flags: { visible_en_tienda: true },
      }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });

  it('audita server-side cuando cambia visible_en_tienda (mismas acciones históricas, actor = sesión)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'Azúcar' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    installFrom('audit_logs', { data: null, error: null });
    h.adminFromMock.mockImplementation((t: string) => installed[t].builder);

    await setProductVisibility(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      flags: { visible_en_tienda: false },
    });

    expect(h.adminFromMock).toHaveBeenCalledWith('audit_logs');
    const insertCall = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    expect(insertCall).toBeDefined();
    expect(insertCall?.args[0]).toEqual([
      {
        user_id: '22222222-2222-2222-2222-222222222222',
        store_id: STORE_A,
        action: 'product_visibility_off',
        table_name: 'products',
        record_id: PRODUCT_1,
        metadata: { product_name: 'Azúcar', visible: false },
      },
    ]);
  });

  it('NO audita los otros 3 flags (paridad histórica: price/stock/promotion no auditaban)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'Azúcar' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await setProductVisibility(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      flags: { on_promotion: true },
    });

    expect(h.adminFromMock).not.toHaveBeenCalled();
  });

  it('error del update → ERR_QUERY sin tocar auditoría', async () => {
    installFrom('products', { data: null, error: { message: 'rls boom' } });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await expect(
      setProductVisibility(inventarioCtx(h.session as any), {
        productId: PRODUCT_1,
        storeId: STORE_A,
        flags: { visible_en_tienda: true },
      }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
    expect(h.adminFromMock).not.toHaveBeenCalled();
  });

  it('fallo de la auditoría NO revierte la operación (best-effort, patrón recepciones)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'Azúcar' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    // Admin insert falla → la operación de negocio ya había triunfado.
    installFrom('audit_logs', { data: null, error: { message: 'audit down' } });
    h.adminFromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await setProductVisibility(inventarioCtx(h.session as any), {
      productId: PRODUCT_1,
      storeId: STORE_A,
      flags: { visible_en_tienda: true },
    });
    expect(res).toEqual({ updatedCount: 1 });
  });
});

// ── setProductsVisibilityBulk (toggles masivos) ─────────────────────────────

describe('PILOT-002 · setProductsVisibilityBulk', () => {
  it('actualiza .in(ids) con filtro de tienda y devuelve el conteo exacto', async () => {
    installFrom('products', {
      data: [
        { id: PRODUCT_1, name: 'A' },
        { id: PRODUCT_2, name: 'B' },
      ],
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await setProductsVisibilityBulk(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productIds: [PRODUCT_1, PRODUCT_2],
      flags: { visible_en_tienda: true },
    });
    expect(res).toEqual({ updatedCount: 2 });

    const calls = installed['products'].calls;
    expect(calls[0]).toMatchObject({ method: 'update', args: [{ visible_en_tienda: true }] });
    const inCall = calls.find((c) => c.method === 'in');
    expect(inCall?.args[0]).toBe('id');
    expect(inCall?.args[1]).toEqual([PRODUCT_1, PRODUCT_2]);
    const eqStore = calls.find((c) => c.method === 'eq');
    expect(eqStore?.args).toEqual(['store_id', STORE_A]);
  });

  it('deduplica ids repetidos (un id no duplica filas de auditoría ni updates)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'A' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await setProductsVisibilityBulk(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productIds: [PRODUCT_1, PRODUCT_1, PRODUCT_1],
      flags: { price_visible: false },
    });
    const inCall = installed['products'].calls.find((c) => c.method === 'in');
    expect(inCall?.args[1]).toEqual([PRODUCT_1]);
  });

  it('audita una fila POR PRODUCTO cuando cambia visible_en_tienda (bulk)', async () => {
    installFrom('products', {
      data: [
        { id: PRODUCT_1, name: 'A' },
        { id: PRODUCT_2, name: 'B' },
      ],
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    installFrom('audit_logs', { data: null, error: null });
    h.adminFromMock.mockImplementation((t: string) => installed[t].builder);

    await setProductsVisibilityBulk(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productIds: [PRODUCT_1, PRODUCT_2],
      flags: { visible_en_tienda: false },
    });

    const insertCall = installed['audit_logs'].calls.find((c) => c.method === 'insert');
    const rows = insertCall?.args[0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.record_id).sort()).toEqual([PRODUCT_1, PRODUCT_2].sort());
    expect(rows.every((r) => r.action === 'product_visibility_off')).toBe(true);
  });

  it('NO audita bulk de price/stock/promotion (paridad histórica)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1, name: 'A' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await setProductsVisibilityBulk(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productIds: [PRODUCT_1],
      flags: { stock_visible: true },
    });
    expect(h.adminFromMock).not.toHaveBeenCalled();
  });
});

// ── Datos FC (lecturas de useProductFCStatus) ───────────────────────────────

describe('PILOT-002 · getProductsCostSheets / getStoreCostTemplate', () => {
  it('getProductsCostSheets replica la query histórica (store + in + deleted_at IS NULL)', async () => {
    installFrom('product_cost_sheets', { data: [{ id: 'cs1', product_id: PRODUCT_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await getProductsCostSheets(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productIds: [PRODUCT_1, PRODUCT_2],
    });
    expect(res.costSheets).toHaveLength(1);

    const calls = installed['product_cost_sheets'].calls;
    const eqFields = calls.filter((c) => c.method === 'eq').map((c) => c.args[0]);
    expect(eqFields).toEqual(expect.arrayContaining(['store_id']));
    const inCall = calls.find((c) => c.method === 'in');
    expect(inCall?.args).toEqual(['product_id', [PRODUCT_1, PRODUCT_2]]);
    const isCall = calls.find((c) => c.method === 'is');
    expect(isCall?.args).toEqual(['deleted_at', null]);
  });

  it('getStoreCostTemplate usa maybeSingle y devuelve null cuando no hay plantilla', async () => {
    installFrom('store_cost_templates', { data: null, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await getStoreCostTemplate(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res).toEqual({ costTemplate: null });
    expect(installed['store_cost_templates'].calls.some((c) => c.method === 'maybeSingle')).toBe(true);
  });
});

// ── Invariante estructural PILOT-002 (sin clientes privilegiados en la UI) ──

describe('PILOT-002 · invariantes de desacoplamiento de la interfaz', () => {
  it('InventoryView YA NO importa supabaseClient NI supabase-admin (ni estático ni dinámico)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      'src/components/views/terminal/views/inventory/InventoryView.tsx',
      'utf8',
    );
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).not.toMatch(/supabase-admin/);
    expect(src).not.toMatch(/getSupabaseAdminSafe/);
    expect(src).not.toMatch(/\.from\(['"]products['"]/);
    expect(src).not.toMatch(/\.from\(['"]audit_logs['"]/);
    // La tubería nueva: apiFetch hacia la puerta del dominio.
    expect(src).toContain("apiFetch('/api/inventory/stock/products/visibility'");
    expect(src).toContain("apiFetch('/api/inventory/stock/products/visibility/bulk'");
  });

  it('useProductFCStatus YA NO importa supabaseClient — consume la puerta por apiFetch', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/hooks/ui/useProductFCStatus.ts', 'utf8');
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).not.toMatch(/\.from\(['"]product_cost_sheets['"]/);
    expect(src).not.toMatch(/\.from\(['"]store_cost_templates['"]/);
    expect(src).toContain('/api/inventory/stock/products/fc-data');
    expect(src).toContain('/api/inventory/stock/cost-template');
    // queryKeys históricos preservados (los invalida CatalogView/useStoreEdit).
    expect(src).toContain("['product-cost-sheets-batch'");
    expect(src).toContain("['store-cost-template'");
  });

  it('la auditoría de visibilidad vive SOLO en el servidor (nunca en la población protegida)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/server/inventario/service.ts', 'utf8');
    expect(src).toContain('getSupabaseAdminSafe');
    expect(src).toContain('auditVisibilitySafe');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — ajustes de inventario:
// escrituras server-side atómicas + lecturas de la vista de ajustes.
// ═══════════════════════════════════════════════════════════════════════════

import {
  listAdjustments,
  searchAdjustmentProducts,
  createAdjustmentDraft,
  confirmAdjustment,
  voidAdjustment,
  quickAdjustStock,
} from '@/server/inventario/service';
import {
  createAdjustmentDraftSchema,
  quickAdjustStockSchema,
  confirmAdjustmentSchema,
  searchAdjustmentProductsSchema,
} from '@/server/inventario/contracts';

const ADJUSTMENT_1 = 'cccccccc-1111-2222-3333-444444444444';

// ── Contratos PILOT-003 ─────────────────────────────────────────────────────

describe('PILOT-003 · contratos Zod de ajustes', () => {
  const validItem = { product_id: PRODUCT_1, expected_quantity: 10, counted_quantity: 12 };

  it('createAdjustmentDraftSchema acepta un borrador válido con sus líneas', () => {
    const p = createAdjustmentDraftSchema.parse({
      storeId: STORE_A,
      reason: 'STOCKTAKE_SHRINKAGE',
      notes: 'Conteo físico — merma detectada',
      items: [validItem, { product_id: PRODUCT_2, expected_quantity: 5, counted_quantity: 5 }],
    });
    expect(p.items).toHaveLength(2);
    expect(p.reason).toBe('STOCKTAKE_SHRINKAGE');
  });

  it('createAdjustmentDraftSchema rechaza motivos fuera del enum de la BD', () => {
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: STORE_A, reason: 'MOTIVO_INVENTADO', notes: 'x', items: [validItem] }),
    ).toThrow();
  });

  it('createAdjustmentDraftSchema rechaza cantidades fraccionarias y negativas (columnas INT)', () => {
    expect(() =>
      createAdjustmentDraftSchema.parse({
        storeId: STORE_A, reason: 'OTHER', notes: 'x',
        items: [{ product_id: PRODUCT_1, expected_quantity: 2.5, counted_quantity: 3 }],
      }),
    ).toThrow();
    expect(() =>
      createAdjustmentDraftSchema.parse({
        storeId: STORE_A, reason: 'OTHER', notes: 'x',
        items: [{ product_id: PRODUCT_1, expected_quantity: 10, counted_quantity: -1 }],
      }),
    ).toThrow();
  });

  it('createAdjustmentDraftSchema rechaza productos duplicados, listas vacías y topes', () => {
    const dup = [validItem, { ...validItem }];
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: STORE_A, reason: 'OTHER', notes: 'x', items: dup }),
    ).toThrow();
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: STORE_A, reason: 'OTHER', notes: 'x', items: [] }),
    ).toThrow();
    const many = Array.from({ length: 201 }, (_, i) => ({
      product_id: `aaaaaaaa-0000-0000-0000-${String(i).padStart(12, '0')}`,
      expected_quantity: 1, counted_quantity: 1,
    }));
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: STORE_A, reason: 'OTHER', notes: 'x', items: many }),
    ).toThrow();
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: STORE_A, reason: 'OTHER', notes: '', items: [validItem] }),
    ).toThrow();
    expect(() =>
      createAdjustmentDraftSchema.parse({ storeId: 'no-uuid', reason: 'OTHER', notes: 'x', items: [validItem] }),
    ).toThrow();
  });

  it('quickAdjustStockSchema espeja el contrato de la cola offline (p_user_id no forma parte)', () => {
    const p = quickAdjustStockSchema.parse({
      storeId: STORE_A,
      productId: PRODUCT_1,
      quantityDelta: -3,
      unitCostAdjustment: null,
      reason: 'Merma por daño',
    });
    expect(p.quantityDelta).toBe(-3);
    expect(p.unitCostAdjustment).toBeNull();
    expect(p).not.toHaveProperty('userId');
    const withDate = quickAdjustStockSchema.parse({
      storeId: STORE_A, productId: PRODUCT_1, quantityDelta: 0,
      unitCostAdjustment: 12.5, reason: 'Re-valuación',
      operationDate: new Date().toISOString(),
    });
    expect(withDate.operationDate).toBeTruthy();
    expect(() =>
      quickAdjustStockSchema.parse({ storeId: STORE_A, productId: PRODUCT_1, quantityDelta: 1, reason: '' }),
    ).toThrow();
    expect(() =>
      quickAdjustStockSchema.parse({ storeId: STORE_A, productId: 'no-uuid', quantityDelta: 1, reason: 'x' }),
    ).toThrow();
  });

  it('confirmAdjustmentSchema exige uuids estrictos', () => {
    expect(() => confirmAdjustmentSchema.parse({ adjustmentId: 'no-uuid', storeId: STORE_A })).toThrow();
    expect(() => confirmAdjustmentSchema.parse({ adjustmentId: ADJUSTMENT_1, storeId: 'nope' })).toThrow();
    const ok = confirmAdjustmentSchema.parse({ adjustmentId: ADJUSTMENT_1, storeId: STORE_A });
    expect(ok.adjustmentId).toBe(ADJUSTMENT_1);
  });

  it('searchAdjustmentProductsSchema aplica límite 5 por defecto (máx 10)', () => {
    const p = searchAdjustmentProductsSchema.parse({ storeId: STORE_A, searchTerm: 'azúcar' });
    expect(p.limit).toBe(5);
    expect(() => searchAdjustmentProductsSchema.parse({ storeId: STORE_A, searchTerm: '' })).toThrow();
    expect(() => searchAdjustmentProductsSchema.parse({ storeId: STORE_A, searchTerm: 'x', limit: 11 })).toThrow();
  });
});

// ── Autorización PILOT-003 (fail-closed antes de ejecutar) ──────────────────

describe('PILOT-003 · autorización por tienda (ajustes)', () => {
  it('listAdjustments rechaza 403 una tienda SIN membresía y no consulta', async () => {
    await expect(
      listAdjustments(inventarioCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('createAdjustmentDraft es fail-closed con tienda ajena (ninguna escritura)', async () => {
    await expect(
      createAdjustmentDraft(inventarioCtx(h.session as any), {
        storeId: STORE_B,
        reason: 'OTHER',
        notes: 'x',
        items: [{ product_id: PRODUCT_1, expected_quantity: 1, counted_quantity: 1 }],
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('confirmAdjustment rechaza 403 sin membresía y jamás invoca la RPC', async () => {
    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('voidAdjustment rechaza 403 sin membresía', async () => {
    await expect(
      voidAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('quickAdjustStock rechaza 403 sin membresía y no ejecuta la RPC de stock', async () => {
    await expect(
      quickAdjustStock(inventarioCtx(h.session as any), {
        storeId: STORE_B, productId: PRODUCT_1, quantityDelta: 5, reason: 'x',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });
});

// ── Ejecución PILOT-003 ─────────────────────────────────────────────────────

describe('PILOT-003 · listAdjustments (lectura)', () => {
  it('mismos embeds/orden/límite que el queryFn histórico (hint !fk_created_by preservado)', async () => {
    installFrom('inventory_adjustments', { data: [{ id: ADJUSTMENT_1, status: 'pending' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await listAdjustments(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res.adjustments).toHaveLength(1);
    const calls = installed['inventory_adjustments'].calls;
    const selectCall = calls.find((c) => c.method === 'select');
    const sel = String(selectCall?.args[0] ?? '');
    expect(sel).toContain('items:inventory_adjustment_items(*, products(name, sku))');
    expect(sel).toContain('creator:profiles!fk_created_by(full_name)');
    expect(sel).toContain('source_physical_inventory:physical_inventories(pi_number, cutoff_date, blind_mode)');
    expect(calls.find((c) => c.method === 'eq')).toMatchObject({ args: ['store_id', STORE_A] });
    expect(calls.find((c) => c.method === 'order')).toMatchObject({ args: ['created_at', { ascending: false }] });
    expect(calls.find((c) => c.method === 'limit')).toMatchObject({ args: [100] });
  });

  it('error de consulta → ERR_QUERY (fail-closed)', async () => {
    installFrom('inventory_adjustments', { data: null, error: { message: 'boom' } });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      listAdjustments(inventarioCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });
});

describe('PILOT-003 · searchAdjustmentProducts (búsqueda del modal)', () => {
  it('filtra por tienda, sanea el término para el or() y respeta el límite 5', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await searchAdjustmentProducts(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      searchTerm: 'aceite, girasol (5L) 20%',
    });
    expect(res.products).toHaveLength(1);
    const calls = installed['products'].calls;
    expect(calls.find((c) => c.method === 'eq')).toMatchObject({ args: ['store_id', STORE_A] });
    const orCall = calls.find((c) => c.method === 'or');
    // El término saneado nunca conserva los caracteres que PostgREST
    // interpreta; la coma estructural entre condiciones es la única.
    const filter = String(orCall?.args[0] ?? '');
    expect(filter).toBe(
      'name.ilike.%aceite  girasol  5L  20%,sku.ilike.%aceite  girasol  5L  20%',
    );
    expect(calls.find((c) => c.method === 'limit')).toMatchObject({ args: [5] });
    // Columnas del contrato histórico del modal.
    expect(String(calls.find((c) => c.method === 'select')?.args[0] ?? '')).toBe(
      'id, name, sku, stock_current, cost_average',
    );
  });

  it('término que queda vacío tras el saneo NO consulta (fail-closed)', async () => {
    const res = await searchAdjustmentProducts(inventarioCtx(h.session as any), {
      storeId: STORE_A, searchTerm: '%%%',
    });
    expect(res.products).toEqual([]);
    expect(h.fromMock).not.toHaveBeenCalled();
  });
});

describe('PILOT-003 · createAdjustmentDraft (W1 — unidad transaccional vía RPC)', () => {
  it('verifica pertenencia de productos y delega la unidad transaccional en la RPC (SECURITY INVOKER)', async () => {
    // 1ª consulta: productos de la tienda (pertenencia).
    installFrom('products', { data: [{ id: PRODUCT_1 }, { id: PRODUCT_2 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    h.rpcMock.mockResolvedValueOnce({
      data: { id: ADJUSTMENT_1, status: 'pending', items_count: 2 },
      error: null,
    });

    const items = [
      { product_id: PRODUCT_1, expected_quantity: 10, counted_quantity: 12 },
      { product_id: PRODUCT_2, expected_quantity: 5, counted_quantity: 3 },
    ];
    const res = await createAdjustmentDraft(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      reason: 'STOCKTAKE_SURPLUS',
      notes: 'Conteo físico — sobrante',
      items,
    });

    expect(res).toEqual({ id: ADJUSTMENT_1, status: 'pending', itemsCount: 2, atomic: true });

    // La pertenencia se consultó acotada por tienda.
    const prodCalls = installed['products'].calls;
    expect(prodCalls.find((c) => c.method === 'eq')).toMatchObject({ args: ['store_id', STORE_A] });
    expect(prodCalls.find((c) => c.method === 'in')).toMatchObject({ args: ['id', [PRODUCT_1, PRODUCT_2]] });

    // La unidad transaccional es la RPC (cabecera + líneas en una transacción).
    expect(h.rpcMock).toHaveBeenCalledWith('create_inventory_adjustment_draft', {
      p_store_id: STORE_A,
      p_reason: 'STOCKTAKE_SURPLUS',
      p_notes: 'Conteo físico — sobrante',
      p_items: items,
    });
  });

  it('producto ajeno a la tienda → 404 ERR_NOT_FOUND y CERO escrituras', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1 }], error: null }); // PRODUCT_2 falta
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await expect(
      createAdjustmentDraft(inventarioCtx(h.session as any), {
        storeId: STORE_A,
        reason: 'OTHER',
        notes: 'x',
        items: [
          { product_id: PRODUCT_1, expected_quantity: 1, counted_quantity: 1 },
          { product_id: PRODUCT_2, expected_quantity: 1, counted_quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
    // La RPC transaccional jamás se invocó (fail-closed antes de escribir).
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('fallo de la RPC transaccional → ERR_QUERY sin respuesta parcial', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'RLS: insert denied' } });

    await expect(
      createAdjustmentDraft(inventarioCtx(h.session as any), {
        storeId: STORE_A,
        reason: 'OTHER',
        notes: 'x',
        items: [{ product_id: PRODUCT_1, expected_quantity: 1, counted_quantity: 1 }],
      }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });

  it('VENTANA DE DESPLIEGUE: RPC ausente (PGRST202) → degradación compensatoria con limpieza de la cabecera', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    // 1ª llamada rpc: PGRST202 (la función aún no existe en este entorno).
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: "Could not find the function public.create_inventory_adjustment_draft(p_store_id, p_reason, p_notes, p_items) in the schema cache" },
    });
    // Fallback: INSERT de cabecera → OK; INSERT de líneas → FALLO → DELETE de la cabecera.
    installFrom('inventory_adjustments', { data: { id: ADJUSTMENT_1, status: 'pending' }, error: null });
    installFrom('inventory_adjustment_items', { data: null, error: { code: '23503', message: 'FK violation' } });

    await expect(
      createAdjustmentDraft(inventarioCtx(h.session as any), {
        storeId: STORE_A,
        reason: 'OTHER',
        notes: 'x',
        items: [{ product_id: PRODUCT_1, expected_quantity: 1, counted_quantity: 1 }],
      }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });

    // Limpieza compensatoria: la cabecera parcial se eliminó.
    const adjCalls = installed['inventory_adjustments'].calls;
    expect(adjCalls.some((c) => c.method === 'delete')).toBe(true);
  });

  it('VENTANA DE DESPLIEGUE: RPC ausente + fallback exitoso → resultado no atómico señalado (atomic:false)', async () => {
    installFrom('products', { data: [{ id: PRODUCT_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: "Could not find the function public.create_inventory_adjustment_draft in the schema cache" },
    });
    installFrom('inventory_adjustments', { data: { id: ADJUSTMENT_1, status: 'pending' }, error: null });
    installFrom('inventory_adjustment_items', { data: [{ id: 'i-1' }], error: null });

    const res = await createAdjustmentDraft(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      reason: 'OTHER',
      notes: 'x',
      items: [{ product_id: PRODUCT_1, expected_quantity: 1, counted_quantity: 1 }],
    });
    expect(res).toEqual({ id: ADJUSTMENT_1, status: 'pending', itemsCount: 1, atomic: false });
  });
});

describe('PILOT-003 · confirmAdjustment (W2/W5 — misma RPC transaccional)', () => {
  function installPendingState() {
    installFrom('inventory_adjustments', {
      data: { id: ADJUSTMENT_1, store_id: STORE_A, status: 'pending' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
  }

  it('invoca la RPC canónica SOLO con p_adjustment_id (el actor lo fija auth.uid())', async () => {
    installPendingState();
    h.rpcMock.mockResolvedValueOnce({ data: { status: 'success', id: ADJUSTMENT_1, items_applied: 2 }, error: null });

    const res = await confirmAdjustment(inventarioCtx(h.session as any), {
      adjustmentId: ADJUSTMENT_1, storeId: STORE_A,
    });
    expect(res).toEqual({ status: 'success', id: ADJUSTMENT_1, itemsApplied: 2 });
    expect(h.rpcMock).toHaveBeenCalledWith('confirm_inventory_adjustment', { p_adjustment_id: ADJUSTMENT_1 });
  });

  it('documento no-pendiente → 409 ERR_NOT_PENDING SIN invocar la RPC (transiciones DOC-005)', async () => {
    installFrom('inventory_adjustments', {
      data: { id: ADJUSTMENT_1, store_id: STORE_A, status: 'confirmed' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_PENDING' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('documento invisible (ajeno/inexistente bajo RLS) → 404 ERR_NOT_FOUND', async () => {
    installFrom('inventory_adjustments', { data: null, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('storeId del navegador que no coincide con la tienda del documento → 403', async () => {
    installFrom('inventory_adjustments', {
      data: { id: ADJUSTMENT_1, store_id: STORE_B, status: 'pending' }, // doc de otra tienda visible por admin
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('el guard INV-005 de la RPC llega a la UI con su código estable (403)', async () => {
    installPendingState();
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED: la confirmación de ajustes de inventario exige rol de gestión en la tienda' },
    });
    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED' });
  });

  it('ERR_NOT_PENDING post-lock (carrera entre lectura y escritura) → 409 con el código estable', async () => {
    installPendingState();
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_NOT_PENDING: solo se pueden confirmar ajustes pendientes' } });
    await expect(
      confirmAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_PENDING' });
  });
});

describe('PILOT-003 · voidAdjustment (W3)', () => {
  it('invoca la RPC canónica SOLO con p_adjustment_id y mapea newStatus', async () => {
    installFrom('inventory_adjustments', {
      data: { id: ADJUSTMENT_1, store_id: STORE_A, status: 'pending' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    h.rpcMock.mockResolvedValueOnce({ data: { status: 'success', id: ADJUSTMENT_1, new_status: 'voided' }, error: null });

    const res = await voidAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A });
    expect(res).toEqual({ status: 'success', id: ADJUSTMENT_1, newStatus: 'voided' });
    expect(h.rpcMock).toHaveBeenCalledWith('void_inventory_adjustment', { p_adjustment_id: ADJUSTMENT_1 });
  });

  it('ERR_UNAUTHORIZED de la RPC (tienda del documento) → 403 estable', async () => {
    installFrom('inventory_adjustments', {
      data: { id: ADJUSTMENT_1, store_id: STORE_A, status: 'pending' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_UNAUTHORIZED' } });
    await expect(
      voidAdjustment(inventarioCtx(h.session as any), { adjustmentId: ADJUSTMENT_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

describe('PILOT-003 · quickAdjustStock (W4 — misma RPC que la cola offline)', () => {
  it('invoca perform_inventory_adjustment con los p_* del contrato y p_user_id de la SESIÓN', async () => {
    h.rpcMock.mockResolvedValueOnce({
      data: { success: true, new_stock: 12, new_cost_average: 25.5 },
      error: null,
    });

    const res = await quickAdjustStock(inventarioCtx(h.session as any), {
      storeId: STORE_A,
      productId: PRODUCT_1,
      quantityDelta: -3,
      unitCostAdjustment: null,
      reason: 'Merma por daño',
    });
    expect(res).toEqual({ success: true, new_stock: 12, new_cost_average: 25.5 });
    expect(h.rpcMock).toHaveBeenCalledWith('perform_inventory_adjustment', {
      p_product_id: PRODUCT_1,
      p_store_id: STORE_A,
      p_user_id: h.session.user.id, // actor de la sesión del servidor (firma requerida)
      p_quantity_delta: -3,
      p_unit_cost_adjustment: null,
      p_reason: 'Merma por daño',
      p_operation_date: null,
    });
  });

  it('reenvía la fecha de operación (forward-only locking) íntegra', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: { success: true, new_stock: 5, new_cost_average: 10 }, error: null });
    const when = '2026-12-01T15:00:00.000Z';
    await quickAdjustStock(inventarioCtx(h.session as any), {
      storeId: STORE_A, productId: PRODUCT_1, quantityDelta: 2,
      unitCostAdjustment: 9.75, reason: 'Corrección', operationDate: when,
    });
    expect(h.rpcMock).toHaveBeenCalledWith('perform_inventory_adjustment', expect.objectContaining({
      p_operation_date: when,
      p_unit_cost_adjustment: 9.75,
    }));
  });

  it('ERR_BACKDATED_DOCUMENT mantiene su código para el mapeo de la UI', async () => {
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'ERR_BACKDATED_DOCUMENT: no se puede retroceder en el tiempo operativo' },
    });
    await expect(
      quickAdjustStock(inventarioCtx(h.session as any), {
        storeId: STORE_A, productId: PRODUCT_1, quantityDelta: 1, reason: 'x',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'ERR_BACKDATED_DOCUMENT' });
  });

  it('RPC sin resultado → ERR_QUERY (nunca un éxito falso)', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: null, error: null });
    await expect(
      quickAdjustStock(inventarioCtx(h.session as any), {
        storeId: STORE_A, productId: PRODUCT_1, quantityDelta: 1, reason: 'x',
      }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });
});

// ── Invariantes de desacoplamiento PILOT-003 ────────────────────────────────

describe('PILOT-003 · invariante de desacoplamiento de la interfaz de ajustes', () => {
  it('InventoryAdjustmentsView YA NO construye consultas Supabase — consume la puerta', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      'src/components/views/terminal/views/inventory/InventoryAdjustmentsView.tsx',
      'utf8',
    );
    expect(src).not.toMatch(/from ['"]@\/lib\/supabaseClient['"]/);
    expect(src).not.toMatch(/supabase\.from\(/);
    expect(src).not.toMatch(/supabase\.rpc\(/);
    // La tubería nueva: apiFetch hacia la puerta del dominio.
    expect(src).toContain('/api/inventory/stock/adjustments');
    expect(src).toContain('/api/inventory/stock/adjustments/confirm');
    expect(src).toContain('/api/inventory/stock/adjustments/void');
    expect(src).toContain('/api/inventory/stock/adjustments/products/search');
    // queryKey histórico preservado.
    expect(src).toContain("['inventory-adjustments', storeId]");
  });

  it('useAdjustStock YA NO llama RPCs desde el navegador — puerta + cola offline intacta', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/hooks/api/useInventory.ts', 'utf8');
    // La mutación de ajuste rápido ya no construye supabase.rpc en línea
    // (la RPC la ejecuta el servidor); la cola offline permanece.
    expect(src).toContain('/api/inventory/stock/adjustments/quick');
    expect(src).toContain("addToQueue('adjustment', 'CREATE', params)");
    // PILOT-010 (Línea A): useRegisterReception TAMBIÉN dejó de llamar
    // supabase.rpc desde el navegador — la vía online pasa por la puerta
    // POST /api/inventory/receptions (register_reception corre server-side y
    // aplica FIX-04 en su transacción); la cola offline permanece. Ya NO
    // queda ningún rpc dinámico en este archivo.
    expect(src).toContain("addToQueue('reception', 'CREATE', params)");
    expect(src).toContain("fetch('/api/inventory/receptions'");
    expect(src).not.toMatch(/supabase\.rpc\(/);
  });

  it('PhysicalInventoryDetail ya no importa supabaseClient dinámicamente para confirmar', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(
      'src/components/views/terminal/views/physical_inventory/PhysicalInventoryDetail.tsx',
      'utf8',
    );
    expect(src).not.toMatch(/import\(['"]@\/lib\/supabaseClient['"]\)/);
    // La llamada rpc desaparece del código (las menciones en comentarios
    // documentales no cuentan).
    expect(src).not.toMatch(/\.rpc\(['"]confirm_inventory_adjustment['"]/);
    expect(src).toContain('/api/inventory/stock/adjustments/confirm');
  });

  it('la puerta de ajustes vive en el Gateway del dominio (una sola puerta)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/server/inventario/service.ts', 'utf8');
    expect(src).toContain('createAdjustmentDraft');
    expect(src).toContain('confirmAdjustment');
    expect(src).toContain('voidAdjustment');
    expect(src).toContain('quickAdjustStock');
    // Las RPC existentes siguen siendo la barrera transaccional final.
    expect(src).toContain('confirm_inventory_adjustment');
    expect(src).toContain('void_inventory_adjustment');
    expect(src).toContain('perform_inventory_adjustment');
    // La unidad transaccional del borrador es la RPC SECURITY INVOKER
    // (migración 20261204150000) con degradación documentada.
    expect(src).toContain('create_inventory_adjustment_draft');
    expect(src).toContain('ADJUSTMENT_DRAFT_RPC_MISSING_FALLBACK');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PILOT-004 (ADNEGOCIO-ARCH-INVENTORY-PILOT-004) — Vales de Salida.
// Contratos, autorización, pre-verificaciones de estado, invocación de las
// RPC existentes (confirm_vale_salida / void_vale_salida con su transacción
// y locks intactos) y lecturas espejo de los flujos históricos.
// ═══════════════════════════════════════════════════════════════════════════

const SLIP_1 = 'cccccccc-1111-2222-3333-444444444444';
const ORDER_1 = 'dddddddd-1111-2222-3333-444444444444';

describe('PILOT-004 · contratos Zod (vales)', () => {
  it('listValeSalidasSchema: defaults de rango, status válido y uuid', () => {
    const p = listValeSalidasSchema.parse({ storeId: STORE_A });
    expect(p.from).toBe(0);
    expect(p.to).toBe(49);
    expect(p.status).toBeUndefined();
    expect(() => listValeSalidasSchema.parse({ storeId: STORE_A, status: 'ghost' })).toThrow();
    expect(() => listValeSalidasSchema.parse({ storeId: 'no-uuid' })).toThrow();
    expect(listValeSalidasSchema.parse({ storeId: STORE_A, status: 'pending' }).status).toBe('pending');
  });

  it('confirmValeSalidaSchema: uuids estrictos', () => {
    expect(() => confirmValeSalidaSchema.parse({ slipId: SLIP_1, storeId: STORE_A })).not.toThrow();
    expect(() => confirmValeSalidaSchema.parse({ slipId: 'x', storeId: STORE_A })).toThrow();
  });

  it('voidValeSalidaSchema: motivo obligatorio (ERR_REASON_REQUIRED de la RPC → fail-fast 400)', () => {
    expect(() => voidValeSalidaSchema.parse({ slipId: SLIP_1, storeId: STORE_A, reason: 'motivo' })).not.toThrow();
    expect(() => voidValeSalidaSchema.parse({ slipId: SLIP_1, storeId: STORE_A, reason: '   ' })).toThrow();
    expect(() => voidValeSalidaSchema.parse({ slipId: SLIP_1, storeId: STORE_A })).toThrow();
  });

  it('getValeStockSchema: lote no vacío y tope 500', () => {
    expect(() => getValeStockSchema.parse({ storeId: STORE_A, productIds: [PRODUCT_1] })).not.toThrow();
    expect(() => getValeStockSchema.parse({ storeId: STORE_A, productIds: [] })).toThrow();
    expect(() => getValeStockSchema.parse({ storeId: STORE_A, productIds: Array(501).fill(PRODUCT_1) })).toThrow();
  });
});

describe('PILOT-004 · listValeSalidas (L1 — listado documental)', () => {
  it('misma consulta espejo: tienda + rango; hasMore = página llena', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: `slip-${i}`, store_id: STORE_A }));
    installFrom('issue_slips', { data: rows, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await listValeSalidas(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res.vales).toHaveLength(50);
    expect(res.hasMore).toBe(true);

    const calls = installed['issue_slips'].calls;
    const range = calls.find((c: Call) => c.method === 'range');
    expect(range?.args).toEqual([0, 49]);
    const order = calls.find((c: Call) => c.method === 'order');
    expect(order?.args[0]).toBe('created_at');
    expect((order?.args[1] as { ascending: boolean }).ascending).toBe(false);
    const eq = calls.find((c: Call) => c.method === 'eq' && String(c.args[0]) === 'store_id');
    expect(eq?.args[1]).toBe(STORE_A);
  });

  it('filtro de estado opcional se resuelve EN LA FUENTE (server-side)', async () => {
    installFrom('issue_slips', { data: [], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await listValeSalidas(inventarioCtx(h.session as any), { storeId: STORE_A, status: 'pending' });
    const calls = installed['issue_slips'].calls;
    const statusEq = calls.find((c: Call) => c.method === 'eq' && String(c.args[0]) === 'status');
    expect(statusEq?.args[1]).toBe('pending');
  });

  it('tienda ajena → 403 SIN consultar (fail-closed antes de ejecutar)', async () => {
    await expect(
      listValeSalidas(inventarioCtx(h.session as any), { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('página parcial → hasMore false (fin del «Cargar más»)', async () => {
    installFrom('issue_slips', { data: [{ id: 'slip-1' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    const res = await listValeSalidas(inventarioCtx(h.session as any), { storeId: STORE_A, from: 50, to: 99 });
    expect(res.hasMore).toBe(false);
    expect(installed['issue_slips'].calls.find((c: Call) => c.method === 'range')?.args).toEqual([50, 99]);
  });
});

describe('PILOT-004 · confirmValeSalida (E2 — RPC transaccional intacta)', () => {
  function installPendingSlip() {
    installFrom('issue_slips', {
      data: { id: SLIP_1, store_id: STORE_A, status: 'pending' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
  }

  it('invoca la RPC canónica con p_user_id null (actor = auth.uid(), paridad con la UI histórica)', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({
      data: { status: 'success', slip_id: SLIP_1, slip_number: 'VS-000123-2026', total_cost: 250, items_count: 3 },
      error: null,
    });
    const res = await confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A });
    expect(res).toEqual({ status: 'success', id: SLIP_1, slipNumber: 'VS-000123-2026', totalCost: 250, itemsCount: 3 });
    expect(h.rpcMock).toHaveBeenCalledWith('confirm_vale_salida', { p_slip_id: SLIP_1, p_user_id: null });
  });

  it('vale no-pendiente → 409 ERR_NOT_PENDING SIN invocar la RPC (idempotencia de confirmación)', async () => {
    installFrom('issue_slips', { data: { id: SLIP_1, store_id: STORE_A, status: 'completed' }, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_PENDING' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('vale invisible (ajeno/inexistente bajo RLS) → 404 ERR_NOT_FOUND', async () => {
    installFrom('issue_slips', { data: null, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });

  it('storeId del navegador ≠ tienda del documento → 403 (el documento manda)', async () => {
    installFrom('issue_slips', { data: { id: SLIP_1, store_id: STORE_B, status: 'pending' }, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('ERR_NOT_PENDING post-lock (carrera confirmar/confirmar) → 409 con código estable', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_NOT_PENDING: solo se pueden confirmar vales en revisión (estado actual: completed)' } });
    await expect(
      confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_PENDING' });
  });

  it('ERR_UNAUTHORIZED de la RPC (guard de acceso del documento) → 403', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_UNAUTHORIZED' } });
    await expect(
      confirmValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

describe('PILOT-004 · voidValeSalida (E3 — anulación sin stock)', () => {
  function installPendingSlip() {
    installFrom('issue_slips', {
      data: { id: SLIP_1, store_id: STORE_A, status: 'pending' },
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
  }

  it('invoca la RPC canónica con motivo íntegro y p_user_id null', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({
      data: { status: 'success', slip_id: SLIP_1, slip_number: 'VS-000123-2026', to: 'voided' },
      error: null,
    });
    const res = await voidValeSalida(inventarioCtx(h.session as any), {
      slipId: SLIP_1, storeId: STORE_A, reason: 'motivo de anulación',
    });
    expect(res.newStatus).toBe('voided');
    expect(h.rpcMock).toHaveBeenCalledWith('void_vale_salida', {
      p_slip_id: SLIP_1, p_reason: 'motivo de anulación', p_user_id: null,
    });
    // La anulación jamás escribe stock: solo la RPC de estado.
    expect(h.fromMock).not.toHaveBeenCalledWith('inventory');
    expect(h.fromMock).not.toHaveBeenCalledWith('stock_movements');
  });

  it('vale completado → 409 SIN invocar la RPC (los completed se corrigen con Devolver)', async () => {
    installFrom('issue_slips', { data: { id: SLIP_1, store_id: STORE_A, status: 'completed' }, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      voidValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A, reason: 'x' }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_PENDING' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('ERR_REASON_REQUIRED de la RPC → 400 con código estable', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_REASON_REQUIRED' } });
    await expect(
      voidValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A, reason: 'motivo' }),
    ).rejects.toMatchObject({ status: 400, code: 'ERR_REASON_REQUIRED' });
  });

  it('ERR_SLIP_HAS_MOVEMENTS (defense-in-depth) → 409 con código estable', async () => {
    installPendingSlip();
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_SLIP_HAS_MOVEMENTS: el vale tiene movimientos de inventario; usa Devolver (reversión)' } });
    await expect(
      voidValeSalida(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A, reason: 'motivo' }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_SLIP_HAS_MOVEMENTS' });
  });
});

describe('PILOT-004 · listValeMovements (L4 — trazabilidad del detalle)', () => {
  it('misma consulta espejo: reference_id = slipId, orden ascendente; coherencia de tienda', async () => {
    installFrom('issue_slips', { data: { id: SLIP_1, store_id: STORE_A, status: 'completed' }, error: null });
    installFrom('stock_movements', { data: [{ id: 'mov-1' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);

    const res = await listValeMovements(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A });
    expect(res.movements).toEqual([{ id: 'mov-1' }]);
    const calls = installed['stock_movements'].calls;
    expect(calls.find((c: Call) => c.method === 'eq' && String(c.args[0]) === 'reference_id')?.args[1]).toBe(SLIP_1);
    expect(calls.find((c: Call) => c.method === 'order')?.args[1]).toEqual({ ascending: true });
  });

  it('vale ajeno → 404 antes de consultar movimientos', async () => {
    installFrom('issue_slips', { data: null, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      listValeMovements(inventarioCtx(h.session as any), { slipId: SLIP_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });
});

describe('PILOT-004 · listValeProductionOrders / items (L5/L6 — modal y panel POS)', () => {
  it('OTs activas: mismos filtros approved/in_progress/paused y tope 50', async () => {
    installFrom('production_orders', { data: [{ id: ORDER_1 }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    const res = await listValeProductionOrders(inventarioCtx(h.session as any), { storeId: STORE_A });
    expect(res.orders).toEqual([{ id: ORDER_1 }]);
    const calls = installed['production_orders'].calls;
    expect(calls.find((c: Call) => c.method === 'in')?.args).toEqual(['status', ['approved', 'in_progress', 'paused']]);
    expect(calls.find((c: Call) => c.method === 'limit')?.args[0]).toBe(50);
  });

  it('items de OT: fail-closed — la OT debe pertenecer a la tienda indicada', async () => {
    installFrom('production_orders', { data: { id: ORDER_1, store_id: STORE_A }, error: null });
    installFrom('production_order_items', { data: [{ id: 'poi-1' }], error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    const res = await listValeProductionOrderItems(inventarioCtx(h.session as any), { orderId: ORDER_1, storeId: STORE_A });
    expect(res.items).toEqual([{ id: 'poi-1' }]);
    expect(installed['production_order_items'].calls.find((c: Call) => c.method === 'eq')?.args[1]).toBe(ORDER_1);
  });

  it('OT ajena a la tienda declarada → 403 (aislamiento entre tiendas)', async () => {
    installFrom('production_orders', { data: { id: ORDER_1, store_id: STORE_B }, error: null });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    await expect(
      listValeProductionOrderItems(inventarioCtx(h.session as any), { orderId: ORDER_1, storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

describe('PILOT-004 · getValeStock (L7 — hidratación de líneas en edición)', () => {
  it('consulta inventory por tienda+lote y agrega por producto', async () => {
    installFrom('inventory', {
      data: [
        { product_id: PRODUCT_1, quantity: '7' },
        { product_id: PRODUCT_1, quantity: 3 },
        { product_id: PRODUCT_2, quantity: 12 },
      ],
      error: null,
    });
    h.fromMock.mockImplementation((t: string) => installed[t].builder);
    const res = await getValeStock(inventarioCtx(h.session as any), {
      storeId: STORE_A, productIds: [PRODUCT_1, PRODUCT_2],
    });
    expect(res.stock).toEqual([
      { product_id: PRODUCT_1, quantity: 10 },
      { product_id: PRODUCT_2, quantity: 12 },
    ]);
    const calls = installed['inventory'].calls;
    expect(calls.find((c: Call) => c.method === 'in')?.args[0]).toBe('product_id');
  });
});

describe('PILOT-004 · invariante de desacoplamiento de la interfaz de vales', () => {
  it('la UI de vales ya no construye consultas Supabase (cero acceso directo)', async () => {
    const fs = await import('fs');
    for (const f of [
      'src/components/views/terminal/views/inventory/ValesSalidaView.tsx',
      'src/components/views/terminal/views/inventory/ValeSalidaCreateModal.tsx',
      'src/components/views/terminal/views/inventory/ValeSalidaDetalleModal.tsx',
      'src/components/views/terminal/views/pos/ValeSalidaPanel.tsx',
    ]) {
      const src = fs.readFileSync(f, 'utf8');
      expect(src).not.toContain('@/lib/supabaseClient');
      expect(src).not.toContain('supabase.rpc(');
      expect(src).not.toContain("supabase\n        .from(");
    }
  });

  it('la puerta de vales vive en el Gateway del dominio y NO reimplementa las RPC', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync('src/server/inventario/service.ts', 'utf8');
    expect(src).toContain('listValeSalidas');
    expect(src).toContain('confirmValeSalida');
    expect(src).toContain('voidValeSalida');
    expect(src).toContain('getValeStock');
    // Las RPC existentes siguen siendo la barrera transaccional final.
    expect(src).toContain("'confirm_vale_salida'");
    expect(src).toContain("'void_vale_salida'");
    // El mecanismo de creación/edición/reversión NO se duplica en la puerta.
    expect(src).not.toContain('create_vale_salida(');
    expect(src).not.toContain('update_vale_salida_pending(');
  });

  it('las rutas de vales son adaptadores delgados con los wrappers de la casa', async () => {
    const fs = await import('fs');
    for (const r of [
      'src/app/api/inventory/stock/vales/route.ts',
      'src/app/api/inventory/stock/vales/confirm/route.ts',
      'src/app/api/inventory/stock/vales/void/route.ts',
    ]) {
      const src = fs.readFileSync(r, 'utf8');
      expect(src).toContain('withStoreAccess');
      expect(src).toContain('inventarioCtx');
    }
    // Rate limit en las escrituras de alto riesgo.
    const confirmRoute = fs.readFileSync('src/app/api/inventory/stock/vales/confirm/route.ts', 'utf8');
    const voidRoute = fs.readFileSync('src/app/api/inventory/stock/vales/void/route.ts', 'utf8');
    expect(confirmRoute).toContain('rateLimit');
    expect(voidRoute).toContain('rateLimit');
  });
});
