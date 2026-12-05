# ADNEGOCIO-ARCH-INVENTORY-PILOT-006 — DIAGNÓSTICO

**Solicitudes de Materiales — Gateway de operaciones, autorización y trazabilidad**

**Fecha:** 2026-12-05 · **Base:** `main` @ `39b6930ea0f49dbe9811bb7351d3c2261236bf20`
(merge PR #1794 — cierre documental de PILOT-005; verificado contra GitHub API)
· **Rama:** `feat/solicitudes-materiales-gateway-20261205`

---

## 1. Recuperación y estado real de partida (verificado, no asumido)

| Verificación | Resultado |
|---|---|
| `main` HEAD | `39b6930ea` — PRs #1792 (autoridad temporal), #1793 (POS products gateway) y #1794 (cierre documental) FUSIONADOS; coincide con el informe previo |
| PRs abiertos | **#1795** (landing consistencia — misión ajena, NO se toca) |
| Worklogs raíz leídos | `04122026-arquitectura{,-002,-003,-004}.md`, `04122026-ventas-cajero-express.md`, `05122026-landing-ci-pr1790.md` — íntegros; no existe worklog posterior |
| Expedientes leídos | PILOT-005 DIAGNOSTICO + WORKLOG; PILOT-003/004; POLITICA_TEMPORAL_2026-10-18; PULL_REQUEST_TEST_POLICY |
| Vercel Production | READY para `39b6930ea` (dpl_74gZVdMq) — despliegue al día |
| AST baseline real | **369 puntos / 124 archivos** (gate PASSED en main) — allowlist `ci-gate-allowlist-ui-supabase.json` |

## 2. GATE §1 — Estado de la migración temporal `20261205000000` en CostproBD (SOLO LECTURA)

Sondeo read-only vía Management API `/database/query` contra producción
(`wthkddeleylijmonclxg`, PostgreSQL 17.6). **Cero escrituras, cero DDL.**

| Comprobación | Resultado |
|---|---|
| Ledger `supabase_migrations.schema_migrations` | Última entrada `20260615000003` (jun-2026). `20261205000000` **NO registrada** (tampoco `20261204150000` — las migraciones post-junio se aplican vía Management API sin ledger; la función de PILOT-003 sí existe, ver abajo) |
| Schema `app_time` | **NO EXISTE** en producción (0 schemata, 0 tablas) |
| Funciones esperadas | `app_time.current_havana_offset` / `app_time.current_business_date` / `public.get_business_date_info` — **AUSENTES**. `public.validate_operation_date` presente |
| Versión de reglas | N/A (sin tabla `havana_transitions`; `rules_meta` inexistente) |
| RPC `get_business_date_info()` | `42883 function does not exist` — no invocable |
| **Gate de escritura de producción** | `validate_operation_date(p_new_date timestamptz, p_store_id uuid)` **USA `AT TIME ZONE 'America/Havana'` (implementación ANTIGUA, tzdata atrasado UTC−5)** — NO referencia `app_time` |
| `create_inventory_adjustment_draft` (PILOT-003) | PRESENTE (aplicada a producción en su momento por autorización explícita) |

### Conclusión del gate (las DOS capas, no solo la del contrato)

1. **Capa de contrato** (`/api/business-date`): la RPC preferente NO existe en
   producción → el endpoint **degrada EXPLÍCITAMENTE a `source='server-rules'`**
   (módulo TS con la misma data versionada IANA 2026f — decisión A2 de PILOT-005,
   comportamiento previsto y documentado; jamás la fecha del navegador).
2. **Capa de gate SQL de escritura**: `validate_operation_date` sigue usando el
   tzdata del engine (17.6, atrasado: Habana = UTC−5 desde 01/11/2026 cuando la
   regla vigente 2026f es UTC−4 continuo). **La corrección temporal NO está
   desplegada en producción.**

**Riesgo real y cuantificado (deuda documentada de PILOT-005, ahora confirmada
con evidencia de las dos capas):** en la ventana diaria **04:00–05:00 UTC**
(00:00–01:00 Habana-new) el contrato servido calcula día D (2026f correcta)
mientras el gate de producción calcula D−1 → un usuario real que guarde un
documento con el default del formulario recibe 1 rechazo
`ERR_FUTURE_DATED_DOCUMENT` (fail-closed; puede elegir el día anterior). La
ventana persiste hasta que el propietario aplique la migración.

**Acción:** NO se aplica nada desde PILOT-006 (restricción expresa). El
procedimiento autorizado de aplicación (mismo que PILOT-003, script idempotente
`scripts/pilot005-apply-prod.mjs` — a crear por el propietario o solicitar
explícitamente) queda como **PENDIENTE DE AUTORIZACIÓN**. Esta misión no
ejecuta una «segunda implementación temporal»: el dominio Solicitudes de
Materiales solo CONSUME la infraestructura existente (ver §7.3).

## 3. Inventario de consumidores (Fase A — medido, búsqueda semántica e inversa)

Puntos de partida confirmados + búsquedas inversas (importadores de
`MaterialRequestsView`/`MaterialRequestFormModal`, referencias a las 6 RPC,
lecturas de `material_requests`/`material_request_items`, navegación, badges).

| Operación | Consumidor | Fuente actual | RPC/ruta | Autorización | Efectos | Riesgo |
|---|---|---|---|---|---|---|
| Listado paginado (embeds: items + 4 perfiles + OT + almacén) | `MaterialRequestsView` | `supabase.from('material_requests').select(MR_SELECT).eq('store_id').order(created_at desc).range()` directo en navegador | — (PostgREST table) | RLS `material_requests_store_isolation` (`current_user_store_ids`) | Solo lectura | AST debt (punto `from:material_requests`); paginación «Cargar más» real |
| Transiciones submit/confirm/reopen/void | `MaterialRequestsView.ejecutarRpc` | `supabase.rpc(nombre, args)` — nombre de unión fija de 4 RPC (NO arbitrario; el AST lo marca `<dinámico>`) | 4 RPC SECURITY DEFINER | UI: canViewStore (submit/reopen/void) + canConfirmMaterialRequestInStore (confirm); DB: `has_store_access_as` | Estado, firmas, auditoría | AST debt; llamada directa PostgREST desde navegador |
| Crear borrador | `MaterialRequestFormModal` | `supabase.rpc('create_material_request', …)` | RPC | DB: `has_store_access_as(caller, p_store_id)` | INSERT cabecera+líneas, numeración SM, idempotencia, auditoría | AST debt |
| Editar borrador | `MaterialRequestFormModal` | `supabase.rpc('update_material_request', …)` | RPC | DB: estado draft + `has_store_access_as` | UPDATE + reemplazo transaccional de líneas, auditoría | AST debt |
| Catálogos del formulario (almacenes activos + OTs activas) | `MaterialRequestFormModal` | 2 SELECT directos (`warehouses`, `production_orders`) en un `Promise.all` | — | RLS de cada tabla | Solo lectura | AST debt (2 puntos `from:`) |
| Búsqueda de productos del formulario | `MaterialRequestFormModal` | `supabase.from('products').select('id,name,sku,unit_of_measure,stock_current').eq('store_id').eq('is_active',true).or(name/sku ilike).limit(6)` | — | RLS products | Solo lectura | AST debt (punto `from:products`) |
| Detalle del documento | `MaterialRequestDetailsModal` | Recibe el doc del listado (items ya embebidos) — **NO hace I/O propia** | — | — | — | Sin deuda |
| Badge de estado | `DocumentStatusBadge` (type `material_request`) | Puro | — | — | — | Sin deuda |
| Navegación | `TerminalShell` → `solicitud_materiales` (OPERACIÓN → Almacén); anclaje en `solicitud-materiales-navigation.test.ts` | — | — | roles `admin..usuario` | — | Sin deuda |

**Sin otros consumidores:** ningún dashboard, panel, hook, servicio offline,
SyncEngine ni otra vista lee `material_requests` (búsqueda inversa global: solo
los archivos listados + el test estático de la migración
`res11-sc207-solicitud-materiales-migration.test.ts` y una referencia documental
en `cp-products-audit-store-id-migration.test.ts`). **No existe ruta API previa
del dominio** (`src/app/api/material-requests` no existe).

## 4. Modelo de datos (esquema real, migración `20261031120000`)

```
material_requests (RLS ENABLE+FORCE; grants: SELECT authenticated / ALL service_role)
  id uuid PK · store_id uuid NOT NULL FK→stores(CASCADE) · tenant_id uuid
  request_number text NOT NULL UNIQUE(store_id, request_number)  -- SM-NNNNNN-YYYY
  status text CHECK(draft|in_review|confirmed|voided) DEFAULT 'draft'
  fecha_emision date NOT NULL DEFAULT CURRENT_DATE               -- dato 1
  entidad_codigo text                                           -- dato 2 (snapshot cliente→reeup→nit)
  warehouse_id uuid FK→warehouses(SET NULL) · almacen_nombre/codigo (snapshot servidor)
  area_nombre/codigo · centro_costo · production_order_id FK→production_orders(SET NULL)  -- dato 4
  notes text DEFAULT ''
  submitted_at timestamptz                                      -- dato 6 (envío a revisión)
  authorized_by/at timestamptz                                  -- dato 7 (confirmación)
  received_by/at                                                -- dato 8 (confirmación, misma transacción)
  voided_at/by/reason · reopen_count int · last_reopen_reason   -- trazabilidad
  created_by uuid NOT NULL FK→profiles · created_at/updated_at
  FK hints: fk_mr_{created,authorized,received,voided}_by → profiles (4 FKs, desambiguación de embeds)

material_request_items (RLS ENABLE+FORCE)
  id PK · request_id FK→material_requests(CASCADE) · product_id FK→products(RESTRICT)
  sku/descripcion/unit_of_measure (SNAPSHOTS servidor desde products) · quantity numeric(14,4) CHECK(>0)
  UNIQUE(request_id, product_id)
```

**Relaciones cruzadas verificadas:** productos LOCALES de la tienda
(`p.store_id = p_store_id` — Catálogo Maestro intacto: el dominio no toca
maestros); almacenes de la MISMA tienda (`w.store_id = p_store_id AND
is_active`); OT de la misma tienda. **No existe segunda tienda en el flujo**:
la solicitud pertenece a UNA tienda (solicitante = almacén = consumidor); no
hay tienda receptora/origen cruzada (a diferencia de transferencias).

**Numeración:** `next_document_number(store,'material_request')` — prefijo SM,
por tienda y año, `FOR UPDATE` sobre `document_sequences` + advisory lock por
tienda en el RPC creador (dos usuarios concurrentes jamás obtienen el mismo
número).

## 5. Máquina de estados (reconstruida del SQL real, no presumida)

```
                 ┌────────────────────────────────────────────┐
                 │  (crear RPC)                               │
                 ▼                                            │
   ┌───────── draft ──────────┐                               │
   │  editable (update RPC)   │ void(reason)                  │
   │  submit ─────────────────┼───────────────┐               │
   │  void(reason)            │               ▼               │
   └──────────────────────────┘           voided (TERMINAL)   │
                 │                                            ▲
                 ▼                                            │
            in_review ──── void(reason) ──────────────────────┘
                 │  reopen(reason) → draft (submitted_at=NULL,
                 │                  reopen_count++, motivo)
                 ▼
            confirmed (TERMINAL; registra authorized_by/at +
                      received_by/at = usuario confirmador)
```

| Transición | RPC | Estado previo exigido | Roles UI | Barrera DB | Irreversible | Atomica |
|---|---|---|---|---|---|---|
| crear → draft | `create_material_request` | — (idempotencia por clave) | cualquier miembro activo (canViewStore) | `has_store_access_as` + validaciones de datos | no | sí (1 transacción) |
| draft → in_review | `submit_material_request` | draft (FOR UPDATE) | cualquier miembro activo | ídem + items ≥ 1 | no (re-open posible) | sí |
| in_review → confirmed | `confirm_material_request` | in_review (FOR UPDATE) | **admin/manager/encargado** (`canConfirmMaterialRequestInStore`; admin/superadmin global) | ídem + items ≥ 1 | **sí** (terminal) | sí |
| in_review → draft | `reopen_material_request` | in_review (FOR UPDATE) | cualquier miembro activo | ídem + motivo obligatorio | no | sí |
| draft|in_review → voided | `void_material_request` | draft o in_review (FOR UPDATE) | cualquier miembro activo | ídem + motivo obligatorio | **sí** (terminal) | sí |

**Reglas emergentes verificadas:**
- Confirmar NO altera inventario: el modelo SC-2-07 en COSTPRO es documental
  (la confirmación registra las firmas 7 y 8; el retiro físico de materiales
  se formaliza por Vales de Salida — dominio separado). **Preservar: ninguna
  escritura de stock desde este dominio.**
- Auto-aprobación: permitida por el modelo actual (el confirmador puede ser el
  creador; la UI no lo restringe y la DB tampoco) — se PRESERVA (no se inventa
  una restricción nueva).
- Cada transición escribe `audit_logs` (acción, usuario, estado from→to,
  motivo, request_number) — trazabilidad completa por transición, no
  sobrescritura del estado.
- Idempotencia: create por clave explícita (`check_idempotency`/
  `register_idempotency` con hash de parámetros); las transiciones se
  protegen por el guard de estado (repetir submit tras éxito → ERR_NOT_DRAFT
  fail-closed, sin doble efecto). **La máquina de estados ES el mecanismo de
  idempotencia de las transiciones — no se añaden claves arbitrarias.**

## 6. RPC y SQL (inspección completa de las 6 funciones)

Todas: `LANGUAGE plpgsql SECURITY DEFINER SET search_path='public'`,
`GRANT EXECUTE TO authenticated, service_role`, `REVOKE FROM PUBLIC, anon`.

| RPC | Firma esencial | Guard | Notas de seguridad |
|---|---|---|---|
| `create_material_request` | (p_store_id, p_fecha_emision, p_warehouse_id, p_almacen_*, p_entidad_codigo, p_area_*, p_centro_costo, p_production_order_id, p_notes, p_items jsonb, p_idempotency_key, p_user_id) → jsonb | `has_store_access_as(auth.uid(), p_store_id)` | anti-spoofing `CASE auth.role()='service_role'`; snapshots servidor (skU/desc/UM, almacén, entidad); validaciones fecha (>CURRENT_DATE, <6 meses), área, items>0, sin duplicados, producto de la tienda; advisory lock + numeración; auditoría |
| `update_material_request` | (p_request_id, mismos campos, p_user_id) → jsonb | draft (FOR UPDATE) + `has_store_access_as(caller, v_req.store_id)` | reemplazo transaccional cabecera+líneas (valida TODO antes de mutar); misma validación de datos |
| `submit_material_request` | (p_request_id, p_user_id) → jsonb | draft + store access | items ≥ 1; submitted_at=now(); auditoría |
| `confirm_material_request` | (p_request_id, p_user_id) → jsonb | **in_review** + store access | registros 7 y 8 (authorized/received = caller) misma transacción; SIN efectos de stock; auditoría |
| `reopen_material_request` | (p_request_id, p_reason, p_user_id) → jsonb | in_review + store access + motivo | reopen_count/last_reopen_reason; submitted_at=NULL; auditoría |
| `void_material_request` | (p_request_id, p_reason, p_user_id) → jsonb | draft\|in_review + store access + motivo | jamás borra (trazabilidad total); auditoría |

Helpers dependientes: `has_store_access_as` (SECURITY DEFINER), 
`current_user_store_ids` (RLS), `next_document_number` (SECURITY DEFINER,
`search_path=public, pg_temp`), `check_idempotency`/`register_idempotency`.

**Verificación en vivo (CostproE2E, read-only):** las 6 RPC existen como
DEFINER con `search_path=public`; EXECUTE solo postgres/authenticated/
service_role; policies RLS vivas en ambas tablas; 11 filas de datos de pruebas
históricas (8 confirmed, 3 voided — preexistentes, intocables, cubiertas por
higiene).

**Dinamismo de RPC:** la vista elige el nombre de un conjunto FIJO de 4
(unión TS) — no es un vector de «RPC arbitraria desde el cliente», pero el
AST lo clasifica `<dinámico>` y la migración a la puerta lo elimina de raíz
(cada transición = ruta propia con contrato Zod).

## 7. Riesgos y decisiones de diseño (Fase B)

### 7.1 Ubicación del dominio
`src/server/solicitudes-materiales/` (contracts/http/service) + rutas
`/api/material-requests/**` — dominio PROPIO, igual doctrina que
`src/server/productos/` (PILOT-005): las solicitudes son un documento
logístico (SC-2-07), no una operación de stock. NO se mete en
`src/server/inventario/`.

### 7.2 Operaciones de la puerta (mapa explícito, nada dinámico)
- `GET  /api/material-requests?storeId=&from=&to=` → listado con los MISMSOS
  embeds y orden (paginación real «Cargar más», hasMore=página llena).
- `GET  /api/material-requests/form-data?storeId=` → `{warehouses,
  productionOrders}` (las 2 cargas del formulario en 1 request — mismas
  columnas/filtros/orden/límites que las SELECT históricas).
- `GET  /api/material-requests/products/search?storeId=&term=` → mismas
  columnas/filtro is_active/limit 6 de la búsqueda histórica del formulario;
  término saneado (patrón ajustes PILOT-003).
- `POST /api/material-requests` → create (RPC con JWT; `p_user_id: null` —
  actor `auth.uid()`, idéntico a la UI histórica y a la doctrina vales).
- `PUT  /api/material-requests/[requestId]` → update draft.
- `POST /api/material-requests/[requestId]/submit|confirm|reopen|void` →
  transiciones (pre-verificación de estado para errores limpios + RPC como
  barrera transaccional final).

Lectura de detalles: NO se crea ruta nueva — el detalle se sirve del listado
(items embebidos), exactamente como hoy (el modal no hace I/O).

### 7.3 Autorización y consumos preservados
- `withAuth`/`withStoreAccess` canónicos + `assertStoreAccess` del servicio
  (canViewStore) + `loadRequestState` (RLS: 404 si ajeno, 403 si storeId
  incoherente) + la RPC revalida TODO post-lock (`has_store_access_as`).
- **Confirm refuerza server-side el rol documentado**
  (`canConfirmMaterialRequestInStore`: admin/manager/encargado de la tienda,
  admin/superadmin global) — cierra la brecha donde cualquier miembro podía
  llamar la RPC directamente. La RPC SQL NO se modifica (sin migración).
- El default de fecha del formulario pasa de `hoyLocal()` (raw `new Date()`,
  último superviviente del módulo) a `todayBusinessDay()` (núcleo compartido
  PILOT-005 con reglas versionadas) — **consumo** de la autoridad existente,
  idéntico resultado para navegadores Habana (Chromium 159 = 2026f), alineado
  con ValeSalidaCreateModal/InventoryAdjustmentModal. NO se altera ninguna
  regla temporal; el gate UTC de la RPC queda intacto (Habana-today ≤
  UTC-today siempre → nunca rechaza el default).
- queryKeys (`['material-requests', storeId]`), invalidaciones, staleTime
  30s, búsqueda/filtro client-side, orden, contadores, modo tarjetas/tabla,
  UX de modales y toasts: INTACTOS.

### 7.4 Sin migración SQL
Las 6 RPC + RLS + auditoría + idempotencia existentes cubren TODA la
semántica requerida. La puerta las invoca con el JWT del usuario. **Cero DDL,
cero cambios de reglas, cero service_role.**

## 8. Restricciones respetadas

- Cero escrituras en CostproBD (producción solo lecturas de diagnóstico).
- E2E exclusivamente contra CostproE2E con guard de aislamiento y net-zero.
- No se toca PR #1795 (ajeno), la autoridad temporal (solo se consume),
  Catálogo Maestro, precios/costos/stock ni `create_sale_v2`.
- AST: se retirarán los 9 puntos del dominio (6 del FormModal + 3 de la View)
  de la allowlist — la lista solo puede encoger (gobernanza del gate).
