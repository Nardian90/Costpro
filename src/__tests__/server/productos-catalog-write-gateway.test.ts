/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — Tests del Catalog Write Gateway.
 * ============================================================================
 * Unit tests de la puerta de ESCRITURA del catálogo (src/server/productos):
 *
 * PRODUCTO LOCAL:
 *  - createProduct: tenant_id resuelto DEL SERVIDOR (stores+RLS); insert con
 *    el JWT del usuario; 403 con storeId manipulado; RLS 42501 → 403.
 *  - updateProduct: 404 de producto ajeno (RLS oculta); auditoría de precios
 *    con valores ANTES/DESPUÉS reales; devuelve previos para FC recalc.
 *  - deleteProduct / toggleProductActive: RPC certificadas con args exactos.
 *  - bulkUpsertProducts: tenant por tienda resuelto server-side.
 *  - bulkUpdatePrices: RPC TRANSACCIONAL con args exactos (fórmula server-side).
 *  - variantes: autorización vía producto padre (404 ajeno).
 *  - bulkAssignCategory: TODAS las filas accesibles o 404.
 *
 * CATÁLOGO MAESTRO:
 *  - searchMasterProducts / createMasterProduct / activateMasterProduct /
 *    updateMasterIdentity (con imagen: UNA llamada RPC + compensación) /
 *    proposeMasterIdentity / reviewMasterProposal / storeLinkAction: mismas
 *    RPC certificadas con args exactos.
 *  - findMasterBySku: match exacto case-insensitive; fail-open ante error.
 *
 * SEGURIDAD (§10.2): no autenticado no aplica (withStoreAccess de la ruta);
 * storeId manipulado → 403; productId ajeno → 404; campos no permitidos →
 * stripped por Zod (tenant_id/master_product_id jamás viajan desde el cliente).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const STORE_B = '9d8ce231-8b9b-49c2-9ef7-9fa3e4023f9f';
const TENANT_A = '5364ccf8-e6cd-4c38-aea8-b167b3b5576f';
const PRODUCT_1 = 'f3818a3d-7bc2-4c11-9a3e-1d0f9ea1b6a1';
const MASTER_1 = 'aaaaaaaa-1111-4111-8111-111111111111';

const h = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  storageUploadMock: vi.fn(),
  storageRemoveMock: vi.fn(),
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => ({
    from: h.fromMock,
    rpc: h.rpcMock,
    storage: { from: () => ({ upload: h.storageUploadMock, remove: h.storageRemoveMock }) },
  }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  productosCtx,
  createProduct,
  updateProduct,
  deleteProduct,
  toggleProductActive,
  bulkUpsertProducts,
  bulkUpdatePrices,
  addVariant,
  updateVariant,
  deleteVariant,
  bulkAssignCategory,
} from '@/server/productos/service';
import {
  maestroCtx,
  searchMasterProducts,
  findMasterBySku,
  createMasterProduct,
  activateMasterProduct,
  updateMasterIdentity,
  proposeMasterIdentity,
  reviewMasterProposal,
  storeLinkAction,
} from '@/server/productos/maestro';
import { ProductosError } from '@/server/productos/contracts';

/** Sesión miembro de STORE_A (NO admin: para probar autorización real). */
function memberSession() {
  return {
    user: {
      id: '22222222-2222-2222-2222-222222222222',
      role: 'encargado',
      memberships: [{ store_id: STORE_A, role: 'encargado', status: 'active' }],
    },
    token: 'test-token',
  } as never;
}

/** Respuesta thenable mínima de un builder .select().maybeSingle(). */
function singleRow(data: unknown, error: { message: string; code?: string } | null = null) {
  return Promise.resolve({ data, error });
}

/** Fila de products para loadProductRow. */
const PRODUCT_ROW = {
  store_id: STORE_A,
  master_product_id: null,
  image_url: null,
  price: 100,
  cost_price: 60,
  precio_empresa: null,
  fc_auto_enabled: true,
};

