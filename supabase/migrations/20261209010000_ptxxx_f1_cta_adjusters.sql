-- ============================================================================
-- PTXXX-001 (ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION) — Lote F1
-- 20261209010000: ajustadores CTA (adjust_total_amount + regularize_sale_payment)
-- sin ERRCODE custom PTxxx.
-- ============================================================================
-- HALLAZGO (demostrado con sonda HTTP controlada contra la BD aislada E2E,
-- 09/12/2026 — ver expediente ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION §1):
--
--   PostgREST de Supabase COLAPSA (502 "upstream connect error ... protocol
--   error") cuando una función RAISE ... USING ERRCODE = 'PTxxx' con un
--   SQLSTATE custom NO REGISTRADO. Sondas: adjust_total_amount con JWT
--   autenticado no-admin (PT015) → 502 reproducible; regularize_sale_payment
--   vía service_role (camino de rutas servidoras) → 502 reproducible;
--   control P0001 (update_transaction_taxes saneada) → 400 limpio.
--
-- CORRECCIÓN MÍNIMA (alcance PTXXX-001 · Lote F1 — finanzas/pagos):
--   Redefinir adjust_total_amount y regularize_sale_payment con sus
--   definiciones VIGENTES (verificadas contra el cuerpo vivo de producción y
--   de la BD aislada — equivalencia confirmada previa a la escritura)
--   retirando EXCLUSIVAMENTE las 14 cláusulas `USING ERRCODE = 'PTxxx'`
--   (6 en adjust_total_amount: PT002/PT012/PT013/PT014/PT015/PT016; 8 en
--   regularize_sale_payment: PT011/PT012/PT013/PT014/PT015×3/PT016).
--   Los RAISE conservan sus MENSAJES exactos (ERR_UNAUTHENTICATED /
--   ERR_UNAUTHORIZED / ERR_REASON_REQUIRED / ERR_IDEMPOTENCY_KEY_REQUIRED /
--   ERR_INVALID_TOTAL / ERR_INVALID_AMOUNTS / ERR_TRANSACTION_NOT_FOUND /
--   ERR_TOTAL_BELOW_PAYMENTS / ERR_PAYMENT_INVARIANT_VIOLATED) — toda la
--   semántica de autorización, locks (pg_advisory_xact_lock), idempotencia,
--   invariantes contables (PT002/PT011 como REGLAS, no como SQLSTATE) y
--   auditoría queda INTACTA; las excepciones pasan a viajar con el SQLSTATE
--   estándar P0001 (raise_exception), que PostgREST transporta como 400
--   estructurado con el código de negocio en el mensaje.
--
-- NOTA DE CONTRATO: ningún consumidor depende del SQLSTATE PTxxx (verificado:
-- rutas y clasificador sync extraen ERR_* del TEXTO del mensaje — expediente
-- §2.3). Patrón idéntico al certificado en producción por la migración
-- 20261208000100 (PILOT-009) para update_transaction_taxes.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.adjust_total_amount(p_transaction_id uuid, p_new_total numeric, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_actor uuid; v_old_total numeric; v_store_id uuid; v_paid_total numeric; v_lock_key bigint;
BEGIN
  v_actor := public.app_actor_uid();
  IF v_actor IS NULL THEN RAISE EXCEPTION 'ERR_UNAUTHENTICATED'; END IF;
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'ERR_UNAUTHORIZED'; END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN RAISE EXCEPTION 'ERR_REASON_REQUIRED'; END IF;
  IF p_new_total IS NULL OR p_new_total < 0 THEN RAISE EXCEPTION 'ERR_INVALID_TOTAL'; END IF;
  v_lock_key := hashtextextended(p_transaction_id::text, 0);
  PERFORM pg_advisory_xact_lock(v_lock_key);
  SELECT total_amount, store_id INTO v_old_total, v_store_id FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ERR_TRANSACTION_NOT_FOUND'; END IF;
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_paid_total FROM public.payment_transactions WHERE transaction_id = p_transaction_id;
  IF v_paid_total > p_new_total + 0.01 THEN RAISE EXCEPTION 'ERR_TOTAL_BELOW_PAYMENTS'; END IF;
  IF v_old_total = p_new_total THEN
    INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
    VALUES ('ADJUST_TOTAL_AMOUNT_NO_OP', 'transactions', p_transaction_id, v_store_id, v_actor,
      jsonb_build_object('total_amount', v_old_total, 'reason', p_reason, 'result', 'NO_OP', 'executed_as', current_user, 'session_user', session_user, 'auth_uid', v_actor));
    RETURN true;
  END IF;
  UPDATE public.transactions SET total_amount = p_new_total WHERE id = p_transaction_id;
  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
    VALUES ('ADJUST_TOTAL_AMOUNT', 'transactions', p_transaction_id, v_store_id, v_actor,
      jsonb_build_object('old_total', v_old_total, 'new_total', p_new_total, 'reason', p_reason, 'paid_total_at_time', v_paid_total, 'executed_as', current_user, 'session_user', session_user, 'auth_uid', v_actor));
  RETURN true;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.regularize_sale_payment(p_transaction_id uuid, p_reason text, p_user_id uuid, p_idempotency_key text, p_new_cash numeric DEFAULT NULL::numeric, p_new_zelle_cup numeric DEFAULT NULL::numeric, p_new_zelle_usd numeric DEFAULT NULL::numeric, p_new_zelle_rate numeric DEFAULT NULL::numeric, p_new_transfer numeric DEFAULT NULL::numeric, p_new_subtotal numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_tx public.transactions%ROWTYPE;
    v_jwt_role text;
    v_cash numeric;
    v_zelle numeric;
    v_transfer numeric;
    v_new_total numeric;
    v_subtotal numeric;
    v_old_tx jsonb;
    v_old_pays jsonb;
    v_new_pays jsonb;
    v_sum_pays numeric;
    v_idem_exists boolean := false;
BEGIN
    -- 1) Canal de llamada: solo service_role (convención server-to-server del
    --    proyecto). Lectura de claims inline (patrón app_actor_uid) para no
    --    requerir USAGE del esquema auth al rol owner NOLOGIN.
    v_jwt_role := COALESCE(
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
    );
    IF v_jwt_role IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'ERR_UNAUTHORIZED';
    END IF;
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'ERR_UNAUTHORIZED';
    END IF;
    IF p_reason IS NULL OR btrim(p_reason) = '' THEN
        RAISE EXCEPTION 'ERR_REASON_REQUIRED';
    END IF;
    IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_KEY_REQUIRED';
    END IF;

    -- 2) Transacción + lock de fila
    SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ERR_TRANSACTION_NOT_FOUND';
    END IF;

    -- 3) Autorización de negocio: admin/manager/encargado EN LA TIENDA de la venta
    IF NOT public.can_admin_reverse_transaction(p_user_id, v_tx.store_id) THEN
        RAISE EXCEPTION 'ERR_UNAUTHORIZED';
    END IF;

    -- 4) Estado: solo ventas completadas
    IF v_tx.status <> 'completed' THEN
        RAISE EXCEPTION 'ERR_TRANSACTION_NOT_ADJUSTABLE: status=%', v_tx.status;
    END IF;

    -- 5) Idempotencia por audit_logs
    SELECT EXISTS (
        SELECT 1 FROM public.audit_logs
        WHERE action = 'REGULARIZE_SALE_PAYMENT'
          AND record_id = p_transaction_id
          AND metadata->>'idempotency_key' = btrim(p_idempotency_key)
    ) INTO v_idem_exists;
    IF v_idem_exists THEN
        RETURN jsonb_build_object('status', 'idempotent', 'transaction_id', p_transaction_id);
    END IF;

    -- 6) Montos nuevos (NULL = mantener actual)
    v_cash     := COALESCE(p_new_cash, v_tx.cash_amount, 0);
    v_zelle    := COALESCE(p_new_zelle_cup, v_tx.external_transfer_amount, v_tx.zelle_amount, 0);
    v_transfer := COALESCE(p_new_transfer, v_tx.transfer_amount, 0);
    IF v_cash < 0 OR v_zelle < 0 OR v_transfer < 0 THEN
        RAISE EXCEPTION 'ERR_INVALID_AMOUNTS';
    END IF;
    v_new_total := v_cash + v_zelle + v_transfer;
    v_subtotal  := COALESCE(p_new_subtotal, v_new_total);

    -- 7) Snapshot BEFORE
    SELECT jsonb_build_object(
        'total_amount', v_tx.total_amount, 'subtotal', v_tx.subtotal,
        'cash_amount', v_tx.cash_amount, 'transfer_amount', v_tx.transfer_amount,
        'zelle_amount', v_tx.zelle_amount, 'external_transfer_amount', v_tx.external_transfer_amount,
        'sale_currency', v_tx.sale_currency,
        'sale_exchange_rate', v_tx.sale_exchange_rate
    ) INTO v_old_tx;
    SELECT COALESCE(jsonb_agg(to_jsonb(pt) - 'amount_cup' ORDER BY pt.payment_method), '[]'::jsonb)
      INTO v_old_pays
      FROM public.payment_transactions pt
     WHERE pt.transaction_id = p_transaction_id;

    -- 8) UPDATE transactions — primero el total (invariante ERR_PAYMENT_EXCEEDS_TOTAL)
    UPDATE public.transactions
       SET cash_amount = v_cash,
           external_transfer_amount = v_zelle,
           transfer_amount = v_transfer,
           total_amount = v_new_total,
           subtotal = v_subtotal,
           updated_at = now()
     WHERE id = p_transaction_id;

    -- 9) Libro de pagos (amount_cup GENERATED; respete trg_validate_payment_invariants)
    UPDATE public.payment_transactions
       SET amount = v_cash, updated_at = now()
     WHERE transaction_id = p_transaction_id AND payment_method = 'cash' AND currency = 'CUP';

    IF p_new_zelle_usd IS NOT NULL THEN
        UPDATE public.payment_transactions
           SET amount = p_new_zelle_usd,
               payment_method = 'external_transfer',
               exchange_rate = COALESCE(p_new_zelle_rate, exchange_rate),
               updated_at = now()
         WHERE transaction_id = p_transaction_id AND payment_method IN ('zelle', 'external_transfer');
    END IF;

    -- 10) Post-condición: Σ pagos (no refund) = total
    SELECT COALESCE(SUM(amount_cup), 0) INTO v_sum_pays
      FROM public.payment_transactions
     WHERE transaction_id = p_transaction_id
       AND (direction IS DISTINCT FROM 'refund');
    IF ABS(v_sum_pays - v_new_total) > 0.01 THEN
        RAISE EXCEPTION 'ERR_PAYMENT_INVARIANT_VIOLATED: SUM(amount_cup)=% != total=%', v_sum_pays, v_new_total;
    END IF;

    -- 11) Snapshot AFTER + auditoría
    SELECT COALESCE(jsonb_agg(to_jsonb(pt) - 'amount_cup' ORDER BY pt.payment_method), '[]'::jsonb)
      INTO v_new_pays
      FROM public.payment_transactions pt
     WHERE pt.transaction_id = p_transaction_id;

    INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, old_data, new_data, metadata)
    VALUES (
        'REGULARIZE_SALE_PAYMENT', 'transactions', p_transaction_id, v_tx.store_id, p_user_id,
        jsonb_build_object('transaction', v_old_tx, 'payment_rows', v_old_pays),
        jsonb_build_object('transaction', jsonb_build_object(
            'total_amount', v_new_total, 'subtotal', v_subtotal,
            'cash_amount', v_cash, 'transfer_amount', v_transfer, 'zelle_amount', v_zelle,
            'external_transfer_amount', v_zelle),
            'payment_rows', v_new_pays),
        jsonb_build_object('reason', p_reason, 'idempotency_key', btrim(p_idempotency_key))
    );

    RETURN jsonb_build_object(
        'status', 'success', 'transaction_id', p_transaction_id,
        'old_total', v_old_tx->>'total_amount', 'new_total', v_new_total,
        'new_cash', v_cash, 'new_zelle', v_zelle, 'new_external_transfer', v_zelle
    );
END;
$function$;

-- ACL intacta (idempotente — espejo del estado vivo verificado):
REVOKE EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) TO costpro_transaction_adjuster;
GRANT EXECUTE ON FUNCTION public.adjust_total_amount(uuid, numeric, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) TO costpro_transaction_adjuster;
GRANT EXECUTE ON FUNCTION public.regularize_sale_payment(uuid, text, uuid, text, numeric, numeric, numeric, numeric, numeric, numeric) TO service_role;
