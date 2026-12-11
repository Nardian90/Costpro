#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 — Aplicación GOBERNADA de la migración
 * `20261210120000_archsec_f2_idempotency_registry_isolation.sql`
 * (cierre de la lectura directa cross-store de idempotency_registry, H-02).
 *
 * Autorización: el encargo de la misión §6 la concede EXPRESAMENTE:
 * «Esta misión autoriza expresamente la aplicación de las migraciones
 *  estrictamente necesarias para F2, dentro de este alcance y bajo
 *  CP-INFRA-019.»
 *
 * Uso:
 *   node scripts/archsec-f2-apply.mjs --target e2e --check
 *     → verificación read-only contra CostproE2E (lguovmvrozxgssupkwpf).
 *   node scripts/archsec-f2-apply.mjs --target e2e --apply
 *     → aplica la migración a CostproE2E (paso libre: ref E2E conocido) y
 *       post-verifica. SE EJECUTA SIEMPRE ANTES QUE PRODUCCIÓN (encargo §6.3).
 *   ALLOW_PROD=read-only node scripts/archsec-f2-apply.mjs --target prod --check
 *     → SOLO verificación read-only de producción (nada aplica).
 *   ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *     node scripts/archsec-f2-apply.mjs --target prod --confirm-prod
 *     → pre-verifica; si la política YA está retirada → RECHAZO CONTROLADO
 *       (sin re-aplicar); si NO → aplica UNA SOLA VEZ + post-verificación
 *       read-only + registro en production_migration_ledger (§11g).
 *
 * Cumplimiento (CP-INFRA-019 + Writers Gate):
 *   · Guard assertNotProduction con projectRef REAL en CADA llamada.
 *   · Doble flag para escritura productiva (--confirm-prod + ALLOW_PROD_WRITE).
 *   · Identificación inequívoca (prod wthkddeleylijmonclxg / e2e lguovmvrozxgssupkwpf).
 *   · Pre-verificación + rechazo controlado si ya aplicada + post-verificación.
 *   · Sin secretos versionados (TOKEN del .env local).
 *   · Registrado en scripts/lib/writers.manifest.json (guardProtected).
 *   · SIN escrituras de datos comerciales: la migración solo retira una
 *     política y revoca grants; la post-verificación es read-only.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const TOKEN = env.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m)[1].trim();
const PROD_REF = 'wthkddeleylijmonclxg';
const E2E_REF = 'lguovmvrozxgssupkwpf';

const MIGRATION = 'supabase/migrations/20261210120000_archsec_f2_idempotency_registry_isolation.sql';
const EVIDENCE_DIR = join(ROOT, 'docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/evidence');
mkdirSync(EVIDENCE_DIR, { recursive: true });

const args = process.argv.slice(2);
const target = args.includes('--target') ? args[args.indexOf('--target') + 1] : null;
const checkOnly = args.includes('--check');
const applyE2E = args.includes('--apply');
const confirmProd = args.includes('--confirm-prod');

if (!target || !['e2e', 'prod'].includes(target)) {
  console.error('USO: node scripts/archsec-f2-apply.mjs --target e2e [--check|--apply] | --target prod [--check|--confirm-prod]');
  process.exit(2);
}
if (target === 'e2e' && !checkOnly && !applyE2E) {
  console.error('USO (e2e): --check (verificar) o --apply (aplicar)');
  process.exit(2);
}
if (target === 'prod' && !checkOnly && !confirmProd) {
  console.error('SEGURIDAD: para aplicar en PRODUCCIÓN se exige --confirm-prod (doble flag).');
  process.exit(2);
}

const REF = target === 'prod' ? PROD_REF : E2E_REF;

