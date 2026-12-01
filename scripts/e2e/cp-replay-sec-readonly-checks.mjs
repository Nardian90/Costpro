#!/usr/bin/env node
/**
 * CP-REPLAY-SECURITY-HARDENING-001 — Verificación READ-ONLY en ambos proyectos.
 *   · PRODUCCIÓN (wthkddeleylijmonclxg): existencia de exchange_rates_backup_cpfx001,
 *     RLS, grants, comment, filas, fila del libro production_migration_ledger.
 *   · AISLADA (lguovmvrozxgssupkwpf): ausencia de la tabla + fila del replay_state.
 * Ninguna escritura. Evidencia: audit-evidence/CP-REPLAY-SECURITY-HARDENING-001/readonly-checks.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
loadEnv({ path: path.join(REPO, '.env') });
loadEnv({ path: path.join(REPO, '.env.local'), override: true });

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const PROD = 'wthkddeleylijmonclxg';
const E2E = 'lguovmvrozxgssupkwpf';
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
import { createHash } from 'node:crypto';

if (!TOKEN) { console.error('FALTA SUPABASE_ACCESS_TOKEN'); process.exit(2); }

async function q(ref, sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${ref}: ${text.slice(0, 300)}`);
  return JSON.parse(text || '[]');
}

const out = { ts: new Date().toISOString(), modo: 'READ_ONLY', produccion: {}, aislada: {} };

try {
  // ── PRODUCCIÓN ──────────────────────────────────────────────────────────
  const ident = await fetch(`https://api.supabase.com/v1/projects/${PROD}`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then(r => r.json());
  out.produccion.identidad = { ref: ident.id, name: ident.name, status: ident.status };

  out.produccion.tabla_existe = (await q(PROD, `select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001' and c.relkind='r'`))[0].n === 1;

  out.produccion.rls = await q(PROD, `select c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001'`);
  out.produccion.grants_anon_auth = await q(PROD, `select grantee, string_agg(privilege_type,',' order by privilege_type) as privs from information_schema.role_table_grants where table_schema='public' and table_name='exchange_rates_backup_cpfx001' and grantee in ('anon','authenticated','PUBLIC') group by grantee`);
  out.produccion.filas = (await q(PROD, `select count(*)::int as n from public.exchange_rates_backup_cpfx001`))[0].n;
  out.produccion.comment = await q(PROD, `select col_description(c.oid, 0) is not null or obj_description(c.oid) is not null as tiene_comment, obj_description(c.oid) as comment from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001'`);

  // Libro de migraciones de producción
  out.produccion.ledger_173000 = await q(PROD, `select version, file_path, sha256, status, mechanism from public.production_migration_ledger where file_path like '%20261128173000%' or version like '%20261128173000%'`);
  out.produccion.ledger_filas_total = (await q(PROD, `select count(*)::int as n from public.production_migration_ledger`))[0].n;
  out.produccion.supabase_migrations_173000 = await q(PROD, `select version from supabase_migrations.schema_migrations where version='20261128173000'`).catch(e => ({ error: String(e).slice(0, 120) }));
} catch (e) {
  out.produccion.error = String(e).slice(0, 300);
}

try {
  // ── AISLADA ─────────────────────────────────────────────────────────────
  const ident = await fetch(`https://api.supabase.com/v1/projects/${E2E}`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then(r => r.json());
  out.aislada.identidad = { ref: ident.id, name: ident.name, status: ident.status };

  out.aislada.tabla_existe = (await q(E2E, `select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='exchange_rates_backup_cpfx001' and c.relkind='r'`))[0].n === 1;
  out.aislada.replay_state_173000 = await q(E2E, `select nombre, estado, sha256, posicion, error, aplicado_en from e2e_infra.e2e_migrations_replay_state where nombre like '%20261128173000%'`);
  out.aislada.replay_resumen = await q(E2E, `select estado, count(*)::int as n from e2e_infra.e2e_migrations_replay_state group by estado order by estado`);
  out.aislada.centinela = (await q(E2E, `select public.e2e_is_isolated_db() as ok`))[0].ok;
} catch (e) {
  out.aislada.error = String(e).slice(0, 300);
}

const evDir = path.join(REPO, 'audit-evidence', 'CP-REPLAY-SECURITY-HARDENING-001');
fs.mkdirSync(evDir, { recursive: true });
fs.writeFileSync(path.join(evDir, 'readonly-checks.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
