/**
 * ADNEGOCIO-R07-SUPPLIER-INVOICE-IDENTITY-CORRECTION-001 — contrato de la
 * migración 20261213120000_receipts_supplier_invoice_identity_correction.sql
 * (estático, sin BD).
 *
 * Regla aprobada por el propietario (2026-12-13): la identidad única de una
 * factura es TIENDA + PROVEEDOR + NÚMERO NORMALIZADO. La migración correctiva
 * sustituye las unicidades que ignoraban al proveedor (B1 exacta y R-07
 * normalizada) por una sola identidad consciente del proveedor, y actualiza
 * el precheck amigable ERR_INVOICE_DUPLICATE de register_reception.
 *
 * Este test verifica la estructura estática del SQL:
 *   1. La re-emisión de register_reception conserva la MISMA firma /11 y
 *      TODOS los gates/fases del cuerpo vigente 20261209000000 (PILOT-010):
 *      el diff es EXCLUSIVAMENTE el bloque del precheck de factura.
 *   2. El precheck nuevo compara proveedor y factura con claves
 *      normalizadas y conserva ERR_INVOICE_DUPLICATE con mensaje accionable.
 *   3. Funciones de clave canónicas IMMUTABLE + PARALLEL SAFE (misma
 *      familia conservadora: trim → colapso de espacios → mayúsculas).
 *   4. Guard fail-closed por conflicto bajo la clave FINAL (con proveedor).
 *   5. Retirada de los dos índices únicos viejos + creación del índice
 *      único nuevo por (tienda, proveedor, factura normalizados) con
 *      predicado parcial de identidad determinable.
 *   6. ACL espejo idempotente + cero DML de datos fuera del cuerpo RPC.
 *
 * La DEMOSTRACIÓN conductual (matriz de aceptación del encargo, par
 * histórico FAC-0009, concurrencia, net-zero) vive en la batería E2E
 * aislada scripts/e2e/r07-supplier-invoice-battery-e2e.mjs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'supabase', 'migrations');
const SQL = readFileSync(
  join(DIR, '20261213120000_receipts_supplier_invoice_identity_correction.sql'),
  'utf8',
);
const PREV = readFileSync(
  join(DIR, '20261209000000_pilot010_register_reception_fix04_price.sql'),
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

describe('R-07 correctiva — 20261213120000_receipts_supplier_invoice_identity_correction.sql', () => {
  it('1. register_reception re-emitida con la MISMA firma /11 del cuerpo vigente (sin overloads)', () => {
    expect(NEW_BODY).toContain(
      'CREATE OR REPLACE FUNCTION public.register_reception(p_store_id uuid, p_supplier text, p_reception_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_invoice_number text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_user_id uuid DEFAULT NULL::uuid, p_po_id uuid DEFAULT NULL::uuid, p_supplier_code text DEFAULT NULL::text, p_supplier_address text DEFAULT NULL::text, p_supplier_phone text DEFAULT NULL::text, p_supplier_tax_id text DEFAULT NULL::text)',
    );
    expect(NEW_BODY).toContain(' RETURNS uuid');
    expect(NEW_BODY).toContain('SECURITY DEFINER');
    expect(NEW_BODY).toContain("SET search_path TO 'public'");
  });

  it('2. TODOS los gates y fases del cuerpo vigente 20261209000000 quedan intactos (equivalencia)', () => {
    const code = stripComments(NEW_BODY);
    // Gates de entrada
    expect(code).toContain('PERFORM public.validate_operation_date(p_reception_date, p_store_id);');
    expect(code).toContain('public.can_create_reception(v_caller_uid, p_store_id)');
    expect(code).toContain('ERR_SUPPLIER_REQUIRED');
    expect(code).toContain('ERR_EMPTY_ITEMS');
    expect(code).toContain('ERR_INVOICE_DUPLICATE');
    // Actor de sesión
    expect(code).toContain("WHEN auth.role() = 'service_role' THEN COALESCE(p_user_id, auth.uid())");
    // Alta transaccional + maestro
    expect(code).toContain('ERR_MASTER_LINK_CONFLICT');
    expect(code).toContain('ERR_MASTER_ARCHIVED');
    expect(code).toContain('ERR_SKU_EXISTS');
    // WAC + movimientos + total + FIX-04
    expect(code).toContain('public.fn_recalc_wac(');
    expect(code).toContain('public.register_stock_movement(');
    expect(code).toContain('ERR_INVALID_EXCHANGE_RATE');
    expect(code).toContain('RECEPTION_FIX04_PRICE_UPDATED');
    expect(code).toContain('UPDATE public.receipts SET total_cost = v_total_cost WHERE id = v_receipt_id;');
    // Auditoría
    expect(code).toContain("'REGISTER_RECEPTION', 'receipts'");
    expect(code).toContain('RETURN v_receipt_id');
  });

  it('3. el diff contra 20261209000000 es EXCLUSIVAMENTE el precheck de factura (byte a byte en el resto)', () => {
    const oldPre = OLD_BODY.slice(
      OLD_BODY.indexOf('  IF p_invoice_number IS NOT NULL AND btrim(p_invoice_number)'),
      OLD_BODY.indexOf('  END IF;', OLD_BODY.indexOf('ERR_INVOICE_DUPLICATE')) + '  END IF;'.length,
    );
    const newPre = NEW_BODY.slice(
      NEW_BODY.indexOf('  IF p_invoice_number IS NOT NULL AND btrim(p_invoice_number)'),
      NEW_BODY.indexOf('  END IF;', NEW_BODY.indexOf('ERR_INVOICE_DUPLICATE')) + '  END IF;'.length,
    );
    // El resto del cuerpo (antes y después del bloque) es idéntico byte a byte.
    expect(NEW_BODY.slice(0, NEW_BODY.indexOf(newPre))).toBe(
      OLD_BODY.slice(0, OLD_BODY.indexOf(oldPre)),
    );
    expect(NEW_BODY.slice(NEW_BODY.indexOf(newPre) + newPre.length)).toBe(
      OLD_BODY.slice(OLD_BODY.indexOf(oldPre) + oldPre.length),
    );
    // El precheck nuevo compara proveedor y factura con claves normalizadas.
    expect(newPre).toContain('public.normalize_supplier_key(supplier) = public.normalize_supplier_key(p_supplier)');
    expect(newPre).toContain('public.normalize_invoice_key(reference_doc) = public.normalize_invoice_key(p_invoice_number)');
    expect(newPre).toContain("btrim(COALESCE(supplier, '')) <> ''");
  });

  it('4. precheck ERR_INVOICE_DUPLICATE: código funcional conservado con mensaje consciente del proveedor', () => {
    const code = stripComments(NEW_BODY);
    const idx = code.indexOf('ERR_INVOICE_DUPLICATE');
    expect(idx).toBeGreaterThan(-1);
    const precheckIdx = code.indexOf('  IF p_invoice_number IS NOT NULL AND btrim(p_invoice_number)');
    const insertIdx = code.indexOf('INSERT INTO public.receipts');
    // El chequeo precede al INSERT: la validación falla sin tocar datos.
    expect(precheckIdx).toBeGreaterThan(-1);
    expect(precheckIdx).toBeLessThan(insertIdx);
    // Mensaje accionable que distingue factura duplicada (proveedor) de error técnico.
    expect(code).toMatch(/ya existe para el proveedor/);
    expect(code).toMatch(/btrim\(p_supplier\)/);
  });

  it('5. funciones de clave canónicas: IMMUTABLE + PARALLEL SAFE + familia conservadora', () => {
    const invFn = SQL.match(
      /CREATE OR REPLACE FUNCTION public\.normalize_invoice_key\(txt text\)[\s\S]*?\$func\$;/,
    );
    const supFn = SQL.match(
      /CREATE OR REPLACE FUNCTION public\.normalize_supplier_key\(txt text\)[\s\S]*?\$func\$;/,
    );
    expect(invFn).toBeTruthy();
    expect(supFn).toBeTruthy();
    for (const fn of [invFn![0], supFn![0]]) {
      expect(fn).toContain('LANGUAGE sql');
      expect(fn).toContain('IMMUTABLE');
      expect(fn).toContain('PARALLEL SAFE');
      // trim → colapso de espacios internos → mayúsculas; SIN plegar acentos
      // ni eliminar puntuación (misma política que R-07/R-16).
      expect(fn).toMatch(/upper\(regexp_replace\(btrim\(COALESCE\(txt, ''\)\), '\\s\+', ' ', 'g'\)\)/);
    }
  });

  it('6. guard fail-closed: agrupa por tienda + proveedor normalizado + factura normalizada', () => {
    const guard = SQL.match(/DO \$guard\$[\s\S]*?\$guard\$;/);
    expect(guard).toBeTruthy();
    const g = guard![0];
    expect(g).toContain('ERR_SUPPLIER_INVOICE_NORMALIZED_CONFLICTS');
    expect(g).toMatch(/GROUP BY store_id, public\.normalize_supplier_key\(supplier\), public\.normalize_invoice_key\(reference_doc\)/);
    expect(g).toMatch(/HAVING count\(\*\) > 1/);
    // El guard NO aborta por el par histórico FAC-0009 (proveedores distintos).
    expect(g).toContain('normalize_supplier_key(supplier)');
  });

  it('7. unicidades: retira las DOS restricciones que ignoran al proveedor y crea la identidad FINAL', () => {
    expect(SQL).toContain('DROP INDEX IF EXISTS public.idx_receipts_store_reference_doc;');
    expect(SQL).toContain('DROP INDEX IF EXISTS public.idx_receipts_store_invoice_normalized;');
    // El índice único nuevo: tienda + proveedor normalizado + factura normalizada.
    expect(SQL).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_supplier_invoice_normalized\s*\n\s*ON public\.receipts \(\s*\n\s*store_id,\s*\n\s*public\.normalize_supplier_key\(supplier\),\s*\n\s*public\.normalize_invoice_key\(reference_doc\)\s*\n\s*\)/,
    );
    // Predicado parcial: solo filas con identidad determinable.
    expect(SQL).toMatch(/WHERE reference_doc IS NOT NULL AND reference_doc <> ''\s*\n\s*AND btrim\(COALESCE\(supplier, ''\)\) <> ''/);
    // document_number (consecutivo interno) NO se toca: ninguna sentencia
    // DDL contra receipts_store_document_number_unique (solo mención doc).
    expect(SQL).not.toMatch(/DROP\s+(INDEX|CONSTRAINT)\s+.*receipts_store_document_number_unique/i);
    expect(SQL).not.toMatch(/ALTER\s+(INDEX|TABLE).*receipts_store_document_number_unique/i);
  });

  it('8. idempotente: CREATE OR REPLACE / IF EXISTS / IF NOT EXISTS (re-ejecución segura)', () => {
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.normalize_invoice_key/);
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.normalize_supplier_key/);
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.register_reception/);
    expect(SQL).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_store_supplier_invoice_normalized/);
  });

  it('9. ACL espejo idempotente (REVOKE PUBLIC/anon + GRANT authenticated,service_role)', () => {
    expect(SQL).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.register_reception\(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text\) FROM PUBLIC, anon;/,
    );
    expect(SQL).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.register_reception\(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text\) TO authenticated, service_role;/,
    );
  });

  it('10. cero DML de datos sobre receipts fuera del cuerpo re-emitido de la RPC', () => {
    // El único INSERT/UPDATE/DELETE contra receipts pertenece al cuerpo de
    // register_reception (NEW_BODY); fuera de él, la migración es DDL puro.
    const withoutRpc = SQL.replace(NEW_BODY, '<RPC-BODY>');
    expect(withoutRpc).not.toMatch(/INSERT INTO public\.receipts/);
    expect(withoutRpc).not.toMatch(/UPDATE public\.receipts\s/);
    expect(withoutRpc).not.toMatch(/DELETE FROM public\.receipts/);
    // No borra, fusiona ni anula recepciones históricas (FAC-0009 intactas).
    expect(withoutRpc).not.toMatch(/DROP TABLE|TRUNCATE/);
  });

  it('11. verificación interna fail-closed presente (estado final esperado)', () => {
    const verify = SQL.match(/DO \$verify\$[\s\S]*?\$verify\$;/);
    expect(verify).toBeTruthy();
    const v = verify![0];
    expect(v).toContain('ERR_SUPPLIER_INVOICE_IDENTITY_VERIFY');
    // B1 y R-07 retirados (0), índice final presente (1), precheck consciente.
    expect(v).toContain("indexname = 'idx_receipts_store_reference_doc'");
    expect(v).toContain("indexname = 'idx_receipts_store_invoice_normalized'");
    expect(v).toContain("indexname = 'idx_receipts_store_supplier_invoice_normalized'");
    expect(v).toMatch(/pg_get_functiondef\(p\.oid\) LIKE '%normalize_supplier_key\(p_supplier\)%'/);
  });
});
