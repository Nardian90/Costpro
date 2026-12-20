/**
 * suggested-product-resolution.ts — PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001
 * (2026-12-20) + PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001
 * (2026-12-21).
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
 * Defecto P2 corregido (revisión de Codex a PR #1892,
 * discussion_r4989188586 — «Continue resolving after a rejected SKU search»):
 * el `try/catch` envolvía AMBAS búsquedas dirigidas. Un SKU válido de más de
 * 100 caracteres —el esquema de producto admite `sku: z.string().min(1)` sin
 * tope de longitud— era RECHAZADO por la puerta (`POS_SEARCH_MAX = 100` en
 * `src/server/productos/contracts.ts`), el control entraba en `catch`, la
 * búsqueda por nombre NO se intentaba, `incomplete` quedaba en true y la
 * paginación de respaldo no se ejecutaba (exigía `!incomplete`) → un producto
 * válido de la tienda activa perdía su vínculo y exigía re-selección manual.
 * Además, al agotar MAX_FALLBACK_PAGES con referencias pendientes el bucle
 * terminaba SIN `incomplete=true`: el catálogo no se había agotado, solo se
 * había alcanzado un límite artificial de recorrido, y una búsqueda TRUNCADA
 * se presentaba como prueba de inexistencia.
 *
 * Estrategia por capas (misma puerta, sin segundas vías ni acceso directo a
 * Supabase):
 *   1. Primera página ya cargada por el modal (0 consultas extra).
 *   2. Búsqueda dirigida por SKU — y por nombre, INDEPENDIENTEMENTE — por la
 *      MISMA puerta (`searchTerm`), cada intento con su propio control de
 *      error: un rechazo/fallo de la búsqueda por SKU no impide intentar la
 *      búsqueda por nombre, y un fallo de la búsqueda por nombre no impide la
 *      paginación de respaldo. Comprobando SIEMPRE la identidad exacta por
 *      `product_id` en los resultados (nunca por coincidencia de nombre).
 *      Los términos se envían siempre dentro del contrato de la puerta
 *      (`searchTermForGate`): si el SKU/nombre excede POS_SEARCH_MAX=100 se
 *      busca por el PREFIJO más largo permitido — el ILIKE «contains» de la
 *      RPC matchea el descriptor completo contra su propio prefijo, y si el
 *      prefijo genera demasiadas coincidencias, la paginación de respaldo
 *      resuelve por identidad exacta. NUNCA se amplía el límite global ni se
 *      debilitan los controles anti-abuso de la puerta.
 *   3. Paginación real de respaldo (`limit`/`offset`, 500 por página, tope
 *      acotado) SIEMPRE que queden referencias pendientes — también tras
 *      búsquedas rechazadas/fallidas. Distingue el FIN REAL del catálogo
 *      (página vacía o corta: inexistencia probada, `incomplete=false`) del
 *      LÍMITE DE RECORRIDO alcanzado (MAX_FALLBACK_PAGES con pendientes:
 *      `incomplete=true` — una búsqueda truncada jamás prueba inexistencia).
 *      Con parada temprana cuando no quedan pendientes.
 *
 * Reglas de la misión (§5) materializadas aquí:
 *   · Un id verificado solo si una fila del catálogo de la tienda activa lo
 *     devuelve por la puerta (la RPC filtra por tienda y `has_store_access`).
 *   · La verificación comprueba la identidad EXACTA del producto.
 *   · Nunca se conserva un id que no haya sido verificado (fail-closed).
 *   · Un fallo de consulta NO es prueba de inexistencia; el rechazo de una
 *     búsqueda no bloquea las estrategias alternativas.
 *   · Si el respaldo alcanza el FINAL REAL del catálogo sin encontrar el id,
 *     puede clasificarse como no encontrado (recorrido completo = prueba).
 *   · Si el respaldo alcanza el LÍMITE de páginas con pendientes, es
 *     `incomplete` — el llamador avisa y exige selección manual.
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

/** Límite del término de búsqueda de la puerta (espeja POS_SEARCH_MAX=100 del
 *  contrato server-side `src/server/productos/contracts.ts`). El esquema de
 *  producto admite SKU/nombre sin tope de longitud, así que una sugerencia
 *  puede traer descriptivos MÁS LARGOS que el límite del término: el
 *  resolutor nunca envía un término por encima de este tope (la puerta lo
 *  rechazaría y abortaría la estrategia). NO se amplía el límite global ni se
 *  debilitan los controles anti-abuso. */
export const SEARCH_TERM_MAX = 100;

/** Tope de páginas de la paginación de respaldo (10 000 filas): acota la
 *  deambulación por catálogos enormes sin recorrerlos por siempre. Al agotar
 *  este tope con referencias pendientes el resultado es `incomplete` — el
 *  catálogo no está agotado, se alcanzó el límite de recorrido. */
const MAX_FALLBACK_PAGES = 20;

