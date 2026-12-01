-- ============================================================================
-- VENTAS — TRANSFERENCIA PENDIENTE Y CUENTAS POR COBRAR (MEJORA 3.2 de la
-- misión ADN-OPS-SALES-IMPROVEMENTS-001)
-- ============================================================================
-- PROBLEMA: al pagar con transferencia, la venta exige un número de operación
-- (transferencia ya realizada). Las ventas a empresas cuyo pago DEMORARÁ no
-- tienen ese número: necesitan registrarse como venta con la transferencia
-- PENDIENTE y una deuda gestionable desde Cuentas por Cobrar.
--
-- SOLUCIÓN (reutiliza el mecanismo existente de Cuentas por Cobrar):
--   1. transactions gana payment_status (paid/partial/unpaid) + paid_amount
--      — MISMA semántica documental de receipts/received_services/OT.
--      Backfill: todas las ventas históricas son fully-paid (invariante I1b
--      PT011 en create_sale_v2) → 'paid' con paid_amount = Σpagos CUP.
--   2. create_sale_v2 gana p_transfer_pending (default false = flujo
--      histórico intacto): la porción de transferencia NO se registra como
--      cobro (sin fila en payment_transactions ⇒ sin débito de banco en el
--      motor); el invariante I1b pasa a Σpagos + pendiente = total; la venta
--      queda payment_status 'partial'/'unpaid' con cliente obligatorio.
--   3. update_payment_status gana la rama 'sale': los cobros posteriores
--      recalculan paid_amount/payment_status (mismo trigger, mismo patrón).
--   4. register_sale_receivable_payment: cobro posterior con validaciones
--      (lock FOR UPDATE, saldo, has_store_access_as, idempotencia) +
--      contabiliza el asiento del cobro (evento 'pago' del motor).
--   5. Motor de partida doble (ADITIVO, sin tocar reglas vigentes):
--      fin_compute_metrics VENTA expone cob_pendiente_cup (ventas
--      partial/unpaid) y el evento 'pago' con medio/moneda reales; la regla
--      VENTA v2 (CP-AR-001) añade v-cxc (ACT_CXC por el pendiente en el
--      reconocimiento) y las reglas de cobro (Dr cuenta financiera canónica
--      medio×moneda / Cr ACT_CXC). El resto de la regla CP-FIN-004 queda
--      VERBATIM; las ventas históricas (payment_status 'paid') computan
--      cob_pendiente_cup = 0 → asiento IDÉNTICO al vigente.
--
-- INTEGRIDAD FINANCIERA (reglas del brief): no se registra simultáneamente
-- banco y CxC por el mismo importe (la porción pendiente NO genera fila de
-- cobro); no se duplican ingresos (el reconocimiento acredita ING_VENTAS una
-- sola vez); los cobros posteriores son reales (payment_transactions + trigger
-- + motor 'pago' idempotente por (doc, evento, payment_ref)); los otros
-- métodos de pago no se alteran; el motor de partida doble no se modifica —
-- solo se AÑADEN reglas versionadas y métricas nuevas.
--
-- Migración ADITIVA. Idempotente (CREATE OR REPLACE + guards).
-- ============================================================================
BEGIN;

-- ───────────────────────────────────────────────────────────────────────────
-- 1. transactions: payment_status + paid_amount (mecanismo de CxC de ventas)
-- ───────────────────────────────────────────────────────────────────────────
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'paid'
    CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  ADD COLUMN IF NOT EXISTS paid_amount NUMERIC NOT NULL DEFAULT 0;

-- Backfill: ventas históricas = fully paid (I1b); paid_amount en CUP = Σpagos.
UPDATE public.transactions t SET
  paid_amount = COALESCE(agg.paid_cup, 0),
  payment_status = 'paid'
FROM (
  SELECT pt.ref_id, ROUND(SUM(pt.amount_cup), 2) AS paid_cup
  FROM public.payment_transactions pt
  WHERE pt.ref_type = 'sale' AND COALESCE(pt.direction, 'in') = 'in'
  GROUP BY pt.ref_id
) agg
WHERE agg.ref_id = t.id;

COMMIT;

-- ═══ Re-emisión §2: create_sale_v2 con p_transfer_pending ═══
-- ADVERTENCIA de overloads (caso 20261018000001): CREATE OR REPLACE con una
-- lista de parámetros DISTINTA no reemplaza sino que crea un OVERLOAD (y con
-- defaults → ambigüedad «function name is not unique»). Se DROPea primero la
-- firma vigente (36 args) y se crea la nueva (37 args, superconjunto estricto
-- con p_transfer_pending DEFAULT false) dentro de la MISMA transacción.

BEGIN;

DROP FUNCTION IF EXISTS public.create_sale_v2(
  uuid, uuid, jsonb, text, text, numeric, jsonb, numeric, numeric,
  numeric, numeric, numeric, numeric, text, numeric, uuid, text, uuid,
  text, timestamp with time zone, uuid, text, jsonb, text, text, jsonb,
  numeric, numeric, numeric, numeric, text, jsonb, text, text, text, text
);

CREATE OR REPLACE FUNCTION public.create_sale_v2(p_store_id uuid, p_seller_id uuid, p_items jsonb, p_payment_method text DEFAULT 'cash'::text, p_discount_type text DEFAULT 'fixed'::text, p_discount_value numeric DEFAULT 0, p_applied_taxes jsonb DEFAULT '[]'::jsonb, p_tax_amount numeric DEFAULT 0, p_total_amount numeric DEFAULT 0, p_subtotal numeric DEFAULT 0, p_cash_amount numeric DEFAULT 0, p_transfer_amount numeric DEFAULT 0, p_zelle_amount numeric DEFAULT 0, p_sale_currency text DEFAULT 'CUP'::text, p_sale_exchange_rate numeric DEFAULT 1, p_customer_id uuid DEFAULT NULL::uuid, p_customer_name text DEFAULT NULL::text, p_supervisor_user_id uuid DEFAULT NULL::uuid, p_idempotency_key text DEFAULT NULL::text, p_operation_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid, p_supervisor_token_jti text DEFAULT NULL::text, p_supervisor_scope jsonb DEFAULT NULL::jsonb, p_discount_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_payment_incidents jsonb DEFAULT NULL::jsonb, p_cash_received_cup numeric DEFAULT NULL::numeric, p_cash_received_usd numeric DEFAULT NULL::numeric, p_change_given_cup numeric DEFAULT NULL::numeric, p_change_given_usd numeric DEFAULT NULL::numeric, p_change_currency text DEFAULT NULL::text, p_payment_components jsonb DEFAULT NULL::jsonb, p_customer_code text DEFAULT NULL::text, p_customer_address text DEFAULT NULL::text, p_customer_ci text DEFAULT NULL::text, p_customer_phone text DEFAULT NULL::text, p_transfer_pending boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tx_id uuid := gen_random_uuid();
  v_eff timestamp with time zone := COALESCE(p_operation_date, NOW());
  v_uid uuid := CASE WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid()) ELSE auth.uid() END;
  v_item jsonb;
  v_pid uuid;
  v_qty numeric;
  v_price numeric;
  v_cost numeric;
  v_variant_id uuid;
  v_conversion_factor integer := 1;
  v_units numeric;
  -- FIX-USD-CUP-RATE (2026-10-14): conversión por item a la moneda común CUP
  v_item_rate numeric := 1.0;
  v_item_currency text;
  v_stock numeric;
  v_existing uuid;
  -- CP-FIN-004: normalización canónica del medio de pago en el PUNTO ÚNICO
  -- de ingreso del RPC. 'zelle' es un VALOR HEREDADO de clientes previos al
  -- contrato external_transfer (Transf. Exterior): se acepta y se normaliza;
  -- JAMÁS se persiste. El identificador canónico del POS de 3 opciones es
  -- cash | transfer | external_transfer (+ mixed como agregado).
  v_effective_method text := CASE lower(btrim(COALESCE(p_payment_method, 'cash')))
                               WHEN 'zelle' THEN 'external_transfer'
                               ELSE COALESCE(p_payment_method, 'cash') END;
  v_product_price numeric;
  v_calculated_subtotal numeric := 0;
  v_discount_amount numeric := 0;
  v_taxable_base numeric := 0;
  v_calculated_tax numeric := 0;
  v_calculated_total numeric := 0;
  v_tax jsonb;
  v_tax_value numeric;
  v_effective_discount_pct numeric := 0;
  v_cash_amt numeric := p_cash_amount;
  -- MISIÓN CAJA 2026-10-23 (D6): liquidación del cobro (vuelto multimoneda)
  v_settlement_present boolean := false;
  v_chg_rate numeric := NULL;
  v_chg_rate_src text := NULL;
  v_settle_net_cup numeric := 0;
  v_settle_net_usd numeric := 0;
  v_transfer_amt numeric := p_transfer_amount;
  v_zelle_amt numeric := p_zelle_amount;
  v_pt_id uuid;
  v_zelle_original_amount numeric;
  -- MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): componentes de pago por
  -- moneda REAL — importe efectivamente cobrado en CUP y en USD por método.
  v_comp jsonb;
  -- CP-LOG-UNIFICATION-001 (§5.1): referencia de la transferencia por
  -- componente (número de operación bancaria) + índice del componente
  -- para la clave de idempotencia (dos transferencias con referencias
  -- distintas ya no colisionan: cada pago conserva SU referencia).
  v_comp_ref text;
  v_comp_idx integer;
  v_comp_method text;
  v_comp_cur text;
  v_comp_amt numeric;
  v_components_ok boolean := false;
  -- CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): validación estructural de
  -- la distribución de pago por línea (items[].payments).
  v_pay jsonb;
  v_pay_method text;
  v_usd_rate numeric := NULL;
  v_usd_rate_source text := NULL;
  v_usd_rate_eff timestamptz := NULL;
  v_comp_cash_cup numeric := 0;
  v_comp_cash_usd numeric := 0;
  v_comp_transfer_cup numeric := 0;
  v_comp_transfer_usd numeric := 0;
  v_comp_zelle_usd numeric := 0;
  v_sum_payments numeric;
  -- MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): porción de transferencia
  -- registrada como CUENTA POR COBRAR (no recibida). En CUP (equivalente).
  v_pending_transfer_cup numeric := 0;
  v_wac_prev numeric;
  -- E-SEC (R-SEC-1): precio de referencia server-side y desvío comercial por ítem
  v_catalog_price numeric;
  v_reference_price numeric;
  v_catalog_subtotal numeric := 0;
  v_item_discount_total numeric := 0;
  v_item_discount_pct numeric := 0;
  -- E-SEC-FINAL (D1-D5): umbral por línea, single-use, motivo, snapshot, redondeo
  v_ord bigint;
  v_line_pct numeric := 0;
  v_max_line_pct numeric := 0;
  v_gate_triggered boolean := false;
  v_supervisor_path text := 'none';
  v_reason text;
  v_line_snapshot jsonb := '[]'::jsonb;
  v_snap jsonb;
  v_scope_entry jsonb;
  v_scope_ok boolean := false;
  -- H0-R §6: resolución server-side de la tasa efectiva (D-EXR-01 / D-EXR-02)
  v_server_rate numeric;
  v_rate_source text;
  v_rate_effective_date timestamptz;
  v_client_rate numeric := p_sale_exchange_rate;  -- propuesta cliente: SOLO auditoría/UX (§6.2)
  -- H0-R §5.4: impuestos validados y reconstruidos desde tax_configurations
  v_applied_taxes_canonical jsonb := '[]'::jsonb;
  v_tax_entry jsonb;
  v_tc record;
  v_tax_ids text[] := '{}';
  -- H0-R §7: identidad de idempotencia (param_hash exhaustivo, patrón V2.26)
  v_param_hash text;
  v_idem_result jsonb;
  v_idem_hash text;
  -- MISIÓN-FLEX (2026-10-17): incidencias de pago (flexibilización temporal)
  v_incidents jsonb;
  v_payment_diff numeric := 0;
  v_has_payment_incident boolean := false;
  v_incidence_note text;
  v_notes_final text;
  v_it jsonb;
  -- MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001: puerta de
  -- identidad del pagador en ventas con transferencia (canal canónico).
  v_has_transfer_channel boolean := false;
  v_gate_pay_row jsonb;
  v_gate_missing text;
