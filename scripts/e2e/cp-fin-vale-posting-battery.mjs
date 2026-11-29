// scripts/e2e/cp-fin-vale-posting-battery.mjs — Batería CP-MASTER-001 (V2) · P1
// Bug de contabilización de vales de salida: causa raíz trigger/motor.
// ============================================================================
// MECANISMO (lección CP-INFRA-011 + patrón cp-fin-hardening-battery): TODO en
// UNA SOLA llamada multi-sentencia transaccional BEGIN ... ROLLBACK contra la
// BD E2E AISLADA (CostproE2E). DDL transaccional → cero residuos.
// Aislamiento: equivalente SQL del guard e2e/fixtures/assert-isolated-db de
// CP-INFRA-011 — la centinela public.e2e_is_isolated_db() se verifica DENTRO
// de la propia transacción y el REF está fijado fail-closed a CostproE2E.
//
// Estructura:
//   PRE    — reproduce el BUG con el código vivo: create_vale_salida (camino
//            real de la app) deja el vale completed SIN asiento y SIN fila en
//            fin_posting_errors (fallo 100% silencioso).
//   MIG    — aplica 20261129120000_cp_fin_fix_vale_posting.sql (despojada).
//   POST   — mismo camino real: asiento creado, posted, equilibrado, en la
//            generación ACTIVA; traza skip→resuelto; vale cost-0 →
//            SKIP_SIN_EFECTOS registrado; reintento idempotente (RPC y
//            trigger); recuperación de costo tardío (UPDATE total_cost).
//   ROLL   — aplica el rollback y verifica el estado vulnerable de vuelta.
//
// Sin PII: fixtures sintéticos con UUIDs de runtime. Sesiones reales: los
// llamados a la RPC se hacen como authenticated (JWT sub) y como
// service_role+p_user_id (el patrón exacto de /api/vale-salida).
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ROOT = new URL('../../', import.meta.url).pathname; // raíz del repo
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — FALLA CERRADA: único destino posible
const env = {};
for (const line of readFileSync(`${ROOT}.env`, 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const token = env.E2E_SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN;
if (!token) { console.error('FATAL: token ausente'); process.exit(1); }

const MIG = `${ROOT}supabase/migrations/20261129120000_cp_fin_fix_vale_posting.sql`;
const ROLL = `${ROOT}supabase/rollbacks/20261129120000_rollback_cp_fin_fix_vale_posting.sql`;
const OUT = `${ROOT}audit-evidence/CP-MASTER-001`;
mkdirSync(OUT, { recursive: true });

const strip = (f) => readFileSync(f, 'utf8')
  .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '').trim();
const M = strip(MIG);
const R = strip(ROLL);

const U = { adminT: randomUUID() };
const S1 = randomUUID(), G_act = randomUUID();
const P1 = randomUUID(), P2 = randomUUID();

const asUser = (u, role = 'authenticated') =>
  `SET LOCAL ROLE ${role};\nSET LOCAL request.jwt.claims TO '{"sub":"${u}","role":"${role}"}';`;
const asService = `SET LOCAL ROLE service_role;\nSET LOCAL request.jwt.claims TO '{"role":"service_role"}';`;
const asPostgres = `SET LOCAL ROLE postgres;\nSET LOCAL request.jwt.claims TO '{}';`;

const rpcVale = (notes, key, items, uid) =>
  `SELECT public.create_vale_salida(p_store_id := '${S1}', p_items := '${items}'::jsonb, p_production_order_id := NULL, p_notes := '${notes}', p_idempotency_key := '${key}', p_user_id := ${uid}, p_operation_date := NULL);`;

const docBy = (notes) => `(SELECT id FROM public.issue_slips WHERE notes='${notes}')`;
const entriesBy = (notes) => `(SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=${docBy(notes)})`;
const errBy = (notes) => `(SELECT count(*) FROM public.fin_posting_errors WHERE document_id=${docBy(notes)})`;

const sql = `
BEGIN;

DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ FIXTURES (todo se revierte al final) ══════════════════════════════════
INSERT INTO auth.users (id, email) VALUES ('${U.adminT}','bat-admint@cpmaster.invalid');
INSERT INTO public.stores (id, name) VALUES ('${S1}','BAT-CPM S1');
INSERT INTO public.user_store_memberships (user_id, store_id, role, status)
  VALUES ('${U.adminT}','${S1}','admin','active');
UPDATE public.profiles SET active_store_id='${S1}' WHERE id='${U.adminT}';

INSERT INTO public.products (id, store_id, name, sku, price, cost_average)
  VALUES ('${P1}','${S1}','BAT-Prod-1','BAT-CPM-001',10,10),
         ('${P2}','${S1}','BAT-Prod-2','BAT-CPM-002',0,0);
INSERT INTO public.inventory (store_id, product_id, quantity)
  VALUES ('${S1}','${P1}',100), ('${S1}','${P2}',100);

INSERT INTO public.fin_posting_generations (id, store_id, code, status)
  VALUES ('${G_act}','${S1}','GEN-BAT-CPM','active');

-- ═══ PRE — BUG con el código vivo (E2E = main) ═════════════════════════════
-- Camino REAL de la app (/api/vale-salida): service_role + p_user_id del JWT
${asService}
${rpcVale('BAT-PRE', 'bat-vale-pre-001', `[{"product_id":"${P1}","quantity":2}]`, `'${U.adminT}'`)}

-- Frontera de confianza: la RPC NO es ejecutable por authenticated directo
${asUser(U.adminT)}
DO $deny$
DECLARE v_err text; v_state text;
BEGIN
  BEGIN
    PERFORM public.create_vale_salida(p_store_id := '${S1}',
      p_items := '[{"product_id":"${P1}","quantity":1}]'::jsonb, p_notes := 'BAT-DENY',
      p_idempotency_key := 'bat-vale-deny-001', p_user_id := NULL);
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_err IS NULL OR (position('permission denied' in v_err) = 0 AND coalesce(v_state,'') <> '42501') THEN
    RAISE EXCEPTION 'DENY-1 FAILED: se esperaba permission denied, obtuve [%] %', v_state, coalesce(v_err, 'SIN ERROR');
  END IF;
END $deny$;
${asPostgres}
DO $pre$
DECLARE v int; v_cost numeric;
BEGIN
  SELECT total_cost INTO v_cost FROM public.issue_slips WHERE notes='BAT-PRE';
  IF v_cost IS NULL OR v_cost <> 20 THEN RAISE EXCEPTION 'PRE-0 FAILED: fixture mal puesto (total_cost=%)', v_cost; END IF;
  IF ${entriesBy('BAT-PRE')} <> 0 THEN RAISE EXCEPTION 'PRE-1 FAILED: se esperaban 0 asientos (bug), hay %', ${entriesBy('BAT-PRE')}; END IF;
  IF ${errBy('BAT-PRE')} <> 0 THEN RAISE EXCEPTION 'PRE-2 FAILED: se esperaban 0 filas en fin_posting_errors (fallo silencioso), hay %', ${errBy('BAT-PRE')}; END IF;
END $pre$;

-- ═══ MIG — aplicar la corrección (transaccional) ═══════════════════════════
${M}

-- ═══ POST — mismo camino real, con el fix ══════════════════════════════════
${asService}
${rpcVale('BAT-POST-1', 'bat-vale-post-001', `[{"product_id":"${P1}","quantity":2}]`, `'${U.adminT}'`)}
${asPostgres}
DO $post1$
DECLARE v int; v_bal numeric; v_status text; v_gen uuid; v_skip int; v_res int;
BEGIN
  SELECT count(*) INTO v FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=${docBy('BAT-POST-1')};
  IF v <> 1 THEN RAISE EXCEPTION 'POST-1 FAILED: se esperaba 1 asiento, hay %', v; END IF;
  SELECT status, generation_id INTO v_status, v_gen FROM public.fin_entries
    WHERE document_type='VALE_SALIDA' AND document_id=${docBy('BAT-POST-1')};
  IF v_status IS DISTINCT FROM 'posted' OR v_gen IS DISTINCT FROM '${G_act}' THEN
    RAISE EXCEPTION 'POST-2 FAILED: status=% gen=%', v_status, v_gen; END IF;
  SELECT coalesce(sum(CASE m.sense WHEN 'debito' THEN m.amount ELSE -m.amount END),0) INTO v_bal
    FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=${docBy('BAT-POST-1')});
  IF abs(v_bal) > 0.01 THEN RAISE EXCEPTION 'POST-3 FAILED: asiento descuadrado (%)', v_bal; END IF;
  SELECT count(*) INTO v FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=${docBy('BAT-POST-1')});
  IF v <> 2 THEN RAISE EXCEPTION 'POST-4 FAILED: se esperaban 2 movimientos (GAS_VALES/ACT_INVENTARIO), hay %', v; END IF;
  -- Traza skip → resuelto: el INSERT nació con cost 0 (SKIP_SIN_EFECTOS) y el
  -- UPDATE del costo real contabilizó y resolvió el skip.
  SELECT count(*) INTO v_skip FROM public.fin_posting_errors
    WHERE document_id=${docBy('BAT-POST-1')} AND error_code='SKIP_SIN_EFECTOS';
  SELECT count(*) INTO v_res FROM public.fin_posting_errors
    WHERE document_id=${docBy('BAT-POST-1')} AND resolved_at IS NOT NULL;
  IF v_skip <> 1 OR v_res <> 1 THEN RAISE EXCEPTION 'POST-5 FAILED: skip=% resueltos=% (esperado 1/1)', v_skip, v_res; END IF;
END $post1$;

-- Idempotencia del camino real: repetir el envío (misma idempotency_key)
${asService}
${rpcVale('BAT-POST-1', 'bat-vale-post-001', `[{"product_id":"${P1}","quantity":2}]`, `'${U.adminT}'`)}
${asPostgres}
DO $post2$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM public.issue_slips WHERE notes='BAT-POST-1';
  IF v <> 1 THEN RAISE EXCEPTION 'POST-6 FAILED: reintento RPC duplicó el vale (%)', v; END IF;
  IF ${entriesBy('BAT-POST-1')} <> 1 THEN RAISE EXCEPTION 'POST-7 FAILED: reintento RPC duplicó asientos (%)', ${entriesBy('BAT-POST-1')}; END IF;
END $post2$;

-- Vale con costo cero: sin asiento PERO con evidencia investigable (§5.5)
${asService}
${rpcVale('BAT-POST-0', 'bat-vale-post-000', `[{"product_id":"${P2}","quantity":1}]`, `'${U.adminT}'`)}
${asPostgres}
DO $post3$
DECLARE v int; v_att int;
BEGIN
  IF ${entriesBy('BAT-POST-0')} <> 0 THEN RAISE EXCEPTION 'POST-8 FAILED: vale cost-0 no debe tener asiento (%)', ${entriesBy('BAT-POST-0')}; END IF;
  SELECT count(*) INTO v FROM public.fin_posting_errors
    WHERE document_id=${docBy('BAT-POST-0')} AND error_code='SKIP_SIN_EFECTOS' AND resolved_at IS NULL;
  IF v <> 1 THEN RAISE EXCEPTION 'POST-9 FAILED: se esperaba 1 SKIP_SIN_EFECTOS pendiente, hay %', v; END IF;
  SELECT attempts INTO v_att FROM public.fin_posting_errors WHERE document_id=${docBy('BAT-POST-0')};
  IF v_att <> 1 THEN RAISE EXCEPTION 'POST-10 FAILED: attempts=% (esperado 1)', v_att; END IF;
END $post3$;

-- Recuperación de costo tardío (mecánica de regularización, in-transacción):
-- el vale PRE quedó sin asiento con el código viejo; al llegar el costo
-- definitivo por UPDATE el trigger reintenta y contabiliza.
UPDATE public.issue_slips SET total_cost = 777 WHERE notes='BAT-PRE';
DO $post4$
DECLARE v int; v_bal numeric;
BEGIN
  IF ${entriesBy('BAT-PRE')} <> 1 THEN RAISE EXCEPTION 'POST-11 FAILED: reintento por costo tardío no contabilizó (%)', ${entriesBy('BAT-PRE')}; END IF;
  SELECT coalesce(sum(CASE m.sense WHEN 'debito' THEN m.amount ELSE -m.amount END),0) INTO v_bal
    FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=${docBy('BAT-PRE')});
  IF abs(v_bal) > 0.01 THEN RAISE EXCEPTION 'POST-12 FAILED: asiento tardío descuadrado (%)', v_bal; END IF;
END $post4$;
-- Reintento sin cambio de costo: NO duplica (idempotencia del trigger)
UPDATE public.issue_slips SET total_cost = 777 WHERE notes='BAT-PRE';
DO $post5$
DECLARE v int;
BEGIN
  IF ${entriesBy('BAT-PRE')} <> 1 THEN RAISE EXCEPTION 'POST-13 FAILED: UPDATE sin cambio de costo duplicó asientos (%)', ${entriesBy('BAT-PRE')}; END IF;
END $post5$;

-- ═══ ROLL — rollback y estado vulnerable de vuelta ═════════════════════════
${R}
${asPostgres}
DO $rest1$
DECLARE v text;
BEGIN
  SELECT pg_get_triggerdef(t.oid) INTO v FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='issue_slips' AND t.tgname='fin_trg_issue_slips';
  IF v IS NULL OR position('UPDATE OF status' in v) = 0 OR position('total_cost' in v) <> 0 THEN
    RAISE EXCEPTION 'RESTORE-1 FAILED: trigger no restaurado [%]', coalesce(v,'AUSENTE'); END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND p.proname='fin_record_skip') THEN
    RAISE EXCEPTION 'RESTORE-2 FAILED: fin_record_skip sigue presente'; END IF;
END $rest1$;
${asService}
${rpcVale('BAT-RESTORE', 'bat-vale-restore-001', `[{"product_id":"${P1}","quantity":1}]`, `'${U.adminT}'`)}
${asPostgres}
DO $rest2$
DECLARE v int;
BEGIN
  IF ${entriesBy('BAT-RESTORE')} <> 0 THEN RAISE EXCEPTION 'RESTORE-3 FAILED: con el estado previo el vale no debe tener asiento (bug de vuelta) — hay %', ${entriesBy('BAT-RESTORE')}; END IF;
END $rest2$;

SELECT 'BATTERY-PASS' AS verdict;

ROLLBACK;
`;

writeFileSync(`${OUT}/cp-fin-vale-posting-battery.sql`, sql);
console.log(`Batería compuesta: ${sql.length} chars (${OUT}/cp-fin-vale-posting-battery.sql)`);

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const text = await res.text();
writeFileSync(`${OUT}/cp-fin-vale-posting-battery-result.json`, text);
if (res.status === 200 || res.status === 201) {
  const j = JSON.parse(text);
  const verdict = Array.isArray(j) ? (j[j.length - 1]?.verdict || j[0]?.verdict) : j?.r;
  console.log(verdict === 'BATTERY-PASS'
    ? 'BATTERY-PASS ✔ (PRE bug reproducido · POST fix verificado · RESTORE rollback correcto · cero residuos)'
    : `Resultado inesperado: ${JSON.stringify(j).slice(0, 600)}`);
  process.exit(verdict === 'BATTERY-PASS' ? 0 : 3);
} else {
  console.error(`HTTP ${res.status}:`, text.slice(0, 2500));
  process.exit(2);
}
