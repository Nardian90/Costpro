-- ═══════════════════════════════════════════════════════════════════════════
-- CP-SEC-001-R20 (2026-12-22/23) — R-20: whitelist EXPLÍCITA de tablas globales
-- Misión ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001 · rama fix/risk-20-20261222
-- ═══════════════════════════════════════════════════════════════════════════
-- DECISIÓN DEL PROPIETARIO (2026-12-23, §1 de la misión):
--   Una entrada en audit_logs puede tener store_id = NULL ÚNICAMENTE cuando
--   table_name pertenece a una lista EXPLÍCITA y verificada de tablas globales
--   autorizadas. Las tablas de tienda exigen store_id. Las tablas nuevas o
--   desconocidas NO obtienen permiso implícito: una clasificación desconocida
--   falla de manera VISIBLE y segura (23514), sin pérdida silenciosa.
--
-- POLÍTICA INSTALADA (forma semántica):
--     store_id IS NOT NULL OR table_name ∈ GLOBAL_AUDIT_TABLES
--     (autorización explícita — whitelist cerrada)
-- PROHIBIDA la clasificación abierta del candidato original de #1901:
--     store_id IS NOT NULL OR table_name ∉ STORE_SCOPED_TABLES
--     (esa forma concede NULL por defecto a todo lo desconocido)
--
-- GLOBAL_AUDIT_TABLES (7 — cada una con evidencia en el registro de
-- clasificación docs/quality/business-rules/audit-table-classification.json):
--   profiles            trigger audit_profile_changes (20240325000000:11 NULL)
--   stores              ciclo de vida de tienda a nivel organización
--                       (whitelist original 20260726000001:150)
--   system              eventos de plataforma (20261028100000:82 NULL)
--   master_products     identidad compartida de organización
--                       (20261030143000, HTTP 400 reproducido en piloto)
--   master_parties      identidad compartida de organización
--                       (20261105130000; writer NULL 20261105130100:605)
--   fin_rule_versions   reglas GLOBALES (store_id NULL de la regla;
--                       20261113120600, 4 filas NULL reales en aislada)
--   legal_incidents     reportes a nivel plataforma (20261114180500,
--                       POST /api/legal/incidents 500 reproducido)
--
-- COMPORTAMIENTO:
--   · El CHECK resultante es BYTE-IDÉNTICO al vivo canónico del stream
--     (20260726000001 + 20261030143000 + 20261105130000 + 20261113120600 +
--     20261114180500) ⇒ sobre el stream actual esta migración es NO-OP.
--   · Autocuración: si encuentra la forma ABIERTA null-safe del candidato
--     original (<> ALL store_scoped) la REVIERTE a esta whitelist explícita.
--   · Guards fail-closed: constraint ausente → aborta; forma irreconocible →
--     aborta; whitelist con globales históricas perdidas → aborta (regresión).
--   · Idempotente: re-ejecución = NO-OP. Tolerante con superconjuntos:
--     una migración futura (timestamp mayor) puede añadir una 8ª tabla global
--     sin que la re-ejecución de ESTA la revierta.
--
-- NO CAMBIA: la tabla audit_logs, sus triggers, RLS, grants, ni ninguna
--   función escritora (los writers certificados FIN/POS/INV/PUR no se tocan).
--   El registro de una tabla global NUEVA exige: (1) clasificarla con evidencia
--   en audit-table-classification.json, (2) una migración propia que añada el
--   literal a ESTE ARRAY, (3) pruebas positivas y negativas — ver
--   docs/quality/business-rules/AUDIT-TABLE-CLASSIFICATION.md §4.
-- ═══════════════════════════════════════════════════════════════════════════

