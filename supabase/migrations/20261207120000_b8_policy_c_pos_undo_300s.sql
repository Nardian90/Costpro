-- ============================================================================
-- ADNEGOCIO-SEC-B8-VOID-POLICY-C — Migración 1/2
-- Ventana del cajero (POS Undo): 30 segundos → 300 segundos (5 minutos)
-- ============================================================================
-- Decisión de producto aprobada por el propietario (MODELO C, backlog B-8):
-- la excepción restringida del cajero permite deshacer exclusivamente sus
-- PROPIAS ventas durante un MÁXIMO DE 5 MINUTOS (300 s) desde la creación,
-- validada con reloj confiable del servidor/PostgreSQL (now()).
--
-- Cambios respecto al cuerpo vigente (20261027120000 §3, que a su vez
-- conserva 20260905000001 + 20261020000001):
--   1. INTERVAL '30 seconds' → INTERVAL '300 seconds' en
--      can_pos_undo_transaction (única fuente normativa de la ventana).
--   2. NUEVO guard de fecha futura: created_at > now() → false. Una venta
--      con timestamp futuro es un dato inconsistente (create_sale_v2 fija
--      created_at = now() server-side) y NO puede acogerse a la ventana.
--   3. void_transaction: SOLO se actualiza el MENSAJE del error de política
--      (30s → 5 minutos). Cuerpo funcional INTACTO (lock FOR UPDATE,
--      guards de estado, restauración de stock con conversion_factor y
--      exclusión de servicios, auditoría VOID_SALE/POS_UNDO, idempotencia
--      ERR_ALREADY_VOIDED).
--
-- INVARIANTES PRESERVADOS (GATE 14 de 20260905000001, re-verificados):
--   - firma /4, SECURITY DEFINER, owner postgres, search_path endurecido;
--   - FOR UPDATE sigue siendo la 1ª lectura relevante;
--   - has_store_access_as (STORE ACCESS) sin cambios;
--   - máquina de estados + triggers (segunda barrera) sin cambios;
--   - mecánica de stock/WAC/pagos/kardex intacta;
--   - semántica de reverse_transaction_v2 (Nivel 2) INTACTA — esta
--     migración NO toca la reversión administrativa;
--   - ACL de void_transaction intacta aquí (se cierra en la migración
--     20261207120100, separada para rollback independiente).
--
-- LÍMITE EXACTO (documento de diseño de la política):
--   edad(venta) = now() - created_at, evaluada POR EL SERVIDOR en el
--   momento del check. Permitido ⇔ 0 ≤ edad ≤ 300 s (límite INCLUSIVO:
--   created_at >= now() - INTERVAL '300 seconds'). >300 s → denegado.
--   La hora del navegador NUNCA participa (el parámetro p_operation_date
--   solo fija la fecha EFECTIVA del movimiento, no la ventana).
--
-- ROLLBACK: reaplicar el cuerpo de 20261027120000 §3 (can_pos_undo) y el
-- de 20261020000001 §PARTE 4 (void_transaction), capturados en
-- docs/audits/ADNEGOCIO-B8-VOID-POLICY-C/ (matriz antes/después).
-- ============================================================================

-- ═══════════════════════════════════════════════════════════════════
-- 1) can_pos_undo_transaction — política normativa Nivel 1 (POS Undo)
--    Cuerpo base: 20261027120000 §3 (is_admin_check) + ventana 300s +
--    guard de fecha futura.
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.can_pos_undo_transaction(p_transaction_id uuid, p_actor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tx RECORD;
  v_membership_role TEXT;
BEGIN
  IF p_transaction_id IS NULL OR p_actor IS NULL THEN RETURN false; END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN RETURN false; END IF;

  IF v_tx.status <> 'completed' THEN RETURN false; END IF;

  IF v_tx.seller_id IS NULL OR v_tx.seller_id <> p_actor THEN RETURN false; END IF;

  -- B-8 POLICY C (2026-12-07): fecha futura = dato inconsistente → denegar.
  -- create_sale_v2 fija created_at con now() del servidor; un created_at
  -- posterior a now() solo puede venir de manipulación/corrupción.
  IF v_tx.created_at IS NULL OR v_tx.created_at > now() THEN RETURN false; END IF;

  -- B-8 POLICY C (2026-12-07): ventana del cajero 30s → 300s (5 minutos),
  -- SIEMPRE con reloj del servidor. Límite inclusivo: la venta de edad
  -- exactamente 300 s aún es deshacible; >300 s → denegado.
  IF v_tx.created_at < now() - INTERVAL '300 seconds' THEN RETURN false; END IF;

  -- [HSAA-20261027] Nivel administrativo de plataforma (admin|superadmin)
  -- vía check central — antes: v_profile_role = 'admin' estricto.
  -- El nivel administrativo NO exime ser el vendedor (semántica POS).
  IF public.is_admin_check(p_actor) THEN RETURN true; END IF;

  SELECT m.role::text INTO v_membership_role
    FROM public.user_store_memberships m
   WHERE m.user_id = p_actor AND m.store_id = v_tx.store_id AND m.status = 'active'
   LIMIT 1;

  RETURN COALESCE(v_membership_role IN ('admin','manager','encargado','clerk'), false);
END;
$function$;

-- ═══════════════════════════════════════════════════════════════════
-- 2) void_transaction — mismo cuerpo vigente (20261020000001 §PARTE 4);
--    SOLO cambia el MENSAJE del error de política (30s → 5 minutos).
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.void_transaction(p_transaction_id uuid, p_reason text, p_operation_date timestamp with time zone DEFAULT now(), p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$

DECLARE
  v_tx RECORD;
  v_item RECORD;
  v_caller_uid UUID := CASE WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid()) ELSE auth.uid() END;
  v_eff TIMESTAMP WITH TIME ZONE := COALESCE(p_operation_date, NOW());
  v_conversion_factor integer := 1;
  v_units_to_restore numeric;
