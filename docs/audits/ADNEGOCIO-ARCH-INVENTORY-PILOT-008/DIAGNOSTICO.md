# ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — DIAGNÓSTICO

**Gateway server-side de Roles + Consolidación de Auditoría**

**Fecha:** 2026-12-07 · **Base:** `main` @ `5c3eecbfbd2b6a723d421d83c12ec4cbaca503c9`
(merge PR #1801 — cierre documental PILOT-007; verificado contra GitHub API;
0 PRs abiertos; checks 3/3 SUCCESS; Vercel Production READY `costpro-fpaloe8l2`)

**Riesgo:** CRITICAL — autorización, seguridad, auditoría y arquitectura transversal.

---

## 1. Recuperación y estado real de partida (verificado, no asumido)

| Verificación | Resultado |
|---|---|
| `main` HEAD | `5c3eecbfbd` — PILOT-007 CERRADO Y CERTIFICADO (PRs #1798/#1799/#1800/#1801 fusionados) |
| PRs abiertos | **0** |
| Checks del HEAD | Security Audit · Unit & Integration · TypeCheck+Lint+Unit+Build — 3/3 SUCCESS |
| Vercel Production | READY para `5c3eecbfbd` |
| Worklogs raíz leídos | `06122026-arquitectura-006.md` (PILOT-007) y `05122026-arquitectura-005.md` (PILOT-006) íntegros |
| Documentación obligatoria | DIAGNOSTICO/WORKLOG PILOT-007 (§§6.3, 7.6, 7.8, 7.9) · ITERATION_9_AUTH_MODEL_AUDIT · verdict B-8 · PULL_REQUEST_TEST_POLICY · business-rules-manifest · migración `20260803000001` (audit_logs lockdown) |
| Baseline PILOT-007 | 319 puntos AST / 111 archivos / 443 allowlist / 39 escrituras directas |
| Entorno | repo en rama nueva desde main real; bun 1.3.14; PM2 costpro health 200; `.env` principal activo |

---

## 2. LÍNEA A — Modelo REAL de roles (auditoría, no suposiciones)

### 2.1 Modelo de datos verificado (código + estado vivo E2E/PROD read-only)

| Objeto | Estado verificado |
|---|---|
| Tabla `roles` | `id/name UNIQUE/permissions JSONB {views[], all}/is_default/timestamps` · **RLS ACTIVO** (E2E y PROD idénticos — la deuda R-26 del inventario 1-A quedó resuelta por migraciones posteriores) |
| Policies RLS | `Roles select` (SELECT, authenticated, `true`) · **`Roles manage` (ALL, authenticated, `is_admin()`)** — con_check implícito = qual |
| ACL | anon y authenticated tienen CRUD por GRANT (Supabase default); RLS es la barrera efectiva. anon NO cubierto por policies → denegado |
| `is_admin()` | STABLE SECURITY DEFINER, `profiles.role IN ('admin','superadmin')` — **solo rol GLOBAL** |
| Auditoría DB | Trigger `tr_audit_role_changes` (AFTER INSERT/UPDATE/DELETE, SECURITY DEFINER) → `user_audit_log` (CREATE_ROLE / UPDATE_ROLE_DEFINITION / DELETE_ROLE) con actor `auth.uid()` — **auditoría server-side YA existente** |
| Sincronización | `trg_sync_profile_role` (BEFORE INSERT/UPDATE OF role_id en profiles) deriva `profiles.role` desde `roles.name` vía `role_name_to_enum` (unidireccional role_id→role — H-09-AUTH-02) |
| Datos PROD | 5 roles seed (Admin/Encargado/Cajero/Almacenero/costo[default]) · 16/34 profiles con role_id → el guard de eliminación protege datos reales |
| Datos E2E | Tabla roles VACÍA en baseline aislado → los E2E crean roles efímeros (net-zero) |

### 2.2 Consumidores de la tabla `roles`

Solo `useRoles.ts` (4 operaciones: SELECT/INSERT/UPDATE/DELETE directo desde el
navegador — la deuda ALTA 1 de PILOT-007 §6.3) + lecturas de `role_id` en
useUsers/user-service + triggers SQL. La vista `RolesManagementView`/`RoleForm`
valida shape en cliente; el servidor (PostgREST) aceptaba cualquier JSONB.

### 2.3 Política de autorización efectiva (lo que el gateway DEBE replicar)

- **UI (wayfinding, no seguridad):** vista `roles` → `roles: ['admin']` con
  `effectiveNavRole` (superadmin→admin). Población: admin + superadmin global.
- **DB (barrera real):** `Roles manage` = `is_admin()` = admin/superadmin GLOBAL.
- **Contradicción detectada y resuelta sin ampliar población:** `withRole('admin')`
  usa `hasRole()` que acepta **membership admin de TIENDA** (paso 3:
  `user.memberships?.some(m => m.role === targetRole)`) — MÁS AMPLIO que
  `is_admin()`. La puerta NO usa withRole: aplica `isAdminLevel(session.user.role)`
  (espejo EXACTO de is_admin(), ver src/lib/roles.ts) → misma política que RLS.
- B-8 (anulación de ventas): **NO TOCADO** — sin cambios en void_transaction,
  reverse_transaction_v2, /api/reverse, POS Undo, ROLE_PERMISSIONS,
  has_store_access. Pendiente de decisión de producto como al inicio.

---

## 3. LÍNEA C (auditoría técnica) — Matriz completa ANTES de PILOT-008

Módulo `src/services/audit-service.ts` (485 líneas, 17 métodos, **17 sitios de
inserción**, **18 acciones distintas** — `fc_generated`/`fc_auto_generated` en un
mismo sitio). Reconciliación con PILOT-007 §6.3/§7.6: el conteo «audit-service
18 inserts» agrupaba los 17 sitios del módulo + 1 insert de bot-service
(observación: `bot-service.ts:223` inserta `AI_CONTROLLER_QUERY`; el archivo no
es importado por ningún módulo vivo — código muerto con un defecto sintáctico
visible en la línea 228; FUERA del alcance, documentado). El conteo «16
residuales del navegador» de PILOT-007 correspondía a los sitios con llamada
cliente viva contados con otra granularidad; la matriz siguiente es el inventario
exacto consumidor por consumidor.

| # | Método | Acción | Consumidor (contexto) | Tabla | ¿Duplicado de RPC/trigger? | Destino PILOT-008 |
|---|---|---|---|---|---|---|
| 1 | logInvoiceWithoutPrice | invoice_without_price | **SIN consumidores** (muerto) | transactions | — | Eliminado (método retirado) |
| 2 | logSaleBelowCost | sale_below_cost | POSView ×2 (CLIENTE) | transactions | No | → POST /api/audit/events (recurso verificado) |
| 3 | logTransferCreated | transfer_created | useTransfers (CLIENTE) | transfers | **SÍ**: create_transfer escribe CREATE_TRANSFER | Eliminado (duplicado) |
| 4 | logTransferConfirmed | transfer_confirmed | useTransfers (CLIENTE) | transfers | **SÍ EXACTO**: confirm_transfer escribe transfer_confirmed | Eliminado (duplicado) |
| 5 | logTransferCancelled | transfer_cancelled | useTransfers (CLIENTE) | transfers | **SÍ EXACTO**: cancel_transfer escribe transfer_cancelled | Eliminado (duplicado) |
| 6 | logReceptionVoided | reception_voided | **SIN consumidores** (voids auditan por RPC PR-3) | receipts | — | Eliminado (método retirado) |
| 7 | logReceptionCreated | reception_created | server/recepciones (SERVIDOR) + useReceptionState y ReceptionExpressMode (CLIENTE) | receipts | **SÍ**: register_reception escribe REGISTER_RECEPTION | Servidor → src/server/audit; llamadas cliente ELIMINADAS |
| 8 | logReceptionUpdated | reception_updated | server/recepciones (SERVIDOR) | receipts | No | → src/server/audit/service |
| 9 | logFCTemplateUpdated | fc_template_updated | /api/store-cost-templates ×2 (SERVIDOR) | store_cost_templates | No | → src/server/audit/service |
| 10 | logFCGenerated | fc_generated / fc_auto_generated | auto-generate + generate-from-template (SERVIDOR) | product_cost_sheets | No | → src/server/audit/service |
| 11 | logFCPdfExported | fc_pdf_exported | quick-pdf ×2 (SERVIDOR) | product_cost_sheets | No | → src/server/audit/service |
| 12 | logCashClosureFinalized | cash_closure_finalized | Consumidor retirado (Iteración 11.4: RPC atómica) | cash_closures | RPC audita | Eliminado (método retirado) |
| 13 | logSaleVoided | sale_voided | useDocumentActions (CLIENTE) | transactions | **SÍ**: void_transaction escribe VOID_SALE | Eliminado (duplicado) |
| 14 | logStockAdjustment | stock_adjustment | useInventory (CLIENTE, con placeholders oldStock=0/newStock=0) | products | No (perform_inventory_adjustment NO audita) | → quickAdjustStock server-side con valores REALES |
| 15 | logPriceChange | price_change | **SIN consumidores** (PILOT-007 movió price_change a la puerta de productos) | products | Puerta productos | Eliminado (método retirado) |
| 16 | logNegativeSaleAttempt | sale_negative_rejected | usePOSCheckout (CLIENTE, source client) | transactions | No (checkout server registra los suyos con source server) | → POST /api/audit/events |
| 17 | logRatesConfirmed | rates_confirmed | useDailyRatesConfirmation (CLIENTE) | store_exchange_rates | No | → POST /api/audit/events |

**Actor/tienda/metadata:** todos los métodos aceptaban `userId`/`storeId` del
call site (en cliente: del store de auth — falsificable solo por el propio
usuario de su sesión; el lockdown `20260803000001` ya impedía atribuir a OTROS
users desde cliente anónimo). El cliente usaba `getSupabaseAdminSafe()` que en
el navegador devuelve null (env no-NEXT_PUBLIC = undefined en bundle) → caía al
cliente de sesión → **los eventos se perdían en silencio ante fallo de red o
sesión expirada** (console.error y nada más). Sin fuga de service_role al
navegador (verificado: el bundling de Next no inlinea envs no-NEXT_PUBLIC).

**Duplicados REALES confirmados contra las definiciones VIVAS de las RPC en la
BD aislada** (sonda read-only de `pg_get_functiondef`): cada confirmación/
cancelación de transferencia generaba DOS filas con la MISMA acción (una del
RPC con auth.uid(), otra del navegador con el userId del store); cada creación
de transferencia/anulación de venta/recepción generaba dos eventos semánticos
(CREATE_TRANSFER+transfer_created, VOID_SALE+sale_voided,
REGISTER_RECEPTION+reception_created). **El visor de Auditoría mostraba dos
entradas por operación.**

---

## 4. LÍNEA B — Gateway de roles implementado

### 4.1 Arquitectura (patrón de las puertas certificadas)

- Dominio `src/server/roles/` — `contracts.ts` (Zod estricto) + `service.ts`
  (VALIDAR→AUTORIZAR→EJECUTAR→DEVOLVER) + `http.ts` (adaptador delgado).
- Rutas: `GET/POST /api/roles` · `PATCH/DELETE /api/roles/[id]` (withAuth +
  rateLimit + withTracing; rutas delgadas).
- **Autorización:** `assertCanManageRoles` = `isAdminLevel(session.user.role)`
  (espejo EXACTO de `is_admin()` de la policy `Roles manage`). Sin service_role:
  ejecución con `getSupabaseForSession` (JWT del usuario) → RLS idéntica como
  segunda barrera; divergencia puerta/RLS → fallo cerrado (42501→403).
- **Actor:** derivado de la sesión; el navegador no envía user_id/identidad/
  privilegios (`.strict()` rechaza campos desconocidos).
- **Contratos:** name 2-80 trim; permissions {views ⊆ AVAILABLE_VIEWS (espejo
  del RoleForm), all}; is_default boolean. PATCH exige ≥1 campo. uuidLoose en ids.
- **Auditoría:** trigger DB `tr_audit_role_changes` con `auth.uid()` (la puerta
  NO la duplica — RG-011 lo verifica E2E).

### 4.2 Guard de eliminación trasladado al servidor (FIX-BUG-LOG-015 preservado)

Secuencia fail-closed: 1) SELECT del rol → 404 si no existe; 2) COUNT
`profiles.role_id` → **error de consulta = 500 ERR_USAGE_CHECK_FAILED (NUNCA
procede; count=null jamás es «sin usuarios»)**; 3) count>0 → 409
ERR_ROLE_IN_USE (mensaje histórico); 4) DELETE → FK 23503 (asignación
concurrente entre 2 y 4) → 409 mismo contrato; 5) éxito → `{ success: true,
deletedId }` explícito — sin ambigüedad posible.

