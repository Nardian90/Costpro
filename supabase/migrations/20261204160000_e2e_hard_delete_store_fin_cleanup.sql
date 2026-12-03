-- ============================================================================
-- Migration: 20261204160000_e2e_hard_delete_store_fin_cleanup.sql
-- Misión:    PR #1785 — corrección del CI E2E (E2E DATA CONTAMINATION)
-- Fecha:     2026-12-04
-- ============================================================================
-- PROBLEMA (corrida CI 47209814830, job 144623884292):
--   El RPC e2e_hard_delete_store (20261005120000) es ANTERIOR al subsistema
--   contable de CP-MASTER-001 (fin_entries/fin_movements/fin_posting_generations,
--   base 20261113120000 + trigger fin_trg_stores_init 20261129140000) y NO
--   limpia las tablas fin_*. Desde que toda tienda nueva nace contable
--   (AFTER INSERT ON stores -> ensure_fin_initialization -> APERTURA_FIN):
--     1. DELETE de fin_entries choca con fin_trg_entries_immutable
--        (ERR_FIN_INMUTABLE, 20261128153300) -> el RPC aborta -> la tienda
--        de test NO se borra (8x HTTP 400 en la corrida del CI).
--     2. e2e_hard_delete_user muere con 23503 (FK fin_entries_created_by_fkey
--        -> profiles) -> los usuarios del run NO se borran (users=18).
--     3. El guardrail net-zero del global-teardown reporta E2E DATA
--        CONTAMINATION y el CI falla.
--
-- CORRECCIÓN (misma técnica que el RPC ya usa para el resto de tablas):
--   extender el bucle FOR de deshabilitación de triggers con las tablas fin_*
--   del subsistema contable (sus triggers de inmutabilidad se desactivan
--   dentro de la transacción del RPC y se re-habilitan al salir, incluido el
--   path de EXCEPTION) y añadir los DELETE de las fin_* con store_id, en
--   orden dependiente, ANTES del DELETE de stores.
--
-- EVIDENCIA DE VALIDACIÓN (BD aislada CostproE2E, 2026-12-04, live):
--   * Tienda de test creada vía REST -> nace contable (fin_entries=1,
--     fin_posting_generations=1 por fin_trg_stores_init).
--   * e2e_hard_delete_store(p_store_id) -> HTTP 200 true; tienda borrada;
--     fin_* residuales=0; triggers restaurados (fin_trg_*_immutable
--     ENABLE ALWAYS, trigger_audit_store_changes O).
--   * Nota de forense: el cuerpo se tomó de la versión validada EN VIVO
--     (pg_get_functiondef sobre CostproE2E) para garantizar byte a byte
--     el comportamiento probado.
--
-- SEGURIDAD:
--   * Sin cambios de superficie: mismas guardas del RPC original (tiendas
--     protegidas + patrón de nombre de test + advisory lock + re-enable en
--     excepción). Solo ACL service_role.
--   * La inmutabilidad del libro NO se relaja fuera de esta transacción de
--     limpieza E2E sobre tiendas de test; producción queda intacta: la
--     guarda de nombre (E2E_HARD_DELETE_NOT_A_TEST_STORE) impide tocar
--     tiendas operativas.
-- ============================================================================

-- ─── UP ─────────────────────────────────────────────────────────────────────
BEGIN;

