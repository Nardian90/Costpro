-- ============================================================================
-- Migration: 20261204150000_pilot003_create_inventory_adjustment_draft.sql
-- Misión:    ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — Ajustes server-side atómicos
-- Fecha:     2026-12-04
-- ============================================================================
-- PROPÓSITO: unidad transaccional REAL para la creación de borradores de
-- ajuste documental. El flujo histórico ejecutaba 2 INSERT independientes
-- desde el navegador (cabecera + líneas) SIN transacción: un fallo del
-- segundo INSERT dejaba cabeceras huérfanas y un reintento creaba
-- documentos duplicados.
--
-- MECANISMO ELEGIDO (DIAGNOSTICO PILOT-003 §5, plan B tras la evidencia E2E):
--   El insert anidado PostgREST (una petición = un statement) NO es viable
--   aquí: PostgREST no reconoce la relación para el insert anidado en este
--   esquema (evidencia CI 47203315558: «Could not find the
--   'inventory_adjustment_items' column of 'inventory_adjustments' in the
--   schema cache»). La alternativa con las garantías exigidas por la misión
--   («todo el ajuste se crea correctamente o no se crea»; «una función RPC de
--   PostgreSQL que ejecute el conjunto completo dentro de una única
--   transacción») es una función RPC: UNA llamada = UNA transacción.
--
-- DECISIÓN DE PRIVILEGIOS (justificación explícita, misión §4):
--   * SECURITY INVOKER — la función corre con los permisos del usuario que
--     llama (authenticated, vía JWT). Las políticas RLS de
--     inventory_adjustments (insert: membresía ACTIVA en la tienda) y de
--     inventory_adjustment_items («Allow related access for items»:
--     adjustment_id ∈ inventory_adjustments) se evalúan normal, SIN elevar
--     privilegios. No hay superficie de SECURITY DEFINER que revisar: la
--     función NO concede ninguna capacidad que el usuario no tenga ya por RLS
--     (la única diferencia es que cabecera y líneas comparten UNA
--     transacción).
--   * El actor real es auth.uid() — nunca un p_user_id del navegador.
--   * ACL estándar del repo: REVOKE PUBLIC/anon; GRANT authenticated +
--     service_role.
--
-- POR QUÉ NO RLS-only con 2 statements desde la puerta: una secuencia de
-- llamadas independientes NO es una transacción (misión §4: «No simules
-- atomicidad con varios INSERT o UPDATE independientes»).
--
-- VALIDACIÓN: aplicada al proyecto E2E aislado (CostproE2E) por el apilador
-- oficial; batería E2E del smoke set valida creación atómica (2 líneas → 1
-- cabecera + 2 items), rechazo de líneas inválidas SIN cabecera huérfana e
-- idempotencia de confirmación. APLICACIÓN EN PRODUCCIÓN: PENDIENTE de
-- autorización explícita del propietario (misión §7) — el gateway degradará
-- al patrón Recepciones (secuencia con limpieza compensatoria) mientras la
-- función no exista en producción (detección PGRST202, aviso estructurado).
-- ============================================================================

-- ─── UP ─────────────────────────────────────────────────────────────────────
BEGIN;

-- Guard fail-closed: las tablas base deben existir (estado inesperado → abortar)
DO $p003_guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('inventory_adjustments', 'inventory_adjustment_items', 'products')
  ) THEN
    RAISE EXCEPTION 'P003-GUARD: tablas base de ajustes ausentes — estado inesperado, abortando';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'inventory_adjustment_reason'
  ) THEN
    RAISE EXCEPTION 'P003-GUARD: el enum inventory_adjustment_reason no existe — estado inesperado, abortando';
  END IF;
END;
$p003_guard$;

