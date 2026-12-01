/**
 * ADN-OPS-SALES-IMPROVEMENTS-001 — Verificación estática de las migraciones
 * 20261201120000_vales_salida_editar_revision.sql y
 * 20261201130000_cuentas_por_cobrar_ventas.sql.
 *
 * Contrato crítico (MEJORAS 1.1 y 3.2 del brief):
 *
 *   MEJORA 1.1 — update_vale_salida_pending:
 *     · Solo vales 'pending' son editables (lock FOR UPDATE + ERR_NOT_PENDING).
 *     · Conserva identificador/numeración/estado (UPDATE sin tocar
 *       slip_number/created_by/status) y SIN movimientos de inventario.
 *     · Mismas validaciones de items/OT que create_vale_salida_pending.
 *     · Auditoría UPDATE_VALE_SALIDA_PENDING + ACL hardened.
 *
 *   MEJORA 3.2 — cuentas por cobrar de ventas:
 *     · transactions gana payment_status (paid/partial/unpaid) + paid_amount,
 *       con backfill 'paid' (invariante I1b histórico).
 *     · create_sale_v2: p_transfer_pending DEFAULT false (flujo histórico
 *       intacto); la porción de transferencia pendiente NO se registra como
 *       cobro; I1b ajustado (Σpagos + pendiente = total); estado de cobro de
 *       la venta; cliente obligatorio en modalidad pendiente; DROP de la firma
 *       anterior para evitar overloads (caso 20261018000001).
 *     · update_payment_status: rama 'sale' (recalcula saldos; venta anulada
 *       no se toca).
 *     · register_sale_receivable_payment: cobro posterior con validaciones
 *       (saldo, lock, overpayment) + asiento del cobro (evento 'pago').
 *     · Motor de partida doble: fin_compute_metrics expone cob_pendiente_cup
 *       (solo partial/unpaid) y el evento 'pago' para VENTA; la regla VENTA
 *       CP-AR-001 añade v-cxc (ACT_CXC) + reglas de cobro
 *       (cuenta_financiera / ACT_CXC) manteniendo las reglas CP-FIN-004
 *       VERBATIM.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG_VALES = 'supabase/migrations/20261201120000_vales_salida_editar_revision.sql';
const MIG_CXC = 'supabase/migrations/20261201130000_cuentas_por_cobrar_ventas.sql';

function sql(file: string): string {
  return readFileSync(resolve(process.cwd(), file), 'utf8');
}

function fnBody(file: string, name: string): string {
  const s = sql(file);
  // Dos estilos de cierre del repo: «END $function$;» (create_sale_v2 /
  // fin_compute_metrics) y «END;\n$function$;» (RPC del estilo Res. 11).
  const re = new RegExp(
    `CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$function\\$\\n([\\s\\S]*?)\\n(?:END \\$function\\$;|END;\\n\\$function\\$;)`
  );
  const m = s.match(re);
  if (!m) throw new Error(`función ${name} no encontrada en ${file}`);
  return m[1];
}

/** Funciones de trigger (RETURNS TRIGGER AS $$ … $$ LANGUAGE plpgsql;). */
function triggerBody(file: string, name: string): string {
  const s = sql(file);
  const re = new RegExp(
    `CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)\\nRETURNS TRIGGER AS \\$\\$\\n([\\s\\S]*?)\\nEND;\\n\\$\\$ LANGUAGE plpgsql;`
  );
  const m = s.match(re);
  if (!m) throw new Error(`trigger ${name} no encontrado en ${file}`);
  return m[1];
}