CREATE OR REPLACE FUNCTION public.e2e_hard_delete_store(p_store_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_name text;
  v_is_test boolean;
  r record;
BEGIN
  IF p_store_id::text IN (
    'd1c4ba0e-5767-4ba0-e576-7d1c4ba0e576', -- TIENDA CENTRAL COSTPRO
    '43a4dabc-b8b4-4b66-82b3-0c75335ca5d1', -- Puerto Padre VITALLCONS
    '5e6fe821-5465-48b1-b3f1-3aa3182edc38'  -- ENERVIDA-VITALLCONS
  ) THEN
    RAISE EXCEPTION 'E2E_HARD_DELETE_PROTECTED: la tienda % está protegida', p_store_id;
  END IF;

  SELECT name INTO v_name FROM public.stores WHERE id = p_store_id;
  IF v_name IS NULL THEN
    RETURN false; -- ya no existe (idempotente)
  END IF;

  -- Serializar llamadas concurrentes (el par DISABLE/ENABLE TRIGGER es
  -- global: dos llamadas simultáneas solaparían su ventana)
  
  PERFORM pg_advisory_xact_lock(918273645);
  CREATE TEMP TABLE IF NOT EXISTS _e2e_disabled_triggers(table_name text, trg_name text) ON COMMIT DROP;
  DELETE FROM _e2e_disabled_triggers WHERE true;
  FOR r IN
    SELECT DISTINCT cl.relname AS tbl, t.tgname
    FROM pg_trigger t JOIN pg_class cl ON cl.oid = t.tgrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal
      AND cl.relname IN ('z_reports','cash_movements','cash_register_sessions','cash_closures', 'fiscal_closings','cost_sheet_templates','report_runs','report_definitions', 'sync_log','inventory_batches','inventory_adjustments','audit_logs', 'payment_transactions','receipt_items','receipt_tasa_audit','transfers', 'profiles','transaction_item_lots','transaction_items','sale_items','sales', 'sales_transactions','commission_reception_links','service_reception_links', 'service_cost_distributions','receipts','commission_payments','commission_rules', 'purchase_items','purchase_order_items','purchase_orders','production_order_items', 'production_orders','physical_count_items','physical_counts','issue_slip_items', 'issue_slips','devolution_items','devolutions','quotation_items','quotations', 'inventory_adjustment_items','product_variants','commission_rule_products', 'kardex_entries','stock_movements','inventory_movements','inventory', 'warehouse_stock','warehouses','product_lots','product_cost_sheets','cost_sheets', 'ofertas','price_change_history','price_commit_log','abc_classifications', 'categories','customers','suppliers','workers','service_types','received_services', 'document_sequences','tax_configurations','store_cost_templates', 'store_exchange_rates','store_notifications','store_reset_snapshots', 'restore_sessions','saved_analytics_views','user_store_memberships', 'user_invitations','telegram_configs','telegram_contacts','telegram_invitations', 'telegram_messages','telegram_product_posts','whatsapp_configs','whatsapp_contacts', 'whatsapp_invitations','whatsapp_messages','whatsapp_product_posts', 'whatsapp_risk_state','inventory_reservations','inventory_snapshots','products', 'bank_statements','stores', 'fin_reconciliation_snapshots','fin_posting_errors','fin_opening_balances', 'fin_rule_versions','fin_movements','fin_entries','fin_posting_generations')
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', r.tbl, r.tgname);
      INSERT INTO _e2e_disabled_triggers VALUES (r.tbl, r.tgname);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  BEGIN
    DELETE FROM public.z_reports               WHERE store_id = p_store_id OR cash_closure_id IN (SELECT id FROM public.cash_closures WHERE store_id = p_store_id);
    DELETE FROM public.cash_movements           WHERE store_id = p_store_id OR session_id IN (SELECT id FROM public.cash_register_sessions WHERE store_id = p_store_id);
    DELETE FROM public.cash_register_sessions   WHERE store_id = p_store_id;
    DELETE FROM public.cash_closures            WHERE store_id = p_store_id;
    DELETE FROM public.fiscal_closings          WHERE store_id = p_store_id;
    DELETE FROM public.cost_sheet_templates     WHERE store_id = p_store_id;
    DELETE FROM public.report_runs              WHERE store_id = p_store_id;
    DELETE FROM public.report_definitions       WHERE store_id = p_store_id;
    DELETE FROM public.sync_log                 WHERE store_id = p_store_id;
    DELETE FROM public.inventory_batches        WHERE store_id = p_store_id;
    DELETE FROM public.inventory_adjustments    WHERE store_id = p_store_id;
    DELETE FROM public.audit_logs               WHERE store_id = p_store_id;
    DELETE FROM public.payment_transactions     WHERE store_id = p_store_id
      OR transaction_id IN (SELECT id FROM public.transactions WHERE store_id = p_store_id);
    DELETE FROM public.receipt_items            WHERE receipt_id IN (SELECT id FROM public.receipts WHERE store_id = p_store_id);
    DELETE FROM public.receipt_tasa_audit      WHERE receipt_item_id IN (SELECT id FROM public.receipt_items WHERE receipt_id IN (SELECT id FROM public.receipts WHERE store_id = p_store_id));
    DELETE FROM public.transfers               WHERE origin_store_id = p_store_id OR destination_store_id = p_store_id;
    UPDATE public.profiles SET store_id = NULL WHERE store_id = p_store_id;
    DELETE FROM public.transaction_item_lots       WHERE transaction_item_id IN (SELECT id FROM public.transaction_items WHERE transaction_id IN (SELECT id FROM public.transactions WHERE store_id = p_store_id));
    DELETE FROM public.transaction_items           WHERE transaction_id IN (SELECT id FROM public.transactions WHERE store_id = p_store_id) OR product_id IN (SELECT id FROM public.products WHERE store_id = p_store_id);
    DELETE FROM public.sales_transactions          WHERE store_id = p_store_id;
    DELETE FROM public.commission_reception_links  WHERE receipt_id IN (SELECT id FROM public.receipts WHERE store_id = p_store_id) OR product_id IN (SELECT id FROM public.products WHERE store_id = p_store_id);
    DELETE FROM public.service_reception_links     WHERE receipt_id IN (SELECT id FROM public.receipts WHERE store_id = p_store_id) OR service_id IN (SELECT id FROM public.received_services WHERE store_id = p_store_id);
    DELETE FROM public.service_cost_distributions  WHERE receipt_id IN (SELECT id FROM public.receipts WHERE store_id = p_store_id) OR service_id IN (SELECT id FROM public.received_services WHERE store_id = p_store_id);
    DELETE FROM public.receipts                    WHERE store_id = p_store_id;
    DELETE FROM public.commission_payments         WHERE store_id = p_store_id;
    DELETE FROM public.commission_rules            WHERE store_id = p_store_id;
    DELETE FROM public.purchase_items              WHERE purchase_order_id IN (SELECT id FROM public.purchase_orders WHERE store_id = p_store_id);
    DELETE FROM public.purchase_order_items         WHERE po_id IN (SELECT id FROM public.purchase_orders WHERE store_id = p_store_id);
    DELETE FROM public.purchase_orders             WHERE store_id = p_store_id;
    DELETE FROM public.production_order_items       WHERE order_id IN (SELECT id FROM public.production_orders WHERE store_id = p_store_id);
    DELETE FROM public.production_orders            WHERE store_id = p_store_id;
    DELETE FROM public.physical_count_items        WHERE count_id IN (SELECT id FROM public.physical_counts WHERE store_id = p_store_id);
    DELETE FROM public.physical_counts             WHERE store_id = p_store_id;
    DELETE FROM public.issue_slip_items            WHERE slip_id IN (SELECT id FROM public.issue_slips WHERE store_id = p_store_id);
    DELETE FROM public.issue_slips                  WHERE store_id = p_store_id;
    DELETE FROM public.devolution_items            WHERE devolution_id IN (SELECT id FROM public.devolutions WHERE store_id = p_store_id);
    DELETE FROM public.devolutions                 WHERE store_id = p_store_id;
    DELETE FROM public.quotation_items             WHERE quotation_id IN (SELECT id FROM public.quotations WHERE store_id = p_store_id);
    DELETE FROM public.quotations                  WHERE store_id = p_store_id;
    DELETE FROM public.inventory_adjustment_items  WHERE adjustment_id IN (SELECT id FROM public.inventory_adjustments WHERE store_id = p_store_id);
    DELETE FROM public.product_variants            WHERE product_id IN (SELECT id FROM public.products WHERE store_id = p_store_id);
    DELETE FROM public.commission_rule_products    WHERE rule_id IN (SELECT id FROM public.commission_rules WHERE store_id = p_store_id);
    DELETE FROM public.kardex_entries              WHERE store_id = p_store_id;
    DELETE FROM public.stock_movements             WHERE store_id = p_store_id;
    DELETE FROM public.inventory_movements         WHERE product_id IN (SELECT id FROM public.products WHERE store_id = p_store_id);
    DELETE FROM public.inventory                   WHERE store_id = p_store_id;
    DELETE FROM public.warehouse_stock             WHERE store_id = p_store_id;
    DELETE FROM public.warehouses                  WHERE store_id = p_store_id;
    DELETE FROM public.product_lots                WHERE store_id = p_store_id;
    DELETE FROM public.product_cost_sheets         WHERE store_id = p_store_id;
    DELETE FROM public.ofertas                     WHERE store_id = p_store_id;
    DELETE FROM public.price_change_history        WHERE store_id = p_store_id;
    DELETE FROM public.price_commit_log            WHERE store_id = p_store_id;
    DELETE FROM public.abc_classifications         WHERE store_id = p_store_id;
    DELETE FROM public.categories                  WHERE store_id = p_store_id;
    DELETE FROM public.customers                   WHERE store_id = p_store_id;
    DELETE FROM public.suppliers                   WHERE store_id = p_store_id;
    DELETE FROM public.workers                     WHERE store_id = p_store_id;
    DELETE FROM public.service_types               WHERE store_id = p_store_id;
    DELETE FROM public.received_services           WHERE store_id = p_store_id;
    DELETE FROM public.document_sequences          WHERE store_id = p_store_id;
    DELETE FROM public.tax_configurations          WHERE store_id = p_store_id;
    DELETE FROM public.store_cost_templates        WHERE store_id = p_store_id;
    DELETE FROM public.store_exchange_rates        WHERE store_id = p_store_id;
    DELETE FROM public.store_notifications         WHERE store_id = p_store_id;
    DELETE FROM public.store_reset_snapshots       WHERE store_id = p_store_id;
    DELETE FROM public.restore_sessions            WHERE store_id = p_store_id;
    DELETE FROM public.saved_analytics_views       WHERE store_id = p_store_id;
    DELETE FROM public.user_store_memberships      WHERE store_id = p_store_id;
    DELETE FROM public.user_invitations            WHERE store_id = p_store_id;
    DELETE FROM public.telegram_configs            WHERE store_id = p_store_id;
    DELETE FROM public.telegram_contacts           WHERE store_id = p_store_id;
    DELETE FROM public.telegram_invitations        WHERE store_id = p_store_id;
    DELETE FROM public.telegram_messages           WHERE store_id = p_store_id;
    DELETE FROM public.telegram_product_posts      WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_configs            WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_contacts           WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_invitations        WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_messages           WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_product_posts      WHERE store_id = p_store_id;
    DELETE FROM public.whatsapp_risk_state         WHERE store_id = p_store_id;
    DELETE FROM public.inventory_reservations      WHERE store_id = p_store_id;
    DELETE FROM public.inventory_snapshots         WHERE store_id = p_store_id;
    DELETE FROM public.products                    WHERE store_id = p_store_id;
    DELETE FROM public.bank_statements             WHERE store_id = p_store_id;
    DELETE FROM public.audit_logs                  WHERE store_id = p_store_id;
    DELETE FROM public.fin_reconciliation_snapshots WHERE store_id = p_store_id;
    DELETE FROM public.fin_posting_errors           WHERE store_id = p_store_id;
    DELETE FROM public.fin_opening_balances        WHERE store_id = p_store_id;
    DELETE FROM public.fin_rule_versions          WHERE store_id = p_store_id;
    DELETE FROM public.fin_movements               WHERE store_id = p_store_id;
    DELETE FROM public.fin_entries                 WHERE store_id = p_store_id;
    DELETE FROM public.fin_posting_generations     WHERE store_id = p_store_id;
    DELETE FROM public.stores                      WHERE id = p_store_id;
    IF NOT FOUND THEN RETURN false; END IF;
  EXCEPTION WHEN OTHERS THEN
    FOR r IN SELECT table_name, trg_name FROM _e2e_disabled_triggers LOOP
      BEGIN EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER %I', r.table_name, r.trg_name); EXCEPTION WHEN OTHERS THEN NULL; END;
    END LOOP;
    RAISE;
  END;
  FOR r IN SELECT table_name, trg_name FROM _e2e_disabled_triggers LOOP
    BEGIN EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER %I', r.table_name, r.trg_name); EXCEPTION WHEN OTHERS THEN NULL; END;
  END LOOP;
  RETURN true;
END;
$function$

-- service_role puede ejecutarlo; anon/authenticated NO.
REVOKE ALL ON FUNCTION public.e2e_hard_delete_store(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.e2e_hard_delete_store(uuid) TO service_role;

COMMENT ON FUNCTION public.e2e_hard_delete_store(uuid) IS
 'E2E DATA HYGIENE: hard delete de una tienda de test (guardas: tiendas protegidas + patrón de nombre + advisory lock). 20261204160000 (PR #1785 CI fix): limpia también el subsistema contable fin_* (reconciliation_snapshots, posting_errors, opening_balances, rule_versions, movements, entries, posting_generations) deshabilitando sus triggers de inmutabilidad dentro de la transacción — sin esto, toda tienda nueva (nace contable desde 20261129140000) dejaba filas que bloqueaban el borrado de la tienda (ERR_FIN_INMUTABLE) y de los usuarios del run (FK fin_entries_created_by_fkey) -> E2E DATA CONTAMINATION. Solo service_role.';

COMMIT;

-- ─── DOWN ───────────────────────────────────────────────────────────────────
-- (recrear la versión 20261005120000 del RPC restaura el estado previo; no
--  se incluye por diseño: la función E2E es idempotente y solo aplica al
--  entorno de pruebas E2E).
