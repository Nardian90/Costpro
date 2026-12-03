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
} from '@/server/inventario/service';
import {
  InventarioError,
  listStockMovementsSchema,
  listPaginatedProductsSchema,
  setProductVisibilitySchema,
  setProductsVisibilityBulkSchema,
  getProductsFCDataSchema,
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
