# Diagnóstico — defecto P2 reproducido en HEAD real `13b2e75f…` (antes del fix)

**Fecha:** 2026-12-20 · **Misión:** PURCHASE ORDER SUGGESTATION CATALOG COVERAGE 001.
**HEAD verificado:** `origin/main` = `13b2e75fe5627606b3080383dfff4f9328a1b931` (fetch +
GitHub API; 0 PRs abiertos concurrentes; ningún commit posterior toca OC/productos).

## 1. Cadena causal verificada en el código (líneas de HEAD)

1. `PurchaseOrdersView.tsx` carga el catálogo inicial con `useProducts(activeStoreId)` —
   SIN paginación adicional: el hook consulta la puerta `GET /api/pos/products` → RPC
   `get_products_for_pos` con `p_limit` por defecto **500** y `ORDER BY p.name`
   (migración `20260803000007_v2_13_7_get_products_for_pos_limit.sql`, vigente en
   `20261101130000_cp_catalogo_visibilidad_maestro.sql`).
2. `catalogById` se construía **solo** con esos resultados (excluyendo filas master).
3. `handleSuggest` verificaba cada sugerencia con `catalogById.get(s.product_id)`.
4. Consecuencia (defecto P2, comentario de Codex
   `pulls/1889#discussion_r4988386631`): una sugerencia con `product_id` VÁLIDO cuyo
   producto pertenece a la tienda activa pero está **después de los primeros 500**
   registros (por ORDER BY name) queda «no verificable» → la línea pierde el vínculo y
   el usuario debe re-seleccionar el producto manualmente.

## 2. Reproducción determinista (ANTES de implementar la solución)

Prueba: `src/__tests__/components/po-suggest-catalog-coverage.test.tsx`, caso
**«2 · producto sugerido DESPUÉS de los primeros 500: vínculo conservado vía búsqueda
dirigida por SKU»** — ejecutada contra el código SIN corregir:

```text
bunx vitest run src/__tests__/components/po-suggest-catalog-coverage.test.tsx -t "DESPUÉS de los primeros 500"

 FAIL  ... > 2 · producto sugerido DESPUÉS de los primeros 500: vínculo conservado vía búsqueda dirigida por SKU
 TypeError: Cannot read properties of undefined (reading '0')
 ❯ ...test.tsx:256:52 → const payload = createMutateAsync.mock.calls[0][0];
 Tests  1 failed | 12 skipped (13)
```

**Interpretación literal:** el mock del catálogo de la primera página NO contiene al
producto objetivo (`prod-501`, válido, de la tienda activa, posición >500) y el código
VIGENTE lo trata como no verificable → la línea queda SIN `product_id` → el envío se
bloquea («Agrega al menos un item» / bloqueo de validación) → **nunca ocurre el POST**
(`createMutateAsync.mock.calls` vacío → TypeError al acceder `[0][0]`). Ese es
exactamente el defecto P2: vínculo perdido para un producto válido fuera de la primera
página.

Tras implementar la solución, la MISMA prueba pasa (13/13 la suite completa), y la
resolución real contra la puerta y la BD aisladas queda probada en
`e2e/purchase-order-suggest-resolution.spec.ts` (run PO-SUGCOV-20261220-A5, 2/2 PASS).

## 3. Alternativas técnicas evaluadas (misión §3)

| Alternativa | Evaluación |
|---|---|
| (1) Paginación completa del catálogo para reconstruir el mapa | Funciona pero carga TODO el catálogo en el navegador (miles de filas) incluso cuando una consulta dirigida resuelve el caso — la misión lo desaconseja expresamente |
| (2) Búsqueda dirigida por SKU/nombre + verificación de identidad exacta | **Elegida como camino primario**: 1 consulta pequeña por producto faltante; la identidad se comprueba por `product_id` EXACTO en los resultados (nunca por coincidencia de nombre) |
| (3) Estrategia exacta complementaria por la puerta oficial | **Elegida como respaldo**: paginación real (`limit`/`offset` de 500) SOLO si la búsqueda dirigida no resolvió (descriptivos obsoletos), con parada temprana y tope acotado (20 páginas) |

La combinación (2)+(3) garantiza el criterio de aceptación para **cualquier** producto
del catálogo de la tienda activa (incluso con descriptivos antiguos) sin cargar
indiscriminadamente miles de filas en el caso común, y mantiene la única vía de datos:
`GET /api/pos/products` → servicio → RPC (JWT del usuario, RLS y `has_store_access`
intactos; sin cambios de API/RPC/migraciones/RLS/auth/permisos).
