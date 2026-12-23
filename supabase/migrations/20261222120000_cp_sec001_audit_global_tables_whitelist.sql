-- ═══════════════════════════════════════════════════════════════════════════
-- CP-SEC-001-R20 (2026-12-22/23) — R-20: whitelist EXPLÍCITA de tablas globales
-- Misión ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001 · rama fix/risk-20-20261222
-- ═══════════════════════════════════════════════════════════════════════════
-- DECISIÓN DEL PROPIETARIO (2026-12-23, §1 de la misión):
--   Una entrada en audit_logs puede tener store_id = NULL únicamente cuando
--   table_name pertenece a una lista explícita y verificada de tablas globales
--   autorizadas. Las tablas de tienda exigen store_id. Las tablas nuevas o
--   desconocidas —INCLUIDO table_name ausente (NULL)— no obtienen permiso
--   implícito: una clasificación desconocida falla de manera VISIBLE y segura
--   (23514), sin pérdida silenciosa de trazabilidad.
--
-- POLÍTICA INSTALADA (forma semántica):
--     store_id IS NOT NULL
--     OR (table_name IS NOT NULL AND table_name ∈ GLOBAL_AUDIT_TABLES)
-- La guarda table_name IS NOT NULL cierra el hueco de tres valores lógicos:
-- con la forma laxa (sin guarda), (store_id NULL, table_name NULL) evaluaba a
-- UNKNOWN y el CHECK lo ACEPTABA — esquivando la whitelist (hallazgo P2 de
-- Codex 2026-12-23). Con la guarda, un table_name ausente queda fuera de la
-- lista autorizada por definición (regla 3/5 de la decisión del propietario).
-- PROHIBIDA la clasificación abierta del candidato original de #1901:
--     store_id IS NOT NULL OR table_name ∉ STORE_SCOPED_TABLES
--     (esa forma concede NULL por defecto a todo lo desconocido)
--
-- GLOBAL_AUDIT_TABLES (7 — evidencia en docs/quality/business-rules/
-- audit-table-classification.json):
--   profiles            trigger audit_profile_changes (20240325000000:11 NULL)
--   stores              ciclo de vida de tienda a nivel organización
--                       (whitelist original 20260726000001:150)
--   system              eventos de plataforma (20261028100000:82 NULL)
--   master_products     identidad compartida de organización
--                       (20261030143000, HTTP 400 reproducido en piloto)
--   master_parties      identidad compartida de organización
--                       (20261105130000; writer NULL 20261105130100:605)
--   fin_rule_versions   reglas GLOBALES (store_id NULL de la regla;
--                       20261113120600, 4 filas NULL reales en aislada)
--   legal_incidents     reportes a nivel plataforma (20261114180500,
--                       POST /api/legal/incidents 500 reproducido)
--
-- REV. P2 Codex 13:55Z («Validate matching constraints before returning
--   NO-OP»): un constraint estructuralmente correcto pero instalado NOT VALID
--   NO es un NO-OP válido — las filas existentes quedarían sin verificar. El
--   Caso B2 aplica el mismo pre-chequeo y VALIDATEa el constraint (fallo
--   visible y sin estado parcial si hay filas violantes latentes); la
--   verificación post exige convalidated = true.
-- REV. P2 Codex 14:0xZ («Match the full constraint before returning NO-OP»):
--   el NO-OP exige coincidencia EXACTA (byte a byte) con el predicado canónico
--   completo — los chequeos de subcadena aceptarían variantes permisivas
--   (p. ej. una disyuntiva extra «OR table_name IS NULL») que contienen todos
--   los marcadores pero relajan la política. Cualquier variante no reconocida
--   (entradas adicionales, disyuntivas permisivas, formas futuras) ABORTA con
--   análisis manual: esta migración solo bendice EXACTAMENTE lo que instala.
-- REV. P2 Codex 3ª ronda («Match the full open predicate before autocuring»):
--   la AUTOCURACIÓN también exige coincidencia EXACTA con el predicado ABIERTO
--   conocido que el candidato retirado instalaba (v_open): una def con «<> ALL»
--   MÁS otra disyuntiva no se reemplaza (el swap descartaría silenciosamente
--   esa condición adicional) — ABORTA con análisis manual.
--
-- COMPORTAMIENTO (estados de entrada → acción):
--   · Forma CANÓNICA LAXA del stream (= ANY, 7 globales, sin guarda):
--     PRE-CHEQUEO de filas violantes y ENDURECIMIENTO a la forma con guarda.
--     Sobre los datos actuales (0 filas con table_name NULL y 0 store NULL
--     fuera de la whitelist) la validación del ADD es limpia; el único cambio
--     de comportamiento es rechazar (store_id NULL, table_name NULL), que la
--     política del propietario ya prohíbe.
--   · Forma ABIERTA null-safe del candidato retirado (<> ALL store_scoped):
--     PRE-CHEQUEO y REVIERTE a esta whitelist explícita (autocuración).
--   · Forma endurecida (guarda + = ANY + 7 globales, o superconjunto):
--     NO-OP (tolera extensiones futuras que sigan el patrón con guarda).
--   · PRE-CHEQUEO (antes de cualquier swap, SIN cambios de estado): si hay
--     filas (store_id NULL) con table_name NULL o fuera de la whitelist →
--     EXCEPTION visible — la limpieza/clasificación de esas filas es decisión
--     del propietario; la migración jamás deja estado parcial (hallazgo P2
--     de Codex 2026-12-23: el ADD validante haría rollback del DROP).
--   · Guards fail-closed: constraint ausente → aborta; whitelist con globales
--     históricas perdidas → aborta (regresión); forma laxa con entradas
--     adicionales a las 7 canónicas → aborta (endurecimiento manual); forma
--     irreconocible → aborta.
--
-- NO CAMBIA: la tabla audit_logs, sus triggers, RLS, grants, ni ninguna
--   función escritora (los writers certificados FIN/POS/INV/PUR no se tocan).
--   El registro de una tabla global NUEVA exige: (1) clasificarla con evidencia
--   en audit-table-classification.json, (2) una migración propia (timestamp
--   mayor) que añada el literal a ESTE ARRAY manteniendo la guarda
--   table_name IS NOT NULL, (3) pruebas positivas y negativas — ver
--   docs/quality/business-rules/AUDIT-TABLE-CLASSIFICATION.md §4.
-- ═══════════════════════════════════════════════════════════════════════════

