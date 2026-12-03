# WORKLOG — ADNEGOCIO-ARCH-INVENTORY-PILOT-002

**Sesión:** 2026-12-04 (UTC) · **Base inicial:** `main` @ `e6637c1f9` (merge PR #1781,
verificado contra GitHub API) · **Agente:** sesión autónoma autorizada por el propietario.

---

## FASE A — Recuperación y diagnóstico real (completada)

### Estado inicial verificado (nada asumido del historial)

| Verificación | Resultado |
|---|---|
| `main` HEAD inicial | `e6637c1f95256c6ebcff828415b4bc71b0511036` — coincide con lo reportado |
| PR #1780 | closed/merged (merge `604942d7b`) |
| PR #1781 | closed/merged (merge `e6637c1f9`) — gateway inc. 1 |
| Línea base AST medida | **400 puntos / 132 archivos** (gate PASSED) |
| Deuda de la interfaz InventoryView | 2 archivos, 8 puntos AST (5 InventoryView + 3 useProductFCStatus) |

### Diagnóstico

- Documento: `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-002/DIAGNOSTICO.md`.
- Superficie identificada: 6 updates directos de visibilidad sobre `products`
  (single ×4 flags + bulk ×2 handlers) + inserción de `audit_logs` con cliente
  **admin** desde el navegador (import dinámico de `getSupabaseAdminSafe`) + 2
  lecturas directas de `useProductFCStatus` (`product_cost_sheets` por lote +
  `store_cost_templates`).
- Componentes hijos (Card/Table/MobileTable, modales, KPIs, alertas, FC):
  verificados SIN acceso directo (reciben handlers/props).
- **Hallazgo crítico:** el insert de auditoría desde el navegador era CÓDIGO
  MUERTO en producción — `getSupabaseAdminSafe()` lee `process.env.SUPABASE_`
  `SERVICE_ROLE_KEY`, que solo existe en el servidor; en el bundle del navegador
  siempre era `null` → la auditoría de visibilidad se saltaba en silencio con un
  `console.warn`. La migración la hace efectiva por primera vez.
- **Hallazgo de semántica:** `get_paginated_products` (v1, la que alimenta la
  pestaña Stock) pagina SOLO filas locales activas — los toggles siempre operan
  sobre ids de `products` reales (la unión maestra es de v2/Catálogo). Los 4
  flags son operativos de la fila LOCAL por tienda; el catálogo maestro no se
  toca.
- Fuera de alcance (documentado): ajustes de inventario (incremento 003),
  editor de productos (dominio Catálogo), recepciones (useRegisterReception).

## FASES B+C — Diseño e implementación del Gateway (completadas)

### Operaciones nuevas en `src/server/inventario/` (patrón VALIDAR→AUTORIZAR→EJECUTAR→DEVOLVER)

| Operación | Ruta | Tipo | Origen migrado |
|---|---|---|---|
| `setProductVisibility` | `PATCH /api/inventory/stock/products/visibility` | E | handleToggleVisible / PriceVisible / StockVisible / Promotion |
| `setProductsVisibilityBulk` | `POST /api/inventory/stock/products/visibility/bulk` | E | handleBulkVisibility / handleBulkField |
| `getProductsCostSheets` | `GET /api/inventory/stock/products/fc-data` | L | useProductFCStatus Query 1 |
| `getStoreCostTemplate` | `GET /api/inventory/stock/cost-template` | L | useProductFCStatus Query 2 |

- **Contratos** (`contracts.ts`): `setProductVisibilitySchema` (uuids estrictos,
  flags `.strict()` booleanos, ≥1 flag), `setProductsVisibilityBulkSchema`
  (tope 500 ids), `getProductsFCDataSchema` (tope 200 ids). Sin `any`.
- **Autorización** (`service.ts`): `assertStoreAccess` con `canViewStore`
  (membresía activa o admin/superadmin) — replica EXACTAMENTE la población de
  RLS `products_tenant_update` (tenant + is_admin O membresía activa de la
  tienda) sin estrecharla (usar `canManageStore` habría cambiado reglas de
  negocio). RLS queda como barrera final con el JWT del usuario.
- **Ejecución:** update con filtro DOBLE `id`+`store_id` en el origen (el flujo
  histórico NO filtraba por tienda) + `.select()` para conocer las filas
  afectadas. Bulk: deduplicación de ids y conteo exacto (`updatedCount`).
