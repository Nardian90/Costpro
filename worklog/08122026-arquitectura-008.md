# WORKLOG 08122026 — Arquitectura · Inventario Incremento 9 (ADNEGOCIO-ARCH-INVENTORY-PILOT-009)

> **Propósito de esta carpeta (`worklog/`):** continuidad entre sesiones del agente. Si el
> entorno se reinicia, leer este archivo PRIMERO para recuperar contexto sin repetir
> investigaciones. El documento canónico de la misión vive en
> `docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-009/` (DIAGNOSTICO.md + WORKLOG.md).
> Convención de nombres: `DDMMAAAA-<tema>.md` (octavo de la serie arquitectura —
> sufijo `-008`, continuación de `07122026-b8-anulacion-ventas.md` de B-8;
> fecha de ejecución: 08/12/2026).

## Estado de la misión: EN CURSO — reejecución completa desde cero (intento 1 perdido sin push; este intento aplica checkpoints remotos por línea)

| Campo | Valor |
|---|---|
| Misión | ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — Puertas de datos server-side para Transferencias + Maestro de Partes + POS post-venta residual (13 escrituras directas del navegador) |
| SHA inicial de `main` | `2bfb3ad8f2cfc22df9d4320e6429cba6b2591986` (merge PR #1805, cierre B-8; verificado contra GitHub API al iniciar; 0 PRs abiertos; Vercel Production READY para `a72dcf757` = código B-8) |
| Rama | `feat/pilot009-transfers-master-party-pos-20261208` |
| Regla nueva del propietario | **CHECKPOINTS REMOTOS OBLIGATORIOS**: push de la rama desde el primer commit; commit+push por línea verificada; nunca acumular las tres líneas sin respaldo; sin force-push |
| Autorización de producción | **EXPRESA (§4 del encargo 08/12/2026)**: migración `20261208000000` y cualquier otra estrictamente necesaria del alcance, sin confirmaciones adicionales |
| Intento anterior | PERDIDO (ver `download/p009-perdida/INFORME-PERDIDA-PILOT-009.md`): sin rama remota, sin PR, sin migración aplicada. main quedó intacto en `2bfb3ad8`. Este intento NO reutiliza nada del anterior |

## Contexto de partida (verificado en esta sesión)

1. **main = `2bfb3ad8`** confirmado (GitHub API). B-8 cerrado y certificado: migraciones
   `20261207120000`/`20261207120100` aplicadas (ledger filas 93/94), PR #1804 fusionado
   (`a72dcf757`), Vercel READY, ACL cerrada. **PILOT-009 NO tocó producción** (fila 95
   inexistente; migración `20261208*` ausente de producción y del replay E2E posición 249).
2. **Métricas base re-certificadas desde main real**: UI Supabase Gate → **310 puntos AST
   en 109 archivos**; allowlist `countPoints` = **400** (coincide con el prune certificado
   B-8). Escrituras directas del navegador en alcance: **13** (ver inventario abajo).
3. **Worklogs raíz leídos**: arquitectura 006 (PILOT-007) y 007 (PILOT-008),
   b8-anulacion-ventas (B-8). Expedientes PILOT-008 (§7.1 deuda residual) y B-8 consultados.

## Inventario real de las 13 escrituras (auditado contra el árbol, no asumido)

**LÍNEA A — Transferencias (3)** en `src/services/transfer-service.ts`:
- `create_transfer` · `confirm_transfer` · `cancel_transfer` (RPC directa del navegador).
- Hechos clave auditados: `POST /api/transfers` YA EXISTE (usado por
  useDuplicateDocumentV2; withAuth+CSRF+rate limit+canManageStore ambas tiendas+Zod;
  service_role + p_user_id=session.user.id) pero **NO pasa `p_operation_date`**.
  `POST /api/transfers/[transferId]/confirm` YA EXISTE (valida
  `checkNotFutureOperationDate` + canManageStore destino). **FALTA la ruta de
  cancelación**. Las tres RPC son SECURITY DEFINER con `v_caller_uid =
  CASE WHEN auth.role()='service_role' THEN COALESCE(p_user_id, auth.uid()) ELSE
  auth.uid() END` y autorización `has_store_access_as` server-side;
  `create_transfer`/`confirm_transfer` ejecutan `validate_operation_date` (autoridad
  temporal versionada). La cola offline ya procesa transferencias por
  `/api/sync/batch` (server-side) — se preserva intacta.

**LÍNEA B — Maestro de Partes (9)** en `src/hooks/api/useClassifier.ts` (8) y
`src/hooks/api/useSuppliers.ts` (1):
- `create_master_party` · `update_master_party` · `delete_master_party` ·
  `activate_master_party` · `consolidate_local_party` · `connect_party_catalog` ·
  `disconnect_party_catalog` · `incorporate_store_parties_to_master` ·
  `create_supplier_local`.
- Hechos clave auditados: todas SECURITY DEFINER con actor `auth.uid()` (o
  COALESCE con p_user_id solo vía service_role) y autorización interna
  (has_store_access_as / is_admin_check / has_store_role_as[admin,manager,encargado] /
  is_catalog_governor / is_party_store_connected — según la operación).
  **`delete_master_party` tiene ACL REVOKE de authenticated (solo
  postgres+service_role)** desde `20261124120400`: la puerta DEBE ejecutarla con
  service_role tras verificar en servidor usuario, membresía, tienda y pertenencia
  del recurso (espejo de la autorización de la RPC), con actor
  `p_user_id = session.user.id`. Las demás pueden ejecutarse con JWT de la sesión
  (patrón PILOT-008 roles: actor = auth.uid() natural, sin identidad del navegador).
  `create_supplier_local` (R-15, guard de duplicados) pertenece al dominio:
  alta local de proveedor con validación server-side de duplicados.

**LÍNEA C — POS post-venta residual (1)** en
`src/components/views/terminal/views/sales/TransactionDetailsModal.tsx`:
- `update_transaction_taxes` (H0-R §9.4 endurecida: firma /3 con ids+motivo;
  reconstrucción server-side desde `tax_configurations`; invariante PT002;
  SECURITY DEFINER owner `costpro_transaction_adjuster`; `v_actor := auth.uid()`
  SIN fallback service_role → la puerta debe ejecutarla con **JWT de la sesión**).
- `useDuplicateDocumentV2` ya va por API; `useDocumentActions` quedó solo-lectura
  tras B-8. **B-8 INTOCABLE** (void_transaction, reverse_transaction_v2,
  /api/reverse, /api/pos/undo, src/server/pos-undo/, ventana 300 s, ACL B-8).

## Hallazgo de la migración correctiva `20261208000000` (re-investigado desde cero)

- `update_transaction_taxes` (owner `costpro_transaction_adjuster`, SECURITY
  DEFINER) hace `SELECT ... FROM public.tax_configurations` en su cuerpo.
- **NINGUNA migración versionada concede `SELECT ON tax_configurations` a
  `costpro_transaction_adjuster`** (la `20261004130003` solo concede
  `has_store_role_as` EXECUTE y el OWNERSHIP; la `20261004130001` define RLS pero
  no GRANTs de tabla al rol).
- Producción (sonda read-only 08/12): el rol **SÍ tiene SELECT** — GRANT manual
  vivo sin versión (deriva de gobernanza §11g). La BD E2E también lo tiene (traído
  por el baseline snapshot 20260828, capturado de producción).
- Consecuencia: una reconstrucción desde migraciones puras rompería
  `update_transaction_taxes` (permission denied). Corrección mínima versionada:
  `GRANT SELECT ON public.tax_configurations TO costpro_transaction_adjuster;`
  (idempotente). Pendiente: **demostrar el fallo en E2E antes de corregir**
  (REVOKE en E2E → llamada → permission denied → aplicar migración → éxito).

## Plan de ejecución (checkpoints remotos por línea)

1. [EN CURSO] Worklog inicial + expediente → **commit+push checkpoint 0**.
2. LÍNEA A: extender `POST /api/transfers` (operation_date con validación temporal
   canónica), crear `POST /api/transfers/[transferId]/cancel`, migrar las 3
   escrituras de `transfer-service.ts` a las rutas (fetch+authHeaders), preservar
   lecturas RLS y cola offline → tests → **commit+push checkpoint A**.
3. LÍNEA B: módulo server-only `src/server/parties/` (contracts Zod .strict() +
   service) + rutas `/api/parties/**` (9 operaciones; delete con service_role y
   verificación server-side completa) → migrar useClassifier + useSuppliers(alta) →
   tests (incl. BOLA cross-store delete) → **commit+push checkpoint B**.
4. LÍNEA C: `PATCH /api/transactions/[id]/taxes` (JWT sesión; contrato ids+motivo) →
   migrar TransactionDetailsModal → tests → **commit+push checkpoint C**.
5. Migración `20261208000000` + demostración E2E del fallo/corrección + manifiesto
   replay → **commit+push checkpoint D**.
6. Gates completos (UI Supabase prune, TS-SEC, SEC-003, BOLA, writers, CP-BRA-001,
   SQL, TS, ESLint, build) + E2E por lotes (parties-gateway, transaction-taxes,
   transfers-flow, regresión, filtro CI completo) + net-zero.
7. PR a main (CP-BRA-001) → checks SHA exacto → merge → producción (CP-INFRA-019:
   pre-verificación del GRANT manual, aplicación, post-verificación de privilegios
   EFECTIVOS, ledger fila 95 §11g) → Vercel READY → docs a main → .env.main.

## Bitácora

### 2026-12-08 (sesión 1 — reejecución desde cero)
- Verificado main `2bfb3ad8` (GitHub API) + rama nueva creada desde él. Entorno:
  bun 1.3.14, `.env` restaurado (sección 4), PM2 online health 200.
- Worklogs PILOT-007/008 + B-8 leídos íntegros. Expediente PILOT-009 creado.
- **Inventario de 13 escrituras re-auditado contra el árbol real** (allowlist 400
  + gate 310/109 + inspección de código de las 3 RPC de transferencias, 9 de
  maestro de partes y update_transaction_taxes). Ningún valor asumido del intento
  perdido.
- **Hallazgo GRANT re-confirmado desde cero** (detallado arriba): ninguna
  migración versiona el SELECT de tax_configurations al adjuster; producción lo
  tiene manual. Pendiente demostración E2E del fallo.
- Checkpoint 0 (este archivo + expediente) → push remoto de la rama.

### 2026-12-08 (sesión 1 — LÍNEA A COMPLETADA)
- `POST /api/transfers` extendido: `operation_date` opcional (defensa
  `checkNotFutureOperationDate` tope HOY — misma que confirm — + propagación
  `p_operation_date` al gate BD `validate_operation_date` versionado);
  contrato `.strict()` (identidad forjada → 400); autorización alineada al
  espejo EXACTO de la RPC (`canViewStore` ≡ `has_store_access_as`; antes
  `canManageStore` excluía a warehouse — población real de la vista — y
  divergía de la RPC certificada; el flujo duplicar también queda alineado);
  mapeo 422 para ERR_FUTURE_DATED_DOCUMENT/ERR_BACKDATED_DOCUMENT.
- `POST /api/transfers/[transferId]/cancel` CREADO: withAuth + CSRF + rate
  limit + UUID path + lectura del registro (origen/estado) + espejo canViewStore(ORIGEN)
  + pre-check PENDIENTE (409) + ejecución service_role con
  `p_user_id = session.user.id` (nunca del body) + reason opcional ≤500.
- `transfer-service.ts`: createTransfer/confirmTransfer/cancelTransfer →
  fetch a las puertas (`authHeaders()`); firma compatible (userId legacy
  ignorado); lecturas RLS intactas; cola offline intacta (`/api/sync/batch`).
- `useTransfers.ts` + `TransferDetailsModal.tsx`: sin `userId` del navegador.
- Tests: `src/__tests__/api/transfers-gateway-routes.test.ts` **18/18** (actor
  de sesión, .strict() forja→400, 403 sin membresía destino/origen, 422 fecha
  futura/inválida, propagación p_operation_date, warehouse habilitado, 404,
  409 estado/carrera, 403 carrera membresía). tsc misión 0 · eslint 0 errors
  (4 warnings preexistentes).
- **COMMIT + PUSH checkpoint A.**

### 2026-12-08 (sesión 1 — LÍNEA B COMPLETADA)
- Módulo server-only `src/server/parties/` creado (contracts + service,
  guard runtime anti-navegador). Contratos Zod `.strict()` para las 9
  escrituras; `changes` limitado a la whitelist EXACTA de
  fn_party_apply_changes (campos ajenos → 400).
- 9 rutas API: POST /api/parties · PATCH+DELETE /api/parties/[id] ·
  POST /api/parties/[id]/activate · /consolidate · /catalog/connect ·
  /catalog/disconnect · /catalog/incorporate · /suppliers/local.
- **delete_master_party (revisión de seguridad A)**: ACL sin EXECUTE para
  authenticated → ejecución service_role con VERIFICACIÓN PREVIA COMPLETA en
  servidor: recurso leído de master_parties (tenant jamás del cliente) →
  is_catalog_governor (función normativa con actor de sesión) → tenant match
  de la tienda de origen → is_party_store_connected → canManageStore (espejo
  de has_store_role_as) → ejecución con p_user_id = session.user.id
  (identidad forjada → 400 por .strict()). La RPC re-valida todo (carreras,
  guard ERR_PARTY_HAS_HISTORY → 409) y audita DELETE_MASTER_PARTY con actor
  real. BOLA probado: tercero de otra org → 403 ERR_TENANT_MISMATCH sin
  ejecutar la RPC.
- Operaciones con JWT de sesión (patrón PILOT-008): actor = auth.uid()
  natural; espejos canManageStore (create/activate — la RPC exige rol de
  gestión) y canViewStore (governor ops + create_supplier_local — la RPC
  exige has_store_access_as). Errores con código estable + mensaje ORIGINAL
  del servidor (preserva ERR_* para translateClassifierError y los
  CANDIDATOS R-15 para la confirmación de duplicados).
- Hooks migrados: useClassifier (8 mutaciones → /api/parties/**; lecturas
  RLS intactas) y useSuppliers.useCreateSupplier (→ /suppliers/local).
  APIs públicas de los hooks SIN cambios (consumidores intactos).
- Tests: parties-gateway-routes **35/35** (12 de seguridad del delete:
  actor de sesión, BOLA ×2, forja de identidad, sin tienda origen, clerk
  403, sin membresía, no conectada, gobernador, 404, historial 409,
  carrera 403) + useSuppliers-proveedores-001 actualizada al fetch **15/15**
  + clientes-proveedores-view de regresión OK → **56/56**. tsc 0 · eslint 0.
- **COMMIT + PUSH checkpoint B.**

### 2026-12-08 (sesión 1 — LÍNEA C COMPLETADA)
- `PATCH /api/transactions/[id]/taxes` CREADO: JWT de la sesión (la RPC
  update_transaction_taxes resuelve v_actor := auth.uid() SIN fallback
  service_role); contrato `.strict()` mínimo (appliedTaxIds + reason 1..500;
  identidad/tienda/importes forjados → 400); espejo canManageStore sobre la
  tienda DE LA FILA (BOLA: manager de otra tienda → 403 sin tocar la RPC);
  estados pending/completed (voided → 422); traducción de códigos estables
  (ERR_TRANSACTION_NOT_FOUND/ERR_UNAUTHORIZED/ERR_TRANSACTION_STATE/
  ERR_REASON_*/ERR_APPLIED_TAX_INVALID/ERR_TOTAL_BELOW_PAYMENTS PT002).
  Semántica contable INTACTA (recálculo desde tax_configurations, invariante
  de pagos, NO-OP auditado — todo vive en la RPC). B-8 INTOCABLE.
- `TransactionDetailsModal` migrado (fetch a la puerta con authHeaders);
  lectura SC-2-12 de configuración de tienda intacta (RLS).
- Tests: transaction-taxes-route **12/12** (actor sesión, admin global,
  clerk 403, BOLA cross-store, voided 422, forja 400, motivo vacío 400,
  no-UUID 400, PT002 422, impuesto invisible 400, carrera 403) +
  regresión modal 5/5 + recibo térmico 22/22 → **39/39**. tsc 0 · eslint 0.
- **COMMIT + PUSH checkpoint C.**

### 2026-12-08 (sesión 1 — MIGRACIÓN CORRECTIVA 20261208000000 + DEMOSTRACIÓN E2E)
- Migración `20261208000000_pilot009_grant_tax_configurations_adjuster.sql`
  creada: `GRANT SELECT ON public.tax_configurations TO
  costpro_transaction_adjuster` — el cambio MÍNIMO que versiona el privilegio
  del que depende el cuerpo de update_transaction_taxes (SECURITY DEFINER
  owner adjuster). Sin otros cambios.
- Manifiesto de replay regenerado: 250 migraciones, `--check` MATCH
  (`36eae7ec…`).
- **DEMOSTRACIÓN E2E (BD aislada lguovmvrozxgssupkwpf)**:
  - FASE 0 pre-verificación: GRANT presente (heredado del baseline 20260828);
    función SECURITY DEFINER owner adjuster.
  - FASE 1 REVOKE (simula reconstrucción desde migraciones puras, donde
    NINGUNA migración concede el SELECT): has_table_privilege → false.
  - FASE 2 **FALLO REPRODUCIDO**: el SELECT real del cuerpo de la función
    bajo el rol owner → `42501: permission denied for table
    tax_configurations` (evidencia JSON).
  - FASE 3 aplicación por el APILADOR OFICIAL
    (`reset-remote-e2e-db.mjs --apply-replay`, top-up idempotente):
    1 aplicada + 249 reanudadas = **250/250**, centinela true.
  - FASE 4 **CORRECCIÓN VERIFICADA**: has_table_privilege → true; SELECT
    como owner OK (n=1); fila 250 estado 'aplicada' (2026-12-08 13:16 UTC).
    Estado E2E = estado del baseline (net-zero de datos comerciales).
- Evidencias: docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-009/evidence/
  (fases 0/1/2/4) + audit-evidence/INFRA-011 (manifiesto + apply-replay).
- **COMMIT + PUSH checkpoint D.**

### 2026-12-08 (sesión 1 — HALLAZGO PTxxx + migración 20261208000100 + SUITES E2E NUEVAS)
- **HALLAZGO CRÍTICO (experimento controlado en BD aislada)**: PostgREST de
  Supabase COLAPSA con 502 «upstream connect error … protocol error» cuando
  una función hace `RAISE … USING ERRCODE = 'PTxxx'` (SQLSTATE custom no
  registrado). Sonda P0001 → 400 limpio; sonda PT002 → 502 reproducible.
  Afecta a AMBOS proyectos y desde H0-R/CTA a las rutas de error de
  update_transaction_taxes (PT014/PT013/PT002): el camino feliz y los
  errores P0001 respondían limpio — por eso pasó inadvertido desde octubre.
  Inventario transversal: **147 ERRCODE PTxxx** en otras funciones
  certificadas (familia create_sale_v2/adjust_*/CTA) → documentado como
  deuda para misión dedicada (FUERA del alcance PILOT-009).
- **Migración correctiva `20261208000100`**: redefinición de
  update_transaction_taxes con la definición VIGENTE (verificada byte a byte
  == 20261005130000, actor app_actor_uid) retirando EXCLUSIVAMENTE las 3
  cláusulas ERRCODE custom. Mensajes/semántica/invariantes/auditoría
  INTACTOS; las excepciones viajan como P0001 estándar. Post-migración: la
  sonda que daba 502 responde 400 P0001 limpio. ACL idempotente espejo.
  Aplicada en E2E por el apilador oficial: **251/251**, manifiesto MATCH
  (`57331aa9…`).
- **Suites E2E nuevas/ampliadas (todas verde + net-zero PASS)**:
  - `transfers-flow` **11/11** (6 previas + TRA-007 cancelación con
    auditoría y reservas liberadas; TRA-008 membresía inactiva → 403;
    TRA-009 fecha futura → 422; TRA-010 retroactiva >6m → 422 gate BD;
    TRA-011 forja → 400).
  - `parties-gateway` **12/12** (PAR-001..012: conexión gobernador, alta con
    filas locales, clerk 403, BOLA cross-org 403, trazabilidad con actor
    real, whitelist 400, forja 400, DELETE cross-org → 403 TENANT_MISMATCH
    con fila intacta, historial → 409, DELETE limpio gobernador → 200 con
    desvinculación y auditoría, proveedor local + R-15 sospechoso/confirmado,
    activación en tienda B). Incidencias resueltas en el camino: worker
    restart de Playwright tras fallo (estado de módulo) — corregidas las
    premisas (admin global es superusuario de plataforma; R-15 sospechoso =
    NIT/teléfono, no nombre exacto); cleanup con e2e_hard_delete_store.
  - `transaction-taxes` **7/7** (TAX-001 recálculo server-side + auditoría
    con actor; TAX-002 clerk 403; TAX-003 impuesto de otra tienda 400;
    TAX-004 invariante PT002 → 422 — bloqueada por el hallazgo PTxxx hasta
    la migración 20261208000100; TAX-005 voided 422; TAX-006 motivo
    vacío/forja 400; TAX-007 no-UUID 400).
- Filtro CI `e2e-isolated.yml` ampliado: `|parties-gateway|transaction-taxes|transfers-flow`.
- Gates re-verificados: UI Supabase **prune 400→387 (−13 exacto)** aplicado
  con --write · tsc global 0 (heap 6GB) · eslint misión 0 errores · TS-SEC ·
  SEC-003 · BOLA 5/5 · CP-BRA-001 estático · SQL estático · writers OK.
- **COMMIT + PUSH checkpoint E.**

### 2026-12-08 (sesión 2 — RECUPERACIÓN de rama remota + integración + PRODUCCIÓN + E2E completo)

- **Recuperación sin pérdida (regla de checkpoints remotos):** la sesión 1 fue
  interrumpida tras el checkpoint E (todo el trabajo ya empujado). Sesión 2
  alineó la rama local al remoto (`b975f92ae`) y continuó desde ahí.
- **main avanzó en paralelo:** PR #1806 (docs/risk) y PR #1807 (fix recepciones
  R-07, `20261208120000_receipts_invoice_normalized_identity.sql`). Merge
  `main → pilot009` (`fdd2d3808`): único conflicto = manifiesto de replay,
  resuelto REGENERÁNDOLO con el script oficial (252 migraciones, sha
  `f74747863b…`, `--check` MATCH). Dominios disjuntos: R-07 no toca las 3
  líneas. Sin colisión de versiones (R-07 usa 20261208**120000**).