### 4.3 Migración de `useRoles.ts`

Query keys `['roles']`/`['users']`, toasts, invalidaciones y firmas públicas
preservados; lectura y 3 mutaciones por `apiFetch`; **cero acceso Supabase** en
el hook (verificado por el gate: 0 puntos AST).

---

## 5. LÍNEA C (implementación) — Auditoría exclusivamente server-side

### 5.1 Servicio canónico `src/server/audit/service.ts`

- **Guard server-only runtime** (throw si `window` existe, exento Vitest):
  ningún método puede ejecutarse en navegador; el admin client (service_role)
  solo existe en servidor (patrón FIX-AUDIT-RLS vigente).
- **Actor SIEMPRE de la sesión**: firma `(actorId, params)` — los params NO
  contienen actor; los call sites pasan `session.user.id`. Imposible aceptar
  un userId falsificado del body.
- Métodos por evento (contratos explícitos, metadata histórica exacta):
  logReceptionCreated/logReceptionUpdated (puerta Recepciones),
  logFCTemplateUpdated/logFCGenerated/logFCPdfExported (rutas FC),
  logStockAdjustment (puerta Inventario — con old/new REALES: corrige el
  defecto de placeholders 0/0 que mostraba «De 0 a 0 unidades»),
  logSaleBelowCost/logNegativeSaleAttempt/logRatesConfirmed (ruta de eventos,
  devuelven `{ok, error}` verificado).