BEGIN
  -- 1. Advisory lock por store (serializa ventas concurrentes) — sin cambio
  PERFORM pg_advisory_xact_lock(hashtext(p_store_id::text));

  -- 2. AUTH (§3.1 paso 2 — ANTES de idempotencia; cierra el oráculo de claves)
  IF v_uid IS NULL OR NOT public.has_store_access_as(v_uid, p_store_id) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- 3. SELLER BINDING (§4 — Opción B): p_seller_id == actor autenticado, sin
  --    excepciones. El rechazo es temprano y determinista (transactions.seller_id
  --    es NOT NULL: el NULL explícito hoy fallaba tarde, en el INSERT).
  IF p_seller_id IS NULL THEN
    RAISE EXCEPTION 'ERR_SELLER_REQUIRED: p_seller_id es obligatorio y debe coincidir con el actor autenticado';
  END IF;
  IF p_seller_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'ERR_SELLER_MISMATCH: p_seller_id=% no coincide con el actor autenticado=%', p_seller_id, v_uid;
  END IF;

  -- 4. Operation date validation — sin cambio
  IF p_operation_date IS NOT NULL THEN
    PERFORM public.validate_operation_date(p_operation_date, p_store_id);
  END IF;

  -- ── 4.bis MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 ──
  -- IDENTIDAD DEL PAGADOR en ventas con transferencia. Fail-closed ANTES de
  -- CUALQUIER escritura (incl. idempotency_registry): toda venta cuyo canal
  -- canónico incluya transferencia exige nombre, carné de identidad y
  -- teléfono del pagador (la referencia POR FILA ya se exige en la
  -- validación estructural §5.1 items[].payments). Canal canónico = filas de
  -- pago por línea (items[].payments) o componentes por moneda
  -- (p_payment_components); los pools SOLOS sin filas ni componentes son el
  -- flujo legado del Catálogo de ventas y NO activan esta puerta (fuera del
  -- alcance; las ventas históricas y ese flujo quedan intactos).
  IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' THEN
    FOR v_gate_pay_row IN SELECT * FROM jsonb_array_elements(p_items) LOOP
      IF v_gate_pay_row ? 'payments' AND jsonb_typeof(v_gate_pay_row->'payments') = 'array' THEN
        IF EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_gate_pay_row->'payments') gp
          WHERE COALESCE(gp.value->>'method', '') IN ('transfer', 'external_transfer', 'zelle')
            AND COALESCE((gp.value->>'amount')::numeric, 0) > 0
        ) THEN
          v_has_transfer_channel := true;
        END IF;
      END IF;
      EXIT WHEN v_has_transfer_channel;
    END LOOP;
  END IF;
  IF NOT v_has_transfer_channel AND p_payment_components IS NOT NULL
     AND jsonb_typeof(p_payment_components) = 'array' THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_payment_components) gc
      WHERE COALESCE(gc.value->>'method', '') IN ('transfer', 'external_transfer', 'zelle')
    ) THEN
      v_has_transfer_channel := true;
    END IF;
  END IF;
  IF NOT v_has_transfer_channel AND p_items IS NOT NULL
     AND jsonb_typeof(p_items) = 'array'
     AND (COALESCE(p_transfer_amount, 0) > 0 OR COALESCE(p_zelle_amount, 0) > 0) THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) gi WHERE gi.value ? 'payments') THEN
      v_has_transfer_channel := true;
    END IF;
  END IF;

  IF v_has_transfer_channel THEN
    v_gate_missing := '';
    IF COALESCE(btrim(COALESCE(p_customer_name, '')), '') = '' THEN
      v_gate_missing := v_gate_missing || 'nombre; ';
    END IF;
    IF COALESCE(btrim(COALESCE(p_customer_ci, '')), '') = '' THEN
      v_gate_missing := v_gate_missing || 'carné de identidad; ';
    END IF;
    IF COALESCE(btrim(COALESCE(p_customer_phone, '')), '') = '' THEN
      v_gate_missing := v_gate_missing || 'teléfono; ';
    END IF;
    IF v_gate_missing <> '' THEN
      RAISE EXCEPTION 'ERR_TRANSFER_IDENTITY_REQUIRED: la venta incluye transferencia y exige los datos de quien transfiere (faltan: %). Ninguna venta con transferencia se confirma sin N.º de transferencia, nombre, carné de identidad y teléfono.',
        left(v_gate_missing, length(v_gate_missing) - 2);
    END IF;
  END IF;

  -- MEJORA 3.2B: venta a cuenta por cobrar — la deuda requiere cliente
  -- identificado (nombre o cliente registrado). Los datos de identidad del
  -- pagador siguen validándose por la puerta anterior.
  IF COALESCE(p_transfer_pending, false)
     AND COALESCE(btrim(COALESCE(p_customer_name, '')), '') = ''
     AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'ERR_RECEIVABLE_CUSTOMER_REQUIRED: la venta con cuenta por cobrar necesita el cliente (nombre o cliente registrado) — la deuda debe tener deudor';
  END IF;

  -- 5. IDEMPOTENCIA (§7 — DESPUÉS de auth/seller; identidad = clave + actor +
  --    tienda + param_hash exhaustivo). El registro idempotency_registry
  --    (patrón V2.26, UNIQUE (key, operation)) da la semántica de precedencia:
  --    la misma identidad → MISMA transacción; identidad distinta con la misma
  --    clave → conflicto limpio SIN fuga de transaction_id (fail-closed).
  IF p_idempotency_key IS NOT NULL THEN
    -- §7.2: campos del hash (orden determinista; lo que el cliente ENVÍA)
    v_param_hash := md5(
      'store=' || COALESCE(p_store_id::text, '') ||
      '|actor=' || COALESCE(v_uid::text, '') ||
      '|items=' || COALESCE((
        SELECT string_agg(
          COALESCE(t.value->>'product_id', '') || ':' ||
          COALESCE(t.value->>'variant_id', '') || ':' ||
          COALESCE(t.value->>'quantity', '') || ':' ||
          COALESCE(NULLIF(t.value->>'price_at_sale', ''), t.value->>'price', ''),
          ',' ORDER BY t.value->>'product_id', t.ord)
        FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) WITH ORDINALITY AS t(value, ord)
      ), '') ||
      '|payment_method=' || COALESCE(p_payment_method, '') ||
      '|cash=' || COALESCE(p_cash_amount::text, '') ||
      '|transfer=' || COALESCE(p_transfer_amount::text, '') ||
      '|zelle=' || COALESCE(p_zelle_amount::text, '') ||
      '|discount_type=' || COALESCE(p_discount_type, '') ||
      '|discount_value=' || COALESCE(p_discount_value::text, '') ||
      '|applied_taxes=' || COALESCE(p_applied_taxes::text, '') ||
      '|sale_currency=' || COALESCE(p_sale_currency, '') ||
      '|sale_exchange_rate=' || COALESCE(p_sale_exchange_rate::text, '') ||
      '|customer_id=' || COALESCE(p_customer_id::text, '') ||
      '|customer_code=' || COALESCE(p_customer_code, '') ||
      '|customer_address=' || COALESCE(p_customer_address, '') ||
      '|customer_name=' || COALESCE(p_customer_name, '') ||
      '|customer_ci=' || COALESCE(p_customer_ci, '') ||
      '|operation_date=' || COALESCE(NULLIF(FLOOR(EXTRACT(EPOCH FROM p_operation_date))::text, ''), '') ||
      '|total_amount=' || COALESCE(p_total_amount::text, '') ||
      '|subtotal=' || COALESCE(p_subtotal::text, '') ||
      '|tax_amount=' || COALESCE(p_tax_amount::text, '') ||
      -- MISIÓN-FLEX: notas e incidencias forman parte de la identidad
      '|notes=' || COALESCE(p_notes, '') ||
      '|payment_incidents=' || COALESCE(p_payment_incidents::text, '') ||
      -- MISIÓN CAJA 2026-10-23: la liquidación del cobro es parte de la
      -- identidad de la venta (misma clave + liquidación distinta = conflicto)
      '|cash_settlement=' || COALESCE(p_cash_received_cup::text, '') || '/' ||
      COALESCE(p_cash_received_usd::text, '') || '/' ||
      COALESCE(p_change_given_cup::text, '') || '/' ||
      COALESCE(p_change_given_usd::text, '') || '/' ||
      COALESCE(p_change_currency, '') ||
      -- MISIÓN PAGOS MIXTOS (2026-10-24): los componentes por moneda forman
      -- parte de la identidad de idempotencia (misma clave + componentes
      -- distintos = conflicto limpio, sin duplicar filas del ledger).
      -- MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001:
      -- el teléfono del pagador forma parte de la identidad de
      -- idempotencia (mismo criterio que p_customer_ci).
      '|customer_phone=' || COALESCE(p_customer_phone, '') ||
      '|payment_components=' || COALESCE(p_payment_components::text, '') ||
      -- MEJORA 3.2B: modalidad de la transferencia (recibida vs cuenta por cobrar)
      '|transfer_pending=' || COALESCE(p_transfer_pending::text, 'false')
    );

    INSERT INTO public.idempotency_registry (idempotency_key, operation, record_id, param_hash, result)
    VALUES (p_idempotency_key, 'create_sale_v2', v_tx_id, v_param_hash,
            jsonb_build_object('status', 'pending'))
    ON CONFLICT (idempotency_key, operation) DO NOTHING;

    IF NOT FOUND THEN
      -- Registro preexistente: verificar identidad completa
      SELECT result, param_hash INTO v_idem_result, v_idem_hash
        FROM public.idempotency_registry
        WHERE idempotency_key = p_idempotency_key AND operation = 'create_sale_v2'
        LIMIT 1;

      IF v_idem_hash IS DISTINCT FROM v_param_hash THEN
        -- §7.1: misma clave + payload/actor/tienda distinto → conflicto SIN
        -- transaction_id (jamás retorno silencioso de la venta previa)
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_KEY_REUSE: idempotency conflict — la clave % ya está ligada a otra identidad de venta (payload/actor/tienda)', p_idempotency_key;
      END IF;

      -- Misma identidad → MISMA transacción (0 duplicados)
      SELECT id INTO v_existing FROM public.transactions
        WHERE idempotency_key = p_idempotency_key AND store_id = p_store_id LIMIT 1;
      IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('status','idempotent','transaction_id',v_existing);
      END IF;

      -- Hash coincide pero la transacción no aparece (creación concurrente en
      -- curso en otra sesión): esperar brevemente y reintentar la lectura.
      PERFORM pg_sleep(0.1);
      SELECT id INTO v_existing FROM public.transactions
        WHERE idempotency_key = p_idempotency_key AND store_id = p_store_id LIMIT 1;
      IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('status','idempotent','transaction_id',v_existing);
      END IF;
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_KEY_REUSE: idempotency conflict — operación previa con la clave % aún en curso', p_idempotency_key;
    ELSE
      -- Registro recién insertado por esta llamada. Compatibilidad con
      -- transacciones pre-hardening creadas sin registro de identidad: si la
      -- clave ya existe en transactions (índice único global), rechazo limpio
      -- fail-closed en lugar de chocar el índice con un 500 con fuga (§7.3).
      SELECT id INTO v_existing FROM public.transactions
        WHERE idempotency_key = p_idempotency_key AND store_id = p_store_id LIMIT 1;
      IF v_existing IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_KEY_REUSE: idempotency conflict — la clave % pertenece a una venta previa sin registro de identidad; utilice una clave nueva', p_idempotency_key;
      END IF;
    END IF;
  END IF;

  -- CP-FIN-004: whitelist del contrato de 3 opciones del POS (tras la
  -- normalización zelle→external_transfer). Fail-closed temprano: un medio
  -- desconocido NO debe llegar al cast del enum tras mover inventario.
  IF v_effective_method NOT IN ('cash', 'transfer', 'external_transfer', 'mixed') THEN
    RAISE EXCEPTION 'ERR_PAYMENT_METHOD_INVALID: % (cash|transfer|external_transfer|mixed)', p_payment_method;
  END IF;

  -- 6. Auto-promote to mixed — sin cambio (CP-FIN-004: evalúa el método ya
  --     normalizado; p_zelle_amount conserva su nombre de parámetro por
  --     estabilidad del contrato PostgREST y del hash de idempotencia).
  IF p_cash_amount > 0 AND p_transfer_amount > 0 AND v_effective_method <> 'mixed' THEN
    v_effective_method := 'mixed';
  END IF;
  IF p_zelle_amount > 0 AND v_effective_method <> 'mixed' AND (p_cash_amount > 0 OR p_transfer_amount > 0) THEN
    v_effective_method := 'mixed';
  END IF;
  -- MISIÓN-FLEX: con incidencias de pago NO se infla el importe del exterior
  -- al total (un Transf. Exterior parcial debe registrarse como lo reportado).
  IF p_payment_incidents IS NULL AND v_effective_method = 'external_transfer' AND p_zelle_amount = 0 AND p_cash_amount = 0 AND p_transfer_amount = 0 THEN
    v_zelle_amt := p_total_amount;
  END IF;

  -- E-SEC-FINAL (D2): normalización del motivo (obligatoriedad solo si el gate dispara)
  v_reason := btrim(COALESCE(p_discount_reason, ''));
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'ERR_DISCOUNT_REASON_INVALID: max 500 caracteres';
  END IF;

  -- 7. Primera pasada — orden determinista por product_id (doctrina W62-05 §2.3):
  --    FOR UPDATE de la fila del producto (serializa stock+WAC) + validaciones.
  FOR v_item, v_ord IN SELECT t.value, t.ord
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(value, ord)
      ORDER BY (t.value->>'product_id') LOOP
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_variant_id := NULLIF(v_item->>'variant_id', '')::uuid;

    v_conversion_factor := 1;
    IF v_variant_id IS NOT NULL THEN
      SELECT conversion_factor INTO v_conversion_factor
        FROM public.product_variants WHERE id = v_variant_id;
      v_conversion_factor := COALESCE(v_conversion_factor, 1);
    END IF;
    v_units := v_qty * v_conversion_factor;

    -- FIX-USD-CUP-RATE (2026-10-14): conversión del item a la moneda común CUP.
    -- La tasa del item (client-sent, persistida en transaction_items.exchange_rate)
    -- aplica SOLO a items no-CUP; CUP = 1 por definición. Fail-safe: tasa nula o
    -- <= 0 -> 1.0 (la venta CUP pura NO cambia; regresión cero).
    v_item_currency := COALESCE(NULLIF(v_item->>'currency', ''), 'CUP');
    IF v_item_currency = 'CUP' THEN
      v_item_rate := 1.0;
    ELSE
      v_item_rate := COALESCE(NULLIF(v_item->>'exchange_rate', '')::numeric, 1.0);
      IF v_item_rate <= 0 THEN
        v_item_rate := 1.0;
      END IF;
    END IF;

    SELECT stock_current, cost_average, price INTO v_stock, v_wac_prev, v_catalog_price
      FROM public.products
      WHERE id = v_pid AND store_id = p_store_id
      FOR UPDATE;

    IF v_stock IS NULL THEN
      -- CP-CATALOGO (2026-10-28): cierre del fallback legacy sin filtro de tienda
      -- (hallazgo CICLO 2 / E2E-POS-007). products.store_id es NOT NULL, de modo
      -- que no existe el caso legitimo «producto sin tienda»: si la fila
      -- (id, store_id) no existe, el producto pertenece a otra tienda o no
      -- existe. Fail-closed con error explicito; ninguna venta puede tomar
      -- precio/costo/existencia de una fila ajena a la tienda.
      IF EXISTS (SELECT 1 FROM public.products WHERE id = v_pid) THEN
        RAISE EXCEPTION 'ERR_STORE_MISMATCH: el producto % pertenece a otra tienda (solicitada: %)', v_pid, p_store_id;
      END IF;
      RAISE EXCEPTION 'ERR_PRODUCT_NOT_FOUND: el producto % no existe', v_pid;
    END IF;
    v_stock := COALESCE(v_stock, 0);

    -- DF-02: costo SIEMPRE del servidor (WAC_prev bajo lock)
    IF v_wac_prev IS NULL THEN
      RAISE EXCEPTION 'ERR_PRODUCT_COST_UNAVAILABLE: %', v_pid;
    END IF;
    IF v_wac_prev = 0 THEN
      IF NOT EXISTS (SELECT 1 FROM public.w62_zero_cost_flags
                     WHERE store_id = p_store_id AND product_id = v_pid AND scope = 'sale') THEN
        RAISE EXCEPTION 'ERR_PRODUCT_ZERO_WAC_NOT_DOCUMENTED: %', v_pid;
      END IF;
    END IF;

    -- Saltar validación de stock para servicios
    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_pid AND is_service = true) THEN
      IF v_stock < v_units THEN
        RAISE EXCEPTION 'ERR_INSUFFICIENT_STOCK: product %, stock %, requested %', v_pid, v_stock, v_units;
      END IF;
    END IF;

    v_price := NULLIF(v_item->>'price_at_sale', '')::numeric;
    IF v_price IS NULL THEN
      v_price := NULLIF(v_item->>'price', '')::numeric;
    END IF;
    IF v_price IS NULL THEN
      SELECT price INTO v_product_price FROM public.products WHERE id = v_pid AND store_id = p_store_id;
      v_price := COALESCE(v_product_price, 0);
    END IF;

    -- DF-02: claves cost_at_sale/cost del request IGNORADAS (no error)
    v_cost := v_wac_prev;

    -- E-SEC (R-SEC-1): precio inválido rechazado EN EL SERVIDOR
    IF v_price IS NULL OR v_price <> v_price
       OR v_price >= 'Infinity'::numeric OR v_price <= '-Infinity'::numeric
       OR v_price < 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_PRICE: price_at_sale=% product=%', v_price, v_pid;
    END IF;

    -- E-SEC-FINAL (D5): precio monetario de línea → 2 decimales
    v_price := ROUND(v_price, 2);

    -- E-SEC (R-SEC-1): precio de referencia del SERVIDOR para evaluar el desvío
    IF v_variant_id IS NOT NULL THEN
      SELECT price INTO v_reference_price
        FROM public.product_variants WHERE id = v_variant_id;
      v_reference_price := COALESCE(v_reference_price, v_catalog_price);
    ELSE
      v_reference_price := v_catalog_price;
    END IF;

    IF v_reference_price IS NOT NULL THEN
      v_reference_price := ROUND(v_reference_price, 2);
    END IF;

    IF v_reference_price IS NOT NULL AND v_reference_price > 0 THEN
      v_catalog_subtotal := v_catalog_subtotal + (v_reference_price * v_qty);
      v_line_pct := 0;
      IF v_price < v_reference_price THEN
        v_item_discount_total := v_item_discount_total
          + ((v_reference_price - v_price) * v_qty);
        v_line_pct := ((v_reference_price - v_price) / v_reference_price) * 100;
      END IF;
      IF v_line_pct > v_max_line_pct THEN
        v_max_line_pct := v_line_pct;
      END IF;
      v_line_snapshot := v_line_snapshot || jsonb_build_object(
        'ord', v_ord,
        'product_id', v_pid,
        'variant_id', v_variant_id,
        'catalog_price', v_reference_price,
        'price_at_sale', v_price,
        'discount_value', ROUND(GREATEST(0, v_reference_price - v_price) * v_qty, 2),
        'discount_pct', ROUND(v_line_pct, 2)
      );
    END IF;

    -- CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): validación ESTRUCTURAL de
    -- la distribución de pago REAL de esta línea (items[].payments).
    -- Fail-closed: método canónico ('zelle' heredado se normaliza y jamás se
    -- persiste), amount >= 0, <= 8 filas por línea, y referencia OBLIGATORIA en
    -- toda fila de transferencia con monto > 0 (misma regla §5.1 que el cliente
    -- ya aplica). NO altera pools, componentes, totales ni inventario: la
    -- autoridad financiera sigue siendo §13.7 + I1b/PT011.
    IF v_item ? 'payments' THEN
      IF jsonb_typeof(v_item->'payments') <> 'array' THEN
        RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: payments debe ser un array de filas de pago';
      END IF;
      IF jsonb_array_length(v_item->'payments') > 8 THEN
        RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: máximo 8 filas de pago por línea';
      END IF;
      FOR v_pay IN SELECT * FROM jsonb_array_elements(v_item->'payments') LOOP
        v_pay_method := COALESCE(v_pay->>'method', '');
        IF v_pay_method = 'zelle' THEN
          v_pay_method := 'external_transfer';
        END IF;
        IF v_pay_method NOT IN ('cash', 'transfer', 'external_transfer') THEN
          RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: método de pago inválido (%)', COALESCE(v_pay->>'method', '');
        END IF;
        IF COALESCE((v_pay->>'amount')::numeric, -1) < 0 THEN
          RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: importe de pago negativo';
        END IF;
        IF v_pay_method IN ('transfer', 'external_transfer')
           AND COALESCE((v_pay->>'amount')::numeric, 0) > 0
           AND COALESCE(btrim(COALESCE(v_pay->>'reference', '')), '') = ''
           -- MEJORA 3.2B: con p_transfer_pending la transferencia está PENDIENTE
           -- (cuenta por cobrar): no existe todavía un número de operación.
           AND NOT COALESCE(p_transfer_pending, false) THEN
          RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: toda fila de transferencia con monto > 0 requiere su número de operación';
        END IF;
      END LOOP;
    END IF;

    -- FIX-USD-CUP-RATE: el total de la venta es CUP = Σ precio nativo × tasa del item × qty
    v_calculated_subtotal := v_calculated_subtotal + ROUND((v_price * v_item_rate * v_qty), 2);
  END LOOP;

  -- 8. Recalcular descuento (§8: el descuento NEGATIVO queda estructuralmente
  --    imposibilitado — hoy LEAST(-100, subtotal) inflaba el total, T-FIN-007)
  IF p_discount_value IS NULL OR p_discount_value < 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_DISCOUNT: %', p_discount_value;
  END IF;
  IF p_discount_type = 'percentage' THEN
    v_discount_amount := LEAST((v_calculated_subtotal * p_discount_value) / 100, v_calculated_subtotal);
  ELSE
    v_discount_amount := LEAST(p_discount_value, v_calculated_subtotal);
  END IF;

  -- 9. Impuestos (§5.4): el cliente PROPONE (ids); el servidor VALIDA contra el
  --    catálogo autorizado (tax_configurations: global + tienda) y REEMPLAZA con
  --    la entrada canónica reconstruida desde la fila. El JSONB cliente JAMÁS se
  --    persiste tal cual. Entradas sin id / id desconocido / inactivo / de otra
  --    tienda / duplicado → ERR_APPLIED_TAX_INVALID (mensaje uniforme, sin
  --    revelar si el id existe).
  v_taxable_base := GREATEST(0, v_calculated_subtotal - v_discount_amount);
  v_calculated_tax := 0;
  v_applied_taxes_canonical := '[]'::jsonb;
  v_tax_ids := '{}';
  IF p_applied_taxes IS NULL OR jsonb_typeof(p_applied_taxes) <> 'array' THEN
    RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: p_applied_taxes debe ser un array de {id}';
  END IF;
  FOR v_tax_entry IN SELECT * FROM jsonb_array_elements(p_applied_taxes) LOOP
    IF v_tax_entry->>'id' IS NULL OR btrim(v_tax_entry->>'id') = ''
       OR v_tax_entry->>'id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: entrada sin id de configuración';
    END IF;
    SELECT id, name, type, value, min_exempt INTO v_tc
      FROM public.tax_configurations
      WHERE id = (v_tax_entry->>'id')::uuid
        AND is_active = true
        AND (store_id IS NULL OR store_id = p_store_id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID';
    END IF;
    IF v_tc.id::text = ANY(v_tax_ids) THEN
      RAISE EXCEPTION 'ERR_APPLIED_TAX_INVALID: impuesto duplicado';
    END IF;
    v_tax_ids := array_append(v_tax_ids, v_tc.id::text);
    v_applied_taxes_canonical := v_applied_taxes_canonical || jsonb_build_object(
      'id', v_tc.id, 'name', v_tc.name, 'type', v_tc.type,
      'value', v_tc.value, 'min_exempt', v_tc.min_exempt);
    IF v_tc.type = 'percentage' THEN
      v_tax_value := GREATEST(0, v_taxable_base - COALESCE(v_tc.min_exempt, 0)) * v_tc.value / 100;
    ELSE
      v_tax_value := v_tc.value;
    END IF;
    v_calculated_tax := v_calculated_tax + v_tax_value;
  END LOOP;

  -- 10. Tasa de cambio (§6.1): resolución SERVER-SIDE exclusiva. Jerarquía:
  --     store_exchange_rates (updated_at) → exchange_rates BCC seg 3 (rate_date)
  --     → exchange_rates Diviza informal (rate_date) → fail-closed. D-EXR-01: la tasa
  --     que gana por precedencia y tiene fecha efectiva > 45 días → ERR_RATE_STALE
  --     (FAIL CLOSED, sin salto silencioso a fuente inferior, sin sustitución por
  --     la tasa del cliente). D-EXR-02: p_sale_exchange_rate queda como dato
  --     recibido SIN autoridad financiera (0/−5/680/1000000 → mismo destino:
  --     ignorados; la desviación NUNCA bloquea).
  v_server_rate := NULL;
  v_rate_source := NULL;
  v_rate_effective_date := NULL;
  IF p_sale_currency = 'CUP' THEN
    v_server_rate := 1;  -- CUP = 1 por definición (sin fuente, sin staleness)
  ELSE
    SELECT ser.rate, 'store', ser.updated_at
      INTO v_server_rate, v_rate_source, v_rate_effective_date
      FROM public.store_exchange_rates ser
      WHERE ser.store_id = p_store_id AND ser.currency = p_sale_currency;
    IF v_server_rate IS NULL THEN
      SELECT er.rate, 'global_bcc_seg3', er.rate_date
        INTO v_server_rate, v_rate_source, v_rate_effective_date
        FROM public.exchange_rates er
        WHERE er.currency = p_sale_currency AND er.source = 'BCC' AND er.segment = '3'
        ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
    END IF;
    IF v_server_rate IS NULL THEN
      SELECT er.rate, 'global_' || lower(er.source), er.rate_date
        INTO v_server_rate, v_rate_source, v_rate_effective_date
        FROM public.exchange_rates er
        WHERE er.currency = p_sale_currency AND er.source = 'Diviza'
        ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
    END IF;
    IF v_server_rate IS NULL OR v_server_rate <= 0 THEN
      RAISE EXCEPTION 'ERR_EXCHANGE_RATE_UNAVAILABLE: currency=%, store=%', p_sale_currency, p_store_id;
    END IF;
    IF v_rate_effective_date < now() - INTERVAL '45 days' THEN
      RAISE EXCEPTION 'ERR_RATE_STALE: currency=%, store=%, source=%, effective=%',
        p_sale_currency, p_store_id, v_rate_source, v_rate_effective_date;
    END IF;
  END IF;

  -- 11. Calcular total
  v_calculated_total := v_calculated_subtotal - v_discount_amount + v_calculated_tax;

  -- 11.5 REGLA INNEGOCIABLE (MISIÓN 2026-10-17): una venta ordinaria con
  --     total NEGATIVO jamás se aprueba. Estructuralmente el recálculo ya lo
  --     impide (precio >= 0, descuento LEAST(subtotal), impuestos >= 0); este
  --     guard explícito es defensa en profundidad y produce un error
  --     tipado que la API registra en Auditoría (sale_negative_rejected).
  IF v_calculated_total < 0 THEN
    RAISE EXCEPTION 'ERR_NEGATIVE_SALE: total=% — una venta con total negativo no puede aprobarse', v_calculated_total;
  END IF;

  -- 11.6 MISIÓN-FLEX: normalización de incidencias de pago (flexibilización
  --     TEMPORAL de diferencias de pago). Solo el flujo del cliente que
  --     documentó la incidencia puede registrar una venta descuadrada; un
  --     cliente sin soporte sigue recibiendo el rechazo canónico.
  v_incidents := NULL;
  IF p_payment_incidents IS NOT NULL
     AND jsonb_typeof(p_payment_incidents) = 'array'
     AND jsonb_array_length(p_payment_incidents) > 0 THEN
    -- Guardrail de integridad financiera: sin tasa REAL para USD/EUR las
    -- diferencias NO son validables (fail-closed, ERR_RATE_REQUIRED_FOR_INCIDENT).
    FOR v_it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
      v_item_currency := COALESCE(NULLIF(v_it->>'currency', ''), 'CUP');
      IF v_item_currency IN ('USD', 'EUR') THEN
        v_item_rate := COALESCE(NULLIF(v_it->>'exchange_rate', '')::numeric, 1.0);
        IF v_item_rate <= 1.0 THEN
          RAISE EXCEPTION 'ERR_RATE_REQUIRED_FOR_INCIDENT: currency=%, rate=% — configure la tasa de la tienda antes de registrar incidencias de pago', v_item_currency, v_item_rate;
        END IF;
      END IF;
    END LOOP;
    -- R-11 (CP-BRA-REMEDIATION-001): verificación server-side de cada
    -- incidencia (estructura + coherencia aritmética). La puerta
    -- MISIÓN-FLEX sigue abierta, pero ya NO es evadible con un array
    -- arbitrario: cada incidencia es un objeto tipado y coherente.
    FOR v_it IN SELECT * FROM jsonb_array_elements(p_payment_incidents) LOOP
      IF jsonb_typeof(v_it) <> 'object' THEN
        RAISE EXCEPTION 'ERR_INCIDENT_INVALID_STRUCTURE: cada incidencia debe ser un objeto (recibido: %)', jsonb_typeof(v_it);
      END IF;
      IF COALESCE(v_it->>'type', '') NOT IN
           ('insufficient_payment', 'overpayment', 'mixed_breakdown_mismatch', 'rate_difference') THEN
        RAISE EXCEPTION 'ERR_INCIDENT_INVALID_STRUCTURE: type=% no es un tipo soportado', COALESCE(v_it->>'type', '(ausente)');
      END IF;
      IF COALESCE(v_it->>'expected_cup', '') = '' OR COALESCE(v_it->>'received_cup', '') = ''
         OR COALESCE(v_it->>'difference_cup', '') = '' THEN
        RAISE EXCEPTION 'ERR_INCIDENT_INVALID_STRUCTURE: la incidencia type=% exige expected_cup, received_cup y difference_cup numéricos', v_it->>'type';
      END IF;
      IF (v_it->>'expected_cup')::numeric < 0 OR (v_it->>'received_cup')::numeric < 0 THEN
        RAISE EXCEPTION 'ERR_INCIDENT_INVALID_STRUCTURE: expected_cup/received_cup no pueden ser negativos (type=%)', v_it->>'type';
      END IF;
      -- Coherencia aritmética: difference_cup = received_cup - expected_cup (±0.01).
      IF abs((v_it->>'difference_cup')::numeric
             - ((v_it->>'received_cup')::numeric - (v_it->>'expected_cup')::numeric)) > 0.01 THEN
        RAISE EXCEPTION 'ERR_INCIDENT_ARITHMETIC_MISMATCH: difference_cup=% pero received_cup - expected_cup = % (type=%)',
          (v_it->>'difference_cup')::numeric,
          (v_it->>'received_cup')::numeric - (v_it->>'expected_cup')::numeric,
          v_it->>'type';
      END IF;
    END LOOP;
    v_incidents := p_payment_incidents;
  END IF;

  -- 12. Validar total vs cliente (tolerancia 0.01)
  IF abs(v_calculated_total - p_total_amount) > 0.01 THEN
    RAISE EXCEPTION 'ERR_TOTAL_MISMATCH: calculated=%, client=%', v_calculated_total, p_total_amount;
  END IF;

  -- 13. Validar supervisor auth (gate D1–D5 E-SEC-FINAL — SIN CAMBIO)
  IF v_calculated_subtotal > 0 THEN
    v_effective_discount_pct := (v_discount_amount / v_calculated_subtotal) * 100;
  END IF;
  IF v_catalog_subtotal > 0 THEN
    v_item_discount_pct := (v_item_discount_total / v_catalog_subtotal) * 100;
  END IF;

  IF v_effective_discount_pct >= 15 OR v_max_line_pct >= 15 THEN
    v_gate_triggered := true;
  END IF;

  IF v_gate_triggered THEN
    IF p_supervisor_user_id IS NULL THEN
      RAISE EXCEPTION 'ERR_SUPERVISOR_REQUIRED: global_pct=%, max_line_pct=%', v_effective_discount_pct, v_max_line_pct;
    END IF;
    IF v_reason = '' THEN
      RAISE EXCEPTION 'ERR_DISCOUNT_REASON_REQUIRED: motivo obligatorio para descuento autorizado';
    END IF;
    IF auth.role() <> 'service_role'
       AND p_supervisor_user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'ERR_SUPERVISOR_UNAUTHORIZED';
    END IF;
    IF NOT public.has_store_role_as(p_supervisor_user_id, p_store_id, ARRAY['admin', 'manager']) THEN
      RAISE EXCEPTION 'ERR_SUPERVISOR_UNAUTHORIZED';
    END IF;

    IF auth.role() = 'service_role' THEN
      v_supervisor_path := 'token';
      IF p_supervisor_token_jti IS NULL OR btrim(p_supervisor_token_jti) = '' THEN
        RAISE EXCEPTION 'ERR_SUPERVISOR_TOKEN_REQUIRED: token de supervisor requerido';
      END IF;
      INSERT INTO public.supervisor_token_usages
        (jti, supervisor_user_id, operator_user_id, store_id, transaction_id)
      VALUES
        (btrim(p_supervisor_token_jti), p_supervisor_user_id, v_uid, p_store_id, v_tx_id)
      ON CONFLICT (jti) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ERR_SUPERVISOR_TOKEN_REUSED: jti ya consumido';
      END IF;

      IF v_max_line_pct >= 15 THEN
        IF p_supervisor_scope IS NULL OR jsonb_typeof(p_supervisor_scope) <> 'array' THEN
          RAISE EXCEPTION 'ERR_SUPERVISOR_SCOPE_VIOLATION: scope ausente para lineas >=15%%';
        END IF;
        IF jsonb_array_length(p_supervisor_scope) = 0 THEN
          RAISE EXCEPTION 'ERR_SUPERVISOR_SCOPE_VIOLATION: scope vacio para lineas >=15%%';
        END IF;
        FOR v_snap IN SELECT * FROM jsonb_array_elements(v_line_snapshot) LOOP
          IF COALESCE((v_snap->>'discount_pct')::numeric, 0) >= 15 THEN
            v_scope_ok := false;
            FOR v_scope_entry IN SELECT * FROM jsonb_array_elements(p_supervisor_scope) LOOP
              IF v_scope_entry->>'pid' IS NOT NULL
                 AND v_scope_entry->>'pid' = v_snap->>'product_id'
                 AND COALESCE(v_scope_entry->>'vid', '') = COALESCE(v_snap->>'variant_id', '')
                 AND ROUND(COALESCE((v_scope_entry->>'px')::numeric, -1), 2)
                     <= ROUND((v_snap->>'price_at_sale')::numeric, 2) THEN
                v_scope_ok := true;
                EXIT;
              END IF;
            END LOOP;
            IF NOT v_scope_ok THEN
              RAISE EXCEPTION 'ERR_SUPERVISOR_SCOPE_VIOLATION: product=%, price=% no cubierto por el scope autorizado', v_snap->>'product_id', v_snap->>'price_at_sale';
            END IF;
          END IF;
        END LOOP;
      END IF;
    ELSE
      v_supervisor_path := 'self_session';
    END IF;
  END IF;

  -- 13.7 MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): COMPONENTES DE PAGO
  --      POR MONEDA REAL. El cliente declara lo efectivamente cobrado en cada
  --      moneda: [{method, currency, amount}] con importes ORIGINALES (sin
  --      convertir). El servidor:
  --        1. Valida la estructura (método ∈ cash|transfer|zelle, moneda ∈
  --           CUP|USD, importe > 0; zelle es riel USD por diseño).
  --        2. Resuelve la TASA USD de la operación con la jerarquía autoritaria
  --           (tienda → BCC seg3 → Diviza informal, fail-closed, staleness 45 días) —
  --           la MISMA fuente del §10; para venta USD reutiliza v_server_rate.
  --        3. DERIVA los pools canónicos (v_cash_amt/v_transfer_amt/
  --           v_zelle_amt) desde los componentes a la tasa servidor — el
  --           desglose por moneda del cliente deja de tener autoridad
  --           financiera (paridad con D-EXR-02).
  --      Sin componentes (p_payment_components NULL): flujo previo IDÉNTICO
  --      (compatibilidad con /api/sync/batch y clientes legados).
  v_components_ok := false;
  IF p_payment_components IS NOT NULL THEN
    IF jsonb_typeof(p_payment_components) <> 'array' THEN
      RAISE EXCEPTION 'ERR_PAYMENT_COMPONENTS_INVALID: p_payment_components debe ser un array [{method, currency, amount}]';
    END IF;
    IF jsonb_array_length(p_payment_components) > 20 THEN
      RAISE EXCEPTION 'ERR_PAYMENT_COMPONENTS_INVALID: máximo 20 componentes por venta';
    END IF;
    v_comp_cash_cup := 0; v_comp_cash_usd := 0;
    v_comp_transfer_cup := 0; v_comp_transfer_usd := 0;
    v_comp_zelle_usd := 0;
    FOR v_comp IN SELECT * FROM jsonb_array_elements(p_payment_components) LOOP
      v_comp_method := lower(btrim(COALESCE(v_comp->>'method', '')));
      v_comp_cur := upper(btrim(COALESCE(v_comp->>'currency', '')));
      v_comp_amt := COALESCE(NULLIF(v_comp->>'amount', '')::numeric, NULL);
      -- CP-FIN-004: 'zelle' heredado se normaliza al canónico external_transfer
      v_comp_method := CASE WHEN v_comp_method = 'zelle' THEN 'external_transfer' ELSE v_comp_method END;
      IF v_comp_method NOT IN ('cash', 'transfer', 'external_transfer')
         OR v_comp_cur NOT IN ('CUP', 'USD')
         OR v_comp_amt IS NULL OR v_comp_amt <= 0 THEN
        RAISE EXCEPTION 'ERR_PAYMENT_COMPONENTS_INVALID: componente inválido (method=%, currency=%, amount=%)',
          v_comp_method, v_comp_cur, COALESCE(v_comp->>'amount', 'NULL');
      END IF;
      IF v_comp_method = 'external_transfer' AND v_comp_cur <> 'USD' THEN
        RAISE EXCEPTION 'ERR_PAYMENT_COMPONENTS_INVALID: Transf. Exterior (external_transfer) es un riel de divisa (currency=%)', v_comp_cur;
      END IF;
      IF v_comp_method = 'cash' THEN
        IF v_comp_cur = 'CUP' THEN
          v_comp_cash_cup := v_comp_cash_cup + v_comp_amt;
        ELSE
          v_comp_cash_usd := v_comp_cash_usd + v_comp_amt;
        END IF;
      ELSIF v_comp_method = 'transfer' THEN
        IF v_comp_cur = 'CUP' THEN
          v_comp_transfer_cup := v_comp_transfer_cup + v_comp_amt;
        ELSE
          v_comp_transfer_usd := v_comp_transfer_usd + v_comp_amt;
        END IF;
      ELSE
        -- CP-FIN-004: acumulador del pool exterior (nombre interno heredado)
        v_comp_zelle_usd := v_comp_zelle_usd + v_comp_amt;
      END IF;
    END LOOP;

    -- CP-MONEY-002 (D3, posmerge #1467): UNICIDAD de (método, moneda). El
    -- cliente AGRUPA por (método, moneda) (buildPaymentComponents); un payload
    -- con duplicados solo puede venir de un cliente no estándar y §17
    -- insertaría DOS filas del ledger con la MISMA idempotency_key
    -- 'pay-<method>-<currency>-<tx>' — payment_transactions no tiene
    -- UNIQUE(idempotency_key) (verificado contra la BD viva 2026-10-24: solo
    -- PK) → filas duplicadas en la fuente autoritativa del Reporte Entrega.
    -- Fail-closed coherente con la regla de la misión (Fase B: «Rechaza
    -- componentes duplicados») y con la agregación previa de pools (§13.7).
    -- CP-LOG-UNIFICATION-001 (§5.1): la referencia entra al GROUP BY — dos
    -- transferencias del mismo medio y moneda con referencias DISTINTAS son
    -- DOS pagos bancarios legítimos (cada una con SU número de operación y
    -- SU fila de payment_transactions). El duplicado real (mismo método+
    -- moneda con la MISMA o sin referencia) sigue rechazado: es el bug de
    -- agregación que esta regla cerró (Fase B 2026-10-24).
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_payment_components) c
      GROUP BY lower(btrim(c->>'method')), upper(btrim(c->>'currency')), NULLIF(btrim(COALESCE(c->>'reference', '')), '')
      HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'ERR_PAYMENT_COMPONENTS_INVALID: componentes duplicados — agrupa los importes del mismo método y moneda (y misma referencia) en un solo componente [{method, currency, amount, reference?}]';
    END IF;

    -- Tasa USD de la operación (jerarquía §6.1 — misma fuente que v_server_rate)
    IF upper(COALESCE(p_sale_currency, 'CUP')) = 'USD' AND v_server_rate > 1 THEN
      v_usd_rate := v_server_rate;  -- venta USD: la tasa ya resuelta ES la tasa USD
    END IF;
    IF (v_comp_cash_usd + v_comp_transfer_usd + v_comp_zelle_usd) > 0
       AND (v_usd_rate IS NULL OR v_usd_rate <= 1) THEN
      SELECT ser.rate, 'store_exchange_rates', ser.updated_at
        INTO v_usd_rate, v_usd_rate_source, v_usd_rate_eff
        FROM public.store_exchange_rates ser
        WHERE ser.store_id = p_store_id AND ser.currency = 'USD';
      IF v_usd_rate IS NULL THEN
        SELECT er.rate, 'global_bcc_seg3', er.rate_date
          INTO v_usd_rate, v_usd_rate_source, v_usd_rate_eff
          FROM public.exchange_rates er
          WHERE er.currency = 'USD' AND er.source = 'BCC' AND er.segment = '3'
          ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
      END IF;
      IF v_usd_rate IS NULL THEN
        SELECT er.rate, 'global_' || lower(er.source), er.rate_date
          INTO v_usd_rate, v_usd_rate_source, v_usd_rate_eff
          FROM public.exchange_rates er
          WHERE er.currency = 'USD' AND er.source = 'Diviza'
          ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
      END IF;
      IF v_usd_rate IS NULL OR v_usd_rate <= 1 THEN
        RAISE EXCEPTION 'ERR_EXCHANGE_RATE_UNAVAILABLE: componentes en USD exigen tasa USD (jerarquía tienda→BCC→Diviza) — tienda %', p_store_id;
      END IF;
      IF v_usd_rate_eff < now() - INTERVAL '45 days' THEN
        RAISE EXCEPTION 'ERR_RATE_STALE: currency=USD, store=%, source=%, effective=%',
          p_store_id, v_usd_rate_source, v_usd_rate_eff;
      END IF;
    END IF;

    -- Pools canónicos DERIVADOS (autoridad servidor, fail-closed): la suma de
    -- componentes convertidos a la tasa de la operación.
    v_cash_amt := v_comp_cash_cup + v_comp_cash_usd * COALESCE(v_usd_rate, 1);
    v_transfer_amt := v_comp_transfer_cup + v_comp_transfer_usd * COALESCE(v_usd_rate, 1);
    v_zelle_amt := v_comp_zelle_usd * COALESCE(v_usd_rate, 1);
    v_components_ok := true;
  END IF;

  -- 14. Validar/setear payment split
  --     MISIÓN-FLEX (2026-10-17): con incidencias documentadas por el cliente
  --     (v_incidents) se permiten faltante/sobrepago/desglose descuadrado y
  --     se registran los importes REALMENTE recibidos. Sin incidencias el
  --     comportamiento canónico anterior queda intacto (fail-closed).
  IF v_effective_method = 'mixed' THEN
    IF abs(v_cash_amt + v_transfer_amt + v_zelle_amt - v_calculated_total) > 1.00 THEN
      IF v_incidents IS NULL THEN
        RAISE EXCEPTION 'ERR_PAYMENT_MISMATCH: cash=%, transfer=%, zelle=%, total=%',
          v_cash_amt, v_transfer_amt, v_zelle_amt, v_calculated_total;
      END IF;
      -- flexibilizado: la diferencia se documenta en nota + auditoría
    END IF;
  ELSIF v_components_ok THEN
    -- MISIÓN PAGOS MIXTOS (2026-10-24): los pools DERIVADOS de los
    -- componentes (§13.7) son la autoridad — el importe realmente recibido
    -- por moneda ya está validado contra la tasa servidor. Las sobreescritas
    -- por método (total canónico / pool del cliente) NO aplican: destruirían
    -- el desglose por moneda. La suma sigue validándose abajo (14.5/14.9/18)
    -- con las mismas reglas e incidencias MISIÓN-FLEX.
    NULL;
  ELSIF v_effective_method = 'cash' THEN
    IF v_incidents IS NOT NULL AND p_cash_amount IS NOT NULL AND p_cash_amount >= 0 THEN
      v_cash_amt := p_cash_amount;  -- lo realmente recibido (puede faltar/sobrar)
    ELSE
      v_cash_amt := v_calculated_total;
    END IF;
  ELSIF v_effective_method = 'transfer' THEN
    IF v_incidents IS NOT NULL AND p_transfer_amount IS NOT NULL AND p_transfer_amount >= 0 THEN
      v_transfer_amt := p_transfer_amount;
    ELSE
      v_transfer_amt := v_calculated_total;
    END IF;
  ELSIF v_effective_method = 'external_transfer' THEN
    IF v_incidents IS NOT NULL AND p_zelle_amount IS NOT NULL AND p_zelle_amount >= 0 THEN
      v_zelle_amt := p_zelle_amount;
    ELSE
      v_zelle_amt := v_calculated_total;
    END IF;
  END IF;

  -- 14.5 MISIÓN-FLEX: diferencia de pago + nota automática de incidencia.
  --     La nota respeta la nota manual (p_notes) SIN sobrescribirla: se
  --     antepone y la incidencia se añade en línea nueva.
  v_payment_diff := ROUND(v_cash_amt + v_transfer_amt + v_zelle_amt - v_calculated_total, 2);
  v_has_payment_incident := (v_incidents IS NOT NULL)
    AND (abs(v_payment_diff) > 0.01 OR jsonb_array_length(v_incidents) > 0);
  v_incidence_note := NULL;
  IF v_has_payment_incident THEN
    IF v_payment_diff < 0 THEN
      v_incidence_note := 'INCIDENCIA DE PAGO: venta registrada con pago insuficiente. Total: '
        || to_char(v_calculated_total, 'FM999999990.00') || ' CUP. Importe recibido: '
        || to_char(v_cash_amt + v_transfer_amt + v_zelle_amt, 'FM999999990.00')
        || ' CUP. Pendiente: ' || to_char(abs(v_payment_diff), 'FM999999990.00') || ' CUP.';
    ELSIF v_payment_diff > 0 THEN
      v_incidence_note := 'INCIDENCIA DE PAGO: sobrepago detectado. Total de venta: '
        || to_char(v_calculated_total, 'FM999999990.00') || ' CUP. Importe recibido: '
        || to_char(v_cash_amt + v_transfer_amt + v_zelle_amt, 'FM999999990.00')
        || ' CUP. Diferencia: ' || to_char(v_payment_diff, 'FM999999990.00')
        || ' CUP. Revisar el tratamiento del vuelto según los medios de pago utilizados.';
    ELSE
      v_incidence_note := 'INCIDENCIA DE PAGO: descuadre en el desglose de medios de pago. Total de venta: '
        || to_char(v_calculated_total, 'FM999999990.00') || ' CUP. El desglose por línea se conserva documentado en la venta.';
    END IF;
    v_incidence_note := v_incidence_note
      || ' Validación temporal autorizada por la configuración del sistema. ['
      || to_char(v_eff AT TIME ZONE 'America/Havana', 'YYYY-MM-DD HH24:MI')
      || ' HV] usuario=' || COALESCE(v_uid::text, 'desconocido');
  END IF;
  v_notes_final := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_notes_final IS NOT NULL AND v_incidence_note IS NOT NULL THEN
    v_notes_final := v_notes_final || E'\n' || v_incidence_note;
  ELSIF v_incidence_note IS NOT NULL THEN
    v_notes_final := v_incidence_note;
  END IF;

  -- 14.7 MISIÓN CAJA 2026-10-23 (D6): LIQUIDACIÓN DEL COBRO — vuelto por
  --      moneda, ENLAZADO a la venta. El efecto en caja sigue siendo UNO
  --      (cash_amount neto canónico): NO se crea fila de caja aparte para el
  --      vuelto (prohibido duplicar — misión §8). Validación server-side:
  --        · importes no negativos; vuelto ≤ recibido POR MONEDA;
  --        · moneda de vuelto ∈ (CUP, USD);
  --        · cobro/vuelto en USD ⇒ tasa SERVIDOR obligatoria (jerarquía de
  --          ventas, fail-closed) con fuente registrada — sin tasas ocultas;
  --        · (recibido CUP − vuelto CUP) + (recibido USD − vuelto USD)×tasa =
  --          componente cash de la venta (±0.01) ⇒ sin diferencias contables.
  --      Sin liquidación (ventas legacy/transfer/zelle) el flujo queda
  --      IDÉNTICO a v2.23.0 (columnas NULL).
  v_settlement_present := (p_cash_received_cup IS NOT NULL OR p_cash_received_usd IS NOT NULL
    OR p_change_given_cup IS NOT NULL OR p_change_given_usd IS NOT NULL);
  IF v_settlement_present THEN
    IF COALESCE(p_cash_received_cup, 0) < 0 OR COALESCE(p_cash_received_usd, 0) < 0
       OR COALESCE(p_change_given_cup, 0) < 0 OR COALESCE(p_change_given_usd, 0) < 0 THEN
      RAISE EXCEPTION 'ERR_CASH_SETTLEMENT_INVALID: los importes de la liquidación no pueden ser negativos';
    END IF;
    IF p_change_currency IS NOT NULL AND upper(btrim(p_change_currency)) NOT IN ('CUP', 'USD') THEN
      RAISE EXCEPTION 'ERR_CASH_SETTLEMENT_INVALID: moneda de vuelto no admitida (%)', p_change_currency;
    END IF;
    IF COALESCE(p_cash_received_cup, 0) + COALESCE(p_cash_received_usd, 0)
       + COALESCE(p_change_given_cup, 0) + COALESCE(p_change_given_usd, 0) > 0
       AND v_cash_amt <= 0 THEN
      RAISE EXCEPTION 'ERR_CASH_SETTLEMENT_NOT_APPLICABLE: la venta no tiene componente en efectivo';
    END IF;
    -- NOTA: NO se exige «vuelto ≤ recibido POR MONEDA»: el vuelto puede darse
    -- en una moneda NO recibida (misión §8: paga 60.000 CUP → recibe 80 USD de
    -- vuelto — el cajón USD puede quedar momentáneamente negativo si no había
    -- billetes; el LIBRO por moneda lo refleja y la ENTREGA valida contra el
    -- saldo acumulado). La restricción real es CANÓNICA y se valida abajo:
    -- recibido − vuelto (a tasa servidor) = cash de la venta ≥ 0.
    IF COALESCE(p_cash_received_usd, 0) > 0 OR COALESCE(p_change_given_usd, 0) > 0 THEN
      SELECT ser.rate, 'store_exchange_rates' INTO v_chg_rate, v_chg_rate_src
        FROM public.store_exchange_rates ser
        WHERE ser.store_id = p_store_id AND ser.currency = 'USD';
      IF v_chg_rate IS NULL THEN
        SELECT er.rate, 'global_bcc_seg3' INTO v_chg_rate, v_chg_rate_src
          FROM public.exchange_rates er
          WHERE er.currency = 'USD' AND er.source = 'BCC' AND er.segment = '3'
          ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
      END IF;
      IF v_chg_rate IS NULL THEN
        SELECT er.rate, 'global_' || lower(er.source) INTO v_chg_rate, v_chg_rate_src
          FROM public.exchange_rates er
          WHERE er.currency = 'USD' AND er.source = 'Diviza'
          ORDER BY er.rate_date DESC, er.captured_at DESC LIMIT 1;
      END IF;
      IF v_chg_rate IS NULL OR v_chg_rate <= 1 THEN
        RAISE EXCEPTION 'ERR_EXCHANGE_RATE_UNAVAILABLE: el cobro/vuelto en USD exige tasa USD de la tienda (jerarquía tienda→BCC→Diviza) — sin tasa no se completa la operación (tienda %)', p_store_id;
      END IF;
    END IF;
    v_settle_net_cup := COALESCE(p_cash_received_cup, 0) - COALESCE(p_change_given_cup, 0);
    v_settle_net_usd := COALESCE(p_cash_received_usd, 0) - COALESCE(p_change_given_usd, 0);
    IF abs((v_settle_net_cup + v_settle_net_usd * COALESCE(v_chg_rate, v_server_rate)) - v_cash_amt) > 0.01 THEN
      RAISE EXCEPTION 'ERR_CASH_SETTLEMENT_MISMATCH: la liquidación (%) no cuadra con el efectivo de la venta (%)',
        round(v_settle_net_cup + v_settle_net_usd * COALESCE(v_chg_rate, v_server_rate), 2), round(v_cash_amt, 2);
    END IF;
  END IF;

  -- 14.9 REVISIÓN FINAL v2.24.1 (F4) — bloqueo preventivo del vuelto NO
  --     registrable (cobros mixtos / sobrepagos sin liquidación). Un cobro
  --     cuyo importe recibido excede el total debido exige entregar vuelto
  --     físico. Sin liquidación (cash_received_*/change_given_*), ese vuelto
  --     no queda registrado en NINGUNA moneda y el libro sobreestima el
  --     efectivo disponible (defecto medio del escenario C de la auditoría).
  --     La venta se RECHAZA: el cajero debe (a) ajustar el desglose a
  --     importes exactos, (b) registrar el cobro con la liquidación de
  --     vuelto (identidad recibido − vuelto = cash de la venta, ya soportada
  --     para cualquier método), o (c) cobrar el faltante como incidencia —
  --     el pago insuficiente NO se toca: no exige salida física de caja.
  --     Ventas históricas: intactas (el gate solo aplica a INSERT nuevos).
  IF NOT v_settlement_present AND v_payment_diff > 0.01 THEN
    RAISE EXCEPTION 'ERR_OVERPAYMENT_UNREGISTERED_CHANGE: recibido (%) > total (%) sin liquidación de vuelto — el vuelto físico no sería registrable por el backend; ajuste el desglose o registre la liquidación',
      ROUND(v_cash_amt + v_transfer_amt + v_zelle_amt, 2), ROUND(v_calculated_total, 2);
  END IF;

  -- 15. INSERT transactions — §6.3/§4/§5.4: tasa servidor, seller = v_uid,
  --     impuestos = snapshot canónico del catálogo
  INSERT INTO public.transactions (
    id, store_id, seller_id, total_amount, status, payment_method,
    discount_type, discount_value, subtotal, tax_amount, applied_taxes,
    sale_currency, sale_exchange_rate, completed_at, idempotency_key, created_at,
    cash_amount, transfer_amount, external_transfer_amount,
    customer_id, customer_name, customer_ci,
    -- MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001:
    -- teléfono del pagador (obligatorio con transferencia; columna
    -- transactions.customer_phone existente desde 20260731000001).
    customer_phone,
    -- CLASIFICATOR-PARTIES (2026-11-04): snapshot histórico del comprador
    customer_code, customer_address,
    -- MISIÓN-FLEX: nota (manual + incidencia) e incidencias estructuradas
    notes, payment_incidents,
    -- MISIÓN CAJA 2026-10-23 (D6): liquidación del cobro (vuelto multimoneda)
    cash_received_cup, cash_received_usd, change_given_cup, change_given_usd,
    change_currency, change_exchange_rate, change_rate_source
  ) VALUES (
    v_tx_id, p_store_id, v_uid, v_calculated_total, 'completed',
    v_effective_method::public.payment_method_enum,
    p_discount_type::public.discount_type_enum, v_discount_amount,
    v_calculated_subtotal, v_calculated_tax, v_applied_taxes_canonical,
    p_sale_currency, v_server_rate, v_eff, p_idempotency_key, v_eff,
    v_cash_amt, v_transfer_amt, v_zelle_amt,
    p_customer_id, p_customer_name, p_customer_ci, p_customer_phone,
    p_customer_code, p_customer_address,
    v_notes_final, v_incidents,
    p_cash_received_cup, p_cash_received_usd, p_change_given_cup, p_change_given_usd,
    CASE WHEN v_settlement_present THEN COALESCE(upper(btrim(p_change_currency)),
      CASE WHEN COALESCE(p_change_given_usd, 0) > 0 THEN 'USD' ELSE 'CUP' END) END,
    CASE WHEN v_settlement_present AND (COALESCE(p_cash_received_usd, 0) > 0 OR COALESCE(p_change_given_usd, 0) > 0)
      THEN v_chg_rate END,
    CASE WHEN v_settlement_present AND (COALESCE(p_cash_received_usd, 0) > 0 OR COALESCE(p_change_given_usd, 0) > 0)
      THEN v_chg_rate_src END
  );

  -- 16. Segunda pasada: stock movement + transaction_items — MISMA autoridad de costo
  FOR v_item, v_ord IN SELECT t.value, t.ord
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(value, ord)
      ORDER BY (t.value->>'product_id') LOOP
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    v_variant_id := NULLIF(v_item->>'variant_id', '')::uuid;

    v_conversion_factor := 1;
    IF v_variant_id IS NOT NULL THEN
      SELECT conversion_factor INTO v_conversion_factor
        FROM public.product_variants WHERE id = v_variant_id;
      v_conversion_factor := COALESCE(v_conversion_factor, 1);
    END IF;
    v_units := v_qty * v_conversion_factor;

    v_price := NULLIF(v_item->>'price_at_sale', '')::numeric;
    IF v_price IS NULL THEN
      v_price := NULLIF(v_item->>'price', '')::numeric;
    END IF;
    IF v_price IS NULL THEN
      SELECT price INTO v_product_price FROM public.products WHERE id = v_pid AND store_id = p_store_id;
      v_price := COALESCE(v_product_price, 0);
    END IF;
    v_price := ROUND(v_price, 2);

    -- FIX-USD-CUP-RATE (2026-10-14): conversión del item a la moneda común CUP.
    -- La tasa del item (client-sent, persistida en transaction_items.exchange_rate)
    -- aplica SOLO a items no-CUP; CUP = 1 por definición. Fail-safe: tasa nula o
    -- <= 0 -> 1.0 (la venta CUP pura NO cambia; regresión cero).
    v_item_currency := COALESCE(NULLIF(v_item->>'currency', ''), 'CUP');
    IF v_item_currency = 'CUP' THEN
      v_item_rate := 1.0;
    ELSE
      v_item_rate := COALESCE(NULLIF(v_item->>'exchange_rate', '')::numeric, 1.0);
      IF v_item_rate <= 0 THEN
        v_item_rate := 1.0;
      END IF;
    END IF;

    SELECT e INTO v_snap FROM jsonb_array_elements(v_line_snapshot) AS e
      WHERE (e->>'ord')::bigint = v_ord;

    SELECT cost_average INTO v_cost
      FROM public.products
      WHERE id = v_pid AND store_id = p_store_id
      FOR UPDATE;
    -- CP-CATALOGO (2026-10-28): fallback legacy eliminado (leía el costo por id
    -- sin filtro de tienda). Fail-closed con la misma semántica del bloque 1.
    IF v_cost IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.products WHERE id = v_pid) THEN
        RAISE EXCEPTION 'ERR_STORE_MISMATCH: el producto % pertenece a otra tienda (solicitada: %)', v_pid, p_store_id;
      END IF;
      RAISE EXCEPTION 'ERR_PRODUCT_NOT_FOUND: el producto % no existe', v_pid;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_pid AND is_service = true) THEN
      PERFORM public.register_stock_movement(
        p_product_id := v_pid, p_store_id := p_store_id, p_user_id := v_uid,
        p_quantity := -v_units, p_movement_type := 'sale', p_reason := 'Venta POS v2',
        p_sale_id := v_tx_id, p_unit_cost := v_cost, p_notes := NULL,
        p_operation_date := v_eff, p_skip_access_check := TRUE
      );
    END IF;

    INSERT INTO public.transaction_items (
      transaction_id, product_id, variant_id, quantity, price_at_sale, cost_at_sale, created_at,
      cash_paid, transfer_paid, external_transfer_paid, currency, exchange_rate,
      cash_currency, transfer_currency, external_transfer_currency,
      cash_discount_type, cash_discount_value, cash_discount_currency,
      transfer_discount_type, transfer_discount_value, transfer_discount_currency,
      external_transfer_discount_type, external_transfer_discount_value, external_transfer_discount_currency,
      discount_type, discount_value, price_currency, price_at_sale_cup,
      catalog_price_at_sale, item_discount_value, item_discount_pct,
      -- CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución de pago REAL
      -- de la línea (método, moneda, importe, referencia, ajuste, tasa informativa).
      -- NULL en ausencia (históricos y ventas sin el dato — compatibilidad total).
      payment_distributions
    ) VALUES (
      v_tx_id, v_pid, v_variant_id, v_qty, v_price, v_cost, v_eff,
      COALESCE(NULLIF(v_item->>'cash_paid','')::numeric, NULL),
      COALESCE(NULLIF(v_item->>'transfer_paid','')::numeric, NULL),
      COALESCE(NULLIF(v_item->>'external_transfer_paid','')::numeric,
               NULLIF(v_item->>'zelle_paid','')::numeric, NULL),
      v_item->>'currency',
      COALESCE(NULLIF(v_item->>'exchange_rate','')::numeric, NULL),
      v_item->>'cash_currency',
      v_item->>'transfer_currency',
      COALESCE(v_item->>'external_transfer_currency', v_item->>'zelle_currency'),
      v_item->>'cash_discount_type',
      COALESCE(NULLIF(v_item->>'cash_discount_value','')::numeric, NULL),
      v_item->>'cash_discount_currency',
      v_item->>'transfer_discount_type',
      COALESCE(NULLIF(v_item->>'transfer_discount_value','')::numeric, NULL),
      v_item->>'transfer_discount_currency',
      COALESCE(v_item->>'external_transfer_discount_type', v_item->>'zelle_discount_type'),
      COALESCE(NULLIF(v_item->>'external_transfer_discount_value','')::numeric,
               NULLIF(v_item->>'zelle_discount_value','')::numeric, NULL),
      COALESCE(v_item->>'external_transfer_discount_currency', v_item->>'zelle_discount_currency'),
      p_discount_type::public.discount_type_enum,
      v_discount_amount,
      p_sale_currency,
      -- FIX-USD-CUP-RATE: precio CUP del item con SU tasa (antes v_server_rate,
      -- que es la tasa de la VENTA y es 1 en ventas CUP: un item USD quedaba
      -- registrado con su precio nativo como si fuera CUP).
      v_price * v_item_rate,
      (v_snap->>'catalog_price')::numeric,
      COALESCE((v_snap->>'discount_value')::numeric, 0),
      COALESCE((v_snap->>'discount_pct')::numeric, 0),
      -- CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución de pago REAL
      -- de esta línea, normalizada (zelle→external_transfer; referencia SOLO en
      -- filas de transferencia — §5.1; moneda en mayúsculas; tasa informativa).
      -- La estructura ya fue validada en la primera pasada (fail-closed).
      CASE
        WHEN jsonb_typeof(v_item->'payments') = 'array'
             AND jsonb_array_length(v_item->'payments') > 0
        THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'method', CASE WHEN v_comp_pay->>'method' = 'zelle' THEN 'external_transfer' ELSE v_comp_pay->>'method' END,
              'currency', UPPER(COALESCE(NULLIF(v_comp_pay->>'currency', ''), 'CUP')),
              'amount', COALESCE((v_comp_pay->>'amount')::numeric, 0),
              'reference', CASE WHEN v_comp_pay->>'reference' IS NOT NULL
                                AND btrim(v_comp_pay->>'reference') <> ''
                           THEN btrim(v_comp_pay->>'reference') END,
              'discount_type', v_comp_pay->>'discount_type',
              'discount_value', COALESCE((v_comp_pay->>'discount_value')::numeric, 0),
              'discount_currency', COALESCE(NULLIF(v_comp_pay->>'discount_currency', ''),
                                            UPPER(COALESCE(NULLIF(v_comp_pay->>'currency', ''), 'CUP'))),
              'exchange_rate', CASE WHEN COALESCE((v_comp_pay->>'exchange_rate')::numeric, 0) > 0
                               THEN (v_comp_pay->>'exchange_rate')::numeric END
            ) ORDER BY v_comp_pay_ord),
            '[]'::jsonb)
          FROM jsonb_array_elements(v_item->'payments') WITH ORDINALITY AS t_pay(v_comp_pay, v_comp_pay_ord)
        )
        ELSE NULL
      END
    );
  END LOOP;

  -- 17. payment_transactions (fuente autoritativa de pagos) — §6.3: zelle
  --     siempre con la tasa servidor
  -- MISIÓN PAGOS MIXTOS (2026-10-24): con componentes, el ledger registra
  -- UNA FILA POR COMPONENTE con su MONEDA REAL y la TASA DE LA OPERACIÓN
  -- persistida (exchange_rate de la fila USD = tasa servidor §13.7). El
  -- invariante PT011 (Σ amount_cup = total) se preserva EXACTO porque los
  -- pools del INSERT de la venta se derivaron de estos mismos componentes a
  -- esta misma tasa. Sin componentes: flujo previo (pool canónico CUP).
  IF v_components_ok THEN
    v_comp_idx := 0;
    FOR v_comp IN SELECT * FROM jsonb_array_elements(p_payment_components) LOOP
      v_comp_idx := v_comp_idx + 1;
      v_comp_method := lower(btrim(COALESCE(v_comp->>'method', '')));
      v_comp_cur := upper(btrim(COALESCE(v_comp->>'currency', '')));
      v_comp_amt := COALESCE(NULLIF(v_comp->>'amount', '')::numeric, NULL);
      -- CP-LOG-UNIFICATION-001 (§5.1): referencia de la transferencia (opcional,
      -- 400 chars máx; NULL para componentes sin referencia).
      v_comp_ref := left(NULLIF(btrim(COALESCE(v_comp->>'reference', '')), ''), 400);
      -- CP-FIN-004: normalización del heredado en el MISMO punto único que
      -- §13.7 (este bucle re-parsea v_comp_method: sin esta línea, un
      -- componente 'zelle' de cliente cachado se persistiría tal cual).
      v_comp_method := CASE WHEN v_comp_method = 'zelle' THEN 'external_transfer' ELSE v_comp_method END;
      IF v_comp_method = 'external_transfer' THEN
        -- Transf. Exterior: mismas reglas canónicas del flujo previo (riel de
        -- divisa, tasa > 1, moneda de venta USD/EUR/MLC). Código de error
        -- ERR_ZELLE_REQUIRES_RATE conservado por compatibilidad de clientes.
        IF p_sale_currency = 'CUP' OR v_usd_rate IS NULL OR v_usd_rate <= 1 THEN
          RAISE EXCEPTION 'ERR_ZELLE_REQUIRES_RATE: zelle payment requires p_sale_currency != CUP and server_exchange_rate > 1. Got: currency=%, rate=%',
            p_sale_currency, v_usd_rate USING ERRCODE = 'PT009';
        END IF;
        IF p_sale_currency NOT IN ('USD', 'EUR', 'MLC') THEN
          RAISE EXCEPTION 'ERR_INVALID_CURRENCY: p_sale_currency must be USD, EUR, or MLC. Got: %',
            p_sale_currency USING ERRCODE = 'PT004';
        END IF;
      END IF;
      IF v_comp_method = 'transfer' AND COALESCE(p_transfer_pending, false) THEN
        -- MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): transferencia
        -- PENDIENTE (cuenta por cobrar) — NO se registra como cobro (sin fila
        -- en payment_transactions ⇒ sin débito de banco en el motor de
        -- partida doble; la deuda se imputa a ACT_CXC). El importe se acumula
        -- en CUP con la MISMA tasa del componente.
        v_pending_transfer_cup := v_pending_transfer_cup
          + round(v_comp_amt * (CASE WHEN v_comp_cur = 'USD' THEN v_usd_rate ELSE 1.0 END), 2);
      ELSE
        INSERT INTO public.payment_transactions (
          store_id, ref_type, ref_id, transaction_id,
          amount, payment_method, currency, exchange_rate,
          payment_date, paid_by, idempotency_key, reference
        ) VALUES (
          p_store_id, 'sale', v_tx_id, v_tx_id,
          v_comp_amt, v_comp_method, v_comp_cur,
          CASE WHEN v_comp_cur = 'USD' THEN v_usd_rate ELSE 1.0 END,
          v_eff, v_uid,
          -- CP-LOG-UNIFICATION-001 (§5.1): índice en la clave — dos componentes
          -- del mismo medio+moneda (p. ej. dos transferencias con referencias
          -- distintas) ya no colisionan en el índice único de idempotencia.
          'pay-' || v_comp_method || '-' || v_comp_cur || '-' || v_comp_idx::text || '-' || v_tx_id::text,
          v_comp_ref
        ) RETURNING id INTO v_pt_id;
      END IF;
    END LOOP;
  ELSIF v_cash_amt > 0 THEN
    INSERT INTO public.payment_transactions (
      store_id, ref_type, ref_id, transaction_id,
      amount, payment_method, currency, exchange_rate,
      payment_date, paid_by, idempotency_key
    ) VALUES (
      p_store_id, 'sale', v_tx_id, v_tx_id,
      v_cash_amt, 'cash', 'CUP', 1.0,
      v_eff, v_uid, 'pay-cash-' || v_tx_id::text
    ) RETURNING id INTO v_pt_id;
  END IF;

  -- CP-FIN-001 (2026-11-18): el bloque legacy de TRANSFERENCIA solo aplica
    -- fuera del riel de componentes (§13.7 ya insertó la fila por componente;
    -- sin este guard la fila se DUPLICABA — mismo método, mismo ledger — y el
    -- invariante I1b (§18) reventaba con ERR_PAYMENT_INVARIANT_VIOLATED
    -- (SUM(amount_cup) duplica la parte transfer). Defecto PREEXISTENTE desde
    -- MISIÓN PAGOS MIXTOS 2026-10-24: cualquier venta con payment_components
    -- con componente transferencia (CUP o USD) fallaba; las ventas legacy sin
    -- componentes (p. ej. mixta CUP por pools del cliente) no lo tocaban.
    -- Corrección de una línea: el guard NOT v_components_ok ya usado por zelle.
  IF v_transfer_amt > 0 AND NOT v_components_ok THEN
    IF COALESCE(p_transfer_pending, false) THEN
      -- MEJORA 3.2B: transferencia legacy PENDIENTE — cuenta por cobrar (sin
      -- fila de cobro; misma regla del riel de componentes).
      v_pending_transfer_cup := v_pending_transfer_cup + round(v_transfer_amt, 2);
    ELSE
      INSERT INTO public.payment_transactions (
        store_id, ref_type, ref_id, transaction_id,
        amount, payment_method, currency, exchange_rate,
        payment_date, paid_by, idempotency_key
      ) VALUES (
        p_store_id, 'sale', v_tx_id, v_tx_id,
        v_transfer_amt, 'transfer', 'CUP', 1.0,
        v_eff, v_uid, 'pay-transfer-' || v_tx_id::text
      ) RETURNING id INTO v_pt_id;
    END IF;
  END IF;

  IF NOT v_components_ok AND v_zelle_amt > 0 THEN
    IF p_sale_currency = 'CUP' OR v_server_rate IS NULL OR v_server_rate <= 1 THEN
      RAISE EXCEPTION 'ERR_ZELLE_REQUIRES_RATE: zelle payment requires p_sale_currency != CUP and server_exchange_rate > 1. Got: currency=%, rate=%',
        p_sale_currency, v_server_rate USING ERRCODE = 'PT009';
    END IF;
    IF p_sale_currency NOT IN ('USD', 'EUR', 'MLC') THEN
      RAISE EXCEPTION 'ERR_INVALID_CURRENCY: p_sale_currency must be USD, EUR, or MLC. Got: %',
        p_sale_currency USING ERRCODE = 'PT004';
    END IF;
    v_zelle_original_amount := v_zelle_amt / v_server_rate;
    INSERT INTO public.payment_transactions (
      store_id, ref_type, ref_id, transaction_id,
      amount, payment_method, currency, exchange_rate,
      payment_date, paid_by, idempotency_key
    ) VALUES (
      p_store_id, 'sale', v_tx_id, v_tx_id,
      v_zelle_original_amount, 'external_transfer', p_sale_currency, v_server_rate,
      v_eff, v_uid, 'pay-external_transfer-' || v_tx_id::text
    ) RETURNING id INTO v_pt_id;
  END IF;

  -- 18. Validación post-INSERT: I1b (POS exige pago completo) — sin cambio
  SELECT COALESCE(SUM(amount_cup), 0) INTO v_sum_payments
    FROM public.payment_transactions WHERE transaction_id = v_tx_id;

  IF ABS((v_sum_payments + v_pending_transfer_cup) - v_calculated_total) > 0.01 THEN
    IF v_incidents IS NULL THEN
      RAISE EXCEPTION 'ERR_PAYMENT_INVARIANT_VIOLATED: SUM(amount_cup)=% (+ pendiente %) != total_amount=% (POS requires full payment)',
        v_sum_payments, v_pending_transfer_cup, v_calculated_total USING ERRCODE = 'PT011';
    END IF;
    -- R-11 (CP-BRA-REMEDIATION-001): la puerta solo abre si una incidencia
    -- EXPLICA la diferencia real (|difference_cup - (pagado - total)| <= 0.01).
    -- Antes, un array no vacío arbitrario desactivaba PT011 por completo:
    -- venta 'completed' con ledger descuadrado sin causa verificable
    -- (evidencia producción: 3 ventas con Σpagos != total, R-11).
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_incidents) i
      WHERE abs((i->>'difference_cup')::numeric - ((v_sum_payments + v_pending_transfer_cup) - v_calculated_total)) <= 0.01
    ) THEN
      RAISE EXCEPTION 'ERR_INCIDENT_DOES_NOT_EXPLAIN_DIFFERENCE: Σpagos=% (+ pendiente %) != total=% y ninguna incidencia declara esa diferencia (Σdifference_cup declaradas: %)',
        v_sum_payments, v_pending_transfer_cup, v_calculated_total,
        (SELECT COALESCE(SUM((i->>'difference_cup')::numeric), 0) FROM jsonb_array_elements(v_incidents) i);
    END IF;
    -- MISIÓN-FLEX: venta con incidencia de pago documentada — la diferencia
    -- entre lo recibido y el total queda registrada en notes +
    -- payment_incidents + evento SALE_PAYMENT_INCIDENT (trazabilidad).
  END IF;

  -- 18.5 MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): estado de cobro de la
  --      venta. Con transferencia pendiente (cuenta por cobrar) la venta NO
  --      queda 'paid': payment_status refleja lo EFECTIVAMENTE cobrado y
  --      paid_amount acumula los cobros (en CUP). El trigger
  --      update_payment_status (rama 'sale') recalcula ambos con cada cobro
  --      posterior desde Cuentas por Cobrar — MISMO mecanismo documental que
  --      receipts/servicios/OT. Las ventas históricas (sin pendiente) quedan
  --      'paid' con paid_amount = Σpagos, idéntico a su semántica vigente.
  UPDATE public.transactions SET
    payment_status = CASE
      WHEN v_sum_payments >= v_calculated_total - 0.01 THEN 'paid'
      WHEN v_sum_payments > 0 THEN 'partial'
      ELSE 'unpaid'
    END,
    paid_amount = ROUND(v_sum_payments, 2)
  WHERE id = v_tx_id;

  -- 19. Cerrar el registro de idempotencia con el resultado definitivo
  --     (patrón V2.26: el retry posterior lee el resultado del registry)
  IF p_idempotency_key IS NOT NULL THEN
    UPDATE public.idempotency_registry
      SET result = jsonb_build_object('status', 'success', 'transaction_id', v_tx_id)
      WHERE idempotency_key = p_idempotency_key AND operation = 'create_sale_v2';
  END IF;

  -- 20. Audit log completo — §6.2/§7: auditoría ampliada con tasa cliente/servidor
  --     (observabilidad NO autoritativa de la divergencia, D-EXR-02) y param_hash
  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
  VALUES ('CREATE_SALE_V2', 'transactions', v_tx_id, p_store_id, v_uid,
    jsonb_build_object(
      'total_amount', v_calculated_total,
      'subtotal', v_calculated_subtotal,
      'discount_amount', v_discount_amount,
      'discount_pct', v_effective_discount_pct,
      'catalog_subtotal', v_catalog_subtotal,
      'item_discount_total', v_item_discount_total,
      'item_discount_pct', v_item_discount_pct,
      'max_line_discount_pct', v_max_line_pct,
      'tax_amount', v_calculated_tax,
      'payment_method', v_effective_method,
      'cash_amount', v_cash_amt, 'transfer_amount', v_transfer_amt, 'zelle_amount', v_zelle_amt,
      'customer_id', p_customer_id,
      'supervisor_id', p_supervisor_user_id,
      'discount_reason', v_reason,
      'supervisor_path', v_supervisor_path,
      'supervisor_token_jti', CASE WHEN v_supervisor_path = 'token' THEN btrim(p_supervisor_token_jti) END,
      'lines', v_line_snapshot,
      'item_count', jsonb_array_length(p_items),
      'v2_checkout', true,
      'payment_transactions_created', true,
      'cogs_authority', 'server_side_wac_df02',
      'policy_version', 'E-SEC-FINAL',
      -- H0-R §6.2 (D-EXR-02): trazabilidad no-autoritativa de la tasa
      'client_rate', v_client_rate,
      'server_rate', v_server_rate,
      'rate_source', v_rate_source,
      'rate_authority', 'server_side_h0r_d_exr',
      -- H0-R §7: identidad de idempotencia auditada
      'idempotency_param_hash', v_param_hash,
      -- H0-R §5.4: autoridad fiscal del snapshot
      'tax_authority', 'tax_configurations_server_side',
      -- MISIÓN-FLEX (2026-10-17): incidencias de pago y nota de la venta
      'has_payment_incident', v_has_payment_incident,
      'payment_diff_cup', v_payment_diff,
      'payment_incidents', COALESCE(v_incidents, '[]'::jsonb),
      'sale_notes', v_notes_final,
      -- MISIÓN CAJA 2026-10-23 (D6): liquidación del cobro auditada
      'cash_settlement_present', v_settlement_present,
      'cash_received_cup', p_cash_received_cup,
      'cash_received_usd', p_cash_received_usd,
      'change_given_cup', p_change_given_cup,
      'change_given_usd', p_change_given_usd,
      'change_rate', v_chg_rate,
      'change_rate_source', v_chg_rate_src,
      -- MISIÓN PAGOS MIXTOS (2026-10-24): desglose por moneda auditado
      'payment_components', COALESCE(p_payment_components, 'null'::jsonb),
      -- CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 3/4): CI presente (sin PII
      -- en el log: solo la bandera) y líneas con distribución persistida
      'customer_ci_present', COALESCE(p_customer_ci IS NOT NULL, false),
      'items_with_payment_distributions', (
        SELECT count(*) FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) it_pay
        WHERE jsonb_typeof(it_pay->'payments') = 'array'
          AND jsonb_array_length(it_pay->'payments') > 0),
      'usd_operation_rate', v_usd_rate,
      'usd_operation_rate_source', v_usd_rate_source,
      -- MEJORA 3.2B: modalidad de la transferencia y porción en cuenta por cobrar
      'transfer_pending', COALESCE(p_transfer_pending, false),
      'pending_receivable_cup', ROUND(v_pending_transfer_cup, 2),
      'sale_payment_status', CASE
        WHEN v_sum_payments >= v_calculated_total - 0.01 THEN 'paid'
        WHEN v_sum_payments > 0 THEN 'partial'
        ELSE 'unpaid'
      END
    ));

  -- 20.5 MISIÓN-FLEX: evento de auditoría dedicado por venta con incidencia
  --     de pago (visible y filtrable en Inicio → OPERACIÓN → Auditoría).
  --     Vive en la MISMA transacción de la venta: sin duplicados en reintentos
  --     (idempotencia §5) y jamás se registra si la venta no se persiste.
  IF v_has_payment_incident THEN
    INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
    VALUES ('SALE_PAYMENT_INCIDENT', 'transactions', v_tx_id, p_store_id, v_uid,
      jsonb_build_object(
        'transaction_id', v_tx_id,
        'total_amount', v_calculated_total,
        'received_amount_cup', ROUND(v_cash_amt + v_transfer_amt + v_zelle_amt, 2),
        'difference_cup', v_payment_diff,
        'incidents', v_incidents,
        'note', v_notes_final,
        'payment_method', v_effective_method,
        'flexibilization', 'temporal_payment_validation',
        'policy_version', 'MISION-FLEX-2026-10-17'
      ));
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'transaction_id', v_tx_id,
    'calculated_total', v_calculated_total,
    'calculated_subtotal', v_calculated_subtotal,
    'calculated_tax', v_calculated_tax,
    'discount_amount', v_discount_amount
  );
