-- ============================================================================
-- PILOT-005 — AUTORIDAD TEMPORAL DEL DÍA DE NEGOCIO (2026-12-05)
-- ============================================================================
--
-- Problema demostrado (Fase A1, docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005):
-- IANA tzdata 2026f (2026-10-27): Cuba NO retrocede el 2026-11-01; mantiene
-- UTC−4 continuo desde 2026-03-08T05:00Z hasta 2027-11-07T05:00Z. PostgreSQL
-- (17.11 CostproE2E y 17.6 CostproBD) lleva tzdata ATRASADA: aplica el
-- retroceso anulado y diverge del mundo real en la ventana diaria
-- 04:00–05:00 UTC durante TODO el período (causa raíz del fallo E2E-INV-008
-- de PILOT-004 y defecto real para usuarios de producción entre 00:00–01:00
-- Habana).
--
-- Supabase NO ofrece un mecanismo soportado para actualizar el tzdata del
-- motor gestionado (y actualizar 17.6→17.11 no corrige: 17.11 medido
-- atrasado). Por ello la autoridad temporal se materializa como TABLA DE
-- REGLAS VERSIONADA dentro de la BD — verificable por los mecanismos de
-- escritura, sin usar `AT TIME ZONE 'America/Havana'` (que dependía del
-- tzdata atrasado del motor) y sin offsets fijos permanentes.
--
-- Contenido (aditivo y reversible):
--   1. Schema app_time + tabla havana_transitions (LA MISMA data del módulo
--      TS src/lib/time/havana-rules.ts — paridad probada en CI) + rules_meta.
--   2. Funciones: current_havana_offset / current_business_date /
--      business_date_of / next_transition_after (fail-closed
--      ERR_TIME_RULES_UNCOVERED fuera del horizonte 2024→2041).
--   3. RPC pública get_business_date_info() — contrato servido al frontend
--      vía /api/business-date.
--   4. validate_operation_date: recalcula «hoy» y el día del documento con la
--      tabla de reglas. MISMA FIRMA, MISMOS ERR_*, piso 6 meses y tope HOY
--      INTACTOS (no se debilita el gate; se corrige SU definición de «hoy»).
--
-- Efecto sobre las RPC existentes: las que invocan validate_operation_date
-- (create_sale_v2, create_vale_salida, confirm_vale_salida, perform_inventory_
-- adjustment, create_transfer, confirm_transfer, register_supplier_payment,
-- create_inventory_adjustment_draft, etc.) NO cambian: heredan la autoridad.
-- Compatibilidad con llamadas directas autorizadas a la base: el gate sigue
-- siendo autocontenido (no depende del cliente).
-- Estrategia de actualización futura: regenerar tabla (INSERT ... ON CONFLICT)
-- y módulo TS desde la nueva release IANA y subir rule_version; fail-closed
-- garantiza que un horizonte agotado se detecte, no se adivine.
--
-- Verificada en transacción BEGIN…ROLLBACK; aplicar SOLO a CostproE2E por el
-- mecanismo autorizado. PRODUCCIÓN: PENDIENTE de autorización explícita del
-- propietario (mientras tanto /api/business-date degrada EXPLÍCITAMENTE a
-- source='server-rules' con la misma data versionada — jamás a la fecha del
-- navegador).
-- ============================================================================

-- ─── 1. Schema y tablas de reglas ───

CREATE SCHEMA IF NOT EXISTS app_time;

CREATE TABLE IF NOT EXISTS app_time.havana_transitions (
  starts_at_utc  timestamptz NOT NULL,
  offset_minutes integer     NOT NULL CHECK (offset_minutes BETWEEN -720 AND 720),
  rule_version   text        NOT NULL,
  CONSTRAINT havana_transitions_pkey PRIMARY KEY (starts_at_utc)
);

CREATE TABLE IF NOT EXISTS app_time.rules_meta (
  key   text NOT NULL PRIMARY KEY,
  value text NOT NULL
);

ALTER TABLE app_time.havana_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_time.rules_meta         ENABLE ROW LEVEL SECURITY;

