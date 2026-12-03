# ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — Diagnóstico · Inventory Adjustments Server-Side Atomic Gateway

**Fecha:** 2026-12-04 · **Base:** `main` @ `37cd0576f002593b8cd40705f4c8be0dd1470cb3`
(merge PR #1783, verificado contra GitHub API) · **Puerta:** `src/server/inventario/`

---

## 1. Estado real recuperado (nada se asume del historial)

| Verificación | Resultado |
|---|---|
| `main` HEAD | `37cd0576f` (Merge PR #1783) — coincide con lo reportado |
| PR #1782 (gateway visibilidad, inc. 2) | closed/merged, merge SHA `1daa42e5b` |
| PR #1783 (cierre documental PILOT-002) | closed/merged, merge SHA `37cd0576f` |
| Árbol local | limpio, sin cambios ajenos pendientes |
| Línea base AST medida AHORA | **392 puntos / 130 archivos** (gate PASSED) — coincide con el cierre certificado de PILOT-002 |
| Suite de referencia | 7.374 tests aprobados al cierre PILOT-002 (CI autoritativo) |
| Entorno | bun 1.3.14 · PM2 `costpro` :3000 health 200 · `.env` PRINCIPAL |

## 2. Población objetivo — flujo completo de ajustes (UI → DB)

El subdominio «ajustes de inventario» tiene DOS flujos de escritura desde el
navegador y cuatro operaciones ya server-side. Componentes examinados por
completo: `InventoryAdjustmentsView.tsx` (939 líneas, incluye el modal de
creación), `InventoryAdjustmentModal.tsx` (modal rápido de InventoryView),
`useInventory.ts` (`useAdjustStock`), `PhysicalInventoryDetail.tsx`
(`AdjustmentsPanel`), `useDuplicateDocumentV2.ts`, `useReverseDocument.ts`,
rutas API `/api/inventory/adjust`, `/api/inventory/adjustments`,
`/api/inventory/adjustments/duplicate`, `/api/reverse`, `/api/sync/batch` y las
definiciones vigentes de las RPC en migraciones.

### 2.1 Escrituras directas del navegador (objetivo de migración)

| # | Origen (componente/hook/función) | Operación | Destino actual |
|---|---|---|---|
| W1 | `InventoryAdjustmentsView → CreateAdjustmentModal.handleSubmit` (L804-826) | Crear borrador documental | **2 INSERT separados** desde el navegador: `inventory_adjustments` (cabecera, status `pending`) + `inventory_adjustment_items` (líneas) — SIN transacción |
| W2 | `InventoryAdjustmentsView.handleConfirm` (L162) | Confirmar ajuste (aplica stock) | RPC directa `confirm_inventory_adjustment(p_adjustment_id, p_user_id)` |
| W3 | `InventoryAdjustmentsView.handleVoid` (L144) | Anular ajuste pendiente | RPC directa `void_inventory_adjustment(p_adjustment_id, p_user_id)` |
| W4 | `useAdjustStock` (useInventory.ts L117) → `InventoryView` → `InventoryAdjustmentModal` | Ajuste rápido de un producto (+/− delta + costo) | RPC directa `perform_inventory_adjustment(p_*)`; offline: cola `addToQueue('adjustment','CREATE',params)` → `/api/sync/batch` (server-side) |
| W5 | `PhysicalInventoryDetail → AdjustmentsPanel.confirmAdjustment` (L1033) | Confirmar ajuste generado por inventario físico | RPC directa `confirm_inventory_adjustment(p_adjustment_id)` (mismo destino que W2, segundo origen) |

### 2.2 Lecturas directas de la vista de ajustes (misma superficie, mismas rutas propuestas en PILOT-001 §6)

| # | Origen | Operación | Destino actual |
|---|---|---|---|
| L1 | `InventoryAdjustmentsView` queryFn (L115) | Listado (100 recientes con items/products/creator/source_physical_inventory) | SELECT directo `inventory_adjustments` + embeds (`inventory_adjustment_items(*, products(name,sku))`, `profiles!fk_created_by`, `physical_inventories`) |
| L2 | `CreateAdjustmentModal` búsqueda (L753) | Selección de productos (nombre/SKU, stock y costo promedio) | SELECT directo `products` (`id,name,sku,stock_current,cost_average`, `.or(ilike)`, limit 5) |

### 2.3 Operaciones de ajustes YA server-side (no se modifican; se preservan)

| # | Origen | Operación | Destino actual |
|---|---|---|---|
| S1 | `ReverseDocumentModal` → `useReverseDocument` | Revertir ajuste confirmado (contra-documento) | `POST /api/reverse` → RPC `reverse_inventory_adjustment_v2` (boundary `can_reverse_document` B-10, W9.5) |
| S2 | `DuplicateDocumentModal` → `useDuplicateDocumentV2` (ajustes) | Duplicar ajuste (crea confirmado + aplica stock + kardex) | `POST /api/inventory/adjustments/duplicate` → RPC atómica `duplicate_inventory_adjustment` (admin client server-side + `canManageStore` defense-in-depth). Las 2 lecturas previas del hook (doc + items) son solo pre-validación UI |
| S3 | `inventory_count` («Venta por Contejo», enrutada en TerminalShell) | Ajuste de sobrantes | `POST /api/inventory/adjustments` → RPC `process_inventory_adjustment` (ruta server-side legacy; semántica distinta: crea items Y movimientos de una vez, status PROCESSING→COMPLETED) |
| S4 | Módulo Inventario Físico (`PhysicalInventoryView`, `CountSheetModal`, `Create/EditPhysicalInventoryModal`, `ImportCountDialog`) | Ciclo completo de conteo físico | `POST/GET /api/physical-inventory/**` (server-side, misión 2026-10-23) |
| S5 | SyncEngine offline (`useAdjustStock` sin conexión) | Ajuste rápido encolado | `/api/sync/batch` case `adjustment` → `perform_inventory_adjustment` (server-side; `error-classification` conoce sus 2 códigos) |

### 2.4 Puntos AST del subdominio (allowlist vigente, 392/130)

| Archivo | Puntos | Detalle |
|---|---:|---|
| `InventoryAdjustmentsView.tsx` | 6 | from `inventory_adjustments` ×2, `inventory_adjustment_items` ×1, `products` ×1, rpc `confirm_inventory_adjustment` ×1, rpc `void_inventory_adjustment` ×1, import-static ×1 |
| `PhysicalInventoryDetail.tsx` | 4 | rpc `confirm_inventory_adjustment` ×1 (W5), from `physical_inventory_count_log` ×1 (lectura PI — no es de ajustes), import-dynamic ×1, import-static ×1 |
| `useInventory.ts` | 3 | rpc dinámico ×2 (`register_reception`/`perform_inventory_adjustment` — un único sitio de código; el de reception queda por Recepciones), import-static ×1 |
| `useDuplicateDocumentV2.ts` | 4 | from dinámico ×3 (adaptador genérico de 6 tipos de documento), import-static ×1 |

## 3. Matriz por operación (formato exigido por la misión)

| Campo | W1 Crear borrador | W2/W5 Confirmar | W3 Anular | W4 Ajuste rápido |
|---|---|---|---|---|
| **Operación** | Crear documento pendiente con N líneas | Confirmar (aplica `stock_current := counted` + kardex) | Anular pendiente (sin efecto stock) | Delta único sobre un producto (+ WAC si Δ>0) |
| **Origen** | `CreateAdjustmentModal.handleSubmit` | `handleConfirm` + `AdjustmentsPanel.confirmAdjustment` | `handleVoid` | `useAdjustStock` → `InventoryAdjustmentModal` |
| **Destino actual** | 2 INSERT navegador | RPC `confirm_inventory_adjustment` | RPC `void_inventory_adjustment` | RPC `perform_inventory_adjustment` (+ cola offline) |
| **Escrituras** | `inventory_adjustments` INSERT; luego `inventory_adjustment_items` INSERT | 1..N × (`products` UPDATE `stock_current`) + 1..N × `stock_movements` (vía `register_stock_movement` p_skip_access_check=TRUE) + `inventory_adjustments` UPDATE (status/confirmed_at/by) + `audit_logs` INSERT (misma transacción) | `inventory_adjustments` UPDATE (status→voided) | `products` UPDATE (stock_current + WAC vía `fn_recalc_wac` si Δ>0) + `stock_movements` INSERT |
| **Efectos secundarios** | Ninguno (pending no mueve stock) | Kardex por trigger `auto_kardex_on_stock_movement`; auditoría `ADJUSTMENT_CONFIRMED` transaccional; trigger V2.11 de transiciones | Trigger de transiciones (pending→voided) | Kardex; trigger de fecha global (operación forward-only); auditoría client-side best-effort previa (`auditService.logStockAdjustment`, no DB-atomica) |
| **Autorización** | RLS INSERT = membresía activa de la tienda (ambas tablas) | RPC SECURITY DEFINER con `has_store_role_as(uid, store, [admin,manager,encargado])` (migración 20261126170000, INV-005) + `ERR_UNAUTHENTICATED` sin sesión | RPC SECURITY DEFINER con `has_store_access_as` (membresía activa) | RPC SECURITY DEFINER con `has_store_access_as` + `validate_operation_date` |
| **Atomicidad actual** | **NINGUNA** — fallo del INSERT de items deja cabecera huérfana; reintento del usuario crea CABECERAS DUPLICADAS | Transacción real (una RPC = una transacción; `SELECT … FOR UPDATE`) | Transacción real (una RPC; FOR UPDATE + estado) | Transacción real (una RPC; FOR UPDATE del producto) |
| **Riesgo** | Cabeceras huérfanas; duplicados ante fallo/reintento; respuesta perdida | Doble confirmación: bloqueada por FOR UPDATE + estado (2ª → `ERR_NOT_PENDING`); sin riesgo de efectos duplicados | Doble anulación → `ERR_NOT_PENDING` | Doble disparo aplica delta dos veces (semántica delta, igual hoy; UI tiene guard `isProcessing`); p_user_id del navegador es ignorado para callers authenticated (v2_12_9) |
| **Destino propuesto** | `POST /api/inventory/stock/adjustments` → `inventario.createAdjustmentDraft` — **una única unidad transaccional** (mecanismo en §5) | `POST /api/inventory/stock/adjustments/[id]/confirm` → `inventario.confirmAdjustment` (JWT usuario; la RPC mantiene su transacción) | `POST /api/inventory/stock/adjustments/[id]/void` → `inventario.voidAdjustment` | `POST /api/inventory/stock/adjustments/quick` → `inventario.quickAdjustStock` (misma RPC; cola offline intacta) |
| **Pruebas** | unit contrato/validaciones; transaccional (fallo de items ⇒ 0 cabeceras); idempotencia de reintento | unit autorización/estados; integración stock+kardex+audit; concurrencia doble confirm; multi-tienda | unit estados; integración | unit contrato; regresión E2E-INV-001..008; offline queue intacta |

| Campo | L1 Listado | L2 Búsqueda de productos |
|---|---|---|
| **Operación** | Listar 100 ajustes recientes de la tienda con embeds | Buscar productos por nombre/SKU con stock y costo |
| **Origen** | queryFn de `InventoryAdjustmentsView` | efecto de búsqueda de `CreateAdjustmentModal` |
| **Destino actual** | SELECT directo con 3 embeds | SELECT directo `products` |
| **Escrituras** | Ninguna | Ninguna |
| **Efectos secundarios** | Ninguno | Ninguno |
| **Autorización** | RLS SELECT por membresía | RLS SELECT por tienda del producto |
| **Atomicidad** | — | — |
| **Riesgo** | Bajo (lectura) | Bajo; `.or()` construido con término del navegador (sin sanitizar `%`) — migrar a filtro parametrizado en el servidor |
| **Destino propuesto** | `GET /api/inventory/stock/adjustments` → `inventario.listAdjustments` | `GET /api/inventory/stock/adjustments/products/search` → `inventario.searchAdjustmentProducts` |
| **Pruebas** | unit embeds/orden/límite + aislamiento tienda | unit ranking/límite 5 + aislamiento |

## 4. Esquema real recuperado (definiciones vigentes en migraciones)

- **`inventory_adjustments`** (20240801 + versionado): `id uuid PK`, `store_id`,
  `created_by` (FK profiles, NOT NULL), `status` CHECK `pending|confirmed|reversed|voided`
  (20260726000028), `reason` ENUM `inventory_adjustment_reason`
  (STOCKTAKE_SHRINKAGE/SURPLUS, DAMAGED_GOODS, OTHER), `notes`, `currency`/`exchange_rate`
  (v2.12.3), `confirmed_at/confirmed_by`, `reversed_at/reversal_reason`,
  `source_physical_inventory_id` (PI 20261023). RLS: políticas versionadas
  (20260619000006) — SELECT/INSERT/UPDATE/DELETE para `authenticated` con
  membresía ACTIVA en la tienda (`user_store_memberships`).
- **`inventory_adjustment_items`**: `adjustment_id` FK CASCADE, `product_id` FK,
  `expected_quantity`/`counted_quantity` NOT NULL, `difference` GENERATED
  STORED. RLS: «Allow related access for items» FOR ALL
  (`adjustment_id IN (SELECT id FROM inventory_adjustments)`) — funciona hoy con
  JWT de usuario (el flujo actual ya inserta con el usuario).
- **Transiciones V2.11** (trigger `fn_validate_document_transition`):
  `pending → confirmed|reversed|voided`; `confirmed → reversed`;
  `voided/reversed` terminales. Estados invalidados ⇒ excepción.
- **`confirm_inventory_adjustment(uuid, uuid)`** (vigente 20261126170000):
  SECURITY DEFINER; `FOR UPDATE`; exige `status='pending'`; guard de rol de
  gestión `has_store_role_as(…[admin,manager,encargado])`; loop items: UPDATE
  `products.stock_current = counted` + `register_stock_movement(adjustment,
  p_skip_access_check=TRUE)`; UPDATE status/confirmed_*; auditoría
  `ADJUSTMENT_CONFIRMED` EN LA MISMA TRANSACCIÓN (fallo de auditoría revierte
  todo). ACL: REVOKE PUBLIC/anon; GRANT authenticated+service_role. El actor
  efectivo para callers authenticated SIEMPRE es `auth.uid()` (v2_12_9
  neutraliza `p_user_id` del navegador).
- **`void_inventory_adjustment(uuid, uuid)`** (vigente v2_12_12): FOR UPDATE;
  exige pending; `has_store_access_as`; UPDATE status→voided (sin stock);
  SIN auditoría (paridad histórica).
- **`perform_inventory_adjustment(...)`** (vigente REM-INV-6/20261004120002):
  SECURITY DEFINER; `has_store_access_as`; `validate_operation_date`
  (forward-only); `FOR UPDATE` del producto; Δ>0 → `fn_recalc_wac(adjustment_plus)`;
  UPDATE stock; `register_stock_movement(adjustment)`; devuelve
  `{success,new_stock,new_cost_average}`.
- **`duplicate_inventory_adjustment(uuid, uuid)`** (vigente v2_12_12): SECURITY
  DEFINER; `has_store_access_as`; crea confirmed + copia items + UPDATE stock +
  kardex directo; respuesta `{status,id,adjustment_number,items_duplicated}`.

## 5. Fase B — decisión de atomicidad (diseño)

**Las operaciones W2/W3/W4 ya son transaccionales en la base de datos** (una RPC
= una transacción con locks `FOR UPDATE` y estados fail-closed). La puerta las
invoca con el JWT del usuario (RLS + guards internos intactos) y NO las reimplementa.

**W1 (crear borrador) es el único flujo NO atómico.** Mecanismos evaluados:

| Opción | Evaluación |
|---|---|
| 2 INSERT desde el servidor (patrón borrador Recepciones con DELETE compensatorio) | **RECHAZADA** — la misión lo prohíbe explícitamente («No simules atomicidad con varios INSERT independientes»; la secuencia server-side no es transacción) |
| RPC nueva SECURITY DEFINER con inserts internos | Funcional pero requiere migración SQL en PRODUCCIÓN (prohibida sin autorización explícita) y una superficie de privilegio que no hace falta: los INSERT ya funcionan bajo RLS con el JWT del usuario |
| **INSERT anidado PostgREST (elección)** | Una única petición `POST /inventory_adjustments` con `inventory_adjustment_items: [...]` anidado se ejecuta como UN statement CTE en UNA transacción: «todo el ajuste se crea correctamente o no se crea» (garantías 1-3, 6). Sin DDL, sin ACL nueva, sin cliente privilegiado; RLS de ambas tablas aplica con el JWT del usuario. La relación 1→N por `adjustment_id` es única (FK simple), condición que PostgREST exige. Es capacidad de plataforma existente (misma versión de PostgREST en producción y en el proyecto E2E aislado) — «No agregues mecanismos innecesarios si la base de datos ya garantiza esa propiedad» |

Validación empírica obligatoria en el proyecto E2E aislado antes del merge:
(1) insert anidado crea cabecera+items en una transacción; (2) fallo de un item
(ej. producto ajeno/RLS) NO deja cabecera; (3) sin sesión no crea nada. Si la
validación fallara, el fallback documentado es la RPC SECURITY INVOKER +
migración mínima (incluida en el PR con su SQL, aplicada SOLO al proyecto E2E
y con la aplicación en producción quedando como deuda autorizable por el
propietario — decisión que se documentaría en el WORKLOG antes del merge).

**Idempotencia y concurrencia (garantías 7-10):**

| Escenario | Control vigente (se preserva, no se duplica) |
|---|---|
| Doble clic en confirmar | `FOR UPDATE` + check de estado: la 2ª llamada bloquea y luego recibe `ERR_NOT_PENDING` — efectos una sola vez |
| Reintentos del navegador / respuesta perdida tras éxito | Reintento → `ERR_NOT_PENDING` (resultado idempotente, sin duplicar stock/kardex/auditoría) |
| Confirmaciones concurrentes | Serialización por row-lock de `inventory_adjustments` |
| Doble envío de creación de borrador | Dos borradores `pending` independientes — sin efectos de stock (los efectos solo ocurren al confirmar, que sí es idempotente). Guard `submitting` + rate limit; NO se añade identificador de operación (mecanismo innecesario para una unidad sin efectos contables) |
| Edición simultánea del mismo documento | No existe edición de borradores en el modelo actual (crear → confirmar/anular/revertir/duplicar); no hay superficie que proteger |
| Cambio de estado entre lectura y escritura | Los RPC re-verifican el estado DENTRO de la transacción (post-lock) — la decisión nunca se toma sobre la lectura del navegador |
| Doble disparo del ajuste rápido | Semántica delta (cada invocación es un ajuste nuevo) — igual hoy; guard `isProcessing` en UI + rate limit en la ruta; el delta no es idempotente por diseño del negocio |

## 6. Deuda PILOT-002 — verificación (misión §9)

- **`e2e/fixtures/session.fixture.ts` (`seedProduct`)**: CONFIRMADO — el INSERT
  de `products` NO incluye `tenant_id` (service-role sin la columna → fila con
  tenant NULL, imposible en el flujo real). El patrón correcto ya existe en
  `run-env.ts/ensureRunProduct` (PILOT-002: `tenant_id: tenantId` con
  `getRunTenantId()`). **Se corrige en esta misión** (higiene de fixtures):
  `seedProduct` sembrará `tenant_id: getRunTenantId()` cuando el run aislado
  lo defina (en modo legacy sin tenant queda como hoy, sin cambio de conducta).
- **Key E2E local rotada**: vigente según worklog PILOT-002. Se re-verificará
  contra el proyecto aislado antes de la Fase G (si sigue rechazada, la
  validación E2E corre en CI con los secrets del environment `e2e-isolated`,
  como en PRs #1780/#1781/#1782).

## 7. Reglas de negocio (CP-BRA-001) que la puerta debe preservar

| Regla | Preservación |
|---|---|
| **INV-005** (confirmación exige rol de gestión admin/manager/encargado) | La RPC 20261126170000 es la barrera final — la puerta NO estrecha ni amplía su población; el gate UI `canConfirmAdj` sigue siendo solo conveniencia |
| **DOC-005** (transiciones de documentos) | Trigger V2.11 intacto; la puerta no inventa transiciones; errores de estado se devuelven con su código (`ERR_NOT_PENDING`, `ERR_INVALID_TRANSITION`) |
| **TEN-001** (aislamiento multi-tienda) | `assertStoreAccess` antes de cada ejecución + filtros por tienda en origen + RLS + guards internos de las RPC (`has_store_role_as`/`has_store_access_as` acotan por tienda del documento) |
| Fechas operativas forward-only | `perform_inventory_adjustment` mantiene `p_operation_date` y `validate_operation_date` — la puerta reenvía la fecha sin alterarla (mismo contrato que la cola offline) |
| Actor real | Confirmación/anulación/creación registran el actor de la sesión del servidor (`auth.uid()`); la puerta NO reenvía `p_user_id` del navegador |

## 8. queryKeys e invalidaciones a preservar (Fase D)

- `['inventory-adjustments', storeId]` (staleTime 30_000) — listado; invalidado
  por void/confirm/duplicate/reverse.
- Confirm: invalida `['inventory-adjustments']` + `['inventory']`.
- Void: invalida `['inventory-adjustments']`.
- Quick adjust: invalida `['products']`, `['inventory']`, `['stock-movements']`
  + auditoría best-effort client-side previa (se conserva).
- PI Detail: invalida `['pi-detail', pi.id]` + `['inventory-adjustments']`.
- Mensajes de error: `ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED` y
  `ERR_NOT_PENDING` se traducen en la UI — la puerta devuelve los mismos códigos.

## 9. Fuera de alcance (explícito)

- Vales de salida (incremento 004), solicitudes de materiales, transferencias,
  escrituras de Recepciones (su borrador con DELETE compensatorio queda
  documentado como deuda de esa puerta).
- Rutas legacy server-side `/api/inventory/adjust` y `/api/inventory/adjustments`
  (S3): permanecen intactas (consumidores y E2E existentes).
- Reversión (S1) y duplicación (S2): ya server-side; solo se documenta.
- Módulo Inventario Físico (S4): ya server-side.
- Migraciones SQL: **ninguna** en el plan electo (validar insert anidado en E2E;
  fallback documentado en §5). RLS/triggers: intactos.
- `useRegisterReception` y el rpc dinámico restante de `useInventory.ts`
  (pertenecen a Recepciones).
