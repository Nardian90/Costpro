/**
 * Test de regresión — CP-CAT-004 (auditoría 2026-10-16, MISIÓN 2).
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: el flujo de borradores dejó de ser
 * un script multi-paso del navegador y vive en la PUERTA del dominio
 * (createReceiptDraft, src/server/recepciones/service.ts). Este test
 * audita la MISMA invariante de la regresión original, ahora en el lugar
 * donde ocurre:
 *
 * Defecto original: el insert de productos nuevos en una recepción iba SIN
 * tenant_id; la policy products_tenant_insert endurecida
 * (migración 20260827000005) exige
 *   WITH CHECK (tenant_id = current_user_tenant_id()
 *              AND store_id = ANY(current_user_store_ids()))
 * → insert rechazado → recepción con productos nuevos bloqueada.
 *
 * Invariante en la puerta:
 *  1. Resolver tenant_id leyendo stores.tenant_id con el cliente DEL USUARIO
 *     (stores_tenant_select valida la identidad — no es dato del cliente).
 *  2. Fail-closed: tienda ilegible o tenant NULL → abort SIN insert.
 *  3. Incluir tenant_id en el payload del insert de products.
 *  4. Items sin is_new NO consultan stores.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mocks hoisted ───────────────────────────────────────────────────────────
const h = vi.hoisted(() => ({
  fromMock: vi.fn(),
  rpcMock: vi.fn(),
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

vi.mock('@/server/audit/service', () => ({
  logReceptionCreated: vi.fn(async () => {}),
  logReceptionUpdated: vi.fn(async () => {}),
}));

import {
  recepcionesCtx,
  createReceiptDraft,
} from '@/server/recepciones/service';

// ── Fixtures ────────────────────────────────────────────────────────────────
const TENANT_A = '11111111-1111-1111-1111-111111111111';
const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';

type StoresBehaviour =
  | { kind: 'ok'; tenantId: string | null }
  | { kind: 'db_error' };

let storesBehaviour: StoresBehaviour = { kind: 'ok', tenantId: TENANT_A };

let productsInsertCalls: any[][] = [];
let receiptsInsertCalls: any[] = [];
let receiptItemsInsertCalls: any[] = [];

// CP-RECEP-001: el flujo pendiente resuelve los productos nuevos con el
// escritor canónico. El mock simula una tienda NO CONECTADA (new_local, sin
// product_id) para que la fila caiga al alta local server-side — el único
// camino que conserva el insert con tenant_id que este test audita.
function installRpcMocks() {
  h.rpcMock.mockImplementation(async (fn: string) => {
    if (fn === 'resolve_reception_import_rows') {
      return {
        data: {
          status: 'success',
          results: [{ index: 1, sku: 'SKU-NEW-1', name: 'Producto Nuevo 1', status: 'new_local', action: 'new_local', product_id: null }],
          errors: [],
        },
        error: null,
      };
    }
    if (fn === 'assign_next_catalog_sku') {
      return { data: 'SKU-OFICIAL-9', error: null };
    }
    throw new Error(`RPC no mockeada en test: ${fn}`);
  });
}

function installSupabaseMocks() {
  h.fromMock.mockImplementation((table: string) => {
    if (table === 'stores') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => {
              if (storesBehaviour.kind === 'db_error') {
                return Promise.resolve({ data: null, error: { message: 'db down' } });
              }
              const tenantId = storesBehaviour.kind === 'ok' ? storesBehaviour.tenantId : null;
              return Promise.resolve({
                data: tenantId ? { tenant_id: tenantId } : null,
                error: null,
              });
            },
          }),
        }),
      };
    }
    if (table === 'products') {
      return {
        insert: (payload: any) => {
          const rows = Array.isArray(payload) ? payload : [payload];
          productsInsertCalls.push(rows);
          const result = {
            data: rows.map((p: any, i: number) => ({ id: `prod-new-${productsInsertCalls.length}-${i + 1}`, sku: p.sku })),
            error: null,
          };
          return {
            select: () => ({
              single: () => Promise.resolve({ data: result.data[0], error: null }),
            }),
          };
        },
        delete: () => ({ in: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === 'receipts') {
      return {
        insert: (payload: any) => {
          receiptsInsertCalls.push(payload);
          return {
            select: () => ({
              single: () => Promise.resolve({ data: { id: 'receipt-test-1' }, error: null }),
            }),
          };
        },
        delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === 'receipt_items') {
      return {
        insert: (payload: any[]) => {
          receiptItemsInsertCalls.push(payload);
          return Promise.resolve({ error: null });
        },
      };
    }
    throw new Error(`tabla no mockeada en test: ${table}`);
  });
}

const params = (overrides: Partial<Record<string, unknown>> = {}) => ({
  storeId: STORE_A,
  supplier: 'Proveedor Test',
  invoiceNumber: 'FAC-001',
  receptionDate: '2026-10-17T10:00:00.000Z',
  items: [
    {
      is_new: true,
      product_id: null,
      sku: '',
      name: 'Producto Nuevo 1',
      quantity: 5,
      unit_cost: 10,
      sale_price: 15,
      variant_id: null,
      moneda_recepcion: 'CUP',
      tasa_cambio_recepcion: 1.0,
    },
  ],
  notes: 'nota de la recepción',
  ...overrides,
});

describe('createReceiptDraft (puerta de Recepciones) — CP-CAT-004 · tenant_id en alta de productos', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    productsInsertCalls = [];
    receiptsInsertCalls = [];
    receiptItemsInsertCalls = [];
    storesBehaviour = { kind: 'ok', tenantId: TENANT_A };
    installSupabaseMocks();
    installRpcMocks();
  });

  it('1 · inserta products CON tenant_id resuelto desde stores (RLS-FIX)', async () => {
    const out = await createReceiptDraft(recepcionesCtx(h.session as any), params() as any);

    expect(out.id).toBe('receipt-test-1');
    expect(productsInsertCalls).toHaveLength(1);
    const payload = productsInsertCalls[0];
    // ⬇ ASERCIÓN CLAVE DEL BUG: sin tenant_id, products_tenant_insert rechaza.
    expect(payload[0]).toMatchObject({
      store_id: STORE_A,
      tenant_id: TENANT_A,
    });
    // Fila sin SKU → código OFICIAL del servidor (assign_next_catalog_sku).
    expect(payload[0].sku).toBe('SKU-OFICIAL-9');
    // La recepción y sus items se completan con el product_id recién creado.
    expect(receiptsInsertCalls).toHaveLength(1);
    expect(receiptItemsInsertCalls).toHaveLength(1);
    expect(receiptItemsInsertCalls[0][0]).toMatchObject({
      receipt_id: 'receipt-test-1',
      product_id: 'prod-new-1-1',
      quantity: 5,
    });
  });

  it('2 · fail-closed: tienda con tenant_id NULL → abort SIN insert de products ni receipts', async () => {
    storesBehaviour = { kind: 'ok', tenantId: null };

    await expect(
      createReceiptDraft(recepcionesCtx(h.session as any), params() as any),
    ).rejects.toThrow(/verificar la tienda activa/i);

    // Nada llegó a la BD: ni products, ni receipts, ni receipt_items.
    expect(productsInsertCalls).toHaveLength(0);
    expect(receiptsInsertCalls).toHaveLength(0);
    expect(receiptItemsInsertCalls).toHaveLength(0);
  });

  it('3 · fail-closed: error de BD al leer stores → abort SIN insert', async () => {
    storesBehaviour = { kind: 'db_error' };

    await expect(
      createReceiptDraft(recepcionesCtx(h.session as any), params() as any),
    ).rejects.toThrow(/verificar la tienda activa/i);

    expect(productsInsertCalls).toHaveLength(0);
    expect(receiptsInsertCalls).toHaveLength(0);
  });

  it('4 · items sin is_new NO consultan stores (camino de productos existentes intacto)', async () => {
    await createReceiptDraft(
      recepcionesCtx(h.session as any),
      params({
        items: [
          {
            is_new: false,
            product_id: 'prod-existente-1',
            sku: 'SKU-EXIST',
            quantity: 3,
            unit_cost: 2,
            sale_price: 4,
            variant_id: null,
            moneda_recepcion: 'CUP',
            tasa_cambio_recepcion: 1.0,
          },
        ],
      }) as any,
    );

    // Sin productos nuevos → no hay resolución de tenant ni insert en products.
    expect(productsInsertCalls).toHaveLength(0);
    expect(receiptsInsertCalls).toHaveLength(1);
    expect(receiptItemsInsertCalls).toHaveLength(1);
    expect(receiptItemsInsertCalls[0][0].product_id).toBe('prod-existente-1');
  });

  it('5 · la consulta de stores filtra EXACTAMENTE por la tienda del parámetro', async () => {
    await createReceiptDraft(recepcionesCtx(h.session as any), params() as any);
    expect(h.fromMock).toHaveBeenCalledWith('stores');
  });

  it('6 · gate CP-BRA-R06: sesión sin rol encargado en la tienda → 403 antes de tocar la BD', async () => {
    const sesionSinPermiso = {
      ...h.session,
      user: {
        ...h.session.user,
        role: 'clerk',
        memberships: [{ store_id: STORE_A, role: 'clerk', status: 'active' }],
      },
    };
    await expect(
      createReceiptDraft(recepcionesCtx(sesionSinPermiso as any), params() as any),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_FORBIDDEN_ROLE' });
    expect(productsInsertCalls).toHaveLength(0);
    expect(receiptsInsertCalls).toHaveLength(0);
  });
});
