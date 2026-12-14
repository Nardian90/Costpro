-- ══════════════════════════════════════════════════════════════════
-- ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001
-- IDENTIDAD ÚNICA DE FACTURA = TIENDA + PROVEEDOR + NÚMERO NORMALIZADO
-- (decisión expresa del propietario, 2026-12-13)
-- ══════════════════════════════════════════════════════════════════
--
-- CONTEXTO Y DECISIÓN DEL PROPIETARIO
--   La regla de negocio queda definida: la identidad única de una
--   factura es TIENDA + PROVEEDOR + NÚMERO DE FACTURA NORMALIZADO.
--   Ejemplos (matriz del encargo):
--     Tienda A | Tienda Pueblo | FAC-0009  → Permitido
--     Tienda A | Juan Carlos   | FAC-0009  → Permitido (distinto proveedor)
--     Tienda A | Tienda Pueblo | Fac-0009  → Rechazado (misma clave normalizada)
--     Tienda A | Tienda Pueblo | FAC-0009·(espacios) → Rechazado
--     Tienda B | Tienda Pueblo | FAC-0009  → Permitido (distinta tienda)
--   La regla aplica a TODOS los caminos de creación de recepciones (RPC,
--   PostgREST directo, sync offline), no solo a la interfaz. Las DOS
--   recepciones históricas FAC-0009 (Tienda Pueblo y Juan Carlos) NO se
--   borran, fusionan, anulan ni modifican: bajo la nueva identidad ambas
--   son legítimas.
--
-- IDENTIDAD DEL PROVEEDOR (diagnóstico FASE 1, producción READ-ONLY
-- 2026-12-13, 109 receipts con factura):
--   · receipts NO tiene supplier_id ni FK al maestro; el vínculo con
--     public.suppliers es por NOMBRE exacto (selector de la UI).
--   · Cobertura real: supplier (nombre) 109/109 = 100%;
--     supplier_code 15/109 = 14% (incluye placeholders «—»);
--     supplier_tax_id 10/109 = 9%. Los snapshot fiscales/código NO son
--     fiables como clave (85% sin cobertura histórica) → NO se usan
--     como identidad primaria NI se fusionan proveedores por similitud
--     aproximada de nombres (prohibido por el encargo).
--   · DECISIÓN TÉCNICA: identidad del proveedor en receipts =
--     normalize_supplier_key(supplier) — trim → colapso de espacios
--     internos → mayúsculas. Misma familia conservadora que
--     normalize_invoice_key (R-07) y normalize_customer_name (R-16):
--     NO pliega acentos ni elimina puntuación («Juan Carlos» ≠
--     «JuanCarlos» siguen siendo claves DISTINTAS: cero fusiones
--     aproximadas). tax_id/código quedan como snapshot corroborante.
--   · Filas con proveedor vacío/nulo quedan FUERA del índice único
--     (identidad indeterminada — no se pueden deduplicar sin inventar
--     un identificador). Verificado en producción: 0 filas en ese
--     estado (109/109 con nombre y factura); register_reception exige
--     supplier no vacío (B2, ERR_SUPPLIER_REQUIRED) en el camino
--     canónico.
--
-- RESTRICCIONES QUE ESTA CORRECTIVA RESUELVE
--   1. idx_receipts_store_reference_doc (20260807000014 B1, VIVO en
--      producción): UNIQUE (store_id, reference_doc) exacto — bloquea
--      la misma factura a proveedores distintos.
--   2. idx_receipts_store_invoice_normalized (20261208120000 R-07,
--      VIVO en la BD aislada/stream, PENDIENTE de §11g en producción):
--      UNIQUE (store_id, normalize_invoice_key(reference_doc)) — también
--      ignora al proveedor, y su guard agrupa sin proveedor por lo que
--      ABORTARÍA sobre las FAC-0009 históricas.
--   Ambos se RETIRAN y se sustituyen por UNA SOLA identidad acorde con
--   la decisión del propietario. receipts_store_document_number_unique
--   (consecutivo interno document_number) NO es identidad de factura y
--   se conserva intacto.
--
-- SUPERSESIÓN §11g (sin editar historia, sin tocar datos)
--   · La migración histórica 20261208120000 se conserva VERBATIM en el
--     stream (integridad del replay E2E: la BD aislada ya la aplicó en
--     su cadena; el guard de la correctiva reemplaza funcionalmente al
--     suyo porque incluye al proveedor).
--   · En PRODUCCIÓN la aplicación de 20261208120000 queda SUPERSEDA
--     por esta correctiva: NO debe ejecutarse literalmente (su guard
--     abortaría sobre FAC-0009 por diseño). La fila §11g del ledger
--     registrará esta correctiva con nota de supersesión; los efectos
--     verificados en el POST (función normalize_invoice_key + índice
--     nuevo) provienen TODOS de esta migración.
--   · La correctiva es AUTÓNOMA: (re)define normalize_invoice_key,
--     normalize_supplier_key y register_reception, por lo que
--     producción no depende de 20261208120000.
--
-- SEGURIDAD: idempotente (IF EXISTS / IF NOT EXISTS / CREATE OR
--   REPLACE). Fail-closed: si existieran colisiones bajo la clave
--   FINAL (tienda + proveedor normalizado + factura normalizada) la
--   migración ABORTA con ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS y
--   lista ejemplos accionables — NO silencia conflictos ni borra filas.
--   Verificado en producción 2026-12-13: 0 grupos de conflicto.
-- DATOS: esta migración NO inserta, actualiza ni borra filas de
--   negocio. Las dos recepciones históricas FAC-0009 permanecen
--   intactas (verificación POST incluida).
-- AUTORIZACIÓN/INVENTARIO/WAC: sin cambios — can_create_reception
--   (CP-BRA-R06 §0.1), validate_operation_date, alta transaccional de
--   productos, WAC (fn_recalc_wac), movimientos y FIX-04 transaccional
--   (PILOT-010) se conservan BYTE A BYTE del cuerpo vigente
--   20261209000000; el ÚNICO bloque alterado es el precheck amigable
--   ERR_INVOICE_DUPLICATE (ahora consciente del proveedor y de
--   grafías), que conserva su código funcional y su traducción a
--   HTTP 409 existente.
-- DOWN (comentado; sin autodestrucción en el apply):
--   DROP INDEX IF EXISTS public.idx_receipts_store_supplier_invoice_normalized;
--   DROP FUNCTION IF EXISTS public.normalize_supplier_key(text);
--   CREATE UNIQUE INDEX idx_receipts_store_reference_doc ON public.receipts (store_id, reference_doc) WHERE reference_doc IS NOT NULL AND reference_doc <> '';
--   CREATE UNIQUE INDEX idx_receipts_store_invoice_normalized ON public.receipts (store_id, public.normalize_invoice_key(reference_doc)) WHERE reference_doc IS NOT NULL AND reference_doc <> '';
--   (restaurar el cuerpo de register_reception de 20261209000000)
-- ══════════════════════════════════════════════════════════════════

