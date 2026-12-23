# POLÍTICA DE CLASIFICACIÓN DE TABLAS DE AUDITORÍA — CP-SEC-001-R20-EXPLICIT

**ID de política:** CP-SEC-001-R20-EXPLICIT · **Versión:** 2 (rev. P2 Codex 2026-12-23: guarda NULL) · **Fecha:** 2026-12-23
**Misión:** ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001 · **Riesgo:** R-20 (SEC-001)
**Registro machine-readable:** `docs/quality/business-rules/audit-table-classification.json`
**Migración canónica:** `supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql`

## 1. Decisión del propietario (aprobada)

Una entrada en `audit_logs` puede tener `store_id = NULL` **únicamente** cuando
`table_name` pertenece a la lista explícita y verificada de tablas globales
autorizadas. Reglas:

1. Las tablas globales explícitamente autorizadas pueden registrar auditoría sin tienda.
2. Las tablas pertenecientes a una tienda exigen `store_id`.
3. Las tablas nuevas o desconocidas **no** obtienen permiso implícito para usar `NULL`.
4. Una tabla nueva debe clasificarse expresamente antes de permitir eventos globales.
5. Una clasificación desconocida falla de manera **visible y segura** (23514), sin pérdida silenciosa de trazabilidad.

La forma semántica del CHECK es:

```
store_id IS NOT NULL
  OR (table_name IS NOT NULL AND table_name = ANY (GLOBAL_AUDIT_TABLES))   ← autorización explícita + guarda NULL
```

La guarda `table_name IS NOT NULL` (revisión de los hallazgos P2 de Codex,
2026-12-23) cierra el hueco de lógica trivalente: con la forma laxa, el par
`(store_id NULL, table_name NULL)` evaluaba a `UNKNOWN` y el CHECK lo
**aceptaba**, esquivando la whitelist. Con la guarda, un nombre de tabla
ausente queda fuera de la lista autorizada **por definición** (regla 3/5 de la
decisión del propietario: lo desconocido no obtiene permiso implícito).

Queda **prohibida** la clasificación abierta (`table_name NOT IN STORE_SCOPED_TABLES`),
que concede `NULL` por defecto a todo lo desconocido. El candidato original del
PR #1901 (`20261222120000_..._null_safe.sql`, forma `<> ALL`) fue **retirado y
sustituido** por la migración de whitelist explícita, que además revierte
automáticamente esa forma abierta si la encuentra instalada (autocuración) tras
un **pre-chequeo fail-closed de filas violantes** — si existen filas
`(store_id NULL)` con `table_name` ausente o fuera de la whitelist, la migración
aborta de forma visible ANTES de tocar el constraint (la limpieza o clasificación
de esas filas es decisión del propietario; jamás queda estado parcial).

## 2. Tablas globales autorizadas (7)

`profiles`, `stores`, `system`, `master_products`, `master_parties`, `fin_rule_versions`, `legal_incidents`

Cada una tiene evidencia documentada (writer real + semántica de nivel
organización/plataforma) en la matriz del §5 y en el registro JSON.

## 3. Tablas store-scoped (42) y UNKNOWN (3)

**Store-scoped** (exigen `store_id`): `products`, `sales`, `transactions`, `receipts`, `stock_movements`, `cash_closures`, `workers`, `commission_payments`, `production_orders`, `transfers`, `inventory_adjustments`, `ofertas`, `store_cost_templates`, `payment_transactions`, `cash_flow_documents`, `devolutions`, `fin_entries`, `fin_movements`, `fin_opening_balances`, `fiscal_closings`, `fiscal_period_closures`, `inventory`, `inventory_reservations`, `issue_slips`, `master_change_proposals`, `material_requests`, `party_store_links`, `payrolls`, `physical_inventories`, `production_order_items`, `purchase_orders`, `receipt_items`, `received_services`, `store_exchange_rates`, `suppliers`, `customers`, `transfer_approval_rules`, `user_store_memberships`, `worker_salary_rates`, `z_reports`, `bot_interactions`, `whatsapp_configs`

**UNKNOWN — sin clasificación, sin permiso para NULL** (fail-closed):