- **Top-up replay E2E:** apilador oficial `--apply-replay` → receipts aplicada;
  **252/252**, centinela true.
- **Gates post-merge (entorno fresco):** UI Supabase **PASSED** (297 puntos =
  310 base − 13 retiradas exacto; allowlist 387) · tsc global 0 (heap 6GB) ·
  eslint 0 errors (1717 warnings preexistentes) · SEC-TS · CP-INFRA-020 ·
  CP-BRA-001 integridad · BOLA 5/5 · SEC-003 · writers OK.
- **security-contract-test-static:** 1 violación CRITICAL esperada
  (BODY_DRIFT de update_transaction_taxes: producción aún con PTxxx) →
  resuelta por el flujo correcto del proyecto (aplicar producción →
  re-certificar surface), ver abajo.
- **APLICACIÓN PRODUCTIVA (CP-INFRA-019, §11g — autorización expresa del
  propietario §4 del encargo):** script gobernado
  `scripts/pilot009-apply-migration-prod.mjs` (guard con doble flag,
  pre-verificación, aplicación, post-verificación, registro):
  - PRE: GRANT manual PRESENTE y coincide con lo versionado; cuerpo vivo con
    PTxxx (pre-corrección); **equivalencia base confirmada** (cuerpo vivo ≡
    definición nueva + exactamente 3 cláusulas ERRCODE, 5023 chars idénticos).
  - APLICADAS: `20261208000000` (GRANT SELECT tax_configurations → adjuster,
    idempotente) y `20261208000100` (update_transaction_taxes sin ERRCODE
    custom). **Ledger filas 95 y 96** (mechanism owner_authorized_management_api
    §11g, sha256 registrados, applied_by owner).
  - POST: cuerpo_sin_ptxxx PASS · mensajes intactos PASS · actor
    app_actor_uid PASS · ACL espejo PASS · privilegios EFECTIVOS adjuster =
    SELECT verificados. Cero DML comercial (GRANT + CREATE OR REPLACE).
  - Evidencia: audit-evidence/ADNEGOCIO-ARCH-INVENTORY-PILOT-009/prod-apply/.