END $function$;
COMMENT ON FUNCTION public.create_sale_v2 IS 'Camino único de venta POS. §5.1 CP-LOG-UNIFICATION: payment_components acepta reference por componente (número de transferencia) y se persiste en payment_transactions.reference; clave de componente con índice; duplicados agrupados por (método, moneda, referencia). CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001: items[].payments (distribución de pago REAL por línea, validada fail-closed) se persiste en transaction_items.payment_distributions; p_customer_ci persiste transactions.customer_ci; ambos forman parte del hash de idempotencia. MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001: p_customer_phone persiste transactions.customer_phone y — junto a la referencia por fila (§5.1) — la puerta ERR_TRANSFER_IDENTITY_REQUIRED exige nombre, carné de identidad y teléfono del pagador en toda venta con transferencia por canal canónico (filas por línea o componentes; el flujo legado del Catálogo sin filas ni componentes no se toca).';

-- ============================================================================
-- ACLs — reconciliación tras el DROP (patrón 20261106100000_cp_contract_
-- surface_reconcile.sql): ejecución solo para authenticated/service_role.
-- ============================================================================

COMMENT ON FUNCTION public.create_sale_v2 IS 'Camino único de venta POS. §5.1 CP-LOG-UNIFICATION: payment_components acepta reference por componente (número de transferencia) y se persiste en payment_transactions.reference; clave de componente con índice; duplicados agrupados por (método, moneda, referencia). CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001: items[].payments (distribución de pago REAL por línea, validada fail-closed) se persiste en transaction_items.payment_distributions; p_customer_ci persiste transactions.customer_ci; ambos forman parte del hash de idempotencia. CP-BRA-REMEDIATION-001 (R-11): payment_incidents validado server-side (estructura tipada + coherencia aritmética + cobertura del descuadre real — ERR_INCIDENT_*). MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001: p_customer_phone persiste transactions.customer_phone y — junto a la referencia por fila (§5.1) — la puerta ERR_TRANSFER_IDENTITY_REQUIRED exige nombre, carné de identidad y teléfono del pagador en toda venta con transferencia por canal canónico (filas por línea o componentes; el flujo legado del Catálogo sin filas ni componentes no se toca).';

