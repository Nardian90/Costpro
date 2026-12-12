#!/usr/bin/env node
/**
 * validate-r08-reconciliation.mjs — simulación de la semántica del bloque
 * §13.8 (POS-002/R-08) añadido a create_sale_v2 en
 * 20261209120000_cp_pos002_payment_distribution_reconciliation.sql.
 *
 * NO ejecuta SQL: replica EXACTAMENTE la lógica plpgsql del bloque
 * (filtros, EPS 0.005, tolerancia ±0.01 por grupo, normalización
 * zelle→external_transfer, moneda vacía → CUP) y la compara contra la
 * agregación canónica del cliente (buildPaymentComponents, mismo EPS).
 * Evidencia del diseño: los flujos canónicos de la UI no producen falso
 * positivo y los payloads falsificados SÍ son detectados.
 *
 * Uso: node scripts/r08/validate-r08-reconciliation.mjs
 */
const EPS = 0.005;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// ── agregación del cliente (espejo de src/lib/pos/payment-components.ts) ──
function buildPaymentComponents(items) {
  const acc = new Map();
  for (const item of items) {
    if (item.payments && item.payments.length > 0) {
      for (const p of item.payments) {
        const method = p.method === 'zelle' ? 'external_transfer' : p.method;
        const currency = String(p.currency || '').trim().toUpperCase() || 'CUP';
        const amount = p.amount;
        if (amount <= EPS) continue;
        const ref = p.reference && p.reference.trim() ? p.reference.trim().slice(0, 400) : null;
        const key = ref ? `${method}|${currency}|ref:${ref}` : `${method}|${currency}`;
        const ex = acc.get(key);
        if (ex) ex.amount = r2(ex.amount + amount);
        else acc.set(key, { method, currency, amount: r2(amount) });
      }
    }
    // fallback legado: fuera de alcance aquí (los casos canónicos usan filas)
  }
  return [...acc.values()];
}

// ── espejo EXACTO del bloque §13.8 en plpgsql ──
function reconcileServerSide(pItems, pPaymentComponents) {
  // v_components_ok: el bloque §13.8 vive dentro de este IF (§13.7 lo fija
  // solo cuando p_payment_components llegó y pasó la validación estructural).
  const componentsOk = Array.isArray(pPaymentComponents) && pPaymentComponents.length > 0;
  if (!componentsOk) return { skipped: true, reason: 'canal sin componentes (v_components_ok=false)' };
  // condición de activación: canal de componentes + carrito completo de filas
  let rowsPresent = false;
  let rowsComplete = true;
  for (const it of pItems ?? []) {
    const rows = it.payments;
    if (Array.isArray(rows) && rows.length > 0) rowsPresent = true;
    else if (it.cash_paid != null || it.transfer_paid != null ||
             it.external_transfer_paid != null || it.zelle_paid != null) {
      rowsComplete = false; break;
    }
  }
  if (!rowsPresent || !rowsComplete) return { skipped: true };

  const agg = (map) => { // map: jsonb-equivalente { 'method|currency': amount }
    for (const it of pItems) {
      const rows = it.payments;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const method = String(row.method || '').trim().toLowerCase() === 'zelle'
          ? 'external_transfer' : String(row.method || '').trim().toLowerCase();
        const cur = String(row.currency || 'CUP').trim().toUpperCase() || 'CUP';
        const amt = Number(row.amount ?? 0);
        if (['cash','transfer','external_transfer'].includes(method)
            && ['CUP','USD'].includes(cur) && amt > EPS) {
          const key = `${method}|${cur}`;
          map[key] = (map[key] ?? 0) + amt;
        }
      }
    }
    return map;
  };
  const distMap = agg({});
  const compMap = {};
  for (const c of pPaymentComponents ?? []) {
    const method = String(c.method || '').trim().toLowerCase() === 'zelle'
      ? 'external_transfer' : String(c.method || '').trim().toLowerCase();
    const cur = String(c.currency || 'CUP').trim().toUpperCase() || 'CUP';
    const amt = Number(c.amount ?? 0);
    if (['cash','transfer','external_transfer'].includes(method)
        && ['CUP','USD'].includes(cur) && amt > EPS) {
      const key = `${method}|${cur}`;
      compMap[key] = (compMap[key] ?? 0) + amt;
    }
  }
  const keys = new Set([...Object.keys(compMap), ...Object.keys(distMap)]);
  for (const k of keys) {
    const diff = r2((compMap[k] ?? 0) - (distMap[k] ?? 0));
    if (Math.abs(diff) > 0.01) {
      return { mismatch: true, key: k, comp: compMap[k] ?? 0, dist: distMap[k] ?? 0, diff };
    }
  }
  return { ok: true, distMap, compMap };
}

