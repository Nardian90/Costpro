"use client";

import React, { useState, useEffect } from "react";
import { useReducedMotion } from "framer-motion";
import {
  DollarSign,
  CreditCard,
  Smartphone,
  Send,
  TrendingUp,
  TrendingDown,
  Check,
  Plus,
  Minus,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  CalendarClock,
  Trash2,
  StickyNote,
} from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import { useCartStore } from "@/store/cart";
import { POSPortalModal } from "./POSPortalModal";
// MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2/3):
// identidad del pagador (nombre/CI/teléfono) — el MISMO componente que Cajero
// Express: una sola implementación, misma conducta garantizada (FASE 3).
import { TransferIdentityFields } from "./TransferIdentityFields";
// MEJORA 3.2 (ADN-OPS-SALES-IMPROVEMENTS-001): selector compartido de
// modalidad de la transferencia — MISMA implementación que Cajero Express.
import { TransferModeSelector } from "./TransferModeSelector";
import { getPaymentLabel as getPaymentLabelUnified, getPaymentIcon, getPaymentColor } from "./PaymentMethodSelector";
// MISIÓN FECHA OPERATIVA (2026-10-17): selector de fecha económica + estado de turno.
import { POSOperationDateSection, usePosSaleDate } from "./POSOperationDateSection";
import { format } from "date-fns";
import type { PaymentMethod } from "@/types";
// CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 2): helper compartido de derivación.
import { deriveCartPaymentMethod } from "@/lib/pos/derive-payment-method";
// MISIÓN CAJA v2.24.0 (D6): liquidación del cobro — vuelto multimoneda
// persistido ENLAZADO a la venta (sin fila de caja aparte).
import { buildCashSettlement, settlementErrorMessage, type CashSettlement } from "@/lib/pos/cash-settlement";
// MISIÓN POS DENOMINACIONES MULTIMONEDA (2026-10-26) — Función A: configuración
// de denominaciones CUP/USD COMPLETAMENTE INDEPENDIENTE (defaults por moneda,
// alta/baja/activación de personalizadas, persistencia local por tienda+moneda
// y descomposición exacta sobre las activas de la moneda seleccionada).
import {
  type PosCurrency,
  type DenominationConfig,
  loadDenominations,
  saveDenominations,
  activeDenominations,
  breakdownTotal as breakdownTotalFor,
  exactBreakdownFor,
  validateNewDenomination,
  addDenomination,
  removeCustomDenomination,
  toggleDenomination,
  restoreDefaultDenominations,
  sortDenominationsDesc as sortDenominationsDescFor,
} from "@/lib/pos/cash-denominations";

/**
 * POS-3a-2 / 3a-3 / 3a-4: POSCartCheckoutPanel
 *
 * Reemplaza la combinación antigua POSCartActions + POSCartSummary con un
 * solo panel coherente que sigue el orden mental del cajero:
 *
 *   1. TOTAL (gigante, lo primero que ve)
 *   2. Método de pago (4 botones, siempre visible — no colapsado)
 *   3. Efectivo recibido + presets + vuelto (si método = cash)
 *   4. Pago mixto (accordion)
 *   5. Descuento (accordion)
 *   6. CTA gigante CONFIRMAR VENTA + Anular
 *
 * Antes: el botón CONFIRMAR estaba ARRIBA, los items en medio enterrados,
 * y el total al final. El cajero no sabía por dónde empezar.
 */

interface POSCartCheckoutPanelProps {
  items: Array<{
    product_id: string;
    variant_id: string | null;
    quantity: number;
    price: number;
    subtotal: number;
    cash_paid: number;
    transfer_paid: number;
    zelle_paid?: number;
    product?: { name: string };
  }>;
  getSubtotal: () => number;
  getDiscountAmount: () => number;
  getTotal: () => number;
  getTaxAmount?: () => number;
  discount: { type: "percentage" | "fixed"; value: number; currency?: string } | null;
  setDiscount: (d: { type: "percentage" | "fixed"; value: number; currency?: string } | null) => void;
  prorateGlobalPayment?: (cash: number, transfer: number, zelle?: number) => void;
  // FIX-PAYMENT-MODE (2026-07-06): detectar y consolidar pagos por producto
  isPaymentModeByProduct?: () => boolean;
  getConsolidatedPayments?: () => Record<string, { cash: number; transfer: number; zelle: number }>;
  selectedPayment: PaymentMethod;
  onSetSelectedPayment: (m: PaymentMethod) => void;
  isProcessing: boolean;
  itemCount: number;
  onCheckout: (
    payment: PaymentMethod,
    discount: { type: "percentage" | "fixed"; value: number } | null,
    // MISIÓN IMPRESIÓN TÉRMICA (2026-10-20): contexto de cobro para el
    // comprobante POS (efectivo recibido + vuelto YA calculados por este
    // panel). Solo presentación — no altera el checkout ni el RPC.
    paymentContext?: {
      cashReceived?: number;
      change?: number;
    } | null,
  ) => void;
  onClearCart: () => void;
  isMobile: boolean;
}

// V2.12.31: PAYMENT_METHODS local y getPaymentLabel eliminados.
// Ahora usamos PaymentMethodSelector + getPaymentLabel de PaymentMethodSelector.tsx
// (single source of truth). Esto resuelve la fragmentación de 3 flujos de checkout
// que cada uno implementaba su propio array de métodos con look&feel diferente.
//
// Antes este archivo solo tenía 3 métodos (cash, transfer, zelle) — SIN 'mixed'.
// Ahora hereda los 4 del PaymentMethodSelector (cash, transfer, zelle, mixed),
// permitiendo ventas mixtas desde este flujo (antes solo posible en POSExpressMode).

