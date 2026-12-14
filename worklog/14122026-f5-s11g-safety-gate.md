# Worklog — 14/12/2026 — ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001

**Misión:** última auditoría de seguridad y reversibilidad antes de la aplicación productiva gobernada
§11g del plan F5: dictamen GO/NO-GO por migración + procedimiento de recuperación que preserve todos
los datos históricos. **Sin escrituras ni aplicaciones en producción** (READ-ONLY). R-07 permanece
SOLVED, no VERIFIED.
**Rama fix:** `fix/f5-s11g-supplier-invoice-protection-20261214` (PR #1839) · **Rama docs:**
`docs/f5-s11g-safety-gate-20261214` (este cierre documental).
**Worktree:** `/home/z/my-project/Costpro-F5GATE` desde `origin/main` `ad171fa807` (verificado en
vivo vía API). El checkout principal vive en `fix/arch-r36-branch-protection` (otra misión) — NO tocado.

## Fase 0 — Preflight

- `main` real GitHub: `ad171fa807` (Merge PR #1838). Avances respecto al cierre F5 anterior: PR #1834
  (responsive, merge `552a36c927`) y PR #1838 (closure-docs). **Fusiones verificadas por API:**
  #1832 MERGED (`b3c43392a`, 2026-12-13T13:38Z), #1833 MERGED (`efc10f5cc`, 14:05Z), #1836 MERGED
  (`43245e8e9`, 2026-12-14T13:20Z).
- Expediente F5 leído íntegro (PRODUCTION-PREFLIGHT.md con §8.1/§8.2, evidence 2026-12-12) +
  worklogs R-07 (`13122026-r07-invoice-identity.md`) y F5-doc (`14122026-f5-doc-consistency.md`).
- Migración correctiva `20261213120000` leída completa (705 líneas, guard, DOWN documentado en
  cabecera, verificación interna); histórica `20261208120000` (guard sin proveedor); batería
  `r07-supplier-invoice-battery-e2e.mjs` (NET-ZERO antes del ROLLBACK: «el DOWN restaura el índice
  R-07 que colisionaría con el par FAC-0009 si viviera»).

## Fase 1 — Auditoría producción READ-ONLY (`scripts/s11g-safety-gate-prod-audit.mjs`)

Evidencia: `ADNEGOCIO-ARCH-FIN-F5-001/evidence/s11g-safety-gate-prod-20261214.json`. Hallazgos:

- **Par FAC-0009 INTACTO:** `d5f3a77b…` Tienda Pueblo `FAC-0009` (35.490, active, 2026-10-26) +
  `55ed12df…` Juan Carlos `Fac-0009` (4.877, active, 2026-11-06), misma tienda `5e6fe821…`.
- **Clave final (tienda+proveedor+factura norm.): 0 grupos de conflicto** → A2 aplicable limpia.
- **Clave R-07 SIN proveedor: 1 grupo** (el par FAC-0009) → **el índice antiguo NO puede reconstruirse**
  mientras las dos recepciones legítimas existan (verificación 2 del encargo, demostrada en vivo).
- `receipts.supplier` **nullable sin CHECK** (solo CHECKs de payment_method/payment_status/status);
  RLS `receipts_insert_rls` (INSERT a encargado activo|superadmin) → GAP de proveedor (Fase 3).
- Ledger: 99 filas, max id 103 (última `20261211120000` D1-D4); **ninguna candidata registrada**.
- 7 operaciones en estado pre-aplicación confirmado: vales fn=0/0 pending; CxC columnas=0/regla=0;
  receipts fn_invkey=0/fn_supkey=0/B1 VIVO; R-08 guard=f; R-09 guard=f; R-16 fn=0; R-19 fn+trg=0.
  `create_sale_v2` = **/36** sin p_transfer_pending/guards → cadena CxC→R-08→R-09 obligatoria.
- Volumetría: 1.072 transacciones · 1.134 pay_tx venta · 4.583 fin_entries · 15.416 fin_movements ·
  1 cliente local activo · 109/109 receipts con factura y proveedor no vacío.
- SHAs de las 7 candidatas re-verificados idénticos a §1 del expediente.

## Fase 2 — Escenarios A y B (reversibilidad)

**A. Fallo durante la aplicación (pre-commit) — atomicidad VERIFICADA (no asumida):** el mecanismo
real §11g (`apply-migration.mjs`/`archsec-*-apply-prod.mjs`: POST Management API con el archivo
completo en UN string) fue sondado en la BD aislada (`scripts/e2e/s11g-atomicity-probe-e2e.mjs`,
evidencia `s11g-atomicity-probe-e2e-20261214.json`, 5/5 PASS): fallo en última sentencia → HTTP 400
sin persistencia (P1/P2); **fallo INTERMEDIO → ni lo previo ni lo posterior persiste** (P3);
`BEGIN…COMMIT` explícito también revierte (P4). **Veredicto: ATÓMICO (transacción implícita única).**
Un guard fail-closed que aborta no puede dejar estado parcial.

**B. Fallo post-commit — forward-fix (doctrina):** la restauración literal del PRE de A2 recrea
`idx_receipts_store_reference_doc` (B1) y `idx_receipts_store_invoice_normalized` (R-07), ambos sin
proveedor; el R-07 colisiona con el par FAC-0009 (1 grupo verificado en producción; la propia batería
R-07 solo pudo probar el DOWN tras ELIMINAR el par del experimento). **La restauración literal del PRE
no es un rollback productivo seguro** (exigiría borrar/anular las dos recepciones — prohibido por
decisión del propietario 2026-12-13). Recuperación A2 = corrección hacia delante bajo la identidad
tienda+proveedor+factura: re-aplicar correctiva (idempotente) / migración nueva por el stream /
`DROP INDEX` final temporal SIN recrear índices antiguos; respaldo completo = último recurso del
propietario. Reversibilidad clasificada por paso (quirúrgica: A1/A2b/A3/A4/C1/C2; NO segura: A2;
condicionada: B) — §10.3 del expediente.

## Fase 3 — Auditoría de proveedor obligatorio (hueco real → PR #1839)

- **Escritores de receipts inventariados:** `register_reception` (UI + borradores status='pending'
  vía RPC + `/api/sync/batch` offline + `receive_against_po` que delega) e **INSERT directo
  PostgREST** (RLS encargado|superadmin). NO escritores: `/api/stores/reset` (solo snapshot),
  `/api/catalog/bulk-import` (RPC de productos). UI aplica `supplier.trim()` con rechazo temprano.
- **Huecos verificados en E2E (batería G1–G4, BEGIN…ROLLBACK):** GAP-RPC — B2 rechaza NULL y ''
  pero NO '   ' (solo espacios) → recepción con factura y proveedor de espacios se guardaba (fuera
  del índice único); GAP-INSERT — INSERT directo permite factura con NULL/''/'   '. La cobertura
  histórica 109/109 no cubre registros futuros.
- **Protección mínima diseñada:** migración `20261214150000_receipts_supplier_required_with_invoice.sql`
  — CHECK `receipts_supplier_required_with_invoice`: si `reference_doc` tiene contenido →
  `btrim(COALESCE(supplier,'')) <> ''` (INSERT y UPDATE; recepciones sin factura no afectadas;
  fail-closed por construcción; DOWN documentado; cero DML; autónoma de A2).
- **Probada en CostproE2E (NO en producción):** batería `s11g-supplier-protection-battery-e2e.mjs`
  **22/22 PASS** (G1–G5 huecos pre-migración; H1–H8 post: NULL/''/'   ' rechazados 23514 por INSERT
  directo y RPC, UPDATE que vacía proveedor con factura rechazado, camino legítimo intacto, alcance
  mínimo verificado; idempotencia; DOWN→re-aplicación; net delta 0) + contrato Vitest 8/8
  (`s11g-supplier-required-with-invoice-migration.test.ts`) + migrations 926/926 + TS 0 + ESLint 0 +
  `check-writers` OK (batería `isolationProtected`; auditoría prod `guardProtected` en el PR doc) +
  `risk-scan --strict` verde + manifiesto replay **266 --check MATCH**. **Migración nueva en rama
  independiente (PR #1839); ninguna migración fusionada modificada retrospectivamente.**

## Fase 4 — Revisión de las 7 operaciones (estado real producción + plan)

Verificadas en vivo (Fase 1) y consolidadas en la tabla GO/NO-GO §10.1 del expediente:

- A2 utiliza **exclusivamente** `20261213120000`; `20261208120000` NO se ejecuta literalmente
  (supersede §11g, intacta en el stream); FAC-0009 intacto; orden CxC → R-08 → R-09 confirmado
  obligatorio (firma /36 viva en producción); CxC incluye respaldo (7.0-2) y PRE/POST completos
  (7.0-3, §7.2 con 6 POST contables); re-sincronización CostproE2E y certificación FULL por
  mecanismo canónico (7.0-4) — véase hallazgo Fase 5.
- **8ª candidata §11g detectada:** `20261213140000` (R-21 SEC-002, PR #1835) fusionada después de la
  redacción del expediente, sin fila en ledger. **NO pertenece al plan F5** (aplicación gobernada por
  su propia misión) — documentada como nota de alcance en §10.1.

## Fase 5 — Hallazgo de la puerta: divergencia R-21 sin declarar (corregida aquí)

`verify-e2e-fidelity.mjs --mode=full` daba **6/7** (F1 FAIL): la validación R-21 aplicó a la BD
aislada los cuerpos endurecidos de `get_cash_shift_expected`/`get_worker_commission_summary` sin
declarar la divergencia → **bloqueaba la re-certificación §7.0-4 del plan F5**. Corregido en este
cierre documental (DECLARED.cuerpo +2 entradas con razón y trazabilidad, mismo patrón stream-ahead
§11g); FULL re-ejecutado: **7/7 PASS** (671 idénticas + 19 declaradas). Modo CI 3/3 PASS (sin cambio —
F1 solo corre en FULL).

## Fase 6 — Dictamen y entrega documental

- **PRODUCTION-PREFLIGHT.md actualizado con evidencia:** §7.0-4 (nota de la declaración R-21 y FULL
  7/7), §7.1 (paso nuevo **A2b** con PRE/POST), §7.5 (rollback A2 reescrito como forward-fix + fila
  A2b + regla general con excepción A2) y **§10 completo** (dictamen GO/NO-GO 8 pasos + escenarios
  A/B + auditoría de proveedor + hallazgo R-21 + estado verificado + separación de bloqueos /
  comprobaciones / evidencia faltante / autorizaciones del propietario).
- **RUNBOOK definitivo:** `RUNBOOK-APLICACION-S11G.md` (procedimiento ejecutable sin ambigüedades:
  reglas innegociables, precondiciones, mecánica común con patrón de aplicación transaccional,
  PRE/POST/recuperación por paso A1/A2/A2b/A3/A4/B/C1/C2, filas esperadas de ledger, cierre y
  certificación, condiciones de parada fail-closed).
- **Dictamen GO/NO-GO: GO para las 7 operaciones + A2b** (ningún NO-GO oculto; cero bloqueos
  técnicos; pendientes de gobernanza: respaldo verificable, autorización expresa por tanda y
  ventana de mantenimiento para B — §10.7).

## Fase 7 — Gates e integración

- PR **#1839** (fix, rama independiente): migración + batería + contrato + evidencia + manifiesto
  replay 266 + writers (batería isolationProtected). **CI 10/10 SUCCESS + Vercel success sobre el
  head final `ba3057082`** (head original `9db114cd` 10/10; tras el avance de main por #1837/R-33 se
  sincronizó la rama con main y el CI se re-validó completo). **FUSIONADO el 2026-12-14 con merge
  commit `6144e35b1`** (método merge + `expected_head_sha=ba3057082`, sin squash/rebase).
- PR documental (este, rama sincronizada con main para incluir el fix #1839): expediente §10 + runbook + scripts de auditoría (prod-audit guardProtected
  con `assertNotProduction` mode read-only + sonda atomicidad isolationProtected) + evidencias +
  fix de la declaración R-21 + worklog. Fusión por merge commit con `expected_head_sha` bajo la
  puerta autorizada por el encargo (CI SUCCESS + Vercel READY + PR limpio + main sin
  incompatibilidades).
- Escaneo de secretos del diff de ambos PR: 0 coincidencias. Producción INTACTA (cero escrituras;
  verificación post-misión incluida). `.env` del worktree nunca commiteado (`git check-ignore` OK).

## Pendiente / siguiente

- ~~Fusión de #1839~~ (completada: merge `6144e35b1`). Del PR documental: verificación post-merge y cierre.
- **NO se inicia la aplicación productiva:** el paquete GO (dictamen §10 + runbook) queda presentado
  al propietario para su autorización expresa por tanda. R-07 SOLVED, no VERIFIED.
