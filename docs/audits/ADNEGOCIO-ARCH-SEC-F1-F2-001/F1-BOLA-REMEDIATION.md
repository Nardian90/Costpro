# F1 — Cierre BOLA cross-store en estructura-costo y received-services/analysis

**Misión:** ADNEGOCIO-ARCH-SEC-F1+F2-001 · Remediación del hallazgo H-01 (P1) de ADNEGOCIO-ARCH-GLOBAL-001.
**Fecha:** 2026-12-10. **Rama:** `fix/arch-sec-f1-f2-20261210`.

---

## 1. Problema auditado (H-01)

Dos rutas GET aceptaban `store_id` del cliente y consultaban con cliente `service_role` **sin verificar la pertenencia activa del usuario a la tienda** — cualquier usuario autenticado podía leer la estructura de costos, comisiones y variación cambiaria de **cualquier tienda** (BOLA cross-store, confidencialidad financiera cross-tenant):

| Ruta | Defectos verificados (código de primera mano) |
|---|---|
| `src/app/api/inventory/estructura-costo/route.ts` | `withAuth` + `getSupabaseAdminSafe()` + `storeId` de `searchParams` (l.27) sin check de membresía; 5 consultas directas acotadas solo por el storeId suministrado; `store_id` sin validación de formato |
| `src/app/api/received-services/analysis/route.ts` | `withAuth` + `createClient` service-role **inline** + `storeId = searchParams.get('store_id') \|\| session.user.id` (l.19 — fallback insólito: un id de USUARIO usado como tienda); invocaba `get_product_cost_analysis` con privilegios de servidor sin verificación previa; exponía `error.message` del cliente administrativo al cliente HTTP |

## 2. Solución aplicada (mismo patrón certificado F3-P0-02)

Ambas rutas usan ahora el patrón canónico del dominio (idéntico al de `/api/received-services` y `/api/received-services/list`):

1. **Validación de presencia y formato**: `store_id` (y `product_id` en analysis) obligatorios y con formato UUID (`uuidRegex` de `src/validation/schemas.ts`) → **400** si falta o es inválido. *No basta con validar el formato — es condición necesaria, no suficiente.*
2. **Autorización de membresía activa**: `canViewStore(session.user, storeId)` (`src/lib/roles.ts:265`, FIX F3-P0-02) → **403** «No tienes acceso a esta tienda» si el usuario no es `admin`/`superadmin` (bypass autorizado por diseño) ni tiene membership **activa** en la tienda. La sesión llega enriquecida por `withAuth` (role + memberships activas consultadas server-side).
3. **Sin oracle de existencia (analysis)**: tras autorizar la tienda, se verifica que el **producto pertenece realmente a esa tienda** (`products.id = product_id AND products.store_id = storeId`); si no existe o es de otra tienda, la respuesta es `200 {data: []}` — idéntica a «producto sin análisis»: no revela la existencia de productos ajenos ni llama a la RPC.
4. **Fallback eliminado**: `|| session.user.id` fue retirado; sin `store_id` explícito la respuesta es 400.
5. **Factory canónica**: el `createClient` inline fue reemplazado por `getSupabaseAdminSafe()` (misma factory del resto del dominio).
6. **Sin fuga de mensajes internos**: los errores del cliente administrativo se registran en el logger del servidor y al cliente HTTP se devuelve un mensaje genérico (500 «Error interno…»).
7. **Joins acotados**: las 5 consultas de estructura-costo permanecen filtradas por el storeId YA autorizado (products por store; receipt_items por `receipts.store_id` inner; service_dist por product_id del conjunto autorizado; commission_links por receipt_ids de esa tienda; exchange_rates global de solo lectura).
8. **Permisos de lectura legítimos preservados**: `canViewStore` permite CONSULTAR a cualquier rol activo de tienda (clerk incluido — lectura, no gestión); no se exige `canManageStore`.
9. `withTracing` (estructura-costo) y `withAuth` preservados; cálculos, fórmulas y resultados legítimos del análisis **sin cambios**.

### Ajuste de consumidor frontend

`ProductCostAnalysisModal.tsx` ahora envía **siempre** `store_id` (guard `!productId || !storeId` — mismo patrón que su propio `fetchCosteoDinamico`); antes lo omitía condicionalmente, apoyándose en el fallback eliminado.

## 3. RPC `get_product_cost_analysis` — verificación en producción (read-only)

