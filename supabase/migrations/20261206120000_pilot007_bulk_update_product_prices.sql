-- ============================================================================
-- PILOT-007 — GATEWAY DE ESCRITURA DEL CATÁLOGO: RPC TRANSACCIONAL DE
-- PRECIOS MASIVOS (2026-12-06)
-- ============================================================================
--
-- Problema demostrado (docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-007 §3.1-L6):
-- `useBulkPriceUpdate` ejecuta CUATRO pasos NO atómicos desde el navegador
-- (SELECT products → UPSERT products → SELECT/UPSERS product_variants →
-- INSERT price_change_history):
--   · El CÁLCULO de precios corre en el CLIENTE (un cliente malicioso puede
--     enviar valores arbitrarios; el servidor solo recibe el resultado).
--   · Un fallo intermedio deja precios a medias (products actualizados,
--     variantes no) — «actualización parcial» prohibida por la misión §4.4.
--   · El INSERT de price_change_history VIAJA SIN tenant_id → la política
--     RLS `price_change_history_tenant_insert_with_check` (tenant_id =
--     current_user_tenant_id()) lo RECHAZA en silencio (el error no se
--     comprueba) → HOY el historial de precios masivos NO se registra.
--
-- Corrección: UNA RPC TRANSACCIONAL que hace TODO en una transacción:
--   1. Guards de entrada (campo/método/rango/límites — mismos valores que el
--      schema Zod del cliente: value ∈ [-100, 1000], field ∈
--      {price, precio_empresa, both}, method ∈ {markup, fixed_increment}).
--   2. UPDATE de SOLO los productos de p_store_id (filtro id + store_id —
--      mismo alcance que el SELECT+UPSERT actual).
--   3. UPDATE de SOLO las variantes cuyo producto padre pertenece a
--      p_store_id (mismo join que el cliente: product_variants ⋈ products).
--   4. INSERT del historial con tenant_id resuelto del SERVIDOR (stores) y
--      changed_by = auth.uid() — la auditoría deja de perderse.
--
-- FÓRMULA IDÉNTICA a la del cliente (redondeo a 2 decimales):
--   markup:          round(viejo * (1 + value/100), 2)
--   fixed_increment: round(viejo + value, 2)
--   precio_empresa nulo → hereda price (COALESCE), igual que el cliente.
--
-- SECURITY INVOKER (doctrina PILOT-003 `create_inventory_adjustment_draft`):
-- la RPC corre con los privilegios DEL QUE LLAMA (JWT del usuario vía la
-- puerta /api/catalog) — RLS queda como barrera final intacta:
--   · products_tenant_update (tenant + is_admin() OR store member).
--   · Variants member-access (vía producto padre has_store_access).
--   · price_change_history_tenant_insert (tenant + store member): si el
--     tenant de la tienda no coincide con el del usuario → excepción →
--     rollback completo (fail-closed, sin actualizaciones parciales).
--
-- Compatibilidad: no reemplaza ninguna función existente; objeto NUEVO
-- aditivo. Sin cambios de datos comerciales. Idempotente (CREATE OR REPLACE).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.bulk_update_product_prices(
  p_store_id    uuid,
  p_product_ids uuid[],
  p_variant_ids uuid[]  DEFAULT '{}',
  p_field       text    DEFAULT 'price',
  p_method      text    DEFAULT 'markup',
  p_value       numeric DEFAULT 0,
  p_change_params jsonb DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tenant_id        uuid;
  v_updated_products integer := 0;
  v_updated_variants integer := 0;
BEGIN
  -- ── 1. Guards de entrada (espejo del contrato Zod del cliente) ───────────
  IF p_store_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VALIDATION: storeId es obligatorio'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_field IS NULL OR p_field NOT IN ('price', 'precio_empresa', 'both') THEN
    RAISE EXCEPTION 'ERR_VALIDATION: campo de precio inválido (%)', p_field
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('markup', 'fixed_increment') THEN
    RAISE EXCEPTION 'ERR_VALIDATION: método de cálculo inválido (%)', p_method
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_value IS NULL OR p_value < -100 OR p_value > 1000 THEN
    RAISE EXCEPTION 'ERR_VALIDATION: el valor debe estar entre -100 y 1000 (%)', p_value
      USING ERRCODE = 'check_violation';
  END IF;
  IF (coalesce(array_length(p_product_ids, 1), 0) = 0)
     AND (coalesce(array_length(p_variant_ids, 1), 0) = 0) THEN
    RAISE EXCEPTION 'ERR_VALIDATION: se requiere al menos un producto o variante'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(array_length(p_product_ids, 1), 0) > 500
     OR coalesce(array_length(p_variant_ids, 1), 0) > 500 THEN
    RAISE EXCEPTION 'ERR_VALIDATION: máximo 500 productos y 500 variantes por lote'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Tenant de la tienda (misma resolución que resolveStoreTenantId del
  -- cliente, pero DEL SERVIDOR; RLS de stores filtra tiendas ajenas).
  SELECT s.tenant_id INTO v_tenant_id FROM public.stores s WHERE s.id = p_store_id;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: tienda no encontrada o sin tenant'
      USING ERRCODE = 'P0002';
  END IF;

  -- ── 2. UPDATE de productos (SOLO de p_store_id; fórmula del cliente) ─────
  WITH matched AS (
    SELECT p.id
      FROM public.products p
     WHERE p.id = ANY (p_product_ids)
       AND p.store_id = p_store_id
       FOR UPDATE
  )
  UPDATE public.products p
     SET updated_at = now(),
         price          = CASE WHEN p_field IN ('price', 'both') THEN
                          CASE WHEN p_method = 'markup' THEN
                            round(coalesce(p.price, 0) * (1 + p_value / 100.0), 2)
                          ELSE
                            round(coalesce(p.price, 0) + p_value, 2)
                          END END,
         precio_empresa = CASE WHEN p_field IN ('precio_empresa', 'both') THEN
                          CASE WHEN p_method = 'markup' THEN
                            round(coalesce(coalesce(p.precio_empresa, p.price), 0) * (1 + p_value / 100.0), 2)
                          ELSE
                            round(coalesce(coalesce(p.precio_empresa, p.price), 0) + p_value, 2)
                          END END
    FROM matched m
   WHERE p.id = m.id;
  GET DIAGNOSTICS v_updated_products = ROW_COUNT;

  -- Compatibilidad con el error actual del cliente («No se encontraron
  -- productos») cuando NINGÚN producto del lote pertenece a la tienda.
  IF v_updated_products = 0 AND coalesce(array_length(p_product_ids, 1), 0) > 0 THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no se encontraron productos de la tienda en el lote'
      USING ERRCODE = 'P0002';
  END IF;

  -- ── 3. UPDATE de variantes (solo si su producto pertenece a p_store_id;
  --        mismo join del cliente: product_variants ⋈ products.store_id) ───
  WITH matched AS (
    SELECT pv.id
      FROM public.product_variants pv
      JOIN public.products p ON p.id = pv.product_id
     WHERE pv.id = ANY (p_variant_ids)
       AND p.store_id = p_store_id
       FOR UPDATE OF pv
  )
  UPDATE public.product_variants pv
     SET updated_at = now(),
         price          = CASE WHEN p_field IN ('price', 'both') THEN
                          CASE WHEN p_method = 'markup' THEN
                            round(coalesce(pv.price, 0) * (1 + p_value / 100.0), 2)
                          ELSE
                            round(coalesce(pv.price, 0) + p_value, 2)
                          END END,
         precio_empresa = CASE WHEN p_field IN ('precio_empresa', 'both') THEN
                          CASE WHEN p_method = 'markup' THEN
                            round(coalesce(coalesce(pv.precio_empresa, pv.price), 0) * (1 + p_value / 100.0), 2)
                          ELSE
                            round(coalesce(coalesce(pv.precio_empresa, pv.price), 0) + p_value, 2)
                          END END
    FROM matched m
   WHERE pv.id = m.id;
  GET DIAGNOSTICS v_updated_variants = ROW_COUNT;

  -- ── 4. Historial de precios (tenant DEL SERVIDOR + actor real) ───────────
  -- Antes el INSERT viajaba sin tenant_id y RLS lo rechazaba en silencio.
  INSERT INTO public.price_change_history (
    store_id, tenant_id, field_changed, change_method, change_params,
    affected_count, changed_by
  ) VALUES (
    p_store_id,
    v_tenant_id,
    p_field,
    p_method,
    coalesce(
      p_change_params,
      jsonb_build_object('value', p_value, 'product_count', v_updated_products, 'variant_count', v_updated_variants)
    ),
    v_updated_products + v_updated_variants,
    auth.uid()
  );

  RETURN jsonb_build_object(
    'updated_products', v_updated_products,
    'updated_variants', v_updated_variants
  );
END;
$function$;

-- ACL certificada (patrón PILOT-003): ejecución para la sesión autenticada
-- (la puerta invoca con JWT del usuario) y service_role (operaciones internas
-- del servidor). Sin EXECUTE para anon ni PUBLIC (los default privileges del
-- proyecto otorgan EXECUTE a anon en funciones nuevas de public — se revoca
-- explícitamente, misma postura que create_inventory_adjustment_draft y las
-- managed_*: fail-closed, la barrera real es la sesión + RLS).
REVOKE ALL ON FUNCTION public.bulk_update_product_prices(uuid, uuid[], uuid[], text, text, numeric, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bulk_update_product_prices(uuid, uuid[], uuid[], text, text, numeric, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.bulk_update_product_prices(uuid, uuid[], uuid[], text, text, numeric, jsonb) TO authenticated, service_role;