-- ── 1) Funciones de clave canónica (IMMUTABLE para índice funcional) ──
-- normalize_invoice_key: misma definición VERBATIM de 20261208120000
-- (la correctiva la provee de forma autónoma: producción aún no la
-- tiene aplicada; en la aislada es CREATE OR REPLACE idempotente).
CREATE OR REPLACE FUNCTION public.normalize_invoice_key(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT upper(regexp_replace(btrim(COALESCE(txt, '')), '\s+', ' ', 'g'));
$func$;

COMMENT ON FUNCTION public.normalize_invoice_key(text) IS
  'R-07 (PUR-002): clave canónica de número de factura (trim → colapso de espacios internos → mayúsculas). IMMUTABLE: usada por idx_receipts_store_supplier_invoice_normalized (identidad tienda+proveedor+factura desde 20261213120000). Conservadora: no pliega acentos ni puntuación.';

-- normalize_supplier_key: identidad del proveedor en receipts (nombre
-- snapshot; sin FK ni supplier_id disponible — ver diagnóstico del
-- encabezado). Misma familia conservadora que normalize_invoice_key.
CREATE OR REPLACE FUNCTION public.normalize_supplier_key(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT upper(regexp_replace(btrim(COALESCE(txt, '')), '\s+', ' ', 'g'));
$func$;

COMMENT ON FUNCTION public.normalize_supplier_key(text) IS
  'ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001: clave canónica del proveedor de la recepción (trim → colapso de espacios internos → mayúsculas) sobre el nombre snapshot de receipts. IMMUTABLE: usada por idx_receipts_store_supplier_invoice_normalized y por el precheck ERR_INVOICE_DUPLICATE de register_reception. Conservadora: no pliega acentos ni puntuación, no fusiona proveedores por similitud aproximada.';

-- ── 2) Guard fail-closed: abortar si colisionan bajo la clave FINAL ──
DO $guard$
DECLARE
  v_conflicts int;
  v_samples text;
BEGIN
  SELECT count(*) INTO v_conflicts
  FROM (
    SELECT store_id,
           public.normalize_supplier_key(supplier) AS sup_key,
           public.normalize_invoice_key(reference_doc) AS inv_key
    FROM public.receipts
    WHERE reference_doc IS NOT NULL AND reference_doc <> ''
      AND btrim(COALESCE(supplier, '')) <> ''
    GROUP BY store_id, public.normalize_supplier_key(supplier), public.normalize_invoice_key(reference_doc)
    HAVING count(*) > 1
  ) c;

  IF v_conflicts > 0 THEN
    SELECT string_agg(
      format('store=%s sup="%s" inv="%s" filas=%s ids=%s',
             store_id, sup_key, inv_key, cnt,
             (SELECT string_agg(id::text, ', ' ORDER BY created_at)
              FROM public.receipts r2
              WHERE r2.store_id = c.store_id
                AND r2.reference_doc IS NOT NULL AND r2.reference_doc <> ''
                AND btrim(COALESCE(r2.supplier, '')) <> ''
                AND public.normalize_supplier_key(r2.supplier) = c.sup_key
                AND public.normalize_invoice_key(r2.reference_doc) = c.inv_key
              LIMIT 6)),
      ' | '
    ) INTO v_samples
    FROM (
      SELECT store_id, public.normalize_supplier_key(supplier) AS sup_key,
             public.normalize_invoice_key(reference_doc) AS inv_key, count(*) AS cnt
      FROM public.receipts
      WHERE reference_doc IS NOT NULL AND reference_doc <> ''
        AND btrim(COALESCE(supplier, '')) <> ''
      GROUP BY store_id, public.normalize_supplier_key(supplier), public.normalize_invoice_key(reference_doc)
      HAVING count(*) > 1
      ORDER BY cnt DESC
      LIMIT 5
    ) c;

    RAISE EXCEPTION 'ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS: % grupo(s) de recibos colisionan bajo la identidad FINAL (tienda + proveedor normalizado + factura normalizada); resolver ANTES de re-aplicar. Ejemplos: %',
      v_conflicts, COALESCE(v_samples, '(sin detalle)');
  END IF;
END
$guard$;

-- ── 3) Sustitución de las unicidades que ignoran al proveedor ──
-- B1 (20260807000014): exacta por tienda — RETIRADA (impide la misma
-- factura a proveedores distintos, contra la decisión del propietario).
DROP INDEX IF EXISTS public.idx_receipts_store_reference_doc;

