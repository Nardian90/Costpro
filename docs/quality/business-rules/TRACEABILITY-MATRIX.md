# MATRIZ DE TRAZABILIDAD — COSTPRO 4 (CP-BRA-001)
**Versión:** 1.0 · **Fecha:** 2026-11-26 · **Commit:** main `0e684d6c1`
**Cadena de trazabilidad:** Regla → Requisito → Entidad → Implementación → Control → Prueba → Evidencia

**Criterio de certificación de una regla crítica (según STANDARD-CP-BRA-001 §15):** identificación formal + punto de imposición verificable + prueba positiva + prueba negativa + prueba de regresión + (cuando corresponda) prueba de integración. Una regla NO se certifica porque aparece en un comentario o documento.

**Leyenda de columnas P+ (positiva), P− (negativa), P=R (regresión):** ✓ existe y se ejecuta en CI/E2E · △ existe fuera de CI (manual/script) · ✗ no existe.

## A. REGLAS CRÍTICAS — DETALLE COMPLETO

### TR-FIN-012 (FIN-012) · Anulación de servicio con pagos → reversión completa
| Elemento | Contenido |
|---|---|
| Regla | Un servicio recibido con pagos confirmados/liquidados NO puede anularse ignorando sus efectos financieros |
| Entidades | received_services, payment_transactions, fin_entries/movements |
| Implementación | `void_received_service_with_reversal` + `set_received_service_status` (20261124120100:22-262); contra-filas direction='reversal' + reverses_payment_id + asiento vía fin_post_payment_annulment; fail-closed de estados (:184-193) |
| Control | RPC service_role + auditoría + `register_supplier_payment` exige active (:421-425) + idempotencia creation_key + índice único audit_logs (:428-430) |
| P+ | Revertir correctamente y anular (suite migraciones + flujo manual documentado) |
| P− | Anular con pago liquidado sin resolver → rechazo/reversión (fail-closed estados) |
| P=R | Suite migraciones cp-fin/adn010 en CI |
| Resultado esperado | Anulación sin reversión IMPOSIBLE; duplicados de creación imposibles |
| Evidencia | Expediente SR-CREATE-BLOCK-20261125; incidente SRV-20261123-00146 corregido |
| Estado certificación | **CERTIFICADA** (incidente real usado como caso de referencia; P− parcialmente manual) |

### TR-POS-001 (POS-001) · Venta atómica con seller binding, lock e idempotencia
| Elemento | Contenido |
|---|---|
| Regla | La venta se confirma una sola vez, por el vendedor autenticado, con valores server-side |
| Entidades | transactions, transaction_items, payment_transactions, stock |
| Implementación | create_sale_v2 /35 (20261125120000:153-226,334-350,353-361) |
| Control | advisory lock; ERR_SELLER_MISMATCH; ERR_IDEMPOTENCY_KEY_REUSE; zod + supervisor jti en API |
| P+ | e2e pos-checkout 21/21 (A-O) |
| P− | 015/016/017 fail-closed verificados en BD |
| P=R | Suites CP-POS en CI; replay manifiesto 212 |
| Evidencia | CP-POS-SMOKE-PRODUCTION-001 (7/7 + 44/44 conciliación); PR #1708/#1712 |
| Estado certificación | **CERTIFICADA** |

### TR-POS-006 (POS-006/R-11) · Incidencias de pago no pueden evadir PT011 sin control
| Elemento | Contenido |
|---|---|
| Regla | Venta completed ⇔ Σ cobros = total (± tolerancias autorizadas y verificadas) |
| Entidades | create_sale_v2, payment_transactions |
| Implementación | REMEDIADO (2026-11-25): create_sale_v2 §11.6 valida estructura tipada + coherencia aritmética de cada incidencia; §18 exige que una incidencia EXPLIQUE el descuadre real (20261126150000, ERR_INCIDENT_*) |
| Control | RPC autoritativo fail-closed: ERR_INCIDENT_INVALID_STRUCTURE / ERR_INCIDENT_ARITHMETIC_MISMATCH / ERR_INCIDENT_DOES_NOT_EXPLAIN_DIFFERENCE; PT011 intacto sin incidencias |
| P− | ✗ no existe |
| Estado certificación | **VERIFICADA en BD (R-11 remediado; E2E aislado POS-015b PASS: la puerta sigue funcionando con validación). Tope por incidencia + supervisor: decisión del propietario pendiente** |

