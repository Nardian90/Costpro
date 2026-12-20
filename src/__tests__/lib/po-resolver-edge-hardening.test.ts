/**
 * po-resolver-edge-hardening.test.ts — PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-
 * HARDENING-001 (2026-12-21).
 *
 * Suite unitaria determinista del defecto P2 de PR #1892 (revisión de Codex:
 * https://github.com/Nardian90/Costpro/pull/1892#discussion_r4989188586,
 * «Continue resolving after a rejected SKU search») + corrección del límite
 * de paginación de respaldo del resolutor.
 *
 * DEFECTO P2 (reproducido ANTES del fix con los casos 2/3/4/7/8/11b): el
 * `try/catch` envolvía AMBAS búsquedas dirigidas (SKU y nombre). Un SKU
 * válido de más de 100 caracteres —el esquema de producto admite
 * `sku: z.string().min(1)` sin tope— era RECHAZADO por la puerta
 * (`POS_SEARCH_MAX = 100` en `src/server/productos/contracts.ts`), el control
 * entraba en `catch`, NO se intentaba la búsqueda por nombre, `incomplete`
 * pasaba a true y la paginación de respaldo no se ejecutaba (exigía
 * `!incomplete`) → el vínculo de un producto válido de la tienda activa se
 * perdía y se forzaba re-selección manual.
 *
 * DEFECTO DE LÍMITE DE PAGINACIÓN (caso 12): al agotar MAX_FALLBACK_PAGES con
 * referencias pendientes el bucle terminaba SIN `incomplete=true` — el
 * catálogo no estaba agotado, solo el recorrido truncado — y el resolutor
 * presentaba una búsqueda TRUNCADA como prueba de inexistencia.
 *
 * La puerta mockeada es FIEL al contrato REAL de `GET /api/pos/products` →
 * RPC `get_products_for_pos`: filtro por tienda activa, ILIKE «contains» por
 * nombre/SKU, ORDER BY name, limit/offset (página de 500 = POS_PAGE_MAX) y
 * RECHAZO de términos de búsqueda superiores a POS_SEARCH_MAX=100 (el
 * contrato Zod de la puerta los rechaza → la llamada falla).
 *
 * Mapa de los 20 casos obligatorios de la misión (§6):
 *  · Casos 1-17 y 11b: ESTA suite (resolutor, deterministas).
 *  · Caso 18 (cantidad/coste intactos): suite de componentes
 *    `po-suggest-catalog-coverage.test.tsx` caso 7 (se conserva) + E2E real
 *    (qty 30 @ 10 persistida).
 *  · Caso 19 (aviso de verificación incompleta): suite de componentes caso 8
 *    (se conserva; el regex del aviso sigue matcheando el mensaje actualizado).
 *  · Caso 20 (selector manual y envío intactos): suite de componentes casos
 *    9-12 (se conservan) + E2E real de creación.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  resolveSuggestedProducts,
  type CatalogProductRow,
  type ResolveSuggestedProductsDeps,
} from '@/lib/purchase-orders/suggested-product-resolution';

/** Espejo del contrato REAL de la puerta (módulo sin dependencias):
 *  `POS_SEARCH_MAX = 100` y `POS_PAGE_MAX = 500` de
 *  `src/server/productos/contracts.ts`. */
const POS_SEARCH_MAX = 100;
const POS_PAGE_SIZE = 500;

/** SKU de 140 caracteres (el esquema de producto lo admite: min(1) sin tope). */
const LONG_SKU = `EDGELONG-${'K'.repeat(131)}`; // 9 + 131 = 140 chars
/** Prefijo que la puerta acepta: lo más largo permitido por POS_SEARCH_MAX. */
const LONG_SKU_PREFIX = LONG_SKU.slice(0, POS_SEARCH_MAX);
/** Nombre de 140 caracteres. */
const LONG_NAME = `Z9 Objetivo ${'L'.repeat(128)}`; // 12 + 128 = 140 chars
const LONG_NAME_PREFIX = LONG_NAME.slice(0, POS_SEARCH_MAX);

