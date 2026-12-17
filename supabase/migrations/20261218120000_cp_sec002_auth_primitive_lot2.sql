-- ============================================================================
-- R-21 SEC-002 — LOTE 2 (BATCH 2): primitiva de auth en la última lectura
-- endurecible del barrido (get_global_max_operation_date) + decisión de
-- semántica del camino global NULL (misión ADNEGOCIO-R21-BATCH2-REMEDIATION-CLOSURE-001)
--
-- Diagnóstico MEDIDO (heredado del barrido LOTE 1, expediente
-- docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/ §2 y §5): de las 36
-- funciones del residual real de R-21, 3 eran lecturas endurecibles; LOTE 1
-- endureció 2 (get_cash_shift_expected, get_worker_commission_summary,
-- migración 20261213140000, ledger fila 113) y diferió esta tercera:
--   get_global_max_operation_date(p_store_id uuid DEFAULT NULL) — SECURITY
--   DEFINER, LANGUAGE sql — por tener un «camino global NULL legítimo» que
--   requería decisión de semántica.
--
-- DECISIÓN DE SEMÁNTICA (2026-12-18) — NO es una decisión de negocio nueva:
-- aplica DOS doctrinas ya ratificadas por el propietario:
--   1) REM-R2-READ-PREP FASE 4 A (2026-09-16): el camino NULL=ALL-STORES no
--      es una capacidad humana legítima para lecturas SECURITY DEFINER — los
--      13 lectores REM-R2 y get_worker_commission_summary (LOTE 1) lo
--      rechazan con 42501.
--   2) HSAA-20261027 / has_store_access: el nivel administrativo de
--      plataforma (admin|superadmin, check central is_admin()) es el actor
--      con alcance global legítimo (has_store_access ya le concede acceso a
--      cualquier tienda).
-- Adaptación a esta función (conserva su camino NULL documentado como
-- fallback «docs sin tienda», usado por el badge global del dashboard
-- multi-tienda de administración):
--   · service_role  → exento (canal de servicio confiable — patrón REM-R2-READ).
--   · p_store_id NOT NULL → exige public.has_store_access(p_store_id)
--     (barrera canónica estricta; SEGURA para las vías internas verificadas:
--     validate_transfer_operation_date la invoca con origin/destination y
--     create_transfer/confirm_transfer ya exigen has_store_access_as sobre
--     AMBAS tiendas; validate_operation_date la invoca con la tienda propia
--     de cada escritor, cuyo guard propio rechaza store NULL antes de llegar
--     aquí — ver expediente LOTE 2 §3).
--   · p_store_id NULL → exige public.is_admin() (actor global); los miembros
--     de tienda pasan SIEMPRE por la vía per-store (su activeStoreId); un
--     no-admin sin tienda activa deja de leer el MAX global (fail-closed,
--     degradación cosmética del badge — la UI muestra «—» sin romper).
--
-- Cambio técnico único para alojar la barrera: LANGUAGE sql → plpgsql
-- (precedente REM-R2-READ 2026-09-16: get_low_stock_count); el SELECT de
-- cálculo se preserva byte-idéntico dentro de RETURN (...). Sin cambios de
-- firma (1 overload (uuid), DEFAULT NULL preservado), sin cambios de
-- volatilidad (VOLATILE viva), sin cambios de owner ni search_path.
--
-- Espejo ACL idempotente (estado vigente re-declarado: EXECUTE a
-- authenticated y service_role; ni PUBLIC ni anon — patrón 20261125132000;
-- ACL viva verificada read-only en la aislada 2026-12-18:
-- postgres/authenticated/service_role).
--
-- DOWN (recuperación segura, cero datos) — re-emitir el cuerpo previo:
--   CREATE OR REPLACE FUNCTION public.get_global_max_operation_date(
--     p_store_id uuid DEFAULT NULL::uuid)
--    RETURNS timestamp with time zone LANGUAGE sql SECURITY DEFINER
--    SET search_path TO 'public' AS $function$
--      SELECT MAX(operation_date) FROM v_global_operation_dates
--      WHERE p_store_id IS NULL OR store_id = p_store_id;
--    $function$;
--   (ACL: la espejo de este archivo ya deja el estado vigente correcto.)
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────
-- 1) get_global_max_operation_date(uuid) — cuerpo vivo byte-exacto + barrera
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_global_max_operation_date(p_store_id uuid DEFAULT NULL::uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- R-21 SEC-002 (LOTE 2, 2026-12-18): authorization barrier (RLS is bypassed
  -- by SECURITY DEFINER). service_role keeps its trusted internal capability;
  -- human callers holding an explicit store must hold active access on it
  -- (membership or platform admin — canonical REM-R2-READ pattern,
  -- 42501 fail-closed). The documented NULL global fallback is restricted to
  -- the legitimate global actor (platform admin via is_admin(); doctrine
  -- REM-R2-READ-PREP FASE 4 A + HSAA-20261027): store members always go
  -- through the per-store path with their active store.
  IF auth.role() <> 'service_role' THEN
    IF p_store_id IS NULL THEN
      IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'ERR_UNAUTHORIZED_STORE: NULL' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NOT public.has_store_access(p_store_id) THEN
        RAISE EXCEPTION 'ERR_UNAUTHORIZED_STORE: %', p_store_id USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Cálculo original preservado byte-idéntico (LANGUAGE sql → plpgsql solo
  -- para alojar la barrera; sin cambios de cálculo).
  RETURN (
  SELECT MAX(operation_date)
  FROM v_global_operation_dates
  WHERE p_store_id IS NULL OR store_id = p_store_id
  );
END
$function$;

REVOKE EXECUTE ON FUNCTION public.get_global_max_operation_date(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_global_max_operation_date(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- GUARD fail-closed post-migración: la definición viva debe portar la
-- barrera con las dos ramas de la semántica decidida (regresión = re-emisión
-- futura sin el marcador o sin una de las ramas).
-- ─────────────────────────────────────────────────────────────────────────
DO $r21_lot2_guard$
DECLARE
  v_def text;
  v_overloads int;
BEGIN
  SELECT count(*) INTO v_overloads
    FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid
   WHERE n.nspname = 'public'
     AND p.proname = 'get_global_max_operation_date';
  IF v_overloads <> 1 THEN
    RAISE EXCEPTION 'ERR_R21_LOT2_SIGNATURE: overloads=% (esperado 1)', v_overloads;
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid
   WHERE n.nspname = 'public'
     AND p.proname = 'get_global_max_operation_date';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'ERR_R21_LOT2_MISSING: función ausente';
  END IF;
  IF v_def NOT LIKE '%ERR_UNAUTHORIZED_STORE%' THEN
    RAISE EXCEPTION 'ERR_R21_LOT2_BARRIER_MISSING';
  END IF;
  IF position('has_store_access' in v_def) = 0 OR position('is_admin' in v_def) = 0 THEN
    RAISE EXCEPTION 'ERR_R21_LOT2_SEMANTICS_MISSING: exige has_store_access (store) e is_admin (NULL)';
  END IF;
  IF position('v_global_operation_dates' in v_def) = 0 THEN
    RAISE EXCEPTION 'ERR_R21_LOT2_CALC_MISSING: cálculo original preservado obligatorio';
  END IF;
END
$r21_lot2_guard$;
