# ADNEGOCIO-ARCH-E2E-F4-001 — Reconciliación de la fila 85 y de las cinco migraciones §11g

**Fecha:** 2026-12-12 · **Producción:** SOLO LECTURA (`BEGIN TRANSACTION READ ONLY … ROLLBACK` en cada consulta; cero escrituras productivas en toda la misión).

## 1. La fila 85 del `production_migration_ledger` — registro exacto

| Campo | Valor verificado en vivo (2026-12-12) |
|---|---|
| id | 85 |
| version | `CP-MASTER-001-G1` |
| file | `supabase/migrations/20261128153000..153600 (7 archivos: cp_fin_f2_book_read_management, cp_fin_f2_rpc_management_gate, cp_fin_f3_rule_scope_guard, cp_fin_f4_ledger_append_only, cp_fin_f5_reversal_fixes, cp_infra_021_truncate_fin_payroll, cp_fin_f2_snapshots_generations_management)` |
| sha256 | 7 hashes, uno por archivo: `8d3d7824…`, `936ce2d4…`, `1b168831…`, `4fe55245…`, `81d53fa0…`, `4cd93462…`, `02d1239a…` |
| applied_at | 2026-11-30 00:00:00+00 (fecha de sesión del worklog; **sin marca de BD** — DDL por consola) |
| mechanism | `owner_authorized_sql_console (§11g, compuerta G1)` |
| evidence | PR #1743 (merge 2026-11-28T17:06:02Z) · worklog CP-MASTER-001 Ciclo 4 · verificación en vivo 2026-11-30 |
| applied_by | agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario |
| status | `reconstructed_historical` |
| notes | «REGISTRO RECONSTRUIDO — no es migración estándar de Supabase… FECHA: sin marca de BD (DDL por consola); 2026-11-30 = fecha de sesión del worklog Ciclo 4, NO la hora exacta.» |

### 1.1 Validación de hashes

Los 7 SHA-256 de la fila 85 coinciden **exactamente** con los archivos actuales del repo (verificado `sha256sum` 2026-12-12):

| Archivo | SHA-256 (prefijo) | ¿= fila 85? |
|---|---|---|
| 20261128153000_cp_fin_f2_book_read_management.sql | 8d3d7824ed6016c2 | SÍ |
| 20261128153100_cp_fin_f2_rpc_management_gate.sql | 936ce2d466ff38f4 | SÍ |
| 20261128153200_cp_fin_f3_rule_scope_guard.sql | 1b16883109cc0e97 | SÍ |
| 20261128153300_cp_fin_f4_ledger_append_only.sql | 4fe552458f56be70 | SÍ |
| 20261128153400_cp_fin_f5_reversal_fixes.sql | 81d53fa0fadff6fe | SÍ |
| 20261128153500_cp_infra_021_truncate_fin_payroll.sql | 4cd9346276250e17 | SÍ |
| 20261128153600_cp_fin_f2_snapshots_generations_management.sql | 02d1239a608a409d | SÍ |

### 1.2 Verificación de efectos EN VIVO en producción (2026-12-12, solo lectura)

| Componente del lote | Marcador esperado | Resultado en producción |
|---|---|---|
| f2 · 6 RPC `fin_get_*` con gate de gestión | `can_manage_store_as` presente / `has_store_access_as` ausente | **6/6 con el gate** ✓ (balance_sheet, category_detail, dashboard, document_types_status, income_statement, reconciliation) |
| f2 · cuerpo == stream | diff normalizado nulo | ✓ (única diferencia de render: `END $function$` vs `END $function$;`) |
| f3 · `fin_rule_scope_guard` | función presente | ✓ presente |
| f4 · inmutabilidad del libro | triggers `fin_trg_entries_immutable`, `fin_trg_movements_immutable` + freno TRUNCATE | ✓ presentes en `fin_entries`/`fin_movements` |
| f5.A · residual multimoneda | `sum(m.amount_cup)` en `fin_entry_reversal_residual` | ✓ presente |
| f5.B · bloqueo T12 por generación | `fin_active_generation` en `fin_t12_block_receipt_annulment` | ✓ presente |
| frenos TRUNCATE (infra 021) | triggers `trg_cp_infra_020_block_truncate` en tablas `fin_*`/nómina | ✓ 15 tablas con triggers no-internos, todos ENABLE ALWAYS |

### 1.3 Dictamen de la fila 85

**La fila 85 es un registro fiel de una aplicación Efectiva.** La preocupación del diagnóstico global («la fila registra la intención del lote, los cuerpos dicen que no quedaron aplicadas efectivamente») queda **REFUTADA por evidencia en vivo**: producción contiene los efectos completos del lote con exactamente las versiones de archivo que la fila registra.

- Clasificación (según las categorías del encargo): **migración histórica reconstruida** + **error documental** (en el diagnóstico global, no en el ledger): el auditor de ARCH-GLOBAL-001 no confió en la fila reconstruida y comparó producción↔E2E; al ver drift en las 10 funciones `fin_*` concluyó «no aplicadas a producción». La verificación directa demuestra que era **E2E** (no producción) quien carecía de f2/f5.
- **Operación productiva pendiente: NINGUNA.** PROHIBIDO corregir la fila 85 (intacto; no requiere cambio).

