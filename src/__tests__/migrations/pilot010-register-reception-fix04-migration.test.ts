/**
 * PILOT-010 — contrato de la migración
 * 20261209000000_pilot010_register_reception_fix04_price.sql (estático, sin BD).
 *
 * La migración redefine register_reception = definición vigente
 * (20261128120000) + el bloque FIX-04 transaccional EXCLUSIVAMENTE. Este test
 * verifica la estructura estática del SQL:
 *   1. Equivalencia con la definición vigente (todas las fases/gates
 *      intactos — el diff es SOLO el bloque FIX-04).
 *   2. El bloque FIX-04: flag update_price con COALESCE(false) (backward
 *      compat), guard de tienda en el UPDATE, guard de sale_price > 0,
 *      auditoría por producto y metadata resumida en REGISTER_RECEPTION.
 *   3. ACL espejo idempotente (REVOKE PUBLIC/anon + GRANT
 *      authenticated,service_role — patrón 20261116140000).
 *
 * La DEMOSTRACIÓN conductual (precio aplicado transaccionalmente, rollback
 * total ante fallo, paridad de la cola offline) vive en el E2E aislado.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'supabase', 'migrations');
const SQL = readFileSync(
  join(DIR, '20261209000000_pilot010_register_reception_fix04_price.sql'),
  'utf8',
);
const PREV = readFileSync(
  join(DIR, '20261128120000_cpbra_r06_reception_authorization.sql'),
  'utf8',
);

/** Cuerpo CREATE FUNCTION register_reception (hasta el terminador). */
const bodyOf = (sql: string): string => {
  const m = sql.match(
    /CREATE OR REPLACE FUNCTION public\.register_reception\([\s\S]*?\n\$function\$;/,
  );
  return m ? m[0] : '';
};

const NEW_BODY = bodyOf(SQL);
const OLD_BODY = bodyOf(PREV);
const stripComments = (s: string): string => s.replace(/--[^\n]*/g, '');

describe('PILOT-010 — 20261209000000_pilot010_register_reception_fix04_price.sql', () => {
  it('1. register_reception redefinida con la MISMA firma /11 de la definición vigente', () => {
    expect(NEW_BODY).toContain(
      'CREATE OR REPLACE FUNCTION public.register_reception(p_store_id uuid, p_supplier text, p_reception_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_invoice_number text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_user_id uuid DEFAULT NULL::uuid, p_po_id uuid DEFAULT NULL::uuid, p_supplier_code text DEFAULT NULL::text, p_supplier_address text DEFAULT NULL::text, p_supplier_phone text DEFAULT NULL::text, p_supplier_tax_id text DEFAULT NULL::text)',
    );
    expect(NEW_BODY).toContain(' RETURNS uuid');
    expect(NEW_BODY).toContain('SECURITY DEFINER');
    expect(NEW_BODY).toContain("SET search_path TO 'public'");
  });

  it('2. TODOS los gates y fases de la definición vigente quedan intactos (equivalencia del cuerpo)', () => {
    const code = stripComments(NEW_BODY);
    // Gates de entrada
    expect(code).toContain('PERFORM public.validate_operation_date(p_reception_date, p_store_id);');
    expect(code).toContain('public.can_create_reception(v_caller_uid, p_store_id)');
    expect(code).toContain('ERR_SUPPLIER_REQUIRED');
    expect(code).toContain('ERR_EMPTY_ITEMS');
    expect(code).toContain('ERR_INVOICE_DUPLICATE');
    // Actor de sesión (nunca del payload salvo service_role)
    expect(code).toContain("WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid())");
    // Alta transaccional de nuevos (fases maestro dentro de la propia RPC;
    // la resolución por lotes del importador vive en add_reception_items).
    expect(code).toContain('ERR_MASTER_LINK_CONFLICT');
    expect(code).toContain('ERR_MASTER_ARCHIVED');
    expect(code).toContain('ERR_SKU_EXISTS');
    // WAC + movimientos + total
    expect(code).toContain('public.fn_recalc_wac(');
    expect(code).toContain('public.register_stock_movement(');
    expect(code).toContain('UPDATE public.receipts SET total_cost = v_total_cost WHERE id = v_receipt_id;');
    // Auditoría de registro
    expect(code).toContain("'REGISTER_RECEPTION', 'receipts'");
    expect(code).toContain('RETURN v_receipt_id;');
  });

  it('3. bloque FIX-04: flag opcional (default false), guard de tienda, guard de precio y UPDATE de products.price', () => {
    const code = stripComments(NEW_BODY);
    // Flag backward-compatible: callers sin update_price → false (sin efecto).
    expect(code).toContain("COALESCE((v_item->>'update_price')::boolean, false) = TRUE");
    // Guard de precio (espejo del navegador: sale_price > 0).
    expect(code).toContain("v_fix04_new_price := NULLIF(v_item->>'sale_price', '')::numeric;");
    expect(code).toContain('IF v_fix04_new_price IS NOT NULL AND v_fix04_new_price > 0 THEN');
    // Guard de TIENDA (el navegador no lo tenía — hardening de la puerta).
    expect(code).toContain('WHERE p.id = v_product_id AND p.store_id = p_store_id');
    expect(code).toContain('WHERE id = v_product_id AND store_id = p_store_id');
    // El UPDATE toca EXCLUSIVAMENTE price (espejo exacto del write histórico;
    // price_currency NO se altera).
    const upd = code.match(/UPDATE public\.products\s+SET price = v_fix04_new_price, updated_at = now\(\)\s+WHERE id = v_product_id AND store_id = p_store_id;/);
    expect(upd).not.toBeNull();
    expect(code).not.toContain('SET price = v_fix04_new_price, price_currency');
  });

  it('4. auditoría FIX-04: fila por producto (RECEPTION_FIX04_PRICE_UPDATED) + metadata resumida en REGISTER_RECEPTION', () => {
    const code = stripComments(NEW_BODY);
    // Fila por producto con old/new price, receipt y actor real.
    expect(code).toContain("'RECEPTION_FIX04_PRICE_UPDATED', 'products'");
    expect(code).toContain("'old_price', v_fix04_old_price");
    expect(code).toContain("'new_price', v_fix04_new_price");
    expect(code).toContain("'receipt_id', v_receipt_id");
    expect(code).toContain("'origin', 'pilot010_fix04_transactional'");
    // Metadata resumida (misma forma que el evento histórico reception_created
    // del navegador que PILOT-008 retiró: price_updated_products = SKUs).
    expect(code).toContain("'price_updated_products', to_jsonb(v_fix04_updated)");
    expect(code).toContain("'price_updates', v_fix04_updates");
  });

  it('5. la transaccionalidad es la de la propia RPC: el bloque FIX-04 corre DENTRO del loop de items (misma transacción)', () => {
    const code = stripComments(NEW_BODY);
    const fix04Idx = code.indexOf('COALESCE((v_item->>\'update_price\')::boolean, false) = TRUE');
    const loopEnd = code.indexOf('END LOOP;', fix04Idx);
    const returnIdx = code.indexOf('RETURN v_receipt_id;');
    expect(fix04Idx).toBeGreaterThan(0);
    // Dentro del loop (antes de su END LOOP) y antes del retorno.
    expect(loopEnd).toBeGreaterThan(fix04Idx);
    expect(returnIdx).toBeGreaterThan(loopEnd);
    // Sin COMMIT/ROLLBACK propios: la atomicidad la da la transacción de la
    // llamada RPC (caller) — un fallo posterior revierte TODO.
    expect(code).not.toMatch(/\bCOMMIT\b/);
    expect(code).not.toMatch(/\bROLLBACK\b/);
  });

  it('6. ACL espejo idempotente (patrón 20261116140000) y sin cambios de política', () => {
    expect(SQL).toContain(
      'REVOKE EXECUTE ON FUNCTION public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text) FROM PUBLIC, anon;',
    );
    expect(SQL).toContain(
      'GRANT EXECUTE ON FUNCTION public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text) TO authenticated, service_role;',
    );
    // Sin RLS nueva, sin triggers, sin DML comercial.
    expect(SQL).not.toContain('CREATE POLICY');
    expect(SQL).not.toContain('CREATE TRIGGER');
    expect(SQL).not.toMatch(/INSERT INTO public\.(receipts|receipt_items|products|stock_movements)\s+VALUES/);
  });

  it('7. diff contra la definición vigente: SOLO declaraciones FIX-04 + bloque FIX-04 + metadata ampliada', () => {
    // La definición previa NO contiene nada de FIX-04.
    expect(OLD_BODY).not.toContain('update_price');
    expect(OLD_BODY).not.toContain('RECEPTION_FIX04_PRICE_UPDATED');
    // La nueva conserva línea por línea los segmentos críticos de la vieja
    // (el resto del cuerpo es idéntico — verificado por contención de las
    // fases en el test 2 y por replay E2E contra PostgreSQL real).
    const oldCode = stripComments(OLD_BODY);
    const newCode = stripComments(NEW_BODY);
    // Todas las líneas no vacías de la vieja (salvo las anclas editadas)
    // siguen presentes en la nueva.
    const oldLines = oldCode.split('\n').map(l => l.trim()).filter(Boolean);
    const anchors = new Set([
      'v_master_linked_count INTEGER := 0;',
      'BEGIN',
      'v_total_cost := v_total_cost + (v_unit_cost_cup * v_quantity);',
      'END LOOP;',
      "'new_products_sku_autoassigned', v_new_skus_autoassigned",
      '));',
    ]);
    const missing = oldLines.filter(l => !anchors.has(l) && !newCode.includes(l));
    // Tolerancia cero salvo las líneas-ancla que el bloque FIX-04 desplazó
    // (se re-verifican por contenido en los tests 2-4).
    expect(missing).toEqual([]);
  });
});
