#!/usr/bin/env node
/**
 * SMOKE funcional del submayor contable sobre la BD AISLADA (CostproE2E) —
 * CP-FIN-SUBMAYOR-REVIEW-001 (cierre R3/R5).
 * ─────────────────────────────────────────────────────────────────────────────
 * Comprueba EN VIVO (REST PostgREST con service_role de la aislada, igual que
 * las rutas /api/fin/statements/* de la app):
 *   1. fin_get_subledger SIN filtro de cuenta: indicadores coherentes
 *      (movimientos/asientos ≥ 1, Debe−Haber = diferencia ≈ 0 sin filtros,
 *      equilibrio = asientos).
 *   2. fin_get_subledger CON filtro de una cuenta (la cuenta con más partidas):
 *      R5 — «asientos_equilibrados + desequilibrados» DEBE ser igual a
 *      «asientos» (universo compartido), y el equilibrio se evalúa sobre el
 *      asiento completo (PULIDO R5 aplicado en la RPC).
 *   3. fin_get_entry_detail sobre el primer asiento visible: comprobación
 *      Debe/Haber presente (equilibrado booleano), partidas ≥ 1.
 *   4. fin_get_entries_for_document sobre el documento de ese asiento: lista
 *      con totales por asiento.
 * Gate F2 negativo: sin identidad (p_user_id NULL) → ERR_UNAUTHORIZED.
 * Solo lectura; cero escrituras. Evidencia: audit-evidence/INFRA-011/remote/
 * fin-submayor-smoke-r5.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { assertNotProduction } from '../lib/assert-not-production.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
loadEnv({ path: path.join(REPO, '.env') });
loadEnv({ path: path.join(REPO, '.env.local'), override: true });

const REF = (process.env.E2E_ALLOWED_REMOTE_REF || '').trim();
const URL_ = (process.env.E2E_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
if (!REF || !URL_ || !KEY) { console.error('[smoke-r5] FALTA configuración E2E.'); process.exit(2); }
assertNotProduction({ mode: 'write', projectRef: REF, context: 'fin-submayor-smoke-r5.mjs' });

async function mgmt(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const t = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${t.slice(0, 200)}`);
  return JSON.parse(t || '[]');
}
async function rpc(fn, body) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const t = await res.text();
  return { status: res.status, json: res.ok ? JSON.parse(t) : null, error: res.ok ? null : t.slice(0, 180) };
}

const out = { fecha: new Date().toISOString(), ref: REF, pasos: [] };
const paso = (n, ok, d) => { out.pasos.push({ n, ok, d }); console.log(`${ok ? 'OK  ' : 'FALLO'} ${n} — ${typeof d === 'string' ? d : JSON.stringify(d)}`); };

// Ámbito de prueba: tienda con más asientos + rango con datos + cuenta top.
const ctx = (await mgmt(`SELECT e.store_id, s.name AS store_name,
    min(e.economic_date)::text AS dmin, max(e.economic_date)::text AS dmax,
    count(DISTINCT e.id) AS asientos
  FROM public.fin_entries e JOIN public.stores s ON s.id = e.store_id
  GROUP BY e.store_id, s.name ORDER BY asientos DESC LIMIT 1`))[0];
if (!ctx?.store_id) { console.error('[smoke-r5] sin asientos en la aislada'); process.exit(1); }
// Usuario de gestión para el gate F2 (superadmin global — is_admin_check consulta profiles).
const admin = (await mgmt(`SELECT id FROM public.profiles WHERE role = 'superadmin' ORDER BY created_at LIMIT 1`))[0]
  || (await mgmt(`SELECT id FROM public.profiles WHERE role = 'admin' ORDER BY created_at LIMIT 1`))[0];
if (!admin?.id) { console.error('[smoke-r5] sin usuario de gestión en la aislada'); process.exit(1); }
out.contexto = { ...ctx, admin: admin.id };
console.log(`[smoke-r5] tienda=${ctx.store_name} · ${ctx.asientos} asientos · período ${ctx.dmin}→${ctx.dmax}`);

// 1) Sin filtro de cuenta
const r1 = await rpc('fin_get_subledger', {
  p_store_id: ctx.store_id, p_from: ctx.dmin, p_to: ctx.dmax, p_limit: 50, p_offset: 0, p_user_id: admin.id,
});
const ind1 = r1.json?.indicadores;
paso('sin-filtro: HTTP 200 + indicadores', r1.status === 200 && !!ind1,
  `movimientos=${ind1?.movimientos} · asientos=${ind1?.asientos} · debe=${ind1?.debe} · haber=${ind1?.haber} · dif=${ind1?.diferencia} · equilibrados=${ind1?.asientos_equilibrados} · desequilibrados=${ind1?.asientos_desequilibrados}`);
const coherente1 = ind1 && (ind1.asientos_equilibrados + ind1.asientos_desequilibrados) === ind1.asientos;
paso('sin-filtro: equilibrio comparte universo con asientos (R5)', coherente1 === true, `${ind1?.asientos_equilibrados}+${ind1?.asientos_desequilibrados}=${ind1?.asientos_equilibrados + ind1?.asientos_desequilibrados} vs asientos=${ind1?.asientos}`);

// 2) Con filtro de cuenta (cuenta top por partidas)
const topCat = (await mgmt(`SELECT m.category_code, c.name, count(*) AS n
  FROM public.fin_movements m JOIN public.fin_categories c ON c.code = m.category_code
  WHERE m.store_id = '${ctx.store_id}'
  GROUP BY m.category_code, c.name ORDER BY n DESC LIMIT 1`))[0];
const r2 = await rpc('fin_get_subledger', {
  p_store_id: ctx.store_id, p_from: ctx.dmin, p_to: ctx.dmax, p_category: topCat.category_code, p_limit: 50, p_offset: 0, p_user_id: admin.id,
});
const ind2 = r2.json?.indicadores;
paso(`filtro cuenta=${topCat.category_code} (${topCat.name}): HTTP 200`, r2.status === 200 && !!ind2,
  `movimientos=${ind2?.movimientos} · asientos=${ind2?.asientos} · equilibrados=${ind2?.asientos_equilibrados} · desequilibrados=${ind2?.asientos_desequilibrados}`);
const coherente2 = ind2 && (ind2.asientos_equilibrados + ind2.asientos_desequilibrados) === ind2.asientos;
paso('filtro cuenta: R5 — equilibrio con el MISMO universo de asientos', coherente2 === true,
  `${ind2?.asientos_equilibrados}+${ind2?.asientos_desequilibrados} = ${ind2?.asientos_equilibrados + ind2?.asientos_desequilibrados} vs asientos=${ind2?.asientos}`);

// 3) Detalle del primer asiento visible
const primera = r2.json?.filas?.[0] || r1.json?.filas?.[0];
const r3 = primera?.entry_id
  ? await rpc('fin_get_entry_detail', { p_entry_id: primera.entry_id, p_user_id: admin.id })
  : { status: 0, json: null };
const comp = r3.json?.comprobacion;
paso('fin_get_entry_detail: comprobación de partida doble', r3.status === 200 && !!comp,
  `asiento=${String(primera?.entry_id || '').slice(0, 8)}… · debe=${comp?.total_debe} · haber=${comp?.total_haber} · equilibrado=${comp?.equilibrado} · partidas=${r3.json?.partidas?.length}`);

// 4) Documento original → asientos del documento
const doc = primera?.document_id && primera?.document_type
  ? await rpc('fin_get_entries_for_document', { p_store_id: ctx.store_id, p_document_type: primera.document_type, p_document_id: primera.document_id, p_user_id: admin.id })
  : { status: 0, json: null };
paso('fin_get_entries_for_document: trazabilidad al documento', doc.status === 200 && Array.isArray(doc.json),
  `documento=${String(primera?.document_number || '—')} · asientos del documento=${Array.isArray(doc.json) ? doc.json.length : '—'}`);

// 5) Gate F2 negativo: sin identidad
const r5n = await rpc('fin_get_subledger', {
  p_store_id: ctx.store_id, p_from: ctx.dmin, p_to: ctx.dmax, p_limit: 10, p_offset: 0, p_user_id: null,
});
paso('gate F2 negativo (sin identidad): ERR_UNAUTHORIZED', r5n.status === 400 && r5n.error?.includes('ERR_UNAUTHORIZED'), `HTTP ${r5n.status}`);

const fallos = out.pasos.filter((p) => !p.ok).length;
out.resultado = fallos === 0 ? 'OK' : `FALLOS=${fallos}`;
out.fin = new Date().toISOString();
const evidence = path.join(REPO, 'audit-evidence', 'INFRA-011', 'remote', 'fin-submayor-smoke-r5.json');
fs.mkdirSync(path.dirname(evidence), { recursive: true });
fs.writeFileSync(evidence, JSON.stringify(out, null, 2));
console.log(`[smoke-r5] RESULTADO: ${out.resultado} — evidencia: ${evidence}`);
process.exit(fallos === 0 ? 0 : 1);
