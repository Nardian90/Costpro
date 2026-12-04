# ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — DIAGNÓSTICO

**Vales de Salida — Server-Side Atomic Data Gateway (incremento 4)**

**Fecha:** 2026-12-04 · **Base:** `main` @ `8c75ca80bfc0405730bf365e70a11118f14009e5`
(merge PR #1786, verificado contra GitHub API) · **Rama:**
`feat/inventario-vales-salida-gateway-20261204`

---

## 0. Estado inicial verificado (nada asumido del historial)

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `8c75ca80bfc0405730bf365e70a11118f14009e5` — coincide con el HEAD de referencia de la misión |
| PR #1785 (gateway ajustes, inc. 3) | closed/merged (merge `d1f370099`) |
| PR #1786 (certificación documental inc. 3) | closed/merged (merge `8c75ca80b`) |
| Línea base AST medida | **384 puntos / 129 archivos** (gate PASSED) |
| Entorno | bun 1.3.14 · PM2 health 200 · `.env` principal restaurado |
| Migración PILOT-003 `20261204150000` en producción | **APLICADA esta sesión** (ver §7): pre-verificación read-only → Management API HTTP 201 → post-verificación SECURITY INVOKER + guards + ACL verificados → RPC visible por PostgREST (PGRST202 resuelto) |

## 1. Alcance declarado por la misión

- **A. ValesSalidaView**: listado de `issue_slips` (server-side, filtros tienda/estado,
  orden cronológico, paginación real, conservación de embeds documentales) +
  migración de `confirm_vale_salida` y `void_vale_salida` a rutas API de la puerta.
- **B. ValeSalidaCreateModal**: lecturas de `inventory`, `production_orders`,
  `production_order_items` (conservando filtros, relaciones y reglas de selección).
- **C. Otros consumidores (auditar, no ampliar alcance sin justificar):**
  `ValeSalidaDetalleModal.tsx`, `pos/ValeSalidaPanel.tsx`, `ValeSalidaPreviewModal.tsx`,
  `useCrearValeSalida.ts`.

## 2. Matriz de accesos ANTES (medida con el gate AST + lectura de código)

| Consumidor | Operaciones actuales | L/E | AST (puntos) |
|---|---|---|---|
| `ValesSalidaView.tsx` | `from issue_slips` (listado paginado 50/pág, orden created_at desc, embeds items/products/creator/voider/confirmer/production_orders) · `rpc confirm_vale_salida(p_slip_id, p_user_id:null)` · `rpc void_vale_salida(p_slip_id, p_reason, p_user_id:null)` | L+E | 4 |
| `ValeSalidaCreateModal.tsx` | `from inventory` (hidrata stock vigente de líneas en modo edición) · `from production_orders` (OTs activas: approved/in_progress/paused, 50 recientes) · `from production_order_items` (líneas de la OT: id, order_id, product_id, variant_id, budgeted_qty, actual_qty) | L | 4 |
| `ValeSalidaDetalleModal.tsx` | `from stock_movements` (movimientos del vale por `reference_id=slipId`, orden asc, staleTime 30s) | L | 2 |
| `pos/ValeSalidaPanel.tsx` | `from production_orders` (misma consulta de OTs activas, sin límite) · `from production_order_items` (misma consulta de líneas de OT) | L | 3 |
| `useCrearValeSalida.ts` | ✅ ya server-side: `apiFetch` → `/api/vale-salida` (crear), `/pending` (guardar), `PUT /[id]` (editar). **No se toca** (no duplicar mecanismo) | — | 0 |
| `ValeSalidaPreviewModal.tsx` | ✅ sin acceso a datos (recibe `vale` por props) | — | 0 |
| `ValeSalidaReverseModal.tsx` | ✅ ya server-side: `apiFetch` → `/api/vale-salida/[id]/reverse` | — | 0 |

**Total deuda del alcance: 13 puntos AST en 4 archivos** (de 384/129 globales).

### Lecturas ya server-side que NO se duplican

- Búsqueda de productos del modal: `useProducts` → RPC `get_products_for_pos`
  (misma fuente que POS; pertenece al dominio Catálogo/POS, fuera de alcance).
- Emisión/creación/edición/reversión del documento: endpoints oficiales
  `/api/vale-salida[...]/route.ts` (Zod + RPC server-side, service-role en el
  servidor) — **el mecanismo existente se conserva íntegro**.

## 3. RPC y máquina de estados vigentes (verificadas en migraciones, no en documentos históricos)

- **`confirm_vale_salida(p_slip_id, p_user_id)`** (migración `20261031120100` §3):
  SECURITY DEFINER, `FOR UPDATE` del slip (confirmar/anular concurrentes →
  exactamente uno gana; segunda confirmación ve estado avanzado → `ERR_NOT_PENDING`),
  guard `has_store_access_as` sobre la tienda del documento, `validate_operation_date`
  forward-only, costo re-leído con lock (`FOR UPDATE` sobre `products`), descuento OT
  vía `withdraw_production_item_v3` (para líneas con `production_order_item_id`) o
  `register_stock_movement` (`issue_slip_out`, `p_skip_access_check:=TRUE` — la
  autorización ya la hizo la propia RPC), update de `issue_slip_items.unit_cost/total_cost`
  con costo vigente, transición `pending→completed` con `confirmed_at/confirmed_by`,
  auditoría `CONFIRM_VALE_SALIDA` en la MISMA transacción. ACL: authenticated+service_role.
- **`void_vale_salida(p_slip_id, p_reason, p_user_id)`** (misma migración §4):
  `FOR UPDATE`, exige `pending` y `ERR_REASON_REQUIRED` (motivo obligatorio),
  guard de acceso, **defense-in-depth**: rechaza si ya existieran movimientos
  (`ERR_SLIP_HAS_MOVEMENTS`), transición `pending→voided` con `voided_at/voided_by/void_reason`,
  auditoría `VOID_VALE_SALIDA`. **Jamás toca stock** (un vale pending nunca movió).
- **Máquina de estados REAL** (CHECK `20261031120100:44`): `issue_slips.status ∈
  {pending, completed, voided, reversed}` — contempla `pending` (verificado en la
  migración, no en la descripción histórica). `issue_slips` NO está en el trigger
  global de transiciones (DOC-001): las transiciones las imponen las RPC — la puerta
  no añade nada, reenvía a las RPC.
- `p_user_id` en ambas RPC: solo relevante para service_role (`CASE WHEN auth.role()=
  'service_role'`); para authenticated el actor SIEMPRE es `auth.uid()`. La puerta
  llama con el JWT del usuario → actor real de la sesión (p_user_id null, como la UI
  histórica).

## 4. Riesgos identificados

| Riesgo | Mitigación en la puerta |
|---|---|
| Confirmación duplicada descuenta dos veces | La RPC ya es idempotente por estado (FOR UPDATE + ERR_NOT_PENDING). La puerta pre-verifica estado para error limpio 409 y reenvía a la RPC (barrera final intacta) |
| Costos calculados en el cliente | La RPC relee costo con lock al confirmar; la puerta jamás acepta unit_cost del body |
| Aislamiento multi-tienda | `assertStoreAccess` (membresía) + verificación de que el slip pertenece a la tienda del documento (404/403) + guards de la RPC + RLS |
| Actor real | JWT del usuario → `auth.uid()` dentro de la RPC; sin p_user_id del navegador |
| Lecturas con embeds complejos | Mismo VALE_SELECT exacto (FK hints por constraint para 3 FKs a profiles) — PGRST201 respetado |
| POS panel duplica consultas de OT | Misma operación de puerta `listProductionOrders`/`listProductionOrderItems` reutilizada por ambos consumidores |

## 5. Plan técnico (B+C)

### Operaciones nuevas en `src/server/inventario/` (patrón VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER)

| Operación | Ruta | Tipo | Origen migrado |
|---|---|---|---|
| `listValeSalidas` | `GET /api/inventory/stock/vales?storeId&status&page/offset&limit` | L | queryFn de ValesSalidaView (misma selección embeds, orden cronológico desc, paginación real `range`) |
| `confirmValeSalida` | `POST /api/inventory/stock/vales/confirm` | E | `rpc confirm_vale_salida` de ValesSalidaView |
| `voidValeSalida` | `POST /api/inventory/stock/vales/void` | E | `rpc void_vale_salida` de ValesSalidaView |
| `listValeMovements` | `GET /api/inventory/stock/vales/[id]/movements` | L | useMovimientosVale de ValeSalidaDetalleModal |
| `listProductionOrders` | `GET /api/inventory/stock/vales/production-orders?storeId` | L | fetchProductionOrders de ValeSalidaCreateModal + ValeSalidaPanel |
| `listProductionOrderItems` | `GET /api/inventory/stock/vales/production-orders/[id]/items` | L | efecto de poItems de ValeSalidaCreateModal + ValeSalidaPanel |
| `getValeStock` | `POST /api/inventory/stock/vales/stock` | L | hidratación de stock de líneas en modo edición (batch por ids) |

Decisiones:
- Las escrituras invocan las RPC existentes (no reimplementadas) con JWT del usuario;
  pre-verificación de estado para errores limpios 409/404/403; rate-limit en escrituras.
- Lecturas espejan EXACTAMENTE columnas/filtros/órdenes/límites de los flujos
  históricos; `status` filter opcional (todos/pendiente/completado/…) aceptado
  server-side (filtro por tienda SIEMPRE).
- UI migrada a `apiFetch` + React Query: queryKeys preservados
  (`['vales-salida', storeId]`, `['vale-salida-movimientos', slipId]`),
  invalidaciones idénticas (`vales-salida`, `inventory`, `stock-movements`,
  `kardex`, `product-kardex`), staleTime 30s, «Cargar más» intacto, toasts/UX intactos.
- **Sin migraciones SQL nuevas**: las RPC existentes cubren toda la semántica
  (el diagnóstico no demuestra necesidad de SQL nuevo).

### Máquina de estados a respetar (filtros por estado)

- Confirmar: solo `pending` → RPC. Pre-check estado != pending → 409 ERR_NOT_PENDING.
- Anular: solo `pending` → RPC; motivo obligatorio (400 si falta).
- Los demás estados (completed → Devolver; voided/reversed terminales) se rigen
  por los endpoints existentes (fuera de alcance).

## 6. Fuera de alcance (explícito)

- Endpoints de creación/edición/reversión (ya server-side, no se duplican).
- `useProducts`/`get_products_for_pos` (dominio Catálogo/POS).
- Flujo Vender/POS de ventas (intacto).
- Migraciones SQL (ninguna).
- Producción BD: la misión NO aplica migraciones (la de PILOT-003 ya aplicada
  es la única excepción, §7).

## 7. Aplicación de la migración PILOT-003 a producción (acción autorizada esta sesión)

El usuario autorizó explícitamente: «PILOT-003 dejó una migración pendiente… estás
autorizado a aplicarlo si lo ves listo y seguro en producción».

1. **Pre-verificación read-only** (`scripts/pilot003-apply-prod.mjs --check`):
   función ausente, 3 tablas base presentes, enum presente → el guard del SQL pasaría.
2. **Aplicación** vía Management API (`api.supabase.com/v1/projects/wthkddeleylijmonclxg/database/query`):
   HTTP 201 + `NOTIFY pgrst, 'reload schema'` (201).
3. **Post-verificación** (read-only): `prosecdef=false` (SECURITY INVOKER) ✓, sin
   SECURITY DEFINER en la definición ✓, guards `ERR_UNAUTHENTICATED`/`ERR_VALIDATION`/
   `ERR_NOT_FOUND` presentes ✓, ACL authenticated+service_role ✓.
4. **Confirmación PostgREST**: la RPC responde fail-closed `ERR_UNAUTHENTICATED` sin
   sesión (PGRST202 resuelto — el gateway de producción usa la unidad transaccional;
   el fallback compensatorio deja de alcanzarse).
5. **Cero datos productivos escritos**: solo DDL aditivo de una función nueva.
   Documentado en el worklog raíz y en este expediente.

## 8. Clasificación de pruebas (política del repo §5: HIGH)

Rutas `views/inventory/**` + `src/app/api/**` + inventario → **HIGH**. Matriz
obligatoria: unit/integration + E2E de inventario + **E2E aislado completo**
(exigido por riesgo de escritura — CostproE2E, producción SOLO LECTURA):
401/400/403/404/409, confirmación correcta y duplicada, anulación sin impacto
en stock, aislamiento entre tiendas, movimientos exactos, consumo OT una sola
vez, paginación/filtros, conservación de edición/preview/PDF.
