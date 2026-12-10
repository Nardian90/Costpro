#!/usr/bin/env node
/**
 * archsec-f3-forensic-prod.mjs — ADNEGOCIO-ARCH-SEC-F3-001 · FASE A.
 * ─────────────────────────────────────────────────────────────────────────
 * Investigación forense READ-ONLY de public.audit_events en CostproBD
 * (producción, wthkddeleylijmonclxg) sobre el canal gobernado (CP-INFRA-019):
 *   · guard scripts/lib/assert-not-production.mjs en modo read;
 *   · NINGUNA escritura: solo SELECTs de catálogo + sonda HTTP GET anónima.
 *
 * Cubre los 9 puntos del mandato Fase A:
 *  1) existencia/propietario/columnas/estructura, 2) nº filas real,
 *  3) RLS + FORCE RLS, 4) políticas (nombre/comando/roles/permissive/USING/
 *     WITH CHECK), 5) privilegios efectivos (anon/authenticated/PUBLIC/
 *     service_role/propietario), 6) triggers, 7) secuencias,
 *  8) pg_stat_statements + pg_stat_user_tables (uso histórico),
 *  9) consumidores/escritores en BD (funciones/vistas/FKs que la referencian).
 *
 * Uso:   ALLOW_PROD=read-only node docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/evidence/archsec-f3-forensic-prod.mjs
 * Salida: JSON por stdout (capturado como evidencia) — sin credenciales.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { assertNotProduction } from '../../../../scripts/lib/assert-not-production.mjs';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SR_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const T = 'audit_events';

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }

assertNotProduction({ mode: 'read', projectRef: PROD_REF, context: 'archsec-f3-forensic-prod.mjs' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}
async function safeSql(query, label) {
  try { return await runSql(query); }
  catch (e) { return [{ _error: label, msg: String(e.message).slice(0, 200) }]; }
}

async function restProbe(url, key, label) {
  try {
    const res = await fetch(`${url}/rest/v1/${T}?select=id&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const body = await res.text();
    return { sonda: label, http: res.status,
      body_head: body.slice(0, 160),
      content_range: res.headers.get('content-range') };
  } catch (e) { return { sonda: label, error: String(e.message).slice(0, 160) } }
}

/* ── 1/2/3) Estructura, propietario, filas, RLS, FORCE RLS ─────────────── */
const estructura = await runSql(`
  SELECT
    c.relname AS tabla,
    pg_get_userbyid(c.relowner) AS propietario,
    c.relrowsecurity AS rls_on,
    c.relforcerowsecurity AS force_rls,
    c.relrowsecurity AND NOT c.relforcerowsecurity AS solo_rls_sin_force,
    (SELECT count(*)::int FROM public.audit_events) AS filas,
    (SELECT obj_description('public.audit_events'::regclass, 'pg_class')) AS comentario_tabla
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname='public' AND c.relname='${T}';
`);

