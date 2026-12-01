-- ============================================================================
-- VALES DE SALIDA — EDICIÓN DE VALES «EN REVISIÓN» (MISIÓN ADN-OPS-SALES-
-- IMPROVEMENTS-001, MEJORA 1.1)
-- ============================================================================
-- PROBLEMA: un vale guardado «En Revisión» (estado 'pending', creado por
-- create_vale_salida_pending) NO podía recuperarse para continuar el trabajo:
-- el listado solo ofrecía Ver / Confirmar / Anular. Precisamente se guarda
-- en revisión porque todavía no está terminado y puede necesitar correcciones
-- (observaciones, añadir/quitar productos, ajustar cantidades).
--
-- SOLUCIÓN: RPC update_vale_salida_pending — ACTUALIZA el documento ORIGINAL
-- (conserva slip_id, slip_number, created_at, created_by y estado 'pending')
-- reemplazando sus líneas y observaciones. Sin crear un vale nuevo, sin
-- movimientos de inventario (el vale 'pending' nunca movió stock), sin
-- numeración nueva y con trazabilidad de auditoría completa.
--
-- REGLAS DE NEGOCIO (espejo de create_vale_salida_pending — mismas
-- validaciones de items/OT):
--   · Solo vales 'pending' son editables (ERR_NOT_PENDING en el resto:
--     confirmar/anular son terminales para completed/voided/reversed).
--   · Lock FOR UPDATE del documento: una edición concurrente con una
--     confirmación/anulación → exactamente una gana; la otra ve el estado
--     avanzado y se rechaza.
--   · Autorización: has_store_access_as (same pattern; DB = última barrera).
--   · Items: cantidad > 0, sin duplicados, validación de OT (línea por
--     producto, presupuesto de la línea), snapshot de costo promedio
--     VIGENTE (informativo — confirm_vale_salida relee al confirmar).
--   · total_cost recalculado con el snapshot vigente.
--   · audit_logs: UPDATE_VALE_SALIDA_PENDING con diff resumido (items
--     antes/después, notas cambiadas).
--
-- SEGURIDAD: idéntica a las RPC vigentes del módulo (guard anti-spoofing
-- p_user_id desde service_role, SECURITY DEFINER con search_path público,
-- REVOKE a PUBLIC/anon). Migración ADITIVA: no toca tablas, datos
-- existentes ni las RPC vigentes.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_vale_salida_pending(
  p_slip_id uuid,
  p_items jsonb,
  p_production_order_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'public'
AS $function$
DECLARE
  v_caller_uid uuid := CASE
    WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid())
    ELSE auth.uid()
  END;
  v_slip public.issue_slips%ROWTYPE;
  v_product_id uuid;
  v_variant_id uuid;
  v_quantity numeric;
  v_unit_cost numeric;
  v_total_cost numeric := 0;
  v_item jsonb;
  v_po_item_id uuid;
  v_po_product uuid;
  v_po_variant uuid;
  v_seen_po_items uuid[] := ARRAY[]::uuid[];
  v_seen_products uuid[] := ARRAY[]::uuid[];
  v_items_count integer := 0;
  v_items_before integer;
  v_po_before uuid;