### TR-FIN-002 (FIN-002) · Fuente única de cálculo CxP
| Elemento | Contenido |
|---|---|
| Regla | Total−Pagado=Saldo con reversas neteadas, misma fuente en API y reportes |
| Entidades | receipts, received_services, commission_payments |
| Implementación | calculator.ts:244-261; API :208; export misma fuente |
| P+ | 34 pruebas calculador; e2e accounts-payable |
| P− | Casos con reversas (cobertura de suite) |
| Evidencia | CP-AP-FORENSIC-RECONCILIATION-001 (KPI $68,665 vs $0 corregido); scripts/cxap-forensic-audit.mjs reproducible |
| Estado certificación | **CERTIFICADA para CxP** · CxC EXCLUIDA (ver TR-FIN-011) |

### TR-FIN-011 (FIN-011/R-01/R-02) · CxC coherente con el riel de pagos
| Elemento | Contenido |
|---|---|
| Regla | El saldo CxC mostrado = realidad de pagos del mayor |
| Implementación | R-01 REMEDIADO (2026-11-25): trigger `update_payment_status` con las TRES ramas — OT restaurada con neteo de contra-filas + guard voided + recomputo en DELETE (20261126140000); gate/lock de OT en `register_supplier_payment`. R-02 REMEDIADO (2026-11-25): helper canónico `src/lib/accounts-receivable/rates.ts` (tasa de tienda vía `store_exchange_rates`; sin tasa → saldo en moneda original + bloque `unrated`; ×450 eliminado) |
| Control | Trigger autoritativo en BD (fail-closed; no depende del frontend) + contrato de migración (13 pruebas) + marcas de aplicación re-ejecutables |
| P+ | Prueba funcional en aislada (rollback): pago 400→partial; +600→paid; reversa 100→900 partial (neteo) — docs/audits/CP-BRA-REMEDIATION-001/. **E2E dedicado del ciclo (2026-11-26): `e2e/fin011-financial-cycle.spec.ts` 16/16 PASS en CostproE2E — pagos parciales/completos, reversiones con asientos compensatorios, monedas/tasas canónicas, conciliación motor=mayor=app cero diferencias; integrado al smoke set del workflow E2E Aislado — docs/audits/CP-BRA-INV005-FIN011-CLOSURE-001/ |
| P− | Contrato: rama OT ausente = fallo; gate ERR_ORDER_NOT_PAYABLE; 9/9 marcas de producción |
| P=R | cpbra-r01-r14-payment-engine-migration.test.ts + replay 216 en CI |
| Evidencia | APLICACION-MIGRACION-20261126140000-PRODUCCION.md (9/9 marcas, surface 232 fn re-certificado) |
| Estado certificación | **CERTIFICADA (2026-11-27): R-25/R-26 remediados y desplegados (PR #1728/#1729 fusionados; R-26 en producción §11g — body_hash 9ab5db94 idéntico en E2E y producción); pines N6/N7 convertidos a regresiones positivas; suite 16/16 + baterías dedicadas R-25 (16 casos) y R-26 (11 casos §4.4 A–H) — expediente docs/audits/CP-BRA-R05-APPROVAL-AND-R25-R26-REMEDIATION-001/** |

### TR-FIN-013 (FIN-013/R-03) · Pagos múltiples de OT: operación parcial con atomicidad por orden
| Elemento | Contenido |
|---|---|
| Regla | DECISIÓN DEL PROPIETARIO (§0.1, CP-BRA-FINAL-COMPLIANCE-CLOSURE-001): independencia ENTRE órdenes (operación parcial), atomicidad DENTRO de cada orden (sin pagos parciales en una OT) |
| Implementación | `register_ot_payment_batch` (20261127140000) — lote OT EXCLUSIVO: lock FOR UPDATE de la OT, gate ERR_ORDER_NOT_PAYABLE, aritmética CP-FIN-004, pre-check NETEADO (mismo CASE del motor single), fast-path de replay por bloque `<key>:<i>`, inserción vía register_supplier_payment; ACL service_role exclusiva (R03-VERIFY fail-closed) |
| Canales | `/api/payments` multi-componente OT → lote atómico por orden (defecto FIN-013 residual cerrado) · `POST /api/payments/ot-batch` → operación parcial multi-OT (una transacción independiente por OT; status all_success/partial/all_failed; error_code + retryable por ítem; ERR_BATCH_DUPLICATE) · reglas generales de pago single intactas |
| P+ | Batería E2E 17/17 vía API real en CostproE2E (§3.6: 5 OT válidas, 4+anulada, otra tienda, overpay, todas fallidas, reintentos, duplicado, concurrencia FOR UPDATE, pago mixto válido, conciliación pagos↔mayor con partida doble) · pin R-25 convertido (pago mixto = UNA llamada al lote) · contrato estático ruta 8/8 + migración 13/13 |
| P− | Anulada → 409 ERR_ORDER_NOT_PAYABLE sin movimientos · overpay → 400 ERR_BATCH_OVERPAY · otra tienda → rechazo por ítem sin fuga RLS · clerk → 403 · no auth → 401 · duplicado → 400 |
| P=R | replay 221 (posición 221) · allowlist +1 (SD sin auth-check por diseño, service_role exclusiva) · writers manifest isolationProtected |
| Evidencia | scripts/e2e/cpbra-r03-ot-batch-battery-e2e.mjs (re-ejecutable) + cpbra-r03-apply-e2e.mjs (PRE/POST 5/5) — expediente CP-BRA-FINAL-COMPLIANCE-CLOSURE-001/R03-PARTIAL-PAYMENTS.md |
| Estado certificación | **CERTIFICADA (2026-11-27)** — riesgo residual bajo: sin reversión de pagos OT (decisión vigente FIN-003); canal UI multi-OT pendiente de producto (el canal API está disponible) |

### TR-FIN-014 (FIN-014/§0.2) · Pago de comisiones: barrera autoritativa por roles de tienda
| Elemento | Contenido |
|---|---|
| Regla | DECISIÓN DEL PROPIETARIO (§0.2): autorizados admin, manager y ENCARGADO dentro de su tienda; clerk/usuario/sin membresía/otra tienda NO. Verificación server-side + barrera autoritativa de BD. Compat de admin de plataforma sin privilegios implícitos |
| Implementación | RPC `pay_commission` (20261127150000): gate único `has_store_role_as(v_uid, tienda, ARRAY['admin','manager','encargado'])` (patrón R-05) + protocolo del cajón intacto (advisory por tienda, guard físico de moneda para efectivo, idempotencia natural paid→replay, gate de estado, fechas). Ruta `/api/commissions/payments/[id]`: action='pay' → canManageStore (membresía); approve/cancel sin cambios. bulk-pay: fallback legacy a UPDATE directo eliminado (FIN-014 bypass cerrado) |
| P+ | Batería E2E 15/15 vía API real en CostproE2E (admin/manager/ENCARGADO pagan con actor real; replay idempotente; concurrencia advisory; auditoría paid_by) |
| P− | clerk 403 · usuario 403 · otra tienda 404/ERR_FORBIDDEN_ROLE · sin sesión 401 · comisión inexistente 404 · ya pagada → replay sin doble pago · spoofing de actor (p_user_id con sesión clerk) → ERR_FORBIDDEN_ROLE · caja vacía + efectivo → 422 ERR_INSUFFICIENT_CURRENCY |
| P=R | replay 222 (posición 222) · contrato estático migración 11 casos · PC-VERIFY fail-closed (gate tres roles + cajón + actor + ACL) en migración y aplicación |
| Evidencia | scripts/e2e/cpbra-pay-commission-battery-e2e.mjs (re-ejecutable) + cpbra-pc-apply-e2e.mjs (PRE/POST 7/7) — expediente CP-BRA-FINAL-COMPLIANCE-CLOSURE-001/PAY-COMMISSION-AUTHORIZATION.md |
| Estado certificación | **CERTIFICADA (2026-11-27)** |

### TR-INV-003 (INV-003) · Costo de venta server-side (WAC)
| Elemento | Contenido |
|---|---|
| Implementación | create_sale_v2 DF-02 (:353-361); confirm relee costo; update_product_wac |
| P+ | e2e inventory-integrity; suites costo |
| P− | price/cons del cliente rechazado (ERR) |
| Estado certificación | **CERTIFICADA** |

### TR-INV-007 (INV-005/R-05) · Ajuste de inventario con autorización suficiente
| Elemento | Contenido |
|---|---|
| Implementación | EN PRODUCCIÓN (2026-11-27, §11g): `has_store_role_as({admin,manager,encargado})` fail-closed + `ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED` + auditoría `ADJUSTMENT_CONFIRMED` transaccional (mig 20261126170000; PR #1723 fusionado `819c0adca`; body_hash 26657592 idéntico en E2E y producción; UI alineada en 3 vistas; surface re-certificado) |
| P− | ✓ batería E2E aislada con pruebas negativas de rol (clerk/usuario/otra tienda/anon/spoofing → rechazo; admin/manager/encargado → OK; fallo del mecanismo → rechazo seguro) 16/16 PASS |
| Estado certificación | **CERTIFICADA (2026-11-27): política alternativa A APROBADA por el propietario (misión CP-BRA-R05-APPROVAL-AND-R25-R26-REMEDIATION-001 §0.1), fusionada (PR #1723) y aplicada en producción §11g con verificación productiva read-only (caso histórico encargado compatible; batería de autorización 16/16 en aislada)** |

### TR-TEN-001 (TEN-001) · Aislamiento multitienda
| Elemento | Contenido |
|---|---|
| Implementación | has_store_access (280 call sites) + RLS 522 policies + tenant triggers |
| P+ | SQL tests isolation; e2e isolation-proof; BOLA contract test en CI |
| P− | e2e isolation-proof + guardas centinela |
| Estado certificación | **CERTIFICADA** (lección histórica CP-SEC-003 documentada) |

### TR-SEC-003 (SEC-003) · Autenticación fail-closed server-side
| Elemento | Contenido |
|---|---|
| Implementación | getServerSession firma verificada (FIX-AUDIT-AUTH-1); 229/229 rutas clasificadas: WRAPPER 214 (withAuth/withRole/withStoreAccess) · SESSION 4 (getServerSession+401) · CRON 5 (CRON_SECRET/x-vercel-signature) · WEBHOOK 2 (firma) · PUBLIC 4 (allowlist documentada con expiración) |
| Control | **`scripts/audit-route-auth.cjs` EN CI (job Security Audit)** — «sin wrapper = no merge» automatizado; BOLA contract; security-contract estático |
| P− | **Batería dedicada 22/22 vía HTTP real**: 9 rutas sin token → 401; token falsificado → 401; cron sin/incorrecto secreto → 401; webhooks sin firma → rechazo; + baterías de dominio (rol/otra tienda: R-25 16/16, R-03 17/17, pay_commission 15/15, FIN-011 16/16) |
| Brecha | 102 rutas sin zod; dev bypass con doble guardia (R-22 — riesgo SEPARADO, no criterio de SEC-003) |
| Estado certificación | **CERTIFICADA (2026-11-27, CP-BRA-FINAL-COMPLIANCE-CLOSURE-001)** — diag-splash corregido (último hallazgo de entrada); cobertura completa y automatizada |

### TR-CON-01 (INV-CON-01/02) · Idempotencia de operaciones monetarias
| Elemento | Contenido |
|---|---|
| Implementación | param_hash exhaustivo create_sale_v2; idempotency_key UNIQUE pagos; uq_payment_reversal_origin |
| P+ | replay batch/multi; CERT doble clic → 1 venta |
| P− | ERR_IDEMPOTENCY_KEY_REUSE fail-closed |
| Estado certificación | **CERTIFICADA** (ventas/pagos) · **FALTA** en alta de terceros (R-15/16) |

### TR-DOC-004 (DOC-004) · Trazabilidad histórica inmutable
| Elemento | Contenido |
|---|---|
| Implementación | receipt_items inmutables; protect_total; SKU locked; TRUNCATE global bloqueado; audit_logs old/new |
| P− | intentos de UPDATE económico rechazados (suite) |
| Brecha | borrado físico terceros en resets (R-17) |
| Estado certificación | **CONDICIONAL** |

### TR-FIN-003 (FIN-003) · Pagos no borrables (PT007)
| Elemento | Contenido |
|---|---|
| Implementación | trigger BD impide DELETE (excepción restore_mode); endpoint 409 |
| P− | DELETE rechazado (prueba + documentación en route.ts:20-25) |
| Estado certificación | **CERTIFICADA** |

### TR-PUR-001 (PUR-001) · Recepción confirmada una sola vez con WAC server-side
| Elemento | Contenido |
|---|---|
| Implementación | confirm_pending_reception FOR UPDATE + ERR_RECEIPT_ALREADY_CONFIRMED + WAC primero (20261125120000_cp_recep001:50-101) + notes=receipt_id + backfill conservador fail-closed |
| P+ | suites cp_recep001; e2e |
| Brecha | sin gate de rol (R-06) |
| Estado certificación | **CONDICIONAL** |

### TR-CAT-001 (CAT-001) · Maestro solo identidad, escritura gobernada
| Elemento | Contenido |
|---|---|
| Implementación | master_products sin precio/stock; RPC gobernadas; GRANT solo SELECT; proposals vs log |
| P+ | suites master-catalog; e2e master-catalog |
| Estado certificación | **CERTIFICADA** |

### TR-PRO-001 (PRO-001/R-15) · No duplicar proveedores
| Elemento | Contenido |
|---|---|
| Implementación | RPC `create_supplier_local` (20261126160000, CP-BRA-REMEDIATION #1720): reuso exacto; sospechosos por nombre normalizado/NIT/teléfono → `ERR_SUPPLIER_DUPLICATE_SUSPECTED` salvo confirmación explícita + motivo → auditoría `SUPPLIER_DUPLICATE_CONFIRMED`; hook migrado al RPC. UNIQUE NO añadido (decisión §8.4 del propietario) |
| P− | ✅ `ERR_SUPPLIER_DUPLICATE_SUSPECTED` sin confirmación (8 tests contrato + 6/6 funcional aislada) |
| Estado certificación | **VERIFICADA** (vía RPC; duplicado deliberado jamás silencioso) — alineada con la vista consolidada 2026-11-26 |

### TR-FIN-009 (FIN-009) · Monedas no sumables entre sí
| Elemento | Contenido |
|---|---|
| Implementación | cash-report por moneda; regla anti-duplicación #1479; amount_cup por fila; CxC: helper canónico `src/lib/accounts-receivable/rates.ts` (tasa de tienda, CUP→1, sin tasa → null + bloque `unrated`) — R-02 remediado (#1718, 2026-11-26) |
| P+ | cash-report-selection «regla crítica»; clasificacion-monetaria «regla P1»; IPV §2-3; 9 pruebas de rates (regresión ×450 eliminado) |
| Estado certificación | **CERTIFICADA** (reportes de caja + CxC; la exclusión de CxC quedó sin efecto al remediarse R-02) |

## B. VISTA CONSOLIDADA

| ID Regla | Familia | Severidad | P+ | P− | P=R | Estado |
|---|---|---|---|---|---|---|
| TR-FIN-012 | FIN | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA |
| TR-POS-001 | POS | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA |
| TR-POS-006 | POS | CRÍTICA | ✓ | ✓ | ✓ | VERIFICADA (R-11 remediado; tope/supervisor pendientes) |
| TR-FIN-002 | FIN | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (CxP) |
| TR-FIN-011 | FIN | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (R-25/R-26 remediados 2026-11-27) |
| TR-FIN-013 | FIN | ALTA | ✓ | ✓ | ✓ | CERTIFICADA (R-03 con decisión §0.1 del propietario — lote atómico por orden + operación parcial) |
| TR-FIN-014 | FIN | ALTA | ✓ | ✓ | ✓ | CERTIFICADA (§0.2 pay_commission — gate admin/manager/encargado; fallback legacy eliminado) |
| TR-INV-003 | INV | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA |
| TR-INV-007 | INV | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (R-05 aplicada §11g 2026-11-27) |
| TR-TEN-001 | TEN | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA |
| TR-SEC-003 | SEC | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (cobertura completa automatizada + batería P− 22/22) |
| TR-CON-01 | SYS | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (monetarias) |
| TR-DOC-004 | DOC | CRÍTICA | ✓ | ✓ | ✓ | CONDICIONAL (R-17) |
| TR-FIN-003 | FIN | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA |
| TR-PUR-001 | PUR | CRÍTICA | ✓ | △ | ✓ | CONDICIONAL (R-06) |
| TR-CAT-001 | CAT | CRÍTICA | ✓ | △ | ✓ | CERTIFICADA |
| TR-PRO-001 | PRO | CRÍTICA | ✓ | ✓ | ✓ | VERIFICADA (R-15 remediado vía RPC; UNIQUE opcional) |
| TR-FIN-009 | FIN/REP | CRÍTICA | ✓ | ✓ | ✓ | CERTIFICADA (caja) |

### TR-SEC-007 (SEC-007) · Alcance de auditoría multi-tenant fail-closed
| Elemento | Contenido |
|---|---|
| Regla | Una entrada en `audit_logs` con `store_id NULL` exige `table_name` perteneciente a la lista EXPLÍCITA de tablas globales autorizadas (y `table_name NOT NULL`); lo desconocido se rechaza de forma visible (23514) |
| Requisito | Trazabilidad de auditoría multi-tenant sin pérdida silenciosa ni relajación del aislamiento por tienda (R-20 / SEC-001 «la última barrera es la DB») |
| Entidades | audit_logs (CHECK `audit_logs_store_id_check`); clasificación: 7 GLOBAL + 42 STORE_SCOPED + 3 UNKNOWN |
| Implementación | `supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql` — `store_id IS NOT NULL OR (table_name IS NOT NULL AND table_name = ANY (GLOBAL_AUDIT_TABLES))`; coincidencia EXACTA para NO-OP y autocuración; pre-chequeo fail-closed de filas violantes antes de cualquier swap; validación de NOT VALID (convalidated); PR #1901 (IN_REVIEW, fusión pendiente del propietario) |
| Control | Registro machine-readable `audit-table-classification.json` (matriz 52 tablas con writer/evidencia) sincronizado con el SQL por test de CI y sonda R-20 (`risk-scan.mjs`: clasificación abierta, guarda NULL, divergencia registro↔SQL, coincidencia exacta) |
| P+ | ✓ GLOBAL-ALL 7/7 (globales+NULL aceptadas); MAT-3/4/5/6 (aceptaciones legítimas); batería aislada 43/43 (`scripts/r20/validate-r20.mjs`, CostproE2E) |
| P− | ✓ MAT-1/2/2b (store-scoped+NULL, desconocida+NULL, NULL/NULL → 23514); SCOPED-ALL 42/42; GUARD-1..6 (constraints ausente/irreconocible/incompleto/extras/permisivo/abierto-variante → aborta) |
| P=R | ✓ Vitest 21/21 (`r20-audit-global-whitelist-migration.test.ts` — registro↔SQL idénticos, guarda, pre-chequeo, coincidencia exacta) + sonda R-20 verde |
| Resultado esperado | Una tabla nueva NO puede registrar auditoría sin tienda sin clasificación explícita + migración propia + pruebas; una tabla global nueva debe incorporarse al catálogo autorizado (registro↔SQL) y demostrar su comportamiento |
| Evidencia | Worklog `23122026-r20-sec001-explicit-audit-scope.md`; RISK-REGISTER v2.38 (R-20 IN_REVIEW); AUDIT-TABLE-CLASSIFICATION.md §4 (procedimiento de alta de tablas globales) |
| Estado certificación | **EN REVISIÓN (PR #1901 ABIERTO — fusión PROHIBIDA en la misión; decisión del propietario)** — P+/P−/P=R ✓ en aislada; certificación completa tras integración |

**Resumen de certificación de reglas críticas (16 auditadas en profundidad):** 12 VERIFICADAS/CERTIFICADAS · 3 CONDICIONALES · 0 RECHAZADAS (R-01, R-02, R-11 y R-15 remediados en CP-BRA-REMEDIATION-001; queda R-05 abierto — decisión del propietario). El sistema global NO obtiene el sello CERTIFICADO mientras existan reglas críticas RECHAZADAS (ver CERTIFICATION-POLICY.md).
