-- ============================================================================
-- Rollback: 20261211120000_rollback_arch_sec_d1_d4_received_services_hardening.sql
-- Misión:   ADNEGOCIO-ARCH-SEC-D1-D4-001
-- ============================================================================
-- Rollback del endurecimiento D1-D4 del dominio Servicios Recibidos.
--
-- ADVERTENCIA — solo bajo decisión expresa del propietario:
--   Restaurar las políticas unilaterales y el RPC SIN la condición de tienda
--   REABRE los cuatro hallazgos D1-D4: inserción cross-store de vínculos (D1),
--   distribuciones cross-store (D2), contaminación de importes en el análisis
--   de costos de la tienda víctima (D3) y lectura cross-store de vínculos de
--   producción (D4). El estado restaurado replica exactamente el PRE medido
--   en CostproBD el 2026-12-11 (pg_policies + pg_get_functiondef, capturado en
--   la evidencia PRE de la misión).
--
-- El propietario debe registrar la fila de reversión en
-- production_migration_ledger (status='rolled_back') conforme al
-- docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md.
--
-- No restaura datos: la migración NUNCA tocó filas.
-- Probado sobre CostproE2E (restaura el PRE y vuelve a aplicar sin error).
-- ============================================================================
BEGIN;

DO $rb_archsec_d14$
DECLARE
  v_srl_existe boolean; v_scd_existe boolean; v_spol_existe boolean; v_rpc_oid oid := NULL;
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
    RAISE NOTICE 'rollback archsec-d14: ninguna superficie del dominio existe — nada que revertir.';
    RETURN;
  END IF;

  -- ── PRE D1: política UNILATERAL (solo la tienda del servicio) ──
  IF v_srl_existe THEN
    EXECUTE $r1$DROP POLICY IF EXISTS srl_insert_authenticated ON public.service_reception_links$r1$;
    EXECUTE $r1$CREATE POLICY srl_insert_authenticated ON public.service_reception_links
      FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM received_services rs
        WHERE rs.id = service_reception_links.service_id
          AND public.has_store_access(rs.store_id)))$r1$;
    RAISE NOTICE 'rollback archsec-d14 D1: política unilateral restaurada. ADVERTENCIA: hallazgo D1 REABIERTO.';
  END IF;

  -- ── PRE D2: política UNILATERAL (solo la tienda del servicio) ──
  IF v_scd_existe THEN
    EXECUTE $r2$DROP POLICY IF EXISTS scd_insert_authenticated ON public.service_cost_distributions$r2$;
    EXECUTE $r2$CREATE POLICY scd_insert_authenticated ON public.service_cost_distributions
      FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM received_services rs
        WHERE rs.id = service_cost_distributions.service_id
          AND public.has_store_access(rs.store_id)))$r2$;
    RAISE NOTICE 'rollback archsec-d14 D2: política unilateral restaurada. ADVERTENCIA: hallazgo D2 REABIERTO.';
  END IF;

  -- ── PRE D4: lectura universal (USING true) ──
  IF v_spol_existe THEN
    EXECUTE $r4$DROP POLICY IF EXISTS spol_read ON public.service_production_order_links$r4$;
    EXECUTE $r4$CREATE POLICY spol_read ON public.service_production_order_links
      FOR SELECT TO authenticated USING (true)$r4$;
    RAISE NOTICE 'rollback archsec-d14 D4: lectura universal restaurada. ADVERTENCIA: hallazgo D4 REABIERTO.';
  END IF;

  -- ── PRE D3: RPC SIN la condición de tienda en el join de scd (cuerpo vivo
  --    documentado del PRE, pg_get_functiondef CostproBD 2026-12-11) ──
  IF v_rpc_oid IS NOT NULL THEN
    EXECUTE $r3$CREATE OR REPLACE FUNCTION public.get_product_cost_analysis(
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
      LEFT JOIN service_cost_distributions scd ON scd.receipt_item_id = ri.id
      LEFT JOIN received_services rs ON rs.id = scd.service_id AND rs.status = 'active'
      LEFT JOIN service_types st ON st.id = rs.service_type_id
      WHERE ri.product_id = p_product_id
        AND r.store_id = p_store_id
        AND r.status = 'active'
      ORDER BY r.reception_date DESC;
    $function$$r3$;
    RAISE NOTICE 'rollback archsec-d14 D3: RPC sin acote de tienda restaurado. ADVERTENCIA: hallazgo D3 REABIERTO.';
  END IF;
END
$rb_archsec_d14$;

COMMIT;
