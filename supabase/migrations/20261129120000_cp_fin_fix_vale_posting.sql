-- ============================================================================
-- Migration: 20261129120000_cp_fin_fix_vale_posting.sql
-- Misión:    CP-MASTER-001 (V2) · Prioridad 1 — bug de contabilización de vales
--            de salida (hallazgo del baseline del 29-nov-2026)
-- Fecha:     2026-11-29
-- ============================================================================
-- CAUSA RAÍZ (demostrada con evidencia de producción, solo lectura):
--   * create_vale_salida INSERTA el vale con status DEFAULT 'completed' pero
--     total_cost = 0; el costo real llega DESPUÉS (UPDATE final del RPC).
--   * El trigger fin_trg_issue_slips dispara en ese INSERT: el motor lee
--     costo_cup = 0, la regla VALE_SALIDA v1 tiene condición costo_cup > 0 →
--     plantillas sin efectos → RETURN NULL SILENCIOSO (cero filas en
--     fin_posting_errors).
--   * El UPDATE final solo toca total_cost y el trigger es
--     AFTER UPDATE OF status → NADIE reintenta el posting.
--   * Evidencia: los vales cubiertos de ENERVIDA (VS-000237..VS-000240)
--     tienen asientos SOLO en los timestamps de los lotes de generación
--     (GEN-1 19-nov 21:30, GEN-2 20-nov 16:24, GEN-3 21-nov 12:56) — nunca
--     mismo-día → el trigger nunca posteó un vale; los batches enmascararon
--     el defecto. Sin batch desde el 21-nov: VS-000241..244 (23-24 nov) y
--     vales de Puerto Padre / Costpro (Prueba) quedaron sin asiento.
--     fin_posting_errors vacío = fallo 100% silencioso (§5.5 y §12 misión).
--
-- CORRECCIÓN (capa de datos — cubre TODOS los escritores de issue_slips:
-- RPC de la app, importaciones y futuros caminos):
--   1. fin_trg_issue_slips: además del INSERT/estado-completed original,
--      reintenta el posting cuando el vale YA está completed y llega el
--      costo real (OLD.total_cost IS DISTINCT FROM NEW.total_cost). El
--      trigger pasa a AFTER INSERT OR UPDATE OF status, total_cost.
--      IDEMPOTENTE: el motor ya deduplica por (documento, evento,
--      generación) — un reintento con asiento existente no crea nada.
--   2. fin_post_document: cuando NO contabiliza (sin regla activa / regla
--      sin efectos) REGISTRA el motivo en fin_posting_errors (códigos
--      SKIP_SIN_REGLA / SKIP_SIN_EFECTOS, attempts idempotente) y RESUELVE
--      (resolved_at) los skips pendientes cuando el asiento finalmente se
--      crea. Fin del fallo silencioso.
--   3. Nueva función interna fin_record_skip (SECURITY DEFINER, search_path
--      fijo, sin EXECUTE para PUBLIC/anon — patrón 20261113120700).
--
-- PRUEBAS:
--   * scripts/e2e/cp-fin-vale-posting-battery.mjs — CostproE2E, UNA
--     transacción BEGIN…ROLLBACK: PRE (bug reproducido: vale sin asiento y
--     sin error registrado) → POST (fix: asiento equilibrado en generación
--     activa; vale cost-0 → SKIP_SIN_EFECTOS registrado; reintento
--     idempotente) → RESTORE (rollback verificado).
--   * src/__tests__/migrations/cp-fin-fix-vale-posting-migration.test.ts
--     (vitest, contrato estático + manifiesto).
--
-- Rollback: supabase/rollbacks/20261129120000_rollback_cp_fin_fix_vale_posting.sql
-- Idempotente: CREATE OR REPLACE + DROP TRIGGER IF EXISTS; re-ejecutable.
-- NOTA security-contract: fin_post_document es función contratada; el drift
-- legítimo de cuerpo se declara en ci-gate-allowlist.json
-- (source_of_truth_baseline, con caducidad) hasta la re-certificación del
-- surface desde LIVE tras aplicar en producción (mismo patrón que
-- fin_rectification_apply/9 en CP-FIN-REM-001 PR-A).
-- NO toca datos históricos: ningún asiento se modifica ni se crea aquí;
-- los 4 vales históricos de ENERVIDA se regularizan SOLO con la compuerta
-- G2-M13 (separación estricta corrección-de-código ↔ regularización).
-- ============================================================================