- **contract-surface re-certificado** desde producción (236 funciones, sha
  `0b8a1525…`); security-contract-test-static → **OK, 0 divergencias**.
- **E2E FILTRO CI COMPLETO (BD aislada, 4 lotes con servidor fresco):**
  - Lote 1 (health|sentinel|auth|hygiene|isolation): **20/20** · net-zero PASS.
  - Lote 2 (inventory|pos-checkout|inventory-integrity|fc-template-picker):
    primera corrida 68 pass + 4 fallos **NO funcionales** (Chromium headless
    ausente en sandbox fresco — browserType.launch) → navegador instalado →
    re-ejecución limpia **78/78** · net-zero PASS.
  - Lote 3 (cpfin-reconciliation|fin011|catalog-write-gateway|warehouse-material-request):
    **43/43** · net-zero PASS.
  - Lote 4 (roles-gateway|b8-void-policy|**parties-gateway|transaction-taxes|transfers-flow**):
    **65/65** · net-zero PASS.
  - **TOTAL: 206/206 PASS.** data-hygiene-guard final: **PASS — net delta = 0**.
- Build local: NO ejecutable en sandbox (4GB RAM, SIGKILL por OOM en dos
  intentos con heap 4096/2600) → **certificación delegada al CI del PR**
  (checks contra el SHA exacto, como exige el encargo §8). tsc 0 + eslint 0 ya
  certificados localmente.
