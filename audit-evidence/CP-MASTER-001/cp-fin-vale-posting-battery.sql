
BEGIN;

DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ FIXTURES (todo se revierte al final) ══════════════════════════════════
INSERT INTO auth.users (id, email) VALUES ('a0c9b4b5-3d16-4574-9755-b3701e5e5362','bat-admint@cpmaster.invalid');
INSERT INTO public.stores (id, name) VALUES ('cf716fd8-b123-420b-b6bb-13bf589519f0','BAT-CPM S1');
INSERT INTO public.user_store_memberships (user_id, store_id, role, status)
  VALUES ('a0c9b4b5-3d16-4574-9755-b3701e5e5362','cf716fd8-b123-420b-b6bb-13bf589519f0','admin','active');
UPDATE public.profiles SET active_store_id='cf716fd8-b123-420b-b6bb-13bf589519f0' WHERE id='a0c9b4b5-3d16-4574-9755-b3701e5e5362';

INSERT INTO public.products (id, store_id, name, sku, price, cost_average)
  VALUES ('0983cb53-6d68-483a-ab66-0a596700bca5','cf716fd8-b123-420b-b6bb-13bf589519f0','BAT-Prod-1','BAT-CPM-001',10,10),
         ('8f263905-12a1-4491-a11c-a9fd55d4d92d','cf716fd8-b123-420b-b6bb-13bf589519f0','BAT-Prod-2','BAT-CPM-002',0,0);
INSERT INTO public.inventory (store_id, product_id, quantity)
  VALUES ('cf716fd8-b123-420b-b6bb-13bf589519f0','0983cb53-6d68-483a-ab66-0a596700bca5',100), ('cf716fd8-b123-420b-b6bb-13bf589519f0','8f263905-12a1-4491-a11c-a9fd55d4d92d',100);

INSERT INTO public.fin_posting_generations (id, store_id, code, status)
  VALUES ('75346135-2859-4abe-9f35-ec0ae65fd1f3','cf716fd8-b123-420b-b6bb-13bf589519f0','GEN-BAT-CPM','active');

-- ═══ PRE — BUG con el código vivo (E2E = main) ═════════════════════════════
-- Camino REAL de la app (/api/vale-salida): service_role + p_user_id del JWT
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0', p_items := '[{"product_id":"0983cb53-6d68-483a-ab66-0a596700bca5","quantity":2}]'::jsonb, p_production_order_id := NULL, p_notes := 'BAT-PRE', p_idempotency_key := 'bat-vale-pre-001', p_user_id := 'a0c9b4b5-3d16-4574-9755-b3701e5e5362', p_operation_date := NULL);

-- Frontera de confianza: la RPC NO es ejecutable por authenticated directo
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"a0c9b4b5-3d16-4574-9755-b3701e5e5362","role":"authenticated"}';
DO $deny$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    PERFORM public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0',
      p_items := '[{"product_id":"0983cb53-6d68-483a-ab66-0a596700bca5","quantity":1}]'::jsonb, p_notes := 'BAT-DENY',
      p_idempotency_key := 'bat-vale-deny-001', p_user_id := NULL);
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_err IS NULL OR (position('permission denied' in v_err) = 0 AND coalesce(v_state,'') <> '42501') THEN
    RAISE EXCEPTION 'DENY-1 FAILED: se esperaba permission denied, obtuve [%] %', v_state, coalesce(v_err, 'SIN ERROR');
  END IF;
END $deny$;
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $pre$
DECLARE v int; v_cost numeric;
BEGIN
  SELECT total_cost INTO v_cost FROM public.issue_slips WHERE notes='BAT-PRE';
  IF v_cost IS NULL OR v_cost <> 20 THEN RAISE EXCEPTION 'PRE-0 FAILED: fixture mal puesto (total_cost=%)', v_cost; END IF;
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')) <> 0 THEN RAISE EXCEPTION 'PRE-1 FAILED: se esperaban 0 asientos (bug), hay %', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')); END IF;
  IF (SELECT count(*) FROM public.fin_posting_errors WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')) <> 0 THEN RAISE EXCEPTION 'PRE-2 FAILED: se esperaban 0 filas en fin_posting_errors (fallo silencioso), hay %', (SELECT count(*) FROM public.fin_posting_errors WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')); END IF;
