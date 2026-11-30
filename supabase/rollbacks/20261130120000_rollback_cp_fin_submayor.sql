-- ============================================================================
-- Rollback: 20261130120000_rollback_cp_fin_submayor.sql
-- Misión:    CP-FIN-SUBMAYOR-001 — Submayor Contable por Movimientos
-- ============================================================================
-- Elimina las 3 funciones de consulta del submayor. Sin cambios de datos
-- (STABLE, solo lectura): el motor de partida doble, los asientos y las
-- líneas quedan intactos. Idempotente.
-- ============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.fin_get_subledger(uuid, date, date, text, text, text, text, text, text, text, integer, integer, uuid);
DROP FUNCTION IF EXISTS public.fin_get_entry_detail(uuid, uuid);
DROP FUNCTION IF EXISTS public.fin_get_entries_for_document(uuid, text, uuid, uuid);

COMMIT;
