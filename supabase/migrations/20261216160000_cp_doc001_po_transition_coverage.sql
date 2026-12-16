-- ════════════════════════════════════════════════════════════════════════
-- CP-DOC-001 (R-12) — COBERTURA del validador: 4ª superficie `purchase_orders`
-- ════════════════════════════════════════════════════════════════════════
-- Misión: ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001 (2026-12-16).
-- Resuelve el residual §5 del expediente R-12 tras M1 aplicada en producción
-- (ledger fila 115, fidelidad FULL 7/7): DOC-001 pasa a CUMPLE (10/10
-- superficies documentales cubiertas por el trigger global).
--
-- Política de negocio (documentada e inequívoca — evidencia citada):
--   · PUR-001 (catálogo, CONFIRMADA · CRÍTICA · CUMPLE): PO con estados
--     draft|sent|partial|received|cancelled; partial/received SOLO vía
--     receive_against_po (que crea receipt vía register_reception y
--     obligación CxP).
--   · STATE-MACHINES.md §11: draft→sent→(partial→received);
--     sent|partial→cancelled; draft→cancelled.
--   · Ruta API /api/purchase-orders/[id] (:90-92): la misma máquina
--     documentada en el contrato del servicio.
--   · R-12 expediente §2 (censo de los 5 writers de status) y §5 (propuesta
--     exacta de este mapa como SOBRESETO ESTRICTO de los guards vivos).
--
-- Mapa derivado de los guards VIVOS (unión exacta — sin inventar transiciones):
--   · set_purchase_order_status (20260911000100:638-643, SECDEF):
--       draft→[sent,cancelled]; sent→[cancelled]; partial→[cancelled];
--       received/cancelled terminales; same-value → no_change.
--   · receive_against_po (20261128120000:569-576,680-692, R-06):
--       admite draft|sent|partial (cancelled→ERR_PO_CANCELLED;
--       received→ERR_PO_NOT_RECEIVABLE); estado calculado received/partial
--       (la rama 'sent' es defensiva: qty>0 obligatorio en todos los items).
--   ⇒ unión: draft→[sent,partial,received,cancelled]; sent→[partial,received,
--     cancelled]; partial→[received,cancelled]; terminales sin salida.
--   Cuerpos supersededos por re-emisión (no vivos): 20260627000002,
--   20260808000003 (g3), 20260808000007 (g7).
--   Escritores TS directos: 0 (todas las escrituras por API→RPC).
--   Bypass cerrado por este trigger: UPDATE directo vía PostgREST permitido
--   hoy por la política RLS po_upd (membresía de tienda) sin máquina de
--   estados — clase R-18/R-19 del catálogo.
--
-- PRESERVACIÓN: cuerpo de la función copiado BYTE-EXACTO de
-- 20261215150000 (M1, última re-emisión viva en producción, ledger fila 115)
-- y SOLO se AÑADE la entrada purchase_orders al mapa. Sin cambios: firma
-- (RETURNS trigger, 0 args), SECURITY INVOKER, los 9 triggers existentes
-- (6 originales + 3 de M1), políticas, RLS, datos.
-- Semántica fail-closed intacta (tabla/estado desconocido → RECHAZO).
-- Idempotente: CREATE OR REPLACE + DROP TRIGGER IF EXISTS ... CREATE TRIGGER.
-- Estado de producción previo: purchase_orders con 0 filas (riesgo de datos
-- existentes: nulo) y 4 triggers ajenos (block_truncate, po_updated,
-- mark_items, updated_at) — ninguno de transición de status.
-- ════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.fn_validate_document_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_table_name TEXT := TG_ARGV[0];
  v_old_status TEXT;
  v_new_status TEXT;
  v_valid_transitions JSONB;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old_status := OLD.status;
    v_new_status := NEW.status;
  ELSIF TG_OP = 'INSERT' THEN
    v_old_status := NULL;
    v_new_status := NEW.status;
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF v_old_status IS NOT NULL AND v_old_status = v_new_status THEN
    RETURN NEW;
  END IF;

  v_valid_transitions := jsonb_build_object(
    'production_orders', jsonb_build_object(
      'draft',       '["approved","in_progress","voided"]'::jsonb,
      'approved',    '["in_progress","voided"]'::jsonb,
      'in_progress', '["paused","completed","voided","reversed"]'::jsonb,
      'paused',      '["in_progress","voided","reversed"]'::jsonb,
      'completed',   '["closed","reversed","voided"]'::jsonb,
      'closed',      '["reversed","voided"]'::jsonb,
      'voided',      '[]'::jsonb,
      'reversed',    '[]'::jsonb
    ),
    'transactions', jsonb_build_object(
      'pending',     '["completed","voided"]'::jsonb,
      'completed',   '["voided","reversed"]'::jsonb,
      'voided',      '[]'::jsonb,
      'reversed',    '[]'::jsonb
    ),
    'devolutions', jsonb_build_object(
      'pending',   '["completed","voided"]'::jsonb,
      'completed', '["reversed","voided"]'::jsonb,
      'voided',    '[]'::jsonb,
      'reversed',  '[]'::jsonb
    ),
    'receipts', jsonb_build_object(
      'pending',   '["confirmed","active","voided"]'::jsonb,
      'confirmed', '["active","reversed","voided"]'::jsonb,
      'active',    '["reversed","voided"]'::jsonb,
      'partial',   '["active","confirmed","reversed","voided"]'::jsonb,
      'reversed',  '[]'::jsonb,
      'voided',    '[]'::jsonb
    ),
    'transfers', jsonb_build_object(
      'PENDIENTE',  '["CONFIRMADA","CANCELADA"]'::jsonb,
      'CONFIRMADA', '["REVERSADA"]'::jsonb,
      'CANCELADA',  '[]'::jsonb,
      'REVERSADA',  '[]'::jsonb
    ),
    'inventory_adjustments', jsonb_build_object(
      'pending',   '["confirmed","reversed","voided"]'::jsonb,
      'confirmed', '["reversed"]'::jsonb,
      'voided',    '[]'::jsonb,
      'reversed',  '[]'::jsonb
    ),
    'received_services', jsonb_build_object(
      'draft',      '["active","cancelled"]'::jsonb,
      'active',     '["voided"]'::jsonb,
      'voided',     '[]'::jsonb,
      'cancelled',  '[]'::jsonb
    ),
    'issue_slips', jsonb_build_object(
      'pending',    '["completed","voided"]'::jsonb,
      'completed',  '["reversed"]'::jsonb,
      'voided',     '[]'::jsonb,
      'reversed',   '[]'::jsonb
    ),
    'cash_flow_documents', jsonb_build_object(
      'confirmado', '["anulado"]'::jsonb,
      'anulado',    '[]'::jsonb
    ),
    'purchase_orders', jsonb_build_object(
      'draft',     '["sent","partial","received","cancelled"]'::jsonb,
      'sent',      '["partial","received","cancelled"]'::jsonb,
      'partial',   '["received","cancelled"]'::jsonb,
      'received',  '[]'::jsonb,
      'cancelled', '[]'::jsonb
    )
  );

  IF v_old_status IS NULL THEN
    RETURN NEW;
  END IF;

  IF (v_valid_transitions->v_table_name) IS NULL
     OR NOT COALESCE((v_valid_transitions->v_table_name) ? v_old_status, false)
     OR NOT COALESCE((v_valid_transitions->v_table_name->v_old_status) ? v_new_status, false) THEN
    RAISE EXCEPTION 'ERR_INVALID_TRANSITION: % no puede pasar de % a %',
      v_table_name, v_old_status, v_new_status;
  END IF;

  RETURN NEW;
END;
$function$;

-- ── Trigger sobre la 4ª superficie (patrón canónico 20260726000006/M1:
--    BEFORE UPDATE OF status; INSERT no dispara, igual que el diseño vigente) ──

DROP TRIGGER IF EXISTS trg_validate_po_transition ON public.purchase_orders;
CREATE TRIGGER trg_validate_po_transition
  BEFORE UPDATE OF status ON public.purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_transition('purchase_orders');
