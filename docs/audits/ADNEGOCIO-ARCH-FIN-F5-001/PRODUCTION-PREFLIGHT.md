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
4. **Re-sincronización de CostproE2E** (hallazgo §4) por el apilador canónico: reset de filas de replay de las 4 recientes + `--apply-replay` (una a una, parada en primer error, verificación SHA) → estado E2E = stream final (R-09 §13.8b vivo) + filas de replay completas. Después: `verify-e2e-fidelity.mjs --mode=full` **7/7** y suite E2E de regresión de la aislada (fumador del workflow + payroll-fidelity) **PASS** con higiene net delta = 0. **Nota (2026-12-14, puerta de seguridad §11g):** el gate FULL había quedado en 6/7 porque la validación R-21 aplicó a la aislada los cuerpos de `get_cash_shift_expected`/`get_worker_commission_summary` sin declarar la divergencia; la declaración fue corregida por ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001 (§10.5) y el FULL re-ejecutado da **7/7** (671 idénticas + 19 declaradas). La re-sincronización en sí sigue siendo paso obligatorio previo a la tanda financiera.
5. Confirmación de que no hay PRs abiertos que toquen migraciones (ventana quieta).

### 7.1 Tanda A — capa de datos aditiva (4 migraciones; pasos individuales en la misma ventana)

**Cada paso:** PRE → aplicación por Management API §11g → POST → fila de ledger §11g.