BEGIN
  -- Lock de fila: edición vs confirmación/anulación concurrentes → una gana.
  SELECT * INTO v_slip FROM public.issue_slips WHERE id = p_slip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_SLIP_NOT_FOUND';
  END IF;
  IF v_slip.status <> 'pending' THEN
    RAISE EXCEPTION 'ERR_NOT_PENDING: solo se pueden editar vales en revisión (estado actual: %). Un vale completado se corrige con Devolver (reversión); anulado/devuelto son terminales.', v_slip.status;
  END IF;
  IF v_caller_uid IS NULL OR NOT public.has_store_access_as(v_caller_uid, v_slip.store_id) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ERR_EMPTY_ITEMS';
  END IF;

  v_po_before := v_slip.production_order_id;
  SELECT count(*) INTO v_items_before FROM public.issue_slip_items WHERE slip_id = p_slip_id;

  -- Reemplazo atómico de las líneas: el vale 'pending' JAMÁS movió stock
  -- (void_vale_salida lo garantiza defense-in-depth), por lo que borrar y
  -- reinsertar items no tiene efecto en inventario ni OT.
  DELETE FROM public.issue_slip_items WHERE slip_id = p_slip_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_variant_id := NULLIF(v_item->>'variant_id','')::uuid;
    v_quantity   := (v_item->>'quantity')::numeric;
    v_po_item_id := NULLIF(v_item->>'production_order_item_id','')::uuid;

    IF v_quantity IS NULL OR v_quantity <= 0 THEN RAISE EXCEPTION 'ERR_INVALID_QUANTITY'; END IF;
    IF v_product_id = ANY(v_seen_products) THEN RAISE EXCEPTION 'ERR_DUPLICATE_PRODUCT: %', v_product_id; END IF;
    v_seen_products := v_seen_products || v_product_id;

    IF p_production_order_id IS NOT NULL THEN
      IF v_po_item_id IS NULL THEN RAISE EXCEPTION 'ERR_PO_ITEM_REQUIRED'; END IF;
      IF v_po_item_id = ANY(v_seen_po_items) THEN RAISE EXCEPTION 'ERR_DUPLICATE_PO_ITEM: %', v_po_item_id; END IF;
      v_seen_po_items := v_seen_po_items || v_po_item_id;

      SELECT product_id, variant_id INTO v_po_product, v_po_variant
      FROM public.production_order_items WHERE id = v_po_item_id AND order_id = p_production_order_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'ERR_PO_ITEM_NOT_FOUND'; END IF;
      IF v_po_product IS DISTINCT FROM v_product_id THEN RAISE EXCEPTION 'ERR_PRODUCT_MISMATCH'; END IF;
      IF v_po_variant IS DISTINCT FROM v_variant_id THEN RAISE EXCEPTION 'ERR_VARIANT_MISMATCH'; END IF;
    ELSE
      IF v_variant_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.product_variants WHERE id = v_variant_id AND product_id = v_product_id) THEN
          RAISE EXCEPTION 'ERR_VARIANT_NOT_BELONG_TO_PRODUCT';
        END IF;
      END IF;
    END IF;

    -- Snapshot del costo promedio VIGENTE (informativo para la revisión):
    -- la confirmación relee el costo servidor en ese momento.
    SELECT cost_average INTO v_unit_cost FROM public.products WHERE id = v_product_id AND store_id = v_slip.store_id;
    IF v_unit_cost IS NULL THEN RAISE EXCEPTION 'ERR_PRODUCT_COST_UNAVAILABLE: %', v_product_id; END IF;

    INSERT INTO public.issue_slip_items (slip_id, product_id, variant_id, production_order_item_id, quantity, unit_cost, total_cost, created_at)
    VALUES (p_slip_id, v_product_id, v_variant_id, v_po_item_id, v_quantity, v_unit_cost, v_quantity * v_unit_cost, NOW());

    v_total_cost := v_total_cost + (v_quantity * v_unit_cost);
    v_items_count := v_items_count + 1;
  END LOOP;

  -- El documento ORIGINAL conserva id/number/fechas/creador y estado.
  UPDATE public.issue_slips
  SET notes = COALESCE(p_notes, v_slip.notes),
      production_order_id = p_production_order_id,
      total_cost = v_total_cost
  WHERE id = p_slip_id;

  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
  VALUES ('UPDATE_VALE_SALIDA_PENDING', 'issue_slips', p_slip_id, v_slip.store_id, v_caller_uid,
    jsonb_build_object('slip_number', v_slip.slip_number, 'status', 'pending',
      'items_before', v_items_before, 'items_after', v_items_count,
      'total_cost_estimado', v_total_cost,
      'notes_changed', (COALESCE(p_notes, v_slip.notes) IS DISTINCT FROM v_slip.notes),
      'production_order_changed', (p_production_order_id IS DISTINCT FROM v_po_before),
      'production_order_id', p_production_order_id));

  RETURN jsonb_build_object('status','success','slip_id',p_slip_id,
    'slip_number', v_slip.slip_number, 'total_cost', v_total_cost,
    'vale_status','pending','items_count', v_items_count);
END;
$function$;

-- ───────────────────────────────────────────────────────────────────────────
-- ACL (patrón sec_definer_hardening: sin EXECUTE para PUBLIC/anon)
-- ───────────────────────────────────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid) FROM PUBLIC, anon;

COMMENT ON FUNCTION public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid) IS
'TRUST BOUNDARY: p_user_id DEBE venir del JWT (session.user.id), NUNCA del body. Edita un vale En Revisión (pending): actualiza el documento ORIGINAL (conserva identificador, numeración, fechas, creador y estado) reemplazando líneas y observaciones. Sin movimientos de inventario (un vale pending jamás movió stock). Solo vales pending; el resto de estados son terminales para este mecanismo.';
