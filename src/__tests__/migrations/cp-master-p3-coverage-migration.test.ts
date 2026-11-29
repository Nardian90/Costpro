/**
 * cp-master-p3-coverage-migration.test.ts — Contrato de la migración
 * 20261129150000_cp_master_fin_coverage_report.sql (CP-MASTER-001 V2 P3).
 *
 * Verifica SOBRE EL ARCHIVO (contrato estático):
 *   1. STABLE (solo lectura — jamás escribe).
 *   2. SECURITY DEFINER con search_path fijo.
 *   3. Gate de gestión fail-closed: is_admin() o can_manage_store_as(
 *      auth.uid(), p_store_id); consolidado solo admin; denegación
 *      ERR_PERMISSION_DENIED.
 *   4. Semántica de cobertura: posted EN generación ACTIVA (≠ solo «tiene
 *      asiento en cualquier generación»), superseded, sin asiento, reversados,
 *      errores pendientes/resueltos de fin_posting_errors (SKIP_* incluidos).
 *   5. Universo por estado terminal del tipo (transactions→completed,
 *      issue_slips→completed, receipts→active, …) — tabla fuente de
 *      fin_document_types, postable.
 *   6. Filtro opcional de rango de fechas por created_at.
 *   7. ACL convergente: GRANT EXECUTE authenticated + service_role EXPLÍCITOS
 *      (de cara a la app) + REVOKE PUBLIC/anon.
 *   8. Rollback versionado presente (DROP FUNCTION, sin datos).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261129150000_cp_master_fin_coverage_report.sql'),
  'utf8',
);
const RB = join(__dirname, '../../../supabase/rollbacks/20261129150000_rollback_cp_master_fin_coverage_report.sql');

describe('migración 20261129150000_cp_master_fin_coverage_report.sql', () => {
  it('STABLE y solo lectura (sin escrituras)', () => {
    expect(SQL).toMatch(/LANGUAGE plpgsql\s+STABLE\s+SECURITY DEFINER\s+SET search_path TO 'public', 'pg_temp'/);
    expect(SQL).not.toMatch(/\b(INSERT INTO public\.(?!_nada)|UPDATE public\.|DELETE FROM public\.|TRUNCATE|CREATE (POLICY|TRIGGER))/i);
  });

  it('gate de gestión fail-closed con EXCEPCIÓN', () => {
    expect(SQL).toMatch(/IF NOT public\.is_admin\(\) THEN/);
    expect(SQL).toMatch(/can_manage_store_as\(auth\.uid\(\), p_store_id\)/);
    expect(SQL).toMatch(/'ERR_PERMISSION_DENIED: vista consolidada solo para admin\/superadmin'/);
    expect(SQL).toMatch(/'ERR_PERMISSION_DENIED: sin acceso de gestión a la tienda %'/);
  });

  it('cobertura real: asiento posted EN generación activa distinguible de superseded', () => {
    expect(SQL).toMatch(/e\.status = ''posted''\n\s+AND e\.generation_id = %6\$L/);
    expect(SQL).toMatch(/en_superseded := greatest\(v_con_asiento - v_en_activa, 0\)/);
    expect(SQL).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM public\.fin_entries e/);
  });

  it('integra fin_posting_errors pendientes y resueltos (SKIP_* visibles)', () => {
    expect(SQL).toMatch(/pe\.resolved_at IS NULL/);
    expect(SQL).toMatch(/pe\.resolved_at IS NOT NULL/);
    expect(SQL).toMatch(/errores_pendientes/);
    expect(SQL).toMatch(/skips_resueltos/);
  });

  it('universo por estado terminal del tipo + tabla fuente del catálogo', () => {
    expect(SQL).toMatch(/WHEN 'transactions'\s+THEN 'd\.status = ''completed'''/);
    expect(SQL).toMatch(/WHEN 'issue_slips'\s+THEN 'd\.status = ''completed'''/);
    expect(SQL).toMatch(/WHEN 'receipts'\s+THEN 'd\.status = ''active'''/);
    expect(SQL).toMatch(/FROM public\.fin_document_types dt/);
    expect(SQL).toMatch(/WHERE dt\.is_active AND dt\.is_postable/);
  });

  it('filtro opcional de rango de fechas', () => {
    expect(SQL).toMatch(/p_from date DEFAULT NULL/);
    expect(SQL).toMatch(/d\.created_at::date BETWEEN %L AND %L/);
  });

  it('ACL convergente: authenticated + service_role explícitos, PUBLIC/anon fuera', () => {
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_coverage_report\(uuid, date, date\) FROM PUBLIC, anon/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.fin_coverage_report\(uuid, date, date\) TO authenticated/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.fin_coverage_report\(uuid, date, date\) TO service_role/);
    expect(SQL).not.toMatch(/GRANT EXECUTE .* TO anon/);
  });

  it('rollback versionado presente, sin datos', () => {
    expect(existsSync(RB)).toBe(true);
    const R = readFileSync(RB, 'utf8');
    expect(R).toMatch(/DROP FUNCTION IF EXISTS public\.fin_coverage_report\(uuid, date, date\)/);
    expect(R).not.toMatch(/DELETE FROM|TRUNCATE/i);
  });
});
