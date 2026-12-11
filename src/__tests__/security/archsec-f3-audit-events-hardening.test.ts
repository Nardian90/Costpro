/**
 * ADNEGOCIO-ARCH-SEC-F3-001 — Prueba de CONTRATO del endurecimiento H-03
 * (public.audit_events). Prueba estática del artefacto (migración + rollback
 * + cableado del writers manifest); la prueba EFECTIVA de roles reales vive en
 * scripts/e2e/archsec-f3-battery-e2e.mjs (CostproE2E, evidencia en el
 * expediente). Este archivo garantiza que el contrato del artefacto no se
 * degradó y que la superficie del cambio sigue limitada a audit_events.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');
const ROLLBACKS_DIR = join(process.cwd(), 'supabase', 'rollbacks');
const MIG = '20261210130000_arch_sec_f3_audit_events_harden.sql';
const RB = '20261210130000_rollback_arch_sec_f3_audit_events_harden.sql';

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

describe('ARCH-SEC-F3 — Contrato de la migración endurecedora', () => {
  it('F3.C.1: la migración existe con prefijo único 20261210130000', () => {
    expect(existsSync(join(MIGRATIONS_DIR, MIG))).toBe(true);
    const prefixes = readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .map(f => f.slice(0, 14));
    expect(prefixes.filter(p => p === '20261210130000').length).toBe(1);
  });

  it('F3.C.2: guard de tabla ausente (replay E2E seguro, no-op limpio)', () => {
    const sql = readMigration(MIG);
    expect(sql).toContain("c.relname = 'audit_events'");
    expect(sql).toMatch(/IF NOT v_existe THEN\s+RAISE NOTICE[\s\S]*?archsec-f3[\s\S]*?SALIDA limpia/);
    expect(sql).toMatch(/RETURN;\s+END IF;/);
  });

  it('F3.C.3: revoca ALL a anon, authenticated y PUBLIC (denegación a nivel de privilegio)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('REVOKE ALL ON TABLE public.audit_events FROM anon');
    expect(active).toContain('REVOKE ALL ON TABLE public.audit_events FROM authenticated');
    expect(active).toContain('REVOKE ALL ON TABLE public.audit_events FROM PUBLIC');
  });

  it('F3.C.4: elimina las tres políticas PERMISSIVE contradictorias y NO crea políticas permisivas', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('DROP POLICY IF EXISTS "Deny modifications to audit_events"');
    expect(active).toContain('DROP POLICY IF EXISTS "Deny direct writes to audit_events"');
    expect(active).toContain('DROP POLICY IF EXISTS "audit_events_tenant_select"');
    expect(active).not.toMatch(/CREATE POLICY/i);
  });

  it('F3.C.5: mantiene RLS habilitada (nunca DISABLE)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toContain('ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY');
    expect(active).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
  });

  it('F3.C.6: cero DML sobre filas (conservación de datos)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).not.toMatch(/INSERT\s+INTO\s+public\.audit_events/i);
    expect(active).not.toMatch(/UPDATE\s+public\.audit_events\s+SET/i);
    expect(active).not.toMatch(/DELETE\s+FROM\s+public\.audit_events/i);
    expect(active).not.toMatch(/TRUNCATE\s+public\.audit_events/i);
  });

  it('F3.C.7: verificación fail-closed dentro de la migración (EXCEPTION ante estado incorrecto)', () => {
    const active = activeSql(readMigration(MIG));
    expect(active).toMatch(/RAISE EXCEPTION 'archsec-f3: RLS no quedó habilitada/);
    expect(active).toMatch(/RAISE EXCEPTION 'archsec-f3: quedan grants residuales/);
    expect(active).toMatch(/RAISE EXCEPTION 'archsec-f3: quedan % política\(s\)/);
    expect(active).toMatch(/RAISE EXCEPTION 'archsec-f3: el conteo de filas cambió/);
  });

  it('F3.C.8: alcance exclusivo a audit_events (sin tocar otros objetos)', () => {
    const active = activeSql(readMigration(MIG));
    // Solo ALTER/REVOKE/DROP/COMMENT sobre audit_events; ninguna otra tabla.
    const alterTables = active.match(/ALTER TABLE\s+(?:public\.)?([a-z_]+)/gi) || [];
    for (const a of alterTables) expect(a).toMatch(/audit_events/i);
    const revokeTables = active.match(/REVOKE ALL ON TABLE\s+(?:public\.)?([a-z_]+)/gi) || [];
    for (const r of revokeTables) expect(r).toMatch(/audit_events/i);
    expect(active).not.toMatch(/idempotency_registry/i);
    expect(active).not.toMatch(/\bprofiles\b/i);
    expect(active).not.toMatch(/CREATE OR REPLACE FUNCTION/i);
    expect(active).not.toMatch(/DROP FUNCTION/i);
    expect(active).not.toMatch(/CREATE TABLE/i);
    expect(active).not.toMatch(/DROP TABLE/i);
  });

  it('F3.C.9: COMMENT documental dentro del guard (seguro con tabla ausente)', () => {
    const sql = readMigration(MIG);
    const doStart = sql.indexOf('DO $archsec_f3$');
    const doEnd = sql.indexOf('$archsec_f3$;', doStart);
    const commentIdx = sql.indexOf('COMMENT ON TABLE');
    expect(commentIdx).toBeGreaterThan(-1);
    expect(commentIdx).toBeGreaterThan(doStart);
    expect(commentIdx).toBeLessThan(doEnd); // dentro del bloque DO → guard cubre
    expect(sql).toMatch(/EXECUTE \$fmt\$COMMENT ON TABLE public\.audit_events/);
  });
});

describe('ARCH-SEC-F3 — Contrato del rollback documentado', () => {
  it('F3.R.1: existe y restaura el PRE (grants CRUD + 3 políticas) con RLS ON', () => {
    const rb = activeSql(readRollback(RB));
    expect(existsSync(join(ROLLBACKS_DIR, RB))).toBe(true);
    expect(rb).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_events TO anon');
    expect(rb).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_events TO authenticated');
    expect(rb).toContain('CREATE POLICY "Deny modifications to audit_events"');
    expect(rb).toContain('CREATE POLICY "Deny direct writes to audit_events"');
    expect(rb).toContain('CREATE POLICY "audit_events_tenant_select"');
    expect(rb).toContain('ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY');
  });

  it('F3.R.2: advertencia expresa de que restaurar reintroduce la exposición', () => {
    const rb = readRollback(RB);
    expect(rb).toMatch(/ADVERTENCIA/i);
    expect(rb).toMatch(/REINTRODUCE la exposición/i);
  });

  it('F3.R.3: rollback sin tocar datos (sin DML sobre filas)', () => {
    const rb = activeSql(readRollback(RB));
    expect(rb).not.toMatch(/INSERT\s+INTO\s+public\.audit_events/i);
    expect(rb).not.toMatch(/UPDATE\s+public\.audit_events\s+SET/i);
    expect(rb).not.toMatch(/DELETE\s+FROM\s+public\.audit_events/i);
    expect(rb).not.toMatch(/DROP TABLE/i);
  });
});

describe('ARCH-SEC-F3 — Cableado de gates', () => {
  it('F3.G.1: apply-prod registrado en writers.manifest guardProtected', () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), 'scripts', 'lib', 'writers.manifest.json'), 'utf-8'),
    );
    expect(manifest.guardProtected).toContain('scripts/archsec-f3-apply-prod.mjs');
  });

  it('F3.G.2: batería E2E registrada en writers.manifest isolationProtected', () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), 'scripts', 'lib', 'writers.manifest.json'), 'utf-8'),
    );
    expect(manifest.isolationProtected).toContain('scripts/e2e/archsec-f3-battery-e2e.mjs');
  });

  it('F3.G.3: el apply script invoca el guard de producción (destino real)', () => {
    const src = readFileSync(join(process.cwd(), 'scripts', 'archsec-f3-apply-prod.mjs'), 'utf-8');
    expect(src).toContain('assertNotProduction');
    expect(src).toContain('wthkddeleylijmonclxg');
    expect(src).not.toMatch(/eyJhbGciOi|sb_secret_|sbp_|sb_publishable_|github_pat_/);
  });

  it('F3.G.4: la batería E2E invoca el guard de aislamiento (assert-isolated-db)', () => {
    const src = readFileSync(join(process.cwd(), 'scripts', 'e2e', 'archsec-f3-battery-e2e.mjs'), 'utf-8');
    expect(src).toContain('assertIsolatedDb');
    expect(src).not.toMatch(/eyJhbGciOi|sb_secret_|sbp_|sb_publishable_|github_pat_/);
  });

  it('F3.G.5: cero expansión injustificada de allowlists (tables_without_rls vacía)', () => {
    // El hallazgo H-03 NO está en tables_without_rls (la tabla TIENE RLS): no
    // se añade ninguna excepción para este fin; la clave sigue vacía.
    const allow = JSON.parse(
      readFileSync(join(process.cwd(), 'ci-gate-allowlist.json'), 'utf-8'),
    );
    expect(allow.tables_without_rls).toEqual([]);
  });
});
