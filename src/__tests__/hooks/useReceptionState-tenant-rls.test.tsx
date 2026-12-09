/**
 * Test de regresión — MISIÓN RECEPCIONES (2026-10-27): alta transaccional,
 * verificación de catálogo en alta manual, clasificación de errores y
 * eliminación de borrador.
 *
 * Historia: RLS-FIX (tenant_id en alta manual client-side) — esa
 * responsabilidad pasó al SERVIDOR (register_reception resuelve el tenant
 * fail-closed dentro de su transacción, migración 20261027180000). El
 * cliente YA NO inserta productos: cada item nuevo viaja con su objeto
 * new_product embebido en p_items y la RPC crea producto + recepción +
 * líneas + stock atómicamente (sin huérfanos).
 *
 * Escenarios:
 *  1. executeSubmit NO inserta products client-side y envía new_product
 *     embebido (transaccional server-side).
 *  2. ERR_INVOICE_DUPLICATE (factura duplicada) → mensaje de FACTURA
 *     (defecto D-B: antes todo 23505 se reportaba como "SKU ya existe").
 *  3. ERR_SKU_EXISTS (SKU ya en catálogo) → mensaje con el SKU y guía a
 *     seleccionar el existente (defecto D-A).
 *  4. Error RLS (42501) clasificado sin exponer detalles del motor.
 *  5. 23505 residual sobre idx_receipts_store_reference_doc → mensaje de
 *     factura (carrera real: la RPC ya valida antes del INSERT).
 *  6. Fallo de register_reception → sin rollback client-side (la transacción
 *     del servidor revirtió todo) y el item permanece para reintento.
 *  7. Guard anti re-entrada: doble invocación → 1 sola llamada RPC.
 *  8. Éxito: limpia borrador localStorage y muestra comprobante.
 *  9. Alta manual con SKU existente en catálogo → BLOQUEA y guía a
 *     seleccionar el existente (no agrega item nuevo).
 * 10. Alta manual con SKU inexistente → agrega item is_new (normal).
 * 11. handleDiscardDraft: elimina el borrador localStorage + reset completo.
 * 12. hasDraftContent refleja la presencia de datos del borrador.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

// ── Mocks hoisted (compartidos con las factories de vi.mock) ──────────
const h = vi.hoisted(() => ({
  fromMock: vi.fn(),
  rpcMock: vi.fn(),
  registerMock: vi.fn(),
  savePendingMock: vi.fn(),
  confirmPendingMock: vi.fn(),
  logReceptionMock: vi.fn(),
  // PILOT-010: la resolución del importador corre por la puerta del dominio
  // (resolveImportRowsViaGateway) — ya NO es supabase.rpc directa.
  resolveGatewayMock: vi.fn(),
  userHolder: { current: null as any },
}));

vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: h.fromMock, rpc: h.rpcMock },
}));

// PILOT-010 (Línea A): el escritor canónico (resolve_reception_import_rows)
// se invoca por la puerta /api/inventory/receptions/import-resolve.
vi.mock('@/lib/receptions/import-resolve-client', () => ({
  resolveImportRowsViaGateway: h.resolveGatewayMock,
}));

// CP-LOG-UNIFICATION-001: useReceptionState ahora consume useAuthStore con
// SELECTORES (token para /api/payments, activeStoreId para useStoreRates).
// El mock debe llamar al selector sobre un estado ESTABLE — devolver un
// objeto literal nuevo por llamada cambiaba la identidad de `token` en cada
// render y el useEffect [refetch] de useStoreRates entraba en un bucle
// fetch/setLoading infinito (OOM del worker en CI local).
vi.mock('@/store', () => ({
  useAuthStore: (selector?: any) => {
    const st = { user: h.userHolder.current, token: 'test-token' };
    return selector ? selector(st) : st;
  },
  useUIStore: () => ({ setCurrentView: vi.fn() }),
}));

vi.mock('@/hooks/api/useInventory', () => ({
  useInventory: () => ({ data: undefined, isLoading: false, refetch: vi.fn() }),
  useRegisterReception: () => ({ mutateAsync: h.registerMock, isPending: false }),
}));

// CP-LOG-UNIFICATION-001 §2.1: la búsqueda del modal manual vive en
// useReceptionCatalogSearch (react-query) — se ejercita REAL con el
// QueryClientProvider del wrapper; el rpcMock por defecto ya responde
// { data: null } → página vacía (contrato del hook).

vi.mock('@/hooks/api/useReceptions', () => ({
  useSavePendingReception: () => ({ mutateAsync: h.savePendingMock, isPending: false }),
  useConfirmPendingReception: () => ({ mutateAsync: h.confirmPendingMock, isPending: false }),
}));

vi.mock('@/hooks/api/useGlobalOperationDate', () => ({
  useGlobalOperationDate: () => ({ data: null }),
  validateOperationDate: () => ({ valid: true }),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));


import { toast } from 'sonner';
import { useReceptionState } from '@/components/views/terminal/views/inventory/useReceptionState';
import { UserFactory } from '@/contracts/user';

// ── Fixtures ────────────────────────────────────────────────
const TENANT_A = '11111111-1111-1111-1111-111111111111';
const STORE_A = '5e6fe821-5465-48b1-b3f1-3aa3182edc38'; // ENERVIDA-VITALLCONS (staging)
const USER_A = '22222222-2222-2222-2222-222222222222';

function setupUser() {
  h.userHolder.current = UserFactory.create({
    id: USER_A,
    email: 'admin@costpro.com',
    fullName: 'Operador Test',
    role: 'admin',
    roles: ['admin'],
    storeId: STORE_A,
    activeStoreId: STORE_A,
  });
}

/** Resultado de la consulta de SKU contra el catálogo (alta manual). */
let catalogSkuRows: any[];