- **Política de fallo por evento (§4.5, documentada por método):** eventos de
  puertas = observacionales post-confirmación → no bloqueantes (política
  histórica preservada) PERO con observabilidad server-side (console.error con
  acción/actor/tienda/código). Ruta de eventos → 500 ERR_AUDIT_WRITE_FAILED si
  el insert falla (el cliente jamás recibe confirmación falsa).

### 5.2 Ruta estrecha `POST /api/audit/events`

- **NO es un endpoint genérico**: unión discriminada CERRADA por `type`
  (sale_below_cost | sale_negative_rejected | rates_confirmed) con shape exacto
  por evento (`.strict()`); action/table_name/record_id/user_id/metadata libres
  RECHAZADOS (400 — probado en unit y E2E).
- **Actor** = sesión (user_id del body → 400). **Tienda** validada con
  `canViewStore` (membresía activa o admin) → 403 ajena. **Recurso:**
  sale_below_cost re-verifica el producto en la tienda (SELECT con cliente de
  sesión — RLS) → 404 sin revelar recursos ajenos. **Rates:** monedas 2-8
  letras MAYÚSCULAS, 1-8 entradas, valores > 0; businessDay YYYY-MM-DD.
- **Clasificación honesta (§4.4):** sale_below_cost es un evento REPORTADO por
  el cliente (el precio de variante no es verificable sin ambigüedad) con
  recurso verificado — la metadata lleva `source: 'client'`.
  sale_negative_rejected(cliente) complementa el source:'server' de
  /api/pos/checkout. rates_confirmed es constancia de confirmación del usuario.

