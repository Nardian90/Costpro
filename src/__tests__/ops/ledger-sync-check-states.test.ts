/**
 * ledger-sync-check-states.test.ts — ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 §5-§6
 * ─────────────────────────────────────────────────────────────────────────
 * Batería de estados del control de hashes del ledger (módulo puro
 * scripts/ops/ledger-sync-check-logic.mjs). Cubre los casos exigidos por la
 * misión §6 en su cara de COMPROBADOR (la cara de base de datos la cubre
 * scripts/e2e/ledger-rectification-battery.mjs contra CostproE2E aislada):
 *
 *   1.  Coincidencia normal de hash → MATCH.
 *   2.  Discrepancia sin rectificación → HASH_MISMATCH (bloqueante).
 *   3.  Rectificación válida → MATCH_RECONCILED.
 *   4.  Hash corregido incorrecto → RECONCILIATION_INVALID.
 *   5.  Rectificación que referencia fila inexistente → huérfana (bloqueante).
 *   6.  Versión o archivo incorrecto → RECONCILIATION_INVALID.
 *   7.  Rectificación sin autorización → RECONCILIATION_INVALID.
 *   10. Duplicación (dos raíces) → RECONCILIATION_INVALID.
 *   11. Sustitución encadenada → MATCH_RECONCILED trazando la cadena.
 *   12. Archivo histórico desconocido → FILE_UNKNOWN (los 7 FICHERO_
 *       DESCONOCIDO históricos NO se convierten en MATCH ni en errores nuevos).
 *   13. Manipulación de la evidencia (stored ≠ valor real) → RECONCILIATION_INVALID.
 *   14. Manipulación de la autorización (alcance distinto) → RECONCILIATION_INVALID.
 *   (8/9 UPDATE-DELETE bloqueados y 15 fila original intacta: batería BD.)
 */
import { describe, it, expect } from 'vitest';
import {
  STATES,
  BLOCKING_STATES,
  buildCanonicalIndex,
  resolveCanonicalFile,
  classifyRow,
  classifyLedger,
} from '../../../scripts/ops/ledger-sync-check-logic.mjs';

// ── Fixtures ────────────────────────────────────────────────────────────────
const FILE = 'supabase/migrations/20261201120000_vales_salida_editar_revision.sql';
const FILENAME = '20261201120000_vales_salida_editar_revision.sql';
const VERSION = '20261201120000';
const SHA_REAL = 'efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686'; // hash del archivo canónico
const SHA_MAL_REGISTRADO = 'efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b'; // transcripción errónea (fila 104)

const row104 = {
  id: 104, version: VERSION, file: FILE, status: 'applied', sha256: SHA_MAL_REGISTRADO,
};

// Índice canónico mínimo: el archivo existe en el repo con SHA_REAL.
const canon = {
  files: [{ version: VERSION, file: FILE, sha: SHA_REAL }],
  byPath: new Map([[FILE, { name: FILENAME, sha: SHA_REAL }]]),
  byBasename: new Map([[FILENAME, { name: FILENAME, sha: SHA_REAL }]]),
  byVersion: new Map([[VERSION, { name: FILENAME, sha: SHA_REAL }]]),
};

const authValida = {
  authorization_ref: 'RECTAUTH-20261215-104-1',
  target_ledger_row_id: 104,
  target_version: VERSION,
  target_stored_sha256: SHA_MAL_REGISTRADO,
  owner_statement: 'AUTORIZO RECTIFICAR HASH LEDGER FILA 104',
};

const rectValida = {
  id: 1,
  authorization_ref: 'RECTAUTH-20261215-104-1',
  ledger_row_id: 104,
  version: VERSION,
  file: FILE,
  stored_sha256: SHA_MAL_REGISTRADO,
  corrected_sha256: SHA_REAL,
  supersedes: null,
  rectified_by: 'owner_authorized:ledger-rectification',
};

