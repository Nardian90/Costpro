# Worklog — 2026-12-14 · ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001

**Misión:** aplicación productiva controlada de R-21 SEC-002 LOTE 1 (`20261213140000`) + investigación de la incidencia de auditoría del ledger (fila 104) + respaldo actual con prueba de recuperación + reconciliación documental y cierre por PR.
**Rama:** `ops/r21-lot1-production-20261215` (worktree aislado desde `main` `ee3283d806` — post PR #1843).
**Canal productivo:** Management API `POST /v1/projects/wthkddeleylijmonclxg/database/query`; toda sonda READ-ONLY con `ALLOW_PROD=read-only`; escritura solo con doble flag `ALLOW_PROD_WRITE=I_UNDERSTAND` + `--confirm-prod` (guard CP-INFRA-019).
**Reglas:** solo `20261213140000`; FAC-0009 no se toca; sin ampliar alcance; fila 104 del ledger sin corrección improvisada; parada segura ante divergencias.

## Fase 0 — Preflight (no suponer nada del informe anterior)

- `origin/main` = `ee3283d806` (merge PR #1843). PR #1835 fusionado (merge `1d0cdcdc9`) y PR #1843 fusionado (merge `ee3283d80`) — verificados por API GitHub. **0 PRs abiertos** (ventana quieta para migraciones).
- Archivo `supabase/migrations/20261213140000_cp_sec002_auth_primitive_lot1.sql` presente en main; sha256 recomputado desde el blob de main: `07565d60d53221ff91dc6e8483281e3ad4924360e50593cc6e186c542b7ef565` (17.445 bytes).
- Expediente R-21 + worklog del rollout F5 + runbook §11g + registro de riesgos (v2.16) releídos completos.
- Producción READ-ONLY: `20261213140000` SIN fila en ledger; ambas RPC SIN barrera (`ERR_UNAUTHORIZED_STORE` posición 0); ACL ya anon=f/authenticated=t/service_role=t; `has_store_access` viva. Ventana: 3 ventas en 24 h, última migración 2026-12-14 17:41 UTC (C2); salud 200 OK.
- CostproE2E: centinela OK, barrera ya presente en ambas funciones (validación del LOTE 1 de 2026-12-13).
- Worktree propio en `/home/z/my-project/r21-lot1-work`; el checkout `fix/arch-r36-branch-protection` permanece intocado.

## Fase 1 — Incidencia fila 104 del ledger (§3 del encargo)

- **Valor almacenado (lectura directa producción):** `efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b`.
- **Valor real** (sha256 del blob en main `ee3283d806`): `efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`. Prefijo común de 16 hex; cola divergente (error de transcripción del INSERT manual inicial, coincide con §11.1-¹ de F5).
- **Protecciones del ledger verificadas:** trigger `trg_production_migration_ledger_append_only` (BEFORE DELETE OR UPDATE, statement, ERRCODE 55006) · PK id (IDENTITY) · CHECK status · **UNIQUE PARCIAL** `production_migration_ledger_version_applied_uidx` (version WHERE status='applied') · índice file · RLS sin políticas.
- **Qué valida `ledger-sync-check`:** version/file/status contra el repo + sondas de efectos por catálogo — **NO compara sha256**. «0 sin registrar» no certifica los hash.
- **Mecanismo de rectificación:** el patrón oficial documentado (trigger + migración de creación + PROCESO_CAMBIOS_PRODUCCION.md) cubre reversiones (fila nueva `rolled_back`) y reconstrucciones históricas (filas 84-90 `reconstructed_historical`); NO existe mecanismo oficial para rectificar el hash de una fila `applied`. Una fila de anotación nueva sería técnicamente viable (UNIQUE parcial) pero sería corrección improvisada sin autorización específica → PROHIBIDO por el encargo.
- **Decisión:** fila conservada íntegra; evidencia documental inequívoca creada (`audit-evidence/r21-lot1-rollout-20261215/LEDGER-FILA-104-INCIDENCIA.md`) con valor almacenado/real, archivo, commit, método y diagnóstico. Declaración: **«A1: VERIFIED FUNCIONALMENTE; INCIDENCIA DE INTEGRIDAD DEL HASH EN LEDGER PENDIENTE DE RESOLUCIÓN.»**
- **Impacto:** la discrepancia afecta a UNA fila y solo al campo sha256 (version/file/status/applied_by correctos; efectos de A1 verificables en vivo) → NO impide confiar en la identificación de migraciones aplicadas → NO bloquea R-21.

## Fase 2 — Respaldo actual y prueba de recuperación (§4)

- pg_dump custom -Fc vía pooler IPv4 de sesión (`aws-1-us-east-1.pooler.supabase.com:5432`): 13.622.978 bytes, 4m43s, sha256 `8f35321b4071ecfba803087c5273497a03853965b095927a260fe4616632d6d7`; TOC íntegro (237 TABLE DATA; esquemas public/auth/storage/supabase_migrations/app_time/…).
- **Restauración REAL** en instancia local aislada PG 17.12 (debs extraídos sin root; initdb puerto 55432; roles de plataforma recreados): 15 errores inofensivos de plataforma (vault, event triggers, 1 grant). **Conteos IDÉNTICOS a producción:** ledger 107 · receipts 109 · transactions 1.075 · payment_transactions 1.258 · fin_entries 4.588 · fin_movements 15.432 · stores 5 · products 453 · auth.users 36 · **par FAC-0009 byte a byte idéntico**. 0 transacciones posteriores al volcado.
- ZIPs cifrados previos verificados accesibles e íntegros: `costpro-prod-backup-20261214.zip` (sha256 `d122ebda…`) y `costpro-prod-backup-preB-20261214.zip` (sha256 `4a5981da…`) — passphrase del propietario válida, estructura íntegra.
- **Entrega real al propietario:** `download/costpro-prod-backup-20261215.zip` (10.215.419 bytes, sha256 `b191d4f561607417c28de408ad686229ec517d7bf556a1e09cd5dd8ec9309911`), verificado con `unzip -t`. Contraseña NO incluida en informe ni logs.

## Fase 3 — Validación específica LOTE 1 (§5)

- SQL del worktree == blob de main (sha256 idéntico `07565d60…`).
- **Cuerpos PRE verificados byte-exactos:** script de comparación (migración menos bloque de barrera, tolerando solo blancos en el punto de inserción): `get_cash_shift_expected` 206/206 líneas idénticas; `get_worker_commission_summary` contenido idéntico con 1 línea en blanco de diferencia en la zona de inserción → producción está EXACTAMENTE en el estado para el que se construyó la migración (evidencia `r21-lot1-pre-bodies.json`).
- ACL verificadas; `has_store_access` (dependencia) viva; sin cambios productivos posteriores que alteren precondiciones.
- **Batería dedicada en la aislada (PRE): 19/19 OK** (anon→42501 ×2; autenticado sin membresía→42501 ×2; miembro→OK ×2; service_role→OK ×2; canal interno sin JWT→OK ×2; NULL→42501 `ERR_UNAUTHORIZED_STORE: NULL` (wcs) / `ERR_STORE_REQUIRED` (cse, contrato preservado); idempotencia T7; higiene T9).

## Fase 4 — Aplicación productiva (§6)

- Aplicador extendido con paso `r21` (mismo patrón validado; PRE/POST fail-closed; fila de ledger con sha computado programáticamente).
- PRE inmediato READ-ONLY (doble ejecución: `--check` y producción): 5/5 OK (barrera ausente, ledger pendiente, firmas canónicas ×2, `has_store_access` viva, anon sin EXECUTE).
- **APLICACIÓN 21:56 UTC aprox:** HTTP 201 en 2.291 ms (archivo completo, UNA llamada transaccional) + `NOTIFY pgrst` reload 201.
- **POST 8/8 OK:** barrera presente en ambas · wcs rechaza NULL (`ERR_UNAUTHORIZED_STORE: NULL`) · cse preserva `ERR_STORE_REQUIRED` · ACL espejo ×2 (anon=f, authenticated=t, service_role=t) · sin overloads nuevos · marcadores de cálculo presentes (physical_cash/valuation_residual_cup; active_rule_value/last_payment_amount).
- **Ledger: fila 113** (`applied`, `owner_authorized_management_api (§11g)`, `owner_authorized:r21-lot1-rollout`, sha256 `07565d60…` verificado en la propia fila).
- **POST ampliado 17/17** (`r21-lot1-post-verify.json`): cuerpos vivos == migración (217/217 y 62/62 líneas) · firmas canónicas con DEFAULTs · ACL espejo · **autorización EN VIVO en producción** (BEGIN…ROLLBACK, cero residuos): anon→42501 ×2 · autenticado sin membresía→42501 ×2 · miembro activo→permitido ×2 · NULL→rechazos previstos ×2 · service_role→permitido ×2 · ledger 113 íntegra · lectura básica OK.

## Fase 5 — Fidelidad y regresión (§7)

- **Batería dedicada re-ejecutada en la aislada: 19/19 OK** (idempotente).
- **Fidelidad FULL 7/7: prod=684 · e2e=689 · 684 idénticas + 5 declaradas** (antes 682+7): las 2 funciones de R-21 dejan de ser divergencia producción↔stream. Las 5 declaradas restantes identificadas individualmente: `e2e_hard_delete_store`, `e2e_hard_delete_user`, `e2e_is_isolated_db`, `e2e_probe5`, `e2e_probe_looponly` (helpers/sondas exclusivos del entorno aislado — permanentes por diseño).
- `ledger-sync-check`: «Sondas de efectos: 0 migraciones aplicadas sin registrar»; 20261213140000 registrada (no aparece en SIN_APLICAR ni FICHERO_DESCONOCIDO); los 7 bloqueantes son la deuda histórica preexistente CP-MASTER-001-G*/log-unif (sin cambio).
- Salud productiva: `costpro4.vercel.app/api/health` → 200 OK.
- Suite FULL de regresión no ejecutada: migración de solo lectura (2 funciones STABLE, sin datos, sin escritores) y el expediente de PR #1835 justifica que no corresponde; no se omitió ninguna prueba dedicada, de fidelidad o de seguridad.

## Fase 6 — Clasificación del riesgo y documentación (§8-§9)

- **R-21 permanece OPEN (progreso parcial ampliado).** LOTE 1 aplicado y verificado; pendientes: LOTE 2 (`get_global_max_operation_date` + lecturas baseline-only tras R-28), 6 escritores en superficies certificadas (§6 fila 3), ~8 predicados con actor explícito.
- **Allowlist 119 → 117** (retiradas `get_cash_shift_expected` y `get_worker_commission_summary`, ya resueltas realmente en producción; gate SQL en vivo TODO PASS con 116 hallazgos todos en allowlist). Declaración obsoleta de cuerpos retirada de `verify-e2e-fidelity.mjs` (las 2 RPC ya no son divergencia).
- RISK-REGISTER MD+JSON actualizados en el MISMO commit (v2.17; R-21 last_action 2026-12-14 + evidencia de aplicación; consistencia MD↔JSON verificada por el escáner).
- Expediente R-21 §6-§7 (aplicación + estado), F5 §11.4 (epílogo), runbook (nota posterior), ROADMAP (actualización 2026-12-14), incidencia fila 104 documentada.

## Evidencia

`audit-evidence/r21-lot1-rollout-20261215/`: LEDGER-FILA-104-INCIDENCIA.md · r21-lot1-backup-20261215.json · r21-lot1-pre-bodies.json · r21-lot1-post-verify.json · s11g-rollout-r21-*.json (aplicación) · r21-apply-check.txt · r21-apply-prod.txt · r21-battery-pre.txt · r21-fidelity.txt · r21-post-verify.txt.