/** Instala el mock de from() según la tabla. */
function installFrom(handlers: Record<string, Record<string, unknown>>) {
  h.fromMock.mockImplementation((table: string) => {
    const handler = handlers[table];
    if (!handler) throw new Error(`tabla no mockeada: ${table}`);
    return handler;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// PRODUCTO LOCAL
// ─────────────────────────────────────────────────────────────────────────────

describe('createProduct — tenant resuelto DEL SERVIDOR', () => {
  it('lee stores.tenant_id y lo incluye en el INSERT (raíz del 42501 histórico)', async () => {
    const insertMock = vi.fn().mockReturnValue({
      select: () => ({ single: () => singleRow({ id: PRODUCT_1 }) }),
    });
    installFrom({
      stores: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ tenant_id: TENANT_A }) }) }) },
      products: { insert: insertMock },
    });

    const result = await createProduct(productosCtx(memberSession()), {
      name: 'Producto Prueba',
      sku: 'PPM-001',
      price: 350,
      cost_price: 200,
      store_id: STORE_A,
      unit_of_measure: 'unidad',
      is_service: false,
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    const [rows] = insertMock.mock.calls[0];
    expect(rows).toHaveLength(1);
    expect(rows[0].tenant_id).toBe(TENANT_A);
    expect(rows[0].store_id).toBe(STORE_A);
    expect(result.product.id).toBe(PRODUCT_1);
  });

  it('storeId manipulado (tienda sin membresía) → 403 ERR_UNAUTHORIZED', async () => {
    await expect(
      createProduct(productosCtx(memberSession()), {
        name: 'X', sku: 'X-1', price: 1, cost_price: 1, store_id: STORE_B,
      } as never),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('tenant_id inyectado por el cliente NO llega al INSERT (Zod lo strippea)', async () => {
    const insertMock = vi.fn().mockReturnValue({
      select: () => ({ single: () => singleRow({ id: PRODUCT_1 }) }),
    });
    installFrom({
      stores: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ tenant_id: TENANT_A }) }) }) },
      products: { insert: insertMock },
    });

    await createProduct(productosCtx(memberSession()), {
      name: 'X', sku: 'X-1', price: 1, cost_price: 1, store_id: STORE_A,
      tenant_id: '99999999-9999-9999-9999-999999999999',
    } as never);

    const [rows] = insertMock.mock.calls[0];
    expect(rows[0].tenant_id).toBe(TENANT_A);
  });

  it('tienda inexistente o sin tenant → 404 ERR_NOT_FOUND (fail-closed)', async () => {
    installFrom({
      stores: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow(null) }) }) },
    });
    await expect(
      createProduct(productosCtx(memberSession()), {
        name: 'X', sku: 'X-1', price: 1, cost_price: 1, store_id: STORE_A,
      } as never),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });

  it('RLS rechaza el INSERT (42501) → 403 con el mensaje real', async () => {
    const insertMock = vi.fn().mockReturnValue({
      select: () => ({ single: () => singleRow(null, { message: 'new row violates row-level security policy', code: '42501' }) }),
    });
    installFrom({
      stores: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ tenant_id: TENANT_A }) }) }) },
      products: { insert: insertMock },
    });
    await expect(
      createProduct(productosCtx(memberSession()), {
        name: 'X', sku: 'X-1', price: 1, cost_price: 1, store_id: STORE_A,
      } as never),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

describe('updateProduct — auditoría real ANTES/DESPUÉS + previos para FC', () => {
  function installProductRow(row: unknown) {
    const insertAudit = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockImplementation((updates: Record<string, unknown>) => ({
      eq: () => ({
        select: () => ({ single: () => singleRow({ id: PRODUCT_1, store_id: STORE_A, ...updates }) }),
      }),
    }));
    installFrom({
      products: {
        select: () => ({ eq: () => ({ maybeSingle: () => singleRow(row) }) }),
        update: updateMock,
      },
      audit_logs: { insert: insertAudit },
    });
    return { updateMock, insertAudit };
  }

  it('cambio de precio → audit_logs con old REAL (100) y new (150) — antes logueaba old==new', async () => {
    const { updateMock, insertAudit } = installProductRow({ ...PRODUCT_ROW });

    const result = await updateProduct(productosCtx(memberSession()), PRODUCT_1, { price: 150 });

    expect(updateMock).toHaveBeenCalledWith({ price: 150 });
    expect(insertAudit).toHaveBeenCalledTimes(1);
    const [auditRow] = insertAudit.mock.calls[0];
    expect(auditRow.action).toBe('price_change');
    expect(auditRow.metadata.old_price).toBe(100);
    expect(auditRow.metadata.new_price).toBe(150);
    expect(auditRow.metadata.price_diff).toBe(50);
    expect(auditRow.user_id).toBe('22222222-2222-2222-2222-222222222222');
    // La respuesta lleva los previos para el recálculo FC del cliente.
    expect(result.product.previous.price).toBe(100);
    expect(result.product.fc_auto_enabled).toBe(true);
  });

  it('producto ajeno (RLS oculta la fila) → 404 ERR_NOT_FOUND', async () => {
    installProductRow(null);
    await expect(
      updateProduct(productosCtx(memberSession()), PRODUCT_1, { price: 150 }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });

  it('update SIN campos de precio → NO escribe auditoría de precio', async () => {
    const { insertAudit } = installProductRow({ ...PRODUCT_ROW });
    await updateProduct(productosCtx(memberSession()), PRODUCT_1, { description: 'nueva' });
    expect(insertAudit).not.toHaveBeenCalled();
  });
});

describe('deleteProduct / toggleProductActive — RPC certificadas', () => {
  it('managed_delete_product con el JWT del usuario (args exactos)', async () => {
    installFrom({
      products: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ ...PRODUCT_ROW }) }) }) },
    });
    h.rpcMock.mockResolvedValue({ data: null, error: null });

    await deleteProduct(productosCtx(memberSession()), PRODUCT_1);
    expect(h.rpcMock).toHaveBeenCalledWith('managed_delete_product', { p_product_id: PRODUCT_1 });
  });

  it('producto ajeno → 404 SIN invocar la RPC', async () => {
    installFrom({
      products: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow(null) }) }) },
    });
    await expect(
      deleteProduct(productosCtx(memberSession()), PRODUCT_1),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('managed_toggle_product_active con args exactos', async () => {
    installFrom({
      products: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ ...PRODUCT_ROW }) }) }) },
    });
    h.rpcMock.mockResolvedValue({ data: null, error: null });

    await toggleProductActive(productosCtx(memberSession()), PRODUCT_1, { isActive: false });
    expect(h.rpcMock).toHaveBeenCalledWith('managed_toggle_product_active', {
      p_product_id: PRODUCT_1,
      p_is_active: false,
    });
  });
});