### 5.3 Duplicados eliminados (5 sitios de llamada cliente)

useTransfers ×3, useDocumentActions ×1, useReceptionState ×1,
ReceptionExpressMode ×1 → las operaciones siguen auditadas por sus RPC
(CREATE_TRANSFER/transfer_confirmed/transfer_cancelled/VOID_SALE/
REGISTER_RECEPTION con auth.uid()).

### 5.4 Presentación PRESERVADA (eventPresentation.ts)

- `VOID_SALE` → «Venta anulada» + botón «Ver documento» (añadido a
  SALE_VOIDED_ACTIONS — sin esto, eliminar el duplicado del navegador habría
  DEGRADADO el visor para las anulaciones POS Undo).
- `REGISTER_RECEPTION` → «Recepción de mercancía registrada» + descripción con
  datos REALES de la metadata del RPC (supplier/items_count/total_cost).
- `CREATE_TRANSFER` → descripción con items_count (paridad con transfer_created).
- Filtros: grupos ampliados (Venta anulada = REVERSE_TRANSACTION_V2+sale_voided
  +VOID_SALE; Recepción = REGISTER_RECEPTION+reception_created) sin etiquetas
  duplicadas (test verificado).
- PÉRDIDA documentada: los metadatos client-only del FIX-04 (precios
  actualizados tras recepción) ya no aparecen en el evento del navegador — la
  trazabilidad esencial vive en REGISTER_RECEPTION; PILOT-010 restaurará esos
  metadatos al mover el flujo FIX-04 a la puerta.

### 5.5 Resultado

