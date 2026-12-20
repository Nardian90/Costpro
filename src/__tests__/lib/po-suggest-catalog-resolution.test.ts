/**
 * po-suggest-catalog-resolution.test.ts — PURCHASE-ORDER-SUGGEST-CATALOG-
 * COVERAGE-001 (2026-12-20).
 *
 * Suite unitaria del resolutor exacto de productos sugeridos
 * (`src/lib/purchase-orders/suggested-product-resolution.ts`), con una puerta
 * FIEL a la semántica REAL de `GET /api/pos/products` → RPC
 * `get_products_for_pos`: filtro por tienda activa (solo devuelve filas de
 * esa tienda), ILIKE por nombre/SKU, ORDER BY name, limit/offset con página
 * de 500 (POS_PAGE_MAX). El catálogo de la tienda tiene MÁS de 500 filas, de
 * modo que la paginación y la búsqueda dirigida se ejercitan de verdad.
 *
 * La prueba contra la puerta REAL (BD aislada CostproE2E) vive en
 * `e2e/purchase-order-suggest-resolution.spec.ts`.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  resolveSuggestedProducts,
  type CatalogProductRow,
  type SuggestedProductRef,
  type ResolveSuggestedProductsDeps,
} from '@/lib/purchase-orders/suggested-product-resolution';

/** Tienda activa de los tests (la puerta solo devuelve filas de esta tienda). */
const ACTIVE_STORE_ROWS: CatalogProductRow[] = [
  // 500 rellenos (posiciones 0..499 de la primera página, ORDER BY name)…
  ...Array.from({ length: 500 }, (_, i) => ({
    id: `active-${i}`,
    name: `A Relleno ${String(i).padStart(4, '0')}`,
    sku: `A-${i}`,
    unit_of_measure: 'unidad',
    source: 'local' as const,
  })),
  // …y filas de la posición 500 en adelante (fuera de la primera página):
  { id: 'active-500', name: 'B Producto Lejano', sku: 'B-500', unit_of_measure: 'caja', source: 'local' },
  { id: 'active-501', name: 'B Segundo Lejano', sku: 'B-501', unit_of_measure: 'saco', source: 'local' },
  // Fila maestra del Catálogo (aparece en la puerta, NO es vinculable):
  { id: 'master-1', name: 'C Producto Maestro', sku: 'C-MAESTRO', unit_of_measure: 'caja', source: 'master' },
];

/** Primera página real: las primeras 500 filas (ORDER BY name, limit 500). */
const FIRST_PAGE = ACTIVE_STORE_ROWS.slice(0, 500);

/** Puerta FIEL: ILIKE nombre/SKU + ORDER BY name + limit/offset (500/página). */
function makeFaithfulDoor(opts: { fail?: boolean } = {}) {
  const calls: Array<{ searchTerm?: string; limit?: number; offset?: number }> = [];
  const deps: ResolveSuggestedProductsDeps = {
    fetchPage: async (o: { searchTerm?: string; limit?: number; offset?: number }) => {
      calls.push({ ...o });
      if (opts.fail) throw new Error('ERR_QUERY: puerta caída');
      const term = (o.searchTerm || '').trim().toLowerCase();
      let rows = ACTIVE_STORE_ROWS;
      if (term) {
        rows = rows.filter(
          (r) =>
            r.name.toLowerCase().includes(term) ||
            (r.sku || '').toLowerCase().includes(term),
        );
      }
      rows = [...rows].sort((a, b) => `${a.name}`.localeCompare(`${b.name}`));
      const offset = o.offset ?? 0;
      const limit = o.limit ?? 500;
      return rows.slice(offset, offset + limit);
    },
  };
  return { deps, calls };
}

