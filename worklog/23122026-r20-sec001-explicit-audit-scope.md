# 23122026 — R-20 SEC001 EXPLICIT AUDIT SCOPE 001

**Misión:** ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001
**Rama:** `fix/risk-20-20261222` (PR #1901 — el ÚNICO PR de esta solución)
**Base inicial:** head `f03b767025` (rama) · main de divergencia `d982c8ce0`
**Main integrado en la rama:** `f8140bac4` (merge normal `62822159c`, sin rebase/amend/force-push)
**Reglas respetadas:** R36 intocado (checkout principal sin modificar) · main sin commits directos · #1902 (ya fusionado) y #1903 (cerrado) intactos · producción (`wthkddeleylijmonclxg`) sin una sola consulta de escritura · worktree independiente `Costpro-R20`.

## 1. Decisión del propietario (resuelve el P1 de Codex del 12-22)

> «Una entrada en `audit_logs` puede tener `store_id = NULL` únicamente cuando
> `table_name` pertenece a una lista explícita y verificada de tablas globales
> autorizadas.» — con rechazo visible (23514) para lo desconocido y PROHIBICIÓN
> expresa de la clasificación abierta (`<> ALL store_scoped`) del candidato
> original de #1901.

## 2. Preflight (verificado, no asumido)

| Referencia | Estado real medido |
|---|---|
| `origin/main` | `f8140bac4` = merge de PR #1902 (Centro de Control de Ingeniería) — 15 commits por delante de la divergencia de la rama |
| PR #1901 | ABIERTO, head `f03b767025`, base main, 4 commits, `mergeable_state: unstable` (detrás de main) |
| PR #1902 | CERRADO/FUSIONADO (merge `f8140bac4`) |
| PR #1903 | CERRADO, NO fusionado (duplicado, como se esperaba) |
| Constraint vivo (aislada E2E) | `CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles','stores','system','master_products','master_parties','fin_rule_versions','legal_incidents']))))` — whitelist histórica de 7 |
| Filas NULL reales (aislada) | profiles 7922 · stores 32 · system 8 · fin_rule_versions 4 — ninguna otra tabla |
| Referencias históricas | `d982c8ce0` (main anterior ✓) · `f8140bac4` (main posterior ✓) · `f03b767025` (head anterior ✓) |

## 3. Inventario completo de auditoría (evidencia sobre intuición)

- **531 writers SQL** en 207 migraciones con `INSERT INTO audit_logs` (parser propio con extracción de `table_name` literal + tratamiento de `store_id`).
- **47 writers TS** (`from('audit_logs')`): 7 de ellos lectores (select); el resto escritores con `table_name`+`store_id` extraídos.
- **146 funciones escritoras activas** medidas en la BD aislada (`pg_proc.prosrc ILIKE '%audit_logs%'`).
- **Triggers adjuntos medidos**: 32 triggers de auditoría sobre 17 tablas.
- **Resultado:** matriz de **52 tablas clasificadas** (`docs/quality/business-rules/audit-table-classification.json` + `AUDIT-TABLE-CLASSIFICATION.md`):
  - **7 GLOBAL** (la whitelist histórica completa, cada una con evidencia file:line).
  - **42 STORE_SCOPED** (13 del backfill `20260726000001:143-145` + 29 adicionales con writers que atribuyen tienda).
  - **3 UNKNOWN sin permiso para NULL**: `system_metrics` (health-alerts traga el 23514 — pérdida silenciosa ACTUAL, caso real del defecto R-20), `tenants` (billing webhook sin captura de error), `user_store_access` (función latente: trigger desadjunto, tabla ausente del stream).
- La discrepancia «13 vs 14 store-scoped» del candidato anterior quedó resuelta con evidencia: el backfill histórico lista exactamente 13; el inventario real documentado eleva la lista a 42.

## 4. Política SQL instalada

- **Forma semántica:** `store_id IS NOT NULL OR table_name = ANY (GLOBAL_AUDIT_TABLES)` (autorización explícita). Alternativa descartada por decisión del propietario: `<> ALL (store_scoped)` (concesión por defecto). Alternativa descartada por diseño: función `IMMUTABLE`/tabla de configuración consultada por el CHECK (mecanismo dinámico sin migración).
- **Migración:** `20261222120000_cp_sec001_audit_global_tables_whitelist.sql` SUSTITUYE al candidato `..._audit_whitelist_null_safe.sql` (retirado; misma posición de stream). La def instalada es **byte-idéntica al vivo canónico** ⇒ NO-OP sobre el stream (compatibilidad total, sin replay remoto).
- **Autocuración:** si encuentra la forma abierta `<> ALL` la revierte a la whitelist explícita.
- **Guards fail-closed:** constraint ausente → EXCEPTION; forma irreconocible → EXCEPTION; whitelist incompleta (global histórica perdida) → EXCEPTION (regresión); verificación post con centinelas store-scoped jamás en la whitelist; idempotencia NO-OP tolerante con superconjuntos futuros.
- Sin writers, RLS, grants, triggers ni DML. Cero funciones financieras/POS/inventario/compras/caja tocadas.

## 5. Matriz de pruebas (batería aislada 25/25 — BD CostproE2E)

`scripts/r20/validate-r20.mjs` con `assertIsolatedDb()`, sondas `BEGIN…ROLLBACK`, scrub final:

| Caso misión | Prueba | Resultado |
|---|---|---|
| 1 | 7 globales + NULL (GLOBAL-ALL) | ACEPTADA 7/7 |
| 2 | products + NULL (MAT-1) | RECHAZADA 23514 |
| 3 | transactions + store real (MAT-4) | ACEPTADA |
| 4 | **desconocida `cp_r20_probe_*` + NULL (MAT-2)** | **RECHAZADA 23514** |
| 5 | desconocida + store real (MAT-5) | ACEPTADA |
| 6 | profiles + store real (MAT-6) | ACEPTADA |
| 7 | re-aplicar migración (APPLY-1/MAT-7) | NO-OP |
| 8 | constraint ausente (GUARD-1) | ABORTA fail-closed |
| 9 | forma inesperada (GUARD-2) + whitelist incompleta (GUARD-3) | ABORTA fail-closed ×2 |
| 10 | preservación de globales históricas (GLOBAL-ALL) | 7/7 ACEPTADAS |
| 11 | 42 store-scoped + NULL (SCOPED-ALL) | RECHAZADA 23514 42/42 |
| 12 | restauración final (RESTORE-1) | def byte-idéntica |
| 13 | higiene (SCRUB-1/2) | cero residuos |
| + | autocuración forma abierta (HEAL-1) | revierte a canónica |
| + | estáticas registro↔SQL (STATIC-1..4) | idénticas |

## 6. Validaciones (§8)

| Validación | Resultado |
|---|---|
| Batería aislada R-20 ampliada | **25/25 OK** |
| Pruebas estáticas SQL (Vitest, CI) | **16/16 OK** (`r20-audit-global-whitelist-migration.test.ts`) |
| Manifiesto `build-migrations-replay.mjs --check` | **MATCH** (275 tramo, sha256 regenerado==commiteado) |
| `check-writers` | **OK** (92 isolationProtected; batería r20 declarada — omisión v2.37 corregida) |
| `risk-scan --probe R-20` | **VERDE** (`risk_still_open=false`, 21 sondas) |
| TypeScript (`tsc --noEmit`, heap 6144) | **0 errores** |
| ESLint (test TS) / sintaxis (scripts .mjs) | **OK** (scripts ignorados por configuración, `node --check` OK) |
| Secretos en el delta de la misión | **0 coincidencias** |

## 7. Registro de riesgos

- `risk-register.json` + `RISK-REGISTER.md` → **v2.38** (mismo commit, MD+JSON).
- **R-20 sigue IN_REVIEW** (NO SOLVED): la solución no está en main; fusión de #1901 y aplicación §11g son decisiones del propietario. La fusión está PROHIBIDA en esta misión.
- Sonda R-20 reescrita: detecta clasificación abierta, globales perdidas, divergencia registro↔SQL, store-scoped en whitelist, guards ausentes, y última-def-viva.

## 8. Entregables del commit

`supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql` (nueva) · `..._null_safe.sql` (retirada) · `docs/quality/business-rules/audit-table-classification.json` · `docs/quality/business-rules/AUDIT-TABLE-CLASSIFICATION.md` · `scripts/r20/validate-r20.mjs` (reescrita) · `scripts/quality/risk-scan.mjs` (sonda R-20 reescrita) · `src/__tests__/migrations/r20-audit-global-whitelist-migration.test.ts` · `docs/quality/business-rules/risk-register.json` · `docs/quality/business-rules/RISK-REGISTER.md` · `scripts/lib/writers.manifest.json` · `audit-evidence/INFRA-011/e2e-migrations-manifest.json` (regenerado) · este worklog.

## 9. Pendiente del propietario

- Fusión de PR #1901 (cuando decida) y eventual aplicación §11g en producción.
- Clasificación explícita de `system_metrics` y `tenants` si decide autorizarlas como globales (procedimiento en `AUDIT-TABLE-CLASSIFICATION.md` §4).
