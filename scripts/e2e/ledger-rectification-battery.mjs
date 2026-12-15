// scripts/e2e/ledger-rectification-battery.mjs — ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 §6
// Batería REAL del mecanismo de rectificación de hashes del ledger contra la
// BD E2E AISLADA (CostproE2E, REF fijado fail-closed).
// ============================================================================
// MECANISMO (patrón cp-cycle5-s11g-ledger-battery): UNA llamada
// multi-sentencia BEGIN…ROLLBACK — el ROLLBACK garantiza cero residuos, y la
// verificación de residuos se hace en una llamada posterior independiente.
// Aislamiento: equivalente SQL del guard e2e/fixtures/assert-isolated-db de
// CP-INFRA-011 — la centinela public.e2e_is_isolated_db() se verifica DENTRO
// de la propia transacción y el REF está fijado fail-closed a CostproE2E.
//
// ESTRUCTURA (3 llamadas de la fase A + fase B):
//   PRE    — snapshot de estado (SELECT puro): censo del ledger por status y
//            presencia/conteo de las tablas de rectificación.
//   BATERÍA— transacción BEGIN…ROLLBACK:
//   GUARD  — centinela public.e2e_is_isolated_db() DENTRO de la transacción.
//   MIG    — aplica 20261215120000_ledger_hash_rectification_registry.sql
//            (2 tablas + 4 triggers + RLS + índices únicos, fail-closed).
//   FIXTURE— inserta UNA fila 'applied' de ledger con hash mal transcrito
//            (análogo controlado de la fila 104) y la snapshotéa byte a byte.
//   T1..T15— batería de la misión §6 (cara de BASE DE DATOS):
//     T2  discrepancia sin rectificación → 0 rectificaciones, fila intacta.
//     T5  rectificación a fila inexistente        → ERR_RECT_LEDGER_ROW_UNKNOWN.
//     T6  versión incorrecta                       → ERR_RECT_VERSION_MISMATCH.
//     T6b archivo incorrecto                      → ERR_RECT_FILE_MISMATCH.
//     T7  sin autorización                         → ERR_RECT_UNAUTHORIZED.
//     T4b corrected == stored                      → CHECK 23514 (no corrige).
//     T4c autorización con hash/versión/fila mal  → ERR_AUTH_* (fail-closed).
//     T3  autorización + rectificación VÁLIDAS      → INSERT OK (1 raíz).
//     T10 duplicación (segunda raíz)               → ERR_RECT_DUPLICATE_ROOT.
//     T14 autorización reutilizada                 → 23505 (un solo uso).
//     T11 sustitución supersedes                   → OK, cadena trazable y
//         append-only (r1 intacta + r2 cabeza).
//     T8  UPDATE evidencia (rectificación)         → 55006 SOLO-ADICIÓN.
//     T9  DELETE evidencia (rectificación)         → 55006 SOLO-ADICIÓN.
//     T13 UPDATE/DELETE autorización               → 55006 SOLO-ADICIÓN.
//     T15 fila original del ledger BYTE A BYTE intacta tras toda la batería.
//   RESTORE— verificación de 0 residuos EN LLAMADA INDEPENDIENTE (las tablas
//            TEMP no sobreviven al ROLLBACK de la transacción que las creó).
//   (T1 coincidencia y T12 FILE_UNKNOWN son cara de COMPROBADOR: cubiertos
//    por src/__tests__/ops/ledger-sync-check-states.test.ts; T4 hash
//    corregido ≠ archivo canónico también es cara de comprobador — la BD no
//    puede leer el repo; el CHECK T4b garantiza que corrected ≠ stored.)
//
// FASE B (concurrencia real, esquema desechable battery_ledger_rect_conc):
//   dos llamadas PARALELAS (cada una transacción implícita única §10.2) que
//   compiten por insertar la MISMA rectificación raíz → exactamente UNA gana
//   (índice único parcial), la perdedora aborta ÍNTEGRAMENTE (cero escrituras
//   parciales, verificado) → DROP SCHEMA … CASCADE (cero residuos).
// Evidencia: audit-evidence/ledger-hash-rectification-20261215/battery-result.json
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — FALLA CERRADA
const env = {};
for (const line of readFileSync(`${ROOT}.env`, 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const token = env.E2E_SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN;
if (!token) { console.error('FATAL: token ausente'); process.exit(1); }

const MIG = `${ROOT}supabase/migrations/20261215120000_ledger_hash_rectification_registry.sql`;
const OUT = `${ROOT}audit-evidence/ledger-hash-rectification-20261215`;
mkdirSync(OUT, { recursive: true });

// Se aplican solo las sentencias (sin su BEGIN/COMMIT interno) dentro de la
// transacción de la batería — el ROLLBACK externo garantiza cero residuos.
const M = readFileSync(MIG, 'utf8')
  .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '').trim();

const STORED_MAL = 'ab'.repeat(32);   // hash erróneo transcrito (análogo fila 104)
const CORRECTO = 'cd'.repeat(32);     // hash corregido (válido)
const CORRECTO2 = 'ef'.repeat(32);    // hash corregido de la sustitución
const FIX_VERSION = '20990101000000';
const FIX_FILE = `supabase/migrations/${FIX_VERSION}_ledger_rect_battery_fixture.sql`;

// ── Utilidades de consulta ──────────────────────────────────────────────────
async function api(script) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: script }),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}
function rowsOf(r) { try { return JSON.parse(r.text); } catch { return []; } }

