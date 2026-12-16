-- ════════════════════════════════════════════════════════════════════════
-- CP-PRO-004 (R-17) — Baja lógica simétrica de terceros: guard de hard delete
-- ════════════════════════════════════════════════════════════════════════
-- Hallazgo R-17 (PRO-004/DOC-004): «suppliers/customers borrados FÍSICAMENTE
-- en resets; soft delete asimétrico» (evidencia 20260817000002:155; catálogo
-- PRO-004: CONTRADICTORIA, cumplimiento PARCIAL — profiles/master_* protegidos
-- con soft delete + prevent_hard_delete_profile, mientras suppliers/customers
-- se borraban físicamente en reset_store_data con pérdida de trazabilidad de
-- los documentos que referencian al tercero como snapshot TEXT).
--
-- Alcance (fix mínimo en 2 capas, mismo patrón que Iteración 12/Q6 profiles):
--   1. Guard fail-closed prevent_hard_delete_party() + triggers BEFORE DELETE
--      en public.customers y public.suppliers → ERR_PARTY_HARD_DELETE_BLOCKED.
--      EXENCIÓN E2E (CP-INFRA-011): si el centinela e2e_is_isolated_db()
--      existe y responde true (BD aislada CostproE2E, desechable), el DELETE
--      se PERMITE — la maquinaria de teardown (e2e_hard_delete_store
--      20261005120000, cascadas de stores en fixtures) queda intacta. Sin
--      centinela o con error al leerlo ⇒ bloqueo (fail-closed; producción).
--   2. Re-emisión de reset_store_data (cuerpo vivo 20261021120000, última
--      re-emisión) con el cuerpo preservado BYTE-EXACTO salvo las 2 sentencias
--      convertidas a baja lógica (UPDATE ... SET is_active = false WHERE
--      COALESCE(is_active, true)). Sin la re-emisión, el guard rompería el
--      reset productivo (ruta /api/stores/reset). Guards fail-closed del reset
--      intactos (ERR_UNAUTHORIZED, ERR_MANAGEMENT_ACCESS_REQUIRED,
--      ERR_STORE_VALIDATION_UNAVAILABLE, validate_store_can_be_modified).
--
-- Compatibilidad medida con los dedups existentes (re-creación tras reset):
--   · R-15 (20261126160000): reuso/sospechosos solo entre proveedores ACTIVOS
--     (COALESCE(s.is_active, true)) → filas inactivas no bloquean el alta.
--   · R-16 (20261212130000): unicidad ci de clientes solo LOCALES y ACTIVOS
--     (índice parcial; inactivas fuera) → re-creación tras reset intacta.
--   · suppliers/customers: sin UNIQUE duro por (store_id,name) (snapshot
--     production 20260828; unicidad por identidad fue corrective R-07/R-16).
--
-- Sin cambios: firma/ACL de reset (GRANTs byte-exactos), RLS de suppliers
-- (20261101120000), reglas certificadas FIN/POS-001/INV/PUR (ninguna función
-- certificada re-emitida; los writers certificados no borran terceros),
-- maquinaria E2E (20261005120000 sin tocar), datos.
-- Idempotente: CREATE OR REPLACE + DROP TRIGGER IF EXISTS ... CREATE TRIGGER.
-- Evidencia: batería aislada scripts/r17/e2e-validate-r17.mjs (BD CostproE2E,
-- producción prohibida); expediente del día:
-- docs/audits/R-17-PRO004-PARTY-SOFT-DELETE-20261216/EXPEDIENTE.md
-- ════════════════════════════════════════════════════════════════════════

-- ─── CAPA 1: guard fail-closed de hard delete de terceros ──────────────────

CREATE OR REPLACE FUNCTION public.prevent_hard_delete_party()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_isolated boolean;
BEGIN
  -- CP-INFRA-011: la BD aislada E2E (CostproE2E) es desechable y su
  -- maquinaria de teardown (e2e_hard_delete_store, cascadas de stores de los
  -- fixtures) NECESITA el hard delete. El centinela SOLO existe y responde
  -- true allí; en producción no existe (o responde false) ⇒ fail-closed.
  BEGIN
    v_isolated := public.e2e_is_isolated_db();
  EXCEPTION WHEN OTHERS THEN
    v_isolated := false;  -- sin centinela (o error) ⇒ producción ⇒ bloquear
  END;
  IF v_isolated THEN
    RETURN OLD;  -- BD aislada E2E: permitir (teardown desechable)
  END IF;
  RAISE EXCEPTION
    'ERR_PARTY_HARD_DELETE_BLOCKED: el borrado físico de % está prohibido (PRO-004/R-17, migración 20261216120000). Use baja lógica (UPDATE ... SET is_active = false); los resets ahora soft-deleten (reset_store_data). Las BD aisladas E2E mantienen la exención por el centinela e2e_is_isolated_db.',
    TG_TABLE_NAME;
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_hard_delete_party() FROM PUBLIC;

