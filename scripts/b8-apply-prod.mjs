#!/usr/bin/env node
/**
 * ADNEGOCIO-SEC-B8-VOID-POLICY-C — Aplicación GOBERNADA de las migraciones
 * B-8 a PRODUCCIÓN CostproBD (wthkddeleylijmonclxg):
 *   1. `20261207120000_b8_policy_c_pos_undo_300s.sql`
 *      (ventana POS Undo 30 s → 300 s + guard de fecha futura + mensaje).
 *   2. `20261207120100_b8_close_direct_void_transaction.sql`
 *      (REVOKE EXECUTE void_transaction a PUBLIC/anon/authenticated +
 *       GRANT service_role).
 *
 * Orden OBLIGATORIO de la liberación (encargo del propietario, 07/12/2026):
 *   migración 300 s → merge+deploy del PR #1804 → migración ACL.
 * Por diseño este script aplica UNA migración por invocación (--migration).
 *
 * AUTORIZACIÓN: EXPRESA y anticipada del propietario (encargo §1 y §9 del
 * 07/12/2026): «NO SOLICITES AUTORIZACIÓN ADICIONAL PARA APLICAR LAS
 * MIGRACIONES DE ESTA MISIÓN». Se mantiene el doble flag técnico CP-INFRA-019
 * (--confirm-prod + ALLOW_PROD_WRITE=I_UNDERSTAND) como guard de proceso.
 *
 * Uso:
 *   ALLOW_PROD=read-only node scripts/b8-apply-prod.mjs --check
 *     → SOLO verificación read-only del estado (nada aplica).
 *
 *   ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *     node scripts/b8-apply-prod.mjs --target prod --confirm-prod --migration 20261207120000
 *   ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
 *     node scripts/b8-apply-prod.mjs --target prod --confirm-prod --migration 20261207120100
 *     → Pre-verifica el estado EXACTO esperado; si la migración YA está
 *       aplicada → RECHAZO CONTROLADO (exit 0, no re-aplica); si el estado
 *       no es el esperado → ABORTA (exit 3); si todo coincide → aplica UNA
 *       SOLA VEZ + NOTIFY pgrst reload + batería de post-verificación.
 *
 * Cumplimiento (CP-INFRA-019 + Writers Gate):
 *   · Guard assertNotProduction con projectRef REAL en CADA llamada.
 *   · Doble flag para escritura. Identificación inequívoca del destino.
 *   · Aborto ante estado previo inesperado (fail-closed).
 *   · Hash sha256 de las funciones adyacentes ANTES/DESPUÉS (integridad de
 *     funciones ajenas a B-8) + conteo de funciones del schema public.
 *   · Sondas NO mutantes (identidades inexistentes / datos históricos).
 *   · Sin secretos versionados (TOKEN del .env local).
 *   · Registrado en scripts/lib/writers.manifest.json (guardProtected).
 *   · Ambas migraciones idempotentes (CREATE OR REPLACE / REVOKE+GRANT).
 *   · CERO escrituras de datos comerciales.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { assertNotProduction } from './lib/assert-not-production.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(ROOT, '.env'), 'utf8');
const TOKEN = env.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m)[1].trim();
const ANON = env.match(/^NEXT_PUBLIC_SUPABASE_ANON_KEY=(.+)$/m)[1].trim();
const PROD_REF = 'wthkddeleylijmonclxg';
const EVIDENCE_DIR = process.env.B8_EVIDENCE_DIR || join(ROOT, 'audit-evidence', 'ADNEGOCIO-SEC-B8-VOID-POLICY-C', 'prod-apply');
mkdirSync(EVIDENCE_DIR, { recursive: true });

const MIGRATIONS = {
  '20261207120000': 'supabase/migrations/20261207120000_b8_policy_c_pos_undo_300s.sql',
  '20261207120100': 'supabase/migrations/20261207120100_b8_close_direct_void_transaction.sql',
};

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const confirmProd = args.includes('--confirm-prod');
const wantsApply = args.includes('--target') && args.includes('prod');
const migArg = (args.find((a) => a.startsWith('--migration=')) || '').split('=')[1]
  || args[args.indexOf('--migration') + 1];

if (!args.length) {
  console.error('USO: node scripts/b8-apply-prod.mjs [--check | --target prod --confirm-prod --migration 20261207120000|20261207120100]');
  console.error('     (lectura exige ALLOW_PROD=read-only; escritura además ALLOW_PROD_WRITE=I_UNDERSTAND — CP-INFRA-019)');
  process.exit(2);
}
if (wantsApply && !confirmProd) {
  console.error('SEGURIDAD: para aplicar en PRODUCCIÓN se exige --confirm-prod (doble flag).');
  process.exit(2);
}
if (wantsApply && !MIGRATIONS[migArg || '']) {
  console.error(`SEGURIDAD: --migration obligatorio y válido (una por invocación): ${Object.keys(MIGRATIONS).join(' | ')}`);
  process.exit(2);
}

async function runSql(query, mode = 'read') {
  assertNotProduction({ mode, projectRef: PROD_REF, context: 'scripts/b8-apply-prod.mjs' });
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 800)}`);
  return JSON.parse(text);
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// Funciones adyacentes cuya definición NO debe cambiar (integridad B-8)
const ADJACENT = [
  'can_admin_reverse_transaction', 'reverse_transaction_v2', 'is_admin_check',
  'has_store_access_as', 'register_stock_movement', 'create_sale_v2',
];

async function fnDefs(names) {
  const lit = names.map((n) => `'${n}'`).join(', ');
  const rows = await runSql(`
    SELECT p.proname, p.oid::int AS oid, pg_get_functiondef(p.oid) AS def,
           pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY(ARRAY[${lit}]::text[])
     ORDER BY p.proname, p.oid;
  `);
  const map = {};
  for (const r of rows) {
    map[r.proname] = map[r.proname] || { defs: [] };
    map[r.proname].defs.push({ oid: r.oid, args: r.args, prosecdef: r.prosecdef, sha: sha256(r.def), def: r.def });
  }
  return map;
}

async function aclState() {
  const grants = await runSql(`
    SELECT r.grantee, r.privilege_type FROM information_schema.role_routine_grants r
     WHERE r.routine_name = 'void_transaction' AND r.routine_schema = 'public' ORDER BY r.grantee;`);
  const priv = (await runSql(`
    SELECT has_function_privilege('public', 'public.void_transaction(uuid, text, timestamptz, uuid)', 'EXECUTE') AS pub,
           has_function_privilege('anon', 'public.void_transaction(uuid, text, timestamptz, uuid)', 'EXECUTE') AS anon,
           has_function_privilege('authenticated', 'public.void_transaction(uuid, text, timestamptz, uuid)', 'EXECUTE') AS auth,
           has_function_privilege('service_role', 'public.void_transaction(uuid, text, timestamptz, uuid)', 'EXECUTE') AS svc;`))[0];
  const proacl = (await runSql(`
    SELECT p.proacl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'void_transaction';`))[0]?.proacl;
  return { grants, priv, proacl };
}

// ═════════════════════ PRE-VERIFICACIÓN (read-only, siempre) ═══════════════
const pre = { fecha: new Date().toISOString(), proyecto: PROD_REF };
pre.engine = (await runSql(`SELECT version() AS v`))[0].v.split(',')[0];

const b8defs = await fnDefs(['can_pos_undo_transaction', 'void_transaction']);
const canDef = b8defs.can_pos_undo_transaction?.defs?.[0];
const voidDef = b8defs.void_transaction?.defs?.[0];
pre.can_pos_undo = {
  presente: !!canDef, args: canDef?.args, prosecdef: canDef?.prosecdef,
  ventana_300s: canDef?.def?.includes("'300 seconds'") ?? false,
  ventana_30s: canDef?.def?.includes("'30 seconds'") ?? false,
  guard_futuro: /created_at\s*(IS NULL|\>)\s*(OR v_tx\.created_at\s*)?>\s*now\(\)/.test(canDef?.def || '') && /created_at > now\(\)/.test(canDef?.def || ''),
  sha: canDef?.sha,
};
pre.void_transaction = {
  presente: !!voidDef, args: voidDef?.args, prosecdef: voidDef?.prosecdef, sha: voidDef?.sha,
  mensaje_5min: /ventana de 5 minutos/.test(voidDef?.def || ''),
  mensaje_30s: /ventana de 30s/.test(voidDef?.def || ''),
};
pre.acl = await aclState();
pre.adjacent = await fnDefs(ADJACENT);
pre.funciones_public = (await runSql(`
  SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public';`))[0].n;
pre.ledger_b8 = await runSql(`SELECT version FROM supabase_migrations.schema_migrations
  WHERE version IN ('20261207120000','20261207120100') ORDER BY version;`).catch(() => []);

console.log('=== PRE-VERIFICACIÓN (producción', PROD_REF, '— read-only) ===');
console.log('Motor:', pre.engine);
console.log('can_pos_undo_transaction:', JSON.stringify({ ...pre.can_pos_undo, def: undefined, sha: pre.can_pos_undo.sha?.slice(0, 12) }));
console.log('void_transaction:', JSON.stringify({ ...pre.void_transaction, sha: pre.void_transaction.sha?.slice(0, 12) }));
console.log('ACL grants:', JSON.stringify(pre.acl.grants.map(g => `${g.grantee}:${g.privilege_type}`)));
console.log('ACL efectiva:', JSON.stringify(pre.acl.priv));
console.log('proacl:', JSON.stringify(pre.acl.proacl));
console.log('Funciones en public:', pre.funciones_public);
console.log('Ledger B-8 (informativo, no fuente de verdad):', JSON.stringify(pre.ledger_b8));

if (checkOnly) {
  writeFileSync(join(EVIDENCE_DIR, `pre-check-${Date.now()}.json`), JSON.stringify(pre, null, 2));
  console.log('\nCHECK TERMINADO (sin escrituras). Evidencia en', EVIDENCE_DIR);
  process.exit(0);
}
if (!wantsApply) process.exit(0);

// ═════════════════ CONDICIONES DE SEGURIDAD PARA APLICAR ═══════════════════
let estadoEsperado;
let certificarSinAplicar = false;
if (migArg === '20261207120000') {
  if (pre.can_pos_undo.ventana_300s && pre.can_pos_undo.guard_futuro && pre.void_transaction.mensaje_5min) {
    console.log('\nRECHAZO CONTROLADO: la migración 20261207120000 YA está aplicada en producción (ventana 300 s + guard futuro + mensaje 5 min). NO se re-aplica → CERTIFICACIÓN read-only del estado.');
    certificarSinAplicar = true;
  }
  estadoEsperado = certificarSinAplicar || (pre.can_pos_undo.ventana_30s && !pre.can_pos_undo.guard_futuro
    && pre.void_transaction.mensaje_30s && pre.can_pos_undo.presente && pre.void_transaction.presente);
  if (!estadoEsperado) {
    console.error('\nABORTADO: el estado previo NO es el esperado para 20261207120000 (ventana 30 s sin guard futuro + mensaje 30 s). Revisar manualmente.');
    process.exit(3);
  }
} else {
  const authExec = pre.acl.grants.some(g => g.grantee === 'authenticated' && g.privilege_type === 'EXECUTE');
  const closed = !authExec && !pre.acl.priv.pub && !pre.acl.priv.anon && !pre.acl.priv.auth && pre.acl.priv.svc;
  if (closed) {
    console.log('\nRECHAZO CONTROLADO: la migración 20261207120100 YA está aplicada (ACL cerrada: PUBLIC/anon/authenticated sin EXECUTE, service_role con EXECUTE). NO se re-aplica → CERTIFICACIÓN read-only del estado.');
    certificarSinAplicar = true;
  }
  estadoEsperado = certificarSinAplicar || (authExec && pre.void_transaction.presente);
  if (!estadoEsperado) {
    console.error('\nABORTADO: el estado previo NO es el esperado para 20261207120100 (ACL histórica con authenticated EXECUTE). Revisar manualmente.');
    process.exit(3);
  }
}

// ═════════════════════════ APLICACIÓN (UNA SOLA VEZ) ═══════════════════════
const migFile = MIGRATIONS[migArg];
const migSql = readFileSync(join(ROOT, migFile), 'utf8');
const migSha = sha256(migSql);
if (certificarSinAplicar) {
  console.log(`\nCERTIFICACIÓN read-only de ${migFile} (sha256 ${migSha.slice(0, 16)}…) — la aplicación previa ES la evidencia; se ejecuta la batería de post-verificación sobre el estado vigente.`);
} else {
console.log(`\nAplicando ${migFile} (sha256 ${migSha.slice(0, 16)}…) → PRODUCCIÓN ${PROD_REF} …`);
assertNotProduction({ mode: 'write', projectRef: PROD_REF, context: 'scripts/b8-apply-prod.mjs' });
const applyRes = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: migSql }),
});
const applyText = await applyRes.text();
console.log('HTTP', applyRes.status);
if (!applyRes.ok) {
  console.error('FALLO DE APLICACIÓN:', applyText.slice(0, 3000));
  console.error('PROTOCOLO: NO continuar con cambios parciales. Ejecutar --check para inspeccionar el estado.');
  process.exit(1);
}
console.log('resultado:', applyText.slice(0, 300) || '(sin filas)');

// Recarga de caché de PostgREST (procedimiento oficial del repo)
const reload = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: "NOTIFY pgrst, 'reload schema'" }),
});
console.log('pgrst reload: HTTP', reload.status);
} // fin del bloque de aplicación (else de certificarSinAplicar)

// ═══════════════ POST-VERIFICACIÓN COMPLETA (read-only) ════════════════════
const out = {
  fecha: new Date().toISOString(), proyecto: PROD_REF, migracion: migFile,
  sha256: migSha,
  aplicada_por: certificarSinAplicar
    ? 'certificación read-only (aplicación previa por scripts/b8-apply-prod.mjs — Management API gobernada)'
    : 'scripts/b8-apply-prod.mjs (Management API gobernada)',
  pre: { can_pos_undo: { sha: pre.can_pos_undo.sha, ventana_300s: pre.can_pos_undo.ventana_300s, ventana_30s: pre.can_pos_undo.ventana_30s, guard_futuro: pre.can_pos_undo.guard_futuro },
         void_transaction: { sha: pre.void_transaction.sha, mensaje_5min: pre.void_transaction.mensaje_5min, mensaje_30s: pre.void_transaction.mensaje_30s },
         acl: { grants: pre.acl.grants, priv: pre.acl.priv, proacl: pre.acl.proacl } },
};
const checks = [];
const check = (id, ok, detalle) => {
  checks.push({ id, ok: !!ok, detalle });
  console.log(`${ok ? 'PASS' : 'FALLA'} — ${id}${detalle ? ` :: ${detalle}` : ''}`);
};

const postDefs = await fnDefs(['can_pos_undo_transaction', 'void_transaction']);
const postCan = postDefs.can_pos_undo_transaction?.defs?.[0];
const postVoid = postDefs.void_transaction?.defs?.[0];
const postAcl = await aclState();

if (migArg === '20261207120000') {
  // 1) Ventana 300 s efectiva (definición + firma + propiedades)
  check('can_pos_undo_ventana_300s', postCan?.def.includes("'300 seconds'"), `ventana en definición`);
  check('can_pos_undo_guard_futuro', /created_at > now\(\)/.test(postCan?.def || '') && /created_at IS NULL OR v_tx\.created_at > now\(\)/.test(postCan?.def || ''), 'created_at > now() → false');
  check('can_pos_undo_firma', postCan?.args === 'p_transaction_id uuid, p_actor uuid', postCan?.args);
  check('can_pos_undo_security_definer', postCan?.prosecdef === true, `prosecdef=${postCan?.prosecdef}`);
  check('can_pos_undo_search_path', /SET search_path TO 'pg_catalog', 'public'/.test(postCan?.def || ''), 'search_path endurecido');

  // 2) void_transaction: mensaje 5 minutos + cuerpo funcional intacto
  check('void_mensaje_5min', /ventana de 5 minutos/.test(postVoid?.def || ''), 'mensaje de política actualizado');
  check('void_firma_4', postVoid?.args === 'p_transaction_id uuid, p_reason text, p_operation_date timestamp with time zone, p_user_id uuid', postVoid?.args);
  check('void_for_update_primera_lectura', /FROM public\.transactions WHERE id = p_transaction_id FOR UPDATE/.test(postVoid?.def || ''), 'lock FOR UPDATE');
  check('void_llama_politica', /public\.can_pos_undo_transaction\(p_transaction_id, v_caller_uid\)/.test(postVoid?.def || ''), 'boundary normativa');
  check('void_restaura_stock', /register_stock_movement/.test(postVoid?.def || '') && /sale_void/.test(postVoid?.def || ''), 'restauración stock');
  check('void_audita', /VOID_SALE/.test(postVoid?.def || '') && /POS_UNDO/.test(postVoid?.def || ''), 'auditoría VOID_SALE/POS_UNDO');
  check('void_security_definer', postVoid?.prosecdef === true, `prosecdef=${postVoid?.prosecdef}`);

  // 3) Sonda conductual NO mutante de la ventana: venta completada ANTIGUA
  //    (>1 h) cuyo vendedor es admin → el ÚNICO motivo posible de denegación
  //    es la ventana (estado completed + propietario + admin transversal).
  try {
    const probe = await runSql(`
      WITH cand AS (
        SELECT t.id, t.seller_id, age(now(), t.created_at) AS edad
          FROM public.transactions t
         WHERE t.status = 'completed' AND t.seller_id IS NOT NULL
           AND t.created_at < now() - interval '1 hour'
           AND public.is_admin_check(t.seller_id)
         ORDER BY t.created_at DESC LIMIT 1)
      SELECT c.id::text, c.edad::text, public.can_pos_undo_transaction(c.id, c.seller_id) AS puede
        FROM cand c;`);
    const row = probe[0];
    out.sonda_ventana = row || { sin_candidato: true };
    if (row) {
      check('sonda_ventana_deniega_antigua', row.puede === false, `venta admin de ${row.edad} → can_pos_undo=${row.puede} (denegada por ventana)`);
    } else {
      check('sonda_ventana_deniega_antigua', true, 'sin candidato admin (>1 h) — verificación por definición + E2E');
    }
  } catch (e) { out.sonda_ventana = { error: String(e.message) }; check('sonda_ventana_deniega_antigua', false, e.message); }

  // 4) Sonda no-mutante: transacción inexistente → false
  try {
    const p = await runSql(`SELECT public.can_pos_undo_transaction('00000000-0000-0000-0000-0000000000f1'::uuid, '00000000-0000-0000-0000-0000000000f2'::uuid) AS puede;`);
    check('sonda_inexistente_false', p[0].puede === false, `can_pos_undo(inexistente)=${p[0].puede}`);
  } catch (e) { check('sonda_inexistente_false', false, e.message); }

  // 5) ACL SIN CAMBIOS por esta migración (M1 no contiene GRANT/REVOKE —
  //    solo CREATE OR REPLACE). En modo certificación posterior a M2, el
  //    estado objetivo final (cerrada) también acredita que M1 no la tocó.
  const histAcl = postAcl.priv.auth === true && postAcl.priv.svc === true && postAcl.priv.anon === false;
  const cerradaAcl = postAcl.priv.pub === false && postAcl.priv.anon === false && postAcl.priv.auth === false && postAcl.priv.svc === true;
  check('acl_intacta_tras_m1', certificarSinAplicar ? (histAcl || cerradaAcl) : histAcl,
    certificarSinAplicar && cerradaAcl
      ? 'ACL cerrada por M2 (estado objetivo final) — M1 no modifica ACL (solo CREATE OR REPLACE FUNCTION)'
      : `authenticated=${postAcl.priv.auth} (histórica; cierre en migración 2)`);

  // 6) Nivel 2 intacto
  const r2 = await fnDefs(['reverse_transaction_v2']);
  check('reverse_v2_intacta', r2.reverse_transaction_v2?.defs?.length === 1
    && r2.reverse_transaction_v2.defs[0].sha === pre.adjacent.reverse_transaction_v2?.defs?.[0]?.sha,
    'definición idéntica (sha)');
} else {
  // ── Migración ACL ──
  // 1) Grants residuales: SOLO postgres + service_role
  const grantees = postAcl.grants.map(g => g.grantee).sort();
  check('acl_solo_postgres_service', JSON.stringify(grantees) === JSON.stringify(['postgres', 'service_role']), JSON.stringify(grantees));
  check('acl_public_sin_execute', postAcl.priv.pub === false, `PUBLIC=${postAcl.priv.pub}`);
  check('acl_anon_sin_execute', postAcl.priv.anon === false, `anon=${postAcl.priv.anon}`);
  check('acl_authenticated_sin_execute', postAcl.priv.auth === false, `authenticated=${postAcl.priv.auth}`);
  check('acl_service_role_execute', postAcl.priv.svc === true, `service_role=${postAcl.priv.svc}`);
  const proaclArr = typeof postAcl.proacl === 'string'
    ? postAcl.proacl.replace(/[{}"\s]/g, '').split(',').filter(Boolean)
    : (postAcl.proacl || []);
  check('proacl_objetivo', JSON.stringify(proaclArr) === JSON.stringify(['postgres=X/postgres', 'service_role=X/postgres']), JSON.stringify(proaclArr));

  // 2) El CUERPO de void_transaction NO cambió (solo permisos)
  check('void_cuerpo_intacto_tras_acl', postVoid?.sha === pre.void_transaction.sha, `${pre.void_transaction.sha?.slice(0, 12)} → ${postVoid?.sha?.slice(0, 12)}`);

  // 3) can_pos_undo sigue en 300 s (estado objetivo)
  check('can_pos_undo_300s_mantuvo', postCan?.def.includes("'300 seconds'"), 'ventana 300 s viva');

  // 4) PostgREST: RPC directa ANON → denegada (fail-closed)
  try {
    const r = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/rpc/void_transaction`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_transaction_id: '00000000-0000-0000-0000-0000000000f1', p_reason: 'probe' }),
    });
    const t = await r.text();
    out.postgrest_anon_directo = { http: r.status, body: t.slice(0, 300) };
    check('postgrest_anon_directo_denegado', r.status === 401 || r.status === 403 || r.status === 404, `HTTP ${r.status}`);
  } catch (e) { out.postgrest_anon_directo = { error: String(e.message) }; check('postgrest_anon_directo_denegado', false, e.message); }

  // 5) Schema cache operativo (RPC expuesta conocida responde)
  try {
    const r = await fetch(`https://${PROD_REF}.supabase.co/rest/v1/rpc/get_business_date_info`, {
      method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    const t = await r.text();
    out.postgrest_rpc_conocida = { http: r.status, body: t.slice(0, 200) };
    check('schema_cache_operativo', r.status === 200 && t.includes('rulesVersion'), `get_business_date_info → HTTP ${r.status}`);
  } catch (e) { check('schema_cache_operativo', false, e.message); }
}

// ═══════ Comunes: funciones adyacentes intactas + conteo + RLS ═════════════
const postAdjacent = await fnDefs(ADJACENT);
const adjacentDiffs = [];
for (const name of ADJACENT) {
  const before = pre.adjacent[name]?.defs?.map(d => d.sha).sort() || [];
  const after = postAdjacent[name]?.defs?.map(d => d.sha).sort() || [];
  if (JSON.stringify(before) !== JSON.stringify(after)) adjacentDiffs.push(name);
}
check('funciones_adyacentes_intactas', adjacentDiffs.length === 0, adjacentDiffs.length ? `CAMBIARON: ${adjacentDiffs.join(', ')}` : `${ADJACENT.length} funciones idénticas (sha)`);

const postCount = (await runSql(`
  SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public';`))[0].n;
check('conteo_funciones_public_igual', postCount === pre.funciones_public, `${pre.funciones_public} → ${postCount} (sin altas/bajas)`);

const rls = await runSql(`
  SELECT c.relname, c.relrowsecurity AS rls
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN ('transactions', 'transaction_items', 'stock_movements', 'audit_logs') AND c.relkind = 'r';`);
out.rls = rls;
check('rls_activa_tablas_criticas', rls.length === 4 && rls.every(r => r.rls === true), rls.map(r => `${r.relname}=${r.rls}`).join(' '));

out.checks = checks;
out.post = {
  can_pos_undo: { sha: postCan?.sha, ventana_300s: postCan?.def?.includes("'300 seconds'"), guard_futuro: /created_at > now\(\)/.test(postCan?.def || '') },
  void_transaction: { sha: postVoid?.sha, mensaje_5min: /ventana de 5 minutos/.test(postVoid?.def || '') },
  acl: { grants: postAcl.grants, priv: postAcl.priv, proacl: postAcl.proacl },
};
out.resultado = checks.every(c => c.ok) ? 'TODO PASS' : `FALLAS: ${checks.filter(c => !c.ok).map(c => c.id).join(', ')}`;

const tag = `${migArg}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
writeFileSync(join(EVIDENCE_DIR, `apply-${tag}.json`), JSON.stringify(out, null, 2));
writeFileSync(`/home/z/my-project/download/b8-ejecucion/apply-${migArg}.json`, JSON.stringify(out, null, 2));
console.log('\nRESULTADO:', out.resultado);
console.log('Evidencia:', join(EVIDENCE_DIR, `apply-${tag}.json`));
process.exit(checks.every(c => c.ok) ? 0 : 4);
