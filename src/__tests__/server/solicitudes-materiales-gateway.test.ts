/**
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — Tests de la puerta de datos
 * Solicitudes de Materiales.
 * ============================================================================
 * Unit tests del gateway (matriz de la misión §8.1):
 *  - Contratos Zod (storeId UUID; página ≤ 200; items ≥ 1 y cantidad > 0;
 *    motivo obligatorio en reopen/void; fecha YYYY-MM-DD).
 *  - Autorización fail-closed: el storeId del navegador NUNCA es prueba —
 *    403 ERR_UNAUTHORIZED sin membresía (tienda manipulada), y la RPC jamás
 *    se invoca sin autorización previa.
 *  - Coherencia tienda↔documento (loadRequestState): 404 si el documento no
 *    es visible (RLS), 403 si el storeId apunta a otra tienda.
 *  - Rol del dato 7 (confirm): solo admin/manager/encargado de la tienda —
 *    403 ERR_CONFIRM_ROLE_REQUIRED para membresía básica (clerk).
 *  - Máquina de estados como idempotencia: transición repetida → 409
 *    (ERR_NOT_DRAFT/ERR_NOT_IN_REVIEW/ERR_NOT_VOIDABLE) sin doble efecto.
 *  - Ejecución: las 6 RPC canónicas son la barrera (mapa explícito — nada
 *    dinámico; p_user_id SIEMPRE null → actor auth.uid(); sin service_role).
 *  - Consultas históricas preservadas: listado con embeds + paginación real,
 *    catálogos del formulario y búsqueda de productos (is_active, límite 6).
 *  - Respuestas malformadas → ERR_CONTRACT; errores de RPC → códigos estables.
 *  - http.ts: traducción MaterialRequestsError/ZodError a códigos ERR_*.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  session: {
    user: {
      id: '22222222-2222-2222-2222-222222222222',
      role: 'clerk',
      memberships: [
        { store_id: '5e6fe821-5465-48b1-b3f1-3aa3182edc38', role: 'clerk', status: 'active' },
        { store_id: '9d8ce231-8b9b-49c2-9ef7-9fa3e4023f9f', role: 'manager', status: 'active' },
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

import {
  materialRequestsCtx,
  listMaterialRequests,
  getFormData,
  searchFormProducts,
  createMaterialRequest,
  updateMaterialRequest,
  submitMaterialRequest,
  confirmMaterialRequest,
  reopenMaterialRequest,
  voidMaterialRequest,
} from '@/server/solicitudes-materiales/service';
import {
  MaterialRequestsError,
  listMaterialRequestsSchema,
  createMaterialRequestSchema,
  reopenMaterialRequestSchema,
  MATERIAL_REQUESTS_PAGE_SIZE,
} from '@/server/solicitudes-materiales/contracts';
import { materialRequestsErrorResponse } from '@/server/solicitudes-materiales/http';

const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38'; // membresía clerk
const STORE_B = '9d8ce231-8b9b-49c2-9ef7-9fa3e4023f9f'; // membresía manager
const STORE_C = '77777777-7777-7777-7777-777777777777'; // SIN membresía (manipulada)
const REQ_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PROD_ID = 'f3818a3d-7bc2-4c11-9a3e-1d0f9ea1b6a1';

/** Sesión alternativa: clerk de la tienda A y de la B (para el rol de confirm). */
const sessionClerkBoth = {
  ...h.session,
  user: {
    ...h.session.user,
    memberships: [
      { store_id: STORE_A, role: 'clerk', status: 'active' },
      { store_id: STORE_B, role: 'clerk', status: 'active' },
    ],
  },
};

/** Builder encadenable para las SELECT del servicio (thenable al final). */
function fromChain(result: { data?: unknown; error?: unknown } = { data: [], error: null }) {
  const promise = Promise.resolve(result);
  const chain: Record<string, unknown> = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    or: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(() => promise),
    then: promise.then.bind(promise),
  };
  return chain as any;
}

/** Fila mínima de una solicitud (loadRequestState / listado). */
const REQ_ROW = (over: Record<string, unknown> = {}) => ({
  id: REQ_ID,
  store_id: STORE_A,
  status: 'draft',
  ...over,
});

const RPC_OK = {
  data: { status: 'success', request_id: REQ_ID, request_number: 'SM-000042-2026', items_count: 2 },
  error: null,
};