DO $r20_global_tables_whitelist$
DECLARE
  v_def        text;
  v_valid      boolean;
  v_canonical  text;
  v_loose      text;
  v_open       text;
  v_violations bigint;
BEGIN
  SELECT pg_get_constraintdef(oid), convalidated INTO v_def, v_valid
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';

  -- Guard fail-closed: el constraint debe existir.
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: audit_logs_store_id_check no existe — estado inesperado, abortando (fail-closed)';
  END IF;

  -- Normalización: el sufijo NOT VALID no altera la FORMA del constraint
  -- (pg_get_constraintdef lo incluye); se separa para decidir si hay que
  -- VALIDAR además de instalar (hallazgo P2 Codex 13:55Z: un constraint
  -- estructuralmente correcto pero SIN VALIDAR NO es un NO-OP válido).
  v_def := btrim(regexp_replace(v_def, ' NOT VALID$', ''));

  -- Forma endurecida objetivo (con guarda NULL), forma laxa canónica del
  -- stream (idéntica a la viva producida por 20261114180500) y forma ABIERTA
  -- EXACTA que el candidato retirado instalaba (para autocuración con
  -- coincidencia exacta — rev. P2 3ª ronda).
  v_canonical := 'CHECK (((store_id IS NOT NULL) OR ((table_name IS NOT NULL) AND (table_name = ANY (ARRAY[''profiles''::text, ''stores''::text, ''system''::text, ''master_products''::text, ''master_parties''::text, ''fin_rule_versions''::text, ''legal_incidents''::text])))))';
  v_loose     := 'CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY[''profiles''::text, ''stores''::text, ''system''::text, ''master_products''::text, ''master_parties''::text, ''fin_rule_versions''::text, ''legal_incidents''::text]))))';
  v_open      := 'CHECK (((store_id IS NOT NULL) OR (table_name <> ALL (ARRAY[''products''::text, ''sales''::text, ''transactions''::text, ''receipts''::text, ''stock_movements''::text, ''cash_closures''::text, ''workers''::text, ''commission_payments''::text, ''production_orders''::text, ''transfers''::text, ''inventory_adjustments''::text, ''ofertas''::text, ''store_cost_templates''::text]))))';

  -- Caso B: coincidencia EXACTA con el predicado canónico endurecido
  -- (hallazgo P2 Codex 14:0xZ: los chequeos de subcadena aceptarían variantes
  -- permisivas — p. ej. una disyuntiva extra «OR table_name IS NULL» — que
  -- contienen todos los marcadores pero relajan la política; solo la
  -- igualdad byte a byte del predicado COMPLETO demuestra que el estado
  -- instalado es exactamente el que esta migración garantiza).
  -- B1 (VALIDADO): NO-OP genuino — idempotencia verdadera.
  -- B2 (NOT VALID — hallazgo P2 Codex 13:55Z): la forma coincide exactamente
  --     pero las filas existentes NO están verificadas; NO es un NO-OP: se
  --     aplica el MISMO pre-chequeo y se VALIDATEa el constraint (fallo
  --     visible y sin estado parcial si hay filas violantes latentes).
  IF v_def = v_canonical THEN
    IF v_valid THEN
      RAISE NOTICE 'CP-SEC-001-R20: whitelist explícita endurecida ya instalada y VALIDADA (predicado exacto: guarda NULL + 7 globales) — NO-OP';
      RETURN;
    END IF;
    SELECT count(*) INTO v_violations
      FROM public.audit_logs
     WHERE store_id IS NULL
       AND (table_name IS NULL
            OR table_name <> ALL (ARRAY['profiles'::text, 'stores'::text, 'system'::text,
                                        'master_products'::text, 'master_parties'::text,
                                        'fin_rule_versions'::text, 'legal_incidents'::text]));
    IF v_violations > 0 THEN
      RAISE EXCEPTION 'CP-SEC-001-R20-PRECHECK: % fila(s) de audit_logs tienen store_id NULL con table_name ausente o fuera de la whitelist autorizada (constraint instalado NOT VALID) — requieren limpieza o clasificación expresa del propietario ANTES de validar; abortando sin cambios (fail-closed)', v_violations;
    END IF;
    EXECUTE 'ALTER TABLE public.audit_logs VALIDATE CONSTRAINT audit_logs_store_id_check';
    RAISE NOTICE 'CP-SEC-001-R20: forma endurecida presente pero NOT VALID — constraint VALIDADO (0 filas violantes)';
    RETURN;
  END IF;

  -- Casos que exigen SWAP: SOLO coincidencia EXACTA con el predicado ABIERTO
  -- que el candidato retirado instalaba (rev. P2 3ª ronda: una def con «<> ALL»
  -- MÁS otra disyuntiva NO se autocura — el swap descartaría silenciosamente
  -- esa condición) o con la forma LAXA canónica exacta del stream.
  IF v_def = v_open OR v_def = v_loose THEN
    -- PRE-CHEQUEO fail-closed (hallazgo P2 Codex): filas que violarían la
    -- forma objetivo ANTES de tocar el constraint. Si el ADD validante
    -- fallara tras el DROP, el rollback del DO dejaría la forma previa
    -- instalada; el pre-chequeo aborta ANTES, sin estado parcial y con el
    -- diagnóstico exacto. La limpieza de esas filas es decisión del propietario.
    SELECT count(*) INTO v_violations
      FROM public.audit_logs
     WHERE store_id IS NULL
       AND (table_name IS NULL
            OR table_name <> ALL (ARRAY['profiles'::text, 'stores'::text, 'system'::text,
                                        'master_products'::text, 'master_parties'::text,
                                        'fin_rule_versions'::text, 'legal_incidents'::text]));
    IF v_violations > 0 THEN
      RAISE EXCEPTION 'CP-SEC-001-R20-PRECHECK: % fila(s) de audit_logs tienen store_id NULL con table_name ausente o fuera de la whitelist autorizada — requieren limpieza o clasificación expresa del propietario ANTES de instalar la whitelist; abortando sin cambios (fail-closed)', v_violations;
    END IF;

    EXECUTE 'ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check';
    EXECUTE 'ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ' || v_canonical;
    IF v_def = v_open THEN
      RAISE NOTICE 'CP-SEC-001-R20: clasificación ABIERTA (null-safe, predicado exacto del candidato retirado) revertida y endurecida — whitelist explícita restaurada';
    ELSE
      RAISE NOTICE 'CP-SEC-001-R20: whitelist laxa endurecida — guarda table_name IS NOT NULL instalada';
    END IF;
    RETURN;
  END IF;

  -- Forma ABIERTA VARIANTE (contiene <> ALL pero NO es el predicado exacto del
  -- candidato retirado — p. ej. disyuntivas adicionales): ABORTA (rev. P2 3ª
  -- ronda: el swap descartaría silenciosamente condiciones desconocidas).
  IF v_def LIKE '%<> ALL (ARRAY[%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20: clasificación ABIERTA con variante no reconocida (disyuntivas adicionales u otra forma — NO es el predicado exacto del candidato retirado) — el swap descartaría condiciones desconocidas; requiere análisis manual: %', v_def;
  END IF;

  -- Caso F: forma whitelist pero con globales históricas PERDIDAS → regresión.
  IF v_def LIKE '%= ANY (ARRAY[%' THEN
    IF NOT (v_def LIKE '%''profiles''::text%'
            AND v_def LIKE '%''stores''::text%'
            AND v_def LIKE '%''system''::text%'
            AND v_def LIKE '%''master_products''::text%'
            AND v_def LIKE '%''master_parties''::text%'
            AND v_def LIKE '%''fin_rule_versions''::text%'
            AND v_def LIKE '%''legal_incidents''::text%') THEN
      RAISE EXCEPTION 'CP-SEC-001-R20: forma whitelist INCOMPLETA (falta alguna global histórica) — regresión, requiere análisis manual: %', v_def;
    END IF;
    -- Caso E: tiene las 7 pero no coincide EXACTAMENTE ni con la laxa canónica
    -- ni con la endurecida (entradas adicionales, disyuntivas permisivas —
    -- p. ej. «OR table_name IS NULL»—, superconjuntos futuros u otra variante):
    -- esta migración NO bendice variantes que no instaló (hallazgo P2 Codex
    -- 14:0xZ). Endurecimiento o extensión por migración propia + análisis.
    RAISE EXCEPTION 'CP-SEC-001-R20: forma whitelist con entradas adicionales, disyuntivas permisivas o variante no reconocida (no coincide EXACTAMENTE con el predicado canónico) — requiere análisis manual y endurecimiento/extensión por migración propia: %', v_def;
  END IF;

  -- Caso D-residual / G: forma irreconocible → abortar (fail-closed).
  RAISE EXCEPTION 'CP-SEC-001-R20: forma inesperada del constraint (%): requiere análisis manual', v_def;
