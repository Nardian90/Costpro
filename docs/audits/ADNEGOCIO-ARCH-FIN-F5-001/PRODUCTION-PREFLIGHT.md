# ADNEGOCIO-ARCH-FIN-F5-001 — Preflight de producción READ-ONLY y plan de aplicación gobernada

**Fecha de ejecución:** 2026-12-12 · **Misión contenedora:** ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001 (Fases 3 y 4) · **Ejecutor:** agente Z.ai bajo encargo del propietario.
**Base de código verificada:** `main` `98f745aa634fcedd8c5aafc53b96688996d1ad34` (post PR #1829, cierre documental R-19).
**Alcance:** reconciliación técnica de las 7 migraciones candidatas §11g con consultas exclusivamente de lectura; propuesta de aplicación gobernada para su autorización. **No se ejecuta ninguna operación productiva en esta misión.**

---

## 0. Declaración de solo lectura (condiciones cumplidas)

| Condición | Estado |
|---|---|
| Mecanismo de consulta | Supabase Management API `POST /v1/projects/<ref>/database/query` (HTTPS) — patrón idéntico al de `scripts/r19/e2e-validate-r19.mjs` del repo (lectura vía plataforma) |
| Sentencias ejecutadas | **Solo SELECT** contra catálogos (`pg_proc`, `pg_indexes`, `pg_trigger`, `information_schema`) y agregaciones de datos (`GROUP BY … HAVING`). Cero DDL, cero DML, cero aplicaciones |
| Producción | `wthkddeleylijmonclxg` — solo lectura |
| CostproE2E | `lguovmvrozxgssupkwpf` — solo lectura en esta misión (las pruebas funcionales de F5 se ejecutarán contra la aislada cuando el plan se autorice) |
| Ledger / funciones / datos | Intactos (verificación post-misión incluida en el worklog) |
| Evidencia cruda sanitizada | `evidence/f5-preflight-20261212.json` + `evidence/f5-e2e-followup-20261212.json` (escaneo de secretos: 0 coincidencias) |

---

## 1. Las 7 migraciones candidatas (archivos y hashes en `main`)

| # | Migración | Archivo | sha256 (prefijo) | Tamaño |
|---|---|---|---|---|
| 1 | `20261201120000` vales de salida | `20261201120000_vales_salida_editar_revision.sql` | `efe2a3c671864207…` | 8,9 KB |
| 2 | `20261201130000` cuentas por cobrar | `20261201130000_cuentas_por_cobrar_ventas.sql` | `7dfa34a9d95f0a7d…` | 133 KB |
| 3 | `20261208120000` receipts identidad normalizada | `20261208120000_receipts_invoice_normalized_identity.sql` | `c324a64a56e62d3d…` | 5,4 KB |
| 4 | `20261209120000` R-08 reconciliación de pagos | `20261209120000_cp_pos002_payment_distribution_reconciliation.sql` | `4ea9c6259bf91c3c…` | 92 KB |
| 5 | `20261211130000` R-09 referencia de transferencia | `20261211130000_cp_pos003_component_transfer_reference.sql` | `c7b59a9fb59f079a…` | 95 KB |
| 6 | `20261212130000` R-16 dedup de clientes | `20261212130000_cp_pro002_customer_dedup_identity.sql` | `61375b827a09e271…` | 7,6 KB |
| 7 | `20261212200000` R-19 bloqueo de precios clerk | `20261212200000_cp_r19_clerk_price_lock.sql` | `09bbea8ebb2622a7…` | 6,8 KB |

Las 7 están presentes en `main` (fusionadas vía PR #1771 —vales+CxC, ADN-OPS-SALES-IMPROVEMENTS-001—, PR #1807 —receipts, cierre R-07— y PR #1814/#1818/#1824/#1828 —R-08/R-09/R-16/R-19—; F4, PR #1821, no añadió archivos de migración al stream: su alcance fue la re-aplicación de cuerpos a la BD aislada). Los SHA-256 coinciden con los registrados en el replay de la BD aislada para las 3 primeras (ver §3).

---

## 2. Estado real del `production_migration_ledger` (producción, 2026-12-12)

| Elemento | Valor verificado en vivo |
|---|---|
| Filas totales | **99** (max id = **103**) |
| Última entrada | Fila **103** — `20261211120000` (ARCH-SEC-D1-D4, `management_api`, `applied`) |
| Fila 102 | `20261210120000` (ARCH-SEC-F2 idempotencia, §11g CP-INFRA-019) — `applied` |
| Fila 101 | `20261210130000` (ARCH-SEC-F3 audit_events) — `applied` |
| Fila 100/99/98 | PTXXX F3/F2/F1 (§11g) — `applied` |
| Fila 97 | `20261209000000` (PILOT-010 register_reception FIX-04) — `applied` |
| Fila 85 | `CP-MASTER-001-G1` — **intacta** (7 archivos `20261128153000..153600`, `owner_authorized_sql_console §11g G1`, `reconstructed_historical`, applied_at 2026-11-30). Coincide byte a byte con la reconciliación de F4 (`docs/audits/ADNEGOCIO-ARCH-E2E-F4-001/MIGRATION-RECONCILIATION.md`) |
| Las 7 candidatas | **NINGUNA tiene fila en el ledger** (0 coincidencias por LIKE por timestamp) |
| `supabase_migrations.schema_migrations` | Existe como **residuo histórico** (última versión registrada: `20260615000003`); ninguna de las 7 está registrada. El mecanismo autoritativo de producción es el ledger §11g, no esta tabla |

**Dictamen del ledger:** la última aplicación gobernada en producción es la de D1-D4 (fila 103). El estado del ledger es consistente con OLA 1 cerrada (F1/F2/F3/D1-D4 aplicadas y verificadas) y con las 7 candidatas **pendientes de aplicación gobernada**.

---

## 3. Reconciliación individual de las 7 candidatas (dictamen)

| Migración | En `main` | En ledger prod | Efecto esperado en producción (verificado en vivo) | En CostproE2E (vivo) | Dictamen |
|---|---|---|---|---|---|
| 1. Vales `20261201120000` | SÍ | NO | `update_vale_salida_pending` **AUSENTE** (0 overloads) | **Aplicada** — fila de replay `posición 242, sha256 efe2a3c6… == main`, función viva | **PENDIENTE real de §11g** |
| 2. CxC `20261201130000` | SÍ | NO | `transactions.payment_status`/`paid_amount` **AUSENTES** · `fin_compute_metrics` sin `cob_pendiente_cup` · `update_payment_status` sin rama `'sale'` · `register_sale_receivable_payment` AUSENTE · `fin_rule_versions` VENTA sin `v-cxc` (0 filas) · `create_sale_v2` firma **/36** | **Aplicada** — fila de replay `posición 243, sha256 7dfa34a9… == main`; columnas/marcadores/regla (2 filas v-cxc) vivos | **PENDIENTE real de §11g** — la más delicada (firma /36→/37 + backfill) |
| 3. Receipts `20261208120000` (R-07) | SÍ | NO | `normalize_invoice_key` **AUSENTE** · índice `idx_receipts_store_invoice_normalized` **AUSENTE** (el exacto `idx_receipts_store_reference_doc` B1 SÍ existe y sigue vivo) | **Aplicada** — fila de replay `posición 252, sha256 c324a64a… == main`; función e índice vivos | **SUPERSEDA PRODUCTIVA por la correctiva `20261213120000`** (decisión del propietario 2026-12-13: identidad = tienda + proveedor + factura normalizada — ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001). NO ejecutar literalmente: su guard agrupa sin proveedor y ABORTARÍA sobre FAC-0009 por diseño. La correctiva (a) conserva este archivo VERBATIM en el stream/replay E2E, (b) provee `normalize_invoice_key` de forma autónoma, (c) RETIRA B1 y el índice sin proveedor, (d) crea `idx_receipts_store_supplier_invoice_normalized` (tienda+proveedor+factura normalizados), (e) re-emite `register_reception` con precheck consciente del proveedor. Conflicto de datos §5 RESUELTO POR DISEÑO: las dos FAC-0009 son legítimas (proveedores distintos) y no se tocan |
| 4. R-08 `20261209120000` | SÍ | NO | Guard `ERR_PAYMENT_DISTRIBUTION_MISMATCH` **AUSENTE** del cuerpo vivo de `create_sale_v2` (producción /36) | Efecto presente en vivo (guard R-08 presente) pero **SIN fila de replay** | **PENDIENTE real de §11g** — dependencia previa: CxC primero |
| 5. R-09 `20261211130000` | SÍ | NO | Guard `ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED` **AUSENTE** del cuerpo vivo de `create_sale_v2` | **NO aplicada de forma persistente** — guard R-09 AUSENTE del cuerpo vivo de E2E (ver §4) | **PENDIENTE real de §11g** — dependencia previa: CxC primero |
| 6. R-16 `20261212130000` | SÍ | NO | `normalize_customer_ci`/`normalize_customer_name` **AUSENTES** · índices `idx_customers_store_ci_local`/`idx_customers_store_name_norm_active` **AUSENTES** | Efecto presente en vivo (funciones e índices presentes) pero **SIN fila de replay** | **PENDIENTE real de §11g** — 0 conflictos de datos detectados |
| 7. R-19 `20261212200000` | SÍ | NO | `catalog_guard_clerk_price_lock` **AUSENTE** · triggers `trg_products_clerk_price_lock`/`trg_product_variants_clerk_price_lock` **AUSENTES** (0 filas en `pg_trigger`) | Efecto presente en vivo (función + triggers presentes) pero **SIN fila de replay** | **PENDIENTE real de §11g** — aditiva, 0 riesgo de datos |

**Conclusión:** las 7 requieren aplicación gobernada §11g. Ninguna está aplicada en producción, ninguna figura en el ledger. La cifra canónica correcta a fecha 2026-12-12 es **7 candidatas §11g** (3 del diagnóstico original + 4 fusionadas después de F4), que sustituye tanto a la cifra «5» del 2026-12-09 como a la «3» recomendada por F4 antes de las fusiones R-08/R-09/R-16/R-19.

**Actualización 2026-12-13 (ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001):** el conjunto sigue siendo **7 pasos de aplicación productiva**, con UNA sustitución interna: el paso de receipts `20261208120000` queda **supersedeado** por la **correctiva `20261213120000`** (misma funcionalidad normalizadora, ahora consciente del proveedor según decisión del propietario; ver §3 fila 3, §5 y §7.1-A2). La histórica permanece en el stream y en el replay E2E (fila 252) — no se ejecuta literalmente en producción. La correctiva es autónoma (provee `normalize_invoice_key`, retira B1 y el índice R-07, crea el índice final por tienda+proveedor+factura y re-emite `register_reception` con precheck consciente del proveedor).

### 3.1 Cadena de firma de `create_sale_v2` (objetivo de la cadena de ventas)

| Entorno | Firma | `p_transfer_pending` | Guard R-08 | Guard R-09 | §13.8/§13.8b |
|---|---|---|---|---|---|
| **Producción (vivo)** | **/36** | NO | NO | NO | NO |
| **CostproE2E (vivo)** | /37 | SÍ | SÍ | **NO** (ver §4) | §13.8 sí, §13.8b NO |
| **`main` (stream, última re-emisión = `20261211130000`)** | **/37** | SÍ | SÍ | SÍ | §13.8 + §13.8b |

La firma `/37` y **ambos** guards (R-08 + R-09) son el objetivo del stream; R-16 y R-19 (posteriores) no re-emiten `create_sale_v2`. Para alcanzar ese estado, producción debe recibir: CxC (crea /37 y elimina /36) → R-08 (añade §13.8) → R-09 (añade §13.8b conservando §13.8).

---

## 4. Hallazgo del preflight: desincronización de CostproE2E con el stream tras las validaciones R-08/R-16/R-19

**Descripción:** el cuerpo vivo de `create_sale_v2` en la BD aislada corresponde al estado **post-R-08 pero pre-R-09** (guard R-08 presente, guard R-09 ausente), y las 4 migraciones recientes (R-08, R-09, R-16, R-19) **no tienen filas en `e2e_infra.e2e_migrations_replay_state`** (la última fila registrada es la posición 259 = `20261211120000` D1-D4; total 276 filas / 271 aplicadas / 5 históricas no-aplicadas de baseline).

**Lectura:** las validaciones de R-08, R-16 y R-19 aplicaron sus efectos a la BD aislada de forma persistente (guard/funciones/índices/trigger vivos) sin registrar la fila de replay correspondiente; la validación de R-09 (batería 11/11 con `BEGIN…ROLLBACK`) no dejó efecto persistente. El estado «cero drift no declarado» certificado por F4 era correcto a su cierre y quedó **desfasado** por estas aplicaciones posteriores sin registro.

**Consecuencia técnica:** el gate de fidelidad FULL (`scripts/e2e/verify-e2e-fidelity.mjs`, F1 cuerpos) detectaría hoy drift E2E↔stream en `create_sale_v2` no cubierto por las 12 divergencias declaradas.

**Actualización 2026-12-13 (ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001):** las divergencias solo-E2E de R-16/R-19 (`normalize_customer_ci/name`, `catalog_guard_clerk_price_lock`) y las de la correctiva R-07 (`normalize_supplier_key`, cuerpo de `register_reception`) quedaron DECLARADAS en `verify-e2e-fidelity.mjs` con su razón — el gate FULL re-ejecutado da **7/7 PASS** (673 idénticas + 17 declaradas). La aplicación de la correctiva en la aislada (batería 31/31) tampoco registró fila de replay: la re-sincronización por el apilador canónico que planifica F5 la cubrirá (la correctiva es posición 264 del manifiesto).

**Remediación (dentro de F5, obligatoria antes de re-certificar):** re-sincronización de la aislada por el **apilador canónico** (`reset-remote-e2e-db.mjs --apply-replay`): reset de filas + re-aplicación de las 4 migraciones recientes en orden de manifiesto, que restaura el cuerpo final del stream (R-09 con §13.8 + §13.8b) y deja cada fila de replay con su SHA. Después, re-ejecutar `verify-e2e-fidelity.mjs` (FULL 7/7 esperado con las divergencias declaradas) y la suite E2E completa contra la aislada.

**Nota adicional:** el `public.production_migration_ledger` presente en la aislada es una copia parcial histórica (8 filas, max id 58, nov-2026) del periodo del baseline; no es autoritativo para E2E — la autoridad de la aislada es `e2e_infra.e2e_migrations_replay_state`.

---

## 5. Conflictos de datos que condicionan una aplicación segura (producción, solo lectura)

| Migración | Chequeo de conflictos | Resultado | Acción requerida |
|---|---|---|---|
| 3. Receipts `20261208120000` (R-07, SUPERSEDA por `20261213120000`) | Colisiones bajo clave normalizada `upper(regexp_replace(btrim(reference_doc),'\s+',' ','g'))` por tienda | **1 grupo:** tienda `5e6fe821-5465-48b1-b3f1-3aa3182edc38`, clave `FAC-0009`, **2 recibos** (`FAC-0009` de Tienda Pueblo + `Fac-0009` de Juan Carlos — proveedores DISTINTOS) | **RESUELTO POR DISEÑO (2026-12-13, decisión del propietario — ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001):** la identidad pasa a ser tienda + proveedor + factura normalizada, bajo la cual ambas recepciones son legítimas y NO se tocan. Verificado en vivo: 0 grupos de conflicto bajo la clave final. El paso productivo de receipts es la CORRECTIVA `20261213120000` (guard `ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS` agrupa CON proveedor), no la histórica literal |
| 6. R-16 `20261212130000` | Colisiones por `ci` normalizada (locales activos) | **0 grupos** (1 cliente local activo en producción) | Ninguna — aplicación limpia |
| 1. Vales `20261201120000` | Vales en estado `pending` | **0 vales** en `pending` | Ninguna — RPC aditiva sin riesgo de datos |
| 2. CxC `20261201130000` | Volumen del backfill (DML controlado) | Backfill tocará **1.072 transacciones** (paid_amount/payment_status); `payment_transactions ref_type='sale'`: **1.134**; insertará la regla VENTA v2 (v-cxc/v-pay-cxc) en `fin_rule_versions` (hoy 0 filas) | Ventana de mantenimiento + POST-checks contables obligatorios (§7.2) |
| 4/5. R-08/R-09 | Conflicto de firma, no de datos | Sin conflicto de datos; dependencia de orden (§6) | Aplicar CxC primero |
| 7. R-19 | Triggers aditivos | Sin riesgo de datos | Ninguna |

**Volumetría de referencia (producción):** receipts con `reference_doc` no vacío: **109** · clientes locales activos: **1** · issue_slips pending: **0** · transacciones: **1.072** · payment_transactions de venta: **1.134**. Escala pequeña → índices instantáneos, backfill acotado.

---

## 6. Dependencias y orden de aplicación

1. **CxC (`20261201130000`) es dependencia previa obligatoria de R-08 y R-09.** Razón técnica: en producción vive `create_sale_v2` /36. La migración R-08 ejecuta `DROP FUNCTION IF EXISTS create_sale_v2(<37 args>)` — no-op sobre una BD /36 — y luego `CREATE OR REPLACE` con firma /37, lo que crearía un **OVERLOAD** (caso documentado `20261018000001`, advertido en el propio archivo de CxC §2). CxC cambia la firma de /36 a /37 gestionando el reemplazo; solo entonces R-08/R-09 re-emiten sobre la firma correcta.
2. **Orden cronológico del stream satisface todas las dependencias:** vales (120000) → CxC (130000) → receipts (08120000) → R-08 (09120000) → R-09 (11130000) → R-16 (12130000) → R-19 (12200000).
3. Receipts, R-16 y R-19 son independientes entre sí y del resto (objetos distintos, no tocan `create_sale_v2`); vales igual (RPC aditiva).
4. **No** alterar el orden CxC → R-08 → R-09 (regla del registro de riesgos para VERIFIED de R-08/R-09).

---

## 7. PLAN DE APLICACIÓN GOBERNADA §11g — PROPUESTA (NO EJECUTAR sin autorización expresa del propietario)

**Principios:** cada migración es un paso individual auditable con PRE/POST propios; se agrupan en tandas lógicas por riesgo, nunca en un único bloque indiscriminado; producción solo se toca en las ventanas autorizadas; CostproE2E se re-sincroniza y re-certifica antes de la tanda financiera y al cierre.

### 7.0 Precondiciones globales (antes de cualquier tanda)

1. ~~**Resolución del conflicto FAC-0009** (§5)~~ — **RESUELTA POR DISEÑO el 2026-12-13** (decisión del propietario, ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001): la identidad de factura es tienda + proveedor + número normalizado y las dos recepciones históricas son legítimas — no se unifican ni se anulan. La tanda de receipts pasa a usar la CORRECTIVA `20261213120000` (paso A2).
2. **Respaldo verificable** de producción (procedimiento existente del propietario: volcado lógico + cifrado; fuera del alcance de este plan la ejecución del respaldo en sí).
3. **PRE global snapshot (solo lectura):** conteos de `fin_entries`/`fin_movements`, `transactions`, `payment_transactions` (ref_type='sale'), `receipts` con reference_doc, `customers` locales activos, cuerpo/firma de `create_sale_v2` (sha del `pg_get_functiondef`), `fin_rule_versions` VENTA (versión máxima). Guardar como evidencia PRE.
4. **Re-sincronización de CostproE2E** (hallazgo §4) por el apilador canónico: reset de filas de replay de las 4 recientes + `--apply-replay` (una a una, parada en primer error, verificación SHA) → estado E2E = stream final (R-09 §13.8b vivo) + filas de replay completas. Después: `verify-e2e-fidelity.mjs --mode=full` **7/7** y suite E2E de regresión de la aislada (fumador del workflow + payroll-fidelity) **PASS** con higiene net delta = 0.
5. Confirmación de que no hay PRs abiertos que toquen migraciones (ventana quieta).

### 7.1 Tanda A — capa de datos aditiva (4 migraciones; pasos individuales en la misma ventana)

**Cada paso:** PRE → aplicación por Management API §11g → POST → fila de ledger §11g.

| Paso | Migración | PRE específico | POST específico |
|---|---|---|---|
| A1 | Vales `20261201120000` | `update_vale_salida_pending` ausente (ya verificado); 0 vales pending | Función presente (1 overload, firma `(uuid,jsonb,uuid,text,uuid)`); `EXECUTE` solo authenticated+service_role; PostgREST anon sin EXECUTE. Prueba funcional **en E2E** de edición de un vale pending (no en producción) |
| A2 | Receipts — **CORRECTIVA `20261213120000`** (supersede productiva de `20261208120000`; decisión del propietario 2026-12-13) | Re-chequeo de colisiones bajo la clave FINAL (tienda + proveedor normalizado + factura normalizada) = **0 grupos** (verificado 2026-12-13); FAC-0009 históricas INTACTAS (no requieren resolución) | `normalize_invoice_key` + `normalize_supplier_key` presentes (IMMUTABLE); `idx_receipts_store_reference_doc` (B1) y `idx_receipts_store_invoice_normalized` (R-07) RETIRADOS; `idx_receipts_store_supplier_invoice_normalized` UNIQUE presente; `register_reception` re-emitida con precheck consciente del proveedor (firma /11 única, ACL espejo); verificación interna fail-closed de la propia migración. Batería de referencia 31/31 en E2E (`scripts/e2e/r07-supplier-invoice-battery-e2e.mjs`). **NO aplicar `20261208120000` literalmente** (guard sin proveedor abortaría sobre FAC-0009; el archivo se conserva solo por integridad del stream/replay) |
| A3 | R-16 `20261212130000` | Colisiones por ci normalizada = 0 (re-chequeo en vivo) | `normalize_customer_ci`/`normalize_customer_name` presentes; `idx_customers_store_ci_local` UNIQUE parcial presente; `idx_customers_store_name_norm_active` presente; alta duplicada rechazada (validación en E2E con la batería 13/13 de referencia) |
| A4 | R-19 `20261212200000` | `catalog_guard_clerk_price_lock` ausente (verificado) | Función presente; triggers en `products` y `product_variants` presentes (BEFORE UPDATE); `create_sale_v2` intacto; batería de referencia 29/29 re-validada en E2E |

### 7.2 Tanda B — CxC `20261201130000` (paso aislado, el más delicado)

- **PRE:** firma viva `/36` confirmada; `fin_rule_versions` VENTA sin v-cxc; columnas ausentes; snapshot de conteos financieros (fin_entries/fin_movements por evento) ya capturado en 7.0-3.
- **Aplicación:** migración completa en una sola transacción interna (BEGIN/COMMIT del archivo).
- **POST (obligatorios):**
  1. Columnas `payment_status`/`paid_amount` presentes con CHECK; backfill verificado: `count(*)` de transacciones = 1.072 y `payment_status='paid'` = 1.072 (históricas I1b); `paid_amount` de una muestra reconciliada contra Σ`payment_transactions`.
  2. `create_sale_v2` viva = **/37** con `p_transfer_pending` y **cero overloads** (pg_proc: 1 fila).
  3. `fin_compute_metrics` con `cob_pendiente_cup`; `update_payment_status` con rama `'sale'`; `register_sale_receivable_payment` presente.
  4. `fin_rule_versions` VENTA v2 presente (con `v-cxc` y `v-pay-cxc`), versión = max+1, estado correcto.
  5. **Integridad contable:** conteos de `fin_entries`/`fin_movements` SIN cambios netos no esperados (la migración no contabiliza retroactivamente: ventas históricas computan `cob_pendiente_cup = 0` → asiento idéntico al vigente); venta de control **en E2E** (no producción) verificando el asiento con imputación ACT_CXC.
  6. Prueba de humo productiva de solo lectura: una consulta de reporte financiero existente (p. ej. balance) sin errores.
- **Fila de ledger §11g** con mecanismo `owner_authorized_management_api (§11g)`.

### 7.3 Tanda C — re-emisiones de `create_sale_v2`: R-08 y R-09 (orden estricto)

| Paso | Migración | PRE | POST |
|---|---|---|---|
| C1 | R-08 `20261209120000` | Firma viva = /37 (post CxC); §13.8 ausente | `create_sale_v2` viva: **/37 + guard `ERR_PAYMENT_DISTRIBUTION_MISMATCH`** (bloque §13.8 «RECONCILIACIÓN SERVER-SIDE») ANTES de escrituras; firma /37 única (0 overloads); ACL espejo sin ampliación; batería de referencia 10/10 en E2E |
| C2 | R-09 `20261211130000` | §13.8 presente (de C1); §13.8b ausente | `create_sale_v2` viva: **/37 + AMBOS guards** (§13.8 + §13.8b `ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED`); firma /37 única; batería 11/11 en E2E |

**Garantía CxC→R-08/R-09:** la tanda C tiene como precondición explícita (PRE de C1) que la firma viva de producción sea /37; si CxC no se aplicó, C1 se detiene ANTES de ejecutar nada (el PRE falla, no la migración). Esto impide por construcción el escenario de overload documentado.

### 7.4 Reconciliación final y certificación (después de la tanda C)

1. **Ledger §11g:** 7 filas nuevas (una por migración, con sha256, mecanismo, evidencia y status `applied`); re-chequeo de fila 85 intacta.
2. **Reconciliación de firmas:** `create_sale_v2` producción == stream (/37 + ambos guards) → el drift documentado en `ci-gate-allowlist.json` se retira en el PR correspondiente.
3. **Re-export del contract-surface** (patrón PTXXX-001) y re-validación de los gates estáticos.
4. **Verificación E2E completa contra la aislada re-sincronizada** (7.0-4) y `verify-e2e-fidelity.mjs` FULL 7/7.
5. **Sondas read-only en producción:** los objetos POST de cada tanda re-consultados en vivo y archivados como evidencia §11g.
6. **Estado de riesgos:** con la aplicación y verificación completas, R-07 (por la CORRECTIVA `20261213120000`)/R-08/R-09/R-16/R-19 pasan de SOLVED a VERIFIED según el modelo §4 del registro (transición pre-acordada; PR documental de cierre separado, MD+JSON mismo commit). **Mecanismo de supersede §11g (documentado):** la fila del ledger para el paso A2 registrará la versión `20261213120000` con nota explícita de que supersede la aplicación productiva de `20261208120000` (histórica conservada en el stream para integridad del replay E2E; nunca ejecutada literalmente en producción). `ledger-sync-check.mjs` no tiene sonda de efectos para `20261208120000` (verificado), por lo que no generará falsos `PENDIENTE_DE_REGISTRAR`; los efectos verificados en el POST de A2 (funciones + índice final) provienen TODOS de la correctiva.

### 7.5 Rollback / recuperación por cambio

| Cambio | Rollback compatible |
|---|---|
| Vales (A1) | `DROP FUNCTION public.update_vale_salida_pending(...)` — RPC aditiva, sin datos; reversión inmediata |
| Receipts (A2 — correctiva `20261213120000`) | `DROP INDEX idx_receipts_store_supplier_invoice_normalized; DROP FUNCTION normalize_supplier_key(text);` + restaurar el cuerpo de `register_reception` de `20261209000000` + recrear `idx_receipts_store_reference_doc` (B1) y `idx_receipts_store_invoice_normalized` (R-07) (DOWN documentado en el encabezado del archivo y ejercitado en la batería E2E: restaura el PRE exacto) — no toca filas; **nota:** recrear el índice R-07 exige antes eliminar las recepciones que colisionen bajo su clave sin proveedor (caso FAC-0009) — el rollback se probó en la aislada con el par eliminado |
| R-16 (A3) | DROP de índices y funciones normalize (DOWN documentado) — no toca filas |
| R-19 (A4) | `DROP TRIGGER` en ambas tablas + `DROP FUNCTION catalog_guard_clerk_price_lock()` — no toca filas |
| CxC (B) | El backfill es idempotente (re-ejecutable); los efectos DDL son `CREATE OR REPLACE`/`ADD COLUMN IF NOT EXISTS`. Recuperación: restaurar el respaldo 7.0-2 solo si el propietario decide revertir la funcionalidad completa; la reversión quirúrgica de columnas/regla NO se recomienda sin análisis contable |
| R-08/R-09 (C) | Re-emisión de `create_sale_v2` desde el cuerpo inmediatamente anterior (el stream conserva las versiones; la re-emisión es `CREATE OR REPLACE` sobre la misma firma /37) — sin datos afectados |

Regla general: **primero intento de reversión quirúrgica (DROP de objetos aditivos) y solo con fallo transaccional el respaldo completo**; cada aborto queda documentado con su error exacto antes de cualquier reintento.

### 7.6 Qué NO hace este plan

- No re-certifica la suite completa 252/252 sin razón técnica (la de F4 sigue válida para su alcance; se ejecuta la de regresión de la aislada re-sincronizada).
- No toca `RISK-REGISTER.md`/`risk-register.json` durante la aplicación (el paso a VERIFIED es PR documental separado posterior).
- No inicia F6/F7 ni ningún gateway (secuencia posterior del roadmap).

---

## 8. Qué está listo para §11g

### 8.1 Registro histórico — estado a la entrega de la misión original (2026-12-12)

> Conservado como evidencia histórica del estado de entrega del expediente F5 original (ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001, fases 3 y 4). Las menciones de FAC-0009 como pendiente reflejan el estado del 2026-12-12 y quedaron resueltas por diseño el 2026-12-13 (ver §8.2); no representan el estado actual.

- ✅ Preflight READ-ONLY de producción y de la aislada con evidencia en vivo (este expediente).
- ✅ Las 7 migraciones identificadas, con hashes, efectos esperados verificados y estado individual dictaminado.
- ✅ Dependencias y orden resueltos (CxC → R-08 → R-09; resto independiente).
- ✅ Conflictos de datos evaluados: solo 1 (FAC-0009), con la acción de resolución identificada.
- ✅ Plan de aplicación gobernada completo (PRE/POST por migración, rollback por cambio, evidencia §11g).
- ⏳ Pendiente de la autorización del propietario: resolución FAC-0009, respaldo y ejecución de las tandas.
- ⏳ Pendiente (dentro de F5): re-sincronización de la aislada (hallazgo §4) y re-certificación de fidelidad.

### 8.2 Actualización 2026-12-13 (estado tras la fusión de ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001 — PRs #1832/#1833; incorporada al expediente por ADNEGOCIO-F5-DOCUMENTATION-CONSISTENCY-001)

- ✅ **FAC-0009 resuelto POR DISEÑO — identidad definitiva: tienda + proveedor normalizado + factura normalizada** (decisión del propietario, 2026-12-13). Las dos recepciones FAC-0009 (Tienda Pueblo y Juan Carlos, misma tienda) son legítimas por pertenecer a proveedores diferentes: **no hay que borrarlas, fusionarlas, anularlas, renombrarlas ni modificarlas**.
- ✅ **Conflictos bajo la identidad definitiva: 0** (diagnóstico READ-ONLY del 2026-12-13; también 0 filas con identidad indeterminada). El «conflicto» del registro histórico §8.1 era un artefacto de la clave sin proveedor.
- ✅ El paso productivo A2 utiliza **exclusivamente `20261213120000_receipts_supplier_invoice_identity_correction.sql`** (correctiva; ver §7.1-A2).
- ✅ La migración histórica `20261208120000` **permanece intacta en el stream** (integridad del replay E2E, fila 252) y **no debe ejecutarse literalmente en producción** (su guard sin proveedor abortaría sobre FAC-0009 por diseño; supersede §11g — §3, §5, §7.4-6).
- ⏳ Continúan pendientes: el **respaldo verificable**, la **autorización expresa del propietario** y la **ejecución gobernada de las tandas §11g** (§7). R-07 permanece en SOLVED y NO pasa a VERIFIED hasta la aplicación y verificación productiva §11g de la correctiva (paso A2).
- ⏳ Pendiente (dentro de F5, sin cambio): re-sincronización de la aislada (hallazgo §4) y re-certificación de fidelidad.

## 9. Limitaciones

1. El conteo de conflictos de receipts/customers es la lectura del 2026-12-12; debe re-consultarse en el PRE inmediato de cada tanda (los datos vivos pueden cambiar).
2. La verificación de cuerpos se hizo por marcadores semánticos (presencia de strings de guards, columnas, índices) y firma — la comparación hash completa cuerpo-a-cuerpo queda para el gate de fidelidad FULL post-aplicación.
3. `supabase_migrations.schema_migrations` de producción no refleja el mecanismo real (residuo histórico); toda lectura de estado se hace contra el ledger §11g.
4. Este documento NO autoriza por sí mismo ninguna aplicación: la autorización es expresa y previa del propietario (§7).