- **Mejora fail-closed documentada:** id inexistente/ajeno → `404 ERR_NOT_FOUND`
  (antes: 0 filas → «éxito» silencioso con toast verde).
- **Auditoría server-side** (`auditVisibilitySafe`, patrón `auditSafe` de
  Recepciones): mismas acciones históricas `product_visibility_on/off` con
  metadata `{product_name, visible}`, actor = sesión del servidor, insert por
  lote con el cliente admin SOLO en el servidor, best-effort (fallo registrado
  con `logger.error` AUDIT, nunca revierte la operación). El bulk de
  `visible_en_tienda` pasa a auditar por producto (mejora de trazabilidad
  documentada); `price_visible`/`stock_visible`/`on_promotion` siguen sin
  auditar (paridad estricta).
- **Rutas:** `withStoreAccess` (storeId del body/query, nunca prueba de
  autorización) + `rateLimit` en las 2 escrituras (patrón recepciones) +
  `safeParse` en la ruta (fail-fast 400 con detalles) + `inventarioErrorResponse`
  (códigos `ERR_*` estables).
- **UI migrada:** `InventoryView.tsx` pierde los imports de `supabaseClient` y
  el import dinámico de `supabase-admin`; los 6 handlers usan `apiFetch` hacia
  la puerta. Overrides optimistas, toasts, estados de carga e invalidaciones
  preservados EXACTOS (single → `['products']`+`['inventory']`; bulk → SOLO
  `['products']`). `useProductFCStatus.ts` mantiene queryKeys
  (`product-cost-sheets-batch`, `store-cost-template`) y staleTimes; Query 1
  trocea en lotes de 50 ids (URLs seguras).

## FASE D — Pruebas y certificación (evidencias locales)