| Paso | Migración | PRE específico | POST específico |
|---|---|---|---|
| A1 | Vales `20261201120000` | `update_vale_salida_pending` ausente (ya verificado); 0 vales pending | Función presente (1 overload, firma `(uuid,jsonb,uuid,text,uuid)`); `EXECUTE` solo authenticated+service_role; PostgREST anon sin EXECUTE. Prueba funcional **en E2E** de edición de un vale pending (no en producción) |
| A2 | Receipts — **CORRECTIVA `20261213120000`** (supersede productiva de `20261208120000`; decisión del propietario 2026-12-13) | Re-chequeo de colisiones bajo la clave FINAL (tienda + proveedor normalizado + factura normalizada) = **0 grupos** (verificado 2026-12-13 y re-verificado 2026-12-14 — §10.6); FAC-0009 históricas INTACTAS (no requieren resolución) | `normalize_invoice_key` + `normalize_supplier_key` presentes (IMMUTABLE); `idx_receipts_store_reference_doc` (B1) y `idx_receipts_store_invoice_normalized` (R-07) RETIRADOS; `idx_receipts_store_supplier_invoice_normalized` UNIQUE presente; `register_reception` re-emitida con precheck consciente del proveedor (firma /11 única, ACL espejo); verificación interna fail-closed de la propia migración. Batería de referencia 31/31 en E2E (`scripts/e2e/r07-supplier-invoice-battery-e2e.mjs`). **NO aplicar `20261208120000` literalmente** (guard sin proveedor abortaría sobre FAC-0009; el archivo se conserva solo por integridad del stream/replay) |
| A2b | Receipts — **constraint proveedor exigido con factura `20261214150000`** (protección de capa de datos añadida por ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001; PR #1839 fusionado) | 0 filas violadoras verificadas READ-ONLY en producción y E2E (109/109 con factura y proveedor no vacío); correctiva A2 aplicada o no — el paso es autónomo | Constraint CHECK `receipts_supplier_required_with_invoice` presente y validada: recepción con `reference_doc` con contenido exige `btrim(COALESCE(supplier,'')) <> ''` (INSERT y UPDATE); recepciones sin factura no afectadas; batería 22/22 en E2E (`scripts/e2e/s11g-supplier-protection-battery-e2e.mjs`) |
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
| Receipts (A2 — correctiva `20261213120000`) | **Recuperación = forward-fix (§10.3): NO restaurar el índice R-07 ni B1.** El DOWN documentado del archivo restaura el PRE exacto pero **exige eliminar las recepciones que colisionen bajo la clave sin proveedor (caso FAC-0009)** — verificado en producción 2026-12-14: el par FAC-0009 sigue vivo y colisiona bajo la clave sin proveedor (1 grupo), por lo que la restauración literal del PRE **no puede ejecutarse en producción sin destruir las dos recepciones legítimas** (prohibido por decisión del propietario). El rollback se probó en la aislada SOLO tras eliminar el par del experimento. Tras el commit, la recuperación segura es corrección hacia delante conservando la identidad tienda+proveedor+factura (§10.3) |
| Receipts (A2b — constraint `20261214150000`) | `ALTER TABLE public.receipts DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;` — reversión quirúrgica inmediata, cero datos (DOWN documentado del archivo; ejercitado en la batería 22/22) |
| R-16 (A3) | DROP de índices y funciones normalize (DOWN documentado) — no toca filas |
| R-19 (A4) | `DROP TRIGGER` en ambas tablas + `DROP FUNCTION catalog_guard_clerk_price_lock()` — no toca filas |
| CxC (B) | El backfill es idempotente (re-ejecutable); los efectos DDL son `CREATE OR REPLACE`/`ADD COLUMN IF NOT EXISTS`. Recuperación: restaurar el respaldo 7.0-2 solo si el propietario decide revertir la funcionalidad completa; la reversión quirúrgica de columnas/regla NO se recomienda sin análisis contable |
| R-08/R-09 (C) | Re-emisión de `create_sale_v2` desde el cuerpo inmediatamente anterior (el stream conserva las versiones; la re-emisión es `CREATE OR REPLACE` sobre la misma firma /37) — sin datos afectados |

Regla general: **primero intento de reversión quirúrgica (DROP de objetos aditivos) y solo con fallo transaccional el respaldo completo**; cada aborto queda documentado con su error exacto antes de cualquier reintento. **Excepción A2 (doctrina de la puerta de seguridad §11g):** su reversión no es quirúrgica ni segura — la recuperación post-commit es exclusivamente forward-fix (§10.3); la restauración del respaldo queda como último recurso bajo decisión expresa del propietario.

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

---

## 10. PUERTA DE SEGURIDAD §11g — DICTAMEN GO/NO-GO (ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001, 2026-12-14)

**Base del dictamen:** `main` `ad171fa807` (post PR #1838). Verificación en vivo de producción **exclusivamente READ-ONLY** (`scripts/s11g-safety-gate-prod-audit.mjs`, evidencia `evidence/s11g-safety-gate-prod-20261214.json`) y de la BD aislada (`scripts/e2e/s11g-atomicity-probe-e2e.mjs`, evidencia `evidence/s11g-atomicity-probe-e2e-20261214.json`; batería de protección de proveedor en `ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001/evidence/supplier-protection-battery-e2e.json`). SHAs de las 7 candidatas re-verificados idénticos a §1 (efe2a3c6…, 7dfa34a9…, 6b2cb72d…, 4ea9c625…, c7b59a9f…, 61375b82…, 09bbea8e…). Fusiones verificadas por API: #1832 (`b3c43392a`), #1833 (`efc10f5cc`), #1836 (`43245e8e9`).

### 10.1 Tabla individual GO/NO-GO

| Paso | Operación | Migración (sha256 prefijo) | Estado producción (verificado 2026-12-14) | Dictamen | Dependencias / condiciones |
|---|---|---|---|---|---|
| A1 | Vales | `20261201120000` (`efe2a3c6…`) | `update_vale_salida_pending` AUSENTE; 0 vales pending | **GO** | Independiente; RPC aditiva |
| A2 | Recepciones (correctiva R-07) | `20261213120000` (`6b2cb72d…`) | B1 vivo; funciones normalizadoras AUSENTES; **0 conflictos bajo clave final; par FAC-0009 INTACTO** (Tienda Pueblo `FAC-0009` + Juan Carlos `Fac-0009`, ambas `active`); **1 grupo de colisión bajo la clave R-07 sin proveedor** (artefacto del índice antiguo — razón por la que no puede reconstruirse) | **GO** | FAC-0009 no se toca; guard fail-closed aborta sin estado parcial (§10.2) |
| A2b | Recepciones (proveedor exigido con factura) | `20261214150000` (`b8da6efb…`, PR #1839) | `supplier` nullable sin CHECK en `receipts`; RLS INSERT permite encargado/superadmin; **0/109 violadoras** | **GO** (PR #1839 FUSIONADO el 2026-12-14, merge `6144e35b1`; migración ya en `main`/stream) | Autónomo respecto de A2; cierra GAP-RPC ('   ') y GAP-INSERT (NULL/''/'   ') verificados en E2E (§10.4) |
| A3 | R-16 (dedup clientes) | `20261212130000` (`61375b82…`) | `normalize_customer_ci` AUSENTE; índices AUSENTES; 1 cliente local activo; 0 colisiones ci | **GO** | Independiente |
| A4 | R-19 (clerk price lock) | `20261212200000` (`09bbea8e…`) | Función y triggers AUSENTES; aditiva, cero datos | **GO** | Independiente |
| B | CxC (backfill + firma /37) | `20261201130000` (`7dfa34a9…`) | Columnas `payment_status`/`paid_amount` AUSENTES; regla v-cxc 0 filas; `create_sale_v2` = **/36** sin `p_transfer_pending` | **GO** | Ventana de mantenimiento; respaldo 7.0-2 ejecutado antes; backfill 1.072 transacciones + 1.134 payment_transactions; POST contables obligatorios (§7.2) |
| C1 | R-08 (conciliación pagos) | `20261209120000` (`4ea9c625…`) | Guard `ERR_PAYMENT_DISTRIBUTION_MISMATCH` AUSENTE de /36 | **GO** | **Estrictamente tras B** (PRE exige firma /37 viva; el PRE falla —no la migración— si B no se aplicó) |
| C2 | R-09 (referencia transferencia) | `20261211130000` (`c7b59a9f…`) | Guard `ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED` AUSENTE | **GO** | **Estrictamente tras C1** (PRE exige §13.8 presente) |

**Nota de alcance:** `20261213140000` (R-21 SEC-002 LOTE 1, PR #1835) también está en `main` sin fila en el ledger → es una **8ª candidata §11g**, pero **NO forma parte del plan F5** (aplicación gobernada por la misión R-21, su propio expediente). No se dictamina aquí.

### 10.2 Escenario A — fallo durante la aplicación (antes del commit): ATOMICIDAD VERIFICADA

El mecanismo real §11g (`scripts/apply-migration.mjs` y el patrón `archsec-*-apply-prod.mjs`: `POST /v1/projects/<ref>/database/query` con el archivo completo como UN solo string multi-sentencia) fue **sondado empíricamente en la BD aislada** (no asumido):

- **P1** string multi-sentencia cuya última sentencia falla → HTTP 400.
- **P2** tras el fallo, nada persistió (la tabla creada antes del error NO existe) → **transacción implícita única revertida**.
- **P3** fallo INTERMEDIO (sentencia 2 de 4): ni la tabla previa ni la posterior persistieron → **reversión total**.
- **P4** envoltura explícita `BEGIN…COMMIT` también revierte todo (recomendada como defensa adicional en el runbook).

**Consecuencia operativa:** cualquier guard fail-closed (p. ej. `ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS` de A2, `ERR_SUPPLIER_REQUIRED_WITH_INVOICE_VERIFY` de A2b) o verificación interna que aborte a mitad del archivo **no puede dejar estado parcial**: el estado vuelve al PRE exacto sin intervención. La única condición es enviar el archivo COMPLETO en una sola llamada (como hace el mecanismo) — nunca sentencia a sentencia.

### 10.3 Escenario B — fallo posterior al commit: recuperación forward-fix

Doctrina (verificado §10.1/§8.2): el par FAC-0009 es legítimo, sigue vivo en producción y colisiona bajo la clave antigua sin proveedor (1 grupo verificado 2026-12-14). Por tanto **la restauración literal del PRE de A2 (recrear `idx_receipts_store_reference_doc` B1 y `idx_receipts_store_invoice_normalized` R-07) NO es un rollback productivo seguro**: exige eliminar/anular las recepciones que colisionen (las dos FAC-0009), lo cual el propietario NO autoriza. El DOWN documentado de la correctiva queda como herramienta de laboratorio E2E, probado en la aislada SOLO tras eliminar el par del experimento.

**Recuperación tras commit de A2 = corrección hacia delante (forward-fix), conservando la identidad tienda + proveedor + factura normalizada:**

1. Diagnosticar el efecto defectuoso con las sondas POST (índices, funciones, RPC, constraint) y registrar el error exacto en el ledger/evidencia.
2. Si el defecto está en un OBJETO (función/índice/RPC/constraint): reparar el objeto — re-aplicar la correctiva (idempotente), o emitir una migración correctiva nueva por el stream (nunca editar la fusionada), siempre bajo la MISMA identidad con proveedor.
3. Si el defecto requiere retirar la unicidad nueva temporalmente: `DROP INDEX idx_receipts_store_supplier_invoice_normalized` **sin recrear los índices antiguos** (la capa RPC sigue operativa; la pérdida temporal es solo la unicidad dura), y re-crear tras corregir.
4. **Prohibido en la recuperación:** recrear B1/R-07 como "restauración" (requiere tocar FAC-0009), y cualquier DELETE/MERGE/UPDATE de las dos recepciones históricas.
5. Último recurso (decisión expresa del propietario): restauración del respaldo completo 7.0-2.

**Clasificación de reversibilidad tras commit:**

| Paso | ¿Reversión quirúrgica segura? | Procedimiento |
|---|---|---|
| A1 vales | SÍ | `DROP FUNCTION update_vale_salida_pending(...)` — cero datos |
| A2 receipts | **NO (forward-fix §10.3)** | Restaurar índices antiguos exige tocar FAC-0009 → prohibido |
| A2b constraint | SÍ | `DROP CONSTRAINT receipts_supplier_required_with_invoice` — cero datos |
| A3 R-16 | SÍ | DROP índices + funciones — cero datos |
| A4 R-19 | SÍ | DROP triggers + función — cero datos |
| B CxC | CONDICIONADA | Backfill idempotente (re-ejecutable); reversión quirúrgica de columnas/regla NO recomendada sin análisis contable; reversión completa = respaldo (propietario) |
| C1/C2 R-08/R-09 | SÍ | Re-emitir `create_sale_v2` del cuerpo inmediatamente anterior del stream (misma firma /37) — cero datos |

### 10.4 Auditoría de proveedor obligatorio (hueco real → cerrado por el PR #1839)

El índice de A2 excluye por diseño filas con proveedor vacío (`btrim(COALESCE(supplier,'')) <> ''` en el predicado). La cobertura histórica 109/109 con proveedor no sustituye la garantía para registros FUTUROS. Inventario de escritores de `receipts` (2026-12-14): `register_reception` (UI recepciones + borradores `status='pending'` + `/api/sync/batch` offline + `receive_against_po` que delega) e **INSERT directo PostgREST** (política RLS `receipts_insert_rls`: encargado con membresía activa o superadmin). `/api/stores/reset` y `/api/catalog/bulk-import` NO escriben receipts (verificados en código).

**Huecos verificados en E2E (batería G1–G4, BEGIN…ROLLBACK, cero residuos):**
- **GAP-RPC:** B2 (`ERR_SUPPLIER_REQUIRED`) rechaza `NULL` y `''` pero NO `'   '` (solo espacios) → una recepción con factura y proveedor de espacios se guardaba (quedaba fuera del índice único: identidad indeterminada).
- **GAP-INSERT:** el INSERT directo no pasa por B2 en absoluto → factura con proveedor `NULL`/`''`/`'   '` se guardaba.

**Protección mínima aplicada (PR #1839 FUSIONADO — merge `6144e35b1` —, migración `20261214150000` ya en `main`):** CHECK `receipts_supplier_required_with_invoice` — si `reference_doc` tiene contenido → `btrim(COALESCE(supplier,'')) <> ''`. Batería 22/22 en E2E: NULL/''/'   ' rechazados por INSERT directo y RPC (23514), UPDATE que vacía proveedor con factura rechazado, camino legítimo intacto, recepciones sin factura no afectadas, idempotente, DOWN documentado, net delta 0. La UI ya aplicaba `supplier.trim()` con rechazo temprano (el hueco era RPC/PostgREST directo). **No aplicada en producción** — se integra al plan como paso **A2b** (§7.1).

### 10.5 Hallazgo de la puerta: divergencia R-21 sin declarar (corregida)

La validación de R-21 (SEC-002 LOTE 1, PR #1835) aplicó a la BD aislada los cuerpos endurecidos de `get_cash_shift_expected`/`get_worker_commission_summary` sin añadirlos a las divergencias declaradas de `verify-e2e-fidelity.mjs` → el gate FULL quedó en **6/7**, bloqueando la re-certificación §7.0-4 del plan F5. Corregido en este mismo cierre documental (declaración con razón y trazabilidad, mismo patrón que las demás stream-ahead §11g); FULL re-ejecutado: **7/7 PASS** (671 idénticas + 19 declaradas). La re-sincronización canónica de la aislada sigue siendo paso obligatorio previo a la tanda financiera.

### 10.6 Estado verificado en producción (2026-12-14, READ-ONLY)

- Ledger §11g: **99 filas, max id 103** (última: `20261211120000` D1-D4); **ninguna** de las candidatas (ni `20261208120000` ni `20261213120000` ni `20261214150000`) tiene fila.
- `create_sale_v2` producción = **/36** sin `p_transfer_pending`, sin guard R-08, sin guard R-09 (confirma la cadena CxC → R-08 → R-09 y el riesgo de overload documentado §6).
- Receipts: 109/109 con factura y proveedor no vacío; **0** con factura y proveedor vacío; `supplier` nullable sin CHECK (hueco §10.4); B1 vivo; índices R-07/correctiva AUSENTES (estado pre-A2 confirmado).
- Volumetría: 1.072 transacciones; 1.134 `payment_transactions` venta; 4.583 `fin_entries`; 15.416 `fin_movements`; 1 cliente local activo; 0 vales pending.
- Par FAC-0009 intacto (snapshot completo en la evidencia): `d5f3a77b…` Tienda Pueblo `FAC-0009` (35.490, active, 2026-10-26) + `55ed12df…` Juan Carlos `Fac-0009` (4.877, active, 2026-11-06), misma tienda.
- `ledger-sync-check.mjs` (operativo, fuera de CI): su FALLO preexistente por 7 filas históricas `reconstructed_historical` (CP-MASTER-001-G*) no es bloqueante del plan y no cambia con esta misión.

### 10.7 Separación explícita del dictamen

- **Bloqueos reales (que impiden ejecutar las tandas HOY): NINGUNO técnico.** Los datos están limpios, el mecanismo es atómico, la recuperación está definida por paso y las 7 operaciones (más A2b) son ejecutables sin ambigüedad bajo §7. El único bloqueo restante es de gobernanza: **autorización expresa del propietario** (por diseño del proceso §11g).
- **Comprobaciones superadas:** SHAs idénticos a §1; 0 conflictos bajo clave final (re-verificado); par FAC-0009 intacto; atomicidad del canal (P1–P4); 4/4 verificaciones de reversibilidad R-07 (retira índices antiguos; índice R-07 no reconstruible con FAC-0009 vivas; FAC-0009 intocable por decisión del propietario; restauración literal del PRE no es rollback productivo seguro); hueco de proveedor cerrado en E2E (22/22); fidelidad FULL 7/7 restaurada; writers de receipts inventariados al 100%.
- **Evidencia faltante (a producir al momento de la ejecución):** respaldo verificable ejecutado (7.0-2); PRE global snapshot del día D (7.0-3); re-chequeo de conteos de conflicto en el PRE inmediato de cada tanda (§9-1); re-sincronización canónica de la aislada + suite de regresión (7.0-4); POST por paso y filas de ledger.
- **Autorizaciones que corresponden al propietario:** autorización expresa por tanda (A, B, C); ejecución del respaldo; ventana de mantenimiento para la tanda B (CxC); en su caso, restauración del respaldo como último recurso (§10.3-5).

**Conclusión de la puerta de seguridad:** el plan §7 —ahora con 8 pasos (A1, A2, A2b, A3, A4, B, C1, C2)— es **GO por operación** conforme a la tabla 10.1, ejecutable sin sacrificar las dos recepciones FAC-0009 y sin depender de ningún rollback destructivo. **R-07 permanece SOLVED, no VERIFIED**, hasta la aplicación y verificación productiva §11g de la correctiva (A2). Ninguna aplicación se ejecutó en esta misión.

---

## 11. EJECUCIÓN PRODUCTIVA §11g — REGISTRO REAL (ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001, 2026-12-14)

> Las secciones 1-10 son el estado a la puerta de seguridad (2026-12-14 previo a la ejecución) y se conservan sin alterar. Esta sección registra la ejecución productiva gobernada posterior, bajo la **autorización general condicionada del propietario** (prompt de la misión ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001: autoriza las migraciones del dictamen GO sin aprobación adicional por tanda, bajo los controles íntegros del runbook `RUNBOOK-APLICACION-S11G.md`).

### 11.0 Precondiciones globales ejecutadas (0b del runbook)

- **P1 Respaldo verificable:** volcado lógico completo pg_dump custom (-Fc) de producción 2026-12-14 16:48-16:53 UTC — 13.566.448 bytes, sha256 `671e545d88787e14…`, 237 TABLE DATA (187 de `public`), TOC íntegro. **Prueba de restauración REAL** en instancia aislada local PostgreSQL 17.12 (initdb dedicado, jamás producción): esquemas public+auth+storage+supabase_migrations+app_time restaurados con UN solo error inofensivo (publicación `supabase_realtime` de plataforma); **conteos idénticos a producción**: ledger 99, receipts 109 (109 con factura), transacciones 1.072, payment_transactions venta 1.134, fin_entries 4.583, fin_movements 15.416, clientes locales activos 1, auth.users 36, **par FAC-0009 byte a byte idéntico** (ids, proveedores, importes, fechas). Copia cifrada entregada al propietario: `costpro-prod-backup-20261214.zip` (sha256 `d122ebdae96db0eb…`). Backups de plataforma: NO disponibles en el plan (lista vacía; backup manual 404) → el volcado lógico es la vía de recuperación verificada. **Volcado fresco adicional pre-B** (17:34-17:39 UTC, 13.588.354 bytes, sha256 `55bcb7b2a57b024e…`) previo a la tanda más sensible.
- **P2 PRE global snapshot:** auditoría READ-ONLY re-ejecutada al inicio (`scripts/s11g-safety-gate-prod-audit.mjs`, evidencia actualizada `evidence/s11g-safety-gate-prod-20261214.json`): estado exactamente igual a §10.6 (ledger 99/103; 7 operaciones ausentes; firma /36; FAC-0009 intacto; 0 conflictos bajo clave final).
- **P3 Re-sincronización CostproE2E:** manifiesto v3 regenerado (266 tramo, sha `846c29af…` MATCH) → `reset-remote-e2e-db.mjs --apply-replay` aplicó las 7 pendientes (R-09, R-16, R-19, correctiva R-07, R-21, A2b) → **266/266** + centinela re-instalado → `verify-e2e-fidelity.mjs --mode=full` **7/7** (671 idénticas + 19 declaradas) → suite E2E de regresión contra la aislada en CI (workflow `e2e-isolated`, dispatch sobre `main`): **252/252 PASS** + higiene net delta 0 (primera corrida 250/252 por 429 transitorio de Supabase — rate limit «Too many requests», sin fallo funcional; re-ejecutada limpia). Batería R-07 re-invocada post-resync: fail-closed correcto (la aislada YA tiene la correctiva — no re-roda sin restaurar el PRE, protección esperada del script).
- **P4 Ventana quieta:** único PR abierto #1841 (responsive costeo, sin migraciones — verificado por API). Tráfico productivo: **0 ventas en las últimas 24 h** al momento de la tanda B (ventana de bajo tráfico verificada en vivo).
- **P5 Re-chequeo de conflictos en PRE inmediato:** por paso, sondas fail-closed del aplicador (0 colisiones clave final, 0 violadoras de constraint, 0 vales pending, firma /36 para B, /37 para C1, guards ausentes/presentes según paso).

### 11.1 Aplicación por paso (mecanismo §11g: archivo COMPLETO en UNA llamada Management API + PRE/POST fail-closed + fila de ledger)

Aplicador: `scripts/s11g-apply-step.mjs` (nuevo, patrón archsec-*-apply-prod: PRE fail-closed → aplicación → POST fail-closed → ledger idempotente; evidencias en `evidence/s11g-rollout/`). Aplicación: 17:28-17:42 UTC del 2026-12-14.

| Paso | Migración (sha256) | Inicio UTC | HTTP | POST | Ledger | Resultado |
|---|---|---|---|---|---|---|
| A1 | Vales `20261201120000` (`efe2a3c6…`) | 17:28:29 | 201 | 2/2 (fn 1 overload; ACL anon=f authenticated=t) | fila **104**¹ | ✅ APLICADA |
| A2 | Correctiva R-07 `20261213120000` (`6b2cb72d…`) | 17:30:40 | 201 | **8/8** (índice final UNIQUE; B1+R-07 retirados; funciones IMMUTABLE; register_reception /11 única con precheck proveedor; ACL espejo; **par FAC-0009 byte a byte intacto**) | fila **106** | ✅ APLICADA |
| A2b | Constraint `20261214150000` (`b8da6efb…`) | 17:31:23 | 201 | constraint presente y validada; **controles vivos: INSERT NULL con factura → 23514; INSERT `'   '` con factura → 23514**; sin factura sin proveedor → permitido (residuo del control eliminado inmediatamente, conteo de vuelta a 109) | fila **107** | ✅ APLICADA |
| A3 | R-16 `20261212130000` (`61375b82…`) | 17:33:13 | 201 | 3/3 (funciones normalize; idx UNIQUE parcial ci; idx name_norm) | fila **108** | ✅ APLICADA |
| A4 | R-19 `20261212200000` (`09bbea8e…`) | 17:33:36 | 201 | 4/4 (guard + 2 triggers BEFORE UPDATE; create_sale_v2 intacto) | fila **109** | ✅ APLICADA |
| B | CxC `20261201130000` (`7dfa34a9…`) | 17:39:29 | 201 | **9/9** (columnas+CHECK; firma **/37 única** con p_transfer_pending DEFAULT false²; regla VENTA v2 CP-AR-001 activa; register_sale_receivable_payment; **backfill 1.072/1.072 paid**; fin_compute_metrics cob_pendiente_cup; **fin_entries 4.583 y fin_movements 15.416 SIN cambios netos**) + reconciliación global paid_amount=Σpagos **1.072/1.072 exactos** + humo contable read-only (métricas VENTA con cob_pendiente_cup=0 en venta histórica) | fila **110** | ✅ APLICADA |
| C1 | R-08 `20261209120000` (`4ea9c625…`) | 17:41:16 | 201 | 3/3 (firma /37 única; guard §13.8 `ERR_PAYMENT_DISTRIBUTION_MISMATCH` presente; §13.8b aún ausente) | fila **111** | ✅ APLICADA |
| C2 | R-09 `20261211130000` (`c7b59a9f…`) | 17:41:41 | 201 | 2/2 (firma /37 única; **AMBOS guards §13.8+§13.8b**) | fila **112** | ✅ APLICADA |

¹ Fila 104: el INSERT manual inicial llevó un sha256 mal transcrito (prefijo correcto `efe2a3c671864207`, cola errónea por error de digitación del agente); el ledger es solo-adición con UNIQUE(version) y no admite corrección de fila — el sha256 verdadero del archivo aplicado (`efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`) queda establecido por este registro y por la evidencia `evidence/s11g-rollout/` (recomputado del archivo en `main`, que es byte a byte el aplicado). Los 8 INSERT de ledger restantes usaron sha256 computado programáticamente. Huecos de id (105) = intentos fallidos no persistidos, comportamiento normal de secuencia.
² Sonda `transfer_pending_arg` del aplicador tenía un error de SQL propio (`p.oid` vs `pp.oid`); verificada manualmente con consulta correcta: posición 865 en firma + DEFAULT false en cuerpo (evidencia). El fallo era del PROBE, no de la migración.

### 11.2 Verificación integral posterior (§8 del encargo)

- **Ledger ↔ realidad:** 107 filas (99 previas + 8 nuevas; max id 112). `ledger-sync-check`: **«Sondas de efectos: 0 migraciones aplicadas sin registrar»**; mantiene las **7 discrepancias FICHERO_DESCONOCIDO preexistentes** (5 `reconstructed_historical` CP-MASTER-001-G* + 2 cp_log_unification — deuda histórica documentada en §10.6, SIN cambio por esta misión).
- **RPC/índices/constraints/triggers:** snapshot final colectivo en vivo: idx_receipts final UNIQUE=1, viejos B1/R-07=0, constraint A2b=1, índices R-16=2, triggers R-19=2, receipts=109 (intactos), paid=1.072.
- **FAC-0009:** par completo e intacto tras TODAS las tandas (verificación POST de A2 + snapshot final §11.1: `d5f3a77b…` Tienda Pueblo `FAC-0009` 35.490 active + `55ed12df…` Juan Carlos `Fac-0009` 4.877 active; updated_at sin cambios = filas jamás tocadas).
- **Fidelidad E2E FULL post-aplicación:** **7/7 PASS — 682 idénticas + 7 declaradas** (antes de la tanda: 671 + 19). El drift stream-ahead §11g desapareció: producción == stream para las 11 funciones que esta tanda alcanzó (create_sale_v2 /37 con ambos guards, fin_compute_metrics, update_payment_status, register_reception, normalizadoras, guard R-19, etc.). Las 7 declaradas restantes: helpers del aislado, firma canónica declarada y las 2 de R-21 `20261213140000` (**expresamente excluida de esta misión**).
- **risk-scan --strict:** OK — R-07/R-08/R-09 cerrados por sonda (stream); registro de riesgos actualizado: **R-07, R-08, R-09, R-16, R-19 → VERIFIED** (MD+JSON mismo commit, v2.16).
- **Contract-surface re-exportado** desde LIVE: **238 funciones** (sha256 `002b828cd746346e…`; +2 por update_vale_salida_pending y register_sale_receivable_payment), 238/238 representadas en migraciones, 0 divergencias bloqueantes (3 warnings MEDIUM/LOW preexistentes, semántica idéntica).
- **ci-gate-allowlist.json:** entradas `create_sale_v2/36` (LIVE_FUNCTION_NOT_REPRESENTED) y `register_reception/11` (BODY_DRIFT_FROM_MIGRATION) **RETIRADAS** con nota de trazabilidad — drift resuelto de verdad (8→6 en source_of_truth_baseline).
- **Salud productiva:** `costpro4.vercel.app/api/health` → 200 `{"status":"ok"}` tras cada tanda y al cierre (17:45 UTC).

### 11.3 Qué NO se ejecutó (por diseño del alcance)

- **`20261208120000` (histórica receipts):** NUNCA ejecutada literalmente en producción (supersede §11g por la correctiva A2) — intacta en el stream para el replay E2E.
- **`20261213140000` (R-21 SEC-002 LOTE 1):** expresamente excluida de esta misión por el encargo (fuera del dictamen GO de F5; su aplicación productiva es gobernada por su propia misión). Sigue pendiente de tanda.
- Cualquier migración no incluida en la tabla 10.1.

### 11.4 Epílogo R-21 LOTE 1 (2026-12-14, misión propia — ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001)

`20261213140000` fue aplicada y verificada en producción por su misión propia, usando
el MISMO canal gobernado §11g (aplicador `scripts/s11g-apply-step.mjs` paso `r21`):
PRE fail-closed 5/5 + cuerpos PRE byte-exactos → UNA llamada transaccional (HTTP 201,
2,3 s) + reload pgrst → POST 8/8 + verificación ampliada 17/17 con autorización en
vivo (anon/no-miembro→42501, miembro activo/service_role→permitido, NULL→rechazos
previstos) → **fila de ledger 113** (sha256 computado programáticamente) → batería
dedicada 19/19 re-ejecutada en la aislada → **fidelidad FULL 7/7 con 684 idénticas
+ 5 declaradas** (las 2 RPC dejan de ser divergencia prod↔stream; restantes =
helpers `e2e_*` del aislado) → allowlist 119→117 (gate SQL en vivo TODO PASS).

Respaldo previo a esa aplicación: volcado lógico fresco 13.622.978 bytes (sha256
`8f35321b…`) con prueba de restauración REAL (instancia local aislada PG 17.12,
conteos IDÉNTICOS a producción incl. ledger 107/receipts 109/transacciones
1.075/payment_transactions 1.258/fin_entries 4.588/fin_movements 15.432 y par
FAC-0009 byte a byte intacto) + copia cifrada al propietario
`costpro-prod-backup-20261215.zip` (sha256 `b191d4f5…`).

Incidencia de auditoría asociada: **fila 104** del ledger (A1 vales) con sha256 mal
transcrito — conservada sin corregir (ledger solo-adición; sin mecanismo oficial de
rectificación de hash para filas applied); evidencia documental inequívoca en
`audit-evidence/r21-lot1-rollout-20261215/LEDGER-FILA-104-INCIDENCIA.md`. Detalle
completo: `worklog/14122026-r21-lot1-production-rollout.md` y expediente R-21 §6-§7.