END
$r20_global_tables_whitelist$;

-- ─── Verificación fail-closed post-migración ────────────────────────────────
DO $r20_verify$
DECLARE
  v_def        text;
  v_valid      boolean;
  v_canonical  text;
BEGIN
  v_canonical := 'CHECK (((store_id IS NOT NULL) OR ((table_name IS NOT NULL) AND (table_name = ANY (ARRAY[''profiles''::text, ''stores''::text, ''system''::text, ''master_products''::text, ''master_parties''::text, ''fin_rule_versions''::text, ''legal_incidents''::text])))))';
  SELECT pg_get_constraintdef(oid), convalidated INTO v_def, v_valid
    FROM pg_constraint
   WHERE conrelid = 'public.audit_logs'::regclass
     AND conname = 'audit_logs_store_id_check';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: constraint ausente tras la migración';
  END IF;
  v_def := btrim(regexp_replace(v_def, ' NOT VALID$', ''));
  -- Un constraint NO VALIDADO no es un estado final aceptable (hallazgo P2
  -- Codex 13:55Z): las filas existentes quedarían sin verificar.
  IF NOT v_valid THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: constraint sin validar (NOT VALID) tras la migración — las filas existentes no están verificadas contra la whitelist';
  END IF;
  -- La clasificación abierta queda PROHIBIDA en cualquier estado final.
  IF v_def LIKE '%<> ALL (ARRAY[%' THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: clasificación ABIERTA presente (%) — prohibida por la decisión del propietario', v_def;
  END IF;
  -- Coincidencia EXACTA con el predicado canónico endurecido (hallazgo P2
  -- Codex 14:0xZ): ninguna variante permisiva ni entrada extra se acepta.
  -- Cubre: guarda table_name IS NOT NULL (NULL/NULL rechazado), las 7
  -- globales históricas y la ausencia de centinelas store-scoped.
  IF v_def <> v_canonical THEN
    RAISE EXCEPTION 'CP-SEC-001-R20-VERIFY: el predicado NO coincide EXACTAMENTE con el canónico endurecido (guarda NULL + 7 globales) — variante permisiva o incompleta: %', v_def;
  END IF;
  RAISE NOTICE 'CP-SEC-001-R20-VERIFY: whitelist explícita endurecida verificada (predicado EXACTO: guarda NULL + 7 globales; VALIDADO)';
END
$r20_verify$;