function installSupabaseMocks() {
  h.fromMock.mockImplementation((table: string) => {
    if (table === 'stores') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: { tenant_id: TENANT_A }, error: null }),
          }),
        }),
      };
    }
    if (table === 'products') {
      return {
        // MISIÓN RECEPCIONES: consulta de verificación de SKU del alta manual
        select: () => ({
          eq: () => ({
            ilike: () => ({
              limit: () => Promise.resolve({ data: catalogSkuRows, error: null }),
            }),
          }),
        }),
        // PILOT-010 (FIX-04): la actualización de precio ya NO ocurre en el
        // navegador (la RPC la aplica transaccional). El update del mock
        // queda como centinela: si ALGUNA regresión lo invoca, el espía de
        // los tests lo detecta (fromMock con products + update).
        update: () => {
          throw new Error('PILOT-010: products.update desde el navegador está PROHIBIDO (FIX-04 transaccional en la RPC)');
        },
      };
    }
    throw new Error(`tabla no mockeada en test: ${table}`);
  });
}

function renderReception() {
  // CP-LOG-UNIFICATION-001: useReceptionState consume react-query (búsqueda
  // de catálogo) → wrapper con QueryClient real (patrón de la casa,
  // retry: false para que los errores lleguen al hook sin reintentos).
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderHook(() => useReceptionState({}), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

/** Agrega un item manual esperando la verificación de catálogo (async). */
async function addManualItemViaHook(result: any, sku: string, name: string) {
  act(() => { result.current.handleOpenForm(); });
  act(() => { result.current.setManualName(name); });
  act(() => { result.current.setManualSku(sku); });
  await act(async () => { await result.current.handleAddManualProduct(); });
}

/** Configura el formulario con los datos obligatorios y un item manual. */
async function prepareSubmittableReception(result: any, sku = 'SKU-OK-1', name = 'Producto OK') {
  await addManualItemViaHook(result, sku, name);
  act(() => { result.current.setSupplier('Proveedor Test'); });
  act(() => { result.current.setInvoiceNumber('FAC-TEST-1'); });
}

describe('useReceptionState — MISIÓN RECEPCIONES: alta transaccional + borradores', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    catalogSkuRows = [];
    setupUser();
    installSupabaseMocks();
    // CP-LOG-RECEPTION-...-001: executeSubmit resuelve los items nuevos con el
    // escritor canónico ANTES de register_reception. Default del mock: la
    // tienda NO está conectada al Catálogo Maestro → resolve devuelve
    // new_local para todas las filas (sin escrituras) y el flujo legacy
    // (new_product embebido en p_items) se conserva — exactamente el contrato
    // que estos tests de regresión ejercitan.
    // PILOT-010: el resolve ahora va por la PUERTA (misma respuesta de la RPC,
    // sin el envoltorio {data,error} de supabase-js).
    h.rpcMock.mockReset();
    h.rpcMock.mockImplementation((name: string, _params: any) => {
      if (name === 'classify_reception_import_rows') {
        return Promise.resolve({ data: { catalog_connected: false, rows: [], summary: {} }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });
    h.resolveGatewayMock.mockReset();
    h.resolveGatewayMock.mockImplementation((params: { rows: any[] }) => {
      const rows = (params?.rows ?? []) as any[];
      return Promise.resolve({
        status: 'success',
        catalog_connected: false,
        results: rows.map((r: any, i: number) => ({
          index: i + 1, sku: r.sku, status: 'new_local',
          action: 'legacy_register_reception', product_id: null, reasons: [],
        })),
        summary: {
          identified: 0, masters_created: 0, masters_reactivated: 0,
          locals_created: 0, locals_activated: 0, blocked: 0,
          valid_lines: rows.length,
        },
      });
    });
    h.registerMock.mockReset();
    h.registerMock.mockResolvedValue('REC-TEST-1');
    h.logReceptionMock.mockReset();
    h.logReceptionMock.mockResolvedValue(undefined);
    localStorage.clear();
  });

  it('1 · executeSubmit envía new_product embebido y NO inserta products client-side', async () => {
    const { result } = renderReception();
    await prepareSubmittableReception(result);

    await act(async () => { await result.current.executeSubmit(); });

    // La llamada RPC es lo único que toca el servidor: transaccional.
    expect(h.registerMock).toHaveBeenCalledTimes(1);
    const rpcArgs = h.registerMock.mock.calls[0][0];
    expect(rpcArgs.p_store_id).toBe(STORE_A);
    expect(rpcArgs.p_supplier).toBe('Proveedor Test');
    expect(rpcArgs.p_invoice_number).toBe('FAC-TEST-1');
    // Item nuevo SIN product_id, CON su declaración de producto nuevo.
    expect(rpcArgs.p_items).toHaveLength(1);
    expect(rpcArgs.p_items[0].product_id).toBeNull();
    expect(rpcArgs.p_items[0].new_product).toMatchObject({
      sku: 'SKU-OK-1',
      name: 'Producto OK',
      is_complete: false,
    });
    // Estado final: comprobante visible y form limpio.
    expect(result.current.successData.open).toBe(true);
    expect(result.current.successData.receiptId).toBe('REC-TEST-1');
    expect(result.current.successData.newProductsCount).toBe(1);
    expect(result.current.items).toHaveLength(0);
  });

  it('2 · ERR_INVOICE_DUPLICATE (factura duplicada) → mensaje de FACTURA, no de SKU', async () => {
    h.registerMock.mockRejectedValueOnce(
      new Error('ERR_INVOICE_DUPLICATE: el número de factura "FAC-TEST-1" ya existe en esta tienda. Usa un número distinto.')
    );
    const { result } = renderReception();
    await prepareSubmittableReception(result);

    await act(async () => { await result.current.executeSubmit(); });

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('número de factura "FAC-TEST-1" ya existe'),
      expect.anything()
    );
    const shown = (toast.error as any).mock.calls.map((c: any[]) => String(c[0])).join(' | ');
    expect(shown).not.toContain('Uno de los SKU ya existe');
  });

  it('3 · ERR_SKU_EXISTS → mensaje con el SKU y guía a seleccionar el existente', async () => {
    h.registerMock.mockRejectedValueOnce(
      new Error('ERR_SKU_EXISTS: el SKU "186" ya existe en el catálogo de esta tienda. Selecciona el producto existente en lugar de crearlo de nuevo.')
    );
    const { result } = renderReception();
    await prepareSubmittableReception(result, '186', 'Panel Ronma');

    await act(async () => { await result.current.executeSubmit(); });

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('El SKU "186" ya existe en el catálogo'),
      expect.anything()
    );
    const shown = (toast.error as any).mock.calls.map((c: any[]) => String(c[0])).join(' | ');
    expect(shown).toContain('selecciónalo desde el buscador');
  });

  it('4 · clasifica error RLS (42501) sin exponer detalles internos de PostgreSQL', async () => {
    const err: any = new Error('new row violates row-level security policy for table "receipts"');
    err.code = '42501';
    h.registerMock.mockRejectedValueOnce(err);
    const { result } = renderReception();
    await prepareSubmittableReception(result);

    await act(async () => { await result.current.executeSubmit(); });

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('Permisos insuficientes'),
      expect.anything()
    );
    const shown = (toast.error as any).mock.calls.map((c: any[]) => String(c[0])).join(' | ');
    expect(shown).not.toContain('violates row-level');
    expect(shown).not.toContain('42501');
  });

  it('5 · 23505 residual sobre reference_doc → mensaje de factura (carrera real)', async () => {
    const err: any = new Error('duplicate key value violates unique constraint "idx_receipts_store_reference_doc"');
    err.code = '23505';
    h.registerMock.mockRejectedValueOnce(err);
    const { result } = renderReception();
    await prepareSubmittableReception(result);

    await act(async () => { await result.current.executeSubmit(); });

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('número de factura "FAC-TEST-1" ya existe'),
      expect.anything()
    );
  });

  it('6 · fallo de register_reception → sin rollback client-side; item permanece para reintento', async () => {
    h.registerMock.mockRejectedValueOnce(new Error('ERR_BACKDATED_DOCUMENT'));
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-RB-1', 'Producto rollback');

    await act(async () => { await result.current.executeSubmit(); });

    // La transacción del servidor revirtió TODO (producto incluido): no hay
    // limpieza client-side que hacer — el contrato new_product es atómico.
    expect(h.registerMock).toHaveBeenCalledTimes(1);
    // El item permanece en el formulario para que el usuario corrija y reintente.
    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0].sku).toBe('SKU-RB-1');
    expect(result.current.items[0].is_new).toBe(true);
    // El borrador local se conserva (no se perdió el trabajo).
    expect(localStorage.getItem(`reception-draft-${STORE_A}`)).not.toBeNull();
  });

  it('7 · guard anti re-entrada: doble invocación concurrente de executeSubmit → 1 sola llamada RPC', async () => {
    let resolveRpc!: (v: any) => void;
    h.registerMock.mockImplementationOnce(() => new Promise(resolve => { resolveRpc = resolve; }));
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-DOUBLE', 'Producto doble');

    let first!: Promise<void>;
    act(() => { first = result.current.executeSubmit().then(() => {}); });
    // Segunda invocación mientras la primera está en curso → ignorada por el guard.
    act(() => { result.current.executeSubmit(); });

    await act(async () => {
      // CP-LOG-RECEPTION-...-001: executeSubmit ahora AWAITA el resolve
      // canónico antes de register_reception — el deferred del registerMock
      // se arma unas vueltas de microtask más tarde. Flush determinista:
      for (let i = 0; i < 100 && typeof resolveRpc !== 'function'; i++) {
        await Promise.resolve();
      }
      resolveRpc('REC-DOUBLE');
      await first;
    });

    expect(h.registerMock).toHaveBeenCalledTimes(1); // una sola recepción
  });

  it('8 · éxito: limpia el borrador (items vacíos) y muestra comprobante', async () => {
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-CLEAN', 'Producto limpio');

    await act(async () => { await result.current.executeSubmit(); });

    expect(result.current.items).toHaveLength(0);
    expect(result.current.supplier).toBe('');
    expect(result.current.invoiceNumber).toBe('');
    expect(result.current.successData.open).toBe(true);
    expect(result.current.successData.receiptId).toBe('REC-TEST-1');
    expect(result.current.successData.newProductsCount).toBe(1);
    // Borrador persistente eliminado tras el registro.
    expect(localStorage.getItem(`reception-draft-${STORE_A}`)).toBeNull();
  });

  it('9 · alta manual con SKU EXISTENTE en catálogo → bloquea y guía al existente (defecto D-A)', async () => {
    catalogSkuRows = [
      { id: 'prod-existing-186', sku: '186', name: 'Panel Ronma', cost_price: 1, price: 190, unit_of_measure: 'unidad' },
    ];
    const { result } = renderReception();
    await addManualItemViaHook(result, '186', 'Panel Ronma');

    // NO se agregó como nuevo: el catálogo ya lo tiene.
    expect(result.current.items).toHaveLength(0);
    // Se guió al usuario con el toast informativo y la selección del existente.
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining('El SKU "186" ya existe en el catálogo'),
      expect.anything()
    );
    expect(result.current.selectedProductId).toBe('prod-existing-186');
    // La búsqueda quedó apuntando al SKU para que el panel de confirmación
    // cargue los datos reales del producto existente.
    expect(result.current.addItemSearch).toBe('186');
  });

  it('10 · alta manual con SKU NO existente → agrega item is_new normalmente', async () => {
    catalogSkuRows = [];
    const { result } = renderReception();
    await addManualItemViaHook(result, 'SKU-LIBRE-7', 'Producto realmente nuevo');

    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0]).toMatchObject({
      sku: 'SKU-LIBRE-7',
      name: 'Producto realmente nuevo',
      is_new: true,
      product_id: null,
    });
  });

  it('11 · handleDiscardDraft: elimina el borrador localStorage y resetea el formulario', async () => {
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-DISCARD', 'Producto a descartar');
    expect(result.current.hasDraftContent).toBe(true);
    expect(localStorage.getItem(`reception-draft-${STORE_A}`)).not.toBeNull();

    act(() => { result.current.handleDiscardDraft(); });

    expect(localStorage.getItem(`reception-draft-${STORE_A}`)).toBeNull();
    expect(result.current.items).toHaveLength(0);
    expect(result.current.supplier).toBe('');
    expect(result.current.invoiceNumber).toBe('');
    expect(result.current.notes).toBe('');
    expect(result.current.hasDraftContent).toBe(false);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('Borrador eliminado')
    );
  });

  it('12 · hasDraftContent: false con formulario vacío, true con cualquier dato', async () => {
    const { result } = renderReception();
    expect(result.current.hasDraftContent).toBe(false);

    act(() => { result.current.setSupplier('Alguien'); });
    expect(result.current.hasDraftContent).toBe(true);

    act(() => { result.current.handleDiscardDraft(); });
    expect(result.current.hasDraftContent).toBe(false);
  });

  // ── PILOT-010 (Línea A) — FIX-04 transaccional por la puerta ──────────

  it('13 · PILOT-010: la resolución de items nuevos va por la PUERTA (import-resolve), no por supabase.rpc', async () => {
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-DOOR-1', 'Producto por la puerta');

    await act(async () => { await result.current.executeSubmit(); });

    // El escritor canónico se invoca EXACTAMENTE una vez por la puerta…
    expect(h.resolveGatewayMock).toHaveBeenCalledTimes(1);
    const gwArgs = h.resolveGatewayMock.mock.calls[0][0];
    expect(gwArgs.storeId).toBe(STORE_A);
    expect(gwArgs.confirmReactivation).toEqual([]);
    expect(gwArgs.rows).toHaveLength(1);
    expect(gwArgs.rows[0]).toMatchObject({ sku: 'SKU-DOOR-1', name: 'Producto por la puerta' });
    // …y NINGUNA llamada RPC directa a resolve_reception_import_rows queda.
    const rpcNames = h.rpcMock.mock.calls.map((c: any[]) => String(c[0]));
    expect(rpcNames).not.toContain('resolve_reception_import_rows');
  });

  it('14 · PILOT-010: item existente con update_price → flag update_price:true viaja a register_reception y NO hay products.update del navegador', async () => {
    // Producto EXISTENTE (is_new=false, product_id presente) con precio
    // confirmado: el flag viaja en p_items; la ACTUALIZACIÓN la aplica la RPC
    // dentro de su transacción (el navegador ya no toca products.price).
    // Camino REAL: catálogo (get_products_for_reception) → handleAddItem con
    // precio de venta distinto al del catálogo (dispara shouldUpdatePrice).
    h.resolveGatewayMock.mockResolvedValue({ status: 'success', catalog_connected: false, results: [], summary: {} });
    h.rpcMock.mockImplementation((name: string) => {
      if (name === 'get_products_for_reception') {
        return Promise.resolve({
          data: [{
            id: 'prod-existing-186', name: 'Panel Ronma', sku: '186', barcode: '',
            cost_price: 100, price: 190, unit_of_measure: 'unidad',
            stock_current: 10, min_stock: 1, is_active: true, category: null,
            source: 'local', master_product_id: null, total_count: 1,
          }],
          error: null,
        });
      }
      if (name === 'classify_reception_import_rows') {
        return Promise.resolve({ data: { catalog_connected: false, rows: [], summary: {} }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { result } = renderReception();
    // Esperar a que la búsqueda del catálogo cargue el producto (react-query).
    await act(async () => {
      for (let i = 0; i < 50; i++) await Promise.resolve();
    });

    act(() => { result.current.setSelectedProductId('prod-existing-186'); });
    act(() => { result.current.setNewQuantity(2); });
    act(() => { result.current.setNewUnitCost(100); });
    // Precio de venta NUEVO (250) ≠ precio del catálogo (190) → shouldUpdatePrice.
    act(() => { result.current.setNewSalePrice(250); });
    await act(async () => { await result.current.handleAddItem(); });

    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0]).toMatchObject({ product_id: 'prod-existing-186', is_new: false, update_price: true });

    act(() => { result.current.setSupplier('Proveedor Test'); });
    act(() => { result.current.setInvoiceNumber('FAC-PRICE-1'); });

    await act(async () => { await result.current.executeSubmit(); });

    expect(h.registerMock).toHaveBeenCalledTimes(1);
    const rpcArgs = h.registerMock.mock.calls[0][0];
    const priced = rpcArgs.p_items.find((i: any) => i.sku === '186');
    expect(priced).toBeDefined();
    expect(priced.update_price).toBe(true);
    expect(priced.sale_price).toBe(250);
    // Centinela del mock products.update: si ALGUNA regresión reintrodujera
    // la escritura client-side de precios, lanzaría y el toast.error la
    // delataría (además de romper el flujo).
    const errorShown = (toast.error as any).mock.calls.map((c: any[]) => String(c[0])).join(' | ');
    expect(errorShown).not.toContain('PROHIBIDO');
    // El mensaje de éxito conserva el conteo de precios actualizados (UX).
    const successShown = (toast.success as any).mock.calls.map((c: any[]) => String(c[0])).join(' | ');
    expect(successShown).toContain('1 precio(s) actualizado(s)');
  });

  it('15 · PILOT-010: item con update_price pero SIN product_id (nuevo) → el flag NO viaja (la RPC solo lo aplica a existentes)', async () => {
    const { result } = renderReception();
    await prepareSubmittableReception(result, 'SKU-NEW-NP', 'Producto nuevo sin price-flag');
    // Fuerza update_price en un item NUEVO (escenario defensivo): el mapping
    // del navegador lo excluye (sin product_id no hay precio que actualizar —
    // el new_product ya nace con su precio).
    await act(async () => {
      const items = (result.current as any).items as any[];
      if (items.length > 0) items[0].update_price = true;
    });

    await act(async () => { await result.current.executeSubmit(); });

    const rpcArgs = h.registerMock.mock.calls[0][0];
    expect(rpcArgs.p_items[0].update_price).toBeUndefined();
    expect(rpcArgs.p_items[0].new_product).toBeDefined();
  });
});
