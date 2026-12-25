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

- **Forma semántica:** `store_id IS NOT NULL OR (table_name IS NOT NULL AND table_name = ANY (GLOBAL_AUDIT_TABLES))` (autorización explícita + guarda NULL). Alternativas descartadas: `<> ALL (store_scoped)` (concesión por defecto — decisión del propietario); función `IMMUTABLE`/tabla de configuración consultada por el CHECK (mecanismo dinámico sin migración).
- **Migración:** `20261222120000_cp_sec001_audit_global_tables_whitelist.sql` SUSTITUYE al candidato `..._audit_whitelist_null_safe.sql` (retirado; misma posición de stream). Sobre la forma laxa viva del stream: **pre-chequeo de filas violantes (0 medidas) y endurecimiento** con la guarda NULL — el único cambio de comportamiento es rechazar (store NULL, table_name NULL), que la política del propietario ya prohíbe; sobre forma endurecida/superconjunto con guarda: NO-OP.
- **Autocuración:** si encuentra la forma abierta `<> ALL` la revierte a la whitelist explícita — tras el mismo pre-chequeo.
- **Guards fail-closed:** constraint ausente → EXCEPTION; forma irreconocible → EXCEPTION; whitelist incompleta (global histórica perdida) → EXCEPTION (regresión); forma laxa con entradas adicionales → EXCEPTION (endurecimiento explícito); verificación post exige guarda NULL + 7 globales + 0 centinelas store-scoped; idempotencia NO-OP tolerante con superconjuntos futuros CON guarda.
- **Revisión Codex 3ª ronda sobre fddf8f61f — P2-5 y P1 resueltos:** P2-5 «Match the full open predicate before autocuring»: la AUTOCURACIÓN exige coincidencia EXACTA con el predicado ABIERTO del candidato retirado (v_open); una def con `<> ALL` MÁS otra disyuntiva ABORTA (GUARD-6) — el swap nunca descarta condiciones desconocidas silenciosamente. P1 «Update the canonical audit-rule traceability»: **SEC-007** añadida al BUSINESS-RULES-CATALOG.md (P+/P−/P=R + evidencia) y fila **TR-SEC-007** (estado EN REVISIÓN) en TRACEABILITY-MATRIX.md — trazabilidad canónica CP-BRA-001 completa.
- **Revisión Codex 14:0xZ sobre b94bb5182 — P2-4 «Match the full constraint before returning NO-OP» resuelto:** los chequeos de subcadena del NO-OP aceptarían variantes permisivas (p. ej. disyuntiva extra `OR table_name IS NULL`) que contienen todos los marcadores pero dejan pasar NULL/NULL. Corrección: el NO-OP exige **coincidencia EXACTA** (`v_def = v_canonical`) del predicado completo; cualquier variante no reconocida (entradas adicionales, disyuntivas permisivas, superconjuntos futuros) ABORTA con análisis manual — la migración solo bendice EXACTAMENTE lo que instala. Pruebas: GUARD-5/5b.
- **Revisión Codex 13:55Z sobre a42feb2a2 — P2-3 «Validate matching constraints before returning NO-OP» resuelto:** un constraint estructuralmente correcto pero instalado `NOT VALID` NO es un NO-OP (las filas existentes quedarían sin verificar): el caso B2 aplica el mismo pre-chequeo y `VALIDATE CONSTRAINT` (VALID-1); con filas violantes latentes aborta sin reportar éxito (VALID-2A) y tras limpiar valida (VALID-2B); la verificación post exige `convalidated=true`.
- **Revisión Codex 13:38Z sobre 61c2d1ad1 — 2 hallazgos P2 resueltos en esta misma misión:**
  - **P2-1 «Reject NULL table names»:** con la forma laxa, (store_id NULL, table_name NULL) evaluaba a UNKNOWN y el CHECK lo aceptaba esquivando la whitelist (`table_name` ES nullable, medido; 0 filas NULL existentes). Corrección: guarda `table_name IS NOT NULL`. Pruebas: MAT-2b (NULL/NULL → 23514) y MAT-2c (NULL + store → aceptada).
  - **P2-2 «Self-heal with existing violations»:** el ADD validante con filas violantes haría rollback del DROP dejando la forma previa instalada. Corrección: PRE-CHEQUEO (`CP-SEC-001-R20-PRECHECK`) ANTES de cualquier swap — aborta visible, sin estado parcial; la limpieza de filas violantes queda como decisión del propietario. Prueba: HEAL-2 (aborta con la forma abierta intacta + fila violante persistente; luego scrub).
