# Registro de trazabilidad §11g — CP-CYCLE5-FINAL-CLOSURE-001 (Frente 3)

**Misión**: CP-CYCLE5-FINAL-CLOSURE-001 · **Fecha**: 2026-11-30 · **Modo**: solo lectura en producción; mecanismo probado en la BD E2E aislada (CostproE2E).

## Qué resuelve este PR

`production_migration_ledger` terminaba en la fila **#83 (2026-11-21)**: todas las ejecuciones de producción del Ciclo 2 al Ciclo 5 de CP-MASTER-001 (V2) —aplicadas por canal gobernado §11g con frase exacta del propietario— **no estaban registradas**. Este PR añade la migración
`supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql`, que registra las **7 ejecuciones exigidas por la misión** con reconstrucción verificable (qué se ejecutó, cuándo, mediante qué canal y con qué evidencia).

## Reglas cumplidas

| Regla de la misión | Cómo se cumple |
|---|---|
| No inventar fechas, hashes, operadores ni resultados | 4 compuertas con marca **EXACTA de la BD** (GEN-0 `created_at`, traza `audit_logs`, `fin_entries.posted_at`); P2/G1/P3 (solo DDL, sin marca de BD) usan la **fecha-de-sesión del worklog** declarada explícitamente en `notes` (convención `T00:00:00Z` = «solo el día es verificable») |
| Diferenciar reconstruidas de originales | `status='reconstructed_historical'` (CHECK ampliado); las filas `applied`/`baseline` originales quedan intactas — sin UPDATE ni DELETE |
| No registrar manuales como migraciones estándar | `mechanism` ∈ `owner_authorized_sql_console (§11g…)` / `owner_authorized_management_api (§11g)` / `owner_authorized_manual_execution (§11g)`; jamás `supabase_migrations` |
| Referencias a PR / migraciones / respaldos / PRE-POST / verificaciones | Columna `evidence` de cada fila (ver tabla abajo) |
| Inmutabilidad y sin duplicados | Trigger append-only intacto (probado: UPDATE bloqueado); `WHERE NOT EXISTS` por `version` (idempotente — doble ejecución = 7/7) |
| Probar el mecanismo en entorno seguro | Batería `scripts/e2e/cp-cycle5-s11g-ledger-battery.mjs` — **S11G-LEDGER-BATTERY-PASS** en CostproE2E (BEGIN…ROLLBACK, cero residuos; evidencia en `audit-evidence/CP-MASTER-001/cp-cycle5-s11g-ledger-battery-result.json`) |

## Las 7 filas registradas

| # | Ejecución | Fecha (fuente) | Canal (mechanism) | Evidencia principal |
|---|---|---|---|---|
| 1 | **P2** — `20261129140000` ensure_fin_initialization + trigger stores | 2026-11-30T00:00Z *fecha-de-sesión* (solo DDL; aplicación posterior al merge 18:12Z del 29) | Management API §11g (`cp-master-p2-apply-prod.mjs`, PRE/POST 13/13) | PR #1754 · worklog Ciclo 3 FASE 3 · verificación en vivo 30-nov (función+trigger presentes) |
| 2 | **G1** — 7 migraciones hardening `20261128153000..153600` | 2026-11-30T00:00Z *fecha-de-sesión* | SQL console §11g (compuerta G1) | PR #1743 · worklog Ciclo 4 (16/16 POST + smoke fail-closed) · SHA-256 de los 7 archivos en la fila · verificación en vivo (triggers inmutabilidad + frenos 16/16) |
| 3 | **G-INIT** — Ferrocarril `8eb56fa3…` y Shaddai `bc94e3d0…` nacen contables (GEN-0 + apertura 0,00 + APERTURA_FIN) | **2026-11-29T19:51:29.463Z** (BD: `fin_posting_generations.created_at` / aperturas / APERTURA_FIN) | SQL console §11g | BD en vivo (30-nov, solo lectura) · worklog Ciclo 4 (16/16) · contadores 6→8 generaciones, 1→3 aperturas |
| 4 | **G-QA** — 2 tiendas sintéticas eliminadas (7→5; Costpro (Prueba) intacta) | **2026-11-29T19:57:21.305Z** (BD: traza `audit_logs` `1d286e2e-37ae-40e1-81a7-b7bc38c6c82d` por FK SET NULL durante la purga) | SQL console §11g | BD en vivo (stores=5) · worklog Ciclo 4 · DOS abortos fail-closed documentados · evidencia histórica 14-nov conservada (`cp_cost_nominal_20261114_audit`, `wac_change_log`) |
| 5 | **G2-M13** — 4 vales ENERVIDA regularizados (16.808 CUP, GEN-3) | **2026-11-29T20:01:50.988Z** (BD: `fin_entries.posted_at` de los 4 asientos) | SQL console §11g | BD en vivo: D GAS_VALES / C ACT_INVENTARIO por 16.801+1+1+5 · vales intactos · `G2-M13-PROPOSAL.md` · battery E2E |
| 6 | **G2-PP** — 70 contabilizaciones Puerto Padre (69 VENTA + 1 vale, GEN-0) | **2026-11-29T20:07:14.568Z** (BD: `posted_at` del lote) | SQL console §11g | BD en vivo · worklog Ciclo 4 (19/19) · **divergencia USD documentada**: 6 ventas en efectivo USD por 629.630 CUP → ACT_EFECTIVO_USD (el paquete decía «cero USD»); totales idénticos |
| 7 | **P3** — `20261129150000` fin_coverage_report | 2026-11-30T00:00Z *fecha-de-sesión* (solo DDL de función) | Ejecución manual autorizada §11g | PR #1755 · BATTERY-PASS · auditoría de seguridad CP-CYCLE5-FINAL-CLOSURE-001: SHA-256 de `pg_get_functiondef` **`17719b84…1886fb`** (cuerpo idéntico a la migración), gate fail-closed 4/4, validación RPC vs SQL independiente PASS |

## Fuera de alcance (documentado, sin insertar)

- **P1** (`20261129120000`, PR #1752, aplicada §11g ~16:15Z del 29-nov según `G2-M13-PROPOSAL.md`) y **C2** (`20261129130000`, PR #1753): también carecen de fila en el libro, pero **no están en la lista de la misión** — quedan como candidatos a un registro futuro con autorización expresa del propietario (mismo mecanismo).
- La aplicación de ESTA migración a producción NO se ejecuta en esta misión (producción solo-lectura): requiere autorización expresa del propietario por el canal §11g.

## Pruebas

- Estático: `src/__tests__/migrations/cp-cycle5-s11g-ledger-registration.test.ts` (9/9).
- E2E aislada: `scripts/e2e/cp-cycle5-s11g-ledger-battery.mjs` → `S11G-LEDGER-BATTERY-PASS` (7/7 en transacción · filas originales intactas · doble ejecución idempotente · append-only vivo · 0 residuos).
