// validate-r20.mjs — Batería REAL aislada de R-20 (SEC-001) contra CostproE2E.
// Misión ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001 (2026-12-23).
//
// POLÍTICA (decisión del propietario, §1 de la misión):
//   store_id IS NOT NULL OR table_name = ANY (GLOBAL_AUDIT_TABLES)   ← EXPLÍCITA
// PROHIBIDA la clasificación abierta del candidato original:
//   store_id IS NOT NULL OR table_name <> ALL (STORE_SCOPED_TABLES)
//
// Contrato de la migración 20261222120000 (whitelist explícita):
//   · Sobre el stream canónico es NO-OP (def byte-idéntica a la viva).
//   · Si encuentra la forma ABIERTA null-safe la REVIERTE (autocuración).
//   · Guards fail-closed: constraint ausente / forma irreconocible /
//     whitelist incompleta (regresión) → EXCEPTION.
//
// Matriz obligatoria (misión §5):
//   1  GLOBAL + NULL                    → ACEPTADA
//   2  STORE_SCOPED + NULL              → RECHAZADA 23514
//   3  STORE_SCOPED + store_id válido   → ACEPTADA
//   4  DESCONOCIDA + NULL               → RECHAZADA 23514  ← núcleo fail-closed
//   5  DESCONOCIDA + store_id válido    → ACEPTADA
//   6  GLOBAL + store_id válido         → ACEPTADA
//   7  re-aplicar migración             → NO-OP
//   8  constraint ausente               → ABORTA fail-closed
//   9  forma inesperada / incompleta    → ABORTA fail-closed
//   10 las 7 globales históricas + NULL → ACEPTADA (ninguna perdida)
//   11 todas las store-scoped + NULL    → RECHAZADA (protección intacta)
//   12 restauración final               → def byte-idéntica
//   13 higiene final                    → cero residuos
// + Estáticas de clasificación: SQL ↔ registro (divergencia = FALLO).
//
// Cero escrituras fuera de transacciones con ROLLBACK + scrub final.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql');
const REGISTRY = join(REPO, 'docs/quality/business-rules/audit-table-classification.json');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 200) : ''}`);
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

// Def canónica de la whitelist explícita (la MISMA que vive en el stream:
// 20260726000001 + 20261030143000 + 20261105130000 + 20261113120600 +
// 20261114180500). La restauración final debe dejar la BD byte-idéntica.
const CANONICAL_DEF = "CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text]))))";
// Forma ABIERTA del candidato original (rechazada) — para la prueba de autocuración.
const OPEN_DEF = "CHECK (((store_id IS NOT NULL) OR (table_name <> ALL (ARRAY['products'::text, 'sales'::text, 'transactions'::text, 'receipts'::text, 'stock_movements'::text, 'cash_closures'::text, 'workers'::text, 'commission_payments'::text, 'production_orders'::text, 'transfers'::text, 'inventory_adjustments'::text, 'ofertas'::text, 'store_cost_templates'::text]))))";

const readDef = async () => (await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`)).body?.[0]?.def ?? null;

const mig = readFileSync(MIGRATION, 'utf8');
const reg = JSON.parse(readFileSync(REGISTRY, 'utf8'));

// ── ESTÁTICAS de clasificación (antes de tocar la BD) ───────────────────────
console.log('── Estáticas de clasificación ──');
// Solo la línea v_canonical define la lista instalada (los LIKE de los guards
// mencionan centinelas que NO forman parte de la whitelist).
const vcanM = mig.match(/v_canonical\s*:=\s*'(.*)';/);
const vcan = vcanM ? vcanM[1] : '';
const sqlGlobal = [...new Set([...vcan.matchAll(/''([a-z_][a-z0-9_]*)''::text/g)].map((m) => m[1]))].sort();
const regGlobal = [...reg.global_audit_tables].sort();
check('STATIC-1', `SQL ↔ registro: misma lista GLOBAL (${regGlobal.length} tablas)`,
  vcan.length > 0 && JSON.stringify(sqlGlobal) === JSON.stringify(regGlobal),
  `SQL=[${sqlGlobal}] REG=[${regGlobal}]`);
check('STATIC-2', 'v_canonical instala la forma EXPLÍCITA (= ANY) y JAMÁS la abierta (<> ALL)',
  vcan.includes("table_name = ANY (ARRAY[''profiles''") && !vcan.includes('<> ALL'), vcan.slice(0, 90));
const regScoped = reg.store_scoped_tables;
check('STATIC-3', 'registro: GLOBAL ∩ STORE_SCOPED = ∅ y listas no vacías',
  regScoped.length > 0 && regGlobal.length === 7 && !regGlobal.some((t) => regScoped.includes(t)),
  `scoped=${regScoped.length}`);
