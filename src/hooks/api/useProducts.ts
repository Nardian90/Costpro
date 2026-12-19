import { useQuery, useMutation, useQueryClient, useSuspenseQuery, type QueryClient } from '@tanstack/react-query';
import { uuidRegex as isUuidRegex } from '@/validation/schemas';
import { validateRPCArrayResponse } from '@/lib/rpc-validator';
import {
  getProductsForPosResponseSchema,
  bulkUpdateProductsInputSchema,
  createProductInputSchema,
  updateProductInputSchema,
  createProductVariantInputSchema,
} from '@/validation/schemas';
import { apiFetch } from '@/lib/api-fetch';
import { getSupabaseUrl } from '@/lib/utils';
import { getCleanStoreId } from './base';
import { z } from 'zod';
import { offlineStorage } from '@/lib/sync/offline-storage';

/**
 * PILOT-005 (Parte B — POS Products Read Gateway): las lecturas del catálogo
 * POS pasan por la puerta server-side `GET /api/pos/products` — ya NO llaman
 * a la RPC `get_products_for_pos` desde el navegador. La RPC sigue siendo la
 * fuente canónica de DATOS (la puerta la invoca con el JWT del usuario: RLS y
 * su guard has_store_access intactos); el navegador solo habla con la puerta.
 *
 * PRESERVADO EXACTO:
 *  · queryKeys `['products', storeId, searchTerm, category]` e invalidaciones.
 *  · Snapshot offline (`products_<storeId>`) + fallback sin conexión.
 *  · Mapeo `public_image_url` (imagen master-first resuelta por la RPC).
 *  · Validación con `getProductsForPosResponseSchema` (ahora doble: puerta + cliente).
 *  · staleTime/enabled.
 */
async function fetchPosProducts(
  storeId: string | null,
  searchTerm: string,
  category: string,
  page?: { limit: number; offset: number },
) {
  if (!storeId) {
    // Sin tienda activa la puerta responde ERR_VALIDATION (400) — mismo
    // comportamiento que la llamada histórica con p_store_id null (la RPC
    // lo rechaza para no-admin). Fail-closed, el llamador cae al snapshot
    // offline si corresponde.
    throw new Error('ERR_VALIDATION: storeId es requerido para el catálogo POS');
  }
  const params = new URLSearchParams({
    storeId,
    searchTerm: searchTerm || '',
    category: category || '',
    ...(page ? { limit: String(page.limit), offset: String(page.offset) } : {}),
  });
  const { products } = await apiFetch<{ products: unknown[] }>(
    `/api/pos/products?${params.toString()}`,
  );
  // Doble validación (puerta + cliente): mismo contrato que la RPC.
  return validateRPCArrayResponse(products, getProductsForPosResponseSchema, 'get_products_for_pos');
}

/**
 * PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001: acceso imperativo de UNA página
 * del catálogo por la MISMA puerta oficial (`GET /api/pos/products` → RPC
 * `get_products_for_pos`), con `searchTerm`/`limit`/`offset` — para resolver
 * productos sugeridos cuyo `product_id` no está en la primera página que ya
 * cargó el modal (POS_PAGE_MAX = 500 filas por página).
 *
 * · Misma única vía de datos que useProducts (nada de segundas puertas ni
 *   acceso directo a Supabase): reutiliza `fetchPosProducts` con su doble
 *   validación del contrato (`getProductsForPosResponseSchema`).
 * · No toca el snapshot offline (no es la carga principal del catálogo).
 * · No resuelve `public_image_url` (la resolución de sugerencias solo
 *   necesita id/nombre/SKU/UM/fuente).
 * · Sin tienda activa: fail-closed (ERR_VALIDATION), igual que el hook.
 */
export async function fetchPosProductsPage(
  storeId?: string | null,
  opts: { searchTerm?: string; limit?: number; offset?: number } = {},
) {
  const cleanStoreId = getCleanStoreId(storeId);
  if (!cleanStoreId || !isUuidRegex.test(cleanStoreId)) {
    throw new Error('ERR_VALIDATION: storeId es requerido para el catálogo POS');
  }
  const limit = Math.max(1, Math.min(opts.limit ?? 500, 500)); // POS_PAGE_MAX
  const offset = Math.max(0, opts.offset ?? 0);
  return fetchPosProducts(cleanStoreId, opts.searchTerm ?? '', '', {
    limit,
    offset,
  });
}

