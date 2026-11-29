-- ============================================================================
-- Rollback: 20261129130000_rollback_cp_master_acl_convergence.sql
-- Misión:    CP-MASTER-001 (V2) · Ciclo 2
-- ============================================================================
-- Restaura el estado PRE de ACL de las 2 funciones (default privileges de
-- plataforma Supabase: EXECUTE para authenticated y service_role).
--
-- ADVERTENCIA: el estado PRE era el ORIGEN de la divergencia del contrato de
-- superficie (LIVE=[authenticated, service_role] vs replay=[]) que motivó la
-- convergencia. Restaurarlo reabre UNEXPECTED_ACL_DRIFT en el gate estático
-- hasta re-declarar el drift. Solo bajo decisión expresa del propietario.
--
-- Funcionalmente seguro en ambos sentidos: fin_record_skip solo se invoca vía
-- PERFORM desde fin_post_document (SECURITY DEFINER, owner postgres) y
-- fin_trg_issue_slips es función disparadora (invocación directa prohibida
-- por Postgres → grants EXECUTE inertes).
--
-- No toca datos. Idempotente. Producción JAMÁS usa este archivo sin §11g.
-- ============================================================================
BEGIN;

GRANT EXECUTE ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fin_trg_issue_slips() TO authenticated, service_role;

COMMIT;
