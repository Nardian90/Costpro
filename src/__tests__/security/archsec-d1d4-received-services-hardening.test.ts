/**
 * ADNEGOCIO-ARCH-SEC-D1-D4-001 — Prueba de CONTRATO del endurecimiento D1-D4
 * (dominio Servicios Recibidos: service_reception_links,
 * service_cost_distributions, service_production_order_links y el RPC
 * get_product_cost_analysis). Prueba estática del artefacto (migración +
 * rollback + cableado del writers manifest); la prueba EFECTIVA de roles
 * reales vive en scripts/e2e/archsec-d1d4-battery-e2e.mjs (CostproE2E,
 * evidencia en el expediente). Este archivo garantiza que el contrato del
 * artefacto no se degradó y que la superficie del cambio sigue limitada.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');
const ROLLBACKS_DIR = join(process.cwd(), 'supabase', 'rollbacks');
const MIG = '20261211120000_arch_sec_d1_d4_received_services_hardening.sql';
const RB = '20261211120000_rollback_arch_sec_d1_d4_received_services_hardening.sql';
const WRITERS = join(process.cwd(), 'scripts', 'lib', 'writers.manifest.json');

function readMigration(name: string): string {
  const p = join(MIGRATIONS_DIR, name);
  return existsSync(p) ? readFileSync(p, 'utf-8') : '';
}
function readRollback(name: string): string {
  const p = join(ROLLBACKS_DIR, name);
  return existsSync(p) ? readFileSync(p, 'utf-8') : '';
}
/** SQL "activo": sin líneas de comentario -- ni el bloque de cabecera. */
function activeSql(sql: string): string {
  return sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
}

