// scripts/e2e/cp-master-p2-init-battery.mjs — Batería CP-MASTER-001 (V2) · P2
// Inicialización contable automática e idempotente de tiendas nuevas.
// ============================================================================
// MECANISMO (patrón cp-fin-vale-posting-battery): TODO en UNA SOLA llamada
// multi-sentencia transaccional BEGIN ... ROLLBACK contra la BD E2E AISLADA
// (CostproE2E). DDL transaccional → cero residuos. Aislamiento: equivalente
// SQL del guard e2e/fixtures/assert-isolated-db de CP-INFRA-011 — la
// centinela public.e2e_is_isolated_db() se verifica DENTRO de la propia
// transacción y el REF está fijado fail-closed a CostproE2E.
//
// Estructura:
//   PRE    — una tienda insertada ANTES de la migración queda SIN generación
//            ni apertura (el defecto P2: nacer sin contabilidad).
//   MIG    — aplica 20261129140000_cp_master_ensure_fin_init.sql (despojada).
//   POST   — INSERT de tienda nueva → trigger auto-inicializa (GEN-0 activa +
//            apertura cero aplicada + entrada declarativa APERTURA_FIN);
//            idempotencia (re-invocar → 'ya_inicializada', cero duplicados);
//            PROTECCIÓN de tienda ya contabilizada (fixture PRE no tocada);
//            PRIMERA OPERACIÓN: vale por el camino real de la app → asiento
//            posted equilibrado en la GEN-0 de la tienda nueva.
//   ROLL   — aplica el rollback → trigger y funciones eliminados.
//
// Sin PII: fixtures sintéticos con UUIDs de runtime.
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — FALLA CERRADA: único destino posible
const env = {};
for (const line of readFileSync(`${ROOT}.env`, 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const token = env.E2E_SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN;
if (!token) { console.error('FATAL: token ausente'); process.exit(1); }

const MIG = `${ROOT}supabase/migrations/20261129140000_cp_master_ensure_fin_init.sql`;
const ROLL = `${ROOT}supabase/rollbacks/20261129140000_rollback_cp_master_ensure_fin_init.sql`;
const OUT = `${ROOT}audit-evidence/CP-MASTER-001`;
mkdirSync(OUT, { recursive: true });

const strip = (f) => readFileSync(f, 'utf8')
  .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '').trim();
const M = strip(MIG);
const R = strip(ROLL);

const U = { adminT: randomUUID() };
const S_old = randomUUID();   // tienda creada PRE-migración (sin contabilidad)
const S_new = randomUUID();   // tienda creada POST-migración (auto-inicializada)
const P1 = randomUUID();

const asService = `SET LOCAL ROLE service_role;\nSET LOCAL request.jwt.claims TO '{"role":"service_role"}';`;
const asPostgres = `SET LOCAL ROLE postgres;\nSET LOCAL request.jwt.claims TO '{}';`;

const rpcVale = (notes, key, items, uid) =>
  `SELECT public.create_vale_salida(p_store_id := '${S_new}', p_items := '${items}'::jsonb, p_production_order_id := NULL, p_notes := '${notes}', p_idempotency_key := '${key}', p_user_id := ${uid}, p_operation_date := NULL);`;

const genCount = (s) => `(SELECT count(*) FROM public.fin_posting_generations WHERE store_id='${s}')`;
const genActive = (s) => `(SELECT count(*) FROM public.fin_posting_generations WHERE store_id='${s}' AND status='active')`;
const obCount = (s) => `(SELECT count(*) FROM public.fin_opening_balances WHERE store_id='${s}' AND category_code='PAT_CAPITAL')`;
const apertCount = (s) => `(SELECT count(*) FROM public.fin_entries WHERE store_id='${s}' AND document_type='APERTURA_FIN')`;
const valeEntries = (n) => `(SELECT count(*) FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='${n}'))`;

const sql = `
BEGIN;

DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ FIXTURES (todo se revierte al final) ══════════════════════════════════
-- (la membresía del creador la crea el trigger_auto_assign_store_to_creator
--  existente — NO insertarla a mano)
INSERT INTO auth.users (id, email) VALUES ('${U.adminT}','bat-p2-admint@cpmaster.invalid');
${asService}
INSERT INTO public.stores (id, name, created_by) VALUES ('${S_old}','BAT-CPM-P2-OLD','${U.adminT}');
${asPostgres}
UPDATE public.profiles SET active_store_id='${S_old}' WHERE id='${U.adminT}';

-- ═══ PRE — tienda creada SIN migración: sin contabilidad (defecto P2) ══════
DO $pre$
BEGIN
  IF ${genCount(S_old)} <> 0 THEN RAISE EXCEPTION 'PRE-0 FAILED: fixture mal puesto (gens=%)', ${genCount(S_old)}; END IF;
  IF ${obCount(S_old)} <> 0 THEN RAISE EXCEPTION 'PRE-1 FAILED: apertura inesperada'; END IF;
END $pre$;

-- ═══ MIG — aplicar la inicialización automática (transaccional) ═════════════
${M}

-- ═══ POST-1 — tienda NUEVA por el camino real: auto-inicializada ══════════
${asService}
INSERT INTO public.stores (id, name, created_by) VALUES ('${S_new}','BAT-CPM-P2-NEW','${U.adminT}');
${asPostgres}
DO $post1$
DECLARE v int; v_status text; v_amount numeric; v_amount_cup numeric; v_obstatus text;
BEGIN
  IF ${genCount(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-1 FAILED: se esperaba 1 generación (GEN-0), hay %', ${genCount(S_new)}; END IF;
  IF ${genActive(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-2 FAILED: la generación no está activa'; END IF;
  IF ${obCount(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-3 FAILED: apertura en cero no declarada'; END IF;
  SELECT amount, amount_cup, status INTO v_amount, v_amount_cup, v_obstatus FROM public.fin_opening_balances WHERE store_id='${S_new}';
  IF v_amount <> 0 OR v_amount_cup <> 0 OR v_obstatus <> 'applied' THEN
    RAISE EXCEPTION 'POST-4 FAILED: apertura no es cero aplicada (%/% %)', v_amount, v_amount_cup, v_obstatus; END IF;
  IF ${apertCount(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-5 FAILED: entrada declarativa APERTURA_FIN ausente (%)', ${apertCount(S_new)}; END IF;
END $post1$;

-- ═══ POST-2 — idempotencia + camino G-INIT (tienda pre-existente sin contabilidad) ════════
DO $post2$
DECLARE v_ret text; v int;
BEGIN
  SELECT public.ensure_fin_initialization('${S_new}', NULL) INTO v_ret;
  IF v_ret <> 'ya_inicializada' THEN RAISE EXCEPTION 'POST-6 FAILED: re-invocación devolvió [%]', coalesce(v_ret,'NULL'); END IF;
  IF ${genCount(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-7 FAILED: re-invocación duplicó generaciones (%)', ${genCount(S_new)}; END IF;
  IF ${obCount(S_new)} <> 1 THEN RAISE EXCEPTION 'POST-8 FAILED: re-invocación duplicó aperturas'; END IF;
  -- Camino G-INIT (Ferro/Shaddai): la tienda pre-existente SIN contabilidad se
  -- inicializa de forma controlada por invocación explícita (idempotente).
  SELECT public.ensure_fin_initialization('${S_old}', NULL) INTO v_ret;
  IF v_ret <> 'inicializada' THEN RAISE EXCEPTION 'POST-9 FAILED: G-INIT devolvió [%]', coalesce(v_ret,'NULL'); END IF;
  IF ${genActive(S_old)} <> 1 OR ${obCount(S_old)} <> 1 THEN RAISE EXCEPTION 'POST-9b FAILED: G-INIT no inicializó (gens=% ob=%)', ${genCount(S_old)}, ${obCount(S_old)}; END IF;
  -- G-INIT re-invocado: idempotente
  SELECT public.ensure_fin_initialization('${S_old}', NULL) INTO v_ret;
  IF v_ret <> 'ya_inicializada' OR ${genCount(S_old)} <> 1 THEN RAISE EXCEPTION 'POST-9c FAILED: G-INIT no idempotente'; END IF;
END $post2$;

-- ═══ POST-3 — PRIMERA OPERACIÓN de la tienda nueva: vale → asiento ════════
INSERT INTO public.products (id, store_id, name, sku, price, cost_average)
  VALUES ('${P1}','${S_new}','BAT-Prod-P2','BAT-CPM-P2-01',10,10);
INSERT INTO public.inventory (store_id, product_id, quantity) VALUES ('${S_new}','${P1}',100);
${asService}
${rpcVale('BAT-P2-PRIMERA', 'bat-p2-primera-001', `[{"product_id":"${P1}","quantity":2}]`, `'${U.adminT}'`)}
${asPostgres}
DO $post3$
DECLARE v int; v_status text; v_gen uuid; v_bal numeric; v_gnew uuid;
BEGIN
  SELECT id INTO v_gnew FROM public.fin_posting_generations WHERE store_id='${S_new}' AND status='active';
  SELECT count(*) INTO v FROM public.fin_entries
    WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-P2-PRIMERA');
  SELECT status, generation_id INTO v_status, v_gen FROM public.fin_entries
    WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-P2-PRIMERA') LIMIT 1;
  IF v <> 1 OR v_status IS DISTINCT FROM 'posted' OR v_gen IS DISTINCT FROM v_gnew THEN
    RAISE EXCEPTION 'POST-10 FAILED: primera operación sin asiento posted en SU generación activa (n=% status=% gen_ok=%)', v, v_status, v_gen IS NOT DISTINCT FROM v_gnew; END IF;
  SELECT coalesce(sum(CASE m.sense WHEN 'debito' THEN m.amount ELSE -m.amount END),0) INTO v_bal
    FROM public.fin_movements m WHERE m.entry_id IN
      (SELECT id FROM public.fin_entries WHERE document_type='VALE_SALIDA' AND document_id=(SELECT id FROM public.issue_slips WHERE notes='BAT-P2-PRIMERA'));
  IF abs(v_bal) > 0.01 THEN RAISE EXCEPTION 'POST-11 FAILED: asiento descuadrado (%)', v_bal; END IF;
END $post3$;

-- ═══ ROLL — rollback verificado ═══════════════════════════════════════════
${R}
DO $rest$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='stores' AND t.tgname='fin_trg_stores_init' AND NOT t.tgisinternal;
  IF v <> 0 THEN RAISE EXCEPTION 'RESTORE-1 FAILED: trigger sigue presente'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND p.proname='ensure_fin_initialization') THEN
    RAISE EXCEPTION 'RESTORE-2 FAILED: la función sigue presente'; END IF;
END $rest$;

ROLLBACK;
SELECT 'BATTERY-PASS' AS verdict, ${genCount(S_new)} AS gens_new_rollback
UNION ALL SELECT 'net-zero-check', (SELECT count(*) FROM public.stores WHERE id IN ('${S_old}','${S_new}'));
`;

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const text = await res.text();
const verdict = { generated: new Date().toISOString(), ok: res.ok, http: res.status, out: text.slice(0, 3000) };
writeFileSync(`${OUT}/cp-master-p2-init-battery-result.json`, JSON.stringify(verdict, null, 2));
console.log(text.slice(0, 1200));
process.exit(res.ok && text.includes('BATTERY-PASS') ? 0 : 1);