| Aspecto | Estado vivo (2026-12-10) |
|---|---|
| Firma | `get_product_cost_analysis(p_product_id uuid, p_store_id uuid)` — 1 función, sin sobrecargas |
| SECURITY DEFINER | Sí |
| `search_path` | `pg_catalog, public, pg_temp` (configurado — migración 20260902205210) |
| ACL | `{postgres=X, service_role=X}` — **EXEC exclusiva de service_role** |
| Grants EXECUTE anon / authenticated / PUBLIC | **false / false / false** · service_role **true** |
| Consumidores | Solo `src/app/api/received-services/analysis/route.ts` (vía factory admin) |

**Conclusión §4.3:** la RPC ya es exclusiva de servidor — **no se creó migración ni se modificó su cuerpo**. La autorización completa vive ahora en la ruta que la invoca.

## 4. Pruebas (matriz del encargo §4.4)

- **Unitarias** (`src/__tests__/api/arch-sec-f1-bola-cross-store.test.ts` — 21 tests, 21 PASS): casos 1-9 de la matriz por ruta — miembro activo A→A 200; A→B 403 **sin tocar datos**; sin sesión 401; sin store_id 400; store_id inválido 400; producto de B usando tienda A → data vacía **sin exposición ni invocación de la RPC**; admin/superadmin comportamiento correcto; roles de solo lectura conservan consulta; errores internos sin mensajes sensibles; membership revocada 403.
- **BOLA contract gate** (`scripts/bola-contract-test.cjs`): extendido con las 2 rutas (guard `canViewStore(session.user, storeId)` + `uuidRegex.test(...)`; minGuards 2/3) — **7/7 PASS** (antes 5/5).
- **E2E** (`e2e/arch-sec-f1-bola-cross-store.spec.ts` — 15 tests, **15/15 PASS** en dos corridas independientes contra la BD aislada): 401/400/403/200 de la matriz + producto B con tienda A → data vacía + admin bypass, usando el pilot env real (E2E_TEST_STORE_ID / E2E_PILOT_STORE_B) provisionado por el global-setup.
- **Regresión del dominio**: `received-services-*` (13+9+… tests) y suite completa `src/__tests__/api/` — **876/876 PASS**.
- **CI**: la spec quedó integrada al filtro del workflow E2E aislado (`.github/workflows/e2e-isolated.yml`).

**Criterio principal verificado:** una sesión autenticada perteneciente a la tienda A **no puede** obtener información de la tienda B modificando el parámetro `store_id` (403 reproducible E2E con tiendas reales del pilot env).

## 5. Superficie del cambio

| Archivo | Cambio |
|---|---|
| `src/app/api/inventory/estructura-costo/route.ts` | +autorización membresía, +UUID, +logger de errores sin fuga |
| `src/app/api/received-services/analysis/route.ts` | +autorización, +UUID ×2, −fallback user.id, +check producto-tienda, factory canónica, −fuga de mensajes |
| `src/components/views/terminal/views/inventory/ProductCostAnalysisModal.tsx` | store_id siempre presente |
| `src/__tests__/api/arch-sec-f1-bola-cross-store.test.ts` | nuevo — 21 tests |
| `e2e/arch-sec-f1-bola-cross-store.spec.ts` | nuevo — 15 tests |
| `scripts/bola-contract-test.cjs` | gate extendido a las 2 rutas |
| `.github/workflows/e2e-isolated.yml` | filtro CI + spec |

**Migraciones: ninguna** (la RPC ya era exclusiva de service_role — §4.3 del encargo).

---

# CONTINUACIÓN (2026-12-11) — Filtro explícito `received_services.store_id` + revisión de escritura cross-store

**Encargo:** SEC-F1+F2-001 continuación — «falta garantizar el aislamiento mediante un filtro explícito `received_services.store_id` y su prueba de regresión cruzada» + pruebas obligatorias de modificación/eliminación cross-store (§2) + revisión de rutas alternativas (§2.5).

## 6. Revisión completa del dominio (lectura Y escritura, incluidas rutas alternativas)

Inventario auditado de TODA la superficie que consulta o muta `received_services` y sus satélites (`service_reception_links`, `service_cost_distributions`, `service_production_order_links`, `service_audit_log`):

