#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 (continuación) — F1: estado VIVO en PRODUCCIÓN
 * de las políticas/grants de las tablas del dominio Servicios Recibidos y sus
 * tablas satélite de distribución/vínculo (read-only, CERO escrituras).
 *
 * Motivo: la migración original 20260625000001 crea `received_services_read`
 * (FOR SELECT TO authenticated USING(true)) — si sigue viva, cualquier usuario
 * autenticado puede leer TODAS las tiendas vía PostgREST directo, y las tablas
 * satélite podrían permitir INSERT cross-store (rutas alternativas §2.5).
 */
import fs from 'node:fs';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'wthkddeleylijmonclxg';

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) { throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`); }
  return res.json();
}

const TABLES = [
  'received_services',
  'service_cost_distributions',
  'service_reception_links',
  'service_production_order_links',
  'service_audit_log',
  'receipt_items',
];

const out = {
  project: REF,
  generated: new Date().toISOString(),
  proposito: 'F1 — estado vivo del dominio received_services y satélites (read-only)',
};

// 1) RLS / FORCE por tabla
out.rls_estado = await q(`
SELECT c.relname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN (${TABLES.map(t => `'${t}'`).join(', ')})
ORDER BY c.relname;`);

// 2) Todas las políticas (con detalles completos)
out.politicas = await q(`
SELECT tablename, policyname, cmd, roles, permissive, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN (${TABLES.map(t => `'${t}'`).join(', ')})
ORDER BY tablename, policyname;`);

// 3) Grants efectivos por rol
out.grants = await q(`
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name IN (${TABLES.map(t => `'${t}'`).join(', ')})
  AND grantee IN ('anon', 'authenticated', 'service_role')
ORDER BY table_name, grantee, privilege_type;`);

// 4) Integridad referencial cruzada REAL: ¿existen HOY filas de distribución
//    cuyo servicio pertenezca a OTRA tienda que el ítem/recepción/producto?
//    (sondeo cuantitativo; solo conteos, sin datos)
out.consistencia_cross_store = await q(`
SELECT
  (SELECT count(*) FROM service_cost_distributions scd
     JOIN received_services rs ON rs.id = scd.service_id
     JOIN receipt_items ri ON ri.id = scd.receipt_item_id
     JOIN receipts r ON r.id = ri.receipt_id
     WHERE rs.store_id <> r.store_id) AS dist_service_vs_receipt_cross,
  (SELECT count(*) FROM service_reception_links srl
     JOIN received_services rs ON rs.id = srl.service_id
     JOIN receipts r ON r.id = srl.receipt_id
     WHERE rs.store_id <> r.store_id) AS link_service_vs_receipt_cross,
  (SELECT count(*) FROM service_cost_distributions scd
     JOIN received_services rs ON rs.id = scd.service_id
     JOIN products p ON p.id = scd.product_id
     WHERE rs.store_id <> p.store_id) AS dist_service_vs_product_cross;`);

// 5) Cuerpo VIVO del RPC get_product_cost_analysis (hash + si filtra rs.store_id)
out.rpc_get_product_cost_analysis = await q(`
SELECT p.oid::regprocedure::text AS firma,
       md5(pg_get_functiondef(p.oid)) AS body_md5,
       (pg_get_functiondef(p.oid) LIKE '%rs.store_id%') AS filtra_rs_store
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND proname = 'get_product_cost_analysis';`);

// 6) Cuerpo VIVO del RPC de distribución (¿enlaza solo misma tienda?)
out.rpc_calculate_service_distribution = await q(`
SELECT p.oid::regprocedure::text AS firma,
       md5(pg_get_functiondef(p.oid)) AS body_md5,
       (pg_get_functiondef(p.oid) LIKE '%store_id%') AS menciona_store_id
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND proname = 'calculate_service_distribution';`);

fs.writeFileSync(
  new URL('./f1-estado-vivo-dominio-prod.json', import.meta.url),
  JSON.stringify(out, null, 2),
);

// Resumen legible
console.log('=== RLS ===');
for (const r of out.rls_estado) console.log(`${r.relname}: rls=${r.rls_enabled} force=${r.rls_forced} owner=${r.owner}`);
console.log('=== POLÍTICAS ===');
for (const p of out.politicas) console.log(`${p.tablename}.${p.policyname} [${p.cmd}] roles=${JSON.stringify(p.roles)} qual=${String(p.qual).slice(0, 120)}`);
console.log('=== GRANTS (anon/authenticated/service_role) ===');
for (const g of out.grants) console.log(`${g.table_name}: ${g.grantee} → ${g.privilege_type}`);
console.log('=== CONSISTENCIA CROSS-STORE (conteos) ===');
console.log(JSON.stringify(out.consistencia_cross_store[0]));
console.log('=== RPC ===');
for (const r of out.rpc_get_product_cost_analysis) console.log(`${r.firma} md5=${r.body_md5} filtra_rs_store=${r.filtra_rs_store}`);
for (const r of out.rpc_calculate_service_distribution) console.log(`${r.firma} md5=${r.body_md5} menciona_store_id=${r.menciona_store_id}`);
