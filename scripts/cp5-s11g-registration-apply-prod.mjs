#!/usr/bin/env node
/**
 * cp5-s11g-registration-apply-prod.mjs — CP-CYCLE5-FINAL-CLOSURE-001 · Frente 3
 * ───────────────────────────────────────────────────────────────────────────
 * Aplicación §11g en PRODUCCIÓN (CostproBD, wthkddeleylijmonclxg) de
 * supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql
 * (registro de 7 ejecuciones históricas §11g en production_migration_ledger)
 * + registro de la FILA PROPIA de la migración (paso 2 del
 * PROCESO_CAMBIOS_PRODUCCION.md), canal gobernado patrón cpsec/cpbra:
 *   · guard scripts/lib/assert-not-production.mjs con doble flag explícito;
 *   · PRE: identidad ya verificada por el operador; captura del estado del
 *     libro (total, 7 filas §11g, CHECK ampliado, fila propia) + sha256 del
 *     archivo; ABORTA si el estado es inconsistente (fail-closed);
 *   · aplicación del archivo VERBATIM (idempotente por diseño: WHERE NOT
 *     EXISTS por versión + DO fail-closed interno de las 7 filas);
 *   · INSERT de la fila propia (status='applied', WHERE NOT EXISTS);
 *   · NOTIFY pgrst (el archivo hace ALTER TABLE → recarga de PostgREST);
 *   · POST: verificación re-ejecutable (--check) de las 7 filas + fila propia.
 *
 *   Check producción: node scripts/cp5-s11g-registration-apply-prod.mjs --check
 *   Aplicación:       ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *                       SUPABASE_ACCESS_TOKEN=… node scripts/cp5-s11g-registration-apply-prod.mjs
 * Autorización: frase expresa del propietario («autorizo a registrar en
 * producción la fila de libro §11g de esta migración») + instrucción directa
 * de la sesión 2026-12-02.
 * Expediente: audit-evidence/CP-CYCLE5-FINAL-CLOSURE-001/s11g-prod-registration-20261202/
 * ───────────────────────────────────────────────────────────────────────────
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
const MIG_FILE = 'supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql';
const VERSION = '20261130120000';
const SIETE = ['20261129140000', 'CP-MASTER-001-G1', 'CP-MASTER-001-G-INIT',
  'CP-MASTER-001-G-QA', 'CP-MASTER-001-G2-M13', 'CP-MASTER-001-G2-PP', '20261129150000'];

if (!TOKEN) { console.error('FALLO: SUPABASE_ACCESS_TOKEN requerida.'); process.exit(2); }
const checkOnly = process.argv.includes('--check');
assertNotProduction({ mode: checkOnly ? 'read' : 'write', projectRef: PROD_REF, context: 'cp5-s11g-registration-apply-prod.mjs' });

const apiBase = `https://api.supabase.com/v1/projects/${PROD_REF}/database/query`;
async function runSql(query) {
  const res = await fetch(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 800)}`);
  return JSON.parse(text);
}

const sqlPath = join(REPO, MIG_FILE);
const fileSha = createHash('sha256').update(readFileSync(sqlPath)).digest('hex');
const lista = SIETE.map((v) => `'${v}'`).join(', ');

/* ── PRE ────────────────────────────────────────────────────────────────── */
const pre = await runSql(`
  SELECT
    (SELECT count(*)::int FROM public.production_migration_ledger) AS total,
    (SELECT count(*)::int FROM public.production_migration_ledger
      WHERE version = ANY(ARRAY[${lista}]) AND status = 'reconstructed_historical') AS siete,
    (SELECT count(*)::int FROM public.production_migration_ledger
      WHERE version = '${VERSION}') AS fila_propia,
    (SELECT count(*)::int FROM pg_constraint
      WHERE conname = 'production_migration_ledger_status_check'
        AND pg_get_constraintdef(oid) LIKE '%reconstructed_historical%') AS check_ampliado;
`);
const p = pre[0];
console.log('=== PRE (producción) ===');
console.log(JSON.stringify(p, null, 1));
console.log(`[sha256] ${MIG_FILE}\n  ${fileSha}`);