// ── PRE: snapshot de estado (SELECT puro, sin transacción) ──────────────────
const preLedger = await api(`SELECT status, count(*)::int AS n FROM production_migration_ledger GROUP BY status ORDER BY status`);
const preRect = await api(`SELECT to_regclass('public.production_migration_ledger_rectifications') IS NOT NULL AS existe,
  CASE WHEN to_regclass('public.production_migration_ledger_rectifications') IS NULL THEN -1
       ELSE (SELECT count(*)::int FROM public.production_migration_ledger_rectifications) END AS n`);
if (!preLedger.ok) { console.error('FATAL PRE:', preLedger.text.slice(0, 300)); process.exit(1); }
const preLedgerMap = Object.fromEntries(rowsOf(preLedger).map((r) => [r.status, r.n]));
const preRectN = rowsOf(preRect)[0]?.n ?? -1;
console.log(`[PRE] ledger por status: ${JSON.stringify(preLedgerMap)} · rectificaciones preexistentes: ${preRectN}`);

// ── Batería transaccional (BEGIN…ROLLBACK) ───────────────────────────────────
const sqlA = `
DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ MIG — migración completa (tablas + triggers + RLS + índices) ══════════
${M}

-- ═══ POST-MIG — mecanismo vivo: >=4 triggers, RLS ×2 ══════════════════════
DO $postmig$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE c.relname IN ('production_migration_ledger_rectifications','production_migration_ledger_rectification_authorizations')
     AND NOT t.tgisinternal;
  IF v < 4 THEN RAISE EXCEPTION 'POST-MIG FAILED: % triggers (esperados >=4)', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='production_migration_ledger_rectifications' AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='production_migration_ledger_rectification_authorizations' AND relrowsecurity) THEN
    RAISE EXCEPTION 'POST-MIG FAILED: RLS ausente en alguna tabla'; END IF;
END $postmig$;

-- ═══ FIXTURE — fila 'applied' con hash mal transcrito (análogo fila 104) ═══
CREATE TEMP TABLE bat_fixture (
  id bigint, version text, file text, sha256 text, applied_at timestamptz,
  mechanism text, evidence text, applied_by text, status text, notes text);
DO $fix$
DECLARE r record;
BEGIN
  INSERT INTO production_migration_ledger
    (version, file, sha256, mechanism, evidence, applied_by, status, notes)
  VALUES ('${FIX_VERSION}', '${FIX_FILE}', '${STORED_MAL}', 'battery',
          'audit-evidence/ledger-hash-rectification-20261215/', 'battery:ledger-rectification',
          'applied', 'FIXTURE de batería — análogo controlado de la fila 104 (hash mal transcrito)')
  RETURNING * INTO r;
  INSERT INTO bat_fixture VALUES (r.id, r.version, r.file, r.sha256, r.applied_at,
    r.mechanism, r.evidence, r.applied_by, r.status, r.notes);
END $fix$;

-- ═══ T2 — discrepancia sin rectificación: 0 rectificaciones; fila intacta ══
DO $t2$
DECLARE v int; v_sha text;
BEGIN
  SELECT count(*) INTO v FROM public.production_migration_ledger_rectifications
   WHERE ledger_row_id = (SELECT id FROM bat_fixture);
  IF v <> 0 THEN RAISE EXCEPTION 'T2 FAILED: % rectificaciones inesperadas (esperado 0)', v; END IF;
  SELECT sha256 INTO v_sha FROM production_migration_ledger WHERE id = (SELECT id FROM bat_fixture);
  IF v_sha <> '${STORED_MAL}' THEN RAISE EXCEPTION 'T2 FAILED: el hash de la fila cambió'; END IF;
END $t2$;

-- ═══ T5 — rectificación a fila INEXISTENTE → rechazada ═════════════════════
DO $t5$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    VALUES ('RECTAUTH-BAT-NOPE', 999999, '${FIX_VERSION}', '${FIX_FILE}',
            '${STORED_MAL}', '${CORRECTO}', 'battery T5', 'battery', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_err IS NULL OR position('ERR_RECT_LEDGER_ROW_UNKNOWN' in v_err) = 0 THEN
    RAISE EXCEPTION 'T5 FAILED: esperaba ERR_RECT_LEDGER_ROW_UNKNOWN, obtuve [%] (%)', coalesce(v_err,'SIN ERROR'), coalesce(v_state,'');
  END IF;
END $t5$;

-- ═══ T6 — versión incorrecta → rechazada ═══════════════════════════════════
DO $t6$
DECLARE v_err text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    VALUES ('RECTAUTH-BAT-NOPE', (SELECT id FROM bat_fixture), '20991231000000', '${FIX_FILE}',
            '${STORED_MAL}', '${CORRECTO}', 'battery T6', 'battery', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_RECT_VERSION_MISMATCH' in v_err) = 0 THEN
    RAISE EXCEPTION 'T6 FAILED: esperaba ERR_RECT_VERSION_MISMATCH, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t6$;

-- ═══ T6b — archivo incorrecto → rechazada ══════════════════════════════════
DO $t6b$
DECLARE v_err text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    VALUES ('RECTAUTH-BAT-NOPE', (SELECT id FROM bat_fixture), '${FIX_VERSION}', 'supabase/migrations/otro_archivo.sql',
            '${STORED_MAL}', '${CORRECTO}', 'battery T6b', 'battery', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_RECT_FILE_MISMATCH' in v_err) = 0 THEN
    RAISE EXCEPTION 'T6b FAILED: esperaba ERR_RECT_FILE_MISMATCH, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t6b$;

-- ═══ T7 — SIN autorización → rechazada ═════════════════════════════════════
DO $t7$
DECLARE v_err text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    VALUES ('RECTAUTH-BAT-INEXISTENTE', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
            '${STORED_MAL}', '${CORRECTO}', 'battery T7', 'battery', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_RECT_UNAUTHORIZED' in v_err) = 0 THEN
    RAISE EXCEPTION 'T7 FAILED: esperaba ERR_RECT_UNAUTHORIZED, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t7$;

-- ═══ T4b — corrected == stored → CHECK (una rectificación que no corrige) ══
-- (usa autorización VÁLIDA: el trigger de autorización dispara ANTES que el
--  CHECK, así el caso aísla exactamente la regla corrected <> stored)
DO $t4b$
DECLARE v_err text;
BEGIN
  INSERT INTO public.production_migration_ledger_rectification_authorizations
    (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by)
  VALUES ('RECTAUTH-BAT-T4B', 'battery (corrected == stored)', 'battery',
          (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${STORED_MAL}', 'battery');
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    VALUES ('RECTAUTH-BAT-T4B', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
            '${STORED_MAL}', '${STORED_MAL}', 'battery T4b', 'battery', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('rectifications_corrected_differs' in v_err) = 0 THEN
    RAISE EXCEPTION 'T4b FAILED: esperaba CHECK rectifications_corrected_differs, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t4b$;

-- ═══ T4c — autorización con alcance erróneo → fail-closed temprano ═════════
DO $t4c$
DECLARE v_err text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectification_authorizations
      (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by)
    VALUES ('RECTAUTH-BAT-BAD-HASH', 'battery (hash erróneo)', 'battery',
            (SELECT id FROM bat_fixture), '${FIX_VERSION}', 'ff' || repeat('00', 31), 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_AUTH_STORED_HASH_MISMATCH' in v_err) = 0 THEN
    RAISE EXCEPTION 'T4c-1 FAILED: esperaba ERR_AUTH_STORED_HASH_MISMATCH, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
  BEGIN
    INSERT INTO public.production_migration_ledger_rectification_authorizations
      (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by)
    VALUES ('RECTAUTH-BAT-BAD-VER', 'battery (versión errónea)', 'battery',
            (SELECT id FROM bat_fixture), '20991231000000', '${STORED_MAL}', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_AUTH_VERSION_MISMATCH' in v_err) = 0 THEN
    RAISE EXCEPTION 'T4c-2 FAILED: esperaba ERR_AUTH_VERSION_MISMATCH, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
  BEGIN
    INSERT INTO public.production_migration_ledger_rectification_authorizations
      (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by)
    VALUES ('RECTAUTH-BAT-BAD-ROW', 'battery (fila inexistente)', 'battery',
            999999, '${FIX_VERSION}', '${STORED_MAL}', 'battery');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_AUTH_LEDGER_ROW_UNKNOWN' in v_err) = 0 THEN
    RAISE EXCEPTION 'T4c-3 FAILED: esperaba ERR_AUTH_LEDGER_ROW_UNKNOWN, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t4c$;

-- ═══ T3 — autorización válida + rectificación válida → aceptada ═══════════
INSERT INTO public.production_migration_ledger_rectification_authorizations
  (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by, notes)
SELECT 'RECTAUTH-BAT-1', 'BATTERY: autorización simulada del propietario para T3', 'battery',
       (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${STORED_MAL}', 'battery',
       'rectifica el hash mal transcrito del fixture';

INSERT INTO public.production_migration_ledger_rectifications
  (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
SELECT 'RECTAUTH-BAT-1', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
       '${STORED_MAL}', '${CORRECTO}',
       'BATTERY T3: error de transcripción (análogo fila 104) — hash corregido = archivo canónico',
       'audit-evidence/ledger-hash-rectification-20261215/battery-result.json',
       'battery:ledger-rectification';

DO $t3$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM public.production_migration_ledger_rectifications
   WHERE ledger_row_id = (SELECT id FROM bat_fixture);
  IF v <> 1 THEN RAISE EXCEPTION 'T3 FAILED: % rectificaciones (esperado 1)', v; END IF;
END $t3$;

-- ═══ T10 — duplicación (segunda raíz) → bloqueada ══════════════════════════
DO $t10$
DECLARE v_err text;
BEGIN
  INSERT INTO public.production_migration_ledger_rectification_authorizations
    (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by)
  VALUES ('RECTAUTH-BAT-DUP', 'battery (intento duplicado)', 'battery',
          (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${STORED_MAL}', 'battery');
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by)
    SELECT 'RECTAUTH-BAT-DUP', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
           '${STORED_MAL}', '${CORRECTO}', 'battery T10', 'battery', 'battery';
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('ERR_RECT_DUPLICATE_ROOT' in v_err) = 0 THEN
    RAISE EXCEPTION 'T10 FAILED: esperaba ERR_RECT_DUPLICATE_ROOT, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t10$;

-- ═══ T14 — reutilización de la autorización → bloqueada (un solo uso) ══════
DO $t14$
DECLARE v_err text;
BEGIN
  BEGIN
    INSERT INTO public.production_migration_ledger_rectifications
      (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by, supersedes)
    SELECT 'RECTAUTH-BAT-1', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
           '${STORED_MAL}', '${CORRECTO2}', 'battery T14 (reuso)', 'battery', 'battery',
           (SELECT id FROM public.production_migration_ledger_rectifications WHERE ledger_row_id = (SELECT id FROM bat_fixture) LIMIT 1);
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR (position('rectifications_authorization_uidx' in v_err) = 0 AND position('duplicate key' in v_err) = 0) THEN
    RAISE EXCEPTION 'T14 FAILED: esperaba violación de unicidad de autorización, obtuve [%]', coalesce(v_err,'SIN ERROR');
  END IF;
END $t14$;

-- ═══ T11 — sustitución: fila NUEVA con supersedes (cadena trazable) ════════
INSERT INTO public.production_migration_ledger_rectification_authorizations
  (authorization_ref, owner_statement, authorized_via, target_ledger_row_id, target_version, target_stored_sha256, created_by, notes)
SELECT 'RECTAUTH-BAT-2', 'BATTERY: autorización simulada para la sustitución T11', 'battery',
       (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${STORED_MAL}', 'battery',
       'la primera rectificación declaró un hash corregido equivocado';

INSERT INTO public.production_migration_ledger_rectifications
  (authorization_ref, ledger_row_id, version, file, stored_sha256, corrected_sha256, reason, evidence, rectified_by, supersedes)
SELECT 'RECTAUTH-BAT-2', (SELECT id FROM bat_fixture), '${FIX_VERSION}', '${FIX_FILE}',
       '${STORED_MAL}', '${CORRECTO2}',
       'BATTERY T11: sustitución append-only de la rectificación previa (corregido definitivo)',
       'audit-evidence/ledger-hash-rectification-20261215/battery-result.json',
       'battery:ledger-rectification',
       (SELECT id FROM public.production_migration_ledger_rectifications
         WHERE ledger_row_id = (SELECT id FROM bat_fixture) AND supersedes IS NULL);

DO $t11$
DECLARE v_r1 record; v_r2 record;
BEGIN
  SELECT * INTO v_r1 FROM public.production_migration_ledger_rectifications
   WHERE ledger_row_id = (SELECT id FROM bat_fixture) AND supersedes IS NULL;
  SELECT * INTO v_r2 FROM public.production_migration_ledger_rectifications
   WHERE supersedes = v_r1.id;
  IF v_r2.id IS NULL THEN RAISE EXCEPTION 'T11 FAILED: no se encontró la rectificación sustituta'; END IF;
  IF v_r1.corrected_sha256 <> '${CORRECTO}' OR v_r1.stored_sha256 <> '${STORED_MAL}' THEN
    RAISE EXCEPTION 'T11 FAILED: la evidencia sustituida (r1) no conservó sus valores';
  END IF;
  IF v_r2.corrected_sha256 <> '${CORRECTO2}' OR v_r2.supersedes <> v_r1.id THEN
    RAISE EXCEPTION 'T11 FAILED: la sustituta no encadena correctamente'; END IF;
END $t11$;

-- ═══ T8 — UPDATE de una evidencia → bloqueado (55006) ══════════════════════
DO $t8$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    UPDATE public.production_migration_ledger_rectifications
       SET reason = 'manipulación' WHERE ledger_row_id = (SELECT id FROM bat_fixture);
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_state IS DISTINCT FROM '55006' THEN
    RAISE EXCEPTION 'T8 FAILED: esperaba SQLSTATE 55006, obtuve [%] (%)', coalesce(v_err,'SIN ERROR'), coalesce(v_state,'');
  END IF;
END $t8$;

-- ═══ T9 — DELETE de una evidencia → bloqueado (55006) ═══════════════════════
DO $t9$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    DELETE FROM public.production_migration_ledger_rectifications
     WHERE ledger_row_id = (SELECT id FROM bat_fixture);
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_state IS DISTINCT FROM '55006' THEN
    RAISE EXCEPTION 'T9 FAILED: esperaba SQLSTATE 55006, obtuve [%] (%)', coalesce(v_err,'SIN ERROR'), coalesce(v_state,'');
  END IF;
END $t9$;

-- ═══ T13 — UPDATE/DELETE de la AUTORIZACIÓN → bloqueados (55006) ═══════════
DO $t13$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    UPDATE public.production_migration_ledger_rectification_authorizations
       SET owner_statement = 'manipulación' WHERE authorization_ref = 'RECTAUTH-BAT-1';
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_state IS DISTINCT FROM '55006' THEN
    RAISE EXCEPTION 'T13-1 FAILED: UPDATE autorización, esperaba 55006, obtuve [%] (%)', coalesce(v_err,'SIN ERROR'), coalesce(v_state,'');
  END IF;
  BEGIN
    DELETE FROM public.production_migration_ledger_rectification_authorizations
     WHERE authorization_ref = 'RECTAUTH-BAT-1';
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_state IS DISTINCT FROM '55006' THEN
    RAISE EXCEPTION 'T13-2 FAILED: DELETE autorización, esperaba 55006, obtuve [%] (%)', coalesce(v_err,'SIN ERROR'), coalesce(v_state,'');
  END IF;
END $t13$;

-- ═══ T15 — la fila ORIGINAL del ledger quedó BYTE A BYTE intacta ═══════════
DO $t15$
DECLARE v_row record;
BEGIN
  SELECT * INTO v_row FROM production_migration_ledger WHERE id = (SELECT id FROM bat_fixture);
  IF v_row.version   <> (SELECT version   FROM bat_fixture)
  OR v_row.file      <> (SELECT file      FROM bat_fixture)
  OR v_row.sha256    <> (SELECT sha256    FROM bat_fixture)
  OR v_row.applied_at <> (SELECT applied_at FROM bat_fixture)
  OR v_row.mechanism <> (SELECT mechanism FROM bat_fixture)
  OR v_row.evidence  <> (SELECT evidence  FROM bat_fixture)
  OR v_row.applied_by<> (SELECT applied_by FROM bat_fixture)
  OR v_row.status    <> (SELECT status    FROM bat_fixture)
  OR v_row.notes     <> (SELECT notes     FROM bat_fixture) THEN
    RAISE EXCEPTION 'T15 FAILED: la fila original del ledger NO quedó byte a byte intacta';
  END IF;
  IF v_row.sha256 <> '${STORED_MAL}' THEN
    RAISE EXCEPTION 'T15 FAILED: el hash original fue alterado'; END IF;
END $t15$;

ROLLBACK;

SELECT 'LEDGER-RECTIFICATION-BATTERY-PASS' AS verdict;
`;