/** Tienda activa de la suite: 500 rellenos (primera página, ORDER BY name)…
 */
const BASE_ROWS: CatalogProductRow[] = Array.from({ length: 500 }, (_, i) => ({
  id: `active-${i}`,
  name: `AA Relleno ${String(i).padStart(4, '0')}`,
  sku: `AA-${i}`,
  unit_of_measure: 'unidad',
  source: 'local' as const,
}));

/** …y filas fuera de la primera página. */
const EDGE_ROWS: CatalogProductRow[] = [
  { id: 'active-500', name: 'B Producto Lejano', sku: 'B-500', unit_of_measure: 'caja', source: 'local' },
  { id: 'active-501', name: 'B Segundo Lejano', sku: 'B-501', unit_of_measure: 'saco', source: 'local' },
  // Objetivo con SKU > 100 (posición lejana: ordena al final por nombre).
  { id: 'active-long-sku', name: 'Z9 Objetivo SKU Largo', sku: LONG_SKU, unit_of_measure: 'caja', source: 'local' },
  // Objetivo con nombre > 100 (SKU válido y distinto).
  { id: 'active-long-name', name: LONG_NAME, sku: 'B-LONGNAME', unit_of_measure: 'kg', source: 'local' },
  // Fila maestra del Catálogo (aparece en la puerta, NO es vinculable).
  { id: 'master-1', name: 'C Producto Maestro', sku: 'C-MAESTRO', unit_of_measure: 'caja', source: 'master' },
];

/** Primera página real: las primeras 500 filas (ORDER BY name, limit 500). */
const FIRST_PAGE = BASE_ROWS;

/** Puerta FIEL al contrato real de `GET /api/pos/products`:
 *  · filtro por tienda activa (el catálogo inyectado YA es de la tienda),
 *  · ILIKE «contains» por nombre/SKU (case-insensitive),
 *  · ORDER BY name + limit/offset (página 500),
 *  · RECHAZO (error) de searchTerm > POS_SEARCH_MAX — el contrato Zod de la
 *    puerta lo rechaza y la llamada HTTP falla,
 *  · error simulado para términos que contengan `failTerms` (rechazo de
 *    consulta genérico: red/gateway),
 *  · registro de TODAS las llamadas (evidencia de la estrategia). */
function makeGate(
  catalog: readonly CatalogProductRow[],
  opts: { failTerms?: string[]; failAll?: boolean; enforceSearchMax?: boolean } = {},
) {
  const calls: Array<{ searchTerm?: string; limit?: number; offset?: number }> = [];
  const deps: ResolveSuggestedProductsDeps = {
    fetchPage: async (o) => {
      calls.push({ ...o });
      if (opts.failAll) throw new Error('ERR_QUERY: puerta caída');
      const term = (o.searchTerm || '').trim();
      if (opts.enforceSearchMax && term.length > POS_SEARCH_MAX) {
        throw new Error(`ERR_VALIDATION: searchTerm excede ${POS_SEARCH_MAX} caracteres`);
      }
      if (opts.failTerms?.some((t) => term.includes(t))) {
        throw new Error('ERR_QUERY: rechazo simulado de la puerta');
      }
      const tl = term.toLowerCase();
      let rows = catalog as CatalogProductRow[];
      if (tl) {
        rows = rows.filter(
          (r) => r.name.toLowerCase().includes(tl) || (r.sku || '').toLowerCase().includes(tl),
        );
      }
      rows = [...rows].sort((a, b) => `${a.name}`.localeCompare(`${b.name}`));
      const offset = o.offset ?? 0;
      const limit = o.limit ?? POS_PAGE_SIZE;
      return rows.slice(offset, offset + limit);
    },
  };
  return { deps, calls };
}

