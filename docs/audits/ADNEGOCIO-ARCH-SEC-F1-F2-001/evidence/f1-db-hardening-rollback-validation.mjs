#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 (continuación) — F1: VALIDACIÓN REVERSIBLE del
 * hardening DB PREPARADO (evidence/f1-db-hardening-prepared.sql) sobre la BD
 * AISLADA CostproE2E. Todo dentro de BEGIN…ROLLBACK → net-zero. SIN aplicación
 * a producción (el artefacto queda preparado para una misión de seguimiento
 * vía CP-INFRA-019 §11g).
 *
 * Matriz:
 *   BASE (políticas actuales)                    → demuestra los gaps D1-D4
 *   FIX  (mismo datos + DDL dentro de la tx)     → demuestra el cierre
 *   LEGIT (operativa misma-tienda antes/después) → sin regresión
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E — BD AISLADA

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 400); }
  return { status: res.status, ok: res.ok, body };
}

const DDL = fs.readFileSync(new URL('./f1-db-hardening-prepared.sql', import.meta.url), 'utf8');

// ── Constantes del piloto E2E (verificadas en f1-exploracion-e2e.json) ──
const B1 = 'cc0000b1-0000-4000-8000-00000000000a'; // Tienda Verificación 1 (usuario miembro)
const QA = '11111111-aaaa-4bbb-8ccc-00000000e2e1'; // Tienda QA Correcciones (víctima)
const USER_B1 = 'cc0000c1-0000-4000-8000-00000000000a'; // encargado activo de B1+B2 (sin acceso a QA)
const R_QA = '3dd13315-3d88-4b71-b477-286f993275cb'; // recepción active de QA (2 ítems)
const RI_QA = 'e08d8b67-f967-4df0-b2a5-10f28aba8211'; // ítem de R_QA (producto de QA)
const P_QA = '7e9d0b7e-0edb-4e69-a5e4-8046361fe701'; // producto de QA

// UUIDs fijos del experimento (todo dentro de transacciones desechables)
const S_A = crypto.randomUUID();    // servicio active de B1 (accesible para el usuario)
const S_QA = crypto.randomUUID();   // servicio active de QA (NO accesible)
const R_A = crypto.randomUUID();    // recepción de B1 creada en la tx
const RI_A = crypto.randomUUID();   // ítem de R_A
const PO = crypto.randomUUID();     // orden de producción
let P_B1 = '';                      // producto EXISTENTE de B1 (resuelto en runtime)
{
  const r = await q(`SELECT id FROM products WHERE store_id='${B1}' AND is_active=true LIMIT 1;`);
  P_B1 = r.body?.[0]?.id || '';
  if (!P_B1) throw new Error('Sin producto activo en B1 para el experimento');
}

const CLAIMS = `{"sub":"${USER_B1}","role":"authenticated"}`;

/** Datos del experimento (postgres) — mismos en BASE y FIX. */
const DATA = `
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'F1-VAL-A', CURRENT_DATE, 'F1 Tipo', 50, 'active', 'Validacion F1');
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_QA}', '${QA}', 'F1-VAL-QA', CURRENT_DATE, 'F1 Tipo QA', 60, 'active', 'Validacion F1');
INSERT INTO receipts (id, store_id) VALUES ('${R_A}', '${B1}');
INSERT INTO receipt_items (id, receipt_id, product_id, quantity, unit_cost)
  VALUES ('${RI_A}', '${R_A}', '${P_B1}', 1, 10);
INSERT INTO production_orders (id, store_id, order_number) VALUES ('${PO}', '${B1}', 'F1-VAL-PO');
INSERT INTO service_production_order_links (service_id, production_order_id) VALUES ('${S_A}', '${PO}');
INSERT INTO service_production_order_links (service_id, production_order_id) VALUES ('${S_QA}', '${PO}');
`;

const out = { project: REF, generated: new Date().toISOString(),
  proposito: 'F1 validación reversible del hardening DB preparado (BEGIN…ROLLBACK, net-zero)',
  actores: { usuario: USER_B1, tienda_accesible: B1, tienda_victima: QA } };

// ═══ FASE BASE — políticas ACTUALES (documenta los gaps D1/D2/D4) ═══
out.base_d1_srl_cross = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_QA}', 100, 100);
ROLLBACK;`);

out.base_d2_scd_cross = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
ROLLBACK;`);

out.base_d4_spol_visible = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
SELECT count(*) AS visibles FROM service_production_order_links;
ROLLBACK;`);

// ═══ FASE BASE — RPC ACTUAL (documenta el gap D3) ═══
// La víctima (QA) analiza SU producto: una distribución contaminada (servicio
// de B1 sobre su ítem, insertada por postgres para aislar el efecto del RPC)
// APARECE en su análisis.
out.base_d3_rpc_victima = await q(`
BEGIN;
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'F1-VAL-A', CURRENT_DATE, 'F1 Tipo', 50, 'active', 'Validacion F1');
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
SELECT service_amount, service_type FROM public.get_product_cost_analysis('${P_QA}', '${QA}');
ROLLBACK;`);

// ═══ FASE FIX — mismas datos + DDL PREPARADO dentro de la tx ═══
out.fix_d1_srl_cross = await q(`
BEGIN; ${DATA}
${DDL}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_QA}', 100, 100);
ROLLBACK;`);

out.fix_d2_scd_cross = await q(`
BEGIN; ${DATA}
${DDL}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
ROLLBACK;`);

out.fix_d4_spol_visible = await q(`
BEGIN; ${DATA}
${DDL}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
SELECT count(*) AS visibles FROM service_production_order_links;
ROLLBACK;`);

// ═══ FASE FIX — RPC ENDURECIDO ═══
out.fix_d3_rpc_victima = await q(`
BEGIN;
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'F1-VAL-A', CURRENT_DATE, 'F1 Tipo', 50, 'active', 'Validacion F1');
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_QA}', '${RI_QA}', '${P_QA}', 70, 100);
${DDL}
SELECT service_amount FROM public.get_product_cost_analysis('${P_QA}', '${QA}');
ROLLBACK;`);

// RPC legítimo antes y después: la distribución misma-tienda SIGUE sumando.
// (El API devuelve solo el ÚLTIMO resultset del lote → dos lotes separados.)
const LEGIT_RPC_DATA = `
INSERT INTO received_services (id, store_id, service_number, service_date, service_type_name, total_amount, status, supplier)
  VALUES ('${S_A}', '${B1}', 'F1-VAL-A', CURRENT_DATE, 'F1 Tipo', 50, 'active', 'Validacion F1');