describe('bulkUpsertProducts / bulkUpdatePrices', () => {
  it('upsert: tenant por tienda resuelto DEL SERVIDOR en cada fila', async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    installFrom({
      stores: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ tenant_id: TENANT_A }) }) }) },
      products: { upsert: upsertMock },
    });

    const result = await bulkUpsertProducts(productosCtx(memberSession()), {
      storeId: STORE_A,
      products: [
        { store_id: STORE_A, sku: 'A-1', name: 'A', cost_price: 10, price: 20 },
        { store_id: STORE_A, sku: 'B-2', name: 'B', cost_price: 5, price: 8 },
      ],
    } as never);

    expect(upsertMock).toHaveBeenCalledTimes(1);
    const [rows, opts] = upsertMock.mock.calls[0];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.tenant_id).toBe(TENANT_A);
    expect(opts).toEqual({ onConflict: 'sku,store_id' });
    expect(result.updated_count).toBe(2);
  });

  it('upsert con tienda ajena en el lote → 403 SIN escribir', async () => {
    const upsertMock = vi.fn();
    installFrom({ products: { upsert: upsertMock } });
    await expect(
      bulkUpsertProducts(productosCtx(memberSession()), {
        storeId: STORE_B,
        products: [{ store_id: STORE_B, sku: 'A-1', name: 'A', cost_price: 10, price: 20 }],
      } as never),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('bulk price: RPC TRANSACCIONAL con args exactos (cálculo server-side)', async () => {
    h.rpcMock.mockResolvedValue({ data: { updated_products: 3, updated_variants: 1 }, error: null });

    const result = await bulkUpdatePrices(productosCtx(memberSession()), {
      productIds: [PRODUCT_1],
      variantIds: ['bbbbbbb1-1111-4111-8111-111111111111'],
      storeId: STORE_A,
      field: 'price',
      method: 'markup',
      value: 10,
      logParams: { scope: 'all', value: 10 },
    });

    expect(h.rpcMock).toHaveBeenCalledWith('bulk_update_product_prices', {
      p_store_id: STORE_A,
      p_product_ids: [PRODUCT_1],
      p_variant_ids: ['bbbbbbb1-1111-4111-8111-111111111111'],
      p_field: 'price',
      p_method: 'markup',
      p_value: 10,
      p_change_params: { scope: 'all', value: 10 },
    });
    expect(result.updatedCount).toBe(4);
  });

  it('bulk price: storeId manipulado → 403 SIN invocar la RPC', async () => {
    await expect(
      bulkUpdatePrices(productosCtx(memberSession()), {
        productIds: [PRODUCT_1], storeId: STORE_B, field: 'price', method: 'markup', value: 10,
      } as never),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('bulk price: RPC de negocio falla (ERR_NOT_FOUND) → 404 estable', async () => {
    h.rpcMock.mockResolvedValue({ data: null, error: { message: 'ERR_NOT_FOUND: no se encontraron productos de la tienda en el lote', code: 'P0002' } });
    await expect(
      bulkUpdatePrices(productosCtx(memberSession()), {
        productIds: [PRODUCT_1], storeId: STORE_A, field: 'price', method: 'markup', value: 10,
      } as never),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });
});

describe('variantes — autorización vía producto padre', () => {
  it('addVariant: insert con product_id de la URL (padre accesible)', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    installFrom({
      products: { select: () => ({ eq: () => ({ maybeSingle: () => singleRow({ ...PRODUCT_ROW }) }) }) },
      product_variants: { insert: insertMock },
    });

    await addVariant(productosCtx(memberSession()), PRODUCT_1, {
      name: 'Variante 1', sku: 'V1', price: 10, conversion_factor: 1,
    } as never);

    expect(insertMock).toHaveBeenCalledWith([
      expect.objectContaining({ product_id: PRODUCT_1, name: 'Variante 1', sku: 'V1', price: 10, conversion_factor: 1 }),
    ]);
  });

  it('updateVariant/deleteVariant: variante ajena (padre inaccesible) → 404', async () => {
    installFrom({
      product_variants: {
        select: () => ({ eq: () => ({ maybeSingle: () => singleRow(null) }) }),
      },
    });
    await expect(
      updateVariant(productosCtx(memberSession()), 'v-ajena', { price: 5 } as never),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
    await expect(
      deleteVariant(productosCtx(memberSession()), 'v-ajena'),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_NOT_FOUND' });
  });
});

describe('bulkAssignCategory — todas las filas accesibles', () => {
  it('asigna categoría a un lote de la tienda accesible', async () => {
    const updateMock = vi.fn().mockReturnValue({ in: () => Promise.resolve({ error: null }) });
    installFrom({
      products: {
        select: () => ({ in: () => Promise.resolve({ data: [{ id: PRODUCT_1, store_id: STORE_A }], error: null }) }),
        update: updateMock,
      },
    });

    const result = await bulkAssignCategory(productosCtx(memberSession()), {
      storeId: STORE_A,
      productIds: [PRODUCT_1],
      category: 'Ferretería',
    });
    expect(updateMock).toHaveBeenCalledWith({ category: 'Ferretería' });
    expect(result.updated_count).toBe(1);
  });

  it('lote vacío → 400 ERR_VALIDATION', async () => {
    await expect(
      bulkAssignCategory(productosCtx(memberSession()), { storeId: STORE_A, productIds: [], category: 'X' }),
    ).rejects.toMatchObject({ status: 400, code: 'ERR_VALIDATION' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// CATÁLOGO MAESTRO
// ─────────────────────────────────────────────────────────────────────────────

describe('maestro — RPC certificadas con args exactos', () => {
  it('searchMasterProducts: misma RPC, filtra onlyAvailable server-side', async () => {
    h.rpcMock.mockResolvedValue({
      data: [
        { id: '1', sku: 'A', name: 'A', status: 'active', activated: false },
        { id: '2', sku: 'B', name: 'B', status: 'active', activated: true },
        { id: '3', sku: 'C', name: 'C', status: 'archived', activated: false },
      ],
      error: null,
    });

    const rows = await searchMasterProducts(maestroCtx(memberSession()), {
      storeId: STORE_A, search: 'torn', onlyAvailable: true,
    });

    expect(h.rpcMock).toHaveBeenCalledWith('search_master_products', {
      p_store_id: STORE_A, p_search: 'torn', p_limit: 200, p_offset: 0,
    });
    expect(rows.map((r) => r.id)).toEqual(['1']);
  });

  it('createMasterProduct: payload mapeado al contrato p_local (strings) de la RPC', async () => {
    h.rpcMock.mockResolvedValue({ data: { status: 'success', master_product_id: MASTER_1, product_id: PRODUCT_1, sku: 'SKU-1' }, error: null });

    await createMasterProduct(maestroCtx(memberSession()), {
      storeId: STORE_A, sku: 'SKU-1', name: 'Producto de prueba', unit_of_measure: 'unidad',
      local: { price: 150.5, price_currency: 'CUP', cost_price: 90, min_stock: 2, category: 'General' },
    });

    expect(h.rpcMock).toHaveBeenCalledWith('create_master_product', expect.objectContaining({
      p_store_id: STORE_A,
      p_sku: 'SKU-1',
      p_name: 'Producto de prueba',
      p_local: { price: '150.5', price_currency: 'CUP', cost_price: '90', min_stock: '2', category: 'General', supplier: '' },
    }));
  });

  it('activateMasterProduct: sin clasificación explícita OMITE la clave (DEFAULT venta)', async () => {
    h.rpcMock.mockResolvedValue({ data: { status: 'success', already_active: false, product_id: 'p1' }, error: null });
    await activateMasterProduct(maestroCtx(memberSession()), MASTER_1, { storeId: STORE_A });
    expect(h.rpcMock).toHaveBeenCalledWith('activate_master_product', {
      p_master_id: MASTER_1, p_store_id: STORE_A,
    });
  });

  it('updateMasterIdentity SIN imagen: una sola RPC con los cambios', async () => {
    h.rpcMock.mockResolvedValue({ data: { status: 'success', applied: [] }, error: null });
    await updateMasterIdentity(maestroCtx(memberSession()), MASTER_1, {
      originStoreId: STORE_A, changes: { name: 'Nuevo nombre' },
    });
    expect(h.rpcMock).toHaveBeenCalledTimes(1);
    expect(h.rpcMock).toHaveBeenCalledWith('update_master_product', {
      p_master_id: MASTER_1, p_changes: { name: 'Nuevo nombre' }, p_origin_store_id: STORE_A,
    });
  });

  it('updateMasterIdentity CON imagen: sube master-<id>-… y aplica TODO en UNA RPC; compensa si la RPC falla', async () => {
    h.storageUploadMock.mockResolvedValue({ data: { path: 'x' }, error: null });
    h.rpcMock.mockResolvedValue({ data: { status: 'success', applied: [] }, error: null });
    const file = new File([new Uint8Array([1])], 'img.webp', { type: 'image/webp' });

    await updateMasterIdentity(maestroCtx(memberSession()), MASTER_1, {
      originStoreId: STORE_A, changes: { name: 'Con imagen' }, file,
    });

    // UNA subida con el prefijo master-<uuid> del maestro (política storage).
    expect(h.storageUploadMock).toHaveBeenCalledTimes(1);
    const [fileName] = h.storageUploadMock.mock.calls[0];
    expect(fileName).toMatch(new RegExp(`^master-${MASTER_1}-[0-9a-f-]{36}\\.webp$`));
    // UNA sola RPC con imagen + nombre JUNTOS.
    expect(h.rpcMock).toHaveBeenCalledTimes(1);
    expect(h.rpcMock).toHaveBeenCalledWith('update_master_product', {
      p_master_id: MASTER_1,
      p_changes: { name: 'Con imagen', image_path: fileName },
      p_origin_store_id: STORE_A,
    });

    // Compensación: RPC falla → el archivo subido se elimina (sin huérfanos).
    h.rpcMock.mockResolvedValue({ data: null, error: { message: 'ERR_UNAUTHORIZED: solo el gobernador', code: '42501' } });
    await expect(
      updateMasterIdentity(maestroCtx(memberSession()), MASTER_1, {
        originStoreId: STORE_A, changes: {}, file,
      }),
    ).rejects.toBeInstanceOf(ProductosError);
    // La 2ª operación sube un archivo NUEVO (uuid distinto) y lo compensa.
    expect(h.storageUploadMock).toHaveBeenCalledTimes(2);
    const secondFile = h.storageUploadMock.mock.calls[1][0];
    expect(secondFile).not.toBe(fileName);
    expect(h.storageRemoveMock).toHaveBeenCalledWith([secondFile]);
  });

  it('proposeMasterIdentity: propose_master_change con originStoreId', async () => {
    h.rpcMock.mockResolvedValue({ data: { status: 'success', proposal_id: 'pr-1' }, error: null });
    await proposeMasterIdentity(maestroCtx(memberSession()), MASTER_1, {
      originStoreId: STORE_A, changes: { description: 'propuesta' },
    });
    expect(h.rpcMock).toHaveBeenCalledWith('propose_master_change', {
      p_master_id: MASTER_1, p_changes: { description: 'propuesta' }, p_origin_store_id: STORE_A,
    });
  });

  it('reviewMasterProposal / storeLinkAction: RPC con args exactos', async () => {
    h.rpcMock.mockResolvedValue({ data: { status: 'success' }, error: null });
    const PROPOSAL_1 = 'ccccccc1-1111-4111-8111-111111111111';
    await reviewMasterProposal(maestroCtx(memberSession()), PROPOSAL_1, { decision: 'approved', note: 'ok' });
    expect(h.rpcMock).toHaveBeenCalledWith('review_master_proposal', {
      p_proposal_id: PROPOSAL_1, p_decision: 'approved', p_note: 'ok',
    });

    h.rpcMock.mockClear();
    await storeLinkAction(maestroCtx(memberSession()), { action: 'connect', storeId: STORE_A });
    expect(h.rpcMock).toHaveBeenCalledWith('connect_store_catalog', { p_store_id: STORE_A });

    h.rpcMock.mockClear();
    await storeLinkAction(maestroCtx(memberSession()), { action: 'disconnect', storeId: STORE_A, reason: 'reorganización' });
    expect(h.rpcMock).toHaveBeenCalledWith('disconnect_store_catalog', {
      p_store_id: STORE_A, p_reason: 'reorganización',
    });
  });

  it('findMasterBySku: match exacto case-insensitive; fail-open ante error', async () => {
    h.rpcMock.mockResolvedValue({
      data: [{ id: MASTER_1, sku: 'TOR-1', name: 'Tornillo', activated: false }], error: null,
    });
    expect(await findMasterBySku(maestroCtx(memberSession()), STORE_A, 'tor-1')).not.toBeNull();
    expect(await findMasterBySku(maestroCtx(memberSession()), STORE_A, 'NO-EXISTE')).toBeNull();

    h.rpcMock.mockResolvedValue({ data: null, error: { message: 'ERR_STORE_NOT_CONNECTED' } });
    expect(await findMasterBySku(maestroCtx(memberSession()), STORE_A, 'TOR-1')).toBeNull();
    expect(await findMasterBySku(maestroCtx(memberSession()), null, 'TOR-1')).toBeNull();
  });

  it('storeId manipulado en operaciones de maestro → 403 SIN invocar RPC', async () => {
    await expect(
      searchMasterProducts(maestroCtx(memberSession()), { storeId: STORE_B, search: '', onlyAvailable: false }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    await expect(
      createMasterProduct(maestroCtx(memberSession()), { storeId: STORE_B, sku: 'S', name: 'N' } as never),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    await expect(
      storeLinkAction(maestroCtx(memberSession()), { action: 'connect', storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });
});
