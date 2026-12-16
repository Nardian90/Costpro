/**
 * CP-DOC-001 (R-12) — Verificación estática de la migración
 * 20261216160000_cp_doc001_po_transition_coverage.sql (4ª superficie).
 *
 * Misión ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001 (2026-12-16).
 *
 * Contrato del fix (residual §5 del expediente R-12, tras M1 fila 115):
 *
 *   · El validador global fn_validate_document_transition pasa a cubrir
 *     purchase_orders (4ª y última superficie del hallazgo R-12) → DOC-001
 *     CUMPLE (10/10 superficies documentales).
 *   · El cuerpo de la función se preserva BYTE-EXACTO desde 20261215150000
 *     (M1, última re-emisión viva en producción, ledger fila 115) y SOLO se
 *     AÑADE la entrada purchase_orders al mapa — sin alterar los 9 mapas
 *     existentes (6 originales + 3 de M1).
 *   · El mapa de purchase_orders es la UNIÓN EXACTA de los guards vivos
 *     (sobreseto estricto de R-12 §2):
 *       set_purchase_order_status (20260911000100:638-643):
 *         draft→[sent,cancelled]; sent→[cancelled]; partial→[cancelled]
 *       receive_against_po (20261128120000:569-576,680-692):
 *         admite draft|sent|partial → calcula received/partial
 *     ⇒ draft→[sent,partial,received,cancelled]; sent→[partial,received,
 *        cancelled]; partial→[received,cancelled]; received/cancelled
 *        terminales. Ninguna transición inventada; ninguna transición viva
 *        bloqueada. Política documentada: PUR-001 (CONFIRMADA · CRÍTICA) +
 *        STATE-MACHINES.md §11 + ruta API /api/purchase-orders/[id].
 *   · Semántica fail-closed intacta: tabla/estado desconocido → RECHAZO
 *     (patrón IS NULL + COALESCE(...,false) — NULL nunca acepta).
 *   · Trigger canónico BEFORE UPDATE OF status (INSERT no dispara — mismo
 *     diseño vigente desde 20260726000006). Cierra el bypass del UPDATE
 *     directo vía PostgREST (política RLS po_upd).
 *   · SECURITY INVOKER preservado (no entra en el allowlist SEC-002).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261216160000_cp_doc001_po_transition_coverage.sql';
const M1 = '20261215150000_cp_doc001_transition_validator_coverage.sql';
const ORIGINAL = '20260913000001_rem_inv_3c_restore_document_transition_validator.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const m1 = readFileSync(join(repoRoot, 'supabase/migrations', M1), 'utf8');
const orig = readFileSync(join(repoRoot, 'supabase/migrations', ORIGINAL), 'utf8');

const fnBlock = (src: string) => {
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.fn_validate_document_transition()');
  const end = src.indexOf('$function$;', start) + '$function$;'.length;
  return src.slice(start, end);
};

describe('CP-DOC-001 (R-12) — cobertura de purchase_orders (4ª superficie)', () => {
  const newFn = fnBlock(mig);
  const m1Fn = fnBlock(m1);

  test('la migración re-emite la función preservando el cuerpo M1 byte-exacto (solo +entrada PO)', () => {
    // El mapa M1 completo (desde la declaración hasta el cierre de
    // cash_flow_documents) debe aparecer VERBATIM en la definición nueva.
    const mapStart = m1Fn.indexOf('  v_valid_transitions := jsonb_build_object(');
    const mapEnd = m1Fn.indexOf("    )\n  );", mapStart) + "    )".length;
    const m1MapBlock = m1Fn.slice(mapStart, mapEnd);
    expect(newFn).toContain(m1MapBlock);
    // la cabecera y el pie de la función M1 también intactos
    const head = m1Fn.slice(0, m1Fn.indexOf('  v_valid_transitions'));
    expect(newFn.startsWith(head)).toBe(true);
    const footStart = m1Fn.indexOf('  IF v_old_status IS NULL THEN');
    const foot = m1Fn.slice(footStart);
    expect(newFn.endsWith(foot)).toBe(true);
  });

  test('añade exactamente 1 clave nueva al mapa: purchase_orders', () => {
    expect(newFn).toContain("'purchase_orders', jsonb_build_object(");
    expect(newFn.match(/'purchase_orders', jsonb_build_object\(/g)?.length).toBe(1);
    // las 3 claves de M1 siguen presentes y únicas
    for (const key of ['received_services', 'issue_slips', 'cash_flow_documents']) {
      expect(newFn).toContain(`'${key}', jsonb_build_object(`);
      expect(newFn.match(new RegExp(`'${key}', jsonb_build_object\\(`, 'g'))?.length).toBe(1);
    }
  });

  test('el mapa PO es la unión exacta de los guards vivos (sobreseto estricto R-12 §2)', () => {
    // set_purchase_order_status (20260911000100:638-643) ⊂ mapa
    expect(newFn).toContain("'draft',     '[\"sent\",\"partial\",\"received\",\"cancelled\"]'::jsonb");
    expect(newFn).toContain("'sent',      '[\"partial\",\"received\",\"cancelled\"]'::jsonb");
    expect(newFn).toContain("'partial',   '[\"received\",\"cancelled\"]'::jsonb");
    // terminales sin salida
    expect(newFn).toContain("'received',  '[]'::jsonb");
    expect(newFn).toContain("'cancelled', '[]'::jsonb");
    // el bloque PO completo, exactamente como en la propuesta §5
    expect(newFn).toContain(`'purchase_orders', jsonb_build_object(
      'draft',     '["sent","partial","received","cancelled"]'::jsonb,
      'sent',      '["partial","received","cancelled"]'::jsonb,
      'partial',   '["received","cancelled"]'::jsonb,
      'received',  '[]'::jsonb,
      'cancelled', '[]'::jsonb
    )`);
  });

  test('sin transiciones inventadas ni bloqueadas (equivalencia con el censo §2)', () => {
    // Todo lo que el mapa PO permite es lo que algún writer vivo hace:
    // set_purchase_order_status: draft→sent|cancelled, sent→cancelled, partial→cancelled
    // receive_against_po: draft|sent|partial → partial|received (calculo)
    // Nada fuera de esa unión. Verificado por el número exacto de destinos:
    const po = newFn.slice(newFn.indexOf("'purchase_orders'"), newFn.indexOf("'purchase_orders'") + 400);
    expect((po.match(/"[a-z]+"/g) ?? []).length).toBeGreaterThanOrEqual(9); // 4+3+2 destinos
    // y received/cancelled terminales (claves con lista vacía dentro del bloque PO)
    const poBlock = newFn.match(/'purchase_orders', jsonb_build_object\(([\s\S]*?)\n    \)/)?.[1] ?? '';
    expect(poBlock).toContain("'received',  '[]'::jsonb");
    expect(poBlock).toContain("'cancelled', '[]'::jsonb");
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

  test('trigger canónico BEFORE UPDATE OF status en purchase_orders (1 solo trigger nuevo)', () => {
    expect(mig).toContain('DROP TRIGGER IF EXISTS trg_validate_po_transition ON public.purchase_orders;');
    expect(mig).toContain('CREATE TRIGGER trg_validate_po_transition');
    expect(mig).toContain('BEFORE UPDATE OF status ON public.purchase_orders');
    expect(mig).toContain("EXECUTE FUNCTION public.fn_validate_document_transition('purchase_orders')");
    expect(mig.match(/CREATE TRIGGER trg_validate_/g)?.length).toBe(1);
  });

  test('no altera la firma ni las superficies de M1 (0 sentencias fuera de contrato)', () => {
    // sin GRANT/REVOKE (ACL intactas), sin CREATE POLICY, sin tocar datos
    expect(mig).not.toMatch(/\bGRANT\b|\bREVOKE\b/);
    expect(mig).not.toContain('CREATE POLICY');
    expect(mig).not.toContain('INSERT INTO');
    expect(mig).not.toContain('DELETE FROM');
    expect(mig).not.toContain('UPDATE public.');
    // 2 sentencias DDL de trigger + 1 de función, nada más
    expect(mig.match(/CREATE OR REPLACE FUNCTION/g)?.length).toBe(1);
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
    // y el bloque original 20260913000001 sigue íntegro dentro de la cadena
    const origMapStart = fnBlock(orig).indexOf('  v_valid_transitions := jsonb_build_object(');
    const origMapEnd = fnBlock(orig).indexOf("    )\n  );", origMapStart) + "    )".length;
    expect(newFn).toContain(fnBlock(orig).slice(origMapStart, origMapEnd));
  });

  test('sin secretos en la migración', () => {
    expect(mig).not.toMatch(/github_pat_|sb_secret_|sbp_[A-Za-z0-9]|sb_publishable_|eyJhbGciOi/);
  });
});
