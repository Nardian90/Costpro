-- ============================================================================
-- Migration: 20261130120000_cp_master_s11g_ledger_registration.sql
-- Misión:    CP-CYCLE5-FINAL-CLOSURE-001 · Frente 3 — Registro de
--            trazabilidad §11g en production_migration_ledger
-- Fecha:     2026-11-30
-- ============================================================================
-- REGISTRO DE APLICACIONES HISTÓRICAS §11g (CP-MASTER-001 V2, Ciclos 2-5).
--
-- Qué hace: INSERTA 7 filas RECONSTRUIDAS en production_migration_ledger
-- para las ejecuciones de producción autorizadas por el propietario con frase
-- exacta y aplicadas por canal gobernado §11g (fuera de supabase_migrations):
--   1. P2      — 20261129140000 (ensure_fin_initialization + trigger stores)
--   2. G1      — 7 migraciones de hardening 20261128153000..20261128153600
--   3. G-INIT  — inicialización contable GEN-0 de Ferrocarril y Shaddai
--   4. G-QA    — eliminación de las 2 tiendas sintéticas QA (7→5)
--   5. G2-M13  — regularización de los 4 vales ENERVIDA (16.808 CUP, GEN-3)
--   6. G2-PP   — 70 contabilizaciones del paquete Puerto Padre (GEN-0)
--   7. P3      — 20261129150000 (fin_coverage_report)
--
-- Reglas de la misión (OBLIGATORIAS, todas cumplidas aquí):
--   · NADA inventado: cada fecha proviene de la propia BD (GEN-0 created_at,
--     aperturas applied_at, fin_entries posted_at, audit_logs created_at) o
--     de la fecha de sesión del worklog cuando la operación no deja marca de
--     BD (G1, P3) — en esos casos la nota lo declara explícitamente.
--   · Ejecuciones reconstruidas ≠ registros originales: todas las filas
--     llevan status='reconstructed_historical' (las filas 'applied' del libro
--     quedan intactas — trigger append-only: sin UPDATE ni DELETE).
--   · Ninguna operación manual se registra como migración estándar de
--     Supabase: mechanism usa owner_authorized_* (§11g), nunca
--     'supabase_migrations' ni 'migration'.
--   · Operaciones de DATOS (G-INIT/G-QA/G2-M13/G2-PP) no tienen archivo de
--     migración → sha256='n/a (operación de datos §11g — sin archivo)'.
--   · Idempotencia: cada INSERT va protegido con WHERE NOT EXISTS por
--     `version` — re-ejecutar la migración es un no-op (0 filas nuevas).
--   · Fail-closed: el DO final verifica que el mecanismo llegó a aplicarse
--     (7 filas presentes al final; si alguna INSERTA fallara, se ABORTA).
--   · Status 'reconstructed_historical': el CHECK de la tabla solo
--     admitía applied/baseline/rolled_back → esta migración AMPLÍA el
--     CHECK (sin tocar el trigger append-only ni las filas existentes).
--     Las filas 'applied' históricas NO se marcan ni se alteran.
--
-- APLICACIÓN EN PRODUCCIÓN: SOLO con autorización expresa del propietario
-- por el canal §11g (esta misión operó en modo solo-lectura; el PR entrega
-- el mecanismo probado, no la aplicación).
--
-- Pruebas: transaccional (BEGIN…ROLLBACK) contra la BD E2E aislada
-- CostproE2E (scripts/cp5-*/battery — cero residuos) + vitest estático.
-- Rollback: los INSERTs son registros de auditoría — la reversión de un
-- registro histórico §11g NO procede por migración (append-only); si el
-- propietario desaprueba una fila, se documenta en evidence/notes de la
-- propia tabla, jamás se borra.
-- ============================================================================

BEGIN;

-- ── 0) Ampliar el CHECK de status para admitir reconstrucciones §11g ────────
-- La tabla permitía applied/baseline/rolled_back. Las 7 ejecuciones del
-- Ciclo 2-5 se registran con status='reconstructed_historical' (diferenciación
-- obligatoria de la misión: reconstruido ≠ registro original). El trigger
-- append-only (UPDATE/DELETE bloqueados) NO se toca; las filas existentes
-- conservan su status intacto (validación trivial: sus valores siguen válidos).
ALTER TABLE production_migration_ledger
  DROP CONSTRAINT production_migration_ledger_status_check;