-- Datos de referencia PÚBLICOS (reglas IANA — sin información de negocio).
DROP POLICY IF EXISTS havana_transitions_public_read ON app_time.havana_transitions;
CREATE POLICY havana_transitions_public_read ON app_time.havana_transitions
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS rules_meta_public_read ON app_time.rules_meta;
CREATE POLICY rules_meta_public_read ON app_time.rules_meta
  FOR SELECT TO anon, authenticated USING (true);

-- ─── 2. Semilla: transiciones America/Havana (tzdata 2026f) ───
-- Excepción 2026f explícita: SIN transición 2026-11-01 y SIN transición
-- 2027-03-14 (UTC−4 continuo entre 2026-03-08T05:00Z y 2027-11-07T05:00Z).
-- Verificada contra Chromium 159 (= 2026f) por sonda dirigida; idéntica a
-- src/lib/time/havana-rules.ts (33 filas: base EST −300 + 32 transiciones).

INSERT INTO app_time.havana_transitions (starts_at_utc, offset_minutes, rule_version) VALUES
  ('2024-01-01T00:00:00Z', -300, '2026f'),
  ('2024-03-10T05:00:00Z', -240, '2026f'),
  ('2024-11-03T05:00:00Z', -300, '2026f'),
  ('2025-03-09T05:00:00Z', -240, '2026f'),
  ('2025-11-02T05:00:00Z', -300, '2026f'),
  ('2026-03-08T05:00:00Z', -240, '2026f'),
  ('2027-11-07T05:00:00Z', -300, '2026f'),
  ('2028-03-12T05:00:00Z', -240, '2026f'),
  ('2028-11-05T05:00:00Z', -300, '2026f'),
  ('2029-03-11T05:00:00Z', -240, '2026f'),
  ('2029-11-04T05:00:00Z', -300, '2026f'),
  ('2030-03-10T05:00:00Z', -240, '2026f'),
  ('2030-11-03T05:00:00Z', -300, '2026f'),
  ('2031-03-09T05:00:00Z', -240, '2026f'),
  ('2031-11-02T05:00:00Z', -300, '2026f'),
  ('2032-03-14T05:00:00Z', -240, '2026f'),
  ('2032-11-07T05:00:00Z', -300, '2026f'),
  ('2033-03-13T05:00:00Z', -240, '2026f'),
  ('2033-11-06T05:00:00Z', -300, '2026f'),
  ('2034-03-12T05:00:00Z', -240, '2026f'),
  ('2034-11-05T05:00:00Z', -300, '2026f'),
  ('2035-03-11T05:00:00Z', -240, '2026f'),
  ('2035-11-04T05:00:00Z', -300, '2026f'),
  ('2036-03-09T05:00:00Z', -240, '2026f'),
  ('2036-11-02T05:00:00Z', -300, '2026f'),
  ('2037-03-08T05:00:00Z', -240, '2026f'),
  ('2037-11-01T05:00:00Z', -300, '2026f'),
  ('2038-03-14T05:00:00Z', -240, '2026f'),
  ('2038-11-07T05:00:00Z', -300, '2026f'),
  ('2039-03-13T05:00:00Z', -240, '2026f'),
  ('2039-11-06T05:00:00Z', -300, '2026f'),
  ('2040-03-11T05:00:00Z', -240, '2026f'),
  ('2040-11-04T05:00:00Z', -300, '2026f')
ON CONFLICT (starts_at_utc) DO UPDATE
  SET offset_minutes = EXCLUDED.offset_minutes,
      rule_version   = EXCLUDED.rule_version;

INSERT INTO app_time.rules_meta (key, value) VALUES
  ('rules_version', '2026f'),
  ('source',        'IANA tzdata 2026f (2026-10-27): Cuba sin retroceso 2026-11-01; UTC-4 hasta 2027-11-07'),
  ('floor_utc',     '2024-01-01T00:00:00Z'),
  ('horizon_utc',   '2041-01-01T00:00:00Z'),
  ('generated_at',  '2026-12-05'),
  ('generator',     'PILOT-005 A2 — tabla verificada contra Chromium 159 (tzdata 2026f); paridad con src/lib/time/havana-rules.ts probada en CI')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

