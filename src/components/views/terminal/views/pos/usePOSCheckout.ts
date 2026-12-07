"use client";

import { useState, useCallback, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { useCartStore } from "@/store/cart";
import { effectiveUnitPrice } from "@/store/cart";
import { useAuthStore } from "@/store";
import { useInvertDocument } from "@/hooks/api/useDocumentActions";
import { canUndoSaleInStore, POS_UNDO_WINDOW_MS } from "@/lib/roles";
import { PaymentMethod } from "@/types";
import { getSupervisorAuth, clearSupervisorAuth } from "./supervisor-auth-store";
import type { LastSale } from "./POSCart.types";
// MISIÓN-FLEX (2026-10-17): incidencias de pago — flexibilización temporal
// de validaciones (faltante/sobrepago/desglose descuadrado ya NO bloquean;
// se informan, se registran en la venta y quedan visibles en Auditoría).
import {
  computePaymentIncidents,
  buildRateDifferenceIncident,
  buildIncidentToastMessage,
  type PaymentIncident,
} from "@/lib/pos/payment-incidents";
// PILOT-008: el intento de venta negativa se registra por la ruta
// autenticada /api/audit/events (actor = sesión, tienda validada) — el
// módulo de cliente fue retirado. El servidor (/api/pos/checkout) sigue
// registrando sus propios rechazos con source 'server'.
import { apiFetch } from "@/lib/api-fetch";
import type { CartItem } from "@/store/cart";
// MISIÓN FECHA OPERATIVA (2026-10-17): fecha económica seleccionable en Vender.
// resolvePosOperationDate → ISO mediodía SOLO si la fecha elegida ≠ hoy (Habana);
// hoy/null → undefined (el servidor estampa NOW(), comportamiento canónico intacto).
import { resolvePosOperationDate, checkNotFutureOperationDate } from "@/lib/pos/operation-date";
// MISIÓN CAJA v2.24.0 (D6): liquidación del cobro — vuelto multimoneda
import type { CashSettlement } from "@/lib/pos/cash-settlement";
// MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): desglose real por moneda
import { buildPaymentComponents, requiresPaymentComponents } from "@/lib/pos/payment-components";
// CP-FIN-004: reconocedor dual del medio «Transf. Exterior» (canónico
// 'external_transfer' + heredado 'zelle').
// normalizePaymentMethod (CP-FIN-004): normaliza el medio heredado 'zelle' de
// carritos persistidos al canónico 'external_transfer' para ENVÍOS al backend
// (doble defensa: el RPC también normaliza). TS no puede ver los valores
// heredados del storage — el tipo de PaymentRow.method ya es canónico.
import { isExteriorMethod, normalizePaymentMethod } from "@/lib/payments/methods";
// MISIÓN IMPRESIÓN TÉRMICA (2026-10-20): agregación de medios de pago para el
// comprobante POS — suma las filas YA cobradas (misma fuente que viaja al RPC),
// sin recálculo de importes.
import { aggregateItemPayments } from "@/lib/pos/thermal-receipt";
import { USD_CUP_RATE } from '@/lib/utils';
// CP-POS-002 (D1): outbox local — la intención de venta se persiste antes
// del envío, con llave estable por confirmación de carrito.
import { saleOutbox } from '@/lib/sync/offline-storage';

export function usePOSCheckout() {
  const { user } = useAuthStore();
  const [showPriceWarning, setShowPriceWarning] = useState(false);
  const [lastSale, setLastSale] = useState<LastSale | null>(null);
  const [pendingCheckoutData, setPendingCheckoutData] = useState<{
    paymentMethod: PaymentMethod;
    discount: { type: "fixed" | "percentage"; value: number } | null;
  } | null>(null);
  // FIX-EXCHANGE-VALIDATION: modal custom de advertencia de tasa (no window.confirm)
  const [showRateWarning, setShowRateWarning] = useState(false);
  const [rateWarningData, setRateWarningData] = useState<{
    totalCup: number;
    totalPaidCup: number;
    diff: number;
    pctDiff: number;
    usdRate: number;
    currentRates: Record<string, number>;
  } | null>(null);

  // POS-2 MM-9: Referencia al ID del toast activo para poder dismissarlo
  // si el usuario hace otra venta antes de que expire la ventana de undo.
  const undoToastIdRef = useRef<string | number | null>(null);

  // MISIÓN IMPRESIÓN TÉRMICA (2026-10-20): contexto de cobro del panel
  // (efectivo recibido + vuelto calculado por el PROPIO panel) para el
  // comprobante. Viaja por ref — sobrevive a los modales pendientes
  // (precio/tasa) que aplazan processCheckout. SOLO presentación: no altera
  // el payload del RPC ni ninguna regla de negocio.
  // MISIÓN CAJA v2.24.0 (D6): además transporta la LIQUIDACIÓN DEL COBRO
  // (recibido/vuelto por moneda) que SÍ entra al payload del RPC — el vuelto
  // queda persistido enlazado a la venta (sin fila de caja aparte).
  const paymentContextRef = useRef<{
    cashReceived?: number;
    change?: number;
    changeCurrency?: 'CUP' | 'USD';
    changeUsd?: number;
    settlement?: CashSettlement | null;
    // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§5.2): nota general de
    // la venta (opcional) — viaja al payload como sale_notes → p_notes →
    // transactions.notes. Observación de TODA la operación, no de una línea.
    saleNotes?: string | null;
    // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): modalidad de la
    // transferencia — true = cuenta por cobrar (transferencia PENDIENTE).
    transferPending?: boolean;
  } | null>(null);

  const {
    items,
    clearCart,
    getSubtotal,
    getDiscountAmount,
    getTotal,
    discount,
  } = useCartStore(
    useShallow((state) => ({
      items: state.items,
      clearCart: state.clearCart,
      getSubtotal: state.getSubtotal,
      getDiscountAmount: state.getDiscountAmount,
      getTotal: state.getTotal,
      discount: state.discount,
    })),
  );

  // FINALIZE-V2: useCreateSale (RPC V1 create_sale) eliminado del checkout
  // online — el estado de procesamiento ahora es local al hook (guard
  // anti doble-submit + UX del botón), sin depender del mutation V1.
  const [isProcessingSale, setIsProcessingSale] = useState(false);
  // CP-POS-002 (D1): cerrojo SÍNCRONO contra doble envío. Se activa antes
  // del primer await de processCheckout y se libera en finally. Un doble
  // clic o un evento repetido que llegue mientras el primer envío está en
  // curso sale inmediatamente — nunca crea dos operaciones para la misma
  // confirmación del carrito. (ref: sobrevive a renders; useState no
  // sirve: el valor no cambia dentro del mismo tick.)
  const checkoutLockRef = useRef(false);

  // POS-2 MM-9: Hook de anulación para soportar "Deshacer venta".
  const { mutateAsync: invertSale } = useInvertDocument();

  const processCheckout = useCallback(
    async (
      paymentMethod: PaymentMethod,
      checkoutDiscount?: {
        type: "fixed" | "percentage";
        value: number;
      } | null,
      // MISIÓN-FLEX: datos del modal "Descuadre de tasa" cuando el cajero
      // confirmó continuar con la diferencia (se registra como incidencia).
      // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): transferPending — la
      // porción de transferencia se registra como CUENTA POR COBRAR (venta
      // con pago demorado; sin exigir número de operación inexistente).
      checkoutOpts?: {
        rateWarning?: { totalCup: number; totalPaidCup: number } | null;
        transferPending?: boolean;
      } | null,
    ) => {
      if (!user?.activeStoreId || !user?.id) return;

      // ── MISIÓN FECHA OPERATIVA (2026-10-17): guard de fecha en cliente ──
      // La fecha seleccionada en Vender (cart store saleDate) viaja al servidor
      // SOLO cuando es distinta de hoy (Habana). Si el usuario eligió una fecha
      // futura (p.ej. reloj del navegador adelantado o edición manual), se
      // aborta ANTES de llamar al servidor — el servidor revalida igualmente
      // (checkNotFutureOperationDate en la ruta + validate_operation_date en BD).
      // El carrito NO se toca: el usuario corrige la fecha y reintenta (misión §4.4/§8).
      const saleDateSelected = useCartStore.getState().saleDate;
      const operationDateIso = resolvePosOperationDate(saleDateSelected);
      if (operationDateIso) {
        const futureCheck = checkNotFutureOperationDate(operationDateIso);
        if (!futureCheck.ok) {
          toast.error(futureCheck.error, { duration: 7000 });
          return;
        }
      }

      // ── CP-POS-002 (D1): llave de idempotencia ESTABLE por intención ──
      // Una llave = una confirmación de carrito. Se genera UNA sola vez
      // aquí y se reutiliza en TODOS los reintentos (jamás se regenera al
      // recuperar conexión o tras un timeout). El outbox la persiste ANTES
      // del primer envío; si el fetch ambiguo cae (desconexión/recarga), el
      // reintento repite el MISMO body → el servidor (idempotency_registry
      // + param_hash + índice único, verificado en el gate de idempotencia
      // de la misión) responde replay idempotente, no una segunda venta.
      const idempotencyKey = `sale-${crypto.randomUUID()}`;
      // Cerrojo síncrono ANTES del primer await: el botón deshabilitado es
      // solo ayuda visual; este guard es la protección real contra doble
      // clic/eventos repetidos/reenvío manual (startCheckout ya lo releva
      // en cada entrada, pero el checkout aplazado —confirmUnpriced/
      // rateWarning— llega aquí tras awaits previos).
      if (checkoutLockRef.current) return;
      checkoutLockRef.current = true;

      try {
        setIsProcessingSale(true);
        const cartState = useCartStore.getState();
        const customerId = cartState.customerId;
        const customerName = cartState.customerName;
        // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 3): CI del cliente — se
        // recoge en la pestaña «Datos de transferencia» de Cajero Express y
        // viaja al RPC (p_customer_ci → transactions.customer_ci).
        const customerCi = cartState.customerCi;
        // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2):
        // teléfono del pagador — se recoge junto a nombre y CI (ambos modos,
        // componente compartido TransferIdentityFields) y viaja al RPC
        // (p_customer_phone → transactions.customer_phone, columna existente).
        const customerPhone = cartState.customerPhone;
        // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot COMPRADOR (SC-2-12)
        const customerAddress = cartState.customerAddress;
        const customerCode = cartState.customerCode;
        const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const safeCustomerId =
          customerId && validUuid.test(customerId) ? customerId : null;

        // FIX-B6 (2026-07-10): unificar conversiones usando getItemPaidCup del store
        // FIX-PAYMENT-ROWS (2026-07-10): usar getExpectedTotalCup() que considera ajustes por método.
        // Antes: getTotalCup() que ya NO resta descuento global fantasma (delegaba en getExpectedTotalCup).
        // Ahora: usar directamente getExpectedTotalCup() para consistencia con tab Pago.
        const totalAmountCup = cartState.getExpectedTotalCup();

        // MISIÓN-FLEX (2026-10-17): incidencias de pago del carrito (puras).
        // Una venta exacta → [] (payload canónico intacto). Con diferencias,
        // las incidencias viajan al RPC para registrar la venta SIN bloquear
        // al cajero, con nota automática y evento SALE_PAYMENT_INCIDENT.
        const flexIncidents: PaymentIncident[] = computePaymentIncidents({
          items,
          discount: checkoutDiscount || discount || null,
          getItemPaidCup: (i) => cartState.getItemPaidCup(i as CartItem),
        });
        // Diferencia de tasa aceptada por el cajero en el modal "Descuadre de tasa".
        if (checkoutOpts?.rateWarning
          && Math.abs(checkoutOpts.rateWarning.totalPaidCup - checkoutOpts.rateWarning.totalCup) > 0.01) {
          flexIncidents.push(buildRateDifferenceIncident(
            checkoutOpts.rateWarning.totalCup,
            checkoutOpts.rateWarning.totalPaidCup,
          ));
        }
        const hasFlexIncidents = flexIncidents.length > 0;

        // Sumas reales por método (filas de pago por item, convertidas a CUP)
        // — la fuente de lo REALMENTE recibido. Con flexibilización, los
        // métodos simples también reportan lo recibido (no el total).
        const cashRowsCup = items.reduce((s, i) => {
          // FIX-PAYMENT-ROWS: sumar todas las filas cash de payments[]
          if (i.payments && i.payments.length > 0) {
            return s + i.payments
              .filter(p => p.method === 'cash')
              .reduce((ps, p) => {
                const rate = cartState.globalRates[p.currency || 'CUP'] || (p.currency === i.currency ? (i.exchange_rate || 1) : 1);
                return ps + (p.amount || 0) * (p.currency === 'CUP' ? 1 : rate);
              }, 0);
          }
          const rate = cartState.globalRates[i.cash_currency || 'CUP'] || (i.cash_currency === i.currency ? (i.exchange_rate || 1) : 1);
          return s + (i.cash_paid || 0) * (i.cash_currency === 'CUP' ? 1 : rate);
        }, 0);
        const transferRowsCup = items.reduce((s, i) => {
          if (i.payments && i.payments.length > 0) {
            return s + i.payments
              .filter(p => p.method === 'transfer')
              .reduce((ps, p) => {
                const rate = cartState.globalRates[p.currency || 'CUP'] || (p.currency === i.currency ? (i.exchange_rate || 1) : 1);
                return ps + (p.amount || 0) * (p.currency === 'CUP' ? 1 : rate);
              }, 0);
          }
          const rate = cartState.globalRates[i.transfer_currency || 'CUP'] || (i.transfer_currency === i.currency ? (i.exchange_rate || 1) : 1);
          return s + (i.transfer_paid || 0) * (i.transfer_currency === 'CUP' ? 1 : rate);
        }, 0);
        const zelleRowsCup = items.reduce((s, i) => {
          if (i.payments && i.payments.length > 0) {
            return s + i.payments
              .filter(p => isExteriorMethod(p.method))
              .reduce((ps, p) => {
                const rate = cartState.globalRates[p.currency || 'USD'] || cartState.globalRates['USD'] || (i.exchange_rate || 1);
                return ps + (p.amount || 0) * (p.currency === 'CUP' ? 1 : rate);
              }, 0);
          }
          const rate = cartState.globalRates[i.zelle_currency || 'USD'] || cartState.globalRates['USD'] || (i.exchange_rate || 1);
          return s + (i.zelle_paid || 0) * (i.zelle_currency === 'CUP' ? 1 : rate);
        }, 0);

        const cashAmountCup = paymentMethod === 'cash'
          ? (hasFlexIncidents ? cashRowsCup : totalAmountCup)
          : paymentMethod === 'mixed' ? cashRowsCup : 0;
        const transferAmountCup = paymentMethod === 'transfer'
          ? (hasFlexIncidents ? transferRowsCup : totalAmountCup)
          : paymentMethod === 'mixed' ? transferRowsCup : 0;
        const zelleAmountCup = paymentMethod === 'external_transfer'
          ? (hasFlexIncidents ? zelleRowsCup : totalAmountCup)
          : paymentMethod === 'mixed' ? zelleRowsCup : 0;

        const cashAmount = cashAmountCup;
        const transferAmount = transferAmountCup;
        const zelleAmount = zelleAmountCup;

        // MISIÓN PAGOS MIXTOS MULTIMONEDA (2026-10-24): desglose REAL por moneda
        // de lo efectivamente cobrado (filas de pago por ítem, importes
        // ORIGINALES sin convertir). Viaja al RPC como p_payment_components:
        // el servidor deriva los pools con su tasa autoritativa y persiste UNA
        // FILA de payment_transactions POR COMPONENTE con la tasa de la
        // operación (trazabilidad por moneda en el Reporte Entrega).
        // Regla de envío: solo cuando hay componente USD de cash/transfer —
        // exactamente los cobros mixtos que el pool canónico CUP no representa.
        const paymentComponents = buildPaymentComponents(items);
        const sendPaymentComponents = requiresPaymentComponents(paymentComponents);

        // REVISIÓN FINAL v2.24.1 (F4): bloqueo preventivo del vuelto NO
        // registrable. Si lo recibido excede el total debido y NO viaja
        // liquidación (cobro mixto, o cobro simple con incidencias), el vuelto
        // físico no quedaría registrado en ninguna moneda y el libro
        // sobreestimaría el efectivo disponible (create_sale_v2 lo rechaza con
        // ERR_OVERPAYMENT_UNREGISTERED_CHANGE — se valida también aquí para
        // fallar temprano con mensaje claro antes del POST).
        const willSendSettlement = !hasFlexIncidents && Boolean(paymentContextRef.current?.settlement);
        if (!willSendSettlement && (cashAmount + transferAmount + zelleAmount) - totalAmountCup > 0.01) {
          const excess = Math.round((cashAmount + transferAmount + zelleAmount - totalAmountCup) * 100) / 100;
          throw new Error(
            `ERR_OVERPAYMENT_UNREGISTERED_CHANGE: recibido ${excess.toFixed(2)} CUP de más sin liquidación de vuelto. ` +
            `Ajusta el desglose a importes exactos o registra el cobro con su vuelto (cobro simple en efectivo).`,
          );
        }

        // MISIÓN-FLEX: la defensa anti-descuadre (antes: throw) ya NO interrumpe
        // el flujo — computePaymentIncidents documentó la diferencia (por línea
        // y global) y el servidor la valida con las mismas incidencias.

        // FINALIZE-V2: create_sale_v2 es el ÚNICO camino de venta (path V1 con
        // RPC directo create_sale eliminado — ver migración 20261005140000).
        // El checkout POS es online (fetch /api/pos/checkout); la capacidad
        // offline vive en useSalesCatalog (enqueue → replay create_sale_v2 vía
        // /api/sync/batch).
        let saleId: string;

        {
          // ── Path canónico V2: POST /api/pos/checkout (recálculo server-side + supervisor auth) ──
          // REM-INV-4A-R (RC-1): consume the supervisor authorization captured
          // by SupervisorAuthModal (bound to operator+store, short TTL).
          const supervisorAuth = getSupervisorAuth();

          // CP-POS-002 (D1): OUTBOX — persistir la intención ANTES del
          // envío. Si la respuesta se pierde (desconexión, cierre del
          // navegador, timeout local con respuesta tardía), la llave y el
          // payload ya están duraderos; un reenvío con la MISMA llave
          // produce replay idempotente certificado en el servidor, nunca
          // una segunda venta. Se resuelve al obtener respuesta definitiva.
          const checkoutBody = JSON.stringify({
              store_id: user.activeStoreId,
              seller_id: user.id,
              payment_method: paymentMethod,
              discount_type: (checkoutDiscount || discount)?.type || 'fixed',
              discount_value: getDiscountAmount(),
              applied_taxes: useCartStore.getState().appliedTaxes || [],
              tax_amount: useCartStore.getState().getTaxAmount(),
              total_amount: useCartStore.getState().getExpectedTotalCup(),
              subtotal: useCartStore.getState().getSubtotalCup(),
              cash_amount: cashAmount,
              transfer_amount: transferAmount,
              // CP-FIN-004: pool de Transf. Exterior en campo canónico del
              // body (el RPC conserva el parámetro p_zelle_amount por
              // estabilidad del contrato PostgREST; la ruta lo mapea).
              external_transfer_amount: zelleAmount,
              // PR-4.4I: moneda + tasa del exterior (USD con tasa, o CUP si no hay)
              sale_currency: zelleAmount > 0 ? 'USD' : 'CUP',
              sale_exchange_rate: zelleAmount > 0 ? (useCartStore.getState().saleExchangeRate > 1 ? useCartStore.getState().saleExchangeRate : USD_CUP_RATE) : 1.0,
              customer_id: safeCustomerId,
              customer_name: customerName || null,
              // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 3): CI del cliente
              // (solo se recoge cuando la venta tiene transferencia; null ⇒
              // ventas sin el dato — comportamiento idéntico al previo).
              customer_ci: customerCi || null,
              // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001
              // (FASE 2): teléfono del pagador (obligatorio con transferencia;
              // null ⇒ ventas sin el dato — comportamiento idéntico al previo).
              customer_phone: customerPhone || null,
              // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot del comprador —
              // create_sale_v2 (CLASIFICATOR-PARTIES) lo congela en la venta.
              customer_address: customerAddress || null,
              customer_code: customerCode || null,
              // REM-INV-4A-R (RC-1): forward the server-issued supervisor authorization
              // (validated + signed at /api/auth/supervisor-check) when present.
              supervisor_user_id: supervisorAuth?.userId ?? null,
              supervisor_token: supervisorAuth?.token ?? null,
              // E-SEC-FINAL (D2): motivo del descuento autorizado. El RPC lo exige
              // server-side solo cuando el gate ≥15% dispara y lo persiste en la
              // auditoría asociado a la línea/operación autorizada.
              discount_reason: supervisorAuth?.reason || null,
              // MISIÓN-FLEX: incidencias de pago estructuradas. Solo se envían
              // cuando existen — la venta exacta mantiene el payload canónico
              // (compatible con RPC sin migrar, que las ignora).
              ...(hasFlexIncidents ? { payment_incidents: flexIncidents } : {}),
              // MISIÓN PAGOS MIXTOS: componentes por moneda (ver comentario
              // en buildPaymentComponents). El servidor valida la estructura,
              // resuelve la tasa y deriva los pools (fail-closed).
              ...(sendPaymentComponents ? { payment_components: paymentComponents } : {}),
              // CP-LOG-UNIFICATION-001 (§5.2): nota general de la venta —
              // observación de toda la operación (cliente, entrega,
              // aclaraciones). Opcional; no altera importes ni cálculos.
              // El backend la persiste en transactions.notes (p_notes).
              ...(paymentContextRef.current?.saleNotes?.trim()
                ? { sale_notes: paymentContextRef.current.saleNotes.trim().slice(0, 1000) }
                : {}),
              // MISIÓN CAJA v2.24.0 (D6): liquidación del cobro — recibido y
              // vuelto por moneda. Solo cuando el panel la construyó (cobro
              // simple en efectivo con dato de recibido) y SIN incidencias:
              // el RPC revalida la identidad canónica ±0.01 con tasa servidor.
              ...(!hasFlexIncidents && paymentContextRef.current?.settlement ? {
                cash_received_cup: paymentContextRef.current.settlement.cash_received_cup,
                cash_received_usd: paymentContextRef.current.settlement.cash_received_usd,
                change_given_cup: paymentContextRef.current.settlement.change_given_cup,
                change_given_usd: paymentContextRef.current.settlement.change_given_usd,
                change_currency: paymentContextRef.current.settlement.change_currency,
              } : {}),
              // MISIÓN FECHA OPERATIVA: fecha económica elegida en Vender.
              // undefined cuando la fecha es hoy/null → NOW() del servidor
              // (ventas del día idénticas al flujo anterior: arqueo por ventana,
              // orden del ledger y timestamps reales sin cambios).
              ...(operationDateIso ? { operation_date: operationDateIso } : {}),
              // CP-POS-002 (D1): llave ESTABLE (generada una sola vez por
              // confirmación, persistida en el outbox antes del envío).
              idempotency_key: idempotencyKey,
              // MEJORA 3.2B: transferencia PENDIENTE → cuenta por cobrar
              // (create_sale_v2 p_transfer_pending). Clave CONDICIONAL:
              // solo viaja cuando el flujo la activa; sin ella la venta es
              // idéntica al histórico (transferencia RECIBIDA).
              ...(checkoutOpts?.transferPending ? { transfer_pending: true } : {}),
              items: items.map((i) => ({
                product_id: i.product_id,
                variant_id: i.variant_id ?? null,
                quantity: i.quantity,
                // E-SEC (R-SEC-1): enviar el precio unitario REALMENTE cobrado
                // (tras el descuento comercial por línea). Antes se enviaba el
                // precio de catálogo crudo con el total ya descontado →
                // ERR_TOTAL_MISMATCH en toda venta con descuento por ítem. Con
                // el precio efectivo el payload es coherente y el servidor
                // valida el desvío contra el catálogo (gate >=15%).
                price: effectiveUnitPrice(i.price, i.quantity, i.discount_type, i.discount_value),
                cost: i.cost,
                cash_paid: i.cash_paid,
                transfer_paid: i.transfer_paid,
                // CP-FIN-004: atribución por ítem del exterior en campos
                // canónicos (el RPC acepta también los heredados zelle_*).
                external_transfer_paid: i.zelle_paid || 0,
                currency: i.currency || 'CUP',
                exchange_rate: i.exchange_rate || 1.0,
                cash_currency: i.cash_currency || 'CUP',
                transfer_currency: i.transfer_currency || 'CUP',
                external_transfer_currency: i.zelle_currency || 'USD',
                cash_discount_type: i.cash_discount_type || null,
                cash_discount_value: i.cash_discount_value || 0,
                cash_discount_currency: i.cash_discount_currency || 'CUP',
                transfer_discount_type: i.transfer_discount_type || null,
                transfer_discount_value: i.transfer_discount_value || 0,
                transfer_discount_currency: i.transfer_discount_currency || 'CUP',
                external_transfer_discount_type: i.zelle_discount_type || null,
                external_transfer_discount_value: i.zelle_discount_value || 0,
                external_transfer_discount_currency: i.zelle_discount_currency || 'USD',
                // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 4): distribución
                // de pago REAL de esta línea (filas de pago del carrito). Viaja
                // dentro del item al RPC, que la valida y la persiste en
                // transaction_items.payment_distributions — la atribución por
                // línea deja de ser lossy (un importe por método) y queda
                // enlazada a la línea de venta correspondiente. Los espejos
                // legacy de arriba se mantienen EXACTAMENTE igual (lectores
                // financieros sin cambios). Tasa informativa por fila (misma
                // resolución que getItemPaidCup: globalRates > tasa del item).
                ...(i.payments && i.payments.length > 0 ? {
                  payments: i.payments.map((p) => {
                    // Normalización defensaria (CP-FIN-004): una fila heredada
                    // 'zelle' de un carrito persistido nunca debe salir al
                    // backend sin normalizar. Con PaymentRow.method tipado
                    // canónico, TS marcaba esta comparación como muerta
                    // (TS2367) — el valor heredado solo existe en runtime.
                    const method = normalizePaymentMethod(p.method);
                    const currency = p.currency || 'CUP';
                    const isTransfer = method === 'transfer' || method === 'external_transfer';
                    const rate = currency === 'CUP'
                      ? undefined
                      : (cartState.globalRates[currency]
                        || (currency === (i.currency || 'CUP') ? (i.exchange_rate || 1) : 1));
                    return {
                      method,
                      currency,
                      amount: p.amount || 0,
                      // §5.1 CP-LOG-UNIFICATION: la referencia viaja SOLO en
                      // filas de transferencia (en efectivo se ignora).
                      ...(isTransfer && p.reference ? { reference: p.reference.trim().slice(0, 400) } : {}),
                      discount_type: p.discount_type || null,
                      discount_value: p.discount_value || 0,
                      discount_currency: p.discount_currency || currency,
                      ...(rate !== undefined ? { exchange_rate: rate } : {}),
                    };
                  }),
                } : {}),
              })),
          });

          // CP-POS-002 (D1): outbox ANTES del fetch (persistencia previa al
          // envío). El payload queda congelado junto a la llave; un
          // posterior reenvío tras respuesta ambiguo usa exactamente esto.
          await saleOutbox.create({
            storeId: user.activeStoreId,
            idempotencyKey,
            payload: { kind: 'pos-checkout-online', body: checkoutBody },
          });

          const response = await fetch('/api/pos/checkout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              // FIX-FASE-D (checkout V2 → 401): withAuth es fail-closed (SEC-024) y
              // SOLO acepta Bearer token. El fetch crudo jamás enviaba el header →
              // TODOS los checkouts V2 fallaban con 401. apiFetch no se usa aquí
              // porque se necesita el Response crudo para mapear errores del RPC.
              ...(useAuthStore.getState().token
                ? { Authorization: `Bearer ${useAuthStore.getState().token}` }
                : {}),
            },
            body: checkoutBody,
          });

          if (!response.ok) {
            const err = await response.json().catch(() => ({ error: response.statusText }));
            // Respuesta DEFINITIVA de rechazo: la intención se resuelve
            // (no quedará pendiente de reenvío). El 401/5xx/red también
            // resuelven el outbox de ESTE envío: el reenvío será una
            // decisión del usuario (nueva confirmación → nueva llave), no
            // un duplicado silencioso. La venta ambigua (timeout con
            // commit en el servidor) queda cubierta por la idempotencia
            // por llave del servidor si el usuario reenvía la misma.
            await saleOutbox.resolve(idempotencyKey);
            throw new Error(err.error || `HTTP ${response.status}`);
          }
          const data = await response.json();
          saleId = data.transaction_id;
          await saleOutbox.resolve(idempotencyKey);
          // REM-INV-4A-R (RC-1): single sale per supervisor authorization.
          clearSupervisorAuth();
          // v2: customer_id is already persisted atomically — no UPDATE needed
        }

        // FINALIZE-V2: el bloque de parche customer_id (path v1) fue eliminado —
        // create_sale_v2 persiste customer_id/customer_name atómicamente.

        // POS-2 MM-9: Capturar items + saleId ANTES de clearCart
        // para poder deshacer la venta si el usuario lo pide en 30s.
        const soldItemsSnapshot = items.map((i) => ({
          product_id: i.product_id,
          variant_id: i.variant_id ?? null,
          quantity: i.quantity,
          price: i.price,
          cost: i.cost,
          cash_paid: i.cash_paid,
          transfer_paid: i.transfer_paid,
          unit_cost: i.cost,
          cost_at_sale: i.cost,
        }));
        const storeIdForUndo = user.activeStoreId;

        setLastSale({
          id: saleId,
          items: items.map((i) => ({
            product: { name: i.product?.name || "Producto", sku: i.product?.sku ?? null },
            // MISIÓN IMPRESIÓN TÉRMICA: variante + moneda por línea (el recibo
            // térmico imprime descripción completa e importes en su moneda).
            variantName: i.variant?.name ?? null,
            quantity: i.quantity,
            price: i.price,
            subtotal: i.subtotal,
            currency: i.currency || 'CUP',
          })),
          subtotal: getSubtotal(),
          // MISIÓN IMPRESIÓN TÉRMICA: importes canónicos en CUP para el recibo —
          // mismos getters del store que ya alimentan total/checkout (cero
          // aritmética nueva). getSubtotalCup para que Subtotal y Total (CUP)
          // sean coherentes entre sí en el comprobante.
          subtotalCup: useCartStore.getState().getSubtotalCup(),
          discountAmount: getDiscountAmount(),
          taxAmount: useCartStore.getState().getTaxAmount(),
          total: getTotal(),
          discount: discount || null,
          paymentMethod: paymentMethod as string,
          // MISIÓN IMPRESIÓN TÉRMICA: medios de pago reales por moneda
          // (agregado de las filas ya cobradas) + vuelto del panel de cobro.
          payments: aggregateItemPayments(items as Parameters<typeof aggregateItemPayments>[0]),
          cashReceived: paymentContextRef.current?.cashReceived ?? null,
          change: paymentContextRef.current?.change ?? null,
          date: new Date().toISOString(),
          // POS-3b audit P0.1: incluir cliente en el success view.
          customerName: customerName || undefined,
        });
        paymentContextRef.current = null;
        clearCart();
        // MISIÓN-FLEX: la venta con incidencia NUNCA se presenta como
        // totalmente pagada — toast diferenciado con el detalle.
        if (hasFlexIncidents) {
          toast.warning("Venta registrada CON INCIDENCIA DE PAGO", {
            description: `${buildIncidentToastMessage(flexIncidents) || "Diferencia de pago"}. Reflejada en Inicio → OPERACIÓN → Auditoría.`,
            duration: 8000,
          });
        }
        toast.success(
          customerName
            ? `Venta a ${customerName} completada`
            : "Venta completada con éxito",
        );

        // POS-2 MM-9 / B-8 POLICY C: toast con acción "Deshacer" durante la
        // ventana aprobada de 5 minutos (300 s, POS_UNDO_WINDOW_MS — decisión
        // de producto ADNEGOCIO-SEC-B8-VOID-POLICY-C). Si el usuario hace
        // clic, el hook useInvertDocument despacha a la puerta server-side
        // /api/pos/undo (venta propia + ventana + rol re-validados contra
        // can_pos_undo_transaction con reloj del servidor).
        // W9.5 B-8 (MODELO C Nivel 1): el toast "Deshacer" solo se ofrece a
        // operadores POS (admin/manager/encargado/clerk en la tienda).
        if (undoToastIdRef.current !== null) {
          toast.dismiss(undoToastIdRef.current);
        }
        if (canUndoSaleInStore(user, storeIdForUndo)) {
          undoToastIdRef.current = toast("Venta registrada", {
            description: "¿Te equivocaste? Tienes 5 minutos para deshacerla.",
            duration: POS_UNDO_WINDOW_MS,
            action: {
              label: "Deshacer",
              onClick: async () => {
                try {
                  toast.loading("Deshaciendo venta...", { id: "undo-loading" });
                  await invertSale({
                    type: "sale",
                    id: saleId,
                    items: soldItemsSnapshot,
                    storeId: storeIdForUndo,
                  });
                  toast.dismiss("undo-loading");
                  setLastSale(null);
                  toast.success("Venta deshecha y stock restaurado");
                } catch (err: unknown) {
                  toast.dismiss("undo-loading");
                  const rawMsg = err instanceof Error ? err.message : "error desconocido";
                  const friendly = rawMsg.includes("ERR_UNDO_WINDOW_EXPIRED")
                    ? "El plazo de 5 minutos para deshacer la venta ya expiró."
                    : rawMsg.includes("ERR_NOT_SELLER")
                      ? "Solo puedes deshacer tus propias ventas."
                      : rawMsg.includes("ERR_POS_ROLE_REQUIRED")
                        ? "Necesitas rol de operador POS (admin, manager, encargado o cajero) en esta tienda."
                        : rawMsg.includes("ERR_UNAUTHORIZED")
                          ? "No puedes deshacer esta venta: debe ser propia, estar dentro de los 5 minutos y tener rol de operador POS."
                          : rawMsg;
                  toast.error(
                    "No se pudo deshacer: " + friendly,
                    { duration: 6000 },
                  );
                }
              },
            },
          });
        }
      } catch (err: unknown) {
        // FIX-B9 (2026-07-10): traducir errores crudos de Postgres/Supabase
        const rawMsg = err instanceof Error ? err.message : 'Error desconocido';
        const lowMsg = rawMsg.toLowerCase();
        let friendlyMsg = rawMsg;
        if (lowMsg.includes('err_insufficient_stock')) {
          const product = rawMsg.split(':')[1]?.trim() || 'producto';
          friendlyMsg = `Stock insuficiente: ${product}`;
        } else if (lowMsg.includes('err_payment_mismatch')) {
          friendlyMsg = 'Los pagos no cuadran con el total de la venta. Revisa el desglose.';
        } else if (lowMsg.includes('err_product_not_found')) {
          friendlyMsg = 'Un producto del carrito ya no existe. Recarga la página.';
        } else if (lowMsg.includes('err_backdated_document')) {
          friendlyMsg = 'Fecha de operación fuera de rango: no puede ser anterior al límite histórico (6 meses) ni a la secuencia operativa de la tienda. Ajusta la fecha de venta e intenta de nuevo.';
        } else if (lowMsg.includes('err_future_dated_document')) {
          friendlyMsg = 'La fecha de operación no puede ser futura. Ajusta la fecha de venta e intenta de nuevo.';
        } else if (lowMsg.includes('operation_date') && lowMsg.includes('no puede ser posterior')) {
          friendlyMsg = rawMsg;
        } else if (lowMsg.includes('unauthorized') || lowMsg.includes('rls') || lowMsg.includes('42501')) {
          friendlyMsg = 'No tienes permisos para vender en esta tienda.';
        } else if (lowMsg.includes('network') || lowMsg.includes('fetch')) {
          friendlyMsg = 'Error de conexión. Verifica tu internet e intenta de nuevo.';
        }
        toast.error(friendlyMsg);
      } finally {
        checkoutLockRef.current = false;
        setIsProcessingSale(false);
      }
    },
    [
      user,
      invertSale,
      items,
      getSubtotal,
      getDiscountAmount,
      getTotal,
      discount,
      clearCart,
    ],
  );

  const startCheckout = useCallback(
    async (
      paymentMethod: PaymentMethod,
      checkoutDiscount?: {
        type: "fixed" | "percentage";
        value: number;
      } | null,
      // MISIÓN IMPRESIÓN TÉRMICA: contexto de cobro del panel (solo lectura,
      // presentación del comprobante). Opcional y retrocompatible.
      // MISIÓN CAJA v2.24.0 (D6): settlement = liquidación del cobro (vuelto
      // multimoneda) que entra al payload del RPC create_sale_v2.
      paymentContext?: {
        cashReceived?: number;
        change?: number;
        changeCurrency?: 'CUP' | 'USD';
        changeUsd?: number;
        settlement?: CashSettlement | null;
        // CP-LOG-UNIFICATION-001 §5.2: nota general de la venta (opcional).
        saleNotes?: string | null;
        // MEJORA 3.2B (ADN-OPS-SALES-IMPROVEMENTS-001): modalidad de la
        // transferencia — true = cuenta por cobrar (transferencia PENDIENTE).
        transferPending?: boolean;
      } | null,
    ) => {
      if (isProcessingSale) return;
      // MISIÓN IMPRESIÓN TÉRMICA: capturar ANTES de cualquier guard/modal para
      // que sobreviva a los caminos aplazados (confirmUnpriced/rateWarning).
      paymentContextRef.current = paymentContext ?? null;

      // CP-LOG-UNIFICATION-001 (§5.1): TODA fila de transferencia (transfer o
      // Transf. Exterior) con importe > 0 debe llevar SU número de operación
      // — la referencia es parte del comprobante del cobro y se persiste por
      // pago (payment_transactions.reference). Se valida ANTES de cualquier
      // guard para que el usuario complete el dato sin perder el flujo.
      // MEJORA 3.2B: con «Crear cuenta por cobrar» la transferencia está
      // PENDIENTE — el N.º de operación no existe todavía y no se exige (el
      // RPC revalida con la misma regla p_transfer_pending).
      if (paymentContext?.transferPending) {
        // sin validación de referencia en modalidad cuenta por cobrar
      } else {
      const missingRef = useCartStore.getState().items.some(i =>
        (i.payments || []).some(p =>
          (p.method === 'transfer' || p.method === 'external_transfer' || (p as any).method === 'zelle')
          && (p.amount || 0) > 0
          && !(p.reference || '').trim(),
        ),
      );
      if (missingRef) {
        toast.error(
          'Falta el número de transferencia: cada pago por Transferencia (incl. Transf. Exterior) requiere su referencia. Ábrela en el carrito y complétala.',
          { duration: 7000 },
        );
        return;
      }
      } // fin else (modalidad transferencia recibida)

      // ── VALIDACIÓN DE STOCK: impedir overselling (stock negativo) ──
      // FIX-G10: multiplicar cantidad por conversion_factor de la variante
      // antes de comparar con stock_current. Vender 1 docena = 12 unidades.
      // MISIÓN TIPO-DE-ARTÍCULO (2026-10-19): los servicios (is_service) quedan
      // exentos del check — el servidor (create_sale_v2) también los exime y
      // no descuenta existencias. Los productos físicos conservan el guard.
      const itemsByProduct = new Map<string, { productName: string; totalQty: number; stock: number; isService: boolean }>();
      for (const item of items) {
        const pid = item.product.id;
        const existing = itemsByProduct.get(pid) || { productName: item.product.name, totalQty: 0, stock: item.product.stock_current ?? 0, isService: item.product.is_service === true };
        // FIX-G10: convertir cantidad a unidades base usando conversion_factor
        const conversionFactor = item.variant?.conversion_factor || 1;
        existing.totalQty += item.quantity * conversionFactor;
        itemsByProduct.set(pid, existing);
      }
      const insufficientStock: string[] = [];
      for (const [pid, info] of itemsByProduct) {
        if (!info.isService && info.totalQty > info.stock) {
          insufficientStock.push(`${info.productName}: pedido ${info.totalQty}, stock ${info.stock}`);
        }
      }
      if (insufficientStock.length > 0) {
        toast.error(`Stock insuficiente para: ${insufficientStock.slice(0, 3).join('; ')}${insufficientStock.length > 3 ? ` (+${insufficientStock.length - 3} más)` : ''}`, { duration: 6000 });
        return;
      }

      // POS-2 MM-8 / MISIÓN 2026-10-17: el total ≤ 0 SIGUE bloqueando el
      // checkout (regla innegociable: una venta negativa jamás se aprueba).
      // getTotal() acota a 0; por eso el guard se extiende a
      // getExpectedTotalCup() (sin acotar) para detectar totales negativos
      // por recargos/descuentos corruptos: se rechaza y la INTENCIÓN queda
      // registrada en Auditoría (sale_negative_rejected, fuente cliente).
      const total = getTotal();
      const guardState = useCartStore.getState();
      const expectedTotalGuard = guardState.getExpectedTotalCup();
      if (total <= 0 || expectedTotalGuard < 0) {
        if (expectedTotalGuard < 0 || total < 0) {
          toast.error(
            `Venta con total negativo (${expectedTotalGuard.toFixed(2)} CUP) rechazada: no se aprueba ni se registra como venta. La operación quedó documentada en Auditoría.`,
            { duration: 7000 },
          );
          if (user?.activeStoreId) {
            void apiFetch('/api/audit/events', {
              method: 'POST',
              body: JSON.stringify({
                type: 'sale_negative_rejected',
                storeId: user.activeStoreId,
                total: expectedTotalGuard < 0 ? expectedTotalGuard : total,
                itemCount: items.length,
              }),
            }).catch(() => { /* el rechazo ya está bloqueado; la auditoría es no bloqueante */ });
          }
          return;
        }
        toast.error("No se puede cobrar un total de 0. Agrega productos al carrito.");
        return;
      }

      // MISIÓN-FLEX (2026-10-17): flexibilización TEMPORAL de diferencias de
      // pago. Faltante, sobrepago y descuadre del desglose ya NO bloquean el
      // checkout: se informan y las incidencias viajan al RPC, que las
      // persiste (nota + payment_incidents + Auditoría). Fail-closed: si un
      // ítem USD/EUR no tiene tasa REAL (≤ 1.0) la diferencia NO es validable
      // (p. ej. carrito sin tasas hidratadas) y SE CONSERVA el bloqueo
      // canónico — no se registra una venta con matemática rota.
      const cartSt = useCartStore.getState();
      const shouldCheckBreakdown =
        paymentMethod === "mixed"
        || items.some(i => i.cash_paid > 0 || i.transfer_paid > 0 || (i.payments?.length ?? 0) > 0);
      if (shouldCheckBreakdown) {
        const effectiveItemRate = (i: typeof items[number]): number => {
          const cur = (i.currency || "CUP").toUpperCase();
          if (cur === "CUP") return 1;
          const storeRate = cartSt.globalRates[cur];
          if (storeRate && storeRate > 0) return storeRate;
          return i.exchange_rate || 1;
        };
        const unrateableItem = items.find(
          i => ["USD", "EUR"].includes((i.currency || "CUP").toUpperCase())
            && effectiveItemRate(i) <= 1.0,
        );
        if (unrateableItem) {
          const name = unrateableItem.product?.name || "Un producto";
          toast.error(`Pago mixto descuadrado en "${name}". Revisa el desglose efectivo/transferencia/Transf. Exterior.`, {
            duration: 6000,
            action: {
              label: "Ver carrito",
              onClick: () => {/* el carrito ya está visible al estar cobrando */},
            },
          });
          return;
        }

        const computedIncidents = computePaymentIncidents({
          items,
          discount,
          getItemPaidCup: (i) => cartSt.getItemPaidCup(i as CartItem),
        });
        if (computedIncidents.length > 0) {
          // NO bloquea: informa y continúa. El detalle viaja en el payload y
          // el servidor re-valida (fail-closed sin incidencias).
          const msg = buildIncidentToastMessage(computedIncidents);
          toast.warning(
            `Venta con diferencia de pago: ${msg}. Se registrará como incidencia en Auditoría.`,
            { duration: 6000 },
          );
        }
      }

      // FIX-EXCHANGE-VALIDATION (2026-07-06): validar que los pagos en múltiples
      // monedas cuadren con el total usando tasas (manuales primero, luego API).
      // Si diferencia > 2%, abrir modal custom (NO window.confirm) para:
      // 1. Mostrar detalles del descuadre
      // 2. Permitir editar tasas manualmente (se arrastran via globalRates)
      // 3. Confirmar o cancelar
      const cartState = useCartStore.getState();
      // FIX-B8 (2026-07-10): ampliar detección multi-moneda
      const hasMultiCurrency = paymentMethod === 'mixed'
        || items.some(i => i.currency && i.currency !== 'CUP')
        || items.some(i => i.zelle_paid && i.zelle_paid > 0)
        || items.some(i => i.cash_currency && i.cash_currency !== 'CUP' && i.cash_paid > 0)
        || items.some(i => i.transfer_currency && i.transfer_currency !== 'CUP' && i.transfer_paid > 0)
        || isExteriorMethod(paymentMethod);

      if (hasMultiCurrency) {
        try {
          // FIX-GLOBAL-RATES: usar tasas manuales si existen, si no fetch API
          let usdToCupRate = cartState.globalRates['USD'] || 0;

          if (usdToCupRate === 0) {
            // Fetch tasa informal (pseudo-fuente 'informal': la vigente de la
            // fuente ACTIVA Diviza — IC-DIVIZA-003: elToque está retirada)
            const rateRes = await fetch('/api/exchange-rates?currency=USD&source=informal&days=1');
            if (rateRes.ok) {
              const rateData = await rateRes.json();
              // informal_latest: la informal vigente resuelta server-side
              // (Diviza activa; sin arrastres de fuentes históricas)
              if (rateData.informal_latest?.rate) {
                usdToCupRate = parseFloat(rateData.informal_latest.rate) || 0;
              } else if (rateData.rates && rateData.rates.length > 0) {
                usdToCupRate = parseFloat(rateData.rates[rateData.rates.length - 1].rate) || 0;
              }
            }
            // Fallback BCC
            if (usdToCupRate === 0) {
              const bccRes = await fetch('/api/exchange-rates?currency=USD&source=BCC&segment=3&days=1');
              if (bccRes.ok) {
                const bccData = await bccRes.json();
                if (bccData.rates && bccData.rates.length > 0) {
                  usdToCupRate = parseFloat(bccData.rates[0].rate) * 1.15 || 0;
                }
              }
            }
          }

          if (usdToCupRate > 0) {
            // FIX-PAYMENT-ROWS (2026-07-10): usar getExpectedTotalCup() para consistencia
            const totalCup = cartState.getExpectedTotalCup();
            // Calcular total pagado en CUP usando getItemPaidCup (que ya itera payments[])
            const totalPaidCup = items.reduce((s, i) => s + cartState.getItemPaidCup(i), 0);

            const diff = Math.abs(totalPaidCup - totalCup);
            const pctDiff = totalCup > 0 ? (diff / totalCup) * 100 : 0;

            if (pctDiff > 2) {
              // Abrir modal custom con datos del descuadre
              setRateWarningData({
                totalCup,
                totalPaidCup,
                diff,
                pctDiff,
                usdRate: usdToCupRate,
                currentRates: { ...cartState.globalRates, USD: usdToCupRate },
              });
              setShowRateWarning(true);
              // Guardar pending data para reanudar después de que el usuario decida
              setPendingCheckoutData({ paymentMethod, discount: checkoutDiscount || null });
              return; // Pausar checkout hasta que el usuario decida
            }
          }
        } catch (e) {
          // Si no se puede obtener la tasa, no bloquear la venta
          console.warn('No se pudo validar la tasa de cambio:', e);
        }
      }

      const hasUnpriced = items.some((item) => (item.price || 0) <= 0);
      if (hasUnpriced) {
        setPendingCheckoutData({
          paymentMethod,
          discount: checkoutDiscount || null,
        });
        setShowPriceWarning(true);
        return;
      }
      await processCheckout(paymentMethod, checkoutDiscount);
    },
    [isProcessingSale, items, getTotal, processCheckout, discount],
  );

  const confirmUnpricedCheckout = useCallback(async () => {
    setShowPriceWarning(false);
    if (pendingCheckoutData) {
      await processCheckout(
        pendingCheckoutData.paymentMethod,
        pendingCheckoutData.discount,
      );
      setPendingCheckoutData(null);
    }
  }, [pendingCheckoutData, processCheckout]);

  // FIX-EXCHANGE-VALIDATION: handlers del modal de advertencia de tasa
  // MISIÓN-FLEX: al confirmar el modal con diferencia, esta viaja a
  // processCheckout como incidencia 'rate_difference' (trazable en Auditoría).
  const confirmRateWarning = useCallback(async () => {
    setShowRateWarning(false);
    if (pendingCheckoutData) {
      await processCheckout(
        pendingCheckoutData.paymentMethod,
        pendingCheckoutData.discount,
        rateWarningData
          ? { rateWarning: { totalCup: rateWarningData.totalCup, totalPaidCup: rateWarningData.totalPaidCup } }
          : undefined,
      );
      setPendingCheckoutData(null);
      setRateWarningData(null);
    }
  }, [pendingCheckoutData, processCheckout, rateWarningData]);

  const cancelRateWarning = useCallback(() => {
    setShowRateWarning(false);
    setRateWarningData(null);
    setPendingCheckoutData(null);
  }, []);

  // FIX-GLOBAL-RATES: actualizar tasa manual desde el modal (se arrastra)
  const updateRateFromModal = useCallback((currency: string, rate: number) => {
    useCartStore.getState().setGlobalRate(currency, rate);
    if (rateWarningData) {
      setRateWarningData({ ...rateWarningData, currentRates: { ...rateWarningData.currentRates, [currency]: rate } });
    }
  }, [rateWarningData]);

  return {
    // Checkout
    startCheckout,
    confirmUnpricedCheckout,
    processCheckout,
    isProcessingSale,

    // Modals
    showPriceWarning,
    setShowPriceWarning,
    // FIX-EXCHANGE-VALIDATION: modal de tasa
    showRateWarning,
    rateWarningData,
    confirmRateWarning,
    cancelRateWarning,
    updateRateFromModal,

    // Sale result
    lastSale,
    setLastSale,
  };
}
