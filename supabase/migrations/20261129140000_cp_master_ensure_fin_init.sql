-- ============================================================================
-- Migration: 20261129140000_cp_master_ensure_fin_init.sql
-- Misión:    CP-MASTER-001 (V2) · Prioridad 2 — inicialización contable
--            automática e idempotente de tiendas (§6 y §7 de la misión)
-- Fecha:     2026-11-29
-- ============================================================================
-- REQUISITO ESTRUCTURAL: ninguna tienda nueva puede nacer sin contabilidad
-- preparada, y la inicialización no puede depender de que alguien la recuerde
-- ejecutar manualmente (Ferrocarril y Shaddai comienzan operaciones pronto;
-- el propietario prevé crear más tiendas).
--
-- MODELO REAL (verificado en vivo 2026-11-29, solo lectura):
--   Lo ÚNICO que es por tienda en el subsistema fin_* es:
--     · fin_posting_generations (FERROCARRIL/SHADDAI/QA: 0 filas — por eso
--       ninguna operación puede contabilizarse: fin_active_generation da NULL)
--     · fin_opening_balances (solo ENERVIDA tiene 1: PAT_CAPITAL 0.00 CUP,
--       status applied, con entrada declarativa APERTURA_FIN event 'apertura',
--       movements_snapshot NULL — la forma canónica del repositorio)
--   TODO lo demás es GLOBAL y compartido: fin_rule_versions (14 tipos con
--   reglas globales activas), fin_categories, fin_account_mapping (14 filas),
--   fin_metric_catalog, fin_document_types. La "inicialización" de una tienda
--   nueva consiste EXACTAMENTE en: generación activa + apertura cero
--   documentada. Las reglas/cuentas ya existen para todas las tiendas.
--
-- DISEÑO (cap. 9 del informe del Ciclo 1, según el diseño aprobado):
--   1. ensure_fin_initialization(p_store_id, p_actor):
--      · Transaccional y IDEMPOTENTE por verificación previa.
--      · Si la tienda ya tiene generación ACTIVA → no toca nada y devuelve
--        'ya_inicializada' (protege a ENERVIDA/PP/Costpro Prueba por diseño:
--        nunca re-inicializa una tienda ya contabilizada).
--      · Si no tiene generación: crea GEN-0 activa + apertura cero
--        documentada (PAT_CAPITAL 0.00 CUP, as_of_date = fecha de creación
--        de la tienda) + entrada declarativa APERTURA_FIN (modelo idéntico al
--        de ENERVIDA: event 'apertura', sin movimientos, description fija).
--      · Devuelve 'inicializada' o 'ya_inicializada' (texto auditable).
--   2. Trigger fin_trg_stores_init AFTER INSERT ON stores: invoca la función
--      automáticamente al crear la tienda — TODO o NADA dentro de la misma
--      transacción del INSERT (si la inicialización falla, la creación de la
--      tienda falla: la tienda no queda "declarada lista" a medias).
--   3. La misma función sirve para la inicialización CONTROLADA de
--      Ferrocarril/Shaddai tras la compuerta G-INIT (invocación manual vía
--      canal privilegiado — NO se ejecuta aquí sobre ninguna tienda real).
--
-- ACL CONVERGENTE (lección del Ciclo 2, 20261129130000): la función interna y
-- la del trigger NO son de cara a la app → REVOKE authenticated + GRANT
-- service_role explícito (idioma H1) + REVOKE PUBLIC/anon. Así el contrato de
-- superficie LIVE == replay sin allowlist cosmético.
--
-- Pruebas: E2E CostproE2E scripts/e2e/cp-master-p2-init-battery.mjs +
-- vitest estático src/__tests__/migrations/cp-master-p2-init-migration.test.ts
-- Rollback: supabase/rollbacks/20261129140000_rollback_cp_master_ensure_fin_init.sql
-- Idempotente: guardas EXISTS en cada paso; re-ejecutable sin daño.
-- NO toca ENERVIDA/PP/Costpro Prueba ni ningún dato existente.
-- ============================================================================

BEGIN;