- **`system_metrics`** — INSERT falla 23514 bajo la whitelist vigente y el writer traga el error (console.error) — pérdida silenciosa ACTUAL y documentada (caso real del defecto R-20). Clasificación GLOBAL pendiente de decisión expresa del propietario; mientras tanto NO recibe permiso para NULL.
- **`tenants`** — INSERT falla 23514 bajo la whitelist vigente sin captura de error — pérdida silenciosa ACTUAL y documentada. Semántica de facturación a nivel organización; clasificación pendiente de decisión expresa del propietario.
- **`user_store_access`** — LATENTE: el trigger trigger_audit_store_access_changes (20260118:68) quedó desadjunto y la tabla user_store_access no existe en el stream actual (fue sustituida por user_store_memberships). Si se re-adjuntara, fallaría 23514 de forma visible. Sin clasificación: no recibe permiso para NULL.

El defecto de atribución de writers individuales (p. ej.
`src/app/api/sync/discard/route.ts:101` puede enviar `table_name='transactions'`
con `d.storeId null`) es ámbito propio del writer y **no** relaja la política:
el CHECK sigue exigiendo `store_id` para `transactions`.

## 4. Cómo registrar una tabla global nueva

1. Clasificar la tabla con evidencia (writer real + semántica demostrada de nivel organización/plataforma) y añadir la fila a este registro (matrix + global_audit_tables).
2. Escribir una migración PROPIA (timestamp mayor que 20261222120000) que añada el literal a la lista explícita del CHECK audit_logs_store_id_check MANTENIENDO la guarda table_name IS NOT NULL y el pre-chequeo de filas violantes, con guards fail-closed e idempotencia, siguiendo el patrón de 20261222120000.
3. Probar positivo (tabla + NULL aceptada) y negativo (una tabla aún desconocida sigue rechazada 23514) en la batería scripts/r20/validate-r20.mjs y en el test estático src/__tests__/migrations/r20-audit-global-whitelist-migration.test.ts (ambos comparan este registro con el SQL: cualquier divergencia rompe la validación).
4. La sonda R-20 de scripts/quality/risk-scan.mjs detecta divergencias registro↔SQL y la reaparición de la clasificación abierta.

La lista vive como **literal** dentro del CHECK (sin funciones `IMMUTABLE` sobre
datos mutables ni tablas de configuración consultadas indirectamente): cambiar
la clasificación exige una migración explícita — nunca un `UPDATE` de runtime.

## 5. Matriz completa de clasificación (52 tablas)

