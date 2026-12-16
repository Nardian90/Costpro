# Worklog — 16/12/2026 — ADNEGOCIO-R17-PRODUCTION-ROLLOUT-CLOSURE-001

**Misión:** completar el rollout productivo de R-17 (PRO-004/DOC-004, migración `20261216120000`), reconciliar la fidelidad y cerrar R-17. Límites: no tocar fila 104 ni su CHECK, no ejecutar el camino M2, no modificar las 7 filas FICHERO_DESCONOCIDO, no reabrir R-12 (VERIFIED), no aplicar ARCH-FIN-F5, no resolver R-21/R-23/R-30/R-32/R-33/R-34/R-35, no modificar trabajo de otras misiones.

**Resultado: CERRADA COMPLETA — `20261216120000` APLICADA Y VERIFICADA EN PRODUCCIÓN §11g (ledger fila 117, sha256 `d848e4be…`); R-17 → VERIFIED; fidelidad FULL 7/7 RESTAURADA (688 idénticas + 5 declaradas, 0 divergencias — última divergencia viva del roadmap eliminada); surface re-certificado y excepción retirada.**

---

## 1. PREFLIGHT real

- `origin/main` real = `2d8eecd66` (merge PR #1866, R-12 PO — la misión anterior cerró con este SHA; sin avance posterior verificado por fetch). PR #1863 (registro v2.23, R-17→SOLVED) MERGED (`d8c8c02f6`, 2026-12-16T15:50:55Z, 2 archivos solo riesgo) — la advertencia de la misión confirmada: SOLVED en el registro ≠ rollout productivo.
- Worktree propio `/home/z/my-project/r17-main` (detached en `2d8eecd66` = origin/main) + rama propia para el PR. Checkouts ajenos (`fix/arch-r36-branch-protection`, worktree `verify-main`) NO tocados. Binarios PG 17.12 re-obtenidos del pool de Debian (los de la sesión anterior no persistieron): psql/pg_dump/pg_restore/initdb verificados.
- Lecturas: expediente R-17 (§1-§5), migración `20261216120000` (integra), RISK-REGISTER v2.24 (línea R-17: «SOLVED, aplicación §11g pendiente»), ROADMAP («stream-ahead de R-17 — única divergencia de fidelidad viva»), METRICS, RISK-OPERATING-MODEL (§6/§7), PROCESO_CAMBIOS_PRODUCCION (4 pasos + compuertas), expediente R-12 (§7/§8 = patrón §11g), batería `scripts/r17/e2e-validate-r17.mjs`, aplicador `apply-migration.mjs`, gates.
- **Estado productivo pre-aplicación (READ-ONLY, Management API + pooler):** PG 17.6 · ledger **111 filas, 0 de `20261216120000`** (fila 114 rect-mecanismo · 115 M1 · 116 R-12 PO) · guard `prevent_hard_delete_party` AUSENTE (0 fn/0 triggers) · `reset_store_data(3-arg)` vivo con `DELETE FROM customers`/`DELETE FROM suppliers` (md5 `9265a899…`), 2 overloads con ACL certificada idéntica `{postgres,service_role}` · centinela `e2e_is_isolated_db` ausente (fail-closed) · customers 3/3 activos, suppliers 11/11 activos, RLS ambas · 0 triggers en customers, 2 ajenos en suppliers · R-12 intacto (10 triggers validador + fila 116).

## 2. Determinación del estado real de R-17

- **Objetos productivos a modificar (alcance exacto de la migración):** ① función nueva `public.prevent_hard_delete_party()` (trigger, fail-closed con exención E2E por centinela, REVOKE ALL FROM PUBLIC) + ② triggers `prevent_hard_delete_customer` (customers) y `prevent_hard_delete_supplier` (suppliers) BEFORE DELETE FOR EACH ROW + ③ re-emisión de `reset_store_data(3-arg)` con cuerpo byte-exacto salvo las 2 sentencias → `UPDATE … SET is_active=false` + ACL certificada idéntica + COMMENT. Sin DML de datos, sin tocar el overload legado /2, sin tocar reglas certificadas.
- **Divergencia de fidelidad correspondiente a R-17:** exactamente `reset_store_data(target_store_id,…)` (BODY drift) + `prevent_hard_delete_party()` (solo-E2E) — confirmada por `verify-e2e-fidelity.mjs --mode=full` ANTES: 6/7 con F1 como única falla.
- **Migración NO aplicada ni registrada** (ledger 0 filas de la versión; guard ausente). **Autorización vigente y suficiente:** el expediente §5 listaba la aplicación §11g como «pendiente del propietario» y la misión del propietario la ordena expresamente (§3 ejecución gobernada con sus controles) — mismo patrón de autorización que R-12 M1/PO (applied_by `owner_authorized:r17-rollout-20261216`).
- **Condiciones satisfechas:** batería, respaldo, preflight, rollback y verificación — ver §3.

## 3. EJECUCIÓN GOBERNADA §11g (por fases, con evidencia en `audit-evidence/r17-rollout-20261216/`)

| Fase | Resultado | Evidencia |
|---|---|---|
| Batería aislada re-ejecutada (BD CostproE2E, MISMO archivo) | **27/27 OK** (exención E2E viva, fail-closed con DROP transaccional del centinela, reset REAL con baja lógica auditada y re-creación sin bloqueo, `e2e_hard_delete_store` íntegro, higiene 0) | `bateria-r17-aislada.txt` |
| Fidelidad ANTES | 6/7 — F1 divergencia exacta = stream-ahead R-17 (`reset_store_data` + `prevent_hard_delete_party`) | `fidelidad-full-antes.txt` |
| `ledger-sync-check` ANTES | MATCH 96 · SIN_APLICAR 55 · 10 bloqueantes preexistentes sin cambio | `ledger-sync-check-antes.txt` |
| `check-writers` ANTES | OK (380: 125 prod-guard · 87 e2e-guard · 170 excepciones) | `check-writers-antes.txt` |
| `risk-scan --strict` ANTES | sonda R-17 verde (SOLVED, still_open=false) + 6 señales preexistentes de main (R-23/R-30/R-32/R-34/R-35/R-36) | `risk-scan-strict-antes.txt` |
| Gate SQL estático + vivo ANTES | estático PASS · vivo TODO PASS (116/116 allowlist) | `sql-gate-static-antes.txt`, `sql-gate-live-antes.txt` |
| Respaldo | dump 13.149.029 bytes (sha256 `c324ab02…`) + TOC 3.940/239 + zip cifrado propietario (sha256 `0c9bcdcf…`) | `backup-restore.txt`, `backup-sha256.txt`, `backup-zip-sha256.txt` |
| Restauración REAL (PG 17.12 aislado) | **18/18 conteos idénticos** + hash ledger + FAC-0009 + rect 22/25 + md5 reset idénticos | `backup-verify.txt`, `counts-*.txt` |
| DOWN drill | aplicar → probe bloqueo `ERR_PARTY_HARD_DELETE_BLOCKED` en la restauración → revertir → **retorno byte-exacto al estado base** | `down-drill.txt`, `probe-bloqueo-restore.txt` |
| PRE productivo fail-closed | **17/17 PASS** (tras corregir 2 expectativas del propio script de verificación, no del estado productivo: overloads de reset y patrón pg_get_triggerdef) | `pre-productivo.txt` |
| **Aplicación §11g** | aplicador versionado `apply-migration.mjs --target prod --confirm-prod`, archivo COMPLETO en UNA llamada transaccional — **HTTP 201, 19:17:55-19:17:59 UTC** + reload pgrst 201 | `aplicacion-s11g.txt` |
| Registro ledger (mecanismo oficial) | **fila 117** (`applied`, sha256 `d848e4be…`, mecanismo `owner_authorized_management_api (§11g)`, evidencia `audit-evidence/r17-rollout-20261216/`, applied_by `owner_authorized:r17-rollout-20261216`) | `aplicacion-s11g.txt` |
| POST productivo independiente | **15/15 PASS** — fila 117 SHA · cuerpos guard/reset == migración byte-exacto · 2 triggers canónicos · reset 0|0 con baja lógica ×2 · guards fail-closed + ACL certificada · centinela ausente · **RECHAZO EN VIVO** `ERR_PARTY_HARD_DELETE_BLOCKED` (customers y suppliers, transacciones separadas con ROLLBACK) · cero residuos (3/3 · 11/11 · ledger 112 · R-12 intacto) · salud 200 | `post-productivo.txt`, `post-probe-en-vivo.txt` |

Notas de ejecución: (a) el primer POST reportó 3 FAIL de script de verificación (no de producción): patrón `public.` de pg_get_triggerdef, query inválida `int||int`, y probe de 2 DELETEs en una misma transacción (la primera aborta la segunda) — corregidas y re-ejecutado 15/15; (b) la restauración local requirió roles stub NOLOGIN (anon/authenticated/service_role, avisos de entorno documentados en R-12) para ejecutar el bloque ACL de la migración en el drill; (c) drift-report requería conexión directa IPv6-only → resuelto vía pooler con `uselibpqcompat=true&sslmode=require` (ejecutado en background).

## 4. Reconciliación post-aplicación (gates sobre el estado real)

| Gate | Resultado | Evidencia |
|---|---|---|
| Fidelidad DESPUÉS | **FULL 7/7 PASS — 688 idénticas + 5 declaradas; 0 DIVERGENCIAS** (`reset_store_data` + `prevent_hard_delete_party` DESAPARECIERON) | `fidelidad-full-despues.txt` |
| `ledger-sync-check` DESPUÉS | MATCH **96→97** · SIN_APLICAR **55→54** · 10 bloqueantes SIN CAMBIO (73/100/104 + 7 FICHERO_DESCONOCIDO) | `ledger-sync-check-despues.txt` |
| `check-writers` DESPUÉS | OK (380, sin cambios) | `check-writers-despues.txt` |
| `risk-scan --strict` DESPUÉS | sonda R-17 verde (VERIFIED tras reconciliar registro) + mismas 6 señales preexistentes | `risk-scan-strict-despues.txt` |
| Gate SQL estático + vivo DESPUÉS | estático PASS · vivo TODO PASS | `sql-gate-static-despues.txt`, `sql-gate-live-despues.txt` |
| Surface de contrato | **re-exportado desde LIVE**: 238 funciones, sha256 `b848e52a…`; Capa C 238/238, 0 divergencias | `contract-surface.sql` (diff = solo el swap R-17 del reset) |
| Excepción allowlist | **`reset_store_data/3` BODY_DRIFT_FROM_MIGRATION RETIRADA** de `ci-gate-allowlist.json` (7→6 en source_of_truth_baseline; `_updated` con historia preservada y entrada nueva) | diff `ci-gate-allowlist.json` |
| Drift report | generado post-aplicación (687→**688** funciones, 185→**187** triggers, RLS 189/189 intactas) | `drift-report.txt` |

## 5. Reconciliación del registro (PR propio)

- `docs/quality/business-rules/risk-register.json` → v2.25: R-17 `SOLVED`→`VERIFIED` + evidencia de aplicación + movimiento v2.25.
- `docs/quality/business-rules/RISK-REGISTER.md` → v2.25: cabecera, resumen (**21 VERIFIED · 0 SOLVED · 15 OPEN · 1 ACCEPTED**), Movimientos prepend, fila R-17 actualizada.
- `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md` → «Completado en código, pendiente de producción: NINGUNO»; Parciales sin R-17; Estado v2.25; fidelidad 688+5 con 0 divergencias; R-17 CERRADA PRODUCTIVA ✓.
- `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/METRICS.json` → bloque `estado_r17_produccion_2026_12_16` (patrón por misión).
- `docs/audits/R-17-PRO004-PARTY-SOFT-DELETE-20261216/README.md` → §6 aplicación productiva §11g (CIERRE).
- Este worklog. `writers.manifest.json` sin cambios (batería R-17 ya declarada isolationProtected en PR #1862; verificado por check-writers OK). Máquinas de estados: sin cambios (R-17 no toca STATE-MACHINES).

## 6. Fuera de alcance (sin tocar, documentado)

- Fila 104 + su CHECK (autorización RECTAUTH-20261215-104-1 sigue sin usar), camino M2, 7 FICHERO_DESCONOCIDO, R-12 (VERIFIED, intacta en todo momento), ARCH-FIN-F5, R-21/R-23/R-30/R-32/R-33/R-34/R-35, checkouts/worktrees ajenos. Las 6 señales del escáner (R-23/R-30/R-32/R-34/R-35/R-36) siguen abiertas — deuda de sus propios ciclos.
- Escrituras productivas realizadas: EXACTAMENTE dos — la migración `20261216120000` (canal §11g) y su fila 117 del ledger. Todo lo demás READ-ONLY o transaccional con ROLLBACK (probes POST) o sobre BD aislada (batería) o restauración local (drill).