CREATE OR REPLACE FUNCTION public.create_inventory_adjustment_draft(
  p_store_id uuid,
  p_reason text,
  p_notes text,
  p_items jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $func$
DECLARE
  v_adj_id uuid;
  v_uid uuid := auth.uid();
  v_items_count int;
  v_distinct_products int;
  v_owned int;
  v_reason_ok boolean;
BEGIN
  -- Fail-closed: sin sesión de usuario no se crea nada (RLS exige el JWT)
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'ERR_UNAUTHENTICATED';
  END IF;

  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VALIDATION: p_store_id es requerido';
  END IF;

  -- Motivo: debe ser un valor válido del enum canónico (rechazo limpio)
  SELECT (p_reason IS NOT NULL AND p_reason IN (
    SELECT r::text FROM unnest(enum_range(NULL::public.inventory_adjustment_reason)) r
  )) INTO v_reason_ok;
  IF NOT v_reason_ok THEN
    RAISE EXCEPTION 'ERR_VALIDATION: reason no es un valor válido de inventory_adjustment_reason';
  END IF;

  IF p_notes IS NULL OR btrim(p_notes) = '' THEN
    RAISE EXCEPTION 'ERR_VALIDATION: la descripción (notes) es obligatoria';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ERR_VALIDATION: items debe ser un array no vacío';
  END IF;
  IF jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'ERR_VALIDATION: máximo 200 líneas por ajuste';
  END IF;

  -- Líneas bien formadas: product_id uuid + cantidades enteras >= 0 (<= 1M)
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) e
    WHERE (e->>'product_id') IS NULL
       OR (e->>'product_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR (e->>'expected_quantity') IS NULL
       OR (e->>'counted_quantity') IS NULL
       OR (e->>'expected_quantity')::text !~ '^[0-9]+(\.0+)?$'
       OR (e->>'counted_quantity')::text !~ '^[0-9]+(\.0+)?$'
       OR (e->>'expected_quantity')::numeric > 1000000
       OR (e->>'counted_quantity')::numeric > 1000000
  ) THEN
    RAISE EXCEPTION 'ERR_VALIDATION: línea inválida (product_id uuid y cantidades enteras >= 0)';
  END IF;

  -- Sin productos duplicados dentro del documento
  SELECT count(*), count(DISTINCT (e->>'product_id')::uuid)
    INTO v_items_count, v_distinct_products
    FROM jsonb_array_elements(p_items) e;
  IF v_items_count <> v_distinct_products THEN
    RAISE EXCEPTION 'ERR_VALIDATION: cada producto solo puede aparecer una vez en el ajuste';
  END IF;

  -- Pertenencia de productos: SELECT acotado por RLS del usuario — si falta
  -- alguno (ajeno o inexistente), la unidad completa se rechaza SIN escribir
  SELECT count(*) INTO v_owned
    FROM public.products
    WHERE store_id = p_store_id
      AND id IN (SELECT (e->>'product_id')::uuid FROM jsonb_array_elements(p_items) e);
  IF v_owned <> v_items_count THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: hay productos que no existen en la tienda indicada (o no tienes acceso a ellos)';
  END IF;

  -- ── UNIDAD TRANSACCIONAL ────────────────────────────────────────────────
  -- Cabecera y líneas dentro de UNA transacción (una función = una
  -- transacción): un fallo en cualquier punto revierte TODO. La política
  -- RLS de items («Allow related access for items»: adjustment_id ∈
  -- inventory_adjustments) se satisface porque la cabecera ya existe en la
  -- transacción al insertar las líneas.
  INSERT INTO public.inventory_adjustments (store_id, created_by, status, reason, notes)
  VALUES (p_store_id, v_uid, 'pending', p_reason::public.inventory_adjustment_reason, btrim(p_notes))
  RETURNING id INTO v_adj_id;

  INSERT INTO public.inventory_adjustment_items (adjustment_id, product_id, expected_quantity, counted_quantity)
  SELECT v_adj_id,
         (e->>'product_id')::uuid,
         (e->>'expected_quantity')::int,
         (e->>'counted_quantity')::int
    FROM jsonb_array_elements(p_items) e;

  RETURN jsonb_build_object('id', v_adj_id, 'status', 'pending', 'items_count', v_items_count);