let pass = 0, fail = 0;
function check(id, desc, expected, got, ok) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc} — esperado: ${expected} · obtenido: ${JSON.stringify(got).slice(0, 120)}`);
  ok ? pass++ : fail++;
}

// ═══ Casos ═══
// A) Venta mixta canónica (el cliente deriva componentes de las filas): sin falso positivo.
{
  const items = [
    { payments: [{ method: 'cash', amount: 5000, currency: 'CUP' }] },
    { payments: [{ method: 'transfer', amount: 2500, currency: 'CUP', reference: 'OP-771' }] },
  ];
  const comps = buildPaymentComponents(items);
  const r = reconcileServerSide(items, comps);
  check('A', 'venta mixta canónica filas↔componentes', 'ok', r, r.ok === true);
}
// B) Payload falsificado (cliente no estándar): filas cobran 9000 CUP cash pero componentes declaran 1000 → MISMATCH.
{
  const items = [{ payments: [{ method: 'cash', amount: 9000, currency: 'CUP' }] }];
  const comps = [{ method: 'cash', currency: 'CUP', amount: 1000 }];
  const r = reconcileServerSide(items, comps);
  check('B', 'payload falsificado detectado', 'mismatch cash|CUP', r, r.mismatch === true && r.key === 'cash|CUP');
}
// C) Vuelto (settlement): filas y componentes netos del cambio (recibido viaja solo en settlement) → sin falso positivo.
{
  const items = [{ payments: [{ method: 'cash', amount: 950, currency: 'CUP' }] }];
  const comps = buildPaymentComponents(items); // 950 (neto)
  const settlement = { cashReceived: 1000, change: 50 }; // no participa en filas ni componentes
  const r = reconcileServerSide(items, comps);
  check('C', 'venta con vuelto (recibido 1000, cambio 50)', 'ok', { r, settlement }, r.ok === true);
}
// D) Transferencia pendiente (CxC): la porción viaja en filas Y componentes → sin falso positivo.
{
  const items = [
    { payments: [{ method: 'cash', amount: 3000, currency: 'CUP' }] },
    { payments: [{ method: 'transfer', amount: 2000, currency: 'CUP' }] }, // pendiente, sin referencia
  ];
  const comps = buildPaymentComponents(items); // incluye la pendiente
  const r = reconcileServerSide(items, comps);
  check('D', 'transferencia pendiente incluida en ambos lados', 'ok', r, r.ok === true);
}
// E) Carrito mixto (ítem sin filas con campos legado): reconciliación omitida (igual que hoy).
{
  const items = [
    { payments: [{ method: 'cash', amount: 5000, currency: 'CUP' }] },
    { cash_paid: 2500, cash_currency: 'CUP' }, // legado
  ];
  const comps = buildPaymentComponents(items); // cliente: 5000 + 2500
  const r = reconcileServerSide(items, comps);
  check('E', 'carrito mixto con campos legado', 'skipped', r, r.skipped === true);
}
// F) Filas heredadas 'zelle' + USD: normalización a external_transfer en ambos lados.
{
  const items = [{ payments: [{ method: 'zelle', amount: 20, currency: 'USD' }] }];
  const comps = buildPaymentComponents(items); // external_transfer|USD 20
  const r = reconcileServerSide(items, comps);
  check('F', 'zelle heredado normalizado (USD)', 'ok', r, r.ok === true && r.compMap['external_transfer|USD'] === 20);
}
// G) Filas polvo (≤0.005) descartadas en ambos lados (mismo EPS).
{
  const items = [
    { payments: [{ method: 'cash', amount: 5000, currency: 'CUP' }, { method: 'cash', amount: 0.003, currency: 'CUP' }] },
  ];
  const comps = buildPaymentComponents(items); // descarta el polvo
  const r = reconcileServerSide(items, comps);
  check('G', 'filas polvo ≤ EPS descartadas', 'ok', r, r.ok === true && r.distMap['cash|CUP'] === 5000);
}
// H) Divergencia por moneda (componentes USD exceden filas USD): detectado por grupo.
{
  const items = [
    { payments: [{ method: 'cash', amount: 5000, currency: 'CUP' }, { method: 'cash', amount: 10, currency: 'USD' }] },
  ];
  const comps = [
    { method: 'cash', currency: 'CUP', amount: 5000 },
    { method: 'cash', currency: 'USD', amount: 25 }, // falsificado: 25 USD vs 10 USD reales
  ];
  const r = reconcileServerSide(items, comps);
  check('H', 'divergencia por grupo (cash|USD)', 'mismatch cash|USD', r, r.mismatch === true && r.key === 'cash|USD');
}
// I) Canal de pools sin componentes (CUP puro): bloque no activado (igual que hoy).
{
  const items = [{ payments: [{ method: 'cash', amount: 1500, currency: 'CUP' }] }];
  const r = reconcileServerSide(items, null); // p_payment_components NULL → canal legacy
  check('I', 'canal de pools sin componentes (no se activa)', 'skipped', r, r.skipped === true);
}

console.log(`\n=== ${pass}/${pass + fail} casos OK ${fail === 0 ? '(semántica §13.8 validada)' : '(HAY FALLOS)'}`);
process.exit(fail === 0 ? 0 : 1);