ALTER TABLE production_migration_ledger
  ADD CONSTRAINT production_migration_ledger_status_check
  CHECK (status = ANY (ARRAY['applied'::text, 'baseline'::text, 'rolled_back'::text,
                             'reconstructed_historical'::text]));

-- ── 1) P2 — inicialización contable automática e idempotente ────────────────
-- PR #1754 (merge 2026-11-29T18:12:33Z). Aplicada a producción en la sesión
-- Ciclo 3 (2026-11-29/30) vía Management API (cp-master-p2-apply-prod.mjs):
-- PRE/POST 13/13 marcas, idempotencia --check 13/13. Sin marca de BD (la
-- migración solo crea función+trigger; no escribe datos) → fecha de sesión
-- reconstruida, declarada en notes.
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT '20261129140000',
       'supabase/migrations/20261129140000_cp_master_ensure_fin_init.sql',
       '1630a72650696c86f3a78b5d26636dfd6363d7fe6a9e9e630e05d9759593f85f',
       '2026-11-30T00:00:00+00:00'::timestamptz,
       'owner_authorized_management_api (§11g)',
       'PR #1754 (merge 2026-11-29T18:12:33Z) · worklog CP-MASTER-001 Ciclo 3 FASE 3 (PRE/POST 13/13, idempotencia --check 13/13) · verificación en vivo 2026-11-30: función ensure_fin_initialization + trigger fin_trg_stores_init presentes en producción',
       'agente (cp-master-p2-apply-prod.mjs, Ciclo 3) con delegación del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. La migración crea ensure_fin_initialization (transaccional, idempotente por guardas: tienda con generación activa → ya_inicializada) y trigger fin_trg_stores_init AFTER INSERT ON stores (todo-o-nada). FECHA: la operación no deja marca de BD (solo DDL); 2026-11-30T00:00Z es la CONVENCIÓN de fecha-de-sesión del worklog Ciclo 3 (2026-11-29/30), NO la hora exacta de ejecución (la sesión continuó del 29 al 30 y la aplicación fue posterior al merge 18:12Z del 29). Sin creación de datos en producción (tiendas existentes ya inicializadas: ENERVIDA/PP/Costpro Prueba protegidas por la guarda).'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = '20261129140000');

-- ── 2) G1 — 7 migraciones de hardening del libro contable ───────────────────
-- PR #1743 (merge 2026-11-28T17:06:02Z, desarrollo+E2E). Aplicadas en orden a
-- producción por canal §11g en la sesión Ciclo 4 (2026-11-30): POST 16/16
-- (patrón viejo 0/6 · p_user_id 6/6 · triggers inmutabilidad 2 · frenos
-- TRUNCATE 16/16 · RLS gerencial) + smoke fail-closed. Sin marca de BD →
-- fecha de sesión reconstruida, declarada en notes.
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT 'CP-MASTER-001-G1',
       'supabase/migrations/20261128153000..153600 (7 archivos: cp_fin_f2_book_read_management, cp_fin_f2_rpc_management_gate, cp_fin_f3_rule_scope_guard, cp_fin_f4_ledger_append_only, cp_fin_f5_reversal_fixes, cp_infra_021_truncate_fin_payroll, cp_fin_f2_snapshots_generations_management)',
       '8d3d7824ed6016c2f6c03f25b720fa57f864d2d47384a2a17341441dd2b9bfcd · 936ce2d466ff38f42ee83b936b0862f7956a47cfbe10c0c2fc7cec1cb525292c · 1b16883109cc0e97eb11b6d0f9a39940ce31266b2e01b15391c796c718d174a0 · 4fe552458f56be7014a4423ed869ea8492a890afb169d8ef997f03c707632c7c · 81d53fa0fadff6fe2955fb53505e00d95011314fa9d5a83a99c850b7523310a3 · 4cd9346276250e1774fdd9de5ff281ea35f97468d5b7503fb3b631bebbc82a81 · 02d1239a608a409db83afe7ed120b4f7624d0c036b012e79242ed63a56c42a8d',
       '2026-11-30T00:00:00+00:00'::timestamptz,
       'owner_authorized_sql_console (§11g, compuerta G1)',
       'PR #1743 (merge 2026-11-28T17:06:02Z) · worklog CP-MASTER-001 Ciclo 4 (G1 EJECUTADA — 16/16 + SMOKE fail-closed) · verificación en vivo 2026-11-30 (solo lectura): triggers de inmutabilidad del libro presentes, 16/16 frenos TRUNCATE ENABLE ALWAYS, gates p_user_id en las 6 fin_get_*',
       'agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. F2 SELECT del libro para gestión · F2 gates p_user_id en 6 RPC fin_get_* · F3 fin_rule_scope_guard · F4 append-only del libro · F5 fix residual amount_cup · freno TRUNCATE 16 tablas fin_*/nómina · gestión de snapshots/generaciones. Cada migración con PRECOND interno + rollback probado. FECHA: sin marca de BD (DDL por consola); 2026-11-30 = fecha de sesión del worklog Ciclo 4, NO la hora exacta.'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = 'CP-MASTER-001-G1');