export function useSuspenseProducts(storeId?: string | null, searchTerm = '', category = '') {
  const cleanStoreId = getCleanStoreId(storeId);

  return useSuspenseQuery({
    queryKey: ['products', cleanStoreId, searchTerm, category],
    queryFn: async () => {
      if (cleanStoreId && !isUuidRegex.test(cleanStoreId)) return [];

      try {
        const validatedData = await fetchPosProducts(cleanStoreId, searchTerm, category);
        const mappedData = (validatedData || []).map((item) => ({
            ...item,
            public_image_url: getSupabaseUrl('product-images', item.image_url),
        }));

        if (!searchTerm && !category) {
            await offlineStorage.saveSnapshot(`products_${cleanStoreId}`, mappedData);
        }
        return mappedData;
      } catch (err) {
        if (!navigator.onLine) {
            const snapshot = await offlineStorage.getSnapshot<any[]>(`products_${cleanStoreId}`);
            if (snapshot) return snapshot;
        }
        throw err;
      }
    },
  });
}

export function useProducts(storeId?: string | null, searchTerm = '', category = '') {
  const cleanStoreId = getCleanStoreId(storeId);

  return useQuery({
    queryKey: ['products', cleanStoreId, searchTerm, category],
    queryFn: async () => {
      if (cleanStoreId && !isUuidRegex.test(cleanStoreId)) return [];

      try {
        const validatedData = await fetchPosProducts(cleanStoreId, searchTerm, category);
        const mappedData = (validatedData || []).map((item) => ({
            ...item,
            public_image_url: getSupabaseUrl('product-images', item.image_url),
        }));

        if (!searchTerm && !category) {
            await offlineStorage.saveSnapshot(`products_${cleanStoreId}`, mappedData);
        }
        return mappedData;
      } catch (err) {
        if (!navigator.onLine) {
            const snapshot = await offlineStorage.getSnapshot<any[]>(`products_${cleanStoreId}`);
            if (snapshot) return snapshot;
        }
        throw err;
      }
    },
    enabled: storeId !== undefined,
    staleTime: 30 * 1000,
  });
}

export async function prefetchProducts(queryClient: QueryClient, storeId: string) {
  const cleanStoreId = getCleanStoreId(storeId);
  if (cleanStoreId && !isUuidRegex.test(cleanStoreId)) return;

  const searchTerm = '';
  const category = '';

  return queryClient.prefetchQuery({
    queryKey: ['products', cleanStoreId, searchTerm, category],
    queryFn: async () => {
      const validatedData = await fetchPosProducts(cleanStoreId, searchTerm, category);
      const mappedData = (validatedData || []).map((item) => ({
        ...item,
        public_image_url: getSupabaseUrl('product-images', item.image_url),
      }));

      await offlineStorage.saveSnapshot(`products_${cleanStoreId}`, mappedData);
      return mappedData;
    },
    staleTime: 30 * 1000,
  });
}

export function useCreateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007 (Catalog Write Gateway): el INSERT directo de products desde
    // el navegador pasa por la puerta POST /api/catalog/products — la puerta
    // resuelve tenant_id DEL SERVIDOR (stores + RLS; antes
    // resolveStoreTenantId en el cliente), valida con el MISMO schema Zod y
    // ejecuta el INSERT con el JWT del usuario (RLS products_tenant_insert
    // intacta). Devuelve el id creado (antes se buscaba después por nombre).
    mutationFn: async (rawProduct: z.input<typeof createProductInputSchema>) => {
      const newProduct = createProductInputSchema.parse(rawProduct);
      if (!newProduct.store_id) {
        throw new Error('No hay una tienda activa seleccionada para crear el producto.');
      }
      const { product } = await apiFetch<{ product: { id: string } }>('/api/catalog/products', {
        method: 'POST',
        body: JSON.stringify(newProduct),
      });
      return product;
    },
    onSuccess: async (data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });

      // FC Automatizada: auto-generate cost sheet for new product
      // Only if fc_auto_enabled is not explicitly false and product has store_id
      const storeId = variables.store_id;
      if (storeId && variables.fc_auto_enabled !== false && data?.id) {
        // Fire-and-forget: auto-generate FC in background (id REAL de la puerta)
        fetch('/api/product-cost-sheets/auto-generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            product_id: data.id,
            store_id: storeId,
          }),
        }).catch((err) => {
          // Silent fail — FC generation is best-effort, not blocking
          console.warn('[FC Auto] Background generation failed:', err);
        });
      }
    },
  });
}

