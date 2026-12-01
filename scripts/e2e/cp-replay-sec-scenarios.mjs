#!/usr/bin/env node
/**
 * CP-REPLAY-SECURITY-HARDENING-001 — Pruebas de escenarios sobre la BD AISLADA.
 *
 *   ESCENARIO R (repro del defecto, ANTES): ejecuta el SQL ORIGINAL
 *     (supabase/migrations/20261128173000…) sin la tabla → se espera el error
 *     42P01 (defecto reproducido). Sin residuo: la transacción aborta entera.
 *
 *   ESCENARIO A (después, CON tabla): crea una tabla scratch de prueba (0 filas,
 *     mismo nombre), ejecuta la CAPA GENERADA TRANSFORMADA (.e2e-migrations/…)
 *     tal como la ejecutaría el runner (--transport=api), verifica comment +
 *     RLS + grants cero; luego DROP (residuo cero).
 *
 *   La ejecución REAL sin tabla (no-op limpio) la aplica el runner oficial
 *   --apply-replay por separado (evidencia aparte).
 *
 * Transporte: Management API /database/query (mismo canal del runner api;
 * guard: ref exacto ≠ producción, solo SELECTs catálogo + DDL scratch create/drop).
 * Evidencia: audit-evidence/CP-REPLAY-SECURITY-HARDENING-001/escenarios.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createHash } from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
loadEnv({ path: path.join(REPO, '.env') });
loadEnv({ path: path.join(REPO, '.env.local'), override: true });

const E = process.env;
const PROD_REF = 'wthkddeleylijmonclxg';
const REF = 'lguovmvrozxgssupkwpf';
const TOKEN = (E.SUPABASE_ACCESS_TOKEN || '').trim();
if (!TOKEN) { console.error('FATAL: falta SUPABASE_ACCESS_TOKEN'); process.exit(2); }
if ((E.E2E_ALLOWED_REMOTE_REF || '') !== REF) { console.error('FATAL: allowlist inesperada'); process.exit(2); }

/* Guard oficial fail-closed (CP-INFRA-011): destino certificado como aislado */
const { pathToFileURL } = await import('node:url');
const { assertIsolatedDb } = await import(pathToFileURL(path.join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.ts')).href);
const decision = await assertIsolatedDb({
  env: {
    E2E_SUPABASE_URL: E.E2E_SUPABASE_URL,
    E2E_SUPABASE_SERVICE_ROLE_KEY: E.E2E_SUPABASE_SERVICE_ROLE_KEY,
    E2E_ISOLATION: '1',
    E2E_TARGET_KIND: 'project',
    E2E_ALLOWED_REMOTE_REF: REF,
  },
  checkSentinel: true,
});
if (decision.ref !== REF) { console.error(`FATAL: guard certificó ref inesperado ${decision.ref}`); process.exit(2); }

const ORIGINAL = fs.readFileSync(path.join(REPO, 'supabase', 'migrations', '20261128173000_cpsec_fx_backup_private.sql'), 'utf8');
const TRANSFORMADO = fs.readFileSync(path.join(REPO, '.e2e-migrations', '20261128173000_cpsec_fx_backup_private.sql'), 'utf8');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const out = {
  ts: new Date().toISOString(),
  destino: `CostproE2E (${REF}) — BD AISLADA`,
  transporte: 'management_api_database_query',
  sha256_original: sha256(ORIGINAL),
  sha256_capa_transformada: sha256(TRANSFORMADO),
  escenarios: {},
};
const fatal = (m, c = 1) => { console.error('FATAL: ' + m); process.exit(c); };

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text).message || text; } catch { /* plano */ }
    const err = new Error(msg.slice(0, 400));
    err.httpStatus = res.status;
    err.sqlState = (msg.match(/\b(\d{2}[A-Z0-9]{3}):\s/) || [])[1] || null;
    throw err;
  }
  return JSON.parse(text || '[]');
}

