#!/usr/bin/env node
/**
 * s11g-apply-step.mjs — ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001
 * ─────────────────────────────────────────────────────────────────────────
 * Aplica a PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) UNA migración del plan
 * F5 §11g (runbook RUNBOOK-APLICACION-S11G.md), por el canal gobernado:
 *   · guard scripts/lib/assert-not-production.mjs con doble flag explícito;
 *   · PRE fail-closed por paso (aborta ANTES de ejecutar si el estado no es el
 *     esperado — nunca aplica sobre un PRE incompatible);
 *   · aplicación del archivo COMPLETO en UNA sola llamada Management API
 *     (transaccional — §10.2 del expediente) + NOTIFY pgrst reload;
 *   · POST fail-closed por paso;
 *   · fila de ledger §11g (solo-adición, idempotente, id manual max+1).
 *
 * Uso:
 *   Check PRE/POST sin escribir:  ALLOW_PROD=read-only node scripts/s11g-apply-step.mjs <paso> --check
 *   Aplicación:                  ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                                node scripts/s11g-apply-step.mjs <paso> --target prod --confirm-prod
 *
 * Pasos (orden del runbook): a1 a2 a2b a3 a4 b c1 c2 · paso r21 (ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001: migración 20261213140000, barrera REM-R2-READ en 2 RPC de lectura)
 * Expediente: docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/ · Runbook: RUNBOOK-APLICACION-S11G.md
 * ─────────────────────────────────────────────────────────────────────────
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

const paso = process.argv[2]?.toLowerCase();
const checkOnly = process.argv.includes('--check');
const confirm = process.argv.includes('--confirm-prod');
const dryRun = checkOnly;

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: `s11g-apply-step(${paso})` });

// ── Definición de pasos (runbook §1-3) ──────────────────────────────────────
const N = (s) => s.replace(/'/g, "''");
const PASOS = {
  a1: {
    file: 'supabase/migrations/20261201120000_vales_salida_editar_revision.sql',
    ledger_version: '20261201120000',
    notes: 'F5-A1 vales: RPC aditiva update_vale_salida_pending (edición de vales En Revisión, sin tocar datos)',
    pre: [
      { name: 'fn_ausente', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='update_vale_salida_pending'", expect: (r) => r[0].n === 0, why: 'la RPC no debe existir aún (PRE del runbook)' },
      { name: 'vales_pending', sql: "SELECT count(*)::int AS n FROM public.issue_slips WHERE status='pending'", expect: (r) => r[0].n === 0, why: 'runbook A1: 0 vales pending esperado (sin riesgo de datos)' },
    ],
    post: [
      { name: 'fn_presente_1_overload', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='update_vale_salida_pending'", expect: (r) => r[0].n === 1, why: 'POST: función presente, 1 overload' },
      { name: 'acl', sql: "SELECT has_function_privilege('anon','public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)','EXECUTE') AS a, has_function_privilege('authenticated','public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)','EXECUTE') AS u", expect: (r) => r[0].a === false && r[0].u === true, why: 'POST: anon sin EXECUTE, authenticated con EXECUTE' },
    ],
  },
  a2: {
    file: 'supabase/migrations/20261213120000_receipts_supplier_invoice_identity_correction.sql',
    ledger_version: '20261213120000',
    notes: 'F5-A2 correctiva R-07: identidad tienda+proveedor+factura normalizadas; supersede §11g de la aplicación productiva de 20261208120000 (histórica intacta en stream/replay, NUNCA ejecutada literalmente en producción)',
    pre: [
      { name: 'B1_vivo', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc'", expect: (r) => r[0].n === 1, why: 'PRE del runbook: B1 vivo antes de A2' },
      { name: 'fns_ausentes', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('normalize_invoice_key','normalize_supplier_key')", expect: (r) => r[0].n === 0, why: 'PRE: funciones normalizadoras ausentes' },
      { name: 'colisiones_clave_final_0', sql: "SELECT count(*)::int AS n FROM (SELECT store_id, upper(regexp_replace(btrim(COALESCE(supplier,'')),'\\s+',' ','g')) s, upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) i FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) <> '' GROUP BY 1,2,3 HAVING count(*)>1) c", expect: (r) => r[0].n === 0, why: 'PRE: 0 colisiones bajo clave final (si >0 DETENER por gobernanza)' },
      { name: 'par_fac0009', sql: "SELECT count(*)::int AS n FROM public.receipts WHERE store_id='5e6fe821-5465-48b1-b3f1-3aa3182edc38' AND upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))='FAC-0009'", expect: (r) => r[0].n === 2, why: 'PRE: par FAC-0009 presente (2 recepciones legítimas)' },
    ],
    post: [
      { name: 'idx_final_unico', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized' AND indexdef LIKE '%UNIQUE%'", expect: (r) => r[0].n === 1, why: 'POST: índice final UNIQUE presente' },
      { name: 'B1_retirado', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc'", expect: (r) => r[0].n === 0, why: 'POST: B1 retirado' },
      { name: 'R07_retirado', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized'", expect: (r) => r[0].n === 0, why: 'POST: índice R-07 retirado' },
      { name: 'fns_immutable', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('normalize_invoice_key','normalize_supplier_key') AND p.provolatile='i'", expect: (r) => r[0].n === 2, why: 'POST: ambas funciones IMMUTABLE' },
      { name: 'register_reception_1_overload', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='register_reception'", expect: (r) => r[0].n === 1, why: 'POST: firma /11 única (0 overloads)' },
      { name: 'register_reception_precheck', sql: "SELECT position('normalize_supplier_key' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc pp JOIN pg_namespace ns ON ns.oid=pp.pronamespace, pg_proc p JOIN pg_namespace n2 ON n2.oid=p.pronamespace WHERE n2.nspname='public' AND p.proname='normalize_supplier_key' AND ns.nspname='public' AND pp.proname='register_reception'", expect: (r) => r[0].p > 0, why: 'POST: precheck consciente del proveedor' },
      { name: 'par_fac0009_intacto', sql: "SELECT count(*)::int AS n, string_agg(supplier || ':' || reference_doc || ':' || status, ',' ORDER BY created_at) AS d FROM public.receipts WHERE store_id='5e6fe821-5465-48b1-b3f1-3aa3182edc38' AND upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))='FAC-0009'", expect: (r) => r[0].n === 2 && r[0].d === 'Tienda Pueblo:FAC-0009:active,Juan Carlos:Fac-0009:active', why: 'POST: par FAC-0009 byte a byte intacto' },
      { name: 'acl_register_reception', sql: "SELECT has_function_privilege('authenticated','public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)','EXECUTE') AS a, has_function_privilege('anon','public.register_reception(uuid, text, timestamp with time zone, text, jsonb, uuid, uuid, text, text, text, text)','EXECUTE') AS b", expect: (r) => r[0].a === true && r[0].b === false, why: 'POST: ACL espejo (authenticated sí, anon no)' },
    ],
  },
  a2b: {
    file: 'supabase/migrations/20261214150000_receipts_supplier_required_with_invoice.sql',
    ledger_version: '20261214150000',
    notes: 'F5-A2b protección de capa de datos: CHECK receipts_supplier_required_with_invoice (factura exige proveedor no vacío) — ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001 (PR #1839)',
    pre: [
      { name: 'constraint_ausente', sql: "SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice'", expect: (r) => r[0].n === 0, why: 'PRE: constraint ausente' },
      { name: 'cero_violadoras', sql: "SELECT count(*)::int AS n FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) = ''", expect: (r) => r[0].n === 0, why: 'PRE: 0 filas violadoras (si >0 el ADD CONSTRAINT aborta; resolver por gobernanza)' },
    ],
    post: [
      { name: 'constraint_presente_validada', sql: "SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND conname='receipts_supplier_required_with_invoice' AND contype='c' AND convalidated", expect: (r) => r[0].n === 1, why: 'POST: constraint CHECK presente y validada' },
      { name: 'insert_null_rechazado', sql: "INSERT INTO public.receipts (store_id, supplier, reference_doc, reception_date, status, total_cost, created_by) VALUES ('5e6fe821-5465-48b1-b3f1-3aa3182edc38', NULL, 'TEST-PROBE-S11G', now(), 'active', 0, '00000000-0000-0000-0000-000000000000')", expect: (r) => Array.isArray(r) && r.error && /23514/.test(r.error), why: 'POST (control): INSERT NULL con factura rechazado 23514 — la sentencia fallida aborta su transacción implícita (nada persiste, §10.2)' },
    ],
  },
  a3: {
    file: 'supabase/migrations/20261212130000_cp_pro002_customer_dedup_identity.sql',
    ledger_version: '20261212130000',
    notes: 'F5-A3 R-16: dedup de clientes locales — unicidad ci normalizada por tienda + índice de nombre',
    pre: [
      { name: 'fns_ausentes', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('normalize_customer_ci','normalize_customer_name')", expect: (r) => r[0].n === 0, why: 'PRE: funciones normalize ausentes' },
      { name: 'idx_ausentes', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname IN ('idx_customers_store_ci_local','idx_customers_store_name_norm_active')", expect: (r) => r[0].n === 0, why: 'PRE: índices ausentes' },
    ],
    post: [
      { name: 'fns_presentes', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('normalize_customer_ci','normalize_customer_name')", expect: (r) => r[0].n === 2, why: 'POST: ambas funciones presentes' },
      { name: 'idx_ci_unico', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname='idx_customers_store_ci_local' AND indexdef LIKE '%UNIQUE%'", expect: (r) => r[0].n === 1, why: 'POST: índice UNIQUE parcial presente' },
      { name: 'idx_name_norm', sql: "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname='idx_customers_store_name_norm_active'", expect: (r) => r[0].n === 1, why: 'POST: índice de nombre presente' },
    ],
  },
  a4: {
    file: 'supabase/migrations/20261212200000_cp_r19_clerk_price_lock.sql',
    ledger_version: '20261212200000',
    notes: 'F5-A4 R-19: bloqueo de edición de precios a clerk — trigger BEFORE UPDATE en products/product_variants',
    pre: [
      { name: 'fn_ausente', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='catalog_guard_clerk_price_lock'", expect: (r) => r[0].n === 0, why: 'PRE: función guard ausente' },
      { name: 'trg_ausentes', sql: "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('trg_products_clerk_price_lock','trg_product_variants_clerk_price_lock')", expect: (r) => r[0].n === 0, why: 'PRE: triggers ausentes' },
    ],
    post: [
      { name: 'fn_presente', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='catalog_guard_clerk_price_lock'", expect: (r) => r[0].n === 1, why: 'POST: función presente' },
      { name: 'trg_products', sql: "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='trg_products_clerk_price_lock'", expect: (r) => r[0].n === 1, why: 'POST: trigger products vivo' },
      { name: 'trg_variants', sql: "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='trg_product_variants_clerk_price_lock'", expect: (r) => r[0].n === 1, why: 'POST: trigger product_variants vivo' },
      { name: 'create_sale_v2_intacto', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].n === 1, why: 'POST: create_sale_v2 intacto (1 sola fila)' },
    ],
  },
  b: {
    file: 'supabase/migrations/20261201130000_cuentas_por_cobrar_ventas.sql',
    ledger_version: '20261201130000',
    notes: 'F5-B CxC: columnas payment_status/paid_amount + backfill I1b (transacciones paid históricas) + regla VENTA v2 + create_sale_v2 /37 (p_transfer_pending)',
    pre: [
      { name: 'firma_viva_36', sql: "SELECT count(*)::int AS overloads, max(array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ','),1)) AS nargs FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].overloads === 1 && r[0].nargs === 36, why: 'PRE fail-closed: firma viva DEBE ser /36 única (si /37, CxC ya aplicada)' },
      { name: 'columnas_ausentes', sql: "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name IN ('payment_status','paid_amount')", expect: (r) => r[0].n === 0, why: 'PRE: columnas CxC ausentes' },
      { name: 'regla_cxc_ausente', sql: "SELECT count(*)::int AS n FROM public.fin_rule_versions WHERE document_type='VENTA' AND store_id IS NULL AND notes LIKE '%CP-AR-001%'", expect: (r) => r[0].n === 0, why: 'PRE: regla CP-AR-001 (v-cxc) ausente' },
      { name: 'transacciones_1072', sql: "SELECT count(*)::int AS n FROM public.transactions", expect: (r) => r[0].n === 1072, why: 'PRE: volumetría de backfill esperada (1.072 transacciones)' },
    ],
    post: [
      { name: 'columnas_presentes', sql: "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name IN ('payment_status','paid_amount')", expect: (r) => r[0].n === 2, why: 'POST: ambas columnas presentes' },
      { name: 'firma_37_unica', sql: "SELECT count(*)::int AS overloads, max(array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ','),1)) AS nargs FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].overloads === 1 && r[0].nargs === 37, why: 'POST: /37 con 0 overloads' },
      { name: 'transfer_pending_arg', sql: "SELECT position('p_transfer_pending' in pg_get_function_identity_arguments(p.oid))::int AS p FROM pg_proc pp JOIN pg_namespace ns ON ns.oid=pp.pronamespace WHERE ns.nspname='public' AND pp.proname='create_sale_v2'", expect: (r) => r[0].p > 0, why: 'POST: argumento p_transfer_pending presente' },
      { name: 'regla_cxc', sql: "SELECT count(*)::int AS n FROM public.fin_rule_versions WHERE document_type='VENTA' AND store_id IS NULL AND notes LIKE '%CP-AR-001%' AND status='active'", expect: (r) => r[0].n === 1, why: 'POST: regla VENTA v2 (CP-AR-001, con v-cxc/v-pay-cxc) activa' },
      { name: 'fn_receivable', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='register_sale_receivable_payment'", expect: (r) => r[0].n === 1, why: 'POST: register_sale_receivable_payment presente' },
      { name: 'backfill_pagado', sql: "SELECT count(*)::int AS total, count(*) FILTER (WHERE payment_status='paid')::int AS paid FROM public.transactions", expect: (r) => r[0].total === r[0].paid && r[0].paid === 1072, why: 'POST: backfill 1.072/1.072 marcadas paid (históricas I1b)' },
      { name: 'compute_cxc', sql: "SELECT position('cob_pendiente_cup' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='fin_compute_metrics'", expect: (r) => r[0].p > 0, why: 'POST: fin_compute_metrics con cob_pendiente_cup' },
      { name: 'fin_entries_integridad', sql: "SELECT count(*)::int AS n FROM public.fin_entries", expect: (r) => r[0].n === 4583, why: 'POST contable: fin_entries SIN cambios netos (la migración no contabiliza retroactivamente)' },
      { name: 'fin_movements_integridad', sql: "SELECT count(*)::int AS n FROM public.fin_movements", expect: (r) => r[0].n === 15416, why: 'POST contable: fin_movements SIN cambios netos' },
    ],
  },
  c1: {
    file: 'supabase/migrations/20261209120000_cp_pos002_payment_distribution_reconciliation.sql',
    ledger_version: '20261209120000',
    notes: 'F5-C1 R-08: guard ERR_PAYMENT_DISTRIBUTION_MISMATCH (§13.8) en create_sale_v2 /37 — reconciliación server-side antes de escrituras',
    pre: [
      { name: 'firma_37', sql: "SELECT count(*)::int AS overloads, max(array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ','),1)) AS nargs FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].overloads === 1 && r[0].nargs === 37, why: 'PRE fail-closed: firma viva DEBE ser /37 (CxC aplicada); si /36 DETENER' },
      { name: 'guard_ausente', sql: "SELECT position('ERR_PAYMENT_DISTRIBUTION_MISMATCH' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].p === 0, why: 'PRE: guard R-08 ausente' },
    ],
    post: [
      { name: 'firma_37_unica', sql: "SELECT count(*)::int AS overloads, max(array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ','),1)) AS nargs FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].overloads === 1 && r[0].nargs === 37, why: 'POST: /37 única' },
      { name: 'guard_presente', sql: "SELECT position('ERR_PAYMENT_DISTRIBUTION_MISMATCH' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].p > 0, why: 'POST: guard R-08 presente' },
      { name: 'r09_no_presente_aun', sql: "SELECT position('ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].p === 0, why: 'POST: R-09 (C2) aún ausente — aplica después' },
    ],
  },
  c2: {
    file: 'supabase/migrations/20261211130000_cp_pos003_component_transfer_reference.sql',
    ledger_version: '20261211130000',
    notes: 'F5-C2 R-09: guard ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED (§13.8b) conservando §13.8',
    pre: [
      { name: 'guard_r08_presente', sql: "SELECT position('ERR_PAYMENT_DISTRIBUTION_MISMATCH' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].p > 0, why: 'PRE fail-closed: §13.8 (de C1) presente' },
      { name: 'guard_r09_ausente', sql: "SELECT position('ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].p === 0, why: 'PRE: §13.8b ausente' },
    ],
    post: [
      { name: 'firma_37_unica', sql: "SELECT count(*)::int AS overloads, max(array_length(string_to_array(pg_get_function_identity_arguments(p.oid), ','),1)) AS nargs FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].overloads === 1 && r[0].nargs === 37, why: 'POST: /37 única' },
      { name: 'ambos_guards', sql: "SELECT position('ERR_PAYMENT_DISTRIBUTION_MISMATCH' in pg_get_functiondef(p.oid))::int AS a, position('ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED' in pg_get_functiondef(p.oid))::int AS b FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='create_sale_v2'", expect: (r) => r[0].a > 0 && r[0].b > 0, why: 'POST: AMBOS guards (§13.8 + §13.8b)' },
    ],
  },
  r21: {
    file: 'supabase/migrations/20261213140000_cp_sec002_auth_primitive_lot1.sql',
    ledger_version: '20261213140000',
    mision: 'ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001',
    applied_by: 'owner_authorized:r21-lot1-rollout',
    evidence_ref: 'docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/ + worklog/14122026-r21-lot1-production-rollout.md (canal §11g, paso r21)',
    notes: 'R-21 SEC-002 LOTE 1: barrera canónica REM-R2-READ (auth.role <> service_role + has_store_access + ERR_UNAUTHORIZED_STORE 42501) en get_cash_shift_expected y get_worker_commission_summary — cuerpos byte-exactos del estado vivo + ACL espejo; sin cambios de cálculo',
    pre: [
      { name: 'barrera_ausente_ambas', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('get_cash_shift_expected','get_worker_commission_summary') AND pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'", expect: (r) => r[0].n === 0, why: 'PRE fail-closed: NINGUNA de las 2 RPC porta aún la barrera (la migración la añade; si ya está, algo se aplicó antes)' },
      { name: 'ledger_pendiente', sql: "SELECT count(*)::int AS n FROM public.production_migration_ledger WHERE version='20261213140000'", expect: (r) => r[0].n === 0, why: 'PRE: migración sin fila en el ledger (no aplicada aún)' },
      { name: 'firmas_vivas_2', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('get_cash_shift_expected','get_worker_commission_summary')", expect: (r) => r[0].n === 2, why: 'PRE: exactamente 2 funciones (1 overload cada una; firmas canónicas esperadas)' },
      { name: 'has_store_access_viva', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='has_store_access'", expect: (r) => r[0].n === 1, why: 'PRE: dependencia de la barrera (public.has_store_access) presente' },
      { name: 'acl_pre_sin_anon', sql: "SELECT has_function_privilege('anon','public.get_cash_shift_expected(uuid)','EXECUTE') AS a1, has_function_privilege('anon','public.get_worker_commission_summary(uuid, date, date)','EXECUTE') AS a2", expect: (r) => r[0].a1 === false && r[0].a2 === false, why: 'PRE: anon SIN EXECUTE en ambas (el espejo ACL de la migración no amplía; si anon tuviera acceso, DETENER)' },
    ],
    post: [
      { name: 'barrera_presente_ambas', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('get_cash_shift_expected','get_worker_commission_summary') AND pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'", expect: (r) => r[0].n === 2, why: 'POST: AMBAS definiciones vivas portan la barrera ERR_UNAUTHORIZED_STORE' },
      { name: 'wcs_rechaza_null', sql: "SELECT position('ERR_UNAUTHORIZED_STORE: NULL' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_worker_commission_summary'", expect: (r) => r[0].p > 0, why: 'POST: worker_commission_summary rechaza NULL store (decisión REM-R2-READ-PREP FASE 4 A)' },
      { name: 'cse_preserva_contrato_null', sql: "SELECT position('ERR_STORE_REQUIRED' in pg_get_functiondef(p.oid))::int AS p FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_cash_shift_expected'", expect: (r) => r[0].p > 0, why: 'POST: cash_shift preserva su contrato ERR_STORE_REQUIRED previo a la barrera' },
      { name: 'acl_cse_espejo', sql: "SELECT has_function_privilege('anon','public.get_cash_shift_expected(uuid)','EXECUTE') AS a, has_function_privilege('authenticated','public.get_cash_shift_expected(uuid)','EXECUTE') AS u, has_function_privilege('service_role','public.get_cash_shift_expected(uuid)','EXECUTE') AS s", expect: (r) => r[0].a === false && r[0].u === true && r[0].s === true, why: 'POST: ACL espejo cse — anon no, authenticated sí, service_role sí' },
      { name: 'acl_wcs_espejo', sql: "SELECT has_function_privilege('anon','public.get_worker_commission_summary(uuid, date, date)','EXECUTE') AS a, has_function_privilege('authenticated','public.get_worker_commission_summary(uuid, date, date)','EXECUTE') AS u, has_function_privilege('service_role','public.get_worker_commission_summary(uuid, date, date)','EXECUTE') AS s", expect: (r) => r[0].a === false && r[0].u === true && r[0].s === true, why: 'POST: ACL espejo wcs — anon no, authenticated sí, service_role sí' },
      { name: 'firmas_inalteradas', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('get_cash_shift_expected','get_worker_commission_summary')", expect: (r) => r[0].n === 2, why: 'POST: sin overloads nuevos (firmas canónicas intactas)' },
      { name: 'cuerpo_cse_inalterado', sql: "SELECT position('physical_cash' in pg_get_functiondef(p.oid))::int AS a, position('valuation_residual_cup' in pg_get_functiondef(p.oid))::int AS b FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_cash_shift_expected'", expect: (r) => r[0].a > 0 && r[0].b > 0, why: 'POST: marcadores de cálculo (physical_cash, valuation_residual_cup) presentes — sin cambios de cálculo' },
      { name: 'cuerpo_wcs_inalterado', sql: "SELECT position('active_rule_value' in pg_get_functiondef(p.oid))::int AS a, position('last_payment_amount' in pg_get_functiondef(p.oid))::int AS b FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_worker_commission_summary'", expect: (r) => r[0].a > 0 && r[0].b > 0, why: 'POST: marcadores de cálculo (active_rule_value, last_payment_amount) presentes — sin cambios de cálculo' },
    ],
  },
  r21b: {
    file: 'supabase/migrations/20261218120000_cp_sec002_auth_primitive_lot2.sql',
    ledger_version: '20261218120000',
    mision: 'ADNEGOCIO-R21-BATCH2-REMEDIATION-CLOSURE-001',
    applied_by: 'owner_authorized:r21-batch2-rollout',
    evidence_ref: 'docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT2-20261218/ + worklog/18122026-r21-lot2-batch2-remediation.md (canal §11g, paso r21b)',
    notes: 'R-21 SEC-002 LOTE 2 (BATCH 2): barrera canónica REM-R2-READ en get_global_max_operation_date con semántica del camino global decidida (service_role exento; store→has_store_access estricta; NULL→is_admin — doctrinas REM-R2-READ-PREP FASE 4 A + HSAA-20261027); LANGUAGE sql→plpgsql solo para alojar la barrera, cálculo byte-exacto preservado; espejo ACL + guard DO fail-closed; sin cambios de cálculo',
    pre: [
      { name: 'barrera_ausente', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date' AND pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'", expect: (r) => r[0].n === 0, why: 'PRE fail-closed: la RPC NO porta aún la barrera (la migración la añade; si ya está, algo se aplicó antes)' },
      { name: 'ledger_pendiente', sql: "SELECT count(*)::int AS n FROM public.production_migration_ledger WHERE version='20261218120000'", expect: (r) => r[0].n === 0, why: 'PRE: migración sin fila en el ledger (no aplicada aún)' },
      { name: 'firma_viva_1_overload', sql: "SELECT count(*)::int AS n, max(pg_get_function_arguments(p.oid)) AS args FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => r[0].n === 1 && /p_store_id uuid DEFAULT NULL::uuid/.test(r[0].args ?? ''), why: 'PRE: firma canónica única (uuid DEFAULT NULL) — si hay overloads nuevos, DETENER' },
      { name: 'cuerpo_vivo_byte_exacto', sql: "SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => typeof r[0]?.d === 'string' && r[0].d.includes('LANGUAGE sql') && !r[0].d.includes('plpgsql') && r[0].d.includes('SELECT MAX(operation_date)') && r[0].d.includes('FROM v_global_operation_dates') && r[0].d.includes('WHERE p_store_id IS NULL OR store_id = p_store_id'), why: 'PRE fail-closed: cuerpo vivo == estado para el que se construyó la migración (LANGUAGE sql, cálculo original; producción está EXACTAMENTE en el estado esperado)' },
      { name: 'dependencias_vivas', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname IN ('has_store_access','is_admin')", expect: (r) => r[0].n === 2, why: 'PRE: dependencias de la barrera (has_store_access + is_admin) presentes' },
      { name: 'vista_viva', sql: "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relname='v_global_operation_dates'", expect: (r) => r[0].n === 1, why: 'PRE: vista de cálculo presente' },
      { name: 'acl_pre_sin_anon', sql: "SELECT has_function_privilege('anon','public.get_global_max_operation_date(uuid)','EXECUTE') AS a, has_function_privilege('authenticated','public.get_global_max_operation_date(uuid)','EXECUTE') AS u, has_function_privilege('service_role','public.get_global_max_operation_date(uuid)','EXECUTE') AS s", expect: (r) => r[0].a === false && r[0].u === true && r[0].s === true, why: 'PRE: ACL viva esperada (anon sin EXECUTE; authenticated y service_role con) — el espejo no amplía' },
    ],
    post: [
      { name: 'barrera_presente', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date' AND pg_get_functiondef(p.oid) LIKE '%ERR_UNAUTHORIZED_STORE%'", expect: (r) => r[0].n === 1, why: 'POST: la definición viva porta la barrera ERR_UNAUTHORIZED_STORE' },
      { name: 'semantica_null_is_admin', sql: "SELECT position('ERR_UNAUTHORIZED_STORE: NULL' in pg_get_functiondef(p.oid))::int AS a, position('is_admin' in pg_get_functiondef(p.oid))::int AS b FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => r[0].a > 0 && r[0].b > 0, why: 'POST: camino NULL restringido al actor global (is_admin — doctrina FASE 4 A + HSAA-20261027)' },
      { name: 'semantica_store', sql: "SELECT position('has_store_access' in pg_get_functiondef(p.oid))::int AS a FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => r[0].a > 0, why: 'POST: rama store con has_store_access estricta (barrera canónica)' },
      { name: 'calculo_preservado', sql: "SELECT position('v_global_operation_dates' in pg_get_functiondef(p.oid))::int AS a FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => r[0].a > 0, why: 'POST: cálculo original preservado (MAX sobre v_global_operation_dates)' },
      { name: 'lenguaje_plpgsql_exento_sql', sql: "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date' AND (SELECT l.lanname FROM pg_language l WHERE l.oid=p.prolang)='plpgsql'", expect: (r) => r[0].n === 1, why: 'POST: LANGUAGE plpgsql vivo (conversión documentada para alojar la barrera)' },
      { name: 'firma_inalterada', sql: "SELECT count(*)::int AS n, max(pg_get_function_arguments(p.oid)) AS args FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_global_max_operation_date'", expect: (r) => r[0].n === 1 && /p_store_id uuid DEFAULT NULL::uuid/.test(r[0].args ?? ''), why: 'POST: sin overloads nuevos; firma (uuid DEFAULT NULL) intacta' },
      { name: 'acl_espejo', sql: "SELECT has_function_privilege('anon','public.get_global_max_operation_date(uuid)','EXECUTE') AS a, has_function_privilege('authenticated','public.get_global_max_operation_date(uuid)','EXECUTE') AS u, has_function_privilege('service_role','public.get_global_max_operation_date(uuid)','EXECUTE') AS s", expect: (r) => r[0].a === false && r[0].u === true && r[0].s === true, why: 'POST: ACL espejo — anon no, authenticated sí, service_role sí' },
      { name: 'lectura_sana_service', sql: "SELECT public.get_global_max_operation_date() IS NOT NULL OR true AS ok", expect: (r) => r[0].ok === true, why: 'POST (canal interno sin JWT — exento por diseño REM-R2-READ): la RPC responde (NULL o valor) sin error' },
    ],
  },
};

const def = PASOS[paso];
if (!def) { console.error(`paso inválido: ${paso}. Válidos: ${Object.keys(PASOS).join(' ')}`); process.exit(2); }

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query, opts = {}) {
  const res = await fetch(apiBase, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
  const text = await res.text();
  if (!res.ok) { const e = new Error(`(HTTP ${res.status}) ${text.slice(0, 500)}`); e.apiError = text.slice(0, 500); throw e; }
  return JSON.parse(text || '[]');
}
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const evidence = { mision: def.mision || 'ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001', paso, ts_inicio: new Date().toISOString(), ref: PROD_REF, solo_lectura: !!dryRun, pre: [], post: [], ledger: null };
const log = (m) => console.log(`[${paso}] ${m}`);

// ── 1) PRE fail-closed ─────────────────────────────────────────────────────
log(`PRE (${def.pre.length} sondas)…`);
let preOk = true;
for (const s of def.pre) {
  try {
    const r = await runSql(s.sql);
    const ok = s.expect(r);
    evidence.pre.push({ name: s.name, ok, detalle: JSON.stringify(r).slice(0, 400) });
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${s.name} — ${s.why} [${JSON.stringify(r).slice(0, 220)}]`);
    if (!ok) preOk = false;
  } catch (e) {
    const esErrorEsperado = s.name === 'insert_null_rechazado'; // no aplica en PRE
    evidence.pre.push({ name: s.name, ok: false, error: String(e.message).slice(0, 400) });
    console.log(`  FAIL ${s.name} — ERROR ${String(e.message).slice(0, 200)}`);
    preOk = false;
  }
}
if (!preOk) {
  console.error(`[${paso}] PRE FALLIDO — NO se aplica nada (fail-closed). Estado PRE intacto.`);
  evidence.resultado = 'PRE_FALLIDO';
  writeFileSync(join(REPO, 'audit-evidence', `s11g-rollout-${paso}-${Date.now()}.json`), JSON.stringify(evidence, null, 1));
  process.exit(3);
}
log('PRE completo — todas las sondas OK.');

// ── 2) Aplicación (UNA llamada, archivo completo) ─────────────────────────
const filePath = join(REPO, def.file);
const sql = readFileSync(filePath, 'utf8');
const fileSha = sha256(sql);

if (dryRun) {
  console.log(`[${paso}] --check: PRE OK; NO se escribe. Archivo: ${def.file} (sha256 ${fileSha.slice(0, 16)}…, ${sql.length} bytes)`);
  evidence.resultado = 'CHECK_OK';
  writeFileSync(join(REPO, 'audit-evidence', `s11g-rollout-${paso}-${Date.now()}.json`), JSON.stringify(evidence, null, 1));
  process.exit(0);
}
if (!confirm) { console.error(`[${paso}] BLOQUEADO: producción exige --confirm-prod.`); process.exit(2); }

log(`APLICANDO ${def.file} (sha256 ${fileSha.slice(0, 16)}…, ${sql.length} bytes) → PRODUCCIÓN ${PROD_REF} …`);
const t0 = Date.now();
const res = await fetch(apiBase, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: sql }) });
const text = await res.text();
log(`HTTP ${res.status} en ${Date.now() - t0} ms`);
if (!res.ok) {
  console.error(`[${paso}] FALLO DE APLICACIÓN (estado PRE intacto por atomicidad §10.2):\n${text.slice(0, 3000)}`);
  evidence.resultado = 'APLICACION_FALLIDA'; evidence.aplicacion_error = text.slice(0, 3000);
  writeFileSync(join(REPO, 'audit-evidence', `s11g-rollout-${paso}-${Date.now()}.json`), JSON.stringify(evidence, null, 1));
  process.exit(4);
}
evidence.aplicacion = { http: res.status, ms: Date.now() - t0, respuesta: text.slice(0, 500) };

// Recarga de caché de PostgREST (procedimiento oficial)
const reload = await fetch(apiBase, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }) });
log(`pgrst reload: HTTP ${reload.status}`);
evidence.pgrst_reload = reload.status;

// ── 3) POST fail-closed ────────────────────────────────────────────────────
log(`POST (${def.post.length} sondas)…`);
let postOk = true;
for (const s of def.post) {
  try {
    const r = await runSql(s.sql);
    const ok = s.expect(r);
    evidence.post.push({ name: s.name, ok, detalle: JSON.stringify(r).slice(0, 400) });
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${s.name} — ${s.why} [${JSON.stringify(r).slice(0, 220)}]`);
    if (!ok) postOk = false;
  } catch (e) {
    const rechazado = s.name === 'insert_null_rechazado' && e.apiError && /23514/.test(e.apiError);
    const ok = !!rechazado;
    evidence.post.push({ name: s.name, ok, detalle: ok ? '23514 rechazado como se esperaba' : String(e.message).slice(0, 400) });
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${s.name} — ${ok ? 'rechazado 23514 como se esperaba' : String(e.message).slice(0, 220)}`);
    if (!ok) postOk = false;
  }
}
evidence.resultado = postOk ? 'APLICADA_Y_VERIFICADA' : 'POST_FALLIDO';
evidence.ts_fin = new Date().toISOString();

// ── 4) Fila de ledger §11g (solo-adición, idempotente) ────────────────────
if (postOk) {
  const yaExiste = await runSql(`SELECT id FROM public.production_migration_ledger WHERE version='${def.ledger_version}' LIMIT 1`);
  if (yaExiste.length > 0) {
    log(`ledger: fila ya existente (id ${yaExiste[0].id}) — idempotente, no se duplica.`);
    evidence.ledger = { id: yaExiste[0].id, ya_existia: true };
  } else {
    await runSql(`INSERT INTO public.production_migration_ledger
      (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
      VALUES ('${def.ledger_version}', '${def.file}', '${fileSha}', now(),
        'owner_authorized_management_api (§11g)', '${def.evidence_ref || `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/ (runbook §11g, tanda ${paso.toUpperCase()} — misión ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001)`}',
        '${def.applied_by || 'owner_authorized:f5-s11g-rollout'}', 'applied', '${N(def.notes)}')`);
    const verif = await runSql(`SELECT id, version, status FROM public.production_migration_ledger WHERE version='${def.ledger_version}'`);
    log(`ledger: fila ${verif[0]?.id} insertada (id GENERATED ALWAYS) y verificada (${verif[0]?.status}).`);
    evidence.ledger = { id: verif[0]?.id, verificado: verif[0] };
  }
}

writeFileSync(join(REPO, 'audit-evidence', `s11g-rollout-${paso}-${Date.now()}.json`), JSON.stringify(evidence, null, 1));
console.log(`[${paso}] RESULTADO: ${evidence.resultado}`);
process.exit(postOk ? 0 : 5);