- `.env` principal restaurado (producción) tras el E2E · PM2 health 200.
- COMMIT + PUSH checkpoint F (surface + script aplicador + evidencias).

### 2026-12-08 (sesión 2 — CIERRE: PR #1808 fusionado, certificado y liberado)

- **Fixes de CI tras el primer HEAD del PR (1c92b777f):**
  - TS2345 (tsc global en CI): tests B/C construían `Request` donde los
    handlers exportados esperan `NextRequest` → tipo de retorno de `makeReq`
    corregido (runtime intacto); `tsconfig.mision-pilot009.json` ampliado con
    los 3 tests de puertas. (8047bfaf0)
  - check-writers: `scripts/pilot009-apply-migration-prod.mjs` declarado en
    `writers.manifest.json` → guardProtected (usa assert-not-production con
    destino real). (8047bfaf0)
  - Contrato R-15 (cpbra-r15-supplier-dedup-migration.test.ts): actualizado a
    la puerta server-side — el hook ya no llama `.rpc('create_supplier_local')`
    sino `POST /api/parties/suppliers/local`; aserciones nuevas: ruta presente,
    RPC autoritativo referenciado, confirmDuplicate+duplicateReason preservados,
    sin INSERT directo y SIN llamada RPC directa del navegador. (f28c514c9)