-- ── 3) G-INIT — Ferrocarril y Shaddai nacen contables (GEN-0 + apertura 0) ──
-- ensure_fin_initialization ×2 en UNA sentencia todo-o-nada (16/16 marcas).
-- FECHA REAL de la BD: fin_posting_generations.created_at / fin_opening_
-- balances.applied_at / fin_entries(APERTURA_FIN).posted_at = 19:51:29.463Z.
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT 'CP-MASTER-001-G-INIT',
       '(operación de datos §11g — ensure_fin_initialization ×2, sin archivo de migración)',
       'n/a (operación de datos §11g — sin archivo)',
       '2026-11-29T19:51:29.463+00:00'::timestamptz,
       'owner_authorized_sql_console (§11g, compuerta G-INIT)',
       'BD (verificado en vivo 2026-11-30, solo lectura): GEN-0 activas Ferro 8eb56fa3-7e22-408e-a44b-8f14cdd7f52f / Shaddai bc94e3d0-32c3-4f2f-8e42-d46a341f9451 con created_at=2026-11-29T19:51:29.463Z; aperturas 0,00 CUP status applied; APERTURA_FIN posted (evento apertura) · worklog Ciclo 4 (G-INIT EJECUTADA — 16/16) · contadores 6→8 generaciones, 1→3 aperturas, fin_entries 4423→4425, movimientos sin cambio',
       'agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. Operación de DATOS (GEN-0 + apertura 0,00 documentada + APERTURA_FIN posted sin movimientos; modelo GEN-0 idéntico al canónico de ENERVIDA). FECHA: EXACTA de la BD (created_at/applied_at/posted_at 2026-11-29T19:51:29.463Z, ambas tiendas en la misma marca). Idempotencia re-verificada: re-ejecutar devuelve ya_inicializada ×2.'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = 'CP-MASTER-001-G-INIT');