-- ─── 1. Función de inicialización ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ensure_fin_initialization(p_store_id uuid, p_actor uuid DEFAULT NULL)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existe_store boolean;
  v_ya_gen_activa boolean;
  v_ya_apertura boolean;
  v_gen_id uuid;
  v_ob_id uuid;
  v_as_of date;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id) INTO v_existe_store;
  IF NOT v_existe_store THEN
    RAISE EXCEPTION 'ERR_STORE_NO_EXISTE: %', p_store_id;
  END IF;

  -- IDEMPOTENCIA (protección de tiendas ya contabilizadas): si ya hay
  -- generación activa, no se toca ABSOLUTAMENTE nada (ENERVIDA con 4.334
  -- asientos queda fuera por diseño; una re-llamada jamás duplica).
  SELECT EXISTS (
    SELECT 1 FROM public.fin_posting_generations
    WHERE store_id = p_store_id AND status = 'active'
  ) INTO v_ya_gen_activa;
  IF v_ya_gen_activa THEN
    RETURN 'ya_inicializada';
  END IF;

  -- Fecha de corte de la apertura: la creación de la tienda (o hoy si no
  -- se puede determinar).
  SELECT greatest(coalesce(s.created_at::date, current_date), date '2026-01-01') INTO v_as_of
    FROM public.stores s WHERE s.id = p_store_id;
  IF v_as_of IS NULL THEN v_as_of := current_date; END IF;

  -- 1a) Generación activa GEN-0 (el patrón real de las existentes).
  INSERT INTO public.fin_posting_generations
    (store_id, code, status, created_by, activated_at, activated_by, notes)
  VALUES
    (p_store_id, 'GEN-0', 'active', p_actor, now(), p_actor,
     'CP-MASTER-001 P2: inicialización contable automática (apertura cero declarada, '
     'reglas/categorías/mapeo globales ya vigentes para toda tienda).')
  RETURNING id INTO v_gen_id;

  -- 1b) Apertura en cero documentada (modelo canónico de ENERVIDA).
  SELECT EXISTS (
    SELECT 1 FROM public.fin_opening_balances
    WHERE store_id = p_store_id AND category_code = 'PAT_CAPITAL'
  ) INTO v_ya_apertura;
  IF NOT v_ya_apertura THEN
    INSERT INTO public.fin_opening_balances
      (store_id, category_code, amount, currency, exchange_rate, amount_cup,
       as_of_date, status, notes, authorized_by, created_by, applied_at)
    VALUES
      (p_store_id, 'PAT_CAPITAL', 0, 'CUP', 1, 0,
       v_as_of, 'applied',
       'CP-MASTER-001 P2: apertura en cero de tienda nueva — sin saldos reales de '
       'apertura que declarar (§6.2 de la misión); declaración documentada, sin '
       'asientos ficticios ni importes inventados.',
       p_actor, p_actor, now())
    RETURNING id INTO v_ob_id;

    -- Entrada declarativa (idéntica en forma a la de ENERVIDA: APERTURA_FIN,
    -- event 'apertura', sin movimientos; document_id enlazado a la apertura
    -- para trazabilidad total).
    INSERT INTO public.fin_entries
      (store_id, document_type, document_id, document_number, event,
       economic_date, rule_version_id, movements_snapshot, description,
       created_by, generation_id, status, posted_at)
    VALUES
      (p_store_id, 'APERTURA_FIN', v_ob_id, 'APERTURA-' || v_as_of, 'apertura',
       v_as_of, NULL, NULL,
       'Declaración de apertura en cero: Patrimonio inicial (apertura)',
       p_actor, v_gen_id, 'posted', now());
  END IF;

  RETURN 'inicializada';
END
$function$;

REVOKE ALL ON FUNCTION public.ensure_fin_initialization(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.ensure_fin_initialization(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_fin_initialization(uuid, uuid) TO service_role;

-- ─── 2. Trigger de creación de tienda (TODO o NADA) ───────────────────────
CREATE OR REPLACE FUNCTION public.fin_trg_stores_init()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Inicialización automática e idempotente en la MISMA transacción del
  -- INSERT: si falla, la tienda no se crea (no queda "a medias").
  PERFORM public.ensure_fin_initialization(NEW.id, NEW.created_by);
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS fin_trg_stores_init ON public.stores;
CREATE TRIGGER fin_trg_stores_init
  AFTER INSERT ON public.stores
  FOR EACH ROW EXECUTE FUNCTION public.fin_trg_stores_init();

REVOKE ALL ON FUNCTION public.fin_trg_stores_init() FROM authenticated;
REVOKE ALL ON FUNCTION public.fin_trg_stores_init() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_trg_stores_init() TO service_role;

COMMENT ON FUNCTION public.ensure_fin_initialization(uuid, uuid) IS
 'CP-MASTER-001 P2: inicialización contable transaccional e idempotente de una tienda (generación activa GEN-0 + apertura cero documentada con entrada declarativa APERTURA_FIN). Protege tiendas ya contabilizadas (si ya hay generación activa: no-op). Invocada por el trigger de creación de tiendas y por el canal privilegiado (G-INIT) para inicializaciones controladas.';

COMMIT;
