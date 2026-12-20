# Diagnóstico — Defecto P2 de PR #1892 (discussion_r4989188586) y límite de paginación

**Misión:** PURCHASE-ORDER-SUGGEST-RESOLVER-EDGE-HARDENING-001 · **Base:** `783c0aaf090d82e257f145f28e0a4620f9476932` (HEAD real de `origin/main`, verificado por fetch + API)

## 1. Comentario P2 original (Codex, 2026-12-19T18:01:19Z)

> **Continue resolving after a rejected SKU search** — When a valid product outside the
> first 500 has an SKU longer than `POS_SEARCH_MAX` (100)—allowed by the product
> schema—the SKU search is rejected. Because the `try` covers both directed searches,
> this skips trying the product name; it also sets `incomplete`, which prevents fallback
> pagination. The valid product then loses its link and requires manual reselection.
> Handle a rejected SKU search independently so name search and fallback pagination can
> still run.

URL: https://github.com/Nardian90/Costpro/pull/1892#discussion_r4989188586
Estado al inicio de la misión: **pendiente, sin resolver** (único review comment del PR, sin respuestas — verificado por API `GET /pulls/1892/comments`).

## 2. Cadena exacta del defecto (código en el HEAD real, pre-fix)

En `src/lib/purchase-orders/suggested-product-resolution.ts` (antes del fix):

1. El esquema de producto admite `sku: z.string().min(1)` y `name: z.string().min(1)`
   SIN tope de longitud (`src/validation/schemas.ts`).
2. La puerta `GET /api/pos/products` rechaza cualquier `searchTerm` mayor de
   `POS_SEARCH_MAX = 100` (`src/server/productos/contracts.ts`, Zod `.max(100)`) → la
   llamada HTTP falla (400) → `fetchPosProductsPage` propaga el error.
3. El resolutor envolvía AMBAS búsquedas dirigidas (SKU y nombre) en UN único
   `try/catch` (bloque del paso 2 del algoritmo):
   - SKU de 133 caracteres → puerta rechaza → `catch` → `incomplete = true`.
   - El `if (!row && nameTerm)` quedaba DENTRO del mismo `try`: la búsqueda por nombre
     NUNCA se ejecutaba.
4. La paginación de respaldo estaba gated por `if (pending.length > 0 && !incomplete)`:
   con `incomplete=true` NO se ejecutaba.
5. Resultado: producto VÁLIDO de la tienda activa pierde su vínculo → línea sin
   `product_id` → el envío exige re-selección manual.

## 3. Defecto adicional confirmado: límite de paginación (§4 de la misión)

`MAX_FALLBACK_PAGES = 20` (10 000 filas de recorrido tras la primera página). Al agotar
las 20 páginas con referencias pendientes el bucle terminaba **sin**
`incomplete = true`: el catálogo NO estaba agotado (12 000 filas en el caso de prueba),
solo se alcanzó el límite artificial de recorrido → una búsqueda TRUNCADA se presentaba
como prueba de inexistencia.

## 4. Reproducción determinista (ANTES del fix)

Suite nueva `src/__tests__/lib/po-resolver-edge-hardening.test.ts` con puerta FIEL al
contrato real (ILIKE contains, ORDER BY name, limit/offset 500, **rechazo de términos
> 100 caracteres** — como el contrato Zod real).

Ejecución pre-fix contra el código de `783c0aaf0` (vitest):

- **8 FAIL / 11 PASS (19 tests)** — `prefail-fail-list.txt` + `prefail-vitest-report.json`:
  1. `2 · producto fuera de los primeros 500 con SKU de 140 caracteres: resuelto` — FAIL (vínculo perdido)
  2. `3 · producto con nombre de 140 caracteres: resuelto` — FAIL (ídem)
  3. `4 · SKU rechazado por la puerta (error): se intenta IGUAL la búsqueda por nombre` — FAIL (nombre no intentado)
  4. `7 · error en la búsqueda por SKU: NO bloquea la paginación de respaldo` — FAIL (respaldo bloqueado)
  5. `8 · error en la búsqueda por nombre: NO bloquea la paginación de respaldo` — FAIL (ídem)
  6. `11b · búsqueda rechazada + catálogo agotado: no encontrado PROBADO` — FAIL (incomplete=true incorrecto)
  7. `12 · límite de páginas de respaldo alcanzado con pendientes: incomplete=true` — FAIL (incomplete=false incorrecto)
  8. `18 · nunca se envía a la puerta un término superior a 100 caracteres` — FAIL (término rechazado → sin resolver)

La suite de componentes `po-suggest-catalog-coverage.test.tsx` caso 13 (SKU de 140
caracteres a través de la UI real con puerta fiel que rechaza >100) también FAIL pre-fix
y PASS post-fix.

## 5. Corrección aplicada (mismo archivo, cero cambios server-side)

1. **`searchTermForGate(term)`** (exportado): recorta el término al PREFIJO más largo
   permitido (≤ SEARCH_TERM_MAX=100, espejo del contrato). El ILIKE «contains» de la RPC
   matchea el descriptor completo contra su propio prefijo (el prefijo es substring del
   descriptor); segmentos intermedios se evaluaron y descartaron (menor selectividad
   útil, más consultas). El límite global de la puerta NO se toca.
2. **Búsquedas independientes**: cada intento (SKU / nombre) con su PROPIO `try/catch`;
   el fallo de uno no aborta el otro ni el respaldo.
3. **Respaldo SIEMPRE que queden pendientes** (se eliminó el gate `!incomplete`), con
   distinción explícita: página vacía o corta = fin REAL del catálogo (inexistencia
   probada, `incomplete=false`); agotar `MAX_FALLBACK_PAGES` con pendientes =
   `incomplete=true` (recorrido truncado ≠ inexistencia).
4. **`incomplete`**: solo fallo de consulta del respaldo o límite de recorrido con
   pendientes. Una referencia RESUELTA por cualquier estrategia exitosa no produce
   `incomplete` (su verificación concluyó).
5. Aviso de la UI actualizado: «…(error de consulta o límite de recorrido)» — distingue
   la verificación incompleta de la inexistencia.

Post-fix: **19/19 PASS** en la suite nueva + **12/12** en la previa (test 10 de la
suite previa actualizado a la semántica corregida — codificaba el defecto del límite de
paginación; ver worklog §4) + **14/14** componentes (incl. caso 13 nuevo) + **243/243**
en los 22 archivos de tests afectados.
