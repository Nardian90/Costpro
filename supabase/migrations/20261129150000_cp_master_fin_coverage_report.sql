-- ============================================================================
-- Migration: 20261129150000_cp_master_fin_coverage_report.sql
-- Misión:    CP-MASTER-001 (V2) · Prioridad 3 — cobertura contable e
--            instrumentación (§12 de la misión; diseño cap. 9 del Ciclo 1)
-- Fecha:     2026-11-29
-- ============================================================================
-- fin_coverage_report(p_store_id, p_from, p_to): RPC de SOLO LECTURA (STABLE,
-- SECURITY DEFINER) que devuelve, POR TIENDA Y TIPO DOCUMENTAL, el estado real
-- de cobertura contable:
--   · universo operativo (documento en estado terminal del tipo),
--   · documentos con asiento posted EN LA GENERACIÓN ACTIVA de su tienda,
--   · con asiento SOLO en generaciones superseded,
--   · SIN asiento en ninguna generación,
--   · asientos reversados (evidencia de reversión),
--   · errores de contabilización PENDIENTES (fin_posting_errors sin
--     resolved_at — incluye los SKIP_SIN_REGLA / SKIP_SIN_EFECTOS del fix
--     20261129120000) y SKIP resueltos (skip→asiento),
--   · fecha del último documento y del último asiento.
--
-- GATE de gestión (§11.1 de la misión): is_admin() (consolidado, todas las
-- tiendas) o can_manage_store_as(auth.uid(), p_store_id) para una tienda
-- concreta (admin/superadmin/manager/encargado de SU tienda). Sin tienda y
-- sin admin → EXCEPCIÓN permission denied. Costo y POS: sin acceso.
--
-- Universo documental por tipo (verificado en vivo 2026-11-29):
--   transactions→completed · issue_slips→completed · receipts→active ·
--   received_services→active · devolutions→completed ·
--   cash_flow_documents→confirmado · commission_payments→paid ·
--   inventory_adjustments→confirmed · demás tipos → todo estado (sus
--   tablas están vacías o en draft).
--
-- ACL: función de cara a la APP (la consumen los reportes de gestión como
-- usuario autenticado) → GRANT EXECUTE authenticated + service_role
-- EXPLÍCITOS (convergencia del contrato de superficie) + REVOKE PUBLIC/anon.
--
-- Pruebas: scripts/e2e/cp-master-p3-coverage-battery.mjs (CostproE2E) +
-- vitest estático src/__tests__/migrations/cp-master-p3-coverage-migration.test.ts
-- Rollback: supabase/rollbacks/20261129150000_rollback_cp_master_fin_coverage_report.sql
-- STABLE: no escribe nada; idempotente por definición.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fin_coverage_report(
  p_store_id uuid DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
 RETURNS TABLE (
   store_id uuid,
   store_name text,
   doc_type text,
   universo int,
   con_asiento int,
   en_generacion_activa int,
   en_superseded int,
   sin_asiento int,
   asientos_reversados int,
   errores_pendientes int,
   skips_resueltos int,
   ultimo_documento text,
   ultimo_asiento text
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_store uuid;
  v_store_name text;
  v_gen_activa uuid;
  v_filtro_estado text;
  v_filtro_fecha text;
  v_universo int; v_con_asiento int; v_en_activa int; v_sin_asiento int;
  v_reversados int; v_err_pend int; v_skip_res int;
  v_ult_doc text; v_ult_asiento text;
BEGIN
  -- ── GATE de gestión (fail-closed) ──────────────────────────────────────
  IF NOT public.is_admin() THEN
    IF p_store_id IS NULL THEN
      RAISE EXCEPTION 'ERR_PERMISSION_DENIED: vista consolidada solo para admin/superadmin';
    END IF;
    IF NOT public.can_manage_store_as(auth.uid(), p_store_id) THEN
      RAISE EXCEPTION 'ERR_PERMISSION_DENIED: sin acceso de gestión a la tienda %', p_store_id;
    END IF;
  END IF;

  FOR v_store, v_store_name IN
    SELECT s.id, s.name
      FROM public.stores s
     WHERE (p_store_id IS NULL OR s.id = p_store_id)
       AND NOT s.is_archived
     ORDER BY s.name
  LOOP
    SELECT public.fin_active_generation(v_store) INTO v_gen_activa;

    FOR r IN
      SELECT dt.code AS doctype, dt.source_table AS src
        FROM public.fin_document_types dt
       WHERE dt.is_active AND dt.is_postable
         AND dt.source_table IS NOT NULL
         AND dt.source_table NOT LIKE '%(%'
       ORDER BY dt.sort_order
    LOOP
      v_filtro_estado := CASE r.src
        WHEN 'transactions'          THEN 'd.status = ''completed'''
        WHEN 'issue_slips'           THEN 'd.status = ''completed'''
        WHEN 'receipts'              THEN 'd.status = ''active'''
        WHEN 'received_services'     THEN 'd.status = ''active'''
        WHEN 'devolutions'           THEN 'd.status = ''completed'''
        WHEN 'cash_flow_documents'   THEN 'd.status = ''confirmado'''
        WHEN 'commission_payments'   THEN 'd.status = ''paid'''
        WHEN 'inventory_adjustments' THEN 'd.status = ''confirmed'''
        ELSE 'TRUE'
      END;
      v_filtro_fecha := CASE
        WHEN p_from IS NOT NULL AND p_to IS NOT NULL
          THEN format('AND d.created_at::date BETWEEN %L AND %L', p_from, p_to)
        ELSE ''
      END;

      BEGIN
        EXECUTE format('
          SELECT count(*)::int,
                 count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM public.fin_entries e
                    WHERE e.document_type = %1$L AND e.document_id = d.id
                      AND e.status = ''posted''))::int,
                 count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM public.fin_entries e
                    WHERE e.document_type = %1$L AND e.document_id = d.id
                      AND e.status = ''posted''
                      AND e.generation_id = %6$L))::int,
                 count(*) FILTER (WHERE NOT EXISTS (
                    SELECT 1 FROM public.fin_entries e
                    WHERE e.document_type = %1$L AND e.document_id = d.id
                      AND e.status = ''posted''))::int,
                 (SELECT count(*)::int FROM public.fin_entries e
                   WHERE e.document_type = %1$L AND e.status = ''reversed''
                     AND e.store_id = %2$L)::int,
                 (SELECT count(*)::int FROM public.fin_posting_errors pe
                   WHERE pe.document_type = %1$L AND pe.store_id = %2$L
                     AND pe.resolved_at IS NULL)::int,
                 (SELECT count(*)::int FROM public.fin_posting_errors pe
                   WHERE pe.document_type = %1$L AND pe.store_id = %2$L
                     AND pe.resolved_at IS NOT NULL)::int,
                 max(d.created_at)::text,
                 (SELECT max(e.posted_at)::text FROM public.fin_entries e
                   WHERE e.document_type = %1$L AND e.store_id = %2$L
                     AND e.status = ''posted'')
            FROM public.%3$I d
           WHERE d.store_id = %2$L AND %4$s %5$s',
          r.doctype, v_store, r.src, v_filtro_estado, v_filtro_fecha, v_gen_activa)
          INTO v_universo, v_con_asiento, v_en_activa,
               v_sin_asiento, v_reversados, v_err_pend,
               v_skip_res, v_ult_doc, v_ult_asiento;

        IF v_universo > 0 OR v_err_pend > 0 OR v_skip_res > 0 THEN
          store_id := v_store;
          store_name := v_store_name;
          doc_type := r.doctype;
          universo := v_universo;
          con_asiento := v_con_asiento;
          en_generacion_activa := v_en_activa;
          en_superseded := greatest(v_con_asiento - v_en_activa, 0);
          sin_asiento := v_sin_asiento;
          asientos_reversados := v_reversados;
          errores_pendientes := v_err_pend;
          skips_resueltos := v_skip_res;
          ultimo_documento := v_ult_doc;
          ultimo_asiento := v_ult_asiento;
          RETURN NEXT;
        END IF;
      EXCEPTION WHEN others THEN
        -- Tipo documental con esquema incompatible (p. ej. tabla sin store_id
        -- o status distinto): se REPORTA para no ocultar el hueco (§12).
        store_id := v_store;
        store_name := v_store_name;
        doc_type := r.doctype;
        universo := NULL; con_asiento := NULL; en_generacion_activa := NULL;
        en_superseded := NULL; sin_asiento := NULL; asientos_reversados := NULL;
        errores_pendientes := NULL; skips_resueltos := NULL;
        ultimo_documento := 'ERR_ESQUEMA: ' || SQLERRM;
        ultimo_asiento := NULL;
        RETURN NEXT;
      END;
    END LOOP;
  END LOOP;
END
$function$;

REVOKE ALL ON FUNCTION public.fin_coverage_report(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_coverage_report(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fin_coverage_report(uuid, date, date) TO service_role;

COMMENT ON FUNCTION public.fin_coverage_report(uuid, date, date) IS
 'CP-MASTER-001 P3: cobertura contable por tienda y tipo documental (universo operativo, asientos posted en generación activa vs superseded, sin asiento, reversados, errores pendientes/resueltos de fin_posting_errors incl. SKIP_*). Solo lectura (STABLE). Gate de gestión: is_admin() o can_manage_store_as(auth.uid(), store).';

COMMIT;
