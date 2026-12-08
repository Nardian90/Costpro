-- ══════════════════════════════════════════════════════════════════
-- R-07 (PUR-002) — IDENTIDAD CANÓNICA DE FACTURA POR TIENDA
-- CICLO-DIARIO-RISK-LOOP · 2026-12-08 · riesgo R-07 del registro
-- docs/quality/business-rules/RISK-REGISTER.md
-- ══════════════════════════════════════════════════════════════════
-- Historial de la identidad de factura:
--   20260124 (riel original): dedup por FORMAT('%s | %s', supplier, invoice)
--     — identidad por concatenación de texto, sensible a grafías.
--   20260807000014 (v2.23.0 B1): UNIQUE idx_receipts_store_reference_doc
--     (store_id, reference_doc) — dedup por número de factura por tienda,
--     exacto; el pre-check de la RPC (20261027180000 y emisión vigente
--     20261128120000) usa ERR_INVOICE_DUPLICATE con btrim().
--   ESTA migración: el gap restante — 'F-100' vs 'f-100' vs 'F 100 '
--     atraviesan el pre-check Y el índice exacto. Se añade la MISMA
--     identidad a nivel de dato con una clave NORMALIZADA (trim → colapso
--     de espacios internos → mayúsculas), conservadora:
--       · NO pliega acentos (unaccent no está garantizado; plegarlos sería
--         un cambio de semántica, no de higiene).
--       · NO elimina puntuación ('F-100' ≠ 'F 100' se mantienen distintos).
--   La protección es en la CAPA DE DATOS (como B1): cubre TODOS los
--   writers presentes y futuros de receipts sin tocar ninguna RPC viva
--   (no se modifica register_reception ni confirm_reception_draft — la
--   puerta amigable ERR_INVOICE_DUPLICATE sigue siendo la primera línea).
--
-- SEGURIDAD: idempotente (IF NOT EXISTS / CREATE OR REPLACE). Fail-closed:
--   si existieran duplicados bajo la clave normalizada, la migración ABORTA
--   con ERR_INVOICE_NORMALIZED_CONFLICTS y lista ejemplos accionables — NO
--   silencia conflictos ni borra filas.
-- DATOS: esta migración NO inserta, actualiza ni borra filas.
-- DOWN (comentado; sin autodestrucción en el apply):
--   DROP INDEX IF EXISTS public.idx_receipts_store_invoice_normalized;
--   DROP FUNCTION IF EXISTS public.normalize_invoice_key(text);
-- ══════════════════════════════════════════════════════════════════

-- ── 1) Función de clave normalizada (IMMUTABLE para índice funcional) ──
CREATE OR REPLACE FUNCTION public.normalize_invoice_key(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT upper(regexp_replace(btrim(COALESCE(txt, '')), '\s+', ' ', 'g'));
$func$;

COMMENT ON FUNCTION public.normalize_invoice_key(text) IS
  'R-07 (PUR-002): clave canónica de factura por tienda (trim → colapso de espacios internos → mayúsculas). IMMUTABLE: usada por idx_receipts_store_invoice_normalized. Conservadora: no pliega acentos ni puntuación.';

-- ── 2) Guard fail-closed: abortar si hay conflictos bajo normalización ──
DO $guard$
DECLARE
  v_conflicts int;
  v_samples text;
BEGIN
  SELECT count(*) INTO v_conflicts
  FROM (
    SELECT store_id, public.normalize_invoice_key(reference_doc) AS k
    FROM public.receipts
    WHERE reference_doc IS NOT NULL AND reference_doc <> ''
    GROUP BY store_id, public.normalize_invoice_key(reference_doc)
    HAVING count(*) > 1
  ) c;

  IF v_conflicts > 0 THEN
    SELECT string_agg(
      format('store=%s key=%s filas=%s ids=%s',
             store_id, k, cnt,
             (SELECT string_agg(id::text, ', ' ORDER BY created_at)
              FROM public.receipts r2
              WHERE r2.store_id = c.store_id
                AND r2.reference_doc IS NOT NULL AND r2.reference_doc <> ''
                AND public.normalize_invoice_key(r2.reference_doc) = c.k
              LIMIT 6)),
      ' | '
    ) INTO v_samples
    FROM (
      SELECT store_id, public.normalize_invoice_key(reference_doc) AS k, count(*) AS cnt
      FROM public.receipts
      WHERE reference_doc IS NOT NULL AND reference_doc <> ''
      GROUP BY store_id, public.normalize_invoice_key(reference_doc)
      HAVING count(*) > 1
      ORDER BY cnt DESC
      LIMIT 5
    ) c;

    RAISE EXCEPTION 'ERR_INVOICE_NORMALIZED_CONFLICTS: % grupo(s) de recibos colisionan bajo la clave normalizada de factura; resolver (unificar/anular) ANTES de re-aplicar. Ejemplos: %',
      v_conflicts, COALESCE(v_samples, '(sin detalle)');
  END IF;
END
$guard$;

-- ── 3) Identidad normalizada en la capa de datos (todos los writers) ──
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_invoice_normalized
  ON public.receipts (store_id, public.normalize_invoice_key(reference_doc))
  WHERE reference_doc IS NOT NULL AND reference_doc <> '';

COMMENT ON INDEX public.idx_receipts_store_invoice_normalized IS
  'R-07 (PUR-002): unicidad de factura por tienda bajo clave normalizada (normalize_invoice_key). Refuerza a idx_receipts_store_reference_doc (exacto, 20260807000014 B1) contra variantes de grafías (mayúsculas / espacios internos / bordes). Complementa el pre-check amigable ERR_INVOICE_DUPLICATE de register_reception y confirm_reception_draft, que sigue siendo la primera línea (btrim exacto).';