export function useUpdateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007: PATCH por la puerta /api/catalog/products/:id. La puerta
    // verifica fila+membresía, actualiza con JWT del usuario y registra la
    // auditoría de precios server-side con valores ANTES/DESPUÉS reales (el
    // flujo anterior leía tras el update y logueaba old==new; además el log
    // podía fallar en silencio). Devuelve store_id/fc_auto_enabled/previos.
    mutationFn: async ({ id, ...rawUpdates }: { id: string } & z.input<typeof updateProductInputSchema>) => {
      const updates = updateProductInputSchema.parse(rawUpdates);
      const result = await apiFetch<{
        product: {
          id: string;
          store_id: string | null;
          previous: { price: number | null; cost_price: number | null };
          fc_auto_enabled: boolean | null;
        };
      }>(`/api/catalog/products/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      return result.product;
    },
    // HARDENING-CATALOG-EDIT: optimistic update to prevent stale-cache UX bug.
    //
    // PROBLEM (original): After PATCH returned 200, onSuccess called
    // invalidateQueries(['products']). But invalidateQueries only marks the
    // cache as stale — it does NOT immediately replace cached data. The
    // background refetch is async and may not complete before the user
    // reopens the EditProductModal, so the form showed the OLD values.
    //
    // PROBLEM (now): The previous fix only updated queries with key
    // ['products', ...]. But CatalogView actually uses THREE different
    // query keys:
    //   - ['inventory', storeId, searchTerm, category, limit]  (stock view)
    //   - ['catalog-products-v2', 'infinite', ...]              (cards view)
    //   - ['catalog-products-v2', 'page', ...]                  (table view)
    //
    // NONE of these was being touched by the optimistic update, so the UI
    // continued showing stale data until a manual page refresh.
    //
    // FIX: onMutate now optimistically updates ALL THREE query families.
    // For each query, we walk the cached structure (array / paginated /
    // infinite) and replace the matching product with the new fields.
    // If the PATCH fails, onError rolls back to the snapshot.
    onMutate: async ({ id, ...updates }) => {
      // Build the patch object (only fields that are explicitly set)
      const patchFields = Object.fromEntries(
        Object.entries(updates).filter(([_, v]) => v !== undefined)
      );

      // Cancel any outgoing refetches for ALL affected query families
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['products'] }),
        queryClient.cancelQueries({ queryKey: ['inventory'] }),
        queryClient.cancelQueries({ queryKey: ['catalog-products-v2'] }),
      ]);

      const previousDataMap = new Map<unknown, unknown>();

      // Helper: apply the patch to a single product object
      const patchProduct = (p: any) =>
        p && typeof p === 'object' && p.id === id ? { ...p, ...patchFields } : p;

      // Helper: process a flat array of products (used by ['products'] and ['inventory'] queries)
      const processArrayQuery = (queryKey: unknown) => {
        const data = (queryClient as any).getQueryData(queryKey);
        if (!Array.isArray(data)) return;
        previousDataMap.set(queryKey, data);
        const newData = data.map(patchProduct);
        (queryClient as any).setQueryData(queryKey, newData);
      };

      // Helper: process paginated/infinite structures where products live in nested pages
      // - useQuery (page mode): { products: [...], total: N }
      // - useInfiniteQuery (cards mode): { pages: [{ products: [...], total, nextOffset }, ...], pageParams: [...] }
      const processNestedQuery = (queryKey: unknown) => {
        const data = (queryClient as any).getQueryData(queryKey);
        if (!data || typeof data !== 'object') return;
        previousDataMap.set(queryKey, data);

        // Case A: useInfiniteQuery — has `pages` array
        if (Array.isArray((data as any).pages)) {
          const newData = {
            ...(data as any),
            pages: (data as any).pages.map((page: any) => {
              if (!page || !Array.isArray(page.products)) return page;
              return { ...page, products: page.products.map(patchProduct) };
            }),
          };
          (queryClient as any).setQueryData(queryKey, newData);
          return;
        }

        // Case B: useQuery page mode — has `products` array directly
        if (Array.isArray((data as any).products)) {
          const newData = {
            ...(data as any),
            products: (data as any).products.map(patchProduct),
          };
          (queryClient as any).setQueryData(queryKey, newData);
          return;
        }

        // Case C: legacy — flat array (some old queries)
        if (Array.isArray(data)) {
          const newData = data.map(patchProduct);
          (queryClient as any).setQueryData(queryKey, newData);
        }
      };

      // 1. Update ['products', ...] queries (used by useProducts — flat array)
      for (const [queryKey] of queryClient.getQueriesData({ queryKey: ['products'] })) {
        processArrayQuery(queryKey);
      }

      // 2. Update ['inventory', ...] queries (used by useInventory — flat array)
      for (const [queryKey] of queryClient.getQueriesData({ queryKey: ['inventory'] })) {
        processArrayQuery(queryKey);
      }

      // 3. Update ['catalog-products-v2', ...] queries (used by useCatalogProductsInfinite
      //    and useCatalogProductsPage — nested products structure)
      for (const [queryKey] of queryClient.getQueriesData({ queryKey: ['catalog-products-v2'] })) {
        processNestedQuery(queryKey);
      }

      return { previousDataMap };
    },
    onError: (err, _variables, context) => {
      // Rollback on error: restore the previous cache state for ALL queries we touched
      if (context?.previousDataMap) {
        for (const [queryKey, data] of context.previousDataMap) {
          (queryClient as any).setQueryData(queryKey, data);
        }
      }
    },
    onSuccess: async (data, variables) => {
      // Invalidate ALL affected query families so the background refetch
      // confirms consistency with the BD. The optimistic update already
      // shows the new values immediately; this just validates.
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-products-v2'] });
      queryClient.invalidateQueries({ queryKey: ['product-cost-sheets'] });

      // R2-4 (M7): la auditoría del cambio de precio la registra AHORA la
      // puerta (server-side, con valores ANTES/DESPUÉS reales y actor de la
      // sesión) — antes se insertaba desde el navegador leyendo DESPUÉS del
      // update (old==new) y podía fallar en silencio.

      // FC Automatizada: if cost_price changed, trigger FC recalculation
      // via the dedicated recalculate-on-price-change service (fire-and-forget
      // con los datos devueltos por la puerta: store/fc_auto_enabled/previos).
      if (variables.cost_price !== undefined && variables.id && data?.store_id && data.fc_auto_enabled !== false) {
        fetch('/api/product-cost-sheets/recalculate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            productId: variables.id,
            storeId: data.store_id,
            oldCostPrice: data.previous?.cost_price ?? variables.cost_price,
            newCostPrice: variables.cost_price,
            forceRecalculation: true,
          }),
        }).catch((err) => {
          console.warn('[FC Auto] Background recalculation failed:', err);
        });
      }
    },
  });
}

export function useDeleteProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007: la RPC certificada managed_delete_product se invoca AHORA por
    // la puerta DELETE /api/catalog/products/:id (JWT del usuario; mismos
    // guards, pre-chequeos FK y auditoría).
    mutationFn: async (productId: string) => {
      return await apiFetch(`/api/catalog/products/${productId}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product-variants-batch'] });
    },
  });
}

