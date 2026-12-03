# ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — Diagnóstico del dominio Inventario

**Fecha:** 2026-12-03 · **Base:** `main` @ `a8c6d74e4` (post-merges #1778/#1779) ·
**Patrón de referencia:** puerta de datos Recepciones (`src/server/recepciones/`, PR #1777)

---

## 1. Línea base AST medida (verificada en este árbol)

| Métrica | Valor medido | Referencia histórica de la misión |
|---|---:|---:|
| Puntos AST (globales) | **415** | 415 |
| Archivos (globales) | **138** | 138 |
| Archivos del dominio Inventario | **22** | 21 |
| Ocurrencias del dominio Inventario | **91** | 82 |

Salida del gate: `node scripts/ci-gate-ui-supabase.js` → PASSED (deuda ≤ línea base).
Los valores históricos de la misión eran aproximados; el número real actual es 22/91.

## 2. Mapa del dominio (22 archivos, 91 ocurrencias)

### Subdominio A — Consultas y lectura de existencias (10 archivos, 33 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `src/hooks/api/useInventory.ts` | `rpc get_paginated_products` ×4 (infinite + suspense) | L |
| `src/lib/inventory/stock-export.ts` | `rpc get_paginated_products` + `from product_cost_sheets` + `from store_cost_templates` | L |
| `src/hooks/api/useStockMovements.ts` | `from stock_movements` (filtros tienda/fecha/tipo/producto) | L |
| `src/hooks/api/useKardex.ts` | `rpc get_product_stock_ledger_paginated` | L |
| `src/hooks/api/useProductKardex.ts` | `from stock_movements` ×2 | L |
| `src/hooks/api/useMovementCounts.ts` | `from stock_movements` (contadores por grupo) | L |
| `src/components/views/terminal/views/stock_history/StockHistoryView.tsx` | `from products` (búsqueda) + `from stock_movements` (export CSV paginado) | L |
| `src/lib/inventory/saldo-posterior.ts` | `from stock_movements` (`fetchMovimientosPorProducto`) — **compartido con servidor** (lo usa `src/server/recepciones/service.ts` y docs legales sc208/sc212) | L |
| `src/components/views/terminal/views/inventory/InventoryView.tsx` | `from products` ×6 (**updates de visibilidad**), `audit_logs` vía cliente admin, `factory-call` `getSupabaseAdminSafe` | **E** |
| `src/components/views/terminal/views/inventory/inventory-stock-pdf.ts` | sin acceso directo (importa tipos de stock-export) | — |

Nota: `InventoryView` mezcla lecturas (vía hooks ya migrados) con **escrituras directas**
de toggles de visibilidad de productos (`visible_en_tienda`, `price_visible`,
`stock_visible`, `on_promotion`) + inserción de auditoría con el cliente **admin**
desde el navegador. Es el punto de mayor riesgo del subdominio.

### Subdominio B — Ajustes de inventario (4 archivos, 18 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `InventoryAdjustmentsView.tsx` | listado `from inventory_adjustments` (embed items/products/creator/physical_inventory), creación borrador `insert inventory_adjustments` + `insert inventory_adjustment_items` (2 tablas, sin transacción), `rpc confirm_inventory_adjustment`, `rpc void_inventory_adjustment`, búsqueda `from products` | L+E |
| `physical_inventory/CreatePhysicalInventoryModal.tsx` | `from products` (categorías, conteo) | L |
| `physical_inventory/EditPhysicalInventoryModal.tsx` | `from products` ×3 | L |
| `physical_inventory/PhysicalInventoryDetail.tsx` | `from physical_inventory_count_log`, `rpc confirm_inventory_adjustment` | L+E |

### Subdominio C — Vales de salida (4 archivos, 13 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `ValesSalidaView.tsx` | `from issue_slips` (listado), `rpc confirm_vale_salida`, `rpc void_vale_salida` | L+E |
| `ValeSalidaCreateModal.tsx` | `from inventory` (stock), `from production_orders`, `from production_order_items` | L |
| `ValeSalidaDetalleModal.tsx` | `from stock_movements` + sc208 (export PDF) | L |
| `pos/ValeSalidaPanel.tsx` | `from production_orders`, `from production_order_items` | L |

### Subdominio D — Solicitudes de materiales (2 archivos, 9 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `MaterialRequestsView.tsx` | `from material_requests` (listado), `rpc` con **nombre dinámico** (approve/reject según fila) | L+E |
| `MaterialRequestFormModal.tsx` | `from warehouses`, `from production_orders`, `from products`, `rpc create_material_request`, `rpc update_material_request` | L+E |

### Subdominio E — Transferencias (1 archivo + hook consumidor, 8 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `src/services/transfer-service.ts` | `from transfers` ×3 (entrantes/salientes/detalle con embeds), `rpc create_transfer`, `rpc confirm_transfer`, `rpc cancel_transfer`, `rpc get_transferable_stores` | L+E |

Consumidor: `src/hooks/api/useTransfers.ts` (ya aislado del cliente — llama al servicio).

### Subdominio F — Residuos de Recepciones (3 archivos, 13 ocurrencias)

| Archivo | Ops actuales | L/E |
|---|---|---|
| `inventory/useReceptionState.ts` | `from products` ×4, `rpc classify_reception_import_rows`, `rpc resolve_reception_import_rows` ×3 | L |
| `inventory/ReceptionExpressMode.tsx` | `rpc resolve_reception_import_rows` | L |
| `inventory/SupplierSelector.tsx` | `rpc search_master_parties` (catálogo maestro) | L |

Estos archivos viven en la carpeta `views/inventory/` pero pertenecen al dominio
**Recepciones** (importación de borradores) y al **Catálogo Maestro** (búsqueda de
terceros). Se clasifican como deuda del piloto Recepciones/catálogo, no de Inventario.

## 3. Tablas, RPC y dependencias SQL implicadas

**Tablas (15):** `products` (18), `stock_movements` (6), `production_orders` (3),
`transfers` (3), `inventory_adjustments` (2), `production_order_items` (2),
`inventory_adjustment_items`, `inventory`, `issue_slips`, `material_requests`,
`warehouses`, `physical_inventory_count_log`, `audit_logs`, `product_cost_sheets`,
`store_cost_templates`.

**RPC (17 + 5 dinámicos):** `get_paginated_products`, `get_product_stock_ledger_paginated`,
`confirm_inventory_adjustment`, `void_inventory_adjustment`, `confirm_vale_salida`,
`void_vale_salida`, `create_material_request`, `update_material_request`,
`create_transfer`, `confirm_transfer`, `cancel_transfer`, `get_transferable_stores`,
`search_master_parties`, `classify_reception_import_rows`,
`resolve_reception_import_rows` + RPC con nombre dinámico en `useInventory.ts`
(era `register_reception`/`perform_inventory_adjustment` — verificado) y en
`MaterialRequestsView.tsx` (`approve_material_request`/`reject_material_request`).

**Triggers/RPC de fondo que NO se tocan (solo se invocan):** `sync_product_stock()`
(recién re-certificada por #1778), `fn_sync_inventory_on_movement()`, triggers de
inmutabilidad de recepciones, guards de fecha operativa. **Ninguna migración SQL
forma parte del piloto.**

## 4. Operaciones por tienda vs. catálogo maestro

- **Específicas de tienda** (RLS por `store_id`): existencias, movimientos, ajustes,
  vales, solicitudes, transferencias, hojas de costo, plantillas de costo de tienda.
- **Catálogo maestro** (atributos compartidos): SKU/nombre/imagen/identidad vía
  `search_master_parties`, `resolve_reception_import_rows` y productos maestros.
  El gateway NO debe duplicar productos locales: las reglas de conexión con el
  maestro las resuelven las RPC existentes — el piloto solo re-enruta el acceso.

## 5. Riesgos identificados

| Riesgo | Detalle | Mitigación en el gateway |
|---|---|---|
| Concurrencia de stock | `confirm_inventory_adjustment` / `confirm_vale_salida` aplican movimientos con locking forward-only (`p_operation_date`) | El gateway reenvía los parámetros íntegros; no altera semántica de fechas |
| Creación de ajustes sin transacción | El modal hace 2 INSERT separados (cabecera + líneas) desde el navegador | Operación única server-side (validación + inserción atómica en el servicio) |
| SyncEngine/offline | `adjustment` y `transfer` se encolan offline vía `/api/sync/batch` (server-side, ya aislado); `useAdjustStock`/`useCreateTransfer` encolan los mismos payloads | Los contratos del gateway aceptan exactamente los mismos parámetros que la cola |
| Auditoría desde el navegador | `InventoryView` escribe `audit_logs` con el cliente **admin** desde la UI | Auditoría server-side con el actor de la sesión (patrón recepciones) |
| RPC dinámicas | `MaterialRequestsView` construye el nombre del RPC por fila | Contrato explícito `approve`/`reject` en el gateway — sin nombres dinámicos |
| Saldo histórico | `saldo-posterior` es doctrina contable compartida con docs legales sc204/208/212 y con la puerta Recepciones | El fetch se sirve desde la puerta; la doctrina (pura) no se toca |

## 6. Matriz de operaciones → destino propuesto

| Operación | Origen actual | Destino propuesto | Riesgo | Pruebas necesarias |
|---|---|---|---|---|
| Productos paginados (existencias) | `useInventory.ts` → RPC directa | `GET /api/inventory/stock/products` → `inventario.listPaginatedProducts` | Bajo (lectura, misma RPC) | unit contrato + aislamiento tienda |
| Movimientos (trazabilidad global) | `useStockMovements.ts`, `StockHistoryView` | `GET /api/inventory/stock/movements` → `inventario.listStockMovements` | Bajo | unit filtros + aislamiento |
| Kardex paginado | `useKardex.ts` → RPC | `GET /api/inventory/stock/kardex` → `inventario.getProductKardex` | Bajo | unit paginación + saldos |
| Movimientos de un producto | `useProductKardex.ts` | `GET /api/inventory/stock/product-movements` → `inventario.listProductMovements` | Bajo | unit + aislamiento |
| Contadores por grupo | `useMovementCounts.ts` | `GET /api/inventory/stock/movement-counts` → `inventario.countMovementsByGroup` | Bajo | unit conteos |
| Exportación de stock completa | `stock-export.ts` (RPC + 2 tablas) | `GET /api/inventory/stock/export` → `inventario.buildStockExport` | Medio (regla IPV: export completo) | unit ciclo completo + tope seguridad |
| Búsqueda de productos (trazabilidad) | `StockHistoryView` inline | `GET /api/inventory/stock/products/search` → `inventario.searchProducts` | Bajo | unit ranking + límite |
| Toggles visibilidad productos | `InventoryView` (updates directos) | `POST /api/inventory/stock/products/visibility` → `inventario.setProductVisibility` | Medio (escritura + auditoría admin en UI) | unit + auditoría server-side + aislamiento |
| Listado de ajustes | `InventoryAdjustmentsView` | `GET /api/inventory/adjustments` → `inventario.listAdjustments` | Bajo | unit embeds |
| Crear borrador de ajuste | `InventoryAdjustmentsView` (2 INSERT) | `POST /api/inventory/adjustments` → `inventario.createAdjustmentDraft` | Medio (atomicidad) | unit atomicidad + validación |
| Confirmar/anular ajuste | RPC directa | `POST .../adjustments/{id}/confirm` \| `/void` | Medio (stock) | integración + regresión stock |
| Vales: listado/crear/confirmar/anular | Vistas de vales | `/api/inventory/vales/**` → `inventario.*` | Medio (stock, sc208) | integración + PDF sc208 |
| Solicitudes de materiales | Vistas + RPC dinámica | `/api/inventory/material-requests/**` | Medio | unit approve/reject explícitos |
| Transferencias | `transfer-service.ts` | `/api/inventory/transfers/**` | Medio (multi-tienda: origen Y destino) | aislamiento doble tienda + offline queue |
| Residuos Recepciones/catálogo | `useReceptionState`, `SupplierSelector`, `ReceptionExpressMode` | Puerta Recepciones (extensiones) — **fuera de este piloto** | — | — |

## 7. Orden de implementación (incrementos)

1. **Lecturas de existencias** (A): productos paginados, movimientos, kardex,
   contadores, búsqueda, exportación. 100% lecturas → riesgo mínimo, valida el
   patrón del gateway con la población más grande de archivos.
2. **Escrituras de visibilidad** (A2): toggles de productos + auditoría server-side.
3. **Ajustes** (B): listado, borrador atómico, confirmar/anular.
4. **Vales de salida** (C).
5. **Solicitudes de materiales** (D).
6. **Transferencias** (E).
7. Residuos de Recepciones/catálogo → misión separada.

Este piloto ejecuta el incremento 1 completo (y deja el gateway con la
infraestructura para los siguientes). El resto queda documentado como deuda
ordenada con destino propuesto.

## 8. Fuera de alcance (explícito)

- Migraciones SQL, triggers, RPC o funciones SQL: **ninguna**.
- E2E contra producción: prohibido (BD aislada CostproE2E únicamente).
- Archivos de otros dominios que tocan `products`/`stock_movements` (catálogo,
  POS, dashboards, docs legales sc213/sc216, price-list): deuda adyacente
  documentada, se abordan en pilotos posteriores.