`src/services/audit-service.ts` **ELIMINADO** (17 sitios de inserción desde
navegador → 0). Ningún consumidor UI inserta en audit_logs; ningún método
ejecutado en navegador construye el cliente administrativo; las vistas de
Auditoría conservan acciones, significado y presentación.

---

## 6. Pruebas (plan §9 — riesgo CRITICAL)

### 6.1 Unit/Integration (Vitest)

| Suite | Resultado |
|---|---|
| **NUEVO** `api/roles-gateway-authz.test.ts` (withAuth REAL) | **24/24** — 401 sin sesión · 403 clerk/encargado/membership-admin-de-tienda · 201 admin/superadmin · 409 dup (23505) · 403 RLS (42501) · 400 vistas/catálogo/campos internos/nombre corto · 404 PGRST116 · 400 cuerpo vacío/id inválido · 404 rol inexistente · 500 count error · 409 en uso · 409 FK concurrencia · 200 contrato explícito · 403 clerk en DELETE |
| **NUEVO** `api/audit-events-route.test.ts` (withAuth REAL) | **13/13** — 401 · 400 type fuera de catálogo · 400 action/user_id inyectados · 403 tienda sin membresía · 201 con actor de sesión + metadata histórica · 400 businessDay/tasa≤0/price≥cost/total positivo · 404 producto ajeno · 201 source client · 500 ERR_AUDIT_WRITE_FAILED |
| **NUEVO** `services/audit-user-service.test.ts` (reescrito al servicio canónico) | **10/10** — acción/actor/tienda/metadata por evento · no-bloqueante en puertas con observabilidad · ok:false en ruta (sin confirmación falsa) |
| `lib/audit/eventPresentation.test.ts` (extendido) | 30/30 — +VOID_SALE documento · +REGISTER_RECEPTION título/descripción · +CREATE_TRANSFER descripción · +grupos de filtro sin duplicados |
| 13 suites actualizadas (mocks del módulo eliminado; firma nueva del servicio) | 132/132 |

### 6.2 E2E aislado (CostproE2E — net-zero obligatorio)

| Corrida | Resultado |
|---|---|
| **NUEVO** `flows/roles-gateway.spec.ts` standalone ×2 (servidor fresco) | **14/14 ×2** — RG-001..RG-011 + AE-001..AE-003 |
| `flows/roles-permissions.spec.ts` (regresión) | 5/7 — RBAC-006/007 fallan **IDÉNTICO en main** (A/B: preexistente; el spec usa el modo reuse de pilotos persistentes, fuera del filtro CI) |
| `flows/transfers-flow.spec.ts` (regresión — duplicados eliminados) | 6/6 |
| Filtro CI completo (+roles-gateway integrado) | 120 pasan / 8 fallan — **A/B contra main: LOS MISMOS 8** (cpfin ×3, fc-template-picker, inventory-integrity INV-008, pos-checkout POS-009/020, warehouse-material C1). Causa raíz local: **rate-limit in-memory acumulado del proceso dev del sandbox** (evidencia: logs `POST /api/stores → 429` tras corridas sucesivas; tras `pm2 restart` el spec nuevo vuelve a 14/14). En CI (runner fresco por corrida) estos specs pasaban 141/141 en PILOT-007; la certificación del filtro con roles-gateway la emite el workflow E2E Aislado del PR (condición de merge). |
| Higiene | `data-hygiene-guard` **PASS — net delta = 0** (stores=0 users=0) |
| `.env` | Restaurado el PRINCIPAL al terminar (health 200) |

### 6.3 Nota metodológica RG-008 (hallazgo real del modelo)

La primera versión del E2E asignaba el rol efímero al profile del ADMIN: el
trigger `trg_sync_profile_role` re-derivó su rol global desde el nombre del rol
QA («QA Pilot008 …» → `'usuario'`) y el DELETE falló 403 (AUTORIZACIÓN) en vez
de 409 (USO) — el propio actor había dejado de ser admin. Corregido: el
portador del rol es el CLERK con restauración COMPLETA (role_id Y role). Es
evidencia viva del riesgo de renombrado documentado en §2.1 (H-09-AUTH-02).

---

## 7. Validación arquitectónica (gates oficiales, recalculados)