export function useToggleProductActive() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007: RPC certificada managed_toggle_product_active por la puerta
    // POST /api/catalog/products/:id/toggle-active.
    mutationFn: async ({ productId, isActive }: { productId: string, isActive: boolean }) => {
      return await apiFetch(`/api/catalog/products/${productId}/toggle-active`, {
        method: 'POST',
        body: JSON.stringify({ isActive }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useBulkUpdateProducts() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007: upsert masivo por la puerta POST /api/catalog/products/bulk
    // (misma semántica onConflict sku,store_id; tenant resuelto DEL SERVIDOR).
    mutationFn: async (rawInput: z.infer<typeof bulkUpdateProductsInputSchema>) => {
      const input = bulkUpdateProductsInputSchema.parse(rawInput);
      return await apiFetch<{ updated_count: number; inserted_count: number }>(
        '/api/catalog/products/bulk',
        { method: 'POST', body: JSON.stringify(input) },
      );
    },
    onSuccess: (_data, variables) => {
      const cleanStoreId = getCleanStoreId(variables.storeId);
      queryClient.invalidateQueries({ queryKey: ['products', cleanStoreId] });
      queryClient.invalidateQueries({ queryKey: ['inventory', cleanStoreId] });
    },
  });
}

export function useAddVariant() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007: variantes por la puerta POST /api/catalog/products/:id/variants.
    mutationFn: async ({ product_id, ...rawVariant }: { product_id: string } & z.input<typeof createProductVariantInputSchema>) => {
      createProductVariantInputSchema.parse(rawVariant);
      return await apiFetch(`/api/catalog/products/${product_id}/variants`, {
        method: 'POST',
        body: JSON.stringify(rawVariant),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product-variants-batch'] });
    },
  });
}