DROP TRIGGER IF EXISTS prevent_hard_delete_customer ON public.customers;
CREATE TRIGGER prevent_hard_delete_customer
  BEFORE DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_hard_delete_party();

DROP TRIGGER IF EXISTS prevent_hard_delete_supplier ON public.suppliers;
CREATE TRIGGER prevent_hard_delete_supplier
  BEFORE DELETE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_hard_delete_party();

-- ─── CAPA 2: reset_store_data re-emitido (baja lógica de terceros) ──────────
-- Cuerpo vivo 20261021120000 preservado byte-exacto salvo las 2 sentencias
-- convertidas (marcadas con comentarios PRO-004/R-17). Paridad verificada por
-- subcadena en la construcción (scripts/r17) y en la batería aislada.

CREATE OR REPLACE FUNCTION public.reset_store_data(target_store_id uuid, p_keep_catalog boolean DEFAULT false, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$

DECLARE
  v_caller_uid UUID := CASE WHEN auth.role() = 'service_role'
    THEN COALESCE(p_user_id, auth.uid()) ELSE auth.uid() END;
  v_validation JSONB;
  v_blockers TEXT;
BEGIN
  IF v_caller_uid IS NULL OR NOT public.has_store_access_as(v_caller_uid, target_store_id) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- SECURITY H2: require management role (admin/manager/encargado) for destructive ops
  IF NOT public.has_management_access_as(v_caller_uid, target_store_id) THEN
    RAISE EXCEPTION 'ERR_MANAGEMENT_ACCESS_REQUIRED: reset requires admin/manager/encargado role';
  END IF;

  -- H-016: validar dependencias ANTES del borrado destructivo.
  -- REGLA DELIBERADA (fase0 20260802000001, comentario restaurado 2026-10-21
  -- tras perderse en las re-materializaciones): para reset solo bloquean las
  -- transfers ENTRANTEs (la tienda es destino — el reset de la origen rompería
  -- la transferencia ajena; las SALIENTES se borran con la propia tienda) y
  -- las sesiones de caja abiertas. OTs abiertas, recibos pendientes y
  -- transfers salientes son internas de la tienda que se resetea.
  SELECT * INTO v_validation FROM public.validate_store_can_be_modified(target_store_id, 'reset');
  -- AUDITORÍA 2026-10-21 (trampa de nulidad, endurecimiento defensivo):
  -- `NOT (v_validation->>'can_modify')::boolean` con v_validation NULL o clave
  -- ausente ⇒ NOT NULL ⇒ NULL ⇒ IF saltado ⇒ reset destructivo SIN validación
  -- (fail-open). Hoy no es alcanzable (validate_store_can_be_modified es STABLE
  -- y devuelve exactamente una fila con can_modify presente), pero una guarda
  -- de seguridad no puede depender de un INVARIANTE DE CALLEE. Fail-closed en
  -- DOS niveles:
  --   (a) can_modify INDETERMINABLE (fila ausente o clave ausente) ⇒ rechazo
  --       directo — jamás un reset sin validación verificada;
  --   (b) can_modify=false ⇒ regla documentada (solo transfers_in y
  --       open_cash_sessions bloquean) con EXISTENCE en lugar de mensaje
  --       agregado: un bloqueador del tipo permitido con message NULL también
  --       bloquea (string_agg de NULL devuelve NULL y el guard antiguo
  --       `v_blockers IS NOT NULL AND v_blockers != ''` lo dejaba pasar).
  IF v_validation IS NULL OR (v_validation->>'can_modify') IS NULL THEN
    RAISE EXCEPTION 'ERR_STORE_VALIDATION_UNAVAILABLE: no se pudo validar las dependencias de la tienda (fail-closed)';
  END IF;
  IF NOT (v_validation->>'can_modify')::boolean THEN
    SELECT string_agg(blocker->>'message', '; ')
    INTO v_blockers
    FROM jsonb_array_elements(v_validation->'blockers') AS blocker
    WHERE blocker->>'type' IN ('transfers_in', 'open_cash_sessions');
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_validation->'blockers') AS blocker
      WHERE blocker->>'type' IN ('transfers_in', 'open_cash_sessions')
    ) THEN
      RAISE EXCEPTION 'ERR_STORE_HAS_DEPENDENCIES: %',
        COALESCE(v_blockers, 'transferencias entrantes pendientes o sesiones de caja abiertas');
    END IF;
  END IF;

  -- Enable restore_mode locally so that triggers with bypass pattern allow DELETEs.
  -- This is the canonical pattern for maintenance RPCs (see restore_transaction_snapshot).
  -- The setting is LOCAL to this transaction and does NOT affect other sessions.
  PERFORM set_config('app.restore_mode', 'true', true);

  -- ── 1. Borrar TODAS las tablas operacionales ──

  -- FIX: payment_transactions FIRST (FK ON DELETE RESTRICT to transactions)
  DELETE FROM payment_transactions WHERE store_id = target_store_id;

  -- Hijas de transactions (now safe — payment_transactions already deleted)
  DELETE FROM transaction_items WHERE transaction_id IN (
    SELECT id FROM transactions WHERE store_id = target_store_id
  );
  DELETE FROM transactions WHERE store_id = target_store_id;

  -- Hijas de receipts
  DELETE FROM receipt_items WHERE receipt_id IN (
    SELECT id FROM receipts WHERE store_id = target_store_id
  );
  DELETE FROM receipts WHERE store_id = target_store_id;

  -- Devoluciones
  DELETE FROM devolution_items WHERE devolution_id IN (
    SELECT id FROM devolutions WHERE store_id = target_store_id
  );
  DELETE FROM devolutions WHERE store_id = target_store_id;

  -- Cotizaciones
  DELETE FROM quotation_items WHERE quotation_id IN (
    SELECT id FROM quotations WHERE store_id = target_store_id
  );
  DELETE FROM quotations WHERE store_id = target_store_id;

  -- Clientes (PRO-004/R-17 20261216: baja lógica — el hard delete queda
  -- bloqueado por prevent_hard_delete_party; la trazabilidad de los
  -- documentos que referencian al cliente se preserva con is_active=false)
  UPDATE customers SET is_active = false
    WHERE store_id = target_store_id AND COALESCE(is_active, true);

  -- Bancos
  DELETE FROM bank_statement_items WHERE bank_statement_id IN (
    SELECT id FROM bank_statements WHERE store_id = target_store_id
  );
  DELETE FROM bank_statements WHERE store_id = target_store_id;

  -- Kardex
  DELETE FROM kardex_entries WHERE store_id = target_store_id;

  -- Conteos físicos
  DELETE FROM physical_count_items WHERE count_id IN (
    SELECT id FROM physical_counts WHERE store_id = target_store_id
  );
  DELETE FROM physical_counts WHERE store_id = target_store_id;

  -- Stock movements
  DELETE FROM stock_movements WHERE store_id = target_store_id;

  -- Cash
  DELETE FROM cash_closures WHERE store_id = target_store_id;
  DELETE FROM cash_sessions WHERE store_id = target_store_id;
  DELETE FROM cash_movements WHERE store_id = target_store_id;
  DELETE FROM cash_register_sessions WHERE store_id = target_store_id;

  -- Inventory adjustments
  DELETE FROM inventory_adjustment_items WHERE adjustment_id IN (
    SELECT id FROM inventory_adjustments WHERE store_id = target_store_id
  );
  DELETE FROM inventory_adjustments WHERE store_id = target_store_id;

  -- Transfers
  DELETE FROM transfer_items WHERE transfer_id IN (
    SELECT id FROM transfers WHERE origin_store_id = target_store_id OR destination_store_id = target_store_id
  );
  DELETE FROM transfers WHERE origin_store_id = target_store_id OR destination_store_id = target_store_id;
  DELETE FROM transfer_approval_rules WHERE store_id = target_store_id;

  -- Purchase orders
  DELETE FROM purchase_order_items WHERE po_id IN (
    SELECT id FROM purchase_orders WHERE store_id = target_store_id
  );
  DELETE FROM purchase_orders WHERE store_id = target_store_id;

  -- Production orders
  DELETE FROM production_order_items WHERE order_id IN (
    SELECT id FROM production_orders WHERE store_id = target_store_id
  );
  DELETE FROM production_orders WHERE store_id = target_store_id;

  -- Workers + commissions
  DELETE FROM commission_payments WHERE store_id = target_store_id;
  DELETE FROM commission_rules WHERE store_id = target_store_id;
  DELETE FROM workers WHERE store_id = target_store_id;

  -- Sales transactions (legacy table if exists)
  DELETE FROM sales_transactions WHERE store_id = target_store_id;

  -- Ofertas
  DELETE FROM ofertas WHERE store_id = target_store_id;

  -- Exchange rates
  DELETE FROM store_exchange_rates WHERE store_id = target_store_id;

  -- V4-2 fix: NULLificar category_id antes de borrar categories
  UPDATE products SET category_id = NULL WHERE store_id = target_store_id;
  -- Proveedores (PRO-004/R-17 20261216: baja lógica — igual que clientes;
  -- los dedups R-15/R-16 solo consideran filas ACTIVAS, por lo que la
  -- re-creación tras reset no queda bloqueada)
  UPDATE suppliers SET is_active = false
    WHERE store_id = target_store_id AND COALESCE(is_active, true);
  DELETE FROM categories WHERE store_id = target_store_id;

  -- Warehouse
  DELETE FROM warehouse_stock WHERE store_id = target_store_id;
  DELETE FROM warehouses WHERE store_id = target_store_id;

  -- Inventory
  DELETE FROM inventory WHERE store_id = target_store_id;
  DELETE FROM inventory_batches WHERE store_id = target_store_id;
  DELETE FROM inventory_snapshots WHERE store_id = target_store_id;

  -- Analytics
  DELETE FROM abc_classifications WHERE store_id = target_store_id;
  DELETE FROM price_change_history WHERE store_id = target_store_id;
  DELETE FROM price_commit_log WHERE store_id = target_store_id;
  DELETE FROM tax_configurations WHERE store_id = target_store_id;

  -- Services
  DELETE FROM received_services WHERE store_id = target_store_id;
  DELETE FROM service_types WHERE store_id = target_store_id;

  -- Fiscal
  DELETE FROM fiscal_closings WHERE store_id = target_store_id;

  -- Catalog (conditional)
  IF p_keep_catalog THEN
    UPDATE products SET stock_current = 0, cost_average = 0, updated_at = NOW() WHERE store_id = target_store_id;
    DELETE FROM product_lots WHERE store_id = target_store_id;
  ELSE
    DELETE FROM product_lots WHERE store_id = target_store_id;
    DELETE FROM product_variants WHERE product_id IN (SELECT id FROM products WHERE store_id = target_store_id);
    DELETE FROM product_cost_sheets WHERE store_id = target_store_id;
    DELETE FROM store_cost_templates WHERE store_id = target_store_id;
    DELETE FROM cost_sheet_templates WHERE store_id = target_store_id;
    DELETE FROM products WHERE store_id = target_store_id;
  END IF;

  -- Messaging
  DELETE FROM whatsapp_messages WHERE store_id = target_store_id;
  DELETE FROM whatsapp_invitations WHERE store_id = target_store_id;
  DELETE FROM whatsapp_contacts WHERE store_id = target_store_id;
  DELETE FROM whatsapp_risk_state WHERE store_id = target_store_id;
  DELETE FROM whatsapp_configs WHERE store_id = target_store_id;
  DELETE FROM telegram_messages WHERE store_id = target_store_id;
  DELETE FROM telegram_invitations WHERE store_id = target_store_id;
  DELETE FROM telegram_contacts WHERE store_id = target_store_id;
  DELETE FROM telegram_configs WHERE store_id = target_store_id;

  -- Notifications + snapshots
  DELETE FROM store_notifications WHERE store_id = target_store_id;
  DELETE FROM store_reset_snapshots WHERE store_id = target_store_id;

  -- Audit
  INSERT INTO audit_logs (action, table_name, record_id, store_id, metadata)
  VALUES ('store_reset_completed', 'stores', target_store_id, target_store_id,
    jsonb_build_object('reset_by', v_caller_uid, 'reset_at', now(), 'keep_catalog', p_keep_catalog));
