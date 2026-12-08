#!/usr/bin/env node
/**
 * pilot009-apply-migration-prod.mjs — ADNEGOCIO-ARCH-INVENTORY-PILOT-009
 * ───────────────────────────────────────────────────────────────────────────
 * Aplica a PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) las 2 migraciones de
 * PILOT-009, UNA SOLA VEZ cada una (regla de oro §11g), por el canal gobernado:
 *   · guard scripts/lib/assert-not-production.mjs (CP-INFRA-019) con el
 *     doble flag explícito del operador;
 *   · PRE-verificación: GRANT manual existente + cuerpo vivo de
 *     update_transaction_taxes == base declarada (solo 3 cláusulas ERRCODE
 *     de diferencia) + marcas de ledger (si ya están, SALTA — idempotente);
 *   · POST-verificación re-ejecutable (--check): privilegios EFECTIVOS,
 *     cuerpo sin PTxxx, ACL espejo;
 *   · registro en production_migration_ledger filas 95 y 96 (§11g).
 *
 * Autorización: expresa del propietario (encargo 08/12/2026 §4) — sin
 * confirmaciones adicionales. Cero mutación de datos comerciales: las
 * migraciones son GRANT + CREATE OR REPLACE FUNCTION (sin DML).
 *
 *   Check producción (solo lectura):  node scripts/pilot009-apply-migration-prod.mjs --check
 *   Aplicación:      ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                    node scripts/pilot009-apply-migration-prod.mjs
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const PROD_REF = 'wthkddeleylijmonclxg';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

if (!TOKEN) {
  console.error('FALLO: SUPABASE_ACCESS_TOKEN requerido.');
  process.exit(2);
}

const checkOnly = process.argv.includes('--check');
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'pilot009-apply-migration-prod.mjs' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

/* ── Normalización para comparación de cuerpos de función ───────────────── */
function normalize(sql) {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/\s*USING ERRCODE = 'PT[0-9]+'/g, '') // las 3 cláusulas retiradas
    .trim();
}
/* Extrae SOLO el cuerpo plpgsql (entre AS $function$ y $function$) de una
   definición completa (pg_get_functiondef) o de la migración. */
function extractBody(sql) {
  const m = sql.match(/AS \$function\$([\s\S]*?)\$function\$/);
  return m ? m[1] : sql;
}

/* ── Definición de las migraciones PILOT-009 ────────────────────────────── */
const MIGRATIONS = [
  {
    id: 95,
    version: '20261208000000',
    file: 'supabase/migrations/20261208000000_pilot009_grant_tax_configurations_adjuster.sql',
    evidence: 'audit-evidence/ADNEGOCIO-ARCH-INVENTORY-PILOT-009/prod-apply/',
    marks: {
      grant_select_tax_config_ajuster:
        `has_table_privilege('costpro_transaction_adjuster','tax_configurations','SELECT')`,
    },
  },
  {
    id: 96,
    version: '20261208000100',
    file: 'supabase/migrations/20261208000100_pilot009_update_transaction_taxes_errcodes.sql',
    evidence: 'audit-evidence/ADNEGOCIO-ARCH-INVENTORY-PILOT-009/prod-apply/',
    marks: {
      cuerpo_sin_ptxxx: `NOT (pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) ~ 'ERRCODE = ''PT')`,
      mensajes_intactos: `pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) LIKE '%ERR_TOTAL_BELOW_PAYMENTS%' AND pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) LIKE '%ERR_UNAUTHENTICATED%' AND pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) LIKE '%ERR_REASON_REQUIRED%'`,
      actor_app_actor_uid: `pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) LIKE '%public.app_actor_uid()%'`,
      acl_espejo: `(SELECT proacl::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_transaction_taxes') LIKE '%authenticated=X%' AND (SELECT proacl::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='update_transaction_taxes') LIKE '%service_role=X%'`,
    },
  },
];

const log = (ok, msg) => console.log(`${ok ? 'OK  ' : '🚨'} ${msg}`);
const warn = (msg) => console.log(`⚠️  ${msg}`);

async function ledgerRow(version) {
  const rows = await runSql(`SELECT id, status FROM production_migration_ledger WHERE version = '${version}'`);
  return rows[0] || null;
}

async function fnBody() {
  const rows = await runSql(`SELECT pg_get_functiondef('public.update_transaction_taxes(uuid, jsonb, text)'::regprocedure) AS def`);
  return rows[0]?.def || null;
}