| table_name | Clasificación | store_id requerido | Writer | Evidencia |
|---|---|---|---|---|
| `profiles` | GLOBAL | No | `supabase/migrations/20240325000000_harden_audit_triggers.sql:11 (trigger, NULL)` | Ciclo de vida de cuentas de usuario a nivel plataforma/organización: trigger audit_profile_changes inserta con store_id NULL literal (20240325000000_harden_audit_triggers.sql:11); 7922 filas NULL reales en BD aislada. |
| `stores` | GLOBAL | No | `supabase/migrations/20240325000000_harden_audit_triggers.sql:129 (audit_store_changes) + src/app/api/stores/[id]/backup/route.ts:120 (TS, NULL)` | Ciclo de vida de tiendas a nivel organización (creación/reset/backup/restore): whitelist original 20260726000001:150; writers TS de backup/restore escriben 'stores' sin store_id (src/app/api/stores/[id]/backup/route.ts:120); 32 filas NULL reales. |
| `system` | GLOBAL | No | `supabase/migrations/20261028100000_cp_catalogo_etapa0_backfill_products_tenant_id.sql:82 (NULL)` | Eventos de plataforma sin entidad de negocio: backfill 20261028100000:82 escribe ('system', NULL); 8 filas NULL reales. |
| `master_products` | GLOBAL | No | `supabase/migrations/20261030143000_cp_catalogo_audit_check_master_products.sql:39` | Identidad de catálogo compartida por la organización: whitelisted en 20261030143000 tras HTTP 400 reproducido en piloto real (ediciones de gobernanza llamaban RPC sin tienda); writers SQL 37. |
| `master_parties` | GLOBAL | No | `supabase/migrations/20261105130100_cp_clasificador_maestro_rpcs.sql:605 (NULL literal)` | Identidad de terceros compartida por la organización: whitelisted en 20261105130000; writer NULL literal en 20261105130100_cp_clasificador_maestro_rpcs.sql:605. |
| `fin_rule_versions` | GLOBAL | No | `supabase/migrations/20261113120600_cp_fin_fix_audit_logs_check.sql:1 (writer v_rule.store_id NULL para reglas globales)` | Versiones de reglas financieras GLOBALES (store_id NULL de la propia regla): whitelisted en 20261113120600 (sin ella no se podía activar/desactivar ninguna regla global); 4 filas NULL reales en aislada. |
| `legal_incidents` | GLOBAL | No | `src/app/api/legal/incidents/route.ts:138` | Reportes de incidentes legales a nivel plataforma: whitelisted en 20261114180500 tras POST /api/legal/incidents → 500 reproducido; TS writer src/app/api/legal/incidents/route.ts:138 sin store_id. |
| `products` | STORE_SCOPED | Sí | `src/server/productos/service.ts:274` | Inventario por tienda (products.store_id NOT NULL desde 20260726000001): 41 writers SQL + TS (src/server/productos/service.ts:274 usa row.store_id); backfill 20260726000001:143. |
| `sales` | STORE_SCOPED | Sí | `supabase/migrations/20260622000004_void_rpcs_op_date.sql:60` | Venta de una tienda: backfill 20260726000001:143. |
| `transactions` | STORE_SCOPED | Sí | `src/app/api/pos/checkout/route.ts:476` | Transacción de una tienda: 100 writers SQL; 87 filas con store en aislada; writers TS usan d.store_id (pos/checkout:476). |
| `receipts` | STORE_SCOPED | Sí | `supabase/migrations/20260127_enhance_audit_logs.sql:315` | Recibo de una tienda (store_id NOT NULL desde 20260726000001): 36 writers. |
| `stock_movements` | STORE_SCOPED | Sí | `supabase/migrations/20260318_harden_audit_logging.sql:45` | Movimiento de stock de una tienda: backfill :143; writers en recepciones/reconciliación. |
| `cash_closures` | STORE_SCOPED | Sí | `src/app/api/cash-closures/declare/route.ts:85` | Cierre de caja de una tienda: trigger trg_audit_cash_closures adjunto; 20 writers SQL + TS declare/open con storeId. |
| `workers` | STORE_SCOPED | Sí | `(sin writer activo inventariado; tabla del backfill 20260726000001:143-145 — enforcement por CHECK)` | Trabajador de una tienda: backfill histórico :143; su ciclo se audita vía worker_salary_rates/commission_payments/payrolls. |
| `commission_payments` | STORE_SCOPED | Sí | `supabase/migrations/20260809000003_v2_18_3_commission_reversal_trigger.sql:58` | Pago de comisión de una tienda: trigger trg_audit_commission_payments adjunto; 3 writers. |
| `production_orders` | STORE_SCOPED | Sí | `supabase/migrations/20260810000002_v2_26_g2_receive_production_output.sql:143` | Orden de producción de una tienda: 21 writers. |
| `transfers` | STORE_SCOPED | Sí | `supabase/migrations/20260215_comprehensive_audit_logging.sql:407` | Transferencia ENTRE tiendas: 18 writers (origin/destination store). |
| `inventory_adjustments` | STORE_SCOPED | Sí | `supabase/migrations/20240801_create_process_inventory_adjustment_function.sql:106` | Ajuste de inventario de una tienda: 5 writers. |
| `ofertas` | STORE_SCOPED | Sí | `(sin writer activo inventariado; tabla del backfill 20260726000001:143-145 — enforcement por CHECK)` | Oferta de una tienda: backfill histórico :143. |
| `store_cost_templates` | STORE_SCOPED | Sí | `(sin writer activo inventariado; tabla del backfill 20260726000001:143-145 — enforcement por CHECK)` | Plantilla de costos de una tienda: backfill histórico :143. |
| `payment_transactions` | STORE_SCOPED | Sí | `supabase/migrations/20260808000010_hotfix_audit_payment_transactions_paid_by.sql:20` | Pago de una transacción de tienda: trigger trg_audit_payment_transactions adjunto; hotfixes 20260808000010/11; 1222 filas con store. |
| `cash_flow_documents` | STORE_SCOPED | Sí | `supabase/migrations/20261021000001_cash_flow_documents.sql:640` | Documento de flujo de caja de una tienda: 14 writers (create_cash_flow_document). |
| `devolutions` | STORE_SCOPED | Sí | `supabase/migrations/20260726000035_v2_12_3_multi_currency.sql:104` | Devolución de una venta de tienda: 21 writers (create_devolution_v2). |
| `fin_entries` | STORE_SCOPED | Sí | `supabase/migrations/20261113120100_cp_fin_partida_doble_motor.sql:1161` | Asiento financiero de una tienda: 6 writers; 8 filas con store. |
| `fin_movements` | STORE_SCOPED | Sí | `supabase/migrations/20261128153300_cp_fin_f4_ledger_append_only.sql:141` | Movimiento financiero de una tienda: 1 writer. |
| `fin_opening_balances` | STORE_SCOPED | Sí | `supabase/migrations/20261113120100_cp_fin_partida_doble_motor.sql:951` | Saldo de apertura de una tienda: 3 writers. |
| `fiscal_closings` | STORE_SCOPED | Sí | `supabase/migrations/20260809000004_v2_18_4_audit_triggers.sql:131` | Cierre fiscal de una tienda: trigger trg_audit_fiscal_closings adjunto; 2 writers. |
| `fiscal_period_closures` | STORE_SCOPED | Sí | `supabase/migrations/20260727000012_v2_12_18_fix_5_residual_is_not_null.sql:315` | Cierre de período fiscal de una tienda: 1 writer. |
| `inventory` | STORE_SCOPED | Sí | `supabase/migrations/20260215_comprehensive_audit_logging.sql:354` | Inventario por tienda: 1 writer (ajustes certificados). |
| `inventory_reservations` | STORE_SCOPED | Sí | `supabase/migrations/20260804000001_v2_13_10_fix_release_expired_reservations_cast.sql:48` | Reserva de inventario de una tienda: 2 writers; expiración 20260803000006. |
| `issue_slips` | STORE_SCOPED | Sí | `supabase/migrations/20260817000001_vale_salida.sql:371` | Vale de salida de una tienda: 9 writers (create_vale_salida). |
| `master_change_proposals` | STORE_SCOPED | Sí | `supabase/migrations/20261028112100_cp_catalogo_rpcs_ciclo_vida.sql:434` | Propuesta de cambio de catálogo con tienda de origen: 3 writers. |
| `material_requests` | STORE_SCOPED | Sí | `supabase/migrations/20261031120000_res11_sc207_solicitud_materiales.sql:439` | Solicitud de materiales de una tienda: 6 writers; 40 filas con store. |
| `party_store_links` | STORE_SCOPED | Sí | `supabase/migrations/20261105130100_cp_clasificador_maestro_rpcs.sql:73` | Vínculo tercero↔tienda: 2 writers. |
| `payrolls` | STORE_SCOPED | Sí | `supabase/migrations/20261112180000_cp_payrolls_sc406.sql:838` | Nómina de una tienda: 12 writers (create/confirm_payroll); 9 filas. |
| `physical_inventories` | STORE_SCOPED | Sí | `supabase/migrations/20261023000000_create_physical_inventory_module.sql:365` | Inventario físico de una tienda: 20 writers. |
| `production_order_items` | STORE_SCOPED | Sí | `supabase/migrations/20260810000003_v2_26_g3_withdraw_production_item.sql:115` | Ítem de orden de producción de una tienda: 8 writers. |
| `purchase_orders` | STORE_SCOPED | Sí | `supabase/migrations/20260627000002_rpc_transaccionales.sql:74` | Orden de compra de una tienda: 7 writers (create_purchase_order). |
| `receipt_items` | STORE_SCOPED | Sí | `supabase/migrations/20260810000020_pr2_migracion_b_schema.sql:503` | Ítem de recibo de una tienda: 2 writers. |
| `received_services` | STORE_SCOPED | Sí | `supabase/migrations/20260809000005_v2_25_g5_create_received_service_v2.sql:103` | Servicio recibido de una tienda: 22 writers; 18 filas. |
| `store_exchange_rates` | STORE_SCOPED | Sí | `src/app/api/store-rates/route.ts:154` | Tasa de cambio de una tienda: TS src/app/api/store-rates/route.ts:154 con storeId; 3 filas. |
| `suppliers` | STORE_SCOPED | Sí | `supabase/migrations/20261126160000_cpbra_r15_supplier_dedup_guard.sql:136` | Proveedor local de una tienda: CASE dinámico 20261124120400:207; create_supplier_local. |
| `customers` | STORE_SCOPED | Sí | `supabase/migrations/20261124120400_cp_ops_enervida_parties_consolidation.sql:207 (CASE dinámico 'suppliers'/'customers')` | Cliente local de una tienda: CASE dinámico 20261124120400:207 (consolidación de terceros Enervida); par semántico de suppliers. |
| `transfer_approval_rules` | STORE_SCOPED | Sí | `supabase/migrations/20260727000012_v2_12_18_fix_5_residual_is_not_null.sql:255` | Regla de aprobación de transferencias por tienda: 1 writer. |
| `user_store_memberships` | STORE_SCOPED | Sí | `supabase/migrations/20260127_enhance_audit_logs.sql:53` | Membresía usuario↔tienda: trigger trg_sec026_membership_audit adjunto; 4 writers; 172 filas con store. |
| `worker_salary_rates` | STORE_SCOPED | Sí | `supabase/migrations/20261112180000_cp_payrolls_sc406.sql:478` | Tarifa salarial de un trabajador de tienda: 2 writers; 6 filas. |
| `z_reports` | STORE_SCOPED | Sí | `supabase/migrations/20260810000002_v2_19_2_z_reports.sql:168` | Reporte Z de una tienda: 4 writers. |
| `bot_interactions` | STORE_SCOPED | Sí | `src/services/bot-service.ts:223` | Interacción del bot de IA en una tienda: TS src/services/bot-service.ts:223 con storeId. |
| `whatsapp_configs` | STORE_SCOPED | Sí | `src/app/api/whatsapp/config/route.ts:57` | Configuración de WhatsApp de una tienda: TS src/app/api/whatsapp/config/route.ts:57 con storeId. |
| `system_metrics` | UNKNOWN | Sí | `src/lib/observability/health-alerts.ts:16 (from('audit_logs').insert con table_name='system_metrics', SIN store_id)` | INSERT falla 23514 bajo la whitelist vigente y el writer traga el error (console.error) — pérdida silenciosa ACTUAL y documentada (caso real del defecto R-20). Clasificación GLOBAL pendiente de decisión expresa del propietario; mientras tanto NO recibe permiso para NULL. |
| `tenants` | UNKNOWN | Sí | `src/app/api/billing/webhook/route.ts:86 (from('audit_logs').insert con table_name='tenants', SIN store_id; evento STRIPE_WEBHOOK)` | INSERT falla 23514 bajo la whitelist vigente sin captura de error — pérdida silenciosa ACTUAL y documentada. Semántica de facturación a nivel organización; clasificación pendiente de decisión expresa del propietario. |
| `user_store_access` | UNKNOWN | Sí | `función latente audit_store_access_changes (20240325000000:210/219) inserta ('user_store_access', SIN columna store_id)` | LATENTE: el trigger trigger_audit_store_access_changes (20260118:68) quedó desadjunto y la tabla user_store_access no existe en el stream actual (fue sustituida por user_store_memberships). Si se re-adjuntara, fallaría 23514 de forma visible. Sin clasificación: no recibe permiso para NULL. |

## 6. Verificación y sondas

- **Batería REAL aislada (matriz 13 de la misión + casos P2 Codex + estáticas, 33 checks):** `scripts/r20/validate-r20.mjs` (BD CostproE2E, nunca producción; guard `assertIsolatedDb()`).
- **Test estático de clasificación (CI):** `src/__tests__/migrations/r20-audit-global-whitelist-migration.test.ts` — compara registro↔SQL (divergencia = fallo).
- **Sonda de regresión:** R-20 en `scripts/quality/risk-scan.mjs` — detecta clasificación abierta, pérdida de la whitelist, divergencia registro↔SQL y ausencia de guards.
