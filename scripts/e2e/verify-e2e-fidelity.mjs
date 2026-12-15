#!/usr/bin/env node
/**
 * verify-e2e-fidelity.mjs — ADNEGOCIO-ARCH-E2E-F4-001 (H-04, 2026-12-12)
 * ============================================================================
 * GATE DE FIDELIDAD de la BD aislada CostproE2E (ref E2E_ALLOWED_REMOTE_REF)
 * frente al STREAM de migraciones y al contrato de seguridad.
 *
 * El hallazgo H-04 demostró que el registro de replay puede decir "aplicada"
 * (sha correcto) mientras los CUERPOS VIVOS divergen: la BD aislada evaluaba
 * el guard laxo has_store_access_as en 7 RPC de nómina mientras producción
 * exigía can_manage_payroll_as, y nada lo detectaba (nadie comparaba cuerpos).
 * Este gate cierra ese hueco.
 *
 * Dos modos:
 *   --mode=full (default; agente/propietario local)
 *     Transporte Management API (SUPABASE_ACCESS_TOKEN + ref aislado; las
 *     consultas a producción van SIEMPRE envueltas en BEGIN READ ONLY +
 *     ROLLBACK — jamás escritura):
 *     F1. Cuerpos vivos prod↔E2E: comparación EXACTA por firma de identidad
 *         (md5 de pg_get_functiondef en ambos proyectos — render canónico de
 *         la misma familia PG). Cero divergencia no declarada; excepciones
 *         DECLARADAS con razón (§11g stream-ahead, helpers del aislado,
 *         firma create_sale_v2 /36↔/37). Este es el criterio H-04 literal:
 *         la BD aislada debe comportarse como producción.
 *     F2. ACL: ninguna función SECURITY DEFINER no-disparadora con EXECUTE a
 *         anon/PUBLIC (regla canónica del SQL Security Gate aplicada a E2E,
 *         con los helpers e2e_* permitidos por diseño) + contrato declarativo
 *         de funciones service-role-only.
 *     F3. Políticas RLS de nómina: exactamente admin_privacy (+_write);
 *         cero políticas *_store_isolation laxas (la coexistencia PERMISSIVE
 *         era el falso verde de H-04).
 *     F4. Guards de las 9 funciones H-04 presentes en los cuerpos vivos.
 *   --mode=ci (entorno GitHub "e2e-isolated": solo 4 secrets)
 *     Transporte PostgREST (E2E_SUPABASE_URL + service/anon keys):
 *     C1. Centinela e2e_is_isolated_db() === true.
 *     C2. anon NO puede ejecutar las 9 funciones H-04 (42501) — detecta la
 *         clase de deriva ACL "anon EXECUTE" que H-04 exhibitó en
 *         is_party_store_connected.
 *     C3. service_role SÍ ejecuta (la función existe y responde contrato:
 *         error de validación esperado, jamás 42501/permission denied).
 *
 * FAIL-CLOSED: cualquier error de transporte = FALLO del gate (nunca skip).
 * PROHIBIDO apuntar a producción: ref exacto == E2E_ALLOWED_REMOTE_REF ≠ wthkd.
 *
 * Uso:
 *   node scripts/e2e/verify-e2e-fidelity.mjs            (full, agente local)
 *   node scripts/e2e/verify-e2e-fidelity.mjs --mode=ci  (CI, 4 secrets)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..', '..');
loadEnv({ path: path.join(REPO, '.env') });
loadEnv({ path: path.join(REPO, '.env.local'), override: true });

// GUARD CANÓNICO de aislamiento (CP-INFRA-011) — declarado isolationProtected
// en scripts/lib/writers.manifest.json.
const { assertIsolatedDb } = await import(
  path.join(REPO, 'e2e', 'fixtures', 'assert-isolated-db.cjs')
);
if (typeof assertIsolatedDb !== 'function') {
  console.error('[fidelity] FALLO DE SEGURIDAD: guard canónico no disponible. Abortando.');
  process.exit(2);
}
await assertIsolatedDb();

const MODE = (process.argv.find((a) => a.startsWith('--mode=')) || '--mode=full').split('=')[1];
const PROD_REF = 'wthkddeleylijmonclxg';
const E2E_REF = (process.env.E2E_ALLOWED_REMOTE_REF || '').trim();
const TOKEN = (process.env.SUPABASE_ACCESS_TOKEN || '').trim();
const E2E_URL = (process.env.E2E_SUPABASE_URL || '').trim().replace(/\/$/, '');
const SVC_KEY = (process.env.E2E_SUPABASE_SERVICE_ROLE_KEY || '').trim();
const ANON_KEY = (process.env.E2E_SUPABASE_ANON_KEY || '').trim();

// ── Las 9 funciones del hallazgo H-04 ───────────────────────────────────────
const H04_FUNCS = [
  'create_payroll', 'update_payroll', 'confirm_payroll', 'account_payroll',
  'mark_payroll_paid', 'void_payroll', 'set_worker_salary_rate',
  'activate_master_product', 'is_party_store_connected',
];

// Excepciones DECLARADAS del diff prod↔E2E con razón y trazabilidad.
// Cualquier otra divergencia (cuerpo, firma o presencia) = FALLO del gate.
// Fuente del estado declarado: verificación en vivo 2026-12-12 (expediente F4).
const DECLARED = {
  // Cuerpo distinto: E2E tiene la versión del STREAM (replay) y producción
  // aún NO la tiene — migraciones §11g pendientes de ARCH-FIN-F5.
  cuerpo: [
    { fn: 'fin_compute_metrics', razon: 'E2E = stream (CxC 20261201130000); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'update_payment_status', razon: 'E2E = stream (CxC 20261201130000); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'register_reception', razon: 'E2E = stream correctivo R-07 (20261213120000, precheck de factura consciente del proveedor); producción vive el cuerpo PILOT-010 pendiente §11g — ARCH-FIN-F5.' },
    // ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001 (2026-12-14): las 2 RPC del
    // LOTE 1 (get_cash_shift_expected, get_worker_commission_summary) se
    // retiraron de esta lista — la migración 20261213140000 fue aplicada a
    // producción por el canal §11g (fila de ledger 113) y los cuerpos ya
    // coinciden (684 idénticas + 5 declaradas tras la aplicación).
  ],
  // Funciones SOLO en E2E: helpers del aislado + stream-ahead §11g + firma /37.
  soloE2E: [
    { fn: 'create_sale_v2(/37)', razon: 'firma del stream (CxC) — producción vive /36; se igualará al aplicar §11g.' },
    { fn: 'e2e_hard_delete_store', razon: 'helper exclusivo del entorno aislado (higiene E2E).' },
    { fn: 'e2e_hard_delete_user', razon: 'helper exclusivo del entorno aislado (higiene E2E).' },
    { fn: 'e2e_is_isolated_db', razon: 'centinela CP-INFRA-011 del entorno aislado.' },
    { fn: 'e2e_probe5', razon: 'sonda CP-INFRA-011 del entorno aislado.' },
    { fn: 'e2e_probe_looponly', razon: 'sonda CP-INFRA-011 del entorno aislado.' },
    { fn: 'normalize_invoice_key', razon: 'E2E = stream (receipts 20261208120000); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'normalize_supplier_key', razon: 'E2E = stream correctivo R-07 (20261213120000); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'normalize_customer_ci', razon: 'E2E = stream (R-16 20261212130000, aplicada por su validación aislada sin fila de replay — hallazgo §4 del preflight F5); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'normalize_customer_name', razon: 'E2E = stream (R-16 20261212130000, aplicada por su validación aislada sin fila de replay — hallazgo §4 del preflight F5); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'catalog_guard_clerk_price_lock', razon: 'E2E = stream (R-19 20261212200000, aplicada por su validación aislada sin fila de replay — hallazgo §4 del preflight F5); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'register_sale_receivable_payment', razon: 'E2E = stream (CxC 20261201130000); producción pendiente §11g — ARCH-FIN-F5.' },
    { fn: 'update_vale_salida_pending', razon: 'E2E = stream (vales 20261201120000); producción pendiente §11g — ARCH-FIN-F5.' },
    // ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 (2026-12-15): funciones trigger
    // del registro de rectificaciones de hash (20261215120000). Solo-E2E hasta
    // la aplicación productiva §11g del mecanismo; al aplicarse, la divergencia
    // desaparece (mismo patrón que las F5 que ya se retiraron de esta lista).
    { fn: 'production_migration_rectifications_append_only', razon: 'E2E = stream (rectificación hash ledger 20261215120000); producción pendiente §11g — LEDGER-HASH-RECONCILIATION.' },
    { fn: 'production_migration_rectifications_validate', razon: 'E2E = stream (rectificación hash ledger 20261215120000); producción pendiente §11g — LEDGER-HASH-RECONCILIATION.' },
    { fn: 'production_migration_rectification_auth_validate', razon: 'E2E = stream (rectificación hash ledger 20261215120000); producción pendiente §11g — LEDGER-HASH-RECONCILIATION.' },
  ],
  // Funciones SOLO en producción: la firma /36 de create_sale_v2 (el stream
  // ya define /37; producción la igualará al aplicar §11g — ARCH-FIN-F5).
  soloProd: [
    { fn: 'create_sale_v2(/36)', razon: 'producción vive la firma /36; el stream (CxC) ya define /37 en E2E — se igualará al aplicar §11g (ARCH-FIN-F5).' },
  ],
};

// Contrato declarativo ACL (fuente: producción viva 2026-12-12, expediente F4).
// Estas funciones NO deben ser ejecutables por authenticated (service-role-only).
const SERVICE_ONLY = [
  'close_cash_shift', 'cp_recep001_backfill_confirm_notes', 'create_devolution_v2',
  'get_cash_currency_summary', 'open_cash_shift',
];

const PAYROLL_TABLES = ['payrolls', 'payroll_items', 'payroll_item_concepts', 'worker_salary_rates'];

const results = [];
const check = (id, ok, detalle = '') => {
  results.push({ id, ok, detalle: String(detalle).slice(0, 400) });
  console.log(`${ok ? 'PASS' : 'FAIL'} · ${id}${detalle ? ` — ${String(detalle).slice(0, 240)}` : ''}`);
  return ok;
};
const fatal = (m, code = 1) => { console.error(`[fidelity] FATAL: ${m}`); process.exit(code); };

// Guards: jamás producción; ref exacto.
if (!E2E_REF || E2E_REF === PROD_REF) fatal('E2E_ALLOWED_REMOTE_REF ausente o apunta a producción.');
if (MODE === 'full' && !TOKEN) fatal('--mode=full exige SUPABASE_ACCESS_TOKEN (transporte Management API).');
if (MODE === 'ci' && (!E2E_URL || !SVC_KEY || !ANON_KEY)) fatal('--mode=ci exige E2E_SUPABASE_URL + ANON + SERVICE_ROLE keys.');

// ── Transportes ────────────────────────────────────────────────────────────
async function mgmtQuery(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`respuesta no-JSON (truncada?): ${text.slice(0, 120)}`); }
  return Array.isArray(body) ? body.filter((r) => r && typeof r === 'object') : [];
}

// PRODUCCIÓN: SOLO LECTURA ABSOLUTA — cada consulta envuelta en transacción
// read-only y revertida (defensa en profundidad: ni un commit posible).
async function prodQuery(sql) {
  return mgmtQueryProd(`BEGIN TRANSACTION READ ONLY; ${sql} ROLLBACK;`);
}
async function mgmtQueryProd(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`respuesta no-JSON (truncada?): ${text.slice(0, 120)}`); }
  return Array.isArray(body) ? body.filter((r) => r && typeof r === 'object') : [];
}

async function restRpc(fn, args, key) {
  const res = await fetch(`${E2E_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  });
  let body = null;
  try { body = await res.json(); } catch { /* texto plano */ }
  return { status: res.status, body };
}