async function runSql(query, mode = 'read') {
  assertNotProduction({ mode, projectRef: REF, context: 'scripts/archsec-f2-apply.mjs' });
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${text.slice(0, 800)}`);
    err.httpStatus = res.status;
    err.body = text.slice(0, 2000);
    throw err;
  }
  return JSON.parse(text);
}

const migSql = readFileSync(join(ROOT, MIGRATION), 'utf8');
const migSha = createHash('sha256').update(migSql).digest('hex');
console.log(`Migración: ${MIGRATION}`);
console.log(`sha256: ${migSha}`);
console.log(`Destino: ${target} (${REF})`);

// ── PRE-VERIFICACIÓN (read-only) ─────────────────────────────────────────────
const [politicas, grantsEfectivos, rls, funciones, conteo] = await Promise.all([
  runSql(`SELECT p.polname FROM pg_policy p
          JOIN pg_class c ON c.oid = p.polrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname='public' AND c.relname='idempotency_registry'`),
  runSql(`SELECT r.role, has_table_privilege(r.role, 'public.idempotency_registry', 'SELECT') AS can_select,
                 has_table_privilege(r.role, 'public.idempotency_registry', 'INSERT') AS can_insert
          FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role)`),
  runSql(`SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname='public' AND c.relname='idempotency_registry'`),
  runSql(`SELECT p.proname, p.prosecdef AS sd,
                 has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
                 has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname='public' AND p.proname IN ('check_idempotency','register_idempotency','cleanup_expired_idempotency_keys')`),
  runSql(`SELECT count(*) AS filas FROM public.idempotency_registry`),
]);

const yaAplicada = !politicas.some(p => p.polname === 'idem_reg_service_role_all')
  && !grantsEfectivos.some(g => g.role === 'authenticated' && (g.can_select || g.can_insert));

console.log('\nPRE-VERIFICACIÓN (read-only):');
console.log('  Políticas idempotency_registry:', politicas.map(p => p.polname).join(', ') || '(ninguna)');
console.log('  Privilegios efectivos:', grantsEfectivos.map(g => `${g.role}(SELECT=${g.can_select},INSERT=${g.can_insert})`).join(' '));
console.log('  RLS:', rls[0]?.rls, 'FORCE:', rls[0]?.force);
console.log('  Funciones idempotencia:', funciones.map(f => `${f.proname}(SD=${f.sd},svc=${f.svc_exec},auth=${f.auth_exec})`).join(' '));
console.log('  Filas (integridad de datos):', conteo[0]?.filas);

if (checkOnly) {
  console.log('\n--check: estado verificado (nada se aplica).');
  const ok = yaAplicada;
  console.log(`Estado objetivo alcanzado: ${ok ? 'SÍ (migración ya aplicada)' : 'NO (pendiente de aplicar)'}`);
  process.exit(0);
}

// ── APLICACIÓN ────────────────────────────────────────────────────────────────
const wantsApply = (target === 'e2e' && applyE2E) || (target === 'prod' && confirmProd);
if (!wantsApply) process.exit(0);

if (yaAplicada) {
  console.log('\nRECHAZO CONTROLADO: el estado objetivo YA está aplicado — no se re-aplica (gobernanza).');
  process.exit(0);
}

// Estado previo esperado (fail-closed): la política incorrecta existe.
if (!politicas.some(p => p.polname === 'idem_reg_service_role_all')) {
  console.error('\nABORTAR: la política idem_reg_service_role_all NO existe — estado previo inesperado (¿otro mecanismo la retiró?). Verificar manualmente.');
  process.exit(1);
}
if (!rls[0]?.rls) {
  console.error('\nABORTAR: RLS de idempotency_registry NO está habilitada — estado previo inesperado.');
  process.exit(1);
}

console.log(`\nAplicando migración a ${target} (${REF})…`);
await runSql(migSql, 'write');
console.log('Migración aplicada.');

// NOTIFY pgrst reload (la Management API no lo envía automáticamente)
try {
  await runSql("NOTIFY pgrst, 'reload schema'", 'write');
  console.log('pgrst schema-cache reload: NOTIFY enviado.');
} catch (e) {
  console.warn('pgrst reload notify falló (ejecutarlo desde el SQL editor):', e.message);
}

// ── POST-VERIFICACIÓN (read-only) ────────────────────────────────────────────
const [politicas2, grants2, rls2, funciones2, conteo2] = await Promise.all([
  runSql(`SELECT p.polname FROM pg_policy p
          JOIN pg_class c ON c.oid = p.polrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname='public' AND c.relname='idempotency_registry'`),
  runSql(`SELECT r.role, has_table_privilege(r.role, 'public.idempotency_registry', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS any_priv
          FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(role)`),
  runSql(`SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname='public' AND c.relname='idempotency_registry'`),
  runSql(`SELECT p.proname, p.prosecdef AS sd,
                 has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
                 has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname='public' AND p.proname IN ('check_idempotency','register_idempotency','cleanup_expired_idempotency_keys')`),
  runSql(`SELECT count(*) AS filas FROM public.idempotency_registry`),
]);

const post = {
  destino: target, ref: REF, aplicado_en: new Date().toISOString(),
  migracion: MIGRATION, sha256: migSha,
  politica_incorrecta_retirada: !politicas2.some(p => p.polname === 'idem_reg_service_role_all'),
  sin_grants_directos: !grants2.some(g => ['anon', 'authenticated'].includes(g.role) && g.any_priv),
  service_role_conserva: grants2.some(g => g.role === 'service_role' && g.any_priv),
  rls_habilitada: !!rls2[0]?.rls, rls_force: !!rls2[0]?.force,
  funciones_sd_service_role: funciones2.length === 3
    && funciones2.every(f => f.sd && f.svc_exec && !f.auth_exec),
  filas_antes: conteo[0]?.filas, filas_despues: conteo2[0]?.filas,
  datos_intactos: String(conteo[0]?.filas) === String(conteo2[0]?.filas),
};
console.log('\nPOST-VERIFICACIÓN:');
console.log(JSON.stringify(post, null, 2));

const fallos = Object.entries(post).filter(([k, v]) =>
  ['politica_incorrecta_retirada', 'sin_grants_directos', 'service_role_conserva', 'rls_habilitada', 'funciones_sd_service_role', 'datos_intactos'].includes(k) && !v);
if (fallos.length) {
  console.error('\nFALLO EN POST-VERIFICACIÓN:', fallos.map(([k]) => k).join(', '));
  process.exit(1);
}

writeFileSync(join(EVIDENCE_DIR, `f2-apply-${target}.json`), JSON.stringify(post, null, 2));
console.log(`\nEvidencia: docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/evidence/f2-apply-${target}.json`);

// ── REGISTRO EN LEDGER §11g (solo producción) ────────────────────────────────
if (target === 'prod') {
  const ledgerSql = `
    INSERT INTO public.production_migration_ledger (version, file, sha256, mechanism, evidence, applied_by, status, notes)
    SELECT '20261210120000', '${MIGRATION}', '${migSha}',
           'owner_authorized_management_api (§11g, CP-INFRA-019 doble flag)',
           'docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/ (misión ARCH-SEC-F1+F2)',
           'owner', 'applied',
           'ARCH-SEC-F2 (H-02): retiro de la política idem_reg_service_role_all (FOR ALL TO authenticated USING true) + REVOKE ALL a anon/authenticated sobre idempotency_registry. RLS ENABLE+FORCE sin cambios; service_role conserva grants; funciones SD intactas (postgres/service_role bypassrls); cero cambios de datos.'
    WHERE NOT EXISTS (SELECT 1 FROM public.production_migration_ledger WHERE version = '20261210120000');`;
  await runSql(ledgerSql, 'write');
  const ledgerRow = await runSql(`SELECT id, version, sha256, applied_at, status FROM public.production_migration_ledger WHERE version='20261210120000'`);
  console.log('\nLedger §11g:', JSON.stringify(ledgerRow[0]));
}