-- ── 4) G-QA — eliminación de las 2 tiendas sintéticas QA (7→5) ──────────────
-- FECHA REAL de la BD: audit_logs id 1d286e2e-37ae-40e1-81a7-b7bc38c6c82d
-- (traza CHANGE_ACTIVE_STORE por FK SET NULL del perfil qa.ui.icons durante
-- la purga) created_at = 19:57:21.305Z; tiendas restantes = 5.
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT 'CP-MASTER-001-G-QA',
       '(operación de datos §11g — eliminación de tiendas sintéticas, sin archivo de migración)',
       'n/a (operación de datos §11g — sin archivo)',
       '2026-11-29T19:57:21.305+00:00'::timestamptz,
       'owner_authorized_sql_console (§11g, compuerta G-QA)',
       'BD (verificado en vivo 2026-11-30, solo lectura): stores count=5 (7→5); audit_logs id 1d286e2e-37ae-40e1-81a7-b7bc38c6c82d CHANGE_ACTIVE_STORE active_store_id=NULL (2026-11-29T19:57:21.305Z, traza legítima de la purga) · worklog Ciclo 4 (G-QA EJECUTADA: barrido de 93 tablas, membresías 22→20, productos 453→451, audit_logs 12.910→12.903, Costpro (Prueba) intacta, trigger auditor re-activado) · DOS ABORTOS fail-closed documentados (trigger_audit_store_changes FK; trazas intermedias trg_sec026) · evidencia histórica de la decisión del 14-nov (cp_cost_nominal_20261114_audit, wac_change_log) CONSERVADA',
       'agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. Operación de DATOS (borrado físico de tiendas 6691b866-a7cd-409b-b1e5-dd9bc2ad9d7a y 30c3a373-2012-4728-8f51-d8d8ad73eb17 en UNA transacción con auditor de la app deshabilitado SOLO dentro de la transacción y re-activado). FECHA: EXACTA de la BD (traza de la transacción). Los 2 abortos fail-closed previos NO modificaron datos (verificado por el propio mecanismo).'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = 'CP-MASTER-001-G-QA');

-- ── 5) G2-M13 — regularización de los 4 vales reales de ENERVIDA ────────────
-- FECHA REAL de la BD: fin_entries.posted_at = 20:01:50.988Z (los 4 asientos).
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT 'CP-MASTER-001-G2-M13',
       '(operación de datos §11g — fin_post_document VALE_SALIDA ×4, sin archivo de migración)',
       'n/a (operación de datos §11g — sin archivo)',
       '2026-11-29T20:01:50.988+00:00'::timestamptz,
       'owner_authorized_sql_console (§11g, compuerta G2-M13)',
       'BD (verificado en vivo 2026-11-30, solo lectura): 4 asientos posted/evento reconocimiento/GEN-3 90027e24-fd42-4510-9ae9-babfca06ec62 con D GAS_VALES / C ACT_INVENTARIO por 16.801 + 1 + 1 + 5 = 16.808 CUP (VS-000241/242/243/244-2026, posted_at idéntico 2026-11-29T20:01:50.988Z), vales INTACTOS, idempotencia (asientos previos) NULL · worklog Ciclo 4 (G2-M13 EJECUTADA: fin_entries 4425→4429, movimientos 14890→14898, balance 0,00) · docs/audits/CP-MASTER-001/G2-M13-PROPOSAL.md (propuesta certificada PRE) · battery cp-g2m13-battery.mjs G2M13-BATTERY-PASS en E2E aislada',
       'agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. Operación de DATOS (contabilización — sin tocar documentos operativos). FECHA: EXACTA de la BD (posted_at de los 4 asientos, misma marca transaccional).'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = 'CP-MASTER-001-G2-M13');

-- ── 6) G2-PP — 70 contabilizaciones del paquete Puerto Padre ────────────────
-- FECHA REAL de la BD: fin_entries.posted_at = 20:07:14.568Z (lote completo).
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT 'CP-MASTER-001-G2-PP',
       '(operación de datos §11g — fin_post_document VENTA ×69 + VALE_SALIDA ×1, sin archivo de migración)',
       'n/a (operación de datos §11g — sin archivo)',
       '2026-11-29T20:07:14.568+00:00'::timestamptz,
       'owner_authorized_sql_console (§11g, compuerta G2-PP)',
       'BD (verificado en vivo 2026-11-30, solo lectura): 70 asientos con posted_at=2026-11-29T20:07:14.568Z en GEN-0 de Puerto Padre 899d2503-d000-41d2-89f0-0827f4ac37ab (69 VENTA + 1 VALE_SALIDA VS-000002-2026 por 45,00) · worklog Ciclo 4 (G2-PP EJECUTADA — 19/19: EF_CUP +1.382.640 en 63 asientos · EF_USD +629.630 en 6 · BANCOS +97.100 en 13 · ING_VENTAS +2.109.370 · COSTO 207/−207 · GAS_VALES 45/−45 · 291 movimientos · fin_entries 4429→4499 · documentos INTACTOS · balance 0,00) · paquete-puerto-padre-cp-master-001.xlsx (69 filas exactas)',
       'agente CP-MASTER-001 (Ciclo 4) con frase exacta del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. Operación de DATOS en UNA transacción todo-o-nada. DIVERGENCIA DOCUMENTADA (no ocultada): 6 de las 69 ventas se cobraron en EFECTIVO USD por 629.630,00 CUP — el paquete presentado decía «cero USD»; el motor VENTA v4 las registró en ACT_EFECTIVO_USD con los totales del paquete IDÉNTICOS. FECHA: EXACTA de la BD (posted_at del lote).'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = 'CP-MASTER-001-G2-PP');

