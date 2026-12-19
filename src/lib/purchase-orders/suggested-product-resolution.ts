/**
 * suggested-product-resolution.ts — PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001
 * (2026-12-20).
 * ============================================================================
 * Resolución EXACTA de productos sugeridos contra el catálogo REAL de la
 * tienda activa, por la PUERTA OFICIAL de productos — independiente de la
 * posición del producto en la primera página del catálogo.
 *
 * Defecto P2 corregido (revisión de Codex a PR #1889): `catalogById` se
 * construía solo con la primera página de `useProducts` (la RPC
 * `get_products_for_pos` devuelve como máximo POS_PAGE_MAX = 500 filas por
 * página, ORDER BY name), de modo que una sugerencia con `product_id`
 * perfectamente válido cuyo producto estaba más allá de la posición 500 se
 * trataba como «no verificable» y perdía su vínculo.
 *
 * Estrategia por capas (misma puerta, sin segundas vías ni acceso directo a
 * Supabase):
 *   1. Primera página ya cargada por el modal (0 consultas extra).
 *   2. Búsqueda dirigida por SKU — y si no, por nombre — por la MISMA puerta
 *      (`searchTerm`), comprobando SIEMPRE la identidad exacta por
 *      `product_id` en los resultados (nunca por coincidencia de nombre).
 *   3. Paginación real de respaldo (`limit`/`offset`, 500 por página, tope
 *      acotado) SOLO cuando la búsqueda dirigida no resolvió: recorre el
 *      catálogo por páginas hasta encontrar los ids pendientes o agotar el
 *      catálogo. Con parada temprana cuando no quedan pendientes.
 *
 * Reglas de la misión (§3) materializadas aquí:
 *   · Un id verificado solo si una fila del catálogo de la tienda activa lo
 *     devuelve por la puerta (la RPC filtra por tienda y `has_store_access`).
 *   · La verificación comprueba la identidad EXACTA del producto.
 *   · Nunca se conserva un id que no haya sido verificado.
 *   · Una consulta fallida/incompleta NO se interpreta como prueba de
 *     inexistencia: se reporta `incomplete` y el llamador decide el aviso.
 *   · Filas `source='master'` del Catálogo Maestro NO son vinculables
 *     (create_purchase_order las rechazaría — ERR_PRODUCT_NOT_IN_STORE).
 *
 * Módulo PURAMENTE funcional: sin importaciones (importable desde el
 * navegador, desde los tests unitarios y desde el E2E). Toda consulta a la
 * puerta se inyecta como dependencia `fetchPage`.
 * ============================================================================
 */

/** Límite de filas por página de la puerta (espeja el POS_PAGE_MAX=500 del
 *  contrato server-side `src/server/productos/contracts.ts` — no se importa
 *  para mantener este módulo sin dependencias). */
const POS_PAGE_SIZE = 500;

/** Tope de páginas de la paginación de respaldo (10 000 filas): acota la
 *  deambulación por catálogos enormes sin recorrerlos por siempre. */
const MAX_FALLBACK_PAGES = 20;

/** Referencia de producto sugerido: el id (única prueba de identidad) más los
 *  descriptivos que trae la sugerencia (pueden estar obsoletos). */
export interface SuggestedProductRef {
  product_id: string;
  sku?: string | null;
  name?: string | null;
}

/** Fila del catálogo tal como la devuelve la puerta oficial (campos que
 *  necesita la resolución de vínculo). */
export interface CatalogProductRow {
  id: string;
  name: string;
  sku?: string | null;
  unit_of_measure?: string | null;
  /** 'local' | 'master' — las filas maestras NO son vinculables. */
  source?: string | null;
}

/** UNA página del catálogo por la puerta oficial de la tienda activa:
 *  `GET /api/pos/products` → `get_products_for_pos` (searchTerm ILIKE
 *  nombre/SKU, ORDER BY name, limit/offset). */
export interface ResolveSuggestedProductsDeps {
  fetchPage: (opts: {
    searchTerm?: string;
    limit?: number;
    offset?: number;
  }) => Promise<CatalogProductRow[]>;
}

