# ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — DIAGNÓSTICO

**Catalog Write Gateway + Migraciones de Producción Autorizadas + E2E Reliability + Auditoría Global de Cierre Arquitectónico**

**Fecha:** 2026-12-06 · **Base:** `main` @ `50514ea0a0b8385e77678781045885637cb506d3`
(merge PR #1795; verificado contra GitHub API; 0 PRs abiertos; 8/8 checks SUCCESS)

---

## 1. Recuperación y estado real de partida (verificado, no asumido)

| Verificación | Resultado |
|---|---|
| `main` HEAD | `50514ea0a` — PRs #1792/#1793/#1794 (PILOT-005), #1796/#1797 (PILOT-006) y #1795 (landing consistencia) FUSIONADOS |
| PRs abiertos | **0** |
| Checks del HEAD | 8/8 SUCCESS |
| Vercel Production | READY para `50514ea0a` (costpro-qjyrbgc20) |
| Worklogs raíz leídos | 8 (arquitectura 001–006 + cajero-express + landing×2) — íntegros; no existe worklog posterior |
| Expedientes leídos | PILOT-005 y PILOT-006 completos |
| AST baseline | 360 puntos / 122 archivos · allowlist 512 (según PILOT-006; a recalcular en Línea E) |
| Autorización de producción | **EXPRESA del propietario (§0 del encargo)** para `20261205000000` + migraciones aditivas validadas de PILOT-007 |

## 2. LÍNEA A — Preflight de la autoridad temporal en CostproBD (READ-ONLY, 2026-12-06)

Sondeo vía Management API `/database/query` (catálogos del sistema; cero escrituras).

| Comprobación | Resultado |
|---|---|
| Proyecto | `wthkddeleylijmonclxg` (CostproBD) — correcto |
| Motor | PostgreSQL **17.6** aarch64 |
| Migración a aplicar | `supabase/migrations/20261205000000_autoridad_temporal_dia_negocio.sql` · sha256 `0bbc776b85b33a9e995e02a43cae7308f22e2cd542289280245077eb497fbd5d` · 14 436 bytes · presente en main `50514ea0a` SIN MODIFICACIONES |
| Schema `app_time` | **AUSENTE** (0 schemata, 0 tablas, 0 funciones) — sin versiones parciales |
| RPC `get_business_date_info` | **AUSENTE** (PostgREST anon → 404 PGRST202) |
| `validate_operation_date` | 1 sobrecarga `(p_new_date timestamptz, p_store_id uuid)` · **implementación ANTIGUA** `AT TIME ZONE 'America/Havana'` (tzdata engine atrasado) · SECURITY DEFINER |
| ACL EXECUTE del gate | authenticated, service_role, public (heredado) — se preserva |
| RPCs que invocan al gate | **27** (create_sale_v2, create_vale_salida*, create_transfer, confirm_*, perform/process_inventory_adjustment, register_*, create_material_request, create_received_service*, create_devolution_v2, reverse_*, register_cash_adjustment, process_stock_adjustment, prevent_received_service_edit, void_*) — heredan la autoridad sin cambios |
| Dependientes (vistas/reglas) | ninguno directo (solo llamadas procedurales) |
| Ledger `schema_migrations` | termina en `20260615000003` — `20261205000000` NO registrada (esperado: las aplicaciones vía Management API no registran ledger; no es fuente de verdad) |
| Función PILOT-003 | PRESENTE (mecanismo de aplicación previa verificado) |
| RLS app_time | N/A (no existe aún) |
| Estado del contrato | `/api/business-date` en producción degrada a `source='server-rules'` (decisión A2 PILOT-005) |
| Backups | walg_enabled=true, pitr_enabled=false, lista vacía → **rollback = evidencia de definición anterior** (guardada: `validate_operation_date-ANTES.sql`) + SQL aditivo idempotente |

### 2.1 Verificación previa en CostproE2E (§3.3 del encargo) — COMPLETA

`pilot005-apply-e2e.mjs --apply` (idempotente, HTTP 201 + pgrst reload 201):

- Schema `app_time` + 33 transiciones + `rules_meta` versión **2026f**.
- Gate sin `AT TIME ZONE` y con `app_time.current_business_date`.
- ACL `get_business_date_info`: anon + authenticated.
- **Vectores de paridad 10/10 PASS** (incluye ventana 04:00–05:00Z del 04/12, instante del
  fallo CI de PILOT-004 04:36:52Z, transición 2027-11-07, reglas estándar 2028).
- RPC operativa por PostgREST; `hoy` BD = 2026-12-06, offset −240 (2026f correcto).

### 2.2 Compatibilidad del código desplegado

Vercel Production READY en `50514ea0a` (= main actual) — incluye el endpoint
`/api/business-date` con fuente preferente `db` (lógica PILOT-005). El cliente
`createServerClient()` usa la clave **anon** → la post-verificación del contrato vía
PostgREST anon replica la vía EXACTA del endpoint.

### 2.3 Resultado de la aplicación en CostproBD (§3.4/§3.6) — COMPLETA Y VERIFICADA

**Ejecución: 2026-12-06T13:19Z** · mecanismo: `scripts/pilot005-apply-prod.mjs --target prod
--confirm-prod` (Management API `/database/query`, guard CP-INFRA-019 con doble flag
`ALLOW_PROD=read-only` + `ALLOW_PROD_WRITE=I_UNDERSTAND`; autorización expresa del
propietario §0.1 del encargo).

| Evidencia | Resultado |
|---|---|
| Migración aplicada | `20261205000000_autoridad_temporal_dia_negocio.sql` · sha256 `0bbc776b85b3…fbd5d` (idéntica a main `50514ea0a`) |
| Ejecución | **HTTP 201** (una sola operación) · pgrst reload **HTTP 201** |
| Transiciones | **33 filas** · `rules_version='2026f'` |
| RLS | `havana_transitions_public_read` + `rules_meta_public_read` (SELECT anon+authenticated) |
| ACL RPC contrato | anon + authenticated (+ PUBLIC/postgres/service_role heredados) |
| Gate DESPUÉS | **SIN `AT TIME ZONE`** · **CON `app_time.current_business_date`** (definición ANTES/DESPUÉS guardada como evidencia de rollback) |
| Vectores de paridad | **10/10 PASS EN PRODUCCIÓN** (ventana 04:00–05:00Z, instante del fallo PILOT-004, transición 2027-11-07, reglas estándar 2028) |
| Fail-closed horizonte | 2042 → `ERR_TIME_RULES_UNCOVERED` ✓ · pre-piso 2020 → NULL ✓ |
| **Gate SQL (capa 2) — comportamiento real** | hoy `now()` PASA · +1 día → `ERR_FUTURE_DATED_DOCUMENT` ✓ · −7 meses → `ERR_BACKDATED_DOCUMENT` ✓ · −5 meses PASA ✓ (función de validación void — cero escrituras) |
| **Contrato (capa 1)** | `get_business_date_info()` vía PostgREST **anon** (la vía EXACTA de `createServerClient()` del endpoint) → **HTTP 200**: `businessDate 2026-12-06, rulesVersion 2026f, nextTransitionUtc 2027-11-07T05:00:00Z` |
| Endpoint productivo | `https://costpro4.vercel.app/api/business-date` sin sesión → **401** (`withAuth` operativo; desplegado en `50514ea0a`) |
| Coherencia de capas | contrato y gate calculan **el mismo día (2026-12-06) desde la MISMA tabla de reglas** → el endpoint sirve `source='db'` (la RPC que prefiere ya responde 200 por su vía exacta; sin sesión de usuario productivo disponible para el agente por diseño — la cadena es determinista en el código) |
| Escrituras comerciales | **CERO** — DDL aditivo del dominio temporal + reemplazo documentado de 1 función de validación |

**La corrección temporal queda DESPLEGADA EN PRODUCCIÓN en las DOS capas.** El riesgo de la
ventana diaria 04:00–05:00 UTC (rechazo fail-closed del default del formulario durante
00:00–01:00 Habana) queda ELIMINADO: contrato y gate usan la misma autoridad versionada.

Evidencia completa en `/home/z/my-project/download/pilot007-linea-a/` (preflight +
apply-prod-post-verify.json + vectores-paridad.json + gate ANTES/DESPUÉS).

## 3. LÍNEA B — Diagnóstico de mutaciones del Catálogo (Fase completa)

Búsqueda global (hooks, componentes, servicios, migraciones, RPC, triggers, storage)
+ verificación del estado VIVO en CostproE2E (políticas RLS y RPC reales, read-only).

### 3.1 Matriz de operaciones — PRODUCTO LOCAL (fila `products` de UNA tienda)

| # | Operación | Consumidor | Fuente actual | Tablas/RPC | Permiso | Efectos | Destino gateway |
|---|---|---|---|---|---|---|---|
| L1 | Crear producto local | `useCreateProduct` → CreateProductModal, CatalogView (clonar) | INSERT directo `products` desde navegador + SELECT `stores.tenant_id` (resolveStoreTenantId) + SELECT posterior por nombre para hallar el id + POST `/api/product-cost-sheets/auto-generate` (fire-and-forget) | products | RLS `products_tenant_insert` (tenant_id=current_user_tenant_id AND store_id∈current_user_store_ids) | fila local + invalida products/inventory + FC auto | `POST /api/catalog/products` |
| L2 | Actualizar producto local | `useUpdateProduct` → CatalogView.handleSaveEdit, InventoryView (editar) | UPDATE directo `products` por id | products | RLS `products_tenant_update` | UPDATE + cache optimista (3 familias de queryKeys) + `auditService.logPriceChange` (INSERT audit_logs con JWT usuario) + POST `/api/product-cost-sheets/recalculate` (fire-and-forget) | `PATCH /api/catalog/products/:id` |
| L3 | Eliminar producto | `useDeleteProduct` → CatalogView (single + bulk) | RPC `managed_delete_product` invocada por PostgREST desde navegador | RPC SECURITY DEFINER (products+variants+inventory+audit; pre-chequeos FK; `has_store_access`) | RPC | DELETE local + auditoría | `DELETE /api/catalog/products/:id` |
| L4 | Activar/desactivar | `useToggleProductActive` → CatalogView (single + bulk activar) | RPC `managed_toggle_product_active` (navegador) | RPC SECURITY DEFINER | RPC | UPDATE is_active + auditoría | `POST /api/catalog/products/:id/toggle-active` |
| L5 | Upsert masivo | `useBulkUpdateProducts` (**sin consumidores UI hoy**; usado por tests) | UPSERT directo `products` onConflict(sku,store_id) + resolveStoreTenantId por tienda | products | RLS insert/update | upsert masivo | `POST /api/catalog/products/bulk` |
| L6 | Precio masivo | `useBulkPriceUpdate` → BulkPriceIncrementModal | 4 pasos NO atómicos desde navegador: SELECT products (filtro store) → UPSERT products → SELECT/UPSERT product_variants (join store) → INSERT `price_change_history`. **Cálculo de precios en el CLIENTE** | products, product_variants, price_change_history | RLS | precio/precio_empresa (markup/incremento fijo, redondeo 2 dec) + historial | `POST /api/catalog/products/bulk-price` (RPC nueva TRANSACCIONAL) |
| L7 | Añadir variante | `useAddVariant` → CatalogView, CreateProductModal | INSERT directo `product_variants` | product_variants | RLS member-access (vía producto padre `has_store_access`) | INSERT | `POST /api/catalog/products/:id/variants` |
| L8 | Editar variante | `useUpdateVariant` → CatalogView | UPDATE directo `product_variants` | product_variants | RLS member-access | UPDATE | `PATCH /api/catalog/variants/:id` |
| L9 | Eliminar variante | `useDeleteVariant` → CatalogView | DELETE directo `product_variants` | product_variants | RLS member-access | DELETE | `DELETE /api/catalog/variants/:id` |
| L10 | Subir imagen local | `catalogService.uploadProductImage` → CatalogView | STORAGE upload (navegador) + si vinculado RPC `update_master_product` (imagen compartida) + UPDATE `products.image_url` + GC del archivo anterior con verificación de referencias compartidas | storage `product-images`, products, RPC maestro | Storage RLS (nombre prefijado por uuid de producto accesible) + RLS products + gobernador si maestro | imagen + GC compensado | `POST /api/catalog/products/:id/image` |
| L11 | Borrar imagen local | `catalogService.deleteProductImage` | UPDATE image_url=null + storage remove | storage, products | RLS | null + GC | `DELETE /api/catalog/products/:id/image` |

### 3.2 Matriz — CATÁLOGO MAESTRO (identidad compartida por tenant)

| # | Operación | Consumidor | Fuente actual | RPC/tabla | Permiso | Efectos | Destino gateway |
|---|---|---|---|---|---|---|---|
| M1 | Buscar maestros | `useSearchMasterProducts` → MasterCatalogModal, CreateProductModal, CreateMasterProductModal | RPC `search_master_products` (navegador) | RPC SECURITY DEFINER | interna (has_store_access) | lectura | `GET /api/catalog/master` |
| M2 | SKU en maestro (anti-duplicado) | `findMasterBySku` → CreateProductModal | RPC `search_master_products` | RPC | interna | lectura | `GET /api/catalog/master/by-sku` |
| M3 | Crear maestro + fila local | `useCreateMasterProduct` → CreateProductModal, CreateMasterProductModal | RPC `create_master_product` (navegador) | RPC SECURITY DEFINER (transaccional: maestro+local+clasificación) | has_store_access + tienda conectada | maestro UNA vez + local de ESTA tienda (carrera SKU→ERR_MASTER_SKU_EXISTS) | `POST /api/catalog/master` |
| M4 | Activar maestro en tienda | `useActivateMasterProduct` → MasterCatalogModal, CatalogView, CreateProductModal, CreateMasterProductModal | RPC `activate_master_product` | RPC SECURITY DEFINER (crea/corrige fila local en la MISMA transacción; ERR_MASTER_ARCHIVED) | has_store_access | fila local (+operational_class) | `POST /api/catalog/master/:id/activate` |
| M5 | Editar identidad compartida (gobernador) | `useUpdateMasterProduct` → CatalogView, CatalogGovernanceSection, MasterIdentityEditModal, CreateMasterProductModal | RPC `update_master_product` | RPC SECURITY DEFINER (audita por campo; SKU inmutable ERR_SKU_IMMUTABLE) | is_catalog_governor | identidad global + propagación | `PATCH /api/catalog/master/:id` |
| M6 | Proponer cambio | `useProposeMasterChange` → CatalogView, CreateMasterProductModal | RPC `propose_master_change` | RPC SECURITY DEFINER | miembro tienda conectada | propuesta pendiente | `POST /api/catalog/master/:id/propose` |
| M7 | Revisar propuesta | `useReviewMasterProposal` → CatalogGovernanceSection | RPC `review_master_proposal` | RPC SECURITY DEFINER | gobernador | aprobar (aplica)/rechazar | `POST /api/catalog/master/proposals/:id/review` |
| M8 | Conectar tienda al catálogo | `useConnectStoreCatalog` → CatalogGovernanceSection | RPC `connect_store_catalog` | RPC SECURITY DEFINER | gobernador | enlace tienda | `POST /api/catalog/store-link/connect` |
| M9 | Desconectar tienda | `useDisconnectStoreCatalog` → CatalogGovernanceSection | RPC `disconnect_store_catalog` | RPC SECURITY DEFINER | gobernador | enlace (sin borrar datos) | `POST /api/catalog/store-link/disconnect` |
| M10 | Subir imagen MAESTRA | MasterIdentityEditModal (upload+update/propose), CreateMasterProductModal (upload+update/propose), CatalogGovernanceSection (upload vía id de producto vinculado + onSave) | STORAGE upload (navegador) + RPC update/propose con image_path | storage + RPC | Storage RLS + gobernador/miembro | imagen compartida | `POST /api/catalog/master/:id/image` |
| M11 | Lectura enlace tienda | `useCatalogStoreLink` | SELECT directo `catalog_store_links` | RLS (admin/gobernador/miembro tenant) | RLS | lectura | `GET /api/catalog/store-link` |
| M12 | Lectura identidad maestro | `useMasterProductIdentity` | SELECT directo `master_products` | RLS can_read_master_catalog | RLS | lectura | `GET /api/catalog/master-identity` |
| M13 | Enlaces de la organización | `useOrgCatalogLinks` | SELECT directo `catalog_store_links` | RLS | RLS | lectura | `GET /api/catalog/org-links` |
| M14 | Inventario maestro org | `useOrgMasterProducts` | SELECT directo `master_products` | RLS | RLS | lectura | `GET /api/catalog/master-products-org` |
| M15 | Propuestas | `useMasterProposals` | SELECT directo `master_change_proposals` | RLS | RLS | lectura | `GET /api/catalog/master-proposals` |
| M16 | ¿Gobernador? | `useIsCatalogGovernor` | RPC `is_catalog_governor` | RPC | interna | lectura | `GET /api/catalog/is-governor` |
| M17 | Imágenes locales vinculadas | CatalogGovernanceSection (promoción de imagen compartida) | SELECT directo `products` (master_product_id) + storage upload | RLS | RLS | lectura + upload | `GET /api/catalog/master/:id/linked-images` (+ M10) |

### 3.3 Lectura residual a migrar (no escritura)

- `EditProductModal`: SELECT directo `products.master_product_id` para el candado de
  identidad → el listado (`get_products_for_pos`) YA devuelve `master_product_id` en la
  fila; el modal usará la prop (lectura redundante eliminada, no se agrega ruta).
- `useCreateProduct.onSuccess`: SELECT por nombre para hallar el id del producto nuevo →
  la puerta devolverá el id creado (el INSERT con `.select('id')`).

### 3.4 Clasificado FUERA del alcance de la puerta Catálogo (documentado)

| Pieza | Razón |
|---|---|
| `useReceptionState` UPDATE `products.price` (FIX-04 de recepciones) | Dominio RECEPCIONES (efecto colateral del registro de recepción; puerta propia `src/server/recepciones/` existe y este write quedó fuera de ella) → **deuda del dominio recepciones**, registrada en la auditoría de Línea E |
| `src/server/recepciones/service.ts` DELETE products | Ya corre server-side tras la puerta de recepciones (verificado) |
| FC (`/api/product-cost-sheets/*`) | Dominio fichas de costo con rutas propias; el gateway los INVOCARÁ igual que hoy (fire-and-forget desde el cliente, sin Supabase directo) |
| `StorefrontConfigView` | Dominio storefront público (excepción documentada allowlist) |
| `get_products_for_pos` (lectura POS) | Ya migrada en PILOT-005 (`GET /api/pos/products`) |
| POS checkout / `create_sale_v2` | Intactos (PILOT-005 los excluyó) |

### 3.5 Reglas innegociables verificadas contra el código/BD viva

- **Maestro**: toda escritura de maestro ya es RPC certificada (SECURITY DEFINER +
  guards ERR_*); la puerta NO reimplementa su semántica — invoca las MISMAS RPC con el
  JWT del usuario. SKU maestro inmutable (ERR_SKU_IMMUTABLE); imagen de vinculado =
  atributo global del maestro (solo gobernador); reactivación de maestro inactivo la
  resuelve `activate_master_product` (already_active + ERR_MASTER_ARCHIVED).
- **Local**: precio/coste/stock/visibilidad son columnas de la fila LOCAL por tienda
  (RPC `get_products_for_pos` las devuelve por tienda); el gateway actualiza SOLO la fila
  local (id + store verificados server-side).
- **RLS viva verificada (E2E)**: `products_tenant_insert` (tenant+store),
  `products_tenant_update` (tenant + is_admin() OR store), variantes member-access vía
  producto padre, `price_change_history` tenant insert, storage `product-images` con
  políticas por uuid de producto accesible / prefijo `master-%`.
- **Sin service_role**: la puerta usa `getSupabaseForSession` (JWT usuario) — RLS intacta.
- **Duplicados**: unicidad SKU maestro por tenant (carrera → ERR_MASTER_SKU_EXISTS con
  id del ganador); findMasterBySku ofrece activar en vez de duplicar.
- **Huérfanos**: maestros huérfanos no se crean (create_master_product es transaccional;
  delete local NO toca maestros — política de gobernanza existente).

### 3.6 Diseño de la puerta (Fase B)

- **Dominio**: extender `src/server/productos/` ( puerta existente PILOT-005) con
  `contracts.ts` (escrituras+lecturas), `service.ts` (producto local), `maestro.ts`
  (catálogo maestro), `http.ts` (compartido, ya existe). Una puerta por dominio
  (Catálogo = productos locales + maestro, misma doctrina de las misiones previas);
  NO se crea otra puerta redundante.
- **Rutas delgadas** bajo `/api/catalog/**` (withAuth + withStoreAccess donde aplica).
- **RPC nueva (única)**: `bulk_update_product_prices` — transaccional (products +
  product_variants + price_change_history en UNA transacción; cálculo del precio en el
  SERVIDOR con la MISMA fórmula y redondeo que el cliente actual; guards: sesión,
  tienda, límites). SECURITY INVOKER (doctrina PILOT-003). Migra primero a CostproE2E.
- **Migración de consumidores**: los hooks MANTIENEN firma, queryKeys, invalidaciones,
  cache optimista, staleTime y snapshots offline; solo cambia el transporte
  (apiFetch → puerta). Los flujos de imagen pasan por la puerta (FormData);
  el fire-and-forget FC se conserva hacia las rutas FC existentes.

### 3.7 Implementación — RESULTADO (Fase B/C/D/E completas)

**Puerta** (`src/server/productos/`): `contracts.ts` (30+ contratos Zod, reutiliza
los schemas del cliente para validación doble idéntica) · `service.ts` (producto
local: L1–L11 + soporte) · `maestro.ts` (M1–M17) · `http.ts` (compartido).

**Rutas** (25 delgadas bajo `/api/catalog/**`, patrón PILOT-006):
- Producto local: `POST products` · `PATCH|DELETE products/:id` ·
  `POST products/:id/toggle-active` · `POST|DELETE products/:id/image` ·
  `POST products/:id/variants` · `PATCH|DELETE variants/:id` ·
  `POST products/bulk` · `POST products/bulk-price` · `POST products/bulk-category` ·
  `GET products/categories|count` · `GET variants?productIds=`.
- Maestro: `GET|POST master` · `GET master/by-sku` · `GET|PATCH master/:id` ·
  `POST master/:id/activate|propose|image` · `GET master/:id/linked-images` ·
  `GET|POST master/proposals[/review]` · `GET|POST store-link` ·
  `GET org-links|master-products-org|is-governor`.
- **Wrappers**: operaciones por-tienda → `withStoreAccess` (storeId en el
  contrato, convención del repo); **operaciones por-RECURSO → `withAuth`** —
  la puerta autoriza contra la tienda REAL del recurso (`loadProductRow` con
  RLS + `assertStoreAccess`): el cliente NO decide a qué tienda pertenece la
  operación (más estricto que un storeId del navegador; conAuth también
  enriquece membresías — verificado en auth-middleware.ts).

**RPC nueva** `bulk_update_product_prices` (migración `20261206120000`):
- SECURITY **INVOKER** + search_path acotado; guards ERR_VALIDATION/ERR_NOT_FOUND
  (espejo del Zod del cliente: value ∈ [−100,1000], lotes ≤ 500).
- Fórmula IDÉNTICA a la del cliente (markup/incremento fijo, redondeo 2 dec,
  precio_empresa nulo hereda price) — cálculo ahora EN EL SERVIDOR.
- products + product_variants + price_change_history en UNA transacción.
- Historial con tenant resuelto del servidor + changed_by auth.uid() (ANTES el
  INSERT viajaba sin tenant_id y RLS lo rechazaba EN SILENCIO — el historial
  de precios masivos NO se registraba).
- ACL: authenticated + service_role; REVOKE de anon y PUBLIC (default
  privileges del proyecto otorga EXECUTE a anon en funciones nuevas — se
  revoca explícitamente, misma postura que las RPC certificadas).
- Aplicada y verificada en CostproE2E (HTTP 201 + pgrst reload; POST-VERIFY:
  INVOKER, guards, historial con tenant, actor, search_path, ACL correcta).

**Consumidores migrados (cero acceso Supabase residual en el dominio)**:
- `useProducts.ts` — 9 mutaciones → puerta (firma/invalidaciones/cache
  optimista/FC fire-and-forget PRESERVADOS; auditoría de precios ahora
  server-side con valores ANTES/DESPUÉS reales; FC recalc con previos reales).
- `useMasterCatalog.ts` — 8 RPC + 5 lecturas + findMasterBySku → puerta.
- `catalog-service.ts` — uploadProductImage/deleteProductImage → puerta
  (FormData; GC compartido server-side).
- `CatalogView` — variantes/categorías por puerta + bulk-category por puerta +
  bulk visibilidad reutilizando la puerta de PILOT-002 (la operación ya existía).
- `CreateProductModal` (categorías + contador SKU), `EditProductModal`
  (master_product_id por la prop del listado — lectura redundante eliminada),
  `MasterIdentityEditModal` + `CreateMasterProductModal` + `CatalogGovernanceSection`
  (imagen por puerta con compensación server-side; estrategia de nombre
  `linked-product` PRESERVADA para el panel de gobernanza).
- `BulkPriceIncrementModal` — deshacer por la puerta (N PATCH como antes).
- `apiFetch` — soporte FormData (sin forzar Content-Type JSON).

**Hallazgos corregidos de paso (documentados)**:
1. Auditoría de precios: el flujo antiguo leía DESPUÉS del update y registraba
   old==new; ahora server-side con valores reales.
2. Historial de precios masivos se perdía (RLS rechazaba el insert sin tenant).
3. «Deshacer» del precio masivo y el toggle de visibilidad de CatalogView
   escribían directo (pasan por puertas existentes/nuevas).

**Pruebas**:
- Unit: +29 gateway (`productos-catalog-write-gateway.test.ts`: contratos,
  autorización, tenant server-side, auditoría real, RPC args exactos,
  compensación de imagen, fail-open de by-sku, BOLA) + 6 GC de imágenes
  (reescritos contra la puerta) + 6+11+5 hooks/maestro actualizados al nuevo
  transporte. Suites locales: hooks 296 ✓ · services+server 280 ✓ ·
  components 1388 ✓ (0 fallos).
- E2E `catalog-write-gateway.spec.ts` (16 tests): 401 en 8 endpoints, 400
  payloads, 403 storeId manipulado, 404 producto ajeno (rol NO admin — para
  admin global cross-store es LEGAL por RLS, semántica preservada), round-trip
  REAL create→update→bulk-price→toggle→delete con verificación de ausencia,
  lecturas del maestro. **16/16** + higiene net-zero PASS.
- Regresión E2E: `inventory-integrity` + `pos-checkout` **52/52** (los 3
  fallos iniciales eran el binario chromium_headless_shell-1255 ausente en el
  sandbox — instalado y re-verificado).
- Gates locales: AST **prune oficial 512→443** (69 puntos retirados del
  dominio) · SEC-TS ✓ (tras contrato Zod de bulk-category) · SEC-003 ✓ ·
  BOLA ✓ · Security Contract ✓ (warnings preexistentes) · SQL static ✓ ·
  SQL live contra PRODUCCIÓN **TODO PASS** (el gate del CI apunta a
  producción; los hallazgos contra E2E son artefactos del proyecto aislado,
  preexistentes) · Writers ✓ (pilot005-apply-prod guardProtected +
  pilot007-apply-e2e isolationProtected) · tsc 0 errores · ESLint 0 errores.

## 4. LÍNEA C — E2E Auth + cobertura de Solicitudes de Materiales (completada)

### 4.1 Diagnóstico del flake
- `signInRunUser` (run-env) YA tenía reintentos acotados (fix PR #1738).
- La deuda de PILOT-006 estaba en los OTROS TRES puntos de sign-in:
  `session.fixture.signIn` (sin reintento, lanza), `auth.fixture.freshAuthHeaders`
  (sin reintento; devolvía null → **skip silencioso del test** = flake enmascarado)
  y `global-setup.supabaseSignIn` (modo legacy, sin reintento).
- Errores transitorios documentados: 400 `invalid_credentials` (propagación del
  usuario recién creado), 5xx, red. Permanentes: user_not_found/banned/
  email_not_confirmed/validation_failed, 401 invalid_grant, 429.

### 4.2 Implementación
- **`e2e/fixtures/signin-retry.ts`**: clasificador PURO + `signInWithRetry`
  (máx 3 intentos · backoff 500/1500ms · log por intento con kind/latencia).
  Solo reintenta lo demostrablemente transitorio; permanente = fallo inmediato
  con diagnóstico. NUNCA se reintentán tests completos.
- Aplicado a los 3 puntos. En `freshAuthHeaders`: un transitorio AGOTADO en
  run aislado **LANZA** (fin del skip silencioso); en entornos sin el usuario
  mantiene null/skip (user_not_found).
- **`createTestStore/deleteTestStore {ephemeral:true}`**: tienda PROPIA del
  spec también en modo reuse — SIN consumir slots del alternador A/B de
  pilotos (el desplazamiento de paridad rompía specs posteriores — hallazgo
  PILOT-003). Fail-closed fuera del run aislado.
- `warehouse-material-request.spec.ts` integrado al FILTRO CI del workflow
  e2e-isolated (C7 persistencia real por gateway + C8 aislamiento RLS +
  assertIsolatedDb + net-zero).

### 4.3 Resultado
- Unit clasificador: **10/10** (transitorios/permanentes/agotado/red).
- Spec material requests en modo CI (reuse+ephemeral): **8/8** + net-zero.
- Regresión auth/inventory/isolation-proof/health/sentinel: **39/39**.
- El spec ya NO depende de workflow manual: corre en cada PR del filtro.

## 5. LÍNEA D — diviza-scraper con la autoridad temporal versionada (completada)

### 5.1 Diagnóstico
- Runtime: workflow GitHub «Exchange rates capture (BCC + Diviza)» 2×/día →
  MISMO adaptador compartido que la captura manual (`src/lib/exchange-capture.ts`).
- Zona temporal: `parseDivizaUpdatedAt` calculaba el offset con la regla
  manual «2.º domingo de marzo → 1.º domingo de noviembre» (isCubaDST/
  nthSundayOfMonth) — **EQUIVOCADA desde el 2026-11-01**: la excepción
  IANA 2026f ANULÓ el retroceso (Cuba mantiene UTC−4 hasta 2027-11-07), así
  que el metadato `sourceUpdatedAt` (fecha de PUBLICACIÓN del proveedor,
  semántica distinta de la fecha operativa de documentos) quedaba **1h
  desfasado** desde noviembre de 2026.
- La fecha de captura (`capturedAt`) usa `new Date().toISOString()` (UTC) —
  sin problema. Los consumidores (exchange-capture → BD) usan sourceUpdatedAt
  solo como metadato de frescura.

### 5.2 Corrección (sin alterar la semántica del scraper)
- `havana-rules.ts` (autoridad PILOT-005): **+`havanaOffsetMinutesAtLocalWallTime()`**
  — offset de la MISMA tabla versionada para una hora local de pared (períodos
  delimitados por rangos de pared [T_k+O_k, T_{k+1}+O_{k+1}); hora repetida →
  período posterior, documentado). Extensión ADITIVA, sin cambios de
  comportamiento existente. Fail-closed fuera de [FLOOR−24h, HORIZON+24h).
- `diviza-scraper.ts`: `parseDivizaUpdatedAt` usa la autoridad (misma tabla
  que la BD `app_time` y el contrato `/api/business-date`). La regla manual
  queda ELIMINADA (no sustituida por otro valor fijo). Fail-closed → null
  (metadato: la captura NO falla — contrato original preservado).
- La fecha operativa de documentos NO se usa para la publicación del
  proveedor (semánticas distintas, preservadas).

### 5.3 Pruebas de frontera (58/58 + 39/39 de la API de tasas)
- **1-nov-2026 SIGUE en UTC−4** (retroceso anulado — la regla manual daba
  −05:00: LA regresión clave) · 15-dic-2026 UTC−4 · 14-mar-2027 UTC−4
  (adelanto anulado) · retroceso REAL 2027-11-07 (6-nov 23:59 → −04:00;
  7-nov 01:00 → −05:00; hora repetida → período posterior) · adelanto
  2026-03-08 (7-mar −05 / 8-mar −04) · regla estándar 2028 (nov −05) ·
  fail-closed 2042/2023 → null.

## 6. LÍNEA E — Auditoría global de cierre arquitectónico (completada)

### 6.1 Métricas recalculadas (rama de la misión; se recertifican sobre main tras merge)

| Métrica | Baseline PILOT-006 (main 50514ea0a) | TRAS PILOT-007 | Δ |
|---|---:|---:|---:|
| Puntos AST detectados | 360 | **319** | **−41** |
| Archivos con acceso | 122 | **111** | **−11** |
| Entradas allowlist | 512 | **443** | **−69** |
| Dominio Catálogo (productos local + maestro) | 39 puntos autorizados | **0** | puerta completa |

Gates: UI Supabase Gate **PASSED** (deuda ≤ línea base, sin nuevos accesos);
ninguna excepción eliminada que no correspondiera a código migrado (prune
oficial de 69 entradas del dominio catálogo + store-tenant.ts eliminado por
código muerto).

### 6.2 Matriz por dominio (misión §8.2) — medida sobre el árbol de la misión

| Dominio | Archivos | Puntos AST | Lecturas dir. | Escrituras dir. | Gateway | Deuda | Riesgo |
|---|---:|---:|---:|---:|---|---|---|
| Productos/Catálogo (local + Maestro) | 3 | 9 | 10 | **0** | `/api/pos/products` + `/api/catalog/**` (PILOT-005/007) | RESUELTA | Bajo |
| Inventario (visibilidad/ajustes/vales) | 6 | 13 | 12 | **0** | `/api/inventory/stock/**` (PILOT-002/003/004) | RESUELTA | Bajo |
| Recepciones | — | — | — | — | `/api/inventory/receptions/**` | **1 write residual** (useReceptionState UPDATE products.price — efecto colateral FIX-04) | Medio |
| Solicitudes de Materiales | 0 | 0 | 0 | **0** | `/api/material-requests/**` (PILOT-006) | RESUELTA | Bajo |
| POS y ventas (checkout) | 3 | 9 | 6 | **0** | `/api/pos/checkout` (server-side) | Residual: void_transaction/update_transaction_taxes/duplicar/reversar llamados directo | Medio-Alto |
| Transferencias | 1 | 6 | 5 | **2** (create/confirm_transfer RPC directas) | PENDIENTE | Puerta pendiente | Medio |
| Finanzas / CxP-CxC | 7 | 16 | 11 | **0** | Rutas propias (cp-fin) | Lecturas allowlistadas | Bajo |
| Usuarios y permisos | 9 | 40 | 18 | **18** (useRoles insert/update/delete; useUserPreferences upsert; audit-service 18 inserts) | PENDIENTE | **Puerta pendiente (permisos + auditoría)** | Alto |
| Maestro de Partes (clientes/proveedores) | 2 | ~15 | ~10 | **6** (RPC certificadas *_master_party/connect/disconnect llamadas directo) | PENDIENTE | Mismo patrón que el maestro de productos ANTES de PILOT-007 | Medio |
| Fichas de costo (FC) | ~6 | ~15 | ~15 | **6** (cost-sheet-template-service CRUD + CostAnalyticsView delete) | Rutas `/api/product-cost-sheets/*` parciales | CRUD de plantillas directo | Medio |
| Reportes y dashboards | 2 | 15 | 14 | **0** (+ report-service 1 insert) | Servicios de dominio | Lecturas allowlistadas | Bajo |
| Configuración de tiendas | 3 | 12 | 15 | **0** (+ CreateStoreQuickModal/StoreEditForm lecturas; `/api/stores` existe) | Parcial | Lecturas | Bajo |
| Servicios Recibidos / OT / Devoluciones / Nómina / Legal / Tasas | ~10 | ~30 | ~35 | **0** | Dominios con RPC propias | Lecturas allowlistadas | Bajo |
| Auth/identidad | 3 | ~10 | ~10 | 0 (RegisterForm lectura) | Patrón oficial (supabase.auth) | Excepción legítima | Bajo |
| Sync offline / infra | 9 | 21 | 15 | **0** | offlineStorage local + delegación a RPC | Excepción legítima (snapshots locales) | Bajo |

**TOTAL residual: 39 escrituras directas desde UI** (de ~100+ al inicio de la
etapa), NINGUNA sobre documentos de venta/inventario/solicitudes de los
dominios migrados (esos corren 100% por puertas con RPC transaccionales).

### 6.3 Clasificación de la deuda restante

**Crítica: NINGUNA** — no queda ninguna escritura de documento comercial
crítico (venta, movimiento de inventario, solicitud, vale, ajuste) hecha
directa desde el navegador: esos dominios corren íntegramente por puertas con
RPC transaccionales y RLS.

**Alta (2):**
1. **Usuarios y permisos** — `useRoles` escribe roles desde el navegador
   (RLS protege, pero la operación de permisos merece puerta con validación
   de rol + auditoría server-side; 40 puntos AST del dominio).
2. **Auditoría distribuida** — `audit-service` inserta 18 tipos de eventos
   de auditoría desde el navegador (best-effort: se pierden en silencio ante
   fallos de red; PILOT-002 ya movió el suyo al servidor). Consolidar la
   auditoría server-side en cada puerta.

**Media (5):**
3. POS post-venta: void_transaction / update_transaction_taxes / duplicar /
   reversar llamados directo (RPC certificadas, pero fuera de puerta).
4. Transferencias: create/confirm_transfer directas (siguiente dominio
   logístico natural — misma receta PILOT-004/006).
5. Maestro de Partes: 6 RPC certificadas llamadas directo (réplica exacta
   del estado del maestro de productos antes de PILOT-007 — la receta de
   `/api/catalog/master/**` aplica 1:1).
6. Recepciones: UPDATE products.price de FIX-04 (efecto colateral del
   registro de recepción — mover a la puerta de recepciones).
7. FC plantillas: CRUD directo de cost-sheet-template-service.

**Baja (3):** useUserPreferences upsert · report-service insert · lecturas
allowlistadas de dashboards/reportes (excepciones legítimas de lectura).

**Excepciones legítimas (mantener):** patrón oficial supabase.auth
(LoginForm/RegisterForm/auth-recovery) · snapshots offlineStorage (sin I/O
remota) · lecturas de storefront público (CP-SEC-027) · legal/gaceta.

### 6.4 Riesgos separados

| Categoría | Estado |
|---|---|
| Seguridad | Sin service_role en UI; RLS en todas las tablas; RPC nuevas INVOKER + ACL sin anon. Deuda alta: useRoles/audit-service (arriba). |
| Transaccional | Los flujos multi-paso críticos (ajustes, vales, solicitudes, precios masivos) son RPC transaccionales. Residual: recepciones FIX-04 (2 pasos). |
| Multitienda | Todas las puertas revalidan membresía/tienda REAL del recurso; BOLA probado por E2E (403/404). |
| Arquitectura | 39 writes residuales (arriba), 319 puntos de lectura (mostly dashboards/informes). |
| Pruebas | E2E smoke set + specs de dominio; warehouse-material-request ahora en CI. Deuda: specs de recepciones/transferencias fuera del filtro. |
| Mantenimiento | allowlist 443 entradas auditada (prune oficial); tsconfig de misión; scripts de aplicación gobernados. |
| Refactor no crítico | Lecturas de dashboards; limpieza de hooks heredados (useInventory et al.). |

### 6.5 Dictamen de cierre

**La etapa de Arquitectura (PILOT-001 → PILOT-007) PUEDE DECLARARSE CERRADA
en su objetivo declarado — la frontera de escritura crítica** — con las
condiciones siguientes:

1. ✅ Lecturas+escrituras del Catálogo (local + maestro) por puerta completa.
2. ✅ Inventario (visibilidad, ajustes, vales), Solicitudes de Materiales,
   recepciones (documental) y POS checkout por puerta.
3. ✅ Catálogo Maestro preservado (identidad compartida, precio/coste/stock
   por tienda, SKU inmutable, reactivación, sin huérfanos) — E2E 16/16.
4. ✅ Autoridad temporal DESPLEGADA Y VERIFICADA en producción (2 capas).
5. ✅ PILOT-001…006 íntegros (regresión E2E 52/52 + 39/39 + 8/8).
6. ✅ E2E Auth con reintentos acotados + spec de Solicitudes en CI.
7. ✅ diviza-scraper con la autoridad versionada (fronteras 2026f probadas).
8. ⚠️ Deuda alta documentada (permisos + auditoría) SIN riesgo crítico
   activo: **plan recomendado** = PILOT-008 (Permisos+Auditoría server-side)
   y PILOT-009 (Transferencias + POS post-venta + Maestro de Partes con la
   receta PILOT-004/006/007).

**La meta de «una puerta de datos por dominio y control consistente de
operaciones» está CUMPLIDA para los dominios operativos críticos**; los
dominios restantes tienen deuda clasificada, sin escrituras críticas
desprotegidas (RLS + RPC certificadas en todos los casos).

---

## 7. CERTIFICACIÓN POST-MERGE Y CIERRE (sesión 3 — continuación 06/12/2026)

> Continúa desde la interrupción exacta de la sesión 2: «la migración del
> Catálogo se reportó aplicada en CostproBD; las sondas fallaron por falta de
> casts explícitos de arrays». Los datos históricos de §1–§6 se PRESERVAN
> (medidos sobre la rama/estado de entonces); esta sección certifica sobre el
> `main` real fusionado. Bitácora completa: `WORKLOG.md` (mismo directorio).

### 7.1 Estado real de continuidad (verificado, no asumido)

| Elemento | Estado verificado |
|---|---|
| `main` al reanudar | `0e61019d51c5e24588b3a0ccbc129beea0bc76fd` = merge del PR #1798 (Catalog Write Gateway) — coincide con el encargo |
| PR #1798 | **FUSIONADO**; checks del head `914ea0d8c` SUCCESS (CI · E2E Aislado · SQL Security · Security CI · Test Coverage · Vercel Preview READY); checks post-merge de main SUCCESS; 0 threads inline; bot Codex sin revisión por límites de uso (hecho, no finding) |
| Rama C `test/e2e-reliability-20261206` | head `25e7c2b24`, basada en `914ea0d8c` (pre-merge de #1798), sin integrar |
| Rama D `fix/diviza-autoridad-temporal-20261206` | head `6c4dd32be` = commit D + commit C DUPLICADO (`a4f75eed5`, árbol IDÉNTICO a `25e7c2b24`, SHA distinto), sin integrar |
| Árbol de trabajo | Limpio (sin commits pendientes, sin stashes con trabajo) |
| PRs abiertos al reanudar | 0 |

### 7.2 Línea A (Catálogo) — migración `20261206120000` en CostproBD: **CASO A — APLICADA Y VERIFICADA**

Aplicada en la sesión 2 (2026-12-06) mediante mecanismo gobernado (patrón
`pilot005-apply-prod`: Management API `/database/query` + `NOTIFY pgrst,
'reload schema'`). Las sondas de entonces fallaron por resolución de tipos de
arrays (`ARRAY[]` sin cast) — defecto de la CONSULTA, no del objeto.
Re-verificación read-only con casts explícitos (`ARRAY[]::uuid[]`,
`::uuid[]`) — **24/24 PASS**:

| Comprobación | Resultado |
|---|---|
| Función presente / sobrecargas | 1 función (OID 173389), SIN sobrecargas, duplicados ni versiones parciales |
| Firma exacta | `bulk_update_product_prices(uuid, uuid[], uuid[], text, text, numeric, jsonb)` — `p_store_id uuid, p_product_ids uuid[], p_variant_ids uuid[], p_field text, p_method text, p_value numeric, p_change_params jsonb` → `jsonb` |
| SECURITY INVOKER | `pg_proc.prosecdef = false` (catálogo autoritativo; `pg_get_functiondef` no emite la cláusula por ser el default) |
| `search_path` | `search_path=public, pg_temp` (acotado, igual que el SQL aprobado) |
| Definición desplegada vs `supabase/migrations/20261206120000…` (sha256 `d36d94fbd017cfc2…`) | Semánticamente idéntica: 20/20 fragmentos clave (guards ERR_*, WITH matched/FOR UPDATE, GET DIAGNOSTICS, INSERT price_change_history con tenant del servidor + `auth.uid()`, fórmula round markup/fixed_increment idéntica al cliente) |
| ACL | `authenticated` EXECUTE ✓ · `service_role` EXECUTE ✓ · `anon` SIN EXECUTE ✓ · `PUBLIC` SIN EXECUTE ✓ · `proacl` explícito no-NULL (`{postgres=X,authenticated=X,service_role=X}`) |
| RLS intacta | `products`, `product_variants`, `price_change_history` con RLS activo y políticas |
| PostgREST (vía exacta del gateway) | anon → **401 `permission denied`** (la función ES visible para el schema cache — si estuviera desactualizado daría 404 PGRST202) |
| Schema cache operativo | `get_business_date_info` vía PostgREST anon → 200 (`rulesVersion 2026f`) |
| **Guards no mutantes (7/7)** | storeId NULL · campo inválido · método inválido · valor 99999 (>1000) · lotes vacíos · 501 elementos · tienda inexistente → TODOS rechazados con los `ERR_VALIDATION`/`ERR_NOT_FOUND` esperados (ERRCODE 23514/P0002) ANTES de cualquier UPDATE/INSERT |
| Datos comerciales | Snapshot sin alteración: `products` 452 filas (max updated_at 2026-12-05, ANTERIOR a la misión) · `product_variants` 0 · `price_change_history` 0 (la RPC nunca se ejecutó contra datos reales — las pruebas funcionales completas viven en CostproE2E, 16/16) |

**Decisión (§2.6 del encargo): CASO A.** Migración declarada aplicada y
verificada; NO se re-aplicó el SQL ni se re-ejecutó aplicación productiva
alguna. Evidencia: `.pilot007-linea-b-evidence/bulk-prices-prod-verify.json`
(local, no versionada) + definición desplegada
`bulk_update_product_prices-PROD.sql`.

**Mecanismo gobernado versionado**: la aplicación usó un script transitorio
(no sobrevivió al reciclaje del sandbox). Para reproducibilidad y gobernanza
se integra `scripts/pilot007-apply-prod.mjs` (guard CP-INFRA-019 con
projectRef real en cada llamada · doble confirmación `--target prod
--confirm-prod` + `ALLOW_PROD=read-only` + `ALLOW_PROD_WRITE=I_UNDERSTAND` ·
identificación inequívoca `wthkddeleylijmonclxg` · pre-verificación · rechazo
controlado si ya aplicada (verificado en vivo: «RECHAZO CONTROLADO… no se
re-aplica») · post-verificación completa de 24 checks · sondas no mutantes
con casts explícitos · sin secretos versionados · registrado en
`scripts/lib/writers.manifest.json` → `guardProtected`).

### 7.3 Línea B — certificación post-merge del código fusionado (PR #1798)

Revisión técnica interna del árbol de `main` `0e61019d5` (cubre la revisión
que el bot Codex no pudo completar por límites de uso — 0 threads inline, sin
findings que atender):

| Invariante | Verificado en |
|---|---|
| `useProducts` sin escrituras directas residuales | 0 `.from()` · 0 `.insert/.update/.delete/.upsert/.rpc` — 9 mutaciones por `/api/catalog/**` |
| `useMasterCatalog` sin acceso Supabase residual | 0 referencias supabase/from/rpc |
| `catalog-service` por la puerta | `/api/catalog/products/:id/image` (upload/delete) |
| 25 rutas `/api/catalog/**` | 25 `route.ts` presentes |
| Catálogo Maestro con RPC canónicas | invocadas SOLO desde `src/server/productos/maestro.ts` (create/activate/update_master_product, propose_master_change, review_master_proposal, connect/disconnect_store_catalog) |
| Imagen y GC server-side | `uploadProductImage`/`deleteProductImage` con `storage.remove` compensado y log `CATALOG_IMAGE_GC_FAILED` |
| `CatalogView` sin escrituras directas | los `.delete(` son `Set.delete()` de JS (selección UI); 0 Supabase |
| Bulk categoría y visibilidad por gateway | `/api/catalog/products/bulk-category`, `/api/catalog/products/bulk` |
| Bulk price transaccional | RPC `bulk_update_product_prices` vía `POST /api/catalog/products/bulk-price` (`service.ts:391`) |
| Deshacer por gateway | toast 30 s → `PATCH /api/catalog/products/:id` con snapshot previo de precios |
| Precio/coste/stock por tienda | `updateProduct` local (price/cost_price/min_stock + auditoría old/new con store_id); `createMasterProduct` con `p_local` por tienda |
| SKU maestro inmutable | `masterChangesSchema` SIN `sku` («excluido por tipo — inmutable») |
| Sin duplicados ni huérfanos | `findMasterBySku` (anti-duplicado M2) + RPC transaccional maestro↔local; `deleteProduct` por `managed_delete_product` certificada; compensación de imágenes subidas |

### 7.4 Línea C — PR #1799 (integrado)

- Rebase sobre `main` `0e61019d5` → head `44d2db312` (diff EXACTO del
  alcance: 8 archivos, +397/−49; sin duplicar #1798; tsconfig de misión =
  superconjunto ordenado de 58 includes con todos los archivos presentes).
- Validación local: unit clasificador **10/10** · material requests **8/8 en
  MODO CI** (reuse + tienda efímera; C7 persistencia real PostgreSQL aislado;
  C8 aislamiento RLS) · **filtro CI COMPLETO del workflow 141/141** (0 fail ·
  0 flaky · 0 skipped · 738 s — incluye regresión auth/inventory/isolation y
  el spec YA en el filtro automático) · net-zero PASS · typecheck misión 0
  errores · ESLint 0 errores · 8 gates PASS.
- Checks del HEAD exacto `44d2db312`: **8/8 SUCCESS** (Vercel Preview
  Comments · TypeScript Security · UI Supabase Gate · Allowlist Review ·
  Security Audit · **E2E Aislado** · TypeCheck+Lint+Unit+Build · Unit &
  Integration).
- **Fusionado**: merge SHA `2911cabdf` (PR #1799).

### 7.5 Línea D — PR #1800 (integrado)

- Grafo reconstruido: el head `6c4dd32be` contenía el commit C duplicado
  (`a4f75eed5`, árbol idéntico a `25e7c2b24`); se aisló el commit D con
  `git rebase --onto` sobre el main post-C → head final `568cb2563`, diff
  EXACTO del alcance D (4 archivos, +171/−25: `diviza-scraper.ts`,
  `havana-rules.ts` + sus tests). Cero parches duplicados de C.
- Validación sobre la rama final rebasada: diviza-scraper **29/29** +
  havana-rules **29/29** (= **58/58**) · API de tasas **33/33**
  (`exchange-rates-refresh` 7 + `exchange-rates-get` 26) · fronteras probadas
  01/11/2026 (SIGUE UTC−4 — regresión clave) · 14/03/2027 · retroceso real
  07/11/2027 (hora repetida → período posterior) · adelanto 08/03/2026 ·
  regla estándar 2028 · fail-closed 2042 → null · typecheck misión 0 errores
  · 4 gates PASS · 0 secretos en el diff.
- Checks del HEAD exacto `568cb2563`: **8/8 SUCCESS**.
- **Fusionado**: merge SHA `fc042175f5c36820f93b348a2f19e10a552bcaf6`
  (PR #1800).

### 7.6 Línea E — métricas POST-MERGE recalculadas sobre `main` final

| Métrica | Baseline PILOT-006 | Rama (§6.1) | **main final (`fc042175f`) post C+D** |
|---|---:|---:|---:|
| Puntos AST detectados | 360 | 319 | **319** |
| Archivos con acceso | 122 | 111 | **111** |
| Entradas allowlist (sum count) | 512 | 443 | **443** |
| Escrituras residuales directas | — | 39 | **39** (misma clasificación: 0 críticas · 2 altas · 5 medias · 3 bajas) |

Las 39 escrituras residuales y su clasificación (§6.3) se RE-CONFIRMAN sobre
la base fusionada (auditoría re-ejecutada sobre `fc042175f`: 111 archivos /
319 AST / 243 lecturas / 39 escrituras): Usuarios y permisos 18 (useRoles 3 +
audit-service 16 + useUserPreferences 1 — nota: el conteo por dominio del
script agrupa useRoles en «Otros», la clasificación por severidad del §6.3
prevalece) · POS post-venta + Maestro de Partes (6 RPC) + FC plantillas (6) +
report-service (1) + CostAnalyticsView (1) · Transferencias 2 · Recepciones
FIX-04 (1). Excepciones legítimas SIN tocar.

### 7.7 Verificación final de GitHub y producción (checklist §9 del encargo)

1. PRs de PILOT-007 abiertos al cierre: **0** (#1798, #1799 y #1800
   fusionados; el PR documental queda como único trámite de cierre).
2. Checks del HEAD exacto de cada PR: #1798 `914ea0d8c` 6/6 SUCCESS ·
   #1799 `44d2db312` 8/8 SUCCESS · #1800 `568cb2563` 8/8 SUCCESS.
3. Checks post-merge de `main` (HEAD funcional final
   `fc042175f5c36820f93b348a2f19e10a552bcaf6`, post C+D; el PR documental
   posterior no altera código): **3/3 SUCCESS** (Security Audit · Unit &
   Integration · TypeCheck+Lint+Unit+Build; el workflow E2E aislado es manual
   sobre main y quedó verificado en el HEAD de cada PR).
4. Vercel Production: **READY para `fc042175f5c3`** (costpro-clvqv0pqr;
   también READY para `2911cabdf6f1` y `0e61019d51c`).
5. CostproE2E net-zero: PASS (guardrail `net delta = 0` en cada corrida;
   data-hygiene-guard `stores=0 users=0`).
6. Datos comerciales de CostproBD: SIN alteración (snapshot §7.2; las sondas
   de guards abortan antes de cualquier UPDATE/INSERT; cero ejecuciones de la
   RPC sobre datos reales).
7. Migraciones aplicadas en CostproBD: `20261205000000` (autoridad temporal —
   §2.3) y `20261206120000` (RPC bulk prices — §7.2) — AMBAS verificadas por
   objetos y contratos, no solo por ledger.
8. Funciones desplegadas = repositorio: `bulk_update_product_prices` 20/20
   fragmentos clave idénticos (§7.2); `validate_operation_date` sin `AT TIME
   ZONE` y con `app_time.current_business_date` (§2.3);
   `get_business_date_info` viva por PostgREST (200, `rulesVersion 2026f`).
9. Worklog raíz + expedientes integrados en `main` por el PR documental
   (este documento + `WORKLOG.md` + `worklog/06122026-arquitectura-006.md`).
10. AST/allowlist recalculados sobre el SHA final: §7.6.

### 7.8 Dictamen final de PILOT-007

**PILOT-007 CERRADO Y CERTIFICADO** con las siguientes precisiones (el cierre
del incremento NO es la eliminación de toda la deuda arquitectónica):

- **PILOT-007 cerrado:** SÍ — las cinco líneas (A temporal, B catálogo,
  C E2E, D diviza, E auditoría) fusionadas y certificadas; producción
  comprobada por objetos y contratos, no solo por Vercel READY.
- **Frontera de escritura crítica cubierta:** SÍ — cero escrituras críticas
  directas (venta, movimiento de inventario, solicitud, vale, ajuste,
  precios de catálogo) desde el navegador; los dominios operativos críticos
  corren 100% por puertas con RPC transaccionales, RLS y auditoría.
- **Toda la arquitectura sin escrituras directas pendientes:** NO — quedan
  39 escrituras residuales clasificadas (2 altas, 5 medias, 3 bajas) con plan
  PILOT-008/009/010 (§7.9).

### 7.9 Mapa de continuación (fuera del alcance de PILOT-007)

| Misión | Alcance recomendado | Deuda que ataca |
|---|---|---|
| **PILOT-008** | Permisos + Auditoría server-side: puerta `/api/roles` (validación de rol + auditoría server-side; los 40 puntos AST del dominio usuarios) y consolidación de los 16 inserts de `audit-service` al servidor (hoy best-effort desde el navegador — se pierden en silencio ante fallos de red) | Alta 1+2 |
| **PILOT-009** | Transferencias (create/confirm_transfer → puerta; misma receta PILOT-004/006) + POS post-venta (void_transaction, update_transaction_taxes, duplicar, reversar) + Maestro de Partes (6 RPC certificadas → puerta; la receta de `/api/catalog/master/**` aplica 1:1) | Media 3+4+5 |
| **PILOT-010** | Recepciones FIX-04 (UPDATE products.price de useReceptionState → puerta de recepciones) + CRUD de plantillas FC (cost-sheet-template-service) + deuda baja restante (useUserPreferences, report-service) según el diagnóstico actualizado | Media 6+7 + Baja |

Prioridad: PILOT-008 primero (deuda ALTA: permisos y auditoría son
transversales a todos los dominios ya migrados). Nada de esto se implementa
dentro de PILOT-007.
