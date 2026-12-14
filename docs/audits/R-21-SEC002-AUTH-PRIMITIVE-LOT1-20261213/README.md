# R-21 (SEC-002) — LOTE 1: primitiva de auth en RPC de lectura + precisión del gate

**Fecha:** 2026-12-13 · **Ciclo:** diario (agente diario, modelo §5) · **Riesgo:** R-21 (SEC-002, ALTO, P2, AUTO)
**Base:** main `efc10f5cc` (v2.14) · **Migración:** `supabase/migrations/20261213140000_cp_sec002_auth_primitive_lot1.sql`

## 1. Metodología (recon read-only, BD AISLADA CostproE2E)

Queries sobre catálogos del sistema (`pg_proc`, `aclexplode`) — ninguna escritura de datos.
Scripts de recon (persistidos en el sandbox, no commiteados; re-ejecutables):

- `recon-lot1.mjs` — secdef directas (no trigger) + marcadores de auth + grants.
- `classify-lot1.mjs` — clasificación fina del residual.
- `body-fetch.mjs` — definiciones vivas (`pg_get_functiondef`).
- `build-lot1-migration.mjs` — constructor de la migración (cuerpos byte-exactos + barrera).

## 2. Hallazgos MEDIDOS (2026-12-13)

| Métrica | Valor |
|---|---|
| Funciones SECURITY DEFINER directas (no trigger) | **363** |
| Sin primitiva de auth en la definición viva (sin `auth.uid` ni `ERR_PERMISSION_DENIED`) | **135** |
| Con grant EXECUTE a PUBLIC/anon (gate check 2 debe ser 0) | **4** — solo centinelas E2E (`e2e_*`, exclusivos de la aislada, ausentes en el stream) |
| Intersección allowlist ∧ EXECUTE a `authenticated` ∧ sin primitiva (**residual real de R-21**) | **36** |

Clasificación de las 36:

- **15 falsos positivos del marcador del gate** — ya llevan la barrera canónica
  REM-R2-READ (2026-09-16, migraciones `rem_r2_*`): `auth.role() <> 'service_role'` +
  `public.has_store_access` (usa `auth.uid()` internamente) + `RAISE 'ERR_UNAUTHORIZED_STORE'
  USING ERRCODE='42501'` (fail-closed). El check 1 del gate solo reconocía
  `auth.uid` / `ERR_PERMISSION_DENIED` → entradas de allowlist contaminadas.
  - 13 con el RAISE propio (`ERR_UNAUTHORIZED_STORE`): `get_batch_store_daily_kpis`,
    `get_cash_balances_by_currency`, `get_cash_closures`, `get_cash_flow_summary`,
    `get_cash_ledger`, `get_daily_expenses_aggregated`, `get_low_stock_count`,
    `get_paginated_products`, `get_product_stock_ledger_paginated`,
    `get_products_for_reception`, `get_sales_since_last_closure`,
    `get_store_analytics_advanced`, `get_transfers` → **retiradas del allowlist hoy**.
  - 2 que llaman `has_store_access` SIN RAISE propio: `create_purchase_order`,
    `is_admin_with_access` → **permanecen** (el marcador del gate es conservador).
- **21 huecos reales**, clasificados por tratamiento:
  - 6 escritores sobre superficies certificadas FIN/INV/PUR/POS-adyacentes:
    `adjust_total_amount`, `process_inventory_adjustment`, `update_transaction_taxes`,
    `process_pick3_transaction`, `save_product_cost_sheet`, `increment_user_usage`
    → misión de remediación independiente (§6 fila 3 del modelo operativo).
  - ~8 predicados/capacidad con actor explícito (la capa de primitivos por diseño):
    `can_create_reception`, `can_manage_reception`, `has_role`, `is_superadmin_uid`,
    `is_catalog_governor`, `is_catalog_store_connected`, `get_current_user_store_id`,
    `get_new_academy_cards` → permanecen en allowlist con razón documentada.
  - 3 lecturas baseline-only (fuera del stream de migraciones — territorio R-28):
    `get_daily_income_aggregated`, `get_new_academy_cards` (predicado), `get_profit_report`.
  - 2 de backup service-only (sin p_store_id): `discover_backup_tables`, `get_backup_table_list`.
  - 3 lecturas endurecibles: `get_cash_shift_expected`, `get_worker_commission_summary`
    (hecho en este LOTE 1) y `get_global_max_operation_date` (camino global NULL legítimo —
    requiere decisión de semántica; diferido a lote futuro).

## 3. Cambios del LOTE 1

1. **Precisión del gate** (`scripts/ci-gate-sql-checks.js`): el check 1 reconoce
   `ERR_UNAUTHORIZED_STORE` como marcador de barrera fail-closed equivalente (comentario
   con la justificación). Conservador: solo el RAISE propio con 42501.
2. **Allowlist** (`ci-gate-allowlist.json`): 132 → 119 (13 salidas). Las 2 funciones
   endurecidas permanecen con razón actualizada hasta la aplicación §11g.
3. **Migración** `20261213140000_cp_sec002_auth_primitive_lot1.sql`:
   - `get_cash_shift_expected(uuid)`: cuerpo vivo byte-exacto + barrera DESPUÉS del check
     `ERR_STORE_REQUIRED` existente (contrato de error preservado).
   - `get_worker_commission_summary(uuid,date,date)`: cuerpo vivo byte-exacto + barrera con
     rechazo de `NULL` (sin camino all-stores legítimo — decisión REM-R2-READ-PREP FASE 4 A).
   - Espejo ACL idempotente (`REVOKE PUBLIC/anon` + `GRANT authenticated, service_role`).
   - Guard interno fail-closed (DO block) que exige el marcador en ambas definiciones.
