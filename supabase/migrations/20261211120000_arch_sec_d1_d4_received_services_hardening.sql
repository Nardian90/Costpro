-- ============================================================================
-- Migration: 20261211120000_arch_sec_d1_d4_received_services_hardening.sql
-- Misión:    ADNEGOCIO-ARCH-SEC-D1-D4-001 (cierre D1-D4, derivados de
--            ADNEGOCIO-ARCH-SEC-F1+F2-001 §2.4/§2.5 «rutas alternativas»)
-- Fecha:     2026-12-11
-- ============================================================================
-- ENDURECIMIENTO de defensa en profundidad del dominio Servicios Recibidos
-- a nivel de BASE DE DATOS (rutas alternativas PostgREST + RPC).
--
-- HALLAZGOS (confirmados en vivo en CostproBD wthkddeleylijmonclxg el
-- 2026-12-11, read-only, misma matriz que evidence/f1-estado-vivo-dominio-prod.json):
--   D1. service_reception_links.srl_insert_authenticated valida SOLO la tienda
--       del SERVICIO (WITH CHECK unilateral): un autenticado con membresía en
--       la tienda A puede INSERTAR vínculos que referencian recepciones de la
--       tienda B vía PostgREST directo (INSERT cross-store).
--   D2. service_cost_distributions.scd_insert_authenticated: mismo patrón
--       unilateral — permite distribuir un servicio de la tienda A sobre
--       receipt_items de la tienda B (contaminación de costos cross-store).
--   D3. RPC get_product_cost_analysis (SECURITY DEFINER, owner postgres,
--       EXEC solo service_role) filtra receipts.store_id pero el LEFT JOIN a
--       service_cost_distributions NO acota la tienda del servicio del propio
--       scd: una distribución contaminada (D2) inyecta importes de servicios
--       de otra tienda en el análisis de costos de la tienda víctima (el
--       importe proviene de scd, no del join a received_services).
--   D4. service_production_order_links.spol_read = SELECT TO authenticated
--       USING(true) — legible cross-store por cualquier autenticado (dato
--       relacional de tenant; misma familia que H-02).
--
-- SEMÁNTICA FINAL:
--   * D1: WITH CHECK exige simultáneamente servicio de tienda accesible Y
--         recepción de tienda accesible (contra los registros reales).
--   * D2: WITH CHECK exige servicio accesible Y recepción propietaria del
--         receipt_item accesible (la distribución no puede cruzar tiendas).
--   * D3: la condición de tienda se aplica al PROPIO join de
--         service_cost_distributions (EXISTS sobre received_services del
--         scd.service_id con rsx.store_id = p_store_id): una distribución cuyo
--         servicio activo no es de la tienda del análisis NO se une →
--         service_amount 0. Cuerpo idéntico al vivo + la condición EXISTS.
--   * D4: USING acota la lectura al servicio cuya tienda es accesible para el
--         autenticado (mismo patrón de srl_select_authenticated /
--         scd_select_authenticated del dominio).
--   * FIRMA, parámetros, tipos de retorno, SECURITY DEFINER, search_path,
--     propietario y grants EXECUTE del RPC: SIN CAMBIOS (CREATE OR REPLACE
--     preserva ACL/propietario; se verifica fail-closed dentro de la tx).
--   * Políticas NO relacionadas conservadas intactas (srl_select_authenticated,
--     srl_update_deny, srl_delete_deny, scd_select_authenticated,
--     scd_update_deny, scd_delete_deny, spol_write) — verificadas.
--   * RLS NO se toca (ninguna ENABLE/DISABLE). Cero DML. Cero cambios de
--     reglas de negocio (CP-BRA-001: los cálculos del RPC son idénticos).
--
-- VALIDACIÓN PREVIA: los cuatro cierres y la operativa legítima fueron
-- demostrados de forma reversible (BEGIN…ROLLBACK, net-zero) sobre CostproE2E
-- en docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/evidence/
-- f1-db-hardening-rollback-validation.json (42501 ×2, spol 2→1, análisis
-- víctima 70→0, RPC legítimo 50→50).
--
-- IDEMPOTENCIA: re-ejecutable sin daño (DROP POLICY IF EXISTS + CREATE POLICY;
-- CREATE OR REPLACE). Si las tablas o el RPC NO existen (replay de un baseline
-- sin ellos) → NOTICE y SALIDA limpia: el replay de migraciones E2E no debe
-- romperse. Verificación fail-closed DENTRO de la propia transacción.
--
-- Rollback: supabase/rollbacks/20261211120000_rollback_arch_sec_d1_d4_received_services_hardening.sql
--   (ADVERTENCIA: restaurar las políticas/RPC previos REABRE los hallazgos D1-D4).
-- Aplicación en producción (§11g, una sola vez): scripts/archsec-d1d4-apply-prod.mjs
-- ============================================================================
BEGIN;

