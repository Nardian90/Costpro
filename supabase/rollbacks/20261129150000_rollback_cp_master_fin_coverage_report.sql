-- ============================================================================
-- Rollback: 20261129150000_rollback_cp_master_fin_coverage_report.sql
-- Misión:    CP-MASTER-001 (V2) · Ciclo 2
-- ============================================================================
-- Elimina la función de cobertura. Sin cambios de datos (STABLE, solo
-- lectura). Idempotente.
-- ============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.fin_coverage_report(uuid, date, date);

COMMIT;