INSERT INTO receipts (id, store_id) VALUES ('${R_A}', '${B1}');
INSERT INTO receipt_items (id, receipt_id, product_id, quantity, unit_cost)
  VALUES ('${RI_A}', '${R_A}', '${P_B1}', 1, 10);
INSERT INTO service_cost_distributions (service_id, receipt_id, receipt_item_id, product_id, distribution_amount, distribution_percentage)
  VALUES ('${S_A}', '${R_A}', '${RI_A}', '${P_B1}', 50, 100);
`;
out.fix_rpc_legitimo_antes = await q(`
BEGIN; ${LEGIT_RPC_DATA}
SELECT service_amount FROM public.get_product_cost_analysis('${P_B1}', '${B1}');
ROLLBACK;`);
out.fix_rpc_legitimo_despues = await q(`
BEGIN; ${LEGIT_RPC_DATA}
${DDL}
SELECT service_amount FROM public.get_product_cost_analysis('${P_B1}', '${B1}');
ROLLBACK;`);

// ═══ FASE LEGIT — operativa misma-tienda permitida ANTES y DESPUÉS del DDL ═══
out.legit_srl_antes = await q(`
BEGIN; ${DATA}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_A}', 100, 100);
ROLLBACK;`);

out.legit_srl_despues = await q(`
BEGIN; ${DATA}
${DDL}
SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '${CLAIMS}';
INSERT INTO service_reception_links (service_id, receipt_id, allocation_percentage, allocated_amount) VALUES ('${S_A}', '${R_A}', 100, 100);
ROLLBACK;`);

// ═══ NET-ZERO ═══
out.net_zero = await q(`
SELECT
  (SELECT count(*) FROM received_services WHERE service_number IN ('F1-VAL-A','F1-VAL-QA')) AS servicios,
  (SELECT count(*) FROM receipts WHERE id='${R_A}') AS recepciones,
  (SELECT count(*) FROM receipt_items WHERE id='${RI_A}') AS items,
  (SELECT count(*) FROM production_orders WHERE order_number='F1-VAL-PO') AS pos,
  (SELECT count(*) FROM service_reception_links WHERE service_id IN ('${S_A}','${S_QA}')) AS srl,
  (SELECT count(*) FROM service_cost_distributions WHERE service_id='${S_A}') AS scd;`);

// Función viva SIN cambios persistentes (hash estable fuera de las tx)
out.rpc_hash_persistente = await q(`
SELECT md5(pg_get_functiondef(p.oid)) AS hash
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public' AND proname='get_product_cost_analysis';`);

fs.writeFileSync(new URL('./f1-db-hardening-rollback-validation.json', import.meta.url), JSON.stringify(out, null, 2));

const brief = (o) => `${o.status} :: ${JSON.stringify(o.body).slice(0, 200)}`;
console.log('── FASE BASE (gaps documentados) ──');
console.log('D1 srl cross (esperado INSERT OK / gap):', brief(out.base_d1_srl_cross));
console.log('D2 scd cross (esperado INSERT OK / gap):', brief(out.base_d2_scd_cross));
console.log('D4 spol visibles (esperado 2):', brief(out.base_d4_spol_visible));
console.log('D3 RPC víctima (esperado service_amount 70):', brief(out.base_d3_rpc_victima));
console.log('── FASE FIX (cierre demostrado) ──');
console.log('D1 srl cross (esperado 42501):', brief(out.fix_d1_srl_cross));
console.log('D2 scd cross (esperado 42501):', brief(out.fix_d2_scd_cross));
console.log('D4 spol visibles (esperado 1):', brief(out.fix_d4_spol_visible));
console.log('D3 RPC víctima (esperado 0):', brief(out.fix_d3_rpc_victima));
console.log('RPC legítimo ANTES (esperado 50):', brief(out.fix_rpc_legitimo_antes));
console.log('RPC legítimo DESPUÉS (esperado 50):', brief(out.fix_rpc_legitimo_despues));
console.log('── FASE LEGIT ──');
console.log('srl misma-tienda ANTES (esperado OK):', brief(out.legit_srl_antes));
console.log('srl misma-tienda DESPUÉS (esperado OK):', brief(out.legit_srl_despues));
console.log('── NET-ZERO (esperado todo 0) ──', brief(out.net_zero));
console.log('hash RPC persistente (sin cambio fuera de tx):', brief(out.rpc_hash_persistente));
