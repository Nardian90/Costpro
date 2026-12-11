#!/usr/bin/env node
/**
 * archsec-d1d4-battery-e2e.mjs — ADNEGOCIO-ARCH-SEC-D1-D4-001 · FASE 5.
 * ─────────────────────────────────────────────────────────────────────────
 * Batería de pruebas EFECTIVAS del endurecimiento D1-D4 sobre la BD AISLADA
 * CostproE2E (lguovmvrozxgssupkwpf):
 *
 *  PRE       — captura el estado previo y valida que coincide con el esperado
 *              (políticas unilaterales D1/D2, spol_read USING(true) D4, RPC sin
 *              acote de tienda D3). Si el PRE no coincide: ABORTA (fail-closed).
 *  APLICAR   — aplica la migración REAL (supabase/migrations/
 *              20261211120000_arch_sec_d1_d4_received_services_hardening.sql).
 *  NEGATIVOS — con roles reales (SET LOCAL ROLE authenticated + claims):
 *              D1 vínculo cross-store → 42501 · D2 distribución cross-store →
 *              42501 · D3 análisis víctima con distribución contaminada →
 *              importe externo EXCLUIDO (0) · D4 lectura cross-store → invisible.
 *  POSITIVOS — misma-tienda permitida (D1/D2), RPC legítimo 50→50, vínculos
 *              propios visibles, service_role RPC + INSERT legítimo operativo.
 *  CONTRATO  — firma/retorno/SD/search_path/ACL del RPC intactos; políticas no
 *              relacionadas del dominio intactas; datos intactos.
 *  IDEM     — re-ejecución de la migración sin error ni cambio de estado.
 *  ROLLBACK — aplica el rollback documentado, verifica el PRE restaurado y
 *              re-aplica la migración (queda endurecida al final).
 *  NET-ZERO — todos los datos del experimento viven en BEGIN…ROLLBACK.
 *
 * Uso:  set -a; source .env; set +a; node scripts/e2e/archsec-d1d4-battery-e2e.mjs
 * Salida: JSON de evidencia por stdout + resumen PASS/FAIL (exit 0/1).
 * ─────────────────────────────────────────────────────────────────────────
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const E2E_REF = process.env.E2E_ALLOWED_REMOTE_REF || 'lguovmvrozxgssupkwpf';
const E2E_URL = process.env.E2E_SUPABASE_URL;
const MGMT = process.env.SUPABASE_ACCESS_TOKEN;
const MIG_REL = 'supabase/migrations/20261211120000_arch_sec_d1_d4_received_services_hardening.sql';
const RBK_REL = 'supabase/rollbacks/20261211120000_rollback_arch_sec_d1_d4_received_services_hardening.sql';

for (const v of ['E2E_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN']) {
  if (!process.env[v]) { console.error(`FALLO: falta ${v}`); process.exit(2); }
}

/* — Guard de aislamiento (CP-INFRA-011): fail-closed antes de tocar nada — */
const { assertIsolatedDb } = await import(join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs'));
await assertIsolatedDb();

const apiBase = `https://api.supabase.com/v1/projects/${E2E_REF}/database/query`;
async function q(sql) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 400); }
  return { status: res.status, ok: res.ok, body };
}
const MIG = readFileSync(join(REPO, MIG_REL), 'utf8');
const RBK = readFileSync(join(REPO, RBK_REL), 'utf8');
const MIG_SHA = createHash('sha256').update(MIG).digest('hex');

// ── Constantes del piloto E2E (verificadas en f1-exploracion-e2e.json) ──
const B1 = 'cc0000b1-0000-4000-8000-00000000000a';           // Tienda Verificación 1 (miembro)
const QA = '11111111-aaaa-4bbb-8ccc-00000000e2e1';            // Tienda QA Correcciones (víctima)
const USER_B1 = 'cc0000c1-0000-4000-8000-00000000000a';       // encargado activo de B1+B2 (sin QA)
const R_QA = '3dd13315-3d88-4b71-b477-286f993275cb';          // recepción active de QA
const RI_QA = 'e08d8b67-f967-4df0-b2a5-10f28aba8211';         // ítem de R_QA (producto de QA)
const P_QA = '7e9d0b7e-0edb-4e69-a5e4-8046361fe701';          // producto de QA
const CLAIMS = `{"sub":"${USER_B1}","role":"authenticated"}`;