describe('PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001 — búsquedas independientes y límite de paginación', () => {
  it('1 · producto fuera de los primeros 500 con SKU normal: resuelto por búsqueda dirigida', async () => {
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], { enforceSearchMax: true });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')?.unit_of_measure).toBe('caja');
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    expect(calls.some((c) => c.searchTerm === 'B-500')).toBe(true);
    expect(calls.some((c) => (c.offset ?? 0) > 0)).toBe(false);
  });

  it('2 · P2 · producto fuera de los primeros 500 con SKU de 140 caracteres: resuelto (ningún término supera el límite de la puerta)', async () => {
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], { enforceSearchMax: true });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-long-sku', sku: LONG_SKU, name: 'Z9 Objetivo SKU Largo' }],
      FIRST_PAGE,
      deps,
    );
    // El vínculo EXACTO se conserva…
    expect(r.resolved.get('active-long-sku')).toMatchObject({
      id: 'active-long-sku',
      sku: LONG_SKU,
      unit_of_measure: 'caja',
    });
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    // …la búsqueda se envió con el PREFIJO compatible con la puerta (≤ 100)…
    expect(calls.some((c) => c.searchTerm === LONG_SKU_PREFIX)).toBe(true);
    // …y NINGUNA consulta superó el límite anti-abuso de la puerta.
    for (const c of calls) {
      expect((c.searchTerm || '').length).toBeLessThanOrEqual(POS_SEARCH_MAX);
    }
  });

  it('3 · P2 · producto con nombre de 140 caracteres: resuelto (término compatible con la puerta)', async () => {
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], { enforceSearchMax: true });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-long-name', sku: null, name: LONG_NAME }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-long-name')).toMatchObject({
      id: 'active-long-name',
      name: LONG_NAME,
      sku: 'B-LONGNAME',
    });
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    expect(calls.some((c) => c.searchTerm === LONG_NAME_PREFIX)).toBe(true);
    for (const c of calls) {
      expect((c.searchTerm || '').length).toBeLessThanOrEqual(POS_SEARCH_MAX);
    }
  });

  it('4 · P2 · SKU rechazado por la puerta (error): se intenta IGUAL la búsqueda por nombre y se resuelve', async () => {
    // La puerta rechaza la consulta cuyo término contenga el prefijo del SKU
    // (rechazo simulado: error de consulta) — el nombre es válido y único.
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], {
      enforceSearchMax: true,
      failTerms: ['RECHAZO-4'],
    });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'RECHAZO-4', name: 'B Producto Lejano' }],
      FIRST_PAGE,
      deps,
    );
    // La búsqueda por nombre SE EJECUTÓ pese al rechazo del SKU…
    expect(calls.some((c) => c.searchTerm === 'B Producto Lejano')).toBe(true);
    // …y el producto válido de la tienda activa conservó su vínculo exacto.
    expect(r.resolved.get('active-500')?.id).toBe('active-500');
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false); // verificación CONCLUIDA por otra estrategia
  });

  it('5 · búsqueda por SKU sin resultados y nombre válido con homónimos: el ID exacto se recupera', async () => {
    // El SKU de la sugerencia ya no existe en el catálogo (descriptivo
    // obsoleto), el nombre tiene homónimos: solo el id EXACTO se acepta.
    const homonyms: CatalogProductRow[] = [
      { id: 'homo-a', name: 'B Producto Lejano', sku: 'VIEJO-A', unit_of_measure: 'caja', source: 'local' },
      { id: 'active-500', name: 'B Producto Lejano', sku: 'B-500', unit_of_measure: 'caja', source: 'local' },
    ];
    const { deps } = makeGate([...BASE_ROWS, ...homonyms]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'SKU-DESAPARECIDO', name: 'B Producto Lejano' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')?.sku).toBe('B-500'); // fila del id EXACTO
    expect(r.resolved.has('homo-a')).toBe(false); // homónimo jamás aceptado
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
  });

  it('6 · SKU y nombre no resuelven: se ejecuta la paginación de respaldo', async () => {
    // Descriptivos totalmente obsoletos: ni SKU ni nombre matchean → respaldo.
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-501', sku: 'SKU-OBSOLETO', name: 'Nombre Obsoleto' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-501')?.id).toBe('active-501');
    expect(calls.some((c) => (c.offset ?? 0) === POS_PAGE_SIZE)).toBe(true);
    expect(r.incomplete).toBe(false);
  });

  it('7 · P2 · error en la búsqueda por SKU: NO bloquea la paginación de respaldo', async () => {
    // SKU rechazado (error), nombre sin resultados → el respaldo corre igual
    // y encuentra el producto por su id exacto.
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], {
      failTerms: ['RECHAZADO-7'],
    });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-501', sku: 'RECHAZADO-7', name: 'Nombre Inexistente' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-501')?.id).toBe('active-501');
    expect(calls.some((c) => (c.offset ?? 0) === POS_PAGE_SIZE)).toBe(true);
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
  });

  it('8 · P2 · error en la búsqueda por nombre: NO bloquea la paginación de respaldo', async () => {
    // SKU sin resultados, búsqueda por nombre rechazada (error) → respaldo.
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS], {
      failTerms: ['NOMBRE-RECHAZADO'],
    });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'B-SIN-MATCH', name: 'NOMBRE-RECHAZADO' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')?.id).toBe('active-500');
    expect(calls.some((c) => (c.offset ?? 0) === POS_PAGE_SIZE)).toBe(true);
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
  });

  it('9 · resultados homónimos: solo se acepta el ID exacto, nunca la coincidencia de nombre', async () => {
    const homonyms: CatalogProductRow[] = [
      { id: 'homo-b', name: 'B Segundo Lejano', sku: 'HOMO-B', unit_of_measure: 'kg', source: 'local' },
      { id: 'active-501', name: 'B Segundo Lejano', sku: 'B-501', unit_of_measure: 'saco', source: 'local' },
    ];
    const { deps } = makeGate([...BASE_ROWS, ...homonyms]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-501', sku: 'NO-COINCIDE', name: 'B Segundo Lejano' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-501')?.sku).toBe('B-501');
    expect(r.resolved.get('active-501')?.unit_of_measure).toBe('saco');
    expect(r.unresolvedRefs).toHaveLength(0);
  });

  it('10 · más de 500 coincidencias de búsqueda: no se acepta un producto equivocado y el respaldo recupera el id exacto', async () => {
    // 600 homónimos idénticos (mismo nombre y SKU compartido) que saturan la
    // página de búsqueda (500); el objetivo es el ÚLTIMO (posición 600 del
    // bloque homónimo, fuera de la página de búsqueda). El resolutor NO debe
    // aceptar ningún homónimo equivocado: solo el id EXACTO — y si la
    // búsqueda dirigida no basta, el respaldo lo encuentra.
    const homonyms: CatalogProductRow[] = Array.from({ length: 600 }, (_, i) => ({
      id: `homo-${i}`,
      name: 'H Homónimo Idéntico',
      sku: 'HOMO-COMPARTIDO',
      unit_of_measure: 'unidad',
      source: 'local' as const,
    }));
    const target = homonyms[599]; // posición 600 del bloque → fuera de la página de búsqueda
    const { deps, calls } = makeGate([...BASE_ROWS, ...homonyms]);
    const r = await resolveSuggestedProducts(
      [{ product_id: target.id, sku: 'HOMO-COMPARTIDO', name: 'H Homónimo Idéntico' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get(target.id)?.id).toBe(target.id);
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    // Las búsquedas saturadas no aceptaron homónimos: el respaldo corrió.
    expect(calls.some((c) => (c.offset ?? 0) > 0)).toBe(true);
  });

  it('11 · catálogo agotado: no encontrado, incomplete=false, con todas las consultas exitosas', async () => {
    // Catálogo de 1000 filas: primera página + 1 página de respaldo completa
    // + página vacía = fin REAL del catálogo alcanzado → no encontrado es una
    // clasificación PROBADA (no un recorrido truncado).
    const catalog = [
      ...BASE_ROWS,
      ...Array.from({ length: 500 }, (_, i) => ({
        id: `m-${i}`,
        name: `MM Extra ${String(i).padStart(4, '0')}`,
        sku: `MM-${i}`,
        unit_of_measure: 'unidad',
        source: 'local' as const,
      })),
    ];
    const { deps, calls } = makeGate(catalog);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'fantasma-11', sku: 'FANTASMA-11', name: 'Fantasma Once' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('fantasma-11')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['fantasma-11']);
    expect(r.incomplete).toBe(false);
    // 2 búsquedas dirigidas + 2 páginas de respaldo (offset 500 y 1000).
    expect(calls.filter((c) => c.searchTerm)).toHaveLength(2);
    expect(calls.filter((c) => !c.searchTerm).map((c) => c.offset)).toEqual([500, 1000]);
  });

  it('11b · búsqueda rechazada + catálogo agotado: no encontrado PROBADO (incomplete=false)', async () => {
    // La búsqueda por SKU fue rechazada (error) y el nombre no matchea, pero
    // la paginación de respaldo alcanza el FINAL REAL del catálogo: la
    // inexistencia queda probada por recorrido completo — NO se marca
    // incomplete (el rechazo de una consulta no es una verificación truncada
    // cuando el respaldo cubrió todo el catálogo).
    const catalog = [
      ...BASE_ROWS,
      ...Array.from({ length: 300 }, (_, i) => ({
        id: `n-${i}`,
        name: `NN Extra ${String(i).padStart(4, '0')}`,
        sku: `NN-${i}`,
        unit_of_measure: 'unidad',
        source: 'local' as const,
      })),
    ];
    const { deps, calls } = makeGate(catalog, { failTerms: ['RECHAZO-11B'] });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'fantasma-11b', sku: 'RECHAZO-11B', name: 'Fantasma Once B' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('fantasma-11b')).toBe(false);
    expect(r.unresolvedRefs).toHaveLength(1);
    expect(r.incomplete).toBe(false);
    // SKU rechazado + nombre sin match + respaldo hasta el fin real (página corta).
    expect(calls.filter((c) => c.searchTerm)).toHaveLength(2);
    expect(calls.filter((c) => !c.searchTerm).map((c) => c.offset)).toEqual([500]);
  });

  it('12 · límite de páginas de respaldo alcanzado con pendientes: incomplete=true (búsqueda truncada ≠ inexistencia)', async () => {
    // Catálogo de 12 000 filas (24 páginas) donde el producto NO existe en el
    // tramo recorrido: al agotar MAX_FALLBACK_PAGES con referencias
    // pendientes, el resolutor debe reportar incomplete=true — el catálogo NO
    // se agotó, se alcanzó el LÍMITE de recorrido.
    const bigRows: CatalogProductRow[] = Array.from({ length: 12000 }, (_, i) => ({
      id: `big-${i}`,
      name: `Z Relleno ${String(i).padStart(5, '0')}`,
      sku: `Z-${i}`,
      unit_of_measure: 'unidad',
      source: 'local' as const,
    }));
    const { deps, calls } = makeGate(bigRows);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'no-existe-12', sku: 'INEXISTENTE-12', name: 'No Existe Doce' }],
      bigRows.slice(0, POS_PAGE_SIZE),
      deps,
    );
    expect(r.resolved.has('no-existe-12')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['no-existe-12']);
    // CORRECCIÓN de la misión: recorrido truncado → incomplete=true.
    expect(r.incomplete).toBe(true);
    // 2 búsquedas (SKU, nombre) + las 20 páginas del tope — sin barrido ilimitado.
    expect(calls.filter((c) => c.searchTerm)).toHaveLength(2);
    expect(calls.filter((c) => !c.searchTerm)).toHaveLength(20);
  });

  it('13 · producto de otra tienda: rechazado (la puerta de la tienda activa jamás lo devuelve)', async () => {
    const { deps } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'otra-tienda-99', sku: 'AJENA-99', name: 'Producto Ajeno' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('otra-tienda-99')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['otra-tienda-99']);
    expect(r.incomplete).toBe(false);
  });

  it('14 · producto inexistente: nunca se inventa ni conserva un ID', async () => {
    const { deps } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'fantasma-14', sku: 'FANTASMA-14', name: 'Fantasma Catorce' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('fantasma-14')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['fantasma-14']);
    // El mapa solo contiene filas REALES devueltas por la puerta.
    for (const [id, row] of r.resolved) {
      expect(row.id).toBe(id);
    }
  });

  it('15 · fila master del Catálogo: sigue sin ser vinculable', async () => {
    const { deps } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'master-1', sku: 'C-MAESTRO', name: 'C Producto Maestro' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.has('master-1')).toBe(false);
    expect(r.unresolvedRefs.map((u) => u.product_id)).toEqual(['master-1']);
  });

  it('16 · descriptivos antiguos: la fila resuelta sincroniza los datos VIGENTES del catálogo', async () => {
    const { deps } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-500', sku: 'SKU-OBSOLETO-16', name: 'Nombre Obsoleto 16' }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')).toMatchObject({
      id: 'active-500',
      name: 'B Producto Lejano', // vigente, no el obsoleto de la sugerencia
      sku: 'B-500',
      unit_of_measure: 'caja',
    });
  });

  it('17 · deduplicación por product_id: una sola estrategia de búsqueda por producto', async () => {
    const { deps, calls } = makeGate([...BASE_ROWS, ...EDGE_ROWS]);
    const r = await resolveSuggestedProducts(
      [
        { product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano' },
        { product_id: 'active-500', sku: 'B-500', name: 'B Producto Lejano (duplicado)' },
      ],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-500')?.id).toBe('active-500');
    expect(r.unresolvedRefs).toHaveLength(0);
    const skuSearches = calls.filter((c) => c.searchTerm === 'B-500');
    expect(skuSearches).toHaveLength(1);
  });

  it('18 · nunca se envía a la puerta un término superior a 100 caracteres (SKU y nombre largos simultáneos)', async () => {
    // El esquema de producto admite SKU y nombre sin tope de longitud; el
    // resolutor debe mantener AMBOS términos dentro del contrato de la puerta
    // sin perder capacidad de búsqueda ni identidad exacta.
    const rows: CatalogProductRow[] = [
      ...BASE_ROWS,
      { id: 'active-both-long', name: LONG_NAME, sku: LONG_SKU, unit_of_measure: 'caja', source: 'local' },
    ];
    const { deps, calls } = makeGate(rows, { enforceSearchMax: true });
    const r = await resolveSuggestedProducts(
      [{ product_id: 'active-both-long', sku: LONG_SKU, name: LONG_NAME }],
      FIRST_PAGE,
      deps,
    );
    expect(r.resolved.get('active-both-long')?.id).toBe('active-both-long');
    expect(r.unresolvedRefs).toHaveLength(0);
    expect(r.incomplete).toBe(false);
    // Búsqueda por SKU con el prefijo permitido (el nombre ni siquiera hizo
    // falta: el SKU largo resolvó con su prefijo).
    expect(calls.some((c) => c.searchTerm === LONG_SKU_PREFIX)).toBe(true);
    for (const c of calls) {
      expect((c.searchTerm || '').length).toBeLessThanOrEqual(POS_SEARCH_MAX);
    }
  });
});