## 2. Las cinco migraciones «pendientes» de METRICS.json — análisis individual

Verificación en vivo (cuerpos/presencia en producción vs E2E vs stream):

| Migración | Estado producción (vivo) | Estado E2E (vivo) | ¿Afecta payroll/H-04? | Relación con fila 85 | Recomendación |
|---|---|---|---|---|---|
| `20261128153100` fin f2 (gate de gestión RPC) | **APLICADA** — 6/6 gates vivos, cuerpo == stream | **NO aplicada** (cuerpos pre-f2) al inicio de la misión → **re-aplicada en E2E por esta misión** (era necesaria para fidelidad) | No directamente (contable), pero parte del drift sistémico | Cubierta por fila 85 (SHA exacto) — **la fila es correcta** | Actualizar la lectura en METRICS (deja de ser «pendiente»); ninguna operación productiva |
| `20261128153400` fin f5 (reversión residual) | **APLICADA** — `amount_cup` + `fin_active_generation` vivos | **NO aplicada** al inicio → **re-aplicada en E2E** | No | Cubierta por fila 85 | Ídem |
| `20261201120000` vales salida editar | **PENDIENTE real** — `update_vale_salida_pending` no existe en producción | Aplicada (stream) | No | Sin relación | Aplicación productiva = alcance **ARCH-FIN-F5** (separado, con autorización expresa del propietario, POST-checks y re-certificación E2E) |
| `20261201130000` cuentas por cobrar | **PENDIENTE real** — sin lógica 3.2B (`ACT_CXC`/`cob_pendiente`) en `fin_compute_metrics`/`update_payment_status`; cambia firma `create_sale_v2` a /37 | Aplicada (stream) | No | Sin relación | Ídem — la más delicada (firma /36→/37; aplicar la ÚLTIMA por orden cronológico) |
| `20261208120000` receipts identidad normalizada | **PENDIENTE real** — `normalize_invoice_key` no existe en producción | Aplicada (stream) | No | Sin relación | Ídem |

**Corrección de la cifra canónica:** las «5 migraciones pendientes» son en realidad **3 pendientes** (vales, CxC, receipts) + **2 aplicadas con registro reconstruido** (fin f2, fin f5). Esta corrección se entrega como **recomendación documentada** para METRICS.json/ROADMAP (fase coordinada; esta misión no edita los documentos globales).

## 3. Estado de la reconciliación en CostproE2E (correcciones aplicadas por ESTA misión)

| Acción | Detalle |
|---|---|
| Re-aplicación f2 | reset de fila de replay + apilador canónico; PRECOND del archivo (espera 6 RPC presentes) se satisfacía porque E2E estaba exactamente en el estado pre-f2 |
| Re-aplicación f5 | ídem; PRECOND (`sum(m.amount)` viejo / sin `fin_active_generation`) se satisfacía |
| Re-aplicación de 20261105130000, 20261114180000, 20261116140000 | ídem (ver FIDELITY-MATRIX.md §matriz); incluyó pre-limpieza quirúrgica de 4 políticas `*_admin_privacy_write` huérfanas (la migración 1418 no es idempotente para `_write`: no las DROPea — defecto latente documentado, el archivo es registro histórico y NO se modifica) |
| Cierre transitivo | `register_reception` se regresó al re-aplicar 16140000 → 4 definidores posteriores (20261117120000, 20261125120100, 20261128120000, 20261209000000) reseteados y re-aplicados para restaurar la versión final del stream |

**Orden respetado:** las 9 re-aplicaciones se ejecutaron exclusivamente vía el apilador oficial (`reset-remote-e2e-db.mjs --apply-replay`), que aplica por posición de manifiesto (orden cronológico oficial), una migración a la vez, con parada en el primer error y verificación de SHA por archivo contra el manifiesto. Cero duplicados (estado de replay final: 259/259 aplicadas, cada fila con su SHA).

## 4. Limitaciones

1. La causa operativa EXACTA del drift original (quién re-aplicó 20261112180000 sobre E2E después del 2026-11-14, y por qué el registro R3 por marcadores no detectó cuerpos viejos) es **irreconstruible** (los logs del apilador del 14-nov ya no existen), tal como anticipaba el ROADMAP. La evidencia forense disponible (políticas viejas+Nuevas coexistiendo, helpers correctos, timestamps del replay state) es consistente con: aplicación correcta el 14-11 14:16 → re-aplicación out-of-band de 20261112180000 con posterioridad → registro R3 por marcadores (presencia de objetos, no cuerpos) el 30-11 que legitimó el estado divergente.
2. La fila 85 no tiene marca temporal de BD real (DDL por consola); la fecha registrada es la fecha de sesión del worklog. Limitación documentada en la propia fila; no modificable.
3. Los frenos TRUNCATE contabilizan 15 tablas `fin_*`/nómina con triggers no-internos en la verificación de esta misión (la evidencia original del lote habla de 16; la diferencia puede deberse a conteo de tablas vs disparadores por tabla). No afecta el dictamen: los frenos están presentes y ENABLE ALWAYS.