export function POSCartCheckoutPanel({
  items,
  getSubtotal,
  getDiscountAmount,
  getTotal,
  getTaxAmount,
  discount,
  setDiscount,
  prorateGlobalPayment,
  isPaymentModeByProduct,
  getConsolidatedPayments,
  selectedPayment,
  onSetSelectedPayment,
  isProcessing,
  itemCount,
  onCheckout,
  onClearCart,
  isMobile,
}: POSCartCheckoutPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2/3):
  // identidad del pagador para ventas con transferencia. Suscripción REACTIVA
  // a los tres campos del store (fuente única compartida con Cajero Express):
  // sin esto el gate del botón Confirmar quedaría stale al rellenar los
  // campos (el store cambia pero el panel no se re-renderiza).
  const customerName = useCartStore((s) => s.customerName);
  const customerCi = useCartStore((s) => s.customerCi);
  const customerPhone = useCartStore((s) => s.customerPhone);
  // MISIÓN FECHA OPERATIVA: fecha económica elegida en Vender (cart store).
  // Gobierna el gate del botón Confirmar y se muestra en el modal de cobro.
  const { value: saleDateValue, validation: saleDateValidation } = usePosSaleDate();
  const [showCheckoutConfirm, setShowCheckoutConfirm] = useState(false);
  // CP-LOG-RECEPTIONS-SERVICES-POS-UNIFICATION-001 (§5.2): nota general de la
  // venta — observación opcional de toda la operación (no por línea). Viaja
  // al payload como sale_notes → p_notes → transactions.notes; no altera
  // importes ni cálculos del carrito.
  const [saleNotes, setSaleNotes] = useState("");
  // MEJORA 3.2 (ADN-OPS-SALES-IMPROVEMENTS-001): modalidad de la transferencia
  // — false = RECIBIDA (predeterminada, flujo histórico); true = crear CUENTA
  // POR COBRAR (venta a empresa con pago demorado; sin N.º de operación).
  const [transferPending, setTransferPending] = useState(false);
  const [cashReceived, setCashReceived] = useState("");
  // MISIÓN MULTIMONEDA (2026-10-23): moneda del BILLETE RECIBIDO — el cliente
  // puede entregar efectivo físico en USD (p.ej. billete de $10) aunque la
  // venta se liquide en su equivalente canónico CUP. El modelo D6 ya soporta
  // cash_received_usd en el RPC; aquí se expone la elección al cajero.
  // Default CUP: el flujo legacy queda intacto (venta exacta y desglose CUP).
  const [receivedCurrency, setReceivedCurrency] = useState<"CUP" | "USD">("CUP");
  // MISIÓN CAJA v2.24.0 (D6): moneda del VUELTO — el cliente paga en una
  // moneda y recibe el cambio en otra (misión §8: paga CUP → vuelto USD).
  // La tasa la revalida el servidor (jerarquía tienda → BCC → Diviza informal).
  const [changeCurrency, setChangeCurrency] = useState<"CUP" | "USD">("CUP");
  const [changeUsdOverride, setChangeUsdOverride] = useState("");
  // FIX-CASH-BREAKDOWN (2026-07-10): modal de desglose por billetes/monedas
  // separado por moneda. Cada moneda tiene su propio desglose y total.
  const [showCashBreakdown, setShowCashBreakdown] = useState(false);
  // breakdown por moneda: { 'CUP': { '1000': 2, '500': 1 }, 'USD': { '20': 1 } }
  const [cashBreakdownByCurrency, setCashBreakdownByCurrency] = useState<Record<string, Record<string, number>>>({});
  // moneda activa en el modal (tab)
  const [breakdownCurrency, setBreakdownCurrency] = useState<string>('CUP');
  const [breakdownTab, setBreakdownTab] = useState<'count' | 'config'>('count');
  // FIX-ACCORDION: acordeón contraído por defecto para sección de efectivo
  const [cashAccordionOpen, setCashAccordionOpen] = useState(false);

  // ── MISIÓN POS DENOMINACIONES MULTIMONEDA (2026-10-26) — Función A ──
  // CUP y USD tienen configuraciones de denominaciones COMPLETAMENTE
  // independientes (catálogo inicial + personalizadas + activas), persistidas
  // en localStorage por TIENDA y MONEDA (claves separadas — la configuración
  // de una tienda jamás sobrescribe la de otra, y CUP jamás toca USD).
  // La carga valida el contenido: una preferencia corrupta/ausente cae en el
  // catálogo inicial de ESA moneda (nunca deja el desglose sin denominaciones).
  const [cartStoreId, setCartStoreId] = useState<string | null | undefined>(() => useCartStore.getState().storeId);
  const [denomsByCurrency, setDenomsByCurrency] = useState<Record<PosCurrency, DenominationConfig[]>>(() => ({
    CUP: loadDenominations(useCartStore.getState().storeId, 'CUP'),
    USD: loadDenominations(useCartStore.getState().storeId, 'USD'),
  }));
  // Recarga al cambiar de tienda (el carrito sincroniza storeId con la
  // tienda activa en POSView) — cada tienda conserva sus preferencias.
  useEffect(() => {
    const unsub = useCartStore.subscribe((state, prev) => {
      if (state.storeId !== prev.storeId) setCartStoreId(state.storeId);
    });
    return unsub;
  }, []);
  useEffect(() => {
    setDenomsByCurrency({
      CUP: loadDenominations(cartStoreId, 'CUP'),
      USD: loadDenominations(cartStoreId, 'USD'),
    });
  }, [cartStoreId]);

  // Actualiza la configuración de UNA moneda y la persiste (la otra no se toca).
  const updateCurrencyDenoms = (currency: PosCurrency, next: DenominationConfig[]) => {
    setDenomsByCurrency(prev => ({ ...prev, [currency]: next }));
    saveDenominations(cartStoreId, currency, next);
  };

  // Estado del formulario «añadir denominación» de la pestaña Configurar
  // (ámbito: la moneda activa del modal).
  const [newDenomInput, setNewDenomInput] = useState("");
  const [newDenomError, setNewDenomError] = useState<string | null>(null);

  // FIX-CASH-BREAKDOWN (2026-07-10): totales de efectivo por moneda (solo cash, no transfer/zelle)
  const cashTotalsByCurrency = useCartStore.getState().getCashTotalsByCurrency();
  const cashCurrencies = Object.keys(cashTotalsByCurrency).sort();
  const totalCashCup = cashCurrencies.reduce((sum, cur) => {
    const amt = cashTotalsByCurrency[cur];
    if (cur === 'CUP') return sum + amt;
    const rate = useCartStore.getState().globalRates[cur] || 1;
    return sum + amt * rate;
  }, 0);

  // Suma del desglose de billetes por moneda activa (SOLO denominaciones
  // activas — MISIÓN POS DENOMINACIONES)
  const currentBreakdown = cashBreakdownByCurrency[breakdownCurrency] || {};
  const cashBreakdownTotal = breakdownTotalFor(currentBreakdown, denomsByCurrency[breakdownCurrency as PosCurrency] || []);
  // Total del desglose en CUP equivalente (dato secundario — tasa POS; nunca
  // se suman valores nativos de CUP y USD como si fueran la misma moneda)
  const cashBreakdownTotalCup = cashCurrencies.reduce((sum, cur) => {
    const bd = cashBreakdownByCurrency[cur] || {};
    const denoms = denomsByCurrency[cur as PosCurrency] || [];
    const curTotal = breakdownTotalFor(bd, denoms);
    if (cur === 'CUP') return sum + curTotal;
    const rate = useCartStore.getState().globalRates[cur] || 1;
    return sum + curTotal * rate;
  }, 0);

  // Añadir una denominación personalizada desde la pestaña Configurar del
  // modal (ámbito: moneda activa del modal). Validación completa: numérica,
  // finita, positiva, ≤2 decimales, sin duplicados ni entradas vacías.
  const handleAddNewDenom = () => {
    const currency = (breakdownCurrency === 'USD' ? 'USD' : 'CUP') as PosCurrency;
    const existing = denomsByCurrency[currency];
    const validation = validateNewDenomination(newDenomInput, currency, existing);
    if (!validation.ok) {
      setNewDenomError(validation.reason);
      return;
    }
    updateCurrencyDenoms(currency, addDenomination(existing, currency, validation.value));
    setNewDenomInput("");
    setNewDenomError(null);
  };

  const taxAmount = getTaxAmount?.() ?? 0;
  const cashReceivedNum = parseFloat(cashReceived) || 0;
  // Tasa USD vigente del POS (hidratada de store_exchange_rates al montar).
  const usdRate = useCartStore.getState().globalRates["USD"] || 0;
  // MISIÓN MULTIMONEDA (2026-10-23): equivalente canónico CUP del billete
  // recibido según su moneda. Si el recibido es USD y la tasa del POS no es
  // válida (<=1), el equivalente es inválido → el vuelto canónico queda 0 y
  // la liquidación falla con ERR_RATE_INVALID (módulo puro), bloqueando el
  // Confirm — nunca se inventa una tasa.
  const receivedCupEquivalent =
    receivedCurrency === "USD"
      ? usdRate > 1
        ? cashReceivedNum * usdRate
        : Number.NaN
      : cashReceivedNum;
  // FIX-CONSISTENCY (2026-07-10): el vuelto y todos los montos se calculan contra
  // el total esperado (con recargos/descuentos por método), no contra getTotal()
  // que puede tener un descuento global fantasma restado.
  const expectedTotal = useCartStore.getState().getExpectedTotalCup();
  // FIX-CASH-BREAKDOWN: el vuelto se calcula contra el efectivo total (en CUP),
  // NO contra el total de la venta. Si hay transfer/zelle, no se incluyen en el vuelto.
  // MISIÓN MULTIMONEDA: con recibido USD, el cambio canónico usa el equivalente
  // CUP del billete (10 USD × tasa − efectivo de la venta), no el número crudo.
  const change =
    cashReceivedNum > 0 && Number.isFinite(receivedCupEquivalent)
      ? receivedCupEquivalent - totalCashCup
      : 0;
  const cashPresets = [20, 50, 100, 200];

  // ── DENOMINATION BREAKDOWN helpers (component scope, not IIFE) ──
  // MISIÓN POS DENOMINACIONES: todas las funciones de conteo trabajan con la
  // MONEDA ACTIVA (la del billete recibido para el desglose inline; la del
  // tab para el modal). Las denominaciones y cantidades de CUP y USD viven
  // separadas: operar una jamás altera la otra.
  const receivedDenoms = denomsByCurrency[receivedCurrency === 'USD' ? 'USD' : 'CUP'];
  const activeDenoms = activeDenominations(receivedDenoms);
  const receivedBreakdown = cashBreakdownByCurrency[receivedCurrency] || {};
  const breakdownTotal = breakdownTotalFor(receivedBreakdown, receivedDenoms);
  // Efectivo esperado en la moneda del billete recibido: el total canónico a
  // cobrar en efectivo, expresado en ESA moneda (CUP directo; USD = canónico
  // ÷ tasa POS válida). Nunca se suman valores nativos de CUP y USD.
  const expectedCashInReceivedCurrency = receivedCurrency === 'CUP'
    ? totalCashCup
    : (usdRate > 1 ? totalCashCup / usdRate : Number.NaN);
  const breakdownVuelto = Number.isFinite(expectedCashInReceivedCurrency)
    ? breakdownTotal - expectedCashInReceivedCurrency
    : Number.NaN;
  const breakdownFaltante = Number.isFinite(breakdownVuelto) ? -breakdownVuelto : Number.NaN;

  // Recalculate total from breakdown and sync to cashReceived (EN LA MONEDA
  // DEL BILLETE — el importe recibido del contrato del checkout es nativo de
  // receivedCurrency; el desglose es su representación por denominaciones).
  const syncCashFromBreakdown = (newBreakdown: Record<string, number>, currency: PosCurrency) => {
    const newTotal = breakdownTotalFor(newBreakdown, denomsByCurrency[currency]);
    setCashReceived(newTotal > 0 ? newTotal.toFixed(2) : "");
  };

  const updateBreakdown = (denomValue: number, delta: number) => {
    setExactoNotAvailable(false);
    setCashBreakdownByCurrency(prev => {
      const next = { ...prev };
      const curBd = { ...(next[receivedCurrency] || {}) };
      const key = String(denomValue);
      const current = curBd[key] || 0;
      const newVal = Math.max(0, current + delta);
      if (newVal > 0) curBd[key] = newVal;
      else delete curBd[key];
      next[receivedCurrency] = curBd;
      syncCashFromBreakdown(curBd, receivedCurrency === 'USD' ? 'USD' : 'CUP');
      return next;
    });
  };

  const setBreakdownQty = (denomValue: number, qty: number) => {
    setExactoNotAvailable(false);
    setCashBreakdownByCurrency(prev => {
      const next = { ...prev };
      const curBd = { ...(next[receivedCurrency] || {}) };
      const key = String(denomValue);
      const val = Math.max(0, Math.floor(qty));
      if (val > 0) curBd[key] = val;
      else delete curBd[key];
      next[receivedCurrency] = curBd;
      syncCashFromBreakdown(curBd, receivedCurrency === 'USD' ? 'USD' : 'CUP');
      return next;
    });
  };

  // Limpia SOLO el desglose de la moneda activa (la otra queda intacta).
  const clearBreakdown = () => {
    setExactoNotAvailable(false);
    setCashBreakdownByCurrency(prev => ({ ...prev, [receivedCurrency]: {} }));
    setCashReceived("");
  };

  // FIX-EXACTO: algoritmo greedy para descomponer un importe en denominaciones
  // Prioriza denominaciones mayores primero. Trabaja en CENTAVOS (a prueba de
  // coma flotante con 0,10/0,05/0,01 USD) y usa SOLO las denominaciones ACTIVAS
  // de la MONEDA SELECCIONADA (jamás una lista global de CUP).
  // Si el importe NO puede representarse exactamente con las denominaciones
  // disponibles (ej. $3000.50 con denominación mínima $1), NO se redondea hacia
  // arriba ni se genera un vuelto artificial. Se detecta y se notifica al usuario.
  const [exactoNotAvailable, setExactoNotAvailable] = useState(false);
  const exactoBreakdown = () => {
    if (!Number.isFinite(expectedCashInReceivedCurrency) || expectedCashInReceivedCurrency <= 0) return;
    const { breakdown: newBd, total: breakdownSum, exact } = exactBreakdownFor(
      expectedCashInReceivedCurrency,
      receivedDenoms,
    );
    // Verificar si la representacion es exacta
    if (!exact) {
      // No se puede representar exactamente con las denominaciones disponibles
      setExactoNotAvailable(true);
      // Aun asi se setea el desglose greedy (sin redondear hacia arriba) para que
      // el cajero vea la aproximacion mas cercana y pueda ajustar manualmente
      setCashBreakdownByCurrency(prev => ({ ...prev, [receivedCurrency]: newBd }));
      setCashReceived(breakdownSum > 0 ? breakdownSum.toFixed(2) : "");
      return;
    }
    // Representacion exacta disponible
    setExactoNotAvailable(false);
    setCashBreakdownByCurrency(prev => ({ ...prev, [receivedCurrency]: newBd }));
    setCashReceived(breakdownSum > 0 ? breakdownSum.toFixed(2) : "");
  };

  const handleConfirmCheckout = () => {
    setShowCheckoutConfirm(false);
    // MEJORA 3.2: la modalidad viaja al checkout (cuenta por cobrar →
    // create_sale_v2 p_transfer_pending; la deuda nace ligada a la venta).
    // MISIÓN IMPRESIÓN TÉRMICA: se reenvía el vuelto que ESTE panel calcula
    // (cashReceivedNum - totalCashCup, línea 167) — cero aritmética nueva;
    // el recibo imprime «Efectivo recibido» y «Cambio» solo si aplica.
    // MISIÓN CAJA v2.24.0 (D6): la liquidación (recibido/vuelto por moneda)
    // viaja en el contexto → usePOSCheckout la incluye en el payload del RPC.
    const receiptContext =
      cashReceivedNum > 0
        ? {
            cashReceived: cashReceivedNum,
            change: change >= 0 ? change : undefined,
            changeCurrency,
            changeUsd: changeCurrency === "USD" ? (settlement?.settlement?.change_given_usd ?? undefined) : undefined,
            settlement: settlement?.settlement ?? undefined,
            // CP-LOG-UNIFICATION-001 (§5.2): nota general de la venta.
            saleNotes: saleNotes.trim() || null,
            // MEJORA 3.2: transferencia pendiente → cuenta por cobrar.
            transferPending,
          }
        : (saleNotes.trim()
            ? { saleNotes: saleNotes.trim(), transferPending }
            : (transferPending ? { transferPending } : null));
    onCheckout(
      derivedPaymentMethod,
      discount && discount.value > 0 ? discount : null,
      receiptContext,
    );
  };

  // ── AUTO-DETECT PAYMENT METHOD ──
  // Derives the payment method from actual payment data, not from manual selection.
  // Rules:
  //   1. If items have per-product payment overrides → collect methods used
  //      - 1 method → that method
  //      - 2+ methods → 'mixed'
  //   2. If no overrides → 'cash' (default — most common, supports denomination breakdown)
  //   3. If cashReceived > 0 from breakdown → still 'cash'
  // The derived method is used for both display and checkout.
  // CP-POS-REDESIGN-PER-ITEM-PAYMENTS-001 (FASE 2): lógica EXTRAÍDA a
  // derive-payment-method.ts y compartida con Cajero Express — mismo
  // contrato, cero duplicación.
  const derivedPaymentMethod: PaymentMethod = deriveCartPaymentMethod(useCartStore.getState().items);

  // ── MISIÓN CAJA v2.24.0 (D6): liquidación del cobro (vuelto multimoneda) ──
  // Identidad canónica revalidada por el RPC: (recibido − vuelto) = cash de la
  // venta ±0.01. La tasa USD se propone con la hidratada del POS y el servidor
  // la fija con la suya (jerarquía tienda → BCC → Diviza informal — sin tasas
  // ocultas).
  // Solo cobro simple en efectivo (v1 de la liquidación); mixto mantiene el
  // flujo previo (el RPC acepta liquidación parcial por diseño).
  const changeDueUsd = change > 0 && usdRate > 1 ? Math.round((change / usdRate) * 100) / 100 : null;
  const changeUsdNum = parseFloat(changeUsdOverride) || 0;
  // REVISIÓN FINAL v2.24.1: sin anotación amplia de `error?: string` — se
  // infiere SettlementError para que el title del botón pueda traducirlo.
  const settlement = derivedPaymentMethod !== "cash" || cashReceivedNum <= 0
    ? null
    : buildCashSettlement({
          // MISIÓN MULTIMONEDA (2026-10-23): el billete físico se registra en SU
          // moneda (cash_received_usd: 10 / cash_received_cup: 8.000) — el libro
          // por moneda refleja el movimiento real del cajón y el servidor
          // revalida la identidad canónica con su tasa autoritativa.
          receivedByCurrency: receivedCurrency === "USD"
            ? { USD: cashReceivedNum }
            : { CUP: cashReceivedNum },
          cashAmountCup: expectedTotal,
          usdRate,
          changeCurrency,
          changeAmountNative: changeCurrency === "USD"
            ? (changeUsdOverride === "" ? (changeDueUsd ?? 0) : changeUsdNum)
            : undefined,
        });
  const settlementError = settlement?.error ?? null;

  // ── REVISIÓN FINAL v2.24.1 (F4): bloqueo preventivo del vuelto NO registrable ──
  // Un cobro cuyo importe recibido excede el total debido exige entregar vuelto
  // físico. Sin liquidación (mixto siempre, o cobro simple con incidencias),
  // ese vuelto no queda registrado en ninguna moneda y el libro sobreestima el
  // efectivo disponible. El servidor lo rechaza (ERR_OVERPAYMENT_UNREGISTERED_
  // CHANGE); aquí se bloquea ANTES con mensaje comprensible y alternativas.
  // Cobros exactos y el faltante documentado siguen funcionando igual.
  const noSettlementOverpay = (() => {
    if (settlement) return false; // cobro simple con liquidación: identidad RPC
    const st = useCartStore.getState();
    const its = st.items;
    if (!its.length) return false;
    const received = its.reduce((s, i) => s + (st.getItemPaidCup ? st.getItemPaidCup(i) : 0), 0);
    return received - st.getExpectedTotalCup() > 0.01;
  })();
  // CP-LOG-UNIFICATION-001 (§5.1): TODA fila de transferencia (transfer o
  // Transf. Exterior) con importe > 0 debe llevar SU número de operación.
  // Bloquea la confirmación con mensaje accionable (la referencia se persiste
  // por pago en payment_transactions.reference — es parte del comprobante).
  // MEJORA 3.2: con «Crear cuenta por cobrar» el N.º de operación NO existe
  // todavía (transferencia pendiente) — no se exige (el RPC revalida igual).
  const missingTransferReferences = (() => {
    if (transferPending) return false;
    const its = useCartStore.getState().items;
    return its.some(i =>
      (i.payments || []).some(p =>
        (p.method === 'transfer' || p.method === 'external_transfer' || (p as any).method === 'zelle')
        && (p.amount || 0) > 0
        && !(p.reference || '').trim(),
      ),
    );
  })();
  // MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001 (FASE 2/3):
  // la venta incluye transferencia → identidad del pagador OBLIGATORIA
  // (nombre + carné + teléfono, espacios como único contenido = vacío).
  // MISMA regla que Cajero Express (transferDataOk) — FASE 3.
  const saleHasTransfer = (() => {
    const its = useCartStore.getState().items;
    return its.some(i =>
      (i.payments || []).some(p =>
        (p.method === 'transfer' || p.method === 'external_transfer' || (p as any).method === 'zelle')
        && (p.amount || 0) > 0,
      ),
    );
  })();
  const missingTransferIdentity = saleHasTransfer && (
    !(customerName || '').trim()
    || !(customerCi || '').trim()
    || !(customerPhone || '').trim()
  );
  const confirmBlocked = Boolean(settlementError) || noSettlementOverpay || missingTransferReferences || missingTransferIdentity;

  // Auto-sync store's selectedPayment with derived method (for backward compat with usePOSCheckout)
  // This ensures the store always reflects the real payment state.
  if (selectedPayment !== derivedPaymentMethod) {
    onSetSelectedPayment(derivedPaymentMethod);
  }

  return (
    <div className="flex flex-col">
      {/* POS-3a-v3: Botón oculto que el CTA externo del POSCart puede disparar
          vía document.querySelector('#pos-checkout-cta').click().
          Esto permite que el botón COBRAR gigante esté siempre visible abajo
          sin importar el tab activo, pero el modal de confirmación viva aquí. */}
      <button
        id="pos-checkout-cta"
        type="button"
        onClick={() => setShowCheckoutConfirm(true)}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {/* ── TOTAL (lo primero, gigante) ────────────────────────────── */}
      <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-4 bg-gradient-to-br from-primary/5 to-transparent border-b border-border/50">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[10px] sm:text-xs font-black uppercase text-muted-foreground tracking-widest">
            Total a cobrar
          </span>
          {/* FIX-CONSISTENCY (2026-07-10): usar getExpectedTotalCup() que considera
              recargos/descuentos por método. Antes usaba getTotalCup() que restaba un
              descuento global fantasma y NO aplicaba los +5% del recargo del item. */}
          <span className="text-[clamp(1.75rem,7vw,2.5rem)] font-black text-primary tracking-tighter leading-none tabular-nums">
            {formatCurrency(useCartStore.getState().getExpectedTotalCup())}
          </span>
        </div>
        {/* FIX-MULTI-MONEDA: desglose por moneda si hay items en diferentes monedas */}
        {(() => {
          const items = useCartStore.getState().items;
          const byCurrency: Record<string, number> = {};
          items.forEach(item => {
            const c = item.currency || 'CUP';
            byCurrency[c] = (byCurrency[c] || 0) + (item.subtotal || 0);
          });
          const currencies = Object.keys(byCurrency);
          if (currencies.length <= 1) return null;
          return (
            <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold">
              {currencies.map(c => (
                <span key={c} className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                  {c}: {formatCurrency(byCurrency[c])}
                </span>
              ))}
              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                Total CUP: {formatCurrency(useCartStore.getState().getExpectedTotalCup())}
              </span>
            </div>
          );
        })()}
        {/* Desglose compacto:
            Subt. = base sin ajustes (getSubtotalCup)
            Ajustes = diferencia entre Total y Subt (positivo=recargo, negativo=descuento)
            Imp. = impuestos (si los hay) */}
        {(() => {
          const subtotalCup = useCartStore.getState().getSubtotalCup();
          const expectedTotal = useCartStore.getState().getExpectedTotalCup();
          const adjustments = Number((expectedTotal - subtotalCup).toFixed(2));
          const tax = taxAmount;
          return (
            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              <span>Subt. {formatCurrency(subtotalCup)} CUP</span>
              {adjustments !== 0 && (
                <span className={adjustments > 0 ? "text-amber-500" : "text-destructive"}>
                  {adjustments > 0 ? '+' : '−'}{formatCurrency(Math.abs(adjustments))}
                </span>
              )}
              {tax > 0 && <span>Imp. {formatCurrency(tax)}</span>}
            </div>
          );
        })()}
      </div>

      {/* ── FECHA DE VENTA (MISIÓN FECHA OPERATIVA 2026-10-17) ──
          Fecha económica seleccionable junto a la información operativa del
          carrito. min = fecha MAX de la tienda (forward-only per-store);
          max = hoy (Habana). El valor viaja al servidor al confirmar el
          carrito y se propaga a venta, pagos, movimientos e informes. */}
      <div className="px-4 sm:px-6 py-3 border-b border-border/50 bg-muted/10">
        <POSOperationDateSection inputId="pos-date-checkout" />
      </div>

      {/* ── MÉTODO DE PAGO (INFORMATIVO — auto-detectado) ─────────
          No es un selector. El método se deriva automáticamente de los pagos
          registrados en los items del carrito.
          - Sin pagos manuales → 'cash' (default)
          - 1 método → ese método
          - 2+ métodos → 'mixed' */}
      <div className="px-4 sm:px-6 py-2 border-b border-border/50">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] sm:text-xs font-black uppercase text-muted-foreground tracking-widest">
            Método de pago
          </span>
          <div className="flex items-center gap-1.5">
            {(() => {
              const Icon = getPaymentIcon(derivedPaymentMethod);
              const color = getPaymentColor(derivedPaymentMethod);
              const label = getPaymentLabelUnified(derivedPaymentMethod);
              return (
                <>
                  <Icon className={cn("w-3.5 h-3.5", color)} />
                  <span className={cn("text-xs font-black", color)}>{label}</span>
                  {derivedPaymentMethod === 'mixed' && (
                    <span className="text-[9px] font-bold text-muted-foreground uppercase ml-1">
                      ({useCartStore.getState().isPaymentModeByProduct() ? 'por producto' : 'global'})
                    </span>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* ── EFECTIVO RECIBIDO + VUELTO (ACCORDION) ─────────────────
          FIX-ACCORDION: contraído por defecto. Muestra total recibido y a cobrar
          en el header. Al expandir, muestra desglose por denominaciones. */}
      {(() => {
        const items = useCartStore.getState().items;
        const hasCash = items.some(i =>
          (i.payments && i.payments.some(p => p.method === 'cash' && p.amount > 0))
          || (!i.payments && (i.cash_paid || 0) > 0)
        );
        if (!hasCash) return null;

        return (
        <div className="px-4 sm:px-6 border-b border-border/50 bg-success/5">
          {/* ── ACCORDION HEADER (always visible) ── */}
          <button
            type="button"
            onClick={() => setCashAccordionOpen(prev => !prev)}
            className="w-full flex items-center justify-between gap-2 py-2"
            aria-expanded={cashAccordionOpen}
            aria-controls="cash-breakdown-content"
          >
            <div className="flex items-center gap-1.5">
              {cashAccordionOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-success" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-success" />
              )}
              <DollarSign className="w-3.5 h-3.5 text-success" />
              <span className="text-[10px] font-black uppercase text-success tracking-widest">
                Efectivo{receivedCurrency === 'USD' ? ' USD' : ''}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {/* Always show total recibido + a cobrar in header */}
              <div className="text-right">
                <span className="text-[9px] font-bold uppercase text-muted-foreground">Recibido:</span>
                <span className="ml-1 text-[11px] font-black text-success tabular-nums">
                  {cashReceivedNum > 0 && Number.isFinite(receivedCupEquivalent)
                    ? formatCurrency(receivedCupEquivalent)
                    : formatCurrency(breakdownTotal, receivedCurrency)}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[9px] font-bold uppercase text-muted-foreground">A cobrar:</span>
                <span className="ml-1 text-[11px] font-black tabular-nums">{formatCurrency(totalCashCup)}</span>
              </div>
              {/* Vuelto/Faltante badge in header when total > 0 (en la moneda
                  del desglose activo — MISIÓN POS DENOMINACIONES) */}
              {breakdownTotal > 0 && Number.isFinite(breakdownVuelto) && (
                <div className="text-right">
                  {breakdownVuelto >= 0 ? (
                    <>
                      <span className="text-[9px] font-bold uppercase text-muted-foreground">Sobrante:</span>
                      <span className="ml-1 text-[11px] font-black text-success tabular-nums">{formatCurrency(breakdownVuelto, receivedCurrency)} {receivedCurrency}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-[9px] font-bold uppercase text-destructive">Faltante:</span>
                      <span className="ml-1 text-[11px] font-black text-destructive tabular-nums">{formatCurrency(breakdownFaltante, receivedCurrency)} {receivedCurrency}</span>
                    </>
                  )}
                </div>
              )}
            </div>
          </button>

          {/* ── ACCORDION CONTENT (collapsible) ── */}
          {cashAccordionOpen && (
            <div id="cash-breakdown-content" className="pb-2 space-y-1.5">
              {/* ── MISIÓN MULTIMONEDA (2026-10-23): MONEDA DEL BILLETE RECIBIDO +
                  IMPORTE MANUAL. El cliente puede entregar USD físicos (billete
                  $10) aunque la venta se liquide en su canónico CUP. La
                  liquidación D6 registra el físico por moneda (cash_received_usd)
                  y el servidor revalida la identidad con su tasa autoritativa. */}
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[10px] font-black uppercase text-muted-foreground">
                  Billete recibido
                </span>
                <div className="flex items-center rounded-lg border border-border overflow-hidden" role="group" aria-label="Moneda del billete recibido">
                  {(['CUP', 'USD'] as const).map(cur => (
                    <button
                      key={cur}
                      type="button"
                      // MISIÓN POS DENOMINACIONES: cambiar de moneda NO altera los
                      // datos, opciones activas ni cantidades de la otra — solo
                      // cambia la moneda interpretada del importe recibido. Si la
                      // moneda destino ya tiene desglose, el importe se re-deriva
                      // de ESE desglose (nativo); si no, queda vacío para entrada
                      // manual. El desglose de la moneda anterior se conserva.
                      onClick={() => {
                        if (receivedCurrency === cur) return;
                        setReceivedCurrency(cur);
                        setExactoNotAvailable(false);
                        const targetBd = cashBreakdownByCurrency[cur] || {};
                        const targetTotal = breakdownTotalFor(targetBd, denomsByCurrency[cur]);
                        setCashReceived(targetTotal > 0 ? targetTotal.toFixed(2) : "");
                      }}
                      aria-pressed={receivedCurrency === cur}
                      className={cn(
                        'px-2.5 py-1 text-[10px] font-black uppercase transition-colors',
                        receivedCurrency === cur ? 'bg-success text-white' : 'hover:bg-muted',
                        cur === 'USD' && 'border-l border-border',
                      )}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 px-1">
                <input
                  id="pos-cash-received-input"
                  type="number"
                  min={0}
                  step={0.01}
                  inputMode="decimal"
                  value={cashReceived}
                  onChange={e => { setCashReceived(e.target.value); setExactoNotAvailable(false); }}
                  placeholder="0.00"
                  className="w-28 px-2 py-1.5 rounded-lg border border-border bg-background text-sm font-mono font-bold text-right tabular-nums"
                  aria-label={`Importe recibido en ${receivedCurrency}`}
                />
                <span className="text-[11px] font-black text-success uppercase">{receivedCurrency}</span>
                {receivedCurrency === 'USD' && cashReceivedNum > 0 && (
                  <span className="text-[10px] font-bold text-muted-foreground">
                    ≈ {Number.isFinite(receivedCupEquivalent) ? formatCurrency(receivedCupEquivalent) : '—'} CUP (tasa POS {usdRate > 1 ? usdRate.toFixed(2) : 'no válida'})
                  </span>
                )}
              </div>

              {/* Denomination breakdown — inline grid.
                  MISIÓN POS DENOMINACIONES (2026-10-26): el desglose físico por
                  billetes funciona para CUP y USD — cada moneda con SUS
                  denominaciones activas y SUS cantidades (independencia total;
                  el importe manual sigue disponible en ambas). */}
              {activeDenoms.length > 0 && (
              <>
              <div className="flex items-center gap-1.5 px-1">
                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">
                  Desglose {receivedCurrency}
                </span>
                <span className="text-[9px] font-bold text-muted-foreground/70">
                  (denominaciones de {receivedCurrency})
                </span>
              </div>
              <div className="space-y-1 max-h-[200px] overflow-y-auto no-scrollbar">
                {activeDenoms.map(d => {
                  const denomKey = String(d.value);
                  const count = receivedBreakdown[denomKey] || 0;
                  const importe = d.value * count;
                  return (
                    <div key={d.value} className="flex items-center gap-1.5">
                      {/* Tap denomination label to increment */}
                      <button
                        type="button"
                        onClick={() => updateBreakdown(d.value, 1)}
                        className={cn(
                          "w-14 h-8 rounded-lg text-[10px] font-black flex items-center justify-center shrink-0 transition-all active:scale-95",
                          count > 0
                            ? "bg-success text-white"
                            : "bg-success/10 text-success border border-success/20 hover:bg-success/20"
                        )}
                        aria-label={`Agregar ${receivedCurrency === 'USD' ? 'billete/moneda' : 'billete'} de ${d.label} ${receivedCurrency}`}
                      >
                        {d.label}
                      </button>
                      {/* Decrement button */}
                      <button
                        type="button"
                        onClick={() => updateBreakdown(d.value, -1)}
                        disabled={count === 0}
                        className="w-6 h-8 rounded bg-muted/50 flex items-center justify-center shrink-0 disabled:opacity-30"
                        aria-label={`Quitar ${receivedCurrency === 'USD' ? 'billete/moneda' : 'billete'} de ${d.label} ${receivedCurrency}`}
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      {/* Quantity (editable) */}
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={count || ''}
                        onChange={(e) => setBreakdownQty(d.value, parseInt(e.target.value) || 0)}
                        className="w-10 h-8 bg-background border border-border/50 rounded text-[11px] font-bold text-center tabular-nums outline-none focus:border-success"
                        placeholder="0"
                        aria-label={`Cantidad de ${d.label} ${receivedCurrency}`}
                      />
                      {/* Increment button */}
                      <button
                        type="button"
                        onClick={() => updateBreakdown(d.value, 1)}
                        className="w-6 h-8 rounded bg-muted/50 flex items-center justify-center shrink-0"
                        aria-label={`Agregar ${d.label} ${receivedCurrency}`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      {/* Importe (en la moneda del desglose) */}
                      <span className="flex-1 text-[10px] font-bold text-muted-foreground text-right tabular-nums">
                        {count > 0 ? `= ${formatCurrency(importe, receivedCurrency)}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Totals (en la moneda activa; el equivalente CUP canónico se
                  muestra como dato secundario identificado — nunca se suman
                  valores nativos de CUP y USD) */}
              <div className="pt-1.5 border-t border-border/30 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-muted-foreground">Total contado:</span>
                  <span className="text-sm font-black text-success tabular-nums">{formatCurrency(breakdownTotal, receivedCurrency)} {receivedCurrency}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-muted-foreground">A cobrar (efectivo):</span>
                  <span className="text-[10px] font-bold tabular-nums">
                    {Number.isFinite(expectedCashInReceivedCurrency)
                      ? <>{formatCurrency(expectedCashInReceivedCurrency, receivedCurrency)} {receivedCurrency}</>
                      : <>— (tasa POS no válida)</>}
                  </span>
                </div>
                {receivedCurrency === 'USD' && Number.isFinite(expectedCashInReceivedCurrency) && (
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-bold text-muted-foreground/70">Equivalente canónico:</span>
                    <span className="text-[9px] font-bold text-muted-foreground/70 tabular-nums">{formatCurrency(totalCashCup)} CUP</span>
                  </div>
                )}
                {breakdownTotal > 0 && Number.isFinite(breakdownVuelto) && (
                  <div className="flex items-center justify-between">
                    {breakdownVuelto >= 0 ? (
                      <>
                        <span className="text-[11px] font-black text-success">Sobrante:</span>
                        <span className="text-[11px] font-black text-success tabular-nums">{formatCurrency(breakdownVuelto, receivedCurrency)} {receivedCurrency}</span>
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] font-black text-destructive">Faltante:</span>
                        <span className="text-[11px] font-black text-destructive tabular-nums">{formatCurrency(breakdownFaltante, receivedCurrency)} {receivedCurrency}</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Action buttons */}
              <div className="flex gap-1 mt-1.5">
                <button type="button" onClick={clearBreakdown}
                  className="flex-1 min-h-[28px] rounded bg-muted/50 text-muted-foreground text-[9px] font-black uppercase hover:bg-muted flex items-center justify-center gap-1"
                  aria-label={`Limpiar desglose de ${receivedCurrency}`}>
                  <RotateCcw className="w-3 h-3" /> Limpiar
                </button>
                <button type="button" onClick={exactoBreakdown}
                  disabled={!Number.isFinite(expectedCashInReceivedCurrency) || expectedCashInReceivedCurrency <= 0}
                  title={Number.isFinite(expectedCashInReceivedCurrency) ? `Descomponer ${formatCurrency(expectedCashInReceivedCurrency, receivedCurrency)} ${receivedCurrency} en denominaciones activas` : 'Tasa POS no válida'}
                  className="flex-1 min-h-[28px] rounded bg-success text-white text-[9px] font-black uppercase hover:opacity-90 disabled:opacity-50">
                  Exacto
                </button>
                <button type="button" onClick={() => { setBreakdownCurrency(receivedCurrency); setBreakdownTab('count'); setShowCashBreakdown(true); }}
                  className="flex-1 min-h-[28px] rounded bg-success/20 text-success border border-success/30 text-[9px] font-black uppercase hover:bg-success/30"
                  aria-label="Abrir desglose y configuración de denominaciones">
                  Billetes/Config
                </button>
              </div>
              {exactoNotAvailable && (
                <div className="mt-1 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-[9px] font-bold text-amber-600 dark:text-amber-400" role="alert">
                  ⚠ Exacto no disponible para este importe con las denominaciones activas de {receivedCurrency}. Ajuste manualmente.
                </div>
              )}
              </>
              )}

            </div>
          )}

          {/* Hidden input for backward compat (cashReceived is still the source of truth) */}
          <input type="hidden" id="pos-cash-received" value={cashReceived} />
        </div>
        );
      })()}

      {/* ── CONSOLIDADO POR MONEDA + ESTADO DE CUADRE (read-only) ────
          FIX-LAYOUT (2026-07-10): añadir al lado del consolidado un badge
          que indique si los pagos cuadran con el total esperado.
          Estados: ✓ Cuadrado / Sobrepago $X / Falta $X */}
      {(() => {
        const cartStore = useCartStore.getState();
        const consolidated = cartStore.getConsolidatedPayments();
        const currencies = Object.keys(consolidated).sort();
        if (currencies.length === 0) return null;

        // Calcular total pagado en CUP y total esperado
        const totalPaidCup = cartStore.items.reduce((s, i) => s + cartStore.getItemPaidCup(i), 0);
        const expectedTotal = cartStore.getExpectedTotalCup();
        const diff = Number((totalPaidCup - expectedTotal).toFixed(2));
        const isBalanced = Math.abs(diff) <= 0.01;

        // Determinar label del ajuste activo (ej: "+5%")
        // FIX-PAYMENT-ROWS: buscar en payments[] primero, fallback a legacy
        let adjLabel = '';
        for (const item of cartStore.items) {
          if (item.payments && item.payments.length > 0) {
            for (const p of item.payments) {
              if (p.amount > 0 && p.discount_type && p.discount_value) {
                adjLabel = ` (${p.discount_value > 0 ? '+' : ''}${p.discount_value}${p.discount_type === 'percentage' ? '%' : ''})`;
                break;
              }
            }
            if (adjLabel) break;
          } else {
            if (item.cash_paid > 0 && item.cash_discount_type && item.cash_discount_value) {
              adjLabel = ` (${item.cash_discount_value > 0 ? '+' : ''}${item.cash_discount_value}${item.cash_discount_type === 'percentage' ? '%' : ''})`;
              break;
            }
            if (item.transfer_paid > 0 && item.transfer_discount_type && item.transfer_discount_value) {
              adjLabel = ` (${item.transfer_discount_value > 0 ? '+' : ''}${item.transfer_discount_value}${item.transfer_discount_type === 'percentage' ? '%' : ''})`;
              break;
            }
            if (item.zelle_paid > 0 && item.zelle_discount_type && item.zelle_discount_value) {
              adjLabel = ` (${item.zelle_discount_value > 0 ? '+' : ''}${item.zelle_discount_value}${item.zelle_discount_type === 'percentage' ? '%' : ''})`;
              break;
            }
          }
        }

        return (
          <div className="px-4 sm:px-6 py-2 border-b border-border/50 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] uppercase text-muted-foreground font-black">Consolidado por moneda:</span>
              {/* Badge de cuadre */}
              <div className="flex flex-col items-end gap-0.5">
                <span className="text-[9px] font-bold text-muted-foreground">
                  Esperado: {formatCurrency(expectedTotal)} CUP{adjLabel}
                </span>
                {isBalanced ? (
                  <span className="text-[10px] font-black text-emerald-500 flex items-center gap-0.5">
                    <Check className="w-3 h-3" /> Cuadrado
                  </span>
                ) : diff > 0 ? (
                  <span className="text-[10px] font-black text-amber-500 flex items-center gap-0.5">
                    <TrendingUp className="w-3 h-3" /> Sobrepago: {formatCurrency(diff)} CUP
                  </span>
                ) : (
                  <span className="text-[10px] font-black text-destructive flex items-center gap-0.5">
                    <TrendingDown className="w-3 h-3" /> Falta: {formatCurrency(Math.abs(diff))} CUP
                  </span>
                )}
              </div>
            </div>
            {currencies.map(cur => {
              const c = consolidated[cur];
              return (
                <div key={cur} className="flex items-center gap-2 text-[10px] font-bold pl-2">
                  <span className="text-muted-foreground w-8">{cur}</span>
                  {c.cash > 0 && <span className="text-success">💵{c.cash.toFixed(2)}</span>}
                  {c.transfer > 0 && <span className="text-primary">📱{c.transfer.toFixed(2)}</span>}
                  {c.zelle > 0 && <span className="text-primary" title="Transf. Exterior">💳{c.zelle.toFixed(2)}</span>}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ── MISIÓN CAJA v2.24.0 (D6): LIQUIDACIÓN DEL COBRO — vuelto multimoneda ──
          Escenario de la misión (§8): el cliente paga en CUP y recibe el vuelto
          en USD. La identidad canónica la revalida el servidor con la tasa
          autoritativa; aquí se propone con la tasa hidratada del POS. */}
      {derivedPaymentMethod === 'cash' && cashReceivedNum > 0 && change > 0 && (
        <div className="mx-3 my-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
              Vuelto a entregar
            </span>
            <div className="flex items-center rounded-lg border border-border overflow-hidden" role="group" aria-label="Moneda del vuelto">
              {(['CUP', 'USD'] as const).map(cur => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => { setChangeCurrency(cur); setChangeUsdOverride(""); }}
                  aria-pressed={changeCurrency === cur}
                  className={cn(
                    'px-2.5 py-1 text-[10px] font-black uppercase transition-colors',
                    changeCurrency === cur ? 'bg-emerald-500 text-white' : 'hover:bg-muted',
                    cur === 'USD' && 'border-l border-border',
                  )}
                >
                  {cur}
                </button>
              ))}
            </div>
          </div>
          {changeCurrency === 'CUP' ? (
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              Vuelto en CUP: <span className="font-black text-foreground">{formatCurrency(change)}</span> — queda registrado enlazado a la venta (
              {receivedCurrency === 'USD'
                ? <>recibido ${cashReceivedNum.toFixed(2)} USD ≈ {formatCurrency(receivedCupEquivalent)} CUP</>
                : <>recibido {formatCurrency(cashReceivedNum)} CUP</>}
              {' '}− vuelto = efectivo de la venta).
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <label htmlFor="change-usd" className="text-[10px] font-black uppercase text-muted-foreground whitespace-nowrap">
                  Importe USD
                </label>
                <input
                  id="change-usd"
                  type="number"
                  min={0}
                  step={0.01}
                  inputMode="decimal"
                  value={changeUsdOverride === "" && changeDueUsd != null ? String(changeDueUsd) : changeUsdOverride}
                  onChange={e => setChangeUsdOverride(e.target.value)}
                  className="w-28 px-2 py-1 rounded-lg border border-border bg-background text-sm font-mono font-bold"
                  aria-label="Importe del vuelto en USD"
                />
                <span className="text-[10px] text-muted-foreground">
                  sugerido: {changeDueUsd != null ? `$${changeDueUsd.toFixed(2)}` : '—'} (tasa POS {usdRate > 1 ? usdRate.toFixed(2) : '—'})
                </span>
              </div>
              {settlementError === 'ERR_CHANGE_EXCEEDS_DUE' && (
                <p role="alert" className="text-[10px] font-bold text-destructive">
                  {settlementErrorMessage('ERR_CHANGE_EXCEEDS_DUE')}
                </p>
              )}
              {settlementError === 'ERR_RATE_INVALID' && (
                <p role="alert" className="text-[10px] font-bold text-destructive">
                  {settlementErrorMessage('ERR_RATE_INVALID')}
                </p>
              )}
              {!settlementError && (
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  El cajón USD baja {`$${(settlement?.settlement?.change_given_usd ?? 0).toFixed(2)}`} y el CUP conserva todo lo recibido — la identidad (recibido − vuelto) la revalida el servidor con la tasa autoritativa.
                </p>
              )}
            </div>
          )}
          {settlementError === 'ERR_UNDERPAID' && (
            <p role="alert" className="text-[10px] font-bold text-destructive">{settlementErrorMessage('ERR_UNDERPAID')}</p>
          )}
        </div>
      )}

      {/* ── DESCUENTO + RECARGO (read-only, lado a lado) ───────────
          FIX-LAYOUT (2026-07-10): unir Descuento y Recargo en una sola
          fila con 2 columnas para ahorrar espacio vertical.
          FIX-PAYMENT-ROWS (2026-07-10): ahora itera sobre payments[]
          para soportar múltiples filas del mismo método. */}
      {(() => {
        const items = useCartStore.getState().items;
        // Construir lista plana de ajustes: {itemName, methodIcon, method, value, type, isDiscount}
        // CP-FIN-004: método canónico del exterior (+ heredado por datos persistidos).
        type Adj = { itemKey: string; itemName: string; method: 'cash' | 'transfer' | 'external_transfer' | 'zelle'; value: number; dtype: 'percentage' | 'fixed' };
        const discounts: Adj[] = [];
        const surcharges: Adj[] = [];
        for (const item of items) {
          // FIX-PAYMENT-ROWS: iterar payments[]
          if (item.payments && item.payments.length > 0) {
            for (const p of item.payments) {
              if (p.discount_type && p.discount_value) {
                const adj: Adj = {
                  itemKey: `${item.product_id}-${p.id}`,
                  itemName: item.product.name,
                  method: p.method,
                  value: p.discount_value,
                  dtype: p.discount_type,
                };
                if (p.discount_value < 0) discounts.push(adj);
                else if (p.discount_value > 0) surcharges.push(adj);
              }
            }
          } else {
            // Fallback legacy
            if (item.cash_discount_type && item.cash_discount_value < 0) {
              discounts.push({ itemKey: `${item.product_id}-cash`, itemName: item.product.name, method: 'cash', value: item.cash_discount_value, dtype: item.cash_discount_type });
            }
            if (item.transfer_discount_type && item.transfer_discount_value < 0) {
              discounts.push({ itemKey: `${item.product_id}-transfer`, itemName: item.product.name, method: 'transfer', value: item.transfer_discount_value, dtype: item.transfer_discount_type });
            }
            if (item.zelle_discount_type && item.zelle_discount_value < 0) {
              discounts.push({ itemKey: `${item.product_id}-zelle`, itemName: item.product.name, method: 'zelle', value: item.zelle_discount_value, dtype: item.zelle_discount_type });
            }
            if (item.cash_discount_type && item.cash_discount_value > 0) {
              surcharges.push({ itemKey: `${item.product_id}-cash`, itemName: item.product.name, method: 'cash', value: item.cash_discount_value, dtype: item.cash_discount_type });
            }
            if (item.transfer_discount_type && item.transfer_discount_value > 0) {
              surcharges.push({ itemKey: `${item.product_id}-transfer`, itemName: item.product.name, method: 'transfer', value: item.transfer_discount_value, dtype: item.transfer_discount_type });
            }
            if (item.zelle_discount_type && item.zelle_discount_value > 0) {
              surcharges.push({ itemKey: `${item.product_id}-zelle`, itemName: item.product.name, method: 'zelle', value: item.zelle_discount_value, dtype: item.zelle_discount_type });
            }
          }
        }
        if (discounts.length === 0 && surcharges.length === 0) return null;

        const methodIcon = (m: string) => m === 'cash' ? '💵' : m === 'transfer' ? '📱' : '💳';
        const renderAdjustments = (list: Adj[], isDiscount: boolean) => {
          if (list.length === 0) {
            return <span className="text-[9px] text-muted-foreground/50 italic">—</span>;
          }
          return list.map(adj => (
            <div key={adj.itemKey} className="text-[9px] font-bold">
              <span className="text-muted-foreground">{adj.itemName}:</span>
              <span className={cn("ml-1", isDiscount ? "text-destructive" : "text-amber-500")}>
                {methodIcon(adj.method)} {isDiscount ? '' : '+'}{adj.value}{adj.dtype === 'percentage' ? '%' : ''}
              </span>
            </div>
          ));
        };

        return (
          <div className="px-4 sm:px-6 py-2 border-b border-border/50">
            <div className="grid grid-cols-2 gap-3">
              {/* Columna Descuento */}
              <div className="space-y-0.5">
                <div className="flex items-center gap-1 text-[10px] font-black">
                  <TrendingDown className="w-3 h-3 text-destructive" />
                  <span className="uppercase text-destructive">Descuento</span>
                </div>
                {renderAdjustments(discounts, true)}
              </div>
              {/* Columna Recargo */}
              <div className="space-y-0.5 border-l border-border/30 pl-3">
                <div className="flex items-center gap-1 text-[10px] font-black">
                  <TrendingUp className="w-3 h-3 text-amber-500" />
                  <span className="uppercase text-amber-500">Recargo</span>
                </div>
                {renderAdjustments(surcharges, false)}
              </div>
            </div>
          </div>
        );
      })()}

      {/* POS-3a-v3: El CTA "Cobrar" gigante se movió al POSCart externo (siempre visible abajo).
          Aquí solo conservamos el modal de confirmación, disparado por el botón oculto
          #pos-checkout-cta desde el CTA externo. */}

      {/* POS-3b audit P0.3: Modal accesible con focus trap + role=dialog.
          Antes era un raw <div> overlay sin ARIA ni focus management. */}
      <POSPortalModal
        open={showCheckoutConfirm}
        onClose={() => setShowCheckoutConfirm(false)}
        title="Confirmar Venta"
      >
        <div className="space-y-4">
          <div className="text-center">
            <p className="text-2xl font-black text-primary tabular-nums">
              {formatCurrency(expectedTotal)}
            </p>
            <p className="text-xs text-muted-foreground mt-2">
              {itemCount} {itemCount === 1 ? "producto" : "productos"} ·{" "}
              <strong className="text-foreground">{getPaymentLabelUnified(derivedPaymentMethod)}</strong>
            </p>
            {/* MISIÓN FECHA OPERATIVA: la fecha económica es visible ANTES de
                confirmar (misión §3/§8). Muestra la fecha elegida (o hoy). */}
            <p className="text-[11px] font-bold text-muted-foreground mt-1 flex items-center justify-center gap-1">
              <CalendarClock className="w-3 h-3" />
              Fecha de venta: <strong className="text-foreground">{format(new Date(saleDateValue + "T12:00:00"), "dd/MM/yyyy")}</strong>
              {saleDateValidation.valid ? null : (
                <span className="text-destructive"> (no válida)</span>
              )}
            </p>
            {derivedPaymentMethod === "cash" && cashReceivedNum > 0 && change >= 0 && (
              <p className="text-xs text-success mt-1 font-bold">
                Vuelto: {formatCurrency(change)}{changeCurrency === 'USD' && (settlement?.settlement?.change_given_usd ?? 0) > 0 ? ` (en $${(settlement?.settlement?.change_given_usd ?? 0).toFixed(2)} USD)` : ''}
              </p>
            )}
            {derivedPaymentMethod === "cash" && cashReceivedNum > 0 && change < 0 && (
              <p className="text-xs text-destructive mt-1 font-bold">
                Faltante: {formatCurrency(Math.abs(change))}
              </p>
            )}
            {/* REVISIÓN FINAL v2.24.1 (F4): bloqueo del vuelto NO registrable —
                mensaje comprensible + alternativas conservadas (desglose exacto
                o cobro simple con liquidación). El Confirm queda deshabilitado. */}
            {noSettlementOverpay && (
              <div role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-left">
                <p className="text-[11px] font-black text-destructive">
                  El importe recibido excede el total: el vuelto quedaría sin registrar
                </p>
                <p className="text-[10px] text-muted-foreground leading-relaxed mt-1">
                  {getPaymentLabelUnified(derivedPaymentMethod)} no permite registrar el vuelto físico por moneda. Ajusta el desglose a importes exactos, o cobra simple en efectivo indicando lo recibido para que el sistema liquide el vuelto. El faltante (pago insuficiente) sí puede documentarse como incidencia.
                </p>
              </div>
            )}
            {/* CP-LOG-UNIFICATION-001 (§5.1): aviso de referencias de
                transferencia pendientes — bloquea la confirmación hasta que
                cada pago por transferencia tenga SU número de operación. */}
            {missingTransferReferences && (
              <div role="alert" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left">
                <p className="text-[11px] font-black text-amber-600 dark:text-amber-400">
                  Falta el número de transferencia
                </p>
                <p className="text-[10px] text-muted-foreground leading-relaxed mt-1">
                  Cada pago por Transferencia (incl. Transf. Exterior) requiere su número de operación. Edita el pago en el carrito (pestaña Items) y completa la referencia — quedará vinculada a ese pago y a la venta.
                </p>
              </div>
            )}
            {/* MISIÓN COSTPRO-SALES-MODAL-INPUT-AND-TRANSFER-VALIDATION-001
                (FASE 2/3): identidad del pagador — OBLIGATORIA cuando la venta
                incluye transferencia. El campo vive EN este modal (no se
                cierra por validación fallida y los datos se conservan); los
                mensajes van junto a cada campo (TransferIdentityFields). */}
            {saleHasTransfer && (
              <div className="mt-3 text-left rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                <p className="text-[11px] font-black text-amber-600 dark:text-amber-400">
                  Datos de transferencia (obligatorios)
                </p>
                <p className="text-[10px] text-muted-foreground leading-relaxed mt-0.5 mb-2">
                  Esta venta incluye pago por transferencia: el nombre, el carné
                  de identidad y el teléfono de quien transfiere quedan
                  asociados a la venta y a sus pagos.
                </p>
                <TransferIdentityFields idPrefix="pos-cart-transfer" />
                {missingTransferIdentity && (
                  <p role="alert" className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-2">
                    Completa los tres datos para confirmar la venta.
                  </p>
                )}
              </div>
            )}
            {/* MEJORA 3.2: selector de modalidad de la transferencia (recibida
                vs cuenta por cobrar) — MISMA implementación que Cajero
                Express; solo cuando la venta incluye transferencia. */}
            {saleHasTransfer && (
              <TransferModeSelector
                pending={transferPending}
                onChange={setTransferPending}
                disabled={isProcessing}
              />
            )}
            {/* CP-LOG-UNIFICATION-001 (§5.2): nota general de la venta —
                observación opcional de toda la operación (cliente, entrega,
                aclaraciones del vendedor). Persiste con el documento. */}
            <div className="mt-3 text-left">
              <label htmlFor="pos-sale-notes" className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1">
                <StickyNote className="w-3 h-3" /> Nota
              </label>
              <textarea
                id="pos-sale-notes"
                value={saleNotes}
                onChange={(e) => setSaleNotes(e.target.value.slice(0, 1000))}
                rows={2}
                maxLength={1000}
                placeholder="Observación general de la venta (opcional): referencias de entrega, aclaraciones del cliente o del vendedor…"
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs resize-y focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <p className="text-[9px] text-muted-foreground mt-0.5">
                {saleNotes.length}/1000 · Se guarda con la venta y puede consultarse en su detalle
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowCheckoutConfirm(false)}
              className="flex-1 h-12 rounded-xl border border-border text-xs font-black uppercase tracking-widest hover:bg-muted transition-colors focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmCheckout}
              // REVISIÓN FINAL v2.24.1: bloquear la confirmación cuando la
              // liquidación del cobro es inválida (antes el error era solo
              // visual y la venta salía SIN liquidación → vuelto sin registro).
              // F4: también cuando lo recibido excede el total sin liquidación
              // (vuelto físico no registrable — el servidor lo rechazaría).
              disabled={isProcessing || !saleDateValidation.valid || confirmBlocked}
              title={noSettlementOverpay
                ? "El vuelto no sería registrable: ajusta el desglose o cobra simple en efectivo"
                : settlementError ? settlementErrorMessage(settlementError)
                : missingTransferIdentity ? "Completa nombre, carné de identidad y teléfono del pagador"
                : missingTransferReferences ? "Cada pago por transferencia requiere su número de operación"
                : (!saleDateValidation.valid ? saleDateValidation.error : undefined)}
              className="flex-1 h-12 rounded-xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest hover:opacity-90 transition-opacity disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {isProcessing ? "Procesando..." : "Confirmar"}
            </button>
          </div>
        </div>
      </POSPortalModal>

      {/* FIX-CASH-BREAKDOWN (2026-07-10): modal de desglose por billetes/monedas
          separado por moneda.
          MISIÓN POS DENOMINACIONES MULTIMONEDA (2026-10-26): tabs CUP y USD
          SIEMPRE disponibles (configuraciones independientes por moneda,
          incluso si el carrito solo tiene efectivo en una). La pestaña
          «Contar» usa las denominaciones activas de la moneda del tab; la
          pestaña «Configurar» gestiona el catálogo de ESA moneda (activar,
          añadir personalizadas, eliminar personalizadas, restaurar
          predeterminados) sin tocar la otra. NO incluye transfer ni zelle. */}
      <POSPortalModal
        open={showCashBreakdown}
        onClose={() => setShowCashBreakdown(false)}
        title="Efectivo Recibido"
      >
        <div className="space-y-3">
          {/* Tabs de moneda: CUP y USD siempre (independencia total) */}
          <div className="flex gap-1 bg-muted/20 p-0.5 rounded-lg" role="tablist" aria-label="Moneda del desglose">
            {(['CUP', 'USD'] as const).map(cur => {
              const curBd = cashBreakdownByCurrency[cur] || {};
              const curCounted = breakdownTotalFor(curBd, denomsByCurrency[cur]);
              return (
                <button
                  key={cur}
                  type="button"
                  role="tab"
                  aria-selected={breakdownCurrency === cur}
                  onClick={() => {
                    setBreakdownCurrency(cur);
                    // El formulario «añadir denominación» pertenece a la moneda
                    // del tab — al cambiar de moneda se limpia para no arrastrar
                    // un valor/error de la otra.
                    setNewDenomInput("");
                    setNewDenomError(null);
                  }}
                  className={cn("flex-1 py-1.5 rounded text-[10px] font-black uppercase",
                    breakdownCurrency === cur ? "bg-success text-white" : "text-muted-foreground"
                  )}
                >
                  {cur}{curCounted > 0 ? ` · ${formatCurrency(curCounted, cur)}` : ''}
                </button>
              );
            })}
          </div>

          {/* Sub-tabs: Contar / Configurar */}
          <div className="flex gap-1 bg-muted/20 p-0.5 rounded-lg">
            <button type="button" onClick={() => setBreakdownTab('count')}
              className={cn("flex-1 py-1.5 rounded text-[10px] font-black uppercase", breakdownTab === 'count' ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
              Contar
            </button>
            <button type="button" onClick={() => setBreakdownTab('config')}
              className={cn("flex-1 py-1.5 rounded text-[10px] font-black uppercase", breakdownTab === 'config' ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
              Configurar
            </button>
          </div>

          {/* Efectivo a cobrar expresado en la moneda del tab (canónico para
              CUP; canónico ÷ tasa POS para USD). Dato secundario identificado. */}
          <div className="bg-muted/20 rounded-lg px-3 py-2 flex items-center justify-between">
            <span className="text-[10px] font-black uppercase text-muted-foreground">
              A cobrar (efectivo, {breakdownCurrency}):
            </span>
            <span className="text-sm font-black text-success tabular-nums">
              {breakdownCurrency === 'CUP'
                ? <>{formatCurrency(totalCashCup)} CUP</>
                : (usdRate > 1
                  ? <>{formatCurrency(totalCashCup / usdRate)} USD</>
                  : <>— (tasa no válida)</>)}
            </span>
          </div>

          {breakdownTab === 'count' ? (
            <>
              {/* Tab contar: denominaciones ACTIVAS de la moneda del tab */}
              <div className="space-y-1.5 max-h-[300px] overflow-y-auto no-scrollbar">
                {activeDenominations(denomsByCurrency[breakdownCurrency as PosCurrency]).map(d => {
                  const denomKey = String(d.value);
                  const currentCount = currentBreakdown[denomKey] || 0;
                  return (
                    <div key={d.value} className="flex items-center gap-2">
                      <span className="w-16 text-xs font-black text-right">{d.label}</span>
                      <span className="text-[9px] text-muted-foreground">×</span>
                      <input
                        type="number"
                        min="0"
                        value={currentCount || ''}
                        onChange={(e) => setCashBreakdownByCurrency(prev => {
                          const next = { ...prev };
                          const curBd = { ...(next[breakdownCurrency] || {}) };
                          const val = parseInt(e.target.value) || 0;
                          if (val > 0) curBd[denomKey] = val;
                          else delete curBd[denomKey];
                          next[breakdownCurrency] = curBd;
                          return next;
                        })}
                        className="w-16 bg-background border border-border/50 rounded px-2 py-1.5 text-xs font-bold text-center"
                        placeholder="0"
                        aria-label={`Cantidad de ${d.label} en ${breakdownCurrency}`}
                      />
                      <span className="text-[9px] text-muted-foreground flex-1">
                        = {formatCurrency(currentCount * d.value, breakdownCurrency)} {breakdownCurrency}
                      </span>
                    </div>
                  );
                })}
              </div>
              {/* Total + diferencia por moneda del tab */}
              <div className="border-t border-border/30 pt-2 space-y-1">
                <div className="flex justify-between text-xs font-black">
                  <span>Total contado ({breakdownCurrency}):</span>
                  <span className="text-success tabular-nums">{formatCurrency(cashBreakdownTotal)} {breakdownCurrency}</span>
                </div>
                <div className="flex justify-between text-xs font-black">
                  <span>A cobrar (efectivo, {breakdownCurrency}):</span>
                  <span className="tabular-nums">
                    {breakdownCurrency === 'CUP'
                      ? <>{formatCurrency(totalCashCup)} CUP</>
                      : (usdRate > 1 ? <>{formatCurrency(totalCashCup / usdRate)} USD</> : <>—</>)}
                  </span>
                </div>
                {(() => {
                  const expectedNative = breakdownCurrency === 'CUP'
                    ? totalCashCup
                    : (usdRate > 1 ? totalCashCup / usdRate : null);
                  if (expectedNative == null) return null;
                  const diff = cashBreakdownTotal - expectedNative;
                  return (
                    <div className="flex justify-between text-sm font-black">
                      <span>Diferencia ({breakdownCurrency}):</span>
                      <span className={cn("tabular-nums", diff >= 0 ? "text-success" : "text-destructive")}>
                        {formatCurrency(Math.abs(diff), breakdownCurrency)} {breakdownCurrency}
                        {diff < 0 && " (insuf.)"}
                      </span>
                    </div>
                  );
                })()}
                {/* Total consolidado en CUP — dato secundario claramente
                    identificado (tasa POS); nunca se suman valores nativos. */}
                {(breakdownTotalFor(cashBreakdownByCurrency['CUP'] || {}, denomsByCurrency['CUP']) > 0
                  && breakdownTotalFor(cashBreakdownByCurrency['USD'] || {}, denomsByCurrency['USD']) > 0) && (
                  <div className="border-t border-border/30 pt-1 mt-1 space-y-1">
                    <div className="flex justify-between text-xs font-bold text-muted-foreground">
                      <span>Total desglose (equivalente CUP, tasa POS):</span>
                      <span className="tabular-nums">{formatCurrency(cashBreakdownTotalCup)}</span>
                    </div>
                    <div className="flex justify-between text-xs font-bold text-muted-foreground">
                      <span>Total efectivo (CUP):</span>
                      <span className="tabular-nums">{formatCurrency(totalCashCup)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-black">
                      <span>Diferencia total (CUP):</span>
                      <span className={cn("tabular-nums", cashBreakdownTotalCup - totalCashCup >= 0 ? "text-success" : "text-destructive")}>
                        {formatCurrency(Math.abs(cashBreakdownTotalCup - totalCashCup))}
                        {cashBreakdownTotalCup < totalCashCup && " (insuf.)"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  // Limpiar SOLO el desglose de la moneda del tab (la otra queda
                  // intacta). Si la moneda del tab es también la del billete
                  // recibido, el importe recibido se re-deriva (queda vacío) —
                  // en caso contrario cashReceived no se toca.
                  const modalCurrency = (breakdownCurrency === 'USD' ? 'USD' : 'CUP') as PosCurrency;
                  setCashBreakdownByCurrency(prev => ({ ...prev, [modalCurrency]: {} }));
                  if (receivedCurrency === modalCurrency) setCashReceived("");
                  setExactoNotAvailable(false);
                }}
                className="w-full py-2 min-h-[36px] rounded-lg bg-muted/50 text-muted-foreground text-[10px] font-black uppercase hover:bg-muted flex items-center justify-center gap-1"
                aria-label={`Limpiar desglose de ${breakdownCurrency}`}
              >
                <RotateCcw className="w-3 h-3" /> Limpiar desglose ({breakdownCurrency})
              </button>
              <button
                type="button"
                onClick={() => {
                  // MISIÓN POS DENOMINACIONES: «Confirmar» fija el importe
                  // recibido EN LA MONEDA DEL TAB con el total contado de ESA
                  // moneda (nativo). El legado combinado CUP-equivalente
                  // reinterpretaba billetes USD como CUP recibidos —exactamente
                  // el peligro que la misión prohíbe. El contrato del checkout
                  // (cashReceived + receivedCurrency → CashSettlement por
                  // moneda nativa) queda intacto.
                  const modalCurrency = (breakdownCurrency === 'USD' ? 'USD' : 'CUP') as PosCurrency;
                  const modalTotal = breakdownTotalFor(cashBreakdownByCurrency[modalCurrency] || {}, denomsByCurrency[modalCurrency]);
                  setReceivedCurrency(modalCurrency);
                  setCashReceived(modalTotal > 0 ? modalTotal.toFixed(2) : "");
                  setExactoNotAvailable(false);
                  setShowCashBreakdown(false);
                }}
                className="w-full h-10 rounded-xl bg-success text-white text-xs font-black uppercase hover:opacity-90"
              >
                Confirmar
              </button>
            </>
          ) : (
            /* Tab Configurar (§3.3): activar/desactivar, añadir personalizadas,
               eliminar personalizadas y restaurar predeterminados — SOLO de la
               moneda del tab (la otra no se toca). Cambios persisten al instante
               (localStorage por tienda+moneda). */
            <div className="space-y-2">
              <p className="text-[10px] text-muted-foreground">
                Denominaciones de <span className="font-black text-foreground">{breakdownCurrency}</span> (mayor → menor).
                Activa las que usas, añade personalizadas y elimina las que no necesites.
              </p>
              <div className="space-y-1.5 max-h-[280px] overflow-y-auto no-scrollbar">
                {sortDenominationsDescFor(denomsByCurrency[breakdownCurrency as PosCurrency]).map(d => (
                  <div key={d.value} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateCurrencyDenoms(breakdownCurrency as PosCurrency, toggleDenomination(denomsByCurrency[breakdownCurrency as PosCurrency], d.value))}
                      aria-pressed={d.active}
                      className={cn("flex-1 py-1.5 min-h-[36px] rounded-lg text-xs font-bold border transition-all",
                        d.active ? "bg-primary/10 border-primary text-primary" : "bg-muted/20 border-border text-muted-foreground"
                      )}
                    >
                      {d.label} {d.active ? '· activa' : '· inactiva'}
                    </button>
                    {d.custom && (
                      <button
                        type="button"
                        onClick={() => updateCurrencyDenoms(breakdownCurrency as PosCurrency, removeCustomDenomination(denomsByCurrency[breakdownCurrency as PosCurrency], d.value))}
                        className="w-9 h-9 min-h-[36px] rounded-lg bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive/20 flex items-center justify-center shrink-0"
                        aria-label={`Eliminar denominación personalizada ${d.label} ${breakdownCurrency}`}
                        title={`Eliminar ${d.label} ${breakdownCurrency} (personalizada)`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {/* Añadir denominación personalizada (validación completa) */}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={newDenomInput}
                    onChange={(e) => { setNewDenomInput(e.target.value); setNewDenomError(null); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddNewDenom();
                      }
                    }}
                    placeholder={`Ej. ${breakdownCurrency === 'CUP' ? '3000' : '3'}`}
                    className="flex-1 px-2.5 py-2 min-h-[36px] rounded-lg border border-border bg-background text-sm font-mono font-bold"
                    aria-label={`Nueva denominación en ${breakdownCurrency}`}
                  />
                  <span className="text-[10px] font-black uppercase text-muted-foreground">{breakdownCurrency}</span>
                  <button
                    type="button"
                    onClick={handleAddNewDenom}
                    className="px-3 py-2 min-h-[36px] rounded-lg bg-primary text-primary-foreground text-[10px] font-black uppercase hover:opacity-90 flex items-center gap-1"
                    aria-label={`Añadir denominación a ${breakdownCurrency}`}
                  >
                    <Plus className="w-3.5 h-3.5" /> Añadir
                  </button>
                </div>
                {newDenomError && (
                  <p role="alert" className="text-[10px] font-bold text-destructive">{newDenomError}</p>
                )}
              </div>
              {/* Restaurar predeterminados de ESA moneda */}
              <button
                type="button"
                onClick={() => {
                  updateCurrencyDenoms(breakdownCurrency as PosCurrency, restoreDefaultDenominations(breakdownCurrency as PosCurrency));
                  setNewDenomInput("");
                  setNewDenomError(null);
                }}
                className="w-full py-2 min-h-[36px] rounded-lg bg-muted/50 text-muted-foreground text-[10px] font-black uppercase hover:bg-muted flex items-center justify-center gap-1"
                aria-label={`Restaurar denominaciones predeterminadas de ${breakdownCurrency}`}
              >
                <RotateCcw className="w-3 h-3" /> Restaurar predeterminadas ({breakdownCurrency})
              </button>
            </div>
          )}
        </div>
      </POSPortalModal>
    </div>
  );
}
