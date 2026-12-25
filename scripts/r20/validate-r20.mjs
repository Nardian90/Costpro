// validate-r20.mjs — Batería REAL aislada de R-20 (SEC-001) contra CostproE2E.
// Misión ADNEGOCIO-R20-SEC001-EXPLICIT-AUDIT-SCOPE-001 (2026-12-23, rev. P2 Codex).
//
// POLÍTICA (decisión del propietario, §1 de la misión):
//   store_id IS NOT NULL
//     OR (table_name IS NOT NULL AND table_name = ANY (GLOBAL_AUDIT_TABLES))
//   ← EXPLÍCITA + guarda NULL: (store_id NULL, table_name NULL) se RECHAZA
//     (hallazgo P2-1 de Codex 2026-12-23: sin guarda, el CHECK evalúa UNKNOWN
//     y acepta el par NULL/NULL esquivando la whitelist).
// PROHIBIDA la clasificación abierta del candidato original:
//   store_id IS NOT NULL OR table_name <> ALL (STORE_SCOPED_TABLES)
//
// Contrato de la migración 20261222120000 (whitelist explícita endurecida):
//   · Sobre la forma LAXA canónica del stream: PRE-CHEQUEO de filas violantes
//     y ENDURECIMIENTO (swap a la forma con guarda). Sin filas violantes
//     (medido: 0) la validación del ADD es limpia.
//   · Sobre la forma ABIERTA null-safe: PRE-CHEQUEO y REVIERTE (autocuración).
//   · Con filas violantes PREEXISTENTES: ABORTA ANTES de tocar el constraint
//     (hallazgo P2-2 de Codex: el ADD validante haría rollback del DROP y
//     dejaría la forma previa — el pre-chequeo aborta sin estado parcial).
//   · Sobre la forma endurecida (o superconjunto con guarda): NO-OP.
//   · Guards fail-closed: constraint ausente / forma irreconocible / whitelist
//     incompleta (regresión) / forma laxa con entradas adicionales → EXCEPTION.
//
// Matriz obligatoria (misión §5) + casos P2 Codex:
//   1  GLOBAL + NULL                    → ACEPTADA
//   2  STORE_SCOPED + NULL              → RECHAZADA 23514
//   3  STORE_SCOPED + store_id válido   → ACEPTADA
//   4  DESCONOCIDA + NULL               → RECHAZADA 23514  ← núcleo fail-closed
//   4b table_name NULL + store NULL     → RECHAZADA 23514  ← P2-1 Codex
//   5  DESCONOCIDA + store_id válido    → ACEPTADA
//   5b table_name NULL + store válido   → ACEPTADA         ← P2-1 Codex
//   6  GLOBAL + store_id válido         → ACEPTADA
//   7  re-aplicar migración             → NO-OP
//   8  constraint ausente               → ABORTA fail-closed
//   9  forma inesperada / incompleta / entradas extra → ABORTA fail-closed
//   10 las 7 globales históricas + NULL → ACEPTADA (ninguna perdida)
//   11 todas las store-scoped + NULL    → RECHAZADA (protección intacta)
//   12 restauración final               → def inicial byte-idéntica
//   13 higiene final                    → cero residuos
//   +  autocuración de forma abierta (limpia) → forma endurecida
//   +  autocuración con FILAS VIOLANTES  → ABORTA pre-chequeo, sin cambios (P2-2)
//   +  constraint TIGHT pero NOT VALID (limpio) → VALIDATEa (no es NO-OP) (P2-3)
//   +  constraint TIGHT NOT VALID con filas violantes latentes → ABORTA (P2-3)
// + Estáticas de clasificación: SQL ↔ registro (divergencia = FALLO).
//
// Cero escrituras fuera de transacciones con ROLLBACK (excepción documentada:
// la fila violante de HEAL-2, persistente por diseño y eliminada en el scrub).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';
import { assertNotProduction } from '../lib/assert-not-production.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261222120000_cp_sec001_audit_global_tables_whitelist.sql');
const REGISTRY = join(REPO, 'docs/quality/business-rules/audit-table-classification.json');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
// GUARD OBLIGATORIO DEL REPO (AGENTS.md §55-60, P1 Codex 2026-12-24 18:39Z en
// #1911: todo script que escribe contra Supabase pasa por
// assert-not-production): la batería ejecuta DDL (DROP/ADD CONSTRAINT) vía
// Management API — el destino comprobado es el ref REAL del proyecto; la
// producción queda bloqueada por defecto y un ref desconocido/ausente bloquea
// la escritura siempre. Se CONSERVA assertIsolatedDb (centinela fail-closed).
assertNotProduction({ mode: 'write', projectRef: REF, context: 'scripts/r20/validate-r20.mjs' });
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

