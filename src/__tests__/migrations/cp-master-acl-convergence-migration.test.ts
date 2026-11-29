/**
 * cp-master-acl-convergence-migration.test.ts — Contrato de la migración
 * 20261129130000_cp_master_acl_convergence.sql (CP-MASTER-001 V2 Ciclo 2).
 *
 * Contexto: tras aplicar 20261129120000 (PR #1752) a producción y re-exportar
 * el contrato de superficie, el gate detectó UNEXPECTED_ACL_DRIFT en las 2
 * funciones nuevas: LIVE=[authenticated, service_role] (default privileges de
 * plataforma) vs replay=[] (sin ACL explícita). Esta migración aplica el idioma
 * H1 del repo (20260818000001): REVOKE authenticated + GRANT service_role →
 * LIVE == replay == [service_role], sin allowlist cosmético.
 *
 * Verifica SOBRE EL ARCHIVO (contrato estático):
 *   1. REVOKE ALL FROM authenticated para fin_record_skip/6 y fin_trg_issue_slips/0.
 *   2. GRANT EXECUTE a service_role (convergencia explícita, no por defecto).
 *   3. REVOKE PUBLIC/anon adicional (frontera pública cerrada).
 *   4. Verificación fail-closed interna (DO con has_function_privilege).
 *   5. Idempotente (REVOKE/GRANT son no-op si ya aplicados; sin DROP).
 *   6. NINGÚN cambio de datos ni de cuerpos de función (solo ACL).
 *   7. BEGIN/COMMIT (convención fin_*).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261129130000_cp_master_acl_convergence.sql'),
  'utf8',
);

describe('migración 20261129130000_cp_master_acl_convergence.sql', () => {
  it('revoca EXECUTE a authenticated en las 2 funciones del fix de vales', () => {
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_record_skip\(text, uuid, text, uuid, text, text\) FROM authenticated/);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_trg_issue_slips\(\) FROM authenticated/);
  });

  it('concede EXECUTE explícito SOLO a service_role (idioma H1 del repo)', () => {
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.fin_record_skip\(text, uuid, text, uuid, text, text\) TO service_role/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.fin_trg_issue_slips\(\) TO service_role/);
    expect(SQL).not.toMatch(/TO authenticated/);
    expect(SQL).not.toMatch(/TO anon/);
  });

  it('cierra la frontera pública (REVOKE PUBLIC, anon)', () => {
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_record_skip\(text, uuid, text, uuid, text, text\) FROM PUBLIC, anon/);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.fin_trg_issue_slips\(\) FROM PUBLIC, anon/);
  });

  it('verificación fail-closed interna con has_function_privilege', () => {
    expect(SQL).toMatch(/has_function_privilege\('authenticated', 'public\.fin_record_skip\(text, uuid, text, uuid, text, text\)', 'EXECUTE'\)/);
    expect(SQL).toMatch(/RAISE EXCEPTION 'cp-master-acl: fin_record_skip conserva EXECUTE para authenticated — abortando'/);
    expect(SQL).toMatch(/RAISE EXCEPTION 'cp-master-acl: fin_trg_issue_slips sin EXECUTE para service_role — abortando'/);
  });

  it('idempotente: sin DROP, sin CREATE (REVOKE/GRANT no-op si ya aplicados)', () => {
    expect(SQL).not.toMatch(/\bDROP\b/);
    expect(SQL).not.toMatch(/CREATE (OR REPLACE )?FUNCTION/i);
    expect(SQL).not.toMatch(/CREATE TRIGGER/i);
  });

  it('NINGÚN cambio de datos ni de cuerpos (solo ACL)', () => {
    expect(SQL).not.toMatch(/\b(INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM|TRUNCATE)\b/i);
    expect(SQL).not.toMatch(/\$function\$/);
  });

  it('transaccional (BEGIN/COMMIT) — convención fin_*', () => {
    expect(SQL).toMatch(/^BEGIN;/m);
    expect(SQL).toMatch(/^COMMIT;/m);
  });
});