console.log('[fase A] batería transaccional BEGIN…ROLLBACK…');
const resA = await api(sqlA);
const faseA_ok = resA.ok && resA.text.includes('LEDGER-RECTIFICATION-BATTERY-PASS');
if (!resA.ok) console.log(resA.text.slice(0, 1200));
else console.log(resA.text.slice(0, 300));

// ── RESTORE: verificación de 0 residuos (llamada independiente) ─────────────
const postLedger = await api(`SELECT status, count(*)::int AS n FROM production_migration_ledger GROUP BY status ORDER BY status`);
const postRect = await api(`SELECT to_regclass('public.production_migration_ledger_rectifications') IS NOT NULL AS existe,
  CASE WHEN to_regclass('public.production_migration_ledger_rectifications') IS NULL THEN -1
       ELSE (SELECT count(*)::int FROM public.production_migration_ledger_rectifications) END AS n`);
const postFixture = await api(`SELECT count(*)::int AS n FROM production_migration_ledger WHERE version = '${FIX_VERSION}'`);
const postLedgerMap = Object.fromEntries(rowsOf(postLedger).map((r) => [r.status, r.n]));
const postRectRow = rowsOf(postRect)[0] ?? { existe: false, n: -1 };
const fixtureResiduo = rowsOf(postFixture)[0]?.n ?? 1;

