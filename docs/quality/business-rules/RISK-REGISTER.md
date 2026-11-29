# REGISTRO DE RIESGOS — COSTPRO 4 (CP-BRA-001)

**Versión:** 2.0 · **Fecha:** 2026-11-30 (reconciliación con evidencia + ciclo diario) · **Commit base:** main `0672129ed`
**Gestión:** CICLO DIARIO según [RISK-OPERATING-MODEL.md](./RISK-OPERATING-MODEL.md) · Índice machine-readable: [risk-register.json](./risk-register.json) · Escáner: [scripts/quality/risk-scan.mjs](../../../scripts/quality/risk-scan.mjs)
**Clasificación:** CRÍTICO (dinero/movimientos incorrectos/corrupción de inventario/aislamiento/trazabilidad/operaciones ilegítimas) · ALTO (documentos, saldos, relaciones, reportes; duplicados; reconstrucción manual) · MEDIO (funcional sin impacto directo demostrado) · BAJO (usabilidad/docs/mantenimiento).

## Cómo leer este registro (v2.0)

| Campo | Valores |
|---|---|
| **Estado** | `OPEN` → `IN_PROGRESS` → `IN_REVIEW` → `SOLVED` → `VERIFIED` (o `ACCEPTED` cuando el propietario decide que no es defecto) |
| **Clase** | `AUTO` (el agente diario lo corrige de punta a punta vía PR) · `HUMAN` (requiere decisión del propietario) · `HYBRID` (decisión + implementación automatizable) |
| **Regla de oro** | Ningún cambio de estado sin evidencia verificable (comando, PR, expediente en `docs/audits/` o salida del escáner). |

**Política v2.0:** los hallazgos AUTO se corrigen diariamente por el agente (rama propia + PR + CI verde; jamás commits directos a `main`). Los HUMAN/HYBRID se dejan con propuesta lista para decisión del propietario. Los riesgos sobre reglas CRÍTICAS certificadas siguen requiriendo misión de remediación independiente (política v1 §remediación, vigente). Probabilidad histórica: A=alta, M=media, B=baja.

## ESTADO VIVO (2026-11-30)

| Métrica | Valor |
|---|---|
| Verificados (cerrados con evidencia) | **11** — R-01, R-02, R-03, R-04, R-05, R-06, R-11, R-14, R-15, R-25, R-26 |
| Abiertos | **25** — 18 ALTO · 5 MEDIO · 2 BAJO |
| Abiertos por clase | AUTO 20 · HYBRID 3 (R-19, R-35, R-36) · HUMAN 2 (R-13, R-28) |
| Aceptados (política, no defecto) | 1 — R-31 |

