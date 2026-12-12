-- ============================================================================
-- R-19 (CAT-005) — PROTECCIÓN DE PRECIOS POR ROL: `clerk` NO puede modificar
-- precios. Misión ADNEGOCIO-R19-PRICE-ROLE-ENFORCEMENT-001 · 2026-12-12.
-- ============================================================================
--
-- REGLA DE NEGOCIO (decisión expresa del propietario — no consultar de nuevo):
--   El rol `clerk` NO puede modificar precios. Campos protegidos:
--     · products: price, precio_empresa, cost_price y sus monedas
--       (price_currency, precio_empresa_currency — un precio es magnitud+
--       moneda: voltear CUP→USD sin tocar el monto ES un cambio de precio).
--     · product_variants: price, precio_empresa.
--   La prohibición cubre TODOS los caminos: edición individual (API
--   /api/catalog/products/[id] y /api/catalog/variants/[id]), masiva
--   (RPC bulk_update_product_prices y upsert del bulk-import) y escritura
--   directa por PostgREST/RPC de un usuario autenticado con rol clerk.
--   Los DEMÁS roles (admin, manager, encargado, warehouse, usuario, ...) y
--   service_role/procesos internos autorizados conservan EXACTAMENTE sus
--   permisos actuales; el clerk conserva la edición del resto de campos del
--   producto (nombre, descripción, categoría, etc.).
--
-- MECANISMO (límite de confianza efectivo = BASE DE DATOS):
--   Las policies RLS no pueden comparar OLD vs NEW (USING ve la fila vieja,
--   WITH CHECK la nueva — nunca ambas), por lo que la prohibición se aplica
--   con un trigger BEFORE UPDATE que:
--     1. Solo actúa si un campo de precio CAMBIA (IS DISTINCT FROM): envíos
--        con precio idéntico y ediciones de otros campos pasan franco.
--     2. Solo actúa si hay actor autenticado (auth.uid() IS NOT NULL):
--        service_role y procesos internos (sin sub en el JWT) pasan intactos.
--     3. Reutiliza los helpers canónicos existentes (misma fuente de verdad
--        sobre user_store_memberships — SIN nueva matriz de permisos):
--        is_admin() + has_store_role_as(actor, tienda, ARRAY['clerk'])
--        (incluye el bypass admin de has_store_role_as para perfiles
--        admin/superadmin).
--   Al ser trigger, la regla resiste llamadas directas a la BD (PostgREST,
--   RPC SECURITY INVOKER como bulk_update_product_prices, upsert masivo con
--   ON CONFLICT DO UPDATE). PILOT-007 INTACTO: la auditoría de precios
--   (audit_logs 'price_change' y price_change_history) sigue registrando los
--   cambios de los roles autorizados; una llamada de clerk rechazada aborta
--   ANTES de cualquier escritura (fail-closed, sin escrituras parciales —
--   la RPC masiva es transaccional y el upsert reverierte completo).
--
-- NO TOCA: policies RLS existentes (products_tenant_update y gemelas siguen
--   vigentes — aislamiento tenant/tienda intacto), create_sale_v2 ni ninguna
--   RPC certificada, permisos de otros roles, inventario/ventas/recepción/
--   finanzas. Alta de productos/variantes NUEVOS con precio inicial sigue
--   permitida (creación ≠ modificación de un precio existente).
--
-- Convención §7 (DROP+CREATE+ACL). Idempotente. Sin cambios de datos.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.catalog_guard_clerk_price_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $function$
DECLARE
  v_store_id uuid;
  v_actor    uuid := auth.uid();
BEGIN
  -- Sin actor autenticado (service_role / procesos internos autorizados):
  -- paso franco (requisito: operaciones internas legítimas intactas).
  IF v_actor IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'products' THEN
    v_store_id := NEW.store_id;
    -- ¿Cambió algún campo de precio (monto o moneda)? IS DISTINCT FROM es
    -- NULL-safe y NO bloquea envíos con valor idéntico: el clerk conserva la
    -- edición del resto de campos del producto.
    IF NOT (
           NEW.price                   IS DISTINCT FROM OLD.price
        OR NEW.precio_empresa          IS DISTINCT FROM OLD.precio_empresa
        OR NEW.cost_price              IS DISTINCT FROM OLD.cost_price
        OR NEW.price_currency          IS DISTINCT FROM OLD.price_currency
        OR NEW.precio_empresa_currency IS DISTINCT FROM OLD.precio_empresa_currency
    ) THEN
      RETURN NEW;
    END IF;
  ELSE  -- product_variants: la tienda se resuelve por el producto padre.
    SELECT p.store_id INTO v_store_id
      FROM public.products p
     WHERE p.id = NEW.product_id;
    IF NOT (
           NEW.price          IS DISTINCT FROM OLD.price
        OR NEW.precio_empresa IS DISTINCT FROM OLD.precio_empresa
    ) THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Prohibición EXCLUSIVA del rol clerk (decisión del propietario). Admin
  -- (is_admin, bypass de has_store_role_as) y cualquier otro rol de
  -- membresía conservan sus permisos actuales.
  IF v_store_id IS NOT NULL
     AND NOT public.is_admin()
     AND public.has_store_role_as(v_actor, v_store_id, ARRAY['clerk']::text[])
  THEN
    RAISE EXCEPTION
      'ERR_CLERK_PRICE_CHANGE_FORBIDDEN: el rol clerk no puede modificar precios (R-19/CAT-005) — tabla % id %',
      TG_TABLE_NAME, NEW.id
      USING ERRCODE = '42501',
            HINT = 'Los campos de precio (price, precio_empresa, cost_price y sus monedas; variantes incluidas) solo los modifican los demás roles; el clerk conserva la edición del resto de campos del producto.';
  END IF;

  RETURN NEW;
END;
$function$;

-- ACL espejo (patrón fail-closed del proyecto): sin EXECUTE para anon/PUBLIC.
REVOKE ALL ON FUNCTION public.catalog_guard_clerk_price_lock() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.catalog_guard_clerk_price_lock() FROM anon;
GRANT EXECUTE ON FUNCTION public.catalog_guard_clerk_price_lock() TO authenticated, service_role;

COMMENT ON FUNCTION public.catalog_guard_clerk_price_lock() IS
  'R-19 (CAT-005): guard de precio por rol — clerk NO modifica precios (price, precio_empresa, cost_price y monedas en products; price/precio_empresa en product_variants). Helpers canónicos is_admin()/has_store_role_as sobre user_store_memberships; solo actúa con actor autenticado y cambio real de precio (IS DISTINCT FROM).';

DROP TRIGGER IF EXISTS trg_products_clerk_price_lock ON public.products;
CREATE TRIGGER trg_products_clerk_price_lock
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_clerk_price_lock();

DROP TRIGGER IF EXISTS trg_product_variants_clerk_price_lock ON public.product_variants;
CREATE TRIGGER trg_product_variants_clerk_price_lock
  BEFORE UPDATE ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_clerk_price_lock();
