#!/usr/bin/env node
/**
 * e2e-validate-r23.mjs — validación REAL de R-23 (INV-007)
 * migración 20261217120000_cp_inv007_conversion_factor_positive_guard.sql
 * contra la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Qué valida: guard VERSIONADO de conversion_factor > 0 en product_variants —
 *   · estado vivo: NOT NULL + DEFAULT 1 + CHECK (snapshot 20260828:997,2502
 *     fuera de banda; la migración lo versiona byte-consistente, NO-OP aquí).
 *   · paridad byte-exacta con el snapshot de producción (nombre+def).
 *   · funciones certificadas SIN TOCAR: create_sale_v2 (POS-001),
 *     register_reception (INV), void_transaction — mismas definiciones vivas
 *     que las últimas re-emisiones del stream (parity por md5).
 *   · enforcement del guard vivo: INSERT factor=0 → 23514; UPDATE a -1 →
 *     23514; INSERT NULL → 23502.
 *   · rama ACTIVA de la migración: sin constraint (DROP transaccional) → el
 *     cuerpo del DO block la re-crea con la def exacta.
 *   · rama de NORMALIZACIÓN: sin constraint y sin NOT NULL → filas NULL/-5 →
 *     la migración normaliza a 1, restaura NOT NULL + DEFAULT + CHECK.
 *   · idempotencia: aplicar la migración 2× ⇒ exactamente 1 constraint.
 *   · higiene: BEGIN…ROLLBACK por caso ⇒ cero residuos (conteo estable).
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r23/e2e-validate-r23.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261217120000_cp_inv007_conversion_factor_positive_guard.sql');
// Funciones CERTIFICADAS lectoras de conversion_factor (POS-001/INV): el diff no debe tocarlas.
// Evidencia: md5 de la definición viva ANTES vs DESPUÉS de aplicar la migración (igualdad).
const CERTIFIED_FNS = [
  { name: 'create_sale_v2', key: 'md5_csv2' },
  { name: 'register_reception', key: 'md5_recep' },
  { name: 'void_transaction', key: 'md5_void' },
];
const MD5S = `SELECT
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2') AS md5_csv2,
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS md5_recep,
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='void_transaction') AS md5_void`;

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});
async function tx(stmt) { return q(`BEGIN;\n${stmt}\nROLLBACK;`); }

// ── Fase 1: PRE (read-only) ──────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT public.e2e_is_isolated_db()) AS sentinel,
    (SELECT NOT a.attnotnull FROM pg_attribute a WHERE a.attrelid='public.product_variants'::regclass AND a.attname='conversion_factor') AS nn_missing,
    (SELECT count(*) FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check') AS chk_n,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check') AS chk_def,
    (SELECT count(*) FROM public.product_variants WHERE conversion_factor IS NULL OR conversion_factor <= 0) AS invalid_rows,
    (SELECT count(*) FROM public.product_variants) AS total_variants`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
const md5Pre = (await q(MD5S)).body?.[0] ?? {};
check('PRE-sentinel', 'centinela E2E presente y true', P.sentinel === true, P.sentinel);
check('PRE-notnull', 'conversion_factor NOT NULL en vivo (snapshot:997)', P.nn_missing === false, P.nn_missing);
check('PRE-check', 'CHECK product_variants_conversion_factor_check presente (1 ocurrencia)', P.chk_n === 1, P.chk_n);
check('PRE-check-def', 'def viva EXACTA: CHECK ((conversion_factor > 0))', P.chk_def === 'CHECK ((conversion_factor > 0))', P.chk_def);
check('PRE-invalid', '0 filas inválidas (NULL o <=0)', P.invalid_rows === 0, P.invalid_rows);
for (const fn of CERTIFIED_FNS) {
  check(`PRE-${fn.name}`, `def viva de ${fn.name} capturada antes de la migración`, /^[0-9a-f]{32}$/.test(md5Pre[fn.key] ?? ''), md5Pre[fn.key]);
}
const N0 = P.total_variants;

// ── Fase 2: aplicación de la migración (NO-OP esperado sobre el guard vivo) ──
console.log('\n[Fase 2] Aplicación de la migración');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error (NO-OP sobre guard vivo)', [200, 201].includes(apply.status), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT count(*) FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check') AS chk_n,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check') AS chk_def,
    (SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='product_variants' AND column_name='conversion_factor') AS col_default,
    (SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='product_variants' AND column_name='conversion_factor') AS is_nullable,
    (SELECT count(*) FROM public.product_variants WHERE conversion_factor IS NULL OR conversion_factor <= 0) AS invalid_rows,
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2') AS md5_csv2,
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='register_reception') AS md5_recep,
    (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='void_transaction') AS md5_void`);
const Q = post.body?.[0] ?? {};
const md5Post = (await q(MD5S)).body?.[0] ?? {};
check('POST-1-check', 'constraint sigue EXACTO tras la migración (1 ocurrencia)', Q.chk_n === 1, Q.chk_n);
check('POST-1-def', 'def EXACTA CHECK ((conversion_factor > 0))', Q.chk_def === 'CHECK ((conversion_factor > 0))', Q.chk_def);
check('POST-2-default', 'DEFAULT 1 preservado', Q.col_default === '1', Q.col_default);
check('POST-2-notnull', 'NOT NULL preservado (is_nullable=NO)', Q.is_nullable === 'NO', Q.is_nullable);
check('POST-2-invalid', '0 filas inválidas tras la migración', Q.invalid_rows === 0, Q.invalid_rows);

// funciones certificadas SIN TOCAR: md5 de la def viva idéntico antes vs después de aplicar la migración
for (const fn of CERTIFIED_FNS) {
  check(`POST-3-${fn.name}`, `${fn.name} SIN TOCAR por el diff (md5 def viva antes==después)`, md5Pre[fn.key] === md5Post[fn.key], `antes=${md5Pre[fn.key]} después=${md5Post[fn.key]}`);
}

// ── Fase 4: batería de comportamiento (BEGIN…ROLLBACK por caso) ──────────
console.log('\n[Fase 4] Batería de comportamiento');
const rejectedChk = (r) => /23514|conversion_factor_check|violates check constraint/i.test(bodyStr(r));
const rejectedNN = (r) => /23502|null value in column/i.test(bodyStr(r));

// T01: INSERT factor=0 → rechazado por el CHECK vivo
{
  const r = await tx(`
    CREATE TEMP TABLE _r23_p ON COMMIT DROP AS SELECT gen_random_uuid() AS id;
    INSERT INTO public.products (id, store_id, name, sku, cost_price, price)
      SELECT id, (SELECT id FROM public.stores LIMIT 1), '__r23_prod__', '__r23_sku__', 0, 0 FROM _r23_p;
    INSERT INTO public.product_variants (product_id, name, sku, price, conversion_factor)
      SELECT id, '__r23_v0__', '__r23_v0__', 0, 0 FROM _r23_p;`);
  check('T01-insert-zero', 'guard vivo: INSERT conversion_factor=0 RECHAZADO (23514)', rejectedChk(r), bodyStr(r).slice(0, 160));
}
// T02: UPDATE a -1 → rechazado por el CHECK vivo
{
  const r = await tx(`
    CREATE TEMP TABLE _r23_p ON COMMIT DROP AS SELECT gen_random_uuid() AS id;
    INSERT INTO public.products (id, store_id, name, sku, cost_price, price)
      SELECT id, (SELECT id FROM public.stores LIMIT 1), '__r23_prod__', '__r23_sku__', 0, 0 FROM _r23_p;
    INSERT INTO public.product_variants (product_id, name, sku, price, conversion_factor)
      SELECT id, '__r23_vneg__', '__r23_vneg__', 0, 1 FROM _r23_p;
    UPDATE public.product_variants SET conversion_factor = -1 WHERE sku='__r23_vneg__';`);
  check('T02-update-negative', 'guard vivo: UPDATE conversion_factor=-1 RECHAZADO (23514)', rejectedChk(r), bodyStr(r).slice(0, 160));
}
// T03: INSERT NULL → rechazado por NOT NULL vivo (23502)
{
  const r = await tx(`
    CREATE TEMP TABLE _r23_p ON COMMIT DROP AS SELECT gen_random_uuid() AS id;
    INSERT INTO public.products (id, store_id, name, sku, cost_price, price)
      SELECT id, (SELECT id FROM public.stores LIMIT 1), '__r23_prod__', '__r23_sku__', 0, 0 FROM _r23_p;
    INSERT INTO public.product_variants (product_id, name, sku, price, conversion_factor)
      SELECT id, '__r23_vnull__', '__r23_vnull__', 0, NULL FROM _r23_p;`);
  check('T03-insert-null', 'NOT NULL vivo: INSERT conversion_factor=NULL explícito RECHAZADO (23502)', rejectedNN(r), bodyStr(r).slice(0, 160));
}
// T04: INSERT factor=2 ACCEPTED (positivo pasa) y lectura del valor
{
  const r = await tx(`
    CREATE TEMP TABLE _r23_p ON COMMIT DROP AS SELECT gen_random_uuid() AS id;
    INSERT INTO public.products (id, store_id, name, sku, cost_price, price)
      SELECT id, (SELECT id FROM public.stores LIMIT 1), '__r23_prod__', '__r23_sku__', 0, 0 FROM _r23_p;
    INSERT INTO public.product_variants (product_id, name, sku, price, conversion_factor)
      SELECT id, '__r23_vpos__', '__r23_vpos__', 0, 2 FROM _r23_p;
    SELECT conversion_factor FROM public.product_variants WHERE sku='__r23_vpos__';`);
  check('T04-accept-positive', 'valor positivo (2) ACEPTADO por el guard', [200, 201].includes(r.status) && r.body?.[0]?.conversion_factor === 2, bodyStr(r).slice(0, 160));
}
// T05: rama ACTIVA — sin constraint, el cuerpo del DO block la re-crea
{
  const r = await tx(`
    ALTER TABLE public.product_variants DROP CONSTRAINT product_variants_conversion_factor_check;
    ${MIG}
    SELECT count(*) AS n, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check'
      GROUP BY oid;`);
  const rows = Array.isArray(r.body) ? r.body : [];
  const okRecreate = rows.length === 1 && rows[0].def === 'CHECK ((conversion_factor > 0))';
  check('T05-active-branch', 'rama activa: sin constraint ⇒ migración la re-crea con def exacta', okRecreate, bodyStr(r).slice(0, 160));
}
// T06: rama de NORMALIZACIÓN — sin constraint y sin NOT NULL, filas NULL/-5 → 1
{
  const r = await tx(`
    ALTER TABLE public.product_variants DROP CONSTRAINT product_variants_conversion_factor_check;
    ALTER TABLE public.product_variants ALTER COLUMN conversion_factor DROP NOT NULL;
    ALTER TABLE public.product_variants ALTER COLUMN conversion_factor DROP DEFAULT;
    CREATE TEMP TABLE _r23_p ON COMMIT DROP AS SELECT gen_random_uuid() AS id;
    INSERT INTO public.products (id, store_id, name, sku, cost_price, price)
      SELECT id, (SELECT id FROM public.stores LIMIT 1), '__r23_prod__', '__r23_sku__', 0, 0 FROM _r23_p;
    INSERT INTO public.product_variants (product_id, name, sku, price, conversion_factor)
      SELECT id, '__r23_vneg__', '__r23_vneg__', 0, -5 FROM _r23_p
      UNION ALL SELECT id, '__r23_vnull__', '__r23_vnull__', 0, NULL FROM _r23_p;
    ${MIG}
    SELECT
      (SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='product_variants' AND column_name='conversion_factor') AS is_nullable,
      (SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='product_variants' AND column_name='conversion_factor') AS column_default,
      (SELECT count(*) FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check') AS chk_n,
      (SELECT array_agg(conversion_factor ORDER BY sku) FROM public.product_variants WHERE sku IN ('__r23_vneg__','__r23_vnull__')) AS factors;`);
  const row = Array.isArray(r.body) ? r.body[0] : {};
  const okNorm = row?.is_nullable === 'NO' && row?.column_default === '1' && row?.chk_n === 1 && Array.isArray(row?.factors) && row.factors.length === 2 && row.factors.every((v) => v === 1);
  check('T06-normalize', 'rama normalización: NULL y -5 → 1; NOT NULL + DEFAULT + CHECK restaurados', okNorm, bodyStr(r).slice(0, 200));
}
// T07: idempotencia — aplicar la migración 2× ⇒ exactamente 1 constraint
{
  const r = await tx(`${MIG}\n${MIG}\nSELECT count(*) AS n FROM pg_constraint WHERE conrelid='public.product_variants'::regclass AND conname='product_variants_conversion_factor_check';`);
  check('T07-idempotent', 'migración ×2 ⇒ exactamente 1 constraint (idempotente)', r.body?.[0]?.n === 1, bodyStr(r).slice(0, 160));
}

// ── Fase 5: higiene (cero residuos) ──────────────────────────────────────
console.log('\n[Fase 5] Higiene');
const hyg = await q(`
  SELECT
    (SELECT count(*) FROM public.product_variants) AS total_variants,
    (SELECT count(*) FROM public.product_variants WHERE conversion_factor IS NULL OR conversion_factor <= 0) AS invalid_rows,
    (SELECT public.e2e_is_isolated_db()) AS sentinel`);
const H = hyg.body?.[0] ?? {};
check('HIG-1-residuos', 'cero residuos: conteo de variants estable (BEGIN…ROLLBACK por caso)', H.total_variants === N0, `${H.total_variants} vs ${N0}`);
check('HIG-2-invalid', 'cero filas inválidas al cerrar', H.invalid_rows === 0, H.invalid_rows);
check('HIG-3-sentinel', 'centinela true al cerrar', H.sentinel === true, H.sentinel);

console.log(`\nResultado: ${pass} OK · ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
