/**
 * CP-SYS-001 (R-34) — Verificación estática de la migración
 * 20261219120000_cp_sys001_enable_rls_four_tables.sql.
 *
 * Ciclo diario 2026-12-19 (agente diario, cron 555207).
 *
 * Contrato del fix:
 *
 *   · Hallazgo R-34: las 4 tablas roles / tax_configurations /
 *     bulk_confirmation_tokens / idempotency_keys tienen RLS HABILITADO EN
 *     VIVO (relrowsecurity=true medido en la aislada, espejo del baseline de
 *     producción) pero NINGUNA migración del stream contiene el
 *     ALTER TABLE ... ENABLE ROW LEVEL SECURITY correspondiente (sonda del
 *     escáner desde 2026-11-30) — invariante de seguridad no reproducible de
 *     la cadena versionada (clase R-28/SYS-006).
 *   · Fix mínimo: DO block idempotente con guard de existencia que versiona
 *     el ENABLE RLS de las 4 tablas y las 3 policies fuera de banda con
 *     nombre/def EXACTOS de la vida («Roles manage», «Roles select»,
 *     bulk_tokens_owner_read), guardadas por pg_policies.
 *   · tax_configurations NO se toca a nivel de policies (5 versionadas
 *     upstream: h0r 20261004130001 + cta_family 20261005150000).
 *   · idempotency_keys NO recibe policies (postura viva default-deny para
 *     anon/authenticated; acceso de la app server-side service_role).
 *   · SIN FORCE RLS, SIN GRANT, SIN re-emisión de funciones (is_admin /
 *     has_store_access / has_store_role_as versionadas upstream), SIN DML —
 *     el diff no puede contener CREATE OR REPLACE FUNCTION ni CREATE TRIGGER.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261219120000_cp_sys001_enable_rls_four_tables.sql';
const H0R = '20261004130001_h0r_tax_configurations_authority.sql';
const CTA = '20261005150000_cta_family_rls_policies.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const h0r = readFileSync(join(repoRoot, 'supabase/migrations', H0R), 'utf8');
const cta = readFileSync(join(repoRoot, 'supabase/migrations', CTA), 'utf8');

// solo código (sin comentarios) — lección r23/r24 aplicada
const codeOnly = mig
  .split('\n')
  .filter((l) => !/^\s*--/.test(l))
  .join('\n');

describe('CP-SYS-001 (R-34) — versionado de ENABLE RLS en 4 tablas', () => {
  test('la migración existe y declara su riesgo/evidencia en la cabecera', () => {
    expect(mig).toContain('CP-SYS-001 (R-34)');
    expect(mig).toContain('2026-12-19');
    expect(mig).toContain('SYS-006');
  });

  test('versiona el ENABLE RLS canónico de las 4 tablas (forma ALTER TABLE ... ENABLE ROW LEVEL SECURITY)', () => {
    const tables = ['roles', 'tax_configurations', 'bulk_confirmation_tokens', 'idempotency_keys'];
    for (const t of tables) {
      const re = new RegExp(`ALTER\\s+TABLE\\s+public\\.${t}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
      expect(codeOnly).toMatch(re);
    }
  });

  test('cada ENABLE va con guard de existencia (idempotente en cadenas parciales)', () => {
    expect(codeOnly).toMatch(/pg_class/);
    expect((codeOnly.match(/IF EXISTS \(SELECT 1 FROM pg_class/g) ?? []).length).toBe(4);
  });

  test('versiona las 3 policies fuera de banda con nombre EXACTO de la vida', () => {
    expect(codeOnly).toContain('CREATE POLICY "Roles manage" ON public.roles');
    expect(codeOnly).toContain('CREATE POLICY "Roles select" ON public.roles');
    expect(codeOnly).toContain('CREATE POLICY bulk_tokens_owner_read ON public.bulk_confirmation_tokens');
    expect(codeOnly).toContain('USING (is_admin())');
    expect(codeOnly).toContain('USING (true)');
    expect(codeOnly).toContain('USING (created_by = auth.uid() OR created_by IS NULL)');
  });

  test('las policies nuevas están guardadas por pg_policies (re-ejecución = NO-OP)', () => {
    expect((codeOnly.match(/SELECT 1 FROM pg_policies/g) ?? []).length).toBe(3);
    expect(codeOnly).toMatch(/policyname = 'Roles manage'/);
    expect(codeOnly).toMatch(/policyname = 'bulk_tokens_owner_read'/);
  });

  test('NO duplica policies de tax_configurations (5 versionadas upstream: h0r + cta_family)', () => {
    // solo se versionan las 3 policies fuera de banda; ninguna sobre tax_configurations
    const allPolicies = codeOnly.match(/CREATE POLICY[^;]*ON public\.[a-z_]+/g) ?? [];
    expect(allPolicies.length).toBe(3);
    const policiesOnTax = codeOnly.match(/CREATE POLICY[^;]*ON public\.tax_configurations/g) ?? [];
    expect(policiesOnTax.length).toBe(0);
    // y el stream upstream tiene las 5
    expect(h0r).toContain('CREATE POLICY tax_configurations_select ON public.tax_configurations');
    expect(h0r).toContain('CREATE POLICY tax_configurations_insert ON public.tax_configurations');
    expect(h0r).toContain('CREATE POLICY tax_configurations_update ON public.tax_configurations');
    expect(cta).toContain('CREATE POLICY cta_family_tax_configurations_select ON public.tax_configurations');
  });

  test('NO crea policies para idempotency_keys (postura default-deny viva)', () => {
    const policiesOnIdem = codeOnly.match(/CREATE POLICY[^;]*ON public\.idempotency_keys/g) ?? [];
    expect(policiesOnIdem.length).toBe(0);
  });

  test('SIN FORCE RLS, SIN GRANT, SIN re-emisión de funciones ni triggers, SIN DML', () => {
    expect(codeOnly).not.toMatch(/FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
    expect(codeOnly).not.toMatch(/\bGRANT\b/i);
    expect(codeOnly).not.toMatch(/CREATE\s+OR\s+REPLACE\s+FUNCTION/i);
    expect(codeOnly).not.toMatch(/CREATE\s+TRIGGER/i);
    expect(codeOnly).not.toMatch(/CREATE\s+FUNCTION/i);
    expect(codeOnly).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(codeOnly).not.toMatch(/\bUPDATE\s+public\./i);
    expect(codeOnly).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(codeOnly).not.toMatch(/DROP\s+POLICY/i);
  });

  test('recarga el schema cache de PostgREST (canal estándar Supabase)', () => {
    expect(codeOnly).toContain("NOTIFY pgrst, 'reload schema'");
  });
});
