-- ============================================================================
-- PTXXX-001 (ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION) — Lote F2
-- 20261209010100: triggers de invariantes contables
-- (validate_payment_transactions_invariants + protect_transactions_total_amount)
-- sin ERRCODE custom PTxxx.
-- ============================================================================
-- HALLAZGO (expediente §1): cualquier DML sobre payment_transactions /
-- transactions que dispare estas ramas produce 502 en PostgREST (SQLSTATE
-- custom no registrado). Las cláusulas corregidas (7):
--   validate_payment_transactions_invariants (trigger payment_transactions,
--   6): PT001 ERR_PAYMENT_EXCEEDS_TOTAL · PT003 ERR_PAYMENT_CUP_RATE_MUST_BE_1
--   · PT004 ERR_PAYMENT_FOREIGN_RATE_MUST_EXCEED_1 · PT005 ERR_ZELLE_NOT_FOR_CUP
--   · PT006 ERR_MULTIPLE_EXCHANGE_RATES · PT007 ERR_PAYMENT_DELETE_FORBIDDEN.
--   protect_transactions_total_amount (trigger transactions, 1):
--   PT008 ERR_TOTAL_AMOUNT_IMMUTABLE.
--
-- CORRECCIÓN MÍNIMA: redefinir ambas con sus definiciones VIGENTES
-- (verificadas contra el cuerpo vivo de ambas BD) retirando EXCLUSIVAMENTE
-- las cláusulas `USING ERRCODE = 'PTxxx'`. Mensajes, invariantes, denegación
-- de DELETE físico de pagos, inmutabilidad de total_amount y semántica de
-- trigger quedan INTACTOS; las excepciones viajan como P0001 estándar.
-- NOTA: funciones de trigger (NO SECURITY DEFINER, igual que el vivo). Su ACL
-- no se toca (CREATE OR REPLACE preserva la ACL existente; sin statements ACL
-- previos en el stream que espejar — verificado expediente §2.2).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_payment_transactions_invariants()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$ BEGIN IF current_setting('app.restore_mode', true) = 'true' AND current_user IN ('costpro_snapshot_restorer', 'postgres') THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF; IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ERR_PAYMENT_DELETE_FORBIDDEN'; END IF; IF NEW.currency = 'CUP' AND NEW.exchange_rate != 1 THEN RAISE EXCEPTION 'ERR_PAYMENT_CUP_RATE_MUST_BE_1'; END IF; IF NEW.currency != 'CUP' AND NEW.exchange_rate <= 1 THEN RAISE EXCEPTION 'ERR_PAYMENT_FOREIGN_RATE_MUST_EXCEED_1'; END IF; IF NEW.payment_method IN ('zelle', 'external_transfer') AND NEW.currency = 'CUP' THEN RAISE EXCEPTION 'ERR_ZELLE_NOT_FOR_CUP'; END IF; IF TG_OP = 'UPDATE' AND OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(OLD.transaction_id::text, ''), 0)); PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(NEW.transaction_id::text, ''), 0)); ELSIF NEW.transaction_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(NEW.transaction_id::text, 0)); END IF; /* DF-03: los refunds (direction='refund') son contra-asientos de trazabilidad — NO se suman como pago hacia el total del documento. MISIÓN DE CIERRE 2026-10-24: las RECUPERACIONES (direction='recovery') de reembolsos revertidos son contra-asientos simétricos — tampoco se suman como pago (PT001) ni participan de la consistencia de tasa del pago (PT006). */ IF NEW.transaction_id IS NOT NULL AND NEW.direction NOT IN ('refund', 'recovery') THEN DECLARE v_total_amount numeric; v_sum_payments numeric; v_existing_rate numeric; BEGIN SELECT total_amount INTO v_total_amount FROM public.transactions WHERE id = NEW.transaction_id; SELECT COALESCE(SUM(amount_cup), 0) INTO v_sum_payments FROM public.payment_transactions WHERE transaction_id = NEW.transaction_id AND id != NEW.id AND direction NOT IN ('refund', 'recovery'); IF v_sum_payments + NEW.amount_cup > v_total_amount + 0.01 THEN RAISE EXCEPTION 'ERR_PAYMENT_EXCEEDS_TOTAL'; END IF; SELECT exchange_rate INTO v_existing_rate FROM public.payment_transactions WHERE transaction_id = NEW.transaction_id AND payment_method = NEW.payment_method AND currency = NEW.currency AND id != NEW.id AND direction NOT IN ('refund', 'recovery') LIMIT 1; IF FOUND AND ABS(v_existing_rate - NEW.exchange_rate) > 0.000001 THEN RAISE EXCEPTION 'ERR_MULTIPLE_EXCHANGE_RATES'; END IF; END; END IF; RETURN NEW; END $function$;

CREATE OR REPLACE FUNCTION public.protect_transactions_total_amount()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO public, pg_temp
AS $function$
BEGIN
  IF NEW.total_amount IS DISTINCT FROM OLD.total_amount THEN
    IF current_user <> 'costpro_transaction_adjuster' THEN
      RAISE EXCEPTION 'ERR_TOTAL_AMOUNT_IMMUTABLE: transactions.total_amount cannot be modified directly (current_user=%). Use adjust_total_amount() RPC.',
        current_user;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