-- R-07 (20261208120000): normalizada por tienda pero SIN proveedor —
-- RETIRADA (mismo motivo; en producción nunca se aplicó).
DROP INDEX IF EXISTS public.idx_receipts_store_invoice_normalized;

-- Identidad FINAL: única por tienda + proveedor normalizado + factura
-- normalizada, solo para filas con identidad determinable (factura y
-- proveedor no vacíos). Cubre TODOS los writers presentes y futuros
-- de receipts (RPC, PostgREST directo, sync offline) — misma doctrina
-- de capa de datos que B1/R-07/R-16.
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_supplier_invoice_normalized
  ON public.receipts (
    store_id,
    public.normalize_supplier_key(supplier),
    public.normalize_invoice_key(reference_doc)
  )
  WHERE reference_doc IS NOT NULL AND reference_doc <> ''
    AND btrim(COALESCE(supplier, '')) <> '';

COMMENT ON INDEX public.idx_receipts_store_supplier_invoice_normalized IS
  'ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001 (decisión del propietario 2026-12-13): unicidad de factura por TIENDA + PROVEEDOR + NÚMERO NORMALIZADO. Sustituye a idx_receipts_store_reference_doc (B1 exacta) y a idx_receipts_store_invoice_normalized (R-07 sin proveedor), que ignoraban al proveedor y bloqueaban facturas legítimas de proveedores distintos. El precheck amigable ERR_INVOICE_DUPLICATE de register_reception sigue siendo la primera línea.';

-- ── 4) register_reception: precheck consciente de proveedor y grafías ──
-- Cuerpo vigente 20261209000000 (PILOT-010 FIX-04) BYTE A BYTE salvo el
-- bloque ERR_INVOICE_DUPLICATE (ahora compara proveedor + factura con
-- claves normalizadas) y el COMMENT. El índice de datos es la garantía
-- dura para escritores directos; el precheck da el error accionable a
-- los caminos RPC (register_reception, receive_against_po, /api/sync/batch).

CREATE OR REPLACE FUNCTION public.register_reception(p_store_id uuid, p_supplier text, p_reception_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_invoice_number text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_user_id uuid DEFAULT NULL::uuid, p_po_id uuid DEFAULT NULL::uuid, p_supplier_code text DEFAULT NULL::text, p_supplier_address text DEFAULT NULL::text, p_supplier_phone text DEFAULT NULL::text, p_supplier_tax_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_receipt_id UUID := gen_random_uuid();
  v_caller_uid UUID := CASE
    WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid())
    ELSE auth.uid()
  END;
  v_user_id UUID := COALESCE(v_caller_uid, '00000000-0000-0000-0000-000000000000'::uuid);
  v_total_cost NUMERIC := 0;
  v_item JSONB;
  v_product_id UUID;
  v_quantity NUMERIC;
  v_unit_cost NUMERIC;
  v_moneda TEXT;
  v_tasa NUMERIC;
  v_unit_cost_cup NUMERIC;
  v_variant_id UUID;
  v_conversion_factor NUMERIC := 1;
  v_units_to_add NUMERIC;
  v_effective_date TIMESTAMP WITH TIME ZONE := COALESCE(p_reception_date, NOW());
  v_uc_base NUMERIC;
  -- MISIÓN RECEPCIONES (2026-10-27): alta transaccional de productos nuevos
  v_new_product JSONB;
  v_new_sku TEXT;
  v_new_tenant_id UUID;
  v_created_skus TEXT[] := '{}';
  -- CP-RECEP-001: conteo de códigos oficiales asignados por el servidor
  v_new_skus_autoassigned int := 0;
  v_new_products_count INTEGER := 0;
  -- CP-CAT-MAESTRO-003: sincronización con el catálogo maestro
  v_store_connected BOOLEAN := FALSE;
  v_master_id UUID;
  v_master_status TEXT;
  v_master_name TEXT;
  v_master_created_count INTEGER := 0;
  v_master_linked_count INTEGER := 0;
  -- PILOT-010 (FIX-04 transaccional): precio de venta confirmado por el
  -- usuario para productos EXISTENTES, aplicado dentro de ESTA transacción
  -- (antes: UPDATE directo del navegador tras el registro — sin atomicidad).
  v_fix04_sku TEXT;
  v_fix04_old_price NUMERIC;
  v_fix04_new_price NUMERIC;
  v_fix04_updated TEXT[] := '{}';
  v_fix04_updates JSONB := '[]'::jsonb;