// ── Estados del control de hashes ───────────────────────────────────────────
describe('ledger-sync-check · estados del control de hashes', () => {
  it('1. coincidencia normal de hash → MATCH', () => {
    const res = classifyRow({ ...row104, sha256: SHA_REAL }, canon, [], new Map());
    expect(res.state).toBe(STATES.MATCH);
  });

  it('2. discrepancia sin rectificación → HASH_MISMATCH (bloqueante)', () => {
    const res = classifyRow(row104, canon, [], new Map());
    expect(res.state).toBe(STATES.HASH_MISMATCH);
    expect(BLOCKING_STATES).toContain(STATES.HASH_MISMATCH);
  });

  it('3. rectificación válida y autorizada → MATCH_RECONCILED', () => {
    const auths = new Map([[authValida.authorization_ref, authValida]]);
    const res = classifyRow(row104, canon, [rectValida], auths);
    expect(res.state).toBe(STATES.MATCH_RECONCILED);
    expect(res.chain).toHaveLength(1);
    expect(res.chain![0].corrected_sha256).toBe(SHA_REAL);
  });

  it('4. hash corregido incorrecto → RECONCILIATION_INVALID (no reconcilia)', () => {
    const auths = new Map([[authValida.authorization_ref, authValida]]);
    const otra = { ...rectValida, corrected_sha256: 'f'.repeat(64) };
    const res = classifyRow(row104, canon, [otra], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('5. rectificación huérfana (fila inexistente) → bloqueante en classifyLedger', () => {
    const { rows, orphans } = classifyLedger(
      [row104],
      canon,
      [{ ...rectValida, ledger_row_id: 999 }],
      [{ ...authValida, target_ledger_row_id: 999 }],
    );
    expect(orphans).toHaveLength(1); // referencia fila 999 inexistente
    expect(rows[0].state).toBe(STATES.HASH_MISMATCH); // sin rectificación para la 104
  });

  it('6a. versión incorrecta en la rectificación → RECONCILIATION_INVALID', () => {
    const auths = new Map([[authValida.authorization_ref, authValida]]);
    const res = classifyRow(row104, canon, [{ ...rectValida, version: '20269999000000' }], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('6b. archivo incorrecto en la rectificación → RECONCILIATION_INVALID', () => {
    const auths = new Map([[authValida.authorization_ref, authValida]]);
    const res = classifyRow(row104, canon, [{ ...rectValida, file: 'supabase/migrations/otro.sql' }], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('7. rectificación sin autorización viva → RECONCILIATION_INVALID', () => {
    const res = classifyRow(row104, canon, [rectValida], new Map());
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('10. duplicación: dos rectificaciones raíz → RECONCILIATION_INVALID (ambigüedad)', () => {
    const auths = new Map([
      [authValida.authorization_ref, authValida],
      ['RECTAUTH-20261215-104-2', { ...authValida, authorization_ref: 'RECTAUTH-20261215-104-2' }],
    ]);
    const res = classifyRow(row104, canon, [
      rectValida,
      { ...rectValida, id: 2, authorization_ref: 'RECTAUTH-20261215-104-2' },
    ], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('11a. sustitución: cadena raíz→cabeza válida → MATCH_RECONCILED (traza completa)', () => {
    const auth2 = { ...authValida, authorization_ref: 'RECTAUTH-20261215-104-2' };
    const auths = new Map([
      [authValida.authorization_ref, authValida],
      [auth2.authorization_ref, auth2],
    ]);
    const r1 = { ...rectValida, corrected_sha256: 'a'.repeat(64) }; // errónea (se sustituye)
    const r2 = { ...rectValida, id: 2, authorization_ref: auth2.authorization_ref, supersedes: 1 };
    const res = classifyRow(row104, canon, [r1, r2], auths);
    expect(res.state).toBe(STATES.MATCH_RECONCILED);
    expect(res.chain).toHaveLength(2);
    expect(res.chain![1].id).toBe(2); // la cabeza es la sustituta
  });

  it('11b. sustitución con bifurcación (dos sucesores) → RECONCILIATION_INVALID', () => {
    const auths = new Map([
      [authValida.authorization_ref, authValida],
      ['A2', { ...authValida, authorization_ref: 'A2' }],
      ['A3', { ...authValida, authorization_ref: 'A3' }],
    ]);
    const res = classifyRow(row104, canon, [
      rectValida,
      { ...rectValida, id: 2, authorization_ref: 'A2', supersedes: 1 },
      { ...rectValida, id: 3, authorization_ref: 'A3', supersedes: 1 },
    ], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('11c. sustitución que NO corrige el hash (cabeza sigue mal) → RECONCILIATION_INVALID', () => {
    const auths = new Map([
      [authValida.authorization_ref, authValida],
      ['A2', { ...authValida, authorization_ref: 'A2' }],
    ]);
    const res = classifyRow(row104, canon, [
      rectValida,
      { ...rectValida, id: 2, authorization_ref: 'A2', supersedes: 1, corrected_sha256: 'b'.repeat(64) },
    ], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('12. archivo canónico no disponible → FILE_UNKNOWN (sin falsa aceptación)', () => {
    const canonVacio = { files: [], byPath: new Map(), byBasename: new Map(), byVersion: new Map() };
    const res = classifyRow({ ...row104, file: 'supabase/migrations/20261121130000_cp_log_unification_master_visibility.sql' }, canonVacio, [], new Map());
    expect(res.state).toBe(STATES.FILE_UNKNOWN);
    // FILE_UNKNOWN no es bloqueante en el control de hashes por sí mismo: la
    // sección FICHERO_DESCONOCIDO histórica (7 filas) es la que lo reporta y
    // bloquea, conservando su identidad — este estado NUNCA se convierte en
    // MATCH por una anotación.
    expect(BLOCKING_STATES).not.toContain(STATES.FILE_UNKNOWN);
  });

  it('13. manipulación de la evidencia: stored declarado ≠ valor real de la fila → RECONCILIATION_INVALID', () => {
    const authOtroStored = { ...authValida, target_stored_sha256: 'c'.repeat(64) };
    const auths = new Map([[authOtroStored.authorization_ref, authOtroStored]]);
    const res = classifyRow(row104, canon, [{ ...rectValida, stored_sha256: 'c'.repeat(64) }], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('14. manipulación de la autorización: alcance distinto → RECONCILIATION_INVALID', () => {
    const authOtraFila = { ...authValida, target_ledger_row_id: 999 };
    const auths = new Map([[authOtraFila.authorization_ref, authOtraFila]]);
    const res = classifyRow(row104, canon, [rectValida], auths);
    expect(res.state).toBe(STATES.RECONCILIATION_INVALID);
  });

  it('la fila baseline y las reconstruidas históricas no se hash-comparan (conservan su tratamiento)', () => {
    expect(classifyRow({ ...row104, version: 'BASELINE-2026-11-06' }, canon, [], new Map()).state).toBeNull();
    expect(classifyRow({ ...row104, status: 'reconstructed_historical' }, canon, [], new Map()).state).toBeNull();
  });
});

// ── Resolución de archivo canónico ──────────────────────────────────────────
describe('ledger-sync-check · resolución de archivo canónico', () => {
  it('resuelve por ruta exacta declarada, por versión y por basename (en ese orden)', () => {
    // 1. ruta exacta declarada por la fila
    expect(resolveCanonicalFile(row104, canon)?.how).toBe('row.file');
    // 2. la ruta no existe pero la versión (14 dígitos) sí
    expect(resolveCanonicalFile({ ...row104, file: 'supabase/migrations/noexiste.sql' }, canon)?.how).toBe('version');
    // 3. ni ruta ni versión: basename declarado por la fila (filas de regularización)
    expect(resolveCanonicalFile({ ...row104, version: '2026120112000', file: FILENAME }, {
      ...canon, byVersion: new Map(),
    })?.how).toBe('basename');
    // 4. nada → null (FILE_UNKNOWN)
    expect(resolveCanonicalFile({ ...row104, file: 'noexiste.sql', version: '2026120112000' }, {
      ...canon, byVersion: new Map(), byBasename: new Map(),
    })).toBeNull();
  });

  it('buildCanonicalIndex calcula el sha256 de los bytes crudos (mismo valor que sha256sum)', () => {
    // El archivo real de la fila 104 existe en el repo del propio worktree.
    const idx = buildCanonicalIndex(`${process.cwd()}/supabase/migrations`);
    const f = idx.byVersion.get(VERSION);
    expect(f?.sha).toBe(SHA_REAL);
  });
});