// Forma LAXA canónica viva del stream (estado inicial de la aislada) y forma
// ENDURECIDA objetivo (con guarda table_name IS NOT NULL). La restauración
// final debe devolver la BD a la forma inicial byte-idéntica.
const LOOSE_DEF = "CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text]))))";
const TIGHT_DEF = "CHECK (((store_id IS NOT NULL) OR ((table_name IS NOT NULL) AND (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text])))))";
// Forma ABIERTA del candidato original (rechazada) — autocuración.
const OPEN_DEF = "CHECK (((store_id IS NOT NULL) OR (table_name <> ALL (ARRAY['products'::text, 'sales'::text, 'transactions'::text, 'receipts'::text, 'stock_movements'::text, 'cash_closures'::text, 'workers'::text, 'commission_payments'::text, 'production_orders'::text, 'transfers'::text, 'inventory_adjustments'::text, 'ofertas'::text, 'store_cost_templates'::text]))))";

const readDef = async () => (await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`)).body?.[0]?.def ?? null;
const readValid = async () => (await q(`SELECT convalidated AS v FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`)).body?.[0]?.v ?? null;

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
check('STATIC-2', 'v_canonical instala la forma EXPLÍCITA con guarda NULL y JAMÁS la abierta (<> ALL)',
  vcan.includes("table_name = ANY (ARRAY[''profiles''") && vcan.includes('(table_name IS NOT NULL)') && !vcan.includes('<> ALL'), vcan.slice(0, 90));
const regScoped = reg.store_scoped_tables;
check('STATIC-3', 'registro: GLOBAL ∩ STORE_SCOPED = ∅ y listas no vacías',
  regScoped.length > 0 && regGlobal.length === 7 && !regGlobal.some((t) => regScoped.includes(t)),
  `scoped=${regScoped.length}`);
check('STATIC-4', 'migración con guards fail-closed, pre-chequeo, validación y idempotencia (código, no comentarios)',
  mig.includes('audit_logs_store_id_check no existe') &&
  mig.includes('forma inesperada del constraint') &&
  mig.includes('INCOMPLETA') &&
  mig.includes('CP-SEC-001-R20-PRECHECK') &&
  mig.includes('CP-SEC-001-R20-VERIFY') &&
  mig.includes('NO-OP') &&
  mig.includes("LIKE '%<> ALL (ARRAY[%'") &&
  mig.includes('convalidated') &&
  mig.includes('VALIDATE CONSTRAINT audit_logs_store_id_check') &&
  mig.includes('constraint sin validar (NOT VALID) tras la migración') &&
  mig.includes('v_def = v_canonical') &&
  mig.includes('NO coincide EXACTAMENTE') &&
  mig.includes("v_def = v_open OR v_def = v_loose") &&
  mig.includes('clasificación ABIERTA con variante no reconocida'),
  'marcadores de guards');

// ── PRE: estado vivo del constraint ──
console.log('── PRE ──');
// Hallazgo P2 Codex 2026-12-24 («Restore the isolated schema if a probe
// request throws»): TODO el bloque mutante va en try/finally con LIMPIEZA
// INCONDICIONAL. Si un fetch posterior se rechaza (Management API
// intermitente) después de un cambio persistente (swap del constraint o
// fila violante de HEAL-2), la corrida NO puede salir dejando la base
// aislada desviada: la limpieza del finally restaura el constraint al estado
// inicial y elimina TODAS las filas de sonda aunque la batería aborte.
// R20_VALIDATOR_FAILPOINT=<tag> inyecta un fallo simulado tras el punto
// <tag> para verificar adversarialmente la limpieza (sin producción).
let fatal = null;
const cleanupLines = [];
const FAILPOINT = process.env.R20_VALIDATOR_FAILPOINT ?? '';
const maybeFail = (tag) => {
  if (FAILPOINT === tag) {
    throw new Error(`FAILPOINT inyectado (${tag}) — simulando un fetch rechazado a mitad de la batería`);
  }
};
let defBefore = await readDef();
// Baseline reconocido ANTES de cualquier mutación (hallazgo P2 Codex 2026-12-24
// «Require a recognized baseline before mutating»): si readDef() falla (Management
// API intermitente) o la forma viva NO es una de las reconocidas, la corrida NO
// muta — el finally restauraría desde un baseline inutilizable (null) y PRE-0
// reemplazaría una forma nueva/desconocida por la laxa canónica. Fail-closed.
if (defBefore === null) {
  console.log('  FALLO FATAL de la corrida: readDef() inicial = null (¿Management API intermitente?) — NO se puede garantizar restauración; abortando SIN mutar.');
  process.exit(1);
}
// Estados de corrida parcial que PRE-0 sabe restaurar (formas que esta misma
// batería puede dejar): endurecida (APPLY/VALID) y abierta (HEAL). Cualquier
// OTRA forma viva — incluida una futura más nueva — exige análisis manual.
const KNOWN_DEVIATED = [TIGHT_DEF, OPEN_DEF];
if (defBefore !== LOOSE_DEF && !KNOWN_DEVIATED.includes(defBefore)) {
  console.log(`  FALLO FATAL de la corrida: forma viva NO RECONOCIDA (${String(defBefore).slice(0, 100)}…) — no es la laxa canónica ni un estado de corrida parcial conocido (endurecida/abierta); abortando SIN mutar (fail-closed, requiere análisis manual).`);
  process.exit(1);
}
try {
if (defBefore !== null && defBefore !== LOOSE_DEF) {
  // Corrida parcial previa (forma abierta o endurecida): restaurar la laxa viva.
  //
  // P2 Codex 2026-12-24 16:42Z, post-fusión de #1901 («Require PRE-0 success
  // before adopting the loose baseline»): el ALTER de recuperación de PRE-0
  // puede devolver HTTP no exitoso — el fallo solo se registraba con check()
  // y la corrida CONTINUABA. Con una re-lectura transitoria nula, el guard de
  // ronda 5 fijaba el baseline a la forma LAXA SIN que la recuperación hubiera
  // sido confirmada, y la limpieza del finally acababa reemplazando la
  // definición original reconocida (ENDURECIDA/ABIERTA) por la LAXA aunque el
  // ALTER de recuperación nunca se aplicó.
  //
  // Contrato de cierre (misión ADNEGOCIO-FINAL…-001 §3):
  //   · LOOSE_DEF como baseline SOLO tras confirmar EXPLÍCITAMENTE que PRE-0
  //     terminó correctamente (HTTP 2xx del ALTER).
  //   · Si PRE-0 falla → ABORT preservando el baseline previamente verificado.
  //   · Una lectura transitoria nula JAMÁS convierte un estado desconocido en
  //     autorización para reemplazar el constraint.
  // R20_VALIDATOR_FAILPOINT=pre0-alter-non2xx simula el HTTP no exitoso SIN
  // emitir el ALTER real (la BD queda intacta para verificar la preservación
  // del baseline); pre0-reread-null simula la lectura transitoria nula tras
  // un ALTER real confirmado.
  const REC = FAILPOINT === 'pre0-alter-non2xx'
    ? { status: 503, body: { simulated: 'R20_VALIDATOR_FAILPOINT=pre0-alter-non2xx: ALTER de PRE-0 con HTTP no exitoso (simulado; la BD NO se modifica)' } }
    : await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
    ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
  const restored = okStatus(REC.status);
  if (!restored) {
    // PRE-0 NO confirmado: ABORT ANTES de tocar el baseline. defBefore conserva
    // la forma verificada al inicio (ENDURECIDA/ABIERTA) y el finally la restaura
    // si la live llegó a cambiar — jamás se adopta LOOSE_DEF sin confirmación.
    check('PRE-0', 'recuperación de estado desviado: ALTER HTTP NO exitoso → ABORTA preservando el baseline verificado (LOOSE_DEF NO adoptado)', false,
      `${REC.status} | ${bodyStr(REC).slice(0, 140)}`);
    throw new Error(`PRE-0 falló (HTTP ${REC.status}): recuperación NO confirmada — abortando con el baseline verificado preservado (${defBefore === TIGHT_DEF ? 'ENDURECIDA' : 'ABIERTA'}); la limpieza restaura la forma original si la live cambió`);
  }
  // REV. P2 Codex ronda 5 («Preserve the verified baseline after recovery»):
  // la re-lectura tras la recuperación puede fallar de forma transitoria —
  // NO se sobreescribe el baseline verificado con null (el finally intentaría
  // restaurar desde un valor inutilizable). Tras un ALTER CONFIRMADO el
  // estado ES la forma laxa: se fija como baseline y la corrida aborta con
  // la BD coherente (la limpieza del finally la mantiene en la forma laxa).
  const reRead = FAILPOINT === 'pre0-reread-null' ? null : await readDef();
  check('PRE-0', 'recuperación de estado desviado: forma viva LAXA restaurada (ALTER confirmado + re-lectura verificada)',
    reRead === LOOSE_DEF, `${REC.status} | reRead=${reRead === null ? 'null (transitoria)' : String(reRead).slice(0, 60)}`);
  if (reRead === null) {
    // Solo alcanzable tras un ALTER CONFIRMADO: el estado ES la forma laxa
    // (commit DDL) — el baseline se fija por confirmación, no por observación.
    defBefore = LOOSE_DEF;
    throw new Error('re-lectura tras PRE-0 CONFIRMADO = null (Management API intermitente) — el ALTER confirmó la forma LAXA; baseline fijado a LOOSE_DEF y abortando sin deriva');
  }
  if (reRead !== LOOSE_DEF) {
    // Contradicción tras un ALTER confirmado (commit DDL = forma LAXA): la
    // lectura muestra otra cosa — carrera externa o anomalía. NO se adopta
    // nada ni se reemplaza el baseline verificado: aborta y exige análisis
    // manual (un estado contradictorio no es autorización para reemplazar).
    throw new Error(`re-lectura tras PRE-0 confirmado devolvió una forma INESPERADA (${String(reRead).slice(0, 80)}…) — abortando con el baseline verificado preservado; requiere análisis manual`);
  }
  defBefore = reRead;
}
check('PRE-1', 'constraint vivo = whitelist laxa canónica del stream (7 globales)',
  defBefore === LOOSE_DEF, defBefore);

const STORE = await q(`SELECT id::text AS id FROM public.stores WHERE is_active=true ORDER BY created_at LIMIT 1`);
const storeId = STORE.body?.[0]?.id ?? null;
check('PRE-2', 'store activa de prueba disponible', !!storeId, storeId);

function probeInsert(table, storeExpr) {
  return `INSERT INTO public.audit_logs (table_name, store_id, action) VALUES (${table}, ${storeExpr}, 'R20_PROBE')`;
}
const rejected23514 = (r) => r.status !== 200 && bodyStr(r).includes('audit_logs_store_id_check');
const accepted = (r) => okStatus(r.status);

// ── Caso 7 + endurecimiento: aplicar la migración sobre la laxa canónica ──
console.log('── Aplicación (endurecimiento de la laxa canónica) ──');
const APPLY = await q(mig);
const defApply = await readDef();
check('APPLY-1', 'migración aplicada: forma LAXA → ENDURECIDA (guarda NULL instalada)',
  okStatus(APPLY.status) && defApply === TIGHT_DEF, `${APPLY.status} | ${defApply}`);
const REAPPLY = await q(mig);
const defRe = await readDef();
check('APPLY-2 [caso 7]', 're-aplicación sobre la forma endurecida = NO-OP',
  okStatus(REAPPLY.status) && defRe === TIGHT_DEF, `${REAPPLY.status} | ${defRe}`);
maybeFail('after-apply'); // el swap persistente ya ocurrió: un fallo aquí debe dejar la BD restaurada

// ── Matriz de comportamiento (cada sonda en su propia txn con ROLLBACK) ──
console.log('── Matriz de comportamiento ──');
const P1 = await q(`BEGIN; ${probeInsert("'products'", 'NULL')}; ROLLBACK;`);
check('MAT-1 [caso 2]', 'products (store-scoped) + NULL → RECHAZADA 23514', rejected23514(P1), bodyStr(P1).slice(0, 120));

const newTable = `cp_r20_probe_${Math.random().toString(36).slice(2, 10)}`;
const P2 = await q(`BEGIN; ${probeInsert(`'${newTable}'`, 'NULL')}; ROLLBACK;`);
check('MAT-2 [caso 4]', `tabla DESCONOCIDA (${newTable}) + NULL → RECHAZADA 23514 (fail-closed)`,
  rejected23514(P2), bodyStr(P2).slice(0, 120));

const P2b = await q(`BEGIN; ${probeInsert('NULL', 'NULL')}; ROLLBACK;`);
check('MAT-2b [P2-1 Codex]', 'table_name NULL + store_id NULL → RECHAZADA 23514 (el par NULL/NULL ya no esquiva la whitelist)',
  rejected23514(P2b), bodyStr(P2b).slice(0, 120));

const P2c = storeId ? await q(`BEGIN; ${probeInsert('NULL', `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-2c [P2-1 Codex]', 'table_name NULL + store_id válido → ACEPTADA (la guarda solo exige nombre cuando no hay tienda)',
  !!storeId && accepted(P2c) && bodyStr(P2c).includes('ok'), bodyStr(P2c));

const P3 = await q(`BEGIN; ${probeInsert("'legal_incidents'", 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
check('MAT-3 [caso 1]', 'legal_incidents (global autorizada) + NULL → ACEPTADA', accepted(P3) && bodyStr(P3).includes('ok'), bodyStr(P3));

const P4 = storeId ? await q(`BEGIN; ${probeInsert("'transactions'", `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-4 [caso 3]', 'transactions (store-scoped) + store_id real → ACEPTADA', !!storeId && accepted(P4) && bodyStr(P4).includes('ok'), bodyStr(P4));

const P5 = storeId ? await q(`BEGIN; ${probeInsert(`'${newTable}'`, `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-5 [caso 5]', 'tabla DESCONOCIDA + store_id válido → ACEPTADA (sin otra restricción)',
  !!storeId && accepted(P5) && bodyStr(P5).includes('ok'), bodyStr(P5));

const P6 = storeId ? await q(`BEGIN; ${probeInsert("'profiles'", `'${storeId}'::uuid`)}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('MAT-6 [caso 6]', 'profiles (global autorizada) + store_id válido → ACEPTADA', !!storeId && accepted(P6) && bodyStr(P6).includes('ok'), bodyStr(P6));

// ── Caso 10: TODAS las globales históricas + NULL siguen aceptadas ──
let gAllOk = true; const gBad = [];
for (const t of regGlobal) {
  const r = await q(`BEGIN; ${probeInsert(`'${t}'`, 'NULL')}; ROLLBACK; SELECT 1 AS ok;`);
  if (!(accepted(r) && bodyStr(r).includes('ok'))) { gAllOk = false; gBad.push(`${t}:${r.status}`); }
}
check('GLOBAL-ALL [caso 10]', `las ${regGlobal.length} globales históricas + NULL → ACEPTADA (ninguna perdida)`, gAllOk, gBad.join(','));

// ── Caso 11: TODAS las store-scoped del registro + NULL siguen protegidas ──
let sAllOk = true; const sBad = [];
for (const t of regScoped) {
  const r = await q(`BEGIN; ${probeInsert(`'${t}'`, 'NULL')}; ROLLBACK;`);
  if (!rejected23514(r)) { sAllOk = false; sBad.push(`${t}:${r.status}:${bodyStr(r).slice(0, 60)}`); }
}
check('SCOPED-ALL [caso 11]', `las ${regScoped.length} store-scoped inventariadas + NULL → RECHAZADA 23514 (protección intacta)`, sAllOk, sBad.join(' | '));

// ── Autocuración ──
console.log('── Autocuración y guards fail-closed ──');
// HEAL-1: forma ABIERTA instalada (sin filas violantes) → migración la revierte.
const SETOPEN = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${OPEN_DEF};`);
const openInstalled = okStatus(SETOPEN.status) && (await readDef())?.includes('<> ALL');
const HEAL = openInstalled ? await q(mig) : { status: 0, body: { skip: true } };
const defHealed = await readDef();
check('HEAL-1', 'autocuración: forma ABIERTA (null-safe) detectada y REVERTIDA a whitelist endurecida',
  openInstalled && okStatus(HEAL.status) && defHealed === TIGHT_DEF,
  `install=${SETOPEN.status} heal=${HEAL.status} def=${defHealed}`);

// HEAL-2 (P2-2 Codex): forma ABIERTA + FILA VIOLANTE persistente (desconocida+NULL)
// → la migración ABORTA en el PRE-CHEQUEO, sin tocar el constraint.
const SETOPEN2 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${OPEN_DEF};`);
const open2 = okStatus(SETOPEN2.status);
const badRow = open2 ? await q(`${probeInsert(`'${newTable}_violation'`, 'NULL')}`) : { status: 0, body: {} };
const badRowOk = open2 && okStatus(badRow.status); // la forma abierta la admite
maybeFail('after-heal2-badrow'); // fila violante PERSISTENTE ya insertada
const HEAL2 = badRowOk ? await q(mig) : { status: 0, body: {} };
const defAfterHeal2 = await readDef();
check('HEAL-2 [P2-2 Codex]', 'autocuración con FILA VIOLANTE preexistente → ABORTA en el pre-chequeo (visible) y NO deja estado parcial',
  badRowOk && HEAL2.status !== 200 && bodyStr(HEAL2).includes('CP-SEC-001-R20-PRECHECK')
  && defAfterHeal2 === OPEN_DEF,
  `${HEAL2.status} | def sigue=${defAfterHeal2?.slice(0, 60)}… | ${bodyStr(HEAL2).slice(0, 120)}`);
const CLEANBAD = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE' AND table_name='${newTable}_violation'`);
check('HEAL-2R', 'fila violante de sonda eliminada', okStatus(CLEANBAD.status), bodyStr(CLEANBAD));
const R0 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('HEAL-2S', 'forma viva LAXA restaurada tras HEAL-2', okStatus(R0.status) && (await readDef()) === LOOSE_DEF, bodyStr(R0));

// Caso 8: constraint ausente → la migración ABORTA (fail-closed), luego restaurar.
const DROP = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;`);
const GUARD1 = okStatus(DROP.status) ? await q(mig) : { status: 0, body: {} };
const g1Aborted = GUARD1.status !== 200 && bodyStr(GUARD1).includes('no existe');
check('GUARD-1 [caso 8]', 'constraint AUSENTE → migración ABORTA fail-closed (no inventa estado)', g1Aborted, bodyStr(GUARD1).slice(0, 120));
const R1 = await q(`ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-1R', 'constraint restaurado tras el guard', okStatus(R1.status) && (await readDef()) === LOOSE_DEF, bodyStr(R1));

// Caso 9a: forma irreconocible → ABORTA.
const WEIRD = `CHECK (store_id IS NOT NULL OR length(table_name) > 0)`;
const SETW = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${WEIRD};`);
const GUARD2 = okStatus(SETW.status) ? await q(mig) : { status: 0, body: {} };
const g2Aborted = GUARD2.status !== 200 && bodyStr(GUARD2).includes('forma inesperada');
check('GUARD-2 [caso 9]', 'constraint con FORMA INESPERADA → migración ABORTA fail-closed', g2Aborted, bodyStr(GUARD2).slice(0, 120));
const R2 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-2R', 'constraint restaurado tras el guard de forma', okStatus(R2.status) && (await readDef()) === LOOSE_DEF, bodyStr(R2));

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
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-3R', 'constraint restaurado tras el guard de regresión', okStatus(R3.status) && (await readDef()) === LOOSE_DEF, bodyStr(R3));

// Caso 9c (caso E): forma LAXA con ENTRADA ADICIONAL (sin guarda) → ABORTA
// (endurecimiento explícito: la migración jamás descarta entradas que no conoce).
const EXTRA = `CHECK (((store_id IS NOT NULL) OR (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text, 'future_global'::text]))))`;
const SETE = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${EXTRA};`);
const GUARD4 = okStatus(SETE.status) ? await q(mig) : { status: 0, body: {} };
const g4Aborted = GUARD4.status !== 200 && bodyStr(GUARD4).includes('endurecimiento');
check('GUARD-4 [caso 9c]', 'forma LAXA con entradas adicionales (sin guarda) → migración ABORTA (endurecimiento explícito requerido)',
  g4Aborted, bodyStr(GUARD4).slice(0, 120));
const R4 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-4R', 'constraint restaurado tras el guard de entradas adicionales', okStatus(R4.status) && (await readDef()) === LOOSE_DEF, bodyStr(R4));

// ── P2-5 Codex: forma ABIERTA VARIANTE (<> ALL + disyuntiva extra) → ABORTA ──
// El swap por subcadena descartaría la condición adicional silenciosamente;
// la autocuración exige coincidencia EXACTA con v_open.
const OPENV = "CHECK (((store_id IS NOT NULL) OR (table_name = 'legacy_audit_exempt'::text) OR (table_name <> ALL (ARRAY['products'::text, 'sales'::text, 'transactions'::text, 'receipts'::text, 'stock_movements'::text, 'cash_closures'::text, 'workers'::text, 'commission_payments'::text, 'production_orders'::text, 'transfers'::text, 'inventory_adjustments'::text, 'ofertas'::text, 'store_cost_templates'::text]))))";
const SETOPENV = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${OPENV};`);
const openvOk = okStatus(SETOPENV.status);
const OPENTEST = openvOk ? await q(mig) : { status: 0, body: {} };
const openvAborted = OPENTEST.status !== 200 && bodyStr(OPENTEST).includes('ABIERTA con variante no reconocida');
check('GUARD-6 [P2-5]', 'forma ABIERTA VARIANTE (<> ALL + disyuntiva extra) → ABORTA (jamás autocuración por subcadenas)',
  openvOk && openvAborted, `${OPENTEST.status} | ${bodyStr(OPENTEST).slice(0, 110)}`);
const R8 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-6R', 'forma viva LAXA restaurada tras GUARD-6', okStatus(R8.status) && (await readDef()) === LOOSE_DEF, bodyStr(R8));

// ── P2-4 Codex: variante permisiva con TODOS los marcadores → ABORTA ──
// Una disyuntiva extra «OR table_name IS NULL» contiene cada subcadena que
// los guards buscan, pero relaja la política: el NO-OP exige coincidencia
// EXACTA del predicado completo (v_def = v_canonical).
const PERMISSIVE = "CHECK (((store_id IS NOT NULL) OR (table_name IS NULL) OR ((table_name IS NOT NULL) AND (table_name = ANY (ARRAY['profiles'::text, 'stores'::text, 'system'::text, 'master_products'::text, 'master_parties'::text, 'fin_rule_versions'::text, 'legal_incidents'::text])))))";
const SETPERM = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${PERMISSIVE};`);
const permOk = okStatus(SETPERM.status);
const PERMTEST = permOk ? await q(mig) : { status: 0, body: {} };
const permAborted = PERMTEST.status !== 200 && bodyStr(PERMTEST).includes('endurecimiento');
// sondeo de comportamiento: la variante permisiva DEJA pasar NULL/NULL (el hueco)
const PERMHOLE = permOk ? await q(`BEGIN; ${probeInsert('NULL', 'NULL')}; ROLLBACK; SELECT 1 AS ok;`) : { status: 0, body: {} };
check('GUARD-5 [P2-4]', 'variante PERMISIVA (disyuntiva extra OR table_name IS NULL) con todos los marcadores → ABORTA (jamás NO-OP por subcadenas)',
  permOk && permAborted, `${PERMTEST.status} | ${bodyStr(PERMTEST).slice(0, 110)}`);
check('GUARD-5b [P2-4]', '…y de hecho la variante permisiva DEJA pasar NULL/NULL (el hueco que la coincidencia EXACTA evita bendecir)',
  permOk && okStatus(PERMHOLE.status) && bodyStr(PERMHOLE).includes('ok'),
  bodyStr(PERMHOLE).slice(0, 80));
const R7 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('GUARD-5R', 'forma viva LAXA restaurada tras GUARD-5', okStatus(R7.status) && (await readDef()) === LOOSE_DEF, bodyStr(R7));

// ── P2-3 Codex: constraint estructuralmente correcto pero NOT VALID ──
console.log('── Validación de constraints NOT VALID (P2-3 Codex 13:55Z) ──');
// VALID-1 (limpio): instalar TIGHT como NOT VALID → la migración NO es NO-OP:
// aplica el pre-chequeo y VALIDATEa el constraint.
const SETNV = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${TIGHT_DEF} NOT VALID;`);
const nvOk = okStatus(SETNV.status) && ((await readDef()) ?? '').includes('NOT VALID');
const VAL1 = nvOk ? await q(mig) : { status: 0, body: {} };
const defV1 = await readDef(); const validV1 = await readValid();
check('VALID-1 [P2-3]', 'constraint TIGHT pero NOT VALID → migración lo VALIDATEa (jamás NO-OP sobre datos sin verificar)',
  nvOk && okStatus(VAL1.status) && defV1 === TIGHT_DEF && validV1 === true,
  `${VAL1.status} | def=${defV1} | valid=${validV1}`);
const R5 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('VALID-1R', 'forma viva LAXA restaurada tras VALID-1', okStatus(R5.status) && (await readDef()) === LOOSE_DEF, bodyStr(R5));

// VALID-2 (sucio): filas violantes latentes bajo TIGHT NOT VALID → ABORTA pre-chequeo
// sin cambios; tras limpiar, la re-aplicación VALIDATEa correctamente.
const SETOPEN3 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${OPEN_DEF};`);
const open3 = okStatus(SETOPEN3.status);
const badRow3 = open3 ? await q(`${probeInsert(`'${newTable}_latente'`, 'NULL')}`) : { status: 0, body: {} };
const bad3Ok = open3 && okStatus(badRow3.status);
const SETNV2 = bad3Ok ? await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${TIGHT_DEF} NOT VALID;`) : { status: 0, body: {} };
const nv2Ok = bad3Ok && okStatus(SETNV2.status); // NOT VALID omite las filas existentes
maybeFail('after-validate2-nv'); // TIGHT NOT VALID instalado con fila latente persistente
const VAL2A = nv2Ok ? await q(mig) : { status: 0, body: {} };
const defV2a = await readDef();
check('VALID-2A [P2-3]', 'constraint TIGHT NOT VALID con FILAS VIOLANTES LATENTES → ABORTA pre-chequeo (no reporta éxito)',
  nv2Ok && VAL2A.status !== 200 && bodyStr(VAL2A).includes('CP-SEC-001-R20-PRECHECK')
  && (defV2a ?? '').includes('NOT VALID') && (defV2a ?? '').includes('table_name IS NOT NULL'),
  `${VAL2A.status} | def=${(defV2a ?? '').slice(0, 80)}…`);
const CLEAN3 = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE' AND table_name='${newTable}_latente'`);
const VAL2B = okStatus(CLEAN3.status) ? await q(mig) : { status: 0, body: {} };
const validV2 = await readValid();
check('VALID-2B [P2-3]', 'tras limpiar la fila latente, la re-aplicación VALIDATEa el constraint',
  okStatus(CLEAN3.status) && okStatus(VAL2B.status) && validV2 === true && (await readDef()) === TIGHT_DEF,
  `${VAL2B.status} | valid=${validV2}`);
