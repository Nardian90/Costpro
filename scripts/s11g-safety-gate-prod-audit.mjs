#!/usr/bin/env node
/**
 * s11g-safety-gate-prod-audit.mjs — ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001
 * ─────────────────────────────────────────────────────────────────────────
 * Auditoría READ-ONLY de producción (wthkddeleylijmonclxg) para el dictamen
 * GO/NO-GO del plan F5 §11g. Cero escrituras: SOLO SELECT contra catálogos
 * y agregaciones. Mismo canal Management API que el preflight F5 original.
 *
 * Uso:  set -a; source .env; set +a; node scripts/s11g-safety-gate-prod-audit.mjs
 * Salida: docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/evidence/s11g-safety-gate-prod-20261214.json
 * ─────────────────────────────────────────────────────────────────────────
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..'); // el script vive en scripts/ (un nivel bajo la raíz del repo)
const PROD_REF = 'wthkddeleylijmonclxg';
const MGMT = process.env.SUPABASE_ACCESS_TOKEN;
if (!MGMT) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }

// CP-INFRA-019: auditoría de producción EXCLUSIVAMENTE de lectura.
assertNotProduction({ mode: 'read-only', projectRef: PROD_REF, context: 's11g-safety-gate-prod-audit' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function q(sql) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

const out = { mision: 'ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001', ref: PROD_REF, fecha: new Date().toISOString(), solo_lectura: true, secciones: {} };
const log = (k, v) => { out.secciones[k] = v; console.log(`\n== ${k} ==`); console.log(JSON.stringify(v, null, 1).slice(0, 2200)); };

/* 1. Esquema receipts: columnas (supplier NOT NULL?) y CHECK constraints */
log('1_receipts_esquema', (await q(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='receipts' ORDER BY ordinal_position;`)));

log('1b_receipts_check_constraints', (await q(`
  SELECT conname, pg_get_constraintdef(oid) AS def, convalidated
  FROM pg_constraint
  WHERE conrelid = 'public.receipts'::regclass AND contype = 'c'
  ORDER BY conname;`)));

log('1c_receipts_notnull_constraints', (await q(`
  SELECT conname, pg_get_constraintdef(oid) AS def
  FROM pg_constraint
  WHERE conrelid = 'public.receipts'::regclass AND contype = 'n';`)));

/* 2. Índices vivos sobre receipts */
log('2_receipts_indices', (await q(`
  SELECT indexname, indexdef FROM pg_indexes
  WHERE schemaname='public' AND tablename='receipts' ORDER BY indexname;`)));

/* 3. Evidencia par FAC-0009 (intactas) + colisiones bajo clave final y bajo clave R-07 sin proveedor */
log('3_par_fac0009', (await q(`
  SELECT id, store_id, supplier, reference_doc, status, total_cost, created_at, updated_at, po_id
  FROM public.receipts
  WHERE store_id = '5e6fe821-5465-48b1-b3f1-3aa3182edc38'
    AND upper(regexp_replace(btrim(reference_doc), '\\s+', ' ', 'g')) = 'FAC-0009'
  ORDER BY created_at;`)));

log('3b_colisiones_clave_final', (await q(`
  SELECT count(*) AS grupos_conflicto FROM (
    SELECT store_id,
           upper(regexp_replace(btrim(COALESCE(supplier,'')),'\\s+',' ','g')) AS sup_key,
           upper(regexp_replace(btrim(COALESCE(reference_doc,'')),'\\s+',' ','g')) AS inv_key
    FROM public.receipts
    WHERE reference_doc IS NOT NULL AND reference_doc <> ''
      AND btrim(COALESCE(supplier,'')) <> ''
    GROUP BY store_id,
           upper(regexp_replace(btrim(COALESCE(supplier,'')),'\\s+',' ','g')),
           upper(regexp_replace(btrim(COALESCE(reference_doc,'')),'\\s+',' ','g'))
    HAVING count(*) > 1
  ) c;`)));

log('3c_colisiones_clave_r07_sin_proveedor', (await q(`
  SELECT count(*) AS grupos_conflicto, (SELECT count(*) FROM (
    SELECT store_id, upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) AS inv_key
    FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> ''
    GROUP BY store_id, upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))
    HAVING count(*) > 1) x) AS grupos FROM (
    SELECT store_id, upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g')) AS inv_key, count(*) AS n
    FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> ''
    GROUP BY store_id, upper(regexp_replace(btrim(reference_doc),'\\s+',' ','g'))
    HAVING count(*) > 1) c;`)));

/* 4. Proveedor vacío/nulo/solo-espacios en producción (histórico) */
log('4_supplier_vacio', (await q(`
  SELECT
    (SELECT count(*) FROM public.receipts) AS receipts_total,
    (SELECT count(*) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '') AS con_factura,
    (SELECT count(*) FROM public.receipts WHERE btrim(COALESCE(supplier,'')) = '') AS supplier_vacio_total,
    (SELECT count(*) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) = '') AS con_factura_y_supplier_vacio;`)));

/* 5. Ledger §11g */
log('5_ledger', (await q(`
  SELECT count(*) AS filas, max(id) AS max_id FROM public.production_migration_ledger;`)));
log('5b_ledger_ultimas', (await q(`
  SELECT id, version, mechanism, status, applied_at FROM public.production_migration_ledger ORDER BY id DESC LIMIT 6;`)));
log('5c_ledger_candidatas', (await q(`
  SELECT version, count(*) FROM public.production_migration_ledger
  WHERE version LIKE '20261201120000%' OR version LIKE '20261201130000%' OR version LIKE '20261208120000%'
     OR version LIKE '20261209120000%' OR version LIKE '20261211130000%' OR version LIKE '20261212130000%'
     OR version LIKE '20261212200000%' OR version LIKE '20261213120000%'
  GROUP BY version;`)));

/* 6. Estado vivo de las 7 operaciones F5 */
log('6_siete_operaciones', (await q(`
  SELECT
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_vale_salida_pending') AS vales_fn,
    (SELECT count(*) FROM public.issue_slips WHERE status='pending') AS vales_pending,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name IN ('payment_status','paid_amount')) AS cxc_columnas,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_invoice_key') AS receipts_fn_invkey,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_supplier_key') AS receipts_fn_supkey,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_customer_ci') AS r16_fn_ci,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='catalog_guard_clerk_price_lock') AS r19_fn,
    (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relname IN ('products','product_variants') AND t.tgname LIKE '%clerk_price%') AS r19_triggers,
    (SELECT count(*) FROM public.fin_rule_versions WHERE document_type='VENTA' AND (movements::text LIKE '%v-cxc%' OR movements::text LIKE '%v-pay-cxc%')) AS cxc_regla;`)));

log('6b_create_sale_v2_vivo', (await q(`
  SELECT p.oid::text AS oid, pg_get_function_identity_arguments(p.oid) AS firma,
    (pg_get_functiondef(p.oid) LIKE '%ERR_PAYMENT_DISTRIBUTION_MISMATCH%') AS guard_r08,
    (pg_get_functiondef(p.oid) LIKE '%ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED%') AS guard_r09,
    (pg_get_functiondef(p.oid) LIKE '%p_transfer_pending%') AS transfer_pending
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='create_sale_v2';`)));

/* 7. Volumetría para el backfill CxC y snapshot global PRE */
log('7_volumetria', (await q(`
  SELECT
    (SELECT count(*) FROM public.transactions) AS transacciones,
    (SELECT count(*) FROM public.payment_transactions WHERE ref_type='sale') AS pay_tx_sale,
    (SELECT count(*) FROM public.fin_entries) AS fin_entries,
    (SELECT count(*) FROM public.fin_movements) AS fin_movements,
    (SELECT count(*) FROM public.customers c WHERE c.master_party_id IS NULL AND c.is_active=true) AS clientes_locales_activos;`)));

/* 8. RLS INSERT receipts (writer directo) */
log('8_rls_receipts_insert', (await q(`
  SELECT polname, pg_get_expr(polwithcheck, polrelid) AS with_check
  FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='receipts' AND polcmd='INSERT';`)));

const evidenceDir = join(REPO, 'docs', 'audits', 'ADNEGOCIO-ARCH-FIN-F5-001', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(join(evidenceDir, 's11g-safety-gate-prod-20261214.json'), JSON.stringify(out, null, 2));
console.log(`\nEvidencia: docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/evidence/s11g-safety-gate-prod-20261214.json`);
console.log('AUDITORÍA READ-ONLY COMPLETA — cero escrituras.');