DO $archsec_d14$
DECLARE
  v_srl_existe boolean;
  v_scd_existe boolean;
  v_spol_existe boolean;
  v_rpc_oid oid := NULL;
  v_rpc_args_pre text;
  v_rpc_ret_pre text;
  v_rpc_sd_pre boolean;
  v_rpc_sp_pre text;
  v_rpc_acl_pre text;
  v_rpc_def_post text;
  v_srl_filas_pre bigint; v_scd_filas_pre bigint; v_spol_filas_pre bigint;
  v_srl_filas_post bigint; v_scd_filas_post bigint; v_spol_filas_post bigint;
  v_wc text; v_us text; v_n int;
  v_preservadas text[];
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'service_reception_links' AND n.nspname = 'public' AND c.relkind = 'r') INTO v_srl_existe;
  SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'service_cost_distributions' AND n.nspname = 'public' AND c.relkind = 'r') INTO v_scd_existe;
  SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'service_production_order_links' AND n.nspname = 'public' AND c.relkind = 'r') INTO v_spol_existe;
  SELECT p.oid INTO v_rpc_oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_product_cost_analysis';

  IF NOT v_srl_existe AND NOT v_scd_existe AND NOT v_spol_existe AND v_rpc_oid IS NULL THEN
    RAISE NOTICE 'archsec-d14: ninguna superficie del dominio existe (baseline de replay sin ellas) — nada que endurecer, SALIDA limpia.';
    RETURN;
  END IF;

  -- PRE del contrato del RPC (para verificación de no-regresión del contrato).
  IF v_rpc_oid IS NOT NULL THEN
    SELECT pg_get_function_identity_arguments(v_rpc_oid),
           pg_get_function_result(v_rpc_oid),
           p.prosecdef,
           coalesce(array_to_string(p.proconfig, ';'), ''),
           coalesce(array_to_string(p.proacl::text[], ','), '')
      INTO v_rpc_args_pre, v_rpc_ret_pre, v_rpc_sd_pre, v_rpc_sp_pre, v_rpc_acl_pre
      FROM pg_proc p WHERE p.oid = v_rpc_oid;
  END IF;

  -- PRE de datos (integridad: el hardening NO toca filas).
  IF v_srl_existe THEN SELECT count(*) INTO v_srl_filas_pre FROM public.service_reception_links; END IF;
  IF v_scd_existe THEN SELECT count(*) INTO v_scd_filas_pre FROM public.service_cost_distributions; END IF;
  IF v_spol_existe THEN SELECT count(*) INTO v_spol_filas_pre FROM public.service_production_order_links; END IF;

  -- ── D1: vínculos servicio↔recepción — AMBOS lados de tiendas accesibles ──
  IF v_srl_existe THEN
    EXECUTE $d1$DROP POLICY IF EXISTS srl_insert_authenticated ON public.service_reception_links$d1$;
    EXECUTE $d1$CREATE POLICY srl_insert_authenticated ON public.service_reception_links
      FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (SELECT 1 FROM received_services rs
          WHERE rs.id = service_reception_links.service_id
            AND public.has_store_access(rs.store_id))
        AND EXISTS (SELECT 1 FROM receipts r
          WHERE r.id = service_reception_links.receipt_id
            AND public.has_store_access(r.store_id))
      )$d1$;
  ELSE
    RAISE NOTICE 'archsec-d14 D1: service_reception_links no existe — se omite.';
  END IF;

  -- ── D2: distribuciones — servicio Y recepción del ítem, ambos accesibles ──
  IF v_scd_existe THEN
    EXECUTE $d2$DROP POLICY IF EXISTS scd_insert_authenticated ON public.service_cost_distributions$d2$;
    EXECUTE $d2$CREATE POLICY scd_insert_authenticated ON public.service_cost_distributions
      FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (SELECT 1 FROM received_services rs
          WHERE rs.id = service_cost_distributions.service_id
            AND public.has_store_access(rs.store_id))
        AND EXISTS (SELECT 1 FROM receipt_items ri
          JOIN receipts r ON r.id = ri.receipt_id
          WHERE ri.id = service_cost_distributions.receipt_item_id
            AND public.has_store_access(r.store_id))
      )$d2$;
  ELSE
    RAISE NOTICE 'archsec-d14 D2: service_cost_distributions no existe — se omite.';
  END IF;

  -- ── D4: vínculos servicio↔orden de producción — lectura acotada por tienda ──
  IF v_spol_existe THEN
    EXECUTE $d4$DROP POLICY IF EXISTS spol_read ON public.service_production_order_links$d4$;
    EXECUTE $d4$CREATE POLICY spol_read ON public.service_production_order_links
      FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM received_services rs
        WHERE rs.id = service_production_order_links.service_id
          AND public.has_store_access(rs.store_id)))$d4$;
  ELSE
    RAISE NOTICE 'archsec-d14 D4: service_production_order_links no existe — se omite.';
  END IF;

  -- ── D3: RPC de análisis de costos — condición de tienda aplicada al PROPIO
  --        join de scd (el importe procede de scd). Cuerpo idéntico al vivo +
  --        EXISTS. FIRMA/RET/SD/search_path/owner/grants preservados vía
  --        CREATE OR REPLACE (verificado abajo fail-closed).
  IF v_rpc_oid IS NOT NULL THEN
    EXECUTE $d3$CREATE OR REPLACE FUNCTION public.get_product_cost_analysis(
      p_product_id uuid,
      p_store_id uuid
    ) RETURNS TABLE(
      receipt_id uuid,
      receipt_date timestamp with time zone,
      quantity integer,
      unit_cost double precision,
      service_type text,
      service_amount numeric,
      total_cost numeric,
      unit_cost_final numeric
    ) LANGUAGE sql
    SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $function$
      SELECT
        ri.receipt_id,
        r.reception_date,
        ri.quantity,
        ri.unit_cost,
        st.name AS service_type,
        COALESCE(scd.distribution_amount, 0) AS service_amount,
        ri.unit_cost * ri.quantity + COALESCE(scd.distribution_amount, 0) AS total_cost,
        CASE WHEN ri.quantity > 0
          THEN (ri.unit_cost * ri.quantity + COALESCE(scd.distribution_amount, 0)) / ri.quantity
          ELSE 0 END AS unit_cost_final
      FROM receipt_items ri
      JOIN receipts r ON r.id = ri.receipt_id
      LEFT JOIN service_cost_distributions scd
        ON scd.receipt_item_id = ri.id
        AND EXISTS (
          SELECT 1 FROM received_services rsx
          WHERE rsx.id = scd.service_id
            AND rsx.status = 'active'
            AND rsx.store_id = p_store_id
        )
      LEFT JOIN received_services rs ON rs.id = scd.service_id AND rs.status = 'active'
      LEFT JOIN service_types st ON st.id = rs.service_type_id
      WHERE ri.product_id = p_product_id
        AND r.store_id = p_store_id
        AND r.status = 'active'
      ORDER BY r.reception_date DESC;
    $function$$d3$;
  ELSE
    RAISE NOTICE 'archsec-d14 D3: get_product_cost_analysis no existe — se omite.';
  END IF;

  -- ── Verificación fail-closed DENTRO de la propia transacción ─────────────
  -- D1: la política exige ambos lados (aparece la recepción en el WITH CHECK).
  IF v_srl_existe THEN
    SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) INTO v_wc
      FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'service_reception_links' AND pol.polname = 'srl_insert_authenticated';
    IF v_wc IS NULL OR v_wc NOT LIKE '%receipts%r%' THEN
      RAISE EXCEPTION 'archsec-d14 D1: srl_insert_authenticated sin verificación bilateral (wc=%) — abortando', coalesce(v_wc, 'AUSENTE');
    END IF;
  END IF;

  -- D2: la política exige la recepción propietaria del receipt_item.
  IF v_scd_existe THEN
    SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) INTO v_wc
      FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'service_cost_distributions' AND pol.polname = 'scd_insert_authenticated';
    IF v_wc IS NULL OR v_wc NOT LIKE '%receipt_items%ri%' THEN
      RAISE EXCEPTION 'archsec-d14 D2: scd_insert_authenticated sin verificación bilateral (wc=%) — abortando', coalesce(v_wc, 'AUSENTE');
    END IF;
  END IF;

  -- D4: la política ya NO es USING(true); acota por tienda del servicio.
  IF v_spol_existe THEN
    SELECT pg_get_expr(pol.polqual, pol.polrelid) INTO v_us
      FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'service_production_order_links' AND pol.polname = 'spol_read';
    IF v_us IS NULL OR v_us = 'true' OR v_us NOT LIKE '%has_store_access%' THEN
      RAISE EXCEPTION 'archsec-d14 D4: spol_read sigue legible cross-store (us=%) — abortando', coalesce(v_us, 'AUSENTE');
    END IF;
  END IF;

  -- D3: firma, retorno, SD, search_path, ACL y condición de tienda del RPC.
  IF v_rpc_oid IS NOT NULL THEN
    SELECT pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid),
           p.prosecdef, coalesce(array_to_string(p.proconfig, ';'), ''),
           coalesce(array_to_string(p.proacl::text[], ','), ''), p.prosrc
      INTO v_rpc_args_pre, v_rpc_ret_pre, v_rpc_sd_pre, v_rpc_sp_pre, v_rpc_acl_pre, v_rpc_def_post
      FROM pg_proc p WHERE p.oid = v_rpc_oid;
    IF v_rpc_args_pre <> 'p_product_id uuid, p_store_id uuid' THEN
      RAISE EXCEPTION 'archsec-d14 D3: firma del RPC alterada (%) — abortando', v_rpc_args_pre;
    END IF;
    IF v_rpc_ret_pre IS NULL OR v_rpc_ret_pre NOT LIKE '%service_amount numeric%' OR v_rpc_ret_pre NOT LIKE '%unit_cost_final numeric%' THEN
      RAISE EXCEPTION 'archsec-d14 D3: tipo de retorno del RPC alterado (%) — abortando', coalesce(v_rpc_ret_pre, 'AUSENTE');
    END IF;
    IF v_rpc_sd_pre IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'archsec-d14 D3: SECURITY DEFINER perdido — abortando';
    END IF;
    IF v_rpc_sp_pre NOT LIKE '%pg_catalog%' OR v_rpc_sp_pre NOT LIKE '%pg_temp%' THEN
      RAISE EXCEPTION 'archsec-d14 D3: search_path alterado (%) — abortando', v_rpc_sp_pre;
    END IF;
    IF v_rpc_acl_pre IS NULL OR v_rpc_acl_pre NOT LIKE '%service_role=X%' OR v_rpc_acl_pre NOT LIKE '%postgres=X%' THEN
      RAISE EXCEPTION 'archsec-d14 D3: ACL del RPC alterada (%, esperaba EXEC para postgres y service_role) — abortando', coalesce(v_rpc_acl_pre, 'SIN ACL');
    END IF;
    IF v_rpc_def_post IS NULL OR v_rpc_def_post NOT LIKE '%rsx.store_id = p_store_id%' THEN
      RAISE EXCEPTION 'archsec-d14 D3: la condición de tienda sobre el propio join de scd no está presente — abortando';
    END IF;
  END IF;

  -- Políticas NO relacionadas conservadas (las 7 del dominio + spol_write).
  SELECT array_agg(polname ORDER BY polname) INTO v_preservadas
    FROM (SELECT pol.polname FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('service_reception_links','service_cost_distributions','service_production_order_links')
        AND pol.polname NOT IN ('srl_insert_authenticated','scd_insert_authenticated','spol_read')) x;
  IF v_preservadas IS NULL OR NOT ('srl_select_authenticated' = ANY (v_preservadas))
      OR NOT ('srl_update_deny' = ANY (v_preservadas)) OR NOT ('srl_delete_deny' = ANY (v_preservadas))
      OR NOT ('scd_select_authenticated' = ANY (v_preservadas)) OR NOT ('scd_update_deny' = ANY (v_preservadas))
      OR NOT ('scd_delete_deny' = ANY (v_preservadas)) OR NOT ('spol_write' = ANY (v_preservadas)) THEN
    RAISE EXCEPTION 'archsec-d14: políticas no relacionadas del dominio no están íntegras (%) — abortando', coalesce(array_to_string(v_preservadas, ','), 'NINGUNA');
  END IF;

  -- Integridad de datos: cero DML.
  IF v_srl_existe THEN SELECT count(*) INTO v_srl_filas_post FROM public.service_reception_links; END IF;
  IF v_scd_existe THEN SELECT count(*) INTO v_scd_filas_post FROM public.service_cost_distributions; END IF;
  IF v_spol_existe THEN SELECT count(*) INTO v_spol_filas_post FROM public.service_production_order_links; END IF;
  IF v_srl_existe AND v_srl_filas_post <> v_srl_filas_pre THEN
    RAISE EXCEPTION 'archsec-d14: service_reception_links cambió de % a % filas — abortando', v_srl_filas_pre, v_srl_filas_post;
  END IF;
  IF v_scd_existe AND v_scd_filas_post <> v_scd_filas_pre THEN
    RAISE EXCEPTION 'archsec-d14: service_cost_distributions cambió de % a % filas — abortando', v_scd_filas_pre, v_scd_filas_post;
  END IF;
  IF v_spol_existe AND v_spol_filas_post <> v_spol_filas_pre THEN
    RAISE EXCEPTION 'archsec-d14: service_production_order_links cambió de % a % filas — abortando', v_spol_filas_pre, v_spol_filas_post;
  END IF;

  RAISE NOTICE 'archsec-d14: D1+D2+D4 (WITH CHECK/USING bilaterales) y D3 (acote de tienda en el join de scd) aplicados; contrato del RPC, políticas no relacionadas y datos intactos.';
END
$archsec_d14$;

COMMIT;