- **PR #1808** — head final `f28c514c9`: **TODOS los checks SUCCESS** contra el
  SHA exacto (TypeCheck+Lint+Unit+Build, Unit & Integration 7801+ pass,
  Security Audit, SQL Static, SQL DB Security, TS Security, UI Supabase Gate,
  Allowlist Review, Vercel). Escaneo de secretos del diff: CERO. 13 escrituras
  verificadas SIN llamadas `.rpc` directas en población UI.
- **MERGE:** PR #1808 fusionado → **merge SHA `b905228177707ac8f949f464699ce642fb0688ba`**.
- **Post-merge:** checks del SHA de merge **8/8 SUCCESS** (0 fallos, 0 pendientes).
- **Vercel Production:** deployment de `b9052281` **READY** (2026-12-08T17:04Z,
  costpro4.vercel.app). Health productivo 200 (responseTime 3 ms).
- **Rutas productivas verificadas (sin mutar datos comerciales):** las 12
  rutas nuevas responden **401 fail-closed** sin Authorization (parties×9,
  transactions/[id]/taxes, transfers + transfers/[id]/cancel) — desplegadas y
  seguras. Evidencia: download/p009-perdida/08-verificacion-rutas-productivas.json.
- **Producción CostproBD:** migraciones `20261208000000`/`20261208000100`
  aplicadas y certificadas (ledger filas **95/96**, §11g), privilegios
  efectivos verificados (SELECT adjuster; cuerpo sin PTxxx; ACL espejo) —
  aplicadas ANTES del merge por el patrón del proyecto (B-8/PILOT-007), con
  pre-verificación de equivalencia base exacta.
