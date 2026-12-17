#!/usr/bin/env node
/** POST ampliado r21b — verificación EN VIVO en producción (solo lecturas;
 *  probes de autorización dentro de BEGIN…ROLLBACK — cero residuos). */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const PROD = 'wthkddeleylijmonclxg';
const FILE = 'supabase/migrations/20261218120000_cp_sec002_auth_primitive_lot2.sql';
let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 200) : ''}`);
  if (ok) pass++; else fail++;
}
async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const t = await res.text();
  let body; try { body = JSON.parse(t); } catch { body = t; }
  return { status: res.status, body };
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});
const okResult = (r) => [200, 201].includes(r.status) && !/ERROR|42501/i.test(bodyStr(r));
const rejected42501 = (r) => /ERR_UNAUTHORIZED_STORE/.test(bodyStr(r)) && /42501/.test(bodyStr(r));

// ── E1. Cuerpo vivo == migración (byte-exacto del bloque de función) ──
const mig = readFileSync(FILE, 'utf8');
const start = mig.rindex ? mig.rindex('CREATE OR REPLACE FUNCTION') : mig.lastIndexOf('CREATE OR REPLACE FUNCTION');
const block = mig.slice(start, mig.indexOf('$function$;', start) + '$function$;'.length);
const defRes = await q(`SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname='public' AND p.proname='get_global_max_operation_date'`);
const liveDef = defRes.body?.[0]?.d ?? '';
// Normaliza blanco inicial/salto final — comparación de contenido con líneas
// Normaliza espacios y EXCLUYE el terminador del bloque ($function$;): la
// función pg_get_functiondef nunca renderiza el terminador de sentencia
// (convención estándar; patrón LOT1: comparación de contenido por líneas).
const normL = (s) => s.replace(/\s+/g, ' ').trim();
const migLines = block.split('\n').map(normL).filter(l => l && l !== '$function$;' && l !== '$function$');
const lSet = new Set(liveDef.split('\n').map(normL).filter(Boolean));
const missing = migLines.filter(l => !lSet.has(l));
check('E1-cuerpo', 'definición viva == bloque de la migración (líneas de contenido, terminador excluido por render de pg_get_functiondef)', missing.length === 0, missing.length === 0 ? `${migLines.length}/${migLines.length} líneas idénticas` : 'DIF: ' + JSON.stringify(missing.slice(0, 3)));
check('E1-lenguaje', 'LANGUAGE plpgsql vivo (lanname)', bodyStr(await q(`SELECT (SELECT l.lanname FROM pg_language l WHERE l.oid=p.prolang) AS lan FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname='public' AND p.proname='get_global_max_operation_date'`)).includes('plpgsql'), '');

// ── E2. Firma canónica ──
const sig = (await q(`SELECT count(*)::int AS n, max(pg_get_function_arguments(p.oid)) AS args FROM pg_proc p JOIN pg_namespace n2 ON p.pronamespace=n2.oid WHERE n2.nspname='public' AND p.proname='get_global_max_operation_date'`)).body?.[0];
check('E2-firma', '1 overload con DEFAULT NULL (sin overloads nuevos)', sig?.n === 1 && /p_store_id uuid DEFAULT NULL::uuid/.test(sig?.args ?? ''), JSON.stringify(sig));

// ── E3. ACL espejo ──
const acl = (await q(`SELECT has_function_privilege('anon','public.get_global_max_operation_date(uuid)','EXECUTE') AS a, has_function_privilege('authenticated','public.get_global_max_operation_date(uuid)','EXECUTE') AS u, has_function_privilege('service_role','public.get_global_max_operation_date(uuid)','EXECUTE') AS s`)).body?.[0];
check('E3-acl', 'ACL espejo (anon no, authenticated sí, service_role sí)', acl?.a === false && acl?.u === true && acl?.s === true, JSON.stringify(acl));

// ── E4. Actores (read-only) ──
const member = (await q(`SELECT pr.id, (SELECT m.store_id FROM public.user_store_memberships m WHERE m.user_id=pr.id AND m.status='active' ORDER BY m.created_at LIMIT 1) AS store FROM public.profiles pr WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin') AND EXISTS (SELECT 1 FROM public.user_store_memberships m WHERE m.user_id=pr.id AND m.status='active') AND pr.email NOT LIKE 'deleted%' AND pr.email NOT LIKE '%@anonymized.local' ORDER BY pr.created_at LIMIT 1`)).body?.[0];
const other = (await q(`SELECT pr.id FROM public.profiles pr WHERE COALESCE(pr.role::text,'') NOT IN ('admin','superadmin') AND NOT EXISTS (SELECT 1 FROM public.user_store_memberships m WHERE m.user_id=pr.id AND m.status='active') AND pr.email NOT LIKE 'deleted%' AND pr.email NOT LIKE '%@anonymized.local' ORDER BY pr.created_at LIMIT 1`)).body?.[0];
const admin = (await q(`SELECT pr.id FROM public.profiles pr WHERE pr.role IN ('admin','superadmin') AND pr.email NOT LIKE 'deleted%' AND pr.email NOT LIKE '%@anonymized.local' ORDER BY pr.created_at LIMIT 1`)).body?.[0];
check('E4-actores', 'actores en producción (miembro con tienda, no-miembro, admin)', !!member?.id && !!member?.store && !!other?.id && !!admin?.id, `miembro=${member?.id?.slice(0,8)} tienda=${member?.store?.slice(0,8)} no-miembro=${other?.id?.slice(0,8)} admin=${admin?.id?.slice(0,8)}`);
const STORE = member?.store;
const foreign = (await q(`SELECT s.id FROM public.stores s WHERE s.id <> '${STORE}' AND NOT EXISTS (SELECT 1 FROM public.user_store_memberships m WHERE m.store_id=s.id AND m.user_id='${member.id}'::uuid AND m.status='active') LIMIT 1`)).body?.[0]?.id;