BEGIN;

-- ─── 1. Función interna: registro idempotente del motivo de no-contabilización ───
CREATE OR REPLACE FUNCTION public.fin_record_skip(p_doctype text, p_document_id uuid, p_event text, p_store_id uuid, p_code text, p_detail text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Idempotente por (doc, evento, código, pendiente): incrementa attempts.
  -- Concurrencia serializada por el advisory lock de fin_post_document.
  IF EXISTS (
    SELECT 1 FROM public.fin_posting_errors
    WHERE document_type = p_doctype AND document_id = p_document_id
      AND event = p_event AND error_code = p_code AND resolved_at IS NULL
  ) THEN
    UPDATE public.fin_posting_errors
       SET attempts = attempts + 1, last_attempt_at = now()
     WHERE document_type = p_doctype AND document_id = p_document_id
       AND event = p_event AND error_code = p_code AND resolved_at IS NULL;
  ELSE
    INSERT INTO public.fin_posting_errors
      (store_id, document_type, document_id, event, error_code, error_detail, attempts)
    VALUES
      (p_store_id, p_doctype, p_document_id, p_event, p_code, p_detail, 1);
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.fin_record_skip(text, uuid, text, uuid, text, text) FROM PUBLIC, anon;

-- ─── 2. Motor: evidencia de skips + resolución al contabilizar ───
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

  -- Idempotencia (doble clic, reintento, concurrencia) DENTRO de la generación.
  -- NOTA: idempotencia legítima → NO registra skip (el asiento ya existe).
  IF EXISTS (
    SELECT 1 FROM public.fin_entries e
    WHERE e.document_type = p_doctype AND e.document_id = p_document_id
      AND e.event = p_event AND e.payment_ref IS NOT DISTINCT FROM p_payment_ref
      AND e.generation_id IS NOT DISTINCT FROM v_gen
  ) THEN
    RETURN NULL;
  END IF;

  v_rule := public.fin_resolve_rule(p_doctype, v_store);
  IF v_rule.id IS NULL THEN
    -- CP-MASTER-001 §12: sin fallo silencioso — queda evidencia investigable.
    PERFORM public.fin_record_skip(p_doctype, p_document_id, p_event, v_store,
      'SKIP_SIN_REGLA',
      'Sin regla contable activa para ' || p_doctype || ' (doc ' || coalesce(v_docnum, p_document_id::text) || ')');
    RETURN NULL;
  END IF;

  v_movs := public.fin_apply_templates(v_rule.movements, p_event, v_metrics);
  IF v_movs = '[]'::jsonb THEN
    -- CP-MASTER-001 §5.5: el motivo (p.ej. importe 0) queda registrado.
    PERFORM public.fin_record_skip(p_doctype, p_document_id, p_event, v_store,
      'SKIP_SIN_EFECTOS',
      'Regla sin efectos para el documento (importe/métrica 0): ' || coalesce(v_docnum, p_document_id::text));
    RETURN NULL;
  END IF;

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

  -- CP-MASTER-001 §12: el asiento creado resuelve los skips pendientes del
  -- mismo documento+evento (trazabilidad skip → resuelto, sin filas huérfanas).
  UPDATE public.fin_posting_errors
     SET resolved_at = now()
   WHERE document_type = p_doctype AND document_id = p_document_id
     AND event = p_event AND resolved_at IS NULL;

  RETURN v_entry_id;
END
$function$;

REVOKE ALL ON FUNCTION public.fin_post_document(text, uuid, text, uuid, uuid, uuid) FROM PUBLIC, anon;

-- ─── 3. Trigger de vales: reintento cuando llega el costo real ───
CREATE OR REPLACE FUNCTION public.fin_trg_issue_slips()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'completed' AND (
       TG_OP = 'INSERT'
       OR OLD.status <> 'completed'
       OR OLD.total_cost IS DISTINCT FROM NEW.total_cost
     ) THEN
    -- El INSERT de create_vale_salida lleva total_cost=0 (el costo real llega
    -- en el UPDATE final): ese primer intento suele salir por SKIP_SIN_EFECTOS;
    -- el reintento por cambio de total_cost contabiliza el costo definitivo.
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
  AFTER INSERT OR UPDATE OF status, total_cost ON public.issue_slips
  FOR EACH ROW EXECUTE FUNCTION public.fin_trg_issue_slips();

COMMIT;
