/**
 * CP-CAT-MAESTRO-002 — Fase 3/4: GC de imágenes condicionado a referencias vivas.
 * ACTUALIZADO PILOT-007: la lógica de upload/GC vive AHORA en la PUERTA
 * (src/server/productos/service.ts · uploadProductImage) — el cliente delega.
 *
 * uploadProductImage eliminaba SIEMPRE el archivo anterior tras un reemplazo.
 * Con imágenes compartidas (maestro + tiendas conectadas apuntando al mismo
 * objeto del bucket), ese borrado rompía referencias ajenas. Ahora:
 *  · Referencias vivas (products.image_url o master_products.image_path) ⇒
 *    el archivo se conserva.
 *  · Sin referencias ⇒ se limpia (comportamiento de higiene anterior).
 *  · Verificación no ejecutable ⇒ se conserva (fail-safe).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const uploadMock = vi.fn();
const removeMock = vi.fn();

type CountResult = { count: number | null; error: { message: string } | null };

let productsRefCount: CountResult;
let masterRefCount: CountResult;

const PRODUCT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const STORE_ID = '5e6fe821-5465-48b1-b3f1-3aa3182edc38';
const PREV_FILE = `${PRODUCT_ID}-old.webp`;
let prevImageUrl: string | null = PREV_FILE;
let masterProductId: string | null = null;

vi.mock('@/lib/roles', () => ({
  canViewStore: () => true,
}));

vi.mock('@/lib/supabase-session', () => ({
  getSupabaseForSession: () => dbMock,
}));

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

/**
 * Builder thenable encadenable que imita el query builder del cliente para
 * las lecturas/updates de products y los conteos de GC:
 *  · select('…')…maybeSingle()          → { data, error } (lectura previa)
 *  · select('id', {count,head})         → awaitable con { count, error } (GC)
 *  · update(…)…eq(…)                    → { error: null }
 */
const dbMock: Record<string, unknown> = {
  from: (table: string) => makeBuilder(table),
  storage: {
    from: () => ({
      upload: uploadMock,
      remove: removeMock,
    }),
  },
};

function makeBuilder(table: string) {
  const state: { count: number | null; error: { message: string } | null; selectArg?: string; hasCountOpts?: boolean; updated?: boolean } = { count: null, error: null };
  const resolveNow = (): CountResult => (table === 'products' ? productsRefCount : masterRefCount);
  const builder: Record<string, unknown> = {
    select: vi.fn((arg?: string, opts?: { count?: string }) => {
      state.selectArg = arg;
      state.hasCountOpts = !!opts && typeof opts.count === 'string';
      return builder;
    }),
    eq: vi.fn(() => builder),
    update: vi.fn(() => { state.updated = true; return builder; }),
    maybeSingle: vi.fn(async () => ({
      data:
        table === 'products'
          ? { store_id: STORE_ID, master_product_id: masterProductId, image_url: prevImageUrl, price: 100, cost_price: 50, precio_empresa: null, fc_auto_enabled: true }
          : null,
      error: null,
    })),
    then(onFul: (r: CountResult) => void, onRej?: (e: unknown) => void) {
      // Lectura previa (select sin count opts) ⇒ { data, error }
      if (state.selectArg && !state.hasCountOpts && !state.updated) {
        return Promise.resolve({ data: null, error: null }).then(onFul as never, onRej);
      }
      // UPDATE…eq() ⇒ { error: null }
      if (state.updated) {
        return Promise.resolve({ error: null }).then(onFul as never, onRej);
      }
      // Conteo de referencias (select('id', {count:'exact', head:true})) ⇒ { count, error }
      return Promise.resolve(resolveNow()).then(onFul, onRej);
    },
  };
  return builder;
}

import { uploadProductImage, productosCtx } from '@/server/productos/service';

const session = {
  user: { id: '11111111-2222-4333-8444-555555555555', email: 'test@test', role: 'admin', storeIds: [STORE_ID] },
  token: 'jwt-test',
} as never;

function makeFile(name = 'nueva.webp'): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/webp' });
}

beforeEach(() => {
  vi.clearAllMocks();
  uploadMock.mockResolvedValue({ data: { path: 'x' }, error: null });
  removeMock.mockResolvedValue({ data: [], error: null });
  productsRefCount = { count: 0, error: null };
  masterRefCount = { count: 0, error: null };
  prevImageUrl = PREV_FILE;
  masterProductId = null;
});

describe('PILOT-007 — uploadProductImage (PUERTA): GC condicionado a referencias vivas', () => {
  it('sube el archivo nuevo con cache-control público inmutable y actualiza la fila local', async () => {
    prevImageUrl = null; // sin archivo previo → sin GC
    const result = await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(uploadMock).toHaveBeenCalledTimes(1);
    const [fileName, , opts] = uploadMock.mock.calls[0];
    expect(fileName).toMatch(new RegExp(`^${PRODUCT_ID}-[0-9a-f-]{36}\\.webp$`));
    expect(opts).toEqual({ cacheControl: 'public, max-age=31536000, immutable' });
    expect(result.image_url).toBe(fileName);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('referencias VIVAS en products ⇒ el archivo anterior se CONSERVA (imagen compartida)', async () => {
    productsRefCount = { count: 2, error: null };
    masterRefCount = { count: 0, error: null };

    await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(removeMock).toHaveBeenCalledTimes(0);
  });

  it('referencias VIVAS en master_products ⇒ el archivo anterior se CONSERVA', async () => {
    productsRefCount = { count: 0, error: null };
    masterRefCount = { count: 1, error: null };

    await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(removeMock).not.toHaveBeenCalledWith([PREV_FILE]);
  });

  it('SIN referencias vivas ⇒ el archivo anterior se LIMPIA (higiene)', async () => {
    productsRefCount = { count: 0, error: null };
    masterRefCount = { count: 0, error: null };

    await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(removeMock).toHaveBeenCalledWith([PREV_FILE]);
  });

  it('verificación NO ejecutable (error de conteo) ⇒ el archivo anterior se CONSERVA (fail-safe)', async () => {
    productsRefCount = { count: null, error: { message: 'permission denied' } };
    masterRefCount = { count: 0, error: null };

    await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(removeMock).not.toHaveBeenCalledWith([PREV_FILE]);
  });

  it('producto VINCULADO al maestro: la imagen se aplica al MAESTRO vía RPC gobernada', async () => {
    masterProductId = 'mmmmmmmm-1111-4111-8111-111111111111';
    const rpcMock = vi.fn().mockResolvedValue({ data: { status: 'success' }, error: null });
    dbMock.rpc = rpcMock;

    await uploadProductImage(productosCtx(session), PRODUCT_ID, makeFile());

    expect(rpcMock).toHaveBeenCalledWith('update_master_product', expect.objectContaining({
      p_master_id: masterProductId,
    }));
  });
});