const S_A = randomUUID();   // servicio active de B1 (accesible para el usuario)
const S_QA = randomUUID();  // servicio active de QA (NO accesible)
const R_A = randomUUID();   // recepción de B1 (en la tx desechable)
const RI_A = randomUUID();  // ítem de R_A
const PO = randomUUID();    // orden de producción de B1
let P_B1 = '';
{
  const r = await q(`SELECT id FROM products WHERE store_id='${B1}' AND is_active=true LIMIT 1;`);
  P_B1 = r.body?.[0]?.id || '';
  if (!P_B1) { console.error('FALLO: sin producto activo en B1 para el experimento'); process.exit(2); }
}

const DATA = `
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'D14-VAL-A', CURRENT_DATE, 'D14 Tipo', 50, 'active', 'Validacion D1-D4');
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_QA}', '${QA}', 'D14-VAL-QA', CURRENT_DATE, 'D14 Tipo QA', 60, 'active', 'Validacion D1-D4');
INSERT INTO receipts (id, store_id) VALUES ('${R_A}', '${B1}');
INSERT INTO receipt_items (id, receipt_id, product_id, quantity, unit_cost)
  VALUES ('${RI_A}', '${R_A}', '${P_B1}', 1, 10);
INSERT INTO production_orders (id, store_id, order_number) VALUES ('${PO}', '${B1}', 'D14-VAL-PO');
INSERT INTO service_production_order_links (service_id, production_order_id) VALUES ('${S_A}', '${PO}');
INSERT INTO service_production_order_links (service_id, production_order_id) VALUES ('${S_QA}', '${PO}');
`;

const out = {
  mision: 'ADNEGOCIO-ARCH-SEC-D1-D4-001', base: 'CostproE2E (lguovmvrozxgssupkwpf) — BD aislada',
  migracion: MIG_REL, sha256: MIG_SHA, actores: { usuario: USER_B1, tienda_accesible: B1, tienda_victima: QA },
  resultados: [], resumen: {},
};

function record(grupo, nombre, ok, detalle) {
  out.resultados.push({ grupo, nombre, ok, detalle: detalle === undefined ? null : String(detalle).slice(0, 220) });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} [${grupo}] ${nombre}${detalle !== undefined ? ' — ' + String(detalle).slice(0, 160) : ''}`);
}
const expect42501 = (r) => r.ok === false && /42501|row-level security/i.test(JSON.stringify(r.body));
const summary = () => {
  const total = out.resultados.length, pass = out.resultados.filter(x => x.ok).length;
  out.resumen = { total, pass, fail: total - pass };
  console.log(`\n== RESUMEN: ${pass}/${total} PASS, ${total - pass} FAIL ==`);
  return total === pass;
};

/* ═══ PRE: estado previo esperado (vulnerable) — fail-closed ═══ */
console.log('== PRE: captura del estado previo en CostproE2E ==');
const pre = (await q(`
  SELECT
    (SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_reception_links' AND pol.polname='srl_insert_authenticated') AS wc_srl,
    (SELECT pg_get_expr(pol.polwithcheck, pol.polrelid) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_cost_distributions' AND pol.polname='scd_insert_authenticated') AS wc_scd,
    (SELECT pg_get_expr(pol.polqual, pol.polrelid) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_production_order_links' AND pol.polname='spol_read') AS us_spol,
    (SELECT p.prosrc LIKE '%rsx.store_id = p_store_id%' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_acotado,
    (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('service_reception_links','service_cost_distributions','service_production_order_links')) AS politicas_dominio;
`)).body?.[0];
out.pre = pre;
console.log('  PRE:', JSON.stringify(pre));

const yaEndurecida = pre?.rpc_acotado === true;
if (yaEndurecida) {
  console.error('\nFALLO fail-closed: la BD aislada YA está endurecida D1-D4 (rpc_acotado=true). Para re-rodar la batería completa, restaurar antes el PRE con el rollback documentado.');
  process.exit(1);
}
if (!pre || !pre.wc_srl || !pre.wc_scd || pre.us_spol !== 'true' || pre.rpc_acotado !== false) {
  console.error('\nFALLO fail-closed: el PRE no coincide con el esperado (políticas unilaterales + spol USING true + RPC sin acote). Abortando SIN escribir.');
  process.exit(1);
}

/* ═══ APLICAR la migración REAL ═══ */
console.log('\n== Aplicación de la migración REAL en CostproE2E ==');
const applyRes = await q(MIG);
if (!applyRes.ok) { console.error('FALLO al aplicar:', JSON.stringify(applyRes.body).slice(0, 400)); process.exit(1); }
console.log('  SQL aplicado sin error (verificación fail-closed interna superada).');
await q("NOTIFY pgrst, 'reload schema';");
console.log("  NOTIFY pgrst (reload) enviado.");

/* ═══ NEGATIVOS (roles reales) ═══ */
console.log('\n== NEGATIVOS: cross-store denegado (roles reales) ==');
const rD1 = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_QA}', 100, 100);
ROLLBACK;`);
record('D1', 'vínculo servicio B1 → recepción QA denegado (42501)', expect42501(rD1), JSON.stringify(rD1.body).slice(0, 200));

const rD2 = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
ROLLBACK;`);
record('D2', 'distribución servicio B1 → ítem QA denegada (42501)', expect42501(rD2), JSON.stringify(rD2.body).slice(0, 200));

// D4: el usuario de B1 solo ve el vínculo del servicio de B1 (el de QA invisible).
const rD4 = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
SELECT count(*) AS visibles FROM service_production_order_links WHERE service_id IN ('${S_A}','${S_QA}');
ROLLBACK;`);
const d4n = Array.isArray(rD4.body) ? rD4.body[0] : null;
record('D4', 'lectura cross-store invisible (vínculos del experimento visibles = 1)', d4n?.visibles === 1 || Number(d4n?.visibles) === 1, JSON.stringify(rD4.body).slice(0, 200));

// D3: análisis de la víctima (QA) con distribución contaminada EXCLUIDA.
// La distribución la inserta postgres (canal server) para aislar el efecto del RPC.
const rD3 = await q(`
BEGIN;
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'D14-VAL-A', CURRENT_DATE, 'D14 Tipo', 50, 'active', 'Validacion D1-D4');
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
SELECT service_amount FROM public.get_product_cost_analysis('${P_QA}', '${QA}');
ROLLBACK;`);
const d3row = Array.isArray(rD3.body) ? rD3.body[0] : null;
record('D3', 'importe externo excluido del análisis de la víctima (service_amount 0)', Number(d3row?.service_amount) === 0, JSON.stringify(rD3.body).slice(0, 200));

/* ═══ POSITIVOS (mismos datos desechables) ═══ */
console.log('\n== POSITIVOS: operativa legítima conservada ==');
const pD1 = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_A}', 100, 100);
SELECT count(*) AS insertado FROM service_reception_links WHERE service_id='${S_A}' AND receipt_id='${R_A}';
ROLLBACK;`);
const pD1n = Array.isArray(pD1.body) ? pD1.body[0] : null;
record('LEgit', 'vínculo misma-tienda permitido', Number(pD1n?.insertado) === 1, JSON.stringify(pD1.body).slice(0, 160));

const pD2 = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_A}', '${RI_A}', '${P_B1}', 50, 100);
SELECT count(*) AS insertado FROM service_cost_distributions WHERE service_id='${S_A}' AND receipt_item_id='${RI_A}';
ROLLBACK;`);
const pD2n = Array.isArray(pD2.body) ? pD2.body[0] : null;
record('LEgit', 'distribución misma-tienda permitida', Number(pD2n?.insertado) === 1, JSON.stringify(pD2.body).slice(0, 160));

