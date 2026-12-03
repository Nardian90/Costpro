# ADNEGOCIO-ARCH-INVENTORY-PILOT-002 — Diagnóstico · InventoryView Visibility Gateway

**Fecha:** 2026-12-04 · **Base:** `main` @ `e6637c1f95256c6ebcff828415b4bc71b0511036`
(merge PR #1781, verificado contra GitHub API) · **Puerta de referencia:** `src/server/inventario/`

---

## 1. Estado real recuperado (nada se asume del historial)

| Verificación | Resultado |
|---|---|
| `main` HEAD | `e6637c1f9` (Merge PR #1781) — coincide con lo reportado |
| PR #1780 (postcss) | closed/merged, merge SHA `604942d7b` |
| PR #1781 (gateway inventario inc. 1) | closed/merged, merge SHA `e6637c1f9` |
| Cambios pendientes en `main` | Ninguno relevante; árbol limpio |
| Línea base AST medida AHORA | **400 puntos / 132 archivos** (gate PASSED) — coincide con el cierre certificado de PILOT-001 |
| Tests certificados al cierre anterior | 7.367 aprobados (2212 archivos) |

## 2. Población objetivo — superficie de acceso directo de la interfaz InventoryView

El componente `src/components/views/terminal/views/inventory/InventoryView.tsx` (1610 líneas)
y sus dependencias de datos fueron examinados por completo. Los componentes hijos
(`InventoryCardView`, `InventoryTableView`, `InventoryMobileTable`, modales de
Kardex/ABC/Costos/Ajustes, `StockAlertsPanel`, `InventoryKPIs`, componentes FC) **no**
tienen acceso directo a Supabase: reciben handlers/props. Las lecturas principales ya
migraron en el incremento 1 (`useInventory`, `stock-export`). Quedan exactamente
**2 archivos** con acceso directo, **8 puntos AST**:

### 2.1 `InventoryView.tsx` — 6 escrituras directas + auditoría con cliente admin (5 puntos AST)

| # | Función de origen | Operación actual | Líneas |
|---|---|---|---|
| E1 | `handleToggleVisible` | `supabase.from('products').update({visible_en_tienda}).eq('id', product.id)` | 584-587 |
| E2 | `handleTogglePriceVisible` | `update({price_visible}).eq('id')` | 642-645 |
| E3 | `handleToggleStockVisible` | `update({stock_visible}).eq('id')` | 664-667 |
| E4 | `handleTogglePromotion` | `update({on_promotion}).eq('id')` | 686-689 |
| E5 | `handleBulkVisibility` | `update({visible_en_tienda}).in('id', targetIds)` (targets = `filteredProducts`) | 813-816 |
| E6 | `handleBulkField` | `update({[field]}).in('id', targetIds)` — field ∈ {price_visible, stock_visible, on_promotion} | 855-858 |
| A1 | `handleToggleVisible` (bloque auditoría) | `import('@/lib/supabase-admin')` → `getSupabaseAdminSafe()` → `admin.from('audit_logs').insert(...)` — **cliente privilegiado desde el navegador** | 604-621 |

**Puntos AST del archivo** (allowlist actual): `call:from:factory:…admin:audit_logs`,
`call:from:…supabaseClient:products`, `factory-call:…getSupabaseAdminSafe`,
`import-dynamic:…supabase-admin`, `import-static:…supabaseClient` → 5 puntos.

### 2.2 `src/hooks/ui/useProductFCStatus.ts` — 2 lecturas directas (3 puntos AST)

| # | Query de origen | Operación | Consumidores |
|---|---|---|---|
| L1 | Query 1 (queryKey `product-cost-sheets-batch`) | `from('product_cost_sheets').select(12 columnas).eq('store_id').in('product_id', productIds).is('deleted_at', null)` | InventoryView, InventoryKPIs, CatalogView, CatalogSearchAndFilters |
| L2 | Query 2 (queryKey `store-cost-template`) | `from('store_cost_templates').select(6 columnas).eq('store_id').maybeSingle()` | idem |

**Puntos AST:** `call:from:…:product_cost_sheets`, `call:from:…:store_cost_templates`,
`import-static:…supabaseClient` → 3 puntos.

## 3. Matriz por operación (origen → destino → riesgo → pruebas)

| Operación | Archivo/función origen | Tabla | Cliente usado | Contexto de autorización | Destino propuesto | Riesgo | Pruebas |
|---|---|---|---|---|---|---|---|
| Toggle single visibilidad (4 flags) | InventoryView E1-E4 | `products` UPDATE (1 flag por llamada) | usuario (anon key + JWT) | RLS `products_tenant_update`: tenant + (is_admin O membresía activa tienda del producto). El update actual **NO filtra por store_id** — depende 100 % de RLS; id inexistente/ajeno → 0 filas → éxito silencioso falso | `PATCH /api/inventory/stock/products/visibility` → `inventario.setProductVisibility` | Medio (escritura; cambia tubería, no semántica) | unit contrato+autorización+404, aislamiento tienda, auditoría server-side |
| Toggle bulk visibilidad | InventoryView E5-E6 | `products` UPDATE `.in(id[])` | usuario | idem; sin tope de lote actual | `POST /api/inventory/stock/products/visibility/bulk` → `inventario.setProductsVisibilityBulk` (tope 500) | Medio | unit tope+conteo, aislamiento, auditoría por producto |
| Auditoría de visibilidad | InventoryView A1 | `audit_logs` INSERT | **ADMIN (service role) desde navegador** | Ninguna verificación server-side; user_id tomado del store del navegador | Server-side dentro de `setProductVisibility` (patrón `auditSafe` de recepciones; auditService con cliente admin SOLO en servidor) | Medio (elimina privilegio en navegador) | unit auditoría best-effort, actor = sesión |
| Lectura FC por lote de productos | useProductFCStatus L1 | `product_cost_sheets` SELECT | usuario + RLS | storeId de `user.activeStoreId`; sin verificación server-side | `GET /api/inventory/stock/products/fc-data` → `inventario.getProductsFCData` | Bajo (misma lectura, mismos filtros) | unit contrato+límites, aislamiento tienda ajena |
| Lectura plantilla FC de tienda | useProductFCStatus L2 | `store_cost_templates` SELECT | usuario + RLS | idem | misma ruta (`getProductsFCData` devuelve ambos: hojas + plantilla, 1 llamada) | Bajo | unit plantilla null/ok |

### Clasificación de las consultas actuales (fase A §7)

- **Legítimas con cliente de usuario + RLS** (E1-E6, L1, L2): funcionan correctamente
  bajo RLS, pero deben migrar al Gateway porque son operaciones DE LECTURA/ESCRITURA
  de la vista Inventario — el objetivo del piloto es que la UI no construya consultas.
- **Operación privilegiada que NO debería existir en la interfaz** (A1): inserción de
  auditoría con service role desde el navegador. Migra al servidor (últico uso legítimo
  del admin client: server-side, patrón recepciones).
- **Dependencias compartidas que NO se tocan** (verificado):
  - `useInventory` (lecturas ya en la puerta desde inc. 1; sus mutaciones
    `register_reception`/`perform_inventory_adjustment` pertenecen a Recepciones/inc. 003).
  - `useStockAlerts` (función pura sobre la lista de productos — sin acceso a datos).
  - `EditProductModal`/`useUpdateProduct`/`catalogService.uploadProductImage` — editor
    compartido del dominio **Catálogo** (deuda del piloto Catálogo, fuera de alcance).
  - `useAdjustStock` → `perform_inventory_adjustment`: incremento 003 (NO adelantar).
  - `fetchAllStockFromSupabase` (stock-export): ya sirve de la puerta (inc. 1).
  - SyncEngine: los toggles de visibilidad NO se encolan offline (no hay cola para
    `products.update`); verificado — `addToQueue` solo se usa para reception/adjustment/
    transfer en los flujos de esta vista. Sin impacto offline.

## 4. Semántica de datos y reglas de negocio que la puerta debe preservar

1. **`get_paginated_products` (v1)** — la que alimenta la pestaña Stock — pagina
   `FROM products WHERE store_id = $1 AND is_active = true`: **solo filas locales**.
   La unión maestra (`source='master'`) es de `get_paginated_products_v2` (Catálogo).
   Por tanto los toggles de InventoryView operan SIEMPRE sobre filas locales reales
   (id de `products`), nunca sobre ids de maestro. No hay caso «toggle sobre
   solo-maestro» en esta vista (verificado en la definición vigente de la RPC).
2. **Catálogo Maestro**: SKU/nombre/imagen compartidos viven en `master_products`;
   `visible_en_tienda`, `price_visible`, `stock_visible`, `on_promotion`, precios,
   costos y existencias son **operativos de la fila local por tienda**. La puerta
   actualiza solo la fila local — nunca toca `master_products` (no usa
   `update_master_product`). Reglas de reactivación de maestros inactivos: intactas
   (no se crean productos locales; el update no crea filas).
3. **RLS vigente** (`products_tenant_update`, 20260827000005): USING/WITH CHECK
   `tenant_id = current_user_tenant_id() AND (is_admin() OR store_id = ANY(current_user_store_ids()))`
   — cualquier miembro ACTIVO de la tienda (incl. clerk/warehouse/usuario/costo)
   puede actualizar. La puerta replica esa población con `canViewStore` (membresía
   activa o admin/superadmin) y NO la estrecha (`canManageStore` cambiaría reglas de
   negocio). RLS queda como barrera final.
4. **Mejoras fail-closed sin cambio de reglas** (documentadas como decisión):
   - La puerta añade `eq('store_id', storeId)` en el origen (hoy no existe) y verifica
     el conteo de filas afectadas: id inexistente/ajeno → `404 ERR_NOT_FOUND` en vez
     del éxito silencioso actual (0 filas). La autorización efectiva no cambia
     (RLS ya bloqueaba); solo se reporta honestamente el fallo.
   - Bulk: tope de 500 ids por llamada (mismo techo que la exportación) y respuesta
     `{ updatedCount }` — hoy el navegador no sabe cuántas filas cambiaron.
5. **Auditoría — paridad exacta + una mejora**: el toggle single de `visible_en_tienda`
   audita `product_visibility_on/off` con `metadata: {product_name, visible}` (mismos
   action/table/record/store/metadata, actor = sesión del servidor). Los otros 3 flags
   y el bulk de `visible_en_tienda` NO auditan hoy; el bulk pasa a auditar por producto
   con los mismos action names (mejora de trazabilidad alineada con la intención del
   FIX original — server-side y documentada). `price_visible`/`stock_visible`/
   `on_promotion` (single y bulk) permanecen sin auditoría: paridad estricta.
6. **queryKeys e invalidaciones preservados**: single → invalida `['products']` +
   `['inventory']`; bulk → SOLO `['products']` (comentario explícito «Do NOT invalidate
   inventory query» — preservar la diferencia). `product-cost-sheets-batch` y
   `store-cost-template` se conservan intactos (mismas claves, misma staleTime).
7. **UX intacta**: overrides optimistas locales (`visibilityOverrides`), estados de
   carga por fila (`toggling*Id`), `bulkToggling`, toasts idénticos, reversión on-error.

## 5. Diseño del contrato (Fase B)

### Rutas nuevas (2) — bajo el prefijo ya establecido `/api/inventory/stock/`

```
PATCH /api/inventory/stock/products/visibility        → setProductVisibility   (single)
POST  /api/inventory/stock/products/visibility/bulk   → setProductsVisibilityBulk
GET   /api/inventory/stock/products/fc-data           → getProductsFCData      (lecturas FC)
```

### Contratos Zod (resumen)

- `setProductVisibilitySchema`: `{ productId: uuidLoose, storeId: uuidLoose,
  flags: { visible_en_tienda?, price_visible?, stock_visible?, on_promotion? } }`
  con `flags` no vacío y estrictamente booleano (`.strict()`; sin `any`).
- `setProductsVisibilityBulkSchema`: `{ storeId, productIds: uuid[] (1..500, únicos),
  flags }` — mismas restricciones.
- `getProductsFCDataSchema`: `{ storeId: uuidLoose, productIds: uuid[] (1..200,
  únicos) }` — 200 = lote máximo razonable por página cargada (PAGE_LIMIT 20 × 10
  páginas visibles; la UI trocea si excede — mismo patrón del hook).

### Cadena por operación (patrón obligatorio)

1. **VALIDAR**: Zod estricto; ids uuid; flags booleanos; topes de lote.
2. **AUTORIZAR**: `assertStoreAccess(ctx, storeId)` (`canViewStore` — membresía activa
   o admin/superadmin). El `storeId` del navegador nunca es prueba. RLS como barrera
   final (mismo JWT del usuario — NO se introduce cliente privilegiado para las
   escrituras; el admin client SOLO para `audit_logs` server-side, patrón recepciones).
3. **EJECUTAR**: update de la fila local `products` con filtro doble
   `eq('id').eq('store_id')` (single) o `.in('id[]').eq('store_id')` (bulk);
   verificación de conteo afectado (404 si 0 en single; `updatedCount` en bulk);
   auditoría best-effort cuando cambia `visible_en_tienda`.
4. **DEVOLVER**: `{ updatedCount }` (escrituras) / `{ costSheets, costTemplate }`
   (fc-data) — contratos estables, errores `ERR_*` normalizados vía `http.ts`.

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Regresión en toggles (UX/percepción) | Preservar handlers, overrides, toasts, invalidaciones exactas; solo cambia el transporte (apiFetch → ruta API → puerta) |
| Cambio accidental de población autorizada | `canViewStore` (no `canManageStore`); tests de paridad de autorización |
| Escritura a tienda ajena por manipulación de storeId | Doble filtro store en el origen + `assertStoreAccess` + RLS; tests 403/404 |
| Bulk masivo sin tope | Tope 500 con `ERR_VALIDATION`; test del tope |
| Auditoría duplicada o pérdida | Auditoría server-side best-effort (`auditSafe`), actor de la sesión; tests de acción/metadata |
| Ruptura de CatalogView (usa el mismo hook FC) | El hook mantiene queryKeys/tipos/campos idénticos; solo cambia queryFn; CatalogView se prueba en suite existente |
| N+1 en fc-data | 2 consultas únicas (hojas por lote + plantilla), como hoy |

## 7. Fuera de alcance (explícito)

- Mutaciones de ajustes de inventario (`useAdjustStock`, `perform_inventory_adjustment`)
  → **incremento 003** (ADNEGOCIO-ARCH-INVENTORY-PILOT-003).
- Editor de productos (EditProductModal/useUpdateProduct/uploadProductImage) → dominio
  Catálogo (piloto propio).
- `useRegisterReception` → puerta Recepciones.
- Migraciones SQL, RLS, triggers: **ninguno**. E2E contra producción: prohibido.