BEGIN
  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ERR_TX_NOT_FOUND'; END IF;

  IF v_caller_uid IS NULL OR NOT public.has_store_access_as(v_caller_uid, v_tx.store_id) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- W9.5 B-8 (MODELO C, Nivel 1 POS Undo): guard de estado explicito
  -- (endurecimiento B-9a: rechaza estados distintos de completed/voided
  -- ANTES de tocar datos; el trigger trg_validate_tx_transition sigue
  -- siendo la segunda barrera).
  IF v_tx.status = 'voided' THEN RAISE EXCEPTION 'ERR_ALREADY_VOIDED'; END IF;
  IF v_tx.status <> 'completed' THEN
    RAISE EXCEPTION 'ERR_INVALID_TRANSITION: void_transaction (POS undo) solo permite completed (status=%)', v_tx.status;
  END IF;

  -- B-8 POLICY C (2026-12-07): politica normativa UNICA
  -- can_pos_undo_transaction: venta propia + ventana server-side de
  -- 5 minutos (300 s) + estado completed + rol operativo POS (membership
  -- por tienda o admin global). Identidad SIEMPRE auth.uid() para
  -- no-service_role; p_user_id del cliente no puede convertirse en actor
  -- (bajo service_role solo lo inyecta la ruta server-side /api/pos/undo
  -- desde la sesión autenticada).
  IF NOT public.can_pos_undo_transaction(p_transaction_id, v_caller_uid) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED: POS undo requiere venta propia, dentro de la ventana de 5 minutos y rol operativo POS en la tienda';
  END IF;

  UPDATE public.transactions
    SET status = 'voided', void_reason = p_reason, cancelled_at = v_eff, updated_at = NOW()
    WHERE id = p_transaction_id;

  -- FIX C-7: Restaurar stock considerando conversion_factor de variantes.
  -- Si transaction_items.variant_id está poblado, buscar conversion_factor.
  -- Si variant_id es NULL (ventas legacy), usar 1 (sin conversión) para
  -- mantener simetría con create_sale legacy.
  -- MISIÓN TIPO-DE-ARTÍCULO (2026-10-19):
  --   * product_id IS NOT NULL: items sin producto (close_service_order_as_sale)
  --     no tienen existencias que restaurar.
  --   * is_service: los servicios intangibles nunca descontaron stock al
  --     venderse (create_sale_v2 :736-743) → no se les restaura nada.
  FOR v_item IN
    SELECT ti.*
    FROM public.transaction_items ti
    WHERE ti.transaction_id = p_transaction_id
      AND ti.product_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.products pr WHERE pr.id = ti.product_id AND pr.is_service = true)
  LOOP
    v_conversion_factor := 1;
    IF v_item.variant_id IS NOT NULL THEN
      SELECT conversion_factor INTO v_conversion_factor
        FROM public.product_variants WHERE id = v_item.variant_id;
      v_conversion_factor := COALESCE(v_conversion_factor, 1);
    END IF;

    v_units_to_restore := v_item.quantity * v_conversion_factor;

    PERFORM public.register_stock_movement(
      p_product_id := v_item.product_id,
      p_store_id := v_tx.store_id,
      p_user_id := v_caller_uid,
      p_quantity := v_units_to_restore,
      p_movement_type := 'sale_void',
      p_notes := p_transaction_id::text,
      p_unit_cost := v_item.cost_at_sale,
      p_reason := 'Void de venta',
      p_operation_date := v_eff,
      p_skip_access_check := TRUE
    );
  END LOOP;

  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
  VALUES ('VOID_SALE', 'transactions', p_transaction_id, v_tx.store_id, v_caller_uid,
    jsonb_build_object('reason', p_reason, 'old_status', v_tx.status, 'new_status', 'voided', 'operation', 'POS_UNDO'));

  RETURN jsonb_build_object('status', 'success', 'transaction_id', p_transaction_id);
END;

$function$
;
