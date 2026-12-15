#!/usr/bin/env node
/**
 * ledger-sync-check.mjs — CP-MIGRATION-LEDGER (prevención de reincidencia,
 * misión CP-SECURITY-AND-BACKLOG-CLOSURE-001 §4; control de hashes de
 * ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 §5).
 *
 * Control AUTOMÁTICO de sincronización libro ↔ repositorio:
 *   1. Lee las migraciones SQL de supabase/migrations/ del repo y calcula el
 *      SHA-256 de los bytes crudos de cada una (sin normalizar CRLF/LF,
 *      espacios ni encoding).
 *   2. Lee el libro public.production_migration_ledger de producción (read-only).
 *   3. Reporta clases de discrepancia:
 *      · PENDIENTE_DE_REGISTRAR: efectos en producción sin fila en el libro
 *        (detectable comparando el archivo con las filas existentes).
 *      · SIN_APLICAR: archivo del repo sin fila 'applied' (esperado para
 *        migraciones preparadas pendientes de compuerta — se listan, no fallan).
 *      · FICHERO_DESCONOCIDO: fila del libro cuyo archivo no existe en el repo
 *        (deuda histórica preexistente — 7 filas CP-MASTER-001-G…/log-unif
 *        que conservan su identidad y clasificación).
 *   4. Compara el hash de cada migración 'applied' con el archivo canónico:
 *      · MATCH / MATCH_RECONCILED / HASH_MISMATCH / RECONCILIATION_INVALID
 *        (ver estados en ledger-sync-check-logic.mjs). Ante una discrepancia,
 *        consulta el registro de rectificaciones autorizadas (si existe la
 *        tabla — antes de su aplicación §11g se trata como «sin
 *        rectificaciones») y valida el contrato COMPLETO: cadena lineal,
 *        hash original == valor real de la fila, autorización viva con
 *        alcance exacto y hash corregido == sha256 del archivo canónico.
 *   5. Exit 1 si hay PENDIENTE_DE_REGISTRAR, FICHERO_DESCONOCIDO,
 *      HASH_MISMATCH o RECONCILIATION_INVALID — el gate sigue fail-closed
 *      ante discrepancias sin resolver.
 *
 * La lógica de clasificación vive en scripts/ops/ledger-sync-check-logic.mjs
 * (módulo puro probado por src/__tests__/ops/ledger-sync-check-states.test.ts).
 *
 * Uso: SUPABASE_ACCESS_TOKEN=… CP_LEDGER_REF=wthkddeleylijmonclxg \
 *        node scripts/ops/ledger-sync-check.mjs
 * (canal Management API, solo SELECT; guard de identidad por ref exacto)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STATES,
  BLOCKING_STATES,
  buildCanonicalIndex,
  classifyLedger,
} from './ledger-sync-check-logic.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIG_DIR = join(REPO, 'supabase', 'migrations');

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.CP_LEDGER_REF || 'wthkddeleylijmonclxg';
const PROD = 'wthkddeleylijmonclxg';

if (!TOKEN) {
  console.error('FALLO: falta SUPABASE_ACCESS_TOKEN.');
  process.exit(2);
}
if (REF !== PROD) {
  console.error(`FALLO: CP_LEDGER_REF (${REF}) no es el esperado (${PROD}) — este control lee el libro de PRODUCCIÓN.`);
  process.exit(2);
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) {
    console.error(`SQL HTTP ${res.status}`);
    process.exit(4);
  }
  return res.json();
}

/**
 * Lee el registro de rectificaciones + autorizaciones. Antes de la
 * aplicación §11g de la migración 20261215120000 las tablas no existen
 * (42P01 undefined_table): se trata como «sin rectificaciones» (las
 * discrepancias reales se reportan como HASH_MISMATCH — fail-closed, nunca
 * silencioso). Cualquier OTRO error de consulta es FATAL (exit 4): solo la
 * ausencia aún no aplicada del registro se tolera como estado degradado.
 */