export interface ResolveSuggestedProductsResult {
  /** Ids verificados → fila VIGENTE del catálogo (descriptivos actuales
   *  para sincronizar nombre/SKU/UM). */
  resolved: Map<string, CatalogProductRow>;
  /** Referencias NO verificadas (producto inexistente, de otra tienda, fila
   *  maestra, o catálogo agotado sin encontrarlo). El llamador NO conserva
   *  su id. */
  unresolvedRefs: SuggestedProductRef[];
  /** true si alguna consulta FALLÓ: los «unresolved» de esa ronda NO pueden
   *  tratarse como inexistentes (fallo de consulta ≠ inexistencia). */
  incomplete: boolean;
}

/** ¿La fila es vinculable a una línea de OC? Solo filas locales de la tienda
 *  activa (las maestras serían rechazadas por create_purchase_order). */
function isLinkableRow(row: CatalogProductRow): boolean {
  return !!row.id && row.source !== 'master';
}

/** Busca la fila con el id EXACTO en una página devuelta por la puerta.
 *  La identidad se comprueba por product_id, nunca por el nombre. */
function findExactRow(
  rows: readonly CatalogProductRow[],
  productId: string,
): CatalogProductRow | null {
  for (const row of rows) {
    if (isLinkableRow(row) && row.id === productId) return row;
  }
  return null;
}

export async function resolveSuggestedProducts(
  refs: readonly SuggestedProductRef[],
  firstPageRows: readonly CatalogProductRow[],
  deps: ResolveSuggestedProductsDeps,
): Promise<ResolveSuggestedProductsResult> {
  const resolved = new Map<string, CatalogProductRow>();
  let incomplete = false;

  // 1) Primera página (la que ya cargó el modal): camino rápido sin consultas.
  for (const row of firstPageRows) {
    if (isLinkableRow(row)) resolved.set(row.id, row);
  }

  // Referencias únicas por product_id (dedupe: el primer producto gana).
  const unique = new Map<string, SuggestedProductRef>();
  for (const ref of refs) {
    if (!ref.product_id) continue;
    if (resolved.has(ref.product_id)) continue;
    if (!unique.has(ref.product_id)) unique.set(ref.product_id, ref);
  }

  if (unique.size === 0) {
    return { resolved, unresolvedRefs: [], incomplete: false };
  }

  // 2) Búsqueda dirigida por SKU (identificador más selectivo) y, si no
  //    aparece, por nombre. Una búsqueda fallida se reporta como
  //    incomplete — jamás como «producto inexistente».
  const pending: SuggestedProductRef[] = [];
  for (const ref of unique.values()) {
    let row: CatalogProductRow | null = null;
    const skuTerm = ref.sku?.trim();
    const nameTerm = ref.name?.trim();
    try {
      if (skuTerm) {
        row = findExactRow(await deps.fetchPage({ searchTerm: skuTerm }), ref.product_id);
      }
      if (!row && nameTerm) {
        row = findExactRow(await deps.fetchPage({ searchTerm: nameTerm }), ref.product_id);
      }
    } catch {
      // Consulta fallida: no es prueba de inexistencia (fail-closed honesto).
      incomplete = true;
    }
    if (row) resolved.set(ref.product_id, row);
    else pending.push(ref);
  }

  // 3) Paginación real de respaldo: SOLO si quedan pendientes tras la
  //    búsqueda dirigida. Recorre el catálogo por páginas (offset 500, 1000,
  //    …) con parada temprana cuando no quedan pendientes o la página viene
  //    vacía/incompleta (fin del catálogo). Tope acotado por MAX_FALLBACK_PAGES.
  if (pending.length > 0 && !incomplete) {
    let offset = POS_PAGE_SIZE;
    for (let page = 0; page < MAX_FALLBACK_PAGES && pending.length > 0; page++) {
      let rows: readonly CatalogProductRow[];
      try {
        rows = await deps.fetchPage({ limit: POS_PAGE_SIZE, offset });
      } catch {
        incomplete = true;
        break;
      }
      if (rows.length === 0) break; // catálogo agotado: los pendientes no están
      for (const row of rows) {
        if (isLinkableRow(row)) resolved.set(row.id, row);
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        if (resolved.has(pending[i].product_id)) pending.splice(i, 1);
      }
      if (rows.length < POS_PAGE_SIZE) break; // última página incompleta
      offset += POS_PAGE_SIZE;
    }
  }

  const unresolvedRefs = [...unique.values()].filter((r) => !resolved.has(r.product_id));
  return { resolved, unresolvedRefs, incomplete };
}