BEGIN
  PERFORM public.validate_operation_date(p_reception_date, p_store_id);

  -- CP-BRA-R06 (§0.1, decisión del propietario): creación de recepciones =
  -- membresía ACTIVA con rol exacto 'encargado' en la tienda, o
  -- superadministrador de plataforma. El acceso a la tienda con cualquier
  -- otro rol (warehouse/almacenero, clerk/facturadora, usuario, manager,
  -- admin de tienda o de plataforma) NO concede permiso de creación.
  IF v_caller_uid IS NULL OR NOT public.can_create_reception(v_caller_uid, p_store_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN_ROLE: la creación de recepciones requiere rol encargado con membresía activa en la tienda (o superadministrador de plataforma)';
  END IF;

  IF p_supplier IS NULL OR p_supplier = '' THEN
    RAISE EXCEPTION 'ERR_SUPPLIER_REQUIRED: supplier is mandatory';
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ERR_EMPTY_ITEMS: at least one item is required';
  END IF;

  IF p_invoice_number IS NOT NULL AND btrim(p_invoice_number) <> '' AND EXISTS (
    SELECT 1 FROM public.receipts
    WHERE store_id = p_store_id
      AND reference_doc IS NOT NULL
      AND reference_doc <> ''
      AND btrim(COALESCE(supplier, '')) <> ''
      AND public.normalize_supplier_key(supplier) = public.normalize_supplier_key(p_supplier)
      AND public.normalize_invoice_key(reference_doc) = public.normalize_invoice_key(p_invoice_number)
  ) THEN
    RAISE EXCEPTION 'ERR_INVOICE_DUPLICATE: el número de factura "%" ya existe para el proveedor "%" en esta tienda. Usa un número distinto.', btrim(p_invoice_number), btrim(p_supplier);
  END IF;

  INSERT INTO public.receipts (
    id, store_id, user_id, supplier, reception_date,
    reference_doc, total_cost, status, created_at, updated_at,
    po_id,
    supplier_code, supplier_address, supplier_phone, supplier_tax_id
  ) VALUES (
    v_receipt_id, p_store_id, v_user_id, p_supplier,
    v_effective_date, p_invoice_number, 0, 'active', v_effective_date, v_effective_date,
    p_po_id,
    p_supplier_code, p_supplier_address, p_supplier_phone, p_supplier_tax_id
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
    v_quantity := (v_item->>'quantity')::NUMERIC;
    v_unit_cost := COALESCE((v_item->>'unit_cost')::NUMERIC, 0);

    IF v_unit_cost <= 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_UNIT_COST: unit_cost must be > 0 for product %', v_product_id;
    END IF;

    IF v_item ? 'new_product' THEN
      IF v_product_id IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_AMBIGUOUS_ITEM: el item trae product_id y new_product a la vez';
      END IF;
      v_new_product := v_item->'new_product';
      v_new_sku := btrim(COALESCE(v_new_product->>'sku', ''));
      IF btrim(COALESCE(v_new_product->>'name', '')) = '' THEN
        RAISE EXCEPTION 'ERR_NEW_PRODUCT_INVALID: el producto nuevo % requiere nombre', v_new_sku;
      END IF;
      -- CP-RECEP-001: el tenant se resuelve ANTES de la asignación de código.
      IF v_new_tenant_id IS NULL THEN
        SELECT tenant_id INTO v_new_tenant_id FROM public.stores WHERE id = p_store_id;
        IF v_new_tenant_id IS NULL THEN
          RAISE EXCEPTION 'ERR_STORE_NOT_FOUND: no se pudo resolver el tenant de la tienda %', p_store_id;
        END IF;
      END IF;
      -- CP-RECEP-001: producto nuevo SIN SKU tecleado → el SERVIDOR le asigna
      -- el siguiente código del consecutivo OFICIAL del Catálogo Maestro
      -- (next_master_catalog_sku, advisory xact lock por tenant). Ya no se
      -- exige SKU tecleado ni se depende del generador AUTO-* del cliente
      -- (eliminado del frontend: producía códigos fuera del consecutivo).
      IF v_new_sku = '' THEN
        v_new_sku := public.next_master_catalog_sku(v_new_tenant_id);
        v_new_skus_autoassigned := v_new_skus_autoassigned + 1;
      END IF;
      IF v_new_sku = ANY (v_created_skus) THEN
        RAISE EXCEPTION 'ERR_SKU_DUPLICATE_PAYLOAD: el SKU "%" aparece más de una vez entre los productos nuevos de la recepción', v_new_sku;
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.products
        WHERE store_id = p_store_id AND sku = v_new_sku
      ) THEN
        RAISE EXCEPTION 'ERR_SKU_EXISTS: el SKU "%" ya existe en el catálogo de esta tienda. Selecciona el producto existente (o actívalo desde el Catálogo Maestro con el asistente de importación) en lugar de crearlo de nuevo.', v_new_sku;
      END IF;
      IF v_new_tenant_id IS NULL THEN
        -- (CP-RECEP-001: ya resuelto antes de asignar código; guard defensivo)
        SELECT tenant_id INTO v_new_tenant_id FROM public.stores WHERE id = p_store_id;
        IF v_new_tenant_id IS NULL THEN
          RAISE EXCEPTION 'ERR_STORE_NOT_FOUND: no se pudo resolver el tenant de la tienda %', p_store_id;
        END IF;
      END IF;

      v_store_connected := public.is_catalog_store_connected(v_new_tenant_id, p_store_id);

      IF v_store_connected THEN
        v_master_id := NULL;
        v_master_status := NULL;
        v_master_name := NULL;
        SELECT id, status, name INTO v_master_id, v_master_status, v_master_name
          FROM public.master_products
         WHERE tenant_id = v_new_tenant_id AND sku = v_new_sku
         FOR UPDATE;

        IF v_master_id IS NOT NULL AND v_master_status = 'active' AND EXISTS (
          SELECT 1 FROM public.products
           WHERE master_product_id = v_master_id AND store_id = p_store_id
        ) THEN
          -- CASO A7 · vínculo ya ocupado por otra fila local (inconsistencia
          -- previa tras reetiquetado). Se RECHAZA la escritura con error
          -- accionable — jamás una fila local huérfana en tienda conectada.
          RAISE EXCEPTION 'ERR_MASTER_LINK_CONFLICT: el vínculo del maestro (SKU "%") con esta tienda ya está ocupado por otra fila local. Requiere revisión de gobernanza (reetiquetado/conciliación): no se crea un producto independiente ni se registra la recepción.', v_new_sku;
        ELSIF v_master_id IS NOT NULL AND v_master_status = 'active' THEN
          -- CASO A4 · maestro existente y activo: VINCULAR (reutilizar identidad).
          -- CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 §5: el nombre de la
          -- fila local es el CANÓNICO del maestro (v_master_name) — NUNCA el
          -- nombre del payload/Excel. La auditoría conserva
          -- 'local_name_requested' para trazabilidad.
          INSERT INTO public.products (
              store_id, tenant_id, master_product_id, sku, name, cost_price, price,
              unit_of_measure, is_active, is_complete, stock_current
            ) VALUES (
              p_store_id, v_new_tenant_id, v_master_id, v_new_sku, v_master_name,
              COALESCE((v_new_product->>'cost_price')::NUMERIC, 0),
              COALESCE((v_new_product->>'price')::NUMERIC, 0),
              COALESCE(NULLIF(btrim(COALESCE(v_new_product->>'unit_of_measure', '')), ''), 'unidad'),
              TRUE,
              COALESCE((v_new_product->>'is_complete')::BOOLEAN, TRUE),
              0
            ) RETURNING id INTO v_product_id;
          v_master_linked_count := v_master_linked_count + 1;

          INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
          VALUES ('RECEPTION_PRODUCT_LINKED_MASTER', 'master_products', v_master_id, p_store_id, v_caller_uid,
            jsonb_build_object(
              'sku', v_new_sku,
              'master_product_id', v_master_id,
              'master_name', v_master_name,
              'local_name_requested', btrim(v_new_product->>'name'),
              'name_source', 'master_canonical',
              'receipt_id', v_receipt_id,
              'product_id', v_product_id,
              'at', now()));
        ELSE
          IF v_master_id IS NULL THEN
            -- CASO A5 · alta de identidad compartida (SOLO identidad compartida).
            -- La creación de identidad maestra exige autorización (paridad
            -- create_master_product): admin global o rol admin/manager/encargado.
            IF NOT public.is_admin_check(v_caller_uid)
               AND NOT public.has_store_role_as(v_caller_uid, p_store_id, ARRAY['admin','manager','encargado']::text[]) THEN
              RAISE EXCEPTION 'ERR_UNAUTHORIZED_MASTER_CREATE: crear el producto "%" en el Catálogo Maestro requiere rol admin/manager/encargado en la tienda (o administración global). Usa el asistente de importación de recepciones para clasificar y crear con autorización.', v_new_sku;
            END IF;
            BEGIN
              INSERT INTO public.master_products
                (tenant_id, sku, name, image_path, barcode, unit_of_measure, is_service, status, created_by)
              VALUES
                (v_new_tenant_id, v_new_sku, btrim(v_new_product->>'name'), NULL, NULL,
                 COALESCE(NULLIF(btrim(COALESCE(v_new_product->>'unit_of_measure', '')), ''), 'unidad'),
                 FALSE, 'active', v_user_id)
              RETURNING id INTO v_master_id;

              v_master_created_count := v_master_created_count + 1;
              v_master_status := 'active';
              v_master_name := btrim(v_new_product->>'name');

              INSERT INTO public.master_change_log
                (master_product_id, tenant_id, field, old_value, new_value, actor_id, origin_store_id)
              VALUES
                (v_master_id, v_new_tenant_id, 'sku', NULL, v_new_sku, v_user_id, p_store_id),
                (v_master_id, v_new_tenant_id, 'name', NULL, v_master_name, v_user_id, p_store_id);
            EXCEPTION WHEN unique_violation THEN
              -- Carrera: otra tienda creó el mismo SKU en paralelo. Se reutiliza
              -- el maestro ganador (un solo maestro por organización) y su
              -- NOMBRE canónico — el payload de ESTA llamada no renombra (§9).
              v_master_status := NULL;
              v_master_name := NULL;
              SELECT id, status, name INTO v_master_id, v_master_status, v_master_name
                FROM public.master_products
               WHERE tenant_id = v_new_tenant_id AND sku = v_new_sku
               FOR UPDATE;
            END;
          END IF;

          IF v_master_id IS NOT NULL AND v_master_status = 'active' THEN
            -- CP-LOG-RECEPTION-MASTER-NAME-AUTHORITY-001 §5: nombre local =
            -- v_master_name (canónico; el del GANADOR en la carrera §9).
            INSERT INTO public.products (
              store_id, tenant_id, master_product_id, sku, name, cost_price, price,
              unit_of_measure, is_active, is_complete, stock_current
            ) VALUES (
              p_store_id, v_new_tenant_id, v_master_id, v_new_sku, v_master_name,
              COALESCE((v_new_product->>'cost_price')::NUMERIC, 0),
              COALESCE((v_new_product->>'price')::NUMERIC, 0),
              COALESCE(NULLIF(btrim(COALESCE(v_new_product->>'unit_of_measure', '')), ''), 'unidad'),
              TRUE,
              COALESCE((v_new_product->>'is_complete')::BOOLEAN, TRUE),
              0
            ) RETURNING id INTO v_product_id;
            v_master_linked_count := v_master_linked_count + 1;

            INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
            VALUES ('RECEPTION_PRODUCT_LINKED_MASTER', 'master_products', v_master_id, p_store_id, v_caller_uid,
              jsonb_build_object(
                'sku', v_new_sku,
                'master_product_id', v_master_id,
                'master_name', v_master_name,
                'local_name_requested', btrim(v_new_product->>'name'),
                'name_source', 'master_canonical',
                'receipt_id', v_receipt_id,
                'product_id', v_product_id,
                'at', now()));
          ELSE
            -- CASO A6 · maestro archivado: se RECHAZA (error accionable) —
            -- la reactivación global es decisión de gobernanza explícita.
            RAISE EXCEPTION 'ERR_MASTER_ARCHIVED: el producto maestro del SKU "%" está archivado en el Catálogo Maestro. Requiere reactivación global por un gobernador del catálogo (confirmación explícita desde el asistente de importación) antes de poder recibirlo; no se crea un producto independiente.', v_new_sku;
          END IF;
        END IF;
      ELSE
        -- CASO B · tienda NO conectada: alta local pura, sin maestro ni
        -- relaciones (funcionamiento de la tienda sin cambios).
        INSERT INTO public.products (
            store_id, tenant_id, sku, name, cost_price, price,
            unit_of_measure, is_active, is_complete, stock_current
          ) VALUES (
            p_store_id, v_new_tenant_id, v_new_sku, btrim(v_new_product->>'name'),
            COALESCE((v_new_product->>'cost_price')::NUMERIC, 0),
            COALESCE((v_new_product->>'price')::NUMERIC, 0),
            COALESCE(NULLIF(btrim(COALESCE(v_new_product->>'unit_of_measure', '')), ''), 'unidad'),
            TRUE,
            COALESCE((v_new_product->>'is_complete')::BOOLEAN, TRUE),
            0
          ) RETURNING id INTO v_product_id;
      END IF;

      v_created_skus := array_append(v_created_skus, v_new_sku);
      v_new_products_count := v_new_products_count + 1;
    END IF;

    v_moneda := COALESCE(v_item->>'moneda_recepcion', 'CUP');
    v_tasa := COALESCE((v_item->>'tasa_cambio_recepcion')::NUMERIC, 1.0);

    IF v_tasa < 0.01 OR v_tasa > 10000 THEN
      RAISE EXCEPTION 'ERR_INVALID_EXCHANGE_RATE: tasa_cambio_recepcion % is out of range [0.01, 10000]', v_tasa;
    END IF;

    v_variant_id := NULLIF(v_item->>'variant_id', '')::uuid;
    v_conversion_factor := 1.0;
    IF v_variant_id IS NOT NULL THEN
      SELECT conversion_factor INTO v_conversion_factor FROM public.product_variants WHERE id = v_variant_id;
      v_conversion_factor := COALESCE(v_conversion_factor, 1.0);
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.product_lots
      WHERE product_id = v_product_id AND store_id = p_store_id
        AND expiration_date IS NOT NULL
        AND expiration_date < v_effective_date
        AND quantity_remaining > 0
    ) THEN
      RAISE WARNING 'C2: Product % has expired lots in store %', v_product_id, p_store_id;
    END IF;

    v_units_to_add := v_quantity * v_conversion_factor;
    v_unit_cost_cup := v_unit_cost * v_tasa;

    IF NOT EXISTS (
      SELECT 1 FROM public.products
      WHERE id = v_product_id AND store_id = p_store_id
    ) THEN
      RAISE EXCEPTION 'ERR_PRODUCT_NOT_IN_STORE: product % does not exist in store %', v_product_id, p_store_id;
    END IF;

    INSERT INTO public.receipt_items (
      receipt_id, product_id, variant_id, quantity, unit_cost,
      moneda_recepcion, tasa_cambio_recepcion,
      created_at, updated_at
    ) VALUES (
      v_receipt_id, v_product_id, v_variant_id, v_quantity, v_unit_cost,
      v_moneda, v_tasa,
      v_effective_date, v_effective_date
    );

    -- WAC primero → movimiento después (orden doctrina W62-01 §6).
    v_uc_base := CASE WHEN COALESCE(v_conversion_factor, 1.0) > 0
                      THEN v_unit_cost_cup / COALESCE(v_conversion_factor, 1.0)
                      ELSE v_unit_cost_cup END;
    PERFORM public.fn_recalc_wac(
      p_store_id   := p_store_id,
      p_product_id := v_product_id,
      p_event      := 'reception_in',
      p_qty_in     := v_units_to_add,
      p_uc_in      := v_uc_base,
      p_source_ref := jsonb_build_object('rpc','register_reception','receipt_id',v_receipt_id)
    );

    PERFORM public.register_stock_movement(
      p_product_id := v_product_id,
      p_store_id := p_store_id,
      p_quantity := v_units_to_add,
      p_movement_type := 'purchase',
      p_reason := 'Recepción de mercancía',
      p_user_id := v_caller_uid,
      p_variant_id := NULL,
      p_sale_id := NULL,
      p_unit_cost := v_unit_cost_cup,
      p_notes := v_receipt_id::text,
      p_operation_date := v_effective_date,
      p_skip_access_check := TRUE
    );

    -- PILOT-010 (FIX-04): actualización del precio de venta confirmada por
    -- el usuario para ESTE item, dentro de la MISMA transacción de la
    -- recepción. Espejo EXACTO del write histórico del navegador
    -- (useReceptionState: items con update_price && product_id &&
    -- sale_price > 0 → products.price), más el guard de tienda que el
    -- navegador no tenía (WHERE store_id) y auditoría por producto que
    -- PILOT-008 documentó como pendiente. Si algo posterior falla, TODO se
    -- revierte (recepción + precios: sin estados parciales).
    IF COALESCE((v_item->>'update_price')::boolean, false) = TRUE
       AND v_product_id IS NOT NULL THEN
      v_fix04_new_price := NULLIF(v_item->>'sale_price', '')::numeric;
      IF v_fix04_new_price IS NOT NULL AND v_fix04_new_price > 0 THEN
        SELECT p.price, p.sku INTO v_fix04_old_price, v_fix04_sku
          FROM public.products p
         WHERE p.id = v_product_id AND p.store_id = p_store_id;
        IF v_fix04_old_price IS NOT NULL THEN
          UPDATE public.products
             SET price = v_fix04_new_price, updated_at = now()
           WHERE id = v_product_id AND store_id = p_store_id;
          v_fix04_updated := array_append(v_fix04_updated, v_fix04_sku);
          v_fix04_updates := v_fix04_updates || jsonb_build_object(
            'sku', v_fix04_sku,
            'product_id', v_product_id,
            'old_price', v_fix04_old_price,
            'new_price', v_fix04_new_price);
          INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
          VALUES ('RECEPTION_FIX04_PRICE_UPDATED', 'products', v_product_id, p_store_id, v_caller_uid,
            jsonb_build_object(
              'receipt_id', v_receipt_id,
              'sku', v_fix04_sku,
              'old_price', v_fix04_old_price,
              'new_price', v_fix04_new_price,
              'origin', 'pilot010_fix04_transactional',
              'at', now()));
        END IF;
      END IF;
    END IF;

    v_total_cost := v_total_cost + (v_unit_cost_cup * v_quantity);
  END LOOP;

  UPDATE public.receipts SET total_cost = v_total_cost WHERE id = v_receipt_id;

  INSERT INTO public.audit_logs (action, table_name, record_id, store_id, user_id, metadata)
  VALUES ('REGISTER_RECEPTION', 'receipts', v_receipt_id, p_store_id, v_caller_uid,
    jsonb_build_object(
      'authorization_source', CASE WHEN public.is_superadmin_uid(v_caller_uid) THEN 'platform_superadmin' ELSE 'encargado_membership' END,
      'superadmin_global', public.is_superadmin_uid(v_caller_uid),
      'supplier', p_supplier,
      'total_cost', v_total_cost,
      'items_count', jsonb_array_length(p_items),
      'po_id', p_po_id,
      'new_products_created', v_new_products_count,
      'new_products_master_created', v_master_created_count,
      'new_products_master_linked', v_master_linked_count,
      'new_products_sku_autoassigned', v_new_skus_autoassigned,
      -- PILOT-010 (FIX-04): metadatos de precios actualizados en la misma
      -- transacción (recupera 'price_updated_products' del evento histórico
      -- de navegador reception_created que PILOT-008 retiró).
      'price_updated_products', to_jsonb(v_fix04_updated),
      'price_updates', v_fix04_updates
    ));

  RETURN v_receipt_id;