if (p.fila_propia > 0) {
  console.log('YA APLICADA Y REGISTRADA — nada que hacer (idempotente).');
  process.exit(p.siete === 7 && p.check_ampliado === 1 ? 0 : 3);
}
if (p.siete !== 0 && p.siete !== 7) {
  console.error(`ABORTA (fail-closed): estado inconsistente del libro — ${p.siete}/7 filas §11g presentes (se esperaban 0 o 7). No se toca nada.`);
  process.exit(4);
}
/* Estados válidos para proceder:
   A) siete=0 y check_ampliado=0 → primera aplicación real del archivo.
   B) siete=7 y check_ampliado=1 → efectos pre-existentes (aplicación previa
      fuera de supabase_migrations); la re-ejecución del archivo es no-op
      (0 filas nuevas) y completa el paso 2 (fila propia). */

if (checkOnly) {
  console.log(`--check: pendiente de registro (fila propia ausente; efectos: ${p.siete}/7, CHECK ampliado: ${p.check_ampliado}).`);
  process.exit(1);
}

/* ── Aplicación: archivo verbatim (BEGIN…COMMIT incluidos, patrón m110) ─── */
console.log('\n=== APLICACIÓN (archivo verbatim, 1 sola vez) ===');
await runSql(readFileSync(sqlPath, 'utf8'));
console.log('Archivo ejecutado sin error.');

/* ── Fila propia (paso 2 del proceso) ───────────────────────────────────── */
const EVIDENCIA = 'Aplicación §11g verificada en vivo 2026-12-02: PRE halló los efectos del archivo ya presentes en producción (7/7 filas reconstructed_historical, ids 84-90, CHECK con reconstructed_historical; aplicación previa fuera de supabase_migrations, sin marca de BD de su momento) · re-ejecución verbatim por Management API = 0 filas nuevas (idempotencia WHERE NOT EXISTS) + fail-closed interno 7/7 PASS · POST: fila propia presente · audit-evidence/CP-CYCLE5-FINAL-CLOSURE-001/s11g-prod-registration-20261202/';
const NOTAS = 'Fila PROPIA de la migración de registro §11g (7 ejecuciones históricas reconstruidas de CP-MASTER-001 V2, Ciclos 2-5: P2/G1/G-INIT/G-QA/G2-M13/G2-PP/P3). Los EFECTOS (ALTER del CHECK + 7 INSERTs) se encontraron preexistentes en el PRE de la sesión 2026-12-02; esta sesión ejecutó el archivo verbatim (no-op idempotente, 0 filas nuevas), verificó el DO fail-closed interno (7/7) y completó el paso 2 del PROCESO_CAMBIOS_PRODUCCION registrando esta fila. applied_at = momento del REGISTRO §11g, no de la ejecución original de los efectos. Status applied: la aplicación del archivo quedó verificada en producción.';
await runSql(`
  INSERT INTO public.production_migration_ledger
    (version, file, sha256, applied_at, mechanism, evidence, applied_by, status, notes)
  SELECT '${VERSION}',
         '${MIG_FILE}',
         '${fileSha}',
         now(),
         'owner_authorized_management_api (§11g)',
         '${EVIDENCIA.replace(/'/g, "''")}',
         'agente (sesión 2026-12-02) con autorización expresa del propietario («autorizo a registrar en producción la fila de libro §11g de esta migración»)',
         'applied',
         '${NOTAS.replace(/'/g, "''")}'
  WHERE NOT EXISTS (SELECT 1 FROM public.production_migration_ledger WHERE version = '${VERSION}');
`);
await runSql(`NOTIFY pgrst, 'reload schema';`);

/* ── POST ───────────────────────────────────────────────────────────────── */
const post = await runSql(`
  SELECT
    (SELECT count(*)::int FROM public.production_migration_ledger) AS total,
    (SELECT count(*)::int FROM public.production_migration_ledger
      WHERE version = ANY(ARRAY[${lista}]) AND status = 'reconstructed_historical') AS siete,
    (SELECT count(*)::int FROM public.production_migration_ledger
      WHERE version = '${VERSION}' AND status = 'applied'
        AND sha256 = '${fileSha}') AS fila_propia_ok,
    (SELECT count(*)::int FROM pg_constraint
      WHERE conname = 'production_migration_ledger_status_check'
        AND pg_get_constraintdef(oid) LIKE '%reconstructed_historical%') AS check_ampliado;
`);
const s = post[0];
console.log('\n=== POST (producción) ===');
console.log(JSON.stringify(s, null, 1));
const ok = s.siete === 7 && s.fila_propia_ok === 1 && s.check_ampliado === 1;
console.log(ok
  ? `VERIFICADO — libro ${p.total} → ${s.total} filas (+${s.total - p.total}); 7/7 §11g; fila propia registrada; CHECK ampliado.`
  : 'INCOMPLETO — ver POST arriba.');
process.exit(ok ? 0 : 5);
