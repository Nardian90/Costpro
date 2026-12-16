#!/usr/bin/env node
/**
 * e2e-validate-r17.mjs — validación REAL de R-17 (PRO-004/DOC-004)
 * migración 20261216120000_cp_pro004_party_soft_delete_guard.sql
 * contra la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Qué valida: baja lógica simétrica de terceros —
 *   · guard prevent_hard_delete_party() + triggers BEFORE DELETE en
 *     customers/suppliers con exención E2E por el centinela
 *     e2e_is_isolated_db() (sin centinela ⇒ ERR_PARTY_HARD_DELETE_BLOCKED).
 *   · reset_store_data re-emitido: cuerpo vivo (20261021120000) preservado
 *     byte-exacto salvo las 2 sentencias convertidas a UPDATE is_active=false.
 *   · ACL de reset intacta (REVOKE FROM PUBLIC; EXECUTE solo postgres/service_role).
 *   · maquinaria E2E intacta: e2e_hard_delete_store funciona CON los triggers.
 *
 * Casos (cada caso BEGIN…ROLLBACK — cero residuos):
 *   PRE  centinela true + triggers previos (0 primera corrida; 2 re-runs)
 *   POST-1 triggers creados (definición canónica ×2)
 *   POST-2 parity byte-exacto de segmentos del cuerpo (pg_get_functiondef
 *          contra 20261021120000) + ausencia de hard delete de terceros
 *   POST-3 ACL del reset (anon/authenticated sin EXECUTE; service_role sí)
 *   T01/T02 exención E2E: DELETE con centinela vivo ⇒ PERMITIDO
 *   T03/T04 fail-closed: sin centinela (DROP transaccional) ⇒ BLOQUEADO
 *   T05 centinela restaurado tras los ROLLBACK (true)
 *   T06 reset REAL en tienda efímera: customers/suppliers permanecen con
 *       is_active=false; audit store_reset_completed; re-creación sin bloqueo
 *   T07 e2e_hard_delete_store funciona CON los triggers (desactiva USER)
 *   T08 higiene: cero residuos (ROLLBACK por caso)
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r17/e2e-validate-r17.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261216120000_cp_pro004_party_soft_delete_guard.sql');
const ORIGINAL = join(REPO, 'supabase/migrations/20261021120000_nulidad_compuesta_refunds_devolucion.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

let ACTOR = '33333333-3333-3333-3333-333333333333'; // sobrescrito por perfil real en PRE (FK audit_logs.user_id → profiles)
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

// ── Fase 1: PRE (read-only) ──────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT public.e2e_is_isolated_db()) AS sentinel,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE p.proname = 'prevent_hard_delete_party'
        AND t.tgrelid IN ('public.customers'::regclass, 'public.suppliers'::regclass)
        AND NOT t.tgisinternal) AS prev_triggers`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
check('PRE-sentinel', 'centinela E2E presente y true', P.sentinel === true, P.sentinel);
check('PRE-triggers', 'triggers previos del guard (0 primera corrida · 2 re-run)', P.prev_triggers === 0 || P.prev_triggers === 2, P.prev_triggers);
const profPick = await q(`SELECT id FROM public.profiles ORDER BY created_at LIMIT 1`);
ACTOR = profPick.body?.[0]?.id ?? ACTOR;
if (!ACTOR) { console.error('Sin perfil de prueba (FK audit_logs.user_id); abortar antes de aplicar DDL.'); process.exit(2); }
check('PRE-actor', 'perfil real para FK audit_logs.user_id', /^[0-9a-f-]{36}$/i.test(ACTOR), ACTOR);

// ── Fase 2: aplicación de la migración (batch DDL idempotente) ───────────
console.log('\n[Fase 2] Aplicación de la migración');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error', [200, 201].includes(apply.status) && !/ERROR/i.test(bodyStr(apply)), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.customers'::regclass AND p.proname='prevent_hard_delete_party'
        AND NOT t.tgisinternal) AS trig_c,
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.suppliers'::regclass AND p.proname='prevent_hard_delete_party'
        AND NOT t.tgisinternal) AS trig_s,
    (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='prevent_hard_delete_party') AS guard_def,
    (SELECT pg_get_functiondef('public.reset_store_data(uuid,boolean,uuid)'::regprocedure)) AS reset_def`);
const Q = post.body?.[0] ?? {};
check('POST-1-c', 'trigger BEFORE DELETE en customers (función correcta)',
  /BEFORE DELETE ON public\.customers/.test(Q.trig_c ?? '') && /EXECUTE FUNCTION (public\.)?prevent_hard_delete_party\(\)/.test(Q.trig_c ?? ''), Q.trig_c);
check('POST-1-s', 'trigger BEFORE DELETE en suppliers (función correcta)',
  /BEFORE DELETE ON public\.suppliers/.test(Q.trig_s ?? '') && /EXECUTE FUNCTION (public\.)?prevent_hard_delete_party\(\)/.test(Q.trig_s ?? ''), Q.trig_s);
check('POST-2-guard', 'guard vivo: centinela + fail-closed + mensaje de error',
  /e2e_is_isolated_db/.test(Q.guard_def ?? '') && /v_isolated\s*:=\s*false/.test(Q.guard_def ?? '') && /ERR_PARTY_HARD_DELETE_BLOCKED/.test(Q.guard_def ?? ''), 'OK');
check('POST-2-reset-sindel', 'reset vivo SIN hard delete de terceros',
  !/DELETE FROM customers/.test(Q.reset_def ?? '') && !/DELETE FROM suppliers/.test(Q.reset_def ?? ''), 'OK');
check('POST-2-reset-softdel', 'reset vivo con baja lógica (is_active=false ×2)',
  /UPDATE customers SET is_active = false[\s\S]*COALESCE\(is_active, true\)/.test(Q.reset_def ?? '') &&
  /UPDATE suppliers SET is_active = false[\s\S]*COALESCE\(is_active, true\)/.test(Q.reset_def ?? ''), 'OK');

// parity byte-exacto: segmentos del cuerpo original como subcadenas de la def viva
const origSrc = readFileSync(ORIGINAL, 'utf8');
const ob = origSrc.indexOf('AS $function$', origSrc.indexOf('CREATE OR REPLACE FUNCTION public.reset_store_data('));
const obodyStart = ob + 'AS $function$'.length;
const oclose = origSrc.indexOf('$function$', obodyStart);
const origBody = origSrc.slice(obodyStart, oclose);
const seg = (a, b) => {
  const i = origBody.indexOf(a);
  const j = origBody.indexOf(b, i) + b.length;
  return origBody.slice(i, j);
};
const segHead = origBody.slice(origBody.indexOf('DECLARE'), origBody.indexOf('  DELETE FROM quotations WHERE store_id = target_store_id;') + '  DELETE FROM quotations WHERE store_id = target_store_id;'.length);
const segMid = seg('  -- Bancos\n', '  -- Ofertas\n');
const segTail = seg('  -- Exchange rates\n', '  -- V4-2 fix: NULLificar category_id antes de borrar categories\n');
const segEnd = seg('  DELETE FROM categories WHERE store_id = target_store_id;\n', "jsonb_build_object('reset_by', v_caller_uid");
check('POST-2-parity-head', 'cuerpo original preservado: auth + validación + borrados previos (byte-exacto)',
  (Q.reset_def ?? '').includes(segHead), `seg=${segHead.length} chars`);
check('POST-2-parity-mid', 'cuerpo original preservado: tramo bancos/kardex (byte-exacto)',
  (Q.reset_def ?? '').includes(segMid), `seg=${segMid.length} chars`);
check('POST-2-parity-tail', 'cuerpo original preservado: tramo hasta V4-2 (byte-exacto)',
  (Q.reset_def ?? '').includes(segTail), `seg=${segTail.length} chars`);
check('POST-2-parity-end', 'cuerpo original preservado: desde categories hasta audit (byte-exacto)',
  (Q.reset_def ?? '').includes(segEnd), `seg=${segEnd.length} chars`);
check('POST-2-failclosed', 'guards fail-closed del reset intactos (auth/management/validación)',
  /ERR_UNAUTHORIZED/.test(Q.reset_def ?? '') && /ERR_MANAGEMENT_ACCESS_REQUIRED/.test(Q.reset_def ?? '') &&
  /ERR_STORE_VALIDATION_UNAVAILABLE/.test(Q.reset_def ?? '') && /validate_store_can_be_modified/.test(Q.reset_def ?? ''), 'OK');
{
  const acl = await q(`
    SELECT
      (SELECT has_function_privilege('anon', 'public.reset_store_data(uuid,boolean,uuid)', 'EXECUTE')) AS anon_exec,
      (SELECT has_function_privilege('authenticated', 'public.reset_store_data(uuid,boolean,uuid)', 'EXECUTE')) AS auth_exec,
      (SELECT has_function_privilege('service_role', 'public.reset_store_data(uuid,boolean,uuid)', 'EXECUTE')) AS sr_exec`);
  const A = acl.body?.[0] ?? {};
  check('POST-3-acl', 'ACL del reset intacta (anon/authenticated sin EXECUTE; service_role con)',
    A.anon_exec === false && A.auth_exec === false && A.sr_exec === true, `anon=${A.anon_exec} auth=${A.auth_exec} sr=${A.sr_exec}`);
}

// ── Fase 4: batería de comportamiento (BEGIN…ROLLBACK por caso) ──────────
console.log('\n[Fase 4] Batería de comportamiento');
async function tx(stmt) { return q(`BEGIN;\n${stmt}\nROLLBACK;`); }
const accepted = (r) => [200, 201].includes(r.status) && !/ERR_PARTY_HARD_DELETE_BLOCKED|42501|P0001/i.test(bodyStr(r));
const blocked = (r) => /ERR_PARTY_HARD_DELETE_BLOCKED/.test(bodyStr(r));

// T01/T02: exención E2E — con centinela vivo el hard delete PERMITE
{
  const r = await tx(`
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-allow-c' FROM _r17_s;
    INSERT INTO public.customers (store_id, name) SELECT id, '__r17_cliente__' FROM _r17_s;
    DELETE FROM public.customers WHERE store_id = (SELECT id FROM _r17_s);`);
  check('T01-allow-customers', 'centinela true ⇒ DELETE customers PERMITIDO en BD aislada', accepted(r), bodyStr(r).slice(0, 160));
}
{
  const r = await tx(`
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-allow-s' FROM _r17_s;
    INSERT INTO public.suppliers (store_id, name) SELECT id, '__r17_proveedor__' FROM _r17_s;
    DELETE FROM public.suppliers WHERE store_id = (SELECT id FROM _r17_s);`);
  check('T02-allow-suppliers', 'centinela true ⇒ DELETE suppliers PERMITIDO en BD aislada', accepted(r), bodyStr(r).slice(0, 160));
}

// T03/T04: fail-closed — sin centinela el guard BLOQUEA (DROP transaccional)
{
  const r = await tx(`
    DROP FUNCTION public.e2e_is_isolated_db();
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-block-c' FROM _r17_s;
    INSERT INTO public.customers (store_id, name) SELECT id, '__r17_cliente__' FROM _r17_s;
    DELETE FROM public.customers WHERE store_id = (SELECT id FROM _r17_s);`);
  check('T03-block-customers', 'sin centinela (producción) ⇒ DELETE customers BLOQUEADO', blocked(r), /ERR_PARTY_HARD_DELETE_BLOCKED/.test(bodyStr(r)) ? 'ERR_PARTY_HARD_DELETE_BLOCKED' : bodyStr(r).slice(0, 160));
}
{
  const r = await tx(`
    DROP FUNCTION public.e2e_is_isolated_db();
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-block-s' FROM _r17_s;
    INSERT INTO public.suppliers (store_id, name) SELECT id, '__r17_proveedor__' FROM _r17_s;
    DELETE FROM public.suppliers WHERE store_id = (SELECT id FROM _r17_s);`);
  check('T04-block-suppliers', 'sin centinela (producción) ⇒ DELETE suppliers BLOQUEADO', blocked(r), /ERR_PARTY_HARD_DELETE_BLOCKED/.test(bodyStr(r)) ? 'ERR_PARTY_HARD_DELETE_BLOCKED' : bodyStr(r).slice(0, 160));
}

// T05: centinela restaurado tras los ROLLBACK
{
  const r = await q(`SELECT public.e2e_is_isolated_db() AS v`);
  check('T05-sentinel-restored', 'centinela restaurado tras ROLLBACK (true)', r.body?.[0]?.v === true, r.body?.[0]?.v);
}

// T06: reset REAL en tienda efímera — baja lógica + re-creación
{
  const r = await tx(`
    SELECT set_config('request.jwt.claim.role','service_role',false),
           set_config('request.jwt.claim.sub','${ACTOR}',false);
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-reset' FROM _r17_s;
    INSERT INTO public.user_store_memberships (user_id, store_id, role, status)
      SELECT '${ACTOR}', id, 'admin', 'active' FROM _r17_s;
    INSERT INTO public.customers (store_id, name)
      SELECT id, '__r17_cliente_A__' FROM _r17_s;
    INSERT INTO public.customers (store_id, name)
      SELECT id, '__r17_cliente_B__' FROM _r17_s;
    INSERT INTO public.suppliers (store_id, name)
      SELECT id, '__r17_proveedor_A__' FROM _r17_s;
    SELECT public.reset_store_data((SELECT id FROM _r17_s), false, '${ACTOR}');
    SELECT
      (SELECT count(*) FROM public.customers WHERE store_id=(SELECT id FROM _r17_s)) AS cust_total,
      (SELECT count(*) FROM public.customers WHERE store_id=(SELECT id FROM _r17_s) AND COALESCE(is_active,true)) AS cust_active,
      (SELECT count(*) FROM public.suppliers WHERE store_id=(SELECT id FROM _r17_s)) AS supp_total,
      (SELECT count(*) FROM public.suppliers WHERE store_id=(SELECT id FROM _r17_s) AND COALESCE(is_active,true)) AS supp_active,
      (SELECT count(*) FROM public.audit_logs WHERE action='store_reset_completed' AND record_id=(SELECT id FROM _r17_s)) AS audit_rows;`);
  const rowsT6 = Array.isArray(r.body) ? r.body : [r.body?.[0] ?? {}];
  const B = rowsT6[rowsT6.length - 1] ?? {};
  const okReset = [200, 201].includes(r.status) && !/ERROR/i.test(bodyStr(r));
  check('T06-reset-run', 'reset_store_data ejecuta SIN error (auth service_role + membership efímera)', okReset, bodyStr(r).slice(0, 200));
  check('T06-cust-soft', 'clientes tras reset: 2 filas, 0 activas (baja lógica)', B.cust_total === 2 && B.cust_active === 0, `total=${B.cust_total} activas=${B.cust_active}`);
  check('T06-supp-soft', 'proveedores tras reset: 1 fila, 0 activas (baja lógica)', B.supp_total === 1 && B.supp_active === 0, `total=${B.supp_total} activas=${B.supp_active}`);
  check('T06-audit', 'auditoría store_reset_completed registrada', Number(B.audit_rows) >= 1, B.audit_rows);
  if (okReset) {
    const r2 = await tx(`
      CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
        SELECT gen_random_uuid() AS id;
      INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-recreate' FROM _r17_s;
      INSERT INTO public.suppliers (store_id, name) SELECT id, '__r17_dup__' FROM _r17_s;
      UPDATE public.suppliers SET is_active=false WHERE store_id=(SELECT id FROM _r17_s);
      INSERT INTO public.suppliers (store_id, name) SELECT id, '__r17_dup__' FROM _r17_s;
      SELECT count(*) AS n FROM public.suppliers WHERE store_id=(SELECT id FROM _r17_s) AND name='__r17_dup__';`);
    check('T06-recreate', 're-creación con nombre idéntico tras baja lógica (sin UNIQUE duro)', r2.body?.[0]?.n === 2 && [200, 201].includes(r2.status), `filas=${r2.body?.[0]?.n} ${bodyStr(r2).slice(0, 100)}`);
  } else {
    fail++;
    console.log('  FAIL [T06-recreate] omitido (reset no ejecutó)');
  }
}

// T07: maquinaria E2E intacta — e2e_hard_delete_store funciona CON los triggers.
// NOTA (hallazgo de la batería, interacción PREEXISTENTE sin relación con R-17):
// referenciar public.stores en el MISMO statement que el delete hace fallar el
// RI-check del trigger preexistente audit_store_changes (DELETE_STORE inserta
// audit_logs.store_id del row ya borrado). La llamada productiva real usa
// statement separado; aquí verificamos igualmente en statement aparte.
{
  const r = await tx(`
    CREATE TEMP TABLE _r17_s ON COMMIT DROP AS
      SELECT gen_random_uuid() AS id;
    INSERT INTO public.stores (id, name) SELECT id, 'E2E-R17-probe-harddelete' FROM _r17_s;
    INSERT INTO public.customers (store_id, name) SELECT id, '__r17_cliente_hd__' FROM _r17_s;
    CREATE TEMP TABLE _r17_hd ON COMMIT DROP AS
      SELECT public.e2e_hard_delete_store((SELECT id FROM _r17_s)) AS deleted;
    SELECT
      (SELECT deleted FROM _r17_hd) AS deleted,
      (SELECT count(*) FROM public.stores WHERE id IN (SELECT id FROM _r17_s)) AS gone,
      (SELECT count(*) FROM public.customers WHERE store_id IN (SELECT id FROM _r17_s)) AS cust_gone;`);
  const B = (Array.isArray(r.body) ? r.body[r.body.length - 1] : r.body?.[0]) ?? {};
  check('T07-e2e-harddelete', 'e2e_hard_delete_store OK con triggers instalados (tienda+clientes borrados)',
    B.deleted === true && B.gone === 0 && B.cust_gone === 0, `deleted=${B.deleted} store=${B.gone} cust=${B.cust_gone} ${[200,201].includes(r.status)?'':bodyStr(r).slice(0,160)}`);
}

// ── Fase 5: higiene ──────────────────────────────────────────────────────
console.log('\n[Fase 5] Higiene');
{
  const r = await q(`
    SELECT
      (SELECT count(*) FROM public.stores WHERE name LIKE 'E2E-R17-probe-%') AS residue_stores,
      (SELECT public.e2e_is_isolated_db()) AS sentinel`);
  const B = r.body?.[0] ?? {};
  check('T08-hygiene', 'cero residuos de tiendas R17 (ROLLBACK por caso) y centinela vivo', B.residue_stores === 0 && B.sentinel === true, `stores=${B.residue_stores} sentinel=${B.sentinel}`);
}

console.log(`\nRESULTADO: ${pass} OK · ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
