-- ============================================================================
-- Migration: 20261129130000_cp_master_acl_convergence.sql
-- Misión:    CP-MASTER-001 (V2) · Ciclo 2 — cierre del contrato de superficie
-- Fecha:     2026-11-29
-- ============================================================================
-- CONVERGENCIA ACL de las 2 funciones nuevas de 20261129120000 (PR #1752,
-- ya APLICADA en producción §11g):
--   * public.fin_record_skip(text, uuid, text, uuid, text, text)
--   * public.fin_trg_issue_slips()
--
-- HALLAZGO (security-contract-test-static tras re-exportar el surface):
--   UNEXPECTED_ACL_DRIFT — grants EXECUTE divergentes snapshot vs replay:
--     LIVE = [authenticated, service_role] (default privileges de la plataforma
--     Supabase al crear funciones vía postgres: authenticated y service_role
--     heredan EXECUTE por defecto) · replay = [] (el stream de migraciones no
--     declara ACL explícita para ellas).
--
-- CORRECCIÓN (idioma H1 del repo, 20260818000001_security_hardening):
--   REVOKE EXECUTE FROM authenticated + GRANT EXECUTE a service_role.
--   Resultado: LIVE = replay = [service_role] → contrato de superficie sin
--   divergencias, sin allowlist cosmético.
--
-- FUNCIONALMENTE INERTE (verificado):
--   * fin_record_skip solo se invoca vía PERFORM desde fin_post_document
--     (SECURITY DEFINER, owner postgres) → el chequeo EXECUTE corre como owner.
--   * fin_trg_issue_slips es función DISPARADORA: Postgres prohíbe su
--     invocación directa (solo el trigger la ejecuta) — sus grants EXECUTE
--     son inertes por construcción (doctrina SEC-002, Check 2 del SQL gate).
--   * service_role: clave SECRETA server-side del backend privilegiado
--     (canal legítimo del motor); GRANT explícito = mínima fricción con la
--     doctrina de plataforma.
--
-- Idempotente: REVOKE/GRANT no-op si ya están aplicados. Re-ejecutable.
-- Rollback: supabase/rollbacks/20261129130000_rollback_cp_master_acl.sql
-- ============================================================================

BEGIN;

REVOKE ALL ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.fin_trg_issue_slips() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fin_trg_issue_slips() TO service_role;
REVOKE ALL ON FUNCTION public.fin_trg_issue_slips() FROM PUBLIC, anon;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.fin_record_skip(text, uuid, text, uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'cp-master-acl: fin_record_skip conserva EXECUTE para authenticated — abortando';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.fin_record_skip(text, uuid, text, uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'cp-master-acl: fin_record_skip sin EXECUTE para service_role — abortando';
  END IF;
  IF has_function_privilege('authenticated', 'public.fin_trg_issue_slips()', 'EXECUTE') THEN
    RAISE EXCEPTION 'cp-master-acl: fin_trg_issue_slips conserva EXECUTE para authenticated — abortando';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.fin_trg_issue_slips()', 'EXECUTE') THEN
    RAISE EXCEPTION 'cp-master-acl: fin_trg_issue_slips sin EXECUTE para service_role — abortando';
  END IF;
END
$$;

COMMIT;