describe('PURCHASE-ORDER-SUGGEST-CATALOG-COVERAGE-001 — resolutor exacto de sugerencias', () => {
  it('1 · producto de la primera página: resuelto sin consultas extra', async () => {
    const { deps, calls } = makeFaithfulDoor();
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-0', sku: 'A-0', name: 'A Relleno 0000' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-0')?.name).toBe('A Relleno 0000');
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    expect(calls).toHaveLength(0); // 0 consultas: camino rápido
  });

  it('2 · producto después de los primeros 500 (posición 501): resuelto por búsqueda dirigida por SKU', async () => {
    const { deps, calls } = makeFaithfulDoor();
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')).toBeTruthy();
    expect(r.resolved.get('active-500')?.unit_of_measure).toBe('caja');
    expect(r.unresolvedRefs).toHaveLength(0);
    // Estrategia real ejercitada: búsqueda por el SKU exacto contra la puerta.
    expect(calls.some((c) => c.searchTerm === 'B-500')).toBe(true);
    // …y sin necesidad de paginar (la búsqueda dirigida bastó).
    expect(calls.some((c) => (c.offset ?? 0) > 0)).toBe(false);
  });

  it('2b · producto después de los 500 SIN descriptivos fiables: resuelto por paginación real', async () => {
    const { deps, calls } = makeFaithfulDoor();
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-501', sku: null, name: 'Dato antiguo sin valor' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-501')).toBeTruthy();
    expect(r.resolved.get('active-501')?.name).toBe('B Segundo Lejano');
    expect(r.unresolvedRefs).toHaveLength(0);
    // Estrategia real ejercitada: la puerta recibió la página offset=500.
    expect(calls.some((c) => c.offset === 500)).toBe(true);
  });

  it('2c · búsqueda por SKU con resultados homónimos: la identidad se comprueba por id EXACTO, no por nombre', async () => {
    const { deps } = makeFaithfulDoor();
    // Dos productos con el MISMO nombre; la sugerencia trae el id del
    // segundo (posición 501). La búsqueda por nombre devuelve ambos: el
    // resolutor debe quedarse con el de id exacto.
    const rows = [
      ...ACTIVE_STORE_ROWS,
      { id: 'active-502', name: 'B Segundo Lejano', sku: 'B-502', unit_of_measure: 'kg', source: 'local' },
    ];
    const deps502: ResolveSuggestedProductsDeps = {
      fetchPage: async (o) => {
        const term = (o.searchTerm || '').trim().toLowerCase();
        let filtered = rows;
        if (term) {
          filtered = filtered.filter(
            (r) => r.name.toLowerCase().includes(term) || (r.sku || '').toLowerCase().includes(term),
          );
        }
        filtered = [...filtered].sort((a, b) => `${a.name}`.localeCompare(`${b.name}`));
        const offset = o.offset ?? 0;
        const limit = o.limit ?? 500;
        return filtered.slice(offset, offset + limit);
      },
    };
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-502', sku: 'NO-COINCIDE', name: 'B Segundo Lejano' }],
      FIRST_PAGE,
      deps502,
    );
    expect(r.resolved.get('active-502')?.sku).toBe('B-502');
    expect(r.unresolvedRefs).toHaveLength(0);
    void deps;
  });

  it('3 · producto de otra tienda: la puerta nunca lo devuelve → no resuelto (aislamiento)', async () => {
    const { deps, calls } = makeFaithfulDoor();
    // La puerta del test solo devuelve filas de la tienda activa: el id
    // ajeno jamás aparece (igual que la RPC con filtro de tienda).
    const r = await resolveSuggestedProducts(
      [{ product_id: 'otra-tienda-9', sku: 'AJENA-9', name: 'Producto Ajeno' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('otra-tienda-9')).toBe(false);
    expect(r.unresolvedRefs).toHaveLength(1);
    expect(r.incomplete).toBe(false);
  });

  it('4 · producto inexistente: no resuelto, sin inventar id', async () => {
    const { deps } = makeFaithfulDoor();
    const r = await resolveSuggestedProducts(
      [{ product_id: 'fantasma', sku: 'FANTA', name: 'Fantasma' }],
      FIRST_PAGE,
      deps,
    );
    // El fantasma no se inventa ni se conserva…
    expect(r.resolved.has('fantasma')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['fantasma']);
    expect(r.incomplete).toBe(false);
    // …y el mapa solo contiene filas reales devueltas por la puerta (la
    // primera página + las que cruzó en el respaldo).
    expect(r.resolved.size).toBe(502); // 500 de la 1.ª página + B-500 + B-501
  });

  it('5 · descriptivos antiguos: la fila resuelta trae los datos VIGENTES del catálogo', async () => {
    const { deps } = makeFaithfulDoor();
    // La sugerencia trae SKU/nombre obsoletos de un producto vigente que
    // está fuera de la primera página: la paginación lo encuentra por id y
    // la fila devuelta es la VIGENTE (nombre/SKU/UM actuales).
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'SKU-OBSOLETO', name: 'Nombre Obsoleto' }],
      FIRST_PAGE,
      deps,
    );
    const row = r.resolved.get('active-500');
    expect(row).toMatchObject({
      id: 'active-500',
      name: 'B Producto Lejano', // vigente, no el obsoleto de la sugerencia
      sku: 'B-500',
      unit_of_measure: 'caja',
    });
  });

  it('6 · referencias duplicadas: una sola resolución por product_id (dedupe)', async () => {
    const { deps, calls } = makeFaithfulDoor();
    const refs: SuggestedProductRef[] = [
      { product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano' },
      { product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano (duplicado)' },
    ];
    const r = await resolveSuggestedProducts(refs, FIRST_PAGE, deps);
    expect(r.resolved.get('active-500')?.name).toBe('B Producto Lejano'); // gana el primero
    expect(r.unresolvedRefs).toHaveLength(0);
    // Una única pareja de búsquedas por id (SKU, y no dos veces).
    const skuSearches = calls.filter((c) => c.searchTerm === 'B-500');
    expect(skuSearches.length).toBe(1);
  });

  it('7 · consulta fallida: incompleta, NO clasifica como inexistente (fail-closed)', async () => {
    const { deps } = makeFaithfulDoor({ fail: true });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano' }],
      FIRST_PAGE,
      deps,
    );
    // Sin id verificado (nunca se conserva)…
    expect(r.resolved.has('active-500')).toBe(false);
    expect(r.unresolvedRefs).toHaveLength(1);
    // …pero la bandera incomplete distingue el ERROR de consulta de la
    // inexistencia probada.
    expect(r.incomplete).toBe(true);
  });

  it('8 · fila maestra del Catálogo (source=master): no es vinculable → no resuelta', async () => {
    const { deps } = makeFaithfulDoor();
    const r = await resolveSuggestedProducts(
      [{ product_id: 'master-1', sku: 'C-MAESTRO', name: 'C Producto Maestro' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('master-1')).toBe(false);
    expect(r.unresolvedRefs).toHaveLength(1);
  });

  it('9 · paginación con parada temprana: al encontrar todos los pendientes no pide más páginas', async () => {
    const { deps, calls } = makeFaithfulDoor();
    // Tres productos fuera de la primera página, sin descriptivos útiles:
    // la paginación debe resolverlos y DETENERSE en cuanto no queden.
    const refs = [
      { product_id: 'active-500', sku: null as string | null, name: null as string | null },
      { product_id: 'active-501', sku: null, name: null },
      { product_id: 'master-1', sku: null, name: null },
    ];
    const r = await resolveSuggestedProducts(refs, FIRST_PAGE, deps);
    expect(r.resolved.has('active-500')).toBe(true);
    expect(r.resolved.has('active-501')).toBe(true);
    expect(r.resolved.has('master-1')).toBe(false); // maestra: no vinculable
    // Una ÚNICA página de respaldo (offset 500) encontró todo lo linkable y
    // el maestro quedó pendiente solo hasta agotar esa página corta.
    const offsets = calls.filter((c) => (c.offset ?? 0) > 0).map((c) => c.offset);
    expect(offsets).toEqual([500]);
  });

  it('10 · tope de páginas de respaldo alcanzado con pendientes: recorrido TRUNCADO → incomplete=true (no «inexistente»)', async () => {
    // PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001 (2026-12-21): este
    // caso codificaba la semántica defectuosa corregida por la misión (el
    // bucle terminaba sin incomplete al agotar el tope con pendientes,
    // presentando una búsqueda TRUNCADA como prueba de inexistencia). Semántica
    // correcta: catálogo de 12 000 filas (24 páginas) donde el producto NO
    // aparece en el tramo recorrido → al agotar el tope de 20 páginas con la
    // referencia pendiente, el resultado es incomplete=true (el catálogo NO se
    // agotó; el recorrido se truncó en el límite). El id jamás se inventa y el
    // tope de páginas se respeta (sin barrido ilimitado). El caso
    // «catálogo agotado → incomplete=false» se cubre en
    // po-resolver-edge-hardening.test.ts (casos 11 y 11b).
    const bigRows: CatalogProductRow[] = Array.from({ length: 12000 }, (_, i) => ({
      id: `big-${i}`,
      name: `Z Relleno ${String(i).padStart(5, '0')}`,
      sku: `Z-${i}`,
      unit_of_measure: 'unidad',
      source: 'local' as const,
    }));
    const fetchPage = vi.fn(async (o: { searchTerm?: string; limit?: number; offset?: number }) => {
      const term = (o.searchTerm || '').trim().toLowerCase();
      if (term) {
        return bigRows.filter(
          (r) => r.name.toLowerCase().includes(term) || (r.sku || '').toLowerCase().includes(term),
        );
      }
      const offset = o.offset ?? 0;
      const limit = o.limit ?? 500;
      return bigRows.slice(offset, offset + limit);
    });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'no-existe', sku: 'INEXISTENTE', name: 'No Existe' }],
      bigRows.slice(0, 500),
      { fetchPage },
    );
    expect(r.resolved.has('no-existe')).toBe(false);
    expect(r.unresolvedRefs).toHaveLength(1);
    // Recorrido truncado (20 páginas de 500 = 10 000 filas de un catálogo de
    // 12 000) con referencia pendiente → incomplete=true: la interfaz debe
    // mostrar el aviso de verificación incompleta y exigir selección manual.
    expect(r.incomplete).toBe(true);
    // 2 búsquedas (SKU, nombre) + 20 páginas de respaldo (tope) + nada más.
    const searches = fetchPage.mock.calls.filter((c) => c[0]?.searchTerm).length;
    const pages = fetchPage.mock.calls.filter((c) => !c[0]?.searchTerm).length;
    expect(searches).toBe(2);
    expect(pages).toBe(20);
  });
});