-- ─── 3. Funciones de autoridad temporal ───
-- Fail-closed: fuera de [floor, horizon) → excepción ERR_TIME_RULES_UNCOVERED
-- (nunca se adivina un offset ni se recurre a AT TIME ZONE 'America/Havana').

CREATE OR REPLACE FUNCTION app_time.current_havana_offset(p_instant timestamptz DEFAULT now())
RETURNS integer
LANGUAGE sql STABLE
SET search_path TO 'app_time', 'pg_temp'
AS $$
  SELECT offset_minutes
    FROM app_time.havana_transitions
   WHERE starts_at_utc <= p_instant
   ORDER BY starts_at_utc DESC
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION app_time.current_business_date()
RETURNS date
LANGUAGE plpgsql STABLE
SET search_path TO 'app_time', 'pg_temp'
AS $$
DECLARE
  v_offset  integer;
  v_now     timestamptz := now();
  v_horizon timestamptz;
BEGIN
  SELECT value::timestamptz INTO v_horizon FROM app_time.rules_meta WHERE key = 'horizon_utc';
  IF v_now >= v_horizon THEN
    RAISE EXCEPTION 'ERR_TIME_RULES_UNCOVERED: el instante actual supera el horizonte de las reglas temporales (%). Actualizar app_time.havana_transitions desde la release IANA vigente.', v_horizon
      USING ERRCODE = 'check_violation';
  END IF;
  v_offset := app_time.current_havana_offset(v_now);
  IF v_offset IS NULL THEN
    RAISE EXCEPTION 'ERR_TIME_RULES_UNCOVERED: sin regla temporal para el instante actual'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN ((v_now AT TIME ZONE 'UTC') + make_interval(mins => v_offset))::date;
END;
$$;

-- Día de negocio de un instante arbitrario (p.ej. la fecha del documento en el
-- gate). Instantes ANTERIORES al piso → NULL (el llamador decide: en el gate,
-- una fecha pre-2024 es necesariamente anterior al piso de 6 meses). Instantes
-- posteriores al horizonte → excepción fail-closed.
CREATE OR REPLACE FUNCTION app_time.business_date_of(p_instant timestamptz)
RETURNS date
LANGUAGE plpgsql STABLE
SET search_path TO 'app_time', 'pg_temp'
AS $$
DECLARE
  v_offset  integer;
  v_horizon timestamptz;
BEGIN
  SELECT value::timestamptz INTO v_horizon FROM app_time.rules_meta WHERE key = 'horizon_utc';
  IF p_instant >= v_horizon THEN
    RAISE EXCEPTION 'ERR_TIME_RULES_UNCOVERED: el instante % supera el horizonte de las reglas temporales (%)', p_instant, v_horizon
      USING ERRCODE = 'check_violation';
  END IF;
  v_offset := app_time.current_havana_offset(p_instant);
  IF v_offset IS NULL THEN
    RETURN NULL; -- instante pre-piso (histórico): sin regla codificada
  END IF;
  RETURN ((p_instant AT TIME ZONE 'UTC') + make_interval(mins => v_offset))::date;
END;
$$;

-- Próxima transición después de un instante (para la política de caché del
-- contrato: la caché expira ANTES de la transición → el día de ayer jamás
-- sobrevive a la medianoche Habana).
CREATE OR REPLACE FUNCTION app_time.next_transition_after(p_instant timestamptz)
RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path TO 'app_time', 'pg_temp'
AS $$
  SELECT min(starts_at_utc) FROM app_time.havana_transitions WHERE starts_at_utc > p_instant
$$;

-- ─── 4. Contrato público: get_business_date_info() ───
-- Fuente canónica servida al frontend vía /api/business-date. No expone datos
-- de negocio; EXECUTE para anon+authenticated (el frontend jamás calcula la
-- fecha con su propio tzdata).

CREATE OR REPLACE FUNCTION public.get_business_date_info()
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path TO 'app_time', 'public', 'pg_temp'
AS $$
DECLARE
  v_offset  integer;
  v_now     timestamptz := now();
  v_next    timestamptz;
  v_version text;
  v_horizon timestamptz;
