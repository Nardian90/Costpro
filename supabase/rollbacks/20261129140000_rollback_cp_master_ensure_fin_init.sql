-- ============================================================================
-- Rollback: 20261129140000_rollback_cp_master_ensure_fin_init.sql
-- Misión:    CP-MASTER-001 (V2) · Ciclo 2
-- ============================================================================
-- Elimina el trigger de inicialización automática y las 2 funciones.
--
-- NO toca datos: las generaciones/aperturas/entradas creadas por la función
-- en tiendas nuevas pertenecen a esas tiendas y no se eliminan aquí (su
-- gestión es la de cualquier dato contable).
-- ============================================================================
BEGIN;

DROP TRIGGER IF EXISTS fin_trg_stores_init ON public.stores;
DROP FUNCTION IF EXISTS public.fin_trg_stores_init();
DROP FUNCTION IF EXISTS public.ensure_fin_initialization(uuid, uuid);

COMMIT;