| Ruta / vía | Autorización server-side | Filtro explícito de tienda | Estado |
|---|---|---|---|
| `GET /api/received-services` | `canViewStore` | `.eq('store_id', storeId)` | OK (preexistente, FIX F3-P0-02) |
| `POST /api/received-services` | `canManageStore` | `p_store_id` al RPC transaccional | OK (preexistente) |
| `PATCH /api/received-services` | tienda REAL resuelta en servidor + `canManageStore` | RPC/updates acotados al `service_id` validado | OK (preexistente) |
| `DELETE /api/received-services` | tienda REAL resuelta + `canManageStore` | RPC `delete_received_service_draft` | OK (preexistente) |
| `GET /api/received-services/list` | `canViewStore` + UUID | `.eq('store_id', storeId)` ×3 consultas | OK (preexistente) |
| `GET /api/received-services/analysis` | `canViewStore` + UUID ×2 + producto↔tienda | producto de la tienda; RPC §3 | OK (sesión 1) |
| `GET /api/received-services/vs-sales` | `canViewStore` + UUID | `.eq('store_id', storeId)` servicios y ventas | OK (preexistente) |
| `GET/POST /api/received-services/links` | tienda de la recepción resuelta + `canViewStore` + coincidencia servicio↔recepción | guard explícito de vínculo cruzado (403) | OK (preexistente) |
| `POST /api/received-services/distribute` | tienda REAL del servicio + `canManageStore` | RPC dentro del servicio validado | OK (preexistente, REM-SEC-1) |
| `GET /api/inventory/estructura-costo` | `canViewStore` + UUID | products/receipt_items por tienda; **+ filtro explícito `received_services.store_id`** | **CORREGIDO en esta continuación** |
| `GET /api/inventory/costeo-dinamico` | `withStoreAccess` | products por tienda; **+ filtro explícito `received_services.store_id` + embed `!inner`** | **CORREGIDO en esta continuación** |
| `POST /api/inventory/costeo-dinamico/simulate` | `withStoreAccess` | **+ filtro explícito `received_services.store_id` + `!inner`** | **CORREGIDO en esta continuación** |
| Rutas consumidoras alternativas (accounts-payable ×3, cash-report ×2, fin/documents, work-dates, service-types) | membresía/RLS de sesión + filtros `.eq('store_id')` en cada consulta | verificado una a una | OK (sin cambios) |

**El gap corregido:** las tres rutas de costeo consultan `service_cost_distributions` con join embebido a `received_services` usando el **cliente administrativo** (sin RLS). El acotado por `product_id` NO acota el lado del servicio: si una fila de distribución referenciara un servicio de otra tienda (p. ej. por contaminación de datos), sus importes fluirían al cálculo de la tienda consultada. El aislamiento no puede depender de la consistencia de los datos — ahora el join exige `received_services.store_id = storeId` (y `!inner` en costeo, para que la fila contaminada quede EXCLUIDA del cálculo, no solo sin detalle).

## 7. Pruebas de regresión cross-store añadidas

- **Unitarias** (`src/__tests__/api/arch-sec-f1-store-filter-and-writes.test.ts` — nuevo, **18/18 PASS**):
  - **Contrato de filtro** (§2.3): las 3 rutas de costeo aplican `.eq('received_services.store_id', …)` en la consulta autorizada (instrumentación de cliente graba los filtros de cada `.from()`).
  - **Escritura cross-store sin mutación** (§2 pruebas obligatorias): PATCH (cambio de estado, `action=void`, `update-draft`), DELETE y `distribute` sobre un servicio de la tienda B con gestor de la tienda A → **403 y CERO updates/inserts/deletes/RPCs** (el 403 no basta — se comprueba la ausencia de mutación); clerk sin `canManageStore` tampoco muta en SU tienda; `links` con recepción ajena → 404 (RLS sesión) y con servicio ajeno visible → 403 del guard explícito, en ambos casos **cero inserts**; operativa legítima misma-tienda conservada (RPC/insert ejecutados).
  - **Control negativo:** en el árbol sin los cambios de código, exactamente los 3 tests de contrato del filtro FALLAN (verificado con stash) — la regresión detecta la ausencia del filtro.
- **Suite completa `src/__tests__/api/`: 78 archivos, 871/871 PASS** (sin el cambio: 3 fallos = los mismos tests de contrato).
- **BOLA contract gate** (`scripts/bola-contract-test.cjs`): extendido de 7 a **12/12 PASS** — añade las 2 rutas de costeo (patrón `withStoreAccess` + `received_services.store_id`), el filtro explícito en estructura-costo (minGuards 3) y las 4 vías del dominio (raíz: `canViewStore`+`canManageStore`×3; distribute; links).
- **E2E** (`e2e/arch-sec-f1-bola-cross-store.spec.ts`, 15 → **26 tests**): costeo-dinamico GET/simulate cross-store → 403; suite serial de escritura cross-store — admin crea borrador en el piloto B, usuario del piloto A intenta MODIFICAR/ANULAR/EDITAR/DISTRIBUIR/ELIMINAR → 403 en las 5 vías, verificación de INTEGRIDAD (el documento sigue `draft` con su importe intacto — cero mutaciones) y limpieza net-zero.

## 8. Hallazgos derivados a nivel de BASE DE DATOS (rutas alternativas PostgREST) — preparados, NO aplicados

La revisión §2.4/§2.5 incluyó el acceso directo por PostgREST (el anon key es público; un autenticado puede saltarse la API). Estado vivo verificado en producción (read-only, `evidence/f1-estado-vivo-dominio-prod.json`):