END
$function$;



-- ─── ACL espejo (idempotente, patrón 20261116140000) ───
-- CREATE OR REPLACE preserva la ACL; se re-espeja por gobernanza explícita.
REVOKE EXECUTE ON FUNCTION public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text) IS
  'ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001: identidad de factura = tienda + proveedor + número normalizado (decisión del propietario 2026-12-13). Precheck ERR_INVOICE_DUPLICATE ahora compara proveedor y factura NORMALIZADOS (normalize_supplier_key / normalize_invoice_key); índice único idx_receipts_store_supplier_invoice_normalized en la capa de datos. Firma, autorización (CP-BRA-R06), FIX-04 transaccional y gates de 20261128120000/20261209000000 intactos.';

-- ── 5) Verificación interna fail-closed (aborta si el estado no es el esperado) ──
DO $verify$
DECLARE
  v_b1        int;
  v_r07       int;
  v_final     int;
  v_imm_inv   int;
  v_imm_sup   int;
  v_precheck  int;
  v_acl_auth  boolean;
  v_acl_anon  boolean;
BEGIN
  SELECT count(*) INTO v_b1
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'receipts'
    AND indexname = 'idx_receipts_store_reference_doc';
  SELECT count(*) INTO v_r07
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'receipts'
    AND indexname = 'idx_receipts_store_invoice_normalized';
  SELECT count(*) INTO v_final
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'receipts'
    AND indexname = 'idx_receipts_store_supplier_invoice_normalized';
  SELECT count(*) INTO v_imm_inv
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'normalize_invoice_key'
    AND p.provolatile = 'i';
  SELECT count(*) INTO v_imm_sup
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'normalize_supplier_key'
    AND p.provolatile = 'i';
  SELECT count(*) INTO v_precheck
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'register_reception'
    AND pg_get_functiondef(p.oid) LIKE '%normalize_supplier_key(p_supplier)%'
    AND pg_get_functiondef(p.oid) LIKE '%normalize_invoice_key(p_invoice_number)%';
  SELECT has_function_privilege('authenticated', 'public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)', 'EXECUTE')
    INTO v_acl_auth;
  SELECT has_function_privilege('anon', 'public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)', 'EXECUTE')
    INTO v_acl_anon;

  IF v_b1 <> 0 OR v_r07 <> 0 OR v_final <> 1 OR v_imm_inv <> 1 OR v_imm_sup <> 1
     OR v_precheck <> 1 OR NOT v_acl_auth OR v_acl_anon THEN
    RAISE EXCEPTION
      'ERR_SUPPLIER_INVOICE_IDENTITY_VERIFY: estado inesperado — b1_retirado=% (esperado 0), r07_retirado=% (0), idx_final=% (1), normalize_invoice_key_immutable=% (1), normalize_supplier_key_immutable=% (1), precheck_proveedor=% (1), acl_authenticated=% (t), acl_anon=% (f)',
      v_b1, v_r07, v_final, v_imm_inv, v_imm_sup, v_precheck, v_acl_auth, v_acl_anon;
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