BEGIN
  SELECT value INTO v_version FROM app_time.rules_meta WHERE key = 'rules_version';
  SELECT value::timestamptz INTO v_horizon FROM app_time.rules_meta WHERE key = 'horizon_utc';
  IF v_now >= v_horizon THEN
    RAISE EXCEPTION 'ERR_TIME_RULES_UNCOVERED: horizonte de reglas temporales agotado (%).', v_horizon
      USING ERRCODE = 'check_violation';
  END IF;
  v_offset := app_time.current_havana_offset(v_now);
  IF v_offset IS NULL THEN
    RAISE EXCEPTION 'ERR_TIME_RULES_UNCOVERED: sin regla temporal para el instante actual'
      USING ERRCODE = 'check_violation';
  END IF;
  v_next := app_time.next_transition_after(v_now);
  RETURN jsonb_build_object(
    'businessDate',     to_char(((v_now AT TIME ZONE 'UTC') + make_interval(mins => v_offset))::date, 'YYYY-MM-DD'),
    'timezone',         'America/Havana',
    'serverInstant',    to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'rulesVersion',     v_version,
    'nextTransitionUtc', CASE WHEN v_next IS NULL THEN NULL
                              ELSE to_char(v_next AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END
  );
END;
$$;

GRANT USAGE ON SCHEMA app_time TO anon, authenticated;
GRANT SELECT ON app_time.havana_transitions, app_time.rules_meta TO anon, authenticated;
GRANT EXECUTE ON FUNCTION app_time.current_havana_offset(timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION app_time.current_business_date() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION app_time.business_date_of(timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION app_time.next_transition_after(timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_business_date_info() TO anon, authenticated;

-- ─── 5. Gate canónico: validate_operation_date sobre la autoridad versionada ───
-- Cuerpo base = migración 20261018000000 (política temporal). Única diferencia
-- real: «hoy» y «día del documento» pasan de AT TIME ZONE 'America/Havana'
-- (tzdata ATRASADA del motor) a la tabla de reglas versionada. Misma firma,
-- mismos mensajes/ERR_*, piso 6 meses y tope HOY INTACTOS.

CREATE OR REPLACE FUNCTION public.validate_operation_date(p_new_date timestamp with time zone, p_store_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_business DATE;
  v_min_date_business DATE;
  v_max_date_business DATE;
  v_new_date_business DATE;
BEGIN
  IF p_new_date IS NULL THEN
    RETURN;
  END IF;

  -- PILOT-005 (autoridad temporal): el día de negocio se calcula con la tabla
  -- de reglas versionada (IANA 2026f) — NO con AT TIME ZONE (tzdata del motor
  -- atrasada: retrocede 2026-11-01, día anulado por la normativa vigente, y
  -- diverge del mundo real en la ventana diaria 04:00–05:00 UTC hasta
  -- 2027-11-07). El tope HOY estricto y el piso de 6 meses quedan INTACTOS.
  v_today_business := app_time.current_business_date();
  v_min_date_business := v_today_business - INTERVAL '6 months';
  v_max_date_business := v_today_business;
  -- Instante pre-piso de las reglas (histórico) → NULL: necesariamente
  -- anterior al límite de 6 meses → cae por ERR_BACKDATED_DOCUMENT (semántica
  -- de error preservada).
  v_new_date_business := app_time.business_date_of(p_new_date);

  IF v_new_date_business IS NULL OR v_new_date_business < v_min_date_business THEN
    RAISE EXCEPTION 'ERR_BACKDATED_DOCUMENT: La fecha % es anterior al límite histórico permitido de 6 meses (mínimo: %). No se pueden registrar operaciones con más de 6 meses de antigüedad.',
      to_char(COALESCE(v_new_date_business, v_min_date_business), 'DD/MM/YYYY'),
      to_char(v_min_date_business, 'DD/MM/YYYY')
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_new_date_business > v_max_date_business THEN
    RAISE EXCEPTION 'ERR_FUTURE_DATED_DOCUMENT: La fecha % es posterior a la fecha actual del negocio (%). No se pueden registrar operaciones con fechas futuras.',
      to_char(v_new_date_business, 'DD/MM/YYYY'),
      to_char(v_today_business, 'DD/MM/YYYY')
      USING ERRCODE = 'check_violation';
  END IF;
END;
$function$;