try {
  // Identidad del proyecto (Management API, read-only)
  const ident = await fetch(`https://api.supabase.com/v1/projects/${REF}`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json());
  out.identidad = { ref: ident.id, name: ident.name };
  if (ident.id !== REF || ident.name !== 'CostproE2E') fatal('identidad no concluyente — NO se ejecutan escenarios');

  // Precondición: la tabla NO existe al comenzar
  const pre = await q(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001'`);
  if (pre[0].n !== 0) fatal('la tabla exchange_rates_backup_cpfx001 YA existe en la aislada — estado inesperado, no se ejecutan escenarios');
  out.pre_tabla_ausente = true;

  // ── ESCENARIO R: repro del defecto con el ORIGINAL (sin tabla) ───────────
  try {
    await q(ORIGINAL);
    out.escenarios.R_repro_original_sin_tabla = { resultado: 'NO_FALLÓ (inesperado)', ok: false };
  } catch (e) {
    out.escenarios.R_repro_original_sin_tabla = {
      resultado: 'falló como se esperaba (defecto reproducido)',
      codigo_esperado: '42P01',
      codigo: e.sqlState,
      mensaje: String(e.message).replace(/[A-Za-z0-9_\-]{40,}/g, '[redacted]').slice(0, 200),
      ok: e.sqlState === '42P01',
    };
  }
  const postR = await q(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001'`);
  out.escenarios.R_repro_original_sin_tabla.sin_residuo = postR[0].n === 0;

  // ── ESCENARIO A: CON tabla (scratch), capa TRANSFORMADA ──────────────────
  await q(`create table public.exchange_rates_backup_cpfx001 (rate_date date, source text, rate numeric not null)`); // scratch, 0 filas
  try {
    await q(TRANSFORMADO); // tal como la ejecuta el runner (BEGIN/COMMIT propios)
    const verif = await q(`
      select
        (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001' and c.relrowsecurity) as rls_on,
        (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001' and obj_description(c.oid) is not null) as tiene_comment,
        (select obj_description(c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001') as comment,
        (select count(*)::int from information_schema.role_table_grants where table_schema='public' and table_name='exchange_rates_backup_cpfx001' and grantee in ('anon','authenticated','PUBLIC')) as grants_residuales`);
    const v = verif[0];
    out.escenarios.A_con_tabla_transformado = {
      resultado: 'ejecutó sin error',
      rls_on: v.rls_on === 1,
      tiene_comment: v.tiene_comment === 1,
      comment_len: (v.comment || '').length,
      grants_residuales: v.grants_residuales,
      ok: v.rls_on === 1 && v.tiene_comment === 1 && v.grants_residuales === 0,
    };
  } catch (e) {
    out.escenarios.A_con_tabla_transformado = { resultado: 'FALLÓ (inesperado)', mensaje: String(e.message).replace(/[A-Za-z0-9_\-]{40,}/g, '[redacted]').slice(0, 200), ok: false };
  }
  // Residuo cero: DROP del scratch + verificación
  await q(`drop table if exists public.exchange_rates_backup_cpfx001`);
  const postA = await q(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001'`);
  out.escenarios.A_residuo_cero = postA[0].n === 0;

  // Estado del libro de replay INTACTO durante los escenarios (no usa el runner)
  const rs = await q(`select nombre, estado, sha256 from e2e_infra.e2e_migrations_replay_state where nombre like '%20261128173000%'`);
  out.replay_state_durante_escenarios = rs[0] || null;
} catch (e) {
  out.error_fatal = String(e.message).replace(/[A-Za-z0-9_\-]{40,}/g, '[redacted]').slice(0, 300);
  // Higiene: garantizar residuo cero incluso ante fallo inesperado
  await q(`drop table if exists public.exchange_rates_backup_cpfx001`).catch(() => {});
}

out.verdict = out.escenarios.R_repro_original_sin_tabla?.ok
  && out.escenarios.R_repro_original_sin_tabla?.sin_residuo
  && out.escenarios.A_con_tabla_transformado?.ok
  && out.escenarios.A_residuo_cero === true ? 'ESCENARIOS_OK' : 'FALLO';

const evDir = path.join(REPO, 'audit-evidence', 'CP-REPLAY-SECURITY-HARDENING-001');
fs.mkdirSync(evDir, { recursive: true });
fs.writeFileSync(path.join(evDir, 'escenarios.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(out.verdict === 'ESCENARIOS_OK' ? 0 : 1);
