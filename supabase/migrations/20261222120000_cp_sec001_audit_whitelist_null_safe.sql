-- ═══════════════════════════════════════════════════════════════════════════
-- CP-SEC-001-R20 (2026-12-22) — R-20: whitelist de audit_logs null-safe
-- Ciclo diario de riesgos (agente diario, cron 555207) · rama fix/risk-20-20261222
-- ═══════════════════════════════════════════════════════════════════════════
-- DEFECTO (R-20, SEC-001, MEDIO P3):
--   El CHECK audit_logs_store_id_check solo tolera store_id NULL para una
--   whitelist FIJA de tablas. Cada tabla global nueva que audita sin tienda
--   produce 23514 → fila de auditoría PERDIDA silenciosamente.
--   Historial de extensiones manuales (el patrón que este fix termina):
--     20260726000001  whitelist ('profiles','stores','system')
--     20261030143000  + master_products   (update_master_product)
--     (entre sesiones) + master_parties, fin_rule_versions
--     20261113140000  RPCs de products pasan store_id explícito (23514 en DELETE)
--     20261114180500  + legal_incidents   (guard fail-closed)
--
-- CORRECCIÓN (transmutación estructural, mínima):
--   Forma anterior:  store_id IS NOT NULL OR table_name = ANY (whitelist_global)
--   Forma null-safe: store_id IS NOT NULL OR table_name <> ALL (store_scoped)
--   → las tablas store-scoped CONOCIDAS (13 del backfill 20260726000001 +
--     'products', demostrado store-scoped por 20261113140000) EXIGEN store_id
--     NOT NULL — enforcement IDÉNTICO al vivo para ellas;
--   → cualquier OTRA tabla (globales nuevas incluidas) tolera store_id NULL:
--     nunca más rechazo por whitelist desactualizada (pérdida de auditoría
--     eliminada). Estrictamente MÁS permisiva que la forma viva: ninguna tabla
--     que hoy inserta deja de insertar.
--
-- NO CAMBIA: la tabla audit_logs, su trigger, RLS, grants, ni ninguna función
--   escritora (los writers certificados FIN/POS/INV/PUR no se tocan — §6).
--   Los writers store-scoped que insertan sin store_id siguen fallando (23514)
--   como hoy: la calidad de atribución de los writers es ámbito propio y no
--   se relaja aquí.
--
-- Idempotente: re-ejecución = NO-OP (detecta la forma null-safe instalada).
-- Guard fail-closed: aborta si el constraint tiene una forma no reconocida.
-- ═══════════════════════════════════════════════════════════════════════════

DO $r20_audit_whitelist_null_safe$
DECLARE
  v_def text;
  v_new text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: audit_logs_store_id_check no existe — estado inesperado, abortando';
  END IF;

  -- Idempotencia: la forma null-safe contiene 'stock_movements' (tabla
  -- store-scoped, nunca presente en la whitelist histórica) y NO contiene
  -- 'master_products' (solo presente en la whitelist histórica).
  IF v_def LIKE '%stock_movements%' AND v_def NOT LIKE '%master_products%' THEN
    RAISE NOTICE 'CP-SEC-001-R20: forma null-safe ya instalada — NO-OP';
    RETURN;
  END IF;

  -- Guard: solo se transmuta la forma whitelist conocida (= ANY (ARRAY[...])).
  IF v_def NOT LIKE '%= ANY (ARRAY%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: forma inesperada del constraint (%): requiere análisis manual', v_def;
  END IF;

  v_new := 'CHECK (((store_id IS NOT NULL) OR (table_name <> ALL (ARRAY[' ||
    '''products''::text, ''sales''::text, ''transactions''::text, ''receipts''::text, ' ||
    '''stock_movements''::text, ''cash_closures''::text, ''workers''::text, ''commission_payments''::text, ' ||
    '''production_orders''::text, ''transfers''::text, ''inventory_adjustments''::text, ' ||
    '''ofertas''::text, ''store_cost_templates''::text]))))';

  EXECUTE format('ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check');
  EXECUTE format('ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check %s', v_new);

  RAISE NOTICE 'CP-SEC-001-R20: constraint transmutado a forma null-safe';
END
$r20_audit_whitelist_null_safe$;

-- Verificación fail-closed
DO $r20_verify$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: constraint ausente tras la migración';
  END IF;
  IF v_def NOT LIKE '%stock_movements%' OR v_def LIKE '%master_products%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: forma null-safe no instalada (%)', v_def;
  END IF;
END
$r20_verify$;
