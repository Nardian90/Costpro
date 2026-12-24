// deviate-constraint-for-pre0-tests.mjs — utilidad de verificación ADVERSARIAL
// del flujo PRE-0 de validate-r20.mjs.
// P2 Codex 2026-12-24 16:42Z (post-fusión #1901): «Require PRE-0 success
// before adopting the loose baseline».
//
// Instala deliberadamente una forma DESVIADA reconocida (ENDURECIDA o ABIERTA
// — los estados de corrida parcial que PRE-0 sabe restaurar) en la BD aislada
// para poder ejercitar los TRES caminos de PRE-0:
//   1. PRE-0 satisfactorio (curación real sobre estado desviado):
//        R20_PRE0_TEST_FORM=tight node scripts/r20/deviate-constraint-for-pre0-tests.mjs
//        node scripts/r20/validate-r20.mjs          → PRE-0 OK + batería completa
//   2. PRE-0 con HTTP no exitoso (failpoint pre0-alter-non2xx): el validador
//      NO emite el ALTER y debe ABORTAR preservando el baseline verificado —
//      la BD DEBE continuar en la forma desviada instalada por este script:
//        R20_VALIDATOR_FAILPOINT=pre0-alter-non2xx node scripts/r20/validate-r20.mjs
//        → exit 1 + CLEANUP OK + readDef() externo = forma desviada PRESERVADA
//   3. Lectura transitoria nula tras ALTER confirmado (failpoint pre0-reread-null):
//      el ALTER REAL se aplica (BD → LAXA) y el validador aborta con el
//      baseline fijado a LOOSE_DEF — la BD DEBE quedar en la forma LAXA:
//        R20_VALIDATOR_FAILPOINT=pre0-reread-null node scripts/r20/validate-r20.mjs
//        → exit 1 + CLEANUP OK + readDef() externo = forma LAXA
//
// SOLO CostproE2E — DOBLE guard fail-closed (P1 Codex 2026-12-24 18:39Z sobre
// 5edd754: «Add the required production guard before writing» — AGENTS.md §55-60:
// todo script que escribe contra Supabase pasa por el guard del repo):
//   1. assertNotProduction (CP-INFRA-019): clasifica el destino por ref REAL;
//      producción bloqueada por defecto (lectura y escritura); escritura con
//      destino desconocido/ausente BLOQUEADA siempre.
//   2. assertIsolatedDb (CP-INFRA-011): centinela de BD aislada fail-closed.
// Anti-drift: las definiciones de las formas viven en validate-r20.mjs; este
// script EXTRAe y VERIFICA byte-idénticamente las mismas constantes del código
// del validador — si alguien las cambia ahí sin actualizar aquí, aborta.
import { readFileSync } from 'node:fs';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';
import { assertNotProduction } from '../lib/assert-not-production.mjs';

const VALIDATOR_SRC = readFileSync(new URL('./validate-r20.mjs', import.meta.url), 'utf8');
function defOf(name) {
  const m = VALIDATOR_SRC.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*")`));
  if (!m) {
    console.error(`FALLO anti-drift: no se encontró la constante ${name} en validate-r20.mjs — mantener este script sincronizado.`);
    process.exit(2);
  }
  return JSON.parse(m[1]);
}
const LOOSE_DEF = defOf('LOOSE_DEF');
const TIGHT_DEF = defOf('TIGHT_DEF');
const OPEN_DEF = defOf('OPEN_DEF');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
// GUARD OBLIGATORIO DEL REPO antes de CUALQUIER escritura (DDL vía Management
// API): el destino comprobado es el ref REAL del proyecto — CostproBD queda
// bloqueado por defecto; un ref desconocido/ausente bloquea la escritura
// siempre (fail-closed, sin flags que lo autoricen). El ref E2E conocido pasa
// libre. Se CONSERVA además assertIsolatedDb (centinela) — doble barrera.
assertNotProduction({ mode: 'write', projectRef: REF, context: 'scripts/r20/deviate-constraint-for-pre0-tests.mjs' });
await assertIsolatedDb();

const FORM = process.env.R20_PRE0_TEST_FORM ?? '';
if (FORM !== 'tight' && FORM !== 'open') {
  console.error('Uso: R20_PRE0_TEST_FORM=tight|open node scripts/r20/deviate-constraint-for-pre0-tests.mjs');
  process.exit(2);
}
const DEF = FORM === 'tight' ? TIGHT_DEF : OPEN_DEF;

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const readDef = async () => (await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
  WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check'`)).body?.[0]?.def ?? null;

const res = await q(`ALTER TABLE public.audit_logs DROP CONSTRAINT audit_logs_store_id_check;
  ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_store_id_check ${DEF};`);
const def = await readDef();
const ok = (res.status === 200 || res.status === 201) && def === DEF; // Management API: 200/201 = éxito (igual que okStatus del validador)
console.log(`FORMA INSTALADA (${FORM}): ${def === null ? 'null (lectura fallida)' : def.slice(0, 90)}…`);
console.log(ok
  ? `OK — BD aislada desviada a la forma ${FORM === 'tight' ? 'ENDURECIDA' : 'ABIERTA'} para la prueba adversarial de PRE-0`
  : `FALLO — HTTP ${res.status} | def=${String(def).slice(0, 80)}`);
process.exit(ok ? 0 : 1);