async function readRectifications() {
  async function query(sql) {
    const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    return { ok: res.ok, status: res.status, text: res.ok ? null : await res.text(), json: res.ok ? await res.json() : null };
  }
  const rects = await query(`SELECT id, authorization_ref, ledger_row_id, version, file, stored_sha256,
                corrected_sha256, supersedes, rectified_by, created_at
           FROM public.production_migration_ledger_rectifications
          ORDER BY id`);
  if (!rects.ok) {
    if (rects.status === 400 && /42P01|does not exist|no existe/.test(rects.text ?? '')) {
      return { rectifications: [], authorizations: [], registryPresent: false };
    }
    console.error(`FALLO leyendo registro de rectificaciones: SQL HTTP ${rects.status} ${rects.text ?? ''}`);
    process.exit(4);
  }
  const auths = await query(`SELECT authorization_ref, target_ledger_row_id, target_version, target_stored_sha256, owner_statement
           FROM public.production_migration_ledger_rectification_authorizations`);
  if (!auths.ok) {
    if (auths.status === 400 && /42P01|does not exist|no existe/.test(auths.text ?? '')) {
      return { rectifications: [], authorizations: [], registryPresent: false };
    }
    console.error(`FALLO leyendo autorizaciones: SQL HTTP ${auths.status} ${auths.text ?? ''}`);
    process.exit(4);
  }
  return { rectifications: rects.json, authorizations: auths.json, registryPresent: true };
}

// Sondas de efectos (read-only): versión → query que devuelve 1 si el efecto
// existe en la BD. Extender al añadir migraciones con objetos verificables.
const EFFECT_PROBES = {
  '20261114180000': `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public' AND policyname='payrolls_admin_privacy'`,
  '20261114180100': `SELECT (SELECT count(*)::int FROM information_schema.table_privileges WHERE table_schema='public' AND grantee IN ('anon','authenticated') AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES')) AS n`,
  '20261114180200': `SELECT (SELECT count(*)::int FROM pg_constraint WHERE conrelid='public.commission_payments'::regclass AND contype='x') AS n`,
  '20261114180300': `SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='trg_cp_infra_020_block_truncate'`,
  '20261114180400': `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_name='rate_limit_buckets'`,
  '20261114180500': `SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='public.audit_logs'::regclass AND conname='audit_logs_store_id_check' AND pg_get_constraintdef(oid) LIKE '%legal_incidents%'`,
  '20261108141000': `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_sales_dashboard_analytics'`,
  '20261108150000': `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='operational_class'`,
  '20261108200000': `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='stores' AND column_name='store_code'`,
  '20261108201000': `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='receipts' AND column_name='document_number'`,
  '20261108220000': `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname='get_sales_dashboard_product_detail' AND pg_get_functiondef(p.oid) LIKE '%stores_comparison%'`,
  '20261110120000': `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public' AND tablename='cost_sheet_templates' AND policyname='Templates visibility'`,
};

const repoFiles = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql'))
  .map((f) => ({ version: f.slice(0, 14), file: `supabase/migrations/${f}` }));

const ledger = await q(`SELECT id, version, file, status, sha256 FROM public.production_migration_ledger ORDER BY version`);
const ledgerVersions = new Set(ledger.map((r) => r.version));

console.log(`# ledger-sync-check — ${new Date().toISOString()}`);
console.log(`repo: ${repoFiles.length} migraciones SQL · libro: ${ledger.length} filas (${ledgerVersions.size} versiones)\n`);

let bloqueantes = 0;

// 1) Archivos del repo sin fila aplicada. Las migraciones ANTERIORES al
//    baseline 2026-11-06 están cubiertas por la fila BASELINE-2026-11-06
//    (procedencia declarada honestamente — DERIVA_PRODUCCION_VS_REPO): solo
//    se listan las POSTERIORES al baseline.
const BASELINE_CORTE = '20261106000000';
const sinAplicar = repoFiles.filter((f) => /^\d{14}/.test(f.version) && f.version > BASELINE_CORTE && !ledgerVersions.has(f.version));
if (sinAplicar.length) {
  console.log(`## SIN_APLICAR (${sinAplicar.length}) — posteriores al baseline sin fila 'applied' (normal solo si penden compuerta):`);
  for (const f of sinAplicar) console.log(`  · ${f.version} ${f.file}`);
}

