/**
 * useMasterCatalog — MISIÓN CATÁLOGO MAESTRO (PR 4) · PILOT-007.
 *
 * Hooks de cliente para el catálogo maestro por organización. Toda escritura
 * pasa por las RPC certificadas (SECURITY DEFINER con guard en servidor);
 * el cliente nunca escribe las tablas del maestro directamente.
 *
 * PILOT-007 (Catalog Write Gateway): las llamadas PostgREST directas desde el
 * navegador pasan por la puerta /api/catalog/** — la puerta invoca las MISMAS
 * RPC con el JWT del usuario (guard en servidor intacto). QueryKeys,
 * invalidaciones y staleTime PRESERVADOS.
 *
 * Operaciones (puerta → RPC):
 *  - GET  /api/catalog/master            → search_master_products
 *  - POST /api/catalog/master            → create_master_product
 *  - POST /api/catalog/master/:id/activate → activate_master_product
 *  - PATCH /api/catalog/master/:id       → update_master_product
 *  - POST /api/catalog/master/:id/propose → propose_master_change
 *  - POST /api/catalog/master/proposals/:id/review → review_master_proposal
 *  - POST /api/catalog/store-link        → connect/disconnect_store_catalog
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProductOperationalClass } from '@/types';
import { apiFetch } from '@/lib/api-fetch';
import { logger } from '@/lib/logger';

export interface MasterProductRow {
  id: string;
  sku: string;
  name: string;
  image_path: string | null;
  barcode: string | null;
  unit_of_measure: string | null;
  is_service: boolean;
  status: string;
  activated: boolean;
  local_product_id: string | null;
  total_count: number;
}

export interface CatalogStoreLink {
  id: string;
  tenant_id: string;
  store_id: string;
  status: 'connected' | 'disconnected';
  connected_at: string | null;
  disconnected_at: string | null;
  reason: string | null;
}

/** Fila del inventario de identidad compartida (panel de gobernanza). */
export interface MasterProductOrgRow {
  id: string;
  sku: string;
  name: string;
  image_path: string | null;
  barcode: string | null;
  unit_of_measure: string | null;
  is_service: boolean;
  status: string;
  created_at: string | null;
}

/** Estado del enlace catálogo↔tienda (una fila por tienda, RLS por tenant). */
export function useCatalogStoreLink(storeId?: string | null) {
  return useQuery({
    queryKey: ['catalog-store-link', storeId],
    queryFn: async (): Promise<CatalogStoreLink | null> => {
      if (!storeId) return null;
      const { link } = await apiFetch<{ link: CatalogStoreLink | null }>(
        `/api/catalog/store-link?storeId=${encodeURIComponent(storeId)}`,
      );
      return link ?? null;
    },
    enabled: !!storeId,
    staleTime: 30_000,
  });
}

/** Identidad disponible del catálogo de la organización para una tienda conectada. */
export function useSearchMasterProducts(storeId?: string | null, search = '', onlyAvailable = false) {
  return useQuery({
    queryKey: ['master-products', storeId, search, onlyAvailable],
    queryFn: async (): Promise<MasterProductRow[]> => {
      if (!storeId) return [];
      const { products } = await apiFetch<{ products: MasterProductRow[] }>(
        `/api/catalog/master?storeId=${encodeURIComponent(storeId)}&search=${encodeURIComponent(search)}&onlyAvailable=${onlyAvailable ? 'true' : 'false'}`,
      );
      return products ?? [];
    },
    enabled: !!storeId,
    staleTime: 15_000,
  });
}

function invalidateCatalog(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['master-products'] });
  qc.invalidateQueries({ queryKey: ['catalog-store-link'] });
  qc.invalidateQueries({ queryKey: ['catalog-org-links'] });
  qc.invalidateQueries({ queryKey: ['products'] });
  qc.invalidateQueries({ queryKey: ['catalog-products-v2'] });
  qc.invalidateQueries({ queryKey: ['master-products-org'] });
}

