-- ============================================================================
-- Migration: 20261218130000_cp_inv004_reservation_expiry_scheduler.sql
-- CP-INV-004 (R-24) — scheduler de expiración de reservas (ciclo diario 2026-12-18)
-- RISK-REGISTER R-24 (INV-004/INV-006) — ciclo diario 2026-12-18 (agente diario)
-- ============================================================================
-- HALLAZGO R-24 (medido, BD aislada CostproE2E + stream de migraciones):
--   La regla INV-004 «Reservas con expiración 24h» existe como DISEÑO pero
--   está MUERTA en producción:
--     · 20260802000002_v2_12_42 crea inventory_reservations y make
--       create_transfer reservar stock ACTIVE (multi-propósito TRANSFER/SALE/OT).
--     · 20260803000006_v2_13_6 añade expires_at TIMESTAMPTZ DEFAULT
--       (now() + interval '24 hours') y release_expired_reservations()
--       (SECURITY DEFINER), con el comentario: «debe llamarse via pg_cron o
--       cron externo … No creamos el cron.schedule aquí».
--     · 20260804000001_v2_13_10 corrige el cast uuid del audit log.
--     · 20260916000001 (REM-INV-6, superficie certificada) re-emite la función
--       byte-consistente; ningún cron.schedule aparece jamás en el stream.
--   Efecto real: reservas ACTIVE eternas de transferencias PENDIENTE → el
--   stock disponible resta SUM(reservas ACTIVE) (create_transfer:417 y
--   get_available_stock) ⇒ unidades bloqueadas indefinidamente; y si la
--   reserva se libera tarde y el doc sigue PENDIENTE, confirm_transfer
--   falla fail-closed (ERR_RESERVATION_NOT_FOUND tras liberación o
--   ERR_INSUFFICIENT_STOCK_AT_CONFIRM con disponible<0) ⇒ atascado con
--   cancelación manual (catálogo INV-004). El cron horario ADEMÁS sana las
--   reservas huérfanas que deja el overload antiguo cancel_transfer/1
--   (medido en vivo: cancel_transfer/1 NO libera reservas; cancel_transfer/3 sí).
-- FIX MÍNIMO (infraestructura de scheduling; SIN re-emisión de funciones):
--   agenda el job pg_cron EXACTO que documentó 20260803000006 (nombre
--   'release_expired_reservations', horario '0 * * * *', comando
--   'SELECT public.release_expired_reservations()').
--   · Guard fail-safe: si pg_cron no está instalado, el DO block hace NO-OP
--     con NOTICE (la aplicación §11g no rompe; el plan queda en el expediente
--     del ciclo). pg_cron 1.6.4 medido instalado en la aislada CostproE2E.
--   · Idempotente: desagenda previamente cualquier job con el MISMO jobname
--     (cron.unschedule por jobid) y re-agenda ⇒ re-ejecución = exactamente 1 job.
--   · Sin FORCE RLS en audit_logs/inventory_reservations (medido:
--     relforcerowsecurity=false, owner=postgres) y la función es SECURITY
--     DEFINER owned by postgres ⇒ la ejecución vía pg_cron (postgres) se
--     comporta exactamente igual que la llamada autenticada actual.
-- REGLAS (CP-BRA-001):
--   · INV-004 «Reservas con expiración 24h»: pasa de PARCIAL a efectiva.
--   · INV-006 «Confirmación atómica doble movimiento»: SIN cambios — el diff
--     no contiene CREATE OR REPLACE FUNCTION ni CREATE TRIGGER; confirm_transfer,
--     cancel_transfer, create_transfer y register_stock_movement intactos.
--   · Sin superficies CRÍTICAS certificadas tocadas (FIN-*, POS-001,
--     INV-003/005, PUR-001) — §6 fila 2 aplicable (riesgo AUTO P3).
-- PRIMERA EJECUCIÓN EN PRODUCCIÓN (nota para §11g): el primer tick horario
--   liberará cualquier reserva ACTIVE con expires_at vencido. Ese es el
--   comportamiento DISEÑADO por INV-004 (24h) desde 2026-08-03; el catálogo
--   documenta el remedio operativo del caso (cancelación manual del doc).
-- ============================================================================

DO $$
DECLARE
  v_ext        boolean;
  v_removed    integer := 0;
  r            record;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') INTO v_ext;

  IF v_ext THEN
    -- Idempotencia: eliminar agendas previas del MISMO jobname (por jobid,
    -- API oficial cron.unschedule) y re-agendar.
    FOR r IN SELECT jobid FROM cron.job WHERE jobname = 'release_expired_reservations'
    LOOP
      IF cron.unschedule(r.jobid) THEN
        v_removed := v_removed + 1;
      END IF;
    END LOOP;

    -- Job EXACTO documentado en 20260803000006_v2_13_6 (comentario original).
    PERFORM cron.schedule(
      'release_expired_reservations',
      '0 * * * *',
      'SELECT public.release_expired_reservations()'
    );

    RAISE NOTICE 'INV-004 (R-24): job pg_cron release_expired_reservations agendado (0 * * * *); agendas previas eliminadas=%', v_removed;
  ELSE
    RAISE NOTICE 'INV-004 (R-24): pg_cron NO instalado — schedule omitido (fail-safe). Instalar pg_cron y re-aplicar, o invocar release_expired_reservations() por canal gobernado.';
  END IF;
END
$$;
-- ============================================================================
-- DOWN (documentado; no ejecutado): FOR r IN SELECT jobid FROM cron.job WHERE
--   jobname='release_expired_reservations' LOOP PERFORM cron.unschedule(r.jobid);
--   END LOOP; — vuelve al estado previo (sin agenda; regla INV-04 muerta de nuevo).
-- ============================================================================
