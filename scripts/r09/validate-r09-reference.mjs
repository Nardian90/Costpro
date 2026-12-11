#!/usr/bin/env node
/**
 * validate-r09-reference.mjs — simulación semántica del bloque §13.8b (R-09,
 * ciclo diario 2026-12-11) con la MISMA detección de canal que §13.8 (R-08).
 *
 * Reproduce en JS la lógica plpgsql insertada en
 * 20261211120000_cp_pos003_component_transfer_reference.sql:
 *   · canal de componentes (array válido de p_payment_components),
 *   · carrito completo de filas (todo ítem que aporta pago usa payments[]),
 *   · TODO componente transfer/external_transfer (zelle normalizado) con
 *     monto > 0 DEBE portar reference (btrim no vacío).
 * Alcance conservador: canal de pools sin filas NO se toca; fail-closed antes
 * de cualquier escritura; P0001 estándar (sin ERRCODE custom).
 *
 * Casos (C1-C9) — cero falsos positivos sobre los flujos canónicos:
 *   C1 canónica con referencias → éxito            C2 transfer sin ref → ERR
 *   C3 zelle sin ref (→external_transfer) → ERR    C4 pools sin filas → intacto
 *   C5 cash sin ref → éxito                        C6 ref en blanco → ERR
 *   C7 transfer monto 0 sin ref → éxito            C8 carrito incompleto → intacto
 *   C9 array vacío de componentes → éxito
 *
 * Uso: node scripts/r09/validate-r09-reference.mjs
 */
let pass = 0, fail = 0;
function check(id, desc, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} [${id}] ${desc}${detail ? ' — ' + String(detail).slice(0, 150) : ''}`);
  ok ? pass++ : fail++;
}

// ── Replicación exacta de la detección de canal (§13.8/§13.8b) ──
function guardR09(items, components) {
  // v_components_ok: array válido (§13.6); vacío = canal activo, cero iteraciones
  const comps = Array.isArray(components) ? components : null;
  if (!comps) return { open: false }; // canal de pools: guard no evaluado
  if (!Array.isArray(items)) return { open: false };
  let rowsPresent = false, rowsComplete = true;
  for (const it of items) {
    if (Array.isArray(it.payments) && it.payments.length > 0) rowsPresent = true;
    else if (it.cash_paid != null || it.transfer_paid != null
          || it.external_transfer_paid != null || it.zelle_paid != null) {
      rowsComplete = false; break;
    }
  }
  if (!(rowsPresent && rowsComplete)) return { open: false };
  for (const c of comps) {
    const method = String(c.method || '').trim().toLowerCase() === 'zelle'
      ? 'external_transfer' : String(c.method || '').trim().toLowerCase();
    const amt = Number(c.amount);
    if (['transfer', 'external_transfer'].includes(method)
        && amt > 0
        && String(c.reference ?? '').trim() === '') {
      return { open: true, err: 'ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED' };
    }
  }
  return { open: false };
}

const ERR = 'ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED';
const P = (pid, payments) => ({ product_id: pid, quantity: 1, price_at_sale: 450, payments });
const TRANSFER_REF = [{ method: 'cash', amount: 3000, currency: 'CUP' }, { method: 'transfer', amount: 1500, currency: 'CUP', reference: 'OP-R09' }];
const CANON = [P('p1', TRANSFER_REF)];

// C1 — canónica mixta con referencias → éxito
check('C1', 'canal canónico, transfer CON referencia → sin excepción',
  guardR09(CANON, [{ method: 'cash', currency: 'CUP', amount: 3000 }, { method: 'transfer', currency: 'CUP', amount: 1500, reference: 'OP-R09' }]).open === false);
// C2 — transfer sin referencia → ERR
check('C2', 'canal canónico, transfer SIN referencia → ' + ERR,
  guardR09(CANON, [{ method: 'cash', currency: 'CUP', amount: 3000 }, { method: 'transfer', currency: 'CUP', amount: 1500 }]).err === ERR);
// C3 — zelle sin referencia (normaliza external_transfer) → ERR
check('C3', 'canal canónico, zelle SIN referencia (→external_transfer) → ' + ERR,
  guardR09(CANON, [{ method: 'cash', currency: 'CUP', amount: 3000 }, { method: 'zelle', currency: 'USD', amount: 10 }]).err === ERR);
// C4 — canal legacy (ítems sin filas) → guard NO activado, intacto
const LEGACY = [{ product_id: 'p1', quantity: 1, price_at_sale: 450, transfer_paid: 450, transfer_currency: 'CUP' }];
check('C4', 'canal de pools sin filas con transfer sin ref → intacto (alcance conservador)',
  guardR09(LEGACY, [{ method: 'transfer', currency: 'CUP', amount: 450 }]).open === false);
// C5 — cash sin referencia → éxito
check('C5', 'componente cash sin referencia → sin excepción',
  guardR09(CANON, [{ method: 'cash', currency: 'CUP', amount: 450 }]).open === false);
// C6 — referencia en blanco (espacios) → ERR
check('C6', 'referencia en blanco (btrim) → ' + ERR,
  guardR09(CANON, [{ method: 'transfer', currency: 'CUP', amount: 1500, reference: '   ' }]).err === ERR);
// C7 — transfer con monto 0 sin referencia → éxito (regla monto > 0)
check('C7', 'transfer con monto 0 sin referencia → sin excepción',
  guardR09(CANON, [{ method: 'transfer', currency: 'CUP', amount: 0 }]).open === false);
// C8 — carrito incompleto (filas + campos legado mezclados) → guard inactivo
const MIXED = [P('p1', TRANSFER_REF), { product_id: 'p2', quantity: 1, price_at_sale: 450, cash_paid: 450 }];
check('C8', 'carrito incompleto (filas + legado) → guard inactivo (igual §13.8)',
  guardR09(MIXED, [{ method: 'transfer', currency: 'CUP', amount: 1500 }]).open === false);
// C9 — array vacío de componentes con carrito completo → éxito
check('C9', 'array vacío de componentes → FOR sin iteraciones, sin excepción',
  guardR09(CANON, []).open === false);
// C10 — paridad de detección de canal con §13.8: mismo veredicto de canal
const r13_8 = (items) => {
  let p = false, c = true;
  for (const it of items) {
    if (Array.isArray(it.payments) && it.payments.length > 0) p = true;
    else if (it.cash_paid != null || it.transfer_paid != null || it.external_transfer_paid != null || it.zelle_paid != null) { c = false; break; }
  }
  return p && c;
};
check('C10', 'detección de canal idéntica a §13.8 (canonica=true, legacy=false, mixed=false)',
  r13_8(CANON) === true && r13_8(LEGACY) === false && r13_8(MIXED) === false);

console.log(`\n=== ${pass}/${pass + fail} casos OK ${fail === 0 ? '(§13.8b simulado — cero falsos positivos sobre flujos canónicos)' : '(HAY FALLOS)'}`);
process.exit(fail === 0 ? 0 : 1);
