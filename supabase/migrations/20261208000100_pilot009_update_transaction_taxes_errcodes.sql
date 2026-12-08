-- ============================================================================
-- PILOT-009 (ADNEGOCIO-ARCH-INVENTORY-PILOT-009) — Migración correctiva
-- 20261208000100: update_transaction_taxes sin ERRCODE custom PTxxx.
-- ============================================================================
-- HALLAZGO (demostrado con experimento controlado en la BD aislada E2E,
-- 08/12/2026 — ver expediente PILOT-009 §hallazgos):
--
--   PostgREST de Supabase COLAPSA (502 "upstream connect error ... protocol
--   error") cuando una función RAISE ... USING ERRCODE = 'PTxxx' con un
--   SQLSTATE custom NO REGISTRADO. Experimento: sonda P0001 → 400 limpio;
--   sonda PT002 → 502 reproducible. Afecta a AMBOS proyectos (CostproBD y
--   CostproE2E) y a las rutas de error de update_transaction_taxes desde
--   H0-R/CTA (20261004130003/20261005130000): PT014 (sin sesión), PT013
--   (motivo vacío) y PT002 (invariante total < pagos). El camino feliz y
--   los errores P0001 responden limpio — por eso el defecto pasó inadvertido.
--
-- CORRECCIÓN MÍNIMA (alcance PILOT-009 · Línea C):
--   Redefinir update_transaction_taxes con la definición VIGENTE
--   (verificada == 20261005130000_cta_family_auth_usage, actor
--   app_actor_uid()) retirando EXCLUSIVAMENTE las tres cláusulas
--   `USING ERRCODE = 'PTxxx'`. Los RAISE conservan sus MENSAJES exactos
--   (ERR_UNAUTHENTICATED / ERR_REASON_REQUIRED / ERR_TOTAL_BELOW_PAYMENTS)
--   — toda la semántica de autorización, cálculo, invariantes, PT002 como
--   REGLA (no como SQLSTATE) y auditoría queda INTACTA; las excepciones
--   pasan a viajar con el SQLSTATE estándar P0001 (raise_exception), que
--   PostgREST transporta correctamente.
--
-- NOTA DE ALCANCE: el inventario transversal detectó 147 ERRCODE PTxxx en
-- otras funciones certificadas (familia create_sale_v2/adjust_*, CTA...).
-- Ese saneamiento NO pertenece a PILOT-009 (quedará documentado en el
-- expediente como deuda para una misión dedicada); esta migración toca SOLO
-- la función del alcance de la Línea C.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_transaction_taxes(p_transaction_id uuid, p_applied_taxes jsonb, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := public.app_actor_uid();
  v_store_id uuid;
  v_status text;
  v_subtotal numeric;
  v_discount numeric;
  v_old_tax numeric;
  v_old_taxes jsonb;
  v_old_total numeric;
  v_paid_total numeric;
  v_base numeric;
  v_new_tax numeric := 0;
  v_new_total numeric;
  v_applied jsonb := '[]'::jsonb;
  v_tax_ids text[] := '{}';
  v_entry jsonb;
  v_tc record;
  v_reason text;
BEGIN
  -- WHO (1): autenticación (PT014)
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'ERR_UNAUTHENTICATED';
  END IF;

  -- WHICH STORE + WHEN: fila bajo lock; la tienda se lee DE LA TRANSACCIÓN
  SELECT store_id, status::text, subtotal, COALESCE(discount_value, 0),
         tax_amount, applied_taxes, total_amount
    INTO v_store_id, v_status, v_subtotal, v_discount,
         v_old_tax, v_old_taxes, v_old_total
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_TRANSACTION_NOT_FOUND: %', p_transaction_id;
  END IF;

  -- WHO (2): autorización por membresía EN LA TIENDA DE LA TRANSACCIÓN
  -- (o admin global). Roles globales sin membresía: DENEGADOS (T-UTT-005).
  IF NOT (
    public.is_admin()
    OR public.has_store_role_as(v_actor, v_store_id, ARRAY['admin', 'manager', 'encargado'])
  ) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- WHEN (estados): solo ventas confirmadas ('pending' | 'completed')
  IF v_status NOT IN ('pending', 'completed') THEN
    RAISE EXCEPTION 'ERR_TRANSACTION_STATE: status=% no admite corrección tributaria', v_status;
  END IF;

  -- MOTIVO (PT013): obligatorio 1..500 tras btrim
  v_reason := btrim(COALESCE(p_reason, ''));
  IF v_reason = '' THEN
    RAISE EXCEPTION 'ERR_REASON_REQUIRED';
  END IF;
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'ERR_REASON_INVALID: max 500 caracteres';
  END IF;

  -- WHAT + HOW: reconstrucción server-side desde tax_configurations (§5.4)
  IF p_applied_taxes IS NULL OR jsonb_typeof(p_applied_taxes) <> 'array' THEN
    RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: p_applied_taxes debe ser un array de {id}';
  END IF;
  v_base := GREATEST(0, v_subtotal - v_discount);
  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_applied_taxes) LOOP
    IF v_entry->>'id' IS NULL OR btrim(v_entry->>'id') = ''
       OR v_entry->>'id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: entrada sin id de configuración';
    END IF;
    SELECT id, name, type, value, min_exempt INTO v_tc
      FROM public.tax_configurations
      WHERE id = (v_entry->>'id')::uuid
        AND is_active = true
        AND (store_id IS NULL OR store_id = v_store_id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID';
    END IF;
    IF v_tc.id::text = ANY(v_tax_ids) THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: impuesto duplicado';
    END IF;
    v_tax_ids := array_append(v_tax_ids, v_tc.id::text);
    v_applied := v_applied || jsonb_build_object(
      'id', v_tc.id, 'name', v_tc.name, 'type', v_tc.type,
      'value', v_tc.value, 'min_exempt', v_tc.min_exempt);
    IF v_tc.type = 'percentage' THEN
      v_new_tax := v_new_tax + GREATEST(0, v_base - COALESCE(v_tc.min_exempt, 0)) * v_tc.value / 100;
    ELSE
      v_new_tax := v_new_tax + v_tc.value;
    END IF;
  END LOOP;

  -- Invariante canónica: total = subtotal − descuento + impuesto
  v_new_total := v_subtotal - v_discount + v_new_tax;

  -- INVARIANTE PT002: el pago registrado nunca queda por encima del total
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_paid_total
    FROM public.payment_transactions
    WHERE transaction_id = p_transaction_id;
  IF v_paid_total > v_new_total + 0.01 THEN
    RAISE EXCEPTION 'ERR_TOTAL_BELOW_PAYMENTS: new_total=% < paid=%', v_new_total, v_paid_total;
  END IF;

  -- NO-OP auditado: nada que mutar
  IF v_new_tax = v_old_tax AND v_applied = v_old_taxes AND v_new_total = v_old_total THEN
    INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, old_data, new_data, metadata)
    VALUES ('UPDATE_TRANSACTION_TAXES_NO_OP', 'transactions', p_transaction_id, v_store_id, v_actor,
      jsonb_build_object('tax_amount', v_old_tax, 'applied_taxes', v_old_taxes, 'total_amount', v_old_total),
      jsonb_build_object('tax_amount', v_new_tax, 'applied_taxes', v_applied, 'total_amount', v_new_total),
      jsonb_build_object('reason', v_reason, 'result', 'NO_OP', 'paid_total_at_time', v_paid_total,
                         'executed_as', current_user, 'auth_uid', v_actor));
    RETURN true;
  END IF;

  -- Mutación (owner costpro_transaction_adjuster: única clase PT008)
  UPDATE public.transactions
    SET applied_taxes = v_applied,
        tax_amount = v_new_tax,
        total_amount = v_new_total,
        updated_at = now()
    WHERE id = p_transaction_id;

  -- AUDIT completa
  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, old_data, new_data, metadata)
  VALUES ('UPDATE_TRANSACTION_TAXES', 'transactions', p_transaction_id, v_store_id, v_actor,
    jsonb_build_object('tax_amount', v_old_tax, 'applied_taxes', v_old_taxes, 'total_amount', v_old_total),
    jsonb_build_object('tax_amount', v_new_tax, 'applied_taxes', v_applied, 'total_amount', v_new_total),
    jsonb_build_object('reason', v_reason, 'paid_total_at_time', v_paid_total,
                       'executed_as', current_user, 'auth_uid', v_actor));

  RETURN true;
END;
$function$;
-- ACL intacta (idempotente — espejo de 20261004130003):
REVOKE EXECUTE ON FUNCTION public.update_transaction_taxes(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_transaction_taxes(uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_transaction_taxes(uuid, jsonb, text) TO service_role;
