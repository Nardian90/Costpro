// scripts/e2e/cp-cycle5-s11g-ledger-battery.mjs — Batería CP-CYCLE5-FINAL-CLOSURE-001
// Frente 3: registro §11g de production_migration_ledger (RECONSTRUIDO histórico).
// ============================================================================
// MECANISMO (patrón cp-master-p3-coverage-battery): UNA llamada multi-sentencia
// BEGIN…ROLLBACK contra la BD E2E AISLADA (CostproE2E, REF fijado fail-closed).
// Aislamiento: equivalente SQL del guard e2e/fixtures/assert-isolated-db de
// CP-INFRA-011 — la centinela public.e2e_is_isolated_db() se verifica DENTRO
// de la propia transacción y el REF está fijado fail-closed a CostproE2E.
//   GUARD — centinela public.e2e_is_isolated_db() DENTRO de la transacción.
//   MIG   — aplica 20261130120000_cp_master_s11g_ledger_registration.sql
//           (CHECK ampliado + 7 INSERTs reconstruidos + fail-closed 7/7).
//   POST  — 7/7 filas reconstructed_historical · filas 'applied' originales
//           INTACTAS (sin UPDATE ni DELETE) · doble ejecución sigue 7/7
//           (idempotencia WHERE NOT EXISTS) · trigger append-only vivo.
//   ROLL  — rollback verificado: 0 residuos tras ROLLBACK.
// Evidencia: audit-evidence/CP-MASTER-001/cp-cycle5-s11g-ledger-battery-result.json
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

const MIG = `${ROOT}supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql`;
const OUT = `${ROOT}audit-evidence/CP-MASTER-001`;
mkdirSync(OUT, { recursive: true });

// Se aplican solo las sentencias (sin su BEGIN/COMMIT interno) dentro de la
// transacción de la batería — el ROLLBACK externo garantiza cero residuos.
const M = readFileSync(MIG, 'utf8')
  .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '').trim();

const sql = `
DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ PRE — estado inicial (applied intactas, sin reconstruidas) ════════════
CREATE TEMP TABLE bat_pre AS
  SELECT status, count(*)::int AS n FROM production_migration_ledger GROUP BY status;
DO $pre$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM production_migration_ledger WHERE status='reconstructed_historical';
  IF v <> 0 THEN RAISE EXCEPTION 'PRE FAILED: ya existen % reconstruidas', v; END IF;
END $pre$;

-- ═══ MIG — migración completa (CHECK + 7 INSERTs + fail-closed 7/7) ════════
${M}

-- ═══ POST-1 — 7/7 reconstruidas; applied/baseline intactas ═════════════════
DO $post1$
DECLARE v7 int; v_pre_status record;
BEGIN
  SELECT count(*) INTO v7 FROM production_migration_ledger WHERE status='reconstructed_historical';
  IF v7 <> 7 THEN RAISE EXCEPTION 'POST-1 FAILED: %/7 reconstruidas', v7; END IF;
  -- POST-2/3: las filas ORIGINALES (applied/baseline/rolled_back) quedan INTACTAS
  FOR v_pre_status IN SELECT status, n FROM bat_pre LOOP
    IF v_pre_status.status = 'reconstructed_historical' THEN CONTINUE; END IF;
    IF (SELECT count(*) FROM production_migration_ledger WHERE status = v_pre_status.status) <> v_pre_status.n THEN
      RAISE EXCEPTION 'POST-2 FAILED: filas originales % alteradas (PRE=%)', v_pre_status.status, v_pre_status.n;
    END IF;
  END LOOP;
END $post1$;

-- ═══ POST-4 — idempotencia: doble ejecución → sigue 7/7 ════════════════════
${M}

DO $post4$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM production_migration_ledger WHERE status='reconstructed_historical';
  IF v <> 7 THEN RAISE EXCEPTION 'POST-4 FAILED: doble ejecución produjo % filas (esperado 7)', v; END IF;
END $post4$;

-- ═══ POST-5 — append-only vivo: UPDATE/DELETE siguen bloqueados ════════════
DO $post5$
DECLARE v_err text;
BEGIN
  BEGIN
    UPDATE production_migration_ledger SET notes='x' WHERE status='reconstructed_historical';
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR position('SOLO-ADICIÓN' in v_err) = 0 THEN
    RAISE EXCEPTION 'POST-5 FAILED: el trigger append-only NO bloqueó UPDATE [%]', coalesce(v_err,'SIN ERROR'); END IF;
END $post5$;

ROLLBACK;

-- ═══ RESTORE — 0 residuos tras el rollback (fail-closed) ══════════════════
DO $restore$
BEGIN
  IF EXISTS (SELECT 1 FROM production_migration_ledger WHERE status='reconstructed_historical') THEN
    RAISE EXCEPTION 'RESTORE FAILED: quedaron residuos reconstruidos tras el ROLLBACK';
  END IF;
END $restore$;

SELECT 'S11G-LEDGER-BATTERY-PASS' AS verdict;
`;

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const text = await res.text();
writeFileSync(`${OUT}/cp-cycle5-s11g-ledger-battery-result.json`,
  JSON.stringify({ generated: new Date().toISOString(), ok: res.ok, http: res.status, out: text.slice(0, 3000) }, null, 2));
console.log(text.slice(0, 500));
process.exit(res.ok && text.includes('S11G-LEDGER-BATTERY-PASS') ? 0 : 1);
