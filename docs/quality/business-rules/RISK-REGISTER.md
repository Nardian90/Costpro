# REGISTRO DE RIESGOS — COSTPRO 4 (CP-BRA-001)

**Versión:** 2.4 · **Fecha:** 2026-12-12 (misión ADNEGOCIO-R08-OWNER-AUTHORIZED-MERGE-001: PR #1814 fusionado a `main` por autorización expresa del propietario — R-08 SOLVED, §11g pendiente) · **Commit base:** main `689d54f5c`
**Gestión:** CICLO DIARIO según [RISK-OPERATING-MODEL.md](./RISK-OPERATING-MODEL.md) · Índice machine-readable: [risk-register.json](./risk-register.json) · Escáner: [scripts/quality/risk-scan.mjs](../../../scripts/quality/risk-scan.mjs)
**Clasificación:** CRÍTICO (dinero/movimientos incorrectos/corrupción de inventario/aislamiento/trazabilidad/operaciones ilegítimas) · ALTO (documentos, saldos, relaciones, reportes; duplicados; reconstrucción manual) · MEDIO (funcional sin impacto directo demostrado) · BAJO (usabilidad/docs/mantenimiento).

## Cómo leer este registro (v2.0)

| Campo | Valores |
|---|---|
| **Estado** | `OPEN` → `IN_PROGRESS` → `IN_REVIEW` → `SOLVED` → `VERIFIED` (o `ACCEPTED` cuando el propietario decide que no es defecto) |
| **Clase** | `AUTO` (el agente diario lo corrige de punta a punta vía PR) · `HUMAN` (requiere decisión del propietario) · `HYBRID` (decisión + implementación automatizable) |
| **Regla de oro** | Ningún cambio de estado sin evidencia verificable (comando, PR, expediente en `docs/audits/` o salida del escáner). |

**Política v2.0:** los hallazgos AUTO se corrigen diariamente por el agente (rama propia + PR + CI verde; jamás commits directos a `main`). Los HUMAN/HYBRID se dejan con propuesta lista para decisión del propietario. Los riesgos sobre reglas CRÍTICAS certificadas siguen requiriendo misión de remediación independiente (política v1 §remediación, vigente). Probabilidad histórica: A=alta, M=media, B=baja.

## ESTADO VIVO (2026-12-12)

| Métrica | Valor |
|---|---|
| Verificados (cerrados con evidencia) | **14** — R-01..R-06, R-10, R-11, R-14, R-15, R-18, R-25, R-26, R-36 |
| Abiertos | **20** — 14 ALTO · 4 MEDIO · 2 BAJO |
| En revisión (PR abierto, fusión §6 pendiente) | **0** — (ninguno) |
| Solucionados (PR fusionado; aplicación §11g pendiente) | **2** — R-07, R-08 |
| Abiertos por clase | AUTO 16 · HYBRID 2 (R-19, R-35) · HUMAN 2 (R-13, R-28) |
| Aceptados (política, no defecto) | 1 — R-31 |

**Últimos movimientos (2026-12-12):** misión ADNEGOCIO-R08-OWNER-AUTHORIZED-MERGE-001 — **R-08 (POS-002) SOLVED.** El propietario autorizó EXPRESAMENTE la fusión del PR #1814 (§6 fila 3, superficie POS-001: «sí» del dueño; autorización exclusiva para este PR). Preflight verificado: PR `open`, head `24e30b6a604f`, base `d73a8efb44b1`, `mergeable=true`/`clean`, **10/10 check-runs SUCCESS** en el HEAD final (3 obligatorios R-36 en verde), Vercel Preview READY. Corrección documental del cuerpo del PR por edición de metadatos (sin commit): aclarado **7 archivos totales = 5 técnicos + 2 evidencia/continuidad**, eliminada la descripción de bloqueo obsoleta. Fusión vía API de GitHub con **merge commit `689d54f5cf2c0ef98ac826a2b222af9cb8cecbe9`** (método `merge`, SHA esperado `24e30b6a…`, 2026-12-12T13:02:01Z; padres `d73a8efb44b1` + `24e30b6a604f`; protecciones R-36 aplicadas por GitHub). Post-merge verificado [MEDIDO]: `main` == merge commit; migración `20261209120000` presente; manifiesto replay **260** (`--check` MATCH); writers **122/76/169**; guard `ERR_PAYMENT_DISTRIBUTION_MISMATCH` en la ÚLTIMA re-emisión de `create_sale_v2` (firma /37 intacta). **R-08 → SOLVED, NO VERIFIED:** la aplicación productiva §11g sigue pendiente (en producción vive la firma /36 — drift documentado; requiere `20261201130000` CxC primero). PR #1818 (R-09) verificado abierto e intacto — su integración es misión aparte (AGENTE 2) sobre el nuevo `main`. Cero escrituras en producción. Detalle: [worklog/12122026-r08-owner-authorized-merge.md](../../../worklog/12122026-r08-owner-authorized-merge.md).

**Movimientos 2026-12-12 (R-36):** misión ADNEGOCIO-R36-MAIN-PROTECTION-001 — **R-36 (OPS-002) VERIFIED.** Branch protection real de `main` aplicada por API (repo público: todas las funciones gratuitas): PR requerido antes de fusionar con **0 aprobaciones** (repo de mantenedor único — deuda de revisión externa documentada), status checks requeridos = los 3 incondicionales verificados empíricamente en los PR #1816/#1813/#1817/#1819 (`CI / TypeCheck + Lint + Unit Tests + Build`, `CI / Security Audit`, `Test Coverage / Unit & Integration Tests`, con `strict`), `enforce_admins` activo, force-push y borrado bloqueados, `required_linear_history` OFF (estrategia merge commits intacta), sin bypass ni restricciones de push adicionales. Evidencia: `PUT` HTTP 200, `GET /branches/main` → `protected:true`, `GET /branches/main/protection` HTTP 200, sonda `--probe R-36` verde (REMOTE_CHECK=1); diseño, límites y comandos reproducibles en [R-36-BRANCH-PROTECTION-PROPOSAL.md](./R-36-BRANCH-PROTECTION-PROPOSAL.md). La configuración se aplicó ANTES del PR documental (rama `fix/arch-r36-branch-protection`), que a su vez sirve de prueba viva de la política.

**Movimientos 2026-12-10:** continuidad del ciclo 2026-12-09 (reanudado desde el worklog: main avanzó a `7c6f3b767` con PTXXX-001 F1-F3 y el cierre #1812; 1 PR abierto ajeno al ciclo, #1813). **R-08 (POS-002) sigue IN_REVIEW — fix saneado según el hallazgo D2 del expediente PTXXX-001:** la re-emisión de `create_sale_v2` ahora parte del CUERPO SANEADO (0 cláusulas custom de SQLSTATE; parity byte a byte con el hotfix `evidence/e2e-hotfix-create_sale_v2.sql`; guard CI permanente 23/23 local) + bloque §13.8 que reconcilia server-side Σ(filas por línea) por (método, moneda) contra Σ(componentes), fail-closed `ERR_PAYMENT_DISTRIBUTION_MISMATCH` antes de cualquier escritura; alcance conservador sin falsos positivos demostrados sobre los flujos canónicos (vuelto, incidencias, transferencia pendiente, canal legacy sin filas). Validación de hoy: simulación semántica 9/9, guard test 23/23, batería RPC en la BD aislada CostproE2E re-ejecutada 10/10 (T2/T3 rechazan con `P0001` estándar — sin 502) y manifiesto replay 257 con `--check` MATCH. **NO fusionado por el agente:** el diff re-emite `create_sale_v2`, superficie de POS-001 (CRÍTICA certificada) — §6 fila 3 exige misión de remediación independiente y autorización del propietario; PR decision-ready. Sonda R-08 en el escáner (12 sondas). Reconciliación sin cambios de estado: nada en IN_REVIEW heredado; R-07 sigue SOLVED (la migración `20261208120000` NO fue aplicada en producción).

## ABIERTOS — ALTO (14)

| ID | Regla | Hallazgo | Evidencia | Clase | Verificación | Prioridad |
|---|---|---|---|---|---|---|
| R-35 | SEC-004 | Credenciales de larga vida (PAT, service_role, access token) sin calendario de rotación ni revocación de emergencia documentada. **Hallazgo 2026-12-08:** patrón de clave API Google (AIzaSy…) en el NOMBRE de una rama remota residual (2026-03-09) y capturado en `audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt:3`; la clave NO está en código | expediente commiteado `0b7e726fc` (2026-09-11); sonda con patrón AIzaSy (2026-12-08) | HYBRID | `risk-scan.mjs --probe R-35` (CERO secretos versionados; señala el expediente) | P2 |
| R-09 | POS-003 | Referencia de transferencia no exigida server-side en `p_payment_components` (ledger) | `20261125120000:1138,1159-1169` vs `:453-457` | AUTO | sin sonda v1 | P2 |
| R-16 | PRO-002 | Clientes duplicables (sin UNIQUE name/CI; alta sin dedup). Verificado 2026-11-30: `customers/route.ts` sin lógica de dedup | `20260726000002:26-28`; `customers/route.ts:57-75` | AUTO | `risk-scan.mjs --probe R-16` | P2 |
| R-19 | CAT-005 | Precios editables por cualquier rol de tienda (clerk incluido). Verificado 2026-11-30: la policy `products_tenant_update` permite a cualquier miembro de tienda; el patrón R-06 es replicable | `20260827000005:128`; consolidación 20261022000001 sin filtro de rol | HYBRID | `risk-scan.mjs --probe R-19` | P2 |
| R-21 | SEC-002 | ~63 funciones SECURITY DEFINER sin primitiva de auth (defensa solo por ACL); entre ellas `reset_store_data`, `process_inventory_adjustment` | allowlist v2 (126); `20261125132000/153000` | AUTO | sin sonda v1 — barrido incremental por lotes | P2 |
| R-33 | REP-001/FIN-002 | Tres definiciones coexistentes de «pagado» (columna desnormalizada, calculador TS, elegibilidad SQL Reporte Entrega) — cualquier writer nuevo rompe coherencia (ya ocurrió: R-01) | `20261124120200:65-111`; calculador | AUTO | sin sonda v1 | P2 |
| R-13 | DOC-003 | Vale de salida directo en 1 paso sigue abierto (sin aprobación). **Nota:** PR #1752 (2026-11-29) corrigió el asiento contable de vales y PILOT-004 (PR #1787, 2026-12-04) endureció el límite de confianza de la ruta (withAuth+zod+RPC server-side), pero NINGUNO cambió el control de flujo | `20261031120100:15-17`; `src/app/api/vale-salida/route.ts` (flujo directo vigente) | HUMAN | decisión del propietario: cerrar flujo directo o exigir aprobación | P2 |
| R-22 | SEC-003 | Rutas API sin zod / CSRF / rate-limit inconsistentes; dev bypass. **Progreso parcial:** PR #1734 (2026-11-27) SEC-003 fail-closed con gate CI de autenticación de rutas; 2026-12-08: las rutas gateway de PILOT-004..008 adoptan patrón withAuth+zod+rateLimit; cobertura repo-wide aún parcial | inventario 1-A §4-5; `scripts/audit-route-auth.cjs`; rutas `/api/catalog/*` y `/api/vale-salida` | AUTO | `node scripts/audit-route-auth.cjs` + conteo zod | P3 |
| R-12 | DOC-001 | `received_services`, `issue_slips`, `purchase_orders`, cash_flow fuera del trigger global de transiciones | `20260913000001:68-77` | AUTO | sin sonda v1 | P3 |
| R-17 | PRO-004/DOC-004 | `suppliers`/`customers` borrados FÍSICAMENTE en resets; soft delete asimétrico | `20260817000002:155` | AUTO | sin sonda v1 | P3 |
| R-23 | INV-007 | `conversion_factor` sin CHECK>0; fallback silencioso COALESCE(conv,1) en ~8 RPCs. Verificado 2026-11-30: 0 guards precisos en 645 migraciones | `20260803000002:158-227`; `20261116140000:780-820` | AUTO | `risk-scan.mjs --probe R-23` | P3 |
| R-24 | INV-004/INV-006 | Reserva de transferencia expira a 24 h con doc PENDIENTE → sobreventa y confirmación atascada | `20260802000002` | AUTO | sin sonda v1 | P3 |
| R-34 | SYS-001 | 4 tablas sin ENABLE RLS: `roles`, `tax_configurations`, `bulk_confirmation_tokens`, `idempotency_keys`. Verificado 2026-11-30 en migraciones | inventario 1-A §3 | AUTO | `risk-scan.mjs --probe R-34` | P3 |
| R-28 | SYS-006 | Esquema base fuera de migraciones (products/stores/profiles/transactions/suppliers...) + drift prod documentado | `audit-evidence/T0-DERIVA` | HUMAN | decisión del propietario: snapshot canónico versionado | P4 |

## EN REVISIÓN — PR abierto, fusión §6 pendiente (0)

*(vacío — R-08 fue fusionado el 2026-12-12 bajo autorización expresa del propietario, misión ADNEGOCIO-R08-OWNER-AUTHORIZED-MERGE-001; ver sección SOLVED.)*

| ID | Regla | Hallazgo (resumen) | Fix en PR | Fecha | Evidencia | Prioridad |
|---|---|---|---|---|---|---|---|

**Nota §6 (actualizada 2026-12-12):** el diff re-emite `create_sale_v2` — la superficie de POS-001 (CRÍTICA certificada, cumplimiento CUMPLE). Aunque el cambio es estrictamente aditivo (un guard nuevo; ningún camino certificado alterado) y la batería en aislada demuestra que los flujos canónicos pasan intactos, §6 fila 3 del modelo operativo reserva TODO cambio sobre reglas CRÍTICAS certificadas a una misión de remediación independiente con autorización del propietario. Esa autorización se recibió de forma expresa el 2026-12-12 (exclusiva para el PR #1814) y la fusión se ejecutó vía GitHub con merge commit `689d54f5c`, dejando que GitHub aplicara las protecciones de rama R-36 (3 checks obligatorios SUCCESS, `enforce_admins` activo). La política §6 se cumplió íntegramente: misión de remediación independiente (ciclo 2026-12-09/10) + «sí» documentado del dueño antes de fusionar.

## ABIERTOS — MEDIO (4)

| ID | Regla | Hallazgo | Evidencia | Clase | Verificación | Prioridad |
|---|---|---|---|---|---|---|
| R-14b | FIN-004 | Asimetría idempotencia contable: `fin_post_payment_annulment` no marca `status='reversed'` del asiento original | `20261124120000:169-180` | AUTO | sin sonda v1 | P3 |
| R-20 | SEC-001 | Whitelist constraint en audit_logs puede rechazar inserts con store_id NULL de tablas nuevas → pérdida silenciosa de auditoría | `20260726000001:149`; `20261030143000` | AUTO | sin sonda v1 | P3 |
| R-27 | SYS-003 | Split-brain realtime/cron: cron de auto-publish sin scheduler activo; 2 stacks realtime | `vercel.json`; ecosystem comentado | AUTO | sin sonda v1 | P4 |
| R-29 | SYS-004 | Fragilidad PostgREST por claves condicionales de firma (p_customer_ci/p_payment_components) | `route.ts:353,399` | AUTO | sin sonda v1 | P4 |

## ABIERTOS — BAJO (2)

| ID | Regla | Hallazgo | Evidencia | Clase | Verificación | Prioridad |
|---|---|---|---|---|---|---|
| R-30 | OPS-001 | `docs/branch-protection.md` obsoleto: declara cobertura ≥80% cuando los umbrales reales de `vitest.config.ts` son 50/40/40/45 (+30 en src/services), y describe una protección de rama que NO existe (R-36) | `vitest.config.ts:50`; `docs/branch-protection.md` | AUTO | `risk-scan.mjs --probe R-30` | P4 |
| R-32 | SEC-005 | `withAuth` degrada con warning de consola si falta service_role (detección por logs, no alerta). Verificado 2026-11-30: warning presente en `auth-middleware.ts:137` | `auth-middleware.ts:137` | AUTO | `risk-scan.mjs --probe R-32` | P4 |

## ACEPTADOS (política decidida, no defecto)

| ID | Regla | Hallazgo | Tratamiento |
|---|---|---|---|
| R-31 | OPS-001 | Churn extremo de funciones (1165 CREATE vs 456 únicas) fragiliza el análisis estático | Convención DROP+CREATE+ACL por re-emisión vigente (estándar §7); el escáner vigila que se respete |

## SOLVED — pendiente de aplicación §11g (2)

| ID | Regla | Hallazgo (resumen) | Resolución | Fecha | Evidencia |
|---|---|---|---|---|---|
| R-07 | PUR-002 | Dedup de factura por identidad de texto sin normalización de grafías (gap restante tras el hardening v2.23.0: `F-100` vs `f-100` / espacios internos) | `20261208120000_receipts_invoice_normalized_identity.sql`: `normalize_invoice_key` IMMUTABLE (trim → colapso de espacios → mayúsculas; conservadora, sin plegar acentos) + UNIQUE `idx_receipts_store_invoice_normalized` (store_id, clave) con guard fail-closed `ERR_INVOICE_NORMALIZED_CONFLICTS`. Cubre todos los writers de `receipts` sin tocar RPCs vivas (PUR-001 intacta). VERIFIED tras aplicación §11g | 2026-12-08 | sonda R-07 verde · PR del ciclo 2026-12-08 |
| R-08 | POS-002 | Σ payment_distributions por línea sin reconciliación server-side contra componentes (`20261125120000:435-459,787-793`; datos por línea falsos sin detección automática) | `20261209120000_cp_pos002_payment_distribution_reconciliation.sql`: re-emisión de `create_sale_v2` (37 args) desde el CUERPO SANEADO PTXXX-001 + bloque §13.8 — Σ(filas) por (método, moneda) DEBE reconciliar con Σ(componentes) ±0.01, fail-closed `ERR_PAYMENT_DISTRIBUTION_MISMATCH` ANTES de cualquier escritura. **Fusionado a `main` por autorización expresa del propietario** (merge commit `689d54f5c`, 2026-12-12, método merge). VERIFIED tras aplicación §11g (requiere `20261201130000` CxC primero; en producción vive la firma /36 — drift documentado) | 2026-12-09/12 | simulación 9/9 · guard CI 23/23 · batería RPC aislada 10/10 con ROLLBACK y cero residuos · manifiesto replay 260 `--check` MATCH · writers 122/76/169 · sonda R-08 en el escáner · PR #1814 fusionado (misión ADNEGOCIO-R08-OWNER-AUTHORIZED-MERGE-001) |

## VERIFICADOS — HISTÓRICO (14)

Todos los críticos originales están cerrados. La cadena principal venta→pago→inventario está certificada (CP-BRA-R06-FINAL-CERTIFICATION-001, 16/16 reglas críticas).

| ID | Regla | Hallazgo (resumen) | Resolución | Fecha | Evidencia |
|---|---|---|---|---|---|
| R-36 | OPS-002 | Rama `main` sin branch protection real (API 404 «Branch not protected»); el SOP lo prohibe por disciplina, no por enforcement | Branch protection aplicada por API (misión ADNEGOCIO-R36-MAIN-PROTECTION-001): PR requerido con 0 aprobaciones (mantenedor único), 3 status checks incondicionales con `strict`, `enforce_admins`, sin force-push ni borrado, linear history OFF (merge commits); diseño, límites y comandos reproducibles en [R-36-BRANCH-PROTECTION-PROPOSAL.md](./R-36-BRANCH-PROTECTION-PROPOSAL.md) | 2026-12-12 | `GET /branches/main/protection` HTTP 200 · `protected:true` · sonda `--probe R-36` verde |
| R-18 | CAT-004 | Variantes mutables por upsert directo del cliente sin RPC/auditoría; `price_change_history` solo client-side | PILOT-007 Catalog Write Gateway: variantes por `POST/PATCH/DELETE /api/catalog` (withAuth+zod+rateLimit, autorización server-side) y RPC transaccional `bulk_update_product_prices` con historial server-side; 0 mutaciones cliente (verificado) | 2026-12-08 | PR #1798 · `20261206120000` · sonda R-18 verde |
| R-10 | DOC-002/POS | CI/nombre del cliente con transferencia exigidos solo en frontend | El PR #1742 incluía FASE 2 backend (commit 182136e11): puerta fail-closed `ERR_TRANSFER_IDENTITY_REQUIRED` en `create_sale_v2` (nombre+CI+teléfono del pagador); lib de mapeo + tests; pools legacy fuera de alcance (documentado) | 2026-12-08 | PR #1742 · `20261128120000_cp_pos_transfer_identity_validation.sql` · sonda R-10 verde |
| R-01 | FIN-002/REP-001 | Rama `production_order\|work` perdida al reemitir el trigger de pagos | Trigger reemitido con las 3 ramas + gate/lock en register_supplier_payment (20261126140000), §11g 9/9 | 2026-11-25 | PR #1717 · docs/audits/CP-BRA-REMEDIATION-001/ |
| R-02 | FIN-009/REP-001 | Tasa fija 450 hardcodeada en CxC | Helper canónico `src/lib/accounts-receivable/rates.ts` + bloque `unrated` transparente | 2026-11-25 | PR #1718 · CP-BRA-REMEDIATION-001 |
| R-04 | PUR-003/FIN-005 | `void_reception_with_reversal` no revierte pagos de recepciones anuladas | Guards fail-closed en las 4 vías (20261126120000), verificado en producción | 2026-11-25 | PR #1716 · CP-BRA-FINAL-VERIFICATION |
| R-05 | INV-005 | `confirm_inventory_adjustment` sobrescribe stock sin gate de rol ni auditoría | Gate `has_store_role_as({admin,manager,encargado})` fail-closed + auditoría transaccional `ADJUSTMENT_CONFIRMED` (20261126170000); migración aplicada §11g; E2E aislada 16/16 | 2026-11-27 | PRs #1723/#1725 · docs/audits/CP-BRA-R05-APPROVAL-AND-R25-R26-REMEDIATION-001/R05-APPROVAL-AND-DEPLOY.md |
| R-06 | PUR-001 | Confirmación/anulación de recepciones sin gate de rol | Matriz de autorización en 3 capas (BD + rutas + UI) según decisión del propietario (20261128120000); §11g aplicado 23/23; batería 40/40; certificación final 16/16 | 2026-11-28 | PR #1739 · docs/audits/CP-BRA-R06-FINAL-CERTIFICATION-001/ |
| R-11 | POS-006 | `payment_incidents[]` desactivaba PT011 sin verificación server | Validación server-side obligatoria (20261126150000); política decidida 2026-11-27: sin tope monetario, sin % y sin supervisor (decisión expresa) | 2026-11-27 | PR #1719 · §0.4 del propietario |
| R-14 | FIN-008/004 | Reversión de pago sin guard de período fiscal cerrado | Guard `ERR_PAYMENT_IN_CLOSED_FISCAL_PERIOD` + excepción admin auditada | 2026-11-25 | PR #1717 · CP-BRA-REMEDIATION-001 |
| R-15 | PRO-001 | Proveedores duplicables; incidente real «Tienda Pueblo» $19,435 | RPC `create_supplier_local` con dedup por nombre normalizado/NIT/teléfono + confirmación explícita auditada; sin UNIQUE (decisión §8.4) | 2026-11-25 | PR #1720 · CP-BRA-REMEDIATION-001 |
| R-25 | FIN-002/FIN-011 | Vías single de pagos a OT con cliente de sesión contra ACL service_role-only | Vías single con cliente administrativo tras gate `canManageStore`; batería E2E 16/16 vía API real | 2026-11-27 | PR #1728 · R25-R26-REMEDIATION.md §1 |
| R-26 | FIN-002/FIN-011 | Pre-check de `register_supplier_payment_batch` no neteaba contra-filas reversal | Cambio quirúrgico del único SUM con el CASE del motor single (20261127120000); §11g aplicado (body_hash 9ab5db94) | 2026-11-27 | PRs #1729/#1730 · R25-R26-REMEDIATION.md §2 |
| R-03 | FIN-013 | Pagos a OT vía loop no atómico sin asiento ni saldo | Rama OT del trigger + `register_ot_payment_batch` atómico por orden (20261127140000); batería 17/17; reversión de pagos OT excluida por decisión vigente | 2026-11-27 | PR #1732 · CP-BRA-FINAL-COMPLIANCE-CLOSURE-001 |

## GOBERNANZA — misión R-36 2026-12-12 (protección de `main`)

Misión ADNEGOCIO-R36-MAIN-PROTECTION-001 (autorización expresa del propietario: inspección, configuración de la protección de `main`, documentación y PR documental con merge commit). **Fase 0 — auditoría:** `GET /branches/main` → `protected:false`; `GET /branches/main/protection` → 404; `GET /rulesets` → `[]` (sin reglas, sin restricciones de push, sin requisitos de PR, sin checks requeridos, sin bypass); `main` = `86f1d8b06a576211856ee482a7e4f09cb13d3680` (SHA de referencia del cierre de seguridad — sin deriva) con los PR #1816/#1813/#1817/#1819 merged por merge commit. **Fase 1 — diseño** validado contra los workflows reales y el dictamen A2 (2026-10-21): se exigen SOLO los 3 checks incondicionales (los gates con `paths:` no se reportan en PRs documentales — evidencia viva #1437 y #1819, quedan en «Expected» indefinidamente si se exigen); gates por rutas y E2E Aislado siguen corriendo como gates visibles de workflow. **Fase 2 — implementación** por API (branch protection clásica; repo público = todas las funciones gratuitas). **Fase 3 — verificación** por API de los 9 controles + sonda R-36 verde. **Fase 5 — integración:** PR documental en rama exclusiva `fix/arch-r36-branch-protection`, fusionado por merge commit bajo la nueva política (comprueba que un PR normal ejecuta sus workflows y cumple la política de checks). Residual documentado: revisión externa de PRs (mantenedor único, 0 aprobaciones), gates por rutas/E2E no requeridos, escape administrativo auditable.

## GOBERNANZA — ciclo diario 2026-12-10 (continuidad v2.2)

Contexto: main avanzó de `7152ffcff` a `7c6f3b767` entre sesiones (PTXXX-001 F1-F3 + cierre ADNEGOCIO-ARCH-GLOBAL-001 #1812, ambos por otra misión). El escáner arrancó verde (esquema + consistencia + 11 sondas); sin IN_REVIEW heredado; 1 PR abierto ajeno al ciclo (#1813, H-03 — no se toca).

1. **Coordinación PTXXX-001 (hallazgo D2) aplicada:** el expediente `ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION` documentó que la rama WIP R-08 re-emitía `create_sale_v2` conservando 5 cláusulas custom de SQLSTATE (bloqueadas por el guard CI permanente desde el 2026-12-09) y había sido aplicada out-of-band a la aislada. La rama se fusionó con main (`0a1f489d5`) y la migración se **saneó**: cuerpo byte a byte con el hotfix `evidence/e2e-hotfix-create_sale_v2.sql` (parity verificada por script — 1240 líneas, 0 cláusulas, mensajes `ERR_*` conservados, guard §13.8 intacto).
2. **Validación 2026-12-10:** guard CI `ptxxx-001-saneamiento-migration.test.ts` 23/23 local; simulación semántica §13.8 9/9; manifiesto replay regenerado — 257 incluidos, digest `7f83adcd12e357bf…`, `--check` MATCH; batería RPC en la BD AISLADA re-ejecutada con el cuerpo saneado 10/10 (validador actualizado para tolerar el estado post-fix ya aplicado por D2 y ser re-ejecutable): APPLY idempotente, ACL espejo correcta, T1 canónica éxito, T2 falsificada y T3 divergencia rechazadas con **`P0001` estándar (sin 502)**, T4 legacy sin regresión, T5 re-aplicación idempotente, higiene con ROLLBACK (cero residuos).
3. **Deriva productiva documentada:** en producción vive la firma /36 de `create_sale_v2` (CxC `20261201130000` pendiente de su propia compuerta §11g; drift declarado en `ci-gate-allowlist.json`). La migración R-08 solo aplica tras que esa base entre por canal gobernado — el PR lo declara en notas de aplicación.
4. **Fusión NO aplicada (§6 fila 3, re-verificado hoy):** POS-001 es CRÍTICA y quedó CERTIFICADA con `create_sale_v2` sin cambios (CERTIFICATION-FINAL.md, fila 8); POS-002 es CRÍTICA en el manifiesto. El PR del fix queda decision-ready para el «sí/no» del propietario; el PR de bookkeeping (este registro + sonda) sí se fusiona según §6 fila 1.
5. **Escáner:** 12 sondas (se añadió R-08 en el ciclo 12-09). En main (sin la migración del fix) la sonda R-08 señala riesgo abierto — consistente con IN_REVIEW; tras el merge del propietario señalará cerrado.

## GOBERNANZA — ciclo diario 2026-12-09 (v2.1 → v2.2)

Contexto: sandbox reciclado entre ciclos; el día se reanudó desde el worklog (protocolo 11a/11f) sobre main `7152ffcff` (PILOT-010 fusionado por otra misión el 2026-12-09 con aplicación productiva §11g de `20261209000000` — ledger fila 97). Escáner verde al inicio (esquema + consistencia MD↔JSON + 11 sondas). 0 PRs abiertos heredados; #1806/#1807 del ciclo anterior verificados fusionados (`9760e72d8`/`a1b024657`).

1. **Riesgo principal del día:** R-08 (POS-002, ALTO P2, AUTO, OPEN — primero por severidad/prioridad/FIFO entre R-08/R-09/R-16/R-21/R-33, todos anclados en 2026-11-30; coincidía con el plan dejado el 2026-12-08). Diagnóstico: la estructura de `items[].payments` ya se valida fail-closed (ERR_ITEM_PAYMENTS_INVALID), pero Σ(filas)↔Σ(componentes) nunca se cruzó server-side — el cliente canónico deriva los componentes de las MISMAS filas (`buildPaymentComponents`), así que toda divergencia solo puede venir de un payload incoherente.
2. **Fix (PR del ciclo, rama `fix/risk-08-20261209`):** migración `20261209120000` con re-emisión verbatim de `create_sale_v2` (37 args vigentes desde `20261201130000`) + bloque §13.8 (reconciliación fail-closed antes de cualquier escritura, alcance conservador con cero falsos positivos sobre los flujos canónicos: vuelto/settlement, MISIÓN-FLEX, transferencia pendiente CxC y canal legacy sin filas se verificaron uno a uno contra el código del hook y del cliente). Diff contra la fuente limitado a cabecera, DROP (37 args), DECLARE y §13.8 — verbatim confirmado por diff estructural.
3. **Validación:** simulación semántica del bloque 9/9 (`scripts/r08/validate-r08-reconciliation.mjs`) y batería RPC real contra la BD AISLADA CostproE2E 10/10 (`scripts/r08/e2e-validate-r08.mjs`): PRE sin guard → APPLY → POST con guard + firma intacta + ACL espejo → T1 canónica éxito · T2 falsificada rechazada · T3 divergencia USD por grupo rechazada · T4 legacy éxito · T5 re-aplicación idempotente — todo con claims simulados y BEGIN…ROLLBACK (higiene verificada: 0 ventas QA, 0 claves r08-*, 0 tasas residuales). Manifiesto replay regenerado (--check MATCH, 254 incluidos).
4. **Fusión NO aplicada (§6 fila 3):** el diff re-emite `create_sale_v2`, superficie de POS-001 (CRÍTICA certificada). El cambio es aditivo y la batería en aislada demuestra que no rompe nada canónico, pero la política v1 vigente reserva los cambios sobre reglas críticas certificadas a misión independiente con autorización del propietario. PR abierto decision-ready; R-08 → IN_REVIEW con sonda de regresión en el escáner (vigila el guard en la ÚLTIMA re-emisión de la función). Estados: 13 VERIFIED · 1 IN_REVIEW (R-08) · 1 SOLVED (R-07, §11g pendiente) · 21 OPEN · 1 ACCEPTED.
5. **Reconciliación sin cambio de estado:** R-07 sigue SOLVED — verificado que la migración `20261208120000` NO fue aplicada en producción (el expediente PILOT-010 la menciona solo como «no la modifica»; el ledger §11g de esa misión aplicó `20261209000000`). Su aplicación §11g sigue pendiente de canal gobernado o misión dedicada.

## GOBERNANZA — ciclo diario 2026-12-08 (v2.0 → v2.1)

Contexto: el ciclo no corrió entre el 01 y el 07/12 (el sandbox se recicló y el cron encontró el entorno vacío); hoy se reanudó desde el worklog (protocolo 11a/11f) sobre main `2bfb3ad8f`, con el escáner verde (esquema + consistencia MD↔JSON). Entre ambas fechas main absorbió PILOT-001..008, B-8 y varios gateways — por eso la reconciliación de hoy es amplia.

1. **Estados desactualizados corregidos con evidencia:** R-10 → VERIFIED (la puerta server-side `ERR_TRANSFER_IDENTITY_REQUIRED` entró con el PR #1742 el 2026-11-28; el registro v2.0 decía «falta server-side» — erróneo) y R-18 → VERIFIED (PILOT-007/#1798 eliminó el upsert directo de variantes en cliente y movió el historial de precios a RPC transaccional).
2. **Sondas de regresión añadidas (modelo §9):** R-10 y R-18 (ambas conservadoras; señal de falso-abierto imposible: verifican presencia de la puerta/gateway, no su ausencia).
3. **Hallazgo nuevo (R-35):** patrón de credencial Google (AIzaSy…) en el nombre de una rama remota residual (2026-03-09) y capturado en `audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt:3` (expediente commiteado). La clave NO está en código. El escáner se amplió con el patrón AIzaSy y hoy lo señala. Decisión/propietario: revocar clave, borrar rama residual, enmascarar expediente.
4. **Evidencia reconciliada sin cambio de estado:** R-07 (anchor 20260124 obsoleto; gap restante = normalización de grafías — fix del día), R-13 (PILOT-004 endureció límite de confianza, NO el flujo), R-22 (gateways con zod+rateLimit; cobertura parcial), R-36 (404 re-verificado hoy + propuesta decision-ready).
5. **R-07 no se cierra a medias:** el estado pasa a SOLVED solo cuando el fix del día (identidad normalizada de factura) esté fusionado; hoy se mantiene OPEN con evidencia actualizada.

## GOBERNANZA — fix R-07 (ciclo 2026-12-08, PR separado)

El fix del día se abrió en rama independiente `fix/risk-07-20261208` (migración + sonda + este registro, mismo commit base que el PR de bookkeeping #1806). Contenido: `20261208120000_receipts_invoice_normalized_identity.sql` (función `normalize_invoice_key` IMMUTABLE PARALLEL SAFE + índice único funcional `idx_receipts_store_invoice_normalized` + guard fail-closed que lista conflictos accionables) y sonda R-07 en el escáner. El estado R-07 pasa a **SOLVED** en el mismo PR del fix (modelo §4/§5.7: PR fusionado + validación local) y a **VERIFIED** cuando la migración se aplique en producción por el canal gobernado §11g — la sonda vigila la regresión en main desde el mismo día.

## GOBERNANZA — reconciliación 2026-11-30 (v1.1 → v2.0)

Método (todo reproducible): API de GitHub (PRs fusionados, protección de rama), expedientes en `docs/audits/`, presencia de migraciones en `main`, grep de anchors de código, y `scripts/quality/risk-scan.mjs`.

1. **Estados desactualizados corregidos con evidencia:** R-05 y R-06 estaban RESUELTOS y aplicados en producción (PRs #1723/#1725 y #1739 fusionados 2026-11-26/28; expedientes de aplicación §11g en `docs/audits/`), pero el registro v1.1 los mostraba pendientes de fusión/decisión. Hoy: VERIFIED.
2. **Colisión de IDs corregida:** los IDs R-25 y R-26 existían dos veces (CRÍTICOS resueltos y ALTOS abiertos). Los ALTOS se renumeran: R-25 → **R-33** (tres definiciones de «pagado») y R-26 → **R-34** (4 tablas sin RLS). Los expedientes históricos conservan sus IDs originales.
3. **Progreso parcial registrado:** R-22 (PR #1734: gate CI de autenticación de rutas SEC-003) y R-10 (PR #1742: identidad del pagador en transferencias).
4. **Riesgos nuevos (con evidencia del día):** R-35 (credenciales de larga vida sin rotación) y R-36 (main sin branch protection real — 404 verificado). Prioridad P2 y P1 respectivamente; ambos HYBRID.
5. **Verificaciones negativas honestas:** R-13, R-16, R-19, R-23, R-30, R-32, R-34 se re-verificaron contra el código/migraciones de `main` y siguen ABIERTOS (el escáner v1 tenía sondas laxas que daban falsos «resueltos»; se refinaron).
6. **Política v2.0:** ciclo diario automatizado (ver RISK-OPERATING-MODEL.md) sin romper la política v1 para reglas críticas certificadas.

## Distribución y lectura

- **ABIERTOS: 20** (14 ALTO · 4 MEDIO · 2 BAJO) + 0 IN_REVIEW + 2 SOLVED (§11g pendiente: R-07, R-08) + 14 VERIFIED + 1 ACCEPTED = 37 riesgos registrados.
- Los 7 críticos originales están VERIFICADOS; 16/16 reglas críticas certificadas (CP-BRA-R06-FINAL-CERTIFICATION-001).
- Patrón dominante histórico (4/7 críticos): writer nuevo o re-emisión que no reemitió todas las rutas de una regla ya existente → respaldo del requisito §7 del estándar.
- Prioridad inmediata: **integración de R-09 (PR #1818 — misión aparte del AGENTE 2 sobre el nuevo `main` `689d54f5c`)** y los AUTO P2 restantes (R-16, R-21, R-33) para el ciclo diario. R-07 y R-08 esperan aplicación §11g en producción (R-08 requiere `20261201130000` CxC primero). R-36 cerrado 2026-12-12 (branch protection de `main` aplicada y verificada — ver VERIFICADOS y GOBERNANZA de hoy).
- El índice machine-readable (`risk-register.json`) es la fuente para el agente; este MD es la vista humana. `risk-scan.mjs` valida que ambas vistas estén siempre sincronizadas.
