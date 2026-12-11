-- ============================================================================
-- Migration: 20261210130000_arch_sec_f3_audit_events_harden.sql
-- Misión:    ADNEGOCIO-ARCH-SEC-F3-001 (cierre del hallazgo H-03, P2)
-- Fecha:     2026-12-10
-- ============================================================================
-- ENDURECIMIENTO ACL de public.audit_events — superficie exclusivamente privada.
--
-- HALLAZGO H-03 (ADNEGOCIO-ARCH-GLOBAL-001/DIAGNOSTICO.md, confirmado empírico
-- en FASE A de esta misión el 2026-12-10, CostproBD wthkddeleylijmonclxg):
--   * Grants CRUD (SELECT/INSERT/UPDATE/DELETE) a anon y authenticated
--     (information_schema.role_table_grants: 4+4, verificado en vivo).
--   * Política "Deny modifications to audit_events" PERMISSIVE FOR ALL
--     TO PUBLIC USING (true) WITH CHECK (false): una política permisiva con
--     USING true NO deniega — PERMITE SELECT/DELETE de TODAS las filas para
--     cualquier rol con grant (el nombre "Deny" es contradictorio con su
--     semántica real).
--   * Política "Deny direct writes to audit_events" PERMISSIVE FOR INSERT
--     TO PUBLIC WITH CHECK (false) (aplicada fuera de banda desde
--     supabase/remediation_v3.sql; bloquea INSERT pero no lee su nombre
--     ni protege SELECT/DELETE).
--   * Política "audit_events_tenant_select" PERMISSIVE FOR SELECT
--     TO authenticated (hereda ELSE false del backfill 20260807000005).
--   * Tabla INACTIVA: 0 filas, 0 triggers, sin escritor (pg_stat: n_tup_ins=0,
--     n_tup_upd=0, n_tup_del=0), sin consumidores en src/ (0 referencias de
--     aplicación; ver FASE A: funciones log_audit_event/verify_audit_chain sin
--     llamadores, vista v_rls_tenant_backfill_audit meramente diagnóstica).
--   * Sonda PRE: anon REST GET /rest/v1/audit_events → HTTP 200 (superficie
--     ABIERTA; hoy expone 0 filas solo porque la tabla nunca se ha escrito).
--
-- SEMÁNTICA FINAL (superficie privada, mismo patrón certificado de
-- CP-SEC-EXCHANGE-RATES-BACKUP-HARDENING-001, migración 20261128173000):
--   * REVOKE ALL a anon, authenticated y PUBLIC (defensa en profundidad:
--     si RLS se desactivara, esos roles no recuperan privilegios).
--   * DROP de las TRES políticas contradictorias/motivas. RLS queda
--     habilitada con CERO policies (deny-all para roles sin bypassrls).
--     NO se crean políticas permisivas de reemplazo (mandato §4).
--   * Canales privilegiados conservados: postgres (propietario, bypassrls)
--     y service_role (bypassrls=true, 7 privilegios intactos) — verificado
--     FASE A; sus grants NO se tocan.
--   * NO se tocan DATOS (cero DML), funciones, vista dependiente, secuencia
--     audit_events_seq_id_seq, columnas ni índices.
--   * relforcerowsecurity se mantiene como está (false): postgres y
--     service_role tienen bypassrls, y el canal legítimo de sondeos/respaldo
--     (pg_dump COPY audit_events como postgres) debe seguir operando.
--
-- IDEMPOTENCIA: re-ejecutable sin daño (ENABLE RLS y REVOKE son no-op si ya
-- están aplicados; DROP POLICY IF EXISTS es no-op). Si la tabla NO existe
-- (replay de un baseline que no la contenga) → NOTICE y SALIDA limpia sin
-- error: el replay de migraciones E2E no debe romperse.
--
-- Rollback: supabase/rollbacks/20261210130000_rollback_arch_sec_f3_audit_events_harden.sql
--   (ADVERTENCIA: restaurar los grants reintroduce la exposición documentada).
-- Aplicación en producción (§11g, una sola vez): scripts/archsec-f3-apply-prod.mjs
-- ============================================================================
BEGIN;

