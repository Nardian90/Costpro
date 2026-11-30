/**
 * cp-cycle5-s11g-ledger-registration.test.ts — Contrato de la migración
 * 20261130120000_cp_master_s11g_ledger_registration.sql
 * (CP-CYCLE5-FINAL-CLOSURE-001 · Frente 3 — trazabilidad §11g).
 *
 * Verifica SOBRE EL ARCHIVO (contrato estático):
 *   1. Las 7 ejecuciones exigidas por la misión (P2, G1, G-INIT, G-QA,
 *      G2-M13, G2-PP, P3) — cada una con su INSERT idempotente.
 *   2. Diferenciación reconstruido ≠ original: status='reconstructed_historical'
 *      en TODAS las filas nuevas y CHECK ampliado (applied/baseline/rolled_back
 *      intactos para el histórico existente).
 *   3. Ninguna operación manual como migración estándar: mechanism con
 *      owner_authorized_*; jamás 'supabase_migrations'.
 *   4. Operaciones de datos sin archivo → sha256 'n/a (operación de datos §11g…)';
 *      migraciones reales con SHA-256 de 64 hex.
 *   5. Inmutabilidad respetada: sin UPDATE/DELETE sobre la tabla
 *      (append-only trigger intacto); los INSERTs con WHERE NOT EXISTS.
 *   6. Sin datos inventados: las 4 compuertas con marca EXACTA de BD
 *      (19:51:29.463Z / 19:57:21.305Z / 20:01:50.988Z / 20:07:14.568Z) y las
 *      3 sin marca de BD (P2/G1/P3) declaradas como fecha-de-sesión en notes.
 *   7. Fail-closed final: DO que exige 7/7 filas.
 *   8. Idempotencia probada en E2E aislada (ver script battery asociado).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '../../../supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql'),
  'utf8',
);
// Código sin comentarios de encabezado (los tests de contrato evalúan el SQL ejecutable)
const CODE = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

const VERSIONS = [
  '20261129140000', // P2
  'CP-MASTER-001-G1',
  'CP-MASTER-001-G-INIT',
  'CP-MASTER-001-G-QA',
  'CP-MASTER-001-G2-M13',
  'CP-MASTER-001-G2-PP',
  '20261129150000', // P3
];

describe('migración 20261130120000_cp_master_s11g_ledger_registration.sql', () => {
  it('registra EXACTAMENTE las 7 ejecuciones exigidas por la misión', () => {
    for (const v of VERSIONS) {
      expect(SQL).toContain(`WHERE version = '${v}'`);
    }
    expect(SQL.match(/INSERT INTO production_migration_ledger/g)?.length).toBe(7);
  });

  it('diferencia reconstruido de original: status reconstructed_historical + CHECK ampliado', () => {
    expect(SQL.match(/'reconstructed_historical'/g)?.length).toBeGreaterThanOrEqual(7);
    expect(SQL).toMatch(/ADD CONSTRAINT production_migration_ledger_status_check/);
    expect(SQL).toMatch(/'applied'::text, 'baseline'::text, 'rolled_back'::text/);
    // Sin UPDATE/DELETE del libro (inmutabilidad append-only intacta)
    expect(SQL).not.toMatch(/UPDATE production_migration_ledger/i);
    expect(SQL).not.toMatch(/DELETE FROM production_migration_ledger/i);
    expect(SQL).not.toMatch(/DISABLE TRIGGER/i);
  });

  it('ninguna operación manual se registra como migración estándar de Supabase', () => {
    expect(CODE).not.toContain('supabase_migrations');
    expect(CODE.match(/owner_authorized_/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('operaciones de datos sin archivo → sha256 n/a; migraciones reales con SHA-256 hex64', () => {
    expect(CODE.match(/n\/a \(operación de datos §11g — sin archivo\)/g)?.length).toBe(4);
    expect((CODE.match(/[0-9a-f]{64}/g) ?? []).length).toBeGreaterThanOrEqual(9); // 7 de G1 + P2 + P3
  });

  it('marcas temporales: 4 EXACTAS de BD y 3 fecha-de-sesión declaradas en notes', () => {
    expect(SQL).toContain("'2026-11-29T19:51:29.463+00:00'::timestamptz"); // G-INIT
    expect(SQL).toContain("'2026-11-29T19:57:21.305+00:00'::timestamptz"); // G-QA
    expect(SQL).toContain("'2026-11-29T20:01:50.988+00:00'::timestamptz"); // G2-M13
    expect(SQL).toContain("'2026-11-29T20:07:14.568+00:00'::timestamptz"); // G2-PP
    expect(SQL.match(/fecha de sesión/g)?.length).toBeGreaterThanOrEqual(3); // P2/G1/P3
    expect(SQL).toContain('FECHA: EXACTA de la BD');
  });

  it('idempotencia: cada INSERT con WHERE NOT EXISTS por version', () => {
    expect(SQL.match(/WHERE NOT EXISTS \(SELECT 1 FROM production_migration_ledger WHERE version =/g)?.length).toBe(7);
  });

  it('fail-closed final: exige 7/7 filas reconstruidas', () => {
    expect(SQL).toMatch(/REGISTRO §11g INCOMPLETO/);
    expect(SQL).toMatch(/IF v_total <> 7 THEN/);
  });

  it('divergencia G2-PP USD documentada (no ocultada) y abortos fail-closed de G-QA', () => {
    expect(SQL).toContain('DIVERGENCIA DOCUMENTADA');
    expect(SQL).toContain('629.630,00 CUP');
    expect(SQL).toContain('ACT_EFECTIVO_USD');
    expect(SQL).toContain('DOS ABORTOS fail-closed documentados');
    expect(SQL).toContain('6691b866-a7cd-409b-b1e5-dd9bc2ad9d7a');
    expect(SQL).toContain('30c3a373-2012-4728-8f51-d8d8ad73eb17');
  });

  it('aplicación a producción requiere autorización expresa (solo-lectura en esta misión)', () => {
    expect(SQL).toContain('SOLO con autorización expresa del propietario');
  });
});