/** Término de búsqueda garantizado dentro del contrato de la puerta: recortado
 *  al PREFIJO más largo permitido (≤ SEARCH_TERM_MAX). El prefijo es el
 *  substring más selectivo que el propio descriptor contiene — la RPC busca
 *  con ILIKE «%término%», por lo que el producto objetivo SIEMPRE matchea su
 *  propio prefijo; si el prefijo genera demasiadas coincidencias o el
 *  descriptor cambió, la paginación de respaldo resuelve por identidad
 *  exacta. (Se evalua también el recorte por segmentos intermedios: se
 *  descarta porque un segmento NO-prefijo seguiría siendo substring y matchearía
 *  igual, pero con menor longitud útil y más consultas — el prefijo máximo
 *  domina en selectividad y coste.) */
export function searchTermForGate(term: string): string {
  const clean = term.trim();
  return clean.length > SEARCH_TERM_MAX ? clean.slice(0, SEARCH_TERM_MAX) : clean;
}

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
  /** true si la verificación NO pudo concluirse por un fallo de consulta o
   *  por el límite de recorrido de la paginación de respaldo: los
   *  «unresolved» de esa ronda NO pueden tratarse como inexistentes (fallo o
   *  truncamiento ≠ inexistencia). Un producto RESUELTO nunca convierte el
   *  resultado en incompleto: su verificación concluyó por una estrategia
   *  exitosa de la puerta oficial. */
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

  // 2) Búsqueda dirigida por SKU (identificador más selectivo) y por nombre —
  //    INDEPENDIENTES (defecto P2 de PR #1892): cada intento con su PROPIO
  //    control de error. Un rechazo/fallo de la búsqueda por SKU no impide
  //    intentar la búsqueda por nombre; un fallo de cualquiera no impide la
  //    paginación de respaldo. Un id solo se acepta si una página de la puerta
  //    devuelve la fila con ese id EXACTO; un término se envía siempre dentro
  //    del contrato de la puerta (prefijo ≤ SEARCH_TERM_MAX).
  const pending: SuggestedProductRef[] = [];
  for (const ref of unique.values()) {
    let row: CatalogProductRow | null = null;
    const skuTerm = ref.sku?.trim();
    const nameTerm = ref.name?.trim();
    if (skuTerm) {
      try {
        row = findExactRow(
          await deps.fetchPage({ searchTerm: searchTermForGate(skuTerm) }),
          ref.product_id,
        );
      } catch {
        // Rechazo/fallo de la consulta por SKU: NO es prueba de inexistencia
        // y NO bloquea el intento por nombre — el id sigue pendiente de
        // verificar por las estrategias siguientes.
      }
    }
    if (!row && nameTerm) {
      try {
        row = findExactRow(
          await deps.fetchPage({ searchTerm: searchTermForGate(nameTerm) }),
          ref.product_id,
        );
      } catch {
        // Ídem: un fallo de la búsqueda por nombre no impide la paginación
        // de respaldo (fail-closed honesto, jamás «producto inexistente»).
      }
    }
    if (row) resolved.set(ref.product_id, row);
    else pending.push(ref);
  }

  // 3) Paginación real de respaldo: SIEMPRE que queden pendientes — también
  //    tras búsquedas rechazadas/fallidas (§5.3 de la misión). Recorre el
  //    catálogo por páginas (offset 500, 1000, …) con parada temprana cuando
  //    no quedan pendientes, y distingue el fin REAL del catálogo (página
  //    vacía o corta) del LÍMITE DE RECORRIDO alcanzado (MAX_FALLBACK_PAGES
  //    con pendientes → incomplete: búsqueda truncada ≠ inexistencia).
  if (pending.length > 0) {
    let offset = POS_PAGE_SIZE;
    let catalogExhausted = false;
    for (let page = 0; page < MAX_FALLBACK_PAGES && pending.length > 0; page++) {
      let rows: readonly CatalogProductRow[];
      try {
        rows = await deps.fetchPage({ limit: POS_PAGE_SIZE, offset });
      } catch {
        // Fallo de consulta en el respaldo: no es prueba de inexistencia.
        incomplete = true;
        break;
      }
      if (rows.length === 0) {
        // Fin REAL del catálogo: los pendientes no están (inexistencia
        // probada por recorrido completo — todas las consultas concluyeron).
        catalogExhausted = true;
        break;
      }
      for (const row of rows) {
        if (isLinkableRow(row)) resolved.set(row.id, row);
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        if (resolved.has(pending[i].product_id)) pending.splice(i, 1);
      }
      if (rows.length < POS_PAGE_SIZE) {
        // Última página corta: fin REAL del catálogo alcanzado.
        catalogExhausted = true;
        break;
      }
      offset += POS_PAGE_SIZE;
    }
    // Límite de recorrido alcanzado con referencias pendientes: el catálogo
    // NO se agotó — la verificación quedó TRUNCADA → incomplete=true. Jamás
    // se presenta una búsqueda truncada como prueba de inexistencia.
    if (!catalogExhausted && pending.length > 0) incomplete = true;
  }

  const unresolvedRefs = [...unique.values()].filter((r) => !resolved.has(r.product_id));
  return { resolved, unresolvedRefs, incomplete };
}
