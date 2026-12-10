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