/** Activar un maestro en la tienda activa: crea la fila local (defaults de alta manual). */
export function useActivateMasterProduct(storeId?: string | null) {
  const qc = useQueryClient();
  return useMutation({
    // CP-OPERATIONAL-CLASS-002 §6: el RPC acepta p_operational_class y lo
    // persiste EN LA MISMA TRANSACCIÓN que crea (o corrige, caso
    // already_active) la fila local. El formato string sigue aceptándose
    // para los usos sin clasificación (MasterCatalogModal).
    mutationFn: async (
      input: string | { masterId: string; operationalClass?: ProductOperationalClass | null },
    ) => {
      const masterId = typeof input === 'string' ? input : input.masterId;
      const operationalClass = typeof input === 'string' ? null : (input.operationalClass ?? null);
      if (!storeId) throw new Error('Sin tienda activa');
      // CP-PRODUCT-COMMISSION-001 TAREA 1: sin clasificación explícita se
      // OMITE la clave — la RPC aplica su DEFAULT 'venta' (enviar null
      // explícito lo anularía y violaría el NOT NULL de 20261110090000).
      const result = await apiFetch<{ status: string; already_active: boolean; product_id: string }>(
        `/api/catalog/master/${masterId}/activate`,
        {
          method: 'POST',
          body: JSON.stringify({
            storeId,
            ...(operationalClass !== null ? { operational_class: operationalClass } : {}),
          }),
        },
      );
      return result;
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

/** Conectar la tienda al catálogo de su organización (gobernador). */
export function useConnectStoreCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (storeId: string) => {
      return await apiFetch<{ status: string; already_connected?: boolean }>('/api/catalog/store-link', {
        method: 'POST',
        body: JSON.stringify({ action: 'connect', storeId }),
      });
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

/** Desconectar la tienda sin borrar productos ni historial (gobernador). */
export function useDisconnectStoreCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ storeId, reason }: { storeId: string; reason?: string }) => {
      return await apiFetch<{ status: string }>('/api/catalog/store-link', {
        method: 'POST',
        body: JSON.stringify({ action: 'disconnect', storeId, reason: reason ?? '' }),
      });
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

/**
 * GESTIÓN-MAESTRO (2026-11-11): identidad del maestro para la edición desde la
 * pestaña «Catálogo» de Inventario (imagen + descripción compartidas). Lectura
 * directa de master_products — permitida por RLS a los miembros de tiendas
 * conectadas (can_read_master_catalog); la escritura sigue siendo exclusiva de
 * las RPC gobernadas (update_master_product / propose_master_change).
 */
export interface MasterIdentityData {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  image_path: string | null;
}

export function useMasterProductIdentity(masterId?: string | null, enabled = true) {
  return useQuery({
    queryKey: ['master-product-identity', masterId],
    queryFn: async (): Promise<MasterIdentityData | null> => {
      if (!masterId) return null;
      const { identity } = await apiFetch<{ identity: MasterIdentityData | null }>(
        `/api/catalog/master/${masterId}`,
      );
      return identity ?? null;
    },
    enabled: !!masterId && enabled,
    staleTime: 15_000,
  });
}

/**
 * CAMPOS DE IDENTIDAD COMPARTIDA EDITABLES (brief 2026-11-12 §2):
 * nombre, imagen y descripción. El SKU quedó EXCLUIDO por tipo — es
 * compartido e INMUTABLE tras la creación (ERR_SKU_IMMUTABLE en el servidor,
 * fn_master_apply_identity_changes / propose_master_change); el compilador
 * impide ahora construir un payload de identidad con 'sku'.
 */
export interface MasterChanges {
  name?: string;
  description?: string | null;
  image_path?: string | null;
  barcode?: string | null;
  barcode_type?: string | null;
  unit_of_measure?: string;
  is_service?: boolean;
}

/**
 * Editar identidad compartida (gobernador) — propaga nombre/imagen y audita
 * por campo. Con `file` (imagen comprimida del cliente) la subida y la
 * aplicación corren JUNTAS en la puerta (FormData): un solo viaje, una sola
 * llamada RPC, compensación del archivo subido server-side si la RPC falla.
 * `naming='linked-product'` conserva la estrategia del panel de gobernanza
 * (prefijo con el id de un producto vinculado, para tiendas desconectadas).
 */
export function useUpdateMasterProduct(originStoreId?: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      masterId,
      changes,
      file,
      naming,
    }: {
      masterId: string;
      changes: MasterChanges;
      file?: Blob | File | null;
      naming?: 'master' | 'linked-product';
    }) => {
      if (file) {
        const form = new FormData();
        form.append('file', file);
        form.append('changes', JSON.stringify(changes));
        if (originStoreId) form.append('originStoreId', originStoreId);
        if (naming) form.append('naming', naming);
        return await apiFetch<{ status: string; applied: Array<{ field: string; old: string | null; new: string | null }> }>(
          `/api/catalog/master/${masterId}`,
          { method: 'PATCH', body: form },
        );
      }
      return await apiFetch<{ status: string; applied: Array<{ field: string; old: string | null; new: string | null }> }>(
        `/api/catalog/master/${masterId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ originStoreId: originStoreId ?? null, changes }),
        },
      );
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

/** Proponer cambios de identidad desde la tienda (queda pendiente de aprobación). */
export function useProposeMasterChange(originStoreId?: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      masterId,
      changes,
      file,
      naming,
    }: {
      masterId: string;
      changes: MasterChanges;
      file?: Blob | File | null;
      naming?: 'master' | 'linked-product';
    }) => {
      if (!originStoreId) throw new Error('Sin tienda de origen');
      if (file) {
        const form = new FormData();
        form.append('file', file);
        form.append('changes', JSON.stringify(changes));
        form.append('originStoreId', originStoreId);
        if (naming) form.append('naming', naming);
        return await apiFetch<{ status: string; proposal_id: string }>(
          `/api/catalog/master/${masterId}/propose`,
          { method: 'POST', body: form },
        );
      }
      return await apiFetch<{ status: string; proposal_id: string }>(
        `/api/catalog/master/${masterId}/propose`,
        {
          method: 'POST',
          body: JSON.stringify({ originStoreId, changes }),
        },
      );
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

export interface MasterProposal {
  id: string;
  master_product_id: string;
  tenant_id: string;
  changes: MasterChanges;
  status: 'pending' | 'approved' | 'rejected';
  review_note: string | null;
  created_at: string;
}

/** Cola de propuestas de la organización (gobernador). */
export function useMasterProposals(tenantId?: string | null) {
  return useQuery({
    queryKey: ['master-proposals', tenantId],
    queryFn: async (): Promise<MasterProposal[]> => {
      if (!tenantId) return [];
      const { proposals } = await apiFetch<{ proposals: MasterProposal[] }>(
        `/api/catalog/master/proposals?tenantId=${encodeURIComponent(tenantId)}`,
      );
      return proposals ?? [];
    },
    enabled: !!tenantId,
    staleTime: 15_000,
  });
}

/** Aprobar/rechazar una propuesta (gobernador). */
export function useReviewMasterProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ proposalId, decision, note }: { proposalId: string; decision: 'approved' | 'rejected'; note?: string }) => {
      return await apiFetch<{ status: string; decision?: string }>(
        `/api/catalog/master/proposals/${proposalId}/review`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, note: note ?? '' }),
        },
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master-proposals'] });
      invalidateCatalog(qc);
    },
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
 * CP-CAT-MAESTRO-002 — GOBERNANZA Y CREACIÓN (Fase 2)
 * Hooks para el panel de gobernanza del catálogo (pestaña «Catálogo» del
 * detalle de Organización) y para el alta con identidad compartida desde una
 * tienda conectada. Toda escritura sigue pasando por RPC certificadas.
 * ═══════════════════════════════════════════════════════════════════════════ */

/** Enlaces catálogo↔tienda de TODA la organización (RLS: miembros del tenant).
 *  Base del panel de gobernanza: qué tiendas están conectadas y cuáles no. */
export function useOrgCatalogLinks(tenantId?: string | null) {
  return useQuery({
    queryKey: ['catalog-org-links', tenantId],
    queryFn: async (): Promise<CatalogStoreLink[]> => {
      if (!tenantId) return [];
      const { links } = await apiFetch<{ links: CatalogStoreLink[] }>(
        `/api/catalog/org-links?tenantId=${encodeURIComponent(tenantId)}`,
      );
      return links ?? [];
    },
    enabled: !!tenantId,
    staleTime: 15_000,
  });
}

/** Inventario de identidad compartida de la organización (panel de gobernanza).
 *  Lee master_products directamente (RLS can_read_master_catalog permite a los
 *  miembros consultar; la escritura sigue siendo exclusiva de las RPC). */
export function useOrgMasterProducts(tenantId?: string | null, search = '') {
  return useQuery({
    queryKey: ['master-products-org', tenantId, search],
    queryFn: async (): Promise<MasterProductOrgRow[]> => {
      if (!tenantId) return [];
      const clean = (search || '').trim();
      const { products } = await apiFetch<{ products: MasterProductOrgRow[] }>(
        `/api/catalog/master-products-org?tenantId=${encodeURIComponent(tenantId)}&search=${encodeURIComponent(clean)}`,
      );
      return products ?? [];
    },
    enabled: !!tenantId,
    staleTime: 15_000,
  });
}

/** ¿El usuario es gobernador del catálogo de la organización?
 *  (propietario del tenant o catalog_governors explícito — RPC certificada). */
export function useIsCatalogGovernor(tenantId?: string | null, userId?: string | null) {
  return useQuery({
    queryKey: ['catalog-governor', tenantId, userId],
    queryFn: async (): Promise<boolean> => {
      if (!tenantId || !userId) return false;
      try {
        const { governor } = await apiFetch<{ governor: boolean }>(
          `/api/catalog/is-governor?tenantId=${encodeURIComponent(tenantId)}`,
        );
        return governor === true;
      } catch {
        return false; // fail-closed: sin capacidad no hay acciones de gobierno
      }
    },
    enabled: !!tenantId && !!userId,
    staleTime: 30_000,
  });
}

export interface CreateMasterProductPayload {
  sku: string;
  name: string;
  description?: string | null;
  barcode?: string | null;
  barcode_type?: string | null;
  unit_of_measure?: string;
  is_service?: boolean;
  /**
   * CP-OPERATIONAL-CLASS-002 §6: clasificación operativa que el RPC persiste
   * EN LA MISMA TRANSACCIÓN que crea la fila local (p_operational_class,
   * DEFAULT NULL). Sin escrituras secundarias: éxito del RPC ⇒ clasificación
   * persistida; fallo ⇒ nada se crea (transacción atómica).
   */
  operational_class?: ProductOperationalClass | null;
  /** Valores comerciales POR DEFECTO de la tienda de origen (jamás se copian a otras tiendas). */
  local?: {
    price?: number;
    price_currency?: string;
    cost_price?: number;
    min_stock?: number;
    category?: string;
    supplier?: string;
  };
}

/** Alta con identidad compartida desde una tienda conectada (misión §4.3):
 *  crea el maestro UNA VEZ + la fila local de ESTA tienda con los valores
 *  comerciales de esta pantalla. La carrera de SKU se traduce a
 *  ERR_MASTER_SKU_EXISTS con el id del maestro ganador. */
export function useCreateMasterProduct(storeId?: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateMasterProductPayload) => {
      if (!storeId) throw new Error('Sin tienda activa');
      // La puerta construye los argumentos de la MISMA RPC transaccional
      // create_master_product (maestro + fila local atómicos; sin
      // clasificación explícita se omite la clave — DEFAULT 'venta').
      return await apiFetch<{ status: string; master_product_id: string; product_id: string; sku: string }>(
        '/api/catalog/master',
        {
          method: 'POST',
          body: JSON.stringify({
            storeId,
            sku: payload.sku,
            name: payload.name,
            description: payload.description ?? null,
            barcode: payload.barcode ?? null,
            barcode_type: payload.barcode_type ?? null,
            unit_of_measure: payload.unit_of_measure || 'unidad',
            is_service: payload.is_service === true,
            ...(payload.operational_class ? { operational_class: payload.operational_class } : {}),
            local: {
              price: payload.local?.price ?? null,
              price_currency: payload.local?.price_currency || 'CUP',
              cost_price: payload.local?.cost_price ?? null,
              min_stock: payload.local?.min_stock ?? null,
              category: payload.local?.category || '',
              supplier: payload.local?.supplier || '',
            },
          }),
        },
      );
    },
    onSuccess: () => invalidateCatalog(qc),
  });
}

/**
 * Verificación previa de alta (misión §10.1): si la tienda está conectada y el
 * SKU ya existe en el maestro de la organización, devuelve el maestro para que
 * la UI ofrezca activarlo/vincularlo en lugar de duplicar.
 * Fail-open silencioso: tienda no conectada o error de red ⇒ null (el flujo
 * de alta manual actual continúa; la unicidad real la garantiza la BD).
 */
export async function findMasterBySku(storeId: string | null | undefined, sku: string): Promise<MasterProductRow | null> {
  const cleanSku = (sku || '').trim();
  if (!storeId || !cleanSku) return null;
  try {
    const { master } = await apiFetch<{ master: MasterProductRow | null }>(
      `/api/catalog/master/by-sku?storeId=${encodeURIComponent(storeId)}&sku=${encodeURIComponent(cleanSku)}`,
    );
    return master ?? null;
  } catch {
    return null; // p.ej. ERR_STORE_NOT_CONNECTED → tienda no conectada
  }
}