const columnas = await runSql(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='${T}'
  ORDER BY ordinal_position;
`);

/* ── 4) Políticas RLS completas ─────────────────────────────────────────── */
const politicas = await runSql(`
  SELECT pol.polname AS nombre,
    pol.polcmd AS comando,
    pg_get_expr(pol.polqual, pol.polrelid) AS usando,
    pg_get_expr(pol.polwithcheck, pol.polrelid) AS with_check,
    pol.polpermissive AS permissive,
    CASE WHEN pol.polroles = '{0}' THEN 'PUBLIC' ELSE
      (SELECT string_agg(r.rolname, ',') FROM pg_roles r
        WHERE r.oid = ANY(pol.polroles)) END AS roles
  FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname='public' AND c.relname='${T}'
  ORDER BY pol.polname;
`);

/* ── 5) Privilegios efectivos por rol ──────────────────────────────────── */
const grants = await runSql(`
  SELECT g.grantee, g.privilege_type, g.is_grantable
  FROM information_schema.role_table_grants g
  WHERE g.table_schema='public' AND g.table_name='${T}'
  ORDER BY g.grantee, g.privilege_type;
`);

/* ── 6) Triggers ────────────────────────────────────────────────────────── */
const triggers = await runSql(`
  SELECT t.tgname AS nombre, p.proname AS funcion,
    pg_get_triggerdef(t.oid) AS definicion
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE n.nspname='public' AND c.relname='${T}' AND NOT t.tgisinternal;
`);

/* ── 7) Secuencias ──────────────────────────────────────────────────────── */
const secuencias = await runSql(`
  SELECT d.objid::regclass::text AS objeto, d.deptype, a.attname AS columna
  FROM pg_depend d
  JOIN pg_class c ON c.oid = d.refobjid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
  WHERE n.nspname='public' AND c.relname='${T}'
    AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
    AND d.deptype IN ('i','a');
`);

/* ── 8) Estadísticas de uso ─────────────────────────────────────────────── */
const stats = await runSql(`
  SELECT relname, n_live_tup, n_tup_ins, n_tup_upd, n_tup_del,
    seq_scan, seq_tup_read, idx_scan, last_seq_scan, last_autovacuum, last_autoanalyze
  FROM pg_stat_user_tables WHERE schemaname='public' AND relname='${T}';
`);

const pgss = await safeSql(`
  SELECT a.rolname AS ejecutor, s.calls, s.total_exec_time::numeric(12,1) AS ms,
    left(s.query, 180) AS q
  FROM pg_stat_statements s LEFT JOIN pg_authid a ON a.oid = s.userid
  WHERE s.query ILIKE '%audit_events%' AND s.query NOT ILIKE '%pg_stat_statements%'
    AND s.query NOT ILIKE '%archsec-f3%'
  ORDER BY s.calls DESC LIMIT 40;
`, 'pg_stat_statements (extensión no disponible o vacía)');

const stats_funciones = await safeSql(`
  SELECT n_tup_insert, n_tup_update, n_tup_delete, n_tup_hot_update
  FROM pg_stat_all_tables WHERE schemaname='public' AND relname='${T}';
`, 'pg_stat_all_tables');

/* ── 9) Consumidores/escritores en BD ──────────────────────────────────── */
const funciones_ref = await runSql(`
  SELECT p.proname, pg_get_userbyid(p.proowner) AS propietario,
    p.prosecdef AS security_definer,
    coalesce(p.proacl::text, '(DEFAULT)') AS acl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public'
    AND pg_get_functiondef(p.oid)::text ILIKE '%audit_events%';
`);

const vistas_dep = await runSql(`
  SELECT v.viewname FROM pg_views v
  WHERE v.schemaname='public' AND v.definition ILIKE '%audit_events%';
`);

const fks_hacia = await runSql(`
  SELECT conname, conrelid::regclass::text AS tabla_origen
  FROM pg_constraint c JOIN pg_class t ON t.oid = c.confrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname='public' AND t.relname='${T}' AND c.contype='f';
`);

const fks_desde = await runSql(`
  SELECT conname, confrelid::regclass::text AS tabla_destino
  FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname='public' AND t.relname='${T}' AND c.contype='f';
`);

/* ── Sondas HTTP read-only (PRE): anon y service_role ──────────────────── */
const sonda_anon = ANON_KEY
  ? await restProbe(`https://${PROD_REF}.supabase.co`, ANON_KEY, 'anon REST GET /rest/v1/audit_events')
  : { sonda: 'anon', skipped: 'sin NEXT_PUBLIC_SUPABASE_ANON_KEY' };
const sonda_sr = SR_KEY
  ? await restProbe(`https://${PROD_REF}.supabase.co`, SR_KEY, 'service_role REST GET /rest/v1/audit_events')
  : { sonda: 'service_role', skipped: 'sin SUPABASE_SERVICE_ROLE_KEY' };

/* ── Salida consolidada ─────────────────────────────────────────────────── */
const evidencia = {
  mision: 'ADNEGOCIO-ARCH-SEC-F3-001',
  fase: 'A — forense read-only producción (CostproBD)',
  ref_proyecto: PROD_REF,
  tabla: `public.${T}`,
  captura: new Date().toISOString(),
  estructura, columnas, politicas, grants, triggers, secuencias,
  stats, pgss, stats_funciones,
  funciones_que_referencian: funciones_ref,
  vistas_dependientes: vistas_dep,
  fks_hacia_audit_events: fks_hacia,
  fks_desde_audit_events: fks_desde,
  sondas_http: { anon: sonda_anon, service_role: sonda_sr },
};
console.log(JSON.stringify(evidencia, null, 2));
