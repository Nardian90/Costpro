/**
 * CP-DOC-001 (R-12) — Verificación estática de la migración
 * 20261215150000_cp_doc001_transition_validator_coverage.sql.
 *
 * Contrato del fix (hallazgo R-12 del registro, regla DOC-001):
 *
 *   · El validador global fn_validate_document_transition pasa a cubrir
 *     received_services, issue_slips y cash_flow_documents (3 de las 4
 *     superficies del hallazgo).
 *   · El cuerpo de la función se preserva BYTE-EXACTO desde
 *     20260913000001 (última re-emisión viva) y solo se AÑADEN las 3
 *     entradas nuevas al mapa — sin alterar los 6 mapas originales.
 *   · Semántica fail-closed intacta: tabla/estado desconocido → RECHAZO
 *     (patrón IS NULL + COALESCE(...,false) — NULL nunca acepta).
 *   · Triggers canónicos BEFORE UPDATE OF status (INSERT no dispara —
 *     mismo diseño vigente desde 20260726000006).
 *   · purchase_orders NO se toca: superficie PUR-001 certificada (§6 fila 3).
 *   · SECURITY INVOKER preservado (no entra en el allowlist SEC-002).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261215150000_cp_doc001_transition_validator_coverage.sql';
const ORIGINAL = '20260913000001_rem_inv_3c_restore_document_transition_validator.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const orig = readFileSync(join(repoRoot, 'supabase/migrations', ORIGINAL), 'utf8');

const fnBlock = (src: string) => {
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.fn_validate_document_transition()');
  const end = src.indexOf('$function$;', start) + '$function$;'.length;
  return src.slice(start, end);
};

describe('CP-DOC-001 (R-12) — cobertura del validador global de transiciones', () => {
  const newFn = fnBlock(mig);
  const origFn = fnBlock(orig);

  test('la migración re-emite la función con el bloque original preservado byte-exacto', () => {
    // El bloque original del mapa (de la declaración hasta el cierre del
    // último mapa original) debe aparecer VERBATIM en la definición nueva.
    const mapStart = origFn.indexOf('  v_valid_transitions := jsonb_build_object(');
    const mapEnd = origFn.indexOf("    )\n  );", mapStart) + "    )".length;
    const origMapBlock = origFn.slice(mapStart, mapEnd);
    expect(newFn).toContain(origMapBlock);
  });

  test('añade exactamente las 3 claves nuevas al mapa', () => {
    expect(newFn).toContain("'received_services', jsonb_build_object(");
    expect(newFn).toContain("'issue_slips', jsonb_build_object(");
    expect(newFn).toContain("'cash_flow_documents', jsonb_build_object(");
    // una sola entrada por clave (sin duplicados)
    for (const key of ['received_services', 'issue_slips', 'cash_flow_documents']) {
      expect(newFn.match(new RegExp(`'${key}', jsonb_build_object\\(`, 'g'))?.length).toBe(1);
    }
  });

  test('mapas nuevos reflejan la semántica de los guards vivos', () => {
    // received_services — guard set_received_service_status (20261126120000:492-497)
    expect(newFn).toContain("'draft',      '[\"active\",\"cancelled\"]'::jsonb");
    expect(newFn).toContain("'active',     '[\"voided\"]'::jsonb");
    // issue_slips — etapa revisión 20261031120100 + reversión 20260817000001
    expect(newFn).toContain("'pending',    '[\"completed\",\"voided\"]'::jsonb");
    expect(newFn).toContain("'completed',  '[\"reversed\"]'::jsonb");
    // cash_flow_documents — anulación 20261021000001:765-766
    expect(newFn).toContain("'confirmado', '[\"anulado\"]'::jsonb");
    // terminales sin salida (los 5 estados terminales nuevos)
    expect(newFn).toContain("'cancelled',  '[]'::jsonb");
    expect(newFn).toContain("'reversed',   '[]'::jsonb");
    expect(newFn).toContain("'anulado',    '[]'::jsonb");
  });

  test('semántica fail-closed intacta (IS NULL + COALESCE ×2 + RAISE)', () => {
    expect(newFn).toContain('IF (v_valid_transitions->v_table_name) IS NULL');
    expect(newFn.match(/NOT COALESCE\(/g)?.length).toBe(2);
    expect(newFn).toContain("RAISE EXCEPTION 'ERR_INVALID_TRANSITION");
  });

  test('SECURITY INVOKER preservado (sin SECURITY DEFINER)', () => {
    expect(newFn).toContain('RETURNS trigger');
    expect(newFn).not.toContain('SECURITY DEFINER');
  });

  test('triggers canónicos BEFORE UPDATE OF status en las 3 tablas nuevas', () => {
    for (const tbl of ['received_services', 'issue_slips', 'cash_flow_documents']) {
      expect(mig).toContain(`DROP TRIGGER IF EXISTS trg_validate_`);
      expect(mig).toContain(`BEFORE UPDATE OF status ON public.${tbl}`);
      expect(mig).toContain(`EXECUTE FUNCTION public.fn_validate_document_transition('${tbl}')`);
    }
    // exactamente 3 triggers nuevos en la migración
    expect(mig.match(/CREATE TRIGGER trg_validate_/g)?.length).toBe(3);
  });

  test('purchase_orders NO se toca (superficie PUR-001 certificada, §6 fila 3)', () => {
    expect(mig).not.toContain('ON public.purchase_orders');
    expect(mig).not.toContain("'purchase_orders'");
  });

  test('los 6 mapas originales siguen presentes con sus transiciones clave', () => {
    for (const line of [
      `'draft',       '["approved","in_progress","voided"]'::jsonb`,   // production_orders
      `'pending',     '["completed","voided"]'::jsonb`,                // transactions
      `'pending',   '["confirmed","active","voided"]'::jsonb`,         // receipts
      `'PENDIENTE',  '["CONFIRMADA","CANCELADA"]'::jsonb`,             // transfers
      `'pending',   '["confirmed","reversed","voided"]'::jsonb`,       // inventory_adjustments
    ]) {
      expect(newFn).toContain(line);
    }
  });

  test('sin secretos en la migración', () => {
    expect(mig).not.toMatch(/github_pat_|sb_secret_|sbp_[A-Za-z0-9]|sb_publishable_|eyJhbGciOi/);
  });
});