END;

$function$

;

-- ACL idéntica a la viva certificada (W9-F07: sin EXECUTE para authenticated/anon)
REVOKE ALL ON FUNCTION public.reset_store_data(uuid, boolean, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_store_data(uuid, boolean, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.reset_store_data(uuid, boolean, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.reset_store_data(uuid, boolean, uuid) TO postgres;
GRANT EXECUTE ON FUNCTION public.reset_store_data(uuid, boolean, uuid) TO service_role;

COMMENT ON FUNCTION public.reset_store_data(uuid, boolean, uuid) IS
  'Borrado destructivo de datos operacionales de una tienda (keep_catalog opcional). Requiere admin/manager/encargado + valida dependencias externas (regla fase0: transfers ENTRANTEs + sesiones de caja abiertas). AUDITORÍA 2026-10-21: guardas fail-closed — can_modify indeterminable ⇒ ERR_STORE_VALIDATION_UNAVAILABLE; bloqueador del tipo permitido con message NULL también bloquea (EXISTS, no string_agg). PRO-004/R-17 (20261216): suppliers/customers ya NO se borran físicamente — baja lógica is_active=false (hard delete bloqueado por prevent_hard_delete_party); dedups R-15/R-16 solo consideran filas activas, re-creación tras reset intacta.';
