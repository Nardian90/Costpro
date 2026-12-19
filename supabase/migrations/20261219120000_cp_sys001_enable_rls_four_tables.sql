-- ============================================================================
-- Migration: 20261219120000_cp_sys001_enable_rls_four_tables.sql
-- CP-SYS-001 (R-34) — versionado del estado vivo: ENABLE RLS en 4 tablas
-- RISK-REGISTER R-34 (SYS-001) — ciclo diario 2026-12-19 (agente diario)
-- ============================================================================
-- HALLAZGO R-34 (medido, BD aislada CostproE2E + stream de migraciones):
--   Las 4 tablas roles / tax_configurations / bulk_confirmation_tokens /
--   idempotency_keys tienen RLS HABILITADO EN VIVO (medido: relrowsecurity=true
--   en las 4) pero NINGUNA migración de las 688 del stream contiene el
--   ALTER TABLE ... ENABLE ROW LEVEL SECURITY correspondiente (sonda R-34 del
--   escáner desde 2026-11-30: «RLS habilitado: ninguna»). Clase R-28/SYS-006:
--   invariante de SEGURIDAD vivo pero no reproducible de la cadena versionada.
--   Policies vivas (aislada, espejo del baseline de producción):
--     · roles: «Roles manage» (ALL, authenticated, USING is_admin()) y
--       «Roles select» (SELECT, authenticated, USING true) — FUERA de banda
--       (0 migraciones las crean).
--     · bulk_confirmation_tokens: bulk_tokens_owner_read (SELECT, authenticated,
--       USING created_by = auth.uid() OR created_by IS NULL) — FUERA de banda.
--     · tax_configurations: 5 policies — TODAS versionadas (h0r
--       20261004130001_h0r_tax_configurations_authority.sql ×4 + cta_family
--       20261005150000_cta_family_rls_policies.sql ×1) — nada que versionar.
--     · idempotency_keys: RLS ON con 0 policies — postura default-deny para
--       anon/authenticated (el acceso de la app es server-side service_role,
--       BYPASSRLS) — postura viva SEGURA; NO se crean policies.
-- FIX MÍNIMO (versión del estado vivo; SIN re-emisión de funciones, SIN FORCE
--   RLS, SIN DML):
--   1) ALTER TABLE ... ENABLE ROW LEVEL SECURITY en las 4 tablas con guard de
--      existencia. Idempotente por naturaleza: en producción ya está ON ⇒
--      NO-OP byte-consistente; en cadenas nuevas lo crea.
--   2) Versiona las 3 policies fuera de banda con NOMBRE y DEFINICIÓN EXACTOS
--      de la vida, guardadas por pg_policies (re-ejecución = NO-OP).
--   · Sin FORCE RLS (medido: relforcerowsecurity=false en las 4 — idéntico).
--   · Sin GRANT: los grants de anon/authenticated provienen de los default
--     privileges estándar de Supabase (medidos: 8 privilegios/tabla en vivo).
--   · Las policies referencian is_admin() / auth.uid() SIN re-emitir funciones:
--     is_admin/has_store_access versionadas upstream (REM-R2-READ, R-21);
--     20260807000002_v2_16_2_has_store_role_as.sql versiona has_store_role_as.
-- REGLAS (CP-BRA-001):
--   · SYS-001 «RLS habilitado en las tablas de negocio»: estado vivo pasa a
--     VERSIONADO (el stream reproduce el invariante).
--   · Sin superficies CRÍTICAS certificadas tocadas (FIN-*, POS-001,
--     INV-003/005, PUR-001) — §6 fila 2 aplicable (riesgo AUTO P3).
-- NOTA §11g: la aplicación en producción es NO-OP (el estado ya está vivo);
--   versiona y audita el mecanismo sin cambiar comportamiento (patrón R-23).
-- ============================================================================

DO $$
BEGIN
  -- ── 1) ENABLE RLS en las 4 tablas (guard de existencia; idempotente) ──
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.roles'::regclass) THEN
    ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.tax_configurations'::regclass) THEN
    ALTER TABLE public.tax_configurations ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.bulk_confirmation_tokens'::regclass) THEN
    ALTER TABLE public.bulk_confirmation_tokens ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.idempotency_keys'::regclass) THEN
    ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
  END IF;

  -- ── 2) Policies fuera de banda: versión con nombre/def EXACTOS de la vida ──
  -- roles: admin global gestiona; lectura abierta para authenticated (igual que vivo)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'roles' AND policyname = 'Roles manage'
  ) THEN
    CREATE POLICY "Roles manage" ON public.roles
      TO authenticated
      USING (is_admin());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'roles' AND policyname = 'Roles select'
  ) THEN
    CREATE POLICY "Roles select" ON public.roles
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  -- bulk_confirmation_tokens: el creador del token (o filas huérfanas del
  -- overload antiguo) lee sus tokens; resto de operaciones server-side
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bulk_confirmation_tokens'
      AND policyname = 'bulk_tokens_owner_read'
  ) THEN
    CREATE POLICY bulk_tokens_owner_read ON public.bulk_confirmation_tokens
      FOR SELECT
      TO authenticated
      USING (created_by = auth.uid() OR created_by IS NULL);
  END IF;

  RAISE NOTICE 'SYS-001 (R-34): ENABLE RLS versionado en 4 tablas y 3 policies fuera de banda versionadas (guardas pg_policies: re-ejecución = NO-OP)';
END
$$;

-- Recarga del schema cache de PostgREST (canal estándar Supabase)
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- DOWN (documentado; no ejecutado): ALTER TABLE public.roles DISABLE ROW LEVEL
--   SECURITY; ALTER TABLE public.tax_configurations DISABLE ROW LEVEL SECURITY;
--   ALTER TABLE public.bulk_confirmation_tokens DISABLE ROW LEVEL SECURITY;
--   ALTER TABLE public.idempotency_keys DISABLE ROW LEVEL SECURITY; y DROP
--   POLICY de «Roles manage»/«Roles select»/bulk_tokens_owner_read — vuelve al
--   estado previo al fix (invariante SYS-001 fuera de banda de nuevo).
-- ============================================================================
