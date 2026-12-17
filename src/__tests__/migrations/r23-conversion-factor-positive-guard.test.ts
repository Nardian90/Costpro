/**
 * CP-INV-007 (R-23) — Verificación estática de la migración
 * 20261217120000_cp_inv007_conversion_factor_positive_guard.sql.
 *
 * Ciclo diario 2026-12-17 (agente diario, cron 555207).
 *
 * Contrato del fix:
 *
 *   · Hallazgo R-23: el guard `conversion_factor > 0` existe EN VIVO desde
 *     ≤2026-08-28 pero FUERA DE BANDA (clase R-28/SYS-006): la cadena de
 *     migraciones NO lo crea (sonda del escáner: guard=0 desde 2026-11-30).
 *     La migración VERSIONA el invariante del snapshot de producción para
 *     hacerlo reproducible y auditable.
 *   · Paridad byte-exacta con el snapshot 20260828 (fuente viva certificada):
 *     `ADD CONSTRAINT product_variants_conversion_factor_check CHECK
 *     (conversion_factor > 0)` (snapshot:2502) + `integer DEFAULT 1 NOT NULL`
 *     (snapshot:997). El MISMO nombre de constraint ⇒ en producción y en la
 *     aislada la migración es NO-OP (cero drift).
 *   · Normalización defensiva NULL/<=0 → 1: preserva la semántica EXACTA de
 *     todos los lectores (SQL: COALESCE(conv,1) ×3 funciones certificadas;
 *     TS: `|| 1`).
 *   · SIN re-emisión de funciones: create_sale_v2 (POS-001), register_reception
 *     (INV) y void_transaction son superficies certificadas (§6 fila 3) — el
 *     diff no puede contener CREATE OR REPLACE FUNCTION.
 *   · Idempotencia: guard por to_regclass + EXISTS(pg_constraint) +
 *     information_schema para NOT NULL/DEFAULT (re-ejecución = no-op).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MIGRATION = '20261217120000_cp_inv007_conversion_factor_positive_guard.sql';
const BASELINE = 'audit-evidence/20260828/download/auditoria-multitienda/RECOVERY-20260828/PRODUCTION-SCHEMA-SNAPSHOT/production-schema-snapshot-20260828.sql';

const repoRoot = process.cwd();
const mig = readFileSync(join(repoRoot, 'supabase/migrations', MIGRATION), 'utf8');
const snap = readFileSync(join(repoRoot, BASELINE), 'utf8');

describe('CP-INV-007 (R-23) — guard versionado de conversion_factor', () => {
  test('la migración existe y declara su riesgo/evidencia en la cabecera', () => {
    expect(mig).toContain('CP-INV-007 (R-23)');
    expect(mig).toContain('2026-11-30');
  });

  test('crea el constraint con el NOMBRE EXACTO y la def EXACTA del snapshot de producción (2502)', () => {
    const snapLine = snap
      .split('\n')
      .find((l) => l.includes('product_variants_conversion_factor_check'));
    expect(snapLine).toBeDefined();
    // byte-paridad: la sentencia ALTER ... ADD CONSTRAINT del snapshot es la que la migración versión
    const addStmt =
      'ALTER TABLE public.product_variants\n      ADD CONSTRAINT product_variants_conversion_factor_check\n      CHECK (conversion_factor > 0)';
    expect(mig).toContain('ADD CONSTRAINT product_variants_conversion_factor_check');
    expect(mig).toContain('CHECK (conversion_factor > 0)');
    // el snapshot usa una sola línea; la migración la misma def canónica
    expect(snapLine!.trim()).toBe(
      'ALTER TABLE public.product_variants ADD CONSTRAINT product_variants_conversion_factor_check CHECK (conversion_factor > 0);'
    );
    expect(mig.replace(/\s+/g, ' ')).toContain(
      'ADD CONSTRAINT product_variants_conversion_factor_check CHECK (conversion_factor > 0)'
    );
    void addStmt;
  });

  test('versiona NOT NULL + DEFAULT 1 (snapshot:997) de forma idempotente', () => {
    expect(mig).toContain('ALTER COLUMN conversion_factor SET NOT NULL');
    expect(mig).toContain('ALTER COLUMN conversion_factor SET DEFAULT 1');
    // guard idempotente: solo aplica si falta (is_nullable = 'NO' falso / default distinto de '1')
    expect(mig).toMatch(/NOT\s+v_notnull\s+THEN/);
    expect(mig).toMatch(/v_default\s+IS\s+DISTINCT\s+FROM\s+'1'/);
    // el snapshot certifica el estado destino
    expect(snap).toMatch(/conversion_factor integer DEFAULT 1 NOT NULL/);
  });

  test('normalización defensiva NULL/<=0 → 1 ANTES de endurecer (semántica lectores preservada)', () => {
    expect(mig).toMatch(
      /UPDATE public\.product_variants\s+SET conversion_factor = 1\s+WHERE conversion_factor IS NULL\s+OR conversion_factor <= 0/
    );
  });

  test('idempotencia completa: to_regclass + EXISTS(pg_constraint) + re-ejecución = no-op', () => {
    expect(mig).toContain("to_regclass('public.product_variants')");
    expect(mig).toMatch(/IF v_tbl IS NULL THEN/);
    expect(mig).toMatch(/product_variants_conversion_factor_check'\s*\)/);
    expect(mig).toMatch(/IF NOT v_check_exists THEN/);
    // sin ADD CONSTRAINT incondicional fuera del DO block (se ignoran las líneas de comentario --)
    const codeOnly = mig.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    expect((codeOnly.match(/ADD CONSTRAINT/g) ?? []).length).toBe(1);
  });

  test('SIN re-emisión de funciones: ninguna superficie certificada tocada (§6 fila 3)', () => {
    expect(mig).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
    expect(mig).not.toMatch(/DROP\s+FUNCTION/i);
    // sin CREATE TRIGGER (el fix es de constraint/coluna, no de trigger)
    expect(mig).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER/i);
    // sin DELETE/DROP TABLE (solo UPDATE de normalización + ALTERs)
    expect(mig).not.toMatch(/DELETE\s+FROM/i);
    expect(mig).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
  });

  test('la sonda R-23 del escáner ve el guard (señal precisa presente en el stream)', () => {
    // patrón exacto de la sonda: CHECK\s*\([^)]{0,60}conversion_factor[^)]{0,40}>\s*0
    expect(mig).toMatch(/CHECK\s*\([^)]{0,60}conversion_factor[^)]{0,40}>\s*0/i);
  });

  test('sin secretos en el diff de la migración', () => {
    expect(mig).not.toMatch(/github_pat_|sb_secret_|sbp_|sb_publishable_|eyJhbGciOi/);
  });
});