- **D1 (P2, defensa en profundidad):** `service_reception_links.srl_insert_authenticated` — `WITH CHECK` valida SOLO la tienda del servicio; la recepción queda sin validar → un autenticado con membresía en A puede insertar vínculos que referencian recepciones de B.
- **D2 (P2, se combina con D3):** `service_cost_distributions.scd_insert_authenticated` — mismo patrón unilateral → distribución de un servicio de A sobre `receipt_items` de B (contaminación de costos).
- **D3 (P2, defensa en profundidad del RPC):** `get_product_cost_analysis` (SD) filtra por `receipts.store_id` pero el join a `received_services` no acota tienda NI excluye el importe de una distribución contaminada → importes de servicios de otra tienda aparecen en el análisis de la tienda víctima.
- **D4 (P3, exposición real pero de solo-ids):** `service_production_order_links.spol_read` = `SELECT TO authenticated USING(true)` — legible cross-store (mismo patrón que H-02; clasificada de facto como «catálogo global» en ARCH-GLOBAL-001 §2, es dato relacional de tenant).
- **Consistencia actual: 0 filas cross-store** en las 3 combinaciones verificadas (servicio↔recepción, vínculo↔recepción, distribución↔producto) — el riesgo es de superficie, no de contaminación existente. Explotabilidad de D1/D2 limitada (requiere UUIDs válidos de la tienda víctima, no enumerables bajo RLS).

**Migración PREPARADA** (`evidence/f1-db-hardening-prepared.sql`, idempotente + rollback documentado): `WITH CHECK` bilaterales en srl/scd, `spol_read` acotado por tienda del servicio y RPC con exclusión efectiva de distribuciones cross-store (el importe proviene de `scd` — la condición se aplica al PROPIO join de scd, no solo al de rs).

**Validación reversible completa** (`evidence/f1-db-hardening-rollback-validation.{mjs,json}`, CostproE2E, todo en `BEGIN…ROLLBACK`, net-zero 0 residuos, hash RPC persistente sin cambio): los 4 gaps se reproducen bajo las políticas actuales (insert cross-store OK, spol cross visible, análisis de la víctima con importe 70 de otra tienda) y quedan CERRADOS con el DDL dentro de la misma transacción (42501 ×2, 1 visible, importe 0), con la operativa legítima preservada antes y después (srl misma-tienda OK, RPC legítimo 50→50).

**Decisión de alcance:** conforme a los límites del encargo (§3/§5 — sin operaciones productivas adicionales fuera del alcance validado; F2 ya aplicada en la fila 102 del ledger), la migración queda PREPARADA y VALIDADA, sin aplicación productiva. Se recomienda su aplicación como misión de seguimiento inmediata por el mecanismo gobernado CP-INFRA-019 (§11g), junto con la reconciliación de las 5 migraciones §11g pendientes (H-13).

## 9. Superficie del cambio (continuación)

| Archivo | Cambio |
|---|---|
| `src/app/api/inventory/estructura-costo/route.ts` | + `.eq('received_services.store_id', storeId)` en consulta 3 (embed ya era `!inner`) |
| `src/app/api/inventory/costeo-dinamico/route.ts` | consulta 5: embed `!inner` + `.eq('received_services.store_id', storeId)` |
| `src/app/api/inventory/costeo-dinamico/simulate/route.ts` | embed `!inner` + `.eq('received_services.store_id', store_id)` |
| `src/__tests__/api/arch-sec-f1-store-filter-and-writes.test.ts` | nuevo — 18 tests (contrato de filtro + escritura cross-store sin mutación) |
| `e2e/arch-sec-f1-bola-cross-store.spec.ts` | +11 tests (costeo cross-store + suite serial de escritura con verificación de integridad) |
| `scripts/bola-contract-test.cjs` | gate 7 → 12 rutas/vías |
| `evidence/f1-estado-vivo-dominio-prod.{mjs,json}` | sondeo read-only producción (políticas/grants/consistencia/RPC) |
| `evidence/f1-exploracion-e2e.{mjs,json}` | exploración read-only del piloto E2E |
| `evidence/f1-db-hardening-prepared.sql` | migración preparada (NO aplicada) + rollback documentado |
| `evidence/f1-db-hardening-rollback-validation.{mjs,json}` | validación reversible (BASE/FIX/LEGIT/NET-ZERO) |
| `evidence/f2-reverify-prod.{mjs,json}` | re-verificación F2 post-sesión (0 políticas, 1641 filas, ledger 102) |

**Migraciones aplicadas en esta continuación: NINGUNA** (producción intacta; ver §8).