DO $r20_global_tables_whitelist$
DECLARE
  v_def       text;
  v_canonical text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';

  -- Guard fail-closed: el constraint debe existir.
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: audit_logs_store_id_check no existe — estado inesperado, abortando (fail-closed)';
  END IF;

  v_canonical := 'CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY[''profiles''::text, ''stores''::text, ''system''::text, ''master_products''::text, ''master_parties''::text, ''fin_rule_versions''::text, ''legal_incidents''::text]))))';

  -- Caso A: forma ABIERTA (candidato null-safe rechazado por el propietario).
  -- Cualquier '<> ALL (ARRAY[' con store-scoped concede NULL a lo desconocido:
  -- se REVIERTE a la whitelist explícita (autocuración del estado desviado).
  IF v_def LIKE '%<> ALL (ARRAY[%' THEN
    EXECUTE 'ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check';
    EXECUTE 'ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ' || v_canonical;
    RAISE NOTICE 'CP-SEC-001-R20: clasificación ABIERTA (null-safe) revertida — whitelist explícita restaurada';
    RETURN;
  END IF;

  -- Caso B: forma whitelist explícita (= ANY) con las 7 globales históricas
  -- presentes → NO-OP (tolera superconjuntos añadidos por migraciones futuras).
  IF v_def LIKE '%= ANY (ARRAY[%'
     AND v_def LIKE '%''profiles''::text%'
     AND v_def LIKE '%''stores''::text%'
     AND v_def LIKE '%''system''::text%'
     AND v_def LIKE '%''master_products''::text%'
     AND v_def LIKE '%''master_parties''::text%'
     AND v_def LIKE '%''fin_rule_versions''::text%'
     AND v_def LIKE '%''legal_incidents''::text%' THEN
    RAISE NOTICE 'CP-SEC-001-R20: whitelist explícita ya instalada (7 globales presentes) — NO-OP';
    RETURN;
  END IF;

  -- Caso C: forma whitelist pero con globales históricas PERDIDAS → regresión.
  -- No se «repara» automáticamente: podría destruir entradas futuras legítimas.
  IF v_def LIKE '%= ANY (ARRAY[%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: forma whitelist INCOMPLETA (falta alguna global histórica) — regresión, requiere análisis manual: %', v_def;
  END IF;

  -- Caso D: forma irreconocible → abortar (fail-closed).
  RAISE EXCEPTION 'CP-SEC-001-R20: forma inesperada del constraint (%): requiere análisis manual', v_def;
END
$r20_global_tables_whitelist$;

-- ─── Verificación fail-closed post-migración ────────────────────────────────
DO $r20_verify$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: constraint ausente tras la migración';
  END IF;
  -- La clasificación abierta queda PROHIBIDA en cualquier estado final.
  IF v_def LIKE '%<> ALL (ARRAY[%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: clasificación ABIERTA presente (%) — prohibida por la decisión del propietario', v_def;
  END IF;
  -- Las 7 globales históricas deben seguir autorizadas (ninguna perdida).
  IF NOT (v_def LIKE '%= ANY (ARRAY[%'
          AND v_def LIKE '%''profiles''::text%'
          AND v_def LIKE '%''stores''::text%'
          AND v_def LIKE '%''system''::text%'
          AND v_def LIKE '%''master_products''::text%'
          AND v_def LIKE '%''master_parties''::text%'
          AND v_def LIKE '%''fin_rule_versions''::text%'
          AND v_def LIKE '%''legal_incidents''::text%') THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: whitelist explícita ausente o incompleta: %', v_def;
  END IF;
  -- Centinelas store-scoped de referencia: JAMÁS dentro de la whitelist.
  IF v_def LIKE '%''products''::text%'
     OR v_def LIKE '%''transactions''::text%'
     OR v_def LIKE '%''stock_movements''::text%'
     OR v_def LIKE '%''store_cost_templates''::text%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: tabla store-scoped de referencia dentro de la whitelist global: %', v_def;
  END IF;
  RAISE NOTICE 'CP-SEC-001-R20-VERIFY: whitelist explícita verificada (7 globales, 0 store-scoped)';
END
$r20_verify$;