4. **Sonda R-21** en `scripts/quality/risk-scan.mjs` (modelo §9): pin descendente del
   allowlist (≤119) + marcador del gate + migración con barrera.

## 4. Validación

- **Batería REAL en BD AISLADA 19/19** (`scripts/r21/e2e-validate-r21-lot1.mjs`,
  guard canónico `assert-isolated-db` + `E2E_TARGET_KIND=project`; cada caso en
  BEGIN…ROLLBACK — cero residuos):
  - anon → 42501 `ERR_UNAUTHORIZED_STORE` (×2)
  - autenticado SIN membresía (perfil `tenant_admin`, no plataforma-admin) → 42501 (×2)
  - miembro activo → OK (×2)
  - `service_role` → OK (×2; canal de servicio confiable — patrón REM-R2-READ)
  - canal interno sin JWT → OK (semántica REM-R2-READ documentada)
  - `NULL` store → 42501 `ERR_UNAUTHORIZED_STORE: NULL` (worker_summary) /
    `ERR_STORE_REQUIRED` (cash_shift — contrato preservado)
  - re-aplicación idempotente; ACL espejo verificado; higiene estable
- Manifiesto replay **265 `--check` MATCH** · writers **81/122/169** CHECK-WRITERS OK.
- Verificación de producción: el SQL Security Gate de CI corre el check en vivo contra la
  BD real — si alguna de las 13 retiradas no portara la barrera en producción, el gate se
  pondría rojo en este PR (verificación por CI, sin tocar producción).

## 5. Pendiente (lotes futuros)

- LOTE 2: `get_global_max_operation_date` (decidir semántica del camino global) y las
  lecturas baseline-only tras el snapshot canónico de R-28.
- Escritores sobre superficies certificadas: misión independiente con autorización del
  propietario (§6 fila 3).
- Tras la aplicación §11g de `20261213140000`: retirar del allowlist las 2 funciones
  endurecidas (allowlist 119 → 117).

## 6. Aplicación productiva §11g — ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001 (2026-12-14)

**Estado: APLICADA Y VERIFICADA.** La migración `20261213140000` fue aplicada a
producción (CostproBD `wthkddeleylijmonclxg`) por el canal gobernado §11g:
aplicador versionado `scripts/s11g-apply-step.mjs` (paso `r21`), archivo completo
en UNA llamada transaccional a la Management API.

- **PRE fail-closed 5/5:** barrera ausente en ambas RPC · sin fila en ledger ·
  2 funciones (firmas canónicas) · `has_store_access` viva · anon sin EXECUTE.
- **Cuerpos PRE verificados byte-exactos** contra el estado para el que se
  construyó la migración (cuerpo nuevo menos barrera; única delta admisible =
  blancos en el punto de inserción): `get_cash_shift_expected` 206 líneas
  idénticas; `get_worker_commission_summary` contenido idéntico (1 línea en
  blanco de diferencia en la zona de inserción).
- **Aplicación:** HTTP 201 en 2,3 s + reload pgrst. **POST 8/8** (barrera en
  ambas, NULL rechazado en worker_summary, ERR_STORE_REQUIRED preservado en
  cash_shift, ACL espejo ×2, sin overloads, marcadores de cálculo presentes).
- **POST ampliado 17/17** (`audit-evidence/r21-lot1-rollout-20261215/r21-lot1-post-verify.json`):
  cuerpos vivos == migración (217/217 y 62/62 líneas) · firmas canónicas con
  DEFAULTs · ACL espejo · autorización EN VIVO en producción (anon→42501 ×2,
  autenticado sin membresía→42501 ×2, miembro activo→permitido ×2, NULL→
  rechazos previstos ×2, service_role→permitido ×2) · ledger fila 113 con sha
  correcto · flujos de lectura sanos.
- **Batería dedicada 19/19** re-ejecutada en la aislada post-aplicación
  (idempotente). **Fidelidad FULL 7/7: 684 idénticas + 5 declaradas** (antes
  682+7): las 2 funciones dejan de ser divergencia prod↔stream. Las 5
  declaradas restantes son helpers del entorno aislado (`e2e_*`).
- **Ledger:** fila 113 (`applied`, mechanism §11g, applied_by
  `owner_authorized:r21-lot1-rollout`, sha256 computado programáticamente).
- **Allowlist: 119 → 117** (retiradas las 2 funciones endurecidas; gate SQL en
  vivo TODO PASS con 116 hallazgos, todos en allowlist). Declaración obsoleta
  de cuerpos retirada de `verify-e2e-fidelity.mjs`.
- **Evidencia:** `audit-evidence/r21-lot1-rollout-20261215/` (sondas PRE/POST,
  cuerpos, backup + prueba de restauración, incidencia ledger fila 104).

## 7. Estado del riesgo tras el LOTE 1

**R-21 permanece OPEN (progreso parcial).** Pendiente: LOTE 2
(`get_global_max_operation_date` + lecturas baseline-only tras snapshot R-28),
escritores sobre superficies certificadas (§6 fila 3, misión independiente con
autorización del propietario) y los ~8 predicados/capacidad con actor explícito
que permanecen en allowlist con razón documentada.