// 2) Filas del libro sin archivo en el repo (casa por versión O por archivo —
//    las filas de regularización con version truncada de 13 chars tienen el
//    archivo correcto y están superseded por su fila canónica de 14)
const repoVersions = new Set(repoFiles.map((f) => f.version));
const repoFileNames = new Set(repoFiles.map((f) => f.file.split('/').pop()));
const tieneFilaCanonica = new Set(ledger.map((r) => r.version).filter((v) => /^\d{14}$/.test(v)));
const desconocidas = ledger.filter((r) =>
  !r.version.startsWith('BASELINE')
  && !repoVersions.has(r.version)
  && !repoFileNames.has((r.file || '').split('/').pop())
  && !(r.version.length === 13 && tieneFilaCanonica.has(r.version + '0') === false && repoFileNames.has((r.file || '').split('/').pop()))
);
if (desconocidas.length) {
  console.log(`\n## FICHERO_DESCONOCIDO (${desconocidas.length}) — filas del libro cuya versión no existe como archivo (BLOQUEANTE · deuda histórica preexistente, sin cambio en su clasificación):`);
  for (const r of desconocidas) console.log(`  · ${r.version} ${r.file} [${r.status}]`);
  bloqueantes += desconocidas.length;
}

// 3) Control de hashes (ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001): SHA-256 de
//    los archivos canónicos vs hash almacenado en cada fila 'applied', con
//    validación del contrato completo de rectificaciones cuando existan.
const canon = buildCanonicalIndex(MIG_DIR);
const { rectifications, authorizations, registryPresent } = await readRectifications();
const { rows: classified, orphans } = classifyLedger(ledger, canon, rectifications, authorizations);

const counts = { [STATES.MATCH]: 0, [STATES.MATCH_RECONCILED]: 0, [STATES.HASH_MISMATCH]: 0, [STATES.RECONCILIATION_INVALID]: 0 };
const mismatches = [];
for (const c of classified) {
  if (c.state === null || c.state === STATES.FILE_UNKNOWN) continue;
  counts[c.state] += 1;
  if (c.state !== STATES.MATCH) mismatches.push(c);
}

console.log(`\n## CONTROL DE HASHES (filas 'applied' con archivo canónico) — registro de rectificaciones: ${registryPresent ? 'PRESENTE' : 'AUSENTE (migración 20261215120000 sin aplicar §11g — las discrepancias se reportan sin rectificación)'}`);
console.log(`  · MATCH: ${counts[STATES.MATCH]} · MATCH_RECONCILED: ${counts[STATES.MATCH_RECONCILED]} · HASH_MISMATCH: ${counts[STATES.HASH_MISMATCH]} · RECONCILIATION_INVALID: ${counts[STATES.RECONCILIATION_INVALID]}`);
if (mismatches.length) {
  for (const c of mismatches) {
    const r = c.row;
    const canonSha = c.canonFile ? c.canonFile.sha : null;
    console.log(`  · ${c.state} — fila ${r.id} ${r.version} ${r.file}`);
    console.log(`      almacenado ${r.sha256.slice(0, 16)}… / canónico ${canonSha ? canonSha.slice(0, 16) + '…' : 'n/d'} — ${c.detail}`);
  }
}
if (orphans.length) {
  console.log(`  · ${STATES.RECONCILIATION_INVALID} — ${orphans.length} rectificación(es) huérfana(s) (referencian filas inexistentes del ledger)`);
  for (const o of orphans) console.log(`      rectificación ${o.id} → fila ${o.ledger_row_id}`);
  bloqueantes += orphans.length;
}
for (const s of BLOCKING_STATES) bloqueantes += counts[s];

// 4) Sondas de efectos: aplicada sin registrar
console.log('');
let pendientes = 0;
for (const [version, probe] of Object.entries(EFFECT_PROBES)) {
  const tieneFila = ledgerVersions.has(version) || ledgerVersions.has(version.slice(0, 13));
  const rows = await q(probe);
  const efectoPresente = Number(rows[0]?.n ?? 0) > 0;
  if (efectoPresente && !tieneFila) {
    console.log(`PENDIENTE_DE_REGISTRAR: ${version} tiene efectos en producción SIN fila en el libro`);
    pendientes++;
  }
}
if (pendientes === 0) console.log('Sondas de efectos: 0 migraciones aplicadas sin registrar.');
bloqueantes += pendientes;

console.log(`\nRESULTADO: ${bloqueantes === 0 ? 'OK — libro sincronizado con el repo (sin perjuicio de las preparadas pendientes de compuerta)' : `FALLO — ${bloqueantes} discrepancias bloqueantes`}`);
process.exit(bloqueantes === 0 ? 0 : 1);
