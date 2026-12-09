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
