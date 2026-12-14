#!/usr/bin/env node
/**
 * s11g-step-probe.mjs — ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001
 * Sondas PRE/POST READ-ONLY por paso del runbook §11g (producción).
 * Uso: node scripts/s11g-step-probe.mjs <paso>   (a1|a2|a2b|a3|a4|b|c1|c2|fac0009)
 * Toda consulta es SELECT; cero escrituras. Guard CP-INFRA-019 read-only.
 */
const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }
const { assertNotProduction } = await import('./lib/assert-not-production.mjs');
assertNotProduction({ mode: 'read-only', projectRef: PROD_REF, context: 's11g-step-probe' });

const api = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function q(sql) {
  const res = await fetch(api, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: sql }) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}
const paso = (process.argv[2] || '').toLowerCase();

const PROBES = {
  a1: [
    ["vales_fn", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_vale_salida_pending'"],
    ["vales_overloads", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_vale_salida_pending'"],
    ["vales_pending", "SELECT count(*) AS n FROM public.issue_slips WHERE status='pending'"],
    ["vales_acl", "SELECT has_function_privilege('anon','public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)','EXECUTE') AS anon_exec, has_function_privilege('authenticated','public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)','EXECUTE') AS auth_exec"],
  ],
  a2: [
    ["fn_normalize_invoice_key", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_invoice_key' AND p.provolatile='i'"],
    ["fn_normalize_supplier_key", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_supplier_key' AND p.provolatile='i'"],
    ["idx_B1_vivo", "SELECT count(*) AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc'"],
    ["idx_R07_vivo", "SELECT count(*) AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized'"],
    ["idx_final", "SELECT count(*) AS n, max(indisunique::int) AS uniq FROM pg_indexes i JOIN pg_class c ON c.relname=i.indexname WHERE i.schemaname='public' AND i.tablename='receipts' AND i.indexname='idx_receipts_store_supplier_invoice_normalized'"],
    ["register_reception_overloads", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception'"],
    ["register_reception_precheck", "SELECT position('normalize_supplier_key' in pg_get_functiondef(p.oid)) > 0 AS tiene_precheck FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception'"],
    ["colisiones_clave_final", "SELECT count(*) AS grupos FROM (SELECT store_id, upper(regexp_replace(btrim(COALESCE(supplier,'')),'\\s+',' ','g')), upper(regexp_replace(btrim(COALESCE(reference_doc,'')),'\\s+',' ','g')) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) <> '' GROUP BY 1,2,3 HAVING count(*) > 1) c"],
    ["acl_register_reception", "SELECT has_function_privilege('authenticated','public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)','EXECUTE') AS auth_exec, has_function_privilege('anon','public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)','EXECUTE') AS anon_exec"],
  ],
  a2b: [
    ["constraint_presente", "SELECT count(*) AS n FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice' AND contype='c'"],
    ["constraint_validada", "SELECT convalidated FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice' AND contype='c'"],
    ["filas_violadoras", "SELECT count(*) AS n FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) = ''"],
  ],
  a3: [
    ["fn_normalize_customer_ci", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_customer_ci'"],
    ["fn_normalize_customer_name", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_customer_name'"],
    ["idx_ci_local", "SELECT count(*) AS n FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname='idx_customers_store_ci_local'"],
    ["idx_name_norm", "SELECT count(*) AS n FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname='idx_customers_store_name_norm_active'"],
    ["colisiones_ci", "SELECT count(*) AS grupos FROM (SELECT store_id, public.normalize_customer_ci(ci) FROM public.customers WHERE master_party_id IS NULL AND is_active GROUP BY 1,2 HAVING count(*) > 1) c"],
  ],
  a4: [
    ["fn_guard", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='catalog_guard_clerk_price_lock'"],
    ["trg_products", "SELECT count(*) AS n FROM pg_trigger WHERE tgname='trg_products_clerk_price_lock'"],
    ["trg_variants", "SELECT count(*) AS n FROM pg_trigger WHERE tgname='trg_product_variants_clerk_price_lock'"],
    ["create_sale_v2_intacto", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
  ],
  b: [
    ["columnas_cxc", "SELECT count(*) AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name IN ('payment_status','paid_amount')"],
    ["firma_viva", "SELECT array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ',')) AS nargs, count(*) OVER () AS overloads FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
    ["transfer_pending_arg", "SELECT position('p_transfer_pending' in pg_get_function_identity_arguments(p.oid)) > 0 AS tiene FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
    ["regla_cxc", "SELECT count(*) AS n FROM public.fin_rule_versions rv WHERE rv.rule_key='VENTA' AND rv.version LIKE '%v-cxc%'"],
    ["fn_register_receivable", "SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_sale_receivable_payment'"],
    ["fn_compute_cxc", "SELECT position('cob_pendiente_cup' in pg_get_functiondef(p.oid)) > 0 AS tiene FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='fin_compute_metrics'"],
    ["fn_update_payment_sale", "SELECT (position('sale' in pg_get_functiondef(p.oid)) > 0) AS tiene FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_payment_status'"],
    ["backfill_paid", "SELECT count(*) AS total, count(*) FILTER (WHERE payment_status='paid') AS paid, count(*) FILTER (WHERE payment_status IS NULL) AS sin_estado FROM public.transactions"],
  ],
  c1: [
    ["firma_viva", "SELECT array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ',')) AS nargs, count(*) OVER () AS overloads FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
    ["guard_r08", "SELECT position('ERR_PAYMENT_DISTRIBUTION_MISMATCH' in pg_get_functiondef(p.oid)) > 0 AS tiene FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
    ["guard_r09", "SELECT position('ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED' in pg_get_functiondef(p.oid)) > 0 AS tiene FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2'"],
  ],
  fac0009: [
    ["par_completo", "SELECT count(*) AS n, string_agg(id::text || ':' || supplier || ':' || reference_doc || ':' || status || ':' || total_cost::text, ' | ' ORDER BY created_at) AS detalle FROM public.receipts WHERE store_id='5e6fe821-5465-48b1-b3f1-3aa3182edc38' AND upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))='FAC-0009'"],
    ["colision_clave_final", "SELECT count(*) AS grupos FROM (SELECT store_id, upper(regexp_replace(btrim(COALESCE(supplier,'')),'\\s+',' ','g')), upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) <> '' GROUP BY 1,2,3 HAVING count(*) > 1) c"],
  ],
  ledger: [
    ["conteo", "SELECT count(*) AS filas, max(id) AS max_id FROM public.production_migration_ledger"],
    ["candidatas", "SELECT id, version, mechanism, status, applied_at FROM public.production_migration_ledger WHERE version IN ('20261201120000','20261201130000','20261213120000','20261214150000','20261212130000','20261212200000','20261209120000','20261211130000') ORDER BY id"],
  ],
};

const conj = PROBES[paso];
if (!conj) { console.error(`paso inválido: ${paso}. Válidos: ${Object.keys(PROBES).join('|')}`); process.exit(2); }
const salida = { paso, ts: new Date().toISOString(), ref: PROD_REF, solo_lectura: true, sondas: {} };
for (const [nombre, sql] of conj) {
  try {
    const r = await q(sql);
    salida.sondas[nombre] = r;
    console.log(`${nombre}: ${JSON.stringify(r)}`);
  } catch (e) {
    salida.sondas[nombre] = { error: String(e.message).slice(0, 400) };
    console.log(`${nombre}: ERROR ${String(e.message).slice(0, 200)}`);
  }
}
// Nota: para pasos cuyo SQL referencia funciones aún no creadas (PRE), los errores
// esperados (42883 function does not exist) se registran como sondas en error —
// es el estado PRE esperado (ausencia).
const fs = await import('node:fs');
fs.writeFileSync(`scripts/s11g-probe-${paso}-${Date.now()}.json`, JSON.stringify(salida, null, 1));
console.log('OK sondas', paso);