- **Cierre de sesión:** `.env` principal restaurado y verificado · PM2 health
  200 · rama de trabajo fusionada · expediente y worklog integrados en main.

## Dictamen de cierre — MISIÓN COMPLETADA

| Criterio | Estado |
|---|---|
| Línea A — Transferencias migrada (3 escrituras) | ✅ 11/11 E2E |
| Línea B — Maestro de Partes migrada (9 escrituras) | ✅ 12/12 E2E (delete con verificación server-side completa + BOLA) |
| Línea C — POS post-venta migrada (1 escritura) | ✅ 7/7 E2E |
| 13 escrituras retiradas del navegador | ✅ 0 llamadas .rpc directas |
| B-8 intacto | ✅ b8-void-policy PASS; zona congelada sin cambios |
| Migración 20261208000000 (hallazgo re-investigado, demostrado, versionado) | ✅ fila 95 |
| Migración 20261208000100 (hallazgo PTxxx, corrección mínima) | ✅ fila 96 |
| Filtro E2E completo | ✅ 206/206 + net-zero PASS |
| TS/ESLint sin errores nuevos | ✅ 0 errores |
| Build certificado en CI | ✅ SUCCESS en f28c514c9 y b9052281 |
| Gates de seguridad/arquitectura | ✅ todos SUCCESS |
| PR fusionado con checks del SHA exacto | ✅ #1808 → b9052281 |
| Vercel Production READY (SHA exacto) + rutas verificadas | ✅ |
| PILOT-010 no iniciado / B-8 no reabierto / sin trabajo en main | ✅ |

