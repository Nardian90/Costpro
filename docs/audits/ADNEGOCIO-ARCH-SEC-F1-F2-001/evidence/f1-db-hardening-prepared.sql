-- ═══════════════════════════════════════════════════════════════════════════
-- ADNEGOCIO-ARCH-SEC-F1+F2-001 (continuación) — MIGRACIÓN PREPARADA (NO
-- APLICADA) — Endurecimiento de defensa en profundidad del dominio
-- Servicios Recibidos a nivel de BASE DE DATOS.
-- ═══════════════════════════════════════════════════════════════════════════
-- ESTADO: PREPARADA Y VALIDADA (CostproE2E, dentro de BEGIN…ROLLBACK —
-- evidence/f1-db-hardening-rollback-validation.json). NO aplicada a producción
-- en esta misión: el encargo (§3/§5) limita las operaciones productivas al
-- alcance validado (F2 ya aplicada, fila 102 del ledger). Aplicación
-- recomendada como misión de seguimiento inmediata por el mecanismo gobernado
-- CP-INFRA-019 (§11g).
--
-- MOTIVO (hallazgos derivados de la revisión §2.4/§2.5 «rutas alternativas»):
--   D1. service_reception_links.srl_insert_authenticated valida SOLO el lado
--       del SERVICIO (with_check = has_store_access(rs.store_id)): un
--       autenticado con membresía en la tienda A puede INSERTAR vínculos que
--       referencian recepciones de la tienda B vía PostgREST directo.
--   D2. service_cost_distributions.scd_insert_authenticated: mismo patrón —
--       solo el lado del servicio; permite distribuir un servicio de la
--       tienda A sobre receipt_items de la tienda B (contaminación de costos
--       cross-store combinada con D3).
--   D3. get_product_cost_analysis (SD, EXEC service_role) filtra por
--       receipts.store_id pero el LEFT JOIN a received_services NO acota
--       rs.store_id: una fila de distribución contaminada (D2) inyecta
--       importes de servicios de otra tienda en el análisis de costos de la
--       tienda víctima. NOTA: la ruta /api/received-services/analysis ya
--       valida producto↔tienda; este fix es defensa en profundidad del RPC.
--   D4. service_production_order_links.spol_read = SELECT TO authenticated
--       USING(true) — legible cross-store por cualquier autenticado
--       (clasificada como «catálogo global» en ARCH-GLOBAL-001 §2; es dato
--       relacional de tenant — misma familia que H-02).
--
-- CONSISTENCIA ACTUAL (producción, evidence/f1-estado-vivo-dominio-prod.json):
--   0 filas cross-store en las 3 combinaciones verificadas — el riesgo es de
--   defensa en profundidad, no de contaminación existente.
--
-- PROPIEDADES: idempotente (IF EXISTS + CREATE OR REPLACE), reversible
-- (ROLLBACK al final), sin cambios de grants, sin tocar datos, sin cambios de
-- RLS enable/force. Compatibilidad: el flujo legítimo de la API (links POST
-- valida ambas tiendas en código) no se ve afectado — verificado en la
-- validación E2E (mismo insert same-store permitido antes y después).
--
-- ROLLBACK (revertir a los cuerpos actuales):
--   DROP POLICY IF EXISTS srl_insert_authenticated ON public.service_reception_links;
--   CREATE POLICY srl_insert_authenticated ON public.service_reception_links
--     FOR INSERT TO authenticated
--     WITH CHECK (EXISTS (SELECT 1 FROM received_services rs
--       WHERE rs.id = service_reception_links.service_id
--         AND has_store_access(rs.store_id)));
--   DROP POLICY IF EXISTS scd_insert_authenticated ON public.service_cost_distributions;
--   CREATE POLICY scd_insert_authenticated ON public.service_cost_distributions
--     FOR INSERT TO authenticated
--     WITH CHECK (EXISTS (SELECT 1 FROM received_services rs
--       WHERE rs.id = service_cost_distributions.service_id
--         AND has_store_access(rs.store_id)));
--   DROP POLICY IF EXISTS spol_read ON public.service_production_order_links;
--   CREATE POLICY spol_read ON public.service_production_order_links
--     FOR SELECT TO authenticated USING (true);
--   CREATE OR REPLACE FUNCTION public.get_product_cost_analysis(…)
--     — restaurar el cuerpo SIN «AND rs.store_id = p_store_id» (cuerpo vivo
--       documentado en evidence/f1-estado-vivo-dominio-prod.json).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── D1: vínculos servicio↔recepción — AMBOS lados deben ser de tiendas
--        accesibles para el actor (cierra la inserción cross-store directa).
DROP POLICY IF EXISTS srl_insert_authenticated ON public.service_reception_links;
CREATE POLICY srl_insert_authenticated ON public.service_reception_links
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM received_services rs
      WHERE rs.id = service_reception_links.service_id
        AND has_store_access(rs.store_id))
    AND EXISTS (SELECT 1 FROM receipts r
      WHERE r.id = service_reception_links.receipt_id
        AND has_store_access(r.store_id))
  );