check('STATIC-4', 'migración con guards fail-closed e idempotencia (código, no comentarios)',
  mig.includes('audit_logs_store_id_check no existe') &&
  mig.includes('forma inesperada del constraint') &&
  mig.includes('INCOMPLETA') &&
  mig.includes('CP-SEC-001-R20-VERIFY') &&
  mig.includes('NO-OP') &&
  mig.includes("LIKE '%<> ALL (ARRAY[%'"),
  'marcadores de guards');

// ── PRE: estado vivo del constraint ──
console.log('── PRE ──');
let defBefore = await readDef();
if (defBefore && defBefore.includes('<> ALL (ARRAY[')) {
  // Corrida parcial del candidato VIEJO dejó la forma abierta: restaurar canónica.
  const REC = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
    ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${CANONICAL_DEF};`);
  check('PRE-0', 'recuperación de estado desviado: forma ABIERTA restaurada a whitelist explícita',
    okStatus(REC.status) && (await readDef()) === CANONICAL_DEF, bodyStr(REC));
  defBefore = await readDef();
}
check('PRE-1', 'constraint vivo = whitelist explícita canónica (7 globales)',
  defBefore === CANONICAL_DEF, defBefore);

const STORE = await q(`SELECT id::text AS id FROM public.stores WHERE is_active=true ORDER BY created_at LIMIT 1`);
const storeId = STORE.body?.[0]?.id ?? null;
check('PRE-2', 'store activa de prueba disponible', !!storeId, storeId);

function probeInsert(table, storeExpr) {
  return `INSERT INTO public.audit_logs (table_name, store_id, action) VALUES ('${table}', ${storeExpr}, 'R20_PROBE')`;
}
const rejected23514 = (r) => r.status !== 200 && bodyStr(r).includes('audit_logs_store_id_check');
const accepted = (r) => okStatus(r.status);

// ── Caso 7: aplicar la migración sobre estado canónico = NO-OP ──
console.log('── Casos 7 (aplicación) ──');
const APPLY = await q(mig);
const defApply = await readDef();
check('APPLY-1', 'migración aplicada sin error; sobre stream canónico es NO-OP (def byte-idéntica)',
  okStatus(APPLY.status) && defApply === defBefore, `${APPLY.status} | ${defApply}`);

// ── Matriz de comportamiento (cada sonda en su propia txn con ROLLBACK) ──
console.log('── Matriz de comportamiento ──');
const P1 = await q(`BEGIN; ${probeInsert('products', 'NULL')}; ROLLBACK;`);
check('MAT-1 [caso 2]', 'products (store-scoped) + NULL → RECHAZADA 23514', rejected23514(P1), bodyStr(P1).slice(0, 120));

const newTable = `cp_r20_probe_${Math.random().toString(36).slice(2, 10)}`;
const P2 = await q(`BEGIN; ${probeInsert(newTable, 'NULL')}; ROLLBACK;`);
check('MAT-2 [caso 4]', `tabla DESCONOCIDA (${newTable}) + NULL → RECHAZADA 23514 (fail-closed)`,
  rejected23514(P2), bodyStr(P2).slice(0, 120));

const P3 = await q(`BEGIN; ${probeInsert('legal_incidents', 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
check('MAT-3 [caso 1]', 'legal_incidents (global autorizada) + NULL → ACEPTADA', accepted(P3) && bodyStr(P3).includes('ok'), bodyStr(P3));

const P4 = storeId ? await q(`BEGIN; ${probeInsert('transactions', `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-4 [caso 3]', 'transactions (store-scoped) + store_id real → ACEPTADA', !!storeId && accepted(P4) && bodyStr(P4).includes('ok'), bodyStr(P4));

const P5 = storeId ? await q(`BEGIN; ${probeInsert(newTable, `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-5 [caso 5]', 'tabla DESCONOCIDA + store_id válido → ACEPTADA (sin otra restricción)',
  !!storeId && accepted(P5) && bodyStr(P5).includes('ok'), bodyStr(P5));

const P6 = storeId ? await q(`BEGIN; ${probeInsert('profiles', `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-6 [caso 6]', 'profiles (global autorizada) + store_id válido → ACEPTADA', !!storeId && accepted(P6) && bodyStr(P6).includes('ok'), bodyStr(P6));

// ── Caso 10: TODAS las globales históricas + NULL siguen aceptadas ──
let gAllOk = true; const gBad = [];
for (const t of regGlobal) {
  const r = await q(`BEGIN; ${probeInsert(t, 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
  if (!(accepted(r) && bodyStr(r).includes('ok'))) { gAllOk = false; gBad.push(`${t}:${r.status}`); }
}
check('GLOBAL-ALL [caso 10]', `las ${regGlobal.length} globales históricas + NULL → ACEPTADA (ninguna perdida)`, gAllOk, gBad.join(','));

// ── Caso 11: TODAS las store-scoped del registro + NULL siguen protegidas ──
let sAllOk = true; const sBad = [];
for (const t of regScoped) {
  const r = await q(`BEGIN; ${probeInsert(t, 'NULL')}; ROLLBACK;`);
  if (!rejected23514(r)) { sAllOk = false; sBad.push(`${t}:${r.status}:${bodyStr(r).slice(0, 60)}`); }
}
check('SCOPED-ALL [caso 11]', `las ${regScoped.length} store-scoped inventariadas + NULL → RECHAZADA 23514 (protección intacta)`, sAllOk, sBad.join(' | '));

// ── Autocuración: forma ABIERTA instalada → migración la revierte ──
console.log('── Autocuración y guards fail-closed ──');
const SETOPEN = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${OPEN_DEF};`);
let openInstalled = okStatus(SETOPEN.status) && (await readDef())?.includes('<> ALL');
const HEAL = openInstalled ? await q(mig) : { status: 0, body: { skip: true } };
const defHealed = await readDef();
check('HEAL-1', 'autocuración: forma ABIERTA (null-safe) detectada y REVERTIDA a whitelist explícita',
  openInstalled && okStatus(HEAL.status) && defHealed === CANONICAL_DEF,
  `install=${SETOPEN.status} heal=${HEAL.status} def=${defHealed}`);

// Caso 8: constraint ausente → la migración ABORTA (fail-closed), luego restaurar.
const DROP = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;`);
const GUARD1 = okStatus(DROP.status) ? await q(mig) : { status: 0, body: {} };
const g1Aborted = GUARD1.status !== 200 && bodyStr(GUARD1).includes('no existe');
check('GUARD-1 [caso 8]', 'constraint AUSENTE → migración ABORTA fail-closed (no inventa estado)', g1Aborted, bodyStr(GUARD1).slice(0, 120));
const R1 = await q(`ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${CANONICAL_DEF};`);
check('GUARD-1R', 'constraint restaurado tras el guard', okStatus(R1.status) && (await readDef()) === CANONICAL_DEF, bodyStr(R1));

// Caso 9a: forma irreconocible → ABORTA.
const WEIRD = `CHECK (store_id IS NOT NULL OR length(table_name) > 0)`;
const SETW = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${WEIRD};`);
const GUARD2 = okStatus(SETW.status) ? await q(mig) : { status: 0, body: {} };
const g2Aborted = GUARD2.status !== 200 && bodyStr(GUARD2).includes('forma inesperada');
check('GUARD-2 [caso 9]', 'constraint con FORMA INESPERADA → migración ABORTA fail-closed', g2Aborted, bodyStr(GUARD2).slice(0, 120));
const R2 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${CANONICAL_DEF};`);
check('GUARD-2R', 'constraint restaurado tras el guard de forma', okStatus(R2.status) && (await readDef()) === CANONICAL_DEF, bodyStr(R2));

// Caso 9b: whitelist INCOMPLETA (regresión: falta una global histórica) → ABORTA.
// NOT VALID: la whitelist parcial VIOLA filas NULL existentes (stores/system/
// fin_rule_versions tienen filas NULL reales); sin NOT VALID el ADD fallaría en
// validación y el estado quedaría atómicamente en canónico (el guard no se probaría).
const PARTIAL = `CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles'::text])))) NOT VALID`;
const SETP = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${PARTIAL};`);
const GUARD3 = okStatus(SETP.status) ? await q(mig) : { status: 0, body: {} };
const g3Aborted = GUARD3.status !== 200 && bodyStr(GUARD3).includes('INCOMPLETA');
check('GUARD-3 [caso 9b]', 'whitelist INCOMPLETA (global histórica perdida) → migración ABORTA (regresión detectada)', g3Aborted, bodyStr(GUARD3).slice(0, 120));
const R3 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${CANONICAL_DEF};`);
check('GUARD-3R', 'constraint restaurado tras el guard de regresión', okStatus(R3.status) && (await readDef()) === CANONICAL_DEF, bodyStr(R3));

// ── Caso 12: restauración final byte-idéntica ──
console.log('── Restauración e higiene ──');
const FINAL = await readDef();
check('RESTORE-1 [caso 12]', 'def final == def inicial (byte-idéntico, cero deriva)', FINAL === defBefore, `${FINAL}`);

// ── Caso 13: higiene final — cero residuos ──
const SCRUB = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE'`);
check('SCRUB-1 [caso 13]', 'scrub de sondas (0 filas esperadas — sondas en ROLLBACK)', okStatus(SCRUB.status), bodyStr(SCRUB));
const LEFT = await q(`SELECT count(*) AS n FROM public.audit_logs WHERE action='R20_PROBE'`);
check('SCRUB-2 [caso 13]', 'cero residuos verificable', okStatus(LEFT.status) && (LEFT.body?.[0]?.n ?? 1) === 0, bodyStr(LEFT));

console.log(`\nRESULTADO: ${pass} OK / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
