/**
 * ledger-sync-check-logic.mjs — ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001
 * ─────────────────────────────────────────────────────────────────────────
 * Lógica PURA (sin I/O) del control de sincronización libro ↔ repositorio y
 * del contrato de rectificaciones de hash del ledger. La extraemos a módulo
 * para poder probarla unitariamente (src/__tests__/ops/ledger-sync-check-
 * states.test.ts) sin tocar producción. El CLI es scripts/ops/ledger-sync-
 * check.mjs.
 *
 * Estados diferenciados por fila 'applied' del ledger (misión §5):
 *   MATCH                 — archivo canónico y hash del ledger coinciden.
 *   MATCH_RECONCILED      — discrepancia con UNA rectificación válida y
 *                           autorizada (cadena lineal íntegra, stored ==
 *                           valor real de la fila, corrected == sha256 del
 *                           archivo canónico).
 *   HASH_MISMATCH         — discrepancia real sin rectificación.
 *   FILE_UNKNOWN          — archivo canónico no disponible (mantenido por el
 *                           comprobador como FICHERO_DESCONOCIDO histórico).
 *   RECONCILIATION_INVALID— evidencia, autorización o encadenamiento inválido:
 *                           cadena múltiple/ramificada, rectificación que no
 *                           declara el hash realmente almacenado, autorización
 *                           ausente o de alcance distinto, hash corregido que
 *                           NO coincide con el archivo canónico.
 *
 * Principio fail-closed: toda discrepancia que no pase el contrato COMPLETO
 * es bloqueante (HASH_MISMATCH o RECONCILIATION_INVALID), nunca silenciosa.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const STATES = Object.freeze({
  MATCH: 'MATCH',
  MATCH_RECONCILED: 'MATCH_RECONCILED',
  HASH_MISMATCH: 'HASH_MISMATCH',
  FILE_UNKNOWN: 'FILE_UNKNOWN',
  RECONCILIATION_INVALID: 'RECONCILIATION_INVALID',
});

/** Estados bloqueantes (el gate sigue fail-closed ante discrepancias sin resolver). */
export const BLOCKING_STATES = Object.freeze([
  STATES.HASH_MISMATCH,
  STATES.RECONCILIATION_INVALID,
]);

/**
 * Construye el índice de archivos canónicos: lista plana + índices por ruta
 * exacta, por basename y por versión (14 dígitos). El hash se calcula sobre
 * los BYTES crudos del archivo (sin normalizar CRLF/LF, espacios ni encoding).
 */
export function buildCanonicalIndex(migDir) {
  const names = readdirSync(migDir).filter((f) => f.endsWith('.sql'));
  const files = [];
  const byPath = new Map();
  const byBasename = new Map();
  const byVersion = new Map();
  for (const name of names) {
    const sha = createHash('sha256').update(readFileSync(join(migDir, name))).digest('hex');
    const path = `supabase/migrations/${name}`;
    files.push({ version: /^\d{14}/.test(name) ? name.slice(0, 14) : null, file: path, sha });
    byPath.set(path, { name, sha });
    byBasename.set(name, { name, sha });
    if (/^\d{14}/.test(name)) byVersion.set(name.slice(0, 14), { name, sha });
  }
  return { files, byPath, byBasename, byVersion };
}

/**
 * Resuelve el archivo canónico de una fila del ledger:
 *   1. la ruta EXACTA declarada por la propia fila (row.file);
 *   2. el archivo cuya versión (14 dígitos) sea row.version;
 *   3. el basename declarado por la fila (filas de regularización histórica).
 * Devuelve { how, file, sha } o null (archivo canónico no disponible).
 */
export function resolveCanonicalFile(row, canon) {
  if (row.file && canon.byPath.has(row.file)) {
    const { name, sha } = canon.byPath.get(row.file);
    return { how: 'row.file', file: `supabase/migrations/${name}`, sha };
  }
  if (/^\d{14}$/.test(row.version) && canon.byVersion.has(row.version)) {
    const { name, sha } = canon.byVersion.get(row.version);
    return { how: 'version', file: `supabase/migrations/${name}`, sha };
  }
  const base = (row.file || '').split('/').pop();
  if (base && canon.byBasename.has(base)) {
    const { name, sha } = canon.byBasename.get(base);
    return { how: 'basename', file: `supabase/migrations/${name}`, sha };
  }
  return null;
}

/**
 * Valida el contrato COMPLETO de rectificaciones de una fila con discrepancia.
 * No basta con que exista una fila de anotación: se exige toda la cadena de
 * evidencias (misión §5: «Debe validar el contrato completo de rectificación»).
 *
 * rectsByRow: rectificaciones de esta fila (array de objetos con id,
 *   authorization_ref, ledger_row_id, version, file, stored_sha256,
 *   corrected_sha256, supersedes, rectified_by).
 * authByRef: Map authorization_ref → autorización (target_ledger_row_id,
 *   target_version, target_stored_sha256, owner_statement).
 *
 * Devuelve { state, detail, chain } donde chain es la cadena ordenada
 * raíz→cabeza cuando la validación llega a terminarse.
 */