**Últimos movimientos (2026-11-30):** reconciliación completa — R-05 y R-06 pasan a VERIFIED (estaban resueltos en la realidad y el registro los mostraba pendientes), colisión de IDs resuelta (ALTOS R-25/R-26 → R-33/R-34), progreso parcial en R-22 (PR #1734) y R-10 (PR #1742), dos riesgos nuevos (R-35, R-36). Ver §GOBERNANZA.

## ABIERTOS — ALTO (18)

| ID | Regla | Hallazgo | Evidencia | Clase | Verificación | Prioridad |
|---|---|---|---|---|---|---|
| R-36 | OPS-002 | **NUEVO 2026-11-30:** rama `main` SIN branch protection real (la API responde 404 «Branch not protected»); el SOP lo prohibe por disciplina, no por enforcement. El doc `docs/branch-protection.md` describe reglas que nunca se aplicaron | `GET /repos/.../branches/main/protection` = 404 verificado 2026-11-30; `docs/branch-protection.md` | HYBRID | `risk-scan.mjs --probe R-36` (remota con `REMOTE_CHECK=1`) | **P1** |
| R-35 | SEC-004 | **NUEVO 2026-11-30:** credenciales de larga vida (PAT, service_role, access token) en texto plano local sin calendario de rotación ni procedimiento de revocación de emergencia documentado | SOP de sesión local; nunca versionadas (`git check-ignore` PASS) | HYBRID | `risk-scan.mjs --probe R-35` (vigila que sigan CERO secretos versionados) | P2 |
| R-07 | PUR-002 | Dedup de factura por `'supplier \| invoice'` sensible a grafías; identidad por concatenación de texto | `20260124:117-125`; CP-AP §4.2 | AUTO | sin sonda v1 — verificar manualmente al corregir | P2 |
| R-08 | POS-002 | Σ payment_distributions por línea sin reconciliación server-side contra total/componentes | `20261125120000:435-459,787-793` | AUTO | sin sonda v1 | P2 |
| R-09 | POS-003 | Referencia de transferencia no exigida server-side en `p_payment_components` (ledger) | `20261125120000:1138,1159-1169` vs `:453-457` | AUTO | sin sonda v1 | P2 |
| R-16 | PRO-002 | Clientes duplicables (sin UNIQUE name/CI; alta sin dedup). Verificado 2026-11-30: `customers/route.ts` sin lógica de dedup | `20260726000002:26-28`; `customers/route.ts:57-75` | AUTO | `risk-scan.mjs --probe R-16` | P2 |
| R-18 | CAT-004 | Variantes mutables por upsert directo del cliente sin RPC/auditoría; `price_change_history` solo client-side | `useProducts.ts:600-614` | AUTO | sin sonda v1 | P2 |
| R-19 | CAT-005 | Precios editables por cualquier rol de tienda (clerk incluido). Verificado 2026-11-30: la policy `products_tenant_update` permite a cualquier miembro de tienda; el patrón R-06 es replicable | `20260827000005:128`; consolidación 20261022000001 sin filtro de rol | HYBRID | `risk-scan.mjs --probe R-19` | P2 |
| R-21 | SEC-002 | ~63 funciones SECURITY DEFINER sin primitiva de auth (defensa solo por ACL); entre ellas `reset_store_data`, `process_inventory_adjustment` | allowlist v2 (126); `20261125132000/153000` | AUTO | sin sonda v1 — barrido incremental por lotes | P2 |
| R-33 | REP-001/FIN-002 | Tres definiciones coexistentes de «pagado» (columna desnormalizada, calculador TS, elegibilidad SQL Reporte Entrega) — cualquier writer nuevo rompe coherencia (ya ocurrió: R-01) | `20261124120200:65-111`; calculador | AUTO | sin sonda v1 | P2 |
| R-13 | DOC-003 | Vale de salida directo en 1 paso sigue abierto (sin aprobación). **Nota:** PR #1752 (2026-11-29) corrigió el asiento contable de vales, NO el control de flujo | `20261031120100:15-17` | HUMAN | decisión del propietario: cerrar flujo directo o exigir aprobación | P2 |
| R-22 | SEC-003 | Rutas API sin zod / CSRF / rate-limit inconsistentes; dev bypass. **Progreso parcial:** PR #1734 (2026-11-27) SEC-003 fail-closed con gate CI de autenticación de rutas (`scripts/audit-route-auth.cjs`); quedan zod/CSRF/rate-limit | inventario 1-A §4-5; `scripts/audit-route-auth.cjs` | AUTO | `node scripts/audit-route-auth.cjs` + conteo zod | P3 |
| R-12 | DOC-001 | `received_services`, `issue_slips`, `purchase_orders`, cash_flow fuera del trigger global de transiciones | `20260913000001:68-77` | AUTO | sin sonda v1 | P3 |
| R-17 | PRO-004/DOC-004 | `suppliers`/`customers` borrados FÍSICAMENTE en resets; soft delete asimétrico | `20260817000002:155` | AUTO | sin sonda v1 | P3 |
| R-23 | INV-007 | `conversion_factor` sin CHECK>0; fallback silencioso COALESCE(conv,1) en ~8 RPCs. Verificado 2026-11-30: 0 guards precisos en 645 migraciones | `20260803000002:158-227`; `20261116140000:780-820` | AUTO | `risk-scan.mjs --probe R-23` | P3 |
| R-24 | INV-004/INV-006 | Reserva de transferencia expira a 24 h con doc PENDIENTE → sobreventa y confirmación atascada | `20260802000002` | AUTO | sin sonda v1 | P3 |
| R-34 | SYS-001 | 4 tablas sin ENABLE RLS: `roles`, `tax_configurations`, `bulk_confirmation_tokens`, `idempotency_keys`. Verificado 2026-11-30 en migraciones | inventario 1-A §3 | AUTO | `risk-scan.mjs --probe R-34` | P3 |
| R-28 | SYS-006 | Esquema base fuera de migraciones (products/stores/profiles/transactions/suppliers...) + drift prod documentado | `audit-evidence/T0-DERIVA` | HUMAN | decisión del propietario: snapshot canónico versionado | P4 |

## ABIERTOS — MEDIO (5)

| ID | Regla | Hallazgo | Evidencia | Clase | Verificación | Prioridad |
|---|---|---|---|---|---|---|
| R-10 | DOC-002/POS | CI/nombre del cliente con transferencia exigidos solo en frontend. **Progreso parcial:** PR #1742 (2026-11-28) exige identidad del pagador en ventas con transferencia (capa UI/flujo); falta validación server-side | `route.ts:139-143`; `POSExpressMode.tsx:353-361` | AUTO | sin sonda v1 | P3 |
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

## VERIFICADOS — HISTÓRICO (11)

Todos los críticos originales están cerrados. La cadena principal venta→pago→inventario está certificada (CP-BRA-R06-FINAL-CERTIFICATION-001, 16/16 reglas críticas).

| ID | Regla | Hallazgo (resumen) | Resolución | Fecha | Evidencia |
|---|---|---|---|---|---|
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

## GOBERNANZA — reconciliación 2026-11-30 (v1.1 → v2.0)

Método (todo reproducible): API de GitHub (PRs fusionados, protección de rama), expedientes en `docs/audits/`, presencia de migraciones en `main`, grep de anchors de código, y `scripts/quality/risk-scan.mjs`.

1. **Estados desactualizados corregidos con evidencia:** R-05 y R-06 estaban RESUELTOS y aplicados en producción (PRs #1723/#1725 y #1739 fusionados 2026-11-26/28; expedientes de aplicación §11g en `docs/audits/`), pero el registro v1.1 los mostraba pendientes de fusión/decisión. Hoy: VERIFIED.
2. **Colisión de IDs corregida:** los IDs R-25 y R-26 existían dos veces (CRÍTICOS resueltos y ALTOS abiertos). Los ALTOS se renumeran: R-25 → **R-33** (tres definiciones de «pagado») y R-26 → **R-34** (4 tablas sin RLS). Los expedientes históricos conservan sus IDs originales.
3. **Progreso parcial registrado:** R-22 (PR #1734: gate CI de autenticación de rutas SEC-003) y R-10 (PR #1742: identidad del pagador en transferencias).
4. **Riesgos nuevos (con evidencia del día):** R-35 (credenciales de larga vida sin rotación) y R-36 (main sin branch protection real — 404 verificado). Prioridad P2 y P1 respectivamente; ambos HYBRID.
5. **Verificaciones negativas honestas:** R-13, R-16, R-19, R-23, R-30, R-32, R-34 se re-verificaron contra el código/migraciones de `main` y siguen ABIERTOS (el escáner v1 tenía sondas laxas que daban falsos «resueltos»; se refinaron).
6. **Política v2.0:** ciclo diario automatizado (ver RISK-OPERATING-MODEL.md) sin romper la política v1 para reglas críticas certificadas.

## Distribución y lectura

- **ABIERTOS: 25** (18 ALTO · 5 MEDIO · 2 BAJO) + 1 ACCEPTED + 11 VERIFIED = 37 riesgos registrados.
- Los 7 críticos originales están VERIFICADOS; 16/16 reglas críticas certificadas (CP-BRA-R06-FINAL-CERTIFICATION-001).
- Patrón dominante histórico (4/7 críticos): writer nuevo o re-emisión que no reemitió todas las rutas de una regla ya existente → respaldo del requisito §7 del estándar.
- Prioridad inmediata: R-36 (P1, protección de rama) y los AUTO P2 (R-07, R-08, R-09, R-16, R-18, R-21, R-33) para el ciclo diario.
- El índice machine-readable (`risk-register.json`) es la fuente para el agente; este MD es la vista humana. `risk-scan.mjs` valida que ambas vistas estén siempre sincronizadas.