const censoIgual = JSON.stringify(preLedgerMap) === JSON.stringify(postLedgerMap);
const rectOk = preRectN === -1 ? postRectRow.n === -1 : postRectRow.n === preRectN;
const restoreOk = censoIgual && rectOk && fixtureResiduo === 0;
console.log(`[RESTORE] censo ledger igual: ${censoIgual} · rectificaciones ${preRectN}→${postRectRow.n} · residuos fixture: ${fixtureResiduo}`);

// ── FASE B: concurrencia real (esquema desechable, transacciones implícitas) ─
// SETUP en llamada previa (evita la carrera de CREATE SCHEMA: el propósito de
// la fase es la serialización de INSERTs concurrentes por el índice único,
// no el DDL). Estructura espejo del mecanismo: auths (PK por ref) + rects
// (raíz única por ledger_row_id + autorización de un solo uso).
const concSetup = `
CREATE SCHEMA battery_ledger_rect_conc;
CREATE TABLE battery_ledger_rect_conc.auths (authorization_ref text PRIMARY KEY, created_at timestamptz DEFAULT now());
CREATE TABLE battery_ledger_rect_conc.rects (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_ref text NOT NULL UNIQUE,
  ledger_row_id bigint NOT NULL,
  stored_sha256 text NOT NULL,
  corrected_sha256 text NOT NULL,
  supersedes bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX conc_rects_root_uidx
  ON battery_ledger_rect_conc.rects (ledger_row_id) WHERE supersedes IS NULL;
`;
// CADA llamada es UNA transacción implícita única (§10.2): inserta su
// autorización y su rectificación. La perdedora aborta ÍNTEGRAMENTE — su
// autorización NO queda (prueba de cero escrituras parciales).
const concScript = (tag) => `
INSERT INTO battery_ledger_rect_conc.auths (authorization_ref) VALUES ('RECTAUTH-CONC-${tag}');
INSERT INTO battery_ledger_rect_conc.rects
  (authorization_ref, ledger_row_id, stored_sha256, corrected_sha256, supersedes)
VALUES ('RECTAUTH-CONC-${tag}', 1, '${STORED_MAL}', '${CORRECTO}', NULL);
SELECT '${tag}' AS runner;
`;