export function validateRectificationChain(row, canonSha, rectsByRow, authByRef) {
  if (!rectsByRow || rectsByRow.length === 0) {
    return { state: STATES.HASH_MISMATCH, detail: 'discrepancia real sin rectificación', chain: [] };
  }

  // Cadena única: exactamente una raíz (sin supersedes). Dos raíces = ambigüedad.
  const roots = rectsByRow.filter((r) => r.supersedes === null || r.supersedes === undefined);
  if (roots.length === 0) {
    return { state: STATES.RECONCILIATION_INVALID, detail: 'cadena sin raíz (¿orfanato de supersedes?)', chain: [] };
  }
  if (roots.length > 1) {
    return { state: STATES.RECONCILIATION_INVALID, detail: `${roots.length} rectificaciones raíz (ambigüedad)`, chain: [] };
  }

  // Recorrido lineal raíz → cabeza con detección de ciclos y enlaces sueltos.
  const byId = new Map(rectsByRow.map((r) => [r.id, r]));
  const chain = [roots[0]];
  const seen = new Set([roots[0].id]);
  for (;;) {
    const head = chain[chain.length - 1];
    const next = rectsByRow.find((r) => r.supersedes === head.id);
    if (!next) break;
    if (seen.has(next.id)) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `ciclo en la cadena (rectificación ${next.id})`, chain };
    }
    // bifurcación (dos sucesores del mismo enlace) = ambigüedad
    const successors = rectsByRow.filter((r) => r.supersedes === head.id);
    if (successors.length > 1) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `bifurcación tras la rectificación ${head.id}`, chain };
    }
    seen.add(next.id);
    chain.push(next);
  }

  // Cada enlace de la cadena debe estar íntegro: declara la versión y el
  // archivo de la fila original, el hash REALMENTE almacenado hoy y una
  // autorización expresa viva con alcance exacto.
  for (const link of chain) {
    if (link.ledger_row_id !== row.id) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `rectificación ${link.id} referencia otra fila del ledger (${link.ledger_row_id} ≠ ${row.id})`, chain };
    }
    if (link.version !== row.version || link.file !== row.file) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `rectificación ${link.id} declara versión/archivo distintos de la fila original`, chain };
    }
    if (link.stored_sha256 !== row.sha256) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `rectificación ${link.id} declara un hash original que NO es el almacenado hoy en la fila`, chain };
    }
    const auth = authByRef.get(link.authorization_ref);
    if (!auth) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `rectificación ${link.id} sin autorización viva (${link.authorization_ref})`, chain };
    }
    if (auth.target_ledger_row_id !== row.id
        || auth.target_version !== row.version
        || auth.target_stored_sha256 !== link.stored_sha256) {
      return { state: STATES.RECONCILIATION_INVALID, detail: `autorización ${link.authorization_ref} de alcance distinto al declarado por la rectificación ${link.id}`, chain };
    }
  }

  // La CABEZA de la cadena declara el hash corregido: debe coincidir con el
  // sha256 de los BYTES del archivo canónico (misión §5.6). Una rectificación
  // que "corrija" hacia otro valor NO reconcilia nada — es inválida.
  const head = chain[chain.length - 1];
  if (head.corrected_sha256 !== canonSha) {
    return { state: STATES.RECONCILIATION_INVALID, detail: `hash corregido de la cabeza (id ${head.id}) NO coincide con el archivo canónico`, chain };
  }

  return { state: STATES.MATCH_RECONCILED, detail: `rectificada por cadena de ${chain.length} enlace(s), cabeza id ${head.id} (${head.rectified_by})`, chain };
}

/**
 * Clasifica UNA fila del ledger (solo se hash-comparan las 'applied'; el
 * baseline y las reconstrucciones históricas conservan su tratamiento previo).
 */
export function classifyRow(row, canon, rectsByRow, authByRef) {
  if (row.status !== 'applied' || (row.version || '').startsWith('BASELINE')) {
    return { state: null, detail: 'sin comparación de hash (no es fila applied)' };
  }
  const canonFile = resolveCanonicalFile(row, canon);
  if (!canonFile) {
    return { state: STATES.FILE_UNKNOWN, detail: 'archivo canónico no disponible', canonFile: null };
  }
  if (canonFile.sha === row.sha256) {
    return { state: STATES.MATCH, detail: '', canonFile };
  }
  const rec = validateRectificationChain(row, canonFile.sha, rectsByRow, authByRef);
  return { state: rec.state, detail: rec.detail, canonFile, chain: rec.chain };
}

/**
 * Clasifica todas las filas applied y detecta evidencias huérfanas
 * (rectificaciones que referencian filas inexistentes del ledger — imposible
 * por FK, pero el comprobador re-verifica en defensa profunda).
 */
export function classifyLedger(ledgerRows, canon, rectifications, authorizations) {
  const authByRef = new Map(authorizations.map((a) => [a.authorization_ref, a]));
  const rectsByRowId = new Map();
  for (const r of rectifications) {
    if (!rectsByRowId.has(r.ledger_row_id)) rectsByRowId.set(r.ledger_row_id, []);
    rectsByRowId.get(r.ledger_row_id).push(r);
  }
  const ledgerIds = new Set(ledgerRows.map((r) => r.id));
  const rows = [];
  for (const row of ledgerRows) {
    const res = classifyRow(row, canon, rectsByRowId.get(row.id) ?? [], authByRef);
    rows.push({ row, ...res });
  }
  const orphans = rectifications.filter((r) => !ledgerIds.has(r.ledger_row_id));
  return { rows, orphans };
}