END $pre$;

-- ═══ MIG — aplicar la corrección (transaccional) ═══════════════════════════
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

-- ═══ POST — mismo camino real, con el fix ══════════════════════════════════
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0', p_items := '[{"product_id":"0983cb53-6d68-483a-ab66-0a596700bca5","quantity":2}]'::jsonb, p_production_order_id := NULL, p_notes := 'BAT-POST-1', p_idempotency_key := 'bat-vale-post-001', p_user_id := 'a0c9b4b5-3d16-4574-9755-b3701e5e5362', p_operation_date := NULL);
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $post1$
DECLARE v int; v_bal numeric; v_status text; v_gen uuid; v_skip int; v_res int;
BEGIN
  SELECT count(*) INTO v FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1');
  IF v <> 1 THEN RAISE EXCEPTION 'POST-1 FAILED: se esperaba 1 asiento, hay %', v; END IF;
  SELECT status, generation_id INTO v_status, v_gen FROM public.fin_entries
    WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1');
  IF v_status IS DISTINCT FROM 'posted' OR v_gen IS DISTINCT FROM '75346135-2859-4abe-9f35-ec0ae65fd1f3' THEN
    RAISE EXCEPTION 'POST-2 FAILED: status=% gen=%', v_status, v_gen; END IF;
  SELECT coalesce(sum(CASE m.sense WHEN 'debito' THEN m.amount ELSE -m.amount END),0) INTO v_bal
    FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1'));
  IF abs(v_bal) > 0.01 THEN RAISE EXCEPTION 'POST-3 FAILED: asiento descuadrado (%)', v_bal; END IF;
  SELECT count(*) INTO v FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1'));
  IF v <> 2 THEN RAISE EXCEPTION 'POST-4 FAILED: se esperaban 2 movimientos (GAS_VALES/ACT_INVENTARIO), hay %', v; END IF;
  -- Traza skip → resuelto: el INSERT nació con cost 0 (SKIP_SIN_EFECTOS) y el
  -- UPDATE del costo real contabilizó y resolvió el skip.
  SELECT count(*) INTO v_skip FROM public.fin_posting_errors
    WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1') AND error_code='SKIP_SIN_EFECTOS';
  SELECT count(*) INTO v_res FROM public.fin_posting_errors
    WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1') AND resolved_at IS NOT NULL;
  IF v_skip <> 1 OR v_res <> 1 THEN RAISE EXCEPTION 'POST-5 FAILED: skip=% resueltos=% (esperado 1/1)', v_skip, v_res; END IF;
END $post1$;

-- Idempotencia del camino real: repetir el envío (misma idempotency_key)
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0', p_items := '[{"product_id":"0983cb53-6d68-483a-ab66-0a596700bca5","quantity":2}]'::jsonb, p_production_order_id := NULL, p_notes := 'BAT-POST-1', p_idempotency_key := 'bat-vale-post-001', p_user_id := 'a0c9b4b5-3d16-4574-9755-b3701e5e5362', p_operation_date := NULL);
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $post2$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM public.issue_slips WHERE notes='BAT-POST-1';
  IF v <> 1 THEN RAISE EXCEPTION 'POST-6 FAILED: reintento RPC duplicó el vale (%)', v; END IF;
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1')) <> 1 THEN RAISE EXCEPTION 'POST-7 FAILED: reintento RPC duplicó asientos (%)', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-1')); END IF;
END $post2$;

-- Vale con costo cero: sin asiento PERO con evidencia investigable (§5.5)
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0', p_items := '[{"product_id":"8f263905-12a1-4491-a11c-a9fd55d4d92d","quantity":1}]'::jsonb, p_production_order_id := NULL, p_notes := 'BAT-POST-0', p_idempotency_key := 'bat-vale-post-000', p_user_id := 'a0c9b4b5-3d16-4574-9755-b3701e5e5362', p_operation_date := NULL);
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $post3$
DECLARE v int; v_att int;
BEGIN
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-0')) <> 0 THEN RAISE EXCEPTION 'POST-8 FAILED: vale cost-0 no debe tener asiento (%)', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-0')); END IF;
  SELECT count(*) INTO v FROM public.fin_posting_errors
    WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-0') AND error_code='SKIP_SIN_EFECTOS' AND resolved_at IS NULL;
  IF v <> 1 THEN RAISE EXCEPTION 'POST-9 FAILED: se esperaba 1 SKIP_SIN_EFECTOS pendiente, hay %', v; END IF;
  SELECT attempts INTO v_att FROM public.fin_posting_errors WHERE document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-POST-0');
  IF v_att <> 1 THEN RAISE EXCEPTION 'POST-10 FAILED: attempts=% (esperado 1)', v_att; END IF;
