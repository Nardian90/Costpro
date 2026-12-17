-- ════════════════════════════════════════════════════════════════════════
-- CP-INV-007 (R-23) — Guard VERSIONADO de conversion_factor > 0
-- ════════════════════════════════════════════════════════════════════════
-- Hallazgo R-23 (INV-007, registro v2.25): «conversion_factor sin CHECK>0;
-- fallback silencioso COALESCE(conv,1) en ~8 RPCs. Verificado 2026-11-30:
-- 0 guards precisos en 645 migraciones» (evidencia 20260803000002:158-227;
-- 20261116140000:780-820).
--
-- Diagnóstico MEDIDO (2026-12-17, BD aislada CostproE2E + snapshot de
-- producción 20260828 — audit-evidence/20260828/download/auditoria-
-- multitienda/RECOVERY-20260828/PRODUCTION-SCHEMA-SNAPSHOT/
-- production-schema-snapshot-20260828.sql:997,2502):
--   · El guard SÍ existe EN VIVO desde ≤2026-08-28, pero FUERA DE BANDA
--     (clase R-28/SYS-006): `conversion_factor integer DEFAULT 1 NOT NULL`
--     (snapshot:997) + `ALTER TABLE public.product_variants ADD CONSTRAINT
--     product_variants_conversion_factor_check CHECK (conversion_factor > 0)`
--     (snapshot:2502). NINGUNA migración del stream lo crea (0 coincidencias;
--     sonda R-23 del escáner: guard=0 desde 2026-11-30) → el invariante
--     crítico del kardex NO es reproducible desde la cadena versionada ni
--     auditable por el registro: una re-provisión desde migraciones pierde
--     el guard en silencio.
--   · Riesgo residual real sin guard: un writer directo (REST PATCH, sin la
--     validación de la UI que ya filtra <=0 en CreateProductModal/CatalogView)
--     almacenaría 0 o negativo, y los RPCs viven de ese dato:
--       create_sale_v2   → v_units_to_deduct := v_qty * factor (0 ⇒ no deduce;
--                          negativo ⇒ INVERSIÓN de stock en venta),
--       register_reception → v_units_to_add := v_quantity * factor y división
--                          del WAC por el factor (negativo ⇒ kardex invertido),
--       void_transaction → restauración con el factor (doble inversión).
--   · Los 3 lectores SQL con fallback COALESCE(conv,1) son superficies
--     CERTIFICADAS (POS-001 create_sale_v2; register_reception INV canónico;
--     void_transaction) → NO se re-emiten (§6 fila 3). El fix actúa sobre el
--     DATO, no sobre las funciones: con el guard versionado, el fallback solo
--     queda alcanzable para el caso fila-de-variante-faltante (anomalía FK,
--     residual documentado en el expediente).
--   · Lectores TS: todos `|| 1` (NULL≡1) → la normalización NULL→1 preserva
--     la semántica EXACTA de todos los lectores.
--
-- Fix (idempotente; SIN tocar ninguna función certificada):
--   1. Normalización defensiva: conversion_factor NULL o <= 0 → 1 («sin
--      conversión»; en prod/E2E = 0 filas por el guard vivo; en una cadena
--      sin guard repara los datos ANTES de endurecer).
--   2. SET NOT NULL + SET DEFAULT 1 idempotentes (versiona snapshot:997).
--   3. ADD CONSTRAINT product_variants_conversion_factor_check
--      CHECK (conversion_factor > 0) idempotente, con el MISMO nombre que el
--      snapshot:2502 → en producción y en la aislada es NO-OP byte-consistente
--      (cero drift); en un entorno provisionado desde migraciones crea el guard.
--
-- Sin cambios: ninguna función re-emitida (create_sale_v2/POS-001,
-- register_reception/INV, void_transaction intactos), sin DELETE/DROP de
-- datos, RLS/ACL/maquinaria E2E (20261005120000) intactos.
-- Evidencia: batería aislada scripts/r23/e2e-validate-r23.mjs (BD CostproE2E,
-- guard canónico assert-isolated-db, BEGIN…ROLLBACK por caso, cero residuos);
-- test estático src/__tests__/migrations/r23-conversion-factor-positive-guard.test.ts.
-- Sonda: scripts/quality/risk-scan.mjs --probe R-23 (guard ≥ 1 en migraciones
-- = riesgo cerrado; conservadora: cuenta señales precisas, no fingerprints frágiles).
-- ════════════════════════════════════════════════════════════════════════

DO $inv007$
DECLARE
  v_tbl regclass := to_regclass('public.product_variants');
  v_notnull boolean;
  v_default text;
  v_check_exists boolean;
BEGIN
  -- Tabla base fuera de migraciones (R-28/SYS-006): si no existe, nada versionable aquí.
  IF v_tbl IS NULL THEN
    RETURN;
  END IF;

  -- 1) Normalización defensiva (idempotente): NULL o <= 0 → 1 («sin conversión»).
  --    Preserva la semántica exacta de TODOS los lectores (SQL: COALESCE(conv,1);
  --    TS: `|| 1`). En producción y en la aislada afecta 0 filas (guard vivo).
  UPDATE public.product_variants
     SET conversion_factor = 1
   WHERE conversion_factor IS NULL
      OR conversion_factor <= 0;

  -- 2) NOT NULL + DEFAULT 1 idempotentes (versiona snapshot:997).
  SELECT (is_nullable = 'NO'), column_default
    INTO v_notnull, v_default
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'product_variants'
     AND column_name = 'conversion_factor';

  IF v_notnull IS NOT NULL AND NOT v_notnull THEN
    ALTER TABLE public.product_variants ALTER COLUMN conversion_factor SET NOT NULL;
  END IF;

  IF v_default IS DISTINCT FROM '1' THEN
    ALTER TABLE public.product_variants ALTER COLUMN conversion_factor SET DEFAULT 1;
  END IF;

  -- 3) CHECK > 0 idempotente, con el nombre EXACTO del snapshot:2502.
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = v_tbl
       AND conname = 'product_variants_conversion_factor_check'
  ) INTO v_check_exists;

  IF NOT v_check_exists THEN
    ALTER TABLE public.product_variants
      ADD CONSTRAINT product_variants_conversion_factor_check
      CHECK (conversion_factor > 0);
  END IF;
END
$inv007$;
