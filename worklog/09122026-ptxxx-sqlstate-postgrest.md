# Worklog — 09/12/2026 — PTXXX-001: Saneamiento transversal SQLSTATE PTxxx y contratos PostgREST

**Misión:** ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION (PTXXX-001).
**Rama:** `fix/ptxxx-postgrest-sqlstate-remediation-20261209` (desde `main` `7152ffcff`).
**Expediente:** `docs/audits/ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION/`.

## 2026-12-09 (sesión 1 — recuperación de continuidad + FASE A/B + checkpoint inicial)

- **Recuperación de continuidad (encargo §1):** sandbox reciclado (sin working copy) →
  `git clone` + `fetch`. `main` HEAD == `7152ffcffb93a0b0ea8ac12fff0687c38101e62c`
  (exacto el del encargo) · PILOT-010 integrado (merge `ef7a689ee` ancestro de main,
  PR #1810) · worklogs 008/009 + expedientes PILOT-009/PILOT-010 leídos · hallazgo PTxxx
  de PILOT-009 (WORKLOG Checkpoint E + migración `20261208000100`) como base documental.
- **FASE A — Inventario forense (completo):**
  - Estático: 668 migraciones → **151 cláusulas ERRCODE PTxxx históricas** en archivos
    (incluye definiciones superseded y las 3 corregidas por `20261208000100`).
    Referencia «147» de PILOT-009 reconciliada: 151 − 3 corregidas − 1 ajuste de conteo
    por definición ≈ 147 «en otras funciones»; hoy lo verificable es: **5 funciones
    vivas / 26 cláusulas activas** en AMBAS BD (producción CostproBD y aislada
    CostproE2E, `pg_proc` idéntico): `adjust_total_amount` (6),
    `regularize_sale_payment` (8), `validate_payment_transactions_invariants` (6,
    trigger `payment_transactions`), `protect_transactions_total_amount` (1, trigger
    `transactions`), `create_sale_v2` (5).
  - 10 menciones PTxxx más en **comentarios** de cuerpos vivos (no ejecutables,
    conservadas). `storage.can_insert_object` (PT200) = plataforma Supabase, fuera de
    alcance. **Cero usos nuevos tras PILOT-009.** Cero dependencias TS del SQLSTATE
    (consumidores extraen `ERR_*` del mensaje: `extractErrorCode`, `msg.includes`).
  - ACL vigentes registradas (espejo requerido en las migraciones): ver
    `evidence/sonda-bd-reales.json`.
- **FASE B — Clasificación + experimento controlado (BD aislada):**
  - Sonda HTTP real (usuario efímero creado/eliminado con `e2e_hard_delete_user`,
    cleanup verificado): **P1** `adjust_total_amount` autenticado no-admin → **502**
  «upstream connect error … protocol error» (PT015) · **P2** control anon sin EXECUTE →
  401 `42501` limpio · **P3** `regularize_sale_payment` vía service_role (camino de
  rutas servidoras) → **502** · **P4** control `update_transaction_taxes` (saneada
  PILOT-009) → **400 P0001** con `ERR_TRANSACTION_NOT_FOUND` — código de negocio
  preservado. Ningún test espera 502 de estos caminos (grep global).
  - Clasificación: validación (12), autorización (4+3 ramas PT015), conflicto de estado
    (2), recurso inexistente (2), idempotencia (1), integridad (3 códigos/5 usos).
    Ninguna cláusula de aislamiento multitienda usa PTxxx (verificado).
- **Decisión de remediación (FASE C resuelta):** retirar `USING ERRCODE = 'PTxxx'` →
  `P0001` con mensaje intacto — patrón certificado por `20261208000100`. Alternativa
  SQLSTATE estándar (42501/P0002/23514) descartada con evidencia: `42501` sustituye el
  mensaje y perdería el código de negocio en RPC directo (P2); sin consumidor del
  SQLSTATE, el HTTP preciso lo aportan las rutas (403/404/409/422) con el `ERR_*`
  preservado. Matriz completa en el expediente.
- **Lotes planeados:** F1 `20261209010000` (adjust_total_amount + regularize_sale_payment,
  14 cláusulas) · F2 `20261209010100` (2 triggers de invariantes, 7) · F3
  `20261209010200` (create_sale_v2, 5). Definiciones vigentes verificadas contra el
  cuerpo vivo antes de escribir cada migración; migraciones históricas intactas
  (manifiesto de replay).
- **COMMIT + PUSH checkpoint inicial (inventario + expediente + este worklog).**

## 2026-12-09 (sesión 2 — lotes F1/F2/F3 + E2E verde + hallazgos D1/D2)

- **FASE D — Implementación (3 migraciones, patrón 20261208000100):**
  - F1 `20261209010000` — adjust_total_amount + regularize_sale_payment (14 cláusulas) + espejos ACL idempotentes.
  - F2 `20261209010100` — validate_payment_transactions_invariants + protect_transactions_total_amount (7) — sin statements ACL (CREATE OR REPLACE preserva; sin espejo previo en el stream).
  - F3 `20261209010200` — create_sale_v2 firma /37 del stream (5) + espejo ACL /37 + nota de deriva productiva (/36 en producción, CxC 20261201130000 pendiente de compuerta §11g — su cuerpo vivo /36 referencia columnas inexistentes, la variante productiva se define en §FASE G).
  - Equivalencia verificada programáticamente: cada cuerpo = definición fuente − EXACTAMENTE las cláusulas ERRCODE (diff validado).
- **FASE E — E2E aplicada a la BD aislada:** manifiesto regenerado (256 migraciones, sha efb3cabd63, --check MATCH) → apilador oficial `--apply-replay` → **256/256, centinela true, guard OK**. Sondeas post: 0 funciones PTxxx.
- **Evidencia antes/después (sonda HTTP con usuario efímero, cleanup verificado):** P1 adjust_total_amount autenticado no-admin: 502 → **400 P0001 ERR_UNAUTHORIZED** · P3 regularize via service_role: 502 → **400 ERR_TRANSACTION_NOT_FOUND** · controles P2 (anon 42501 limpio) y P4 (update_transaction_taxes) sin cambio.
- **Batería E2E nueva `e2e/flows/ptxxx-contracts.spec.ts` (6/6 PASS + net-zero PASS):** PTX-001 RPC clerk → 400 ERR_UNAUTHORIZED · PTX-002 motivo vacío → 400 ERR_REASON_REQUIRED · PTX-003 PATCH total directo → 400 ERR_TOTAL_AMOUNT_IMMUTABLE (fila intacta) · PTX-004 DELETE pago → 400 ERR_PAYMENT_DELETE_FORBIDDEN (fila intacta) · PTX-005 INSERT CUP tasa≠1 → 400 ERR_PAYMENT_CUP_RATE_MUST_BE_1 (rollback) · PTX-006 checkout ruta→RPC→PostgREST CUP+zelle USD → 400 ERR_ZELLE_REQUIRES_RATE (venta no persistida). Filtro CI ampliado (`ptxxx-contracts`).
- **Tests de contrato estáticos 23/23** (`ptxxx-001-saneamiento-migration.test.ts`): mensajes ERR_* preservados por función, SD/search_path, espejos ACL, inmutabilidad de migraciones históricas.
- **HALLAZGO D1 (preexistente, fuera de alcance):** la rama PT001 del trigger es código muerto en INSERT — `NEW.amount_cup` es columna GENERADA y lee NULL en triggers BEFORE (experimento controlado). La comparación evalúa NULL y nunca dispara. PT003/PT004/PT005/PT006/PT007 usan columnas regulares y SÍ operan. NO se corrige (cambiaría reglas de negocio); documentado como riesgo residual.
- **HALLAZGO D2 (colisión de misión paralela):** la rama WIP `fix/risk-08-20261209` (POS-002/R-08, NO fusionada) creó `20261209120000` re-emitiendo create_sale_v2 **con las 5 cláusulas PTxxx** (una en rama NUEVA §13.9) y fue aplicada FUERA DE BANDA a la BD E2E, sobrescribiendo F3 → 502 reproducido de nuevo en PTX-006. Resolución: (1) corrección out-of-band E2E (cuerpo R-08 − 5 cláusulas, §13.8 preservado — evidencia en el expediente); (2) **guard CI permanente**: migraciones ≥ 20261208000000 con ERRCODE PTxxx FALLAN el test (bloquea la fusión de R-08 tal como está); (3) requisito de coordinación declarado en el expediente.
- **Recuperación de sesión:** sandbox reciclado con el trabajo del lote sin commitear → regenerado desde scripts/evidencias y PUSH inmediato (checkpoint `94faabe0d`). Lección reforzada: commit+push por lote completado.
- **COMMIT + PUSH checkpoint lote F1/F2/F3 + E2E.**

## 2026-12-09 (sesión 3 — fusión + aplicación productiva §11g + re-certificación)

- **PR #1811 abierto y FUSIONADO:** merge `450eb1017018749ace8d015c674f9345ec08b014` (2026-12-09T16:07:20Z). Checks del SHA de merge: **8/8 success** (UI Supabase Gate, Allowlist Review, TS Security, SQL Static, Unit & Integration, SQL DB Security, Security Audit, TypeCheck+Lint+Unit+Build). Fixes de CI en rama: `e782f8d41` (TS2322 ptClauses).
- **FASE G — Aplicación productiva §11g (CP-INFRA-019, autorización expresa del propietario):** migraciones `20261209010000`/`010100`/`010200` aplicadas a `wthkddeleylijmonclxg` (2026-12-09 16:10–16:11 UTC) y registradas en `production_migration_ledger` filas **98/99/100** (shas `f1ca8513`/`ff03b93e`/`48fb3509`, mechanism `owner_authorized_management_api`). Fila 100 = **variante productiva /36** de `create_sale_v2` (cuerpo vivo /36 − 5 cláusulas PTxxx; la firma /37 del stream requiere CxC `20261201130000`, pendiente de su propia compuerta §11g).
- **Sonda HTTP post-fix en producción (no destructiva, réplica P3):** `regularize_sale_payment` vía service_role con transaction_id inexistente → **400 `{"code":"P0001","message":"ERR_UNAUTHORIZED"}`** (antes: 502). Contrato restaurado.
- **Re-certificación del surface post-§11g:** re-export desde LIVE (236 funciones) + retiro de las entradas temporales `adjust_total_amount/3` y `regularize_sale_payment/10` del allowlist (`BODY_DRIFT_FROM_MIGRATION`) — drift resuelto de verdad. **NOTA de continuidad: estos dos archivos quedaron sin commitear al reciclarse el sandbox** (recuperados y verificados en la sesión de cierre).
- **Deploy Vercel:** build fallido por flake conocido Turbopack/PostCSS (worker crash en `globals.css` sin cambios del PR; build CI del mismo SHA PASS) → re-disparo `e11b5257e`.

## 2026-12-10 (sesión 4 — CIERRE DOCUMENTAL, misión ADNEGOCIO-ARCH-GLOBAL-001 Bloque A)

- **Verificación independiente de cierre (todo read-only contra producción):**
  - 5 funciones vivas: **0 cláusulas PTxxx ejecutables** (26/26 retiradas); ERR_* preservados (6+8+6+1+39); SD/search_path/ACL espejo exactos; firma productiva `create_sale_v2` = /36.
  - Ledger filas 98/99/100 verificadas (versiones/shas/fechas/mechanism).
  - Sonda HTTP post-fix re-ejecutada: **400 P0001 ERR_UNAUTHORIZED** (antes 502).
  - Surface re-export fresco (2026-12-10T16:37Z): **idéntico byte a byte** al re-export post-§11g de la sesión 3 (236 funciones, sha256 `0350ff87…`); `security-contract-test-static.cjs` = 0 divergencias bloqueantes.
  - CI main HEAD `e11b5257e` = 3/3 success.
  - Guard CI permanente verificado en main; rama R-08 sigue sin PR (0 abiertos/cerrados) — guard la bloquearía tal como está.
- **Expediente actualizado:** FASES F/G/H marcadas [x] con evidencias; §5 + §7.1 (tabla de certificación de cierre); D1/D2 con re-verificación. Worklogs actualizados. **COMMIT + PUSH del cierre** (rama `audit/architecture-global-001-20261209`).
