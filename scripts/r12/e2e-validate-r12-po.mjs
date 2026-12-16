#!/usr/bin/env node
/**
 * e2e-validate-r12-po.mjs — validación REAL de R-12 residual (DOC-001)
 * migración 20261216160000_cp_doc001_po_transition_coverage.sql
 * contra la BD AISLADA CostproE2E (guard canónico; producción PROHIBIDA).
 *
 * ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001 (2026-12-16).
 *
 * Qué valida: el validador global fn_validate_document_transition pasa a cubrir
 *   purchase_orders (4ª superficie del hallazgo R-12; PUR-001 CRÍTICA):
 *     draft→[sent,partial,received,cancelled]; sent→[partial,received,cancelled];
 *     partial→[received,cancelled]; received/cancelled terminales.
 *   Mapa = unión exacta de los guards vivos (set_purchase_order_status
 *   20260911000100 + receive_against_po 20261128120000) — sobreseto estricto
 *   del censo R-12 §2. Cuerpo M1 (20261215150000, fila 115) preservado
 *   byte-exacto; semántica fail-closed intacta.
 *
 * Casos (cada caso BEGIN…ROLLBACK — cero residuos):
 *   PRE   tienda fixture + actor con permiso + producto + trigger PO ausente
 *   POST  trigger trg_validate_po_transition (función+arg) · 10 triggers
 *         totales · parity M1 byte-exacto + clave PO · fail-closed + INVOKER
 *   RPC-A set_purchase_order_status (jwt simulado encargado):
 *         draft→sent · draft→cancelled · sent→cancelled · partial→cancelled
 *         OK (el UPDATE del RPC pasa por el trigger sin romperse) ·
 *         same-value no_change · draft→received y received→sent RECHAZADOS
 *         por el guard PROPIO del RPC (defensa en profundidad preexistente)
 *   RPC-B receive_against_po (jwt simulado encargado):
 *         draft→received · draft→partial · sent→partial · sent→received ·
 *         partial→received OK (vía calculada del censo) · received/cancelled
 *         RECHAZADOS (ERR_PO_NOT_RECEIVABLE / ERR_PO_CANCELLED) ·
 *         SIN permiso (jwt de no-miembro) RECHAZADO (ERR_FORBIDDEN_ROLE, R-06)
 *   FX    efectos: receive crea receipt con po_id (enlace documental) +
 *         quantity_received del item actualizado + PO a 'partial'
 *   CONC-S composición secuencial sobre la misma OC (FOR UPDATE): dos
 *         receive_against_po → sent→partial→received coherente, sin deadlock
 *   CONC-P concurrencia REAL: dos conexiones PARALELAS sobre la misma OC
 *         (fixture commiteada) — el lock FOR UPDATE serializa, ambas
 *         completan, cero escrituras parciales (todo ROLLBACK)
 *   BYP   UPDATE directo sin RPC (superficie NO protegida hoy — bypass RLS
 *         po_upd): dentro del mapa OK (draft→sent) · fuera del mapa
 *         RECHAZADO por el validador (draft→received, received→draft,
 *         cancelled→draft, sent→draft) · same-value OK (early return)
 *   ATOM  transición rechazada → cero escritura parcial (subtransacción plpgsql)
 *   T16   INSERT con status='draft' aceptado (INSERT no dispara — patrón canónico)
 *   T19   re-aplicación idempotente
 *   T20   higiene: cero residuos
 *
 * Uso: E2E_* en el entorno (SOP §6) → node scripts/r12/e2e-validate-r12-po.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertIsolatedDb } from '../../e2e/fixtures/assert-isolated-db.cjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..', '..');
const MIGRATION = join(REPO, 'supabase/migrations/20261216160000_cp_doc001_po_transition_coverage.sql');
const M1 = join(REPO, 'supabase/migrations/20261215150000_cp_doc001_transition_validator_coverage.sql');

const REF = process.env.E2E_SUPABASE_URL?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1] ?? '';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN ?? '';
if (!REF || !TOKEN) { console.error('FALLO: E2E_SUPABASE_URL / SUPABASE_ACCESS_TOKEN requeridas (SOP §6).'); process.exit(2); }
await assertIsolatedDb();

const STORE = '11111111-aaaa-4bbb-8ccc-00000000e2e1'; // fixture E2E canónico
const SUPPLIER = 'Proveedor Bateria PO';              // marcador de higiene
let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ' — ' + String(detail).slice(0, 220) : ''}`);
  ok ? pass++ : fail++;
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const bodyStr = (r) => JSON.stringify(r.body ?? {});

// ══ Fase 1: PRE (read-only) ══════════════════════════════════════════════
console.log('\n[Fase 1] PRE');
const pre = await q(`
  SELECT
    (SELECT count(*) FROM public.stores WHERE id = '${STORE}') AS store_ok,
    (SELECT count(*) FROM public.profiles) AS profiles,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE p.proname = 'fn_validate_document_transition'
        AND t.tgrelid = 'public.purchase_orders'::regclass
        AND NOT t.tgisinternal) AS po_triggers_prev,
    (SELECT count(*) FROM public.purchase_orders WHERE supplier = '${SUPPLIER}') AS residuo_previo`);
if (![200, 201].includes(pre.status)) { console.error('PRE falló (HTTP ' + pre.status + '):', bodyStr(pre).slice(0, 300)); process.exit(2); }
const P = pre.body?.[0] ?? {};
check('PRE-store', 'tienda fixture E2E presente', P.store_ok === 1, P.store_ok);
check('PRE-profiles', 'perfiles disponibles (FK created_by / jwt simulado)', Number(P.profiles) > 0, P.profiles);
check('PRE-po-triggers', 'trigger PO ausente antes de aplicar (0 primera corrida · 1 en re-run — la migración es idempotente)', P.po_triggers_prev === 0 || P.po_triggers_prev === 1, P.po_triggers_prev);
if (P.po_triggers_prev > 1) { console.error('   Estado sucio previo (>1 trigger PO — duplicado imposible por DROP IF EXISTS; abortando por fail-closed).'); process.exit(2); }
check('PRE-higiene-0', 'sin residuos previos de corridas fallidas (0 PO de batería)', P.residuo_previo === 0, P.residuo_previo);
if (P.residuo_previo > 0) { console.error('   Residuos previos de una corrida fallida — abortando por fail-closed (limpiar con hard-cleanup).'); process.exit(2); }

// actor: encargado con membresía activa en la tienda (can_create_reception R-06 §0.1)
const fx = await q(`
  SELECT (SELECT m.user_id FROM public.user_store_memberships m
      JOIN public.stores s ON s.id = m.store_id
      WHERE m.store_id = '${STORE}' AND m.status = 'active' AND m.role = 'encargado'
      LIMIT 1) AS encargado_uid`);
const ENCARGADO = fx.body?.[0]?.encargado_uid
  ?? (await q(`SELECT id AS encargado_uid FROM public.profiles WHERE role = 'superadmin' ORDER BY created_at LIMIT 1`)).body?.[0]?.encargado_uid;
check('PRE-actor', 'actor con permiso de recepción (encargado activo en tienda o superadmin)', !!ENCARGADO, ENCARGADO);
if (!ENCARGADO) { console.error('Sin actor para RPCs; abortar antes de aplicar DDL.'); process.exit(2); }

const prodQ = await q(`SELECT p.id, p.name FROM public.products p WHERE p.store_id = '${STORE}' ORDER BY p.created_at LIMIT 1`);
const PROD = prodQ.body?.[0];
check('PRE-producto', 'producto en tienda fixture para items de OC', !!PROD, PROD?.name);
if (!PROD) { console.error('Sin producto en tienda fixture; abortar.'); process.exit(2); }

// fixture de numeración: la secuencia ENT de la tienda debe estar A LA PAR del
// mayor número commiteado (receipts históricos de corridas E2E previas que no
// commitearon su fila de secuencia dejan el contador ATRÁS → 23505 en el único
// índice receipts_store_document_number_unique). Reparación conservadora:
// UPSERT del contador a GREATEST(actual, máximo existente) — solo BD aislada.
const numFix = await q(`
  INSERT INTO public.document_sequences (store_id, document_type, year, last_number)
  SELECT '${STORE}', 'entrada', EXTRACT(YEAR FROM NOW())::int, COALESCE(max((substring(document_number from 'ENT-([0-9]+)-'))::int), 0)
    FROM public.receipts
    WHERE store_id = '${STORE}' AND document_number LIKE 'ENT-%'
  ON CONFLICT (store_id, document_type, year)
  DO UPDATE SET last_number = GREATEST(document_sequences.last_number, EXCLUDED.last_number), updated_at = now()
  RETURNING last_number;`);
{
  const ln = numFix.body?.[0]?.last_number;
  check('PRE-numeracion', 'secuencia ENT de la tienda fixture sincronizada con el mayor número commiteado (reparación de fixture aislada)',
    [200, 201].includes(numFix.status) && Number.isFinite(Number(ln)) && Number(ln) >= 1, `last_number=${ln}`);
}

// ══ Fase 2: aplicación de la migración ═════════════════════════════════
console.log('\n[Fase 2] Aplicación de la migración');
const MIG = readFileSync(MIGRATION, 'utf8');
const apply = await q(MIG);
check('APPLY', 'migración aplicada sin error', [200, 201].includes(apply.status) && !/ERROR/i.test(bodyStr(apply)), [200, 201].includes(apply.status) ? 'OK' : bodyStr(apply).slice(0, 220));

// ══ Fase 3: POST estructural ═══════════════════════════════════════════
console.log('\n[Fase 3] POST estructural');
const post = await q(`
  SELECT
    (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.purchase_orders'::regclass AND p.proname='fn_validate_document_transition'
        AND NOT t.tgisinternal) AS trig_po,
    (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
      WHERE n.nspname='public' AND p.proname='fn_validate_document_transition') AS fn_def,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE p.proname='fn_validate_document_transition' AND NOT t.tgisinternal) AS total_triggers,
    (SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE p.proname='fn_validate_document_transition'
        AND t.tgrelid IN ('public.received_services'::regclass,'public.issue_slips'::regclass,'public.cash_flow_documents'::regclass)
        AND NOT t.tgisinternal) AS m1_triggers`);
const Q = post.body?.[0] ?? {};
check('POST-1-po', 'trigger en purchase_orders (UPDATE OF status, arg correcto)',
  /BEFORE UPDATE OF status ON public\.purchase_orders/.test(Q.trig_po ?? '') && /EXECUTE FUNCTION (public\.)?fn_validate_document_transition\('purchase_orders'\)\s*$/.test(Q.trig_po ?? ''), Q.trig_po);
check('POST-1-m1', 'los 3 triggers de M1 siguen presentes (sin regresión)', Q.m1_triggers === 3, Q.m1_triggers);
check('POST-1-total', '10 triggers del validador en total (9 previos + 1 nuevo)', Q.total_triggers === 10, Q.total_triggers);

const m1Src = readFileSync(M1, 'utf8');
const m1Start = m1Src.indexOf('  v_valid_transitions := jsonb_build_object(');
const m1End = m1Src.indexOf("    )\n  );", m1Start) + "    )".length;
const m1Block = m1Src.slice(m1Start, m1End);
const liveDef = Q.fn_def ?? '';
check('POST-2-parity', 'bloque M1 del mapa preservado byte-exacto en la def viva', liveDef.includes(m1Block), `bloque=${m1Block.length} chars`);
check('POST-2-po', "clave nueva 'purchase_orders' presente en el mapa vivo", liveDef.includes("'purchase_orders', jsonb_build_object("));
check('POST-3-failclosed', 'semántica fail-closed intacta (IS NULL + COALESCE ×2 + RAISE)',
  liveDef.includes('IF (v_valid_transitions->v_table_name) IS NULL') &&
  (liveDef.match(/NOT COALESCE\(/g) ?? []).length === 2 &&
  liveDef.includes("RAISE EXCEPTION 'ERR_INVALID_TRANSITION"), 'OK');
check('POST-3-invoker', 'SECURITY INVOKER preservado (sin SECURITY DEFINER)',
  /RETURNS trigger/.test(liveDef) && !/SECURITY DEFINER/.test(liveDef), 'OK');

// ══ Fase 4: batería (cada caso BEGIN…ROLLBACK) ══════════════════════════
console.log('\n[Fase 4] Batería de transiciones');
async function tx(stmt) { return q(`BEGIN;\n${stmt}\nROLLBACK;`); }
// discriminación de fuentes de rechazo:
const rejectedVal = (r) => /ERR_INVALID_TRANSITION[^\n]*no puede pasar de/.test(bodyStr(r)); // validador
const rejectedRpc = (r) => (/ERR_[A-Z_]+/.test(bodyStr(r))) && !/no puede pasar de/.test(bodyStr(r)); // guard propio del RPC
const accepted = (r) => [200, 201].includes(r.status) && !/ERR_|42501|P0001|42804|23505/i.test(bodyStr(r));

const JWT = (uid) => `SELECT set_config('request.jwt.claims', json_build_object('sub','${uid}','role','authenticated')::text, true);`;
const PO_FIX = (status) => `INSERT INTO public.purchase_orders (store_id, supplier, supplier_name, status, total_amount, created_by)
  VALUES ('${STORE}', '${SUPPLIER}', '${SUPPLIER}', '${status}'::public.purchase_status_enum, 0, '${ENCARGADO}');`;
const PO_ID = `(SELECT id FROM public.purchase_orders WHERE supplier='${SUPPLIER}' ORDER BY created_at DESC LIMIT 1)`;

// ── RPC-A: set_purchase_order_status (guard vivo 20260911000100:638-643) ──
async function rpcStatus(from, to) {
  return tx(`
    ${JWT(ENCARGADO)}
    ${PO_FIX(from)}
    DO $do$ DECLARE v_po uuid; BEGIN
      SELECT ${PO_ID} INTO v_po;
      PERFORM public.set_purchase_order_status(v_po, '${to}'::public.purchase_status_enum, '${ENCARGADO}', 'bateria');
    END $do$;`);
}
const rpcA = [
  ['RPC-A1', 'set_purchase_order_status draft→sent OK (el UPDATE del RPC pasa el trigger nuevo)', () => rpcStatus('draft', 'sent'), accepted],
  ['RPC-A2', 'set_purchase_order_status draft→cancelled OK', () => rpcStatus('draft', 'cancelled'), accepted],
  ['RPC-A3', 'set_purchase_order_status sent→cancelled OK', () => rpcStatus('sent', 'cancelled'), accepted],
  ['RPC-A4', 'set_purchase_order_status partial→cancelled OK', () => rpcStatus('partial', 'cancelled'), accepted],
  ['RPC-A5', 'set_purchase_order_status same-value → no_change (early return del RPC)', () => rpcStatus('draft', 'draft'), accepted],
  ['RPC-A6', 'set_purchase_order_status draft→received RECHAZADO por el guard del RPC (partial/received nunca manuales)', () => rpcStatus('draft', 'received'), rejectedRpc],
  ['RPC-A7', 'set_purchase_order_status received→sent RECHAZADO por el guard del RPC (terminal)', () => rpcStatus('received', 'sent'), rejectedRpc],
];

// ── RPC-B: receive_against_po (guard vivo 20261128120000, R-06) ──
async function rpcReceive(from, qty = 10) {
  return tx(`
    ${JWT(ENCARGADO)}
    ${PO_FIX(from)}
    DO $do$ DECLARE v_po uuid; v_item uuid; BEGIN
      SELECT ${PO_ID} INTO v_po;
      INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
        VALUES (v_po, '${PROD.id}', 'prod-bateria', 10, 0, 5) RETURNING id INTO v_item;
      PERFORM public.receive_against_po(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_item, 'quantity_received', ${qty})), '${ENCARGADO}');
    END $do$;`);
}
const NOT_MEMBER = '99999999-9999-4999-8999-999999999999'; // uuid válido sin membresía (clerk)
const rpcB = [
  ['RPC-B1', 'receive_against_po draft→received OK (vía calculada, todo recibido)', () => rpcReceive('draft', 10), accepted],
  ['RPC-B2', 'receive_against_po draft→partial OK (recepción parcial)', () => rpcReceive('draft', 4), accepted],
  ['RPC-B3', 'receive_against_po sent→partial OK', () => rpcReceive('sent', 4), accepted],
  ['RPC-B4', 'receive_against_po sent→received OK', () => rpcReceive('sent', 10), accepted],
  ['RPC-B5', 'receive_against_po partial→received OK (segunda tanda)', () => rpcReceive('partial', 10), accepted],
  ['RPC-B6', 'receive_against_po sobre received RECHAZADO (ERR_PO_NOT_RECEIVABLE, terminal)', () => rpcReceive('received', 4), rejectedRpc],
  ['RPC-B7', 'receive_against_po sobre cancelled RECHAZADO (ERR_PO_CANCELLED)', () => rpcReceive('cancelled', 4), rejectedRpc],
  ['RPC-B8', 'receive_against_po SIN permiso (jwt no-miembro) RECHAZADO (ERR_FORBIDDEN_ROLE, R-06 §0.1)', () => tx(`
    ${JWT(NOT_MEMBER)}
    ${PO_FIX('draft')}
    DO $do$ DECLARE v_po uuid; v_item uuid; BEGIN
      SELECT ${PO_ID} INTO v_po;
      INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
        VALUES (v_po, '${PROD.id}', 'prod-bateria', 10, 0, 5) RETURNING id INTO v_item;
      PERFORM public.receive_against_po(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_item, 'quantity_received', 4)), '${ENCARGADO}');
    END $do$;`), rejectedRpc],
];

// ── BYP: UPDATE directo sin RPC (superficie NO protegida hoy: bypass RLS po_upd) ──
async function direct(from, to) {
  return tx(`
    ${PO_FIX(from)}
    UPDATE public.purchase_orders SET status = '${to}'::public.purchase_status_enum WHERE id = ${PO_ID};`);
}
const bypass = [
  ['BYP-P1', 'UPDATE directo draft→sent (EN el mapa) OK — el bypass legítimo no se rompe', () => direct('draft', 'sent'), accepted],
  ['BYP-P2', 'UPDATE directo draft→received (EN el mapa por diseño: vía calculada de receive_against_po) OK — el validador impone la MÁQUINA DE ESTADOS, no el writer', () => direct('draft', 'received'), accepted],
  ['BYP-P3', 'UPDATE directo received→draft RECHAZADO (terminal)', () => direct('received', 'draft'), rejectedVal],
  ['BYP-P4', 'UPDATE directo cancelled→draft RECHAZADO (terminal)', () => direct('cancelled', 'draft'), rejectedVal],
  ['BYP-P5', 'UPDATE directo sent→draft RECHAZADO (fuera del mapa)', () => direct('sent', 'draft'), rejectedVal],
  ['BYP-P6', 'UPDATE directo same-value OK (early return del validador)', () => direct('draft', 'draft'), accepted],
  ['BYP-P7', 'UPDATE directo partial→sent RECHAZADO (fuera del mapa: la rama “sent” de receive_against_po es defensiva — qty>0 obligatorio)', () => direct('partial', 'sent'), rejectedVal],
  ['BYP-P8', 'UPDATE directo received→cancelled RECHAZADO (terminal sin salida)', () => direct('received', 'cancelled'), rejectedVal],
];

for (const [id, desc, fn, assertFn] of [...rpcA, ...rpcB, ...bypass]) {
  const r = await fn();
  check(id, desc, assertFn(r), bodyStr(r).slice(0, 150));
}

// ── FX: efectos colaterales de receive (receipt + po_id + qty del item) ──
const fxC = await tx(`
  ${JWT(ENCARGADO)}
  ${PO_FIX('draft')}
  DO $do$ DECLARE v_po uuid; v_item uuid; v_res jsonb; v_st public.purchase_status_enum; v_qty numeric; v_rc int; BEGIN
    SELECT ${PO_ID} INTO v_po;
    INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
      VALUES (v_po, '${PROD.id}', 'prod-bateria', 10, 0, 5) RETURNING id INTO v_item;
    SELECT public.receive_against_po(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_item, 'quantity_received', 7)), '${ENCARGADO}') INTO v_res;
    SELECT status INTO v_st FROM public.purchase_orders WHERE id = v_po;
    SELECT quantity_received INTO v_qty FROM public.purchase_order_items WHERE id = v_item;
    SELECT count(*) INTO v_rc FROM public.receipts WHERE po_id = v_po;
    RAISE EXCEPTION 'FX st=% qty=% rc=% po_status=%', v_st, v_qty, v_rc, v_res->>'po_status';
  END $do$;`);
{
  const m = bodyStr(fxC).match(/st=([a-z]+) qty=([0-9]+) rc=([0-9]+) po_status=([a-z]+)/);
  check('FX-1', 'receive draft→partial: PO=partial · item qty=7 · receipt creado CON po_id (enlace CP-RECEP-001)',
    !!m && m[1] === 'partial' && m[2] === '7' && Number(m[3]) === 1 && m[4] === 'partial',
    m ? `st=${m[1]} qty=${m[2]} rc=${m[3]}` : bodyStr(fxC).slice(0, 200));
}

// ── CONC-S: composición secuencial (FOR UPDATE) sobre la misma OC ──
const concS = await tx(`
  ${JWT(ENCARGADO)}
  ${PO_FIX('sent')}
  DO $do$ DECLARE v_po uuid; v_i1 uuid; v_i2 uuid; r1 jsonb; r2 jsonb; st public.purchase_status_enum; BEGIN
    SELECT ${PO_ID} INTO v_po;
    INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
      VALUES (v_po, '${PROD.id}', 'prod-bateria-1', 10, 0, 5) RETURNING id INTO v_i1;
    INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
      VALUES (v_po, '${PROD.id}', 'prod-bateria-2', 10, 0, 5) RETURNING id INTO v_i2;
    SELECT public.receive_against_po(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_i1, 'quantity_received', 10)), '${ENCARGADO}') INTO r1;
    SELECT public.receive_against_po(v_po, jsonb_build_array(jsonb_build_object('po_item_id', v_i2, 'quantity_received', 10)), '${ENCARGADO}') INTO r2;
    SELECT status INTO st FROM public.purchase_orders WHERE id = v_po;
    RAISE EXCEPTION 'CONCS st=% r1=% r2=%', st, r1->>'po_status', r2->>'po_status';
  END $do$;`);
{
  const m = bodyStr(concS).match(/st=([a-z]+) r1=([a-z]+) r2=([a-z]+)/);
  check('CONC-S', 'composición secuencial sobre la misma OC: sent→partial→received coherente, sin interbloqueo (anti-deadlock #5)',
    !!m && m[1] === 'received' && m[2] === 'partial' && m[3] === 'received',
    m ? `final=${m[1]} · r1=${m[2]} · r2=${m[3]}` : bodyStr(concS).slice(0, 200));
}

// ── CONC-P: concurrencia REAL — dos conexiones paralelas, misma OC (fixture commiteada) ──
console.log('\n[Fase 4b] Concurrencia real (dos llamadas paralelas sobre la misma OC)');
// fixture commiteada: OC 'sent' + 2 items (COMMIT — se limpia al final)
const fixture = await q(`
  INSERT INTO public.purchase_orders (store_id, supplier, supplier_name, status, total_amount, created_by)
  VALUES ('${STORE}', '${SUPPLIER}', '${SUPPLIER}', 'sent'::public.purchase_status_enum, 0, '${ENCARGADO}') RETURNING id;`);
const PO_CONC = fixture.body?.[0]?.id;
check('CONC-P-fixture', 'fixture concurrencia creada (OC sent + 2 items, commiteada — limpieza garantizada al final)', !!PO_CONC, PO_CONC);
const itemsConc = await q(`
  INSERT INTO public.purchase_order_items (po_id, product_id, product_name, quantity_ordered, quantity_received, unit_cost)
  SELECT '${PO_CONC}', '${PROD.id}', 'prod-conc', 10, 0, 5 FROM generate_series(1,2) RETURNING id;`);
const ITEM_IDS = (itemsConc.body ?? []).map((r) => r.id);
check('CONC-P-items', 'items de la fixture creados (2)', ITEM_IDS.length === 2, ITEM_IDS.join(','));
if (PO_CONC && ITEM_IDS.length === 2) {
  const receiveCall = (itemId) => q(`BEGIN;
    ${JWT(ENCARGADO)}
    SELECT public.receive_against_po('${PO_CONC}'::uuid, jsonb_build_array(jsonb_build_object('po_item_id', '${itemId}'::uuid, 'quantity_received', 10)), '${ENCARGADO}');
    ROLLBACK;`);
  let r1, r2;
  try {
    [r1, r2] = await Promise.all([receiveCall(ITEM_IDS[0]), receiveCall(ITEM_IDS[1])]);
  } catch (e) {
    [r1, r2] = [{ status: 0, body: { error: String(e) } }, { status: 0, body: { error: String(e) } }];
  }
  const okBoth = ![r1, r2].some((r) => /ERR_|42501|P0001|42804|23505|deadlock|40P01|55P03|40001/i.test(bodyStr(r)));
  check('CONC-P1', 'dos receive_against_po PARALELOS sobre la misma OC: lock FOR UPDATE serializa, ambas COMPLETAN SIN ERROR (sin ERR_, sin deadlock, sin 23505)',
    okBoth, `r1=${bodyStr(r1).slice(0, 80)} · r2=${bodyStr(r2).slice(0, 80)}`);
  const after = await q(`SELECT status FROM public.purchase_orders WHERE id = '${PO_CONC}';`);
  const stAfter = after.body?.[0]?.status;
  check('CONC-P2', 'tras el paralelismo (todo ROLLBACK): OC sigue sent con items sin recibir — cero escrituras parciales',
    stAfter === 'sent', stAfter);
}

// ── ATOM: rechazo sin escritura parcial (subtransacción plpgsql) ──
// caso fuera del mapa: sent→draft (el guard del validador rechaza)
const atom = await tx(`
  ${PO_FIX('sent')}
  DO $do$ DECLARE v_po uuid; v_err text; v_rcv int; BEGIN
    SELECT ${PO_ID} INTO v_po;
    BEGIN
      UPDATE public.purchase_orders SET status = 'draft'::public.purchase_status_enum WHERE id = v_po;
      v_err := 'NO-ERROR';
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    SELECT count(*) INTO v_rcv FROM public.purchase_orders WHERE id = v_po AND status = 'draft';
    RAISE EXCEPTION 'ATOM err=[%] en_draft=%', v_err, v_rcv;
  END $do$;`);
{
  const m = bodyStr(atom).match(/err=\[([^\]]*)\] en_draft=([0-9]+)/);
  check('ATOM-1', 'UPDATE sent→draft rechazado: ERR_INVALID_TRANSITION del validador Y cero escritura parcial (subtransacción limpia)',
    !!m && /ERR_INVALID_TRANSITION/.test(m[1]) && m[2] === '0', m ? `err=${m[1].slice(0, 60)} · en_draft=${m[2]}` : bodyStr(atom).slice(0, 200));
}

// ── T16: INSERT con status draft explícito ──
const ins = await tx(PO_FIX('draft'));
check('T16-insert', "INSERT status='draft' aceptado (INSERT no dispara — patrón canónico)", accepted(ins), bodyStr(ins).slice(0, 120));

// ── T19: idempotencia ──
console.log('\n[Fase 5] Idempotencia');
const reapply = await q(MIG);
check('T19-reapply', 're-aplicación idempotente de la migración', [200, 201].includes(reapply.status) && !/ERROR/i.test(bodyStr(reapply)), [200, 201].includes(reapply.status) ? 'OK' : bodyStr(reapply).slice(0, 220));

// ── limpieza de la fixture de concurrencia (commiteada) + T20 higiene ──
console.log('\n[Fase 6] Limpieza e higiene');
if (PO_CONC) {
  const clean = await q(`
    BEGIN;
    DELETE FROM public.purchase_order_items WHERE po_id = '${PO_CONC}';
    DELETE FROM public.receipts WHERE po_id = '${PO_CONC}';
    DELETE FROM public.purchase_orders WHERE id = '${PO_CONC}';
    COMMIT;`);
  check('CONC-P-clean', 'fixture de concurrencia eliminada (items → receipts → PO)', !/ERROR/i.test(bodyStr(clean)) && [200, 201].includes(clean.status), bodyStr(clean).slice(0, 120));
}
const hyg = await q(`
  SELECT
    (SELECT count(*) FROM public.purchase_orders WHERE supplier = '${SUPPLIER}') AS residuo_po,
    (SELECT count(*) FROM public.receipts WHERE po_id IN (SELECT id FROM public.purchase_orders WHERE supplier='${SUPPLIER}')) AS residuo_rc`);
const H = hyg.body?.[0] ?? {};
check('T20-higiene', 'cero residuos de la batería (ROLLBACK por caso + limpieza de fixtures commiteadas)', (H.residuo_po ?? 1) === 0 && (H.residuo_rc ?? 1) === 0, JSON.stringify(H));

console.log(`\n═══ RESULTADO: ${pass} OK · ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