// ── MODO CI: sondas PostgREST (4 secrets) ──────────────────────────────────
async function runCi() {
  console.log(`[fidelity] modo CI — ref=${E2E_REF}`);
  // C1. centinela
  const sent = await restRpc('e2e_is_isolated_db', {}, SVC_KEY);
  check('C1.centinela', sent.status === 200 && sent.body === true, `HTTP ${sent.status}`);

  // C2. anon NO ejecuta las 9 (ACL)
  let anonDenied = 0; const anonDetail = [];
  for (const fn of H04_FUNCS) {
    const r = await restRpc(fn, {}, ANON_KEY);
    // 42501 permission denied (o 404 si ni siquiera expuesta) — JAMÁS 200.
    const denied = r.status === 403 || r.status === 42501 || r.status === 404;
    if (denied) anonDenied++; else anonDetail.push(`${fn}:HTTP ${r.status}`);
  }
  check('C2.anon-sin-execute-9-funciones-H04', anonDenied === H04_FUNCS.length,
    `${anonDenied}/${H04_FUNCS.length}${anonDetail.length ? ' — ' + anonDetail.join(', ') : ''}`);

  // C3. service_role ejecuta: respuesta de CONTRATO (error de validación o
  // resultado), jamás permission denied (42501) — demuestra presencia viva.
  // (create_payroll NO es probableable por PostgREST con args parciales: sus
  // 13 parámetros carecen de defaults; se usan funciones resolubles.)
  const probes = [
    ['confirm_payroll', { p_payroll_id: '00000000-0000-0000-0000-000000000000' }, 'ERR_'],
    ['void_payroll', { p_payroll_id: '00000000-0000-0000-0000-000000000000' }, 'ERR_'],
    ['is_party_store_connected', { p_tenant_id: '00000000-0000-0000-0000-000000000000', p_store_id: '00000000-0000-0000-0000-000000000000' }, 'bool'],
  ];
  let svcOk = 0;
  for (const [fn, args, kind] of probes) {
    const r = await restRpc(fn, args, SVC_KEY);
    const bodyS = JSON.stringify(r.body || {});
    const contractOk = r.status === 200
      ? (kind === 'bool' ? typeof r.body === 'boolean' : true)
      : (r.status >= 400 && r.status !== 403 && r.status !== 42501 && (bodyS.includes('ERR_') || bodyS.includes('error') || bodyS.includes('P0')));
    if (contractOk) svcOk++;
    else check(`C3.${fn}`, false, `HTTP ${r.status} ${bodyS.slice(0, 120)}`);
  }
  check('C3.service-role-ejecuta-contrato', svcOk === probes.length, `${svcOk}/${probes.length}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n== FIDELIDAD CI: ${results.length - failed.length}/${results.length} PASS ==`);
  if (failed.length) { console.error('FALLOS:', failed.map((f) => f.id).join(', ')); process.exit(1); }
}