const FORM_INPUT = {
  storeId: STORE_A,
  fechaEmision: '2026-12-05',
  warehouseId: null,
  almacenNombre: 'Almacén Central',
  almacenCodigo: null,
  entidadCodigo: null,
  areaNombre: 'Taller PUERTOPADRE',
  areaCodigo: null,
  centroCosto: null,
  productionOrderId: null,
  notes: '',
  items: [{ productId: PROD_ID, quantity: 5 }],
} as const;

beforeEach(() => {
  h.rpcMock.mockReset();
  h.fromMock.mockReset();
});

// ─────────────────────────────────────────────────────────────────────────────
// Contratos (Zod)
// ─────────────────────────────────────────────────────────────────────────────

describe('solicitudes-materiales — contratos', () => {
  it('storeId es obligatorio y UUID; from/to con defaults de página históricos', () => {
    expect(() => listMaterialRequestsSchema.parse({ storeId: 'no-uuid' })).toThrow();
    const p = listMaterialRequestsSchema.parse({ storeId: STORE_A });
    expect(p.from).toBe(0);
    expect(p.to).toBe(MATERIAL_REQUESTS_PAGE_SIZE - 1); // 50/página como la vista
  });

  it('la página no puede exceder el tope de la puerta (200)', () => {
    expect(() =>
      listMaterialRequestsSchema.parse({ storeId: STORE_A, from: 0, to: 500 }),
    ).toThrow();
  });

  it('items: al menos 1 línea, cantidad > 0, fecha YYYY-MM-DD, área obligatoria', () => {
    expect(() => createMaterialRequestSchema.parse({ ...FORM_INPUT, items: [] })).toThrow();
    expect(() =>
      createMaterialRequestSchema.parse({ ...FORM_INPUT, items: [{ productId: PROD_ID, quantity: 0 }] }),
    ).toThrow();
    expect(() => createMaterialRequestSchema.parse({ ...FORM_INPUT, fechaEmision: '05/12/2026' })).toThrow();
    expect(() => createMaterialRequestSchema.parse({ ...FORM_INPUT, areaNombre: '   ' })).toThrow();
    expect(createMaterialRequestSchema.parse(FORM_INPUT).storeId).toBe(STORE_A);
  });

  it('reopen/void exigen motivo no vacío', () => {
    expect(() => reopenMaterialRequestSchema.parse({ storeId: STORE_A, reason: '  ' })).toThrow();
    expect(reopenMaterialRequestSchema.parse({ storeId: STORE_A, reason: 'Corrección' }).reason).toBe('Corrección');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Lecturas
// ─────────────────────────────────────────────────────────────────────────────

describe('solicitudes-materiales — listado', () => {
  it('403 ERR_UNAUTHORIZED con tienda manipulada (sin membresía) — jamás consulta', async () => {
    await expect(
      listMaterialRequests(materialRequestsCtx(h.session as any), { storeId: STORE_C }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('consulta histórica exacta: embeds + store_id + created_at DESC + range, hasMore = página llena', async () => {
    const fullPage = Array.from({ length: 50 }, (_, i) => REQ_ROW({ id: `id-${i}` }));
    const chain = fromChain({ data: fullPage, error: null });
    h.fromMock.mockReturnValueOnce(chain);
    const result = await listMaterialRequests(materialRequestsCtx(h.session as any), { storeId: STORE_A });
    expect(h.fromMock).toHaveBeenCalledWith('material_requests');
    expect(chain.select).toHaveBeenCalledTimes(1);
    expect(String(chain.select.mock.calls[0][0])).toContain('items:material_request_items(*)');
    expect(String(chain.select.mock.calls[0][0])).toContain('creator:profiles!fk_mr_created_by(full_name)');
    expect(chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
    expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(chain.range).toHaveBeenCalledWith(0, 49);
    expect(result.requests).toHaveLength(50);
    expect(result.hasMore).toBe(true);
  });

  it('página parcial → hasMore false (fin del «Cargar más»)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: [REQ_ROW()], error: null }));
    const result = await listMaterialRequests(materialRequestsCtx(h.session as any), { storeId: STORE_A });
    expect(result.hasMore).toBe(false);
  });

  it('ERR_QUERY si la consulta falla', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: null, error: { message: 'boom' } }));
    await expect(
      listMaterialRequests(materialRequestsCtx(h.session as any), { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_QUERY' });
  });
});

describe('solicitudes-materiales — form-data (catálogos del formulario)', () => {
  it('403 sin membresía', async () => {
    await expect(
      getFormData(materialRequestsCtx(h.session as any), { storeId: STORE_C }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('almacenes activos + OTs activas con los filtros/orden/límites históricos', async () => {
    const whChain = fromChain({ data: [{ id: 'w1', name: 'Almacén Central', code: 'AC' }], error: null });
    const poChain = fromChain({ data: [{ id: 'po1', order_number: 'OT-1', order_type: 'production', status: 'approved' }], error: null });
    h.fromMock.mockImplementationOnce(() => whChain).mockImplementationOnce(() => poChain);

    const result = await getFormData(materialRequestsCtx(h.session as any), { storeId: STORE_A });
    expect(h.fromMock).toHaveBeenNthCalledWith(1, 'warehouses');
    expect(whChain.eq).toHaveBeenCalledWith('store_id', STORE_A);
    expect(whChain.eq).toHaveBeenCalledWith('is_active', true);
    expect(whChain.order).toHaveBeenCalledWith('is_default', { ascending: false });
    expect(whChain.order).toHaveBeenCalledWith('name', { ascending: true });
    expect(h.fromMock).toHaveBeenNthCalledWith(2, 'production_orders');
    expect(poChain.in).toHaveBeenCalledWith('status', ['approved', 'in_progress', 'paused']);
    expect(poChain.limit).toHaveBeenCalledWith(50);
    expect(result.warehouses).toHaveLength(1);
    expect(result.productionOrders).toHaveLength(1);
  });
});

describe('solicitudes-materiales — búsqueda de productos del formulario', () => {
  it('403 sin membresía', async () => {
    await expect(
      searchFormProducts(materialRequestsCtx(h.session as any), { storeId: STORE_C, term: 'cemento' }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.fromMock).not.toHaveBeenCalled();
  });

  it('consulta histórica exacta: activos de la tienda, nombre/SKU, límite 6; término saneado', async () => {
    const chain = fromChain({ data: [{ id: PROD_ID, name: 'Cemento', sku: 'CEM', unit_of_measure: 'saco', stock_current: 10 }], error: null });
    h.fromMock.mockReturnValueOnce(chain);
    const result = await searchFormProducts(materialRequestsCtx(h.session as any), {
      storeId: STORE_A,
      term: 'cem%ento(1)',
    });
    expect(h.fromMock).toHaveBeenCalledWith('products');
    expect(chain.select).toHaveBeenCalledWith('id, name, sku, unit_of_measure, stock_current');
    expect(chain.eq).toHaveBeenCalledWith('store_id', STORE_A);
    expect(chain.eq).toHaveBeenCalledWith('is_active', true);
    // El término saneado viaja en el filtro or() — sin interpolación cruda.
    expect(String(chain.or.mock.calls[0][0])).not.toContain('%cem%ento(1)%');
    expect(chain.limit).toHaveBeenCalledWith(6);
    expect(result.products).toHaveLength(1);
  });

  it('término que queda vacío tras saneo → sin consulta', async () => {
    const result = await searchFormProducts(materialRequestsCtx(h.session as any), {
      storeId: STORE_A,
      term: '   (%)   ',
    });
    expect(h.fromMock).not.toHaveBeenCalled();
    expect(result.products).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Escrituras — create/update
// ─────────────────────────────────────────────────────────────────────────────

describe('solicitudes-materiales — create (borrador)', () => {
  it('403 sin membresía → la RPC jamás se invoca', async () => {
    await expect(
      createMaterialRequest(materialRequestsCtx(h.session as any), { ...FORM_INPUT, storeId: STORE_C }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('invoca la RPC canónica con argumentos snake_case exactos y p_user_id null (actor auth.uid())', async () => {
    h.rpcMock.mockResolvedValueOnce(RPC_OK);
    const result = await createMaterialRequest(materialRequestsCtx(h.session as any), {
      ...FORM_INPUT,
      idempotencyKey: 'sm_1765000000_abc12345',
    });
    expect(h.rpcMock).toHaveBeenCalledWith('create_material_request', {
      p_store_id: STORE_A,
      p_fecha_emision: '2026-12-05',
      p_warehouse_id: null,
      p_almacen_nombre: 'Almacén Central',
      p_almacen_codigo: null,
      p_entidad_codigo: null,
      p_area_nombre: 'Taller PUERTOPADRE',
      p_area_codigo: null,
      p_centro_costo: null,
      p_production_order_id: null,
      p_notes: '',
      p_items: [{ product_id: PROD_ID, quantity: 5 }],
      p_idempotency_key: 'sm_1765000000_abc12345',
      p_user_id: null,
    });
    expect(result.request_number).toBe('SM-000042-2026');
  });

  it('ERR_CONTRACT si la RPC devuelve una respuesta malformada', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: { status: 'success' }, error: null }); // sin request_id/request_number
    await expect(
      createMaterialRequest(materialRequestsCtx(h.session as any), { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 500, code: 'ERR_CONTRACT' });
  });

  it('mapea el rechazo temporal del gate de la RPC: ERR_FUTURE_DATED_DOCUMENT → 422', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_FUTURE_DATED_DOCUMENT' } });
    await expect(
      createMaterialRequest(materialRequestsCtx(h.session as any), { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 422, code: 'ERR_FUTURE_DATED_DOCUMENT' });
  });

  it('mapea ERR_PRODUCT_NOT_FOUND → 404 y ERR_UNAUTHORIZED → 403 (mensaje íntegro)', async () => {
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_PRODUCT_NOT_FOUND: x' } });
    await expect(
      createMaterialRequest(materialRequestsCtx(h.session as any), { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_PRODUCT_NOT_FOUND' });

    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_UNAUTHORIZED' } });
    await expect(
      createMaterialRequest(materialRequestsCtx(h.session as any), { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
  });
});

describe('solicitudes-materiales — update (solo borrador)', () => {
  it('404 si la solicitud no es visible (inexistente o de otra tienda — RLS no revela existencia)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: null, error: null }));
    await expect(
      updateMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_REQUEST_NOT_FOUND' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('403 si el storeId del navegador apunta a otra tienda (el documento manda)', async () => {
    // El usuario SÍ tiene acceso a STORE_B, pero la solicitud es de STORE_A.
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ store_id: STORE_A }), error: null }));
    await expect(
      updateMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { ...FORM_INPUT, storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_UNAUTHORIZED' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('409 ERR_NOT_DRAFT si el estado ya no es borrador (edición tras envío — concurrencia)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'in_review' }), error: null }));
    await expect(
      updateMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_DRAFT' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('invoca la RPC con p_request_id y los argumentos del formulario', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'draft' }), error: null }));
    h.rpcMock.mockResolvedValueOnce(RPC_OK);
    await updateMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { ...FORM_INPUT });
    const [rpcName, params] = h.rpcMock.mock.calls[0];
    expect(rpcName).toBe('update_material_request');
    expect(params.p_request_id).toBe(REQ_ID);
    expect(params.p_user_id).toBeNull();
    expect(params.p_items).toEqual([{ product_id: PROD_ID, quantity: 5 }]);
  });

  it('la RPC sigue siendo la barrera: ERR_NOT_DRAFT post-lock → 409 (carrera entre pre-check y RPC)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'draft' }), error: null }));
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'ERR_NOT_DRAFT: solo se pueden editar solicitudes en borrador (estado actual: in_review)' },
    });
    await expect(
      updateMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { ...FORM_INPUT }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_DRAFT' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Transiciones — submit / confirm / reopen / void
// ─────────────────────────────────────────────────────────────────────────────

describe('solicitudes-materiales — submit (draft → in_review)', () => {
  it('409 ERR_NOT_DRAFT si ya fue enviada (doble envío / reintento por timeout)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'in_review' }), error: null }));
    await expect(
      submitMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_DRAFT' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('invoca submit_material_request con {p_request_id, p_user_id: null}', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'draft' }), error: null }));
    h.rpcMock.mockResolvedValueOnce(RPC_OK);
    await submitMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_A });
    expect(h.rpcMock).toHaveBeenCalledWith('submit_material_request', {
      p_request_id: REQ_ID,
      p_user_id: null,
    });
  });
});

describe('solicitudes-materiales — confirm (in_review → confirmed, dato 7)', () => {
  it('403 ERR_CONFIRM_ROLE_REQUIRED para membresía básica (clerk) — rol documentado refrendado server-side', async () => {
    // clerk en AMBAS tiendas: la brecha histórica del llamada-directa-RPC se cierra.
    await expect(
      confirmMaterialRequest(materialRequestsCtx(sessionClerkBoth as any), REQ_ID, { storeId: STORE_A }),
    ).rejects.toMatchObject({ status: 403, code: 'ERR_CONFIRM_ROLE_REQUIRED' });
    expect(h.fromMock).not.toHaveBeenCalled();
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('manager de la tienda puede confirmar; RPC con {p_request_id, p_user_id: null}', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ store_id: STORE_B, status: 'in_review' }), error: null }));
    h.rpcMock.mockResolvedValueOnce(RPC_OK);
    await confirmMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_B });
    expect(h.rpcMock).toHaveBeenCalledWith('confirm_material_request', {
      p_request_id: REQ_ID,
      p_user_id: null,
    });
  });

  it('409 ERR_NOT_IN_REVIEW en doble confirmación (idempotencia por guard de estado)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ store_id: STORE_B, status: 'confirmed' }), error: null }));
    await expect(
      confirmMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_IN_REVIEW' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('409 también cuando la carrera la detecta la RPC post-lock', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ store_id: STORE_B, status: 'in_review' }), error: null }));
    h.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'ERR_NOT_IN_REVIEW: solo se pueden confirmar solicitudes en revisión (estado actual: confirmed)' },
    });
    await expect(
      confirmMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_IN_REVIEW' });
  });

  it('404 si la solicitud pertenece a una tienda sin membresía (requestId manipulado)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: null, error: null })); // RLS la oculta
    await expect(
      confirmMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_B }),
    ).rejects.toMatchObject({ status: 404, code: 'ERR_REQUEST_NOT_FOUND' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });
});

describe('solicitudes-materiales — reopen (in_review → draft)', () => {
  it('409 si no está en revisión', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'draft' }), error: null }));
    await expect(
      reopenMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_A, reason: 'Corregir área' }),
    ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_IN_REVIEW' });
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('invoca reopen_material_request con el motivo', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'in_review' }), error: null }));
    h.rpcMock.mockResolvedValueOnce(RPC_OK);
    await reopenMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, {
      storeId: STORE_A,
      reason: 'Corregir área',
    });
    expect(h.rpcMock).toHaveBeenCalledWith('reopen_material_request', {
      p_request_id: REQ_ID,
      p_reason: 'Corregir área',
      p_user_id: null,
    });
  });

  it('ERR_REASON_REQUIRED de la RPC → 400 (motivo vacío bypassa el contrato)', async () => {
    h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status: 'in_review' }), error: null }));
    h.rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'ERR_REASON_REQUIRED' } });
    await expect(
      reopenMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_A, reason: 'x' }),
    ).rejects.toMatchObject({ status: 400, code: 'ERR_REASON_REQUIRED' });
  });
});

