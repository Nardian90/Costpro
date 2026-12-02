-- Rollback de 20261202000000_recep_gw_sync_product_stock_tiebreak.sql
-- (ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001)
--
-- Restaura la definición anterior de sync_product_stock (re-consulta con
-- ORDER BY movement_date DESC, created_at DESC LIMIT 1), que puede dejar
-- products.stock_current desfasado de inventory.quantity cuando una
-- transacción inserta varios movimientos del mismo producto con la misma
-- marca temporal. Solo para revertir de forma controlada si se detectara
-- una regresión; el estado anterior es el defecto documentado.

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

    UPDATE public.products
    SET stock_current = COALESCE(
        (SELECT sm.balance_after
         FROM public.stock_movements sm
         WHERE sm.product_id = NEW.product_id
         ORDER BY sm.movement_date DESC, sm.created_at DESC
         LIMIT 1),
        0
    )
    WHERE id = NEW.product_id;

    RETURN NEW;
END;
$function$;

COMMIT;