REVOKE ALL ON FUNCTION public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sale_v2(uuid,uuid,jsonb,text,text,numeric,jsonb,numeric,numeric,numeric,numeric,numeric,numeric,text,numeric,uuid,text,uuid,text,timestamp with time zone,uuid,text,jsonb,text,text,jsonb,numeric,numeric,numeric,numeric,text,jsonb,text,text,text,text,boolean) TO authenticated, service_role;



COMMIT;

-- ═══ Re-emisión §3: update_payment_status con rama 'sale' ═══

BEGIN;

CREATE OR REPLACE FUNCTION public.update_payment_status()
RETURNS TRIGGER AS $$
DECLARE
  v_ref_type TEXT := COALESCE(NEW.ref_type, OLD.ref_type);
  v_ref_id UUID := COALESCE(NEW.ref_id, OLD.ref_id);
  v_total NUMERIC;
  v_paid NUMERIC;
  v_method TEXT;
  v_status TEXT;
  v_doc_status TEXT;
  -- MEJORA 3.2B: rama 'sale' (moneda/tasa del documento de venta).
  v_cur_doc TEXT;
  v_rate_doc NUMERIC;
BEGIN
  IF v_ref_type = 'receipt' THEN
    SELECT total_cost INTO v_total FROM receipts WHERE id = v_ref_id;
    -- CP-OPS-ENERVIDA: las contra-filas (direction='reversal') RESTAN del
    -- saldo pagado — la obligación queda restablecida por el importe revertido.
    SELECT COALESCE(SUM(
             CASE WHEN COALESCE(direction, 'in') = 'reversal' THEN -amount_cup
                  ELSE amount_cup END), 0) INTO v_paid
    FROM payment_transactions
    WHERE ref_type = 'receipt' AND ref_id = v_ref_id;

    v_status := CASE
      WHEN v_paid >= v_total THEN 'paid'
      WHEN v_paid > 0 THEN 'partial'
      ELSE 'unpaid'
    END;
    v_method := CASE WHEN v_status = 'paid' THEN
      (SELECT payment_method FROM payment_transactions
       WHERE ref_type = 'receipt' AND ref_id = v_ref_id
         AND COALESCE(direction, 'in') <> 'reversal'
       ORDER BY payment_date DESC LIMIT 1)
    ELSE NULL END;

    UPDATE receipts SET
      paid_amount = v_paid,
      payment_status = v_status,
      payment_method = v_method,
      paid_at = CASE WHEN v_status = 'paid' THEN now() ELSE NULL END
    WHERE id = v_ref_id;

  ELSIF v_ref_type = 'service' THEN
    SELECT total_amount INTO v_total FROM received_services WHERE id = v_ref_id;
    SELECT COALESCE(SUM(
             CASE WHEN COALESCE(direction, 'in') = 'reversal' THEN -amount_cup
                  ELSE amount_cup END), 0) INTO v_paid
    FROM payment_transactions
    WHERE ref_type = 'service' AND ref_id = v_ref_id;

    v_status := CASE
      WHEN v_paid >= v_total THEN 'paid'
      WHEN v_paid > 0 THEN 'partial'
      ELSE 'unpaid'
    END;
    v_method := CASE WHEN v_status = 'paid' THEN
      (SELECT payment_method FROM payment_transactions
       WHERE ref_type = 'service' AND ref_id = v_ref_id
         AND COALESCE(direction, 'in') <> 'reversal'
       ORDER BY payment_date DESC LIMIT 1)
    ELSE NULL END;

    UPDATE received_services SET
      paid_amount = v_paid,
      payment_status = v_status,
      payment_method = v_method,
      paid_at = CASE WHEN v_status = 'paid' THEN now() ELSE NULL END
    WHERE id = v_ref_id;

  ELSIF v_ref_type IN ('production_order', 'work') THEN
    -- R-01 (CP-BRA-REMEDIATION-001): rama restaurada. La OT anulada no
    -- actualiza saldos (semántica de 20261113120800 para cancelled|voided;
    -- 'cancelled' no existe en el CHECK vigente, solo 'voided').
    SELECT status, budget_total INTO v_doc_status, v_total
    FROM production_orders WHERE id = v_ref_id;
    IF v_doc_status = 'voided' THEN
      RETURN COALESCE(NEW, OLD);
    END IF;

    -- Neteo de contra-filas: misma semántica que receipt|service (§2 de
    -- 20261124120000). Los pagos OT no tienen hoy vía de reversión
    -- (FIN-013), pero el neteo hace la rama correcta por construcción.
    SELECT COALESCE(SUM(
             CASE WHEN COALESCE(direction, 'in') = 'reversal' THEN -amount_cup
                  ELSE amount_cup END), 0) INTO v_paid
    FROM payment_transactions
    WHERE ref_type IN ('production_order', 'work') AND ref_id = v_ref_id;

    v_status := CASE
      WHEN v_paid >= v_total THEN 'paid'
      WHEN v_paid > 0 THEN 'partial'
      ELSE 'unpaid'
    END;
    v_method := CASE WHEN v_status = 'paid' THEN
      (SELECT payment_method FROM payment_transactions
       WHERE ref_type IN ('production_order', 'work') AND ref_id = v_ref_id
         AND COALESCE(direction, 'in') <> 'reversal'
       ORDER BY payment_date DESC LIMIT 1)
    ELSE NULL END;

    UPDATE production_orders SET
      paid_amount = v_paid,
      payment_status = v_status,
      payment_method = v_method,
      paid_at = CASE WHEN v_status = 'paid' THEN now() ELSE NULL END
    WHERE id = v_ref_id;
  ELSIF v_ref_type = 'sale' THEN
    -- MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): ventas con cuenta por
    -- cobrar (transferencia pendiente). MISMO mecanismo que receipts/servicios
    -- /OT: los cobros posteriores (payment_transactions ref_type='sale',
    -- insertados por register_sale_receivable_payment o por reversiones)
    -- recalculan paid_amount/payment_status de la venta. El total de
    -- referencia es el equivalente en CUP (moneda del documento × tasa).
    SELECT total_amount, sale_currency, sale_exchange_rate, status
      INTO v_total, v_cur_doc, v_rate_doc, v_doc_status
    FROM transactions WHERE id = v_ref_id;
    -- Venta anulada: no se actualizan saldos (espejo de la rama OT voided).
    IF v_doc_status = 'voided' THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    v_total := round(CASE
      WHEN COALESCE(v_cur_doc, 'CUP') = 'CUP' OR COALESCE(v_rate_doc, 0) <= 0
      THEN COALESCE(v_total, 0)
      ELSE COALESCE(v_total, 0) * v_rate_doc END, 2);

    SELECT COALESCE(SUM(
             CASE WHEN COALESCE(direction, 'in') = 'reversal' THEN -amount_cup
                  ELSE amount_cup END), 0) INTO v_paid
    FROM payment_transactions
    WHERE ref_type = 'sale' AND ref_id = v_ref_id;

    v_status := CASE
      WHEN v_paid >= v_total - 0.01 THEN 'paid'
      WHEN v_paid > 0 THEN 'partial'
      ELSE 'unpaid'
    END;

    -- transactions solo persiste paid_amount/payment_status (mínimo pie para
    -- el mecanismo de Cuentas por Cobrar; el detalle por método vive en el
    -- ledger payment_transactions y en el motor de partida doble).
    UPDATE transactions SET
      paid_amount = ROUND(v_paid, 2),
      payment_status = v_status
    WHERE id = v_ref_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;