export function useDeleteVariant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variantId: string) => {
      return await apiFetch(`/api/catalog/variants/${variantId}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product-variants-batch'] });
    },
  });
}

/** Zod schema for updating product variants */
const updateProductVariantInputSchema = createProductVariantInputSchema.partial();

export function useUpdateVariant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...rawUpdates }: { id: string } & z.input<typeof updateProductVariantInputSchema>) => {
      updateProductVariantInputSchema.parse(rawUpdates);
      return await apiFetch(`/api/catalog/variants/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(rawUpdates),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product-variants-batch'] });
    },
  });
}

// Zod schema for bulk price update validation
const bulkPriceUpdateParamsSchema = z.object({
  productIds: z.array(z.string().regex(isUuidRegex)).min(1, 'Selecciona al menos un producto'),
  variantIds: z.array(z.string()).optional(),
  storeId: z.string(),
  field: z.enum(['price', 'precio_empresa', 'both']),
  method: z.enum(['markup', 'fixed_increment']),
  value: z.number().min(-100).max(1000),
  logEntry: z.object({
    store_id: z.string(),
    field_changed: z.string(),
    change_method: z.string(),
    change_params: z.record(z.string(), z.any()),
    affected_count: z.number(),
  }).optional(),
});

export function useBulkPriceUpdate() {
  const queryClient = useQueryClient();
  return useMutation({
    // PILOT-007 (Catalog Write Gateway): el flujo de 4 pasos NO atómicos desde
    // el navegador (SELECT → UPSERT products → UPSERS variantes → INSERT
    // historial, con el CÁLCULO de precios en el cliente y el historial
    // perdiéndose por RLS al viajar sin tenant_id) pasa a la RPC TRANSACCIONAL
    // bulk_update_product_prices por la puerta POST /api/catalog/products/bulk-price:
    //  · cálculo del precio EN EL SERVIDOR (misma fórmula y redondeo),
    //  · products + product_variants + price_change_history en UNA transacción
    //    (sin actualizaciones parciales),
    //  · historial con tenant resuelto del servidor y actor auth.uid().
    mutationFn: async (rawParams: z.input<typeof bulkPriceUpdateParamsSchema>) => {
      const params = bulkPriceUpdateParamsSchema.parse(rawParams);
      const { productIds, variantIds, storeId, field, method, value, logEntry } = params;
      // logEntry.change_params viaja como metadatos del operador (scope,
      // categoría, conteos) — la RPC registra el historial completo.
      const result = await apiFetch<{ updatedCount: number; updated_products: number; updated_variants: number }>(
        '/api/catalog/products/bulk-price',
        {
          method: 'POST',
          body: JSON.stringify({
            productIds,
            variantIds: variantIds ?? [],
            storeId,
            field,
            method,
            value,
            ...(logEntry?.change_params ? { logParams: logEntry.change_params } : {}),
          }),
        },
      );
      return { updatedCount: result.updatedCount };
    },
    onSuccess: (_data, variables) => {
      const cleanStoreId = getCleanStoreId(variables.storeId);
      queryClient.invalidateQueries({ queryKey: ['products', cleanStoreId] });
      queryClient.invalidateQueries({ queryKey: ['inventory', cleanStoreId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