describe('solicitudes-materiales — void (draft|in_review → voided)', () => {
  it('409 ERR_NOT_VOIDABLE si ya está confirmada o anulada (terminal)', async () => {
    for (const status of ['confirmed', 'voided']) {
      h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status }), error: null }));
      await expect(
        voidMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, { storeId: STORE_A, reason: 'Duplicada' }),
      ).rejects.toMatchObject({ status: 409, code: 'ERR_NOT_VOIDABLE' });
    }
    expect(h.rpcMock).not.toHaveBeenCalled();
  });

  it('invoca void_material_request con el motivo (desde draft y desde in_review)', async () => {
    for (const status of ['draft', 'in_review']) {
      h.rpcMock.mockClear();
      h.fromMock.mockReturnValueOnce(fromChain({ data: REQ_ROW({ status }), error: null }));
      h.rpcMock.mockResolvedValueOnce(RPC_OK);
      await voidMaterialRequest(materialRequestsCtx(h.session as any), REQ_ID, {
        storeId: STORE_A,
        reason: 'Duplicada',
      });
      expect(h.rpcMock).toHaveBeenCalledWith('void_material_request', {
        p_request_id: REQ_ID,
        p_reason: 'Duplicada',
        p_user_id: null,
      });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// http.ts — códigos estables
// ─────────────────────────────────────────────────────────────────────────────

describe('solicitudes-materiales — http.ts', () => {
  it('MaterialRequestsError → status + code', async () => {
    const e = new MaterialRequestsError(403, 'ERR_CONFIRM_ROLE_REQUIRED', 'Sin nivel de autorización');
    const res = materialRequestsErrorResponse(e);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('ERR_CONFIRM_ROLE_REQUIRED');
  });

  it('ZodError → 400 ERR_VALIDATION con detalles', () => {
    const parsed = createMaterialRequestSchema.safeParse({ storeId: 'x' });
    expect(parsed.success).toBe(false);
    const res = materialRequestsErrorResponse(parsed.success ? undefined : parsed.error);
    expect(res.status).toBe(400);
  });

  it('error desconocido → 500 ERR_INTERNAL', async () => {
    const res = materialRequestsErrorResponse(new Error('inesperado'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe('ERR_INTERNAL');
  });
});
