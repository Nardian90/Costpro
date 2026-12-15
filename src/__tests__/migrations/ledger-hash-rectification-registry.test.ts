/**
 * ledger-hash-rectification-registry.test.ts — Contrato de la migración
 * 20261215120000_ledger_hash_rectification_registry.sql
 * (ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 §6).
 *
 * Verifica SOBRE EL ARCHIVO (contrato estático):
 *   1. SOLO-ADICIÓN: triggers statement-level BEFORE UPDATE OR DELETE con
 *      ERRCODE 55006 en AMBAS tablas nuevas (mismo patrón del ledger).
 *   2. El ledger original NO se toca: sin UPDATE/DELETE/DISABLE TRIGGER sobre
 *      production_migration_ledger; sin INSERT de rectificaciones concretas
 *      (la fila 104 queda expresamente sin rectificar).
 *   3. Autorización obligatoria: trigger de validación exige autorización
 *      existente con alcance exacto (fila + versión + hash original).
 *   4. Anti-duplicados: índices únicos parciales (una raíz por fila, cadena
 *      lineal por supersedes, una autorización = un uso).
 *   5. Sin política RLS abierta: RLS habilitado en ambas tablas (deny-all,
 *      igual que el ledger — el acceso es exclusivo service_role/postgres).
 *   6. La rectificación parte del valor REAL almacenado: stored_sha256 debe
 *      coincidir con el hash de la fila original referenciada (trigger).
 *   7. Formato de hashes: CHECK 64 hex minúsculas; el corregido difiere del
 *      almacenado; algoritmo sha256.
 *   8. Idempotencia: CREATE TABLE IF NOT EXISTS + CREATE OR REPLACE + DROP
 *      TRIGGER IF EXISTS + CREATE UNIQUE INDEX IF NOT EXISTS + guards de shape.
 *   9. Fail-closed final: DO que exige los 4 triggers, 2 tablas con RLS y
 *      los 3 índices únicos.
 *  10. FK a la fila original (integridad de la relación corrección↔fila).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261215120000_ledger_hash_rectification_registry.sql'),
  'utf8',
);
// Código sin comentarios de encabezado (los tests de contrato evalúan el SQL ejecutable)
const CODE = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

describe('migración 20261215120000_ledger_hash_rectification_registry.sql', () => {
  it('1. SOLO-ADICIÓN: triggers statement-level con ERRCODE 55006 en ambas tablas', () => {
    expect(SQL).toMatch(/CREATE TRIGGER trg_rectifications_append_only\s+BEFORE UPDATE OR DELETE ON public\.production_migration_ledger_rectifications\s+FOR EACH STATEMENT/);
    expect(SQL).toMatch(/CREATE TRIGGER trg_rectification_authorizations_append_only\s+BEFORE UPDATE OR DELETE ON public\.production_migration_ledger_rectification_authorizations\s+FOR EACH STATEMENT/);
    expect((SQL.match(/USING ERRCODE = '55006'/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(SQL).toContain('SOLO-ADICIÓN');
  });

  it('2. NO toca el ledger original: sin UPDATE/DELETE/INSERT sobre sus filas', () => {
    expect(CODE).not.toMatch(/UPDATE\s+public\.production_migration_ledger\b/i);
    expect(CODE).not.toMatch(/DELETE\s+FROM\s+public\.production_migration_ledger\b/i);
    expect(CODE).not.toMatch(/INSERT\s+INTO\s+public\.production_migration_ledger\b/i);
    expect(CODE).not.toMatch(/DISABLE\s+TRIGGER/i);
    // Sin rectificación concreta: 0 INSERTs de datos en las tablas nuevas
    expect(CODE).not.toMatch(/INSERT\s+INTO\s+public\.production_migration_ledger_rectifications\b/i);
    expect(CODE).not.toMatch(/INSERT\s+INTO\s+public\.production_migration_ledger_rectification_authorizations\b/i);
    expect(SQL).toContain('expresamente SIN rectificar');
    expect(SQL).toContain('autorización independiente');
  });

  it('3. autorización obligatoria con alcance exacto (fila + versión + hash original)', () => {
    expect(SQL).toContain('ERR_RECT_UNAUTHORIZED');
    expect(SQL).toContain('ERR_RECT_AUTH_SCOPE');
    expect(SQL).toMatch(/target_ledger_row_id <> NEW\.ledger_row_id/);
    expect(SQL).toMatch(/target_version <> NEW\.version/);
    expect(SQL).toMatch(/target_stored_sha256 <> NEW\.stored_sha256/);
    // la autorización también se valida al insertarse (apunta a fila real)
    expect(SQL).toContain('ERR_AUTH_LEDGER_ROW_UNKNOWN');
    expect(SQL).toContain('ERR_AUTH_STORED_HASH_MISMATCH');
  });

  it('4. anti-duplicados y cadena lineal: índices únicos parciales', () => {
    expect(SQL).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS rectifications_root_uidx[\s\S]*?ON public\.production_migration_ledger_rectifications \(ledger_row_id\)[\s\S]*?WHERE supersedes IS NULL/);
    expect(SQL).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS rectifications_chain_uidx[\s\S]*?ON public\.production_migration_ledger_rectifications \(supersedes\)[\s\S]*?WHERE supersedes IS NOT NULL/);
    expect(SQL).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS rectifications_authorization_uidx[\s\S]*?ON public\.production_migration_ledger_rectifications \(authorization_ref\)/);
    expect(SQL).toContain('ERR_RECT_DUPLICATE_ROOT');
    expect(SQL).toContain('ERR_RECT_SUPERSEDES_CROSS_ROW');
  });

  it('5. RLS habilitado en ambas tablas (deny-all, sin políticas)', () => {
    expect((SQL.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length).toBe(2);
    expect(CODE).not.toMatch(/CREATE POLICY/i);
  });

  it('6. la rectificación parte del valor REAL almacenado y del archivo declarado', () => {
    expect(SQL).toContain('ERR_RECT_STORED_HASH_MISMATCH');
    expect(SQL).toContain('ERR_RECT_VERSION_MISMATCH');
    expect(SQL).toContain('ERR_RECT_FILE_MISMATCH');
    expect(SQL).toContain('ERR_RECT_LEDGER_ROW_UNKNOWN');
  });

  it('7. formato y semántica de los hashes', () => {
    expect(SQL).toMatch(/stored_sha256 ~ '\^\[0-9a-f\]\{64\}\$/);
    expect(SQL).toMatch(/corrected_sha256 ~ '\^\[0-9a-f\]\{64\}\$/);
    expect(SQL).toMatch(/corrected_sha256 <> stored_sha256/);
    expect(SQL).toMatch(/CHECK \(hash_algorithm = 'sha256'\)/);
  });

  it('8. idempotencia: IF NOT EXISTS / OR REPLACE / guards de shape', () => {
    expect(SQL).toMatch(/CREATE TABLE IF NOT EXISTS public\.production_migration_ledger_rectifications/);
    expect(SQL).toMatch(/CREATE TABLE IF NOT EXISTS public\.production_migration_ledger_rectification_authorizations/);
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.production_migration_rectifications_validate/);
    expect((SQL.match(/DROP TRIGGER IF EXISTS/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect((SQL.match(/CREATE UNIQUE INDEX IF NOT EXISTS/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(SQL).toContain('LEDGER-RECT-GUARD');
    expect(SQL).toContain('LEDGER-RECT-PRECOND');
  });

  it('9. fail-closed final: DO que exige triggers, RLS e índices', () => {
    expect(SQL).toContain('LEDGER-RECT-VERIFY');
    expect(SQL).toMatch(/IF v_trigs <> 4 THEN/);
    expect(SQL).toMatch(/IF v_tablas <> 2 THEN/);
  });

  it('10. FK a la fila original del ledger (integridad corrección↔fila)', () => {
    expect(SQL).toMatch(/ledger_row_id\s+bigint\s+NOT NULL REFERENCES public\.production_migration_ledger\(id\)/);
    expect(SQL).toMatch(/supersedes\s+bigint\s+REFERENCES public\.production_migration_ledger_rectifications\(id\)/);
  });

  it('aplicación productiva solo con autorización §11g (mecanismo, no rectificación)', () => {
    expect(SQL).toContain('SOLO con autorización expresa del propietario');
    expect(SQL).toContain('0 filas de datos insertadas');
  });
});