-- ── 7) P3 — fin_coverage_report (cobertura contable) ────────────────────────
-- PR #1755 (merge 2026-11-29T18:34:47Z). Aplicada a producción en la sesión
-- Ciclo 5 (2026-11-30) con autorización condicional del propietario
-- («si es seguro, haslo») tras auditoría de seguridad. Sin marca de BD (la
-- migración solo crea la función STABLE) → fecha de sesión reconstruida.
INSERT INTO production_migration_ledger
  (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
SELECT '20261129150000',
       'supabase/migrations/20261129150000_cp_master_fin_coverage_report.sql',
       '3c606964add41869bf74b61e8e7b222fd9ce674f1cc2498ae57727a40b6e04aa',
       '2026-11-30T00:00:00+00:00'::timestamptz,
       'owner_authorized_manual_execution (§11g)',
       'PR #1755 (merge 2026-11-29T18:34:47Z) · batería scripts/e2e/cp-master-p3-coverage-battery.mjs BATTERY-PASS (CostproE2E) · auditoría de seguridad CP-CYCLE5-FINAL-CLOSURE-001 (2026-11-30): SHA-256 de pg_get_functiondef en producción 17719b849faf5f3a48ac457861195936902cc1c7d879e4da973b5f9efd1886fb (cuerpo idéntico a la migración), search_path fijo public,pg_temp, EXECUTE authenticated+service_role (PUBLIC/anon revocados), gate fail-closed 4/4 pruebas, validación funcional RPC vs SQL independiente PASS (29/29 filas histórico, 24/24 en 2026-11, aislamiento por tienda OK)',
       'agente (sesión Ciclo 5) con autorización condicional del propietario',
       'reconstructed_historical',
       'REGISTRO RECONSTRUIDO — no es migración estándar de Supabase. RPC de SOLO LECTURA (STABLE, SECURITY DEFINER, search_path fijo) con gate de gestión fail-closed. FECHA: la operación no deja marca de BD (solo DDL de función); 2026-11-30 = fecha de sesión del Ciclo 5, NO la hora exacta de ejecución. La función está verificada viva en producción desde la auditoría del 2026-11-30 (evidencia reproducible en el PR).'
WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger WHERE version = '20261129150000');

-- ── Fail-closed: verificación final de las 7 filas ──────────────────────────
DO $verify$
DECLARE
  v_total int;
  v_missing text;
BEGIN
  SELECT count(*)::int INTO v_total
    FROM production_migration_ledger
   WHERE version IN ('20261129140000', 'CP-MASTER-001-G1', 'CP-MASTER-001-G-INIT',
                     'CP-MASTER-001-G-QA', 'CP-MASTER-001-G2-M13',
                     'CP-MASTER-001-G2-PP', '20261129150000')
     AND status = 'reconstructed_historical';
  IF v_total <> 7 THEN
    SELECT string_agg(version, ', ') INTO v_missing
      FROM (VALUES ('20261129140000'), ('CP-MASTER-001-G1'), ('CP-MASTER-001-G-INIT'),
                   ('CP-MASTER-001-G-QA'), ('CP-MASTER-001-G2-M13'),
                   ('CP-MASTER-001-G2-PP'), ('20261129150000')) AS v(ver)
     WHERE NOT EXISTS (SELECT 1 FROM production_migration_ledger
                        WHERE version = v.ver AND status = 'reconstructed_historical');
    RAISE EXCEPTION 'REGISTRO §11g INCOMPLETO (%/7): faltan [%]', v_total, v_missing;
  END IF;
END $verify$;

COMMIT;
