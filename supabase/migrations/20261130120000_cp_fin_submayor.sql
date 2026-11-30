-- ============================================================================
-- Migration: 20261130120000_cp_fin_submayor.sql
-- Misión:    CP-FIN-SUBMAYOR-001 — Submayor Contable por Movimientos,
--            trazabilidad y consulta de asientos (FASE 2-9).
-- Fecha:     2026-11-30
-- ============================================================================
-- TRES funciones nuevas de SOLO LECTURA (STABLE, SECURITY DEFINER) sobre el
-- motor de partida doble existente. NO se crea un segundo motor, NO se
-- duplica información, NO se escribe nada: se AMPLÍA la consulta y la
-- trazabilidad del mayor ya generado (restricción arquitectónica de la
-- misión). El catálogo sigue siendo fin_categories (categorías económicas),
-- las reglas siguen siendo fin_rule_versions por tipo documental.
--
--   1. fin_get_subledger(p_store_id, p_from, p_to, p_document_types,
--      p_event, p_status, p_category, p_currency, p_document_ref, p_search,
--      p_limit, p_offset, p_user_id)
--      Submayor por movimientos: LÍNEAS de asiento (una fila por partida,
--      jamás colapsadas) con su asiento, documento de origen, cuenta,
--      CONTRAPARTIDAS del mismo asiento, Debe y Haber como columnas
--      independientes (amount_cup, moneda contable), saldo acumulado por
--      cuenta (naturaleza-aware: activo/gasto débito−crédito, resto
--      crédito−débito — misma convención del mayor), indicadores del
--      resultado (FASE 6) y desgloses por tipo documental y por moneda
--      ORIGINAL (FIN-009: las monedas NUNCA se suman entre sí; los totales
--      Debe/Haber son en CUP contable y el desglose por moneda es nominal
--      por grupo homogéneo).
--      Lee SOLO la generación activa (FIN-015, como balance/rendimiento/
--      dashboard) → consistencia garantizada con los Estados Financieros.
--      Paginación del lado del servidor (LIMIT/OFFSET sobre el conjunto
--      filtrado completo, con el saldo acumulado calculado por ventana
--      sobre TODO el conjunto — nunca solo la página visible).
--      p_offset = 0 incluye además los catálogos de filtros (tipos
--      documentales activos postables y categorías contables del ámbito
--      global+tienda) para que la vista se construya con UNA llamada.
--
--   2. fin_get_entry_detail(p_entry_id, p_user_id)
--      Detalle completo de UN asiento: encabezado (documento, evento,
--      tienda, moneda contable, generación, regla que lo originó con su
--      versión y vigencia, snapshot de plantillas aplicadas, posted_at,
--      reversal_of/payment_ref), TODAS las partidas con categoría+traza,
--      comprobación de partida doble (total Debe, total Haber, diferencia,
--      equilibrado con tolerancia 0,01 — un asiento desequilibrado NUNCA se
--      presenta como correcto) y asientos relacionados del mismo documento
--      (otros eventos/pagos) y de la cadena de reversión.
--      Consulta: NO permite editar (las correcciones son asientos
--      compensatorios por diseño del motor).
--
--   3. fin_get_entries_for_document(p_store_id, p_document_type,
--      p_document_id, p_user_id)
--      Asientos generados por UN documento operativo (acción «Ver
--      contabilización» desde las vistas operativas — FASE 5): lista con
--      evento, estado, fecha, posted_at y totales Debe/Haber por asiento.
--      [] cuando el documento no generó contabilización (sin regla activa,
--      sin efectos o error registrado en fin_posting_errors).
--
-- GATE de gestión (idéntico al F2 de las fin_get_*): v_caller NULL →
-- ERR_UNAUTHORIZED; is_admin_check(v_caller) OR can_manage_store_as(
-- v_caller, p_store_id) → admin/superadmin global o admin/manager/encargado
-- de la tienda. clerk/usuario operativo denegado (superficie de consulta
-- contable de gestión). La identidad: service_role → p_user_id (validado
-- por la ruta), authenticated → auth.uid().
--
-- ACL: las 3 funciones son de cara a la APP vía rutas /api/fin/statements/*
-- con withAuth → SOLO service_role (patrón fin_get_category_detail).
--
-- Pruebas: src/__tests__/migrations/cp-fin-submayor-migration.test.ts
--           src/__tests__/components/fin-submayor-view.test.tsx
--           src/__tests__/components/fin-entry-detail-dialog.test.tsx
-- Rollback: supabase/rollbacks/20261130120000_rollback_cp_fin_submayor.sql
-- Idempotente por definición (CREATE OR REPLACE, sin cambios de datos).
-- ============================================================================

BEGIN;

-- ── DO-guard fail-closed: dependencias del motor que esta consulta usa ──────
do $$
declare
  v_n int;
  v_col boolean;
begin
  -- La base del motor de partida doble y sus endurecimientos deben existir.
  select count(*) into v_n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname='public' and p.proname in
     ('fin_get_category_detail', 'fin_active_generation', 'can_manage_store_as');
  if v_n <> 3 then
    raise exception 'CP-FIN-SUBMAYOR PRECOND: esperadas 3 funciones base (fin_get_category_detail, fin_active_generation, can_manage_store_as), encontradas %', v_n
      using errcode = 'P0001';
  end if;
  -- Trazabilidad de origen (amount_origin/currency_origin, 20261118130000).
  select exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='fin_movements' and column_name='currency_origin'
  ) into v_col;
  if not v_col then
    raise exception 'CP-FIN-SUBMAYOR PRECOND: fin_movements.currency_origin ausente (migración 20261118130000 no aplicada)'
      using errcode = 'P0001';
  end if;
  -- Generaciones (fin_entries.generation_id, 20261120120000).
  select exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='fin_entries' and column_name='generation_id'
  ) into v_col;
  if not v_col then
    raise exception 'CP-FIN-SUBMAYOR PRECOND: fin_entries.generation_id ausente (migración 20261120120000 no aplicada)'
      using errcode = 'P0001';
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- 1) fin_get_subledger — submayor por movimientos (paginado, indicadores)
-- ══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fin_get_subledger(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_document_types text DEFAULT NULL,   -- 'VENTA,RECEPCION' (separadas por coma) | NULL = todos
  p_event text DEFAULT NULL,            -- reconocimiento|pago|anulacion|apertura|ajuste_manual|NULL
  p_status text DEFAULT NULL,           -- posted|reversed|NULL = todos
  p_category text DEFAULT NULL,         -- código fin_categories | NULL
  p_currency text DEFAULT NULL,         -- CUP|USD|EUR|MLC (moneda ORIGINAL de la línea) | NULL
  p_document_ref text DEFAULT NULL,     -- nº de documento o id de documento (parcial)
  p_search text DEFAULT NULL,           -- concepto/descripción/referencia (parcial)
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := CASE WHEN auth.role() = 'service_role' THEN p_user_id ELSE auth.uid() END;
  v_gen uuid := public.fin_active_generation(p_store_id);
  v_types text[];
  v_result jsonb;
  v_saldo_inicial numeric := NULL; v_saldo_final numeric := NULL; v_clase_cat text := NULL;
  v_tipos_cat jsonb := NULL; v_categorias_cat jsonb := NULL;
BEGIN
  IF v_caller IS NULL OR NOT (public.is_admin_check(v_caller)
     OR public.can_manage_store_as(v_caller, p_store_id)) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- Validación de parámetros (fail-closed, sin filtros silenciosamente raros)
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    RAISE EXCEPTION 'ERR_PARAM: rango de fechas inválido';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('posted', 'reversed') THEN
    RAISE EXCEPTION 'ERR_PARAM: estado inválido (%)', p_status;
  END IF;
  IF p_event IS NOT NULL AND p_event NOT IN ('reconocimiento','pago','anulacion','apertura','ajuste_manual') THEN
    RAISE EXCEPTION 'ERR_PARAM: evento inválido (%)', p_event;
  END IF;
  IF p_currency IS NOT NULL AND p_currency NOT IN ('CUP','USD','EUR','MLC') THEN
    RAISE EXCEPTION 'ERR_PARAM: moneda inválida (%)', p_currency;
  END IF;

  v_types := CASE WHEN p_document_types IS NULL OR btrim(p_document_types) = '' THEN NULL
    ELSE (SELECT array_agg(DISTINCT btrim(t)) FROM unnest(string_to_array(p_document_types, ',')) AS t
           WHERE btrim(t) <> '') END;

  -- ── Una sola consulta con CTEs (patrón del repo: sin tablas temporales,
  --    un solo plan, STABLE real). El conjunto se referencia varias veces y
  --    PostgreSQL lo materializa una sola vez. ──
  WITH
  -- Asientos que cumplen los filtros de ENCABEZADO.
  entries_set AS (
    SELECT e.id, e.document_type, e.event, e.status, e.economic_date,
           e.posted_at, e.document_id, e.document_number
    FROM public.fin_entries e
    WHERE e.store_id = p_store_id
      AND e.economic_date BETWEEN p_from AND p_to
      AND e.generation_id IS NOT DISTINCT FROM v_gen
      AND (v_types IS NULL OR e.document_type = ANY (v_types))
      AND (p_event IS NULL OR e.event = p_event)
      AND (p_status IS NULL OR e.status = p_status)
      AND (p_document_ref IS NULL OR btrim(p_document_ref) = ''
           OR e.document_number ILIKE '%' || btrim(p_document_ref) || '%'
           OR e.document_id::text ILIKE btrim(p_document_ref) || '%')
      AND (p_search IS NULL OR btrim(p_search) = ''
           OR e.description ILIKE '%' || btrim(p_search) || '%'
           OR e.document_number ILIKE '%' || btrim(p_search) || '%'
           OR e.id::text ILIKE btrim(p_search) || '%')
  ),
  -- Líneas que cumplen los filtros de LÍNEA (categoría/moneda original).
  lines AS (
    SELECT m.id, m.entry_id, m.category_code, m.sense, m.amount, m.amount_cup,
           m.currency, m.currency_origin, m.amount_origin, m.exchange_rate,
           m.economic_date, m.description AS line_description,
           c.name AS category_name, c.clase, c.grupo,
           es.document_type, es.document_id, es.document_number,
           es.event AS entry_event, es.status AS entry_status, es.posted_at
    FROM public.fin_movements m
    JOIN entries_set es ON es.id = m.entry_id
    JOIN public.fin_categories c ON c.code = m.category_code
    WHERE (p_category IS NULL OR m.category_code = p_category)
      AND (p_currency IS NULL OR coalesce(m.currency_origin, m.currency) = p_currency)
  ),
  -- Totales por ASIENTO sobre TODAS sus líneas. PULIDO R5
  -- (CP-FIN-SUBMAYOR-REVIEW-001): el UNIVERSO pasa a ser los asientos
  -- VISIBLES en el filtro (los que tienen al menos una línea en `lines`) —
  -- así el indicador «Equilibrio» comparte universo con «Asientos» y el
  -- panel no mezcla 188 asientos del período con 173 visibles — pero el
  -- equilibrio de cada asiento se evalúa sobre TODAS sus líneas (es un
  -- hecho del asiento completo, no de las líneas que pasen el filtro de
  -- cuenta). Sin filtro de cuenta/moneda el conjunto de asientos es el
  -- mismo (mismos entry_ids) y el resultado es idéntico al previo.
  entry_totals AS (
    SELECT m.entry_id,
           round(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 2) AS debe,
           round(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 2) AS haber
    FROM public.fin_movements m
    WHERE m.entry_id IN (SELECT entry_id FROM lines)
    GROUP BY m.entry_id
  ),
  -- Contrapartidas por (asiento, cuenta): las OTRAS categorías del asiento
  -- (cubren TODAS sus líneas: una venta filtrada por inventario sigue
  -- mostrando como contrapartida el ingreso y los cobros).
  entry_cats AS (
    SELECT DISTINCT m.entry_id, m.category_code
    FROM public.fin_movements m
    WHERE m.entry_id IN (SELECT id FROM entries_set)
  ),
  counterparts AS (
    SELECT a.entry_id, a.category_code AS own_cat,
           string_agg(b.category_code, ', ' ORDER BY b.category_code) AS contrapartidas
    FROM entry_cats a
    JOIN entry_cats b ON b.entry_id = a.entry_id AND b.category_code <> a.category_code
    GROUP BY a.entry_id, a.category_code
  ),
  -- Saldo acumulado por cuenta (naturaleza-aware) sobre TODO el conjunto
  -- filtrado + saldo inicial anterior al rango. La ventana corre sobre el
  -- conjunto completo (no sobre la página): el saldo de la fila N es el
  -- mismo en cualquier paginación.
  saldo_inicial AS (
    SELECT m.category_code,
           round(sum(
             CASE WHEN c.clase IN ('activo', 'gasto')
               THEN CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE -m.amount_cup END
               ELSE CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE -m.amount_cup END
             END), 2) AS saldo
    FROM public.fin_movements m
    JOIN public.fin_entries e ON e.id = m.entry_id
    JOIN public.fin_categories c ON c.code = m.category_code
    WHERE m.store_id = p_store_id
      AND m.economic_date < p_from
      AND e.generation_id IS NOT DISTINCT FROM v_gen
      AND m.category_code IN (SELECT DISTINCT category_code FROM lines)
    GROUP BY m.category_code
  ),
  con_saldo AS (
    SELECT l.*,
           round(coalesce(si.saldo, 0) + sum(
             CASE WHEN l.clase IN ('activo', 'gasto')
               THEN CASE WHEN l.sense = 'debito' THEN l.amount_cup ELSE -l.amount_cup END
               ELSE CASE WHEN l.sense = 'credito' THEN l.amount_cup ELSE -l.amount_cup END
             END) OVER (
               PARTITION BY l.category_code
               -- FIX CP-FIN-SUBMAYOR-REVIEW-001: MISMO orden canónico del
               -- orden de presentación (incluye entry_id). Con posted_at
               -- idéntico (backfills), un desempate sólo por id cruzaba el
               -- orden de presentación y el saldo mostrado no encadenaba
               -- fila a fila (hallado por batería en vivo, 8/173 filas).
               ORDER BY l.economic_date, l.posted_at, l.entry_id, l.id
               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
             ), 2) AS saldo_acumulado
    FROM lines l
    LEFT JOIN saldo_inicial si ON si.category_code = l.category_code
  )
  SELECT jsonb_build_object(
    'desde', p_from, 'hasta', p_to,
    'total', (SELECT count(*) FROM lines),
    'total_asientos', (SELECT count(DISTINCT entry_id) FROM lines),
    'indicadores', (SELECT jsonb_build_object(
        'movimientos', (SELECT count(*) FROM lines),
        'asientos', (SELECT count(DISTINCT entry_id) FROM lines),
        'debe', (SELECT round(coalesce(sum(CASE WHEN sense = 'debito' THEN amount_cup ELSE 0 END), 0), 2) FROM lines),
        'haber', (SELECT round(coalesce(sum(CASE WHEN sense = 'credito' THEN amount_cup ELSE 0 END), 0), 2) FROM lines),
        'diferencia', (SELECT round(coalesce(sum(CASE WHEN sense = 'debito' THEN amount_cup ELSE -amount_cup END), 0), 2) FROM lines),
        'asientos_equilibrados', (SELECT count(*) FROM entry_totals WHERE abs(debe - haber) <= 0.01),
        'asientos_desequilibrados', (SELECT count(*) FROM entry_totals WHERE abs(debe - haber) > 0.01),
        'con_incidencias', (SELECT count(*) FROM public.fin_posting_errors pe
                            WHERE pe.store_id = p_store_id AND pe.resolved_at IS NULL
                              AND pe.created_at::date BETWEEN p_from AND p_to
                              AND (v_types IS NULL OR pe.document_type = ANY (v_types)))
      )),
    'por_tipo', (SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.asientos DESC, s.tipo), '[]'::jsonb) FROM (
        SELECT es.document_type AS tipo, dt.name AS nombre,
               count(DISTINCT es.id) AS asientos,
               count(l.id) AS lineas,
               round(coalesce(sum(CASE WHEN l.sense = 'debito' THEN l.amount_cup ELSE 0 END), 0), 2) AS debe,
               round(coalesce(sum(CASE WHEN l.sense = 'credito' THEN l.amount_cup ELSE 0 END), 0), 2) AS haber
        FROM entries_set es
        LEFT JOIN lines l ON l.entry_id = es.id
        LEFT JOIN public.fin_document_types dt ON dt.code = es.document_type
        GROUP BY es.document_type, dt.name
      ) s),
    -- FIN-009: desglose por moneda ORIGINAL — grupos homogéneos, nunca se
    -- suman monedas distintas. `importe` nominal del grupo; `importe_cup`
    -- referencia contable con la tasa documental de cada línea.
    'monedas', (SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.moneda), '[]'::jsonb) FROM (
        SELECT coalesce(l.currency_origin, l.currency) AS moneda,
               count(*) AS movimientos,
               round(coalesce(sum(l.amount), 0), 2) AS importe,
               round(coalesce(sum(l.amount_cup), 0), 2) AS importe_cup
        FROM lines l GROUP BY 1
      ) s),
    'filas', (SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.economic_date, s.posted_at, s.entry_id, s.id), '[]'::jsonb) FROM (
        SELECT cs.id, cs.entry_id, cs.economic_date, cs.posted_at,
               cs.document_type, cs.document_id, cs.document_number,
               cs.entry_event AS event, cs.entry_status AS status,
               cs.line_description AS description,
               cs.category_code, cs.category_name, cs.clase, cs.grupo,
               cs.sense, cs.amount, cs.amount_cup, cs.currency,
               cs.currency_origin, cs.amount_origin, cs.exchange_rate,
               CASE WHEN cs.sense = 'debito' THEN cs.amount_cup ELSE NULL END AS debe,
               CASE WHEN cs.sense = 'credito' THEN cs.amount_cup ELSE NULL END AS haber,
               cp.contrapartidas,
               cs.saldo_acumulado
        FROM con_saldo cs
        LEFT JOIN counterparts cp ON cp.entry_id = cs.entry_id AND cp.own_cat = cs.category_code
        -- ORDEN EXPLÍCITO antes de LIMIT/OFFSET: sin él la paginación sería
        -- no determinista (mismo orden canónico del saldo progresivo).
        ORDER BY cs.economic_date, cs.posted_at, cs.entry_id, cs.id
        LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
        OFFSET greatest(coalesce(p_offset, 0), 0)
      ) s)
  ) INTO v_result;

  -- Saldo inicial/final del período: SOLO con filtro de cuenta única (el
  -- saldo progresivo de un submayor multi-cuenta no es una cifra única).
  -- Misma convención naturaleza-aware del mayor (fin_get_category_detail).
  IF p_category IS NOT NULL THEN
    SELECT c.clase INTO v_clase_cat FROM public.fin_categories c WHERE c.code = p_category;
    SELECT round(coalesce(sum(
             CASE WHEN c.clase IN ('activo', 'gasto')
               THEN CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE -m.amount_cup END
               ELSE CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE -m.amount_cup END
             END), 0), 2)
      INTO v_saldo_inicial
    FROM public.fin_movements m
    JOIN public.fin_entries e ON e.id = m.entry_id
    JOIN public.fin_categories c ON c.code = m.category_code
    WHERE m.store_id = p_store_id AND m.category_code = p_category
      AND m.economic_date < p_from
      AND e.generation_id IS NOT DISTINCT FROM v_gen;

    SELECT v_saldo_inicial + round(coalesce(sum(
             CASE WHEN c.clase IN ('activo', 'gasto')
               THEN CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE -m.amount_cup END
               ELSE CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE -m.amount_cup END
             END), 0), 2)
      INTO v_saldo_final
    FROM public.fin_movements m
    JOIN public.fin_entries e ON e.id = m.entry_id
    JOIN public.fin_categories c ON c.code = m.category_code
    WHERE m.store_id = p_store_id AND m.category_code = p_category
      AND m.economic_date BETWEEN p_from AND p_to
      AND e.generation_id IS NOT DISTINCT FROM v_gen;
    IF v_saldo_final IS NULL THEN v_saldo_final := v_saldo_inicial; END IF;
  END IF;

  -- Catálogos de filtros SOLO en la primera página (no se repiten por página).
  IF greatest(coalesce(p_offset, 0), 0) = 0 THEN
    SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.sort_order), '[]'::jsonb)
      INTO v_tipos_cat
    FROM (
      SELECT dt.code, dt.name, dt.sort_order
      FROM public.fin_document_types dt
      WHERE dt.is_active AND dt.is_postable
    ) t;

    SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.sort_order, t.code), '[]'::jsonb)
      INTO v_categorias_cat
    FROM (
      SELECT c.code, c.name, c.clase, c.grupo, c.sort_order
      FROM public.fin_categories c
      WHERE c.is_active AND (c.store_id IS NULL OR c.store_id = p_store_id)
    ) t;
  END IF;

  RETURN v_result
    || jsonb_build_object(
         'generacion', (SELECT jsonb_build_object('id', g.id, 'code', g.code)
                        FROM public.fin_posting_generations g WHERE g.id = v_gen),
         'saldo_inicial', v_saldo_inicial,
         'saldo_final', v_saldo_final,
         'clase_categoria', v_clase_cat,
         'tipos_disponibles', v_tipos_cat,
         'categorias_disponibles', v_categorias_cat);
END $function$;


-- ══════════════════════════════════════════════════════════════════════════
-- 2) fin_get_entry_detail — detalle completo de un asiento (FASE 3)
-- ══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fin_get_entry_detail(
  p_entry_id uuid,
  p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := CASE WHEN auth.role() = 'service_role' THEN p_user_id ELSE auth.uid() END;
  v_e public.fin_entries%ROWTYPE;
  v_gen uuid;
  v_asiento jsonb; v_partidas jsonb; v_comp jsonb; v_rel jsonb;
  v_debe numeric := 0; v_haber numeric := 0; v_store text;
BEGIN
  SELECT * INTO v_e FROM public.fin_entries e WHERE e.id = p_entry_id;
  IF v_e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: asiento inexistente';
  END IF;

  IF v_caller IS NULL OR NOT (public.is_admin_check(v_caller)
     OR public.can_manage_store_as(v_caller, v_e.store_id)) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  SELECT public.fin_active_generation(v_e.store_id) INTO v_gen;
  SELECT coalesce(s.name, '') INTO v_store FROM public.stores s WHERE s.id = v_e.store_id;

  -- Encabezado: documento, evento, tienda, moneda contable, generación, la
  -- REGLA que originó la contabilización (versión + vigencia + notas) y el
  -- snapshot de plantillas aplicadas (qué mecanismo del motor la disparó).
  SELECT jsonb_build_object(
    'id', v_e.id, 'store_id', v_e.store_id, 'store_name', v_store,
    'document_type', v_e.document_type,
    'document_type_name', (SELECT dt.name FROM public.fin_document_types dt WHERE dt.code = v_e.document_type),
    'document_id', v_e.document_id, 'document_number', v_e.document_number,
    'event', v_e.event, 'economic_date', v_e.economic_date, 'posted_at', v_e.posted_at,
    'status', v_e.status, 'description', v_e.description,
    'reversal_of', v_e.reversal_of, 'payment_ref', v_e.payment_ref,
    'created_by', v_e.created_by,
    'generacion', (SELECT jsonb_build_object('id', g.id, 'code', g.code)
                   FROM public.fin_posting_generations g WHERE g.id = v_e.generation_id),
    'regla', (SELECT jsonb_build_object(
                'id', rv.id, 'version', rv.version, 'status', rv.status,
                'effective_from', rv.effective_from, 'notes', rv.notes,
                'ambito_tienda', rv.store_id IS NOT NULL)
              FROM public.fin_rule_versions rv WHERE rv.id = v_e.rule_version_id),
    'movements_snapshot', v_e.movements_snapshot
  ) INTO v_asiento;

  -- TODAS las partidas del asiento (sin ocultar ninguna), con categoría y
  -- traza (métrica de origen, condición y fuente del costo).
  SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.orden, s.id), '[]'::jsonb)
    INTO v_partidas
  FROM (
    SELECT m.id, m.category_code, c.name AS category_name, c.clase, c.grupo,
           m.sense, m.amount, m.amount_cup, m.currency, m.currency_origin,
           m.amount_origin, m.exchange_rate, m.description, m.traza,
           coalesce((m.traza ->> 'orden')::int, 1000) AS orden
    FROM public.fin_movements m
    LEFT JOIN public.fin_categories c ON c.code = m.category_code
    WHERE m.entry_id = p_entry_id
  ) s;

  -- Comprobación de partida doble (tolerancia 0,01 — la misma del motor:
  -- fin_post_document rechaza ERR_UNBALANCED por encima de esa cifra).
  -- FIX CP-FIN-SUBMAYOR-REVIEW-001: la consulta REFERENCIABA los alias m.*
  -- SIN cláusula FROM → 42P01 (missing FROM-clause entry for table "m") en
  -- cada invocación del RPC. Hallado por la batería funcional en vivo contra
  -- la BD aislada (los gates estáticos/componentes no ejecutan este SQL).
  SELECT round(coalesce(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 0), 2),
         round(coalesce(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 0), 2)
    INTO v_debe, v_haber
    FROM public.fin_movements m
    WHERE m.entry_id = p_entry_id;
  v_comp := jsonb_build_object(
    'total_debe', v_debe, 'total_haber', v_haber,
    'diferencia', round(v_debe - v_haber, 2),
    'equilibrado', abs(v_debe - v_haber) <= 0.01);

  -- Asientos relacionados: mismo documento operativo (otros eventos/pagos de
  -- la misma operación, misma generación) + cadena de reversión directa
  -- (reversa_de / reversado_por, con la generación que sea — es un hecho
  -- documentado por el propio motor).
  SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.posted_at, s.entry_id), '[]'::jsonb)
    INTO v_rel
  FROM (
    SELECT o.id AS entry_id, o.event, o.economic_date, o.posted_at, o.status,
           o.document_number,
           round(coalesce(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 0), 2) AS total_debe,
           round(coalesce(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 0), 2) AS total_haber,
           'mismo_documento'::text AS relacion
    FROM public.fin_entries o
    LEFT JOIN public.fin_movements m ON m.entry_id = o.id
    WHERE o.store_id = v_e.store_id
      AND o.document_type = v_e.document_type
      AND o.document_id IS NOT DISTINCT FROM v_e.document_id
      AND o.id <> v_e.id
      AND o.generation_id IS NOT DISTINCT FROM v_gen
    GROUP BY o.id
    UNION ALL
    SELECT r.id, r.event, r.economic_date, r.posted_at, r.status, r.document_number,
           round(coalesce(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 0), 2),
           round(coalesce(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 0), 2),
           'reversa_de'::text
    FROM public.fin_entries r
    LEFT JOIN public.fin_movements m ON m.entry_id = r.id
    WHERE v_e.reversal_of IS NOT NULL AND r.id = v_e.reversal_of
    GROUP BY r.id
    UNION ALL
    SELECT rb.id, rb.event, rb.economic_date, rb.posted_at, rb.status, rb.document_number,
           round(coalesce(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 0), 2),
           round(coalesce(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 0), 2),
           'reversado_por'::text
    FROM public.fin_entries rb
    LEFT JOIN public.fin_movements m ON m.entry_id = rb.id
    WHERE rb.reversal_of = v_e.id
    GROUP BY rb.id
  ) s;

  RETURN jsonb_build_object(
    'asiento', v_asiento,
    'partidas', v_partidas,
    'comprobacion', v_comp,
    'relacionados', v_rel);
END $function$;


-- ══════════════════════════════════════════════════════════════════════════
-- 3) fin_get_entries_for_document — asientos de un documento (FASE 5)
-- ══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fin_get_entries_for_document(
  p_store_id uuid,
  p_document_type text,
  p_document_id uuid,
  p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := CASE WHEN auth.role() = 'service_role' THEN p_user_id ELSE auth.uid() END;
  v_gen uuid := public.fin_active_generation(p_store_id);
  v_rows jsonb;
BEGIN
  IF v_caller IS NULL OR NOT (public.is_admin_check(v_caller)
     OR public.can_manage_store_as(v_caller, p_store_id)) THEN
    RAISE EXCEPTION 'ERR_UNAUTHORIZED';
  END IF;

  -- Asientos de la GENERACIÓN ACTIVA (consistencia con los informes; los
  -- históricos de generaciones superseded no forman el mayor vigente).
  SELECT coalesce(jsonb_agg(row_to_json(s) ORDER BY s.posted_at, s.entry_id), '[]'::jsonb)
    INTO v_rows
  FROM (
    SELECT e.id AS entry_id, e.event, e.economic_date, e.posted_at, e.status,
           e.document_number, e.reversal_of,
           round(coalesce(sum(CASE WHEN m.sense = 'debito' THEN m.amount_cup ELSE 0 END), 0), 2) AS total_debe,
           round(coalesce(sum(CASE WHEN m.sense = 'credito' THEN m.amount_cup ELSE 0 END), 0), 2) AS total_haber
    FROM public.fin_entries e
    LEFT JOIN public.fin_movements m ON m.entry_id = e.id
    WHERE e.store_id = p_store_id
      AND e.document_type = p_document_type
      AND e.document_id = p_document_id
      AND e.generation_id IS NOT DISTINCT FROM v_gen
    GROUP BY e.id
  ) s;

  RETURN v_rows;
END $function$;


-- ── ACL (patrón del repo: re-declarada en la propia migración) ─────────────
REVOKE EXECUTE ON FUNCTION public.fin_get_subledger(uuid, date, date, text, text, text, text, text, text, text, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_get_subledger(uuid, date, date, text, text, text, text, text, text, text, integer, integer, uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public.fin_get_entry_detail(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_get_entry_detail(uuid, uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public.fin_get_entries_for_document(uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_get_entries_for_document(uuid, text, uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.fin_get_subledger(uuid, date, date, text, text, text, text, text, text, text, integer, integer, uuid) IS
  'CP-FIN-SUBMAYOR-001: submayor contable por movimientos (solo lectura, generación activa). Líneas de asiento con contrapartidas, Debe/Haber separados (CUP contable), saldo acumulado por cuenta naturaleza-aware, indicadores y desgloses por tipo/moneda. Gate F2: admin/superadmin o admin/manager/encargado de la tienda.';

COMMENT ON FUNCTION public.fin_get_entry_detail(uuid, uuid) IS
  'CP-FIN-SUBMAYOR-001: detalle de un asiento (encabezado + TODAS las partidas + comprobación de partida doble + relacionados del documento y de la reversión). Consulta sin edición: las correcciones son asientos compensatorios.';

COMMENT ON FUNCTION public.fin_get_entries_for_document(uuid, text, uuid, uuid) IS
  'CP-FIN-SUBMAYOR-001: asientos de la generación activa generados por un documento operativo (acción «Ver contabilización» desde vistas operativas). [] si el documento no contabilizó.';

COMMIT;