describe('ARCH-SEC-D1-D4 — Contrato de la migración endurecedora', () => {
  it('D14.C.1: la migración existe con prefijo único 20261211120000', () => {
    expect(existsSync(join(MIGRATIONS_DIR, MIG))).toBe(true);
    const prefixes = readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .map(f => f.slice(0, 14));
    expect(prefixes.filter(p => p === '20261211120000').length).toBe(1);
  });

  it('D14.C.2: guardas de tabla/función ausentes (replay E2E seguro, no-op limpio)', () => {
    const sql = readMigration(MIG);
    expect(sql).toContain("c.relname = 'service_reception_links'");
    expect(sql).toContain("c.relname = 'service_cost_distributions'");
    expect(sql).toContain("c.relname = 'service_production_order_links'");
    expect(sql).toMatch(/nada que endurecer, SALIDA limpia/);
    expect(sql).toMatch(/RETURN;\s+END IF;/);
  });

  it('D14.C.3: D1 — WITH CHECK bilateral (servicio Y recepción accesibles)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('DROP POLICY IF EXISTS srl_insert_authenticated');
    expect(active).toMatch(/CREATE POLICY srl_insert_authenticated[\s\S]*?FOR INSERT TO authenticated[\s\S]*?WITH CHECK \([\s\S]*?received_services[\s\S]*?AND[\s\S]*?receipts r[\s\S]*?r\.id = service_reception_links\.receipt_id[\s\S]*?has_store_access\(r\.store_id\)/);
  });

  it('D14.C.4: D2 — WITH CHECK bilateral (servicio Y recepción propietaria del receipt_item)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('DROP POLICY IF EXISTS scd_insert_authenticated');
    expect(active).toMatch(/CREATE POLICY scd_insert_authenticated[\s\S]*?FOR INSERT TO authenticated[\s\S]*?WITH CHECK \([\s\S]*?received_services[\s\S]*?AND[\s\S]*?receipt_items ri[\s\S]*?JOIN receipts r[\s\S]*?ri\.id = service_cost_distributions\.receipt_item_id[\s\S]*?has_store_access\(r\.store_id\)/);
  });

  it('D14.C.5: D4 — spol_read acotada por tienda del servicio (ya no USING true)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('DROP POLICY IF EXISTS spol_read');
    expect(active).toMatch(/CREATE POLICY spol_read[\s\S]*?FOR SELECT TO authenticated[\s\S]*?USING \(EXISTS[\s\S]*?received_services[\s\S]*?has_store_access\(rs\.store_id\)/);
    // El estado endurecido no deja ninguna política USING (true):
    expect(readRollback(RB)).toContain('FOR SELECT TO authenticated USING (true)');
  });

  it('D14.C.6: D3 — RPC con la condición de tienda aplicada al PROPIO join de scd', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toMatch(/CREATE OR REPLACE FUNCTION public\.get_product_cost_analysis\(\s*p_product_id uuid,\s*p_store_id uuid/);
    expect(active).toMatch(/LEFT JOIN service_cost_distributions scd[\s\S]*?ON scd\.receipt_item_id = ri\.id[\s\S]*?AND EXISTS \([\s\S]*?received_services rsx[\s\S]*?rsx\.store_id = p_store_id/);
    // Cálculos del RPC SIN cambios (CP-BRA-001): misma expresión de importe.
    expect(active).toMatch(/COALESCE\(scd\.distribution_amount, 0\) AS service_amount/);
    expect(active).toMatch(/ri\.unit_cost \* ri\.quantity \+ COALESCE\(scd\.distribution_amount, 0\) AS total_cost/);
  });

  it('D14.C.7: preserva firma, SECURITY DEFINER, search_path y canales del RPC', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toMatch(/RETURNS TABLE\(\s*receipt_id uuid,\s*receipt_date timestamp with time zone,\s*quantity integer,\s*unit_cost double precision,\s*service_type text,\s*service_amount numeric,\s*total_cost numeric,\s*unit_cost_final numeric/);
    expect(active).toContain('LANGUAGE sql');
    expect(active).toContain('SECURITY DEFINER');
    expect(active).toMatch(/SET search_path TO 'pg_catalog', 'public', 'pg_temp'/);
    // Verificación fail-closed interna del contrato (dentro de la propia tx).
    expect(active).toMatch(/firma del RPC alterada/);
    expect(active).toMatch(/SECURITY DEFINER perdido/);
    expect(active).toMatch(/ACL del RPC alterada/);
    expect(active).toMatch(/search_path alterado/);
    // NO re-grants ni re-ownership: el RPC no recibe GRANT/REVOKE/ALTER OWNER.
    expect(active).not.toMatch(/GRANT\s/i);
    expect(active).not.toMatch(/REVOKE\s/i);
    expect(active).not.toMatch(/ALTER\s+OWNER/i);
  });

  it('D14.C.8: preserva las políticas NO relacionadas del dominio (fail-closed)', () => {
    const active = activeSql(readMigration(MIG));
    // Solo reemplaza las 3 políticas de los hallazgos:
    expect((active.match(/DROP POLICY IF EXISTS/g) || []).length).toBe(3);
    expect((active.match(/CREATE POLICY /g) || []).length).toBe(3);
    // Verificación de preservación de las 7 restantes:
    expect(active).toMatch(/políticas no relacionadas del dominio no están íntegras/);
    expect(active).toMatch(/'srl_select_authenticated' = ANY/);
    expect(active).toMatch(/'spol_write' = ANY/);
    // RLS nunca se toca:
    expect(active).not.toMatch(/ENABLE ROW LEVEL SECURITY/i);
    expect(active).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
  });

  it('D14.C.9: cero DML comercial y transaccional (BEGIN/COMMIT)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('BEGIN;');
    expect(active).toContain('COMMIT;');
    expect(active).not.toMatch(/INSERT INTO public\.(service_reception_links|service_cost_distributions|service_production_order_links|received_services|receipts|receipt_items)/i);
    expect(active).not.toMatch(/DELETE FROM public\./i);
    expect(active).not.toMatch(/UPDATE public\./i);
    // Verificación de integridad de filas dentro de la tx:
    expect(active).toMatch(/cambió de % a % filas/);
  });

  it('D14.C.10: rollback documentado restaura exactamente el PRE con advertencia', () => {
    const rb = readRollback(RB);
    expect(rb).toContain('REABRE los cuatro hallazgos D1-D4');
    expect(rb).toContain('WITH CHECK (EXISTS (SELECT 1 FROM received_services rs');
    expect(rb).toContain('FOR SELECT TO authenticated USING (true)');
    expect(rb).toMatch(/LEFT JOIN service_cost_distributions scd ON scd\.receipt_item_id = ri\.id\s*\n\s*LEFT JOIN received_services rs ON rs\.id = scd\.service_id AND rs\.status = 'active'/);
    expect(rb).toContain("status='rolled_back'");
    expect(rb).not.toMatch(/rsx\.store_id = p_store_id/);
  });

  it('D14.C.11: batería y aplicador declarados en writers.manifest.json', () => {
    const wm = JSON.parse(readFileSync(WRITERS, 'utf-8'));
    expect(wm.guardProtected).toContain('scripts/archsec-d1d4-apply-prod.mjs');
    expect(wm.isolationProtected).toContain('scripts/e2e/archsec-d1d4-battery-e2e.mjs');
  });

  it('D14.C.12: superficie limitada al dominio (sin tablas ajenas al hallazgo)', () => {
    const active = activeSql(readMigration(MIG));
    const permitidas = ['service_reception_links', 'service_cost_distributions',
      'service_production_order_links', 'get_product_cost_analysis', 'pg_policy', 'pg_class',
      'pg_namespace', 'pg_proc', 'received_services', 'receipts', 'receipt_items'];
    const tablas = Array.from(active.matchAll(/(?:ON public\.|FROM public\.|JOIN public\.)([a-z_]+)/g))
      .map(m => m[1]);
    for (const t of tablas) expect(permitidas).toContain(t);
  });
});