DO $archsec_f3$
DECLARE
  v_existe boolean;
  v_rls boolean;
  v_filas_pre bigint;
  v_filas_post bigint;
  v_grants_anon text;
  v_grants_auth text;
  v_grants_public text;
  v_politicias int;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'audit_events' AND n.nspname = 'public'
      AND c.relkind = 'r'
  ) INTO v_existe;

  IF NOT v_existe THEN
    RAISE NOTICE 'archsec-f3: public.audit_events no existe (baseline de replay sin la tabla) — nada que endurecer, SALIDA limpia.';
    RETURN;
  END IF;

  SELECT count(*) INTO v_filas_pre FROM public.audit_events;

  -- 1) Formaliza RLS (idempotente; ya estaba ON desde 20260324 — se mantiene).
  ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

  -- 2) Revoca los privilegios CRUD heredados (denegación a nivel de privilegio:
  --    ni siquiera requiere RLS para bloquear a anon/authenticated).
  REVOKE ALL ON TABLE public.audit_events FROM anon;
  REVOKE ALL ON TABLE public.audit_events FROM authenticated;
  REVOKE ALL ON TABLE public.audit_events FROM PUBLIC;

  -- 3) Elimina las políticas contradictorias (las tres son PERMISSIVE y carecen
  --    de propósito tras la revocación; el estado final es RLS deny-all).
  DROP POLICY IF EXISTS "Deny modifications to audit_events" ON public.audit_events;
  DROP POLICY IF EXISTS "Deny direct writes to audit_events" ON public.audit_events;
  DROP POLICY IF EXISTS "audit_events_tenant_select" ON public.audit_events;

  -- 4) Verificación fail-closed DENTRO de la propia transacción:
  --    RLS ON · cero grants anon/authenticated/PUBLIC · cero políticas · filas intactas.
  SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'audit_events' AND n.nspname = 'public';
  IF v_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'archsec-f3: RLS no quedó habilitada — abortando';
  END IF;

  SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) INTO v_grants_anon
    FROM information_schema.role_table_grants g
    WHERE g.table_schema = 'public' AND g.table_name = 'audit_events' AND g.grantee = 'anon';
  SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) INTO v_grants_auth
    FROM information_schema.role_table_grants g
    WHERE g.table_schema = 'public' AND g.table_name = 'audit_events' AND g.grantee = 'authenticated';
  SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) INTO v_grants_public
    FROM information_schema.role_table_grants g
    WHERE g.table_schema = 'public' AND g.table_name = 'audit_events' AND g.grantee = 'PUBLIC';
  IF v_grants_anon IS NOT NULL OR v_grants_auth IS NOT NULL OR v_grants_public IS NOT NULL THEN
    RAISE EXCEPTION 'archsec-f3: quedan grants residuales (anon=%, authenticated=%, PUBLIC=%) — abortando',
      coalesce(v_grants_anon, 'ninguno'), coalesce(v_grants_auth, 'ninguno'), coalesce(v_grants_public, 'ninguno');
  END IF;

  SELECT count(*) INTO v_politicias FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'audit_events';
  IF v_politicias <> 0 THEN
    RAISE EXCEPTION 'archsec-f3: quedan % política(s) en audit_events — abortando', v_politicias;
  END IF;

  SELECT count(*) INTO v_filas_post FROM public.audit_events;
  IF v_filas_post <> v_filas_pre THEN
    RAISE EXCEPTION 'archsec-f3: el conteo de filas cambió (pre=%, post=%) — abortando', v_filas_pre, v_filas_post;
  END IF;

  -- 5) Comment documental (dentro del guard: seguro también si la tabla no existe).
  EXECUTE $fmt$COMMENT ON TABLE public.audit_events IS
    'Tabla de auditoría de cadena de eventos (creada 20260324_total_remediation). Superficie EXCLUSIVAMENTE PRIVADA desde 20261210130000 (ADNEGOCIO-ARCH-SEC-F3-001, cierre H-03 P2): grants CRUD a anon/authenticated revocados, RLS habilitada sin policies (deny-all para roles sin bypassrls), tres políticas PERMISSIVE contradictorias eliminadas (Deny modifications USING true, Deny direct writes, tenant_select). Tabla inactiva: 0 filas, 0 triggers, 0 escritores/consumidores de aplicación (forense FASE A 2026-12-10). Canales privilegiados intactos: postgres (propietario) y service_role (bypassrls; funciones log_audit_event/verify_audit_chain con EXECUTE solo para ambos). NO eliminar ni re-grant sin autorización expresa del propietario.'$fmt$;

  RAISE NOTICE 'archsec-f3: endurecimiento aplicado — RLS ON, anon/authenticated/PUBLIC sin privilegios, 0 políticas, % filas intactas.', v_filas_post;
END
$archsec_f3$;

COMMIT;