describe('MEJORA 1.1 — migración 20261201120000 (editar vales En Revisión)', () => {
  it('existe el archivo de migración', () => {
    expect(sql(MIG_VALES).length).toBeGreaterThan(3000);
  });

  it('RPC update_vale_salida_pending existe con firma canónica', () => {
    const s = sql(MIG_VALES);
    expect(s).toMatch(/CREATE OR REPLACE FUNCTION public\.update_vale_salida_pending\(\s*p_slip_id uuid,\s*p_items jsonb,/);
  });

  it('solo vales pending: lock FOR UPDATE + ERR_NOT_PENDING con estado en el mensaje', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/SELECT \* INTO v_slip FROM public\.issue_slips WHERE id = p_slip_id FOR UPDATE;/);
    expect(body).toMatch(/IF v_slip\.status <> 'pending' THEN\s+RAISE EXCEPTION 'ERR_NOT_PENDING/);
  });

  it('autorización: has_store_access_as + guard anti-spoofing service_role', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/WHEN auth\.role\(\) = 'service_role' THEN COALESCE\(p_user_id, auth\.uid\(\)\)/);
    expect(body).toMatch(/NOT public\.has_store_access_as\(v_caller_uid, v_slip\.store_id\)/);
  });

  it('conserva el documento ORIGINAL (UPDATE sin slip_number/created_by/status) y SIN movimientos', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/UPDATE public\.issue_slips\s+SET notes = COALESCE\(p_notes, v_slip\.notes\),\s+production_order_id = p_production_order_id,\s+total_cost = v_total_cost\s+WHERE id = p_slip_id;/);
    expect(body).not.toMatch(/UPDATE public\.issue_slips\s+SET[\s\S]{0,120}status/);
    expect(body).not.toMatch(/register_stock_movement|stock_movements/);
  });

  it('reemplazo atómico de líneas: DELETE + INSERT con snapshot de costo vigente', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/DELETE FROM public\.issue_slip_items WHERE slip_id = p_slip_id;/);
    expect(body).toMatch(/SELECT cost_average INTO v_unit_cost FROM public\.products WHERE id = v_product_id AND store_id = v_slip\.store_id;/);
  });

  it('mismas validaciones de items/OT que la creación (duplicados, cantidad, OT)', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/ERR_EMPTY_ITEMS/);
    expect(body).toMatch(/ERR_INVALID_QUANTITY/);
    expect(body).toMatch(/ERR_DUPLICATE_PRODUCT/);
    expect(body).toMatch(/ERR_PO_ITEM_REQUIRED/);
    expect(body).toMatch(/ERR_PRODUCT_MISMATCH/);
    expect(body).toMatch(/ERR_PRODUCT_COST_UNAVAILABLE/);
  });

  it('auditoría UPDATE_VALE_SALIDA_PENDING con diff resumido', () => {
    const body = fnBody(MIG_VALES, 'update_vale_salida_pending');
    expect(body).toMatch(/'UPDATE_VALE_SALIDA_PENDING', 'issue_slips'/);
    expect(body).toMatch(/'items_before', v_items_before, 'items_after', v_items_count/);
  });

  it('ACL endurecida (GRANT authenticated/service_role + REVOKE PUBLIC/anon) + comentario de trust boundary', () => {
    const s = sql(MIG_VALES);
    expect(s).toMatch(/GRANT EXECUTE ON FUNCTION public\.update_vale_salida_pending\(uuid, jsonb, uuid, text, uuid\) TO authenticated, service_role;/);
    expect(s).toMatch(/REVOKE EXECUTE ON FUNCTION public\.update_vale_salida_pending\(uuid, jsonb, uuid, text, uuid\) FROM PUBLIC, anon;/);
    expect(s).toMatch(/COMMENT ON FUNCTION public\.update_vale_salida_pending/);
  });
});