- Sin writers, RLS, grants, triggers ni DML. Cero funciones financieras/POS/inventario/compras/caja tocadas.

## 5. Matriz de pruebas (batería aislada 43/43 — BD CostproE2E)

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
| 12 | restauración final (RESTORE-1) | def inicial byte-idéntica |
| 13 | higiene (SCRUB-1/2) | cero residuos |
| + | autocuración forma abierta (HEAL-1) | revierte a endurecida |
| + | **autocuración con fila violante (HEAL-2, P2-2)** | **aborta pre-chequeo, sin estado parcial** |
| + | **table_name NULL + store NULL (MAT-2b, P2-1)** | **RECHAZADA 23514** |
| + | table_name NULL + store real (MAT-2c, P2-1) | ACEPTADA |
| + | forma laxa con extras (GUARD-4) | ABORTA (endurecimiento explícito) |
| + | **constraint TIGHT NOT VALID limpio (VALID-1, P2-3)** | **VALIDATEa (no es NO-OP)** |
| + | **NOT VALID con fila violante latente (VALID-2A/2B, P2-3)** | **aborta pre-chequeo; tras limpiar, VALIDATEa** |
| + | **variante permisiva con todos los marcadores (GUARD-5/5b, P2-4)** | **ABORTA (coincidencia EXACTA); el hueco NULL/NULL era real** |
| + | **forma ABIERTA VARIANTE, <> ALL + disyuntiva extra (GUARD-6, P2-5)** | **ABORTA (autocuración solo por coincidencia exacta)** |
| + | estáticas registro↔SQL + guarda (STATIC-1..4) | idénticas |

## 6. Validaciones (§8)

| Validación | Resultado |
|---|---|
| Batería aislada R-20 ampliada (+ casos P1/P2×5 Codex) | **43/43 OK** |
| Pruebas estáticas SQL (Vitest, CI) | **23/23 OK** (`r20-audit-global-whitelist-migration.test.ts`) |
| Manifiesto `build-migrations-replay.mjs --check` | **MATCH** (275 tramo, sha256 regenerado==commiteado) |
| `check-writers` | **OK** (92 isolationProtected; batería r20 declarada — omisión v2.37 corregida) |
| `risk-scan --probe R-20` | **VERDE** (`risk_still_open=false`, 21 sondas) |
| TypeScript (`tsc --noEmit`, heap 6144) | **0 errores** |
| ESLint (test TS) / sintaxis (scripts .mjs) | **OK** (scripts ignorados por configuración, `node --check` OK) |
| Secretos en el delta de la misión | **0 coincidencias** |

## 7. Registro de riesgos

- `risk-register.json` + `RISK-REGISTER.md` → **v2.38** (mismo commit, MD+JSON; revisión P2 Codex incorporada).
- **R-20 sigue IN_REVIEW** (NO SOLVED): la solución no está en main; fusión de #1901 y aplicación §11g son decisiones del propietario. La fusión está PROHIBIDA en esta misión.
- Sonda R-20 reescrita: detecta clasificación abierta, pérdida de la guarda NULL, globales perdidas, divergencia registro↔SQL, store-scoped en whitelist, guards/pre-chequeo ausentes, y última-def-viva.

## 8. Entregables del commit

`supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql` (nueva) · `..._null_safe.sql` (retirada) · `docs/quality/business-rules/audit-table-classification.json` · `docs/quality/business-rules/AUDIT-TABLE-CLASSIFICATION.md` · **SEC-007 en BUSINESS-RULES-CATALOG.md + TR-SEC-007 en TRACEABILITY-MATRIX.md (CP-BRA-001)** · `scripts/r20/validate-r20.mjs` (reescrita) · `scripts/quality/risk-scan.mjs` (sonda R-20 reescrita) · `src/__tests__/migrations/r20-audit-global-whitelist-migration.test.ts` · `docs/quality/business-rules/risk-register.json` · `docs/quality/business-rules/RISK-REGISTER.md` · `scripts/lib/writers.manifest.json` · `audit-evidence/INFRA-011/e2e-migrations-manifest.json` (regenerado) · este worklog.

## 9. Pendiente del propietario

- Fusión de PR #1901 (cuando decida) y eventual aplicación §11g en producción.
- Clasificación explícita de `system_metrics` y `tenants` si decide autorizarlas como globales (procedimiento en `AUDIT-TABLE-CLASSIFICATION.md` §4).

