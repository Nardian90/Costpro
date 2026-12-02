-- ============================================================================
-- ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — Fix de integridad de stock en la
-- confirmación de recepciones (sync_product_stock).
--
-- DEFECTO (descubierto por la batería de aislamiento de la puerta de datos,
-- corrida contra la BD E2E aislada el 2026-12-02):
--   confirm_pending_reception inserta UN movimiento de inventario por línea.
--   Cuando una recepción contiene DOS O MÁS LÍNEAS DEL MISMO PRODUCTO (el
--   flujo de borradores no lo impide; la UI lo desalienta), ambos movimientos
--   comparten la misma marca temporal (movement_date = created_at =
--   v_effective_date = NOW() de la transacción). El trigger
--   trg_sync_product_stock → sync_product_stock() resolvía «el último
--   movimiento» con:
--       ORDER BY sm.movement_date DESC, sm.created_at DESC LIMIT 1
--   Sin desempate único, el empate se resuelve de forma ARBITRARIA: puede
--   seleccionar el PRIMER movimiento y dejar products.stock_current =
--   balance_after de una línea intermedia, DESFASADO de inventory.quantity
--   (demostrado: recepción 10 CUP + 2 USD del mismo producto → inventory=12,
--   products.stock_current=10).
--
-- CORRECCIÓN:
--   El trigger ya recibe en NEW el movimiento recién insertado, cuyo
--   balance_after fue calculado por fn_sync_inventory_on_movement (BEFORE
--   INSERT) a partir del inventario actualizado. Usar NEW.balance_after es
--   EXACTAMENTE la semántica pretendida («stock tras ESTE movimiento»),
--   sin re-consulta con empates arbitrarios ni carrera con movimientos
--   concurrentes.
--
-- COMPATIBILIDAD:
--   · Un solo movimiento por producto (el caso de los flujos que deduplican):
--     NEW es el único/último → comportamiento IDÉNTICO al anterior.
--   · balance_after NULL (p. ej. restauración): sin cambio (COALESCE deja
--     el valor vigente; antes fijaba 0, lo cual podía borrar stock real).
--   · Las lecturas del kardex/SC-2-04 (saldo posterior) NO dependen de este
--     trigger: derivan del ledger stock_movements, que queda intacto.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_product_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
BEGIN
    -- Bypass durante restauración
    IF current_setting('app.restore_mode', true) = 'true' THEN
        RETURN NEW;
    END IF;

    -- ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: el stock del producto es el
    -- saldo tras ESTE movimiento (calculado por fn_sync_inventory_on_movement
    -- sobre el inventario ya actualizado). La re-consulta anterior resolvía
    -- empates de (movement_date, created_at) de forma arbitraria cuando una
    -- misma transacción insertaba varios movimientos del mismo producto
    -- (p. ej. recepciones multilínea) → products.stock_current quedaba
    -- desfasado de inventory.quantity.
    UPDATE public.products
    SET stock_current = COALESCE(NEW.balance_after, stock_current)
    WHERE id = NEW.product_id;

    RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.sync_product_stock() IS
  'ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: stock del producto = balance_after del movimiento recién insertado (NEW) — elimina el empate arbitrario de la re-consulta ORDER BY movement_date DESC, created_at DESC cuando una transacción inserta varios movimientos del mismo producto.';

COMMIT;
