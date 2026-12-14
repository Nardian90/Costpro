#!/usr/bin/env node
/**
 * s11g-atomicity-probe-e2e.mjs — ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001
 * ─────────────────────────────────────────────────────────────────────────
 * SONDA 1 — Atomicidad del mecanismo real §11g (Management API
 * POST /v1/projects/<ref>/database/query con multi-statement, patrón de
 * scripts/apply-migration.mjs): ¿un fallo intermedio revierte TODO el string
 * (transacción implícita) o persiste lo previo (autocommit por sentencia)?
 * SONDA 2 — Estado de recepciones sin proveedor en la BD aislada (pre-check
 * para la futura constraint) y presencia de la correctiva.
 * SOLO BD AISLADA CostproE2E (lguovmvrozxgssupkwpf). Limpieza total al final.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '..', '..');
const E2E_REF = process.env.E2E_ALLOWED_REMOTE_REF || 'lguovmvrozxgssupkwpf';
const MGMT = process.env.SUPABASE_ACCESS_TOKEN;
for (const v of ['E2E_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN']) {
  if (!process.env[v]) { console.error(`FALLO: falta ${v}`); process.exit(2); }
}
const { assertIsolatedDb } = await import(join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs'));
await assertIsolatedDb();

const apiBase = `https://api.supabase.com/v1/projects/${E2E_REF}/database/query`;
async function mgmtQuery(sql) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 400); }
  return { status: res.status, ok: res.ok, body };
}

const out = { mision: 'ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001', sonda: 'atomicidad + estado proveedor E2E', ref: E2E_REF, fecha: new Date().toISOString(), resultados: [] };
function check(group, name, ok, detail) {
  out.resultados.push({ group, name, ok, detail: detail === undefined ? null : String(detail).slice(0, 260) });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} [${group}] ${name}${detail !== undefined ? ' — ' + String(detail).slice(0, 180) : ''}`);
}

/* ═══ SONDA 1: atomicidad transaccional del canal Management API ═══ */
console.log('== SONDA 1: atomicidad del canal (multi-statement, sin BEGIN/COMMIT explícito) ==');

// Limpieza previa (idempotente)
await mgmtQuery('DROP TABLE IF EXISTS public._s11g_atomic_probe;');

// P1: string multi-statement cuya ÚLTIMA sentencia falla — el patrón real de
// apply-migration.mjs envía el archivo completo en UNA sola llamada POST.
const p1 = await mgmtQuery(`
  CREATE TABLE public._s11g_atomic_probe (id int);
  INSERT INTO public._s11g_atomic_probe VALUES (1);
  SELECT 1/0;
`);
check('ATOMICIDAD', 'P1: la llamada falla en la última sentencia (SELECT 1/0) → HTTP de error', p1.ok === false, `status=${p1.status} ${JSON.stringify(p1.body).slice(0, 140)}`);

// P2: ¿persistió lo anterior? (consulta separada)
const p2 = await mgmtQuery(`SELECT to_regclass('public._s11g_atomic_probe') AS tabla_existe,
  (SELECT count(*) FROM public._s11g_atomic_probe) AS filas;`);
const p2r = p2.body?.[0];
const persisted = p2r && p2r.tabla_existe !== null;
check('ATOMICIDAD',
  persisted
    ? 'P2: NO atómico — el CREATE TABLE + INSERT PERSISTIERON pese al fallo posterior (autocommit por sentencia)'
    : 'P2: ATÓMICO — nada persistió; el string completo corrió en UNA transacción implícita revertida',
  true, JSON.stringify(p2r));

out.veredicto_atomicidad = persisted ? 'NO_ATOMICO_AUTOCOMMIT' : 'ATOMICO_TRANSACCION_IMPLICITA';

// P3: control con fallo a mitad de archivo (los DO guards de las migraciones
// reales fallan en medio, no al final): sentencia 1 ok, 2 falla, 3 posterior.
const p3 = await mgmtQuery(`
  DROP TABLE IF EXISTS public._s11g_atomic_probe;
  CREATE TABLE public._s11g_atomic_probe (id int);
  SELECT 1/0;
  CREATE TABLE public._s11g_atomic_probe_post (id int);
`);
const p3check = await mgmtQuery(`SELECT
  (SELECT to_regclass('public._s11g_atomic_probe') IS NOT NULL) AS t1,
  (SELECT to_regclass('public._s11g_atomic_probe_post') IS NOT NULL) AS t3;`);
const p3r = p3check.body?.[0];
check('ATOMICIDAD', 'P3: fallo INTERMEDIO — ni la tabla previa ni la posterior persistieron (reversión total)',
  p3r && p3r.t1 === false && p3r.t3 === false, JSON.stringify(p3r));

// P4: envoltura explícita BEGIN…COMMIT (recomendación defensiva del runbook)
const p4 = await mgmtQuery(`
  BEGIN;
  CREATE TABLE public._s11g_atomic_probe (id int);
  SELECT 1/0;
  COMMIT;
`);
const p4check = await mgmtQuery(`SELECT to_regclass('public._s11g_atomic_probe') AS t;`);
check('ATOMICIDAD', 'P4: con BEGIN…COMMIT explícito el fallo también revierte todo', p4check.body?.[0]?.t === null, JSON.stringify(p4check.body?.[0]));

// Limpieza de la sonda
const clean = await mgmtQuery(`DROP TABLE IF EXISTS public._s11g_atomic_probe; DROP TABLE IF EXISTS public._s11g_atomic_probe_post;`);
check('LIMPIEZA', 'tablas de la sonda eliminadas (net delta 0)', clean.ok, JSON.stringify(clean.body).slice(0, 100));

/* ═══ SONDA 2: estado de proveedor y correctiva en la BD aislada ═══ */
console.log('\n== SONDA 2: estado receipts en la BD aislada (pre-check de la constraint) ==');
const s2 = await mgmtQuery(`
  SELECT
    (SELECT count(*) FROM public.receipts) AS receipts_total,
    (SELECT count(*) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '') AS con_factura,
    (SELECT count(*) FROM public.receipts WHERE reference_doc IS NOT NULL AND reference_doc <> '' AND btrim(COALESCE(supplier,'')) = '') AS con_factura_y_supplier_vacio,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_supplier_invoice_normalized') AS idx_final,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_reference_doc') AS b1,
    (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='receipts' AND indexname='idx_receipts_store_invoice_normalized') AS r07,
    (SELECT count(*) FROM pg_constraint WHERE conrelid='public.receipts'::regclass AND contype='c' AND conname LIKE '%supplier%') AS check_supplier,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='normalize_supplier_key') AS fn_supkey;`);
const s2r = s2.body?.[0];
out.estado_e2e_receipts = s2r;
console.log('  estado:', JSON.stringify(s2r));
check('ESTADO', 'filas que VIOLARÍAN la constraint futura (factura + proveedor vacío) = 0', Number(s2r?.con_factura_y_supplier_vacio) === 0, `filas_violadoras=${s2r?.con_factura_y_supplier_vacio}`);

const evidenceDir = join(REPO, 'docs', 'audits', 'ADNEGOCIO-ARCH-FIN-F5-001', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(join(evidenceDir, 's11g-atomicity-probe-e2e-20261214.json'), JSON.stringify(out, null, 2));
console.log(`\nEvidencia: docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/evidence/s11g-atomicity-probe-e2e-20261214.json`);
console.log(`VEREDICTO ATOMICIDAD: ${out.veredicto_atomicidad}`);
const allOk = out.resultados.every((x) => x.ok);
process.exit(allOk ? 0 : 1);
