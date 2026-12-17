# Worklog — 2026-12-18 · ADNEGOCIO-R21-BATCH2-REMEDIATION-CLOSURE-001

**Misión:** ejecutar BATCH 2 de R-21 (SEC-002 LOTE 2 — `get_global_max_operation_date`), verificar y dejar el riesgo con su estado real demostrado, sin alterar las decisiones pendientes del propietario.
**Rama:** `fix/r21-batch2-remediation-20261218` (worktree independiente `/home/z/my-project/worktrees/r21-batch2` desde `origin/main` `0843fe489` — merge PR #1870).
**Checkout previo `fix/arch-r36-branch-protection` del sandbox:** identificado como ajeno (sesión R-36 anterior), SIN modificar.

## Fase 0 — Preflight (no suponer nada)

- `origin/main` real = **`0843fe489c4c4099c6e4c26a5271ff68a0df7b87`** (NO el SHA de la misión anterior `a81b0d892`, que quedó dentro del histórico tras los ciclos R-23 y docs #1868-#1870).
- PRs abiertos: **0** (ventana quieta). Últimos merges verificados por API: #1870 (docs v2.27), #1869 (fix R-23), #1867 (cierre R-17).
- **R-17 permanece VERIFIED** (registro v2.27, fila VERIFICADOS-HISTÓRICO; aplicación §11g de `20261216120000`, ledger fila 117) y **la fidelidad FULL 7/7 sigue siendo el último estado certificado** — re-ejecutado como baseline ANTES de cambios: **7/7 PASS, 688 idénticas + 5 declaradas** (helpers `e2e_*` del aislado; `audit-evidence/r21-lot2-rollout-20261218/fidelity-baseline-antes.json`).
- Expedientes y registros releídos: R-21 expediente LOT1 (§2 clasificación de las 36, §5 pendiente LOTE 2), registro de riesgos v2.27 (fila R-21 + movimientos 2026-12-14), worklog LOT1, runbook §11g (procedimiento, no autorización), RISK-OPERATING-MODEL, ROADMAP.
- Worktree propio limpio; E2E configurado (`check-e2e-config` OK; `verify-remote-e2e` → «Base aislada PREPARADA», centinela OK).

## Fase 1 — Alcance real de BATCH 2 (§2 del encargo)

- **Definición exacta recuperada:** LOTE 2 = `get_global_max_operation_date(p_store_id uuid DEFAULT NULL)` — la 3ª y última lectura endurecible del barrido, diferida en LOT1 por el «camino global NULL legítimo — requiere decisión de semántica».
- **Matriz de trazabilidad** en `docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT2-20261218/README.md` §2 (hallazgo/superficie/causa/remediación/evidencia LOT1/prueba/criterio).
- **Fuera de alcance expreso:** 6 escritores en superficies certificadas (§6 fila 3), ~8 predicados con actor explícito, 3 lecturas baseline-only (tras R-28), 2 backup service-only; R-12/R-17 (VERIFIED), R-23 (SOLVED pendiente §11g), R-33 A/B, fila 104/M2, 7 FICHERO_DESCONOCIDO, ARCH-FIN-F5, R-13/R-28/R-35/F6/F7/F8.
- **Decisión de semántica del camino NULL NO requiere decisión nueva del propietario:** aplica doctrinas ya ratificadas — REM-R2-READ-PREP FASE 4 A (NULL=ALL no es capacidad humana) + HSAA-20261027 (`is_admin()` = actor global legítimo). Semántica final: service_role exento · store→`has_store_access` · NULL→`is_admin()`.
- **Seguridad de las vías internas verificada en código** (no se rompe ningún flujo certificado): `create_transfer` (`20261020000001`:375-379) y `confirm_transfer` (`20261018000000`:225) ya exigen `has_store_access_as` sobre origin Y destination; los ~12 escritores que llaman `validate_operation_date` llevan guard propio previo (store NULL→ERR_UNAUTHORIZED antes de llegar); rutas de app con tienda explícita o canal service_role.

## Fase 2 — Ejecución técnica (§3 del encargo)

- **Migración** `supabase/migrations/20261218120000_cp_sec002_auth_primitive_lot2.sql` (sha256 `ebeb0b844070b430139cd8ca495d0f6397817ffd5c9eef452ea7455f084dd3fa`, 7.185 bytes): cuerpo vivo byte-exacto + barrera; LANGUAGE sql→plpgsql solo para alojarla (precedente `get_low_stock_count`, REM-R2-READ 2026-09-16); cálculo preservado byte-idéntico dentro de `RETURN (...)`; firma (1 overload, DEFAULT NULL), volatilidad (VOLATILE), owner y search_path intactos; espejo ACL idempotente (REVOKE PUBLIC/anon; GRANT authenticated, service_role — re-declara el estado vivo); guard DO fail-closed interno; DOWN documentado en cabecera.
- **Allowlist:** entrada `get_global_max_operation_date` → razón de duración controlada («barrera migrada, pendiente §11g»; patrón LOT1). El retiro (117→116) va en el PR de cierre tras verificar en vivo.
- **Batería dedicada** `scripts/r21/e2e-validate-r21-lot2.mjs` (23 casos, BEGIN…ROLLBACK, actores dinámicos) — declarada en `writers.manifest.json` `isolationProtected`.
- **Sonda R-21** extendida al LOTE 2 en `scripts/quality/risk-scan.mjs`.
- **Aplicador §11g** `scripts/s11g-apply-step.mjs`: paso `r21b` (PRE fail-closed 7 sondas / POST 8 sondas / fila de ledger con sha computado).
- Recon read-only en la aislada (definición viva, ACL, actores): scripts persistidos FUERA del repo (patrón LOT1), salida en `audit-evidence/r21-lot2-rollout-20261218/r21-lot2-recon-def-isolated.json`.

## Fase 3 — Validación (§4 del encargo)

- **Batería LOT2: 23/23 OK** (anon→42501 store/NULL · no-miembro→42501 · miembro→OK en su tienda y **42501 en tienda ajena** y en NULL · admin→OK global con MAX real · service_role→OK · canal interno→OK · idempotencia con guard DO · firma única · ACL espejo · cálculo preservado · higiene).
- **Batería LOT1 re-ejecutada: 19/19 OK** (regresión de los endurecimientos previos).
- **Gate SQL estático + en vivo PRODUCCIÓN: TODO PASS** (116 hallazgos, 116 en allowlist) — antes de §11g. **En vivo AISLADA post-LOT2:** la función DEJA de ser hallazgo (119 hallazgos = allowlist + helpers `e2e_*` exclusivos del aislado, esperado).
- **Manifiesto replay: 272 migraciones MATCH** (regenerado con la migración nueva; `6694bd5a…`).
- **check-writers: OK** (batería LOT2 declarada; recon no commiteado).
- **risk-scan: sonda R-21 ok=true** (37 checks; 0 sondas fallidas; consistencia de estados con el registro). `--strict` exit 1 = los 14 riesgos OPEN preexistentes (semántica documentada del modo strict: `!ok || risk_still_open` — estado esperado del registro, sin sondas fallidas añadidas por esta misión).
- **vitest relacionados: verde** (guard saneamiento migraciones 23/23 — valida que la migración no introduce SQLSTATE custom problemático; hook `useGlobalOperationDate` + relacionados 33/33). Suite completa lanzada en background; el veredicto completo corresponde al CI del PR (runner con más memoria). **tsc/build local: OOM del sandbox (exit 137)** — incidencia de infraestructura; mis cambios no añaden archivos .ts (impacto de tipo nulo); el CI TypeCheck+Build del PR cubre la verificación completa.
- **Fidelidad FULL:** baseline ANTES 7/7 (688+5). Durante la ventana de drift (aislada endurecida vs producción pendiente §11g) NO se certifica fidelidad — divergencia de ESTA función intencional y temporal (patrón LOT1); certificación final tras §11g.
- **PRE §11g `r21b --check` contra producción (read-only): 7/7 OK** — barrera ausente, ledger sin la versión, firma canónica, **cuerpo PRE byte-exacto** (LANGUAGE sql + cálculo original), dependencias+vista vivas, ACL esperada.
- Secretos en el diff: `git diff` revisado — 0 coincidencias de patrones de credenciales (PAT, sb_secret_, sbp_, sb_publishable_, eyJhbGciOi, contraseñas); `.env` fuera del diff (gitignore verificado).

## Fase 4 — Registros (§5 del encargo)

- Expediente LOT2 creado (`docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT2-20261218/README.md` — §1-§6; §7 se añade tras el rollout).
- Registro de riesgos **v2.28** (MD + JSON en el mismo commit; escáner sin inconsistencias): fila R-21 con progreso ampliado, movimiento 2026-12-18 insertado. **R-21 permanece OPEN** — no se marca VERIFIED/SOLVED sin la aplicación §11g demostrada.
- ROADMAP actualizado (líneas 36 y 52 — estado honesto «migrado y validado, §11g en curso»).
- `METRICS.json` (ADNEGOCIO-ARCH-GLOBAL-001): SIN cambios — es un artefacto estático de otra misión sin referencias a R-21; modificarlo sería fuera de alcance.
- Distinguido en todo momento: **implementación integrada (PR) ≠ rollout productivo (§11g) ≠ verificación final (POST + fidelidad + gates)**.

## Fase 5 — Integración (§7 del encargo)

- PR único de alcance preciso (migración + batería + sondas + registros + allowlist con razón de duración controlada). Sin commits directos a main, sin squash, sin rebase, sin force push.
- La aplicación §11g en producción se ejecuta en esta misma misión DESPUÉS de fusionar el PR (ventana quieta, backup + drill previos), con PR de cierre posterior para el retiro del allowlist (117→116) y la certificación final de fidelidad.

## Fase 5b — Integración: PR #1872 y gate CP-BRA-001 (adenda 2026-12-18)

- **PR abierto:** #1872 (`fix/r21-batch2-remediation-20261218` → `main`).
- Suite local completa terminada: **8109 passed | 95 skipped (8204) — 0 fallos** (los PDFs de `docs/audits/NOMINAS-PDF-CONF-20261121/` que aparecen como modificados son artefacto determinista de `src/__tests__/lib/payrolls-pdf-evidence.test.ts`; restaurados a su estado pristine, no forman parte del cambio).
- **1er run de CI: 9/10 SUCCESS; fallo = paso «Business Rules gate (CP-BRA-001) — declaración del PR»**: el cuerpo inicial usaba el encabezado `## Reglas de negocio afectadas` SIN el marcador del gate. Corregido el cuerpo del PR con el marcador canónico `## Reglas de negocio afectadas (CP-BRA-001)` y la declaración del ID del catálogo `SEC-002` (regla crítica directamente afectada — dominios del diff: migraciones-bd + seguridad-contratos). Verificación LOCAL del gate con el cuerpo corregido: **PASS** («Declaración OK — dominios críticos afectados: seguridad-contratos, migraciones-bd; reglas declaradas: SEC-002»). El re-run completo de CI llega con el commit de adenda (synchronize).

## Fase 6 — Rollout productivo §11g (continuación de la misión, tras fusionar PR #1872)

- **Integración:** merge de main (avance concurrente #1871) en la rama con merge normal → CI 10/10 sobre el head definitivo `825500b4c` → **PR #1872 fusionado (merge `e4bac7407`)**. El 1er run de CI falló SOLO el gate de declaración CP-BRA-001 (encabezado sin marcador canónico); corregido con la declaración `SEC-002`. E2E intermedio: 2 fallos 250/252 NO reproducidos en re-run manual del mismo commit → incidencia de infraestructura/flaky (timeout de statement en la aislada bajo carga + elemento UI), no defecto del cambio.
- **Respaldo:** pg_dump -Fc vía pooler IPv4 → `costpro-prod-backup-20261218-pre-r21b.dump` (13.694.400 bytes, sha256 `166f0eeb…`, TOC 239 TABLE DATA). **Restauración REAL** en PG 17.12 local (initdb 55432): conteos IDÉNTICOS (111/1.080/1.266/4.610/15.467/15/455; ledger 112 max_id 117; FAC-0009 byte a byte). **DOWN drill byte-exacto** sobre la restaurada.
- **PRE fail-closed 7/7 ×2** (doble check contra producción; cuerpo PRE byte-exacto confirmado en ambos).
- **Aplicación:** HTTP 201 en 3.400 ms (UNA llamada transaccional, archivo completo) + reload pgrst 201.
- **POST 8/8** tras corrección del verificador: la sonda de lenguaje usaba `prolang::regproc::text='plpgsql'` (regproc no resuelve lenguajes → nunca matchea); check correcto con `pg_language.lanname`. **El fallo fue del verificador, no de la migración** (verificado en vivo: `lanname='plpgsql'`, estructura BEGIN/RETURN, volatilidad 'v'). El aplicador marcó POST_FALLIDO y no registró el ledger en ese run → **recuperación:** fila registrada con el INSERT canónico del propio aplicador (idempotente, solo-adición), sha256 computado programáticamente. Diagnóstico y corrida conservados en evidencia.
- **POST ampliado 20/20** (en vivo, BEGIN…ROLLBACK, cero residuos): cuerpo==migración (35/35 líneas de contenido; terminador excluido por render de pg_get_functiondef) · firma · ACL espejo · anon/no-miembro→42501 · miembro→OK su tienda / **42501 tienda ajena** / 42501 NULL · admin→OK global y por tienda · service_role→OK · canal interno→OK · ledger fila 118 íntegra · vista viva.
- **Ledger fila 118** (`applied`, `owner_authorized_management_api (§11g)`, `owner_authorized:r21-batch2-rollout`, sha256 `ebeb0b84…` verificado en la fila).
- **Fidelidad FULL 7/7** (antes y después 688 idénticas + 5 declaradas `e2e_*`) — drift resuelto de verdad.
- **Gates:** gate SQL en vivo producción TODO PASS **115/115** (la función deja de ser hallazgo) · ledger-sync-check MATCH **98** (0 sin registrar; SIN_APLICAR 55; bloqueantes 10 sin cambio — deuda protegida §6) · check-writers OK · risk-scan sonda R-21 verde · replay 272 MATCH (ya en el PR) · salud productiva 200.
- **Allowlist 117→116** (retiro en el PR de cierre, patrón LOT1).

## Fase 7 — Cierre documental (PR de cierre)

- Registro v2.29 (MD+JSON mismo commit): fila R-21 con LOTE 2 aplicado y verificado en vivo; **R-21 permanece OPEN** — BATCH 2 completado/integrado/demostrado; residual real fuera de alcance: 6 escritores §6 fila 3 (autorización del propietario), ~8 predicados (razón documentada), 3 baseline-only (tras R-28), 2 backup service-only. No se confunde PR fusionado con riesgo verificado.
- Expediente LOTE 2 §7 (rollout) y §8 (estado final); ROADMAP actualizado a estado final. METRICS.json sin cambios (artefacto de otra misión).
- Distinguido en todo el registro: implementación integrada (PR #1872) ≠ rollout productivo (§11g fila 118) ≠ verificación final (POST 20/20 + fidelidad 7/7 + gates).
