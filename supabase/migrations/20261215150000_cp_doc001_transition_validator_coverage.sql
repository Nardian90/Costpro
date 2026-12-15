-- ════════════════════════════════════════════════════════════════════════
-- CP-DOC-001 (R-12) — COBERTURA del validador global de transiciones
-- ════════════════════════════════════════════════════════════════════════
-- Hallazgo R-12 (DOC-001): received_services / issue_slips / purchase_orders /
-- cash_flow fuera del trigger global de transiciones (evidencia
-- 20260913000001:68-77; DOC-001 catálogo: «brecha» documentada).
--
-- Alcance de ESTA migración (3 de 4 superficies — la 4ª queda para autorización):
--   · received_services   (CHECK: active|voided|draft|cancelled)
--   · issue_slips         (CHECK: pending|completed|voided|reversed)
--   · cash_flow_documents (CHECK: confirmado|anulado) — tabla real del
--     «cash_flow» del hallazgo (el módulo nació 20261021000001).
--   · purchase_orders NO se toca: es superficie del ciclo compra→recepción de
--     PUR-001 (CRÍTICA CERTIFICADA) — añadir un guard de transición cambia el
--     comportamiento runtime de sus writers certificados. §6 fila 3 exige
--     misión independiente + autorización del propietario; la propuesta exacta
--     (mapa derivado de los 5 writers vivos) queda en el expediente del día:
--     docs/audits/R-12-DOC001-TRANSITION-VALIDATOR-COVERAGE-20261215/
--
-- Mapas derivados de los guards VIVOS (censo de writers por migraciones):
--   received_services — guard vigente set_received_service_status
--     (20261126120000_cp_apai_payment_lifecycle_guards.sql:492-497):
--       draft  → active | cancelled ;  active → voided ;  terminales sin salida
--     void_received_service_with_reversal (20261124120100:41-49):
--       WHERE status='active' → 'voided' (coincide).
--     Los writers de payment_status NO disparan el trigger (UPDATE OF status).
--   issue_slips — etapa revisión (20261031120100): confirm :263 y void :328
--     con guard ERR_NOT_PENDING (solo 'pending'); reversión legada
--     (20260817000001:583) con guard V-03 (solo 'completed' → 'reversed').
--     update_vale_salida_pending (20261201120000:97-101) NO toca status en su
--     UPDATE (el trigger ni siquiera dispara).
--   cash_flow_documents — anulación (20261021000001:765-766):
--       guard ERR_ALREADY_ANNULLED (solo 'confirmado' → 'anulado').
--
-- PRESERVACIÓN: el cuerpo de la función se copia BYTE-EXACTO de
-- 20260913000001 (última re-emisión viva) y solo se AÑADEN las 3 entradas
-- nuevas al mapa; semántica fail-closed intacta (tabla/estado desconocido →
-- RECHAZO, patrón IS NULL + COALESCE(...,false)).
-- Sin cambios: firma (RETURNS trigger, 0 args), SECURITY INVOKER, triggers
-- existentes de las 6 tablas ya cubiertas, políticas, RLS, datos.
-- Idempotente: CREATE OR REPLACE + DROP TRIGGER IF EXISTS ... CREATE TRIGGER.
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

-- ── Triggers sobre las 3 superficies nuevas (patrón canónico 20260726000006:
--    BEFORE UPDATE OF status; INSERT no dispara, igual que el diseño vigente) ──

DROP TRIGGER IF EXISTS trg_validate_rservice_transition ON public.received_services;
CREATE TRIGGER trg_validate_rservice_transition
  BEFORE UPDATE OF status ON public.received_services
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_transition('received_services');

DROP TRIGGER IF EXISTS trg_validate_isslip_transition ON public.issue_slips;
CREATE TRIGGER trg_validate_isslip_transition
  BEFORE UPDATE OF status ON public.issue_slips
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_transition('issue_slips');

DROP TRIGGER IF EXISTS trg_validate_cashflow_transition ON public.cash_flow_documents;
CREATE TRIGGER trg_validate_cashflow_transition
  BEFORE UPDATE OF status ON public.cash_flow_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_transition('cash_flow_documents');