| Gate | Resultado local |
|---|---|
| TypeScript (`bunx tsc --noEmit`) | LIMPIO (exit 0) |
| ESLint (archivos modificados) | 0 errores (22 warnings preexistentes de líneas no tocadas) |
| Unit/Integration (suite completa por directorios) | **7374 aprobados · 0 fallos** (api 636, components+integration 2760, lib 1586, server+hooks 348, migrations/legal/docs/fixtures/help 935, validation/services/unit/e2e/contracts 407, ci/store/ui/navigation/work-dates 466, ipv/helpers/scripts/r05 236) — la suite completa en un solo proceso excede la memoria del sandbox; CI la valida autoritativamente |
| Tests nuevos del gateway | 43 en `inventario-gateway.test.ts` (21 del inc. 1 + **22 nuevos**: contratos, autorización fail-closed, filtro doble, 404, auditoría por producto, best-effort, dedup, FC queries, invariantes de desacoplamiento de UI) |
| E2E nuevos (`e2e/inventory.spec.ts`, en el filtro del CI) | 11 tests: 401 ×4 rutas, 400 (uuid/flags vacíos/no-booleano/lote>500), 403 manipulación storeId (cajero→piloto B) ×4 rutas, 404 producto ajeno a tienda, round-trip con restauración del estado inicial (net-zero), bulk round-trip, lecturas FC 200 |
| Gate AST (`ci-gate-ui-supabase.js`) | **PASSED — 400→392 puntos, 132→130 archivos**; factory-call del navegador 2→1; allowlist prune oficial **563→550** (13 ocurrencias retiradas: InventoryView 10 + useProductFCStatus 3) |
| Gate TS de seguridad (`ci-gate-ts-checks.js`) | PASSED (78 verdes · 0 rojos) — exigió `safeParse` visible en las rutas de mutación (añadido: defensa en profundidad) |
| Detector AST (test) | PASSED (78/78) |
| Smoke local de rutas | 401 sin sesión en las 4 rutas (fail-closed verificado con curl) |
| E2E aislado LOCAL | **NO EJECUTADO**: la `E2E_SUPABASE_SERVICE_ROLE_KEY` del prompt de sesión fue RECHAZADA por el proyecto aislado (HTTP 401 «Invalid API key» — key rotada). La validación autoritativa corre en el workflow «E2E Aislado (CostproE2E)» con los secrets del environment `e2e-isolated` de GitHub (dispara en pull_request — verificado empíricamente en PRs #1780/#1781) |
| Build de producción local | No intentado (OOM conocido del sandbox; CI es el mecanismo autoritativo — worklog PILOT-001) |
| Migraciones SQL / cambios RLS / producción | **NINGUNO** (verificado: 0 archivos sql en el diff) |

## FASE E — Revisión arquitectónica del diff (completada)

- Diff acotado: 14 archivos (4 rutas nuevas, 2 módulos de puerta ampliados,
  2 archivos de UI migrados, 1 spec E2E, 1 archivo de tests, 1 allowlist,
  DIAGNOSTICO.md, worklog raíz). Se excluyeron 5 PDFs de evidencia de otra
  misión que aparecían modificados (ajenos).
- Sin clientes administrativos en la interfaz migrada (lo afirman los tests
  de invariantes). Sin accesos residuales (grep: 0 coincidencias de supabase
  en InventoryView/useProductFCStatus). Sin nuevos accesos en otros dominios
  (gate global PASSED). `as any` solo en el patrón de wrapper de rutas
  (idéntico al resto de la casa) y en tests (patrón del inc. 1).

## FASE F — PR, integración y cierre

- Rama: `feat/inventario-visibility-gateway-20261204`.
- **PR #1782**: https://github.com/Nardian90/Costpro/pull/1782
- Cuerpo con sección «Reglas de negocio afectadas (CP-BRA-001)» declarando
  **CAT-001, TEN-001, DOC-005** (preservadas; DOC-005 reforzada), clasificación
  de pruebas, evidencias de aislamiento y métricas AST.

### Cronología de integración (verificada)

1. HEAD inicial `bcfb2dc56` → push + PR #1782.
2. HEAD `4dac99c2a` (docs worklog): **fallo CP-BRA-001** — la sección de reglas
   no declaraba IDs válidos del catálogo (el texto describía la preservación
   pero sin IDs). Resuelto actualizando el cuerpo del PR con el formato del
   catálogo (mismo mecanismo que la misión anterior) + re-run del workflow.
3. HEAD `7857ceb7f` (fix TS2578: directiva `@ts-expect-error` sin uso — Zod
   `parse` acepta `unknown`, el rechazo del flag no-booleano es runtime): CI
   verde en TypeCheck, pero **E2E aislado falló 2/96** (los round-trips de
   visibilidad: 404/updatedCount 0).
4. **Causa raíz del fallo E2E (hallazgo real):** los productos piloto del run
   se sembraban vía service-role SIN `tenant_id` → filas con tenant NULL — algo
   imposible en el flujo real (`products_tenant_insert` exige el tenant del
   usuario). RLS `products_tenant_update` (USING `tenant_id =
   current_user_tenant_id()`) bloquea todo update de JWT de usuario sobre filas
   sin tenant → 0 filas → 404 del gateway (comportamiento CORRECTO fail-closed;
   era el fixture el irreal). Ningún test anterior lo había expuesto porque
   ninguna suite actualizaba `products` con JWT de usuario (usaban rutas
   service-role/RPC).
5. HEAD final `c532435ae` (fix fixture: `ensureRunProduct` ahora siembra con
   `tenant_id` del run — filas tan realistas como las de producción).

### Certificación del HEAD exacto `c532435ae` (antes del merge)

| Check | Resultado |
|---|---|
| TypeCheck + Lint + Unit Tests + Build (incluye CP-BRA-001) | ✓ success |
| Unit & Integration Tests | ✓ success |
| Security Audit | ✓ success |
| TypeScript Security Checks | ✓ success |
| UI Supabase Direct Access Gate | ✓ success |
| Allowlist Review | ✓ success |
| E2E Aislado (CostproE2E) | ✓ **96/96 passed, 0 failed, 0 flaky** (incluye los 11 tests PILOT-002: 401×4, 400×3, 403 manipulación storeId×4 rutas, 404 producto ajeno, round-trip single/bulk con restauración, lecturas FC) |
| Vercel Preview | READY (`dpl_ARZaMsbGKC6Mm`, sha c532435ae) |

(Nota: los heads intermedios 4dac99c2a/bcfb2dc56 tuvieron deploys de preview
ERROR por el crash no determinista del evaluador PostCSS de Turbopack
documentado en PILOT-001; el head final compiló READY sin reintento.)

### Merge y certificación de main

- **PR #1782 fusionado** (método merge commit): merge SHA
  **`1daa42e5b9f54f960d6c3f0fda4a91f25c07b172`**.
- **Nuevo HEAD de main:** `1daa42e5b`.
- **Checks post-merge en main `1daa42e5b`: 6/6 success** (TypeCheck+Lint+Unit+Build,
  Unit & Integration, Security Audit, TypeScript Security, UI Supabase Gate,
  Allowlist Review).
- **Vercel Production:** deployment `dpl_919mKGFfsFRi` del merge `1daa42e5b` →
  **READY**.
- Repositorio local sincronizado y limpio; servidor PM2 con el .env PRINCIPAL
  (health 200); gate AST en main: **392 puntos / 130 archivos, PASSED**.
- Producción NO tocada (sin migraciones SQL, sin cambios RLS, sin operaciones
  contra datos productivos).

## Estado del PR

- **PR #1782**: https://github.com/Nardian90/Costpro/pull/1782 —
  **closed/merged** (merge SHA `1daa42e5b9f54f960d6c3f0fda4a91f25c07b172`).
  Cronología de heads: `bcfb2dc56` → `4dac99c2a` (docs) → `7857ceb7f`
  (fix TS2578) → `c532435ae` (fix fixture E2E, HEAD certificado y fusionado).

## Métricas AST comparadas

| Métrica | Base (main @ e6637c1f9) | Tras PILOT-002 | Δ |
|---|---:|---:|---:|
| Puntos AST globales | 400 | 392 | **−8** |
| Archivos con deuda | 132 | 130 | **−2** |
| Allowlist (ocurrencias) | 563 | 550 | **−13** |
| InventoryView.tsx | 5 puntos | 0 | −5 |
| useProductFCStatus.ts | 3 puntos | 0 | −3 |

## Deuda restante del dominio Inventario (orden recomendado)

1. **Incremento 003 — ADNEGOCIO-ARCH-INVENTORY-PILOT-003**: ajustes de
   inventario server-side atómicos (`useAdjustStock` → `perform_inventory_adjustment`
   aún con RPC directa desde el navegador; `InventoryAdjustmentsView` hace 2
   INSERT separados para el borrador). Ver DIAGNOSTICO PILOT-001 §6.
2. Incremento 4: vales de salida.
3. Incremento 5: solicitudes de materiales (elimina la RPC dinámica).
4. Incremento 6: transferencias (transfer-service).
5. Misión separada: residuos de Recepciones/catálogo en la carpeta inventory/
   (useReceptionState, SupplierSelector, ReceptionExpressMode) + editor de
   productos compartido (EditProductModal/useUpdateProduct/catalogService —
   dominio Catálogo).
6. Deuda adyacente documentada en PILOT-001 §8 (POS, dashboards, docs legales,
   price-list).

## Riesgos vigentes heredados

- Evaluador PostCSS de Turbopack en Vercel (vercel/next.js #97292): previews
  pueden fallar de forma no determinista (~54 s); reintento vía API del mismo
  SHA (mecanismo validado en PILOT-001). Se reprodujo en los heads intermedios
  de este PR (4dac99c2a/bcfb2dc56); el head final compiló sin reintento.
- Gate CP-BRA-001: exige la sección de reglas con IDs VÁLIDOS del catálogo
  (CAT/TEN/DOC/INV/…) — describir la preservación sin IDs no pasa el gate.
- Workflows con triggers degradados (`branches: ain...]`) — no tocar (fuera de
  alcance; reparación pendiente del propietario).
- **Key E2E local rotada**: la `E2E_SUPABASE_SERVICE_ROLE_KEY` del prompt de
  sesión fue rechazada por el proyecto aislado (401 «Invalid API key»). El
  E2E aislado LOCAL queda bloqueado hasta que el propietario actualice la
  credencial; CI no está afectado (usa los secrets del environment
  `e2e-isolated`, verificados verdes en este PR).

## Deuda técnica identificada en esta misión (para siguientes incrementos)

1. **Fixture E2E `session.fixture.ts` (`seedProduct`)**: siembra productos sin
   `tenant_id` (igual que lo hacía run-env antes del fix). Ningún test actual
   lo necesita (las suites actualizan vía service-role/RPC), pero el incremento
   003 u otros que prueben updates de `products` con JWT de usuario deberán
   extender el fix (plumbing del tenant por `createTestStore`/`TestStore`).
2. `useProductFCStatus` ya sirve de la puerta, pero `CatalogView` sigue con su
   propio acceso directo a catálogo (dominio Catálogo — piloto propio).
3. La misión 003 (ajustes atómicos) debe leer el DIAGNOSTICO PILOT-001 §6
   (filas de ajustes) y este WORKLOG (hallazgo del tenant en fixtures).