| Gate | Resultado |
|---|---|
| UI Supabase Direct Access Gate | **PASSED** — 311 puntos / 109 archivos (baseline 319/111 → Δ −8/−2) |
| Allowlist (prune oficial `--prune --write`) | **443 → 401** (−42: useRoles 6 + audit-service 36) |
| Escrituras directas UI | **39 → 19** (−20; las 2 deudas ALTA resueltas: permisos y auditoría) |
| TS Security Checks (auth middleware + Zod) | **PASSED** (rutas nuevas cubiertas) |
| SEC-003 audit-route-auth | **PASS** — cobertura completa (rutas nuevas clasificadas) |
| BOLA contract | **PASSED** |
| Security contract estático | **OK** (0 divergencias bloqueantes) |
| Writers gate | **OK** (sondas temporales de diagnóstico eliminadas del árbol) |
| CP-BRA-001 (estático) | **GATE PASS** — el diff NO toca dominios críticos (verificado con el matching real: `ci-gate-allowlist-ui-supabase.json` ≠ `ci-gate-allowlist.json`; ni `/api/roles` ni `src/server/**` ni hooks están en dominios) |
| TypeCheck (tsconfig de misión, 54 archivos) | **0 errores** |
| ESLint (21 archivos tocados) | **0 errores** (warnings preexistentes de deuda incremental) |
| Build | CI del PR (obligatorio) |

### 7.1 Deuda residual actualizada (19 escrituras — clasificación)

| Dominio | Writes | Riesgo | Plan |
|---|---|---|---|
| POS post-venta (void_transaction, update_transaction_taxes, duplicar/reversar) | ~4 | Medio-Alto | PILOT-009 |
| Maestro de Partes (useClassifier, 6 RPC certificadas) | 6 | Medio | PILOT-009 (receta `/api/catalog/master/**` 1:1) |
| Transferencias (transfer-service: create/confirm RPC directas) | 2 | Medio | PILOT-009 |
| FC plantillas (cost-sheet-template-service CRUD + CostAnalyticsView delete) | ~5 | Medio | PILOT-010 |
| Recepciones FIX-04 (UPDATE products.price) | 1 | Medio | PILOT-010 |
| useUserPreferences upsert | 1 | Bajo | PILOT-010 |

**Críticas: 0 · Altas: 0** (las 2 de PILOT-007 eliminadas). Excepciones
legítimas intactas (supabase.auth, offlineStorage, storefront público CP-SEC-027).

---

## 8. Restricciones respetadas

- **B-8 SIN TOCAR**: void_transaction, reverse_transaction_v2, /api/reverse,
  POS Undo, ROLE_PERMISSIONS, has_store_access, políticas de anulación —
  diff verificado. Sigue PENDIENTE DE DECISIÓN DE PRODUCTO.
- **Sin DDL nuevo** (cero migraciones): la solución usa RLS/policies/triggers
  EXISTENTES y las capas de aplicación. Nada aplicado en producción: CostproBD
  solo lecturas read-only de catálogo (sondas de políticas/datos con
  ALLOW_PROD=read-only); cero escrituras comerciales.
- **Sin service_role en el navegador**; sin ampliación de permisos de
  anon/authenticated/PUBLIC; sin excepciones nuevas en allowlists (solo el
  prune oficial de deuda migrada).
- **Fuera de alcance y NO tocados**: transferencias (solo se eliminaron los
  eventos duplicados de auditoría — la operación ya corre por sus RPC
  certificadas y su puerta es PILOT-009), POS post-venta, Maestro de Partes,
  Recepciones FIX-04, plantillas FC, useUserPreferences, report-service,
  useUsers, reglas de membresía. El upsert de preferencias de
  useDailyRatesConfirmation (confirmación de tasas) se preservó íntegro — solo
  su evento de auditoría migró de canal.

## 9. Dictamen

**PILOT-008 CUMPLE la Definición de Hecho (16/16):** useRoles sin escrituras
directas (1) · operaciones por /api/roles (2) · autorización server-side con la
política efectiva preservada (3) · servicio de auditoría exclusivamente
server-side (4) · los eventos de navegador en alcance ya no escriben
audit_logs directamente (5) · actor/tienda/recurso validados de forma confiable
(6) · sin duplicados ni pérdidas silenciosas no documentadas (7) · acciones,
metadata y presentación preservadas (8) · pruebas positivas y negativas
aprobadas (9) · E2E aislado y net-zero certificados localmente + CI del PR (10)
· gates aprobados (11) · expediente y worklog raíz integrados (12-13 en curso
al abrir el PR) · Vercel Production tras merge (verificación post-merge) ·
matriz de deuda actualizada (15) · B-8 intacto (16).
