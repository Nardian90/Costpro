#!/usr/bin/env node
/**
 * e2e-validate-r24.mjs — validación REAL de R-24 (INV-004/INV-006)
 * migración 20261218130000_cp_inv004_reservation_expiry_scheduler.sql
 * contra la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * Qué valida:
 *   · PRE: centinela aislada; función release_expired_reservations() viva
 *     (SECURITY DEFINER, semántica exacta); expires_at con DEFAULT 24h;
 *     estado inicial de cron.job.
 *   · APLICACIÓN de la migración (una llamada) + md5 de la función
 *     release_expired_reservations antes==después (el scheduler NO la altera).
 *   · POST estructural: exactamente 1 job pg_cron 'release_expired_reservations'
 *     con horario '0 * * * *' y comando 'SELECT public.release_expired_reservations()'
 *     activo=true.
 *   · Comportamiento REAL: reserva expirada → release la marca RELEASED con
 *     released_at + fila audit RESERVATION_EXPIRED; reserva vigente → queda
 *     ACTIVE; re-aplicación de la migración ×2 ⇒ exactamente 1 job (idempotencia).
 *   · Higiene: BEGIN…ROLLBACK por caso ⇒ cero residuos (conteo estable).
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r24/e2e-validate-r24.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261218130000_cp_inv004_reservation_expiry_scheduler.sql');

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
// el protocolo simple exige ';' entre statements: normaliza el cierre del stmt
async function tx(stmt) { return q(`BEGIN;\n${stmt.trim().replace(/;\s*$/, '')};\nROLLBACK;`); }

const MD5_FN = `SELECT (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='release_expired_reservations') AS md5_rel,
  (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='create_sale_v2') AS md5_csv2,
  (SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='confirm_transfer') IS NOT NULL AS confirm_viva`;

// ── Fase 1: PRE (read-only) ──────────────────────────────────────────────
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT public.e2e_is_isolated_db()) AS sentinel,
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='release_expired_reservations') AS fn_n,
    (SELECT p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='release_expired_reservations' LIMIT 1) AS fn_secdef,
    (SELECT column_default FROM information_schema.columns
      WHERE table_schema='public' AND table_name='inventory_reservations' AND column_name='expires_at') AS expires_default,
    (SELECT count(*) FROM cron.job WHERE jobname='release_expired_reservations') AS sched_pre,
    (SELECT relforcerowsecurity FROM pg_class WHERE oid='public.inventory_reservations'::regclass) AS force_rls_resv,
    (SELECT relforcerowsecurity FROM pg_class WHERE oid='public.audit_logs'::regclass) AS force_rls_audit`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
const md5Pre = (await q(MD5_FN)).body?.[0] ?? {};
check('PRE-sentinel', 'centinela E2E presente y true', P.sentinel === true, P.sentinel);
check('PRE-fn', 'release_expired_reservations() viva (1 definición)', P.fn_n === 1, P.fn_n);
check('PRE-fn-secdef', 'función SECURITY DEFINER (superficie REM-INV-6 intacta)', P.fn_secdef === true, P.fn_secdef);
check('PRE-default', 'expires_at DEFAULT now()+24h (20260803000006)', String(P.expires_default ?? '').includes("now() + '24:00:00'::interval"), P.expires_default);
check('PRE-force-rls', 'inventory_reservations sin FORCE RLS (cron-postgres puede escribir)', P.force_rls_resv === false, P.force_rls_resv);
check('PRE-force-rls-audit', 'audit_logs sin FORCE RLS (audit del release viable)', P.force_rls_audit === false, P.force_rls_audit);
check('PRE-sched', 'estado inicial cron.job sin el job (o 1 si corrida previa)', [0, 1].includes(P.sched_pre), P.sched_pre);
check('PRE-md5', 'md5 de release_expired_reservations capturado', /^[0-9a-f]{32}$/.test(md5Pre.md5_rel ?? ''), md5Pre.md5_rel);
check('PRE-certificadas', 'create_sale_v2 (POS-001) viva y confirm_transfer presente', /^[0-9a-f]{32}$/.test(md5Pre.md5_csv2 ?? '') && md5Pre.confirm_viva === true, md5Pre.md5_csv2);

// ── Fase 2: aplicación de la migración ───────────────────────────────────
console.log('\n[Fase 2] Aplicación de la migración');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error (guard pg_cron + cron.schedule)', [200, 201].includes(apply.status), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));
const md5Post = (await q(MD5_FN)).body?.[0] ?? {};
check('MD5-parity', 'md5 de release_expired_reservations antes==después (scheduler no la re-emite)', md5Pre.md5_rel === md5Post.md5_rel, `${md5Pre.md5_rel} vs ${md5Post.md5_rel}`);

// ── Fase 3: POST estructural ─────────────────────────────────────────────
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT jobname, schedule, command, active, username AS job_user,
    (SELECT count(*) FROM cron.job WHERE jobname='release_expired_reservations') AS n_jobs
  FROM cron.job WHERE jobname='release_expired_reservations' LIMIT 1`);
const J = post.body?.[0] ?? {};
check('POST-1job', 'exactamente 1 job pg_cron con el jobname del fix', J.n_jobs === 1, J.n_jobs);
check('POST-schedule', 'horario EXACTO 0 * * * * (documentado en 20260803000006)', J.schedule === '0 * * * *', J.schedule);
check('POST-command', 'comando EXACTO SELECT public.release_expired_reservations()', J.command === 'SELECT public.release_expired_reservations()', J.command);
check('POST-active', 'job activo', J.active === true, J.active);
check('POST-user', 'job corre como postgres (owner de la función)', J.job_user === 'postgres', J.job_user);

// ── Fase 4: comportamiento REAL (BEGIN…ROLLBACK por caso) ────────────────
// Lección 12-12/12-17 aplicada: setup y verificación viven en el MISMO lote
// (cada tx() revierte; la fila no sobrevive a su propio lote) y la API solo
// devuelve el resultado del ÚLTIMO statement del batch. Marcador único por
// caso para direccionar la fila verificada dentro del lote.
console.log('\n[Fase 4] Comportamiento REAL (transaccional, cero residuos)');
const { randomUUID } = await import('node:crypto');

// T1: reserva expirada → RELEASED + released_at + audit RESERVATION_EXPIRED
// (lección de snapshot: el UPDATE de la función es INVISIBLE al resto del MISMO
// statement ⇒ el release va en statement propio y la verificación al final)
const m1 = randomUUID();
const t1 = await tx(`
  INSERT INTO public.inventory_reservations (store_id, product_id, reference_type, reference_id, quantity, status, expires_at)
  SELECT s.id, p.id, 'TRANSFER', '${m1}', 3, 'ACTIVE', now() - interval '1 hour'
    FROM public.stores s
    JOIN public.products p ON p.store_id = s.id AND p.is_service = false
    LIMIT 1;

  SELECT public.release_expired_reservations();

  SELECT (SELECT a.metadata->>'count' FROM public.audit_logs a
      WHERE a.action='RESERVATION_EXPIRED'
        AND a.record_id = (SELECT id FROM public.inventory_reservations WHERE reference_id = '${m1}')
        AND a.metadata->>'reason' = 'auto-release expired reservations') AS released_n,
    (SELECT count(*) FROM public.inventory_reservations r
      WHERE r.reference_id = '${m1}' AND r.status='RELEASED' AND r.released_at IS NOT NULL) AS released_row,
    (SELECT count(*) FROM public.audit_logs a
      WHERE a.action='RESERVATION_EXPIRED'
        AND a.record_id = (SELECT id FROM public.inventory_reservations WHERE reference_id = '${m1}')
        AND a.metadata->>'reason' = 'auto-release expired reservations') AS audit_rows;`);
const R = Array.isArray(t1.body) ? t1.body?.[0] ?? {} : {};
check('T1-batch', 'lote T1 ejecutado sin error (insert; release; verificación)', Array.isArray(t1.body) && R.released_row !== undefined, bodyStr(t1).slice(0, 160));
check('T1-released-n', 'release count (metadata del audit que la función escribió) >= 1', (R.released_n ?? 0) >= 1, R.released_n);
check('T1-released-row', 'reserva expirada → status=RELEASED + released_at', R.released_row === 1, R.released_row);
check('T1-audit', 'fila audit RESERVATION_EXPIRED con record_id uuid correcto', R.audit_rows === 1, R.audit_rows);

// T2: reserva vigente (expires_at futuro) → sigue ACTIVE tras release
const m2 = randomUUID();
const t2 = await tx(`
  INSERT INTO public.inventory_reservations (store_id, product_id, reference_type, reference_id, quantity, status, expires_at)
  SELECT s.id, p.id, 'TRANSFER', '${m2}', 5, 'ACTIVE', now() + interval '2 hours'
    FROM public.stores s
    JOIN public.products p ON p.store_id = s.id AND p.is_service = false
    LIMIT 1;

  SELECT public.release_expired_reservations() AS released_n,
    (SELECT count(*) FROM public.inventory_reservations r
      WHERE r.reference_id = '${m2}' AND r.status='ACTIVE') AS still_active;`);
const R2 = Array.isArray(t2.body) ? t2.body?.[0] ?? {} : {};
check('T2-active', 'reserva vigente NO liberada (sigue ACTIVE)', R2.still_active === 1, R2.still_active);

// T3: idempotencia de la migración ×2 → exactamente 1 job
const apply2 = await q(MIG);
check('T3-apply2', 're-aplicación de la migración sin error', [200, 201].includes(apply2.status), [200, 201].includes(apply2.status) ? 'OK' : bodyStr(apply2).slice(0, 220));
const j2 = await q(`SELECT count(*) AS n FROM cron.job WHERE jobname='release_expired_reservations'`);
check('T3-1job', 'tras 2 aplicaciones sigue exactamente 1 job (unschedule+reschedule)', j2.body?.[0]?.n === 1, j2.body?.[0]?.n);

// T4: disponibilidad de stock refleja la liberación (get_available_stock JSONB)
const m4 = randomUUID();
const t4 = await tx(`
  INSERT INTO public.inventory_reservations (store_id, product_id, reference_type, reference_id, quantity, status, expires_at)
  SELECT s.id, p.id, 'TRANSFER', '${m4}', 2, 'ACTIVE', now() - interval '2 hours'
    FROM public.stores s
    JOIN public.products p ON p.store_id = s.id AND p.is_service = false
    LIMIT 1;

  SELECT public.release_expired_reservations();

  SELECT (SELECT public.get_available_stock(
        (SELECT store_id FROM public.inventory_reservations WHERE reference_id = '${m4}'),
        (SELECT product_id FROM public.inventory_reservations WHERE reference_id = '${m4}')) ->> 'stock_available') AS avail_after,
    (SELECT public.get_available_stock(
        (SELECT store_id FROM public.inventory_reservations WHERE reference_id = '${m4}'),
        (SELECT product_id FROM public.inventory_reservations WHERE reference_id = '${m4}')) ->> 'stock_current') AS stock_current;`);
const R4 = Array.isArray(t4.body) ? t4.body?.[0] ?? {} : {};
const availOk = R4.avail_after !== undefined && R4.stock_current !== undefined &&
  Number(R4.avail_after) === Number(R4.stock_current);
check('T4-available', 'tras liberar, stock_available == stock_current (reserva ya no resta)', availOk, `avail=${R4.avail_after} current=${R4.stock_current}`);

// ── Fase 5: higiene ──────────────────────────────────────────────────────
console.log('\n[Fase 5] Higiene');
const hyg = await q(`SELECT
  (SELECT count(*) FROM public.inventory_reservations) AS resv_n,
  (SELECT count(*) FROM public.audit_logs WHERE action='RESERVATION_EXPIRED') AS audit_n,
  (SELECT count(*) FROM cron.job WHERE jobname='release_expired_reservations') AS job_n`);
const H = hyg.body?.[0] ?? {};
check('HIGIENE', 'cero residuos: 0 reservas y 0 audits de prueba; job del fix presente (1)', H.resv_n === 0 && H.audit_n === 0 && H.job_n === 1, JSON.stringify(H));

console.log(`\nRESULTADO: ${pass} OK · ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