COMMIT;

-- ───────────────────────────────────────────────────────────────────────────
-- 4. register_sale_receivable_payment — cobro posterior de la venta a cuenta
--    (desde Cuentas por Cobrar). Valida: venta con saldo, lock FOR UPDATE,
--    acceso a la tienda, importe > 0. Inserta el pago real
--    (payment_transactions ref_type='sale' → el trigger update_payment_status
--    rama 'sale' recalcula los saldos) y CONTABILIZA el asiento del cobro
--    (evento 'pago' del motor: Dr cuenta financiera canónica / Cr ACT_CXC).
-- ───────────────────────────────────────────────────────────────────────────
BEGIN;

CREATE OR REPLACE FUNCTION public.register_sale_receivable_payment(
  p_transaction_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_currency text DEFAULT 'CUP',
  p_exchange_rate numeric DEFAULT 1.0,
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_payment_date timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'public'
AS $function$
DECLARE
  v_caller uuid := CASE
    WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid())
    ELSE auth.uid()
  END;
  v_tx public.transactions%ROWTYPE;
  v_total_cup numeric;
  v_paid numeric;
  v_balance numeric;
  v_pt_id uuid;
  v_existing jsonb;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'ERR_UNAUTHENTICATED'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'ERR_INVALID_AMOUNT'; END IF;
  IF COALESCE(btrim(p_payment_method), '') NOT IN ('cash', 'transfer', 'zelle', 'external_transfer') THEN
    RAISE EXCEPTION 'ERR_INVALID_METHOD: %', COALESCE(btrim(p_payment_method), '');
  END IF;

  -- Lock de fila: cobros/anulación concurrentes → exactamente uno procede.
  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ERR_SALE_NOT_FOUND'; END IF;
  IF v_tx.status = 'voided' THEN
    RAISE EXCEPTION 'ERR_SALE_VOIDED: la venta está anulada — no admite cobros';
  END IF;
  IF v_caller IS NULL OR NOT public.has_store_access_as(v_caller, v_tx.store_id) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- Total de referencia en CUP (misma fórmula del motor) y saldo pendiente.
  v_total_cup := round(CASE
    WHEN COALESCE(v_tx.sale_currency, 'CUP') = 'CUP' OR COALESCE(v_tx.sale_exchange_rate, 0) <= 0
    THEN COALESCE(v_tx.total_amount, 0)
    ELSE COALESCE(v_tx.total_amount, 0) * v_tx.sale_exchange_rate END, 2);
  SELECT COALESCE(SUM(
           CASE WHEN COALESCE(direction, 'in') = 'reversal' THEN -amount_cup
                ELSE amount_cup END), 0) INTO v_paid
  FROM public.payment_transactions
  WHERE ref_type = 'sale' AND ref_id = p_transaction_id;
  v_balance := round(v_total_cup - v_paid, 2);

  IF v_balance <= 0.01 THEN
    RAISE EXCEPTION 'ERR_SALE_ALREADY_PAID: la venta no tiene saldo pendiente (estado de cobro: %)', COALESCE(v_tx.payment_status, 'paid');
  END IF;
  IF p_amount > v_balance + 0.01 THEN
    RAISE EXCEPTION 'ERR_OVERPAYMENT: el cobro (%) excede el saldo pendiente (%)', p_amount, v_balance;
  END IF;

  -- Idempotencia por clave explícita (reintento seguro del mismo cobro).
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT result INTO v_existing FROM public.idempotency_registry
    WHERE idempotency_key = p_idempotency_key AND operation = 'sale_receivable_payment';
    IF v_existing IS NOT NULL THEN RETURN v_existing; END IF;
  END IF;

  INSERT INTO public.payment_transactions (
    store_id, ref_type, ref_id, transaction_id,
    amount, payment_method, currency, exchange_rate,
    payment_date, paid_by, idempotency_key, reference, notes
  ) VALUES (
    v_tx.store_id, 'sale', v_transaction_id, v_transaction_id,
    p_amount, COALESCE(btrim(p_payment_method), 'cash'), COALESCE(upper(btrim(p_currency)), 'CUP'),
    CASE WHEN COALESCE(upper(btrim(p_currency)), 'CUP') = 'CUP' THEN 1.0 ELSE COALESCE(NULLIF(p_exchange_rate, 0), 1.0) END,
    COALESCE(p_payment_date, now()), v_caller,
    CASE WHEN p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> ''
         THEN btrim(p_idempotency_key) END,
    left(NULLIF(btrim(COALESCE(p_reference, '')), ''), 400),
    left(NULLIF(btrim(COALESCE(p_notes, '')), ''), 500)
  ) RETURNING id INTO v_pt_id;
  -- El trigger update_payment_status (rama 'sale') recalcula
  -- paid_amount/payment_status de la venta con el cobro insertado.

  -- Asiento del cobro: evento 'pago' del motor (Dr cuenta financiera canónica
  -- medio×moneda / Cr ACT_CXC) — idempotente por (doc, evento, payment_ref).
  PERFORM public.fin_post_document_safe('VENTA', v_transaction_id, 'pago', v_pt_id, v_caller);

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    PERFORM public.register_idempotency(
      btrim(p_idempotency_key), 'sale_receivable_payment', v_pt_id, md5(p_transaction_id::text || '|' || p_amount::text || '|' || p_payment_method),
      jsonb_build_object('status', 'success', 'payment_id', v_pt_id, 'transaction_id', v_transaction_id));
  END IF;

  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
  VALUES ('SALE_RECEIVABLE_PAYMENT', 'transactions', v_transaction_id, v_tx.store_id, v_caller,
    jsonb_build_object('invoice_number', v_tx.invoice_number,
      'amount_cup', p_amount, 'method', COALESCE(btrim(p_payment_method), 'cash'),
      'currency', COALESCE(upper(btrim(p_currency)), 'CUP'),
      'paid_before_cup', v_paid, 'balance_before_cup', v_balance,
      'payment_transaction_id', v_pt_id,
      'reference', left(NULLIF(btrim(COALESCE(p_reference, '')), ''), 400)));

  RETURN jsonb_build_object('status', 'success', 'payment_id', v_pt_id,
    'transaction_id', v_transaction_id, 'invoice_number', v_tx.invoice_number,
    'amount_cup', p_amount, 'paid_before_cup', v_paid, 'balance_before_cup', v_balance,
    'sale_payment_status', CASE WHEN v_paid + p_amount >= v_total_cup - 0.01 THEN 'paid' ELSE 'partial' END);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.register_sale_receivable_payment(uuid, numeric, text, text, numeric, text, text, text, uuid, timestamp with time zone) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.register_sale_receivable_payment(uuid, numeric, text, text, numeric, text, text, text, uuid, timestamp with time zone) FROM PUBLIC, anon;

