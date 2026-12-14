-- ============================================================================
-- R-21 SEC-002 — LOTE 1: primitiva de auth en RPC de lectura sin barrera
-- (ciclo diario 2026-12-13 · agente diario · modelo §5)
--
-- Diagnóstico MEDIDO (bd aislada, read-only, scripts/r21/ del expediente):
--   363 funciones SECURITY DEFINER directas (no trigger) · 135 sin primitiva
--   de auth en su definición viva · 36 en allowlist ∧ EXECUTE authenticated.
--   De esas 36: 15 son FALSOS POSITIVOS del marcador del gate (ya llevan la
--   barrera canónica REM-R2-READ: auth.role() <> 'service_role' +
--   has_store_access + ERR_UNAUTHORIZED_STORE 42501 — el check 1 solo
--   reconocía 'auth.uid' / 'ERR_PERMISSION_DENIED') y 21 son huecos reales.
--   Este LOTE 1 endurece 2 lecturas hueco con el patrón canónico; las
--   escrituras sobre superficies certificadas (FIN/INV/PUR/POS) y los
--   predicados con actor explícito quedan clasificados en el expediente
--   docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/ (§6 fila 3 para
--   los escritores certificados).
--
-- Funciones endurecidas (lecturas STABLE, cuerpos byte-exactos del estado
-- vivo de la aislada + barrera insertada; sin cambios de cálculo):
--   · get_cash_shift_expected(uuid)      — barrera tras el check
--     ERR_STORE_REQUIRED existente (contrato de error preservado).
--   · get_worker_commission_summary(uuid,date,date) — barrera con rechazo
--     de NULL (sin camino all-stores legítimo, decisión REM-R2-READ-PREP 4A).
--
-- Espejo ACL idempotente (estado vigente re-declarado: EXECUTE solo a
-- authenticated y service_role; ni PUBLIC ni anon — patrón 20261125132000).
-- Guard interno fail-closed al final (misma naturaleza que el guard ACL).
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────
-- 1) get_cash_shift_expected(uuid) — cuerpo vivo + barrera tras ERR_STORE_REQUIRED
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_cash_shift_expected(p_store_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_result jsonb;
  v_window_start timestamptz;
  v_pending RECORD;
  -- R4: FOUND tras SELECT INTO (la nulidad compuesta de RECORD no sirve:
  -- cash_closures.session_reference es NULL en las filas reales y
  -- `<record> IS NOT NULL` exige TODOS los campos no-nulos ⇒ siempre falso).
  v_has_pending boolean := false;
  v_opening numeric := 0;
  v_total_sales numeric := 0;
  v_cash_sales numeric := 0;
  v_transfer_sales numeric := 0;
  v_zelle_sales numeric := 0;
  v_cash_outflows numeric := 0;
  v_cash_production numeric := 0;
  v_cash_commissions numeric := 0;
  v_cash_flow_in numeric := 0;
  v_cash_flow_out numeric := 0;
  v_cash_refunds numeric := 0;
  v_voucher_refunds numeric := 0;
  v_cash_recoveries numeric := 0;
  v_voucher_recoveries numeric := 0;
  v_expected_cash numeric := 0;
  v_expected_total numeric := 0;
  v_opening_usd numeric := 0;
  v_expected_cash_usd numeric := 0;
  v_window_usd_net numeric := 0;
  -- MISIÓN EFECTIVO FÍSICO (P0 2026-10-26): libro físico acumulado + residuo.
  v_phys_cup numeric := 0;
  v_phys_usd numeric := 0;
  v_valuation_residual numeric := 0;
BEGIN
  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'ERR_STORE_REQUIRED';
  END IF;

  -- R-21 SEC-002 (LOTE 1, 2026-12-13): authorization barrier (RLS is bypassed
  -- by SECURITY DEFINER). service_role keeps its trusted internal capability;
  -- human callers must hold active access (membership or global admin) on the
  -- requested store. Canonical REM-R2-READ pattern (2026-09-16) extended to
  -- this function (same fail-closed semantics: 42501 + has_store_access).
  IF auth.role() <> 'service_role' THEN
    IF NOT public.has_store_access(p_store_id) THEN
      RAISE EXCEPTION 'ERR_UNAUTHORIZED_STORE: %', p_store_id USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Ventana del turno: si hay turno PENDIENTE (abierto), desde su created_at
  -- (idéntico a close_cash_shift); si no, desde el último cierre cerrado
  -- (fallback histórico: epoch).
  SELECT * INTO v_pending FROM public.cash_closures
    WHERE store_id = p_store_id AND status = 'pendiente'
    ORDER BY created_at DESC LIMIT 1;
  v_has_pending := FOUND;

  IF v_has_pending THEN
    v_window_start := v_pending.created_at;
    v_opening := COALESCE(v_pending.opening_balance, 0);
    v_opening_usd := COALESCE(v_pending.opening_balance_usd, 0);
  ELSE
    SELECT closed_at INTO v_window_start FROM public.cash_closures
      WHERE store_id = p_store_id AND status = 'cerrado'
      ORDER BY closed_at DESC LIMIT 1;
    v_window_start := COALESCE(v_window_start, '1970-01-01 00:00:00+00'::timestamptz);
  END IF;

  SELECT COALESCE(SUM(total_amount), 0),
         COALESCE(SUM(cash_amount), 0), COALESCE(SUM(transfer_amount), 0), COALESCE(SUM(COALESCE(zelle_amount, 0) + COALESCE(external_transfer_amount, 0)), 0)
    INTO v_total_sales, v_cash_sales, v_transfer_sales, v_zelle_sales
    FROM public.transactions
    WHERE store_id = p_store_id
      AND status = 'completed'
      AND created_at > v_window_start
      AND created_at <= 'infinity'::timestamptz;

  SELECT COALESCE(SUM(amount_cup), 0) INTO v_cash_outflows
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method = 'cash'
      AND ref_type IN ('receipt', 'service')
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  SELECT COALESCE(SUM(amount_cup), 0) INTO v_cash_production
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method = 'cash'
      AND ref_type IN ('production_order', 'work')
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  SELECT COALESCE(SUM(amount_cup), 0) INTO v_cash_commissions
    FROM public.commission_payments
    WHERE store_id = p_store_id
      AND status = 'paid'
      AND payment_method = 'cash'
      AND paid_at > v_window_start
      AND paid_at <= 'infinity'::timestamptz;

  -- Documentos Ingresos/Egresos de caja (fondo de cambio y otros).
  -- Anulados = neto cero (fila original + fila contra).
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_cup ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_cup ELSE 0 END), 0)
    INTO v_cash_flow_in, v_cash_flow_out
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method = 'cash'
      AND ref_type = 'cash_flow'
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  -- Reembolsos EN EFECTIVO de devoluciones comerciales (P1, 2026-10-21):
  -- mismo término que close_cash_shift v2.23.0 (coherencia espejo↔autoridad).
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_cash_refunds
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method = 'cash'
      AND ref_type = 'devolution'
      AND direction = 'refund'
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  -- Reembolsos por VOUCHERS (v2.23.0 — base NETA, decisión del propietario
  -- 2026-10-21): mismo término que close_cash_shift (lado vouchers).
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_voucher_refunds
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method IN ('transfer', 'zelle', 'external_transfer')
      AND ref_type = 'devolution'
      AND direction = 'refund'
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  -- (recuperaciones antes del esperado)
  -- RECUPERACIONES de reembolsos revertidos (MISIÓN DE CIERRE 2026-10-24 §4):
  -- simétrico a los refunds — el dinero que VOLVIÓ por el medio real de cobro.
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_cash_recoveries
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method = 'cash'
      AND ref_type = 'devolution'
      AND direction = 'recovery'
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;

  SELECT COALESCE(SUM(amount_cup), 0) INTO v_voucher_recoveries
    FROM public.payment_transactions
    WHERE store_id = p_store_id
      AND payment_method IN ('transfer', 'zelle', 'external_transfer')
      AND ref_type = 'devolution'
      AND direction = 'recovery'
      AND payment_date > v_window_start
      AND payment_date <= 'infinity'::timestamptz;
  v_expected_cash := v_opening + v_cash_sales + v_cash_production + v_cash_flow_in
                     - v_cash_outflows - v_cash_commissions - v_cash_flow_out
                     - v_cash_refunds + v_cash_recoveries;
  v_expected_total := v_expected_cash + v_transfer_sales + v_zelle_sales
                      - v_voucher_refunds + v_voucher_recoveries;

  -- MISIÓN CAJA 2026-10-23 (D8): lado USD FÍSICO de la MISMA ventana (única
  -- fuente de clasificación por moneda — coherente con close_cash_shift v2.24.0).
  SELECT COALESCE((public.get_cash_currency_summary(
             p_store_id, v_window_start, NULL)->'net'->>'USD')::numeric, 0)
    INTO v_window_usd_net;
  v_expected_cash_usd := round(v_opening_usd + v_window_usd_net, 2);

  -- ═══ MISIÓN EFECTIVO FÍSICO (P0 2026-10-26) ═══
  -- Disponibilidad FÍSICA acumulada por moneda: la MISMA lectura que usan las
  -- autorizaciones del cajón (get_cash_currency_summary con tope 'infinity'
  -- — post-inserto, el movimiento ES un hecho físico). El saldo que la UI
  -- presenta como disponible es EXACTAMENTE el que los RPC de autorización
  -- exigen: una sola fuente de verdad, sin fórmulas por componente.
  SELECT
    COALESCE((public.get_cash_currency_summary(
                p_store_id, NULL, 'infinity'::timestamptz)->'net'->>'CUP')::numeric, 0),
    COALESCE((public.get_cash_currency_summary(
                p_store_id, NULL, 'infinity'::timestamptz)->'net'->>'USD')::numeric, 0)
    INTO v_phys_cup, v_phys_usd;

  -- Residuo de valoración: esperado canónico − libro físico CUP. NUNCA es
  -- efectivo disponible: recoge la valorización de flujos en otra moneda a
  -- tasas históricas (p. ej. cobros USD a tasa del ítem vs entrega a tasa
  -- vigente) y, con turno abierto, la base de apertura del turno. Informativo,
  -- trazable en el libro de movimientos; las salidas siguen autorizándose
  -- SOLO contra physical_cash por moneda (sin cambios en los reductores).
  v_valuation_residual := round(v_expected_cash - v_phys_cup, 2);

  v_result := jsonb_build_object(
    'opening_balance_usd', v_opening_usd,
    'expected_cash_usd', v_expected_cash_usd,
    'window_start', v_window_start,
    'has_pending_shift', v_has_pending,
    'opening_balance', v_opening,
    'total_sales', v_total_sales,
    'cash_sales', v_cash_sales,
    'cash_outflows', v_cash_outflows,
    'cash_production', v_cash_production,
    'cash_commissions', v_cash_commissions,
    'cash_flow_in', v_cash_flow_in,
    'cash_flow_out', v_cash_flow_out,
    'cash_refunds', v_cash_refunds,
    'voucher_refunds', v_voucher_refunds,
    'cash_recoveries', v_cash_recoveries,
    'voucher_recoveries', v_voucher_recoveries,
    'expected_cash', v_expected_cash,
    'transfer_sales', v_transfer_sales,
    'zelle_sales', v_zelle_sales,
    'expected_total', v_expected_total,
    'physical_cash', jsonb_build_object(
      'CUP', round(v_phys_cup, 2),
      'USD', round(v_phys_usd, 2)
    ),
    'valuation_residual_cup', v_valuation_residual
  );
  RETURN v_result;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_cash_shift_expected(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_cash_shift_expected(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- 2) get_worker_commission_summary(uuid,date,date) — cuerpo vivo + barrera con NULL
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_worker_commission_summary(p_store_id uuid, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date)
 RETURNS TABLE(worker_id uuid, first_name text, last_name text, ci text, status text, sales_cash numeric, sales_transfer numeric, sales_total numeric, last_payment_date date, last_payment_amount numeric, active_rule_id uuid, active_rule_type text, active_rule_value numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_date_from DATE := COALESCE(p_date_from, date_trunc('month', now())::date);
  v_date_to DATE := COALESCE(p_date_to, CURRENT_DATE);
BEGIN

  -- R-21 SEC-002 (LOTE 1, 2026-12-13): authorization barrier (RLS is bypassed
  -- by SECURITY DEFINER). service_role keeps its trusted internal capability;
  -- human callers must hold active access (membership or global admin) on the
  -- requested store. NULL p_store_id is rejected: no legitimate all-stores
  -- path exists for this summary (same decision as REM-R2-READ-PREP FASE 4).
  IF auth.role() <> 'service_role' THEN
    IF p_store_id IS NULL THEN
      RAISE EXCEPTION 'ERR_UNAUTHORIZED_STORE: NULL' USING ERRCODE = '42501';
    END IF;
    IF NOT public.has_store_access(p_store_id) THEN
      RAISE EXCEPTION 'ERR_UNAUTHORIZED_STORE: %', p_store_id USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN QUERY
  SELECT
    w.id AS worker_id,
    w.first_name,
    w.last_name,
    w.ci,
    w.status,
    COALESCE(SUM(st.payment_cash), 0)::NUMERIC AS sales_cash,
    COALESCE(SUM(st.payment_transfer), 0)::NUMERIC AS sales_transfer,
    COALESCE(SUM(st.amount_total), 0)::NUMERIC AS sales_total,
    (SELECT cp.period_end FROM public.commission_payments cp
      WHERE cp.worker_id = w.id AND cp.status != 'cancelled'
      ORDER BY cp.period_end DESC LIMIT 1) AS last_payment_date,
    (SELECT cp.final_amount FROM public.commission_payments cp
      WHERE cp.worker_id = w.id AND cp.status != 'cancelled'
      ORDER BY cp.period_end DESC LIMIT 1) AS last_payment_amount,
    (SELECT cr.id FROM public.commission_rules cr
      WHERE cr.store_id = p_store_id
        AND (cr.worker_id = w.id OR cr.worker_id IS NULL)
        AND cr.valid_from <= v_date_to
        AND (cr.valid_to IS NULL OR cr.valid_to >= v_date_from)
      ORDER BY cr.priority DESC, cr.worker_id NULLS LAST, cr.valid_from DESC
      LIMIT 1) AS active_rule_id,
    (SELECT cr.type FROM public.commission_rules cr
      WHERE cr.store_id = p_store_id
        AND (cr.worker_id = w.id OR cr.worker_id IS NULL)
        AND cr.valid_from <= v_date_to
        AND (cr.valid_to IS NULL OR cr.valid_to >= v_date_from)
      ORDER BY cr.priority DESC, cr.worker_id NULLS LAST, cr.valid_from DESC
      LIMIT 1) AS active_rule_type,
    (SELECT COALESCE(cr.value_percent, cr.fixed_value, cr.salary_amount)
      FROM public.commission_rules cr
      WHERE cr.store_id = p_store_id
        AND (cr.worker_id = w.id OR cr.worker_id IS NULL)
        AND cr.valid_from <= v_date_to
        AND (cr.valid_to IS NULL OR cr.valid_to >= v_date_from)
      ORDER BY cr.priority DESC, cr.worker_id NULLS LAST, cr.valid_from DESC
      LIMIT 1) AS active_rule_value
  FROM public.workers w
  LEFT JOIN public.sales_transactions st
    ON st.worker_id = w.id AND st.sale_date BETWEEN v_date_from AND v_date_to
  WHERE w.store_id = p_store_id
  GROUP BY w.id, w.first_name, w.last_name, w.ci, w.status;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_worker_commission_summary(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_worker_commission_summary(uuid, date, date) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- GUARD fail-closed post-migración: ambas definiciones deben portar la
-- barrera (regresión = re-emisión futura sin el marcador).
-- ─────────────────────────────────────────────────────────────────────────
DO $r21_lot1_guard$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(p.proname, ', ') INTO v_bad
    FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
   WHERE n.nspname = 'public'
     AND p.proname IN ('get_cash_shift_expected', 'get_worker_commission_summary')
     AND pg_get_functiondef(p.oid) NOT LIKE '%ERR_UNAUTHORIZED_STORE%';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_R21_LOT1_BARRIER_MISSING: %', v_bad;
  END IF;
END
$r21_lot1_guard$;