END;
$func$;

-- ACL estándar del repo (superficie mínima: usuarios autenticados)
REVOKE EXECUTE ON FUNCTION public.create_inventory_adjustment_draft(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_inventory_adjustment_draft(uuid, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_inventory_adjustment_draft(uuid, text, text, jsonb) TO service_role;

COMMENT ON FUNCTION public.create_inventory_adjustment_draft(uuid, text, text, jsonb) IS
  'PILOT-003 (20261204150000): unidad transaccional de creación de borradores de ajuste — cabecera + líneas en UNA transacción (fin del doble INSERT del navegador sin transacción). SECURITY INVOKER: RLS de ambas tablas aplica con el JWT del usuario (membresía activa de la tienda); sin elevación de privilegios. Actor real = auth.uid(). Fail-closed: ERR_UNAUTHENTICATED sin sesión; ERR_VALIDATION ante motivo/reason/líneas inválidas, duplicados o topes; ERR_NOT_FOUND si algún producto no pertenece a la tienda. ACL: authenticated + service_role.';

-- Verificación de la superficie (fail-closed)
DO $p003_verify$
DECLARE
  v_def text;
  v_acl text;
  v_invoker boolean; -- pg_proc.prosecdef (false = SECURITY INVOKER)
BEGIN
  SELECT pg_get_functiondef(p.oid), p.prosecdef INTO v_def, v_invoker
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'create_inventory_adjustment_draft'
      AND pg_get_function_identity_arguments(p.oid) = 'p_store_id uuid, p_reason text, p_notes text, p_items jsonb';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'P003-VERIFY: la función no existe tras la emisión';
  END IF;
  -- SECURITY INVOKER es el default y NO se imprime en pg_get_functiondef;
  -- la verificación canónica es pg_proc.prosecdef (false = invoker). Bajo
  -- invoker las políticas RLS evalúan al usuario llamante (JWT del usuario).
  IF v_invoker IS NOT FALSE THEN
    RAISE EXCEPTION 'P003-VERIFY: la función debe ser SECURITY INVOKER (sin elevación de privilegios)';
  END IF;
  IF v_def LIKE '%SECURITY DEFINER%' THEN
    RAISE EXCEPTION 'P003-VERIFY: la definición no debe contener SECURITY DEFINER';
  END IF;
  IF v_def NOT LIKE '%ERR_UNAUTHENTICATED%' OR v_def NOT LIKE '%ERR_VALIDATION%' OR v_def NOT LIKE '%ERR_NOT_FOUND%' THEN
    RAISE EXCEPTION 'P003-VERIFY: faltan los guards fail-closed en el cuerpo';
  END IF;

  SELECT coalesce(array_to_string(array_agg(r.grantee || '=' || r.privilege_type), ','), '')
    INTO v_acl
    FROM information_schema.role_routine_grants r
    WHERE r.specific_schema = 'public'
      AND r.routine_name = 'create_inventory_adjustment_draft'
      AND r.privilege_type = 'EXECUTE';
  IF v_acl NOT LIKE '%authenticated%' OR v_acl NOT LIKE '%service_role%' THEN
    RAISE EXCEPTION 'P003-VERIFY: ACL divergente tras la emisión (%)', v_acl;
  END IF;

  RAISE NOTICE 'P003-VERIFY: función transaccional emitida, SECURITY INVOKER (prosecdef=false), guards y ACL correctos (%)', v_acl;
END;
$p003_verify$;

COMMIT;

-- ─── DOWN ───────────────────────────────────────────────────────────────────
-- DROP FUNCTION IF EXISTS public.create_inventory_adjustment_draft(uuid, text, text, jsonb);
-- La reversión elimina la unidad transaccional: el gateway degradaría al
-- patrón compensatorio (ventana de despliegue) y la creación de borradores
-- dejaría de ser atómica. NO se automatiza: la política de reversiones del
-- repo exige expediente explícito.
-- ============================================================================