COMMENT ON FUNCTION public.register_sale_receivable_payment(uuid, numeric, text, text, numeric, text, text, text, uuid, timestamp with time zone) IS
'TRUST BOUNDARY: p_user_id DEBE venir del JWT (session.user.id), NUNCA del body. Cobra la cuenta por cobrar de una venta con transferencia pendiente: inserta el pago real (payment_transactions ref_type=sale; el trigger recalcula los saldos de la venta) y contabiliza el asiento del cobro (evento pago del motor de partida doble: Dr cuenta financiera canónica / Cr ACT_CXC). Validaciones: venta con saldo, lock FOR UPDATE, importe ≤ pendiente, has_store_access_as.';

COMMIT;

-- ═══ Re-emisión §5a: fin_compute_metrics con MEJORA 3.2B (VENTA) ═══


-- ───────────────────────────────────────────────────────────────────────────
-- 5. Motor de partida doble (ADITIVO)
--    a) fin_compute_metrics re-emisión (cuerpo CP-FIN-110 VERBATIM + MEJORA
--       3.2B en la rama VENTA: métrica cob_pendiente_cup y evento 'pago').
--    b) Regla VENTA v2 (CP-AR-001): CP-FIN-004 VERBATIM + v-cxc (ACT_CXC por
--       el pendiente del reconocimiento) + reglas de cobro (evento 'pago':
--       Dr cuenta financiera canónica medio×moneda / Cr ACT_CXC).
-- ───────────────────────────────────────────────────────────────────────────
BEGIN;