async function preVerify() {
  console.log('\n═══ PRE-VERIFICACIÓN (producción, solo lectura) ═══');
  const out = {};

  // 1. Ledger: filas 95/96
  for (const m of MIGRATIONS) {
    const row = await ledgerRow(m.version);
    out[m.version] = row;
    log(true, `ledger ${m.version}: ` + (row ? `YA REGISTRADA (id=${row.id}, ${row.status}) — se saltará` : 'no registrada (se aplicará)'));
  }

  // 2. GRANT manual existente (debe existir: pre-condición documentada)
  const grantRows = await runSql(`SELECT has_table_privilege('costpro_transaction_adjuster','tax_configurations','SELECT') AS has_select`);
  const hasGrant = grantRows[0]?.has_select === true;
  out.grant_actual = hasGrant;
  log(hasGrant, 'GRANT SELECT tax_configurations → costpro_transaction_adjuster: ' + (hasGrant ? 'PRESENTE (coincide con lo que versiona la migración 20261208000000)' : 'AUSENTE (la migración lo concederá)'));

  // 3. Cuerpo vivo de update_transaction_taxes
  const live = await fnBody();
  out.cuerpo_vivo = live ? live.slice(0, 400) : null;
  if (!live) { log(false, 'update_transaction_taxes/3 NO EXISTE en producción — ABORTAR'); process.exit(1); }
  const hasPT = /ERRCODE = 'PT\d+'/.test(live);
  out.cuerpo_vivo_con_ptxxx = hasPT;
  log(hasPT, 'cuerpo vivo contiene ERRCODE PTxxx (estado pre-corrección): ' + (hasPT ? 'SÍ (esperado)' : 'NO (¿ya corregido?)'));

  // 4. Equivalencia base: cuerpo vivo (sin las 3 cláusulas ERRCODE) == definición nueva
  const nuevaDef = readFileSync(join(REPO, 'supabase/migrations/20261208000100_pilot009_update_transaction_taxes_errcodes.sql'), 'utf8');
  const equivalent = normalize(extractBody(live)) === normalize(extractBody(nuevaDef));
  out.equivalencia_base = equivalent;
  log(equivalent, 'equivalencia base: cuerpo vivo ≡ definición nueva + 3 cláusulas ERRCODE (retirando solo ERRCODE, idénticos): ' + (equivalent ? 'SÍ — base exacta confirmada' : 'NO — ABORTAR, la base divergió'));
  if (!equivalent && !checkOnly) {
    // En aplicación: abortar si divergió Y no está ya aplicada
    const row = await ledgerRow('20261208000100');
    if (!row) { console.error('🚨 La base viva NO coincide con la declarada — NO se aplica. Investigar divergencia.'); process.exit(1); }
  }
  return out;
}

async function applyMigration(m) {
  const sql = readFileSync(join(REPO, m.file), 'utf8');
  console.log(`\n═══ APLICANDO ${m.version} (${m.file.split('/').pop()}) ═══`);
  await runSql(sql);
  log(true, 'SQL aplicado vía Management API (canal gobernado CP-INFRA-019).');
}

async function registerLedger(m) {
  const sha = createHash('sha256').update(readFileSync(join(REPO, m.file))).digest('hex');
  // id: IDENTITY GENERATED ALWAYS — la secuencia (al día: 94) asigna 95/96 en orden.
  const rows = await runSql(`INSERT INTO production_migration_ledger (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
    VALUES ('${m.version}', 'supabase/migrations/${m.file.split('/').pop()}', '${sha}', now(),
            'owner_authorized_management_api (§11g)', '${m.evidence}', 'owner', 'applied',
            'PILOT-009 reejecución — autorización expresa del propietario (encargo 08/12/2026 §4)')
    RETURNING id`);
  const newId = rows[0]?.id;
  const idOk = newId === m.id;
  log(idOk, `ledger fila ${newId} registrada (esperada ${m.id}, sha256=${sha.slice(0, 12)}…).` + (idOk ? '' : ' ⚠️ id asignado != esperado — REVISAR'));
  if (!idOk) throw new Error(`Id asignado ${newId} != esperado ${m.id}`);
}

async function postVerify() {
  console.log('\n═══ POST-VERIFICACIÓN (privilegios y cuerpos EFECTIVOS) ═══');
  for (const m of MIGRATIONS) {
    for (const [name, expr] of Object.entries(m.marks)) {
      const rows = await runSql(`SELECT (${expr}) AS ok`);
      const ok = rows[0]?.ok === true;
      log(ok, `${m.version} · ${name}: ${ok ? 'PASS' : 'FAIL'}`);
      if (!ok && !checkOnly) process.exit(1);
    }
  }
  // Privilegios efectivos completos del rol sobre la tabla
  const privs = await runSql(`SELECT grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
    FROM information_schema.role_table_grants WHERE table_name='tax_configurations' AND grantee='costpro_transaction_adjuster' GROUP BY grantee`);
  console.log('   privilegios efectivos adjuster sobre tax_configurations:', privs[0]?.privs || '(ninguno)');
}

async function main() {
  const pre = await preVerify();
  if (checkOnly) {
    console.log('\n[--check] Solo lectura — post-verificación de marcas:');
    await postVerify();
    console.log('\n✅ CHECK COMPLETO (sin escrituras).');
    return;
  }
  for (const m of MIGRATIONS) {
    const row = await ledgerRow(m.version);
    if (row) { warn(`${m.version} ya registrada — SALTA (idempotente).`); continue; }
    await applyMigration(m);
    await registerLedger(m);
  }
  await postVerify();
  console.log('\n✅ APLICACIÓN PILOT-009 COMPLETA (filas 95/96, §11g).');
}

main().catch((e) => { console.error('🚨 FALLO:', e.message); process.exit(1); });
