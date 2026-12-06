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

## 4. LÍNEA C — E2E Auth + cobertura Material Requests

(en curso)

## 5. LÍNEA D — diviza-scraper

(en curso)

## 6. LÍNEA E — Auditoría global de cierre

(en curso)
