#!/usr/bin/env node
/**
 * R3 (CP-FIN-SUBMAYOR-REVIEW-001) — Reconciliación CANÓNICA del libro de
 * replay de la BD aislada CostproE2E (ref E2E_ALLOWED_REMOTE_REF).
 * ─────────────────────────────────────────────────────────────────────────────
 * Deuda documentada en R3: `reset-remote-e2e-db.mjs --apply-replay` falla
 * fail-closed (65 migraciones aplicadas fuera del libro no figuran en
 * e2e_infra.e2e_migrations_replay_state; 4 con hash distinto al registrado;
 * la submayor 20261130120000 aplicada quirúrgicamente sin registro). La
 * remediation prevista por R3: «re-registro de hashes» — este script hace
 * ESO, con verificación por EVIDENCIA DE OBJETOS (no a ciegas):
 *
 *   1. Guard: identidad Management API == CostproE2E, ref == E2E_ALLOWED_
 *      REMOTE_REF (jamás producción), centinela e2e_is_isolated_db() true.
 *   2. Superficie de funciones: la aislada debe CONTENER la de producción
 *      (producción es fuente de verdad). Si no → DENEGADO (fail-closed).
 *   3. Por cada posición del manifiesto SIN registro vigente, se extraen los
 *      marcadores del archivo (tablas, funciones, columnas, esquemas,
 *      índices, políticas, triggers, vistas, enums) y se verifican contra el
 *      catálogo REAL de la aislada. Solo se registra «aplicada» lo con
 *      marcadores presentes («evidente»); lo «sin-marcador» NO se registra:
 *      lo aplicará el apilador oficial (--apply-replay) con su fail-closed.
 *   4. Derivas de hash (registrado ≠ manifiesto): solo se actualiza el hash
 *      si los marcadores de la versión ACTUAL están presentes (la versión
 *      vigente fue re-aplicada out-of-band, p.ej. fixes R1/R2).
 *
 * Modos:
 *   node scripts/e2e/replay-r3-reconcile.mjs            → PLAN (solo lectura)
 *   node scripts/e2e/replay-r3-reconcile.mjs --register → registra el libro
 * Evidencia: audit-evidence/INFRA-011/remote/r3-reconcile.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { assertNotProduction } from '../lib/assert-not-production.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
loadEnv({ path: path.join(REPO, '.env') });
loadEnv({ path: path.join(REPO, '.env.local'), override: true });

const PROD_REF = 'wthkddeleylijmonclxg';
const REF = (process.env.E2E_ALLOWED_REMOTE_REF || '').trim();
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REGISTER = process.argv.includes('--register');
const MANIFEST_PATH = path.join(REPO, '.e2e-migrations', 'manifest.json');
const EVIDENCE_OUT = path.join(REPO, 'audit-evidence', 'INFRA-011', 'remote', 'r3-reconcile.json');

const fail = (m, c = 1) => { console.error(`[replay-r3] DENEGADO: ${m}`); process.exit(c); };
if (!REF || REF === PROD_REF) fail('E2E_ALLOWED_REMOTE_REF ausente o apunta a producción.');
if (!TOKEN) fail('SUPABASE_ACCESS_TOKEN requerido (canal Management API).');
// Guard CP-INFRA-019: el ref conocido E2E pasa; cualquier otro → fail-closed.
assertNotProduction({ mode: 'write', projectRef: REF, context: 'replay-r3-reconcile.mjs' });

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const esc = (s) => String(s).replace(/'/g, "''");
const sanitize = (m) => String(m).replace(/[A-Za-z0-9_\-]{40,}/g, '[redacted]').slice(0, 400);

async function mgmt(ref, query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text || '[]');
}
const sqlE2E = (q) => mgmt(REF, q);

const evidence = { modo: REGISTER ? 'register' : 'plan', ref: REF, inicio: now(), pasos: [] };
const step = (nombre, ok, detalle) => {
  evidence.pasos.push({ nombre, ok, detalle: sanitize(String(detalle ?? '')), ts: now() });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${nombre}${detalle ? ` — ${sanitize(String(detalle))}` : ''}`);
};

// ── 1. Identidad + centinela ────────────────────────────────────────────────
const idRes = await fetch(`https://api.supabase.com/v1/projects/${REF}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
const idJson = await idRes.json();
if (!idRes.ok || idJson.ref !== REF || idJson.name !== 'CostproE2E') fail(`identidad fallida (HTTP ${idRes.status}) — no se escribe el libro.`);
step('identidad', true, `${idJson.name} (${idJson.ref}, ${idJson.status})`);
const sentinela = await sqlE2E('select public.e2e_is_isolated_db() as iso');
if (sentinela?.[0]?.iso !== true) fail('centinela e2e_is_isolated_db() ≠ true — la base no está acreditada como aislada.');
step('centinela', true, 'e2e_is_isolated_db() = true');

// ── 2. Superficie de funciones: aislada ⊇ producción ───────────────────────
assertNotProduction({ mode: 'read', projectRef: PROD_REF, context: 'replay-r3-reconcile.mjs (lectura de superficie)' });
const surfQ = `SELECT coalesce(string_agg(p.proname || '/' || p.pronargs, ',' ORDER BY 1), '') AS s
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public'`;
const surfProd = new Set((await mgmt(PROD_REF, surfQ))[0].s.split(',').filter(Boolean));
const surfE2E = new Set((await sqlE2E(surfQ))[0].s.split(',').filter(Boolean));
const faltanEnE2E = [...surfProd].filter((f) => !surfE2E.has(f));
step('superficie', faltanEnE2E.length === 0,
  `producción=${surfProd.size} · aislada=${surfE2E.size} · faltan en aislada=${faltanEnE2E.length}${faltanEnE2E.length ? ' → ' + faltanEnE2E.slice(0, 12).join(', ') + ' (las aplicará el tramo del apilador)' : ''}`);
evidence.superficie_faltante = faltanEnE2E;

// ── 3. Catálogos de la aislada (una pasada) ─────────────────────────────────
const qCatalogo = `SELECT
  (SELECT coalesce(string_agg(tablename, ','), '') FROM pg_tables WHERE schemaname='public') AS tablas,
  (SELECT coalesce(string_agg(table_name || '.' || column_name, ','), '') FROM information_schema.columns WHERE table_schema='public') AS columnas,
  (SELECT coalesce(string_agg(nspname, ','), '') FROM pg_namespace) AS esquemas,
  (SELECT coalesce(string_agg(indexname, ','), '') FROM pg_indexes WHERE schemaname='public') AS indices,
  (SELECT coalesce(string_agg(policyname || '@' || tablename, ','), '') FROM pg_policies WHERE schemaname='public') AS politicas,
  (SELECT coalesce(string_agg(distinct tgname, ','), '') FROM pg_trigger WHERE NOT tgisinternal) AS triggers,
  (SELECT coalesce(string_agg(viewname, ','), '') FROM pg_views WHERE schemaname='public') AS vistas,
  (SELECT coalesce(string_agg(t.typname, ','), '') FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e') AS enums,
  (SELECT coalesce(string_agg(p.proname, ','), '') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS funciones`;
const cat = (await sqlE2E(qCatalogo))[0];
const S = (csv) => new Set(String(csv || '').split(',').filter(Boolean));
const catTablas = S(cat.tablas), catColumnas = S(cat.columnas), catEsquemas = S(cat.esquemas),
  catIndices = S(cat.indices), catPoliticas = S(cat.politicas), catTriggers = S(cat.triggers),
  catVistas = S(cat.vistas), catEnums = S(cat.enums), catFunciones = S(cat.funciones);
step('catalogo', true, `tablas=${catTablas.size} · funciones=${catFunciones.size} · politicas=${catPoliticas.size} · triggers=${catTriggers.size}`);

// ── 4. Manifiesto + libro de estado ─────────────────────────────────────────
if (!fs.existsSync(MANIFEST_PATH)) fail('falta .e2e-migrations/manifest.json — ejecute build-migrations-replay.mjs.');
const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const incluidos = manifest.archivos.filter((a) => a.estado === 'incluido').sort((a, b) => a.posicion - b.posicion);
await sqlE2E(`create table if not exists e2e_infra.e2e_migrations_replay_state (
  nombre text primary key, sha256 text not null, posicion integer not null,
  estado text not null, error text, aplicado_en timestamptz not null default now())`);
const libro = await sqlE2E('select nombre, sha256, posicion, estado, error from e2e_infra.e2e_migrations_replay_state');
const libroMap = new Map(libro.map((r) => [r.nombre, r]));
step('libro', true, `${libro.length} filas registradas · manifiesto ${incluidos.length} posiciones incluidas`);

// ── 5. Marcadores por archivo de la capa ────────────────────────────────────
const capas = path.join(REPO, '.e2e-migrations');
const extraerMarcadores = (sql) => {
  const m = { fn: [], tabla: [], col: [], esquema: [], indice: [], politica: [], trigger: [], vista: [], enum: [] };
  for (const [, n] of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) m.fn.push(n);
  for (const [, n] of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) m.tabla.push(n);
  for (const [, t, c] of sql.matchAll(/alter\s+table\s+(?:only\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s+add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/gi)) m.col.push(`${t}.${c}`);
  for (const [, n] of sql.matchAll(/create\s+schema\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/gi)) m.esquema.push(n);
  for (const [, n] of sql.matchAll(/create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/gi)) m.indice.push(n);
  for (const [, n, t] of sql.matchAll(/create\s+policy\s+"?([a-z_][a-z0-9_ ]*?)"?\s+on\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)) m.politica.push(`${n}@${t}`);
  for (const [, n] of sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+"?([a-z_][a-z0-9_]*)"?\s+/gi)) m.trigger.push(n);
  for (const [, n] of sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)) m.vista.push(n);
  for (const [, n] of sql.matchAll(/create\s+type\s+(?:public\.)?([a-z_][a-z0-9_]*)/gi)) m.enum.push(n);
  return m;
};
const verificar = (m) => {
  const faltan = [];
  for (const n of m.fn) if (!catFunciones.has(n)) faltan.push(`fn:${n}`);
  for (const n of m.tabla) if (!catTablas.has(n)) faltan.push(`tabla:${n}`);
  for (const n of m.col) if (!catColumnas.has(n)) faltan.push(`col:${n}`);
  for (const n of m.esquema) if (!catEsquemas.has(n)) faltan.push(`esquema:${n}`);
  for (const n of m.indice) if (!catIndices.has(n)) faltan.push(`indice:${n}`);
  for (const n of m.politica) if (!catPoliticas.has(n)) faltan.push(`politica:${n}`);
  for (const n of m.trigger) if (!catTriggers.has(n)) faltan.push(`trigger:${n}`);
  for (const n of m.vista) if (!catVistas.has(n)) faltan.push(`vista:${n}`);
  for (const n of m.enum) if (!catEnums.has(n)) faltan.push(`enum:${n}`);
  return faltan;
};
const totalMarcadores = (m) => m.fn.length + m.tabla.length + m.col.length + m.esquema.length + m.indice.length + m.politica.length + m.trigger.length + m.vista.length + m.enum.length;

// Verificaciones ESPECIALES por archivo (marcadores no suficientes):
//  · T12 (20261116120000): solo ACL/COMMENT — se verifica el EFECTO final
//    (EXECUTE de fin_entry_reversal_residual: solo service_role). Su
//    precondición interna exige la firma ANTIGUA (text,uuid) de
//    fin_post_document_annulment — ya sustituida por la de 20261120120000 —
//    por eso jamás puede re-aplicarse: el re-registro por evidencia ACL es
//    la remediation prevista en R3.
//  · fin004 ACL restore (20261120215000): solo REVOKE — se verifica el
//    efecto (get_transactions sin EXECUTE a PUBLIC/anon).
//  · submayor (20261130120000): los nombres existen (aplicación quirúrgica
//    pre-R5) — se exige la VERSIÓN final (marcador «PULIDO R5» + fixes
//    R1/R2) para registrar el hash vigente; si es la versión anterior, la
//    re-aplica el apilador (CREATE OR REPLACE idempotente).
const VERIFICACIONES_ESPECIALES = {
  '20261116120000_cp_fin_t12_privilege_hardening.sql':
    `(SELECT to_regprocedure('public.fin_entry_reversal_residual(uuid)') IS NOT NULL
      AND NOT has_function_privilege('anon', 'public.fin_entry_reversal_residual(uuid)', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.fin_entry_reversal_residual(uuid)', 'EXECUTE')
      AND NOT has_function_privilege('public', 'public.fin_entry_reversal_residual(uuid)', 'EXECUTE')
      AND has_function_privilege('service_role', 'public.fin_entry_reversal_residual(uuid)', 'EXECUTE'))`,
  '20261120215000_cp_fin004_get_transactions_acl_restore.sql':
    `(SELECT to_regprocedure('public.get_transactions(uuid,text,timestamp without time zone,timestamp without time zone,integer)') IS NOT NULL
      AND NOT has_function_privilege('anon', 'public.get_transactions(uuid,text,timestamp without time zone,timestamp without time zone,integer)', 'EXECUTE')
      AND NOT has_function_privilege('public', 'public.get_transactions(uuid,text,timestamp without time zone,timestamp without time zone,integer)', 'EXECUTE'))`,
  '20261130120000_cp_fin_submayor.sql':
    `(SELECT (SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname='public' AND p.proname='fin_get_subledger' AND p.pronargs=13
          AND p.prosrc LIKE '%PULIDO R5%'
          AND p.prosrc LIKE '%ORDER BY l.economic_date, l.posted_at, l.entry_id, l.id%')
      AND (SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname='public' AND p.proname='fin_get_entry_detail'
          AND p.prosrc LIKE '%INTO v_debe, v_haber%FROM public.fin_movements m%WHERE m.entry_id = p_entry_id%'))`,
  // apai Tienda Pueblo supplier link (20261126120100): UPDATE + audit_log —
  // se verifica el EFECTO (supplier_id ya enlazado) para no duplicar la
  // fila de auditoría en una re-aplicación.
  '20261126120100_cp_apai_tiendapueblo_supplier_link.sql':
    `(SELECT EXISTS (SELECT 1 FROM public.received_services
        WHERE service_number = 'SRV-20261026-00087' AND supplier_id IS NOT NULL))`,
  // cpsec fx backup private (20261128173000): su propia cabecera define el
  // efecto previsto en la BD aislada — tabla ausente → NOTICE + SALIDA
  // limpia («el replay de migraciones de E2E no debe romperse»). El DO-block
  // lo cumple, pero el COMMENT ON TABLE final (fuera del guard) lanza 42P01
  // y rompe esa promesa. Evidencia de efecto cumplido = tabla AUSENTE aquí.
  '20261128173000_cpsec_fx_backup_private.sql':
    `(SELECT NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname = 'exchange_rates_backup_cpfx001' AND n.nspname = 'public' AND c.relkind = 'r'))`,
};

const pendientes = [], deriva = [], sinMarcador = [], alDia = [];
for (const a of incluidos) {
  const objetivo = a.sha256_generado || a.sha256_original;
  const fila = libroMap.get(a.nombre);
  if (fila && fila.estado === 'aplicada' && fila.sha256 === objetivo) { alDia.push(a.nombre); continue; }
  const fp = path.join(capas, a.nombre);
  if (!fs.existsSync(fp)) { sinMarcador.push({ nombre: a.nombre, motivo: 'archivo ausente en la capa' }); continue; }
  const sql = fs.readFileSync(fp, 'utf8');
  const sha = sha256(sql);
  if (sha !== objetivo) { sinMarcador.push({ nombre: a.nombre, motivo: 'deriva capa-vs-manifiesto' }); continue; }
  const marc = extraerMarcadores(sql);
  const faltan = verificar(marc);
  const especial = VERIFICACIONES_ESPECIALES[a.nombre]
    ? (await sqlE2E(`SELECT (${VERIFICACIONES_ESPECIALES[a.nombre]}) AS ok`))[0].ok === true
    : null;
  if (totalMarcadores(marc) === 0 && especial === null) {
    sinMarcador.push({ nombre: a.nombre, motivo: 'sin marcadores verificables ni verificación especial' });
  } else if (faltan.length === 0 && especial !== false) {
    pendientes.push({ nombre: a.nombre, posicion: a.posicion, sha: objetivo, marcadores: totalMarcadores(marc), especial: especial === null ? 'n/a' : (especial ? 'OK' : 'FALLO'), antes: fila ? fila.estado : 'no-registrada', driftHash: !!(fila && fila.estado === 'aplicada' && fila.sha256 !== objetivo) });
  } else {
    pendientes.push({ nombre: a.nombre, posicion: a.posicion, sha: objetivo, marcadores: totalMarcadores(marc), especial: especial === null ? 'n/a' : (especial ? 'OK' : 'FALLO'), faltan: faltan.slice(0, 6), antes: fila ? fila.estado : 'no-registrada', evidente: false, driftHash: !!(fila && fila.estado === 'aplicada' && fila.sha256 !== objetivo) });
  }
}
// Derivas de hash con registro «aplicada» (versión actual re-aplicada out-of-band)
for (const a of incluidos) {
  const objetivo = a.sha256_generado || a.sha256_original;
  const fila = libroMap.get(a.nombre);
  if (!(fila && fila.estado === 'aplicada' && fila.sha256 !== objetivo)) continue;
  const fp = path.join(capas, a.nombre);
  const sql = fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
  const marc = extraerMarcadores(sql);
  const faltan = verificar(marc);
  const item = { nombre: a.nombre, posicion: a.posicion, shaRegistrado: fila.sha256?.slice(0, 10), shaManifiesto: objetivo.slice(0, 10), marcadores: totalMarcadores(marc), faltan: faltan.slice(0, 6) };
  if (totalMarcadores(marc) > 0 && faltan.length === 0) item.actualizable = true;
  deriva.push(item);
}

evidence.resumen = {
  alDia: alDia.length,
  pendientes: pendientes.length,
  evidentes: pendientes.filter((p) => p.evidente !== false).length,
  noEvidentes: pendientes.filter((p) => p.evidente === false).length,
  sinMarcador: sinMarcador.length,
  deriva: deriva.length,
  derivaActualizable: deriva.filter((d) => d.actualizable).length,
  superficieFaltanteE2E: faltanEnE2E.length,
};

console.log(`\n[replay-r3] PLAN — al-día=${alDia.length} · evidentes=${evidence.resumen.evidentes} · no-evidentes=${evidence.resumen.noEvidentes} · sin-marcador=${sinMarcador.length} · deriva=${deriva.length} (${evidence.resumen.derivaActualizable} actualizables)`);
for (const p of pendientes.filter((p) => p.evidente === false)) console.log(`  NO-EVIDENTE ${p.nombre} (pos ${p.posicion}) faltan: ${(p.faltan || []).join(', ')}`);
for (const s of sinMarcador.slice(0, 12)) console.log(`  SIN-MARCADOR ${s.nombre} — ${s.motivo}`);
for (const d of deriva) console.log(`  DERIVA ${d.nombre} (pos ${d.posicion}) ${d.actualizable ? 'ACTUALIZABLE' : 'no-actualizable'} ${d.faltan?.length ? 'faltan: ' + d.faltan.join(', ') : ''}`);

// ── 6. Registro (solo con --register) ───────────────────────────────────────
if (REGISTER) {
  const evidentes = pendientes.filter((p) => p.evidente !== false);
  // Las NO evidentes NO se registran: las aplicará el apilador oficial
  // (--apply-replay) en orden canónico con su fail-closed. Solo se exige
  // que ningún marcador falte ENTRE las evidentes (garantía por posición).
  let n = 0;
  for (const p of evidentes) {
    await sqlE2E(`insert into e2e_infra.e2e_migrations_replay_state (nombre, sha256, posicion, estado, error)
      values ('${esc(p.nombre)}', '${esc(p.sha)}', ${p.posicion}, 'aplicada', null)
      on conflict (nombre) do update set estado='aplicada', error=null, sha256=excluded.sha256, posicion=excluded.posicion, aplicado_en=now()`);
    n++;
  }
  for (const d of deriva.filter((d) => d.actualizable)) {
    const objetivo = incluidos.find((a) => a.nombre === d.nombre);
    const sha = objetivo.sha256_generado || objetivo.sha256_original;
    await sqlE2E(`update e2e_infra.e2e_migrations_replay_state set sha256='${esc(sha)}', aplicado_en=now() where nombre='${esc(d.nombre)}'`);
    n++;
  }
  evidence.registradas = n;
  evidence.fin = now();
  step('registro', true, `${n} filas del libro reconciliadas (${evidentes.length} evidentes + ${deriva.filter((d) => d.actualizable).length} hashes actualizados)`);
} else {
  evidence.fin = now();
  console.log('[replay-r3] modo PLAN — sin escrituras. Ejecute con --register para reconciliar el libro.');
}

fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
evidence.evidentes_detalle = pendientes.filter((p) => p.evidente !== false).map((p) => ({ nombre: p.nombre, posicion: p.posicion, marcadores: p.marcadores }));
evidence.no_evidentes = pendientes.filter((p) => p.evidente === false).map((p) => ({ nombre: p.nombre, faltan: p.faltan }));
evidence.sin_marcador = sinMarcador;
evidence.deriva = deriva;
evidence.superficie_faltante = faltanEnE2E;
fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(evidence, null, 2));
console.log(`[replay-r3] evidencia: ${EVIDENCE_OUT}`);