describe('MEJORA 3.2 — migración 20261201130000 (cuentas por cobrar de ventas)', () => {
  it('existe el archivo de migración', () => {
    expect(sql(MIG_CXC).length).toBeGreaterThan(50000);
  });

  describe('1. transactions: payment_status + paid_amount', () => {
    it('columnas con CHECK paid/partial/unpaid + backfill paid (invariante I1b)', () => {
      const s = sql(MIG_CXC);
      expect(s).toMatch(/ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'paid'\s+CHECK \(payment_status IN \('paid', 'partial', 'unpaid'\)\)/);
      expect(s).toMatch(/ADD COLUMN IF NOT EXISTS paid_amount NUMERIC NOT NULL DEFAULT 0/);
      expect(s).toMatch(/payment_status = 'paid'/);
      expect(s).toMatch(/WHERE pt\.ref_type = 'sale'/);
    });
  });

  describe('2. create_sale_v2 con p_transfer_pending', () => {
    it('nuevo parámetro DEFAULT false (flujo histórico intacto) + DROP de la firma anterior', () => {
      const s = sql(MIG_CXC);
      expect(s).toMatch(/p_transfer_pending boolean DEFAULT false\)/);
      expect(s).toMatch(/DROP FUNCTION IF EXISTS public\.create_sale_v2\(/);
    });

    it('la porción de transferencia pendiente NO se registra como cobro (sin fila en payment_transactions)', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/IF v_comp_method = 'transfer' AND COALESCE\(p_transfer_pending, false\) THEN/);
      expect(body).toMatch(/v_pending_transfer_cup := v_pending_transfer_cup\s+\+ round\(v_comp_amt \* \(CASE WHEN v_comp_cur = 'USD' THEN v_usd_rate ELSE 1\.0 END\), 2\);/);
    });

    it('invariante I1b ajustado: Σpagos + pendiente = total', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/IF ABS\(\(v_sum_payments \+ v_pending_transfer_cup\) - v_calculated_total\) > 0\.01 THEN/);
      expect(body).toMatch(/ERR_PAYMENT_INVARIANT_VIOLATED: SUM\(amount_cup\)=% \(\+ pendiente %\) != total_amount=%/);
    });

    it('estado de cobro de la venta: paid/partial/unpaid + paid_amount (mecanismo CxC)', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/UPDATE public\.transactions SET\s+payment_status = CASE\s+WHEN v_sum_payments >= v_calculated_total - 0\.01 THEN 'paid'\s+WHEN v_sum_payments > 0 THEN 'partial'\s+ELSE 'unpaid'\s+END,\s+paid_amount = ROUND\(v_sum_payments, 2\)/);
    });

    it('cliente obligatorio en modalidad pendiente (la deuda necesita deudor)', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/ERR_RECEIVABLE_CUSTOMER_REQUIRED/);
    });

    it('sin número de operación exigido en transferencias pendientes (fila por ítem)', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/AND NOT COALESCE\(p_transfer_pending, false\) THEN\s+RAISE EXCEPTION 'ERR_ITEM_PAYMENTS_INVALID: toda fila de transferencia con monto > 0 requiere su número de operación'/);
    });

    it('idempotencia: la modalidad forma parte del param_hash', () => {
      const body = fnBody(MIG_CXC, 'create_sale_v2');
      expect(body).toMatch(/\|transfer_pending=' \|\| COALESCE\(p_transfer_pending::text, 'false'\)/);
    });
  });

  describe('3. update_payment_status: rama sale', () => {
    it('recalcula paid_amount/payment_status de la venta (neteo de reversiones)', () => {
      const body = triggerBody(MIG_CXC, 'update_payment_status');
      expect(body).toMatch(/ELSIF v_ref_type = 'sale' THEN/);
      expect(body).toMatch(/WHERE ref_type = 'sale' AND ref_id = v_ref_id/);
      expect(body).toMatch(/UPDATE transactions SET\s+paid_amount = ROUND\(v_paid, 2\),\s+payment_status = v_status\s+WHERE id = v_ref_id;/);
    });

    it('venta anulada: no se actualizan saldos (espejo de la rama OT)', () => {
      const body = triggerBody(MIG_CXC, 'update_payment_status');
      expect(body).toMatch(/IF v_doc_status = 'voided' THEN\s+RETURN COALESCE\(NEW, OLD\);/);
    });
  });

  describe('4. register_sale_receivable_payment (cobro posterior)', () => {
    it('valida: saldo pendiente, importe ≤ pendiente, lock FOR UPDATE, autorización', () => {
      const body = fnBody(MIG_CXC, 'register_sale_receivable_payment');
      expect(body).toMatch(/FOR UPDATE/);
      expect(body).toMatch(/ERR_SALE_ALREADY_PAID/);
      expect(body).toMatch(/ERR_OVERPAYMENT/);
      expect(body).toMatch(/NOT public\.has_store_access_as\(v_caller, v_tx\.store_id\)/);
    });

    it('inserta el pago real (ref_type=sale) y contabiliza el asiento del cobro', () => {
      const body = fnBody(MIG_CXC, 'register_sale_receivable_payment');
      expect(body).toMatch(/'sale', v_transaction_id, v_transaction_id/);
      expect(body).toMatch(/PERFORM public\.fin_post_document_safe\('VENTA', v_transaction_id, 'pago', v_pt_id, v_caller\);/);
    });

    it('idempotencia por clave + auditoría SALE_RECEIVABLE_PAYMENT', () => {
      const body = fnBody(MIG_CXC, 'register_sale_receivable_payment');
      expect(body).toMatch(/operation = 'sale_receivable_payment'/);
      expect(body).toMatch(/'SALE_RECEIVABLE_PAYMENT', 'transactions'/);
    });

    it('ACL endurecida + comentario de trust boundary', () => {
      const s = sql(MIG_CXC);
      expect(s).toMatch(/GRANT EXECUTE ON FUNCTION public\.register_sale_receivable_payment\(/);
      expect(s).toMatch(/REVOKE EXECUTE ON FUNCTION public\.register_sale_receivable_payment\([\s\S]*FROM PUBLIC, anon;/);
    });
  });

  describe('5. Motor de partida doble (aditivo)', () => {
    it('fin_compute_metrics VENTA: métrica cob_pendiente_cup SOLO para partial/unpaid', () => {
      const body = fnBody(MIG_CXC, 'fin_compute_metrics');
      expect(body).toMatch(/t\.payment_status\s+INTO[\s\S]*?v_pay_status/);
      expect(body).toMatch(/WHEN coalesce\(v_pay_status, 'paid'\) IN \('partial', 'unpaid'\)/);
      expect(body).toMatch(/'cob_pendiente_cup', round\(v_cob_pendiente, 2\)/);
    });

    it('diferencia de cobro reducida por el pendiente (sin doble imputación)', () => {
      const body = fnBody(MIG_CXC, 'fin_compute_metrics');
      expect(body).toMatch(/'diferencia_cobro_debe_cup', round\(greatest\(v_total_cup - v_total_cob - v_cob_pendiente, 0\), 2\)/);
    });

    it('evento pago de VENTA: importe + medio + moneda reales del pago', () => {
      const body = fnBody(MIG_CXC, 'fin_compute_metrics');
      const ventaBranch = body.substring(body.indexOf("WHEN 'VENTA'"), body.indexOf("WHEN 'DEVOLUCION_VENTA'"));
      expect(ventaBranch).toMatch(/IF p_event = 'pago' AND p_payment_ref IS NOT NULL THEN/);
      expect(ventaBranch).toMatch(/'metodo_pago', v_pt\.payment_method/);
      expect(ventaBranch).toMatch(/'moneda_pago'/);
    });

    it('regla VENTA CP-AR-001: v-cxc (ACT_CXC) + reglas de cobro; CP-FIN-004 verbatim', () => {
      const s = sql(MIG_CXC);
      expect(s).toMatch(/"id":"v-cxc","evento":"reconocimiento","categoria":"ACT_CXC","sentido":"debito","origen":\{"tipo":"metrica","metrica":"cob_pendiente_cup"\}/);
      expect(s).toMatch(/"id":"v-pay-fin","evento":"pago","categoria":"@cuenta_financiera","sentido":"debito","origen":\{"tipo":"cuenta_financiera","metrica":"importe_pago_cup"\}/);
      expect(s).toMatch(/"id":"v-pay-cxc","evento":"pago","categoria":"ACT_CXC","sentido":"credito","origen":\{"tipo":"metrica","metrica":"importe_pago_cup"\}/);
      // Reglas históricas conservadas verbatim (17 de CP-FIN-004).
      expect(s).toMatch(/"id":"v-cash-cup","evento":"reconocimiento","categoria":"ACT_EFECTIVO_CUP"/);
      expect(s).toMatch(/"id":"v-ingreso","evento":"reconocimiento","categoria":"ING_VENTAS","sentido":"credito","origen":\{"tipo":"metrica","metrica":"total_cup"\},"condicion":null,"orden":13\}/);
      expect(s).toMatch(/"id":"v-desc-haber","evento":"reconocimiento","categoria":"ING_DESCUENTOS","sentido":"credito","origen":\{"tipo":"metrica","metrica":"diferencia_cobro_haber_cup"\}/);
    });

    it('inserción idempotente de la regla (guard por notas CP-AR-001)', () => {
      const s = sql(MIG_CXC);
      expect(s).toMatch(/AND notes LIKE '%CP-AR-001%'\) THEN/);
      expect(s).toMatch(/RAISE NOTICE 'VENTA: regla CP-AR-001 ya presente — omisión idempotente';/);
    });
  });
});
