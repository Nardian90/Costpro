// scripts/e2e/cp-master-p3-coverage-battery.mjs — Batería CP-MASTER-001 (V2) · P3
// fin_coverage_report: cobertura contable por tienda/tipo + gate de gestión.
// ============================================================================
// MECANISMO (patrón cp-fin-vale-posting-battery): TODO en UNA SOLA llamada
// multi-sentencia transaccional BEGIN ... ROLLBACK contra la BD E2E AISLADA
// (CostproE2E). DDL transaccional → cero residuos. Aislamiento: equivalente
// SQL del guard e2e/fixtures/assert-isolated-db de CP-INFRA-011 — la
// centinela public.e2e_is_isolated_db() se verifica DENTRO de la propia
// transacción y el REF está fijado fail-closed a CostproE2E.
//
// Estructura:
//   FIX    — tienda sintética + GEN activa + 2 vales reales por el camino de
//            la app: uno con costo (>0) → asiento posted; uno de costo 0 →
//            SKIP_SIN_EFECTOS pendiente (fix 20261129120000 aplicado antes).
//   MIG    — aplica 20261129150000_cp_master_fin_coverage_report.sql.
//   POST   — cobertura con números EXACTOS (universo 2, con asiento 1, en
//            generación activa 1, sin asiento 1, errores pendientes 1);
//            gate de gestión: admin de la tienda OK; usuario ajeno DENEGADO;
//            consolidado sin ser admin DENEGADO.
//   ROLL   — rollback verificado.
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — FALLA CERRADA
const env = {};
for (const line of readFileSync(`${ROOT}.env`, 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const token = env.E2E_SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN;
if (!token) { console.error('FATAL: token ausente'); process.exit(1); }

const MIG = `${ROOT}supabase/migrations/20261129150000_cp_master_fin_coverage_report.sql`;
const ROLL = `${ROOT}supabase/rollbacks/20261129150000_rollback_cp_master_fin_coverage_report.sql`;
const OUT = `${ROOT}audit-evidence/CP-MASTER-001`;
mkdirSync(OUT, { recursive: true });

const strip = (f) => readFileSync(f, 'utf8')
  .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '').trim();
const M = strip(MIG);
const R = strip(ROLL);

const U = { adminT: randomUUID(), ajeno: randomUUID() };
const S1 = randomUUID();
const G_act = randomUUID();
const P1 = randomUUID(), P0 = randomUUID();

const asUser = (u, role = 'authenticated') =>
  `SET LOCAL ROLE ${role};\nSET LOCAL request.jwt.claims TO '{"sub":"${u}","role":"${role}"}';`;
const asService = `SET LOCAL ROLE service_role;\nSET LOCAL request.jwt.claims TO '{"role":"service_role"}';`;
const asPostgres = `SET LOCAL ROLE postgres;\nSET LOCAL request.jwt.claims TO '{}';`;

const rpcVale = (notes, key, items, uid) =>
  `SELECT public.create_vale_salida(p_store_id := '${S1}', p_items := '${items}'::jsonb, p_production_order_id := NULL, p_notes := '${notes}', p_idempotency_key := '${key}', p_user_id := ${uid}, p_operation_date := NULL);`;

const cov = (s) => `SELECT * FROM public.fin_coverage_report(${s})`;

const sql = `
BEGIN;

DO $guard$
BEGIN
  IF NOT public.e2e_is_isolated_db() THEN
    RAISE EXCEPTION 'BATTERY-PRECOND: la BD destino NO es la aislada (centinela false) — ABORT';
  END IF;
END $guard$;

-- ═══ FIXTURES (todo se revierte al final) ══════════════════════════════════
INSERT INTO auth.users (id, email) VALUES ('${U.adminT}','bat-p3-admint@cpmaster.invalid'),('${U.ajeno}','bat-p3-ajeno@cpmaster.invalid');
${asService}
INSERT INTO public.stores (id, name, created_by) VALUES ('${S1}','BAT-CPM-P3-S1','${U.adminT}');
${asPostgres}
-- usuario ajeno SIN membresía a S1 (solo perfil)
INSERT INTO public.products (id, store_id, name, sku, price, cost_average)
  VALUES ('${P1}','${S1}','BAT-Prod-P3-1','BAT-CPM-P3-01',10,10),
         ('${P0}','${S1}','BAT-Prod-P3-0','BAT-CPM-P3-00',0,0);
INSERT INTO public.inventory (store_id, product_id, quantity) VALUES ('${S1}','${P1}',100), ('${S1}','${P0}',100);
INSERT INTO public.fin_posting_generations (id, store_id, code, status) VALUES ('${G_act}','${S1}','GEN-BAT-P3','active');

-- Fix de vales YA aplicado persistentemente en E2E (ciclo 2): el vale cost-0
-- genera SKIP_SIN_EFECTOS; el de costo real, asiento posted.
${asService}
${rpcVale('BAT-P3-CON', 'bat-p3-con-001', `[{"product_id":"${P1}","quantity":2}]`, `'${U.adminT}'`)}
${rpcVale('BAT-P3-CERO', 'bat-p3-cero-001', `[{"product_id":"${P0}","quantity":1}]`, `'${U.adminT}'`)}
${asPostgres}

-- ═══ MIG — crear fin_coverage_report (transaccional) ═══════════════════════
${M}

-- ═══ POST-1 — números EXACTOS para VALE_SALIDA de la tienda fixture ═══════
${asUser(U.adminT)}
CREATE TEMP TABLE bat_cov AS ${cov(`'${S1}'`)};
${asPostgres}
DO $post1$
DECLARE v record;
BEGIN
  SELECT * INTO v FROM bat_cov WHERE doc_type='VALE_SALIDA';
  IF NOT FOUND THEN RAISE EXCEPTION 'POST-1 FAILED: fila VALE_SALIDA ausente (¿gate o esquema?)'; END IF;
  IF v.universo <> 2 THEN RAISE EXCEPTION 'POST-2 FAILED: universo=% (esperado 2)', v.universo; END IF;
  IF v.con_asiento <> 1 THEN RAISE EXCEPTION 'POST-3 FAILED: con_asiento=% (esperado 1)', v.con_asiento; END IF;
  IF v.en_generacion_activa <> 1 THEN RAISE EXCEPTION 'POST-4 FAILED: en_activa=% (esperado 1)', v.en_generacion_activa; END IF;
  IF v.sin_asiento <> 1 THEN RAISE EXCEPTION 'POST-5 FAILED: sin_asiento=% (esperado 1)', v.sin_asiento; END IF;
  IF v.errores_pendientes <> 1 THEN RAISE EXCEPTION 'POST-6 FAILED: errores_pendientes=% (esperado 1: SKIP_SIN_EFECTOS del vale cost-0)', v.errores_pendientes; END IF;
  IF v.ultimo_documento IS NULL OR v.ultimo_asiento IS NULL THEN RAISE EXCEPTION 'POST-7 FAILED: marcas temporales ausentes'; END IF;
END $post1$;

-- ═══ POST-2 — gate de gestión (como usuario AJENO, sin membresía) ════════════
${asUser(U.ajeno)}
DO $post2$
DECLARE v_err text; v_state text;
BEGIN
  -- ajeno sin membresía: DENEGADO
  BEGIN
    PERFORM public.fin_coverage_report('${S1}');
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; v_state := SQLSTATE; END;
  IF v_err IS NULL OR (position('permission denied' in v_err) = 0 AND position('ERR_PERMISSION_DENIED' in v_err) = 0) THEN
    RAISE EXCEPTION 'POST-8 FAILED: se esperaba denegación para ajeno, obtuve [%]', coalesce(v_err,'NADA'); END IF;
  -- consolidado sin ser admin: DENEGADO
  BEGIN
    PERFORM public.fin_coverage_report(NULL);
    v_err := NULL;
  EXCEPTION WHEN others THEN v_err := SQLERRM; END;
  IF v_err IS NULL OR (position('permission denied' in v_err) = 0 AND position('ERR_PERMISSION_DENIED' in v_err) = 0) THEN
    RAISE EXCEPTION 'POST-9 FAILED: consolidado sin admin no fue denegado'; END IF;
END $post2$;

-- ═══ POST-3 — ida y vuelta del filtro de tienda: filas solo de SU tienda ════
${asUser(U.adminT)}
DELETE FROM bat_cov;
INSERT INTO bat_cov SELECT * FROM public.fin_coverage_report('${S1}');
${asPostgres}
DO $post3$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM bat_cov WHERE store_id::text <> '${S1}';
  IF v <> 0 THEN RAISE EXCEPTION 'POST-10 FAILED: filtrado por tienda devolvió filas ajenas (%)', v; END IF;
END $post3$;

-- ═══ ROLL — rollback verificado ═══════════════════════════════════════════
${R}
${asPostgres}
DO $rest$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND p.proname='fin_coverage_report') THEN
    RAISE EXCEPTION 'RESTORE-1 FAILED: la función sigue presente'; END IF;
END $rest$;

ROLLBACK;
SELECT 'BATTERY-PASS' AS verdict;
`;

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: sql }),
});
const text = await res.text();
writeFileSync(`${OUT}/cp-master-p3-coverage-battery-result.json`,
  JSON.stringify({ generated: new Date().toISOString(), ok: res.ok, http: res.status, out: text.slice(0, 3000) }, null, 2));
console.log(text.slice(0, 1200));
process.exit(res.ok && text.includes('BATTERY-PASS') ? 0 : 1);
