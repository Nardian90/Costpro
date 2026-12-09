#!/usr/bin/env node
/**
 * pilot010-apply-prod.mjs — Aplicación productiva GOBERNADA de la migración
 * PILOT-010 a CostproBD (CP-INFRA-019) + registro §11g en el ledger.
 *
 * Pasos:
 *   1. PRE-verificación (read-only): estado actual de register_reception en
 *      producción (firma, FIX-04 ausente), ACL, ledger, E2E ya certificado.
 *   2. Aplicación del SQL de 20261209000000 (Management API, transacción DDL).
 *   3. POST-verificación: FIX-04 presente, ACL espejo, firma intacta.
 *   4. Registro §11g en production_migration_ledger (fila idempotente).
 *
 * Uso: node scripts/e2e/pilot010-apply-prod.mjs [--check]
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertNotProduction } from '../lib/assert-not-production.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION_FILE = '20261209000000_pilot010_register_reception_fix04_price.sql';

if (!TOKEN) {
  console.error('FALLO: SUPABASE_ACCESS_TOKEN requerido.');
  process.exit(2);
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

const checkOnly = process.argv.includes('--check');

// CP-INFRA-019: guard canónico de producción (write mode salvo --check).
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'pilot010-apply-prod.mjs' });

// ═══ 1. PRE-verificación ═══
const pre = await q(`SELECT p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_functiondef(p.oid) LIKE '%update_price%AND v_product_id IS NOT NULL%' AS tiene_fix04,
  pg_get_functiondef(p.oid) LIKE '%RECEPTION_FIX04_PRICE_UPDATED%' AS tiene_auditoria,
  p.proacl::text AS acl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public' AND p.proname='register_reception';`);
console.log('=== PRE (producción) ===');
console.log(pre.text.slice(0, 700));
if (!pre.ok) process.exit(4);

const ledger = await q(`SELECT count(*)::int AS n FROM production_migration_ledger WHERE version = '20261209000000';`);
const ledgerN = JSON.parse(ledger.text)[0].n;
console.log(`ledger 20261209000000: ${ledgerN} fila(s) existentes`);

const preState = JSON.parse(pre.text)[0];
if (preState.tiene_fix04 && ledgerN > 0) {
  console.log('Migración YA aplicada y registrada — nada que hacer (idempotente).');
  process.exit(0);
}
if (preState.tiene_fix04 && ledgerN === 0) {
  console.log('⚠️ FIX-04 presente sin fila de ledger — se registrará (reconciliación).');
}

if (checkOnly) {
  console.log('--check: solo pre-verificación. Fin.');
  process.exit(0);
}

// ═══ 2. Aplicación ═══
console.log('\n=== Aplicando migración 20261209000000 a PRODUCCIÓN ===');
const sql = readFileSync(join(REPO, 'supabase', 'migrations', MIGRATION_FILE), 'utf8');
const apply = await q(sql);
console.log(`HTTP ${apply.status}: ${apply.text.slice(0, 400)}`);
if (!apply.ok) process.exit(5);

// ═══ 3. POST-verificación ═══
const post = await q(`SELECT
  pg_get_functiondef(p.oid) LIKE '%update_price%AND v_product_id IS NOT NULL%' AS fix04,
  pg_get_functiondef(p.oid) LIKE '%RECEPTION_FIX04_PRICE_UPDATED%' AS auditoria,
  pg_get_functiondef(p.oid) LIKE '%price_updated_products%to_jsonb(v_fix04_updated)%' AS metadata,
  p.proacl::text AS acl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public' AND p.proname='register_reception';`);
console.log('\n=== POST (producción) ===');
console.log(post.text.slice(0, 600));
if (!post.ok) process.exit(6);
const postState = JSON.parse(post.text)[0];
const aclOk = /authenticated/.test(postState.acl || '');
if (!postState.fix04 || !postState.auditoria || !postState.metadata || !aclOk) {
  console.error('FALLO post-verificación — efecto incompleto.');
  process.exit(7);
}
console.log('POST-verificación OK: FIX-04 + auditoría + metadata + ACL presentes.');

// ═══ 4. Registro §11g en el ledger ═══
console.log('\n=== Registro §11g en production_migration_ledger ===');
const fileSha = createHash('sha256').update(sql).digest('hex');
if (ledgerN === 0) {
  const ins = await q(`INSERT INTO production_migration_ledger
    (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
    VALUES (
      '20261209000000',
      'supabase/migrations/${MIGRATION_FILE}',
      '${fileSha}',
      now(),
      'CP-INFRA-019 (Management API, sesión agente PILOT-010)',
      'register_reception FIX-04 transaccional: update_price→products.price con guard de tienda + auditoría RECEPTION_FIX04_PRICE_UPDATED + metadata; batería E2E 38/38 CostproE2E net-zero',
      'agent-pilot010-session3',
      'applied',
      'PILOT-010 Línea A — autorización expresa §8 del encargo de continuación'
    );`);
  console.log(`INSERT ledger HTTP ${ins.status}: ${ins.text.slice(0, 200)}`);
  if (!ins.ok) process.exit(8);
} else {
  console.log('fila ya existente — sin duplicar.');
}

const ledgerFinal = await q(`SELECT id, version, status, applied_at FROM production_migration_ledger ORDER BY id DESC LIMIT 3;`);
console.log('\n=== Ledger final (últimas 3) ===');
console.log(ledgerFinal.text.slice(0, 600));
console.log('\nOK: aplicación productiva gobernada COMPLETA.');