console.log('[fase B] concurrencia: setup + dos llamadas paralelas compiten por la misma raíz…');
const setupRes = await api(concSetup);
if (!setupRes.ok) { console.error('FATAL setup concurrencia:', setupRes.text.slice(0, 300)); process.exit(1); }
const [c1, c2] = await Promise.all([api(concScript('A')), api(concScript('B'))]);
const winners = [c1, c2].filter((c) => c.ok).length;
console.log(`  llamada A: ${c1.ok ? 'OK' : `FALLÓ (${c1.status})`}`);
console.log(`  llamada B: ${c2.ok ? 'OK' : `FALLÓ (${c2.status})`}`);

const resVerify = await api(`
SELECT (SELECT count(*)::int FROM battery_ledger_rect_conc.rects WHERE ledger_row_id = 1 AND supersedes IS NULL) AS raices,
       (SELECT count(*)::int FROM battery_ledger_rect_conc.rects) AS total,
       (SELECT count(*)::int FROM battery_ledger_rect_conc.auths) AS autorizaciones`);
const concRow = rowsOf(resVerify)[0] ?? {};
const concOk = resVerify.ok && concRow.raices === 1 && concRow.total === 1 && concRow.autorizaciones === 1;
const concDetail = `raices=${concRow.raices} total=${concRow.total} autorizaciones=${concRow.autorizaciones} (la perdedora no dejó ni su autorización → cero escrituras parciales)`;

