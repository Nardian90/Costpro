-- ════════════════════════════════════════════════════════════════
-- PILOT-010 (ADNEGOCIO-ARCH-INVENTORY-PILOT-010) — FIX-04 TRANSACCIONAL
-- Recepciones: actualización de precio de venta DENTRO de register_reception
-- ════════════════════════════════════════════════════════════════
-- ANTES (definición vigente 20261128120000): register_reception creaba la
-- recepción (cabecera + productos nuevos + líneas + WAC + movimientos +
-- auditoría) SIN tocar products.price de productos existentes. El efecto
-- FIX-04 (precio de venta confirmado por el usuario) lo hacía el NAVEGADOR
-- con un UPDATE directo producto a producto DESPUÉS del registro
-- (useReceptionState.ts): sin atomicidad — un fallo de red a mitad del bucle
-- dejaba la recepción registrada con precios desactualizados (o parcialmente
-- actualizados), y la escritura quedaba fuera de la puerta del dominio.
--
-- ESTA migración: redefine register_reception = definición vigente BYTE A
-- BYTE + el bloque FIX-04 exclusivamente:
--   · Cada item puede llevar update_price (boolean, default false).
--   · Para items con product_id + update_price + sale_price > 0, se aplica
--     UPDATE products SET price (con guard de tienda WHERE store_id que el
--     navegador no tenía), AUDITORÍA por producto (action
--     RECEPTION_FIX04_PRICE_UPDATED con old/new price + receipt_id, actor
--     real de la sesión) y metadata resumida en REGISTER_RECEPTION
--     (price_updated_products = SKUs — misma forma que el evento de
--     navegador reception_created que PILOT-008 retiró).
--   · Todo dentro de la MISMA transacción: o se registra la recepción Y se
--     aplican los precios, o no se registra nada.
--
-- COMPATIBILIDAD ( backward ):
--   · Callers que NO envían update_price (cola offline histórica, OC vía
--     receive_against_po, /api/sync/batch): COALESCE(...,false) → cero
--     efecto — comportamiento idéntico al vigente.
--   · La puerta POST /api/inventory/receptions y /api/sync/batch pasan
--     p_items verbatim; el frontend añade el flag solo cuando el usuario lo
--     confirmó (mismo criterio del bucle retirado del navegador).
--
-- SEGURIDAD: idempotente (CREATE OR REPLACE sobre la MISMA firma /11; la ACL
-- se preserva automáticamente y se re-espeja al final por gobernanza).
-- Sin cambios de política: los gates can_create_reception,
-- validate_operation_date, dedup de factura y alta transaccional de nuevos
-- quedan intactos. Cero DML comercial (solo DDL de función).
-- DOWN (comentado; sin autodestrucción en el apply): restaurar la definición
-- de 20261128120000 (git show 20261128120000:… líneas 144-519).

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
      AND reference_doc = btrim(p_invoice_number)
  ) THEN
    RAISE EXCEPTION 'ERR_INVOICE_DUPLICATE: el número de factura "%" ya existe en esta tienda. Usa un número distinto.', btrim(p_invoice_number);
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
  'PILOT-010: recepción + FIX-04 transaccional — items con update_price actualizan products.price (guard de tienda) con auditoría por producto, todo en la misma transacción. Firma y gates de 20261128120000 intactos.';

NOTIFY pgrst, 'reload schema';