CREATE OR REPLACE FUNCTION public.fin_compute_metrics(p_doctype text, p_document_id uuid, p_event text DEFAULT 'reconocimiento'::text, p_payment_ref uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v jsonb := '{}'::jsonb;
  v_store uuid; v_docnum text; v_date date; v_status text;
  v_cur text; v_rate numeric; v_amt numeric;
  v_total_cup numeric; v_cogs numeric; v_missing int;
  v_txt text; v_num numeric;
  v_missing_txt text;
  v_id uuid; v_total_origin numeric;
  v_fb_usd_settle numeric; v_fb_settle_cup numeric;
  v_fb_usd_items numeric; v_fb_carve_cup numeric;
  v_fb_cash_amount numeric; v_fb_usd_nom numeric;
  v_fb_usd_cup numeric; v_fb_cup_cash numeric;
  v_fb_otras_cob numeric;
  v_total_cob numeric;
  -- MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): estado de cobro de la venta
  -- (cob_pendiente_cup para ventas con cuenta por cobrar).
  v_pay_status text;
  v_cob_pendiente numeric := 0;
  v_ts timestamptz;
  v_pt public.payment_transactions%ROWTYPE;
  r record;
BEGIN
  CASE p_doctype

  WHEN 'VENTA' THEN
    SELECT t.store_id, t.invoice_number, t.created_at::date, t.status,
           t.sale_currency, t.sale_exchange_rate, t.total_amount, t.id,
           t.payment_status
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_rate, v_amt, v_id,
           v_pay_status
    FROM public.transactions t WHERE t.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: transacción %', p_document_id; END IF;
    v_total_cup := round(coalesce(v_amt, 0), 2);
    v_total_origin := NULL;
    IF coalesce(v_cur, 'CUP') <> 'CUP' THEN
      SELECT coalesce(sum(ti.quantity * ti.price_at_sale), 0) INTO v_total_origin
      FROM public.transaction_items ti
      WHERE ti.transaction_id = p_document_id
        AND ti.price_currency = v_cur;
      IF coalesce(v_total_origin, 0) <= 0 THEN v_total_origin := NULL; END IF;
    END IF;
    SELECT coalesce(sum(ti.quantity * coalesce(NULLIF(ti.cost_at_sale, 0), p.cost_average, 0)), 0),
           count(*) FILTER (WHERE coalesce(ti.cost_at_sale, 0) = 0)
      INTO v_cogs, v_missing
    FROM public.transaction_items ti
    LEFT JOIN public.products p ON p.id = ti.product_id
    WHERE ti.transaction_id = p_document_id;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', v_cur,
      'descripcion_documento', 'Venta ' || coalesce(v_docnum, substr(v_id::text, 1, 8)),
      'total_cup', v_total_cup, 'costo_productos_cup', round(v_cogs, 2),
      'lineas_sin_costo', v_missing,
      'total_cup_origin', v_total_origin,
      'tasa_documento', CASE WHEN coalesce(v_cur, 'CUP') <> 'CUP' AND coalesce(v_rate, 0) > 0
                             THEN v_rate ELSE NULL END,
      'cob_cash_cup', 0, 'cob_cash_usd_cup', 0,
      'cob_transfer_cup', 0, 'cob_transfer_usd_cup', 0,
      'cob_zelle_usd_cup', 0, 'cob_external_transfer_usd_cup', 0);
    FOR r IN
      SELECT pt.payment_method AS metodo, pt.currency AS moneda, sum(pt.amount_cup) AS cup,
             sum(pt.amount) FILTER (WHERE pt.currency <> 'CUP') AS origin
      FROM public.payment_transactions pt
      WHERE pt.ref_type = 'sale' AND pt.ref_id = p_document_id
        AND coalesce(pt.direction, 'in') = 'in'
      GROUP BY 1, 2
    LOOP
      v := jsonb_set(v, ARRAY['cob_' || r.metodo ||
                     CASE WHEN lower(coalesce(r.moneda, 'cup')) = 'cup' THEN ''
                          ELSE '_' || lower(r.moneda) END || '_cup'],
                     to_jsonb(round(coalesce(r.cup, 0), 2)));
      IF lower(coalesce(r.moneda, 'cup')) <> 'cup' AND coalesce(r.origin, 0) > 0 THEN
        v := jsonb_set(v, ARRAY['cob_' || r.metodo || '_' || lower(r.moneda) || '_cup_origin'],
                       to_jsonb(round(r.origin, 2)));
      END IF;
    END LOOP;

    -- CP-FIN-110 (riel-primacía): el fallback settlement/carve SOLO se aplica
    -- cuando la venta NO tiene NINGÚN cobro de efectivo registrado en el riel de
    -- pagos (payment_transactions). Si el riel registró el cobro (en la moneda
    -- que sea), el riel es la fuente operacional canónica y el motor lo replica.
    -- Restaura el mandato CP-FIN-002 (RECT-MON): la moneda del cobro es la del
    -- riel corregido, no la de los campos de liquidación legacy.
    IF coalesce((v ->> 'cob_cash_cup')::numeric, 0) = 0
       AND coalesce((v ->> 'cob_cash_usd_cup')::numeric, 0) = 0
       AND coalesce((v ->> 'cob_cash_eur_cup')::numeric, 0) = 0
       AND coalesce((v ->> 'cob_cash_mlc_cup')::numeric, 0) = 0 THEN
      SELECT coalesce(t.cash_received_usd, 0) - coalesce(t.change_given_usd, 0),
             coalesce(t.cash_received_cup, 0) - coalesce(t.change_given_cup, 0),
             coalesce(t.cash_amount, 0)
        INTO v_fb_usd_settle, v_fb_settle_cup, v_fb_cash_amount
      FROM public.transactions t WHERE t.id = p_document_id;
      SELECT coalesce(sum(ti.cash_paid), 0),
             coalesce(sum(ti.cash_paid * ti.exchange_rate), 0)
        INTO v_fb_usd_items, v_fb_carve_cup
      FROM public.transaction_items ti
      WHERE ti.transaction_id = p_document_id
        AND ti.cash_currency = 'USD' AND ti.currency = 'USD'
        AND coalesce(ti.cash_paid, 0) > 0;
      -- CP-FIN-003 (hallazgo de la reconstrucción de ENERVIDA): settle CUP
      -- NEGATIVO (vuelto entregado sin recepción CUP registrada) = dato
      -- inconsistente → NO aplicar el carve; manda el pago REGISTRADO.
      IF coalesce(v_fb_usd_settle, 0) > 0 AND coalesce(v_fb_settle_cup, 0) >= 0 THEN
        v_fb_usd_nom := v_fb_usd_settle;
        v_fb_otras_cob := round(coalesce((v ->> 'cob_transfer_cup')::numeric, 0)
                              + coalesce((v ->> 'cob_transfer_usd_cup')::numeric, 0)
                              + coalesce((v ->> 'cob_zelle_usd_cup')::numeric, 0)
                              + coalesce((v ->> 'cob_external_transfer_usd_cup')::numeric, 0)
                              + coalesce((v ->> 'cob_external_transfer_eur_cup')::numeric, 0), 2);
        v_fb_usd_cup := round(v_total_cup - coalesce(v_fb_settle_cup, 0) - v_fb_otras_cob, 2);
        v_fb_cup_cash := round(coalesce(v_fb_settle_cup, 0), 2);
      ELSIF coalesce(v_fb_usd_items, 0) > 0 THEN
        v_fb_usd_nom := v_fb_usd_items;
        v_fb_usd_cup := round(coalesce(v_fb_carve_cup, 0), 2);
        v_fb_cup_cash := greatest(round(coalesce(v_fb_cash_amount, v_total_cup), 2) - v_fb_usd_cup, 0);
      END IF;
      IF coalesce(v_fb_usd_nom, 0) > 0 THEN
        v := jsonb_set(v, ARRAY['cob_cash_cup'], to_jsonb(coalesce(v_fb_cup_cash, 0)));
        v := jsonb_set(v, ARRAY['cob_cash_usd_cup'], to_jsonb(coalesce(v_fb_usd_cup, 0)));
        v := v || jsonb_build_object(
          'efectivo_fisico_usd', coalesce(v_fb_usd_nom, 0),
          'fuente_efectivo', CASE WHEN coalesce(v_fb_usd_settle, 0) > 0
                                  THEN 'settlement' ELSE 'carve_items' END);
      END IF;
    END IF;

    -- CP-FIN-003: la suma de cobros cubre TODAS las combinaciones de la regla
    -- v3 (EUR/MLC de efectivo/transferencia y zelle EUR). Sin ellas, una venta
    -- cobrada en EUR quedaba descuadrada: débitos > créditos y la línea
    -- diferencia_cobro_haber computaba 0 (hallazgo de la reconstrucción real
    -- de ENERVIDA: 23ccd04f y abab9e20).
    v_total_cob := round(coalesce((v ->> 'cob_cash_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_cash_usd_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_cash_eur_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_cash_mlc_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_transfer_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_transfer_usd_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_transfer_eur_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_transfer_mlc_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_zelle_usd_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_zelle_eur_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_external_transfer_usd_cup')::numeric, 0)
                       + coalesce((v ->> 'cob_external_transfer_eur_cup')::numeric, 0), 2);
    -- MEJORA 3.2B: venta con cuenta por cobrar (payment_status
    -- partial/unpaid) — la porción NO cobrada se imputa a ACT_CXC (regla
    -- v-cxc) en lugar de a ING_DESCUENTOS (diferencia de cobro). La
    -- diferencia de cobro clásica queda reducida por el pendiente para no
    -- duplicar la imputación.
    v_cob_pendiente := CASE
      WHEN coalesce(v_pay_status, 'paid') IN ('partial', 'unpaid')
      THEN greatest(v_total_cup - v_total_cob, 0)
      ELSE 0
    END;
    v := v || jsonb_build_object(
      'cob_total_cup', v_total_cob,
      'cob_pendiente_cup', round(v_cob_pendiente, 2),
      'diferencia_cobro_debe_cup', round(greatest(v_total_cup - v_total_cob - v_cob_pendiente, 0), 2),
      'diferencia_cobro_haber_cup', round(greatest(v_total_cob - v_total_cup, 0), 2));

    -- MEJORA 3.2B: evento 'pago' (cobro posterior de la cuenta por cobrar
    -- desde Cuentas por Cobrar) — MISMA estructura que RECEPCION: importe,
    -- medio y moneda reales del pago para que la regla resuelva la cuenta
    -- financiera canónica (medio × moneda).
    IF p_event = 'pago' AND p_payment_ref IS NOT NULL THEN
      SELECT * INTO v_pt FROM public.payment_transactions pt WHERE pt.id = p_payment_ref;
      v := jsonb_set(v, ARRAY['importe_pago_cup'], to_jsonb(round(coalesce(v_pt.amount_cup, 0), 2)))
          || jsonb_build_object(
               'metodo_pago', v_pt.payment_method,
               'moneda_pago', coalesce(v_pt.currency, 'CUP'),
               'importe_pago_cup_origin',
                 CASE WHEN coalesce(v_pt.currency, 'CUP') = 'CUP' THEN NULL
                      ELSE round(coalesce(v_pt.amount, 0), 2) END);
    END IF;

  WHEN 'DEVOLUCION_VENTA' THEN
    SELECT d.store_id, d.devolution_number, d.processed_at::date, d.status,
           d.currency, d.exchange_rate, d.total_amount
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_rate, v_amt
    FROM public.devolutions d WHERE d.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: devolución %', p_document_id; END IF;
    v_total_cup := round(coalesce(v_amt, 0), 2);
    SELECT coalesce(sum(di.quantity * coalesce(NULLIF(oti.cost_at_sale, 0), p.cost_average, 0)), 0)
      INTO v_cogs
    FROM public.devolution_items di
    JOIN public.devolutions dd ON dd.id = di.devolution_id
    LEFT JOIN public.transaction_items oti
      ON oti.transaction_id = dd.original_transaction_id AND oti.product_id = di.product_id
    LEFT JOIN public.products p ON p.id = di.product_id
    WHERE di.devolution_id = p_document_id;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', v_cur,
      'descripcion_documento', 'Devolución ' || coalesce(v_docnum, ''),
      'total_cup', v_total_cup, 'costo_devuelto_cup', round(v_cogs, 2),
      'reembolso_cash_cup', 0, 'reembolso_cash_usd_cup', 0,
      'reembolso_transfer_cup', 0, 'reembolso_transfer_usd_cup', 0,
      'reembolso_zelle_usd_cup', 0, 'reembolso_external_transfer_usd_cup', 0,
      'store_credit_cup', 0);
    FOR r IN
      SELECT pt.payment_method AS metodo, pt.currency AS moneda, sum(pt.amount_cup) AS cup
      FROM public.payment_transactions pt
      WHERE pt.ref_type = 'devolution' AND pt.ref_id = p_document_id
        AND pt.direction = 'refund'
      GROUP BY 1, 2
    LOOP
      v := jsonb_set(v, ARRAY['reembolso_' || r.metodo ||
                     CASE WHEN lower(coalesce(r.moneda, 'cup')) = 'cup' THEN ''
                          ELSE '_' || lower(r.moneda) END || '_cup'],
                     to_jsonb(round(coalesce(r.cup, 0), 2)));
    END LOOP;
    SELECT coalesce(sum(scl.amount), 0)
      INTO v_amt
    FROM public.store_credit_ledger scl WHERE scl.devolution_id = p_document_id;
    v := jsonb_set(v, ARRAY['store_credit_cup'], to_jsonb(round(v_amt, 2)));

  WHEN 'RECEPCION' THEN
    SELECT rc.store_id, rc.document_number, rc.reception_date::date, rc.status
      INTO v_store, v_docnum, v_date, v_status
    FROM public.receipts rc WHERE rc.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: recepción %', p_document_id; END IF;
    SELECT coalesce(sum(ri.quantity * ri.unit_cost
                 * coalesce(NULLIF(ri.tasa_cambio_recepcion, 0), 1)), 0) INTO v_total_cup
    FROM public.receipt_items ri WHERE ri.receipt_id = p_document_id;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', 'CUP',
      'descripcion_documento', 'Entrada de almacén ' || coalesce(v_docnum, ''),
      'total_cup', round(v_total_cup, 2), 'importe_pago_cup', 0, 'metodo_pago', '',
      'pendiente_cup', 0);
    SELECT coalesce(sum(pt.amount_cup), 0) INTO v_amt
    FROM public.payment_transactions pt
    WHERE pt.ref_type = 'receipt' AND pt.ref_id = p_document_id
      AND coalesce(pt.direction, 'in') = 'in';
    v := jsonb_set(v, ARRAY['pendiente_cup'], to_jsonb(round(v_total_cup - v_amt, 2)));
    IF p_event = 'pago' AND p_payment_ref IS NOT NULL THEN
      SELECT * INTO v_pt FROM public.payment_transactions pt WHERE pt.id = p_payment_ref;
      -- CP-FIN-003 (anexo §2): el pago expone MEDIO y MONEDA reales + nominal
      -- original, para que la regla resuelva la cuenta canónica
      -- (medio × moneda) y el movimiento conserve el importe entregado.
      v := jsonb_set(v, ARRAY['importe_pago_cup'], to_jsonb(round(coalesce(v_pt.amount_cup, 0), 2)))
          || jsonb_build_object(
               'metodo_pago', v_pt.payment_method,
               'moneda_pago', coalesce(v_pt.currency, 'CUP'),
               'importe_pago_cup_origin',
                 CASE WHEN coalesce(v_pt.currency, 'CUP') = 'CUP' THEN NULL
                      ELSE round(coalesce(v_pt.amount, 0), 2) END);
    END IF;

  WHEN 'SERVICIO_RECIBIDO' THEN
    SELECT s.store_id, s.service_number, s.service_date, s.status,
           s.currency, s.exchange_rate, s.total_amount
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_rate, v_amt
    FROM public.received_services s WHERE s.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: servicio %', p_document_id; END IF;
    v_total_cup := round(CASE WHEN v_cur = 'CUP' OR coalesce(v_rate, 0) <= 0
                              THEN coalesce(v_amt, 0) ELSE v_amt * v_rate END, 2);
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', v_cur,
      'descripcion_documento', 'Servicio recibido ' || coalesce(v_docnum, ''),
      'total_cup', v_total_cup, 'importe_pago_cup', 0, 'metodo_pago', '',
      'pendiente_cup', 0);
    SELECT coalesce(sum(pt.amount_cup), 0) INTO v_amt
    FROM public.payment_transactions pt
    WHERE pt.ref_type = 'service' AND pt.ref_id = p_document_id
      AND coalesce(pt.direction, 'in') = 'in';
    v := jsonb_set(v, ARRAY['pendiente_cup'], to_jsonb(round(v_total_cup - v_amt, 2)));
    IF p_event = 'pago' AND p_payment_ref IS NOT NULL THEN
      SELECT * INTO v_pt FROM public.payment_transactions pt WHERE pt.id = p_payment_ref;
      v := jsonb_set(v, ARRAY['importe_pago_cup'], to_jsonb(round(coalesce(v_pt.amount_cup, 0), 2)))
          || jsonb_build_object(
               'metodo_pago', v_pt.payment_method,
               'moneda_pago', coalesce(v_pt.currency, 'CUP'),
               'importe_pago_cup_origin',
                 CASE WHEN coalesce(v_pt.currency, 'CUP') = 'CUP' THEN NULL
                      ELSE round(coalesce(v_pt.amount, 0), 2) END);
    END IF;

  WHEN 'VALE_SALIDA' THEN
    SELECT i.store_id, i.slip_number, i.created_at::date, i.status, i.total_cost
      INTO v_store, v_docnum, v_date, v_status, v_total_cup
    FROM public.issue_slips i WHERE i.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: vale %', p_document_id; END IF;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', 'CUP',
      'descripcion_documento', 'Vale de salida ' || coalesce(v_docnum, ''),
      'costo_cup', round(coalesce(v_total_cup, 0), 2));

  WHEN 'AJUSTE_INVENTARIO' THEN
    SELECT a.store_id, a.id::text, a.confirmed_at::date, a.status, a.reason, a.confirmed_at
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_ts
    FROM public.inventory_adjustments a WHERE a.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: ajuste %', p_document_id; END IF;
    SELECT
      coalesce(sum((-i.difference) * coalesce(NULLIF(w.wac, 0), p.cost_average, 0))
                 FILTER (WHERE i.difference < 0), 0),
      coalesce(sum(i.difference * coalesce(NULLIF(w.wac, 0), p.cost_average, 0))
                 FILTER (WHERE i.difference > 0), 0)
      INTO v_cogs, v_total_cup
    FROM public.inventory_adjustment_items i
    JOIN public.products p ON p.id = i.product_id
    LEFT JOIN LATERAL (
      SELECT wcl.wac_after AS wac FROM public.wac_change_log wcl
      WHERE wcl.product_id = i.product_id AND wcl.store_id = v_store
        AND wcl.created_at <= v_ts
      ORDER BY wcl.created_at DESC LIMIT 1
    ) w ON true
    WHERE i.adjustment_id = p_document_id;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', 'CUP',
      'descripcion_documento', 'Ajuste de inventario (' || coalesce(v_cur, '') || ')',
      'valor_faltante_cup', round(v_cogs, 2), 'valor_sobrante_cup', round(v_total_cup, 2),
      'motivo', v_cur);

  WHEN 'COMISION' THEN
    SELECT c.store_id, c.id::text, c.paid_at::date, c.status,
           c.currency, c.exchange_rate, c.final_amount, c.payment_method
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_rate, v_amt, v_missing_txt
    FROM public.commission_payments c WHERE c.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: comisión %', p_document_id; END IF;
    v_total_cup := round(CASE WHEN v_cur IS NULL OR v_cur = 'CUP' OR coalesce(v_rate, 0) <= 0
                              THEN coalesce(v_amt, 0) ELSE v_amt * v_rate END, 2);
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', coalesce(v_cur, 'CUP'),
      'descripcion_documento', 'Pago de comisión',
      'total_cup', v_total_cup, 'metodo_pago', v_missing_txt,
      'moneda_comision', coalesce(v_cur, 'CUP'));

  WHEN 'NOMINA' THEN
    SELECT n.store_id, n.payroll_number, n.period_end, n.status, n.currency,
           n.total_gross, n.total_net, n.total_deductions, n.total_social_security,
           n.payment_method
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_amt, v_total_cup, v_cogs, v_num, v_missing_txt
    FROM public.payrolls n WHERE n.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: nómina %', p_document_id; END IF;
    IF v_cur IS NULL OR v_cur = 'CUP' THEN
      v := jsonb_build_object(
        'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
        'estado_documento', v_status, 'moneda_documento', 'CUP',
        'descripcion_documento', 'Nómina ' || coalesce(v_docnum, ''),
        'total_gross_cup', round(coalesce(v_amt, 0), 2),
        'total_net_cup', round(coalesce(v_total_cup, 0), 2),
        'total_deducciones_cup', round(coalesce(v_cogs, 0), 2),
        'total_social_cup', round(coalesce(v_num, 0), 2),
        'metodo_pago', v_missing_txt);
    ELSE
      RAISE EXCEPTION 'ERR_PAYROLL_CURRENCY_NOT_SUPPORTED: nómina % en % (solo CUP soportado; documentado en el expediente)', p_document_id, v_cur;
    END IF;

  WHEN 'FLUJO_CAJA' THEN
    SELECT f.store_id, f.id::text, f.operation_date::date, f.status,
           f.currency, f.doc_type, f.concept, f.amount_cup, f.amount, f.exchange_rate
      INTO v_store, v_docnum, v_date, v_status, v_cur, v_missing_txt, v_txt, v_total_cup, v_amt, v_rate
    FROM public.cash_flow_documents f WHERE f.id = p_document_id;
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: flujo de caja %', p_document_id; END IF;
    v_total_origin := NULL;
    IF coalesce(v_cur, 'CUP') <> 'CUP' AND coalesce(v_amt, 0) > 0 THEN
      v_total_origin := round(v_amt, 2);
    END IF;
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', v_cur,
      'descripcion_documento', 'Movimiento de caja (' || coalesce(v_missing_txt, '') || ')',
      'importe_cup', round(coalesce(v_total_cup, 0), 2),
      'importe_cup_origin', v_total_origin,
      'tasa_documento', CASE WHEN coalesce(v_cur, 'CUP') <> 'CUP' AND coalesce(v_rate, 0) > 0
                             THEN v_rate ELSE NULL END,
      'tipo_documento', v_missing_txt, 'concepto', v_txt);

  WHEN 'ORDEN_TRABAJO' THEN
    -- CP-FIN-110: órdenes de trabajo/servicio (production_orders order_type
    -- service|work). Anticipo (pago con payment_ref) y reconocimiento por
    -- finalización (status='completed', economic_date=completion_date).
    SELECT o.store_id, o.order_number, o.order_type, o.status, o.budget_total,
           o.budget_currency, o.budget_exchange_rate, o.paid_amount,
           coalesce(o.completion_date, o.order_date)
      INTO v_store, v_docnum, v_txt, v_status, v_amt, v_cur, v_rate, v_num, v_date
    FROM public.production_orders o
    WHERE o.id = p_document_id AND o.order_type IN ('service', 'work');
    IF v_store IS NULL THEN RAISE EXCEPTION 'ERR_DOC_NOT_FOUND: orden %', p_document_id; END IF;
    v_total_cup := round(CASE WHEN coalesce(v_cur, 'CUP') = 'CUP' OR coalesce(v_rate, 0) <= 0
                              THEN coalesce(v_amt, 0) ELSE v_amt * v_rate END, 2);
    v_total_origin := NULL;
    IF coalesce(v_cur, 'CUP') <> 'CUP' AND coalesce(v_amt, 0) > 0 THEN
      v_total_origin := round(v_amt, 2);
    END IF;
    SELECT coalesce(sum(pt.amount_cup), 0) INTO v_cogs
    FROM public.payment_transactions pt
    WHERE pt.ref_id = p_document_id AND pt.ref_type IN ('production_order', 'work')
      AND coalesce(pt.direction, 'in') = 'in';
    v := jsonb_build_object(
      'store_id', v_store, 'doc_number', v_docnum, 'economic_date', v_date,
      'estado_documento', v_status, 'moneda_documento', coalesce(v_cur, 'CUP'),
      'descripcion_documento', 'Orden ' || coalesce(v_txt, 'trabajo') || ' ' || coalesce(v_docnum, ''),
      'total_cup', v_total_cup, 'total_cup_origin', v_total_origin,
      'tasa_documento', CASE WHEN coalesce(v_cur, 'CUP') <> 'CUP' AND coalesce(v_rate, 0) > 0
                             THEN v_rate ELSE NULL END,
      'anticipos_cup', round(coalesce(v_cogs, 0), 2),
      'anticipos_aplicados_cup', round(least(coalesce(v_cogs, 0), v_total_cup), 2),
      'pendiente_cup', round(greatest(v_total_cup - coalesce(v_cogs, 0), 0), 2),
      'importe_pago_cup', 0, 'metodo_pago', '');
    IF p_event = 'pago' AND p_payment_ref IS NOT NULL THEN
      SELECT * INTO v_pt FROM public.payment_transactions pt WHERE pt.id = p_payment_ref;
      IF v_pt.ref_id <> p_document_id
         OR v_pt.ref_type NOT IN ('production_order', 'work') THEN
        RAISE EXCEPTION 'ERR_PAYMENT_REF_MISMATCH: pt % no pertenece a la orden %', p_payment_ref, p_document_id;
      END IF;
      v := jsonb_set(v, ARRAY['importe_pago_cup'], to_jsonb(round(coalesce(v_pt.amount_cup, 0), 2)))
          || jsonb_build_object(
               'metodo_pago', v_pt.payment_method,
               'moneda_pago', coalesce(v_pt.currency, 'CUP'),
               'importe_pago_cup_origin',
                 CASE WHEN coalesce(v_pt.currency, 'CUP') = 'CUP' THEN NULL
                      ELSE round(coalesce(v_pt.amount, 0), 2) END);
    END IF;

  ELSE
    RAISE EXCEPTION 'ERR_DOCTYPE_NOT_SUPPORTED: %', p_doctype;
  END CASE;

  IF (v ->> 'store_id') IS NULL OR (v ->> 'economic_date') IS NULL THEN
    RAISE EXCEPTION 'ERR_METRICS_INCOMPLETE: % %', p_doctype, p_document_id;
  END IF;
  RETURN v;