### 2026-12-08 (sesión 2 — HALLAZGO E2E CI: TAX-002 determinista por paridad del alternador + FIX)

- **Síntoma:** los runs E2E del CI sobre la rama (206 tests, filtro ampliado)
  fallaban 5/5 en `E2E-TAX-002` (clerk → esperaba 403, recibía 404
  `ERR_TRANSACTION_NOT_FOUND`), mientras la misma suite pasaba 7/7 localmente
  (Lote 4) y en la sesión 1.
- **Diagnóstico (evidencia download/p009-perdida/09):** la puerta
  `/api/transactions/[id]/taxes` lee la fila con el JWT de la SESIÓN (RLS
  activa, segunda barrera) — comportamiento CORRECTO: si el actor no puede ver
  la venta, responde 404. La RLS `transactions_select_rls` exige membresía
  activa. El run-env provisiona la membresía clerk **SOLO en el piloto A**
  (run-env.ts paso 5), y el alternador A/B de `createTestStore` es **POR
  WORKER**: con los 4 workers del CI, TX9 cayó en el piloto B (clerk sin
  membresía → RLS oculta → 404); en el sandbox local (1 worker) la paridad
  puso TX9 en A → 403. Determinista por topología de workers, no colisión ni
  defecto de la puerta. Problema de paridad ya conocido del proyecto
  (PILOT-003, "desplazamiento de paridad rompe specs posteriores").
- **FIX (en el spec, no en producción):** `transaction-taxes.spec.ts`
  garantiza la membresía clerk (rol NO de gestión) en la tienda del run,
  insertándola vía service-role SOLO si falta (si TX9 cayó en el piloto A no
  se toca la membresía del run-env) y eliminándola en afterAll SOLO si el
  spec la insertó (net-zero, sin interferir specs paralelos). TAX-002 vuelve
  a probar su semántica exacta: 403 POR ROL con el clerk VIENDO la venta.
- **Verificación:** suite re-ejecutada local contra BD aislada: **7/7 PASS +
  net-zero**. El CI del PR de cierre (4 workers) valida ambas paridades.
