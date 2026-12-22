// validate-r20.mjs — Batería REAL aislada de R-20 (SEC-001) contra CostproE2E.
// Ciclo diario 2026-12-22 (agente diario, cron 555207).
//
// Contrato: la migración 20261222120000 transmuta audit_logs_store_id_check a la
// forma null-safe. La batería la aplica sobre la BD AISLADA (nunca producción),
// prueba la matriz de comportamiento, y RESTAURA el constraint original dejando
// la aislada byte-idéntica (def antes==después). Sondas de INSERT en transacciones
// con ROLLBACK + scrub final: cero residuos.
//
// Matriz esperada tras el fix:
//   products + store_id NULL            → RECHAZADA (23514, enforcement idéntico)
//   cp_r20_probe_<rand> + store_id NULL → ACEPTADA  (el fix: tabla nueva no rechazada)
//   legal_incidents + store_id NULL     → ACEPTADA  (whitelist histórica sigue ok)
//   transactions + store_id real        → ACEPTADA  (flujo normal intacto)
//   re-aplicación de la migración       → NO-OP (idempotente)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261222120000_cp_sec001_audit_whitelist_null_safe.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});
const okStatus = (s) => s === 200 || s === 201;

// Forma ORIGINAL (whitelist) del constraint — capturada del vivo (evidencia
// PRE-1). Constante canónica: la restauración debe dejar la aislada byte-idéntica.
const ORIGINAL_DEF = "CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text]))))";

const readDef = async () => (await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`)).body?.[0]?.def ?? null;

// ── PRE: estado vivo del constraint ──
let defBefore = await readDef();
if (defBefore && defBefore.includes('stock_movements') && !defBefore.includes('master_products')) {
  // Corrida parcial previa dejó la forma null-safe: restaurar antes de empezar.
  const REC = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
    ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${ORIGINAL_DEF};`);
  defBefore = await readDef();
  check('PRE-0', 'recuperación de corrida parcial: forma original restaurada', okStatus(REC.status) && defBefore === ORIGINAL_DEF, bodyStr(REC));
}
check('PRE-1', 'constraint vivo capturado (forma whitelist con master_products)',
  !!defBefore && defBefore.includes('master_products') && defBefore.includes('= ANY'), defBefore);

const COLS = await q(`SELECT column_name, is_nullable, COALESCE(column_default,'-') AS dflt
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='audit_logs'
  ORDER BY ordinal_position`);
const auditCols = COLS.body ?? [];
const hasCols = ['table_name', 'store_id', 'action'].every((c) => auditCols.some((x) => x.column_name === c));
check('PRE-2', 'columnas de sonda presentes (table_name/store_id/action, todas nullable salvo id con default)',
  hasCols, auditCols.map((c) => `${c.column_name}:${c.is_nullable}`).join('|'));

function probeInsert(table, storeExpr) {
  // audit_logs: solo id es NOT NULL y tiene default → INSERT mínimo válido.
  return `INSERT INTO public.audit_logs (table_name, store_id, action) VALUES ('${table}', ${storeExpr}, 'R20_PROBE')`;
}

// ── APLICAR la migración (persistente sobre la AISLADA; se restaura al final) ──
const mig = readFileSync(MIGRATION, 'utf8');
const APPLY = await q(mig);
check('APPLY-1', 'migración aplicada sin error en la aislada', okStatus(APPLY.status), bodyStr(APPLY));

const AFTER = await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`);
const defAfter = AFTER.body?.[0]?.def ?? null;
check('POST-APPLY-1', 'forma null-safe instalada (store_scoped presente, whitelist ausente)',
  !!defAfter && defAfter.includes('stock_movements') && !defAfter.includes('master_products'), defAfter);

// ── MATRIZ de comportamiento (cada sonda en su propia txn con ROLLBACK) ──
const STORE = await q(`SELECT id::text AS id FROM public.stores WHERE is_active=true ORDER BY created_at LIMIT 1`);
const storeId = STORE.body?.[0]?.id ?? null;
check('PRE-3', 'store activa de prueba disponible', !!storeId, storeId);

const P1 = await q(`BEGIN; ${probeInsert('products', 'NULL')}; ROLLBACK;`);
const p1Rejected = P1.status !== 200 && bodyStr(P1).includes('audit_logs_store_id_check');
check('MAT-1', 'products + store_id NULL → RECHAZADA 23514 (enforcement idéntico)', p1Rejected,
  p1Rejected ? bodyStr(P1).slice(0, 120) : bodyStr(P1));

const newTable = `cp_r20_probe_${Math.random().toString(36).slice(2, 10)}`;
const P2 = await q(`BEGIN; ${probeInsert(newTable, 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
check('MAT-2', `tabla nueva global (${newTable}) + NULL → ACEPTADA (el fix)`,
  okStatus(P2.status) && bodyStr(P2).includes('ok'), bodyStr(P2));

const P3 = await q(`BEGIN; ${probeInsert('legal_incidents', 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
check('MAT-3', 'legal_incidents (whitelist histórica) + NULL → ACEPTADA',
  okStatus(P3.status) && bodyStr(P3).includes('ok'), bodyStr(P3));

const P4 = storeId
  ? await q(`BEGIN; ${probeInsert('transactions', `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`)
  : { status: 0, body: { skip: true } };
check('MAT-4', 'transactions + store_id real → ACEPTADA (flujo normal intacto)',
  !!storeId && okStatus(P4.status) && bodyStr(P4).includes('ok'), bodyStr(P4));

// ── IDEMPOTENCIA: re-aplicar la migración = NO-OP ──
const BEFORE_RE = await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`);
const REAPPLY = await q(mig);
const AFTER_RE = await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`);
check('IDEM-1', 're-aplicación de la migración = NO-OP (misma def)',
  okStatus(REAPPLY.status) && okStatus(AFTER_RE.status) &&
  BEFORE_RE.body?.[0]?.def === AFTER_RE.body?.[0]?.def,
  `reapply=${REAPPLY.status} ${bodyStr(REAPPLY).slice(0,80)} | def ${BEFORE_RE.body?.[0]?.def} vs ${AFTER_RE.body?.[0]?.def}`);

// ── RESTAURAR el constraint original (aislada vuelve a byte-idéntica) ──
// La def se interpola VERBATIM (no va dentro de un literal de cadena — sin escapes).
const RESTORE = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${defBefore};`);
check('RESTORE-1', 'constraint original restaurado', okStatus(RESTORE.status), bodyStr(RESTORE));

const FINAL = await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`);
check('RESTORE-2', 'def final == def inicial (byte-idéntico, cero deriva)',
  FINAL.body?.[0]?.def === defBefore, `${FINAL.body?.[0]?.def}`);

// ── Scrub final (cero residuos, aunque las sondas ya hicieron ROLLBACK) ──
const SCRUB = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE'`);
check('SCRUB-1', 'scrub de sondas (0 filas esperadas)', okStatus(SCRUB.status), bodyStr(SCRUB));

console.log(`\nRESULTADO: ${pass} OK / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