END $function$;

COMMIT;

-- ───────────────────────────────────────────────────────────────────────────
-- 5b. Regla VENTA v2 — CxC por transferencia pendiente + asiento del cobro.
--     Idempotente: guard por marcador de notas (patrón CP-FIN-003/004).
-- ───────────────────────────────────────────────────────────────────────────
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fin_rule_versions
             WHERE document_type = 'VENTA' AND store_id IS NULL
               AND notes LIKE '%CP-AR-001%') THEN
    RAISE NOTICE 'VENTA: regla CP-AR-001 ya presente — omisión idempotente';
  ELSE
    UPDATE public.fin_rule_versions
      SET status = 'inactive', deactivated_at = now(),
          notes = coalesce(notes, '') || ' | Sustituida por la regla CP-AR-001 (cuentas por cobrar de ventas).'
      WHERE document_type = 'VENTA' AND store_id IS NULL AND status = 'active';
    INSERT INTO public.fin_rule_versions (document_type, store_id, version, status, movements, effective_from, notes)
    SELECT 'VENTA', NULL, coalesce(max(version), 0) + 1, 'active', '[
      {"id":"v-cash-cup","evento":"reconocimiento","categoria":"ACT_EFECTIVO_CUP","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_cash_cup"},"condicion":{"campo":"cob_cash_cup","op":">","valor":0},"orden":1},
      {"id":"v-cash-usd","evento":"reconocimiento","categoria":"ACT_EFECTIVO_USD","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_cash_usd_cup"},"condicion":{"campo":"cob_cash_usd_cup","op":">","valor":0},"orden":2},
      {"id":"v-cash-eur","evento":"reconocimiento","categoria":"ACT_EFECTIVO_EUR","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_cash_eur_cup"},"condicion":{"campo":"cob_cash_eur_cup","op":">","valor":0},"orden":3},
      {"id":"v-cash-mlc","evento":"reconocimiento","categoria":"ACT_EFECTIVO_MLC","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_cash_mlc_cup"},"condicion":{"campo":"cob_cash_mlc_cup","op":">","valor":0},"orden":4},
      {"id":"v-transf-cup","evento":"reconocimiento","categoria":"ACT_BANCOS","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_transfer_cup"},"condicion":{"campo":"cob_transfer_cup","op":">","valor":0},"orden":5},
      {"id":"v-transf-usd","evento":"reconocimiento","categoria":"ACT_BANCOS","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_transfer_usd_cup"},"condicion":{"campo":"cob_transfer_usd_cup","op":">","valor":0},"orden":6},
      {"id":"v-transf-eur","evento":"reconocimiento","categoria":"ACT_BANCOS","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_transfer_eur_cup"},"condicion":{"campo":"cob_transfer_eur_cup","op":">","valor":0},"orden":7},
      {"id":"v-transf-mlc","evento":"reconocimiento","categoria":"ACT_BANCOS","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_transfer_mlc_cup"},"condicion":{"campo":"cob_transfer_mlc_cup","op":">","valor":0},"orden":8},
      {"id":"v-ext-usd","evento":"reconocimiento","categoria":"ACT_TRANSF_EXTERIOR","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_external_transfer_usd_cup"},"condicion":{"campo":"cob_external_transfer_usd_cup","op":">","valor":0},"orden":9},
      {"id":"v-ext-eur","evento":"reconocimiento","categoria":"ACT_TRANSF_EXTERIOR","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_external_transfer_eur_cup"},"condicion":{"campo":"cob_external_transfer_eur_cup","op":">","valor":0},"orden":10},
      {"id":"v-zelle","evento":"reconocimiento","categoria":"ACT_TRANSF_EXTERIOR","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_zelle_usd_cup"},"condicion":{"campo":"cob_zelle_usd_cup","op":">","valor":0},"orden":11},
      {"id":"v-zelle-eur","evento":"reconocimiento","categoria":"ACT_TRANSF_EXTERIOR","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_zelle_eur_cup"},"condicion":{"campo":"cob_zelle_eur_cup","op":">","valor":0},"orden":12},
      {"id":"v-ingreso","evento":"reconocimiento","categoria":"ING_VENTAS","sentido":"credito","origen":{"tipo":"metrica","metrica":"total_cup"},"condicion":null,"orden":13},
      {"id":"v-cogs-d","evento":"reconocimiento","categoria":"GAS_COSTO_VENTAS","sentido":"debito","origen":{"tipo":"metrica","metrica":"costo_productos_cup"},"condicion":{"campo":"costo_productos_cup","op":">","valor":0},"orden":14},
      {"id":"v-cogs-c","evento":"reconocimiento","categoria":"ACT_INVENTARIO","sentido":"credito","origen":{"tipo":"metrica","metrica":"costo_productos_cup"},"condicion":{"campo":"costo_productos_cup","op":">","valor":0},"orden":15},
      {"id":"v-cxc","evento":"reconocimiento","categoria":"ACT_CXC","sentido":"debito","origen":{"tipo":"metrica","metrica":"cob_pendiente_cup"},"condicion":{"campo":"cob_pendiente_cup","op":">","valor":0},"orden":16},
      {"id":"v-desc-debe","evento":"reconocimiento","categoria":"ING_DESCUENTOS","sentido":"debito","origen":{"tipo":"metrica","metrica":"diferencia_cobro_debe_cup"},"condicion":{"campo":"diferencia_cobro_debe_cup","op":">","valor":0},"orden":17},
      {"id":"v-desc-haber","evento":"reconocimiento","categoria":"ING_DESCUENTOS","sentido":"credito","origen":{"tipo":"metrica","metrica":"diferencia_cobro_haber_cup"},"condicion":{"campo":"diferencia_cobro_haber_cup","op":">","valor":0},"orden":18},
      {"id":"v-pay-fin","evento":"pago","categoria":"@cuenta_financiera","sentido":"debito","origen":{"tipo":"cuenta_financiera","metrica":"importe_pago_cup"},"condicion":null,"orden":1},
      {"id":"v-pay-cxc","evento":"pago","categoria":"ACT_CXC","sentido":"credito","origen":{"tipo":"metrica","metrica":"importe_pago_cup"},"condicion":null,"orden":2}
    ]'::jsonb, CURRENT_DATE,
      'CP-AR-001 (ADN-OPS-SALES-IMPROVEMENTS-001): CP-FIN-004 verbatim + v-cxc — ventas con transferencia pendiente imputan la porción no cobrada a ACT_CXC (métrica cob_pendiente_cup; payment_status partial/unpaid); evento pago (cobro posterior desde Cuentas por Cobrar): Dr cuenta financiera canónica medio×moneda / Cr ACT_CXC. Ventas históricas (paid): cob_pendiente_cup = 0 → asiento idéntico al vigente.'
    FROM public.fin_rule_versions WHERE document_type = 'VENTA' AND store_id IS NULL;
  END IF;
END $$;

COMMIT;