const resDrop = await api(`DROP SCHEMA IF EXISTS battery_ledger_rect_conc CASCADE;`);
const resDropVerify = await api(`SELECT to_regclass('battery_ledger_rect_conc.rects') IS NULL AS gone`);
const dropOk = resDrop.ok && resDropVerify.ok && (rowsOf(resDropVerify)[0]?.gone === true);

const allOk = faseA_ok && restoreOk && winners === 1 && concOk && dropOk;
const evidence = {
  generated: new Date().toISOString(),
  mision: 'ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001',
  bd: `CostproE2E (${REF}) — aislada, centinela e2e_is_isolated_db() verificada dentro de la transacción`,
  faseA_bateria_transaccional: { ok: faseA_ok, http: resA.status, salida: resA.text.slice(0, 2500) },
  restore_cero_residuos: {
    ok: restoreOk,
    censo_ledger_pre: preLedgerMap, censo_ledger_post: postLedgerMap,
    rectificaciones_pre: preRectN, rectificaciones_post: postRectRow.n,
    residuos_fixture: fixtureResiduo,
  },
  faseB_concurrencia: {
    llamadas: { A: { ok: c1.ok, http: c1.status }, B: { ok: c2.ok, http: c2.status } },
    ganadoras: winners,
    verificacion: concDetail,
    exactamente_una_raiz: concOk,
    esquema_desechable_limpio: dropOk,
    detalle_perdedora_A: c1.ok ? null : c1.text.slice(0, 400),
    detalle_perdedora_B: c2.ok ? null : c2.text.slice(0, 400),
  },
  veredicto: allOk ? 'LEDGER-RECTIFICATION-BATTERY-PASS' : 'LEDGER-RECTIFICATION-BATTERY-FAIL',
};
writeFileSync(`${OUT}/battery-result.json`, JSON.stringify(evidence, null, 2));
console.log(`\nconcurrencia: ${concDetail} · esquema limpio: ${dropOk} · ganadoras: ${winners} (esperado 1)`);
console.log(`RESTORE: ${restoreOk ? 'PASS — net delta 0' : 'FAIL'}`);
console.log(evidence.veredicto);
process.exit(allOk ? 0 : 1);
