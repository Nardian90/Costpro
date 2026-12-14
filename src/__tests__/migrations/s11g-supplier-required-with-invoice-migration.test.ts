/**
 * ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001 — contrato de la migración
 * 20261214150000_receipts_supplier_required_with_invoice.sql (estático, sin BD).
 *
 * Protección mínima de capa de datos para la identidad de factura
 * tienda + proveedor + factura (correctiva R-07 20261213120000): una
 * recepción CON número de factura no puede guardarse con proveedor
 * NULL, vacío o compuesto únicamente por espacios.
 *
 * Huecos documentados por la auditoría de escritores (2026-12-14):
 *   · GAP-RPC: register_reception B2 rechaza NULL y '' pero no '   '.
 *   · GAP-INSERT: INSERT directo PostgREST (RLS receipts_insert_rls:
 *     encargado|superadmin) no pasa por B2; supplier nullable sin CHECK.
 *
 * La DEMOSTRACIÓN conductual (matriz pre/post, UPDATE, idempotencia, DOWN,
 * net-zero) vive en la batería E2E aislada
 * scripts/e2e/s11g-supplier-protection-battery-e2e.mjs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'supabase', 'migrations');
const SQL = readFileSync(
  join(DIR, '20261214150000_receipts_supplier_required_with_invoice.sql'),
  'utf8',
);

describe('F5 §11g safety gate — 20261214150000_receipts_supplier_required_with_invoice.sql', () => {
  it('1. constraint CHECK con la semántica exigida: factura con contenido → proveedor no vacío tras trim', () => {
    const add = SQL.match(/ALTER TABLE public\.receipts\s*\n\s*ADD CONSTRAINT receipts_supplier_required_with_invoice\s*\n?\s*CHECK \([\s\S]*?\);/);
    expect(add).toBeTruthy();
    const c = add![0];
    // La factura vacía o NULL NO activa la exigencia (alcance mínimo).
    expect(c).toContain('reference_doc IS NULL');
    expect(c).toContain("btrim(reference_doc) = ''");
    // Con factura: proveedor NULL, vacío o solo espacios → rechazado
    // (btrim(COALESCE(...)) alineado con normalize_supplier_key).
    expect(c).toContain("btrim(COALESCE(supplier, '')) <> ''");
  });

  it('2. fail-closed por construcción: el ADD CONSTRAINT valida filas existentes (sin NOT VALID)', () => {
    // Un ADD CONSTRAINT sin NOT VALID valida TODO el histórico y aborta si
    // alguna fila viola — no silencia datos preexistentes inconsistentes.
    expect(SQL).not.toMatch(/NOT VALID/i);
    expect(SQL).toContain('ADD CONSTRAINT receipts_supplier_required_with_invoice');
  });

  it('3. idempotente: DO + IF NOT EXISTS sobre pg_constraint (re-ejecución segura)', () => {
    const dob = SQL.match(/DO \$add\$[\s\S]*?\$add\$;/);
    expect(dob).toBeTruthy();
    expect(dob![0]).toContain("conname = 'receipts_supplier_required_with_invoice'");
    expect(dob![0]).toMatch(/IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint/);
    // La constraint solo se añade si no existe ya.
    expect(dob![0]).toContain('IF NOT EXISTS');
  });

  it('4. verificación interna fail-closed (constraint presente Y validada)', () => {
    const verify = SQL.match(/DO \$verify\$[\s\S]*?\$verify\$;/);
    expect(verify).toBeTruthy();
    const v = verify![0];
    expect(v).toContain('ERR_SUPPLIER_REQUIRED_WITH_INVOICE_VERIFY');
    expect(v).toContain('v_check <> 1');
    expect(v).toContain('v_valid IS DISTINCT FROM true');
    expect(v).toContain('convalidated');
  });

  it('5. cero DML de datos: la migración no inserta, actualiza ni borra filas', () => {
    expect(SQL).not.toMatch(/INSERT INTO public\.receipts/);
    expect(SQL).not.toMatch(/UPDATE public\.receipts\s/);
    expect(SQL).not.toMatch(/DELETE FROM public\.receipts/);
    expect(SQL).not.toMatch(/TRUNCATE|DROP TABLE/);
    // No toca las recepciones históricas FAC-0009 ni ningún otro dato.
    expect(SQL).not.toContain('FAC-0009;');
  });

  it('6. DOWN documentado (comentado, sin autodestrucción en el apply)', () => {
    expect(SQL).toMatch(/-- DOWN \(comentado/i);
    expect(SQL).toMatch(/ALTER TABLE public\.receipts\s*\n\s*--\s*DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;|--\s*DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;/);
    // El DOWN es reversible sin tocar datos: solo elimina la constraint.
    expect(SQL).not.toMatch(/DROP CONSTRAINT(?! IF EXISTS)/);
  });

  it('7. no modifica retrospectivamente migraciones fusionadas ni objetos ajenos', () => {
    // No re-emite register_reception ni funciones/índices de 20261213120000.
    expect(SQL).not.toMatch(/CREATE OR REPLACE FUNCTION/);
    expect(SQL).not.toMatch(/CREATE (UNIQUE )?INDEX/);
    expect(SQL).not.toMatch(/DROP INDEX/);
    expect(SQL).not.toMatch(/GRANT|REVOKE/);
    // Autónoma respecto de A2: no referencia dependencias de la correctiva.
    expect(SQL).not.toContain('idx_receipts_store_supplier_invoice_normalized ADD');
  });

  it('8. documentación del alcance mínimo: recepciones SIN factura no afectadas', () => {
    expect(SQL).toMatch(/referencia|factura/i);
    expect(SQL).toMatch(/alcance mínimo/i);
    expect(SQL).toMatch(/no quedan afectadas|no quedan afectado/i);
  });
});
