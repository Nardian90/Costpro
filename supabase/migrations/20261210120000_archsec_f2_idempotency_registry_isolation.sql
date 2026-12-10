-- ============================================================================
-- ARCH-SEC-F2 · H-02 (ADNEGOCIO-ARCH-GLOBAL-001) — Aislamiento de
-- idempotency_registry: cierre de la lectura directa cross-store.
-- Misión: ADNEGOCIO-ARCH-SEC-F1+F2-001 · Fecha: 2026-12-10
-- ============================================================================
--
-- PROBLEMA (H-02, confirmado empíricamente en la auditoría):
--   La migración 20260810000012 creó la política `idem_reg_service_role_all`
--   como `FOR ALL TO authenticated USING (true) WITH CHECK (true)` — su propio
--   comentario declara "authenticated can only read their own" pero la política
--   NO filtra. Combinada con el GRANT SELECT a authenticated (20260817000001
--   §6), cualquier usuario autenticado puede leer TODAS las filas de TODAS las
--   tiendas (verificado: 1637/1637 filas visibles para authenticated), que
--   exponen idempotency_key, operation, record_id, param_hash y result de
--   operaciones financieras cross-tenant.
--
-- ESTADO VIVO VERIFICADO (producción, read-only, 2026-12-10 —
--   docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/evidence/f2-estado-vivo-prod.json):
--   · Tabla: RLS ENABLE + FORCE; owner postgres.
--   · Grants: authenticated SOLO SELECT; anon NINGUNO; postgres/service_role
--     completos.
--   · Política ÚNICA: idem_reg_service_role_all (la incorrecta).
--   · La tabla NO tiene columna store_id (no se inventa un filtro por tienda:
--     el objetivo es cerrar el acceso directo, no re-diseñar el contrato).
--   · check_idempotency / register_idempotency / cleanup_expired_idempotency_keys:
--     SECURITY DEFINER, EXEC exclusiva de service_role (ACL certificada en
--     20260916000002/20260916000003, vigente).
--   · postgres y service_role tienen el atributo BYPASSRLS: el camino de las
--     funciones SD (definer postgres) y del cliente service_role NO depende de
--     la política TO authenticated. Retirar la política NO rompe la
--     idempotencia del negocio (verificado además con la batería E2E de esta
--     misión ANTES de aplicar a producción).
--
-- ESTADO OBJETIVO (encargo §5.3):
--   · authenticated/anon NO pueden leer ni escribir directamente la tabla.
--   · RLS permanece HABILITADA (y FORCE); sin políticas aplicables a roles no
--     privilegiados → default-deny (fail-closed ante cualquier grant futuro).
--   · service_role conserva sus grants y su bypass; las funciones SD quedan
--     intactas; el contrato de idempotencia NO cambia.
--   · Cero cambios de datos: no se borra ni altera ninguna fila; las claves
--     existentes permanecen.
--
-- MECANISMO: retirar la política incorrecta + revocar los privilegios directos
--   de anon/authenticated. NO se concede NINGÚN privilegio nuevo.
--
-- IDEMPOTENTE: DROP POLICY IF EXISTS + REVOKE (no-op si ya aplicada) + guard
--   de verificación que pasa en re-ejecución.
-- FAIL-CLOSED: el DO final ABORTA si el estado objetivo no se alcanzó.
-- ============================================================================

BEGIN;

-- 1) Retirar la política permisiva incorrecta (la única de la tabla).
DROP POLICY IF EXISTS idem_reg_service_role_all ON public.idempotency_registry;

-- 2) Revocar TODO acceso directo de tabla a los roles no privilegiados.
--    (anon no tenía grants: la revocación es belt-and-suspenders para cerrar
--    también cualquier grant residual heredado por PUBLIC.)
REVOKE ALL ON public.idempotency_registry FROM anon;
REVOKE ALL ON public.idempotency_registry FROM authenticated;

-- 3) RLS permanece ENABLE + FORCE: sin ninguna política aplicable a roles sin
--    bypass, el acceso directo queda default-deny. No se toca service_role
--    (bypassrls + grants conservados) ni postgres (definer de las funciones
--    SD de idempotencia, bypassrls).

-- 4) GUARD fail-closed: el estado objetivo debe estar efectivamente alcanzado.
DO $archsec_f2$
DECLARE
  v_policies int;
  v_effective_privs int;
BEGIN
  -- 4a) Ninguna política aplicable a anon/authenticated/PUBLIC.
  SELECT count(*) INTO v_policies
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'idempotency_registry'
    AND EXISTS (
      SELECT 1 FROM pg_roles r
      WHERE r.oid = ANY(p.polroles)
        AND r.rolname IN ('anon', 'authenticated', 'public')
    );
  IF v_policies > 0 THEN
    RAISE EXCEPTION 'ARCHSEC-F2-GUARD: idempotency_registry conserva % política(s) aplicables a anon/authenticated/PUBLIC — estado objetivo NO alcanzado', v_policies;
  END IF;

  -- 4b) Sin privilegios efectivos de tabla para anon/authenticated (incluye
  --     herencia por PUBLIC/membresía).
  SELECT count(*) INTO v_effective_privs
  FROM (VALUES ('anon'), ('authenticated')) AS r(role)
  WHERE has_table_privilege(r.role, 'public.idempotency_registry', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  IF v_effective_privs > 0 THEN
    RAISE EXCEPTION 'ARCHSEC-F2-GUARD: anon/authenticated conservan privilegios efectivos sobre idempotency_registry — estado objetivo NO alcanzado';
  END IF;

  -- 4c) RLS debe seguir habilitada.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'idempotency_registry' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'ARCHSEC-F2-GUARD: RLS de idempotency_registry no está habilitada — ABORTAR';
  END IF;

  -- 4d) Las funciones de idempotencia deben seguir presentes y siendo
  --     SECURITY DEFINER (el canal de negocio no se toca).
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('check_idempotency', 'register_idempotency')
      AND p.prosecdef
  ) THEN
    RAISE EXCEPTION 'ARCHSEC-F2-GUARD: funciones de idempotencia ausentes o no SECURITY DEFINER — ABORTAR';
  END IF;
END
$archsec_f2$;

COMMIT;