// ── MODO FULL: Management API (prod READ-ONLY ↔ E2E) ───────────────────────
async function runFull() {
  console.log(`[fidelity] modo FULL — e2e=${E2E_REF} · prod=${PROD_REF} (READ-ONLY)`);
  const info = await (await fetch(`https://api.supabase.com/v1/projects/${E2E_REF}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })).json();
  if (info.id !== E2E_REF || info.name !== 'CostproE2E') fatal(`identidad inesperada: ${info.name} (${info.id})`);
  const sent = await mgmtQuery('SELECT public.e2e_is_isolated_db() AS ok;');
  if (!sent[0] || sent[0].ok !== true) fatal('centinela e2e_is_isolated_db() != true');
  console.log(`[fidelity] identidad OK: ${info.name} · centinela OK`);

  // F1. CUERPOS VIVOS prod↔E2E — comparación exacta por firma de identidad.
  // (Criterio H-04 literal: la BD aislada debe comportarse como producción.)
  const qDefs = `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS firma,
      md5(pg_get_functiondef(p.oid)) AS h
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public';`;
  const prodRows = await prodQuery(qDefs);
  const e2eRows = await mgmtQuery(qDefs);
  const P = new Map(prodRows.map((r) => [r.firma, r.h]));
  const E = new Map(e2eRows.map((r) => [r.firma, r.h]));

  const declaredCuerpo = new Set(DECLARED.cuerpo.map((d) => d.fn));
  const declaredSoloE2E = new Set(DECLARED.soloE2E.map((d) => d.fn.split('(')[0]));
  const declaredSoloProd = new Set(DECLARED.soloProd.map((d) => d.fn.split('(')[0]));

  const drift = [];
  let match = 0, declared = 0;
  for (const [firma, h] of P) {
    if (!E.has(firma)) {
      if (!declaredSoloProd.has(firma.split('(')[0])) drift.push(`solo-prod: ${firma.slice(0, 90)}`);
      else declared++;
      continue;
    }
    if (E.get(firma) === h) { match++; continue; }
    const name = firma.split('(')[0];
    if (declaredCuerpo.has(name)) declared++;
    else drift.push(`cuerpo: ${firma.slice(0, 90)}`);
  }
  for (const firma of E.keys()) {
    if (!P.has(firma)) {
      const name = firma.split('(')[0];
      // create_sale_v2 /37 se declara por nombre (la firma difiere por diseño)
      if (declaredSoloE2E.has(name)) declared++;
      else drift.push(`solo-e2e: ${firma.slice(0, 90)}`);
    }
  }
  check('F1.cuerpos-prod-e2e-exactos', drift.length === 0,
    `prod=${P.size} e2e=${E.size} · ${match} idénticas + ${declared} declaradas${drift.length ? ' — DIVERGENCIA: ' + drift.slice(0, 12).join(' | ') : ''}`);

  // F2. ACL: ninguna SD no-disparadora con EXECUTE a anon/PUBLIC.
  // Los helpers e2e_* del propio entorno aislado (higiene/provisionamiento,
  // sin datos reales) quedan excluidos POR DISEÑO — el resto es la regla
  // canónica del SQL Security Gate (hallazgo = fallo, sin allowlist).
  const anonGrants = await mgmtQuery(`SELECT p.proname FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.prosecdef = true
      AND p.proname NOT LIKE 'e2e\\_%'
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid)
      AND EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.privilege_type = 'EXECUTE'
          AND (a.grantee = 0 OR a.grantee = (SELECT oid FROM pg_roles WHERE rolname = 'anon'))
      ) ORDER BY 1;`);
  check('F2.a-sd-sin-execute-anon-public', anonGrants.length === 0,
    anonGrants.length ? 'funciones: ' + anonGrants.map((r) => r.proname).join(', ') : '0 funciones SD con grant anon/PUBLIC');

  // F2.b: contrato service-role-only
  const svcOnlyList = SERVICE_ONLY.map((n) => `'${n}'`).join(',');
  const svcOnly = await mgmtQuery(`SELECT p.proname,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.proname IN (${svcOnlyList});`);
  const bad = svcOnly.filter((r) => r.auth_exec === true);
  check('F2.b-service-role-only', bad.length === 0,
    bad.length ? 'con grant a authenticated: ' + bad.map((r) => r.proname).join(', ') : `${svcOnly.length}/${SERVICE_ONLY.length} sin EXECUTE para authenticated`);

  // F3. políticas de nómina: solo admin_privacy(+_write); cero _store_isolation
  const pols = await mgmtQuery(`SELECT tablename, policyname FROM pg_policies
    WHERE schemaname='public' AND tablename IN ('${PAYROLL_TABLES.join("','")}')
    ORDER BY 1,2;`);
  const lax = pols.filter((p) => p.policyname.endsWith('_store_isolation'));
  const need = [];
  for (const t of PAYROLL_TABLES) { need.push(`${t}_admin_privacy`, `${t}_admin_privacy_write`); }
  const missing = need.filter((n) => !pols.some((p) => p.policyname === n));
  check('F3.a-politicas-nomina-sin-laxas', lax.length === 0, lax.length ? 'laxas presentes: ' + lax.map((p) => p.policyname).join(', ') : '0 políticas *_store_isolation');
  check('F3.b-politicas-privacy-completas', missing.length === 0 && pols.length === 8,
    missing.length ? 'faltan: ' + missing.join(', ') : `${pols.length}/8 políticas admin_privacy(+_write)`);

  // F3.c: RLS FORCED en las 4 tablas
  const rls = await mgmtQuery(`SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS frls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('${PAYROLL_TABLES.join("','")}');`);
  check('F3.c-rls-forced-4-tablas', rls.length === 4 && rls.every((r) => r.rls && r.frls),
    `${rls.filter((r) => r.rls && r.frls).length}/4`);

  // F4. guards de las 9 funciones H-04 en los cuerpos vivos (E2E)
  const guardExpect = {
    create_payroll: 'can_manage_payroll_as', update_payroll: 'can_manage_payroll_as',
    confirm_payroll: 'can_manage_payroll_as', account_payroll: 'can_manage_payroll_as',
    mark_payroll_paid: 'can_manage_payroll_as', void_payroll: 'can_manage_payroll_as',
    set_worker_salary_rate: 'can_manage_payroll_as',
    activate_master_product: 'ERR_LOCAL_CONFLICT',
    is_party_store_connected: "auth.uid() IS NOT NULL OR auth.role() = 'service_role'",
  };
  const h04List = Object.keys(guardExpect).map((n) => `'${n}'`).join(',');
  const h04Defs = await mgmtQuery(`SELECT p.proname AS n, pg_get_functiondef(p.oid) AS d
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.proname IN (${h04List});`);
  const defsByN = new Map(h04Defs.map((r) => [r.n, r.d]));
  let guardsOk = 0; const guardFail = [];
  for (const [fn, marker] of Object.entries(guardExpect)) {
    const def = defsByN.get(fn);
    if (def && def.includes(marker)) guardsOk++; else guardFail.push(`${fn} (sin ${marker.slice(0, 40)})`);
  }
  check('F4.guards-9-funciones-H04', guardsOk === 9,
    `${guardsOk}/9${guardFail.length ? ' — ' + guardFail.join(', ') : ''}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n== FIDELIDAD FULL: ${results.length - failed.length}/${results.length} PASS ==`);
  const evidencia = {
    generado: new Date().toISOString(), modo: 'full', ref: E2E_REF, prod: PROD_REF,
    funciones_prod: P.size, funciones_e2e: E.size,
    cuerpos_identicos: match, divergencias_declaradas: declared,
    checks: results,
  };
  fs.writeFileSync(path.join(REPO, 'audit-evidence', 'INFRA-011', 'remote', 'e2e-fidelity.json'),
    JSON.stringify(evidencia, null, 2));
  console.log('[fidelity] evidencia: audit-evidence/INFRA-011/remote/e2e-fidelity.json');
  if (failed.length) { console.error('FALLOS:', failed.map((f) => f.id).join(', ')); process.exit(1); }
}

if (MODE === 'ci') await runCi();
else if (MODE === 'full') await runFull();
else fatal(`modo inválido: ${MODE}`);