-- ── D2: distribuciones — servicio Y recepción del ítem, ambos accesibles.
DROP POLICY IF EXISTS scd_insert_authenticated ON public.service_cost_distributions;
CREATE POLICY scd_insert_authenticated ON public.service_cost_distributions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM received_services rs
      WHERE rs.id = service_cost_distributions.service_id
        AND has_store_access(rs.store_id))
    AND EXISTS (SELECT 1 FROM receipt_items ri
      JOIN receipts r ON r.id = ri.receipt_id
      WHERE ri.id = service_cost_distributions.receipt_item_id
        AND has_store_access(r.store_id))
  );

-- ── D4: vínculos servicio↔orden de producción — lectura acotada a la tienda
--        del servicio (mismo patrón de scd_select_authenticated /
--        srl_select_authenticated del dominio).
DROP POLICY IF EXISTS spol_read ON public.service_production_order_links;
CREATE POLICY spol_read ON public.service_production_order_links
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM received_services rs
    WHERE rs.id = service_production_order_links.service_id
      AND has_store_access(rs.store_id)));

-- ── D3: RPC de análisis de costos — el importe proviene de
--        service_cost_distributions (scd), no de received_services: acotar
--        SOLO el join a rs NO excluye el importe de una fila contaminada.
--        La condición de tienda se aplica al PROPIO join de scd (una
--        distribución cuyo servicio activo no es de la tienda del análisis
--        no se une → service_amount 0). Cuerpo idéntico al vivo + EXISTS.
CREATE OR REPLACE FUNCTION public.get_product_cost_analysis(
  p_product_id uuid,
  p_store_id uuid
) RETURNS TABLE(
  receipt_id uuid,
  receipt_date timestamp with time zone,
  quantity integer,
  unit_cost double precision,
  service_type text,
  service_amount numeric,
  total_cost numeric,
  unit_cost_final numeric
) LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    ri.receipt_id,
    r.reception_date,
    ri.quantity,
    ri.unit_cost,
    st.name AS service_type,
    COALESCE(scd.distribution_amount, 0) AS service_amount,
    ri.unit_cost * ri.quantity + COALESCE(scd.distribution_amount, 0) AS total_cost,
    CASE WHEN ri.quantity > 0
      THEN (ri.unit_cost * ri.quantity + COALESCE(scd.distribution_amount, 0)) / ri.quantity
      ELSE 0 END AS unit_cost_final
  FROM receipt_items ri
  JOIN receipts r ON r.id = ri.receipt_id
  LEFT JOIN service_cost_distributions scd
    ON scd.receipt_item_id = ri.id
    AND EXISTS (
      SELECT 1 FROM received_services rsx
      WHERE rsx.id = scd.service_id
        AND rsx.status = 'active'
        AND rsx.store_id = p_store_id
    )
  LEFT JOIN received_services rs ON rs.id = scd.service_id AND rs.status = 'active'
  LEFT JOIN service_types st ON st.id = rs.service_type_id
  WHERE ri.product_id = p_product_id
    AND r.store_id = p_store_id
    AND r.status = 'active'
  ORDER BY r.reception_date DESC;
$function$;
