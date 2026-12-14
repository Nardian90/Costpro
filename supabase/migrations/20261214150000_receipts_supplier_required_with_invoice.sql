-- ══════════════════════════════════════════════════════════════════
-- ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001
-- PROTECCIÓN DE CAPA DE DATOS: una recepción CON número de factura
-- no puede guardarse con proveedor NULL, vacío o solo espacios.
-- ══════════════════════════════════════════════════════════════════
--
-- CONTEXTO (auditoría de escritores, 2026-12-14)
--   La correctiva R-07 (20261213120000) define la identidad de factura
--   como tienda + proveedor normalizado + factura normalizada mediante el
--   índice único idx_receipts_store_supplier_invoice_normalized con
--   predicado `btrim(COALESCE(supplier,'')) <> ''`. Las filas sin
--   proveedor quedan intencionalmente FUERA del índice (identidad
--   indeterminada: no se pueden deduplicar sin inventar un identificador),
--   pero NADA impedía crearlas con factura:
--     · GAP-RPC: register_reception B2 (ERR_SUPPLIER_REQUIRED) rechaza
--       p_supplier NULL y '' pero NO el solo-espacios ('   '), que pasa el
--       chequeo literal `p_supplier = ''` y queda fuera del índice.
--     · GAP-INSERT: el INSERT directo PostgREST (política RLS
--       receipts_insert_rls: encargado con membresía activa o superadmin)
--       no pasa por B2 en absoluto; supplier es nullable y sin CHECK.
--   Escritores verificados (todos cubiertos tras esta constraint):
--   register_reception (UI recepciones/borradores pending, /api/sync/batch
--   offline, receive_against_po que delega) + INSERT directo PostgREST.
--   /api/stores/reset y /api/catalog/bulk-import NO escriben receipts.
--   La UI aplica supplier.trim() y rechaza vacío (toast), pero la regla de
--   negocio (tienda+proveedor+factura) exige la garantía en la BD, no en
--   el cliente: la cobertura histórica (producción READ-ONLY 2026-12-14:
--   109/109 con factura y proveedor no vacío) no sustituye la garantía
--   para registros futuros.
--
-- PROTECCIÓN MÍNIMA (misma doctrina de capa de datos que B1/R-07/R-16):
--   CHECK receipts_supplier_required_with_invoice:
--     si reference_doc tiene contenido → btrim(COALESCE(supplier,'')) <> ''
--   · Semánticamente alineada con normalize_supplier_key (trim): un
--     proveedor de espacios colapsa a vacío → rechazado.
--   · Aplica a INSERT y UPDATE: tampoco se puede VACIAR el proveedor de
--     una recepción que ya tiene factura.
--   · Alcance mínimo: recepciones SIN factura no quedan afectadas (la
--     factura es lo que activa la exigencia; B2 sigue exigiendo proveedor
--     siempre en el camino RPC).
--   · Fail-closed por construcción: ADD CONSTRAINT valida las filas
--     existentes y ABORTA si alguna viola (verificado 2026-12-14:
--     producción 0/109 violadoras; CostproE2E 0 violadoras).
--
-- DATOS: esta migración NO inserta, actualiza ni borra filas.
-- AUTONOMÍA: no depende de 20261213120000 (es solo una constraint sobre
--   columnas preexistentes); puede aplicarse antes o después de A2.
--
-- DOWN (comentado; sin autodestrucción en el apply):
--   ALTER TABLE public.receipts
--     DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;
-- ══════════════════════════════════════════════════════════════════

-- ── 1) Constraint CHECK idempotente (DO + IF NOT EXISTS; la validación
--      de filas existentes ocurre dentro del ADD CONSTRAINT: fail-closed) ──
DO $add$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.receipts'::regclass
      AND conname = 'receipts_supplier_required_with_invoice'
  ) THEN
    ALTER TABLE public.receipts
      ADD CONSTRAINT receipts_supplier_required_with_invoice
      CHECK (
        reference_doc IS NULL
        OR btrim(reference_doc) = ''
        OR btrim(COALESCE(supplier, '')) <> ''
      );
  END IF;
END
$add$;

COMMENT ON CONSTRAINT receipts_supplier_required_with_invoice ON public.receipts IS
  'ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001: una recepción con número de factura (reference_doc con contenido) exige proveedor no vacío tras trim (NULL/vacío/solo espacios rechazados) — garantía de capa de datos para la identidad tienda+proveedor+factura (correctiva 20261213120000). Insert directo PostgREST y RPC cubiertos; recepciones sin factura no afectadas (alcance mínimo).';

-- ── 2) Verificación interna fail-closed ──
DO $verify$
DECLARE
  v_check int;
  v_valid boolean;
BEGIN
  SELECT count(*) INTO v_check
  FROM pg_constraint
  WHERE conrelid = 'public.receipts'::regclass
    AND conname = 'receipts_supplier_required_with_invoice';
  SELECT convalidated INTO v_valid
  FROM pg_constraint
  WHERE conrelid = 'public.receipts'::regclass
    AND conname = 'receipts_supplier_required_with_invoice';

  IF v_check <> 1 OR v_valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION
      'ERR_SUPPLIER_REQUIRED_WITH_INVOICE_VERIFY: estado inesperado — constraint=% (esperado 1), validada=% (esperado t)',
      v_check, v_valid;
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