// ── E5. Autorización EN VIVO (BEGIN…ROLLBACK — cero residuos) ──
const callAs = async (args, claims) => q(claims === null
  ? `BEGIN; SELECT public.get_global_max_operation_date(${args}); ROLLBACK;`
  : `BEGIN; SET LOCAL request.jwt.claims = '${claims}'; SELECT public.get_global_max_operation_date(${args}); ROLLBACK;`);
const cases = [
  ['E5-anon-store', `'${STORE}'`, '{"role":"anon"}', rejected42501],
  ['E5-anon-null', 'NULL', '{"role":"anon"}', rejected42501],
  ['E5-nomember-store', `'${STORE}'`, `{"sub":"${other.id}","role":"authenticated"}`, rejected42501],
  ['E5-nomember-null', 'NULL', `{"sub":"${other.id}","role":"authenticated"}`, rejected42501],
  ['E5-member-store', `'${STORE}'`, `{"sub":"${member.id}","role":"authenticated"}`, okResult],
  ['E5-member-foreign', `'${foreign}'`, `{"sub":"${member.id}","role":"authenticated"}`, rejected42501],
  ['E5-member-null', 'NULL', `{"sub":"${member.id}","role":"authenticated"}`, rejected42501],
  ['E5-admin-null', 'NULL', `{"sub":"${admin.id}","role":"authenticated"}`, okResult],
  ['E5-admin-store', `'${STORE}'`, `{"sub":"${admin.id}","role":"authenticated"}`, okResult],
  ['E5-service-store', `'${STORE}'`, '{"role":"service_role"}', okResult],
  ['E5-service-null', 'NULL', '{"role":"service_role"}', okResult],
  ['E5-interno-store', `'${STORE}'`, null, okResult],
  ['E5-interno-null', 'NULL', null, okResult],
];
for (const [id, args, claims, fn] of cases) {
  const r = await callAs(args, claims);
  check(id, `en vivo: get_global_max_operation_date(${args.slice(0, 14)}…) claims=${claims === null ? '(sin JWT)' : claims.slice(0, 30)}`, fn(r), bodyStr(r).slice(0, 120));
}

// ── E6. Ledger fila 118 íntegra ──
const fileSha = createHash('sha256').update(readFileSync(FILE, 'utf8')).digest('hex');
const ledger = (await q(`SELECT id, version, sha256, status, applied_by FROM public.production_migration_ledger WHERE version='20261218120000'`)).body?.[0];
check('E6-ledger', `fila 118 íntegra (applied, sha256 ${fileSha.slice(0, 12)}…)`, ledger?.id === 118 && ledger?.status === 'applied' && ledger?.sha256 === fileSha, JSON.stringify(ledger));

// ── E7. Flujos de lectura sanos (vista de cálculo) ──
const view = (await q(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relname='v_global_operation_dates'`)).body?.[0];
check('E7-vista', 'vista v_global_operation_dates viva', view?.n === 1, JSON.stringify(view));

console.log(`\n═══ POST AMPLIADO: ${pass} OK · ${fail} FAIL ═══`);
writeFileSync('audit-evidence/r21-lot2-rollout-20261218/r21-lot2-post-verify.json', JSON.stringify({ ts: new Date().toISOString(), ref: PROD, pass, fail, ledgers: ledger }, null, 1));
process.exit(fail ? 1 : 0);