const R6 = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${LOOSE_DEF};`);
check('VALID-2R', 'forma viva LAXA restaurada tras VALID-2', okStatus(R6.status) && (await readDef()) === LOOSE_DEF, bodyStr(R6));

// ── Caso 12: restauración final byte-idéntica (estado inicial de la BD) ──
console.log('── Restauración e higiene ──');
const FINAL = await readDef();
check('RESTORE-1 [caso 12]', 'def final == def inicial (byte-idéntico, cero deriva)', FINAL === defBefore, `${FINAL}`);

// ── Caso 13: higiene final — cero residuos ──
const SCRUB = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE'`);
check('SCRUB-1 [caso 13]', 'scrub de sondas (0 filas esperadas — sondas en ROLLBACK salvo HEAL-2, ya eliminada)', okStatus(SCRUB.status), bodyStr(SCRUB));
const LEFT = await q(`SELECT count(*) AS n FROM public.audit_logs WHERE action='R20_PROBE'`);
check('SCRUB-2 [caso 13]', 'cero residuos verificable', okStatus(LEFT.status) && (LEFT.body?.[0]?.n ?? 1) === 0, bodyStr(LEFT));
} catch (err) {
  fatal = err;
  console.log(`\n  FALLO FATAL de la corrida: ${err?.message ?? err}\n  (la limpieza incondicional del finally restaura la base aislada)`);
  fail++;
} finally {
  // LIMPIEZA INCONDICIONAL (hallazgo P2 Codex 2026-12-24): se ejecuta tanto
  // en éxito como en fallo. Restaura el constraint al estado inicial (el que
  // la corrida debía dejar) y elimina TODAS las filas de sonda; sus propios
  // fallos se reportan sin enmascarar el error original.
  try {
    // ORDEN CRÍTICO: primero eliminar TODAS las filas de sonda (HEAL-2/VALID-2
    // dejan filas violantes persistentes bajo formas permisivas) y DESPUÉS
    // restaurar el constraint — con la fila presente, el ADD validante de la
    // forma objetivo fallaría y la limpieza dejaría el estado desviado.
    const del = await q(`DELETE FROM public.audit_logs WHERE action='R20_PROBE'`);
    const left = await q(`SELECT count(*) AS n FROM public.audit_logs WHERE action='R20_PROBE'`);
    cleanupLines.push(okStatus(del.status) && (left.body?.[0]?.n ?? 1) === 0
      ? 'CLEANUP-2 OK: cero filas de sonda residuales'
      : `CLEANUP-2 FAIL: ${bodyStr(left).slice(0, 120)}`);
    const nowDef = await readDef();
    if (nowDef !== null && nowDef !== defBefore) {
      const rec = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
        ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${defBefore};`);
      const after = await readDef();
      cleanupLines.push(okStatus(rec.status) && after === defBefore
        ? 'CLEANUP-1 OK: constraint restaurado al estado inicial (byte-idéntico) tras la interrupción'
        : `CLEANUP-1 FAIL: el constraint quedó en ${String(after)?.slice(0, 80)}…`);
    } else if (nowDef === null) {
      // P2 Codex post-fusión #1901 (cierre): si la lectura NO se recupera
      // durante la limpieza, el estado de la BD queda SIN VERIFICAR — jamás se
      // reporta como OK (un estado desconocido no es una autorización). La
      // ausencia de restauración no ejecutada se declara explícitamente y
      // exige revisión manual.
      cleanupLines.push('CLEANUP-1 UNVERIFIED: readDef() = null durante la limpieza — estado del constraint NO verificado; REVISAR MANUALMENTE la base aislada');
    } else {
      cleanupLines.push('CLEANUP-1 OK: constraint ya en su estado inicial');
    }
  } catch (cleanupErr) {
    cleanupLines.push(`CLEANUP FALLO: ${cleanupErr?.message ?? cleanupErr} — REVISAR MANUALMENTE la base aislada`);
  }
  console.log('── Limpieza incondicional (P2 Codex 2026-12-24) ──');
  for (const line of cleanupLines) console.log('  ' + line);
}

if (fatal !== null) {
  console.log(`\nRESULTADO: FATAL (${fatal.message.slice(0, 120)}) — limpieza: ${cleanupLines.join(' | ')}`);
  process.exit(1);
}
console.log(`\nRESULTADO: ${pass} OK / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