## 10. Adenda de cierre (2026-12-24 — misión ADNEGOCIO-OPEN-PR-BLOCKERS-RESOLUTION-001)

**Contexto de la adenda:** el propietario autorizó expresamente en esta misión la
resolución de bloqueos y la fusión segura de #1901 (§8 de la misión nueva); la
prohibición de fusión de la misión original quedó sustituida por esa decisión
posterior del propietario. La aplicación §11g en producción SIGUE pendiente del
canal gobernado: la fusión de #1901 NO ejecuta la migración en producción.

**Trabajo de la ronda final (HEAD definitivo de #1901):**

1. Integración de `main` `35d433c46` (merges #1906/#1907) mediante merge normal
   (commit `c644761ed`) — sin conflictos, preservando ambos trabajos.
2. Regresión detectada y corregida (`1d9976493`): con R-20 en IN_REVIEW, el read
   model de control de ingeniería (PR #1902, ya en main) abortaba con
   «estado desconocido IN_REVIEW» → suite completa rota (model-sync drift +
   model:check en CI). Corrección: vocabulario COMPLETO del RISK-REGISTER
   (OPEN → IN_PROGRESS → IN_REVIEW → SOLVED → VERIFIED | ACCEPTED) en
   `schema.ts` + `build-model.ts`; GENERATOR_VERSION 2→3; artefacto JSON
   regenerado; test 11 nuevo en `build-model.test.ts` (aceptación de
   IN_PROGRESS/IN_REVIEW + conteos intactos). En main puro esta prueba pasaba
   porque ningún riesgo estaba aún en IN_REVIEW — el drift lo introducía #1901.
3. Batería REAL aislada re-ejecutada sobre el HEAD definitivo: **43/43 OK**
   (CostproE2E, `assertIsolatedDb()`, restauración byte-idéntica, 0 residuos).
4. Replay `--check`: **MATCH** · `risk-scan --probe R-20`: **VERDE**
   (`risk_still_open=false`) · tsc `--noEmit` exit 0 (heap 3072) · eslint 0/0.
5. Suite completa de regresión (Vitest): ver cierre de la misión
   ADNEGOCIO-OPEN-PR-BLOCKERS-RESOLUTION-001 (worklog de cierre) — la batería
   final se registra allí con el resultado del HEAD definitivo.

**Fusión:** realizada por el agente bajo la autorización expresa §8 de la misión
del 2026-12-24, con `expected_head_sha` verificado y revisión Codex limpia sobre
el HEAD definitivo (ver worklog de cierre para SHA de merge y evidencia).

**Ronda 2 de Codex (2026-12-24, sobre `aad7cee32`) — P2 «Require a recognized baseline before mutating» resuelto:**

- Si `readDef()` inicial falla (Management API intermitente → null) la corrida aborta SIN mutar: nunca se garantiza restauración desde un baseline inutilizable.
- PRE-0 solo restaura los estados de corrida parcial que esta batería puede dejar (`KNOWN_DEVIATED`: endurecida/abierta); una forma viva NO reconocida (p. ej. una futura más nueva) aborta fail-closed sin ser reemplazada por la laxa — verificado en E2E: forma irreconocible instalada → corrida aborta (exit 1, «forma viva NO RECONOCIDA») y el constraint queda INTACTO.
- Re-validación completa: batería normal 43/43 + 3 failpoints (exit 1 con CLEANUP OK ×2 cada uno) + test estático 28/28.

**Ronda 5 de Codex — P2 «Preserve the verified baseline after recovery» resuelto:**

- La re-lectura tras la recuperación PRE-0 puede fallar de forma transitoria (Management API) y sobreescribía el baseline verificado con `null` → el finally intentaría restaurar desde un valor inutilizable. Corregido: tras un ALTER de recuperación CONFIRMADO el estado ES la forma laxa — si la re-lectura devuelve null, el baseline se fija a `LOOSE_DEF` y la corrida aborta con la BD coherente (la limpieza del finally la mantiene en la forma laxa), jamás `defBefore = null`.
- Re-validación: batería 43/43 (una corrida previa registró un falso 42/43 por un flake transitorio de la Management API — verificado manualmente: las sondas SÍ se rechazan con 23514; re-ejecución limpia 43/43) + 3 failpoints exit 1 con CLEANUP OK ×2 + test estático 29/29 (guard de ronda 5 incluido).