END $post3$;

-- Recuperación de costo tardío (mecánica de regularización, in-transacción):
-- el vale PRE quedó sin asiento con el código viejo; al llegar el costo
-- definitivo por UPDATE el trigger reintenta y contabiliza.
UPDATE public.issue_slips SET total_cost = 777 WHERE notes='BAT-PRE';
DO $post4$
DECLARE v int; v_bal numeric;
BEGIN
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')) <> 1 THEN RAISE EXCEPTION 'POST-11 FAILED: reintento por costo tardío no contabilizó (%)', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')); END IF;
  SELECT coalesce(sum(CASE m.sense WHEN 'debito' THEN m.amount ELSE -m.amount END),0) INTO v_bal
    FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE'));
  IF abs(v_bal) > 0.01 THEN RAISE EXCEPTION 'POST-12 FAILED: asiento tardío descuadrado (%)', v_bal; END IF;
END $post4$;
-- Reintento sin cambio de costo: NO duplica (idempotencia del trigger)
UPDATE public.issue_slips SET total_cost = 777 WHERE notes='BAT-PRE';
DO $post5$
DECLARE v int;
BEGIN
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')) <> 1 THEN RAISE EXCEPTION 'POST-13 FAILED: UPDATE sin cambio de costo duplicó asientos (%)', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-PRE')); END IF;
END $post5$;

-- ═══ ROLL — rollback y estado vulnerable de vuelta ═════════════════════════
-- ============================================================================
-- Rollback: 20261129120000_rollback_cp_fin_fix_vale_posting.sql
-- Restaura el trigger original (AFTER INSERT OR UPDATE OF status, sin
-- reintento por total_cost) y el motor fin_post_document sin registro de
-- skips. Elimina fin_record_skip. NO toca fin_entries/fin_movements ni
-- ningún dato: solo funciones, trigger y privilegios al estado previo.
-- ============================================================================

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
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $rest1$
DECLARE v text;
BEGIN
  SELECT pg_get_triggerdef(t.oid) INTO v FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='issue_slips' AND t.tgname='fin_trg_issue_slips';
  IF v IS NULL OR position('UPDATE OF status' in v) = 0 OR position('total_cost' in v) <> 0 THEN
    RAISE EXCEPTION 'RESTORE-1 FAILED: trigger no restaurado [%]', coalesce(v,'AUSENTE'); END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND p.proname='fin_record_skip') THEN
    RAISE EXCEPTION 'RESTORE-2 FAILED: fin_record_skip sigue presente'; END IF;
END $rest1$;
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT public.create_vale_salida(p_store_id := 'cf716fd8-b123-420b-b6bb-13bf589519f0', p_items := '[{"product_id":"0983cb53-6d68-483a-ab66-0a596700bca5","quantity":1}]'::jsonb, p_production_order_id := NULL, p_notes := 'BAT-RESTORE', p_idempotency_key := 'bat-vale-restore-001', p_user_id := 'a0c9b4b5-3d16-4574-9755-b3701e5e5362', p_operation_date := NULL);
SET LOCAL ROLE postgres;
SET LOCAL request.jwt.claims TO '{}';
DO $rest2$
DECLARE v int;
BEGIN
  IF (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-RESTORE')) <> 0 THEN RAISE EXCEPTION 'RESTORE-3 FAILED: con el estado previo el vale no debe tener asiento (bug de vuelta) — hay %', (SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-RESTORE')); END IF;
END $rest2$;

SELECT 'BATTERY-PASS' AS verdict;

ROLLBACK;