// RPC legítimo: la distribución misma-tienda SIGUE sumando 50.
const pRPC = await q(`
BEGIN;
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'D14-VAL-A', CURRENT_DATE, 'D14 Tipo', 50, 'active', 'Validacion D1-D4');
INSERT INTO receipts (id, store_id) VALUES ('${R_A}', '${B1}');
INSERT INTO receipt_items (id, receipt_id, product_id, quantity, unit_cost)
  VALUES ('${RI_A}', '${R_A}', '${P_B1}', 1, 10);
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_A}', '${RI_A}', '${P_B1}', 50, 100);
SELECT service_amount FROM public.get_product_cost_analysis('${P_B1}', '${B1}');
ROLLBACK;`);
const pRPCn = Array.isArray(pRPC.body) ? pRPC.body[0] : null;
record('LEgit', 'RPC legítimo misma-tienda conserva importe (50)', Number(pRPCn?.service_amount) === 50, JSON.stringify(pRPC.body).slice(0, 160));

// service_role: canal privilegiado operativo (RPC + INSERT legítimo).
const pSR = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE service_role;
SELECT count(*) AS rpc_ok FROM public.get_product_cost_analysis('${P_B1}', '${B1}');
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_A}', '${RI_A}', '${P_B1}', 50, 100);
ROLLBACK;`);
record('LEgit', 'service_role: RPC + INSERT legítimo operativo', pSR.ok, pSR.status);

/* ═══ CONTRATO: política/RPC intactos tras la migración ═══ */
console.log('\n== CONTRATO del RPC y políticas no relacionadas ==');
const contrato = (await q(`
  SELECT
    (SELECT pg_get_function_identity_arguments(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS args,
    (SELECT pg_get_function_result(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS ret,
    (SELECT p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS sd,
    (SELECT array_to_string(p.proconfig, ';') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS sp,
    (SELECT array_to_string(p.proacl::text[], ',') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS acl,
    (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('service_reception_links','service_cost_distributions','service_production_order_links')
        AND pol.polname IN ('srl_select_authenticated','srl_update_deny','srl_delete_deny','scd_select_authenticated',
            'scd_update_deny','scd_delete_deny','spol_write')) AS preservadas;
`)).body?.[0];
out.contrato = contrato;
record('CONTRATO', 'firma del RPC intacta', contrato?.args === 'p_product_id uuid, p_store_id uuid', contrato?.args);
record('CONTRATO', 'retorno del RPC intacto', /service_amount numeric/.test(String(contrato?.ret)) && /unit_cost_final numeric/.test(String(contrato?.ret)), String(contrato?.ret).slice(0, 120));
record('CONTRATO', 'SECURITY DEFINER intacto', contrato?.sd === true, contrato?.sd);
record('CONTRATO', 'search_path intacto', String(contrato?.sp).includes('pg_catalog') && String(contrato?.sp).includes('pg_temp'), contrato?.sp);
record('CONTRATO', 'ACL intacta (postgres=X y service_role=X)', String(contrato?.acl).includes('postgres=X') && String(contrato?.acl).includes('service_role=X'), contrato?.acl);
record('CONTRATO', 'políticas no relacionadas del dominio intactas (7)', Number(contrato?.preservadas) === 7, contrato?.preservadas);

/* ═══ DATOS: nada alterado fuera de las tx desechables ═══ */
const netZero = await q(`
SELECT
  (SELECT count(*) FROM received_services WHERE service_number IN ('D14-VAL-A','D14-VAL-QA')) AS servicios,
  (SELECT count(*) FROM receipts WHERE id='${R_A}') AS recepciones,
  (SELECT count(*) FROM receipt_items WHERE id='${RI_A}') AS items,
  (SELECT count(*) FROM production_orders WHERE order_number='D14-VAL-PO') AS pos,
  (SELECT count(*) FROM service_reception_links WHERE service_id IN ('${S_A}','${S_QA}')) AS srl,
  (SELECT count(*) FROM service_cost_distributions WHERE service_id='${S_A}') AS scd;`);
const nz = Array.isArray(netZero.body) ? netZero.body[0] : {};
const nzOk = Object.values(nz).every(v => Number(v) === 0);
record('NETZERO', 'cero residuos del experimento (datos comerciales intactos)', nzOk, JSON.stringify(nz));

/* ═══ IDEMPOTENCIA ═══ */
console.log('\n== Idempotencia: re-ejecución de la migración ==');
const idem = await q(MIG);
record('IDEM', 're-ejecución sin error', idem.ok, idem.status);

/* ═══ ROLLBACK documentado: restaura el PRE y re-aplica ═══ */
console.log('\n== ROLLBACK documentado (solo en BD aislada) ==');
const rb1 = await q(RBK);
record('RBK', 'rollback aplicado sin error', rb1.ok, rb1.status);
const postRbk = (await q(`
  SELECT
    (SELECT pg_get_expr(pol.polqual, pol.polrelid) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_production_order_links' AND pol.polname='spol_read') AS us_spol,
    (SELECT p.prosrc LIKE '%rsx.store_id = p_store_id%' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_acotado;`)).body?.[0];
record('RBK', 'rollback restaura el PRE (spol USING true, RPC sin acote)', postRbk?.us_spol === 'true' && postRbk?.rpc_acotado === false, JSON.stringify(postRbk));
const reapply = await q(MIG);
record('RBK', 're-aplicación de la migración tras el rollback sin error', reapply.ok, reapply.status);
const postRe = (await q(`
  SELECT
    (SELECT p.prosrc LIKE '%rsx.store_id = p_store_id%' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public' AND p.proname='get_product_cost_analysis') AS rpc_acotado,
    (SELECT pg_get_expr(pol.polqual, pol.polrelid) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname='service_production_order_links' AND pol.polname='spol_read') AS us_spol;`)).body?.[0];
record('RBK', 'estado endurecido restaurado (RPC acotado + spol acotada)', postRe?.rpc_acotado === true && String(postRe?.us_spol).includes('has_store_access'), JSON.stringify(postRe));

out.captura = new Date().toISOString();
writeFileSync(new URL('../../docs/audits/ADNEGOCIO-ARCH-SEC-D1-D4-001/evidence/battery-e2e.json', import.meta.url), JSON.stringify(out, null, 2));

const ok = summary();
console.log(`\nevidencia: docs/audits/ADNEGOCIO-ARCH-SEC-D1-D4-001/evidence/battery-e2e.json`);
process.exit(ok ? 0 : 1);
