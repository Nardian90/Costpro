-- ============================================================================
-- Rollback: 20261210130000_rollback_arch_sec_f3_audit_events_harden.sql
-- Misión:    ADNEGOCIO-ARCH-SEC-F3-001 (cierre H-03)
-- ============================================================================
-- Rollback del endurecimiento ACL de public.audit_events.
--
-- ADVERTENCIA — solo bajo decisión expresa del propietario:
--   Restaurar los grants CRUD a anon/authenticated y las políticas
--   PERMISSIVE "Deny… USING true" REINTRODUCE la exposición cerrada por
--   el hallazgo H-03: "Deny modifications to audit_events" es PERMISSIVE
--   con USING true y por tanto PERMITE SELECT/DELETE de TODAS las filas a
--   cualquier rol con grant. El estado restaurado replica exactamente el PRE
--   medido en CostproBD el 2026-12-10 (4+4 grants CRUD + 3 políticas).
--
-- RLS se mantiene ON en el rollback (devolverla a OFF sería recrear la
-- ventana original). El propietario debe registrar la fila de reversión en
-- production_migration_ledger (status='rolled_back') conforme al
-- docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md.
--
-- No restaura datos: la migración endurecedora NUNCA tocó filas.
-- ============================================================================
BEGIN;

DO $rb_archsec_f3$
DECLARE
  v_existe boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'audit_events' AND n.nspname = 'public'
      AND c.relkind = 'r'
  ) INTO v_existe;

  IF NOT v_existe THEN
    RAISE NOTICE 'rollback archsec-f3: la tabla no existe — nada que revertir.';
    RETURN;
  END IF;

  ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

  -- Estado PRE medido (2026-12-10, CostproBD — grants CRUD heredados).
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_events TO anon;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_events TO authenticated;

  -- Estado PRE de políticas (las tres contradictorias del hallazgo H-03).
  DROP POLICY IF EXISTS "Deny modifications to audit_events" ON public.audit_events;
  CREATE POLICY "Deny modifications to audit_events" ON public.audit_events
    FOR ALL TO PUBLIC USING (true) WITH CHECK (false);

  DROP POLICY IF EXISTS "Deny direct writes to audit_events" ON public.audit_events;
  CREATE POLICY "Deny direct writes to audit_events" ON public.audit_events
    FOR INSERT TO PUBLIC WITH CHECK (false);

  DROP POLICY IF EXISTS "audit_events_tenant_select" ON public.audit_events;
  CREATE POLICY "audit_events_tenant_select" ON public.audit_events
    FOR SELECT TO authenticated
    USING (
      CASE WHEN current_setting('app.use_tenant_rls', true) = 'true' THEN
        tenant_id = public.current_user_tenant_id()
      ELSE
        false
      END
    );

  RAISE NOTICE 'rollback archsec-f3: estado PRE restaurado (grants CRUD + 3 políticas). ADVERTENCIA: exposición H-03 reintroducida.';
END
$rb_archsec_f3$;

COMMIT;
