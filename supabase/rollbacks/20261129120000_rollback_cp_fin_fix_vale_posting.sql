-- ============================================================================
-- Rollback: 20261129120000_rollback_cp_fin_fix_vale_posting.sql
-- Restaura el trigger original (AFTER INSERT OR UPDATE OF status, sin
-- reintento por total_cost) y el motor fin_post_document sin registro de
-- skips. Elimina fin_record_skip. NO toca fin_entries/fin_movements ni
-- ningún dato: solo funciones, trigger y privilegios al estado previo.
-- ============================================================================
BEGIN;

-- ─── 1. Trigger de vales: versión original (20261113120100) ───
CREATE OR REPLACE FUNCTION public.fin_trg_issue_slips()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'completed' AND (TG_OP = 'INSERT' OR OLD.status <> 'completed') THEN
    PERFORM public.fin_post_document_safe('VALE_SALIDA', NEW.id, 'reconocimiento');
  ELSIF TG_OP = 'UPDATE' AND NEW.status IN ('voided', 'reversed')
        AND OLD.status NOT IN ('voided', 'reversed') THEN
    PERFORM public.fin_post_annulment_safe('VALE_SALIDA', NEW.id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$function$;

DROP TRIGGER IF EXISTS fin_trg_issue_slips ON public.issue_slips;
CREATE TRIGGER fin_trg_issue_slips
  AFTER INSERT OR UPDATE OF status ON public.issue_slips
  FOR EACH ROW EXECUTE FUNCTION public.fin_trg_issue_slips();

-- ─── 2. Motor: versión original (20261120120000, sin skips) ───
CREATE OR REPLACE FUNCTION public.fin_post_document(p_doctype text, p_document_id uuid, p_event text, p_payment_ref uuid DEFAULT NULL::uuid, p_actor uuid DEFAULT NULL::uuid, p_generation_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rule public.fin_rule_versions%ROWTYPE;
  v_metrics jsonb; v_movs jsonb; t jsonb;
  v_entry_id uuid; v_debit numeric := 0; v_credit numeric := 0;
  v_store uuid; v_docnum text; v_date date;
  v_gen uuid;
BEGIN
  IF p_document_id IS NULL THEN RAISE EXCEPTION 'ERR_NO_DOCUMENT'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin:' || p_doctype || ':' || p_document_id::text));

  v_metrics := public.fin_compute_metrics(p_doctype, p_document_id, p_event, p_payment_ref);
  v_store := (v_metrics ->> 'store_id')::uuid;
  v_docnum := v_metrics ->> 'doc_number';
  v_date := (v_metrics ->> 'economic_date')::date;

  -- Generación destino: explícita (construcción de candidata) o la ACTIVA.
  v_gen := coalesce(p_generation_id, public.fin_active_generation(v_store));

  -- Idempotencia (doble clic, reintento, concurrencia) DENTRO de la generación
  IF EXISTS (
    SELECT 1 FROM public.fin_entries e
    WHERE e.document_type = p_doctype AND e.document_id = p_document_id
      AND e.event = p_event AND e.payment_ref IS NOT DISTINCT FROM p_payment_ref
      AND e.generation_id IS NOT DISTINCT FROM v_gen
  ) THEN
    RETURN NULL;
  END IF;

  v_rule := public.fin_resolve_rule(p_doctype, v_store);
  IF v_rule.id IS NULL THEN RETURN NULL; END IF;               -- sin regla activa: no contabiliza

  v_movs := public.fin_apply_templates(v_rule.movements, p_event, v_metrics);
  IF v_movs = '[]'::jsonb THEN RETURN NULL; END IF;            -- regla sin efectos para este doc

  SELECT coalesce(sum(CASE WHEN m ->> 'sentido' = 'debito' THEN (m ->> 'amount')::numeric ELSE 0 END), 0),
         coalesce(sum(CASE WHEN m ->> 'sentido' = 'credito' THEN (m ->> 'amount')::numeric ELSE 0 END), 0)
    INTO v_debit, v_credit
  FROM jsonb_array_elements(v_movs) m;

  IF p_event NOT IN ('apertura', 'ajuste_manual') AND abs(v_debit - v_credit) > 0.01 THEN
    RAISE EXCEPTION 'ERR_UNBALANCED: débitos=% créditos=% (tipo=% doc=%)',
      v_debit, v_credit, p_doctype, p_document_id;
  END IF;

  INSERT INTO public.fin_entries (
    store_id, document_type, document_id, document_number, event, payment_ref,
    economic_date, rule_version_id, movements_snapshot, description, created_by,
    generation_id)
  VALUES (
    v_store, p_doctype, p_document_id, v_docnum, p_event, p_payment_ref,
    v_date, v_rule.id, v_movs,
    v_metrics ->> 'descripcion_documento', p_actor, v_gen)
  RETURNING id INTO v_entry_id;

  FOR t IN SELECT * FROM jsonb_array_elements(v_movs) LOOP
    INSERT INTO public.fin_movements (
      entry_id, store_id, category_code, sense, amount, currency, exchange_rate,
      economic_date, document_number, description, currency_origin, amount_origin, traza)
    VALUES (
      v_entry_id, v_store, t ->> 'categoria', t ->> 'sentido', (t ->> 'amount')::numeric,
      'CUP', 1, v_date, v_docnum, v_metrics ->> 'descripcion_documento',
      t ->> 'currency_origin', (t ->> 'amount_origin')::numeric, t -> 'traza');
  END LOOP;

  RETURN v_entry_id;
END
$function$;

-- ─── 3. Elimina la función interna de skips ───
DROP FUNCTION IF EXISTS public.fin_record_skip(text, uuid, text, uuid, text, text);

COMMIT;
