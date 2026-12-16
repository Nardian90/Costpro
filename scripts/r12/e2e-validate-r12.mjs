#!/usr/bin/env node
/**
 * e2e-validate-r12.mjs — validación REAL de R-12 (DOC-001)
 * migración 20261215150000_cp_doc001_transition_validator_coverage.sql
 * contra la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Qué valida: el validador global fn_validate_document_transition pasa a cubrir
 *   received_services (draft→active|cancelled, active→voided, terminales sin salida)
 *   issue_slips       (pending→completed|voided, completed→reversed, terminales)
 *   cash_flow_documents (confirmado→anulado, anulado terminal)
 * con el cuerpo original (20260913000001) preservado byte-exacto y la semántica
 * fail-closed intacta (patrón IS NULL + COALESCE(...,false)).
 *
 * Casos (cada caso BEGIN…ROLLBACK — cero residuos):
 *   PRE  función viva + triggers previos (0 en primera corrida; 3 en re-runs,
 *        la migración es idempotente: DROP IF EXISTS + CREATE)
 *   POST-1 triggers creados (función+argumento correctos, 9 en total)
 *        NOTA: pg_get_triggerdev emite la función SIN prefijo public. — el
 *        check acepta ambas formas.
 *   POST-2 parity byte-exacto del bloque original del mapa (subcadena de
 *          pg_get_functiondef contra 20260913000001) + 3 claves nuevas
 *   POST-3 semántica fail-closed intacta + SECURITY INVOKER preservado
 *   T01..T15 transiciones positivas/negativas por tabla (UPDATE directo;
 *          el trigger es agnóstico del rol — se ejecuta como postgres)
 *   T16 INSERT con status explícito aceptado (patrón canónico: INSERT no dispara)
 *   T19 re-aplicación idempotente
 *   T20 higiene: cero residuos (ROLLBACK por caso)
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r12/e2e-validate-r12.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261215150000_cp_doc001_transition_validator_coverage.sql');
const ORIGINAL = join(REPO, 'supabase/migrations/20260913000001_rem_inv_3c_restore_document_transition_validator.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1'; // fixture E2E canónico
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

// ── Fase 1: PRE (read-only) ──────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT count(*) FROM public.stores WHERE id = '${STORE}') AS store_ok,
    (SELECT count(*) FROM public.profiles) > 0 AS profile_ok,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE p.proname = 'fn_validate_document_transition'
        AND t.tgrelid IN ('public.received_services'::regclass,
                          'public.issue_slips'::regclass,
                          'public.cash_flow_documents'::regclass)
        AND NOT t.tgisinternal) AS prev_triggers`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
check('PRE-store', 'tienda fixture E2E presente', P.store_ok === 1, P.store_ok);
check('PRE-profile', 'perfiles disponibles para FK (responsible/created_by)', P.profile_ok === true, P.profile_ok);
check('PRE-triggers', 'triggers previos del validador en las 3 tablas (0 primera corrida · 3 re-run)', P.prev_triggers === 0 || P.prev_triggers === 3, P.prev_triggers);

const profPick = await q(`SELECT id FROM public.profiles ORDER BY created_at LIMIT 1`);
const PROFILE = profPick.body?.[0]?.id;
if (!PROFILE) { console.error('Sin perfil de prueba; abortar antes de aplicar DDL.'); process.exit(2); }

// ── Fase 2: aplicación de la migración (batch DDL) ───────────────────────
console.log('\n[Fase 2] Aplicación de la migración');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error', [200, 201].includes(apply.status) && !/ERROR/i.test(bodyStr(apply)), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.received_services'::regclass AND p.proname='fn_validate_document_transition'
        AND NOT t.tgisinternal) AS trig_rs,
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.issue_slips'::regclass AND p.proname='fn_validate_document_transition'
        AND NOT t.tgisinternal) AS trig_is,
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.cash_flow_documents'::regclass AND p.proname='fn_validate_document_transition'
        AND NOT t.tgisinternal) AS trig_cf,
    (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='fn_validate_document_transition') AS fn_def,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE p.proname='fn_validate_document_transition' AND NOT t.tgisinternal) AS total_triggers`);
const Q = post.body?.[0] ?? {};
check('POST-1-rs', 'trigger en received_services (UPDATE OF status, arg correcto)',
  /BEFORE UPDATE OF status ON public\.received_services/.test(Q.trig_rs ?? '') && /EXECUTE FUNCTION (public\.)?fn_validate_document_transition\('received_services'\)\s*$/.test(Q.trig_rs ?? ''), Q.trig_rs);
check('POST-1-is', 'trigger en issue_slips (UPDATE OF status, arg correcto)',
  /BEFORE UPDATE OF status ON public\.issue_slips/.test(Q.trig_is ?? '') && /EXECUTE FUNCTION (public\.)?fn_validate_document_transition\('issue_slips'\)\s*$/.test(Q.trig_is ?? ''), Q.trig_is);
check('POST-1-cf', 'trigger en cash_flow_documents (UPDATE OF status, arg correcto)',
  /BEFORE UPDATE OF status ON public\.cash_flow_documents/.test(Q.trig_cf ?? '') && /EXECUTE FUNCTION (public\.)?fn_validate_document_transition\('cash_flow_documents'\)\s*$/.test(Q.trig_cf ?? ''), Q.trig_cf);
check('POST-1-total', '9 triggers del validador en total tras M1 (6 originales + 3 nuevas; 10 desde 20261216160000 — 4ª superficie purchase_orders, misión ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001)',
  Q.total_triggers === 9 || Q.total_triggers === 10, Q.total_triggers);

// parity byte-exacto: bloque original del mapa como subcadena de la def viva
const origSrc = readFileSync(ORIGINAL, 'utf8');
const os = origSrc.indexOf('  v_valid_transitions := jsonb_build_object(');
const oe = origSrc.indexOf("    )\n  );", os); // cierre del último mapa original
const origBlock = origSrc.slice(os, oe + "    )".length);
const liveDef = Q.fn_def ?? '';
check('POST-2-parity', 'bloque original del mapa preservado byte-exacto en la def viva',
  liveDef.includes(origBlock), `bloque=${origBlock.length} chars`);
for (const key of ["'received_services'", "'issue_slips'", "'cash_flow_documents'"]) {
  check(`POST-2-key${key.replace(/[^a-z_]/g, '')}`, `clave nueva ${key} presente en el mapa vivo`, liveDef.includes(key));
}
check('POST-3-failclosed', 'semántica fail-closed intacta (IS NULL + COALESCE ×2 + RAISE)',
  liveDef.includes('IF (v_valid_transitions->v_table_name) IS NULL') &&
  (liveDef.match(/NOT COALESCE\(/g) ?? []).length === 2 &&
  liveDef.includes("RAISE EXCEPTION 'ERR_INVALID_TRANSITION"), 'OK');
check('POST-3-invoker', 'SECURITY INVOKER preservado (sin SECURITY DEFINER)',
  /RETURNS trigger/.test(liveDef) && !/SECURITY DEFINER/.test(liveDef), 'OK');

// ── Fase 4: batería de transiciones (BEGIN…ROLLBACK por caso) ────────────
console.log('\n[Fase 4] Batería de transiciones');
async function tx(stmt) { return q(`BEGIN;\n${stmt}\nROLLBACK;`); }
const accepted = (r) => [200, 201].includes(r.status) && !/ERR_INVALID_TRANSITION|42501|P0001/i.test(bodyStr(r));
const rejected = (r) => /ERR_INVALID_TRANSITION/.test(bodyStr(r));
// rechazo legítimo por CUALQUIER guard vivo (p. ej. el guard preexistente de
// inmutabilidad de servicios voided, 20261126120200 — defensa en profundidad;
// lo que importa es que la transición NO se aplique)
const rejectedAny = (r) => /P0001|42501|23502/.test(bodyStr(r)) && /ERR_/.test(bodyStr(r));

const FIX = {
  rs: (st) => `INSERT INTO public.received_services (store_id, service_number, service_date, service_type_name, supplier, total_amount, status)
        VALUES ('${STORE}', 'BATT-R12-SRV-' || floor(random()*1e6)::text, current_date, 'bateria-r12', 'Proveedor Bateria R12', 100, '${st}');`,
  is: (st) => `INSERT INTO public.issue_slips (store_id, slip_number, created_by, status, notes)
        VALUES ('${STORE}', 'BATT-R12-VS-' || floor(random()*1e6)::text, '${PROFILE}', '${st}', 'bateria r12');`,
  cf: (st) => `INSERT INTO public.cash_flow_documents (store_id, document_number, doc_type, concept, amount, currency, responsible_user_id, created_by, confirmed_by, justification, status)
        VALUES ('${STORE}', 'BATT-R12-CF-' || floor(random()*1e6)::text, 'egreso', 'otro_egreso', 100, 'CUP', '${PROFILE}', '${PROFILE}', '${PROFILE}', 'bateria r12', '${st}');`,
};
const FROM = { rs: 'received_services', is: 'issue_slips', cf: 'cash_flow_documents' };
const NUMCOL = { rs: 'service_number', is: 'slip_number', cf: 'document_number' };
async function trans(tab, stFrom, stTo) {
  return tx(`${FIX[tab](stFrom)}
    UPDATE public.${FROM[tab]} SET status = '${stTo}'
     WHERE ${NUMCOL[tab]} = (SELECT ${NUMCOL[tab]} FROM public.${FROM[tab]} WHERE ${NUMCOL[tab]} LIKE 'BATT-R12-%' ORDER BY created_at DESC LIMIT 1);`);
}

const cases = [
  // received_services — guard vivo 20261126120000:492-497
  ['T01-rs-draft-active',     'received_services draft→active OK (guard set_received_service_status)', () => trans('rs','draft','active'), accepted],
  ['T02-rs-draft-cancelled',  'received_services draft→cancelled OK', () => trans('rs','draft','cancelled'), accepted],
  ['T03-rs-active-voided',    'received_services active→voided OK (void con reversa)', () => trans('rs','active','voided'), accepted],
  ['T04-rs-active-cancelled', 'received_services active→cancelled RECHAZADO', () => trans('rs','active','cancelled'), rejected],
  ['T05-rs-draft-voided',     'received_services draft→voided RECHAZADO (el guard vivo tampoco lo permite)', () => trans('rs','draft','voided'), rejected],
  ['T06-rs-voided-active',    'received_services voided→active RECHAZADO (terminal; por el guard preexistente ERR_SERVICE_VOIDED o por el validador)', () => trans('rs','voided','active'), rejectedAny],
  // issue_slips — etapa revisión 20261031120100 + reversión 20260817000001
  ['T07-is-pend-completed',   'issue_slips pending→completed OK (confirm)', () => trans('is','pending','completed'), accepted],
  ['T08-is-pend-voided',      'issue_slips pending→voided OK (void con guard ERR_NOT_PENDING)', () => trans('is','pending','voided'), accepted],
  ['T09-is-comp-reversed',    'issue_slips completed→reversed OK (Devolver/V-03)', () => trans('is','completed','reversed'), accepted],
  ['T10-is-completed-voided', 'issue_slips completed→voided RECHAZADO (no existe writer vivo)', () => trans('is','completed','voided'), rejected],
  ['T11-is-pend-reversed',    'issue_slips pending→reversed RECHAZADO', () => trans('is','pending','reversed'), rejected],
  ['T12-is-reversed-pending', 'issue_slips reversed→pending RECHAZADO (terminal)', () => trans('is','reversed','pending'), rejected],
  // cash_flow_documents — anulación 20261021000001:765
  ['T13-cf-conf-anulado',     'cash_flow confirmado→anulado OK (anulación)', () => trans('cf','confirmado','anulado'), accepted],
  ['T14-cf-anulado-conf',     'cash_flow anulado→confirmado RECHAZADO (terminal)', () => trans('cf','anulado','confirmado'), rejected],
  ['T15-cf-same-value',       'cash_flow confirmado→confirmado OK (early return same-value)', () => trans('cf','confirmado','confirmado'), accepted],
];
for (const [id, desc, fn, assertFn] of cases) {
  const r = await fn();
  check(id, desc, assertFn(r), bodyStr(r).slice(0, 150));
}

// INSERT con status explícito (el trigger no dispara en INSERT; patrón canónico)
const ins = await tx(FIX.rs('draft'));
check('T16-insert', 'INSERT draft aceptado (sin trigger en INSERT, patrón canónico)', accepted(ins), bodyStr(ins).slice(0, 120));

// ── Fase 5: idempotencia ─────────────────────────────────────────────────
console.log('\n[Fase 5] Idempotencia');
const reapply = await q(MIG);
check('T19-reapply', 're-aplicación idempotente de la migración', [200, 201].includes(reapply.status) && !/ERROR/i.test(bodyStr(reapply)), [200, 201].includes(reapply.status) ? 'OK' : bodyStr(reapply).slice(0, 220));

// ── Fase 6: higiene (contajes read-only) ─────────────────────────────────
console.log('\n[Fase 6] Higiene');
const hyg = await q(`
  SELECT
    (SELECT count(*) FROM public.received_services WHERE service_number LIKE 'BATT-R12-%') AS residuo_rs,
    (SELECT count(*) FROM public.issue_slips WHERE slip_number LIKE 'BATT-R12-%') AS residuo_is,
    (SELECT count(*) FROM public.cash_flow_documents WHERE document_number LIKE 'BATT-R12-%') AS residuo_cf`);
const H = hyg.body?.[0] ?? {};
check('T20-higiene', 'cero residuos de la batería (ROLLBACK por caso)', (H.residuo_rs ?? 1) === 0 && (H.residuo_is ?? 1) === 0 && (H.residuo_cf ?? 1) === 0, JSON.stringify(H));

console.log(`\n═══ RESULTADO: ${pass} OK · ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
